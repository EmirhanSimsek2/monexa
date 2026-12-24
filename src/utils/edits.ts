import type { AppDataSnapshot, Tag } from '../types/finance';
import { nameKey } from '../i18n/defaultNames';
import { usesAccount } from './accounting';
import { uid } from './format';

/** Deletes an account with every entry and repeat rule that uses it. */
export function removeAccount(data: AppDataSnapshot, id: string): AppDataSnapshot {
  return {
    ...data,
    accounts: data.accounts.filter((a) => a.id !== id),
    transactions: data.transactions.filter((t) => !usesAccount(t, id)),
    repeatRules: data.repeatRules.filter((r) => !usesAccount(r.template, id)),
  };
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
