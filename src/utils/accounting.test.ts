import { describe, expect, it } from 'vitest';
import type { Account, AccountGroup, RepeatRule, Transaction } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import {
  addMonthsClamped,
  buildInstallmentTransactions,
  computeAccountsSummary,
  computeMainValues,
  convertMainCurrency,
  expandDueRepeatRules,
  getCardCutoffDate,
  resumeRepeatRule,
} from './accounting';
import { toDateOnly } from './format';

const SETTINGS = {
  mainCurrency: 'TRY',
  subCurrencies: [
    { code: 'USD', symbol: '$', rateToMain: 40 },
    { code: 'EUR', symbol: '€', rateToMain: 44 },
  ],
};
const TODAY = new Date(2026, 11, 24, 10);

const GROUPS: AccountGroup[] = [
  { id: 'g-bank', name: 'Bank', groupType: 'bank', sortOrder: 0 },
  { id: 'g-card', name: 'Card', groupType: 'card', sortOrder: 1 },
];

const account = (fields: Partial<Account> & { id: string }): Account => ({
  groupId: 'g-bank',
  name: fields.id,
  currency: 'TRY',
  initialBalance: 0,
  includeInTotals: true,
  sortOrder: 0,
  ...fields,
});
const card = (fields: Partial<Account> = {}) => account({ id: 'card', groupId: 'g-card', settlementDay: 15, ...fields });

/** An expense in the main currency unless `fields` say otherwise. */
const tx = (day: string, amount: number, fields: Partial<Transaction> = {}): Transaction => ({
  id: `${day}-${amount}`,
  type: 'expense',
  date: `${day}T12:00:00.000Z`,
  amount,
  currency: 'TRY',
  exchangeRate: 1,
  mainAmount: amount,
  feeAmount: 0,
  accountId: 'bank',
  note: '',
  isImportant: false,
  description: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  ...fields,
});

const summarize = (accounts: Account[], transactions: Transaction[]) =>
  computeAccountsSummary(GROUPS, accounts, transactions, SETTINGS, TODAY);

const sumCents = (values: number[]) => values.reduce((sum, v) => sum + Math.round(v * 100), 0);

describe('getCardCutoffDate', () => {
  it.each([
    ['after the settlement day', 15, new Date(2026, 11, 24), '2026-12-15'],
    ['before the settlement day', 15, new Date(2026, 11, 10), '2026-11-15'],
    ['on the settlement day', 15, new Date(2026, 11, 15), '2026-12-15'],
    ['in January, back into the last year', 15, new Date(2026, 0, 10), '2025-12-15'],
    ['on the last day of a month without a 31st', 31, new Date(2026, 1, 28), '2026-02-28'],
    ['before the end of a short month', 31, new Date(2026, 1, 27), '2026-01-31'],
    ['when the last month was short', 31, new Date(2026, 2, 10), '2026-02-28'],
  ])('%s', (_case, settlementDay, refDate, expected) => {
    expect(toDateOnly(getCardCutoffDate(settlementDay, refDate))).toBe(expected);
  });

  it('covers the whole settlement day', () => {
    expect(getCardCutoffDate(15, TODAY)).toEqual(new Date(2026, 11, 15, 23, 59, 59, 999));
  });
});

