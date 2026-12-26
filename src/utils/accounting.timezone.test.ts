import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account, AccountGroup, Transaction } from '../types/finance';
import { computeAccountsSummary, getCardCutoffDate } from './accounting';
import { toDateOnly, toDayKey } from './format';

// A file of its own: Node keeps the last time zone after `unstubAllEnvs`, which would change the tests after these

const SETTINGS = { mainCurrency: 'TRY', subCurrencies: [] };
const GROUPS: AccountGroup[] = [
  { id: 'g-bank', name: 'Bank', groupType: 'bank', sortOrder: 0 },
  { id: 'g-card', name: 'Card', groupType: 'card', sortOrder: 1 },
];
const BANK: Account = {
  id: 'bank',
  groupId: 'g-bank',
  name: 'Bank',
  currency: 'TRY',
  initialBalance: 0,
  includeInTotals: true,
  sortOrder: 0,
};
const CARD: Account = { ...BANK, id: 'card', groupId: 'g-card', name: 'Card', settlementDay: 15 };

/** As the app saves a chosen day: noon UTC, which is already the next day in Auckland. */
const entry = (day: string, fields: Partial<Transaction> = {}): Transaction => ({
  id: day,
  type: 'expense',
  date: `${day}T12:00:00.000Z`,
  amount: 25,
  currency: 'TRY',
  exchangeRate: 1,
  mainAmount: 25,
  feeAmount: 0,
  accountId: 'card',
  note: '',
  isImportant: false,
  description: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  ...fields,
});

describe.each(['Pacific/Auckland', 'Europe/Istanbul', 'America/Los_Angeles'])('computeAccountsSummary in %s', (zone) => {
  afterEach(() => vi.unstubAllEnvs());

  /** The card on 24 December at 10:00 local time, with this entry only. */
  const compute = (tx: Transaction, initialBalance = 0) =>
    computeAccountsSummary(GROUPS, [{ ...CARD, initialBalance }, BANK], [tx], SETTINGS, new Date(2026, 11, 24, 10)).byAccountId.card;

  it.each([
    ['2026-12-14', true],
    ['2026-12-15', true],
    ['2026-12-16', false],
  ])('a charge on %s is on the closed statement: %s', (day, isBilled) => {
    vi.stubEnv('TZ', zone);
    const charge = entry(day);
    expect(toDayKey(charge.date) <= toDateOnly(getCardCutoffDate(15, new Date(2026, 11, 24, 10)))).toBe(isBilled);
    expect(compute(charge)).toMatchObject({ balance: -25, balancePayable: isBilled ? 25 : 0, outstBalance: isBilled ? 0 : 25 });
  });

  it.each([
    ['2026-12-24', true],
    ['2026-12-25', false],
  ])('transfers on %s count today: %s', (day, counts) => {
    vi.stubEnv('TZ', zone);
    const out = entry(day, { type: 'transfer', toAccountId: 'bank' });
    expect(compute(out)).toMatchObject({ balancePayable: counts ? 25 : 0, outstBalance: counts ? 0 : 25 });
    const payment = entry(day, { type: 'transfer', accountId: 'bank', toAccountId: 'card' });
    expect(compute(payment, -100)).toMatchObject({ balance: -75, balancePayable: counts ? 75 : 100 });
  });
});
