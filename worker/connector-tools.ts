import type {
  Account,
  AccountGroup,
  AppDataSnapshot,
  Bookmark,
  Category,
  RepeatRule,
  Transaction,
  TransactionType,
} from '../src/types/finance';
import { localName, localizeNames, nameKey, type NameKind } from '../src/i18n/defaultNames';
import {
  buildInstallmentTransactions,
  computeAccountsSummary,
  computeMainValues,
  convertMainCurrency,
  getFeeInTxCurrency,
  resumeRepeatRule,
} from '../src/utils/accounting';
import { removeCategory } from '../src/utils/categories';
import { CLOUD_TABLES, readSnapshot, toSettingsRow } from '../src/utils/cloudRows';
import { removeAccount, withTagNames } from '../src/utils/edits';
import { getCurrencySymbol, getFinancialMonthOf, uid } from '../src/utils/format';
import { withBudget } from '../src/utils/repair';
import { SYNC_TABLES } from '../src/utils/sync';
import type { Env } from './http';
import { OWNER_UTC_OFFSET_HOURS, readRows, writeRows, type TransactionFilter } from './state';

export type ToolLevel = 'read' | 'write' | 'full';
type Args = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  /** What the owner must allow: `full` is for everything that deletes or rewrites. */
  level: ToolLevel;
  inputSchema: object;
  run: (env: Env, args: Args) => Promise<object>;
}

/** A refusal Claude can act on; any other error stays in the log. */
export class ToolError extends Error {}

/** The owner's day decides what "today" is; the Worker itself runs in UTC. */
const TIME_ZONE = 'Europe/Istanbul';
const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date());

/** The owner's day (YYYY-MM-DD) of an entry: the same rule as the day filter of `readRows`. */
function dayOf(isoDate: string): string {
  const time = Date.parse(isoDate);
  return (Number.isNaN(time) ? isoDate : new Date(time + OWNER_UTC_OFFSET_HOURS * 3_600_000).toISOString()).slice(0, 10);
}

// --- reading and writing

/** With 'balances' the entries have only the fields that balances need, so `edit` must never write them back. */
async function load(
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
async function edit<T extends object>(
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

// --- arguments

const has = (args: Args, key: string) => args[key] !== undefined;

function toText(value: unknown, name: string, max = 200): string {
  if (typeof value !== 'string' || value.length > max) throw new ToolError(`${name} must be a text of at most ${max} characters.`);
  return value.trim();
}

function toName(value: unknown, name = 'name'): string {
  const text = toText(value, name, 100);
  if (!text) throw new ToolError(`${name} is required.`);
  return text;
}

function toNumber(value: unknown, name: string, min: number, max = 1e12): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new ToolError(`${name} must be a number from ${min} to ${max}.`);
  }
  return value;
}

/** Money: two decimals, as everywhere in the app. */
const toMoney = (value: unknown, name: string, min = 0.01) => Math.round(toNumber(value, name, min) * 100) / 100;

function toWhole(value: unknown, name: string, min: number, max: number): number {
  const n = toNumber(value, name, min, max);
  if (!Number.isInteger(n)) throw new ToolError(`${name} must be a whole number.`);
  return n;
}

function toFlag(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new ToolError(`${name} must be true or false.`);
  return value;
}

function toDate(value: unknown, name: string): string {
  const text = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
  const date = new Date(`${text}T12:00:00.000Z`);
  if (!text || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(text)) {
    throw new ToolError(`${name} must be a real date as YYYY-MM-DD.`);
  }
  return text;
}

function toChoice<T extends string>(value: unknown, name: string, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new ToolError(`${name} must be one of: ${choices.join(', ')}.`);
  return value as T;
}

function toList(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || !value.length || value.length > max) {
    throw new ToolError(`${name} must be a list of 1 to ${max} entries.`);
  }
  return value;
}

const toIds = (value: unknown): string[] => [...new Set(toList(value, 'ids', 200).map((id) => toText(id, 'id')))];

function toObject(value: unknown, name: string): Args {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolError(`${name} must be an object.`);
  return value as Args;
}

const toTags = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 20) throw new ToolError('tags must be a list of at most 20 names.');
  return [...new Set(value.map((tag) => toName(tag, 'tag')))];
};

const TYPES = ['income', 'expense', 'transfer'] as const;
const FREQUENCIES = ['daily', 'weekly', 'biweekly', 'monthly', 'yearly'] as const;
const PERIODS = ['weekly', 'monthly', 'annually'] as const;
const GROUP_TYPES = ['cash', 'bank', 'card', 'savings', 'other'] as const;

const fold = (text: string) => text.trim().toLocaleLowerCase('tr');