describe('computeAccountsSummary', () => {
  const onCard = { accountId: 'card' };
  const charges = [tx('2026-12-10', 100, onCard), tx('2026-12-20', 40, onCard), tx('2027-01-10', 30, onCard)];
  const payment = (day: string, amount: number, feeAmount = 0) =>
    tx(day, amount, { type: 'transfer', toAccountId: 'card', feeAmount });

  it('splits card charges at the cutoff into payable and outstanding', () => {
    const { byAccountId, assets, liabilities, total } = summarize([card()], charges);
    expect(byAccountId.card).toMatchObject({ balance: -170, balancePayable: 100, outstBalance: 70 });
    expect({ assets, liabilities, total }).toEqual({ assets: 0, liabilities: 170, total: -170 });
  });

  it('counts a charge on the settlement day as payable', () => {
    const { byAccountId } = summarize([card()], [tx('2026-12-15', 25, onCard)]);
    expect(byAccountId.card).toMatchObject({ balancePayable: 25, outstBalance: 0 });
  });

  it('adds the opening debt of a card to payable', () => {
    const { byAccountId } = summarize([card({ initialBalance: -50 })], charges);
    expect(byAccountId.card).toMatchObject({ balance: -220, balancePayable: 150, outstBalance: 70 });
  });

  it.each([
    ['pays the closed statement first', 60, { balance: -110, balancePayable: 40, outstBalance: 70 }],
    ['then the outstanding charges', 130, { balance: -40, balancePayable: 0, outstBalance: 40 }],
    ['and leaves the rest as credit', 200, { balance: 30, balancePayable: 0, outstBalance: 0 }],
  ])('a payment %s', (_case, amount, expected) => {
    const { byAccountId } = summarize([card(), account({ id: 'bank' })], [...charges, payment('2026-12-18', amount)]);
    expect(byAccountId.card).toMatchObject(expected);
  });

  it('counts an overpaid card as an asset', () => {
    const { assets, liabilities } = summarize([card()], [...charges, payment('2026-12-18', 200)]);
    expect({ assets, liabilities }).toEqual({ assets: 30, liabilities: 0 });
  });

  it('does not lower payable with a payment dated in the future', () => {
    const { byAccountId } = summarize([card()], [...charges, payment('2027-01-05', 100)]);
    expect(byAccountId.card).toMatchObject({ balancePayable: 100, outstBalance: 70 });
  });

  it.each([
    ['dated today as payable', '2026-12-24', { balance: -205.5, balancePayable: 135.5, outstBalance: 70 }],
    ['dated in the future as outstanding', '2027-01-05', { balance: -205.5, balancePayable: 100, outstBalance: 105.5 }],
  ])('counts a transfer out of a card %s, with its fee', (_case, day, expected) => {
    const out = tx(day, 35, { ...onCard, type: 'transfer', toAccountId: 'bank', feeAmount: 0.5 });
    const { byAccountId, liabilities } = summarize([card(), account({ id: 'bank' })], [...charges, out]);
    expect(byAccountId.card).toMatchObject(expected);
    expect(liabilities).toBe(205.5); // the debt is the same on both days
  });

  it('takes a transfer fee from the source account only', () => {
    const accounts = [account({ id: 'bank', initialBalance: 1000 }), account({ id: 'savings' })];
    const transfer = tx('2026-12-01', 300, { type: 'transfer', toAccountId: 'savings', feeAmount: 5.5 });
    const { byAccountId, total } = summarize(accounts, [transfer]);
    expect(byAccountId.bank.balance).toBe(694.5);
    expect(byAccountId.savings.balance).toBe(300);
    expect(total).toBe(994.5);
  });

  it('keeps a foreign account in its own currency and the totals in the main one', () => {
    const usd = { accountId: 'usd', currency: 'USD', exchangeRate: 30 };
    const { byAccountId, total } = summarize(
      [account({ id: 'usd', currency: 'USD', initialBalance: 100 }), account({ id: 'bank', initialBalance: 1000 })],
      [
        tx('2026-12-01', 10, { ...usd, mainAmount: 300 }), // an old rate must not change the USD balance
        tx('2026-12-02', 400, { type: 'transfer', toAccountId: 'usd' }), // 400 TRY = 10 USD
        tx('2026-12-03', 20, { ...usd, type: 'transfer', toAccountId: 'bank', mainAmount: 800, feeAmount: 20 }), // fee 0.5 USD
      ]
    );
    expect(byAccountId.usd.balance).toBe(79.5); // 100 - 10 + 10 - 20.5
    expect(byAccountId.usd.main.balance).toBe(3180);
    expect(byAccountId.bank.balance).toBe(1400);
    expect(total).toBe(4580);
  });

  it('leaves accounts without includeInTotals out of the totals', () => {
    const { byAccountId, assets, liabilities } = summarize(
      [
        account({ id: 'bank', initialBalance: 500 }),
        account({ id: 'hidden', initialBalance: 900, includeInTotals: false }),
        account({ id: 'overdrawn', initialBalance: -80 }),
      ],
      []
    );
    expect(byAccountId.hidden.balance).toBe(900);
    expect({ assets, liabilities }).toEqual({ assets: 500, liabilities: 80 });
  });

  it('does not let float errors into the balance', () => {
    const income = [tx('2026-12-01', 0.1, { type: 'income' }), tx('2026-12-02', 0.2, { type: 'income' })];
    expect(summarize([account({ id: 'bank' })], income).byAccountId.bank.balance).toBe(0.3); // not 0.30000000000000004
  });

  it('gives a plain zero, not -0, when everything is spent', () => {
    const spent = [tx('2026-12-01', 0.1), tx('2026-12-02', 0.2)];
    const { bank } = summarize([account({ id: 'bank', initialBalance: 0.3 })], spent).byAccountId;
    expect([bank.balance, bank.main.balance]).toEqual([0, 0]); // toEqual tells 0 from -0
  });
});

