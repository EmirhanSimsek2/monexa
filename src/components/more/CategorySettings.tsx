import React, { useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import type { Category } from '../../types/finance';
import { CategoryDeleteDialog } from '../CategoryDeleteDialog';
import { CategoryDialog } from '../CategoryDialog';

/** The categories of one type: add, edit and delete. */
export const CategorySettings: React.FC<{ type: 'income' | 'expense' }> = ({ type }) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  const [addingCat, setAddingCat] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [deletingCat, setDeletingCat] = useState<Category | null>(null);
  const parents = data.categories.filter((c) => c.type === type && !c.parentId);
  return (
    <div className="p-4 space-y-4">
      <button
        type="button"
        onClick={() => setAddingCat(true)}
        className="w-full py-3 rounded-2xl border border-dashed border-line-strong text-sm font-medium text-secondary hover:bg-tint flex items-center justify-center gap-1.5 cursor-pointer"
      >
        <Plus className="w-4 h-4" /> {t('newCategory')}
      </button>

      <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border overflow-hidden">
        {parents.map((cat) => {
          const subs = data.categories.filter((c) => c.parentId === cat.id);
          return (
            <div key={cat.id}>
              <div className="flex items-center justify-between px-4 py-3">
                <button
                  type="button"
                  aria-label={`${t('edit')}: ${cat.name}`}
                  onClick={() => setEditingCat(cat)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <span>{cat.icon}</span>
                  <span className="text-sm font-medium truncate">{cat.name}</span>
                  <Pencil className="w-3.5 h-3.5 shrink-0 text-muted" />
                </button>
                <button
                  type="button"
                  aria-label={`${t('delete')}: ${cat.name}`}
                  onClick={() => setDeletingCat(cat)}
                  className="p-1.5 text-muted hover:text-expense cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              {subs.map((sub) => (
                <div
                  key={sub.id}
                  className="flex items-center justify-between pl-10 pr-4 py-2 bg-strip text-xs text-secondary"
                >
                  <button
                    type="button"
                    aria-label={`${t('edit')}: ${sub.name}`}
                    onClick={() => setEditingCat(sub)}
                    className="flex-1 min-w-0 flex items-center gap-2 py-1 text-left cursor-pointer"
                  >
                    <span className="truncate">↳ {sub.icon} {sub.name}</span>
                    <Pencil className="w-3 h-3 shrink-0 text-muted" />
                  </button>
                  <button
                    type="button"
                    aria-label={`${t('delete')}: ${sub.name}`}
                    onClick={() => setDeletingCat(sub)}
                    className="p-1 text-muted hover:text-expense cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {addingCat && <CategoryDialog type={type} onClose={() => setAddingCat(false)} />}
      {editingCat && <CategoryDialog type={type} category={editingCat} onClose={() => setEditingCat(null)} />}
      {deletingCat && <CategoryDeleteDialog category={deletingCat} onClose={() => setDeletingCat(null)} />}
    </div>
  );
};
