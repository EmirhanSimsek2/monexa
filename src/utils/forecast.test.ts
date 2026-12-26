import { describe, expect, it } from 'vitest';
import type { AppDataSnapshot } from '../types/finance';
import { getTicks } from '../components/ForecastChart';
import { NOW, account, rule, snapshot, tx } from './planning.fixtures';
import { buildForecast, buildPurchase, estimateDailySpending, getForecastMonths, type ForecastOptions } from './forecast';
import { findRegularPayments } from './recurring';

const run = (data: AppDataSnapshot, options: Partial<ForecastOptions> = {}) =>
  buildForecast(data, { days: 30, now: NOW, ...options });
const on = (forecast: ReturnType<typeof run>, day: string) => forecast.points.find((p) => p.day === day)?.balance;
const list = (forecast: ReturnType<typeof run>) => forecast.events.map((e) => [e.day, e.kind, e.cash]);

describe('getTicks', () => {
  it.each([
    [0, 0, [0, 1]], // no money at all
    [5, 5, [5, 6]],
    [0, 100, [0, 50, 100]],
    [0, 110, [0, 50, 100, 150]],
    [-30, 90, [-50, 0, 50, 100]],
    [0, 0.01, [0, 0.01]],
  ])('from %d to %d', (min, max, ticks) => {
    expect(getTicks(min, max)).toEqual(ticks);
  });

  it('covers both values with different lines', () => {
    for (const [min, max] of [[-0.03, 0], [0, 0.8], [-1234.56, 98765.43], [0, 3e9]]) {
      const ticks = getTicks(min, max);
      expect(new Set(ticks).size).toBe(ticks.length);
      expect(ticks[0]).toBeLessThanOrEqual(min);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThan(8);
    }
  });
});

describe('buildForecast', () => {
  it('starts with the cash and bank money of today and has one point a day', () => {
    const forecast = run(snapshot());
    expect(forecast.startBalance).toBe(1000);
    expect(forecast.points).toHaveLength(31);
    expect(forecast.points[30]).toEqual({ day: '2027-01-23', balance: 1000 });
    expect(forecast.firstNegative).toBeNull();
  });

  it('counts later entries and repeat rules on their day', () => {
    const data = snapshot({
      transactions: [tx('2026-12-24', 100), tx('2027-01-02', 300)],
      repeatRules: [rule('2027-01-10', 900), rule('2026-12-28', 50, { type: 'income' })],
    });
    const forecast = run(data);
    expect(forecast.startBalance).toBe(900);
    expect(list(forecast)).toEqual([
      ['2026-12-28', 'repeat', 50],
      ['2027-01-02', 'planned', -300],
      ['2027-01-10', 'repeat', -900],
    ]);
    expect(forecast.lowest).toEqual({ day: '2027-01-10', balance: -250 });
    expect(forecast.firstNegative).toBe('2027-01-10');
  });

  it('pays each card statement on its payment day', () => {
    const data = snapshot({
      transactions: [
        tx('2026-12-10', 200, { accountId: 'visa' }), // closes on 25 December
        tx('2026-12-26', 70, { accountId: 'visa' }), // the statement after that
        tx('2027-01-20', 30, { accountId: 'visa' }),
      ],
    });
    const forecast = run(data, { days: 60 });
    expect(forecast.events.filter((e) => e.kind === 'card').map((e) => [e.day, e.cash])).toEqual([
      ['2027-01-05', -200],
      ['2027-02-05', -100],
    ]);
    // A purchase on the card moves no money itself
    expect(on(forecast, '2027-01-04')).toBe(1000);
    expect(on(forecast, '2027-02-22')).toBe(700);
  });

  it('takes a card payment that is planned after the payment day off the statement', () => {
    const data = snapshot({
      transactions: [
        tx('2026-12-10', 200, { accountId: 'visa' }),
        tx('2027-01-07', 200, { type: 'transfer', toAccountId: 'visa' }), // the 5th would be the payment day
      ],
    });
    const forecast = run(data, { days: 60 });
    expect(forecast.events.map((e) => [e.day, e.kind, e.cash])).toEqual([['2027-01-07', 'planned', -200]]);
    expect(forecast.points[60].balance).toBe(800);
  });

  it('takes a refund after the payment day off the next statement only', () => {
    const data = snapshot({
      transactions: [
        tx('2026-12-10', 900, { accountId: 'visa' }),
        tx('2027-01-15', 300, { accountId: 'visa', type: 'income' }),
        tx('2027-01-16', 500, { accountId: 'visa' }),
      ],
    });
    expect(run(data, { days: 60 }).events.filter((e) => e.kind === 'card').map((e) => e.cash)).toEqual([-900, -200]);
  });

  it('does not move later payments when one is late', () => {
    const data = snapshot({
      transactions: ['2026-09-20', '2026-10-20', '2026-11-20'].map((day) => tx(day, 100, { note: 'Rent' })),
    });
    const forecast = run(data, { days: 60, regularPayments: findRegularPayments(data, NOW) });
    expect(forecast.events.map((e) => e.day)).toEqual(['2026-12-24', '2027-01-20', '2027-02-20']);
  });

  it('does not ask again for what has been paid', () => {
    const data = snapshot({
      transactions: [
        tx('2026-11-20', 500, { accountId: 'visa' }),
        tx('2026-12-04', 500, { type: 'transfer', toAccountId: 'visa' }),
        tx('2026-12-10', 200, { accountId: 'visa' }),
        tx('2027-01-03', 150, { type: 'transfer', toAccountId: 'visa' }), // planned by the owner
      ],
    });
    expect(run(data).events.filter((e) => e.kind === 'card').map((e) => [e.day, e.cash])).toEqual([['2027-01-05', -50]]);
  });

  it('puts a statement whose payment day has passed on today', () => {
    const data = snapshot({ transactions: [tx('2026-11-20', 500, { accountId: 'visa' })] });
    const [event] = run(data).events;
    expect(event).toMatchObject({ day: '2026-12-24', cash: -500, isOverdue: true, balanceAfter: 500 });
  });

  it('names cards with debt but without their two days', () => {
    const data = snapshot({ transactions: [tx('2026-12-20', 40, { accountId: 'amex' })] });
    data.accounts.push(account('amex', { groupId: 'card', settlementDay: 5 }));
    expect(run(data).cardsWithoutDays.map((a) => a.id)).toEqual(['amex']);
  });

  it('ignores moves between cash and bank, but not their fee or money put aside', () => {
    const move = (toAccountId: string) =>
      snapshot({ transactions: [tx('2027-01-02', 100, { type: 'transfer', toAccountId, feeAmount: 5 })] });
    expect(run(move('wallet')).events[0].cash).toBe(-5);
    expect(run(move('saved')).events[0].cash).toBe(-105);
  });

  it('adds regular payments and everyday spending when asked', () => {
    const data = snapshot({
      transactions: ['2026-10-10', '2026-11-10', '2026-12-10'].map((day) => tx(day, 100, { note: 'Phone' })),
    });
    const forecast = run(data, { regularPayments: findRegularPayments(data, NOW), dailySpending: 10 });
    expect(list(forecast)).toEqual([['2027-01-10', 'regular', -100]]);
    expect(on(forecast, '2026-12-24')).toBe(700);
    expect(on(forecast, '2026-12-25')).toBe(690);
    expect(on(forecast, '2027-01-23')).toBe(300);
  });

  it('does not add the entries of a rule twice', () => {
    const data = snapshot({ repeatRules: [rule('2027-01-10', 100, { note: 'Rent' })] });
    expect(run(data, { regularPayments: findRegularPayments(data, NOW) }).events).toHaveLength(1);
  });
});

