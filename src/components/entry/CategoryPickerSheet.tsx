import React, { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import type { Category } from '../../types/finance';
import { CategoryDialog } from '../CategoryDialog';
import { Dialog } from '../Dialog';

interface CategoryPickerSheetProps {
  type: 'income' | 'expense';
  /** The main categories of this type. */
  categories: Category[];
  /** The main category that is chosen now; its subcategories are shown. */
  categoryId: string;
  onChoose: (category: Category) => void;
  onDeleted: (deleted: Category, targetId: string | null) => void;
  onClose: () => void;
}

/** Chooses the category of an entry; categories can be added, edited and deleted here too. */
export const CategoryPickerSheet: React.FC<CategoryPickerSheetProps> = ({
  type,
  categories,
  categoryId,
  onChoose,
  onDeleted,
  onClose,
}) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  // A tap then opens the category for editing instead of choosing it
  const [isEditing, setIsEditing] = useState(false);
  const [dialog, setDialog] = useState<{ category?: Category } | null>(null);
  return (
    <>
      <Dialog
        label={t('category')}
        onClose={onClose}
        overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
        className="w-full max-h-[75%] surface-bg rounded-t-2xl pb-[env(safe-area-inset-bottom)] flex flex-col border-t subtle-border"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b subtle-border">
          <span className="text-sm font-semibold">{t('category')}</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsEditing(!isEditing)}
              className="px-2 py-1 text-sm text-income cursor-pointer"
            >
              {t(isEditing ? 'done' : 'edit')}
            </button>
            <button
              type="button"
              aria-label={t('close')}
              onClick={onClose}
              className="p-1 text-secondary cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto p-3 grid grid-cols-3 gap-2">
          {categories.map((cat) => {
            const subs = data.categories.filter((c) => c.parentId === cat.id);
            const isSel = categoryId === cat.id;
            return (
              <div key={cat.id} className="col-span-1 space-y-1">
                <button
                  type="button"
                  aria-label={isEditing ? `${t('edit')}: ${cat.name}` : undefined}
                  onClick={() => {
                    if (isEditing) {
                      setDialog({ category: cat });
                      return;
                    }
                    onChoose(cat);
                    if (subs.length === 0) onClose();
                  }}
                  className={`relative w-full p-2.5 rounded-xl border text-center flex flex-col items-center gap-1 cursor-pointer transition ${
                    isSel && !isEditing
                      ? 'border-expense bg-expense/10'
                      : 'border-line-strong elevated-bg hover:bg-tint'
                  }`}
                >
                  {isEditing && <Pencil className="absolute top-2 right-2 w-3.5 h-3.5 text-muted" />}
                  <span className="text-xl">{cat.icon}</span>
                  <span className="text-xs font-medium truncate w-full">{cat.name}</span>
                </button>
                {(isSel || isEditing) && subs.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {subs.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        aria-label={isEditing ? `${t('edit')}: ${sub.name}` : undefined}
                        onClick={() => {
                          if (isEditing) {
                            setDialog({ category: sub });
                            return;
                          }
                          onChoose(sub);
                          onClose();
                        }}
                        className="px-2 py-1 rounded bg-tint-strong text-[11px] text-primary flex items-center gap-1 cursor-pointer"
                      >
                        {sub.name}
                        {isEditing && <Pencil className="w-3 h-3 text-muted" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => setDialog({})}
            className="self-start w-full p-2.5 rounded-xl border border-dashed border-line-strong text-secondary text-center flex flex-col items-center gap-1 cursor-pointer transition hover:bg-tint"
          >
            <span className="h-7 flex items-center">
              <Plus className="w-5 h-5" />
            </span>
            <span className="text-xs font-medium truncate w-full">{t('newCategory')}</span>
          </button>
        </div>
      </Dialog>

      {/* New category or the edited one, above the picker */}
      {dialog && (
        <CategoryDialog
          type={type}
          category={dialog.category}
          onClose={() => setDialog(null)}
          onSaved={(cat) => {
            if (dialog.category) return;
            onChoose(cat);
            onClose();
          }}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
};
