import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { suggestBudgets } from '../utils/budgets';
import { formatMoney, uid } from '../utils/format';
import { readAmount } from '../utils/importExport';
import { Dialog } from './Dialog';

/** Budgets from the usual month. Nothing is saved until the user has checked the amounts. */
export const BudgetSuggestDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data, upsertBudget } = useFinance();
  const t = useT(data.settings.language);
  const [rows, setRows] = useState(() =>
    suggestBudgets(data).map((s) => {
      const current = data.budgets.find((b) => (b.categoryId ?? null) === s.categoryId)?.amount;
      // A budget that was set on purpose is only replaced when the user ticks it
      return { ...s, current, text: String(s.amount), isChosen: current === undefined };
    })
  );
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const change = (index: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const chosen = rows.filter((row) => row.isChosen && (readAmount(row.text) ?? 0) > 0);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    for (const row of chosen) {
      upsertBudget({ id: uid(), categoryId: row.categoryId, period: 'monthly', amount: readAmount(row.text)! });
    }
    onClose();
  };

  return (
    <Dialog
      label={t('budgetSuggest')}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border max-h-[85dvh] overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t('budgetSuggest')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
      <p className="text-xs text-muted">{t(rows.length ? 'budgetSuggestInfo' : 'budgetSuggestNone')}</p>
      {rows.length > 0 && (
        <form onSubmit={save} className="space-y-3 text-sm">
          <ul className="space-y-2">
            {rows.map((row, i) => {
              const category = row.categoryId ? categories.get(row.categoryId) : undefined;
              const name = category ? `${category.icon} ${category.name}` : t('budgetOverall');
              return (
                <li key={row.categoryId ?? ''} className="flex items-center gap-2">
                  <label className="flex flex-1 min-w-0 items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.isChosen}
                      onChange={(e) => change(i, { isChosen: e.target.checked })}
                      className="w-4 h-4 accent-expense"
                    />
                    <span className="min-w-0">
                      <span className={`block truncate ${category ? '' : 'font-semibold'}`}>{name}</span>
                      {row.current !== undefined && (
                        <span className="block text-xs text-muted">
                          {t('budgetCurrent').replace(
                            '{amount}',
                            formatMoney(row.current, data.settings.mainCurrency, data.settings.subCurrencies)
                          )}
                        </span>
                      )}
                    </span>
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`${t('amount')}: ${name}`}
                    value={row.text}
                    onChange={(e) => change(i, { text: e.target.value, isChosen: true })}
                    className="w-28 px-3 py-1.5 rounded-xl input-bg text-right outline-none"
                  />
                </li>
              );
            })}
          </ul>
          <button
            type="submit"
            disabled={!chosen.length}
            className="w-full py-2.5 rounded-xl bg-expense-fill text-white font-semibold cursor-pointer disabled:opacity-50"
          >
            {t('budgetApply')}
          </button>
        </form>
      )}
    </Dialog>
  );
};
