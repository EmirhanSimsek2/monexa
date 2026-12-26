import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot, RepeatRule, Transaction } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { buildBase, diffSnapshot, findConflicts, isEmptyDiff, mergeLocalChanges, mustHoldDeletes } from './sync';

const tx = (id: string, fields: Partial<Transaction> = {}): Transaction => ({
  id,
  type: 'expense',
  date: '2026-12-01T12:00:00.000Z',
  amount: 10,
  currency: 'TRY',
  exchangeRate: 1,
  mainAmount: 10,
  feeAmount: 0,
  accountId: 'cash',
  note: id,
  isImportant: false,
  description: '',
  tags: [],
  createdAt: '2026-12-01T12:00:00.000Z',
  ...fields,
});

const RULE: RepeatRule = {
  id: 'rule',
  frequency: 'monthly',
  intervalCount: 1,
  nextDate: '2026-12-10',
  active: true,
  template: { type: 'expense', amount: 5, currency: 'TRY', accountId: 'cash', note: '', description: '', tags: [] },
};

/** The state both devices had at the last sync. */
const SYNCED: AppDataSnapshot = {
  version: 1,
  settings: createDefaultSnapshot().settings,
  accountGroups: [{ id: 'group', name: 'Cash', groupType: 'cash', sortOrder: 0 }],
  accounts: ['cash', 'bank'].map((id, sortOrder) => ({
    id,
    groupId: 'group',
    name: id,
    currency: 'TRY',
    initialBalance: 0,
    includeInTotals: true,
    sortOrder,
  })),
  categories: [
    { id: 'food', type: 'expense', name: 'Food', icon: '', color: '', sortOrder: 0 },
    { id: 'lunch', type: 'expense', name: 'Lunch', icon: '', color: '', parentId: 'food', sortOrder: 0 },
  ],
  tags: [{ id: 'tag', name: 'Work', color: '' }],
  repeatRules: [RULE],
  transactions: [tx('t1', { categoryId: 'food', subcategoryId: 'lunch' }), tx('t2', { accountId: 'bank' })],
  bookmarks: [
    { id: 'bm', type: 'expense', amount: 1, currency: 'TRY', categoryId: 'food', note: '', description: '', tags: [], sortOrder: 0 },
  ],
  budgets: [
    { id: 'overall', categoryId: null, period: 'monthly', amount: 100 },
    { id: 'food-budget', categoryId: 'food', period: 'monthly', amount: 50 },
  ],
  goals: [{ id: 'trip', name: 'Trip', targetAmount: 1000, savedAmount: 0, accountId: 'bank', sortOrder: 0 }],
};
const BASE = buildBase('owner', SYNCED, 7);

const edit = (id: string, fields: Partial<Transaction>, data = SYNCED): AppDataSnapshot => ({
  ...data,
  transactions: data.transactions.map((t) => (t.id === id ? { ...t, ...fields } : t)),
});
const add = (row: Transaction, data = SYNCED): AppDataSnapshot => ({ ...data, transactions: [row, ...data.transactions] });
const removeTx = (id: string, data = SYNCED): AppDataSnapshot => ({
  ...data,
  transactions: data.transactions.filter((t) => t.id !== id),
});
/** Deletes the account with its entries, as the app does. */
const removeBank = (data = SYNCED): AppDataSnapshot => ({
  ...data,
  accounts: data.accounts.filter((a) => a.id !== 'bank'),
  transactions: data.transactions.filter((t) => t.accountId !== 'bank'),
});
const withRule = (fields: Partial<RepeatRule>): AppDataSnapshot => ({ ...SYNCED, repeatRules: [{ ...RULE, ...fields }] });
const withTheme = (theme: 'dark' | 'light', accentColor = SYNCED.settings.accentColor): AppDataSnapshot => ({
  ...SYNCED,
  settings: { ...SYNCED.settings, theme, accentColor },
});

const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
const find = (data: AppDataSnapshot, id: string) => data.transactions.find((t) => t.id === id);

