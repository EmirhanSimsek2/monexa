import type { Account, AppDataSnapshot, Bookmark, Category, Tag, Transaction } from '../types/finance';
import { nameKey } from '../i18n/defaultNames';
import { expandDueRepeatRules, usesAccount, withAccountAmounts } from './accounting';
import { uid } from './format';

/** Deletes an account with every entry and repeat rule that uses it. */
export function removeAccount(data: AppDataSnapshot, id: string): AppDataSnapshot {
  return {
    ...data,
    accounts: data.accounts.filter((a) => a.id !== id),
    transactions: data.transactions.filter((t) => !usesAccount(t, id)),
    repeatRules: data.repeatRules.filter((r) => !usesAccount(r.template, id)),
    goals: data.goals.map((g) => (g.accountId === id ? { ...g, accountId: null } : g)),
  };
}

/** What a change of many entries at once can set. */
export interface BulkChanges {
  accountId?: string;
  /** Only for entries of its own type; transfers have no category. */
  category?: Pick<Category, 'id' | 'type' | 'parentId'>;
  addTag?: string;
}

/**
 * Changes many entries at once and leaves out where a change does not fit: a category of the other type, or a transfer
 * that would go from an account to itself.
 */
export function withBulkChanges(
  data: AppDataSnapshot,
  ids: ReadonlySet<string>,
  { accountId, category, addTag }: BulkChanges
): AppDataSnapshot {
  const tag = addTag?.trim();
  const key = tag && nameKey('tag', tag);
  return {
    ...data,
    tags: tag ? withTagNames(data.tags, [tag]) : data.tags,
    transactions: data.transactions.map((tx) => {
      if (!ids.has(tx.id)) return tx;
      let next = tx;
      if (accountId && accountId !== tx.accountId && accountId !== tx.toAccountId) {
        next = withAccountAmounts({ ...next, accountId }, data, tx);
      }
      if (category && category.type === tx.type) {
        next = {
          ...next,
          categoryId: category.parentId || category.id,
          subcategoryId: category.parentId ? category.id : null,
        };
      }
      if (tag && !tx.tags.some((name) => nameKey('tag', name) === key)) next = { ...next, tags: [...tx.tags, tag] };
      return next;
    }),
  };
}

/** Saves a tag; the same data when another tag has this name already, in either language. */
export function withTag(data: AppDataSnapshot, tag: Tag): AppDataSnapshot {
  const key = nameKey('tag', tag.name);
  if (data.tags.some((t) => t.id !== tag.id && nameKey('tag', t.name) === key)) return data;
  const exists = data.tags.some((t) => t.id === tag.id);
  return { ...data, tags: exists ? data.tags.map((t) => (t.id === tag.id ? tag : t)) : [...data.tags, tag] };
}

/** Adds the names that are not in the list yet; the same array when there is nothing to add. */
export function withTagNames(tags: Tag[], names: string[]): Tag[] {
  const known = new Set(tags.map((t) => nameKey('tag', t.name)));
  const added: Tag[] = [];
  for (const name of names) {
    const key = nameKey('tag', name);
    if (known.has(key)) continue;
    known.add(key);
    added.push({ id: uid(), name, color: '#71717a' });
  }
  return added.length ? [...tags, ...added] : tags;
}

/** Saves the changed bookmark in its place, with the tags it names; the same data when the bookmark is gone. */
export function withEditedBookmark(data: AppDataSnapshot, bookmark: Bookmark): AppDataSnapshot {
  if (!data.bookmarks.some((b) => b.id === bookmark.id)) return data;
  return {
    ...data,
    tags: withTagNames(data.tags, bookmark.tags),
    bookmarks: data.bookmarks.map((b) => (b.id === bookmark.id ? bookmark : b)),
  };
}

/** Adds the entries of repeat rules that are due, and ends the rules that are over; the same object when nothing changes. */
export function withDueRepeats(data: AppDataSnapshot, today = new Date()): AppDataSnapshot {
  // A rule whose account is gone would create entries that no account shows and the cloud refuses.
  const accountIds = new Set(data.accounts.map((a) => a.id));
  const runnable = data.repeatRules.filter(
    ({ template }) =>
      accountIds.has(template.accountId) && (!template.toAccountId || accountIds.has(template.toAccountId))
  );
  if (!runnable.length) return data;
  const { updatedRules, newTransactions } = expandDueRepeatRules(runnable, data.transactions, data.settings, today);
  if (!newTransactions.length && updatedRules.every((rule, i) => rule === runnable[i])) return data;
  const updatedById = new Map(updatedRules.map((r) => [r.id, r]));
  return {
    ...data,
    repeatRules: data.repeatRules.map((r) => updatedById.get(r.id) ?? r),
    transactions: newTransactions.length
      ? [...newTransactions.map((tx) => withAccountAmounts(tx, data)), ...data.transactions]
      : data.transactions,
  };
}

/** Adds what a spreadsheet import has read, with the tags its entries name. */
export function withImported(
  data: AppDataSnapshot,
  imported: { newAccounts: Account[]; newCategories: Category[]; transactions: Transaction[] }
): AppDataSnapshot {
  const accounts = [...data.accounts, ...imported.newAccounts];
  const { settings } = data;
  return {
    ...data,
    accounts,
    categories: [...data.categories, ...imported.newCategories],
    tags: withTagNames(data.tags, imported.transactions.flatMap((tx) => tx.tags)),
    transactions: [
      ...imported.transactions.map((tx) => withAccountAmounts(tx, { accounts, settings })),
      ...data.transactions,
    ],
  };
}

/** How many records use the currency. Without its rate all of them would count one to one in the totals. */
export function countCurrencyUses(data: AppDataSnapshot, code: string) {
  return {
    accounts: data.accounts.filter((a) => a.currency === code).length,
    transactions: data.transactions.filter((tx) => tx.currency === code).length,
    rules: data.repeatRules.filter((r) => r.template.currency === code).length,
    bookmarks: data.bookmarks.filter((b) => b.currency === code).length,
  };
}
