import type {
  Account,
  AccountGroup,
  AppDataSnapshot,
  RepeatFrequency,
  RepeatRule,
  Transaction,
  UserSettings,
} from '../types/finance';
import { getCurrencySymbol, round2, toDateOnly, uid } from './format';

type CurrencySettings = Pick<UserSettings, 'mainCurrency' | 'subCurrencies'>;

/** One of `count` equal parts, rounded down to the cent. Whole cents, because 2.3 / 2 * 100 is 114.99999999999999. */
const splitDown = (n: number, count: number) => Math.floor(Math.round(n * 100) / count) / 100;

/** Current value of 1 unit of `code` in the main currency; 1 when the rate is unknown. */
export function getRateToMain(code: string, settings: CurrencySettings): number {
  if (code === settings.mainCurrency) return 1;
  const rate = settings.subCurrencies?.find((s) => s.code === code)?.rateToMain;
  return rate && rate > 0 ? rate : 1;
}

/**
 * Rate a stored transaction keeps when it is edited. Only the main currency can have rate 1: a foreign row with 1
 * comes from an old bug (or an unknown rate), so it gets the current rate instead.
 */
function getStoredRate(tx: Transaction, settings: CurrencySettings): number {
  const isMain = tx.currency === settings.mainCurrency;
  return isMain === (tx.exchangeRate === 1) ? tx.exchangeRate : getRateToMain(tx.currency, settings);
}

/** The stored fee (main currency) as the user typed it, in the transaction currency. */
export function getFeeInTxCurrency(tx: Transaction, settings: CurrencySettings): number {
  return round2((tx.feeAmount || 0) / getStoredRate(tx, settings));
}

/**
 * Main-currency values of an entry whose `amount` and `fee` are in `currency`. For an edit, pass the stored row as
 * `original`: whatever the user did not change keeps its value, so today's rate does not rewrite an old transaction.
 */
export function computeMainValues(
  entry: { amount: number; currency: string; fee: number },
  settings: CurrencySettings,
  original?: Transaction | null
): Pick<Transaction, 'exchangeRate' | 'mainAmount' | 'feeAmount'> {
  const kept = original?.currency === entry.currency ? original : null;
  const exchangeRate = kept ? getStoredRate(kept, settings) : getRateToMain(entry.currency, settings);
  const keepsAmount = kept?.amount === entry.amount && kept.exchangeRate === exchangeRate;
  const keepsFee = kept && getFeeInTxCurrency(kept, settings) === entry.fee;
  return {
    exchangeRate,
    mainAmount: keepsAmount ? kept.mainAmount : round2(entry.amount * exchangeRate),
    feeAmount: keepsFee ? kept.feeAmount || 0 : round2(entry.fee * exchangeRate),
  };
}

/**
 * Switches the main currency to `code`, where 1 `code` = `rate` units of the current main currency. Values kept in the
 * main currency are converted; `amount` and `initialBalance` have their own currency and stay.
 */
export function convertMainCurrency(data: AppDataSnapshot, code: string, rate: number): AppDataSnapshot {
  const oldMain = data.settings.mainCurrency;
  if (code === oldMain || !Number.isFinite(rate) || rate <= 0) return data;

  // Rounding the running total, not each slice, keeps the sum of an installment group exact.
  const groupTotals = new Map<string, number>();
  const convertedMain = new Map<string, number>();
  const slices = data.transactions
    .filter((tx) => tx.installmentGroupId && tx.currency !== code)
    .sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0));
  for (const tx of slices) {
    const before = groupTotals.get(tx.installmentGroupId!) ?? 0;
    const after = round2(before + tx.mainAmount);
    groupTotals.set(tx.installmentGroupId!, after);
    convertedMain.set(tx.id, round2(round2(after / rate) - round2(before / rate)));
  }

  const transactions = data.transactions.map((tx) => {
    const feeAmount = round2((tx.feeAmount || 0) / rate);
    if (tx.currency === code) return { ...tx, exchangeRate: 1, mainAmount: tx.amount, feeAmount };
    const rateUnknown = tx.currency !== oldMain && tx.exchangeRate === 1; // stays 1, see getStoredRate
    return {
      ...tx,
      // 6 decimals, as in the cloud column
      exchangeRate: rateUnknown ? 1 : Math.round((tx.exchangeRate / rate) * 1e6) / 1e6,
      mainAmount: convertedMain.get(tx.id) ?? round2(tx.mainAmount / rate),
      feeAmount,
    };
  });

  return {
    ...data,
    transactions,
    budgets: data.budgets.map((b) => ({ ...b, amount: round2(b.amount / rate) })),
    settings: {
      ...data.settings,
      mainCurrency: code,
      subCurrencies: [
        { code: oldMain, symbol: getCurrencySymbol(oldMain), rateToMain: 1 / rate },
        ...data.settings.subCurrencies
          .filter((s) => s.code !== code && s.code !== oldMain)
          .map((s) => ({ ...s, rateToMain: s.rateToMain / rate })),
      ],
    },
  };
}

