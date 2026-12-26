import type { AppDataSnapshot, Category, RepeatRule, Transaction, TransactionType } from '../src/types/finance';
import { fold, localName, localizeNames, type NameKind } from '../src/i18n/defaultNames';
import {
  buildInstallmentTransactions,
  computeMainValues,
  getFeeInTxCurrency,
  getFlow,
  withAccountAmounts,
} from '../src/utils/accounting';
import { CLOUD_TABLES, readSnapshot, toSettingsRow } from '../src/utils/cloudRows';
import { uid } from '../src/utils/format';
import { SYNC_TABLES } from '../src/utils/sync';
import {
  ToolError,
  has,
  toChoice,
  toDate,
  toFlag,
  toMoney,
  toTags,
  toText,
  toWhole,
  TYPES,
  type Args,
} from './connector-args';
import type { Env } from './http';
import { OWNER_UTC_OFFSET_HOURS, readRows, writeRows, type TransactionFilter } from './state';

/** The owner's data for the tools: reading, writing and finding rows, and entries in the form Claude sees. */

/** The owner's day decides what "today" is; the Worker itself runs in UTC. */
const TIME_ZONE = 'Europe/Istanbul';
export const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date());

/** The owner's day (YYYY-MM-DD) of an entry: the same rule as the day filter of `readRows`. */
export function dayOf(isoDate: string): string {
  const time = Date.parse(isoDate);
  return (Number.isNaN(time) ? isoDate : new Date(time + OWNER_UTC_OFFSET_HOURS * 3_600_000).toISOString()).slice(0, 10);
}

// --- reading and writing

/** With 'balances' the entries have only the fields that balances need, so `edit` must never write them back. */
export async function load(
  env: Env,
  transactions: TransactionFilter | 'balances'
): Promise<{ revision: number; data: AppDataSnapshot }> {
  const state = await readRows(env, transactions);
  const data = readSnapshot(state);
  if (!data) throw new ToolError('The cloud is still empty. The owner has to open Monexa and sign in first.');
  // Claude sees the names as the app shows them
  return { revision: state.revision, data: localizeNames(data, data.settings.language) };
}

/**
 * Changes the data with the same functions as the app and writes only what differs. Rows that were not touched keep
 * their identity, so comparing references finds the changes. When a device writes at the same moment, it starts again.
 */
export async function edit<T extends object>(
  env: Env,
  transactions: TransactionFilter,
  change: (data: AppDataSnapshot) => { data: AppDataSnapshot; result: T }
): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { revision, data: before } = await load(env, transactions);
    const { data: after, result } = change(before);
    const upserts = new Map<string, unknown[]>();
    const deletes = new Map<string, unknown[]>();
    for (const table of SYNC_TABLES) {
      const { name } = CLOUD_TABLES[table];
      const toRow = CLOUD_TABLES[table].toRow as (row: object) => object;
      const old = new Map<string, object>(before[table].map((row) => [row.id, row]));
      const changed = (after[table] as Array<{ id: string }>).filter((row) => old.get(row.id) !== row);
      const kept = new Set((after[table] as Array<{ id: string }>).map((row) => row.id));
      const removed = [...old.keys()].filter((id) => !kept.has(id));
      if (changed.length) upserts.set(name, changed.map(toRow));
      if (removed.length) deletes.set(name, removed);
    }
    const settings = before.settings === after.settings ? null : toSettingsRow(after.settings);
    if (!settings && !upserts.size && !deletes.size) return result;

    const answer = await writeRows(env, { baseRevision: revision, settings, upserts, deletes });
    if (typeof answer === 'number') return result;
    if (answer === 'row_refused') throw new ToolError('The database refused these values, so nothing was changed.');
  }
  throw new ToolError('Another device keeps writing at the same time. Nothing was changed; try again.');
}

// --- finding rows

/** The row with this id, or the only one with this name. */
export function find<T extends { id: string }>(rows: T[], ref: unknown, kind: string, namesOf: (row: T) => string[]): T {
  const text = toText(ref, kind);
  const byId = rows.find((row) => row.id === text);
  if (byId) return byId;
  const matches = rows.filter((row) => namesOf(row).some((name) => fold(name.trim()) === fold(text.trim())));
  if (matches.length === 1) return matches[0];
  const list = (matches.length ? matches : rows).slice(0, 40).map((row) => `${namesOf(row).at(-1)} (${row.id})`);
  throw new ToolError(`${matches.length ? 'Several entries match' : 'There is no'} ${kind} "${text}". Choose one: ${list.join('; ')}`);
}

