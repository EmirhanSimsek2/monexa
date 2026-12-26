import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { CLOUD_TABLES, readSnapshot, toSettingsRow, type CloudRow, type CloudState } from './cloudRows';
import { buildBase, diffSnapshot, isEmptyDiff, SYNC_TABLES } from './sync';

const SAMPLE: AppDataSnapshot = {
  version: 1,
  settings: {
    ...createDefaultSnapshot().settings,
    subCurrencies: [{ code: 'USD', symbol: '$', rateToMain: 40 }],
  },
  accountGroups: [{ id: 'group', name: 'Cash', groupType: 'cash', sortOrder: 0 }],
  accounts: [
    { id: 'cash', groupId: 'group', name: 'Cash', currency: 'TRY', initialBalance: 5, includeInTotals: true, sortOrder: 0 },
    { id: 'card', groupId: 'group', name: 'Card', currency: 'TRY', initialBalance: 0, includeInTotals: false, settlementDay: 15, note: 'n', sortOrder: 1 },
  ],
  categories: [{ id: 'food', type: 'expense', name: 'Food', icon: '🍔', color: '#fff', sortOrder: 0 }],
  tags: [{ id: 'tag', name: 'Work', color: '#fff' }],
  transactions: [
    {
      id: 't1',
      type: 'expense',
      date: '2026-12-01T12:00:00.000Z',
      amount: 10.5,
      currency: 'TRY',
      exchangeRate: 1,
      mainAmount: 10.5,
      feeAmount: 0,
      accountAmount: 0.3,
      toAmount: 1000.55,
      accountId: 'cash',
      categoryId: 'food',
      note: 'lunch',
      isImportant: true,
      description: '',
      tags: ['Work', 'a "quoted", tag'],
      repeatRuleId: 'rule',
      createdAt: '2026-12-01T12:00:00.000Z',
    },
  ],
  bookmarks: [
    { id: 'bm', type: 'expense', amount: 1, currency: 'TRY', categoryId: 'food', note: '', description: '', tags: ['Work'], sortOrder: 0 },
  ],
  budgets: [{ id: 'overall', categoryId: null, period: 'monthly', amount: 100 }],
  goals: [{ id: 'trip', name: 'Trip', targetAmount: 1000, savedAmount: 250, targetDate: '2027-06-30', accountId: 'cash', sortOrder: 0 }],
  repeatRules: [
    {
      id: 'rule',
      frequency: 'monthly',
      intervalCount: 1,
      nextDate: '2027-01-01',
      active: true,
      template: { type: 'expense', amount: 5, currency: 'TRY', accountId: 'cash', note: '', description: '', tags: ['Work'], anchorDay: 1 },
    },
  ],
};

/** A row as D1 returns it: 0 / 1 for booleans, JSON text for lists and objects. */
const stored = (row: object): CloudRow =>
  Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      column,
      typeof value === 'boolean' ? Number(value) : value !== null && typeof value === 'object' ? JSON.stringify(value) : value,
    ])
  );

/** SAMPLE in the cloud, with `broken` put over the columns of every row of a table. */
function cloudState(broken: Record<string, CloudRow> = {}): CloudState {
  const rows = Object.fromEntries(
    SYNC_TABLES.map((table) => {
      const { name } = CLOUD_TABLES[table];
      const toRow = CLOUD_TABLES[table].toRow as (row: object) => object;
      return [name, SAMPLE[table].map((row) => ({ ...stored(toRow(row)), ...broken[name] }))];
    })
  );
  return { revision: 1, settings: { ...stored(toSettingsRow(SAMPLE.settings)), ...broken.user_settings }, rows };
}

const read = (broken?: Record<string, CloudRow>) => readSnapshot(cloudState(broken))!;

describe('readSnapshot', () => {
  it('reads every row back exactly as it was sent', () => {
    const snapshot = read();
    expect(isEmptyDiff(diffSnapshot(buildBase(null, snapshot), SAMPLE))).toBe(true);
    expect(snapshot.transactions[0]).toMatchObject({ tags: SAMPLE.transactions[0].tags, isImportant: true, accountAmount: 0.3, toAmount: 1000.55 });
    expect(snapshot.repeatRules[0].template).toEqual(SAMPLE.repeatRules[0].template);
  });

  it('is null only when the cloud is empty', () => {
    const rows = Object.fromEntries(SYNC_TABLES.map((table) => [CLOUD_TABLES[table].name, []]));
    expect(readSnapshot({ revision: 0, settings: null, rows })).toBeNull();
  });

  it.each([['["Work"'], [''], ['null'], ['{"a":1}'], ['"Work"']])('reads the broken list %j as empty', (text) => {
    const snapshot = read({
      transactions: { tags: text },
      bookmarks: { tags: text },
      user_settings: { sub_currencies: text },
    });
    expect(snapshot.transactions[0]).toMatchObject({ id: 't1', amount: 10.5, note: 'lunch', tags: [] });
    expect(snapshot.bookmarks[0]).toMatchObject({ id: 'bm', tags: [] });
    expect(snapshot.settings).toMatchObject({ mainCurrency: SAMPLE.settings.mainCurrency, subCurrencies: [] });
  });

  it.each([['{"type":'], ['null'], ['[]'], ['5']])('leaves out a repeat rule with the broken template %j', (text) => {
    const snapshot = read({ repeat_rules: { template: text } });
    expect(snapshot.repeatRules).toEqual([]);
    expect(snapshot.transactions).toHaveLength(1);
    // The rule is not in the base either, so the next push does not delete it from the cloud
    expect(diffSnapshot(buildBase(null, snapshot), snapshot).deletes.repeatRules).toEqual([]);
  });
});