describe('diffSnapshot', () => {
  it('is empty right after a sync', () => {
    expect(isEmptyDiff(diffSnapshot(BASE, SYNCED))).toBe(true);
  });

  it('ignores the key order and null instead of an absent field', () => {
    const [first, ...rest] = SYNCED.transactions;
    const reordered = Object.fromEntries(Object.entries({ ...first, photoUrl: null }).reverse()) as unknown as Transaction;
    expect(isEmptyDiff(diffSnapshot(BASE, { ...SYNCED, transactions: [reordered, ...rest] }))).toBe(true);
  });

  it('holds only the rows that were added, changed or deleted', () => {
    const diff = diffSnapshot(BASE, add(tx('new'), removeTx('t2', edit('t1', { amount: 11 }))));
    expect(ids(diff.upserts.transactions)).toEqual(['new', 't1']);
    expect(diff.deletes.transactions).toEqual(['t2']);
    expect(diff.settings).toBeNull();
    expect(diff.upserts.accounts).toEqual([]);
    expect(diff.deletes.accounts).toEqual([]);
  });

  it('holds changed settings', () => {
    const local = withTheme('light');
    expect(diffSnapshot(BASE, local).settings).toEqual(local.settings);
  });
});

// `withoutDanglingRefs` is private: every diff and base goes through it
describe('references to deleted rows', () => {
  const withoutFood: AppDataSnapshot = { ...SYNCED, categories: SYNCED.categories.filter((c) => c.id !== 'food') };

  it('clears references to a deleted category and drops its budget', () => {
    const diff = diffSnapshot(BASE, withoutFood);
    expect(diff.deletes.categories).toEqual(['food']);
    expect(diff.upserts.categories).toMatchObject([{ id: 'lunch', parentId: null }]);
    expect(diff.upserts.transactions).toMatchObject([{ id: 't1', categoryId: null, subcategoryId: 'lunch' }]);
    expect(diff.upserts.bookmarks).toMatchObject([{ id: 'bm', categoryId: null }]);
    expect(diff.deletes.budgets).toEqual(['food-budget']); // the overall budget (null) stays
    expect(diff.upserts.budgets).toEqual([]);
  });

  it('clears the references of an entry to a deleted account and a deleted rule', () => {
    const local = add(tx('new', { type: 'transfer', toAccountId: 'gone', repeatRuleId: 'gone' }));
    expect(diffSnapshot(BASE, local).upserts.transactions).toMatchObject([
      { id: 'new', toAccountId: null, repeatRuleId: null },
    ]);
  });

  it('sees no change when the base was built from the same dangling data', () => {
    expect(isEmptyDiff(diffSnapshot(buildBase('owner', withoutFood), withoutFood))).toBe(true);
  });

  it('skips an entry whose own account is gone instead of sending it', () => {
    const diff = diffSnapshot(BASE, add(tx('orphan', { accountId: 'gone' })));
    expect(diff.upserts.transactions).toEqual([]);
    expect(ids(diff.skipped)).toEqual(['orphan']);
    expect(isEmptyDiff(diff)).toBe(false);
  });
});

