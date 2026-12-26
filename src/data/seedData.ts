import type { AppDataSnapshot, Category } from '../types/finance';
import { uid } from '../utils/format';

type Main = [name: string, icon: string, color: string, subs?: Array<[name: string, icon: string]>];

const EXPENSES: Main[] = [
  ['Food', '🍜', '#e55952', [['Groceries', '🛒'], ['Cafeteria', '🍽️']]],
  ['Coffee&Dessert', '☕', '#f2d024'],
  ['Apparel', '🧥', '#e67e3b'],
  ['Fixed Expenses', '🏠', '#9cc83b'],
  ['Transport', '🚕', '#58b85c'],
  ['Personal Care', '🛁', '#3cc4b2'],
  ['Subscriptions', '📺', '#3c96e0'],
  ['Other', '🛍️', '#eab338'],
];
const INCOMES: Main[] = [
  ['Salary', '💼', '#4a90e2'],
  ['Freelance', '💻', '#3cc4b2'],
  ['Bonus', '🎁', '#9cc83b'],
  ['Other', '💰', '#eab338'],
];

const toCategories = (type: Category['type'], mains: Main[]): Category[] =>
  mains.flatMap(([name, icon, color, subs = []], sortOrder) => {
    const id = uid();
    return [
      { id, type, name, icon, color, sortOrder },
      ...subs.map(([subName, subIcon], i) => ({ id: uid(), type, name: subName, icon: subIcon, color, parentId: id, sortOrder: i })),
    ];
  });

/** A new start: the common categories and an empty cash account. No amounts, because every number has to be the user's own. */
export function createDefaultSnapshot(): AppDataSnapshot {
  const cash = uid();
  return {
    version: 1,
    settings: {
      language: 'tr',
      theme: 'dark',
      accentColor: '#ef5350',
      mainCurrency: 'TRY',
      subCurrencies: [
        { code: 'USD', symbol: '$', rateToMain: 35.5 },
        { code: 'EUR', symbol: '€', rateToMain: 37.2 },
        { code: 'GBP', symbol: '£', rateToMain: 44.8 },
      ],
      monthlyStartDay: 1,
      carryOver: false,
      passcodeHash: null,
      alarmEnabled: false,
      alarmTime: '21:00',
      copyPasteEnabled: true,
    },
    accountGroups: [
      { id: cash, name: 'Cash', groupType: 'cash', sortOrder: 0 },
      { id: uid(), name: 'Accounts', groupType: 'bank', sortOrder: 1 },
      { id: uid(), name: 'Card', groupType: 'card', sortOrder: 2 },
    ],
    accounts: [
      { id: uid(), groupId: cash, name: 'Cash', currency: 'TRY', initialBalance: 0, includeInTotals: true, sortOrder: 0 },
    ],
    categories: [...toCategories('expense', EXPENSES), ...toCategories('income', INCOMES)],
    tags: [],
    transactions: [],
    bookmarks: [],
    budgets: [],
    repeatRules: [],
    goals: [],
  };
}