/** The row with this id, or the only one with this name. */
function find<T extends { id: string }>(rows: T[], ref: unknown, kind: string, namesOf: (row: T) => string[]): T {
  const text = toText(ref, kind);
  const byId = rows.find((row) => row.id === text);
  if (byId) return byId;
  const matches = rows.filter((row) => namesOf(row).some((name) => fold(name) === fold(text)));
  if (matches.length === 1) return matches[0];
  const list = (matches.length ? matches : rows).slice(0, 40).map((row) => `${namesOf(row).at(-1)} (${row.id})`);
  throw new ToolError(`${matches.length ? 'Several entries match' : 'There is no'} ${kind} "${text}". Choose one: ${list.join('; ')}`);
}

/** The name in both languages; the shown one is the last. */
const namesIn = (kind: NameKind, name: string) => [localName(kind, name, 'en'), localName(kind, name, 'tr'), name];
const findAccount = (data: AppDataSnapshot, ref: unknown, name = 'account') =>
  find(data.accounts, ref, name, (a) => namesIn('account', a.name));

const categoryLabel = (data: AppDataSnapshot, category: Category): string => {
  const parent = data.categories.find((c) => c.id === category.parentId);
  return parent ? `${parent.name} > ${category.name}` : category.name;
};

function findCategory(data: AppDataSnapshot, ref: unknown, type?: TransactionType): Category {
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

function toCurrency(data: AppDataSnapshot, value: unknown): string {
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
function toEntryFields(data: AppDataSnapshot, args: Args, old?: EntryFields): EntryFields {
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

function toTransactions(data: AppDataSnapshot, args: Args): Transaction[] {
  const { fee, ...fields } = toEntryFields(data, args);
  const base = {
    ...fields,
    date: `${toDate(args.date, 'date')}T12:00:00.000Z`,
    ...computeMainValues({ amount: fields.amount, currency: fields.currency, fee }, data.settings),
    isImportant: has(args, 'important') ? toFlag(args.important, 'important') : false,
    photoUrl: null,
  };
  if (has(args, 'installments')) return buildInstallmentTransactions(base, toWhole(args.installments, 'installments', 2, 60));
  return [{ ...base, id: uid(), repeatRuleId: null, createdAt: new Date().toISOString() }];
}

function changeTransaction(data: AppDataSnapshot, args: Args): Transaction {
  const old = data.transactions.find((tx) => tx.id === args.id);
  if (!old) throw new ToolError(`There is no transaction with the id "${String(args.id)}".`);
  const { fee, ...fields } = toEntryFields(data, args, { ...old, fee: getFeeInTxCurrency(old, data.settings) });
  const date = has(args, 'date') ? toDate(args.date, 'date') : null;
  return {
    ...old,
    ...fields,
    date: date && date !== dayOf(old.date) ? `${date}T12:00:00.000Z` : old.date,
    ...computeMainValues({ amount: fields.amount, currency: fields.currency, fee }, data.settings, old),
    isImportant: has(args, 'important') ? toFlag(args.important, 'important') : old.isImportant,
  };
}

/** An entry with names instead of ids; empty fields are left out to keep long lists short. */
function describe(data: AppDataSnapshot, entry: Partial<Omit<Transaction, 'accountId'>> & { accountId?: string | null }): object {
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

const describeRule = (data: AppDataSnapshot, rule: RepeatRule): object => ({
  id: rule.id,
  active: rule.active,
  frequency: rule.frequency,
  interval_count: rule.intervalCount,
  next_date: rule.nextDate,
  end_date: rule.endDate ?? null,
  entry: { ...describe(data, rule.template), ...(rule.template.fee ? { fee: rule.template.fee } : {}) },
});

const sum = (values: number[]) => values.reduce((total, value) => total + Math.round(value * 100), 0) / 100;

const totalsOf = (transactions: Transaction[]) => {
  const of = (type: TransactionType) => sum(transactions.filter((tx) => tx.type === type).map((tx) => tx.mainAmount));
  const [income, expense] = [of('income'), of('expense')];
  return { income, expense, net: sum([income, -expense]) };
};

/** The database picks the days, because reading every entry takes most of the CPU time a request may use. */
const toRange = (args: Args): TransactionFilter =>
  has(args, 'from') || has(args, 'to')
    ? {
        from: has(args, 'from') ? toDate(args.from, 'from') : '',
        to: has(args, 'to') ? toDate(args.to, 'to') : '9999-12-31',
      }
    : 'all';

/** Replaces the row with the same id or adds it at the end. */
const withRow = <T extends { id: string }>(rows: T[], row: T): T[] =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];

const nextOrder = (rows: Array<{ sortOrder: number }>) => Math.max(-1, ...rows.map((r) => r.sortOrder)) + 1;

/** The row to change; undefined for a new one. */
function findOld<T extends { id: string }>(rows: T[], args: Args, kind: string): T | undefined {
  if (!has(args, 'id')) return undefined;
  const row = rows.find((r) => r.id === args.id);
  if (!row) throw new ToolError(`There is no ${kind} with the id "${String(args.id)}".`);
  return row;
}

// --- schemas

const str = (description?: string) => ({ type: 'string', ...(description && { description }) });
const num = (description?: string) => ({ type: 'number', ...(description && { description }) });
const flag = (description?: string) => ({ type: 'boolean', ...(description && { description }) });
const oneOf = (values: readonly string[], description?: string) => ({ type: 'string', enum: values, ...(description && { description }) });
const list = (items: object, description?: string) => ({ type: 'array', items, ...(description && { description }) });
const object = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

const DATE = 'YYYY-MM-DD';
const ID = 'id of the entry to change; leave it out to create a new one';
const ENTRY_FIELDS = {
  type: oneOf(TYPES),
  amount: num('positive, in `currency`'),
  currency: str('ISO code; default: the currency of the account'),
  account: str('id or name; for a transfer the source'),
  to_account: str('id or name; transfers only'),
  category: str('id, name or "Parent > Child"; income and expense only'),
  note: str('short title, such as the shop'),
  description: str('longer text'),
  tags: list({ type: 'string' }, 'tag names; new ones are created'),
  fee: num('transfer fee, in `currency`'),
};
const TRANSACTION_FIELDS = { date: str(DATE), ...ENTRY_FIELDS, important: flag() };

// --- tools

export const TOOLS: Tool[] = [
  {
    name: 'get_overview',
    title: 'Overview',
    description:
      "Today's date, currencies with rates, total assets and debts, every account with its balance, account groups, categories, tags and budgets. For cards: payable is the closed statement, outstanding is not billed yet.",
    level: 'read',
    inputSchema: object({}),
    run: async (env) => {
      const { data } = await load(env, 'balances');
      const day = today();
      const { settings } = data;
      const summary = computeAccountsSummary(
        data.accountGroups,
        data.accounts,
        data.transactions,
        settings,
        new Date(`${day}T12:00:00.000Z`)
      );
      return {
        today: day,
        main_currency: settings.mainCurrency,
        other_currencies: settings.subCurrencies.map((s) => ({ code: s.code, rate_to_main: s.rateToMain })),
        month_starts_on_day: settings.monthlyStartDay,
        totals_in_main_currency: { assets: summary.assets, debts: summary.liabilities, net: summary.total },
        transaction_count: data.transactions.length,
        account_groups: data.accountGroups.map((g) => ({ id: g.id, name: g.name, type: g.groupType })),
        accounts: data.accounts.map((a) => {
          const { balance, balancePayable, outstBalance, group } = summary.byAccountId[a.id];
          return {
            id: a.id,
            name: a.name,
            group: group?.name,
            currency: a.currency,
            balance,
            ...(group?.groupType === 'card' && {
              payable: balancePayable,
              outstanding: outstBalance,
              settlement_day: a.settlementDay,
              payment_day: a.paymentDay,
            }),
            ...(!a.includeInTotals && { in_totals: false }),
            ...(a.note && { note: a.note }),
          };
        }),
        categories: data.categories
          .filter((c) => !c.parentId)
          .map((c) => ({
            id: c.id,
            type: c.type,
            name: c.name,
            subcategories: data.categories.filter((s) => s.parentId === c.id).map((s) => ({ id: s.id, name: s.name })),
          })),
        tags: data.tags.map((tag) => ({ id: tag.id, name: tag.name })),
        budgets: data.budgets.map((b) => {
          const category = data.categories.find((c) => c.id === b.categoryId);
          return { id: b.id, category: category ? categoryLabel(data, category) : null, period: b.period, amount: b.amount };
        }),
      };
    },
  },
  {
    name: 'search_transactions',
    title: 'Search transactions',
    description:
      'Transactions that match every given filter, newest first, with their count and totals in the main currency. A main category also finds its subcategories.',
    level: 'read',
    inputSchema: object({
      from: str(DATE),
      to: str(DATE),
      type: oneOf(TYPES),
      account: str('id or name, on either side'),
      category: str('id, name or "Parent > Child"'),
      text: str('part of the note or description'),
      tag: str(),
      min_amount: num(),
      max_amount: num(),
      limit: num('1-200, default 50'),
      offset: num('entries to skip'),
    }),
    run: async (env, args) => {
      const { data } = await load(env, toRange(args));
      const type = has(args, 'type') ? toChoice(args.type, 'type', TYPES) : null;
      const accountId = has(args, 'account') ? findAccount(data, args.account).id : null;
      const categoryId = has(args, 'category') ? findCategory(data, args.category).id : null;
      const text = has(args, 'text') ? fold(toText(args.text, 'text')) : '';
      const tag = has(args, 'tag') ? toText(args.tag, 'tag') : null;
      const min = has(args, 'min_amount') ? toNumber(args.min_amount, 'min_amount', 0) : 0;
      const max = has(args, 'max_amount') ? toNumber(args.max_amount, 'max_amount', 0) : Infinity;
      const limit = has(args, 'limit') ? toWhole(args.limit, 'limit', 1, 200) : 50;
      const offset = has(args, 'offset') ? toWhole(args.offset, 'offset', 0, 1e7) : 0;

      const found = data.transactions.filter(
        (tx) =>
          (!type || tx.type === type) &&
          (!accountId || tx.accountId === accountId || tx.toAccountId === accountId) &&
          (!categoryId || tx.categoryId === categoryId || tx.subcategoryId === categoryId) &&
          (!text || fold(tx.note).includes(text) || fold(tx.description).includes(text)) &&
          (tag === null || tx.tags.some((name) => nameKey('tag', name) === nameKey('tag', tag))) &&
          tx.amount >= min &&
          tx.amount <= max
      );
      return {
        count: found.length,
        totals_in_main_currency: totalsOf(found),
        transactions: found.slice(offset, offset + limit).map((tx) => describe(data, tx)),
        ...(found.length > offset + limit && { next_offset: offset + limit }),
      };
    },
  },
  {
    name: 'get_stats',
    title: 'Statistics',
    description:
      'Income and expense of a period in the main currency, grouped, largest first. Transfers and their fees are not counted. "month" is the owner\'s financial month (month_starts_on_day).',
    level: 'read',
    inputSchema: object(
      { from: str(DATE), to: str(DATE), group_by: oneOf(['category', 'subcategory', 'account', 'month', 'day', 'note', 'tag']) },
      ['from', 'to', 'group_by']
    ),
    run: async (env, args) => {
      const groupBy = toChoice(args.group_by, 'group_by', ['category', 'subcategory', 'account', 'month', 'day', 'note', 'tag'] as const);
      const { data } = await load(env, { from: toDate(args.from, 'from'), to: toDate(args.to, 'to') });
      const categories = new Map(data.categories.map((c) => [c.id, c]));
      const accounts = new Map(data.accounts.map((a) => [a.id, a.name]));
      const keysOf = (tx: Transaction): string[] => {
        const category = categories.get((groupBy === 'subcategory' && tx.subcategoryId) || tx.categoryId || '');
        switch (groupBy) {
          case 'category':
          case 'subcategory':
            return [category ? categoryLabel(data, category) : '(none)'];
          case 'account':
            return [accounts.get(tx.accountId) ?? '(none)'];
          case 'month': {
            const { year, month } = getFinancialMonthOf(new Date(`${dayOf(tx.date)}T12:00:00.000Z`), data.settings.monthlyStartDay);
            return [`${year}-${String(month + 1).padStart(2, '0')}`];
          }
          case 'day':
            return [dayOf(tx.date)];
          case 'note':
            return [tx.note || '(none)'];
          case 'tag':
            return tx.tags.length ? tx.tags : ['(none)'];
        }
      };
      const found = data.transactions.filter((tx) => tx.type !== 'transfer');
      const groups = new Map<string, Transaction[]>();
      for (const tx of found) {
        for (const key of keysOf(tx)) {
          const group = groups.get(key);
          if (group) group.push(tx);
          else groups.set(key, [tx]);
        }
      }
      const rows = [...groups].map(([key, group]) => ({ [groupBy]: key, ...totalsOf(group), count: group.length }));
      return {
        currency: data.settings.mainCurrency,
        totals: totalsOf(found),
        groups: rows.sort((a, b) => b.expense + b.income - a.expense - a.income).slice(0, 400),
      };
    },
  },
  {
    name: 'list_repeat_rules_and_bookmarks',
    title: 'Repeat rules and bookmarks',
    description: 'Entries that repeat by themselves, and the saved templates (bookmarks).',
    level: 'read',
    inputSchema: object({}),
    run: async (env) => {
      const { data } = await load(env, 'none');
      return {
        repeat_rules: data.repeatRules.map((rule) => describeRule(data, rule)),
        bookmarks: data.bookmarks.map((bookmark) => describe(data, bookmark)),
      };
    },
  },
  {
    name: 'add_transactions',
    title: 'Add transactions',
    description:
      'Adds up to 50 entries at once. With installments the amount is the whole price; it is split into that many monthly entries. Look for the same entry first when it may already be there.',
    level: 'write',
    inputSchema: object(
      {
        transactions: list(
          object({ ...TRANSACTION_FIELDS, installments: num('2-60 months') }, ['type', 'date', 'amount', 'account'])
        ),
      },
      ['transactions']
    ),
    run: (env, args) => {
      const entries = toList(args.transactions, 'transactions', 50).map((entry) => toObject(entry, 'transaction'));
      return edit(env, 'none', (data) => {
        const added = entries.flatMap((entry) => toTransactions(data, entry));
        const tags = withTagNames(data.tags, added.flatMap((tx) => tx.tags));
        return {
          data: { ...data, tags, transactions: added },
          result: { added: added.map((tx) => describe(data, tx)) },
        };
      });
    },
  },
  {
    name: 'update_transactions',
    title: 'Change transactions',
    description:
      'Changes up to 50 entries. Give the id and only the fields that change; the stored exchange rate stays unless the currency changes. An empty category removes it. Each installment is an entry of its own.',
    level: 'write',
    inputSchema: object({ transactions: list(object({ id: str(), ...TRANSACTION_FIELDS }, ['id'])) }, ['transactions']),
    run: (env, args) => {
      const entries = toList(args.transactions, 'transactions', 50).map((entry) => toObject(entry, 'transaction'));
      const ids = entries.map((entry) => toText(entry.id, 'id'));
      if (new Set(ids).size !== ids.length) throw new ToolError('The same id is given twice.');
      return edit(env, ids, (data) => {
        const changed = entries.map((entry) => changeTransaction(data, entry));
        const tags = withTagNames(data.tags, changed.flatMap((tx) => tx.tags));
        return {
          data: { ...data, tags, transactions: changed },
          result: { changed: changed.map((tx) => describe(data, tx)) },
        };
      });
    },
  },
  {
    name: 'save_account',
    title: 'Save an account',
    description:
      'Creates or changes an account. A new one needs name and group. Balances follow from the transactions: to correct one, change initial_balance or add an entry. A card debt at the start is a negative initial_balance.',
    level: 'write',
    inputSchema: object({
      id: str(ID),
      name: str(),
      group: str('account group, id or name'),
      currency: str('ISO code'),
      initial_balance: num(),
      include_in_totals: flag(),
      settlement_day: num('cards: statement day 1-31'),
      payment_day: num('cards: payment day 1-31'),
      note: str(),
    }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const old = findOld(data.accounts, args, 'account');
        const account: Account = {
          ...(old ?? { linkedAccountId: null, settlementDay: null, paymentDay: null, sortOrder: nextOrder(data.accounts) }),
          id: old?.id ?? uid(),
          name: has(args, 'name') || !old ? toName(args.name) : old.name,
          groupId: has(args, 'group') || !old ? find(data.accountGroups, args.group, 'account group', (g) => namesIn('accountGroup', g.name)).id : old.groupId,
          currency: has(args, 'currency') ? toCurrency(data, args.currency) : (old?.currency ?? data.settings.mainCurrency),
          initialBalance: has(args, 'initial_balance') ? toMoney(args.initial_balance, 'initial_balance', -1e12) : (old?.initialBalance ?? 0),
          includeInTotals: has(args, 'include_in_totals') ? toFlag(args.include_in_totals, 'include_in_totals') : (old?.includeInTotals ?? true),
        };
        if (has(args, 'settlement_day')) account.settlementDay = toWhole(args.settlement_day, 'settlement_day', 1, 31);
        if (has(args, 'payment_day')) account.paymentDay = toWhole(args.payment_day, 'payment_day', 1, 31);
        if (has(args, 'note')) account.note = toText(args.note, 'note', 500);
        return { data: { ...data, accounts: withRow(data.accounts, account) }, result: { saved: { id: account.id, name: account.name } } };
      }),
  },
  {
    name: 'save_account_group',
    title: 'Save an account group',
    description: 'Creates or changes a group of accounts. Accounts in a group of type "card" work as credit cards.',
    level: 'write',
    inputSchema: object({ id: str(ID), name: str(), type: oneOf(GROUP_TYPES) }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const old = findOld(data.accountGroups, args, 'account group');
        const group: AccountGroup = {
          id: old?.id ?? uid(),
          name: has(args, 'name') || !old ? toName(args.name) : old.name,
          groupType: has(args, 'type') || !old ? toChoice(args.type, 'type', GROUP_TYPES) : old.groupType,
          sortOrder: old?.sortOrder ?? nextOrder(data.accountGroups),
        };
        return { data: { ...data, accountGroups: withRow(data.accountGroups, group) }, result: { saved: group } };
      }),
  },
  {
    name: 'save_category',
    title: 'Save a category',
    description: 'Creates or changes a category. With parent it is a subcategory; there is one level only. The type of an existing one stays.',
    level: 'write',
    inputSchema: object({
      id: str(ID),
      name: str(),
      type: oneOf(['income', 'expense'], 'for a new main category'),
      parent: str('main category, id or name'),
      icon: str('one emoji'),
      color: str('#rrggbb'),
    }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const old = findOld(data.categories, args, 'category');
        const mains = data.categories.filter((c) => !c.parentId && c.id !== old?.id && (!old || c.type === old.type));
        const parent = has(args, 'parent') ? find(mains, args.parent, 'main category', (c) => namesIn('category', c.name)) : null;
        if (parent && old && data.categories.some((c) => c.parentId === old.id)) {
          throw new ToolError('This category has subcategories, so it cannot become one itself.');
        }
        const color = has(args, 'color') ? toText(args.color, 'color') : (old?.color ?? parent?.color ?? '#ef5350');
        if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ToolError('color must look like #ef5350.');
        // Entries keep their main category beside the subcategory, so moving one would leave them behind
        if (old && parent && old.parentId !== parent.id) {
          throw new ToolError('An existing category cannot move to another place. Create a new one and move the entries with delete_items.');
        }
        const category: Category = {
          id: old?.id ?? uid(),
          type: old?.type ?? parent?.type ?? toChoice(args.type, 'type', ['income', 'expense'] as const),
          name: has(args, 'name') || !old ? toName(args.name) : old.name,
          icon: has(args, 'icon') ? toText(args.icon, 'icon', 16) : (old?.icon ?? parent?.icon ?? '📌'),
          color,
          parentId: old ? old.parentId : (parent?.id ?? null),
          sortOrder: old?.sortOrder ?? nextOrder(data.categories),
        };
        return {
          data: { ...data, categories: withRow(data.categories, category) },
          result: { saved: { id: category.id, type: category.type, name: categoryLabel(data, category) } },
        };
      }),
  },
  {
    name: 'save_tag',
    title: 'Save a tag',
    description: 'Creates or changes a tag. Entries keep the name they were saved with.',
    level: 'write',
    inputSchema: object({ id: str(ID), name: str(), color: str('#rrggbb') }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const old = findOld(data.tags, args, 'tag');
        const name = has(args, 'name') || !old ? toName(args.name) : old.name;
        if (data.tags.some((tag) => tag.id !== old?.id && nameKey('tag', tag.name) === nameKey('tag', name))) throw new ToolError(`The tag "${name}" exists already.`);
        const color = has(args, 'color') ? toText(args.color, 'color') : (old?.color ?? '#71717a');
        if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ToolError('color must look like #ef5350.');
        const tag = { id: old?.id ?? uid(), name, color };
        return { data: { ...data, tags: withRow(data.tags, tag) }, result: { saved: tag } };
      }),
  },
  {
    name: 'save_budget',
    title: 'Save a budget',
    description: 'Sets the budget of an expense category, or the overall budget without a category. There is one per category; saving again replaces it.',
    level: 'write',
    inputSchema: object(
      { category: str('id, name or "Parent > Child"'), period: oneOf(PERIODS, 'default: monthly'), amount: num('in the main currency') },
      ['amount']
    ),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const category = args.category ? findCategory(data, args.category, 'expense') : null;
        const budget = {
          id: uid(),
          categoryId: category?.id ?? null,
          period: has(args, 'period') ? toChoice(args.period, 'period', PERIODS) : ('monthly' as const),
          amount: toMoney(args.amount, 'amount'),
        };
        const label = category ? categoryLabel(data, category) : null;
        return {
          data: { ...data, budgets: withBudget(data.budgets, budget) },
          result: { saved: { category: label, period: budget.period, amount: budget.amount } },
        };
      }),
  },
  {
    name: 'save_repeat_rule',
    title: 'Save a repeat rule',
    description:
      'Creates or changes an entry that repeats by itself. The app adds the due entries when it is opened, starting with next_date; a past date adds the missed ones too. active: false pauses it.',
    level: 'write',
    inputSchema: object({
      id: str(ID),
      frequency: oneOf(FREQUENCIES),
      interval_count: num('every n periods, default 1'),
      next_date: str(DATE),
      end_date: { type: ['string', 'null'], description: `${DATE}; null for no end` },
      active: flag(),
      ...ENTRY_FIELDS,
    }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const old = findOld(data.repeatRules, args, 'repeat rule');
        const { fee, ...fields } = toEntryFields(data, args, old && { ...old.template, fee: old.template.fee ?? 0 });
        const nextDate = has(args, 'next_date') || !old ? toDate(args.next_date, 'next_date') : old.nextDate;
        const isActive = has(args, 'active') ? toFlag(args.active, 'active') : (old?.active ?? true);
        let rule: RepeatRule = {
          id: old?.id ?? uid(),
          frequency: has(args, 'frequency') || !old ? toChoice(args.frequency, 'frequency', FREQUENCIES) : old.frequency,
          intervalCount: has(args, 'interval_count') ? toWhole(args.interval_count, 'interval_count', 1, 100) : (old?.intervalCount ?? 1),
          nextDate,
          endDate: args.end_date === null ? null : has(args, 'end_date') ? toDate(args.end_date, 'end_date') : (old?.endDate ?? null),
          active: isActive,
          template: {
            ...fields,
            fee: fee || undefined,
            anchorDay: has(args, 'next_date') || !old ? Number(nextDate.slice(8)) : old.template.anchorDay,
          },
        };
        // As in the app: the dates that passed during a pause are skipped
        if (old && !old.active && isActive && !has(args, 'next_date')) rule = resumeRepeatRule(rule, new Date(`${today()}T12:00:00.000Z`));
        return {
          data: { ...data, tags: withTagNames(data.tags, fields.tags), repeatRules: withRow(data.repeatRules, rule) },
          result: { saved: describeRule(data, rule) },
        };
      }),
  },
  {
    name: 'save_bookmark',
    title: 'Save a bookmark',
    description: 'Creates or changes a template the owner can use for a new entry.',
    level: 'write',
    inputSchema: object({ id: str(ID), ...ENTRY_FIELDS }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const old = findOld(data.bookmarks, args, 'bookmark');
        const { fee: _fee, ...fields } = toEntryFields(
          data,
          old && !old.accountId && !has(args, 'account') ? { ...args, account: data.accounts[0]?.id } : args,
          old && { ...old, accountId: old.accountId ?? '', fee: 0 }
        );
        const bookmark: Bookmark = { ...fields, id: old?.id ?? uid(), sortOrder: old?.sortOrder ?? nextOrder(data.bookmarks) };
        return {
          data: { ...data, tags: withTagNames(data.tags, fields.tags), bookmarks: withRow(data.bookmarks, bookmark) },
          result: { saved: describe(data, bookmark) },
        };
      }),
  },
  {
    name: 'update_settings',
    title: 'Change settings',
    description:
      'Changes the language, theme, first day of the financial month, or exchange rates. A currency that is not there yet is added. Old entries keep their rate. The passcode can only be changed in the app.',
    level: 'write',
    inputSchema: object({
      language: oneOf(['tr', 'en']),
      theme: oneOf(['dark', 'light']),
      month_starts_on_day: num('1-28'),
      rates: list(object({ code: str('ISO code'), rate_to_main: num('1 unit of it in the main currency') }, ['code', 'rate_to_main'])),
    }),
    run: (env, args) =>
      edit(env, 'none', (data) => {
        const settings = { ...data.settings };
        if (has(args, 'language')) settings.language = toChoice(args.language, 'language', ['tr', 'en'] as const);
        if (has(args, 'theme')) settings.theme = toChoice(args.theme, 'theme', ['dark', 'light'] as const);
        if (has(args, 'month_starts_on_day')) settings.monthlyStartDay = toWhole(args.month_starts_on_day, 'month_starts_on_day', 1, 28);
        for (const item of has(args, 'rates') ? toList(args.rates, 'rates', 30) : []) {
          const { code: rawCode, rate_to_main } = toObject(item, 'rate');
          const code = toText(rawCode, 'code').toUpperCase();
          if (!/^[A-Z]{3}$/.test(code) || code === settings.mainCurrency) throw new ToolError(`"${code}" cannot get a rate.`);
          const rateToMain = toNumber(rate_to_main, 'rate_to_main', 1e-6, 1e9);
          const isKnown = settings.subCurrencies.some((s) => s.code === code);
          settings.subCurrencies = isKnown
            ? settings.subCurrencies.map((s) => (s.code === code ? { ...s, rateToMain } : s))
            : [...settings.subCurrencies, { code, symbol: getCurrencySymbol(code), rateToMain }];
        }
        return {
          data: { ...data, settings },
          result: {
            language: settings.language,
            theme: settings.theme,
            month_starts_on_day: settings.monthlyStartDay,
            rates: settings.subCurrencies.map((s) => ({ code: s.code, rate_to_main: s.rateToMain })),
          },
        };
      }),
  },
  {
    name: 'delete_transactions',
    title: 'Delete transactions',
    description: 'Deletes up to 200 entries for good. With whole_installment_groups every installment of the same purchase goes too.',
    level: 'full',
    inputSchema: object({ ids: list({ type: 'string' }), whole_installment_groups: flag('default: false') }, ['ids']),
    run: (env, args) => {
      const ids = toIds(args.ids);
      const wholeGroups = has(args, 'whole_installment_groups') && toFlag(args.whole_installment_groups, 'whole_installment_groups');
      return edit(env, 'all', (data) => {
        const byId = new Map(data.transactions.map((tx) => [tx.id, tx]));
        const missing = ids.filter((id) => !byId.has(id));
        if (missing.length) throw new ToolError(`Nothing was deleted, because these ids do not exist: ${missing.join(', ')}`);
        const groups = new Set(wholeGroups ? ids.map((id) => byId.get(id)!.installmentGroupId).filter(Boolean) : []);
        const isDeleted = (tx: Transaction) => ids.includes(tx.id) || groups.has(tx.installmentGroupId);
        const deleted = data.transactions.filter(isDeleted);
        return {
          data: { ...data, transactions: data.transactions.filter((tx) => !isDeleted(tx)) },
          result: { deleted_count: deleted.length, deleted: deleted.slice(0, 200).map((tx) => describe(data, tx)) },
        };
      });
    },
  },
  {
    name: 'delete_items',
    title: 'Delete accounts, categories and other items',
    description:
      'Deletes items of one kind for good. An account takes all its entries with it, which needs delete_entries: true. A main category takes its subcategories with it; their entries stay without a category, or move to move_entries_to. A group must be empty.',
    level: 'full',
    inputSchema: object(
      {
        kind: oneOf(['account', 'account_group', 'category', 'tag', 'budget', 'repeat_rule', 'bookmark']),
        ids: list({ type: 'string' }),
        delete_entries: flag('accounts: also delete their entries'),
        move_entries_to: str('categories: id or name of the category that takes the entries'),
      },
      ['kind', 'ids']
    ),
    run: (env, args) => {
      const kind = toChoice(args.kind, 'kind', ['account', 'account_group', 'category', 'tag', 'budget', 'repeat_rule', 'bookmark'] as const);
      const ids = toIds(args.ids);
      const table = (
        {
          account: 'accounts',
          account_group: 'accountGroups',
          category: 'categories',
          tag: 'tags',
          budget: 'budgets',
          repeat_rule: 'repeatRules',
          bookmark: 'bookmarks',
        } as const
      )[kind];
      return edit(env, kind === 'account' || kind === 'category' ? 'all' : 'none', (data) => {
        const rows: Array<{ id: string }> = data[table];
        const missing = ids.filter((id) => !rows.some((row) => row.id === id));
        if (missing.length) throw new ToolError(`Nothing was deleted, because these ids do not exist: ${missing.join(', ')}`);

        let next = data;
        if (kind === 'account') {
          next = ids.reduce(removeAccount, data);
          const entries = data.transactions.length - next.transactions.length;
          const rules = data.repeatRules.length - next.repeatRules.length;
          if ((entries || rules) && args.delete_entries !== true) {
            throw new ToolError(
              `Nothing was deleted. This would also delete ${entries} transactions and ${rules} repeat rules. Ask the owner, then call it with delete_entries: true.`
            );
          }
          return { data: next, result: { deleted_count: ids.length, deleted_transactions: entries, deleted_repeat_rules: rules } as object };
        }
        if (kind === 'category') {
          const target = args.move_entries_to ? findCategory(data, args.move_entries_to) : null;
          for (const id of ids) {
            const category = data.categories.find((c) => c.id === id)!;
            if (target && (target.type !== category.type || ids.includes(target.id) || ids.includes(target.parentId ?? ''))) {
              throw new ToolError('move_entries_to must be a category of the same type that is not deleted itself.');
            }
            next = removeCategory(next, id, target?.id ?? null);
          }
          return { data: next, result: { deleted_count: data.categories.length - next.categories.length } };
        }
        if (kind === 'account_group' && data.accounts.some((a) => ids.includes(a.groupId))) {
          throw new ToolError('Nothing was deleted, because there are accounts in this group. Move or delete them first.');
        }
        next = { ...data, [table]: rows.filter((row) => !ids.includes(row.id)) };
        return { data: next, result: { deleted_count: ids.length } };
      });
    },
  },
  {
    name: 'change_main_currency',
    title: 'Change the main currency',
    description:
      'Makes another currency the main one and converts every total, budget and rate. It rewrites all entries, so ask the owner first. rate: how much 1 unit of the new currency is in the current main currency.',
    level: 'full',
    inputSchema: object({ code: str('ISO code'), rate: num() }, ['code', 'rate']),
    run: (env, args) =>
      edit(env, 'all', (data) => {
        const code = toText(args.code, 'code').toUpperCase();
        if (!/^[A-Z]{3}$/.test(code) || code === data.settings.mainCurrency) throw new ToolError(`"${code}" cannot become the main currency.`);
        const next = convertMainCurrency(data, code, toNumber(args.rate, 'rate', 1e-6, 1e9));
        return { data: next, result: { main_currency: code, converted_transactions: next.transactions.length } };
      }),
  },
];
