export type TransactionType = 'income' | 'expense' | 'transfer';
export type AccountGroupType = 'cash' | 'bank' | 'card' | 'savings' | 'other';
export type LanguageCode = 'tr' | 'en';
export type ThemeMode = 'dark' | 'light';
export type MainTab = 'trans' | 'stats' | 'accounts' | 'more';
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
  carryOver: boolean; // unused; kept so old data, backups and the cloud row still match
  passcodeHash: string | null;
  alarmEnabled: boolean; // unused, as carryOver
  alarmTime: string; // unused, as carryOver
  copyPasteEnabled: boolean; // unused, as carryOver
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
}
