import type {
  Account,
  AccountGroup,
  AppDataSnapshot,
  Bookmark,
  Budget,
  Category,
  Goal,
  RepeatRule,
  Tag,
  Transaction,
  UserSettings,
} from '../types/finance';
import type { SyncTable } from './sync';

/** Cloud rows (snake_case) and snapshots (camelCase); used by the app and by the Worker for Claude. */

export type CloudRow = Record<string, unknown>;
export interface CloudState {
  revision: number;
  settings: CloudRow | null;
  rows: Record<string, CloudRow[]>;
}

type SnakeCase<S extends string> = S extends `${infer First}${infer Rest}`
  ? `${First extends Lowercase<First> ? First : `_${Lowercase<First>}`}${SnakeCase<Rest>}`
  : S;
/** What D1 keeps for a value: 0 / 1 for a boolean, JSON text for a list or an object, null for a missing one. */
type Stored<V> = V extends undefined ? null : V extends boolean ? number : V extends object ? string : V;
/** The row of a snapshot type. The columns are typed here, not checked: the Worker reads them from fixed tables. */
type RowOf<T> = { [K in keyof T & string as SnakeCase<K>]-?: Stored<T[K]> };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The list in a JSON column, exactly as it was saved; empty when the text is not a list. */
function parseList<T>(text: string): T[] {
  const value = parseJson(text);
  return Array.isArray(value) ? (value as T[]) : [];
}

/** The object in a JSON column, exactly as it was saved; null when the text is not an object. */
function parseObject<T extends object>(text: string): T | null {
  const value = parseJson(text);
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as T) : null;
}

/**
 * The snapshot in the cloud rows; null only when the cloud is really empty. A broken JSON column does not stop the rest
 * from loading: a list becomes empty, and a repeat rule without a readable template is left out, because it cannot run.
 */
