import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot, Budget } from '../types/finance';
import { getBudgetPace, getBudgetStatuses, suggestBudgets } from './budgets';
import { NOW, snapshot, tx } from './planning.fixtures';

const category = (id: string, parentId: string | null = null) => ({
  id,
  type: 'expense' as const,
  name: id,
  icon: '',
  color: '',
  parentId,
  sortOrder: 0,
});
const budget = (categoryId: string | null, amount: number): Budget => ({
  id: `b-${categoryId}`,
  categoryId,
  period: 'monthly',
  amount,
});
const withCarryOver = (data: AppDataSnapshot): AppDataSnapshot => ({ ...data, settings: { ...data.settings, carryOver: true } });

const DATA = snapshot({
  categories: [category('food'), category('lunch', 'food'), category('bus')],
  transactions: [
    tx('2026-11-10', 700, { categoryId: 'food' }),
    tx('2026-12-02', 300, { categoryId: 'food', subcategoryId: 'lunch' }),
    tx('2026-12-05', 100, { categoryId: 'bus' }),
    tx('2026-12-06', 999, { type: 'income' }),
  ],
  budgets: [budget('food', 1000), budget(null, 600)],
});

describe('getBudgetStatuses', () => {
  it('compares each budget with the spending of the month, the overall one first', () => {
    expect(getBudgetStatuses(DATA, 2026, 11)).toEqual([
      { categoryId: null, amount: 600, carried: 0, available: 600, spent: 400, left: 200 },
      { categoryId: 'food', amount: 1000, carried: 0, available: 1000, spent: 300, left: 700 },
    ]);
  });

  it('carries over what the month before left, or spent too much', () => {
    expect(getBudgetStatuses(withCarryOver(DATA), 2026, 11)).toMatchObject([
      { categoryId: null, carried: -100, available: 500, left: 100 },
      { categoryId: 'food', carried: 300, available: 1300, left: 1000 },
    ]);
  });

  it('carries nothing from a month without entries', () => {
    expect(getBudgetStatuses(withCarryOver(DATA), 2026, 10)[0]).toMatchObject({ carried: 0, available: 600 });
  });
});

describe('getBudgetPace', () => {
  const status = getBudgetStatuses(DATA, 2026, 11)[0];

  it('spreads the rest over the days that are left, today included', () => {
    // 24 to 31 December are 8 days
    expect(getBudgetPace(status, 2026, 11, 1, NOW)).toEqual({ daysLeft: 8, perDay: 25, perWeek: 175, isFast: false });
  });

  it('says when spending is ahead of the days', () => {
    expect(getBudgetPace(status, 2026, 11, 1, new Date(2026, 11, 10))).toMatchObject({ daysLeft: 22, isFast: true });
  });

  it('has no answer for another month or when nothing is left', () => {
    expect(getBudgetPace(status, 2026, 10, 1, NOW)).toBeNull();
    expect(getBudgetPace({ ...status, left: 0 }, 2026, 11, 1, NOW)).toBeNull();
  });
});

describe('suggestBudgets', () => {
  const months = (amounts: number[]) =>
    amounts.map((amount, i) => tx(`2026-${String(11 - i).padStart(2, '0')}-01`, amount, { categoryId: 'food' }));

  it('takes the usual month, so one large purchase does not count', () => {
    const data = { ...DATA, transactions: months([312, 290, 5000]) };
    expect(suggestBudgets(data, NOW)).toEqual([
      { categoryId: null, amount: 320 },
      { categoryId: 'food', amount: 320 },
    ]);
  });

  it('needs two whole months; the current one does not count', () => {
    expect(suggestBudgets({ ...DATA, transactions: [...months([300]), tx('2026-12-03', 50)] }, NOW)).toEqual([]);
  });
});
