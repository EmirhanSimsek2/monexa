import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types/finance';
import { NOW, rule, snapshot, tx } from './planning.fixtures';
import { findRegularPayments } from './recurring';

const find = (transactions: Transaction[], repeatRules = snapshot().repeatRules) =>
  findRegularPayments(snapshot({ transactions, repeatRules }), NOW);
const monthly = (note: string, amounts: number[], day = '10', fields: Partial<Transaction> = {}) =>
  amounts.map((amount, i) => {
    const month = 12 - (amounts.length - 1 - i);
    return tx(`2026-${String(month).padStart(2, '0')}-${day}`, amount, { note, ...fields });
  });

describe('findRegularPayments', () => {
  it('finds a monthly payment by its note, whatever its capitals and spaces', () => {
    const entries = monthly('Spotify', [60, 60, 60, 60]);
    entries[1].note = ' spotify ';
    const [found, ...rest] = find(entries);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({
      label: 'Spotify',
      amount: 60,
      yearlyCost: 720,
      frequency: 'monthly',
      nextDay: '2027-01-10',
      change: null,
      ruleId: null,
    });
    expect(found.entryIds).toHaveLength(4);
  });

  it('shows the last price rise', () => {
    const [found] = find(monthly('Phone', [567, 567, 727, 727]));
    expect(found.change).toEqual({ from: 567, to: 727, day: '2026-11-10' });
    expect(found.amount).toBe(727);
  });

  it('does not take everyday shopping for a subscription', () => {
    const days = ['2026-10-03', '2026-10-09', '2026-10-30', '2026-11-04', '2026-11-28', '2026-12-02', '2026-12-20'];
    expect(find(days.map((day) => tx(day, 45, { note: 'Coffee' })))).toEqual([]);
    // Monthly, but never a similar amount
    expect(find(monthly('Market', [100, 900, 150, 700]))).toEqual([]);
    // Two entries can be chance
    expect(find(monthly('Haircut', [300, 300]))).toEqual([]);
  });

  it('leaves out what has stopped, installments and transfers', () => {
    const old = ['2026-06-10', '2026-07-10', '2026-08-10'].map((day) => tx(day, 90, { note: 'Netflix' }));
    const installments = monthly('Phone', [500, 500, 500], '10', { installmentGroupId: 'g' });
    const transfers = monthly('Savings', [500, 500, 500], '10', { type: 'transfer', toAccountId: 'saved' });
    expect(find([...old, ...installments, ...transfers])).toEqual([]);
  });

  it('expects a late one today, until two weeks have passed', () => {
    const at = (day: string) => find(['09', '10', '11'].map((m) => tx(`2026-${m}-${day}`, 90, { note: 'Gym' })));
    expect(at('20')[0].nextDay).toBe('2026-12-24');
    expect(at('08')).toEqual([]);
  });

  it('finds a yearly payment and regular income', () => {
    const domain = [tx('2025-02-03', 400, { note: 'Domain' }), tx('2026-02-05', 500, { note: 'Domain' })];
    const grant = monthly('Scholarship', [3000, 3000, 3000], '07', { type: 'income' });
    expect(find([...domain, ...grant]).map((p) => [p.label, p.type, p.frequency, p.yearlyCost, p.nextDay])).toEqual([
      ['Scholarship', 'income', 'monthly', 36000, '2027-01-07'],
      ['Domain', 'expense', 'yearly', 500, '2027-02-05'],
    ]);
  });

  it('takes a repeat rule instead of its entries, and nothing for a paused one', () => {
    const active = { ...rule('2027-01-10', 200, { note: 'Rent' }), intervalCount: 2 };
    const paused = { ...rule('2027-01-10', 50, { note: 'Magazine' }), active: false };
    const found = find(
      [
        ...monthly('Rent', [150, 150, 200], '10', { repeatRuleId: active.id }),
        ...monthly('rent', [150, 150, 200], '11'),
        ...monthly('Magazine', [50, 50, 50], '10', { repeatRuleId: paused.id }),
      ],
      [active, paused]
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ ruleId: active.id, yearlyCost: 1200, change: { from: 150, to: 200 } });
  });

  it('counts entries made by hand before a rule as the same payment, but not others with its note', () => {
    const rent = monthly('Rent', [100, 100, 100]);
    const others = [tx('2026-12-11', 5, { note: 'Rent' }), tx('2026-12-12', 100, { note: 'Rent' })];
    const [found] = find([...rent, ...others], [rule('2027-01-10', 100, { note: 'Rent' })]);
    expect(found.entryIds).toEqual(rent.map((t) => t.id));
  });

  it('leaves entries alone that were made next to those of the rule', () => {
    const market = rule('2027-01-01', 100, { note: 'Market' });
    const own = monthly('Market', [100, 100, 100], '01', { repeatRuleId: market.id });
    const [found] = find([...own, ...monthly('Market', [90, 90, 90], '15')], [market]);
    expect(found.entryIds).toEqual(own.map((t) => t.id));
  });

  it('keeps the last day of the month after a short month', () => {
    const [found] = find(['2026-09-30', '2026-10-31', '2026-11-30'].map((day) => tx(day, 60, { note: 'Fee' })));
    expect(found).toMatchObject({ expectedDay: '2026-12-31', anchorDay: 31 });
  });
});
