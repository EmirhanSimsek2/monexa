import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Goal } from '../types/finance';
import { uid } from '../utils/format';
import { readAmount } from '../utils/importExport';
import { Dialog } from './Dialog';

const toText = (amount: number | undefined) => (amount ? String(amount).replace('.', ',') : '');

/** Adds a goal, or edits the given one. */
export const GoalDialog: React.FC<{ goal: Goal | null; onClose: () => void }> = ({ goal, onClose }) => {
  const { data, upsertGoal, deleteGoal } = useFinance();
  const t = useT(data.settings.language);
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(() => toText(goal?.targetAmount));
  const [saved, setSaved] = useState(() => toText(goal?.savedAmount));
  const [date, setDate] = useState(goal?.targetDate ?? '');
  const [accountId, setAccountId] = useState(goal?.accountId ?? '');
  const targetAmount = readAmount(target) ?? 0;
  const isSavedReadable = Boolean(accountId) || !saved.trim() || readAmount(saved) !== null;
  const canSave = Boolean(name.trim()) && targetAmount > 0 && isSavedReadable;
  const { mainCurrency } = data.settings;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    upsertGoal({
      id: goal?.id ?? uid(),
      name: name.trim(),
      targetAmount,
      savedAmount: Math.max(0, readAmount(saved) ?? 0),
      targetDate: date || null,
      accountId: accountId || null,
      sortOrder: goal?.sortOrder ?? data.goals.length,
    });
    onClose();
  };

  const inputClass = 'w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none';
  return (
    <Dialog
      label={t(goal ? 'goalEdit' : 'goalNew')}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border max-h-[85dvh] overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t(goal ? 'goalEdit' : 'goalNew')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
      <form onSubmit={save} className="space-y-2.5 text-sm">
        <label className="block">
          <span className="text-xs text-muted">{t('name')}</span>
          <input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>
        <label className="block">
          <span className="text-xs text-muted">
            {t('goalTarget')} ({mainCurrency})
          </span>
          <input type="text" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} className={inputClass} />
        </label>
        <label className="block">
          <span className="text-xs text-muted">{t('goalDate')}</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </label>
        <label className="block">
          <span className="text-xs text-muted">{t('goalAccount')}</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
            <option value="">{t('goalManual')}</option>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {accountId ? (
          <p className="text-xs text-muted">{t('goalAccountInfo')}</p>
        ) : (
          <label className="block">
            <span className="text-xs text-muted">
              {t('goalSaved')} ({mainCurrency})
            </span>
            <input
              type="text"
              inputMode="decimal"
              aria-invalid={!isSavedReadable}
              value={saved}
              onChange={(e) => setSaved(e.target.value)}
              className={inputClass}
            />
          </label>
        )}
        <div className="flex gap-2 pt-1">
          {goal && (
            <button
              type="button"
              aria-label={t('delete')}
              onClick={() => {
                if (!window.confirm(t('goalDelete'))) return;
                deleteGoal(goal.id);
                onClose();
              }}
              className="px-4 rounded-xl elevated-bg text-expense cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="submit"
            disabled={!canSave}
            className="flex-1 py-2.5 rounded-xl bg-expense-fill text-white font-semibold cursor-pointer disabled:opacity-50"
          >
            {t('save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
};