export interface AccountComputed {
  account: Account;
  group: AccountGroup | undefined;
  /** Standard balance. This and the two card values below are in the account currency. */
  balance: number;
  /** For credit cards: charges inside the current/closed billing cycle waiting to be paid */
  balancePayable: number;
  /** For credit cards: unbilled / future installment charges and transfers out dated in the future */
  outstBalance: number;
  /** The same three values in the main currency, at the current rate */
  main: { balance: number; balancePayable: number; outstBalance: number };
}

export interface AccountsSummary {
  assets: number;
  liabilities: number;
  total: number;
  byAccountId: Record<string, AccountComputed>;
}

/** True when an entry (transaction or repeat rule template) uses the account on either side. */
export function usesAccount(entry: { accountId: string; toAccountId?: string | null }, accountId: string): boolean {
  return entry.accountId === accountId || entry.toAccountId === accountId;
}

/**
 * Computes the last closed statement cutoff date for a credit card relative to `refDate`.
 * Example: settlementDay = 15. On Dec 24 -> cutoff is Dec 15. On Dec 10 -> cutoff is Nov 15.
 */
export function getCardCutoffDate(settlementDay: number, refDate: Date): Date {
  const safeDay = Math.max(1, Math.min(31, settlementDay));
  const y = refDate.getFullYear();
  const m = refDate.getMonth();
  const d = refDate.getDate();

  const daysInThisMonth = new Date(y, m + 1, 0).getDate();
  const clampedThis = Math.min(safeDay, daysInThisMonth);

  if (d >= clampedThis) {
    return new Date(y, m, clampedThis, 23, 59, 59, 999);
  }
  const prevMonthDays = new Date(y, m, 0).getDate();
  const clampedPrev = Math.min(safeDay, prevMonthDays);
  return new Date(y, m - 1, clampedPrev, 23, 59, 59, 999);
}

/**
 * Pure Money Manager accounting engine:
 * - Tracks cash/bank balances, credit card Balance Payable vs Outst. Balance
 * - Respects `includeInTotals` for Assets / Liabilities / Total
 * - Account values are in the account currency, totals in the main currency
 */
