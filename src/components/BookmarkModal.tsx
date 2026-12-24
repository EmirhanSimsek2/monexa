import React, { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Bookmark } from '../types/finance';
import { clickable } from '../utils/a11y';
import { formatMoney } from '../utils/format';
import { Dialog } from './Dialog';

interface BookmarkModalProps {
  onClose: () => void;
  onSelectBookmark: (bm: Bookmark) => void;
  onCreateNew?: () => void;
}

export const BookmarkModal: React.FC<BookmarkModalProps> = ({
  onClose,
  onSelectBookmark,
  onCreateNew,
}) => {
  const { data, deleteBookmark } = useFinance();
  const t = useT(data.settings.language);
  const [editMode, setEditMode] = useState(false);

  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);
  const accMap = useMemo(() => new Map(data.accounts.map((a) => [a.id, a])), [data.accounts]);

  const expBookmarks = data.bookmarks.filter((b) => b.type === 'expense');
  const incBookmarks = data.bookmarks.filter((b) => b.type === 'income');
  const trfBookmarks = data.bookmarks.filter((b) => b.type === 'transfer');

  const renderSection = (title: string, items: Bookmark[], colorClass: string) => {
    if (items.length === 0) return null;
    return (
      <div>
        <div className="px-4 py-1.5 text-xs font-medium text-muted bg-strip border-b subtle-border">
          {title}
        </div>
        <div className="divide-y divide-line">
          {items.map((bm) => {
            const cat = bm.categoryId ? catMap.get(bm.categoryId) : undefined;
            const acc = bm.accountId ? accMap.get(bm.accountId) : undefined;
            const toAcc = bm.toAccountId ? accMap.get(bm.toAccountId) : undefined;
            return (
              <div key={bm.id} className="flex items-center hover:bg-tint transition">
                <div
                  {...(editMode ? {} : clickable(() => onSelectBookmark(bm)))}
                  className={`flex-1 min-w-0 flex items-center justify-between py-3 pl-4 ${
                    editMode ? 'pr-3' : 'pr-4 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-24 shrink-0 flex items-center gap-1.5 text-xs text-secondary truncate">
                      <span>{cat?.icon ?? '🔁'}</span>
                      <span className="truncate">{cat?.name ?? t('transfer')}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-primary truncate">
                        {bm.note || cat?.name || t('bookmark')}
                      </div>
                      <div className="text-xs text-muted truncate">
                        {acc?.name ?? ''}
                        {toAcc ? ` → ${toAcc.name}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className={`shrink-0 text-sm font-medium ${colorClass}`}>
                    {formatMoney(bm.amount, bm.currency, data.settings.subCurrencies)}
                  </span>
                </div>
                {editMode && (
                  <button
                    type="button"
                    aria-label={`${t('delete')}: ${bm.note || cat?.name || t('bookmark')}`}
                    onClick={() => deleteBookmark(bm.id)}
                    className="shrink-0 mr-4 p-1.5 text-[#ef5350] hover:bg-tint-strong rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <Dialog
      label={t('bookmark')}
      onClose={onClose}
      overlayClassName="safe-top fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs"
      className="w-full h-full sm:h-[640px] sm:max-w-md sm:rounded-2xl app-bg border subtle-border pb-[env(safe-area-inset-bottom)] flex flex-col overflow-hidden shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3.5 surface-bg border-b subtle-border">
        <button
          type="button"
          aria-label={t('close')}
          onClick={onClose}
          className="p-1.5 text-secondary hover:text-primary rounded-lg cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
        <h2 className="text-base font-semibold">{t('bookmark')}</h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t('edit')}
            aria-pressed={editMode}
            onClick={() => setEditMode((v) => !v)}
            className="p-1.5 text-secondary hover:text-primary rounded-lg cursor-pointer"
          >
            {editMode ? <Check className="w-5 h-5 text-[#4a90e2]" /> : <Pencil className="w-4 h-4" />}
          </button>
          {onCreateNew && (
            <button
              type="button"
              aria-label={t('add')}
              onClick={onCreateNew}
              className="p-1.5 text-secondary hover:text-primary rounded-lg cursor-pointer"
            >
              <Plus className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {data.bookmarks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-muted text-sm px-6 text-center">
            <p>{t('noBookmarks')}</p>
          </div>
        ) : (
          <>
            {renderSection(t('expShort'), expBookmarks, 'text-[#ef5350]')}
            {renderSection(t('income'), incBookmarks, 'text-[#4a90e2]')}
            {renderSection(t('transfer'), trfBookmarks, 'text-primary')}
          </>
        )}
      </div>
    </Dialog>
  );
};
