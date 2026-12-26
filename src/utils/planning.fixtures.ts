import type { Account, AppDataSnapshot, RepeatRule, Transaction } from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';

/** Shared by the tests of the planning screens. Everything is in TRY unless a test says otherwise. */
export const NOW = new Date(2026, 11, 24, 10);

export const account = (id: string, fields: Partial<Account> = {}): Account => ({
  id,
  groupId: 'bank',
  name: id,
  currency: 'TRY',
  initialBalance: 0,
  includeInTotals: true,
  sortOrder: 0,
  ...fields,
});

let count = 0;
export const tx = (day: string, amount: number, fields: Partial<Transaction> = {}): Transaction => ({
  id: `tx${++count}`,
  type: 'expense',
  date: `${day}T12:00:00.000Z`,
  amount,
  currency: 'TRY',
  exchangeRate: 1,
  mainAmount: amount,
  feeAmount: 0,
  accountId: 'main',
  note: '',
  isImportant: false,
  description: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  ...fields,
});

export const rule = (nextDate: string, amount: number, fields: Partial<RepeatRule['template']> = {}): RepeatRule => ({
  id: `rule${++count}`,
  frequency: 'monthly',
  intervalCount: 1,
  nextDate,
  active: true,
  template: { type: 'expense', amount, currency: 'TRY', accountId: 'main', note: '', description: '', tags: [], ...fields },
});

/** A bank account with 1,000, an empty wallet, savings, and a card that closes on the 25th and is paid on the 5th. */
export const snapshot = (fields: Partial<AppDataSnapshot> = {}): AppDataSnapshot => ({
  ...createDefaultSnapshot(),
  accountGroups: [
    { id: 'cash', name: 'Cash', groupType: 'cash', sortOrder: 0 },
    { id: 'bank', name: 'Bank', groupType: 'bank', sortOrder: 1 },
    { id: 'card', name: 'Card', groupType: 'card', sortOrder: 2 },
    { id: 'savings', name: 'Savings', groupType: 'savings', sortOrder: 3 },
  ],
  accounts: [
    account('main', { initialBalance: 1000 }),
    account('wallet', { groupId: 'cash' }),
    account('saved', { groupId: 'savings', initialBalance: 5000 }),
    account('visa', { groupId: 'card', settlementDay: 25, paymentDay: 5 }),
  ],
  ...fields,
});
