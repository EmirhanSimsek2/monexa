import type { Account, AppDataSnapshot, Category, Transaction, TransactionType } from '../types/finance';
import { nameKey } from '../i18n/defaultNames';
import { translations } from '../i18n/translations';
import { getFeeInTxCurrency } from './accounting';
import { CURRENCY_SYMBOLS, evaluateCalculatorExpr, normalizeCurrency, round2, toDayKey, uid } from './format';

/** The backup file. Without the PIN hash: four digits can be guessed from it, and a restore never uses it. */
export function toBackupText(snapshot: AppDataSnapshot): string {
  const { passcodeHash: _, ...settings } = snapshot.settings;
  return JSON.stringify({ ...snapshot, settings }, null, 2);
}

export function exportJsonBackup(snapshot: AppDataSnapshot): void {
  const blob = new Blob([toBackupText(snapshot)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `monexa-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** The import below must know every one of these. */
const HEADERS = {
  en: {
    date: 'Date',
    account: 'Account',
    category: 'Category',
    subcategory: 'Subcategory',
    note: 'Note',
    amount: 'Amount',
    type: 'Income/Expense',
    description: 'Description',
    currency: 'Currency',
    toAccount: 'ToAccount',
    fee: 'Fees',
    tags: 'Tags',
    transferOut: 'Transfer-Out',
    sheet: 'Transactions',
  },
  tr: {
    date: 'Tarih',
    account: 'Hesap',
    category: 'Kategori',
    subcategory: 'Alt Kategori',
    note: 'Not',
    amount: 'Tutar',
    type: 'Gelir/Gider',
    description: 'Açıklama',
    currency: 'Para Birimi',
    toAccount: 'Hedef Hesap',
    fee: 'Masraf',
    tags: 'Etiket',
    transferOut: 'Transfer',
    sheet: 'İşlemler',
  },
};

/** One row per entry, with the headers of the app language. */
export function toSpreadsheetRows(snapshot: AppDataSnapshot): Array<Record<string, string | number>> {
  const accMap = new Map(snapshot.accounts.map((a) => [a.id, a.name]));
  const catMap = new Map(snapshot.categories.map((c) => [c.id, c.name]));

  const { language } = snapshot.settings;
  const text = translations[language];
  const head = HEADERS[language];

  return snapshot.transactions.map((t) => ({
    [head.date]: toDayKey(t.date),
    [head.account]: accMap.get(t.accountId) ?? '',
    [head.category]: t.type === 'transfer' ? text.transfer : catMap.get(t.categoryId ?? '') ?? '',
    [head.subcategory]: t.subcategoryId ? catMap.get(t.subcategoryId) ?? '' : '',
    [head.note]: t.note,
    [head.amount]: t.amount,
    [head.type]: t.type === 'transfer' ? head.transferOut : text[t.type],
    [head.description]: t.description,
    [head.currency]: t.currency,
    [head.toAccount]: t.toAccountId ? accMap.get(t.toAccountId) ?? '' : '',
    [head.fee]: t.type === 'transfer' && t.feeAmount ? getFeeInTxCurrency(t, snapshot.settings) : '',
    [head.tags]: t.tags.join(', '),
  }));
}

export async function exportSpreadsheet(snapshot: AppDataSnapshot, format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  const XLSX = await import('xlsx'); // large, so it is loaded only when a spreadsheet is used
  const ws = XLSX.utils.json_to_sheet(toSpreadsheetRows(snapshot));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, HEADERS[snapshot.settings.language].sheet);

  const filename = `monexa-export-${new Date().toISOString().slice(0, 10)}.${format}`;
  XLSX.writeFile(wb, filename, { bookType: format });
}

export interface ParsedImportResult {
  newAccounts: Account[];
  newCategories: Category[];
  transactions: Transaction[];
  /** Rows left out because their date or amount could not be read. */
  skipped: number;
  /** Rows left out because the same transaction already exists. */
  duplicates: number;
  /** Rows in `transactions` that became an expense because their type could not be read. */
  unknownTypes: number;
  /** Rows in `transactions` per currency without a rate; they count one to one until it gets one. */
  missingRates: Record<string, number>;
}

/** Lower case without Turkish letters or accents: "TÜR", "Tür" and "tur" are the same. */
export function foldText(s: string): string {
  return s.toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeHeader(h: string): string {
  return foldText(h).replace(/[^a-z0-9]/g, '');
}

const CODES = ['TL', ...Object.keys(CURRENCY_SYMBOLS)].join('|');
const CURRENCY_CODE = new RegExp(`^(${CODES})|(${CODES})$`, 'i');

/** Reads "1.234,56", "1,234.56", "12,5" or "1.234" (thousands) as a positive number; null when it is not a number. */
/** The text without currency symbols, codes and spaces. */
export const withoutCurrency = (text: string) => text.replace(/[₺$€£¥\s]/g, '').replace(CURRENCY_CODE, '');

export function parseLocalizedNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? round2(Math.abs(val)) : null;
  let s = withoutCurrency(String(val ?? '')).replace(/^[+-]/, '');

  if (s.includes(',') && s.includes('.')) {
    // The last separator is the decimal one
    const thousands = s.lastIndexOf(',') > s.lastIndexOf('.') ? /\./g : /,/g;
    s = s.replace(thousands, '').replace(',', '.');
  } else if (/^[1-9]\d{0,2}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, '');
  } else {
    s = s.replace(/,/g, '.');
  }
  return /^(\d+(\.\d+)?|\.\d+)$/.test(s) ? round2(Number(s)) : null;
}

/** An amount typed or pasted into a field: "-1.234,56" as a bank writes it, or a sum such as "100+50". */
export function readAmount(text: string): number | null {
  const value = parseLocalizedNumber(text.trim().replace(/^−/, '-'));
  if (value === null) {
    // "1.000+500": the calculator knows no thousands. A comma in a factor ("1000×1,125") is a decimal one.
    const numbers = text.replace(/\d[\d.,]*/g, (part, at: number) => {
      const isFactor = /[*×/÷]\s*$/.test(text.slice(0, at)) || /^\s*[*×/÷]/.test(text.slice(at + part.length));
      if (isFactor && /^\d+,\d+$/.test(part)) return part;
      return /^[1-9]\d{0,2}([.,]\d{3})+([.,]\d+)?$/.test(part) ? String(parseLocalizedNumber(part)) : part;
    });
    return evaluateCalculatorExpr(numbers);
  }
  return /^[-−]/.test(text.trim()) ? -value : value;
}

/** An exchange rate typed with a comma or a dot, with all its decimals; null when it is not a positive number. */
export function readRate(text: string): number | null {
  const rate = /^\d+([.,]\d+)?(e-?\d+)?$/i.test(text.trim()) ? Number(text.trim().replace(',', '.')) : 0;
  return rate > 0 ? rate : null;
}

const DAY_MS = 86_400_000;
const MAX_EXCEL_SERIAL = 2_958_465; // 9999-12-31

/**
 * Reads an Excel serial date or a text date as YYYY-MM-DD; null when it is not a valid date. 03/04/2026 is 3 April:
 * the month comes first only when the second part cannot be a month (04/13/2026).
 */
export function parseFlexibleDate(val: unknown, date1904 = false): string | null {
  if (typeof val === 'number') {
    const serial = Math.floor(val + 1e-6) + (date1904 ? 1462 : 0);
    if (!(serial >= 1 && serial <= MAX_EXCEL_SERIAL)) return null;
    return new Date(Date.UTC(1899, 11, 30) + serial * DAY_MS).toISOString().slice(0, 10);
  }

  const s = String(val ?? '').trim();
  let year: number, month: number, day: number;
  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/);
  if (ymd) {
    [year, month, day] = ymd.slice(1).map(Number);
  } else if (dmy) {
    [day, month, year] = dmy.slice(1).map(Number);
    if (month > 12) [day, month] = [month, day];
    if (year < 100) year += 2000;
  } else {
    return null;
  }

  const d = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC moves an impossible date such as 31 February into the next month
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}

/** SheetJS reads a CSV without a byte order mark as Latin-1, which breaks Turkish letters, so it is decoded here. */
function decodeCsv(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1254').decode(buffer);
  }
}

/** The first sheet of an .xlsx, .xls or .csv file. */
export async function readSheet(file: File) {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  // `raw` keeps CSV cells as text, so SheetJS does not guess dates and numbers in the US format.
  const wb = file.name.toLowerCase().endsWith('.csv')
    ? XLSX.read(decodeCsv(buffer), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'array', raw: true });
  return { XLSX, sheet: wb.Sheets[wb.SheetNames[0]], date1904: Boolean(wb.Workbook?.WBProps?.date1904) };
}

function duplicateKey(tx: Pick<Transaction, 'date' | 'type' | 'amount' | 'currency' | 'accountId' | 'note'>): string {
  // An older import may have saved the currency as "TL"
  const currency = normalizeCurrency(tx.currency);
  return JSON.stringify([toDayKey(tx.date), tx.type, tx.amount, currency, tx.accountId, tx.note.trim()]);
}

/**
 * Parses Money Manager .xlsx / .xls / .csv exports into Monexa entities,
 * auto-creating missing accounts, categories and subcategories. Changes nothing itself: the caller confirms and merges.
 */
export async function parseMoneyManagerSpreadsheet(
  file: File,
  existing: AppDataSnapshot
): Promise<ParsedImportResult> {
  const { XLSX, sheet, date1904 } = await readSheet(file);
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const accountsByName = new Map(existing.accounts.map((a) => [nameKey('account', a.name), a]));
  const categoriesByKey = new Map(
    existing.categories
      .filter((c) => !c.parentId)
      .map((c) => [`${c.type}:${nameKey('category', c.name)}`, c])
  );
  const subCategoriesByKey = new Map(
    existing.categories
      .filter((c) => c.parentId)
      .map((c) => [`${c.parentId}:${nameKey('category', c.name)}`, c])
  );

  const newAccounts: Account[] = [];
  const newCategories: Category[] = [];
  const transactions: Transaction[] = [];
  let skipped = 0;
  let duplicates = 0;
  let unknownTypes = 0;
  const missingRates: Record<string, number> = {};

  // Counted, so two equal coffees in the file are both kept unless both already exist.
  const existingCounts = new Map<string, number>();
  for (const tx of existing.transactions) {
    const key = duplicateKey(tx);
    existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
  }

  const defaultBankGroupId =
    existing.accountGroups.find((g) => g.groupType === 'bank')?.id ?? existing.accountGroups[0]?.id ?? 'grp-bank';

  const getOrCreateAccount = (nameRaw: string, currency: string): Account => {
    const clean = nameRaw.trim() || 'Imported Account';
    const key = nameKey('account', clean);
    const found = accountsByName.get(key);
    if (found) return found;
    const created: Account = {
      id: uid(),
      groupId: defaultBankGroupId,
      name: clean,
      currency: currency || existing.settings.mainCurrency,
      initialBalance: 0,
      includeInTotals: true,
      sortOrder: existing.accounts.length + newAccounts.length,
    };
    accountsByName.set(key, created);
    newAccounts.push(created);
    return created;
  };

  const getOrCreateCategory = (type: 'income' | 'expense', nameRaw: string): Category => {
    const clean = nameRaw.trim() || (type === 'income' ? 'Other' : 'Diğer');
    const key = `${type}:${nameKey('category', clean)}`;
    const found = categoriesByKey.get(key);
    if (found) return found;
    const created: Category = {
      id: uid(),
      type,
      name: clean,
      icon: type === 'income' ? '💰' : '📌',
      color: type === 'income' ? '#4a90e2' : '#ef5350',
      sortOrder: existing.categories.length + newCategories.length,
    };
    categoriesByKey.set(key, created);
    newCategories.push(created);
    return created;
  };

  const getOrCreateSubcategory = (parent: Category, nameRaw: string): Category | null => {
    const clean = nameRaw.trim();
    if (!clean) return null;
    const key = `${parent.id}:${nameKey('category', clean)}`;
    const found = subCategoriesByKey.get(key);
    if (found) return found;
    const created: Category = {
      id: uid(),
      type: parent.type,
      name: clean,
      icon: parent.icon,
      color: parent.color,
      parentId: parent.id,
      sortOrder: newCategories.length,
    };
    subCategoriesByKey.set(key, created);
    newCategories.push(created);
    return created;
  };

  for (const row of rawRows) {
    const normalized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      normalized[normalizeHeader(k)] = v;
    }

    const typeRaw = foldText(
      String(
        normalized.incomeexpense ??
          normalized.type ??
          normalized.gelirgider ??
          normalized.tur ??
          normalized.islemturu ??
          ''
      )
    );

    // Transfers first: "Transfer-Gelir" is the incoming side of one, not an income
    let txType: TransactionType = 'expense';
    if (typeRaw.includes('transfer')) txType = 'transfer';
    else if (typeRaw.includes('income') || typeRaw.includes('gelir')) txType = 'income';
    // Money Manager exports both sides of a transfer; the Transfer-Out row already covers it
    if (txType === 'transfer' && /transfer[^a-z]*in\b|gelen|gelir|giris/.test(typeRaw)) continue;

    const currency =
      normalizeCurrency(String(normalized.currency ?? normalized.parabirimi ?? existing.settings.mainCurrency)) || 'TRY';
    const amount = parseLocalizedNumber(
      normalized.amount ??
        normalized.try ??
        normalized.tutar ??
        normalized.usd ??
        normalized.eur ??
        normalized[existing.settings.mainCurrency.toLowerCase()]
    );
    const day = parseFlexibleDate(normalized.date ?? normalized.tarih ?? normalized.period, date1904);
    if (!amount || !day) {
      skipped++;
      continue;
    }
    const date = `${day}T12:00:00.000Z`;
    const accountName = String(normalized.account ?? normalized.accounts ?? normalized.hesap ?? 'Cash');
    const note = String(normalized.note ?? normalized.not ?? '').trim();

    // Before anything is created: a row that is left out must not add an account or a category
    const knownAccount = accountsByName.get(nameKey('account', accountName));
    if (knownAccount) {
      const key = duplicateKey({ date, type: txType, amount, currency, accountId: knownAccount.id, note });
      const count = existingCounts.get(key) ?? 0;
      if (count > 0) {
        existingCounts.set(key, count - 1);
        duplicates++;
        continue;
      }
    }
    const account = getOrCreateAccount(accountName, currency);

    // Money Manager shortens it to "Exp."
    if (txType === 'expense' && !/exp|gid/.test(typeRaw)) unknownTypes++;

    const description = String(normalized.description ?? normalized.aciklama ?? '').trim();
    const tagsStr = String(normalized.tags ?? normalized.etiket ?? '').trim();
    const tags = tagsStr ? tagsStr.split(',').map((s) => s.trim()).filter(Boolean) : [];

    let toAccountId: string | null = null;
    let categoryId: string | null = null;
    let subcategoryId: string | null = null;

    const catName = String(normalized.category ?? normalized.kategori ?? '');
    const subName = String(normalized.subcategory ?? normalized.altkategori ?? '');

    if (txType === 'transfer') {
      const targetName = String(normalized.toaccount ?? normalized.hedefhesap ?? catName ?? '');
      if (targetName && targetName.toLowerCase() !== 'transfer') {
        toAccountId = getOrCreateAccount(targetName, currency).id;
      }
    } else {
      const cat = getOrCreateCategory(txType, catName);
      categoryId = cat.id;
      if (subName) {
        subcategoryId = getOrCreateSubcategory(cat, subName)?.id ?? null;
      }
    }

    const subCurr = existing.settings.subCurrencies.find((s) => s.code === currency);
    const exchangeRate = currency === existing.settings.mainCurrency ? 1 : subCurr?.rateToMain ?? 1;
    if (currency !== existing.settings.mainCurrency && !subCurr) missingRates[currency] = (missingRates[currency] ?? 0) + 1;
    const fee = txType === 'transfer' ? parseLocalizedNumber(normalized.fees ?? normalized.fee ?? normalized.masraf) ?? 0 : 0;

    transactions.push({
      id: uid(),
      type: txType,
      date,
      amount,
      currency,
      exchangeRate,
      mainAmount: round2(amount * exchangeRate),
      feeAmount: round2(Math.abs(fee) * exchangeRate),
      accountId: account.id,
      toAccountId,
      categoryId,
      subcategoryId,
      note,
      isImportant: false,
      description,
      tags,
      createdAt: new Date().toISOString(),
    });
  }

  return { newAccounts, newCategories, transactions, skipped, duplicates, unknownTypes, missingRates };
}
