import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { buildInstallmentTransactions } from './accounting';
import { parseBackup } from './backup';
import { toBackupText } from './importExport';

const defaults = createDefaultSnapshot();
const current = { ...defaults.settings, passcodeHash: 'current-pin' };
const accountId = defaults.accounts[0].id;

const transaction = { id: 't1', type: 'expense', currency: 'TRY', accountId, amount: 10, mainAmount: 10 };
const template = { type: 'expense', currency: 'TRY', accountId, amount: 10 };
const rule = { id: 'r1', frequency: 'monthly', nextDate: '2026-12-24', template };

/** The default data as a backup file, with some parts replaced. */
const parse = (changes: Record<string, unknown> = {}) =>
  parseBackup(JSON.stringify({ ...defaults, ...changes }), current);

function parseOk(changes: Record<string, unknown> = {}) {
  const result = parse(changes);
  if (!result.ok) throw new Error(`refused: ${result.problem}`);
  return result;
}

describe('parseBackup: valid files', () => {
  it('reads back a full backup unchanged, except for the PIN', () => {
    const full: AppDataSnapshot = {
      ...defaults,
      transactions: [
        {
          id: 't1',
          type: 'transfer',
          date: '2026-12-24T12:00:00.000Z',
          amount: 10,
          currency: 'USD',
          exchangeRate: 35.5,
          mainAmount: 355,
          feeAmount: 7.1,
          accountId,
          note: 'Öğle',
          isImportant: true,
          description: 'x',
          tags: ['Work'],
          createdAt: '2026-12-24T12:00:00.000Z',
        },
      ],
      budgets: [{ id: 'b1', categoryId: null, period: 'monthly', amount: 500 }],
      goals: [{ id: 'g1', name: 'Trip', targetAmount: 1000, savedAmount: 10, sortOrder: 0 }],
    };
    const result = parseOk({ ...full });
    expect(result.data).toEqual({ ...full, settings: current });
    expect(result.missing).toEqual([]);
  });

  it.each(['old-pin', null, undefined])('keeps the current PIN when the file has %s', (passcodeHash) => {
    expect(parseOk({ settings: { ...defaults.settings, passcodeHash } }).data.settings.passcodeHash).toBe('current-pin');
  });

  it('does not bring a PIN back when there is none now', () => {
    const file = JSON.stringify({ ...defaults, settings: { ...defaults.settings, passcodeHash: 'old-pin' } });
    const result = parseBackup(file, { ...current, passcodeHash: null });
    expect(result.ok && result.data.settings.passcodeHash).toBeNull();
  });

  it('makes missing lists empty and reports them', () => {
    const result = parseOk({ tags: undefined, budgets: null });
    expect(result.missing).toEqual(['tags', 'budgets']);
    expect(result.data).toMatchObject({ tags: [], budgets: [] });
  });

  it('fills the fields that old backups lack', () => {
    const { data } = parseOk({ transactions: [transaction], repeatRules: [rule] });
    const texts = { note: '', description: '', tags: [] };
    expect(data.transactions[0]).toMatchObject({ ...transaction, ...texts, exchangeRate: 1, feeAmount: 0 });
    expect(data.repeatRules[0].template).toEqual({ ...template, ...texts });
  });

  it('corrects currencies that an older import saved as typed', () => {
    const { data } = parseOk({
      accounts: [{ ...defaults.accounts[0], currency: 'TL' }],
      transactions: [{ ...transaction, currency: 'TL' }, { ...transaction, id: 't2', currency: 'usd' }],
      bookmarks: [{ id: 'm1', type: 'expense', currency: '₺', amount: 5 }],
      repeatRules: [{ ...rule, template: { ...template, currency: 'tl' } }],
    });
    expect(data.accounts[0].currency).toBe('TRY');
    expect(data.transactions.map((tx) => tx.currency)).toEqual(['TRY', 'USD']);
    expect(data.bookmarks[0].currency).toBe('TRY');
    expect(data.repeatRules[0].template.currency).toBe('TRY');
  });

  it('accepts the empty installments of a price of a few cents', () => {
    const base = { ...parseOk({ transactions: [transaction] }).data.transactions[0], amount: 0.01, mainAmount: 0.01 };
    const transactions = buildInstallmentTransactions({ ...base, date: '2026-12-24T12:00:00.000Z' }, 2);
    expect(transactions.map((tx) => tx.amount)).toEqual([0, 0.01]);
    expect(parseOk({ transactions }).data.transactions).toHaveLength(2);
  });

  it('uses safe defaults for settings that the file lacks', () => {
    const { settings } = parseOk({ settings: { language: 'en', theme: 'light', mainCurrency: 'EUR' } }).data;
    expect(settings).toMatchObject({ language: 'en', mainCurrency: 'EUR', monthlyStartDay: 1, subCurrencies: [] });
  });
});

