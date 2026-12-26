import type { Account, AppDataSnapshot, Transaction } from '../types/finance';
import {
  advanceDateByFrequency,
  addMonthsClamped,
  buildInstallmentTransactions,
  computeMainValues,
  getCardCutoffDate,
  getFlow,
  getRateToMain,
  withAccountAmounts,
} from './accounting';
import { getAccountChange, getBalanceOn, getCards, getSpendingAccounts, getTotalOn } from './balances';
import { withDueRepeats } from './edits';
import { round2, toDateOnly, toDayKey } from './format';
import { addDays, type RegularPayment } from './recurring';

/**
 * - card: a card statement on its payment day
 * - installment / planned: an entry that is already saved with a later date
 * - repeat: what a repeat rule will add
 * - regular: a payment found in the past entries, so its day and amount are a guess
 * - purchase: the one that is being tried out
 */
export type ForecastKind = 'card' | 'installment' | 'planned' | 'repeat' | 'regular' | 'purchase';

export interface ForecastEvent {
  id: string;
  day: string;
  kind: ForecastKind;
  /** The note; for a card its name. */
  label: string;
  /** The account the entry is on; for a statement the card. */
  accountId: string;
  /** Size in the main currency; negative when it is spent. */
  amount: number;
  /** What the cash and bank accounts gain or lose that day, in the main currency; 0 for a purchase on a card. */
  cash: number;
  /** A card statement whose payment day has passed without a payment. */
  isOverdue: boolean;
  /** The money left after everything of this day. */
  balanceAfter: number;
}

export interface Forecast {
  startBalance: number;
  /** One per day, today first: the money in cash and bank accounts at the end of the day. */
  points: Array<{ day: string; balance: number }>;
  events: ForecastEvent[];
  lowest: { day: string; balance: number };
  /** The first day the money is below zero; null when it lasts to the end. */
  firstNegative: string | null;
  /** Their debt cannot be placed on a day, so it is missing here. */
  cardsWithoutDays: Account[];
}

export interface ForecastOptions {
  days: number;
  now?: Date;
  /** Everyday spending to take off each day, in the main currency. */
  dailySpending?: number;
  regularPayments?: RegularPayment[];
  purchase?: Transaction[];
}

type Planned = { tx: Transaction; kind: ForecastKind };

/** Entries that the found regular payments will probably bring until `end`. Rules are not here: they add their own. */
function expectRegular(payments: RegularPayment[], data: AppDataSnapshot, end: string): Transaction[] {
  return payments.flatMap((payment) => {
    if (payment.ruleId) return [];
    const entries: Transaction[] = [];
    let expected = payment.expectedDay;
    for (let day = payment.nextDay; day <= end; ) {
      entries.push(
        withAccountAmounts(
          {
            id: `${payment.key}|${day}`,
            type: payment.type,
            date: `${day}T12:00:00.000Z`,
            amount: payment.amount,
            currency: payment.currency,
            ...computeMainValues({ amount: payment.amount, currency: payment.currency, fee: 0 }, data.settings),
            accountId: payment.accountId,
            categoryId: payment.categoryId,
            note: payment.label,
            description: '',
            tags: [],
            isImportant: false,
            createdAt: '',
          },
          data
        )
      );
      // One that is late does not move those after it
      expected = advanceDateByFrequency(expected, payment.frequency, payment.intervalCount, payment.anchorDay);
      day = expected;
    }
    return entries;
  });
}

/** The first date after `after` (YYYY-MM-DD) with this day of the month; shorter months use their last day. */
function nextDayOfMonth(after: string, dayOfMonth: number): string {
  const first = `${after.slice(0, 8)}01`;
  const sameMonth = addMonthsClamped(first, 0, dayOfMonth);
  return sameMonth > after ? sameMonth : addMonthsClamped(first, 1, dayOfMonth);
}