export function computeAccountsSummary(
  groups: AccountGroup[],
  accounts: Account[],
  transactions: Transaction[],
  settings: CurrencySettings,
  refDate = new Date()
): AccountsSummary {
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const byAccountId: Record<string, AccountComputed> = {};

  for (const acc of accounts) {
    const group = groupMap.get(acc.groupId);
    const isCard = group?.groupType === 'card';
    const cutoff = isCard && acc.settlementDay ? getCardCutoffDate(acc.settlementDay, refDate) : refDate;
    const endOfToday = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 23, 59, 59, 999);

    const rate = getRateToMain(acc.currency, settings);
    const inAccountCurrency = (tx: Transaction): number => {
      if (acc.currency === settings.mainCurrency) return tx.mainAmount;
      return tx.currency === acc.currency ? tx.amount : tx.mainAmount / rate;
    };

    let balance = acc.initialBalance;
    let billedExpenses = 0; // Expenses on or before cutoff
    let billedPayments = 0; // Transfers into card / refunds on or before endOfToday
    let outstExpenses = 0; // Unbilled / future installment expenses after cutoff, transfers out after endOfToday

    for (const tx of transactions) {
      const isSource = tx.accountId === acc.id;
      const isTarget = tx.toAccountId === acc.id;

      if (!isSource && !isTarget) continue;
      const txDate = new Date(tx.date);

      const value = inAccountCurrency(tx);
      if (tx.type === 'income' && isSource) {
        balance += value;
        if (isCard) billedPayments += value;
      } else if (tx.type === 'expense' && isSource) {
        balance -= value;
        if (isCard) {
          if (txDate <= cutoff) {
            billedExpenses += value;
          } else {
            outstExpenses += value;
          }
        }
      } else if (tx.type === 'transfer') {
        if (isSource) {
          const withFee = value + (tx.feeAmount || 0) / rate; // fees are in the main currency
          balance -= withFee;
          if (isCard) {
            if (txDate <= endOfToday) billedExpenses += withFee;
            else outstExpenses += withFee; // the balance has it already
          }
        }
        if (isTarget) {
          balance += value;
          if (isCard && txDate <= endOfToday) {
            billedPayments += value;
          }
        }
      }
    }

    let balancePayable = 0;
    let outstBalance = 0;
    if (isCard) {
      // Initial balance on a card is typically negative (debt) or 0
      const initialDebt = acc.initialBalance < 0 ? Math.abs(acc.initialBalance) : -acc.initialBalance;
      const rawPayable = Math.max(0, initialDebt + billedExpenses - billedPayments);
      const rawOutst = Math.max(0, outstExpenses - Math.max(0, billedPayments - (initialDebt + billedExpenses)));
      balancePayable = round2(rawPayable);
      outstBalance = round2(rawOutst);
    }
    balance = round2(balance);

    byAccountId[acc.id] = {
      account: acc,
      group,
      balance,
      balancePayable,
      outstBalance,
      main: {
        balance: round2(balance * rate),
        balancePayable: round2(balancePayable * rate),
        outstBalance: round2(outstBalance * rate),
      },
    };
  }

  let assets = 0;
  let liabilities = 0;

  for (const item of Object.values(byAccountId)) {
    if (!item.account.includeInTotals) continue;
    const { balance, balancePayable, outstBalance } = item.main;
    if (item.group?.groupType === 'card') {
      const totalCardDebt = balancePayable + outstBalance;
      if (totalCardDebt > 0) {
        liabilities += totalCardDebt;
      } else if (balance > 0) {
        assets += balance;
      }
    } else {
      if (balance >= 0) {
        assets += balance;
      } else {
        liabilities += Math.abs(balance);
      }
    }
  }

  assets = round2(assets);
  liabilities = round2(liabilities);

  return {
    assets,
    liabilities,
    total: round2(assets - liabilities),
    byAccountId,
  };
}

/**
 * Adds months to a YYYY-MM-DD date. `anchorDay` is the wanted day of the month; shorter months use their last day,
 * where `Date.setMonth` would overflow into the next month (31 Jan + 1 month = 3 Mar).
 */
export function addMonthsClamped(dateStr: string, months: number, anchorDay?: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const lastDay = new Date(year, month + months, 0).getDate(); // `month` is 1-based, so this is the target month's end
  return toDateOnly(new Date(year, month - 1 + months, Math.min(anchorDay ?? day, lastDay)));
}

/**
 * Splits a transaction into N monthly installments with exact cent rounding on the last slice.
 * A transfer fee is paid once, with the first slice.
 */
export function buildInstallmentTransactions(
  base: Omit<Transaction, 'id' | 'createdAt'>,
  months: number
): Transaction[] {
  const count = Math.max(2, Math.min(60, Math.round(months)));
  const groupId = uid();

  const perAmount = splitDown(base.amount, count);
  const lastAmount = round2(base.amount - perAmount * (count - 1));

  const perMain = splitDown(base.mainAmount, count);
  const lastMain = round2(base.mainAmount - perMain * (count - 1));

  const items: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const isLast = i === count - 1;
    items.push({
      ...base,
      id: uid(),
      // Always counted from the original date, so a short month does not shift the later ones
      date: addMonthsClamped(base.date.slice(0, 10), i) + base.date.slice(10),
      amount: isLast ? lastAmount : perAmount,
      mainAmount: isLast ? lastMain : perMain,
      feeAmount: i === 0 ? base.feeAmount : 0,
      installmentGroupId: groupId,
      installmentIndex: i + 1,
      installmentTotal: count,
      createdAt: new Date().toISOString(),
    });
  }
  return items;
}

