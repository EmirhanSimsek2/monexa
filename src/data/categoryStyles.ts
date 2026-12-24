import type { Category } from '../types/finance';

export const DEFAULT_CATEGORY_ICON = '📌';

const EXPENSE_ICONS = [
  '🍜', '🍽️', '🍔', '🍕', '🥗', '🍞', '🛒', '☕', '🍰', '🍺', '🚬',
  '🏠', '🔑', '💡', '💧', '🔥', '📱', '🌐', '🛋️', '🧹', '🔧', '🪴',
  '🚕', '🚌', '🚇', '🚗', '⛽', '🅿️', '✈️', '🏨', '🧳', '🚲',
  '🛍️', '🧥', '👕', '👟', '👜', '💍', '🛁', '💇', '💄', '💊', '🏥', '🦷',
  '📺', '🎬', '🎮', '🎵', '📚', '🎨', '⚽', '🏋️', '🎉', '🎁',
  '💻', '🎓', '✏️', '📦', '🧾', '🏦', '💳', '🛡️', '⚖️',
  '👶', '🐱', '🐶', '❤️', '🤝', '⭐',
];
const INCOME_ICONS = ['💼', '💰', '💵', '📈', '🪙', '🏆'];

/** Icons to choose from, those that fit the type first. */
export const CATEGORY_ICONS: Record<Category['type'], string[]> = {
  expense: [DEFAULT_CATEGORY_ICON, ...EXPENSE_ICONS, ...INCOME_ICONS],
  income: [
    ...new Set([DEFAULT_CATEGORY_ICON, ...INCOME_ICONS, '💻', '🎁', '🎓', '🏦', '🏠', ...EXPENSE_ICONS]),
  ],
};

export const CATEGORY_COLORS = [
  '#e55952', '#e67e3b', '#f2d024', '#9cc83b', '#58b85c', '#3cc4b2', '#3c96e0', '#5b6ee1', '#9b6ef3', '#e06bb5',
];
