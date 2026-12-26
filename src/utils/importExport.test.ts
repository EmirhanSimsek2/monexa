import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { Transaction } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { parseFlexibleDate, parseLocalizedNumber, parseMoneyManagerSpreadsheet, readAmount, readRate, toSpreadsheetRows } from './importExport';

describe('parseLocalizedNumber', () => {
  it.each([
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1.234.567,89', 1234567.89],
    ['12,5', 12.5],
    ['12.5', 12.5],
    ['1.234', 1234], // three digits after the separator are thousands
    ['1,234', 1234],
    ['1.234.567', 1234567],
    ['0.125', 0.13], // but not after a zero
    ['.5', 0.5],
    ['-45,90', 45.9],
    ['₺ 1.234,56', 1234.56],
    ['100 USD', 100],
    ['TL 100', 100],
    ['0', 0],
    [-12.5, 12.5],
  ])('reads %j as %d', (value, expected) => {
    expect(parseLocalizedNumber(value)).toBe(expected);
  });

  it.each(['', 'abc', '12abc', '1.2.3', null, undefined, NaN, Infinity])('refuses %j', (value) => {
    expect(parseLocalizedNumber(value)).toBeNull();
  });
});

describe('readAmount', () => {
  it('keeps the sign, which parseLocalizedNumber drops', () => {
    expect(readAmount('-1.234,56')).toBe(-1234.56);
    expect(readAmount('−50')).toBe(-50);
    expect(readAmount('1.234,56')).toBe(1234.56);
  });

  it('adds up a sum and refuses text', () => {
    expect(readAmount('100+50')).toBe(150);
    expect(readAmount('1.000+500')).toBe(1500);
    expect(readAmount('1.250,50+100')).toBe(1350.5);
    expect(readAmount('1000*0,125')).toBe(125);
    expect(readAmount('1.000*1,125')).toBe(1125);
    expect(readAmount('3×1.000')).toBe(3000);
    expect(readAmount('')).toBeNull();
    expect(readAmount('abc')).toBeNull();
  });

  it('reads Turkish thousands and refuses a number with stray dots', () => {
    expect(readAmount('1.234,50')).toBe(1234.5);
    expect(readAmount('1.234')).toBe(1234);
    expect(readAmount('1.500')).toBe(1500); // the amount of a repeat rule was read as 1.5
    expect(readAmount('1.234.567,89')).toBe(1234567.89);
    expect(readAmount('12,')).toBe(12);
    for (const text of ['1.2.3', '1.23.456', '100+1.2.3']) expect(readAmount(text)).toBeNull();
  });

  it('reads back what the forms show for a saved amount', () => {
    for (const amount of [0, 1500, 1234.5, -250.75]) expect(readAmount(String(amount).replace('.', ','))).toBe(amount);
  });
});

describe('readRate', () => {
  it('takes a comma or a dot and keeps every decimal', () => {
    expect(readRate('41,50')).toBe(41.5);
    expect(readRate(' 0.02437512 ')).toBe(0.02437512);
    expect(readRate('1.234')).toBe(1.234);
    expect(readRate('1e-7')).toBe(1e-7);
  });

  it('refuses what is not a clear positive number', () => {
    for (const text of ['', '0', '-3', '1.234,5', '41,5 TL', 'abc']) expect(readRate(text)).toBeNull();
  });
});

describe('parseFlexibleDate', () => {
  it.each([
    ['2026-12-24', '2026-12-24'],
    ['2026-1-5', '2026-01-05'],
    ['2026-12-24T23:30:00', '2026-12-24'],
    ['24.12.2026', '2026-12-24'],
    ['24.12.26', '2026-12-24'],
    ['03/04/2026', '2026-04-03'], // the day comes first
    ['04/13/2026', '2026-04-13'], // unless the second part cannot be a month
    ['29.02.2028', '2028-02-29'],
    [45292, '2024-01-01'],
    [45292.75, '2024-01-01'],
  ])('reads %j as %s', (value, expected) => {
    expect(parseFlexibleDate(value)).toBe(expected);
  });

  it('reads serial dates of the 1904 system', () => {
    expect(parseFlexibleDate(45292 - 1462, true)).toBe('2024-01-01');
  });

  it.each(['', 'yesterday', '31.02.2026', '29.02.2026', '13/13/2026', '24.12.20266', 0, -5, NaN, null])(
    'refuses %j',
    (value) => {
      expect(parseFlexibleDate(value)).toBeNull();
    }
  );
});