describe('computeMainValues', () => {
  const original = tx('2026-01-05', 10, { currency: 'USD', exchangeRate: 30, mainAmount: 300, feeAmount: 15 });

  it('uses the current rate for a new entry', () => {
    expect(computeMainValues({ amount: 10, currency: 'USD', fee: 0.5 }, SETTINGS)).toEqual({
      exchangeRate: 40,
      mainAmount: 400,
      feeAmount: 20,
    });
  });

  it('keeps the stored rate when the amount of an old entry changes', () => {
    expect(computeMainValues({ amount: 20, currency: 'USD', fee: 0.5 }, SETTINGS, original)).toEqual({
      exchangeRate: 30,
      mainAmount: 600,
      feeAmount: 15,
    });
  });

  it('takes the current rate when the currency changes', () => {
    expect(computeMainValues({ amount: 10, currency: 'EUR', fee: 0 }, SETTINGS, original)).toEqual({
      exchangeRate: 44,
      mainAmount: 440,
      feeAmount: 0,
    });
  });
});

describe('buildInstallmentTransactions', () => {
  it('puts the rounding rest on the last installment, in both currencies', () => {
    const base = tx('2026-01-15', 100, { currency: 'USD', exchangeRate: 35.5055, mainAmount: 3550.55 });
    const items = buildInstallmentTransactions(base, 3);
    expect(items.map((t) => t.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(items.map((t) => t.mainAmount)).toEqual([1183.51, 1183.51, 1183.53]);
  });

  it.each([
    [2.3, 2, 1.15],
    [8.2, 2, 4.1],
    [1.1, 2, 0.55],
    [3.45, 3, 1.15],
  ])('splits %d into %d equal installments of %d', (amount, months, each) => {
    const items = buildInstallmentTransactions(tx('2026-01-15', amount), months);
    expect(items.map((t) => t.amount)).toEqual(Array(months).fill(each));
    expect(items.map((t) => t.mainAmount)).toEqual(Array(months).fill(each));
  });

  it('sums exactly to the original for many amounts and counts', () => {
    for (const amount of [0.05, 1, 2.3, 99.99, 1000, 1234.56, 98765.43]) {
      for (let months = 2; months <= 60; months++) {
        const items = buildInstallmentTransactions(tx('2026-01-15', amount), months);
        const expected = Math.round(amount * 100);
        expect(sumCents(items.map((t) => t.amount)), `${amount} / ${months}`).toBe(expected);
        expect(sumCents(items.map((t) => t.mainAmount)), `${amount} / ${months}`).toBe(expected);
      }
    }
  });

  it('links the installments and charges the fee once', () => {
    const items = buildInstallmentTransactions(tx('2026-01-15', 90, { feeAmount: 4 }), 3);
    expect(items.map((t) => t.feeAmount)).toEqual([4, 0, 0]);
    expect(items.map((t) => [t.installmentIndex, t.installmentTotal])).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(new Set(items.map((t) => t.installmentGroupId)).size).toBe(1);
    expect(new Set(items.map((t) => t.id)).size).toBe(3);
  });

  it('counts every date from the first one, so a short month does not shift the later ones', () => {
    const items = buildInstallmentTransactions(tx('2026-01-31', 90), 3);
    expect(items.map((t) => t.date)).toEqual([
      '2026-01-31T12:00:00.000Z',
      '2026-02-28T12:00:00.000Z',
      '2026-03-31T12:00:00.000Z',
    ]);
  });

  it('keeps the count between 2 and 60', () => {
    expect(buildInstallmentTransactions(tx('2026-01-15', 90), 1)).toHaveLength(2);
    expect(buildInstallmentTransactions(tx('2026-01-15', 90), 100)).toHaveLength(60);
  });
});

describe('convertMainCurrency', () => {
  const defaults = createDefaultSnapshot();
  const data = {
    ...defaults,
    settings: { ...defaults.settings, ...SETTINGS },
    accounts: [account({ id: 'bank', initialBalance: 1000 })],
    budgets: [{ id: 'b', categoryId: null, period: 'monthly' as const, amount: 1000 }],
  };

  it('converts what is kept in the main currency and leaves the original amounts', () => {
    const converted = convertMainCurrency(
      {
        ...data,
        transactions: [
          tx('2026-12-01', 400, { feeAmount: 20 }),
          tx('2026-12-02', 10, { currency: 'USD', exchangeRate: 35, mainAmount: 350 }),
          tx('2026-12-03', 10, { currency: 'EUR', exchangeRate: 44, mainAmount: 440 }),
        ],
      },
      'USD',
      40
    );
    expect(converted.transactions).toMatchObject([
      { amount: 400, currency: 'TRY', exchangeRate: 0.025, mainAmount: 10, feeAmount: 0.5 },
      { amount: 10, currency: 'USD', exchangeRate: 1, mainAmount: 10 },
      { amount: 10, currency: 'EUR', exchangeRate: 1.1, mainAmount: 11 },
    ]);
    expect(converted.budgets[0].amount).toBe(25);
    expect(converted.accounts[0].initialBalance).toBe(1000);
    expect(converted.settings.mainCurrency).toBe('USD');
    expect(converted.settings.subCurrencies).toEqual([
      { code: 'TRY', symbol: '₺', rateToMain: 0.025 },
      { code: 'EUR', symbol: '€', rateToMain: 1.1 },
    ]);
  });

  it('keeps the sum of an installment group exact', () => {
    const transactions = buildInstallmentTransactions(tx('2026-01-15', 100), 3);
    const converted = convertMainCurrency({ ...data, transactions }, 'USD', 7);
    // 100 / 7 = 14.29, while three slices rounded on their own give 14.28
    expect(sumCents(converted.transactions.map((t) => t.mainAmount))).toBe(1429);
  });

  it.each([['TRY', 40], ['USD', 0], ['USD', -1], ['USD', NaN]])('changes nothing for %s at %d', (code, rate) => {
    expect(convertMainCurrency(data, code, rate)).toBe(data);
  });
});

describe('addMonthsClamped', () => {
  it.each([
    ['2026-01-31', 1, undefined, '2026-02-28'],
    ['2028-01-31', 1, undefined, '2028-02-29'],
    ['2026-02-28', 1, 31, '2026-03-31'],
    ['2026-12-15', 1, undefined, '2027-01-15'],
    ['2026-03-31', -1, undefined, '2026-02-28'],
    ['2028-02-29', 12, undefined, '2029-02-28'],
  ])('%s + %d months (anchor %s) is %s', (date, months, anchorDay, expected) => {
    expect(addMonthsClamped(date, months, anchorDay)).toBe(expected);
  });
});

describe('repeat rules', () => {
  const RULE_ID = '11111111-2222-4333-8444-555555555555';
  const rule = (fields: Partial<RepeatRule> = {}): RepeatRule => ({
    id: RULE_ID,
    frequency: 'monthly',
    intervalCount: 1,
    nextDate: '2026-10-31',
    active: true,
    template: {
      type: 'expense',
      amount: 10,
      currency: 'USD',
      accountId: 'bank',
      note: 'Rent',
      description: '',
      tags: [],
      fee: 0.5,
      anchorDay: 31,
    },
    ...fields,
  });
  const expand = (r: RepeatRule, existing: Transaction[] = []) => {
    const { updatedRules, newTransactions } = expandDueRepeatRules([r], existing, SETTINGS, TODAY);
    return { rule: updatedRules[0], added: newTransactions, days: newTransactions.map((t) => t.date.slice(0, 10)) };
  };

  it('adds every due date and returns to the anchor day after a short month', () => {
    const result = expand(rule());
    expect(result.days).toEqual(['2026-10-31', '2026-11-30']);
    expect(result.rule.nextDate).toBe('2026-12-31');
  });

  it('converts the amount and the fee at the current rate', () => {
    expect(expand(rule()).added[0]).toMatchObject({
      amount: 10,
      exchangeRate: 40,
      mainAmount: 400,
      feeAmount: 20,
      repeatRuleId: RULE_ID,
    });
  });

  it('gives an occurrence the same id on every device', () => {
    const ids = expand(rule()).added.map((t) => t.id);
    expect(ids).toEqual(['11111111-2222-4333-8444-555520261031', '11111111-2222-4333-8444-555520261130']);
    expect(expand(rule()).added.map((t) => t.id)).toEqual(ids);
  });

  it('does not add an occurrence that exists already', () => {
    const existing = tx('2026-10-31', 10, { id: 'other-id', repeatRuleId: RULE_ID });
    const result = expand(rule(), [existing]);
    expect(result.days).toEqual(['2026-11-30']);
    expect(result.rule.nextDate).toBe('2026-12-31');
  });

  it('includes today and stops there', () => {
    const result = expand(rule({ frequency: 'daily', nextDate: '2026-12-23' }));
    expect(result.days).toEqual(['2026-12-23', '2026-12-24']);
    expect(result.rule.nextDate).toBe('2026-12-25');
  });

  it('turns itself off after the end date', () => {
    const result = expand(rule({ endDate: '2026-11-15' }));
    expect(result.days).toEqual(['2026-10-31']);
    expect(result.rule.active).toBe(false);
  });

  it('leaves a paused rule alone', () => {
    const paused = rule({ active: false });
    const result = expand(paused);
    expect(result.added).toEqual([]);
    expect(result.rule).toBe(paused);
  });

  it('adds more than 24 due dates in one run', () => {
    const result = expand(rule({ frequency: 'daily', nextDate: '2026-11-25' })); // 30 days with today
    expect(result.days).toHaveLength(30);
    expect(result.days.at(-1)).toBe('2026-12-24');
    expect(result.rule.nextDate).toBe('2026-12-25');
  });

  it('adds at most 400 at once and continues from there', () => {
    const first = expand(rule({ frequency: 'daily', nextDate: '2025-11-10' })); // 410 days with today
    expect(first.added).toHaveLength(400);
    const second = expand(first.rule, first.added);
    expect(second.added).toHaveLength(10);
    expect(new Set([...first.days, ...second.days]).size).toBe(410);
  });

  it('skips the dates that passed while a rule was paused', () => {
    const resumed = resumeRepeatRule(rule({ active: false }), TODAY);
    expect(resumed).toMatchObject({ active: true, nextDate: '2026-12-31' });
  });
});