export function advanceDateByFrequency(
  dateStr: string,
  frequency: RepeatFrequency,
  interval = 1,
  anchorDay?: number
): string {
  const d = new Date(dateStr + 'T12:00:00');
  switch (frequency) {
    case 'daily':
      d.setDate(d.getDate() + interval);
      break;
    case 'weekly':
      d.setDate(d.getDate() + 7 * interval);
      break;
    case 'biweekly':
      d.setDate(d.getDate() + 14 * interval);
      break;
    case 'monthly':
      return addMonthsClamped(dateStr, interval, anchorDay);
    case 'yearly':
      return addMonthsClamped(dateStr, 12 * interval, anchorDay);
  }
  return toDateOnly(d);
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The same rule and day give the same id on every device, so two open devices write one row to the cloud, not two. */
export function getRepeatTransactionId(ruleId: string, day: string): string {
  return UUID.test(ruleId) ? ruleId.slice(0, -8) + day.replace(/-/g, '') : uid();
}

/** Turns a paused rule on. The dates that passed meanwhile are skipped; otherwise all of them would be added at once. */
export function resumeRepeatRule(rule: RepeatRule, today = new Date()): RepeatRule {
  const todayStr = toDateOnly(today);
  let next = rule.nextDate;
  while (next < todayStr) {
    const after = advanceDateByFrequency(next, rule.frequency, rule.intervalCount, rule.template.anchorDay);
    if (after <= next) break; // a broken interval would never reach today
    next = after;
  }
  return { ...rule, active: true, nextDate: next };
}

/** Entries added per rule at once: over a year of a daily rule. The next run continues from there. */
const MAX_DUE_REPEATS = 400;

/**
 * Generates any due transactions from active RepeatRules up to `today`.
 */
export function expandDueRepeatRules(
  rules: RepeatRule[],
  existing: Transaction[],
  settings: CurrencySettings,
  today = new Date()
): { updatedRules: RepeatRule[]; newTransactions: Transaction[] } {
  const todayStr = toDateOnly(today);
  const newTransactions: Transaction[] = [];

  const updatedRules = rules.map((rule) => {
    if (!rule.active) return rule;
    const exchangeRate = getRateToMain(rule.template.currency, settings);
    let next = rule.nextDate;
    let safety = 0;
    while (next <= todayStr && safety < MAX_DUE_REPEATS) {
      if (rule.endDate && next > rule.endDate) {
        return { ...rule, active: false };
      }
      const id = getRepeatTransactionId(rule.id, next);
      const alreadyExists = existing.some(
        (t) => t.id === id || (t.repeatRuleId === rule.id && t.date.slice(0, 10) === next)
      );
      if (!alreadyExists) {
        newTransactions.push({
          id,
          type: rule.template.type,
          date: `${next}T12:00:00.000Z`,
          amount: rule.template.amount,
          currency: rule.template.currency,
          exchangeRate,
          mainAmount: round2(rule.template.amount * exchangeRate),
          feeAmount: round2((rule.template.fee ?? 0) * exchangeRate),
          accountId: rule.template.accountId,
          toAccountId: rule.template.toAccountId ?? null,
          categoryId: rule.template.categoryId ?? null,
          subcategoryId: rule.template.subcategoryId ?? null,
          note: rule.template.note,
          isImportant: false,
          description: rule.template.description,
          tags: rule.template.tags ?? [],
          repeatRuleId: rule.id,
          createdAt: new Date().toISOString(),
        });
      }
      next = advanceDateByFrequency(next, rule.frequency, rule.intervalCount, rule.template.anchorDay);
      safety++;
    }
    return { ...rule, nextDate: next };
  });

  return { updatedRules, newTransactions };
}
