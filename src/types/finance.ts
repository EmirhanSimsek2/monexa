export type TransactionType = 'income' | 'expense' | 'transfer';
export type AccountGroupType = 'cash' | 'bank' | 'card' | 'savings' | 'other';
export type LanguageCode = 'tr' | 'en';
export type ThemeMode = 'dark' | 'light';
/** The first three are only on wide screens. */
export type MainTab = 'home' | 'plan' | 'table' | 'trans' | 'stats' | 'accounts' | 'more';
export type TransSubTab = 'daily' | 'calendar' | 'monthly' | 'summary' | 'description';
export type StatsSubTab = 'stats' | 'budget' | 'note';
export type StatsPeriodMode = 'weekly' | 'monthly' | 'annually' | 'period' | 'list' | 'trend';
export type RepeatFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';

export interface SubCurrency {
  code: string;
  symbol: string;
  rateToMain: number; // 1 unit of subCurrency = rateToMain units of mainCurrency
}

export interface UserSettings {
  language: LanguageCode;
  theme: ThemeMode;
  accentColor: string;
  mainCurrency: string;
  subCurrencies: SubCurrency[];
  monthlyStartDay: number; // 1..28
  carryOver: boolean; // what a monthly budget leaves over goes on to the next month
  passcodeHash: string | null;
  alarmEnabled: boolean; // unused; kept so old data, backups and the cloud row still match
  alarmTime: string; // unused, as alarmEnabled
  copyPasteEnabled: boolean; // unused, as alarmEnabled
  /** Fetch the exchange rates once a day; on unless it is false. */
  autoRates?: boolean | null;
  /** The last day (YYYY-MM-DD) the rates were fetched. */
  ratesDate?: string | null;
}

export interface AccountGroup {
  id: string;
  name: string;
  groupType: AccountGroupType;
  sortOrder: number;
}

export interface Account {
  id: string;
  groupId: string;
  name: string;
  currency: string;
  initialBalance: number;
  includeInTotals: boolean;
  // Card-specific fields
  settlementDay?: number | null; // Hesap Kesim Günü (1-31)
  paymentDay?: number | null; // Son Ödeme Günü (1-31)
  linkedAccountId?: string | null;
  note?: string;
  sortOrder: number;
}

export interface Category {
  id: string;
  type: 'income' | 'expense';
  name: string;
  icon: string;
  color: string;
  parentId?: string | null; // Optional subcategory parent
  sortOrder: number;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  date: string; // ISO string YYYY-MM-DDTHH:mm:ss
  amount: number; // positive amount in transaction currency
  currency: string;
  exchangeRate: number;
  mainAmount: number; // converted to main currency
  feeAmount: number; // transfer fee in main currency (typed in the transaction currency)
  /** What `accountId` gains or loses, fee included, in its own currency; null when `amount` says it, or for old rows. */
  accountAmount?: number | null;
  /** What `toAccountId` receives, in its own currency; null when `amount` says it, or for old rows. */
  toAmount?: number | null;
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  subcategoryId?: string | null;
  note: string;
  isImportant: boolean;
  description: string;
  photoUrl?: string | null;
  tags: string[]; // tag names
  installmentGroupId?: string | null;
  installmentIndex?: number | null;
  installmentTotal?: number | null;
  repeatRuleId?: string | null;
  createdAt: string;
}

export interface Bookmark {
  id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  accountId?: string | null;
  toAccountId?: string | null;
  categoryId?: string | null;
  subcategoryId?: string | null;
  note: string;
  description: string;
  tags: string[];
  sortOrder: number;
}

export interface Budget {
  id: string;
  categoryId: string | null; // null => Overall monthly budget
  period: 'weekly' | 'monthly' | 'annually';
  amount: number;
}

/** Something to save for, in the main currency. */
export interface Goal {
  id: string;
  name: string;
  targetAmount: number;
  /** Used without an account; with one, its balance is what has been saved. */
  savedAmount: number;
  targetDate?: string | null; // YYYY-MM-DD
  accountId?: string | null;
  sortOrder: number;
}

export interface RepeatRule {
  id: string;
  frequency: RepeatFrequency;
  intervalCount: number;
  nextDate: string; // YYYY-MM-DD
  endDate?: string | null;
  active: boolean;
  template: {
    type: TransactionType;
    amount: number;
    currency: string;
    accountId: string;
    toAccountId?: string | null;
    categoryId?: string | null;
    subcategoryId?: string | null;
    note: string;
    description: string;
    tags: string[];
    /** Transfer fee in the transaction currency. Older rules lack it. */
    fee?: number;
    /** Day of the month the rule started on (1-31), so 31 Jan -> 28 Feb -> 31 Mar. Older rules lack it. */
    anchorDay?: number;
  };
}

export interface AppDataSnapshot {
  version: number;
  settings: UserSettings;
  accountGroups: AccountGroup[];
  accounts: Account[];
  categories: Category[];
  tags: Tag[];
  transactions: Transaction[];
  bookmarks: Bookmark[];
  budgets: Budget[];
  repeatRules: RepeatRule[];
  goals: Goal[];
}
