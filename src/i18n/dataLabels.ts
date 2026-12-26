import type { RepeatFrequency } from '../types/finance';
import type { SyncTable } from '../utils/sync';
import type { TranslationKey } from './translations';

export const FREQUENCY_LABELS = {
  daily: 'freqDaily',
  weekly: 'freqWeekly',
  biweekly: 'freqBiweekly',
  monthly: 'freqMonthly',
  yearly: 'freqYearly',
} as const satisfies Record<RepeatFrequency, TranslationKey>;

export const TABLE_LABELS: Record<SyncTable | 'settings', TranslationKey> = {
  settings: 'settingsTitle',
  accountGroups: 'accountGroup',
  accounts: 'account',
  categories: 'category',
  tags: 'tags',
  repeatRules: 'repeat',
  transactions: 'transaction',
  bookmarks: 'bookmark',
  budgets: 'budgetTab',
  goals: 'goal',
};

/** Fields shown by name when two versions of a record differ, in this order. */
export const FIELD_LABELS: Record<string, TranslationKey> = {
  name: 'name',
  date: 'date',
  nextDate: 'nextDate',
  amount: 'amount',
  currency: 'currency',
  accountId: 'account',
  toAccountId: 'to',
  toAmount: 'receivedAmount',
  categoryId: 'category',
  subcategoryId: 'subcategory',
  note: 'note',
  description: 'description',
  tags: 'tags',
  active: 'active',
  initialBalance: 'initialBalance',
  settlementDay: 'settlementDay',
  paymentDay: 'paymentDay',
  includeInTotals: 'includeInTotals',
  targetAmount: 'goalTarget',
  savedAmount: 'goalSaved',
  targetDate: 'goalDate',
  mainCurrency: 'mainCurrencySetting',
  monthlyStartDay: 'monthlyStartDate',
  language: 'languageSetting',
  theme: 'styleSetting',
  carryOver: 'budgetCarry',
  autoRates: 'autoRates',
};

const BACKUP_LABELS: Record<string, TranslationKey> = {
  ...FIELD_LABELS,
  ...TABLE_LABELS,
  type: 'type',
  groupId: 'accountGroup',
  groupType: 'accountGroup',
  frequency: 'repeatFreq',
  intervalCount: 'repeatFreq',
  accountAmount: 'amount',
  mainAmount: 'amount',
  exchangeRate: 'rate',
  feeAmount: 'fees',
  subCurrencies: 'subCurrencySetting',
  template: 'transaction',
};

/** "transactions 12: amount" from the backup check, in the language of the app. */
export const describePlace = (place: string, t: (key: TranslationKey) => string): string =>
  place.replace(/[A-Za-z]+/g, (word) => (Object.hasOwn(BACKUP_LABELS, word) ? t(BACKUP_LABELS[word]) : word));