describe('parseBackup: refused files', () => {
  it.each(['', 'not json', '{"settings":'])('text %j', (text) => {
    expect(parseBackup(text, current)).toEqual({ ok: false, problem: 'JSON' });
  });

  it.each(['null', '[]', '5', '{}'])('JSON without settings: %s', (text) => {
    expect(parseBackup(text, current)).toEqual({ ok: false, problem: 'settings' });
  });

  it.each([
    ['language', { language: 'de' }],
    ['theme', { theme: 'blue' }],
    ['mainCurrency', { mainCurrency: '' }],
    ['monthlyStartDay', { monthlyStartDay: 29 }],
    ['subCurrencies', { subCurrencies: [{ code: 'USD', symbol: '$', rateToMain: 0 }] }],
  ])('wrong setting: %s', (field, change) => {
    const result = parse({ settings: { ...defaults.settings, ...change } });
    expect(result).toEqual({ ok: false, problem: `settings: ${field}` });
  });

  it.each([
    ['transactions', { transactions: {} }],
    ['transactions 1: ?', { transactions: [null] }],
    ['transactions 1: id', { transactions: [{ ...transaction, id: '' }] }],
    ['transactions 2: id', { transactions: [transaction, transaction] }],
    ['transactions 2: amount', { transactions: [transaction, { ...transaction, id: 't2', amount: '10' }] }],
    ['transactions 1: accountId', { transactions: [{ ...transaction, accountId: undefined }] }],
    ['transactions 1: exchangeRate', { transactions: [{ ...transaction, exchangeRate: 'x' }] }],
    ['transactions 1: type', { transactions: [{ ...transaction, type: 'gift' }] }],
    ['transactions 1: currency', { transactions: [{ ...transaction, currency: 'Lira' }] }],
    ['transactions 1: amount', { transactions: [{ ...transaction, amount: 0 }] }],
    ['transactions 1: amount', { transactions: [{ ...transaction, amount: -10 }] }],
    ['accounts 1: currency', { accounts: [{ ...defaults.accounts[0], currency: '?' }] }],
    ['bookmarks 1: type', { bookmarks: [{ id: 'm1', type: 'x', currency: 'TRY', amount: 5 }] }],
    ['bookmarks 1: amount', { bookmarks: [{ id: 'm1', type: 'expense', currency: 'TRY', amount: 0 }] }],
    ['repeatRules 1: template type', { repeatRules: [{ ...rule, template: { ...template, type: 'x' } }] }],
    ['repeatRules 1: template amount', { repeatRules: [{ ...rule, template: { ...template, amount: -1 } }] }],
    ['accountGroups 1: groupType', { accountGroups: [{ ...defaults.accountGroups[0], groupType: 'loan' }] }],
    ['repeatRules 1: frequency', { repeatRules: [{ ...rule, frequency: 'hourly' }] }],
    ['repeatRules 1: intervalCount', { repeatRules: [{ ...rule, intervalCount: 0 }] }],
    ['repeatRules 1: intervalCount', { repeatRules: [{ ...rule, intervalCount: 1.5 }] }],
    ['repeatRules 1: intervalCount', { repeatRules: [{ ...rule, intervalCount: '2' }] }],
    ['transactions 1: toAmount', { transactions: [{ ...transaction, toAmount: 'x' }] }],
    ['transactions 1: accountAmount', { transactions: [{ ...transaction, accountAmount: 'x' }] }],
    ['repeatRules 1: template', { repeatRules: [{ ...rule, template: undefined }] }],
    ['repeatRules 1: template amount', { repeatRules: [{ ...rule, template: { ...template, amount: null } }] }],
  ])('wrong row: %s', (problem, changes) => {
    expect(parse(changes)).toEqual({ ok: false, problem });
  });
});

describe('the backup file', () => {
  it('leaves the PIN hash out and loads again with everything else', () => {
    const text = toBackupText({ ...defaults, settings: current });
    expect(text).not.toContain('passcodeHash');
    expect(text).not.toContain('current-pin');
    const result = parseBackup(text, current);
    expect(result.ok && result.data.settings).toEqual(current);
  });

  it('repeats every time when an older file has no interval', () => {
    expect(parseOk({ repeatRules: [rule] }).data.repeatRules[0].intervalCount).toBe(1);
  });

  it('keeps the account amounts, and loads entries without them', () => {
    const { transactions } = parseOk({
      transactions: [transaction, { ...transaction, id: 't2', accountAmount: 0.3, toAmount: 9.99 }],
    }).data;
    expect(transactions[0].toAmount ?? null).toBeNull();
    expect(transactions[1]).toMatchObject({ accountAmount: 0.3, toAmount: 9.99 });
  });

  it('does not take old rates for those of today', () => {
    const today = { ...current, ratesDate: '2026-12-25' };
    const read = (settings: object) => {
      const result = parseBackup(JSON.stringify({ ...defaults, settings }), today);
      return result.ok && result.data.settings.ratesDate;
    };
    expect(read(defaults.settings) ?? null).toBeNull();
    expect(read({ ...defaults.settings, ratesDate: '2026-11-01' })).toBe('2026-11-01');
  });
});
