import type { AppDataSnapshot, RepeatFrequency, RepeatRule, Transaction } from '../types/finance';
import { fold } from '../i18n/defaultNames';
import { addMonthsClamped, advanceDateByFrequency, getRateToMain } from './accounting';
import { round2, toDateOnly, toDayKey } from './format';

/** Something paid or received again and again: a repeat rule, or entries with the same note at a steady pace. */
export interface RegularPayment {
  /** The same on every device: the rule, or the note with its type and currency. */
  key: string;
  ruleId: string | null;
  type: 'income' | 'expense';
  label: string;
  amount: number;
  currency: string;
  /** `amount` in the main currency at the current rate. */
  mainAmount: number;
  yearlyCost: number;
  frequency: RepeatFrequency;
  intervalCount: number;
  /** YYYY-MM-DD; today when an expected one is a few days late. */
  nextDay: string;
  /** The day it was expected on; the ones after it are counted from here. */
  expectedDay: string;
  /** Its day of the month: 31 for the last day of every month. */
  anchorDay: number;
  accountId: string;
  categoryId: string | null;
  subcategoryId: string | null;
  /** The last time the amount changed, within a year. */
  change: { from: number; to: number; day: string } | null;
  entryIds: string[];
}

const TIMES_A_YEAR: Record<RepeatFrequency, number> = { daily: 365, weekly: 52, biweekly: 26, monthly: 12, yearly: 1 };
/** Banks and shops charge a few days early or late, and people write it down late. */
const MONTH_DAYS = [24, 38] as const;
const YEAR_DAYS = [345, 385] as const;
const GRACE_DAYS = 14;

