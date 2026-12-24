import { describe, expect, it } from 'vitest';
import type { Category } from '../types/finance';
import { CATEGORY_COLORS, CATEGORY_ICONS } from '../data/categoryStyles';
import { hasCategoryNamed, leastUsedColor } from './categories';
import { lastCharacter } from './format';

const category = (id: string, name: string, fields: Partial<Category> = {}): Category => ({
  id,
  type: 'expense',
  name,
  icon: '📌',
  color: '#ef5350',
  parentId: null,
  sortOrder: 0,
  ...fields,
});

const CATEGORIES = [
  category('food', 'Food'),
  category('market', 'Groceries', { parentId: 'food' }),
  category('salary', 'Salary', { type: 'income' }),
];

describe('hasCategoryNamed', () => {
  it('finds the same name in any case and in either language', () => {
    expect(hasCategoryNamed(CATEGORIES, 'expense', null, ' food ')).toBe(true);
    expect(hasCategoryNamed(CATEGORIES, 'expense', null, 'Yemek')).toBe(true);
    expect(hasCategoryNamed(CATEGORIES, 'expense', 'food', 'Market')).toBe(true);
  });

  it('allows the name in another type or at another level', () => {
    expect(hasCategoryNamed(CATEGORIES, 'income', null, 'Food')).toBe(false);
    expect(hasCategoryNamed(CATEGORIES, 'expense', null, 'Groceries')).toBe(false);
    expect(hasCategoryNamed(CATEGORIES, 'expense', 'food', 'Food')).toBe(false);
  });

  it('lets a renamed category keep its own name but not take that of another', () => {
    const more = [...CATEGORIES, category('rent', 'Rent')];
    expect(hasCategoryNamed(more, 'expense', null, 'FOOD', 'food')).toBe(false);
    expect(hasCategoryNamed(more, 'expense', null, 'Food', 'rent')).toBe(true);
  });

  it('does not find a new or an empty name', () => {
    expect(hasCategoryNamed(CATEGORIES, 'expense', null, 'Garden')).toBe(false);
    expect(hasCategoryNamed(CATEGORIES, 'expense', null, '  ')).toBe(false);
  });
});

describe('leastUsedColor', () => {
  const colors = ['#aa0000', '#00aa00', '#0000aa'];

  it('takes the first unused colour, counting main categories of the same type only', () => {
    const used = [
      category('a', 'A', { color: '#AA0000' }),
      category('b', 'B', { color: '#00aa00', parentId: 'a' }),
      category('c', 'C', { color: '#00aa00', type: 'income' }),
    ];
    expect(leastUsedColor(used, 'expense', colors)).toBe('#00aa00');
    expect(leastUsedColor([], 'expense', colors)).toBe('#aa0000');
  });

  it('takes the least used one when all are used', () => {
    const used = ['#aa0000', '#aa0000', '#00aa00', '#00aa00', '#0000aa'].map((color, i) => category(`c${i}`, `C${i}`, { color }));
    expect(leastUsedColor(used, 'expense', colors)).toBe('#0000aa');
  });
});

describe('category styles', () => {
  it('offers every icon and colour once, each icon being one character', () => {
    for (const list of [CATEGORY_ICONS.expense, CATEGORY_ICONS.income, CATEGORY_COLORS]) {
      expect(new Set(list).size).toBe(list.length);
    }
    for (const icon of CATEGORY_ICONS.expense) expect(lastCharacter(icon)).toBe(icon);
    expect(CATEGORY_ICONS.income).toHaveLength(CATEGORY_ICONS.expense.length);
  });
});

describe('lastCharacter', () => {
  it('keeps an emoji of several code points whole', () => {
    expect(lastCharacter('📌🏋️')).toBe('🏋️');
    expect(lastCharacter('🦄👨‍👩‍👧 ')).toBe('👨‍👩‍👧');
    expect(lastCharacter('  ')).toBe('');
  });
});
