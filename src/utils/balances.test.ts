import { describe, expect, it } from 'vitest';
import { computeAccountsSummary } from './accounting';
import { getBalanceOn, getPayingAccount, getSpendingAccounts, getTotalOn, withRealBalance } from './balances';
import { account, snapshot, tx } from './planning.fixtures';

const TODAY = '2026-12-24';

describe('getBalanceOn', () => {
  it('leaves out entries that are dated later', () => {
    const data = snapshot({ transactions: [tx('2026-12-24', 100), tx('2026-12-25', 300), tx('2026-12-01', 50, { type: 'income' })] });
    expect(getBalanceOn(data.accounts[0], data.transactions, data.settings, TODAY)).toBe(950);
    expect(getBalanceOn(data.accounts[0], data.transactions, data.settings, '2026-12-25')).toBe(650);
  });

  it('takes a transfer with its fee from one account and adds it to the other', () => {
    const data = snapshot({
      transactions: [tx('2026-12-20', 200, { type: 'transfer', toAccountId: 'wallet', feeAmount: 5 })],
    });
    expect(getBalanceOn(data.accounts[0], data.transactions, data.settings, TODAY)).toBe(795);
    expect(getBalanceOn(data.accounts[1], data.transactions, data.settings, TODAY)).toBe(200);
  });

  it('agrees with the account list when nothing is dated later', () => {
    const data = snapshot({
      transactions: [tx('2026-12-20', 200, { accountId: 'visa' }), tx('2026-12-21', 80, { type: 'transfer', toAccountId: 'visa' })],
    });
    const summary = computeAccountsSummary(data.accountGroups, data.accounts, data.transactions, data.settings);
    for (const a of data.accounts) {
      expect(getBalanceOn(a, data.transactions, data.settings, TODAY)).toBe(summary.byAccountId[a.id].balance);
    }
  });
});

describe('withRealBalance', () => {
  it('moves the opening balance, also below zero, and keeps later entries out of it', () => {
    const data = snapshot({ transactions: [tx('2026-12-20', 2500.1), tx('2027-01-20', 400)] });
    for (const real of [3210.55, 0, -120.4]) {
      const fixed = withRealBalance(data.accounts[0], data.transactions, data.settings, TODAY, real);
      expect(getBalanceOn(fixed, data.transactions, data.settings, TODAY)).toBe(real);
    }
  });
});

describe('accounts that pay', () => {
  it('counts cash and bank accounts in the totals, at the current rate', () => {
    const data = snapshot();
    data.settings = { ...data.settings, subCurrencies: [{ code: 'USD', symbol: '$', rateToMain: 50 }] };
    data.accounts.push(account('usd', { currency: 'USD', initialBalance: 10 }), account('hidden', { includeInTotals: false, initialBalance: 9 }));
    const spending = getSpendingAccounts(data);
    expect(spending.map((a) => a.id)).toEqual(['main', 'wallet', 'usd']);
    expect(getTotalOn(data, spending, TODAY)).toBe(1500);
  });

  it('pays a card from its linked account, or from the fullest bank account', () => {
    const data = snapshot();
    data.accounts.push(account('second', { initialBalance: 4000 }));
    const card = data.accounts.find((a) => a.id === 'visa')!;
    expect(getPayingAccount(data, card, TODAY)?.id).toBe('second');
    expect(getPayingAccount(data, { ...card, linkedAccountId: 'wallet' }, TODAY)?.id).toBe('wallet');
    expect(getPayingAccount(data, { ...card, linkedAccountId: 'gone' }, TODAY)?.id).toBe('second');
  });
});