describe('findConflicts', () => {
  const keys = (cloud: AppDataSnapshot, local: AppDataSnapshot) => findConflicts(cloud, local, BASE).map((c) => c.key);

  it('reports a row that both sides changed differently', () => {
    const [cloud, local] = [edit('t1', { amount: 20 }), edit('t1', { amount: 30 })];
    expect(findConflicts(cloud, local, BASE)).toEqual([
      { key: 'transactions:t1', table: 'transactions', local: find(local, 't1'), cloud: find(cloud, 't1') },
    ]);
  });

  it('reports a change on one side and a delete on the other', () => {
    const changed = edit('t1', { amount: 20 });
    expect(findConflicts(removeTx('t1'), changed, BASE)).toMatchObject([{ key: 'transactions:t1', cloud: null }]);
    expect(findConflicts(changed, removeTx('t1'), BASE)).toMatchObject([{ key: 'transactions:t1', local: null }]);
  });

  it('reports settings that both sides changed differently', () => {
    expect(keys(withTheme('light'), withTheme('dark', '#000000'))).toEqual(['settings']);
    expect(keys(withTheme('light'), withTheme('light'))).toEqual([]);
  });

  it('does not ask about the rates of a day that two devices fetched', () => {
    const withRate = (rateToMain: number, ratesDate: string | null, theme: 'dark' | 'light' = 'dark') => ({
      ...SYNCED,
      settings: { ...SYNCED.settings, theme, ratesDate, subCurrencies: [{ code: 'USD', symbol: '$', rateToMain }] },
    });
    expect(keys(withRate(50, '2026-12-25'), withRate(51, '2026-12-25'))).toEqual([]);
    expect(keys(withRate(50, '2026-12-25'), withRate(51, '2026-12-25', 'light'))).toEqual(['settings']);
    expect(keys(withRate(50, null), withRate(51, null))).toEqual(['settings']);
  });

  describe('when the cloud got the rates of a new day', () => {
    const usd = (rateToMain: number) => [{ code: 'USD', symbol: '$', rateToMain }];
    const withSettings = (fields: Partial<AppDataSnapshot['settings']>): AppDataSnapshot => ({
      ...SYNCED,
      settings: { ...SYNCED.settings, subCurrencies: usd(50), ratesDate: '2026-12-24', ...fields },
    });
    const base = buildBase('owner', withSettings({}), 7);
    const today = { subCurrencies: usd(51), ratesDate: '2026-12-25' };
    const merge = (cloud: AppDataSnapshot, local: AppDataSnapshot) => {
      expect(findConflicts(cloud, local, base)).toEqual([]);
      return mergeLocalChanges(cloud, local, base).settings;
    };

    it('keeps a setting that was changed here together with the new rates', () => {
      expect(merge(withSettings(today), withSettings({ theme: 'light' }))).toEqual(
        withSettings({ ...today, theme: 'light' }).settings
      );
    });

    it('keeps a setting of the cloud when only the rates changed here', () => {
      const cloud = withSettings({ mainCurrency: 'EUR', subCurrencies: usd(0.9) });
      expect(merge(cloud, withSettings(today))).toEqual(cloud.settings);
      expect(merge(withSettings({ theme: 'light' }), withSettings(today))).toMatchObject({ ...today, theme: 'light' });
    });

    it('keeps a rate that was typed on one side, also on the same day', () => {
      const typed = withSettings({ subCurrencies: usd(45) });
      const light = withSettings({ theme: 'light' });
      const both = withSettings({ theme: 'light', subCurrencies: usd(45) }).settings;
      expect(merge(light, typed)).toEqual(both);
      expect(merge(typed, light)).toEqual(both);
      expect(findConflicts(typed, withSettings({ subCurrencies: usd(46) }), base)).toHaveLength(1);
    });

    it('asks about rates typed by hand, and when both sides changed something else', () => {
      const typed = { autoRates: false } as const;
      const both = [withSettings({ ...typed, subCurrencies: usd(45) }), withSettings({ ...typed, subCurrencies: usd(46) })];
      expect(findConflicts(both[0], both[1], base).map((c) => c.key)).toEqual(['settings']);
      const other = [withSettings({ ...today, theme: 'light' }), withSettings({ monthlyStartDay: 5 })];
      expect(findConflicts(other[0], other[1], base).map((c) => c.key)).toEqual(['settings']);
    });

    it('still asks with a base from before the daily rates', () => {
      const { settingsParts: _, ...old } = base;
      expect(findConflicts(withSettings(today), withSettings({ theme: 'light' }), old)).toHaveLength(1);
    });
  });

  it.each([
    ['different rows', edit('t1', { amount: 20 }), edit('t2', { amount: 20 })],
    ['the same change', edit('t1', { amount: 20 }), edit('t1', { amount: 20 })],
    ['the same delete', removeTx('t1'), removeTx('t1')],
    ['a change only in the cloud', edit('t1', { amount: 20 }), SYNCED],
    ['a change only here', SYNCED, edit('t1', { amount: 20 })],
    ['a delete only here', SYNCED, removeTx('t1')],
    ['only a different next date of a rule', withRule({ nextDate: '2027-01-10' }), withRule({ nextDate: '2027-02-10' })],
  ])('reports nothing for %s', (_case, cloud, local) => {
    expect(keys(cloud, local)).toEqual([]);
  });

  it('reports a rule that differs in more than the next date', () => {
    const cloud = withRule({ nextDate: '2027-01-10' });
    expect(keys(cloud, withRule({ nextDate: '2027-02-10', active: false }))).toEqual(['repeatRules:rule']);
  });
});