/** The name in both languages; the shown one is the last. */
export const namesIn = (kind: NameKind, name: string) => [localName(kind, name, 'en'), localName(kind, name, 'tr'), name];
export const findAccount = (data: AppDataSnapshot, ref: unknown, name = 'account') =>
  find(data.accounts, ref, name, (a) => namesIn('account', a.name));

export const categoryLabel = (data: AppDataSnapshot, category: Category): string => {
  const parent = data.categories.find((c) => c.id === category.parentId);
  return parent ? `${parent.name} > ${category.name}` : category.name;
};

export function findCategory(data: AppDataSnapshot, ref: unknown, type?: TransactionType): Category {
  const rows = type ? data.categories.filter((c) => c.type === type) : data.categories;
  return find(rows, ref, type ? `${type} category` : 'category', (c) => {
    const names = namesIn('category', c.name);
    const parent = data.categories.find((p) => p.id === c.parentId);
    return parent ? [...names, ...namesIn('category', parent.name).map((name, i) => `${name} > ${names[i]}`)] : names;
  });
}

/** The two category fields of an entry. An empty reference clears them. */
function toCategoryFields(data: AppDataSnapshot, ref: unknown, type: TransactionType) {
  if (ref === null || ref === '' || type === 'transfer') return { categoryId: null, subcategoryId: null };
  const category = findCategory(data, ref, type);
  return category.parentId
    ? { categoryId: category.parentId, subcategoryId: category.id }
    : { categoryId: category.id, subcategoryId: null };
}

export function toCurrency(data: AppDataSnapshot, value: unknown): string {
  const { mainCurrency, subCurrencies } = data.settings;
  const codes = [mainCurrency, ...subCurrencies.map((s) => s.code)];
  const code = toText(value, 'currency').toUpperCase();
  // Without a rate the entry would count one to one in the totals
  if (!codes.includes(code)) {
    throw new ToolError(`${code} has no exchange rate in Monexa. Add it with update_settings, or use one of: ${codes.join(', ')}.`);
  }
  return code;
}

// --- entries

type EntryFields = Pick<
  Transaction,
  'type' | 'amount' | 'currency' | 'accountId' | 'toAccountId' | 'categoryId' | 'subcategoryId' | 'note' | 'description' | 'tags'
> & { fee: number };

/** Fields shared by transactions, repeat rules and bookmarks. Missing ones come from `old`, or from the defaults. */
export function toEntryFields(data: AppDataSnapshot, args: Args, old?: EntryFields): EntryFields {
  const type = has(args, 'type') || !old ? toChoice(args.type, 'type', TYPES) : old.type;
  const account = has(args, 'account') || !old ? findAccount(data, args.account) : null;
  const accountId = account?.id ?? old!.accountId;
  const toAccountId =
    type !== 'transfer' ? null : has(args, 'to_account') ? findAccount(data, args.to_account, 'to_account').id : old?.toAccountId;
  if (type === 'transfer' && (!toAccountId || toAccountId === accountId)) {
    throw new ToolError('A transfer needs to_account, and it must be another account.');
  }
  const keepsCategory = old && !has(args, 'category') && old.type === type;
  const knowsCurrency = account && [data.settings.mainCurrency, ...data.settings.subCurrencies.map((s) => s.code)].includes(account.currency);
  return {
    type,
    amount: has(args, 'amount') || !old ? toMoney(args.amount, 'amount') : old.amount,
    currency: has(args, 'currency')
      ? toCurrency(data, args.currency)
      : (old?.currency ?? (knowsCurrency ? account.currency : data.settings.mainCurrency)),
    accountId,
    toAccountId: toAccountId ?? null,
    ...(keepsCategory
      ? { categoryId: old.categoryId, subcategoryId: old.subcategoryId }
      : toCategoryFields(data, args.category ?? null, type)),
    note: has(args, 'note') ? toText(args.note, 'note') : (old?.note ?? ''),
    description: has(args, 'description') ? toText(args.description, 'description', 2000) : (old?.description ?? ''),
    tags: has(args, 'tags') ? toTags(args.tags) : (old?.tags ?? []),
    fee: type !== 'transfer' ? 0 : has(args, 'fee') ? toMoney(args.fee, 'fee', 0) : (old?.fee ?? 0),
  };
}

/** What arrives in the target account when the owner names it; otherwise it is computed. */
const toReceived = (args: Args) => (has(args, 'to_amount') ? toMoney(args.to_amount, 'to_amount') : undefined);