/** Every statement of the card until `end`, paid in full on its payment day. In the card currency, positive. */
function getStatements(
  card: Account,
  entries: Transaction[],
  data: AppDataSnapshot,
  today: string,
  now: Date,
  end: string
): Array<{ day: string; due: number; isOverdue: boolean }> {
  const changes = entries
    .filter((tx) => tx.accountId === card.id || tx.toAccountId === card.id)
    .map((tx) => ({
      day: toDayKey(tx.date),
      change: getAccountChange(tx, card, data.settings),
      isPayment: tx.type === 'transfer',
    }));
  const sum = (isCounted: (c: (typeof changes)[number]) => boolean) =>
    changes.reduce((total, c) => (isCounted(c) ? total + c.change : total), 0);

  const statements = [];
  let paid = 0;
  let closing = toDateOnly(getCardCutoffDate(card.settlementDay!, now));
  // A card has a statement a month, so this ends; the limit only guards against a broken date
  for (let i = 0; i < 200; i++) {
    const paymentDay = nextDayOfMonth(closing, card.paymentDay!);
    if (paymentDay > end) break;
    const day = paymentDay < today ? today : paymentDay;
    const debt = -(card.initialBalance + sum((c) => c.day <= closing));
    const nextClosing = nextDayOfMonth(closing, card.settlementDay!);
    // Also a payment that is planned for some days after the payment day; a refund then lowers the next statement
    const paidSince = sum(
      (c) => c.change > 0 && c.day > closing && c.day <= (c.isPayment ? nextClosing : day)
    );
    const due = round2(debt - paidSince - paid);
    if (due > 0) {
      statements.push({ day, due, isOverdue: paymentDay < today });
      paid += due;
    }
    closing = nextClosing;
  }
  return statements;
}

/** The money in cash and bank accounts for the coming days, from what is known today. Nothing is saved. */
export function buildForecast(data: AppDataSnapshot, options: ForecastOptions): Forecast {
  const { days, now = new Date(), dailySpending = 0, regularPayments = [], purchase = [] } = options;
  const { settings } = data;
  const today = toDateOnly(now);
  const end = addDays(today, days);

  const withRepeats = withDueRepeats(data, new Date(`${end}T12:00:00`));
  const repeats = withRepeats.transactions.slice(0, withRepeats.transactions.length - data.transactions.length);
  const planned: Planned[] = [
    ...data.transactions.map((tx): Planned => ({ tx, kind: tx.installmentGroupId ? 'installment' : 'planned' })),
    ...repeats.map((tx): Planned => ({ tx, kind: 'repeat' })),
  ].filter(({ tx }) => toDayKey(tx.date) > today);
  // These two are not in today's balances yet, so today counts as well
  planned.push(
    ...expectRegular(regularPayments, data, end).map((tx): Planned => ({ tx, kind: 'regular' })),
    ...purchase.map((tx): Planned => ({ tx, kind: 'purchase' }))
  );

  const spending = getSpendingAccounts(data);
  const cashOf = (tx: Transaction) =>
    spending.reduce((sum, a) => sum + getAccountChange(tx, a, settings) * getRateToMain(a.currency, settings), 0);

  const events: ForecastEvent[] = [];
  for (const { tx, kind } of planned) {
    const day = toDayKey(tx.date);
    if (day > end) continue;
    const { income, expense } = getFlow(tx);
    events.push({
      id: tx.id,
      day,
      kind,
      label: tx.note,
      accountId: tx.accountId,
      amount: tx.type === 'transfer' ? -tx.mainAmount : round2(income - expense),
      cash: round2(cashOf(tx)),
      isOverdue: false,
      balanceAfter: 0,
    });
  }

  const cards = getCards(data);
  const allEntries = [...data.transactions.filter((tx) => toDayKey(tx.date) <= today), ...planned.map((p) => p.tx)];
  for (const card of cards) {
    if (!card.settlementDay || !card.paymentDay) continue;
    const rate = getRateToMain(card.currency, settings);
    for (const { day, due, isOverdue } of getStatements(card, allEntries, data, today, now, end)) {
      const amount = -round2(due * rate);
      events.push({
        id: `card:${card.id}|${day}|${isOverdue}`,
        day,
        kind: 'card',
        label: card.name,
        accountId: card.id,
        amount,
        cash: amount,
        isOverdue,
        balanceAfter: 0,
      });
    }
  }
  events.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.cash - b.cash));

  const startBalance = getTotalOn(data, spending, today);
  const cashByDay = new Map<string, number>();
  for (const event of events) cashByDay.set(event.day, (cashByDay.get(event.day) ?? 0) + event.cash);
  const points: Forecast['points'] = [];
  let balance = startBalance;
  for (let i = 0; i <= days; i++) {
    const day = addDays(today, i);
    balance += (cashByDay.get(day) ?? 0) - (i > 0 ? dailySpending : 0);
    points.push({ day, balance: round2(balance) });
  }
  const balanceOn = new Map(points.map((p) => [p.day, p.balance]));
  for (const event of events) event.balanceAfter = balanceOn.get(event.day)!;

  return {
    startBalance,
    points,
    events,
    lowest: points.reduce((low, p) => (p.balance < low.balance ? p : low)),
    firstNegative: points.find((p) => p.balance < 0)?.day ?? null,
    cardsWithoutDays: cards.filter(
      (c) => (!c.settlementDay || !c.paymentDay) && getBalanceOn(c, allEntries, settings, end) < 0
    ),
  };
}

