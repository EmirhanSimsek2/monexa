import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { CATEGORY_COLORS, CATEGORY_ICONS, DEFAULT_CATEGORY_ICON } from '../data/categoryStyles';
import { useT } from '../i18n/translations';
import type { Category } from '../types/finance';
import { hasCategoryNamed, leastUsedColor } from '../utils/categories';
import { lastCharacter, uid } from '../utils/format';
import { CategoryDeleteDialog } from './CategoryDeleteDialog';
import { Dialog } from './Dialog';

interface CategoryDialogProps {
  type: Category['type'];
  /** The category to edit; without it a new one is added. */
  category?: Category;
  onClose: () => void;
  onSaved?: (category: Category) => void;
  onDeleted?: (category: Category, targetId: string | null) => void;
}

/**
 * Adds a main category or a subcategory of this type, or edits one. An existing category stays where it is: entries
 * keep their main category beside the subcategory, so moving one would leave them behind.
 */
export const CategoryDialog: React.FC<CategoryDialogProps> = ({ type, category, onClose, onSaved, onDeleted }) => {
  const { data, upsertCategory } = useFinance();
  const t = useT(data.settings.language);
  const [name, setName] = useState(category?.name ?? '');
  const [icon, setIcon] = useState(category?.icon || DEFAULT_CATEGORY_ICON);
  const [ownColor, setOwnColor] = useState(
    () => category?.color.toLowerCase() ?? leastUsedColor(data.categories, type, CATEGORY_COLORS)
  );
  const [parentId, setParentId] = useState(category?.parentId ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const icons = CATEGORY_ICONS[type];
  // The colour it has now stays available when it is not one of the ready ones
  const [colors] = useState(() => (CATEGORY_COLORS.includes(ownColor) ? CATEGORY_COLORS : [ownColor, ...CATEGORY_COLORS]));
  const parents = data.categories.filter((c) => c.type === type && !c.parentId);
  const parent = parents.find((c) => c.id === parentId);
  // The charts show main categories, so a subcategory needs no colour of its own
  const color = parent?.color ?? ownColor;
  const isTaken =
    name.trim() !== category?.name && hasCategoryNamed(data.categories, type, parent?.id ?? null, name, category?.id);
  const title = t(category ? 'editCategory' : 'newCategory');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || isTaken) return;
    const saved: Category = {
      id: category?.id ?? uid(),
      type,
      name: name.trim(),
      icon,
      color,
      parentId: parent?.id ?? null,
      sortOrder: category?.sortOrder ?? Math.max(-1, ...data.categories.map((c) => c.sortOrder)) + 1,
    };
    upsertCategory(saved);
    onSaved?.(saved);
    onClose();
  };

  return (
    <Dialog
      label={title}
      onClose={onClose}
      overlayClassName="safe-top fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
      className="w-full max-w-md max-h-full overflow-y-auto surface-bg rounded-t-2xl sm:rounded-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] border subtle-border"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">{title}</span>
          <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="w-12 h-12 shrink-0 rounded-2xl border-2 flex items-center justify-center text-2xl"
            style={{ borderColor: color, backgroundColor: `${color}33` }}
          >
            {icon}
          </span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('categoryName')}
            aria-label={t('categoryName')}
            className="flex-1 min-w-0 h-12 px-3 rounded-xl input-bg text-sm outline-none"
          />
        </div>
        {isTaken && (
          <p role="alert" className="text-xs text-[#ef5350]">
            {t('categoryExists')}
          </p>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">{t('icon')}</span>
            <input
              type="text"
              value={icons.includes(icon) ? '' : icon}
              onChange={(e) => {
                const typed = lastCharacter(e.target.value);
                if (typed) setIcon(typed);
              }}
              placeholder={t('otherEmoji')}
              aria-label={t('otherEmoji')}
              className="w-32 px-2 py-1 rounded-lg input-bg text-xs text-center outline-none"
            />
          </div>
          <div
            role="group"
            aria-label={t('icon')}
            className="grid grid-cols-7 gap-1 max-h-42 overflow-y-auto overscroll-contain"
          >
            {icons.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-pressed={emoji === icon}
                onClick={() => setIcon(emoji)}
                className={`h-11 rounded-xl border text-2xl flex items-center justify-center cursor-pointer ${
                  emoji === icon ? 'border-[#ef5350] bg-[#ef5350]/15' : 'border-transparent hover:bg-tint'
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        {!parent && (
          <div className="space-y-1.5">
            <span className="text-xs text-muted">{t('color')}</span>
            <div role="group" aria-label={t('color')} className="grid grid-flow-col auto-cols-fr">
              {colors.map((option, i) => (
                <button
                  key={option}
                  type="button"
                  aria-label={`${t('color')} ${i + 1}`}
                  aria-pressed={option === ownColor}
                  onClick={() => setOwnColor(option)}
                  className="h-10 flex items-center justify-center rounded-full cursor-pointer"
                >
                  <span
                    className={`w-7 h-7 rounded-full border-2 ${option === ownColor ? 'border-current' : 'border-transparent'}`}
                    style={{ backgroundColor: option }}
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        {!category && (
          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            aria-label={t('topLevelCategory')}
            className="w-full px-3 py-2.5 rounded-xl input-bg text-sm outline-none"
          >
            <option value="">{t('topLevelCategory')}</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                ↳ {t('subcategoryOf').replace('{name}', () => p.name)}
              </option>
            ))}
          </select>
        )}

        <div className="flex gap-2">
          {category && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-4 py-3 rounded-xl elevated-bg text-sm font-medium text-[#ef5350] flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" /> {t('delete')}
            </button>
          )}
          <button
            type="submit"
            disabled={!name.trim() || isTaken}
            className="flex-1 py-3 rounded-xl bg-[#ef5350] text-white text-sm font-semibold cursor-pointer disabled:opacity-40"
          >
            {t(category ? 'save' : 'add')}
          </button>
        </div>
      </form>
      {category && confirmDelete && (
        <CategoryDeleteDialog
          category={category}
          onClose={() => setConfirmDelete(false)}
          onDeleted={(targetId) => {
            onDeleted?.(category, targetId);
            onClose();
          }}
        />
      )}
    </Dialog>
  );
};
