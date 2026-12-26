import type { Account, AccountGroup, Bookmark, Category, RepeatRule } from '../src/types/finance';
import { nameKey } from '../src/i18n/defaultNames';
import { resumeRepeatRule, withAccount } from '../src/utils/accounting';
import { removeCategory } from '../src/utils/categories';
import { removeAccount, withTagNames } from '../src/utils/edits';
import { uid } from '../src/utils/format';
import { withBudget } from '../src/utils/repair';
import {
  ToolError,
  has,
  toChoice,
  toDate,
  toFlag,
  toIds,
  toMoney,
  toName,
  toText,
  toWhole,
  FREQUENCIES,
  GROUP_TYPES,
  PERIODS,
} from './connector-args';
import {
  categoryLabel,
  describe,
  describeRule,
  edit,
  find,
  findCategory,
  findOld,
  namesIn,
  nextOrder,
  toCurrency,
  toEntryFields,
  today,
  withRow,
} from './connector-data';
import { DATE, ENTRY_FIELDS, ID, flag, list, num, object, oneOf, str, type Tool } from './connector-schema';

export const saveAccount: Tool = {
  name: 'save_account',
  title: 'Save an account',
  description:
    'Creates or changes an account. A new one needs name and group. Balances follow from the transactions: to correct one, change initial_balance or add an entry. A card debt at the start is a negative initial_balance.',
  level: 'write',
  inputSchema: object({
    id: str(ID),
    name: str(),
    group: str('account group, id or name'),
    currency: str('ISO code'),
    initial_balance: num(),
    include_in_totals: flag(),
    settlement_day: num('cards: statement day 1-31'),
    payment_day: num('cards: payment day 1-31'),
    note: str(),
  }),
  run: (env, args) =>
    // A new currency also changes the entries of the account
    edit(env, has(args, 'id') && has(args, 'currency') ? 'all' : 'none', (data) => {
      const old = findOld(data.accounts, args, 'account');
      const account: Account = {
        ...(old ?? { linkedAccountId: null, settlementDay: null, paymentDay: null, sortOrder: nextOrder(data.accounts) }),
        id: old?.id ?? uid(),
        name: has(args, 'name') || !old ? toName(args.name) : old.name,
        groupId: has(args, 'group') || !old ? find(data.accountGroups, args.group, 'account group', (g) => namesIn('accountGroup', g.name)).id : old.groupId,
        currency: has(args, 'currency') ? toCurrency(data, args.currency) : (old?.currency ?? data.settings.mainCurrency),
        initialBalance: has(args, 'initial_balance') ? toMoney(args.initial_balance, 'initial_balance', -1e12) : (old?.initialBalance ?? 0),
        includeInTotals: has(args, 'include_in_totals') ? toFlag(args.include_in_totals, 'include_in_totals') : (old?.includeInTotals ?? true),
      };
      if (has(args, 'settlement_day')) account.settlementDay = toWhole(args.settlement_day, 'settlement_day', 1, 31);
      if (has(args, 'payment_day')) account.paymentDay = toWhole(args.payment_day, 'payment_day', 1, 31);
      if (has(args, 'note')) account.note = toText(args.note, 'note', 500);
      return { data: withAccount(data, account), result: { saved: { id: account.id, name: account.name } } };
    }),
};

export const saveAccountGroup: Tool = {
  name: 'save_account_group',
  title: 'Save an account group',
  description: 'Creates or changes a group of accounts. Accounts in a group of type "card" work as credit cards.',
  level: 'write',
  inputSchema: object({ id: str(ID), name: str(), type: oneOf(GROUP_TYPES) }),
  run: (env, args) =>
    edit(env, 'none', (data) => {
      const old = findOld(data.accountGroups, args, 'account group');
      const group: AccountGroup = {
        id: old?.id ?? uid(),
        name: has(args, 'name') || !old ? toName(args.name) : old.name,
        groupType: has(args, 'type') || !old ? toChoice(args.type, 'type', GROUP_TYPES) : old.groupType,
        sortOrder: old?.sortOrder ?? nextOrder(data.accountGroups),
      };
      return { data: { ...data, accountGroups: withRow(data.accountGroups, group) }, result: { saved: group } };
    }),
};