describe('trying out a purchase', () => {
  const input = { price: 100, installments: 3, accountId: 'visa', label: 'Headphones' };

  it('puts installments on the statements of the card', () => {
    const data = snapshot();
    const forecast = run(data, { days: 120, purchase: buildPurchase(data, input, NOW) });
    expect(forecast.events.filter((e) => e.kind === 'card').map((e) => [e.day, e.cash])).toEqual([
      ['2027-01-05', -33.33],
      ['2027-02-05', -33.33],
      ['2027-03-05', -33.34],
    ]);
    expect(forecast.points[120].balance).toBe(900);
  });

  it('takes the price from the bank account today, and leaves the data alone', () => {
    const data = snapshot();
    const forecast = run(data, { purchase: buildPurchase(data, { ...input, installments: 1, accountId: 'main' }, NOW) });
    expect(on(forecast, '2026-12-24')).toBe(900);
    expect(forecast.startBalance).toBe(1000);
    expect(data.transactions).toEqual([]);
    expect(buildPurchase(data, { ...input, accountId: 'gone' }, NOW)).toEqual([]);
  });
});

describe('estimateDailySpending', () => {
  it('takes the middle month, without installments and regular payments', () => {
    const data = snapshot({
      transactions: [
        tx('2026-12-20', 300),
        tx('2026-11-20', 9000), // one big purchase
        tx('2026-10-20', 600),
        tx('2026-12-21', 5000, { installmentGroupId: 'g' }),
        tx('2026-12-22', 700, { type: 'income' }),
        tx('2026-08-01', 1),
        ...['2026-10-10', '2026-11-10', '2026-12-10'].map((day) => tx(day, 100, { note: 'Phone' })),
      ],
    });
    expect(estimateDailySpending(data, findRegularPayments(data, NOW), NOW)).toBe(20);
  });

  it('leaves out a payment that now has a rule, and money spent from savings', () => {
    const data = snapshot({
      transactions: [
        ...['2026-10-01', '2026-11-01', '2026-12-01'].map((day) => tx(day, 30_000, { note: 'Rent' })),
        ...['2026-10-05', '2026-11-05', '2026-12-05'].map((day) => tx(day, 300)),
        ...['2026-10-06', '2026-11-06', '2026-12-06'].map((day) => tx(day, 900, { accountId: 'saved' })),
        tx('2026-08-01', 1),
      ],
      repeatRules: [rule('2027-01-01', 30_000, { note: 'Rent' })],
    });
    expect(estimateDailySpending(data, findRegularPayments(data, NOW), NOW)).toBe(10);
  });

  it('says nothing when the entries are too new', () => {
    expect(estimateDailySpending(snapshot({ transactions: [tx('2026-12-10', 100)] }), [], NOW)).toBeNull();
  });
});

describe('getForecastMonths', () => {
  it('sums up each month', () => {
    const data = snapshot({
      transactions: [tx('2027-01-02', 300), tx('2027-01-03', 200, { type: 'income' })],
    });
    expect(getForecastMonths(run(data, { dailySpending: 10 }))).toEqual([
      { month: '2026-12', income: 0, spending: 70, lowest: 930, end: 930 },
      { month: '2027-01', income: 200, spending: 530, lowest: 600, end: 600 },
    ]);
  });
});
