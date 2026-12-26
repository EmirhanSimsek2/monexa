import type { Account, AppDataSnapshot, Budget, Transaction } from '../types/finance';
import { SYNC_TABLES, isSyncBase, type SyncBase, type SyncTable } from './sync';

export function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime());
}

/** Whole day of the month, 1-31; null when `value` is empty or not a number. */
export function toDayOfMonth(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const day = Math.trunc(Number(value));
  return Number.isNaN(day) ? null : Math.max(1, Math.min(31, day));
}

/** Adds the lists that saved data or a backup lacks, as empty ones, and names them. */
export function fillMissingLists(data: AppDataSnapshot): { data: AppDataSnapshot; missing: SyncTable[] } {
  const missing = SYNC_TABLES.filter((table) => !Array.isArray(data[table]));
  if (!missing.length) return { data, missing };
  return { data: { ...data, ...Object.fromEntries(missing.map((table) => [table, []])) }, missing };
}

/**
 * Data saved on this device with its sync base. The base is null when it does not fit: with its old base, a list that
 * was lost here would look deleted and be removed from the cloud. A list that both lack is new in this version.
 */
export function readSavedData(saved: AppDataSnapshot, sync: unknown): { data: AppDataSnapshot; base: SyncBase | null } {
  const { data, missing } = fillMissingLists(saved);
  const rows = (sync as Partial<SyncBase> | null | undefined)?.rows;
  if (!rows || missing.some((table) => rows[table])) return { data, base: null };
  const base = {
    ...(sync as SyncBase),
    rows: { ...Object.fromEntries(missing.map((table) => [table, {}])), ...rows },
  };
  return { data, base: isSyncBase(base) ? base : null };
}

/** Same array when no row changed, so unchanged data keeps its identity. */
function mapChanged<T>(rows: T[], repair: (row: T) => T): T[] {
  const next = rows.map(repair);
  return next.some((row, i) => row !== rows[i]) ? next : rows;
}

/** Saves a budget as the only row of its category, with the id and the place of the one that is already there. */
export function withBudget(budgets: Budget[], budget: Budget): Budget[] {
  const isSame = (b: Budget) => b.id === budget.id || (b.categoryId ?? null) === (budget.categoryId ?? null);
  const current = budgets.find(isSame);
  if (!current) return [...budgets, budget];
  return budgets.flatMap((b) => (b === current ? [{ ...budget, id: current.id }] : isSame(b) ? [] : [b]));
}

/**
 * Fixes values that crash the UI or that the database rejects. The only rows it drops are budgets that repeat an id;
 * returns the same object when there is nothing to fix.
 */
export function repairSnapshot(data: AppDataSnapshot, now = new Date()): AppDataSnapshot {
  const transactions = mapChanged(data.transactions, (tx: Transaction) =>
    isValidDate(tx.date) ? tx : { ...tx, date: isValidDate(tx.createdAt) ? tx.createdAt : now.toISOString() }
  );
  const accounts = mapChanged(data.accounts, (acc: Account) => {
    const settlementDay = toDayOfMonth(acc.settlementDay);
    const paymentDay = toDayOfMonth(acc.paymentDay);
    // `??` keeps an absent field absent
    return settlementDay === (acc.settlementDay ?? null) && paymentDay === (acc.paymentDay ?? null)
      ? acc
      : { ...acc, settlementDay, paymentDay };
  });

  // An older version could save one budget twice; Postgres refuses a whole batch in which an id repeats
  const budgetIds = new Set(data.budgets.map((b) => b.id));
  const budgets =
    budgetIds.size === data.budgets.length ? data.budgets : data.budgets.filter((b) => budgetIds.delete(b.id));

  const unchanged = transactions === data.transactions && accounts === data.accounts && budgets === data.budgets;
  return unchanged ? data : { ...data, transactions, accounts, budgets };
}
