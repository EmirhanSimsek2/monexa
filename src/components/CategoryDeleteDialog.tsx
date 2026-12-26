import React, { useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Category } from '../types/finance';
import { countCategoryUses, getMoveTargets } from '../utils/categories';
import { Dialog } from './Dialog';

interface CategoryDeleteDialogProps {
  category: Category;
  onClose: () => void;
  /** Called with the category that took over the entries, or null. */
  onDeleted?: (targetId: string | null) => void;
}

/** Shows what uses the category and asks where its entries go before deleting it. */
export const CategoryDeleteDialog: React.FC<CategoryDeleteDialogProps> = ({ category, onClose, onDeleted }) => {
  const { data, deleteCategory } = useFinance();
  const t = useT(data.settings.language);
  const [targetId, setTargetId] = useState('');

  const uses = countCategoryUses(data, category.id);
  const isUsed = uses.transactions + uses.rules + uses.bookmarks > 0;
  const hasSubs = data.categories.some((c) => c.parentId === category.id);
  const targets = getMoveTargets(data, category.id);

  return (
    <Dialog
      label={`${t('delete')}: ${category.name}`}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border"
    >
      <h3 className="text-sm font-semibold">
        {t('delete')}: {category.icon} {category.name}
      </h3>
      <p className="text-sm text-secondary">
        {t('categoryUses')
          .replace('{tx}', String(uses.transactions))
          .replace('{rules}', String(uses.rules))
          .replace('{bookmarks}', String(uses.bookmarks))}
        {hasSubs && ` ${t('categorySubsDeleted')}`}
      </p>
      {isUsed && (
        <label className="block text-xs text-muted">
          {t('categoryMoveTo')}
          <select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className="w-full mt-1 px-3 py-2 rounded-xl input-bg text-sm text-primary outline-none"
          >
            <option value="">{t(category.parentId ? 'categoryKeepParent' : 'categoryLeaveEmpty')}</option>
            {targets
              .filter((c) => !c.parentId)
              .flatMap((parent) => [parent, ...targets.filter((c) => c.parentId === parent.id)])
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentId ? '↳ ' : ''}
                  {c.icon} {c.name}
                </option>
              ))}
          </select>
        </label>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 py-2.5 rounded-xl elevated-bg text-sm cursor-pointer"
        >
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={() => {
            deleteCategory(category.id, targetId || null);
            onDeleted?.(targetId || null);
            onClose();
          }}
          className="flex-1 py-2.5 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer"
        >
          {t('delete')}
        </button>
      </div>
    </Dialog>
  );
};
