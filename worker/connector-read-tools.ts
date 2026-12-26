import type { Transaction } from '../src/types/finance';
import { fold, nameKey } from '../src/i18n/defaultNames';
import { computeAccountsSummary } from '../src/utils/accounting';
import { getFinancialMonthOf } from '../src/utils/format';
import { getGoalStatus } from '../src/utils/goals';
import { has, toChoice, toDate, toNumber, toText, toWhole, TYPES } from './connector-args';
import {
  categoryLabel,
  dayOf,
  describe,
  describeRule,
  findAccount,
  findCategory,
  load,
  toRange,
  today,
  totalsOf,
} from './connector-data';
import { DATE, num, object, oneOf, str, type Tool } from './connector-schema';

export const getOverview: Tool = {
  name: 'get_overview',
  title: 'Overview',
  description:
    "Today's date, currencies with rates, total assets and debts, every account with its balance, account groups, categories, tags, budgets and savings goals. For cards: payable is the closed statement, outstanding is not billed yet.",
  level: 'read',
  inputSchema: object({}),
  run: async (env) => {
    const { data } = await load(env, 'balances');
    const day = today();
    const { settings } = data;
    const summary = computeAccountsSummary(
      data.accountGroups,
      data.accounts,
      data.transactions,
      settings,
      new Date(`${day}T12:00:00.000Z`)
    );
    return {
      today: day,
      main_currency: settings.mainCurrency,
      other_currencies: settings.subCurrencies.map((s) => ({ code: s.code, rate_to_main: s.rateToMain })),
      month_starts_on_day: settings.monthlyStartDay,
      totals_in_main_currency: { assets: summary.assets, debts: summary.liabilities, net: summary.total },
      transaction_count: data.transactions.length,
      account_groups: data.accountGroups.map((g) => ({ id: g.id, name: g.name, type: g.groupType })),
      accounts: data.accounts.map((a) => {
        const { balance, balancePayable, outstBalance, group } = summary.byAccountId[a.id];
        return {
          id: a.id,
          name: a.name,
          group: group?.name,
          currency: a.currency,
          balance,
          ...(group?.groupType === 'card' && {
            payable: balancePayable,
            outstanding: outstBalance,
            settlement_day: a.settlementDay,
            payment_day: a.paymentDay,
          }),
          ...(!a.includeInTotals && { in_totals: false }),
          ...(a.note && { note: a.note }),
        };
      }),
      categories: data.categories
        .filter((c) => !c.parentId)
        .map((c) => ({
          id: c.id,
          type: c.type,
          name: c.name,
          subcategories: data.categories.filter((s) => s.parentId === c.id).map((s) => ({ id: s.id, name: s.name })),
        })),
      tags: data.tags.map((tag) => ({ id: tag.id, name: tag.name })),
      budgets: data.budgets.map((b) => {
        const category = data.categories.find((c) => c.id === b.categoryId);
        return { id: b.id, category: category ? categoryLabel(data, category) : null, period: b.period, amount: b.amount };
      }),
      goals: data.goals.map((g) => {
        const { saved, left, perMonth } = getGoalStatus(data, g, day);
        return { name: g.name, target: g.targetAmount, saved, left, by: g.targetDate, per_month: perMonth };
      }),
    };
  },
};

