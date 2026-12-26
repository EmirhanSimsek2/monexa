import type { Account, AccountGroup, AppDataSnapshot, Transaction, UserSettings } from '../types/finance';
import { getRateToMain, getSourceValue, getTargetValue } from './accounting';
import { round2, toDayKey } from './format';

type CurrencySettings = Pick<UserSettings, 'mainCurrency' | 'subCurrencies'>;

/** What the entry adds to the account (negative: takes from it), in the account currency. */
export function getAccountChange(tx: Transaction, account: Account, settings: CurrencySettings): number {
  let change = 0;
  if (tx.accountId === account.id) {
    const value = getSourceValue(tx, account, settings);
    change += tx.type === 'income' ? value : -value;
  }
  if (tx.type === 'transfer' && tx.toAccountId === account.id) change += getTargetValue(tx, account, settings);
  return change;
}

/**
 * The balance at the end of `day` (YYYY-MM-DD), in the account currency. The balance of the account list also counts
 * entries dated later, such as the coming installments; this one is what the bank would show on that day.
 */
export function getBalanceOn(
  account: Account,
  transactions: Transaction[],
  settings: CurrencySettings,
  day: string
): number {
  let balance = account.initialBalance;
  for (const tx of transactions) {
    if (tx.accountId !== account.id && tx.toAccountId !== account.id) continue;
    if (toDayKey(tx.date) <= day) balance += getAccountChange(tx, account, settings);
  }
  return round2(balance);
}

/** The account with an opening balance that gives `realBalance` on `day`. No entry is added, so statistics stay. */
export function withRealBalance(
  account: Account,
  transactions: Transaction[],
  settings: CurrencySettings,
  day: string,
  realBalance: number
): Account {
  const difference = realBalance - getBalanceOn(account, transactions, settings, day);
  return { ...account, initialBalance: round2(account.initialBalance + difference) };
}

const groupTypeOf = (groups: AccountGroup[], account: Account) => groups.find((g) => g.id === account.groupId)?.groupType;

/** Cash and bank accounts: the money that pays the bills. Savings and accounts outside the totals are left alone. */
export const getSpendingAccounts = ({ accounts, accountGroups }: Pick<AppDataSnapshot, 'accounts' | 'accountGroups'>) =>
  accounts.filter((a) => a.includeInTotals && ['cash', 'bank'].includes(groupTypeOf(accountGroups, a) ?? ''));

export const getCards = ({ accounts, accountGroups }: Pick<AppDataSnapshot, 'accounts' | 'accountGroups'>) =>
  accounts.filter((a) => a.includeInTotals && groupTypeOf(accountGroups, a) === 'card');

/** Sum of the balances on `day`, in the main currency at the current rate. */
export function getTotalOn(data: AppDataSnapshot, accounts: Account[], day: string): number {
  return round2(
    accounts.reduce(
      (sum, a) => sum + getBalanceOn(a, data.transactions, data.settings, day) * getRateToMain(a.currency, data.settings),
      0
    )
  );
}

/**
 * The account a card is paid from: the linked one, or the bank account with the most money. Undefined when there is no
 * other account.
 */
export function getPayingAccount(data: AppDataSnapshot, card: Account, day: string): Account | undefined {
  const linked = data.accounts.find((a) => a.id === card.linkedAccountId && a.id !== card.id);
  if (linked) return linked;
  const banks = getSpendingAccounts(data).map((account) => ({
    account,
    isBank: groupTypeOf(data.accountGroups, account) === 'bank',
    money: getTotalOn(data, [account], day),
  }));
  return banks.sort((a, b) => Number(b.isBank) - Number(a.isBank) || b.money - a.money)[0]?.account;
}