describe('mergeLocalChanges', () => {
  it('returns the cloud data when nothing changed here, so a stale device undoes nothing', () => {
    const cloud = add(tx('cloud-new'), removeTx('t2', edit('t1', { amount: 20 })));
    expect(mergeLocalChanges(cloud, SYNCED, BASE)).toBe(cloud);
  });

  it('keeps the changes of both sides', () => {
    const cloud = add(tx('cloud-new'), edit('t2', { amount: 20 }));
    const local = add(tx('local-new'), removeTx('t1'));
    const merged = mergeLocalChanges(cloud, local, BASE);
    expect(ids(merged.transactions)).toEqual(['cloud-new', 'local-new', 't2']);
    expect(find(merged, 't2')?.amount).toBe(20);
  });

  it('resolves a conflict for the side the user chose', () => {
    const [cloud, local] = [edit('t1', { amount: 20 }), edit('t1', { amount: 30 })];
    expect(find(mergeLocalChanges(cloud, local, BASE), 't1')?.amount).toBe(30);
    expect(find(mergeLocalChanges(cloud, local, BASE, new Set(['transactions:t1'])), 't1')?.amount).toBe(20);
  });

  it('brings a row back when the cloud wins against a delete', () => {
    const cloud = edit('t1', { amount: 20 });
    const merged = mergeLocalChanges(cloud, removeTx('t1'), BASE, new Set(['transactions:t1']));
    expect(find(merged, 't1')?.amount).toBe(20);
  });

  it('takes the settings of the chosen side', () => {
    const [cloud, local] = [withTheme('light'), withTheme('dark', '#000000')];
    expect(mergeLocalChanges(cloud, local, BASE).settings).toEqual(local.settings);
    expect(mergeLocalChanges(cloud, local, BASE, new Set(['settings'])).settings).toEqual(cloud.settings);
  });

  it('keeps the later next date of a rule', () => {
    const [early, late] = [withRule({ nextDate: '2027-01-10' }), withRule({ nextDate: '2027-02-10' })];
    expect(mergeLocalChanges(late, early, BASE).repeatRules[0].nextDate).toBe('2027-02-10');
    expect(mergeLocalChanges(early, late, BASE).repeatRules[0].nextDate).toBe('2027-02-10');
  });

  it('keeps one of two entries that both devices generated for the same day of a rule', () => {
    const generated = { repeatRuleId: 'rule', date: '2026-12-10T12:00:00.000Z' };
    const merged = mergeLocalChanges(add(tx('theirs', generated)), add(tx('mine', generated)), BASE);
    expect(ids(merged.transactions)).toEqual(['t1', 't2', 'theirs']);
  });

  it('keeps an account that one side deleted while the other added an entry to it', () => {
    const entry = tx('new', { accountId: 'bank' });
    for (const merged of [
      mergeLocalChanges(removeBank(), add(entry), BASE),
      mergeLocalChanges(add(entry), removeBank(), BASE),
    ]) {
      expect(ids(merged.accounts)).toEqual(['bank', 'cash']);
      expect(ids(merged.transactions)).toEqual(['new', 't1']);
    }
  });

  it('keeps entries that exist only here because they cannot be sent', () => {
    const merged = mergeLocalChanges(edit('t1', { amount: 20 }), add(tx('orphan', { accountId: 'gone' })), BASE);
    expect(ids(merged.transactions)).toEqual(['orphan', 't1', 't2']);
  });
});

describe('mustHoldDeletes', () => {
  const none = new Set<object>();

  it('lets deletes through when every row was written', () => {
    expect(mustHoldDeletes(BASE, diffSnapshot(BASE, removeBank()), none)).toBe(false);
  });

  it('holds them while a row was refused', () => {
    const diff = diffSnapshot(BASE, add(tx('new'), removeBank()));
    expect(mustHoldDeletes(BASE, diff, new Set(diff.upserts.transactions))).toBe(true);
  });

  it('holds them while a skipped entry still has a copy in the cloud', () => {
    const local = { ...edit('t2', { note: 'changed' }), accounts: SYNCED.accounts.filter((a) => a.id !== 'bank') };
    const diff = diffSnapshot(BASE, local);
    expect(ids(diff.skipped)).toEqual(['t2']);
    expect(mustHoldDeletes(BASE, diff, none)).toBe(true);
  });

  it('does not hold them for a skipped entry that was never in the cloud', () => {
    const diff = diffSnapshot(BASE, add(tx('orphan', { accountId: 'gone' })));
    expect(mustHoldDeletes(BASE, diff, none)).toBe(false);
  });
});

describe('goals', () => {
  it('are sent without an account that is gone, and merged like other rows', () => {
    const [goal] = SYNCED.goals;
    expect(diffSnapshot(BASE, removeBank()).upserts.goals).toEqual([{ ...goal, accountId: null }]);
    const cloud = { ...SYNCED, goals: [goal, { ...goal, id: 'cloud' }] };
    const local = { ...SYNCED, goals: [{ ...goal, savedAmount: 5 }, { ...goal, id: 'local' }] };
    expect(ids(mergeLocalChanges(cloud, local, BASE).goals)).toEqual(['cloud', 'local', 'trip']);
    expect(mergeLocalChanges(cloud, local, BASE).goals.find((g) => g.id === 'trip')?.savedAmount).toBe(5);
  });
});