describe('parseMoneyManagerSpreadsheet', () => {
  // Has the account "Cash", the category "Food" > "Groceries" and USD at 35.5
  const existing = createDefaultSnapshot();
  const idOf = (name: string) => existing.categories.find((c) => c.name === name)?.id;
  const cashId = existing.accounts[0].id;

  const HEADER = 'Date,Account,Category,Subcategory,Note,Amount,Income/Expense,Description,Currency,Tags';
  const csv = (...lines: string[]) => new File([lines.join('\n')], 'export.csv');
  const parse = (file: File, data = existing) => parseMoneyManagerSpreadsheet(file, data);

  it('reads an English export and creates what is missing', async () => {
    const result = await parse(
      csv(
        HEADER,
        '2026-12-24,My Bank,Hobby,Chess,Board,"1,234.56",Exp.,Wooden,TRY,"fun, home"',
        '2026-12-25,My Bank,Salary,,Pay,5000,Income,,TRY,'
      )
    );
    const [bank] = result.newAccounts;
    const [hobby, chess] = result.newCategories;
    expect(result.newAccounts).toMatchObject([{ name: 'My Bank', currency: 'TRY', initialBalance: 0 }]);
    expect(result.newCategories).toMatchObject([
      { name: 'Hobby', type: 'expense' },
      { name: 'Chess', type: 'expense', parentId: hobby.id },
    ]);
    expect(result.transactions).toMatchObject([
      {
        type: 'expense',
        date: '2026-12-24T12:00:00.000Z',
        amount: 1234.56,
        mainAmount: 1234.56,
        accountId: bank.id,
        categoryId: hobby.id,
        subcategoryId: chess.id,
        note: 'Board',
        description: 'Wooden',
        tags: ['fun', 'home'],
      },
      { type: 'income', amount: 5000, accountId: bank.id, categoryId: idOf('Salary'), subcategoryId: null },
    ]);
    expect(result).toMatchObject({ skipped: 0, duplicates: 0, unknownTypes: 0 });
  });

  const TURKISH = [
    'Tarih,Hesap,Kategori,Alt Kategori,Not,Tutar,Gelir/Gider,Açıklama,Para Birimi,Etiket',
    '03.04.2026,Nakit,Yemek,Market,Öğle ışığı,"1.234,56",Gider,,TRY,',
  ].join('\n');

  it('matches Turkish names with the same account and categories in English', async () => {
    const result = await parse(csv(TURKISH));
    expect(result).toMatchObject({ newAccounts: [], newCategories: [], unknownTypes: 0 });
    expect(result.transactions).toMatchObject([
      {
        date: '2026-04-03T12:00:00.000Z',
        amount: 1234.56,
        accountId: cashId,
        categoryId: idOf('Food'),
        subcategoryId: idOf('Groceries'),
        note: 'Öğle ışığı',
      },
    ]);
  });

  it('reads a CSV in the Turkish Windows encoding', async () => {
    const codes: Record<string, number> = { ğ: 0xf0, ı: 0xfd, ş: 0xfe };
    const bytes = Uint8Array.from(TURKISH, (ch) => codes[ch] ?? ch.charCodeAt(0));
    const result = await parse(new File([bytes], 'export.CSV'));
    expect(result.transactions[0].note).toBe('Öğle ışığı');
  });

  it('reads an .xlsx file with serial dates', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Date', 'Account', 'Category', 'Amount', 'Income/Expense'],
      [45292, 'Cash', 'Food', 12.5, 'Expense'],
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Transactions');
    const bytes: ArrayBuffer = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    const result = await parse(new File([bytes], 'export.xlsx'));
    expect(result.transactions).toMatchObject([
      { date: '2024-01-01T12:00:00.000Z', amount: 12.5, accountId: cashId, categoryId: idOf('Food') },
    ]);
  });

  it('converts a foreign amount at the current rate', async () => {
    const { transactions } = await parse(csv(HEADER, '2026-12-24,Cash,Food,,,10,Expense,,USD,'));
    expect(transactions).toMatchObject([{ amount: 10, currency: 'USD', exchangeRate: 35.5, mainAmount: 355 }]);
  });

  it('turns both sides of a transfer into one entry', async () => {
    const { transactions, newAccounts, newCategories } = await parse(
      csv(
        HEADER,
        '2026-12-24,Cash,My Bank,,,100,Transfer-Out,,TRY,',
        '2026-12-24,My Bank,Cash,,,100,Transfer-In,,TRY,'
      )
    );
    expect(newAccounts).toHaveLength(1);
    expect(newCategories).toEqual([]);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      type: 'transfer',
      accountId: cashId,
      toAccountId: newAccounts[0].id,
      categoryId: null,
    });
  });

  it.each(['Transfer-Gelen', 'Gelen Transfer', 'Transfer-Giriş', 'TRANSFER-GİRİŞ', 'Transfer-Gelir', 'Transfer In'])(
    'leaves out the incoming side of a transfer: %s',
    async (type) => {
      const rows = ['2026-12-24,Cash,My Bank,,,100,Transfer-Giden,,TRY,', `2026-12-24,My Bank,Cash,,,100,${type},,TRY,`];
      const result = await parse(csv(HEADER, ...rows));
      expect(result.transactions).toMatchObject([{ type: 'transfer', accountId: cashId }]);
      expect(result).toMatchObject({ skipped: 0, unknownTypes: 0 });
    }
  );

  it.each(['Transfer', 'Transfer-Out', 'Transfer-Gider', 'Transfer-Çıkış', 'Giden Transfer'])(
    'keeps the outgoing side of a transfer: %s',
    async (type) => {
      const { transactions } = await parse(csv(HEADER, `2026-12-24,Cash,My Bank,,,100,${type},,TRY,`));
      expect(transactions).toMatchObject([{ type: 'transfer', accountId: cashId }]);
    }
  );

  it('reads "TL" and small letters as currency codes', async () => {
    const { transactions, newAccounts } = await parse(
      csv(HEADER, '2026-12-24,My Bank,Food,,a,10,Expense,,TL,', '2026-12-24,My Bank,Food,,b,10,Expense,,usd,')
    );
    expect(newAccounts).toMatchObject([{ currency: 'TRY' }]);
    expect(transactions).toMatchObject([
      { currency: 'TRY', exchangeRate: 1, mainAmount: 10 },
      { currency: 'USD', exchangeRate: 35.5, mainAmount: 355 },
    ]);
  });

  it('finds the duplicate of an entry that an older import saved with "TL"', async () => {
    const row = '2026-12-24,Cash,Food,,Tea,10,Expense,,TL,';
    const [saved] = (await parse(csv(HEADER, row))).transactions;
    const result = await parse(csv(HEADER, row), { ...existing, transactions: [{ ...saved, currency: 'TL' }] });
    expect(result).toMatchObject({ transactions: [], duplicates: 1 });
  });

  it('counts unreadable rows and creates nothing for them', async () => {
    const result = await parse(
      csv(HEADER, '31.02.2026,Ghost,Ghost,,,10,Expense,,TRY,', '2026-12-24,Ghost,Ghost,,,abc,Expense,,TRY,')
    );
    expect(result).toEqual({
      newAccounts: [],
      newCategories: [],
      transactions: [],
      skipped: 2,
      duplicates: 0,
      unknownTypes: 0,
      missingRates: {},
    });
  });

  it('counts the rows of every currency without a rate', async () => {
    const { missingRates } = await parse(
      csv(HEADER, '2026-12-24,Cash,Food,,,10,Expense,,CHF,', '2026-12-24,Cash,Food,,,5,Expense,,CHF,', '2026-12-24,Cash,Food,,,5,Expense,,USD,')
    );
    expect(missingRates).toEqual({ CHF: 2 });
  });

  it.each(['tr', 'en'] as const)('reads back the transfer fee it has exported (%s)', async (language) => {
    const XLSX = await import('xlsx');
    const other = { ...existing.accounts[0], id: 'other', name: 'My Bank' };
    const transfer: Transaction = {
      id: 't1',
      type: 'transfer',
      date: '2026-12-24T12:00:00.000Z',
      amount: 100,
      currency: 'USD',
      exchangeRate: 35.5,
      mainAmount: 3550,
      feeAmount: 71,
      accountId: cashId,
      toAccountId: 'other',
      note: '',
      isImportant: false,
      description: '',
      tags: [],
      createdAt: '2026-12-24T12:00:00.000Z',
    };
    const data = {
      ...existing,
      settings: { ...existing.settings, language },
      accounts: [...existing.accounts, other],
    };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(toSpreadsheetRows({ ...data, transactions: [transfer] })));
    const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    const { transactions } = await parse(new File([bytes], 'export.xlsx'), data);
    expect(transactions).toMatchObject([{ type: 'transfer', amount: 100, toAccountId: 'other', feeAmount: 71 }]);
  });

  it('counts rows whose type it had to guess', async () => {
    const result = await parse(csv(HEADER, '2026-12-24,Cash,Food,,,10,???,,TRY,'));
    expect(result.transactions).toMatchObject([{ type: 'expense' }]);
    expect(result.unknownTypes).toBe(1);
  });

  it('leaves out only as many equal rows as exist already', async () => {
    const coffee: Transaction = {
      id: 't1',
      type: 'expense',
      date: '2026-12-24T08:00:00.000Z',
      amount: 90,
      currency: 'TRY',
      exchangeRate: 1,
      mainAmount: 90,
      feeAmount: 0,
      accountId: cashId,
      note: 'Coffee',
      isImportant: false,
      description: '',
      tags: [],
      createdAt: '2026-12-24T08:00:00.000Z',
    };
    const row = '2026-12-24,Cash,Food,,Coffee,90,Expense,,TRY,';
    const result = await parse(csv(HEADER, row, row), { ...existing, transactions: [coffee] });
    expect(result.duplicates).toBe(1);
    expect(result.transactions).toHaveLength(1);
  });
});
