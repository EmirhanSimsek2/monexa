import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot, Bookmark, RepeatRule, Transaction } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { countCurrencyUses, withBulkChanges, withDueRepeats, withEditedBookmark, withImported, withTag } from './edits';

const TODAY = new Date(2026, 11, 24, 10);
const defaults = createDefaultSnapshot();
const cash = defaults.accounts[0];
const data: AppDataSnapshot = {
  ...defaults,
  settings: { ...defaults.settings, mainCurrency: 'TRY', subCurrencies: [{ code: 'USD', symbol: '$', rateToMain: 40 }] },
  accounts: [cash, { ...cash, id: 'usd', name: 'Dollar', currency: 'USD' }],
  tags: [{ id: 'work', name: 'Work', color: '#fff' }],
};

const rule = (fields: Partial<RepeatRule> = {}): RepeatRule => ({
  id: '11111111-2222-4333-8444-555555555555',
  frequency: 'monthly',
  intervalCount: 1,
  nextDate: '2026-12-01',
  active: true,
  template: { type: 'expense', amount: 80, currency: 'TRY', accountId: 'usd', note: '', description: '', tags: [] },
  ...fields,
});

const entry: Transaction = {
  id: 't1',
  type: 'expense',
  date: '2026-12-01T12:00:00.000Z',
  amount: 80,
  currency: 'TRY',
  exchangeRate: 1,
  mainAmount: 80,
  feeAmount: 0,
  accountId: 'usd',
  note: '',
  isImportant: false,
  description: '',
  tags: [],
  createdAt: '2026-12-01T12:00:00.000Z',
};

describe('withDueRepeats', () => {
  it('adds due entries with what they take from the account', () => {
    const next = withDueRepeats({ ...data, repeatRules: [rule()] }, TODAY);
    expect(next.transactions).toMatchObject([{ amount: 80, accountAmount: 2 }]);
    expect(next.repeatRules[0].nextDate).toBe('2027-01-01');
  });

  it('turns a rule off after its end date, also when there is no entry to add', () => {
    const next = withDueRepeats({ ...data, repeatRules: [rule({ endDate: '2026-11-15' })] }, TODAY);
    expect(next.repeatRules[0].active).toBe(false);
    expect(next.transactions).toBe(data.transactions);
  });

  it.each([
    ['is not due', rule({ nextDate: '2027-01-01' })],
    ['is paused', rule({ active: false })],
    ['has no account', rule({ template: { ...rule().template, accountId: 'gone' } })],
  ])('returns the same data when the rule %s', (_case, r) => {
    const before = { ...data, repeatRules: [r] };
    expect(withDueRepeats(before, TODAY)).toBe(before);
  });
});

describe('withTag', () => {
  it('adds a new name and changes a tag that is there', () => {
    const added = withTag(data, { id: 'new', name: 'Trip', color: '#000' });
    expect(added.tags.map((t) => t.name)).toEqual(['Work', 'Trip']);
    expect(withTag(added, { ...added.tags[1], name: 'Travel' }).tags.map((t) => t.name)).toEqual(['Work', 'Travel']);
  });

  it.each(['work', ' Work ', 'İş'])('does not add "%s" a second time', (name) => {
    expect(withTag(data, { id: 'new', name, color: '#000' })).toBe(data);
  });
});

describe('withEditedBookmark', () => {
  const bookmark = (id: string, sortOrder: number): Bookmark => ({
    id,
    type: 'expense',
    amount: 10,
    currency: 'TRY',
    accountId: 'usd',
    note: '',
    description: '',
    tags: [],
    sortOrder,
  });
  const before = { ...data, bookmarks: [bookmark('a', 0), bookmark('b', 1)] };

  it('changes only that bookmark, in its place, and adds its new tags', () => {
    const edited = { ...before.bookmarks[0], amount: 25, note: 'Lunch', tags: ['work', 'Trip'] };
    const after = withEditedBookmark(before, edited);
    expect(after.bookmarks).toEqual([edited, before.bookmarks[1]]);
    expect(after.tags.map((t) => t.name)).toEqual(['Work', 'Trip']);
    expect(after.transactions).toBe(before.transactions);
  });

  it('does not bring back a bookmark that is gone', () => {
    expect(withEditedBookmark(before, bookmark('gone', 0))).toBe(before);
  });
});

describe('withImported', () => {
  const euro = { ...cash, id: 'new', name: 'New', currency: 'USD' };
  const imported = {
    newAccounts: [euro],
    newCategories: [],
    transactions: [{ ...entry, accountId: 'new', tags: ['İş', 'Trip'] }, { ...entry, id: 't2', tags: ['trip'] }],
  };

  it('adds tag names that are not there yet, once and in either language', () => {
    expect(withImported(data, imported).tags.map((t) => t.name)).toEqual(['Work', 'Trip']);
  });

  it('fills the account amounts, also for new accounts', () => {
    expect(withImported(data, imported).transactions.map((t) => t.accountAmount)).toEqual([2, 2]);
  });
});

describe('countCurrencyUses', () => {
  it('counts accounts, entries, rules and bookmarks', () => {
    const used = {
      ...data,
      transactions: [{ ...entry, currency: 'USD' }],
      repeatRules: [rule({ template: { ...rule().template, currency: 'USD' } })],
    };
    expect(countCurrencyUses(used, 'USD')).toEqual({ accounts: 1, transactions: 1, rules: 1, bookmarks: 0 });
    expect(countCurrencyUses(used, 'EUR')).toEqual({ accounts: 0, transactions: 0, rules: 0, bookmarks: 0 });
  });
});

describe('withBulkChanges', () => {
  const rows: Transaction[] = [
    { ...entry, id: 'a', tags: ['Work'] },
    { ...entry, id: 'b', type: 'income' },
    { ...entry, id: 'c', type: 'transfer', toAccountId: 'usd' },
    { ...entry, id: 'd' },
  ];
  const all = { ...data, transactions: rows };
  const picked = new Set(['a', 'b', 'c']);
  const byId = (next: AppDataSnapshot) => Object.fromEntries(next.transactions.map((t) => [t.id, t]));

  it('sets a category only where the type fits, a subcategory with its parent', () => {
    const next = byId(withBulkChanges(all, picked, { category: { id: 'sub', type: 'expense', parentId: 'main' } }));
    expect(next.a).toMatchObject({ categoryId: 'main', subcategoryId: 'sub' });
    expect([next.b, next.c, next.d]).toEqual(rows.slice(1));
  });

  it('moves entries to another account, but no transfer onto itself', () => {
    const moved = { ...all, transactions: rows.map((t) => (t.id === 'c' ? { ...t, toAccountId: cash.id } : t)) };
    const next = byId(withBulkChanges(moved, picked, { accountId: cash.id }));
    expect([next.a, next.b, next.c, next.d].map((t) => t.accountId)).toEqual([cash.id, cash.id, 'usd', 'usd']);
    expect(next.a.accountAmount).toBeNull(); // a TRY entry on a TRY account
    expect(byId(withBulkChanges({ ...all, transactions: [next.a] }, picked, { accountId: 'usd' })).a.accountAmount).toBe(2);
  });

  it('adds a tag once and to the list of tags', () => {
    const next = withBulkChanges(all, picked, { addTag: ' work ' });
    expect(byId(next).a.tags).toEqual(['Work']);
    expect(withBulkChanges(all, picked, { addTag: 'Trip' }).tags.map((t) => t.name)).toEqual(['Work', 'Trip']);
    expect(byId(withBulkChanges(all, picked, { addTag: 'Trip' })).c.tags).toContain('Trip');
  });
});
