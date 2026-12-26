import type { AppDataSnapshot, UserSettings } from '../types/finance';
import { normalizeCurrency } from './format';
import { fillMissingLists } from './repair';
import { SYNC_TABLES, type SyncTable } from './sync';

/** Fields the app or the database cannot do without. Other fields are optional or repaired later. */
const REQUIRED_FIELDS: Record<SyncTable, Record<string, 'string' | 'number'>> = {
  accountGroups: { name: 'string', groupType: 'string' },
  accounts: { name: 'string', groupId: 'string', currency: 'string', initialBalance: 'number' },
  categories: { name: 'string', type: 'string' },
  tags: { name: 'string' },
  repeatRules: { frequency: 'string', nextDate: 'string' },
  transactions: { type: 'string', currency: 'string', accountId: 'string', amount: 'number', mainAmount: 'number' },
  bookmarks: { type: 'string', currency: 'string', amount: 'number' },
  budgets: { amount: 'number' },
  goals: { name: 'string', targetAmount: 'number', savedAmount: 'number' },
};
const REQUIRED_TEMPLATE_FIELDS = { type: 'string', currency: 'string', accountId: 'string', amount: 'number' } as const;

const FREQUENCIES: unknown[] = ['daily', 'weekly', 'biweekly', 'monthly', 'yearly'];
const GROUP_TYPES: unknown[] = ['cash', 'bank', 'card', 'savings', 'other'];
const ENTRY_TYPES: unknown[] = ['income', 'expense', 'transfer'];

type Row = Record<string, unknown>;

const isObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isType = (value: unknown, type: 'string' | 'number') =>
  type === 'number' ? Number.isFinite(value) : typeof value === 'string' && value !== '';

const wrongField = (row: Row, fields: Record<string, 'string' | 'number'>) =>
  Object.keys(fields).find((key) => !isType(row[key], fields[key]));

const withCurrency = (row: Row): Row => ({ ...row, currency: normalizeCurrency(row.currency as string) });

const isCurrency = (value: unknown) => /^[A-Z]{3}$/.test(normalizeCurrency(value as string));

/** The first field of a transaction, bookmark or repeat template with a value the app cannot count with. */
function wrongEntryValue(row: Row): string | undefined {
  if (!ENTRY_TYPES.includes(row.type)) return 'type';
  if (!isCurrency(row.currency)) return 'currency';
  // A price of a few cents in many installments leaves some of them at 0
  const isEmptyInstallment = row.amount === 0 && isType(row.installmentGroupId, 'string');
  return Number(row.amount) > 0 || isEmptyInstallment ? undefined : 'amount';
}

function wrongSetting(s: Row): string | undefined {
  if (s.language !== 'tr' && s.language !== 'en') return 'language';
  if (s.theme !== 'dark' && s.theme !== 'light') return 'theme';
  if (!isType(s.mainCurrency, 'string')) return 'mainCurrency';
  const day = s.monthlyStartDay ?? 1;
  if (!Number.isInteger(day) || Number(day) < 1 || Number(day) > 28) return 'monthlyStartDay';
  const subs = s.subCurrencies ?? [];
  const validSub = (c: unknown) =>
    isObject(c) && isType(c.code, 'string') && isType(c.symbol, 'string') && isType(c.rateToMain, 'number') && Number(c.rateToMain) > 0;
  if (!Array.isArray(subs) || !subs.every(validSub)) return 'subCurrencies';
  return undefined;
}

export type BackupResult =
  | { ok: true; data: AppDataSnapshot; missing: SyncTable[] }
  /** `problem` names the first wrong place, e.g. "transactions 12: amount". */
  | { ok: false; problem: string };

/**
 * Checks a JSON backup before it replaces the data. The PIN of `current` is kept, so an old backup cannot bring back a
 * forgotten one. Lists that the file lacks become empty and are reported in `missing`.
 */
export function parseBackup(text: string, current: UserSettings): BackupResult {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, problem: 'JSON' };
  }
  if (!isObject(file) || !isObject(file.settings)) return { ok: false, problem: 'settings' };
  const badSetting = wrongSetting(file.settings);
  if (badSetting) return { ok: false, problem: `settings: ${badSetting}` };

  const lists: Partial<Record<SyncTable, Row[]>> = {};
  for (const table of SYNC_TABLES) {
    const list = file[table];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) return { ok: false, problem: table };

    const ids = new Set<unknown>();
    for (const [i, row] of list.entries()) {
      const problem = (field: string): BackupResult => ({ ok: false, problem: `${table} ${i + 1}: ${field}` });
      if (!isObject(row)) return problem('?');
      if (!isType(row.id, 'string') || ids.has(row.id)) return problem('id');
      ids.add(row.id);
      const field = wrongField(row, REQUIRED_FIELDS[table]);
      if (field) return problem(field);
      for (const key of ['exchangeRate', 'feeAmount', 'accountAmount', 'toAmount']) {
        if (row[key] !== undefined && row[key] !== null && !isType(row[key], 'number')) return problem(key);
      }
      if (table === 'accounts' && !isCurrency(row.currency)) return problem('currency');
      if (table === 'transactions' || table === 'bookmarks') {
        const wrongValue = wrongEntryValue(row);
        if (wrongValue) return problem(wrongValue);
      }
      if (table === 'accountGroups' && !GROUP_TYPES.includes(row.groupType)) return problem('groupType');
      if (table === 'repeatRules') {
        if (!FREQUENCIES.includes(row.frequency)) return problem('frequency');
        const interval = row.intervalCount ?? 1;
        if (!Number.isInteger(interval) || Number(interval) < 1) return problem('intervalCount');
        const templateField = isObject(row.template)
          ? (wrongField(row.template, REQUIRED_TEMPLATE_FIELDS) ?? wrongEntryValue(row.template))
          : '';
        if (templateField !== undefined) return problem(`template ${templateField}`.trim());
      }
    }
    lists[table] = list as Row[];
  }

  // The UI calls string and array methods on the texts; an older import may have saved a currency as "TL"
  const withTexts = (row: Row): Row => ({
    ...withCurrency(row),
    note: typeof row.note === 'string' ? row.note : '',
    description: typeof row.description === 'string' ? row.description : '',
    tags: Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === 'string') : [],
  });
  lists.accounts = lists.accounts?.map(withCurrency);
  lists.transactions = lists.transactions?.map((row) => ({
    ...withTexts(row),
    exchangeRate: row.exchangeRate ?? 1,
    feeAmount: row.feeAmount ?? 0,
  }));
  lists.bookmarks = lists.bookmarks?.map(withTexts);
  lists.repeatRules = lists.repeatRules?.map((row) => ({
    ...row,
    intervalCount: row.intervalCount ?? 1,
    template: withTexts(row.template as Row),
  }));

  const settings: UserSettings = {
    ...current,
    monthlyStartDay: 1,
    subCurrencies: [],
    ratesDate: undefined, // that of the file, or none: its rates are not today's
    ...file.settings,
    passcodeHash: current.passcodeHash,
  };
  return { ok: true, ...fillMissingLists({ version: 1, settings, ...lists } as unknown as AppDataSnapshot) };
}