export const saveCategory: Tool = {
  name: 'save_category',
  title: 'Save a category',
  description: 'Creates or changes a category. With parent it is a subcategory; there is one level only. The type of an existing one stays.',
  level: 'write',
  inputSchema: object({
    id: str(ID),
    name: str(),
    type: oneOf(['income', 'expense'], 'for a new main category'),
    parent: str('main category, id or name'),
    icon: str('one emoji'),
    color: str('#rrggbb'),
  }),
  run: (env, args) =>
    edit(env, 'none', (data) => {
      const old = findOld(data.categories, args, 'category');
      const mains = data.categories.filter((c) => !c.parentId && c.id !== old?.id && (!old || c.type === old.type));
      const parent = has(args, 'parent') ? find(mains, args.parent, 'main category', (c) => namesIn('category', c.name)) : null;
      if (parent && old && data.categories.some((c) => c.parentId === old.id)) {
        throw new ToolError('This category has subcategories, so it cannot become one itself.');
      }
      const color = has(args, 'color') ? toText(args.color, 'color') : (old?.color ?? parent?.color ?? '#ef5350');
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ToolError('color must look like #ef5350.');
      // Entries keep their main category beside the subcategory, so moving one would leave them behind
      if (old && parent && old.parentId !== parent.id) {
        throw new ToolError('An existing category cannot move to another place. Create a new one and move the entries with delete_items.');
      }
      const category: Category = {
        id: old?.id ?? uid(),
        type: old?.type ?? parent?.type ?? toChoice(args.type, 'type', ['income', 'expense'] as const),
        name: has(args, 'name') || !old ? toName(args.name) : old.name,
        icon: has(args, 'icon') ? toText(args.icon, 'icon', 16) : (old?.icon ?? parent?.icon ?? '📌'),
        color,
        parentId: old ? old.parentId : (parent?.id ?? null),
        sortOrder: old?.sortOrder ?? nextOrder(data.categories),
      };
      return {
        data: { ...data, categories: withRow(data.categories, category) },
        result: { saved: { id: category.id, type: category.type, name: categoryLabel(data, category) } },
      };
    }),
};

export const saveTag: Tool = {
  name: 'save_tag',
  title: 'Save a tag',
  description: 'Creates or changes a tag. Entries keep the name they were saved with.',
  level: 'write',
  inputSchema: object({ id: str(ID), name: str(), color: str('#rrggbb') }),
  run: (env, args) =>
    edit(env, 'none', (data) => {
      const old = findOld(data.tags, args, 'tag');
      const name = has(args, 'name') || !old ? toName(args.name) : old.name;
      if (data.tags.some((tag) => tag.id !== old?.id && nameKey('tag', tag.name) === nameKey('tag', name))) throw new ToolError(`The tag "${name}" exists already.`);
      const color = has(args, 'color') ? toText(args.color, 'color') : (old?.color ?? '#71717a');
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ToolError('color must look like #ef5350.');
      const tag = { id: old?.id ?? uid(), name, color };
      return { data: { ...data, tags: withRow(data.tags, tag) }, result: { saved: tag } };
    }),
};

export const saveBudget: Tool = {
  name: 'save_budget',
  title: 'Save a budget',
  description: 'Sets the monthly budget of a main expense category, or the overall budget without a category. There is one per category; saving again replaces it.',
  level: 'write',
  inputSchema: object(
    { category: str('main category, id or name'), period: oneOf(PERIODS), amount: num('a month, in the main currency') },
    ['amount']
  ),
  run: (env, args) =>
    edit(env, 'none', (data) => {
      const category = args.category ? findCategory(data, args.category, 'expense') : null;
      // The app lists main categories only, so nobody would see the budget of a subcategory
      if (category?.parentId) throw new ToolError(`"${categoryLabel(data, category)}" is a subcategory. Only main categories can have a budget.`);
      const budget = {
        id: uid(),
        categoryId: category?.id ?? null,
        period: has(args, 'period') ? toChoice(args.period, 'period', PERIODS) : ('monthly' as const),
        amount: toMoney(args.amount, 'amount'),
      };
      const label = category ? categoryLabel(data, category) : null;
      return {
        data: { ...data, budgets: withBudget(data.budgets, budget) },
        result: { saved: { category: label, period: budget.period, amount: budget.amount } },
      };
    }),
};

export const saveRepeatRule: Tool = {
  name: 'save_repeat_rule',
  title: 'Save a repeat rule',
  description:
    'Creates or changes an entry that repeats by itself. The app adds the due entries when it is opened, starting with next_date; a past date adds the missed ones too. active: false pauses it.',
  level: 'write',
  inputSchema: object({
    id: str(ID),
    frequency: oneOf(FREQUENCIES),
    interval_count: num('every n periods, default 1'),
    next_date: str(DATE),
    end_date: { type: ['string', 'null'], description: `${DATE}; null for no end` },
    active: flag(),
    ...ENTRY_FIELDS,
  }),
  run: (env, args) =>
    edit(env, 'none', (data) => {
      const old = findOld(data.repeatRules, args, 'repeat rule');
      const { fee, ...fields } = toEntryFields(data, args, old && { ...old.template, fee: old.template.fee ?? 0 });
      const nextDate = has(args, 'next_date') || !old ? toDate(args.next_date, 'next_date') : old.nextDate;
      const isActive = has(args, 'active') ? toFlag(args.active, 'active') : (old?.active ?? true);
      let rule: RepeatRule = {
        id: old?.id ?? uid(),
        frequency: has(args, 'frequency') || !old ? toChoice(args.frequency, 'frequency', FREQUENCIES) : old.frequency,
        intervalCount: has(args, 'interval_count') ? toWhole(args.interval_count, 'interval_count', 1, 100) : (old?.intervalCount ?? 1),
        nextDate,
        endDate: args.end_date === null ? null : has(args, 'end_date') ? toDate(args.end_date, 'end_date') : (old?.endDate ?? null),
        active: isActive,
        template: {
          ...fields,
          fee: fee || undefined,
          anchorDay: has(args, 'next_date') || !old ? Number(nextDate.slice(8)) : old.template.anchorDay,
        },
      };
      // As in the app: the dates that passed during a pause are skipped
      if (old && !old.active && isActive && !has(args, 'next_date')) rule = resumeRepeatRule(rule, new Date(`${today()}T12:00:00.000Z`));
      return {
        data: { ...data, tags: withTagNames(data.tags, fields.tags), repeatRules: withRow(data.repeatRules, rule) },
        result: { saved: describeRule(data, rule) },
      };
    }),
};

