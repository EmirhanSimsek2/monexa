import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Account } from '../types/finance';
import { computeMainValues } from '../utils/accounting';
import { getBalanceOn, withRealBalance } from '../utils/balances';
import { formatMoney, round2, toDateOnly, toDayKey } from '../utils/format';
import { readAmount } from '../utils/importExport';
import { Dialog } from './Dialog';

/** Makes the balance of today equal to the one the bank shows. For a card the owner types the debt, as a positive number. */
export const EqualizeDialog: React.FC<{ account: Account; onClose: () => void }> = ({ account, onClose }) => {
  const { data, upsertAccount, addTransaction } = useFinance();
  const t = useT(data.settings.language);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'opening' | 'entry'>('opening');

  const isCard = data.accountGroups.find((g) => g.id === account.groupId)?.groupType === 'card';
  const today = toDateOnly(new Date());
  const current = getBalanceOn(account, data.transactions, data.settings, today);
  const typed = readAmount(text);
  const real = typed === null ? null : isCard ? round2(-typed) : typed;
  const difference = real === null ? 0 : round2(real - current);
  const laterCount = data.transactions.filter(
    (tx) => (tx.accountId === account.id || tx.toAccountId === account.id) && toDayKey(tx.date) > today
  ).length;
  const money = (value: number) => formatMoney(value, account.currency, data.settings.subCurrencies);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (real === null || !difference) return;
    if (mode === 'opening') {
      upsertAccount(withRealBalance(account, data.transactions, data.settings, today, real));
    } else {
      const amount = Math.abs(difference);
      addTransaction({
        type: difference > 0 ? 'income' : 'expense',
        date: `${today}T12:00:00.000Z`,
        amount,
        currency: account.currency,
        ...computeMainValues({ amount, currency: account.currency, fee: 0 }, data.settings),
        accountId: account.id,
        toAccountId: null,
        categoryId: null,
        subcategoryId: null,
        note: t('equalizeNote'),
        description: '',
        tags: [],
        isImportant: false,
      });
    }
    onClose();
  };

  return (
    <Dialog
      label={`${t('equalize')} — ${account.name}`}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border max-h-[85dvh] overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold truncate">
          {t('equalize')} — {account.name}
        </h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
      <form onSubmit={save} className="space-y-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted">{t(isCard ? 'equalizeDebtNow' : 'equalizeNow')}</span>
          <span className="font-semibold">{money(isCard ? -current : current)}</span>
        </div>
        <label className="block">
          <span className="text-xs text-muted">
            {t(isCard ? 'equalizeRealDebt' : 'equalizeReal')} ({account.currency})
          </span>
          <input
            type="text"
            inputMode={isCard ? 'decimal' : 'text'}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="0,00"
            className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
          />
        </label>
        {isCard && <p className="text-xs text-muted">{t('equalizeDebtInfo')}</p>}
        {laterCount > 0 && <p className="text-xs text-muted">{t('equalizeLater').replace('{n}', String(laterCount))}</p>}
        {difference !== 0 && (
          <div className="flex justify-between">
            <span className="text-muted">{t('equalizeDifference')}</span>
            <span className={`font-semibold ${difference > 0 ? 'text-income' : 'text-expense'}`}>
              {difference > 0 ? '+' : ''}
              {money(difference)}
            </span>
          </div>
        )}
        <fieldset className="space-y-2">
          <legend className="sr-only">{t('equalizeHow')}</legend>
          {(['opening', 'entry'] as const).map((value) => (
            <label key={value} className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                name="equalize-mode"
                checked={mode === value}
                onChange={() => setMode(value)}
                className="mt-0.5 accent-expense"
              />
              <span>
                {t(value === 'opening' ? 'equalizeOpening' : 'equalizeEntry')}
                <span className="block text-xs text-muted">
                  {t(value === 'opening' ? 'equalizeOpeningInfo' : 'equalizeEntryInfo')}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <button
          type="submit"
          disabled={!difference}
          className="w-full py-2.5 rounded-xl bg-expense-fill text-white font-semibold cursor-pointer disabled:opacity-50"
        >
          {t('equalize')}
        </button>
      </form>
    </Dialog>
  );
};
