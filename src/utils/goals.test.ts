import { describe, expect, it } from 'vitest';
import type { Goal } from '../types/finance';
import { convertMainCurrency } from './accounting';
import { removeAccount } from './edits';
import { getGoalStatus, withGoal } from './goals';
import { snapshot, tx } from './planning.fixtures';

const TODAY = '2026-12-24';
const goal = (fields: Partial<Goal> = {}): Goal => ({
  id: 'g',
  name: 'Laptop',
  targetAmount: 1200,
  savedAmount: 300,
  sortOrder: 0,
  ...fields,
});

describe('getGoalStatus', () => {
  it('divides what is left by the months, this one included', () => {
    expect(getGoalStatus(snapshot(), goal({ targetDate: '2027-02-15' }), TODAY)).toMatchObject({
      saved: 300,
      left: 900,
      percent: 25,
      perMonth: 300,
      isLate: false,
    });
  });

  it('counts the balance of its account today', () => {
    const data = snapshot({ transactions: [tx('2026-12-01', 4400, { accountId: 'saved' }), tx('2027-01-01', 600, { accountId: 'saved' })] });
    expect(getGoalStatus(data, goal({ accountId: 'saved' }), TODAY)).toMatchObject({ saved: 600, left: 600, perMonth: null });
  });

  it('knows a reached goal and a missed date', () => {
    expect(getGoalStatus(snapshot(), goal({ savedAmount: 1500, targetDate: '2026-01-01' }), TODAY)).toMatchObject({
      left: 0,
      percent: 100,
      perMonth: null,
      isLate: false,
    });
    expect(getGoalStatus(snapshot(), goal({ targetDate: '2026-12-01' }), TODAY)).toMatchObject({ isLate: true, perMonth: null });
  });
});

describe('goals in the data', () => {
  it('are added, or replaced in their place', () => {
    const data = withGoal(withGoal(snapshot(), goal()), goal({ id: 'g2' }));
    expect(withGoal(data, goal({ name: 'New' })).goals.map((g) => g.name)).toEqual(['New', 'Laptop']);
  });

  it('forget a deleted account and follow a new main currency', () => {
    const data = snapshot({ goals: [goal({ accountId: 'saved' })] });
    expect(removeAccount(data, 'saved').goals[0].accountId).toBeNull();
    expect(convertMainCurrency(data, 'USD', 40).goals[0]).toMatchObject({ targetAmount: 30, savedAmount: 7.5 });
  });
});