export const saveBookmark: Tool = {
  name: 'save_bookmark',
  title: 'Save a bookmark',
  description: 'Creates or changes a template the owner can use for a new entry.',
  level: 'write',
  inputSchema: object({ id: str(ID), ...ENTRY_FIELDS }),
  run: (env, args) =>
    edit(env, 'none', (data) => {
      const old = findOld(data.bookmarks, args, 'bookmark');
      const { fee: _fee, ...fields } = toEntryFields(
        data,
        old && !old.accountId && !has(args, 'account') ? { ...args, account: data.accounts[0]?.id } : args,
        old && { ...old, accountId: old.accountId ?? '', fee: 0 }
      );
      const bookmark: Bookmark = { ...fields, id: old?.id ?? uid(), sortOrder: old?.sortOrder ?? nextOrder(data.bookmarks) };
      return {
        data: { ...data, tags: withTagNames(data.tags, fields.tags), bookmarks: withRow(data.bookmarks, bookmark) },
        result: { saved: describe(data, bookmark) },
      };
    }),
};

export const deleteItems: Tool = {
  name: 'delete_items',
  title: 'Delete accounts, categories and other items',
  description:
    'Deletes items of one kind for good. An account takes all its entries with it, which needs delete_entries: true. A main category takes its subcategories with it; their entries stay without a category, or move to move_entries_to. A group must be empty.',
  level: 'full',
  inputSchema: object(
    {
      kind: oneOf(['account', 'account_group', 'category', 'tag', 'budget', 'repeat_rule', 'bookmark']),
      ids: list({ type: 'string' }),
      delete_entries: flag('accounts: also delete their entries'),
      move_entries_to: str('categories: id or name of the category that takes the entries'),
    },
    ['kind', 'ids']
  ),
  run: (env, args) => {
    const kind = toChoice(args.kind, 'kind', ['account', 'account_group', 'category', 'tag', 'budget', 'repeat_rule', 'bookmark'] as const);
    const ids = toIds(args.ids);
    const table = (
      {
        account: 'accounts',
        account_group: 'accountGroups',
        category: 'categories',
        tag: 'tags',
        budget: 'budgets',
        repeat_rule: 'repeatRules',
        bookmark: 'bookmarks',
      } as const
    )[kind];
    return edit(env, kind === 'account' || kind === 'category' ? 'all' : 'none', (data) => {
      const rows: Array<{ id: string }> = data[table];
      const missing = ids.filter((id) => !rows.some((row) => row.id === id));
      if (missing.length) throw new ToolError(`Nothing was deleted, because these ids do not exist: ${missing.join(', ')}`);

      let next = data;
      if (kind === 'account') {
        next = ids.reduce(removeAccount, data);
        const entries = data.transactions.length - next.transactions.length;
        const rules = data.repeatRules.length - next.repeatRules.length;
        if ((entries || rules) && args.delete_entries !== true) {
          throw new ToolError(
            `Nothing was deleted. This would also delete ${entries} transactions and ${rules} repeat rules. Ask the owner, then call it with delete_entries: true.`
          );
        }
        return { data: next, result: { deleted_count: ids.length, deleted_transactions: entries, deleted_repeat_rules: rules } as object };
      }
      if (kind === 'category') {
        const target = args.move_entries_to ? findCategory(data, args.move_entries_to) : null;
        for (const id of ids) {
          const category = data.categories.find((c) => c.id === id)!;
          if (target && (target.type !== category.type || ids.includes(target.id) || ids.includes(target.parentId ?? ''))) {
            throw new ToolError('move_entries_to must be a category of the same type that is not deleted itself.');
          }
          next = removeCategory(next, id, target?.id ?? null);
        }
        return { data: next, result: { deleted_count: data.categories.length - next.categories.length } };
      }
      if (kind === 'account_group' && data.accounts.some((a) => ids.includes(a.groupId))) {
        throw new ToolError('Nothing was deleted, because there are accounts in this group. Move or delete them first.');
      }
      next = { ...data, [table]: rows.filter((row) => !ids.includes(row.id)) };
      return { data: next, result: { deleted_count: ids.length } };
    });
  },
};