export const searchTransactions: Tool = {
  name: 'search_transactions',
  title: 'Search transactions',
  description:
    'Transactions that match every given filter, newest first, with their count and totals in the main currency (the fee of a transfer counts as an expense). A main category also finds its subcategories.',
  level: 'read',
  inputSchema: object({
    from: str(DATE),
    to: str(DATE),
    type: oneOf(TYPES),
    account: str('id or name, on either side'),
    category: str('id, name or "Parent > Child"'),
    text: str('part of the note or description'),
    tag: str(),
    min_amount: num(),
    max_amount: num(),
    limit: num('1-200, default 50'),
    offset: num('entries to skip'),
  }),
  run: async (env, args) => {
    const { data } = await load(env, toRange(args));
    const type = has(args, 'type') ? toChoice(args.type, 'type', TYPES) : null;
    const accountId = has(args, 'account') ? findAccount(data, args.account).id : null;
    const categoryId = has(args, 'category') ? findCategory(data, args.category).id : null;
    const text = has(args, 'text') ? fold(toText(args.text, 'text').trim()) : '';
    const tag = has(args, 'tag') ? toText(args.tag, 'tag') : null;
    const min = has(args, 'min_amount') ? toNumber(args.min_amount, 'min_amount', 0) : 0;
    const max = has(args, 'max_amount') ? toNumber(args.max_amount, 'max_amount', 0) : Infinity;
    const limit = has(args, 'limit') ? toWhole(args.limit, 'limit', 1, 200) : 50;
    const offset = has(args, 'offset') ? toWhole(args.offset, 'offset', 0, 1e7) : 0;

    const found = data.transactions.filter(
      (tx) =>
        (!type || tx.type === type) &&
        (!accountId || tx.accountId === accountId || tx.toAccountId === accountId) &&
        (!categoryId || tx.categoryId === categoryId || tx.subcategoryId === categoryId) &&
        (!text || fold(tx.note).includes(text) || fold(tx.description).includes(text)) &&
        (tag === null || tx.tags.some((name) => nameKey('tag', name) === nameKey('tag', tag))) &&
        tx.amount >= min &&
        tx.amount <= max
    );
    return {
      count: found.length,
      totals_in_main_currency: totalsOf(found),
      transactions: found.slice(offset, offset + limit).map((tx) => describe(data, tx)),
      ...(found.length > offset + limit && { next_offset: offset + limit }),
    };
  },
};

export const getStats: Tool = {
  name: 'get_stats',
  title: 'Statistics',
  description:
    'Income and expense of a period in the main currency, grouped, largest first. Transfers are not counted, but their fees are an expense: category and note show them as "Transfer fees". "month" is the owner\'s financial month (month_starts_on_day).',
  level: 'read',
  inputSchema: object(
    { from: str(DATE), to: str(DATE), group_by: oneOf(['category', 'subcategory', 'account', 'month', 'day', 'note', 'tag']) },
    ['from', 'to', 'group_by']
  ),
  run: async (env, args) => {
    const groupBy = toChoice(args.group_by, 'group_by', ['category', 'subcategory', 'account', 'month', 'day', 'note', 'tag'] as const);
    const { data } = await load(env, { from: toDate(args.from, 'from'), to: toDate(args.to, 'to') });
    const categories = new Map(data.categories.map((c) => [c.id, c]));
    const accounts = new Map(data.accounts.map((a) => [a.id, a.name]));
    const keysOf = (tx: Transaction): string[] => {
      if (tx.type === 'transfer' && ['category', 'subcategory', 'note'].includes(groupBy)) return ['Transfer fees'];
      const category = categories.get((groupBy === 'subcategory' && tx.subcategoryId) || tx.categoryId || '');
      switch (groupBy) {
        case 'category':
        case 'subcategory':
          return [category ? categoryLabel(data, category) : '(none)'];
        case 'account':
          return [accounts.get(tx.accountId) ?? '(none)'];
        case 'month': {
          const { year, month } = getFinancialMonthOf(new Date(`${dayOf(tx.date)}T12:00:00.000Z`), data.settings.monthlyStartDay);
          return [`${year}-${String(month + 1).padStart(2, '0')}`];
        }
        case 'day':
          return [dayOf(tx.date)];
        case 'note':
          return [tx.note || '(none)'];
        case 'tag':
          return tx.tags.length ? tx.tags : ['(none)'];
      }
    };
    const found = data.transactions.filter((tx) => tx.type !== 'transfer' || tx.feeAmount > 0);
    const groups = new Map<string, Transaction[]>();
    for (const tx of found) {
      for (const key of keysOf(tx)) {
        const group = groups.get(key);
        if (group) group.push(tx);
        else groups.set(key, [tx]);
      }
    }
    const rows = [...groups].map(([key, group]) => ({ [groupBy]: key, ...totalsOf(group), count: group.length }));
    return {
      currency: data.settings.mainCurrency,
      totals: totalsOf(found),
      groups: rows.sort((a, b) => b.expense + b.income - a.expense - a.income).slice(0, 400),
    };
  },
};

export const listRepeatRulesAndBookmarks: Tool = {
  name: 'list_repeat_rules_and_bookmarks',
  title: 'Repeat rules and bookmarks',
  description: 'Entries that repeat by themselves, and the saved templates (bookmarks).',
  level: 'read',
  inputSchema: object({}),
  run: async (env) => {
    const { data } = await load(env, 'none');
    return {
      repeat_rules: data.repeatRules.map((rule) => describeRule(data, rule)),
      bookmarks: data.bookmarks.map((bookmark) => describe(data, bookmark)),
    };
  },
};
