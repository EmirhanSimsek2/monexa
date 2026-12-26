import React from 'react';
import { Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import { uid } from '../../utils/format';

/** Tags: add and delete. `draft` is the new one being typed; it stays when the screen is left. */
export const TagSettings: React.FC<{ draft: string; onDraftChange: (text: string) => void }> = ({ draft, onDraftChange }) => {
  const { data, upsertTag, deleteTag } = useFinance();
  const t = useT(data.settings.language);

  return (
    <div className="p-4 space-y-4">
      <div className="flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={t('tags')}
          className="flex-1 px-3 py-2 rounded-xl input-bg text-sm outline-none"
        />
        <button
          type="button"
          onClick={() => {
            if (!draft.trim()) return;
            upsertTag({ id: uid(), name: draft.trim(), color: '#4a90e2' });
            onDraftChange('');
          }}
          className="px-4 py-2 rounded-xl bg-income-fill text-white text-sm font-medium cursor-pointer"
        >
          {t('add')}
        </button>
      </div>
      <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border">
        {data.tags.map((tg) => (
          <div key={tg.id} className="flex items-center justify-between px-4 py-3 text-sm">
            <span>#{tg.name}</span>
            <button
              type="button"
              aria-label={`${t('delete')}: ${tg.name}`}
              onClick={() => {
                if (window.confirm(t('deleteConfirm').replace('{name}', () => `#${tg.name}`))) deleteTag(tg.id);
              }}
              className="text-muted hover:text-expense cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
