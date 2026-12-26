import type { AppDataSnapshot, Transaction } from '../types/finance';
import { toStatEntries } from './accounting';
import { getFinancialMonthOf, getFinancialMonthRange, isInDays, round2, toDateOnly, toDayKey } from './format';
import { addDays, daysBetween } from './recurring';

export interface BudgetStatus {
  /** null: the budget for everything together. */
  categoryId: string | null;
  amount: number;
  /**
   * What the budget of the month before left over, or minus what it spent too much; 0 when nothing is carried. Only one
   * month back: a budget has no start date, so a chain would reach into the time before it was set.
   */
  carried: number;
  /** `amount` and `carried` together, never below zero. */
  available: number;
  spent: number;
  /** Negative when too much was spent. */
  left: number;
}

type Spending = Map<string | null, number>;

/** Spending per main category in the financial month; under null everything together. */
function getSpending(data: AppDataSnapshot, year: number, month: number): Spending {
  const { start, end } = getFinancialMonthRange(year, month, data.settings.monthlyStartDay);
  const isInMonth = isInDays(start, end);
  const totals: Spending = new Map();
  const add = (key: string | null, tx: Transaction) => totals.set(key, (totals.get(key) ?? 0) + tx.mainAmount);
  for (const tx of toStatEntries(data.transactions.filter((t) => isInMonth(t.date)))) {
    if (tx.type !== 'expense') continue;
    add(null, tx);
    if (tx.categoryId) add(tx.categoryId, tx);
  }
  return totals;
}

/** Every budget in a financial month (`month` from 0), the one for everything first. */
export function getBudgetStatuses(data: AppDataSnapshot, year: number, month: number): BudgetStatus[] {
  if (!data.budgets.length) return [];
  const spending = getSpending(data, year, month);
  const before = data.settings.carryOver ? getSpending(data, year, month - 1) : null;
  return data.budgets
    .map((b) => {
      const categoryId = b.categoryId ?? null;
      // A month without any entry is from before the app was used, not one of saving
      const carried = before?.size ? round2(b.amount - (before.get(categoryId) ?? 0)) : 0;
      const available = Math.max(0, round2(b.amount + carried));
      const spent = round2(spending.get(categoryId) ?? 0);
      return { categoryId, amount: b.amount, carried, available, spent, left: round2(available - spent) };
    })
    .sort((a, b) => Number(b.categoryId === null) - Number(a.categoryId === null) || b.spent - a.spent);
}

export interface BudgetPace {
  daysLeft: number;
  perDay: number;
  /** For the next 7 days, or for the days that are left. */
  perWeek: number;
  /** More has been spent than an even pace allows until today. */
  isFast: boolean;
}

/** How fast the rest may be spent; null when the month is not the current one or nothing is left. */
export function getBudgetPace(
  { available, spent, left }: BudgetStatus,
  year: number,
  month: number,
  monthlyStartDay: number,
  now = new Date()
): BudgetPace | null {
  const current = getFinancialMonthOf(now, monthlyStartDay);
  if (current.year !== year || current.month !== month || left <= 0) return null;
  const { start, end } = getFinancialMonthRange(year, month, monthlyStartDay);
  const [first, last, today] = [toDateOnly(start), toDateOnly(end), toDateOnly(now)];
  const daysLeft = daysBetween(today, last) + 1; // today counts
  const dayCount = daysBetween(first, last) + 1;
  const elapsed = daysBetween(first, today) + 1;
  return {
    daysLeft,
    perDay: round2(left / daysLeft),
    perWeek: round2((left / daysLeft) * Math.min(7, daysLeft)),
    isFast: spent > (available * elapsed) / dayCount,
  };
}

export interface BudgetSuggestion {
  categoryId: string | null;
  amount: number;
}

const HISTORY_MONTHS = 6;

/** Rounds up to an amount one would choose: 1.234 → 1.250, 312 → 320. */
function roundUp(amount: number): number {
  const step = amount >= 5000 ? 100 : amount >= 1000 ? 50 : 10;
  return Math.ceil(amount / step) * step;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * A budget per category from the usual month: the median of the last whole months, so one large purchase does not count.
 * Empty before there are two whole months. Categories that are not used in half of the months are left out.
 */
export function suggestBudgets(data: AppDataSnapshot, now = new Date()): BudgetSuggestion[] {
  const { monthlyStartDay } = data.settings;
  const { year, month } = getFinancialMonthOf(now, monthlyStartDay);
  const today = toDateOnly(now);
  const firstDay = data.transactions.reduce((first, tx) => {
    const day = toDayKey(tx.date);
    return day < first ? day : first;
  }, today);

  const months: Spending[] = [];
  for (let back = 1; back <= HISTORY_MONTHS; back++) {
    const { start } = getFinancialMonthRange(year, month - back, monthlyStartDay);
    // The first month often starts in its middle; a few days are close enough
    if (toDateOnly(start) < addDays(firstDay, -5)) break;
    months.push(getSpending(data, year, month - back));
  }
  if (months.length < 2) return [];

  const ids = [null, ...data.categories.filter((c) => c.type === 'expense' && !c.parentId).map((c) => c.id)];
  return ids
    .map((categoryId) => ({ categoryId, amount: roundUp(median(months.map((m) => m.get(categoryId) ?? 0))) }))
    .filter((s) => s.amount > 0);
}
