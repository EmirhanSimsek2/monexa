import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { FREQUENCY_LABELS } from '../i18n/dataLabels';
import { useT } from '../i18n/translations';
import type { RepeatFrequency, RepeatRule } from '../types/finance';
import { resumeRepeatRule } from '../utils/accounting';
import { toAmountText, toDateOnly } from '../utils/format';
import { readAmount } from '../utils/importExport';
import { isValidDate } from '../utils/repair';
import { Dialog } from './Dialog';

/** Changes the amount and the dates of a repeat rule. Entries it has added already stay as they are. */
export const RepeatRuleDialog: React.FC<{ rule: RepeatRule; onClose: () => void }> = ({ rule, onClose }) => {
  const { data, updateRepeatRule } = useFinance();
  const t = useT(data.settings.language);
  const today = toDateOnly(new Date());
  const [amountText, setAmountText] = useState(toAmountText(rule.template.amount));
  const [frequency, setFrequency] = useState<RepeatFrequency>(rule.frequency);
  // A paused rule can be behind; it would go on from this day
  const [nextDate, setNextDate] = useState(() => resumeRepeatRule(rule).nextDate);
  const [endDate, setEndDate] = useState(rule.endDate ?? '');

  const amount = readAmount(amountText) ?? 0;
  const isNextDateOk = isValidDate(nextDate) && nextDate >= today;
  const isEndDateOk = !endDate || (isValidDate(endDate) && endDate >= nextDate);
  const canSave = amount > 0 && isNextDateOk && isEndDateOk;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    updateRepeatRule(rule.id, { amount, frequency, nextDate, endDate: endDate || null });
    onClose();
  };

  const inputClass = 'w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none';
  return (
    <Dialog
      label={`${t('edit')} — ${t('repeat')}`}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border max-h-[85dvh] overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold truncate">
          {t('repeat')} — {rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}
        </h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
      <form onSubmit={save} className="space-y-2.5 text-sm">
        <label className="block">
          <span className="text-xs text-muted">
            {t('amount')} ({rule.template.currency})
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-invalid={amount <= 0}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="text-xs text-muted">{t('repeatFreq')}</span>
          <select
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as RepeatFrequency)}
            className={inputClass}
          >
            {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-xs text-muted">{t('nextDate')}</span>
          <input
            type="date"
            required
            min={today}
            aria-invalid={!isNextDateOk}
            value={nextDate}
            onChange={(e) => setNextDate(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="text-xs text-muted">{t('repeatEndDate')}</span>
          <input
            type="date"
            min={nextDate}
            aria-invalid={!isEndDateOk}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className={inputClass}
          />
        </label>
        <button
          type="submit"
          disabled={!canSave}
          className="w-full py-2.5 rounded-xl bg-expense-fill text-white font-semibold cursor-pointer disabled:opacity-50"
        >
          {t('save')}
        </button>
      </form>
    </Dialog>
  );
};
