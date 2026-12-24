import type { Category } from '../types/finance';
import { toDateOnly } from './format';

/** What the Worker read from the photo of a receipt. */
export interface ScannedReceipt {
  store: string;
  date: string | null;
  currency: string | null;
  total: number | null;
  items: ReceiptItem[];
}

export interface ReceiptItem {
  name: string;
  /** Negative for a discount on the whole receipt. */
  amount: number;
  categoryId: string | null;
}

export interface ReceiptEntry {
  categoryId: string;
  subcategoryId: string | null;
  amount: number;
  description: string;
}

/** The expense categories an item can get, a subcategory with the name of its parent. */
export function getReceiptCategories(categories: Category[]): Array<{ id: string; name: string }> {
  const expense = categories.filter((c) => c.type === 'expense');
  return expense
    .filter((c) => !c.parentId)
    .flatMap((parent) => [
      { id: parent.id, name: parent.name },
      ...expense.filter((c) => c.parentId === parent.id).map((c) => ({ id: c.id, name: `${parent.name} > ${c.name}` })),
    ]);
}

export function sumItems(items: ReceiptItem[]): number {
  return items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
}

/** One entry per category, so a long receipt does not fill the list; the items are named in the description. */
export function buildReceiptEntries(items: ReceiptItem[], categories: Category[]): ReceiptEntry[] {
  const groups = new Map<string, ReceiptItem[]>();
  for (const item of items) {
    if (item.categoryId) groups.set(item.categoryId, [...(groups.get(item.categoryId) ?? []), item]);
  }
  return [...groups].map(([id, group]) => {
    const parentId = categories.find((c) => c.id === id)?.parentId;
    return {
      categoryId: parentId ?? id,
      subcategoryId: parentId ? id : null,
      amount: sumItems(group),
      description: group.map((item) => item.name).filter(Boolean).join(', '),
    };
  });
}

/** The printed date; null when it is missing, impossible or in the future, which means it was misread. */
export function readReceiptDate(date: string | null, today = new Date()): string | null {
  if (!date) return null;
  const parsed = new Date(`${date}T12:00:00.000Z`);
  const isReal = !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
  return isReal && date <= toDateOnly(today) ? date : null;
}
