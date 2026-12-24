import { nameKey } from '../i18n/defaultNames';
import type { AppDataSnapshot, Category } from '../types/finance';

interface CategoryRefs {
  categoryId?: string | null;
  subcategoryId?: string | null;
}

/** The category itself and its subcategories: they are deleted together. */
function removedIds(categories: Category[], id: string): Set<string> {
  return new Set([id, ...categories.filter((c) => c.parentId === id).map((c) => c.id)]);
}

const usesAny = (entry: CategoryRefs, ids: ReadonlySet<string>) =>
  Boolean((entry.categoryId && ids.has(entry.categoryId)) || (entry.subcategoryId && ids.has(entry.subcategoryId)));

/** Whether this name is taken in the same place: the same type and the same main category (null: a main category itself). */
export function hasCategoryNamed(
  categories: Category[],
  type: Category['type'],
  parentId: string | null,
  name: string,
  /** The category being renamed, which may keep its name. */
  exceptId?: string
): boolean {
  const key = nameKey('category', name);
  return categories.some(
    (c) =>
      c.id !== exceptId &&
      c.type === type &&
      (c.parentId || null) === parentId &&
      nameKey('category', c.name) === key
  );
}

/** The colour that the fewest main categories of this type have, so the charts stay readable. */
export function leastUsedColor(categories: Category[], type: Category['type'], colors: string[]): string {
  const uses = (color: string) =>
    categories.filter((c) => c.type === type && !c.parentId && c.color.toLowerCase() === color).length;
  return colors.reduce((best, color) => (uses(color) < uses(best) ? color : best));
}

/** How many entries use the category or one of its subcategories. */
export function countCategoryUses(data: AppDataSnapshot, id: string) {
  const ids = removedIds(data.categories, id);
  return {
    transactions: data.transactions.filter((t) => usesAny(t, ids)).length,
    rules: data.repeatRules.filter((r) => usesAny(r.template, ids)).length,
    bookmarks: data.bookmarks.filter((b) => usesAny(b, ids)).length,
  };
}

/** Categories that can take over the entries of a deleted one: the same type, and not deleted with it. */
export function getMoveTargets(data: AppDataSnapshot, id: string): Category[] {
  const type = data.categories.find((c) => c.id === id)?.type;
  const ids = removedIds(data.categories, id);
  return data.categories.filter((c) => c.type === type && !ids.has(c.id));
}

/**
 * Deletes a category with its subcategories and budgets. Its entries move to `targetId`; with null the deleted
 * reference becomes empty (an entry of a deleted subcategory stays in the main category).
 */
export function removeCategory(data: AppDataSnapshot, id: string, targetId: string | null): AppDataSnapshot {
  const ids = removedIds(data.categories, id);
  const target = targetId ? getMoveTargets(data, id).find((c) => c.id === targetId) : undefined;

  const move = <T extends CategoryRefs>(entry: T): T => {
    if (!usesAny(entry, ids)) return entry;
    if (target) {
      return {
        ...entry,
        categoryId: target.parentId ?? target.id,
        subcategoryId: target.parentId ? target.id : null,
      };
    }
    const keepsParent = entry.categoryId && !ids.has(entry.categoryId);
    return { ...entry, categoryId: keepsParent ? entry.categoryId : null, subcategoryId: null };
  };

  return {
    ...data,
    categories: data.categories.filter((c) => !ids.has(c.id)),
    transactions: data.transactions.map(move),
    repeatRules: data.repeatRules.map((r) => {
      const template = move(r.template);
      return template === r.template ? r : { ...r, template };
    }),
    bookmarks: data.bookmarks.map(move),
    budgets: data.budgets.filter((b) => !b.categoryId || !ids.has(b.categoryId)),
  };
}
