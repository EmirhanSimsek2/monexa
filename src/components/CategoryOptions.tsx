import React from 'react';
import type { Category } from '../types/finance';

/** The categories of a type as options, each main category followed by its subcategories. */
export const CategoryOptions: React.FC<{ categories: Category[]; type: Category['type'] }> = ({ categories, type }) =>
  categories
    .filter((c) => c.type === type && !c.parentId)
    .flatMap((main) => [main, ...categories.filter((c) => c.parentId === main.id)])
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.parentId ? '\u00a0\u00a0\u00a0› ' : `${c.icon} `}
        {c.name}
      </option>
    ));