export function readSnapshot({ settings: settingsRow, rows }: CloudState): AppDataSnapshot | null {
  if (!settingsRow && rows.accounts.length === 0) return null;

  const s = settingsRow as RowOf<UserSettings> | null;
  // A Worker from before a new table does not send it
  const rowsOf = <T>(table: string) => (rows[table] ?? []) as Array<RowOf<T>>;
  const bySortOrder = (a: { sort_order: number }, b: { sort_order: number }) => a.sort_order - b.sort_order;
  const byNewest = (a: { date: string }, b: { date: string }) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

  const settings: UserSettings = s
    ? {
        language: s.language,
        theme: s.theme,
        accentColor: s.accent_color,
        mainCurrency: s.main_currency,
        subCurrencies: parseList(s.sub_currencies),
        monthlyStartDay: s.monthly_start_day,
        carryOver: Boolean(s.carry_over),
        passcodeHash: s.passcode_hash,
        alarmEnabled: Boolean(s.alarm_enabled),
        alarmTime: s.alarm_time,
        copyPasteEnabled: Boolean(s.copy_paste_enabled),
        autoRates: typeof s.auto_rates === 'number' ? Boolean(s.auto_rates) : null,
        ratesDate: s.rates_date ?? null,
      }
    : {
        language: 'tr',
        theme: 'dark',
        accentColor: '#ef5350',
        mainCurrency: 'TRY',
        subCurrencies: [],
        monthlyStartDay: 1,
        carryOver: false,
        passcodeHash: null,
        alarmEnabled: false,
        alarmTime: '21:00',
        copyPasteEnabled: true,
      };

  const accountGroups: AccountGroup[] = rowsOf<AccountGroup>('account_groups').sort(bySortOrder).map((r) => ({
    id: r.id,
    name: r.name,
    groupType: r.group_type,
    sortOrder: r.sort_order,
  }));

  const accounts: Account[] = rowsOf<Account>('accounts').sort(bySortOrder).map((r) => ({
    id: r.id,
    groupId: r.group_id,
    name: r.name,
    currency: r.currency,
    initialBalance: r.initial_balance,
    includeInTotals: Boolean(r.include_in_totals),
    settlementDay: r.settlement_day,
    paymentDay: r.payment_day,
    linkedAccountId: r.linked_account_id,
    note: r.note ?? undefined,
    sortOrder: r.sort_order,
  }));

  const categories: Category[] = rowsOf<Category>('categories').sort(bySortOrder).map((r) => ({
    id: r.id,
    type: r.type,
    name: r.name,
    icon: r.icon,
    color: r.color,
    parentId: r.parent_id,
    sortOrder: r.sort_order,
  }));

  const tags: Tag[] = rowsOf<Tag>('tags').map((r) => ({
    id: r.id,
    name: r.name,
    color: r.color,
  }));

  const transactions: Transaction[] = rowsOf<Transaction>('transactions').sort(byNewest).map((r) => ({
    id: r.id,
    type: r.type,
    date: r.date,
    amount: r.amount,
    currency: r.currency,
    exchangeRate: r.exchange_rate,
    mainAmount: r.main_amount,
    feeAmount: r.fee_amount,
    accountAmount: r.account_amount,
    toAmount: r.to_amount,
    accountId: r.account_id,
    toAccountId: r.to_account_id,
    categoryId: r.category_id,
    subcategoryId: r.subcategory_id,
    note: r.note,
    isImportant: Boolean(r.is_important),
    description: r.description,
    photoUrl: r.photo_url,
    tags: parseList(r.tags),
    installmentGroupId: r.installment_group_id,
    installmentIndex: r.installment_index,
    installmentTotal: r.installment_total,
    repeatRuleId: r.repeat_rule_id,
    createdAt: r.created_at,
  }));

  const bookmarks: Bookmark[] = rowsOf<Bookmark>('bookmarks').sort(bySortOrder).map((r) => ({
    id: r.id,
    type: r.type,
    amount: r.amount,
    currency: r.currency,
    accountId: r.account_id,
    toAccountId: r.to_account_id,
    categoryId: r.category_id,
    subcategoryId: r.subcategory_id,
    note: r.note,
    description: r.description,
    tags: parseList(r.tags),
    sortOrder: r.sort_order,
  }));

  const budgets: Budget[] = rowsOf<Budget>('budgets').map((r) => ({
    id: r.id,
    categoryId: r.category_id,
    period: r.period,
    amount: r.amount,
  }));

  const repeatRules: RepeatRule[] = rowsOf<RepeatRule>('repeat_rules').flatMap((r) => {
    const template = parseObject<RepeatRule['template']>(r.template);
    if (!template) return [];
    return {
      id: r.id,
      frequency: r.frequency,
      intervalCount: r.interval_count,
      nextDate: r.next_date,
      endDate: r.end_date,
      active: Boolean(r.active),
      template,
    };
  });

  const goals: Goal[] = rowsOf<Goal>('goals').sort(bySortOrder).map((r) => ({
    id: r.id,
    name: r.name,
    targetAmount: r.target_amount,
    savedAmount: r.saved_amount,
    targetDate: r.target_date,
    accountId: r.account_id,
    sortOrder: r.sort_order,
  }));

  return {
    version: 1,
    settings,
    accountGroups,
    accounts,
    categories,
    tags,
    transactions,
    bookmarks,
    budgets,
    repeatRules,
    goals,
  };
}

export function toSettingsRow(s: UserSettings): object {
  return {
    language: s.language,
    theme: s.theme,
    accent_color: s.accentColor,
    main_currency: s.mainCurrency,
    sub_currencies: s.subCurrencies ?? [],
    monthly_start_day: s.monthlyStartDay,
    carry_over: s.carryOver ?? false,
    passcode_hash: s.passcodeHash ?? null,
    alarm_enabled: s.alarmEnabled ?? false,
    alarm_time: s.alarmTime ?? '21:00',
    copy_paste_enabled: s.copyPasteEnabled ?? true,
    auto_rates: s.autoRates ?? null,
    rates_date: s.ratesDate ?? null,
  };
}

