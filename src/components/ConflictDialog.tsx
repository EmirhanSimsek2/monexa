import React, { useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { FIELD_LABELS, TABLE_LABELS } from '../i18n/dataLabels';
import { localName, type NameKind } from '../i18n/defaultNames';
import { useT } from '../i18n/translations';
import type { SyncConflict } from '../utils/sync';
import { Dialog } from './Dialog';

type Side = 'local' | 'cloud';
type Row = Record<string, unknown>;

const NAME_KINDS: Partial<Record<SyncConflict['table'], NameKind>> = {
  accountGroups: 'accountGroup',
  accounts: 'account',
  categories: 'category',
  tags: 'tag',
};

const isSame = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** A repeat rule keeps its entry in `template`; its fields are shown like those of a transaction. */
const flat = (row: object | null): Row | null => row && { ...(row as { template?: object }).template, ...row };

/** Asks which version stays for every record that was changed on this device and in the cloud. */
export const ConflictDialog: React.FC<{ onLater: () => void }> = ({ onLater }) => {
  const { data, conflicts, resolveConflicts } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const [choices, setChoices] = useState<Record<string, Side>>({});

  const format = (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'boolean') return t(value ? 'passcodeOn' : 'passcodeOff');
    if (Array.isArray(value)) return value.map((tag) => localName('tag', String(tag), lang)).join(', ') || '—';
    if (field === 'theme') return t(value === 'light' ? 'themeLight' : 'themeDark');
    if (/accountId$/i.test(field)) return data.accounts.find((a) => a.id === value)?.name ?? '?';
    if (/categoryId$/i.test(field)) return data.categories.find((c) => c.id === value)?.name ?? '?';
    if (field === 'date') return new Date(String(value)).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
    if (typeof value === 'number') return value.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
    return String(value);
  };

  /** What tells the record apart: the name, or the date and the amount of an entry. */
  const describe = (row: Row): string =>
    (row.name ? [row.name] : [row.date && format('date', row.date), row.note, row.amount !== undefined && format('amount', row.amount)])
      .filter(Boolean)
      .join(' · ');

  const setAll = (side: Side) => setChoices(Object.fromEntries(conflicts.map((c) => [c.key, side])));
  const isComplete = conflicts.every((c) => choices[c.key]);
  const apply = () => resolveConflicts(new Set(conflicts.filter((c) => choices[c.key] === 'cloud').map((c) => c.key)));

  return (
    <Dialog
      label={t('conflictTitle')}
      onClose={onLater}
      overlayClassName="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4"
      className="w-full max-w-md max-h-[85dvh] surface-bg rounded-2xl p-4 space-y-3 border subtle-border flex flex-col"
    >
      <h2 className="text-base font-bold">{t('conflictTitle')}</h2>
      <p className="text-xs text-secondary">{t('conflictInfo')}</p>
      {conflicts.length > 1 && (
        <div className="flex gap-4 text-xs text-[#4a90e2]">
          <button type="button" onClick={() => setAll('local')} className="hover:underline cursor-pointer">
            {t('conflictAllLocal')}
          </button>
          <button type="button" onClick={() => setAll('cloud')} className="hover:underline cursor-pointer">
            {t('conflictAllCloud')}
          </button>
        </div>
      )}

      <ul className="flex-1 min-h-0 overflow-y-auto space-y-3">
        {conflicts.map((conflict) => {
          const kind = NAME_KINDS[conflict.table];
          const [local, cloud] = [conflict.local, conflict.cloud].map((side) => {
            const row = flat(side);
            return row && kind ? { ...row, name: localName(kind, String(row.name), lang) } : row;
          });
          const shown = Object.keys(FIELD_LABELS).filter((f) => local && cloud && !isSame(local[f], cloud[f]));
          const isPartlyShown =
            local && cloud && Object.keys({ ...local, ...cloud }).some(
              (f) => f !== 'template' && !(f in FIELD_LABELS) && !isSame(local[f], cloud[f])
            );
          const title = `${t(TABLE_LABELS[conflict.table])}: ${describe(local ?? cloud ?? {})}`.replace(/: $/, '');
          return (
            <li key={conflict.key}>
              <fieldset className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
                <legend className="sr-only">{title}</legend>
                <div className="text-sm font-medium break-words">{title}</div>
                <div className="grid grid-cols-2 gap-2">
                  {(['local', 'cloud'] as const).map((side) => {
                    const row = side === 'local' ? local : cloud;
                    const checked = choices[conflict.key] === side;
                    return (
                      <label
                        key={side}
                        className={`p-2.5 rounded-lg border text-xs cursor-pointer min-w-0 break-words has-[:focus-visible]:outline-2 ${
                          checked ? 'border-[#ef5350] bg-[#ef5350]/10' : 'subtle-border'
                        }`}
                      >
                        <input
                          type="radio"
                          name={conflict.key}
                          checked={checked}
                          onChange={() => setChoices((prev) => ({ ...prev, [conflict.key]: side }))}
                          className="sr-only"
                        />
                        <span className="block font-semibold mb-1">
                          {t(side === 'local' ? 'conflictLocal' : 'conflictCloud')}
                        </span>
                        {!row && <span className="block text-[#ef5350]">{t('conflictDeleted')}</span>}
                        {row && !(side === 'local' ? cloud : local) && (
                          <span className="block text-secondary">{t('conflictChanged')}</span>
                        )}
                        {row &&
                          shown.map((field) => (
                            <span key={field} className="block text-secondary">
                              {t(FIELD_LABELS[field])}: {format(field, row[field])}
                            </span>
                          ))}
                        {row && isPartlyShown && <span className="block text-muted">{t('conflictOther')}</span>}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onLater}
          className="flex-1 py-2.5 rounded-xl elevated-bg border subtle-border text-sm font-medium cursor-pointer"
        >
          {t('conflictLater')}
        </button>
        <button
          type="button"
          disabled={!isComplete}
          onClick={apply}
          className="flex-1 py-2.5 rounded-xl bg-[#ef5350] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
        >
          {t('save')}
        </button>
      </div>
    </Dialog>
  );
};