export function toTransactions(data: AppDataSnapshot, args: Args): Transaction[] {
  const { fee, ...fields } = toEntryFields(data, args);
  const base = {
    ...fields,
    date: `${toDate(args.date, 'date')}T12:00:00.000Z`,
    ...computeMainValues({ amount: fields.amount, currency: fields.currency, fee }, data.settings),
    isImportant: has(args, 'important') ? toFlag(args.important, 'important') : false,
    photoUrl: null,
    toAmount: toReceived(args),
  };
  const entry = withAccountAmounts(base, data);
  if (has(args, 'installments')) return buildInstallmentTransactions(entry, toWhole(args.installments, 'installments', 2, 60));
  return [{ ...entry, id: uid(), repeatRuleId: null, createdAt: new Date().toISOString() }];
}

export function changeTransaction(data: AppDataSnapshot, args: Args): Transaction {
  const old = data.transactions.find((tx) => tx.id === args.id);
  if (!old) throw new ToolError(`There is no transaction with the id "${String(args.id)}".`);
  const { fee, ...fields } = toEntryFields(data, args, { ...old, fee: getFeeInTxCurrency(old, data.settings) });
  const date = has(args, 'date') ? toDate(args.date, 'date') : null;
  const changed: Transaction = {
    ...old,
    ...fields,
    date: date && date !== dayOf(old.date) ? `${date}T12:00:00.000Z` : old.date,
    ...computeMainValues({ amount: fields.amount, currency: fields.currency, fee }, data.settings, old),
    isImportant: has(args, 'important') ? toFlag(args.important, 'important') : old.isImportant,
    toAmount: toReceived(args),
  };
  return withAccountAmounts(changed, data, old);
}

/** An entry with names instead of ids; empty fields are left out to keep long lists short. */
export function describe(data: AppDataSnapshot, entry: Partial<Omit<Transaction, 'accountId'>> & { accountId?: string | null }): object {
  const nameOf = (id?: string | null) => data.accounts.find((a) => a.id === id)?.name;
  const category = data.categories.find((c) => c.id === (entry.subcategoryId ?? entry.categoryId));
  const all = {
    id: entry.id,
    date: entry.date && dayOf(entry.date),
    type: entry.type,
    amount: entry.amount,
    currency: entry.currency,
    main_amount: entry.mainAmount === entry.amount ? undefined : entry.mainAmount,
    fee_in_main_currency: entry.feeAmount || undefined,
    account: nameOf(entry.accountId),
    to_account: nameOf(entry.toAccountId),
    account_amount: entry.accountAmount ?? undefined,
    to_amount: entry.toAmount ?? undefined,
    category: category && categoryLabel(data, category),
    note: entry.note || undefined,
    description: entry.description || undefined,
    tags: entry.tags?.length ? entry.tags : undefined,
    important: entry.isImportant || undefined,
    installment: entry.installmentTotal ? `${entry.installmentIndex}/${entry.installmentTotal}` : undefined,
    repeat_rule_id: entry.repeatRuleId ?? undefined,
  };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
}

export const describeRule = (data: AppDataSnapshot, rule: RepeatRule): object => ({
  id: rule.id,
  active: rule.active,
  frequency: rule.frequency,
  interval_count: rule.intervalCount,
  next_date: rule.nextDate,
  end_date: rule.endDate ?? null,
  entry: { ...describe(data, rule.template), ...(rule.template.fee ? { fee: rule.template.fee } : {}) },
});

const sum = (values: number[]) => values.reduce((total, value) => total + Math.round(value * 100), 0) / 100;

export const totalsOf = (transactions: Transaction[]) => {
  const income = sum(transactions.map((tx) => getFlow(tx).income));
  const expense = sum(transactions.map((tx) => getFlow(tx).expense));
  return { income, expense, net: sum([income, -expense]) };
};

/** The database picks the days, because reading every entry takes most of the CPU time a request may use. */
export const toRange = (args: Args): TransactionFilter =>
  has(args, 'from') || has(args, 'to')
    ? {
        from: has(args, 'from') ? toDate(args.from, 'from') : '',
        to: has(args, 'to') ? toDate(args.to, 'to') : '9999-12-31',
      }
    : 'all';

/** Replaces the row with the same id or adds it at the end. */
export const withRow = <T extends { id: string }>(rows: T[], row: T): T[] =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];

export const nextOrder = (rows: Array<{ sortOrder: number }>) => Math.max(-1, ...rows.map((r) => r.sortOrder)) + 1;

/** The row to change; undefined for a new one. */
export function findOld<T extends { id: string }>(rows: T[], args: Args, kind: string): T | undefined {
  if (!has(args, 'id')) return undefined;
  const row = rows.find((r) => r.id === args.id);
  if (!row) throw new ToolError(`There is no ${kind} with the id "${String(args.id)}".`);
  return row;
}