const toTime = (day: string) => Date.parse(`${day}T12:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / 86_400_000);
export const addDays = (day: string, count: number) =>
  new Date(toTime(day) + count * 86_400_000).toISOString().slice(0, 10);

const noteKey = (note: string) => fold(note.trim().replace(/\s+/g, ' '));

/** The newest change of the amount in the year before `today`. Entries are ordered by day. */
function findChange(entries: Transaction[], today: string): RegularPayment['change'] {
  const oldest = addMonthsClamped(today, -12);
  for (let i = entries.length - 1; i > 0; i--) {
    const [from, to] = [entries[i - 1].amount, entries[i].amount];
    const day = toDayKey(entries[i].date);
    if (day < oldest) return null;
    // A few cents come from an exchange rate, not from a new price
    if (Math.abs(to - from) > from * 0.01) return { from, to, day };
  }
  return null;
}

/** A price rise, but not another kind of payment. */
const isSimilar = (ratio: number) => ratio >= 0.55 && ratio <= 1.8;

/** Monthly or yearly, when nearly all entries keep the pace and a similar amount; otherwise null. */
function findPace(entries: Transaction[]): 'monthly' | 'yearly' | null {
  const last = entries.slice(-13);
  const steps = last.slice(1).map((tx, i) => ({
    days: daysBetween(toDayKey(last[i].date), toDayKey(tx.date)),
    ratio: tx.amount / last[i].amount,
  }));
  const share = (isGood: (step: (typeof steps)[number]) => boolean) => steps.filter(isGood).length / steps.length;
  const isWithin = ([min, max]: readonly [number, number]) => (step: { days: number }) => step.days >= min && step.days <= max;
  if (!steps.length || share((s) => isSimilar(s.ratio)) < 0.7) return null;
  if (steps.length >= 2 && share(isWithin(MONTH_DAYS)) >= 0.7) return 'monthly';
  return share(isWithin(YEAR_DAYS)) === 1 ? 'yearly' : null;
}

function fromRule(rule: RepeatRule, data: AppDataSnapshot, today: string): RegularPayment | null {
  const { template } = rule;
  if (template.type === 'transfer') return null;
  const entries = data.transactions.filter((tx) => tx.repeatRuleId === rule.id).sort(byDay);
  return {
    ...toPayment(template, data),
    key: `rule:${rule.id}`,
    ruleId: rule.id,
    type: template.type,
    frequency: rule.frequency,
    intervalCount: rule.intervalCount,
    yearlyCost: yearlyCost(template, rule.frequency, rule.intervalCount, data),
    nextDay: rule.nextDate,
    expectedDay: rule.nextDate,
    anchorDay: Number(rule.nextDate.slice(8)),
    change: findChange(entries, today),
    entryIds: entries.map((tx) => tx.id),
  };
}

/** The day of the last entry; after a short month the entries before it tell whether it was meant for a later day. */
function getAnchorDay(entries: Transaction[]): number {
  const days = entries.slice(-4).map((tx) => toDayKey(tx.date));
  const last = days[days.length - 1];
  const isMonthEnd = addDays(last, 1).endsWith('-01');
  return Math.max(...(isMonthEnd ? days : [last]).map((day) => Number(day.slice(8))));
}

const byDay = (a: Transaction, b: Transaction) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

const yearlyCost = (
  entry: { amount: number; currency: string },
  frequency: RepeatFrequency,
  interval: number,
  { settings }: AppDataSnapshot
) => round2((entry.amount * getRateToMain(entry.currency, settings) * TIMES_A_YEAR[frequency]) / interval);

const toPayment = (entry: Transaction | RepeatRule['template'], { settings }: AppDataSnapshot) => ({
  label: entry.note.trim(),
  amount: entry.amount,
  currency: entry.currency,
  mainAmount: round2(entry.amount * getRateToMain(entry.currency, settings)),
  accountId: entry.accountId,
  categoryId: entry.categoryId ?? null,
  subcategoryId: entry.subcategoryId ?? null,
});

/**
 * Active repeat rules, and payments that the owner enters by hand every month or year under the same note. Payments
 * that stopped are left out. Dearest first.
 */
export function findRegularPayments(data: AppDataSnapshot, now = new Date()): RegularPayment[] {
  const today = toDateOnly(now);
  const accountIds = new Set(data.accounts.map((a) => a.id));
  const ruleIds = new Set(data.repeatRules.map((r) => r.id));
  const activeRules = data.repeatRules.filter(
    (r) => r.active && accountIds.has(r.template.accountId) && (!r.endDate || r.endDate >= r.nextDate)
  );
  const payments = activeRules.flatMap((rule) => fromRule(rule, data, today) ?? []);
  const byNote = new Map(payments.map((p) => [`${p.type}|${noteKey(p.label)}`, p]));

  const ruleMonths = new Set<string>();
  /** The first entry that a rule made itself. */
  const ruleStarts = new Map<string, string>();
  for (const { repeatRuleId: id, date } of data.transactions) {
    if (id && date < (ruleStarts.get(id) ?? '~')) ruleStarts.set(id, date);
  }

  const groups = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    if (tx.type === 'transfer' || tx.installmentGroupId || !noteKey(tx.note) || !(tx.amount > 0)) continue;
    // A rule speaks for its own entries, also when the owner has paused it
    if (tx.repeatRuleId && ruleIds.has(tx.repeatRuleId)) continue;
    const ofRule = byNote.get(`${tx.type}|${noteKey(tx.note)}`);
    if (ofRule) {
      // Entered by hand before the rule was made: the same payment, so no everyday spending either. Other entries can
      // have the same note ("Market"), so only one of about this amount counts per month.
      const month = `${ofRule.key}|${tx.date.slice(0, 7)}`;
      const isOften = ofRule.frequency !== 'monthly' && ofRule.frequency !== 'yearly';
      const isBefore = tx.date < (ruleStarts.get(ofRule.ruleId!) ?? '~');
      if (isBefore && isSimilar(tx.mainAmount / ofRule.mainAmount) && (isOften || !ruleMonths.has(month))) {
        ruleMonths.add(month);
        ofRule.entryIds.push(tx.id);
      }
      continue;
    }
    const key = `note:${tx.type}|${tx.currency}|${noteKey(tx.note)}`;
    const group = groups.get(key);
    if (group) group.push(tx);
    else groups.set(key, [tx]);
  }

  for (const [key, entries] of groups) {
    entries.sort(byDay);
    const frequency = findPace(entries);
    if (!frequency) continue;
    const last = entries[entries.length - 1];
    const anchorDay = getAnchorDay(entries);
    const expected = advanceDateByFrequency(toDayKey(last.date), frequency, 1, anchorDay);
    if (addDays(expected, GRACE_DAYS) < today) continue; // it has stopped
    payments.push({
      ...toPayment(last, data),
      key,
      ruleId: null,
      type: last.type as 'income' | 'expense',
      frequency,
      intervalCount: 1,
      yearlyCost: yearlyCost(last, frequency, 1, data),
      nextDay: expected < today ? today : expected,
      expectedDay: expected,
      anchorDay,
      change: findChange(entries, today),
      entryIds: entries.map((tx) => tx.id),
    });
  }
  return payments.sort((a, b) => b.yearlyCost - a.yearlyCost);
}
