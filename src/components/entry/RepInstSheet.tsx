import React from 'react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import type { RepeatFrequency } from '../../types/finance';
import { formatMoney } from '../../utils/format';
import { Dialog } from '../Dialog';

export type RepInstMode = 'none' | 'installment' | 'repeat';

interface RepInstSheetProps {
  /** Of the whole purchase, in `currency`. */
  amount: number;
  currency: string;
  /** As typed; `typedMonths` is null while it is no number, `installmentMonths` is what would be saved. */
  installmentText: string;
  typedMonths: number | null;
  installmentMonths: number;
  repeatFreq: RepeatFrequency;
  onInstallmentText: (text: string) => void;
  onRepeatFreq: (freq: RepeatFrequency) => void;
  onChoose: (mode: RepInstMode) => void;
  onClose: () => void;
}

/** Splits a new entry into installments, or repeats it. */
export const RepInstSheet: React.FC<RepInstSheetProps> = ({
  amount,
  currency,
  installmentText,
  typedMonths,
  installmentMonths,
  repeatFreq,
  onInstallmentText,
  onRepeatFreq,
  onChoose,
  onClose,
}) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  return (
    <Dialog
      label={t('repInst')}
      onClose={onClose}
      overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
      className="w-full max-h-full overflow-y-auto surface-bg rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 border-t subtle-border"
    >
      <div className="text-sm font-semibold text-center pb-1 border-b subtle-border">
        {t('repInst')}
      </div>

      <div className="space-y-2">
        <div className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t('installment')}</span>
            <button
              type="button"
              onClick={() => {
                onChoose('installment');
                onClose();
              }}
              className="text-xs px-3 py-1 rounded-lg bg-expense-fill text-white cursor-pointer"
            >
              {t('ok')}
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {[2, 3, 4, 6, 9, 12].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onInstallmentText(String(m))}
                className={`px-3 py-1 rounded-lg text-xs border cursor-pointer ${
                  typedMonths === m
                    ? 'border-expense text-expense bg-expense/10'
                    : 'border-line-strong text-secondary'
                }`}
              >
                {m} {t('months')}
              </button>
            ))}
            <input
              type="number"
              min={2}
              max={60}
              aria-label={t('installmentCount')}
              value={installmentText}
              onChange={(e) => onInstallmentText(e.target.value)}
              onBlur={() => onInstallmentText(String(installmentMonths))}
              className="w-16 px-2 py-1 rounded-lg input-bg text-xs text-center outline-none"
            />
          </div>
          {amount > 0 && typedMonths !== null && (
            <div className="text-xs text-muted">
              ≈ {formatMoney(amount / typedMonths, currency, data.settings.subCurrencies)} / {t('perMonth')}
            </div>
          )}
        </div>

        <div className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t('repeat')}</span>
            <button
              type="button"
              onClick={() => {
                onChoose('repeat');
                onClose();
              }}
              className="text-xs px-3 py-1 rounded-lg bg-income-fill text-white cursor-pointer"
            >
              {t('ok')}
            </button>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['daily', t('freqDaily')],
                ['weekly', t('freqWeekly')],
                ['biweekly', t('freqBiweekly')],
                ['monthly', t('freqMonthly')],
                ['yearly', t('freqYearly')],
              ] as const
            ).map(([freq, lbl]) => (
              <button
                key={freq}
                type="button"
                onClick={() => onRepeatFreq(freq)}
                className={`px-2.5 py-1 rounded-lg text-xs border cursor-pointer ${
                  repeatFreq === freq
                    ? 'border-income text-income bg-income/10'
                    : 'border-line-strong text-secondary'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            onChoose('none');
            onClose();
          }}
          className="py-2.5 rounded-xl elevated-bg text-sm text-secondary cursor-pointer"
        >
          {t('none')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="py-2.5 rounded-xl elevated-bg text-sm font-medium cursor-pointer"
        >
          {t('cancel')}
        </button>
      </div>
    </Dialog>
  );
};
