import React from 'react';
import { Tag, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import { Dialog } from '../Dialog';

interface TagSheetProps {
  tags: string[];
  onChange: (tags: string[]) => void;
  /** The new tag being typed; it stays when the sheet is closed and opened again. */
  draft: string;
  onDraftChange: (text: string) => void;
  onClose: () => void;
}

/** Chooses the tags of an entry, or adds a new one. */
export const TagSheet: React.FC<TagSheetProps> = ({ tags, onChange, draft, onDraftChange, onClose }) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  return (
    <Dialog
      label={t('tags')}
      onClose={onClose}
      overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
      className="w-full max-h-full overflow-y-auto surface-bg rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 border-t subtle-border"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold flex items-center gap-1.5">
          <Tag className="w-4 h-4" /> {t('tags')}
        </span>
        <button
          type="button"
          aria-label={t('close')}
          onClick={onClose}
          className="p-1 text-secondary cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      <div className="flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={t('newTag')}
          className="flex-1 px-3 py-2 rounded-xl input-bg text-sm outline-none"
        />
        <button
          type="button"
          onClick={() => {
            const clean = draft.trim();
            if (clean && !tags.includes(clean)) onChange([...tags, clean]);
            onDraftChange('');
          }}
          className="px-4 py-2 rounded-xl bg-income-fill text-white text-sm font-medium cursor-pointer"
        >
          {t('add')}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {data.tags.map((tg) => {
          const active = tags.includes(tg.name);
          return (
            <button
              key={tg.id}
              type="button"
              onClick={() =>
                onChange(
                  active ? tags.filter((x) => x !== tg.name) : [...tags, tg.name]
                )
              }
              className={`px-3 py-1.5 rounded-full text-xs border cursor-pointer ${
                active
                  ? 'border-income bg-income/20 text-income'
                  : 'border-line-strong text-secondary'
              }`}
            >
              #{tg.name}
            </button>
          );
        })}
      </div>
    </Dialog>
  );
};