/** Cloud table and column mapping per snapshot collection. */
export const CLOUD_TABLES: { [T in SyncTable]: { name: string; toRow: (row: AppDataSnapshot[T][number]) => object } } = {
  accountGroups: {
    name: 'account_groups',
    toRow: (g: AccountGroup) => ({
      id: g.id,
      name: g.name,
      group_type: g.groupType,
      sort_order: g.sortOrder,
    }),
  },
  accounts: {
    name: 'accounts',
    toRow: (a: Account) => ({
      id: a.id,
      group_id: a.groupId,
      name: a.name,
      currency: a.currency,
      initial_balance: a.initialBalance,
      include_in_totals: a.includeInTotals,
      settlement_day: a.settlementDay ?? null,
      payment_day: a.paymentDay ?? null,
      linked_account_id: a.linkedAccountId ?? null,
      note: a.note ?? null,
      sort_order: a.sortOrder,
    }),
  },
  categories: {
    name: 'categories',
    toRow: (c: Category) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      icon: c.icon,
      color: c.color,
      parent_id: c.parentId ?? null,
      sort_order: c.sortOrder,
    }),
  },
  tags: {
    name: 'tags',
    toRow: (t: Tag) => ({
      id: t.id,
      name: t.name,
      color: t.color,
    }),
  },
  repeatRules: {
    name: 'repeat_rules',
    toRow: (r: RepeatRule) => ({
      id: r.id,
      frequency: r.frequency,
      interval_count: r.intervalCount,
      next_date: r.nextDate,
      end_date: r.endDate ?? null,
      active: r.active,
      template: r.template,
    }),
  },
  transactions: {
    name: 'transactions',
    toRow: (t: Transaction) => ({
      id: t.id,
      type: t.type,
      date: t.date,
      amount: t.amount,
      currency: t.currency,
      exchange_rate: t.exchangeRate,
      main_amount: t.mainAmount,
      fee_amount: t.feeAmount ?? 0,
      account_amount: t.accountAmount ?? null,
      to_amount: t.toAmount ?? null,
      account_id: t.accountId,
      to_account_id: t.toAccountId ?? null,
      category_id: t.categoryId ?? null,
      subcategory_id: t.subcategoryId ?? null,
      note: t.note ?? '',
      is_important: t.isImportant ?? false,
      description: t.description ?? '',
      photo_url: t.photoUrl ?? null,
      tags: t.tags ?? [],
      installment_group_id: t.installmentGroupId ?? null,
      installment_index: t.installmentIndex ?? null,
      installment_total: t.installmentTotal ?? null,
      repeat_rule_id: t.repeatRuleId ?? null,
      created_at: t.createdAt ?? t.date,
    }),
  },
  bookmarks: {
    name: 'bookmarks',
    toRow: (b: Bookmark) => ({
      id: b.id,
      type: b.type,
      amount: b.amount,
      currency: b.currency,
      account_id: b.accountId ?? null,
      to_account_id: b.toAccountId ?? null,
      category_id: b.categoryId ?? null,
      subcategory_id: b.subcategoryId ?? null,
      note: b.note ?? '',
      description: b.description ?? '',
      tags: b.tags ?? [],
      sort_order: b.sortOrder,
    }),
  },
  budgets: {
    name: 'budgets',
    toRow: (b: Budget) => ({
      id: b.id,
      category_id: b.categoryId ?? null,
      period: b.period,
      amount: b.amount,
    }),
  },
  goals: {
    name: 'goals',
    toRow: (g: Goal) => ({
      id: g.id,
      name: g.name,
      target_amount: g.targetAmount,
      saved_amount: g.savedAmount,
      target_date: g.targetDate ?? null,
      account_id: g.accountId ?? null,
      sort_order: g.sortOrder,
    }),
  },
};