/**
 * Everyday spending a day, from the last 90 days, without installments, repeat rules and the found regular payments:
 * those have their own place in the forecast. The middle one of the three 30-day periods, so one big purchase does not
 * count as a habit. Null when the entries go back less than 30 days.
 */
export function estimateDailySpending(
  data: AppDataSnapshot,
  regularPayments: RegularPayment[],
  now = new Date()
): number | null {
  const today = toDateOnly(now);
  const regular = new Set(regularPayments.flatMap((p) => p.entryIds));
  // Money spent from savings does not leave the accounts of the forecast
  const accountIds = new Set([...getSpendingAccounts(data), ...getCards(data)].map((a) => a.id));
  const totals = [0, 0, 0];
  let oldest = today;
  for (const tx of data.transactions) {
    const day = toDayKey(tx.date);
    if (day > today) continue;
    if (day < oldest) oldest = day;
    if (!accountIds.has(tx.accountId) || tx.type !== 'expense' || tx.installmentGroupId || tx.repeatRuleId || regular.has(tx.id)) continue;
    const period = [30, 60, 90].findIndex((n) => day > addDays(today, -n));
    if (period >= 0) totals[period] += tx.mainAmount;
  }
  const known = [30, 60, 90].filter((n) => oldest <= addDays(today, 1 - n)).length;
  if (!known) return null;
  const sorted = totals.slice(0, known).sort((a, b) => a - b);
  // Of two periods the smaller one, as of three the middle one: rather too little than a guess that looks exact
  return round2(sorted[Math.floor((known - 1) / 2)] / 30);
}

export interface PurchaseInput {
  /** The whole price, in the currency of the account. */
  price: number;
  /** 1 pays at once. */
  installments: number;
  accountId: string;
  label: string;
}

/** The entries the purchase would make; empty when the account is gone. */
export function buildPurchase(data: AppDataSnapshot, input: PurchaseInput, now = new Date()): Transaction[] {
  const account = data.accounts.find((a) => a.id === input.accountId);
  if (!account || !(input.price > 0)) return [];
  const entry = withAccountAmounts(
    {
      type: 'expense' as const,
      date: `${toDateOnly(now)}T12:00:00.000Z`,
      amount: input.price,
      currency: account.currency,
      ...computeMainValues({ amount: input.price, currency: account.currency, fee: 0 }, data.settings),
      accountId: account.id,
      note: input.label,
      description: '',
      tags: [],
      isImportant: false,
    },
    data
  );
  return input.installments > 1
    ? buildInstallmentTransactions(entry, input.installments)
    : [{ ...entry, id: 'purchase', createdAt: '' }];
}

export interface ForecastMonth {
  /** YYYY-MM */
  month: string;
  income: number;
  /** Known payments and everyday spending; positive. */
  spending: number;
  lowest: number;
  end: number;
}

/** The forecast by calendar month. The first and the last month can be parts of one. */
export function getForecastMonths(forecast: Forecast): ForecastMonth[] {
  const months = new Map<string, ForecastMonth>();
  let before = forecast.startBalance;
  for (const { day, balance } of forecast.points) {
    const key = day.slice(0, 7);
    let month = months.get(key);
    if (!month) months.set(key, (month = { month: key, income: 0, spending: 0, lowest: balance, end: balance }));
    month.lowest = Math.min(month.lowest, balance);
    month.end = balance;
    month.spending += before - balance;
    before = balance;
  }
  for (const event of forecast.events) {
    if (event.cash <= 0) continue;
    const month = months.get(event.day.slice(0, 7))!;
    month.income += event.cash;
    month.spending += event.cash;
  }
  return [...months.values()].map((m) => ({ ...m, income: round2(m.income), spending: round2(m.spending) }));
}
