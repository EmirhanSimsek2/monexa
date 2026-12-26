import { addTransactions, deleteTransactions, updateTransactions } from './connector-entry-tools';
import {
  deleteItems,
  saveAccount,
  saveAccountGroup,
  saveBookmark,
  saveBudget,
  saveCategory,
  saveRepeatRule,
  saveTag,
} from './connector-item-tools';
import { getOverview, getStats, listRepeatRulesAndBookmarks, searchTransactions } from './connector-read-tools';
import type { Tool } from './connector-schema';
import { changeMainCurrency, updateSettings } from './connector-settings-tools';

/** Everything Claude can do, in the order it is listed. */
export const TOOLS: Tool[] = [
  getOverview,
  searchTransactions,
  getStats,
  listRepeatRulesAndBookmarks,
  addTransactions,
  updateTransactions,
  saveAccount,
  saveAccountGroup,
  saveCategory,
  saveTag,
  saveBudget,
  saveRepeatRule,
  saveBookmark,
  updateSettings,
  deleteTransactions,
  deleteItems,
  changeMainCurrency,
];
