import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import { fetchRates } from '../../lib/api';
import { countCurrencyUses } from '../../utils/edits';
import { CURRENCY_SYMBOLS, GOLD, formatDay } from '../../utils/format';
import { exportJsonBackup, readRate } from '../../utils/importExport';
import { getRate } from '../../utils/rates';

/** Another main currency: everything is converted with the rate the user confirms. */
export const MainCurrencySettings: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data, changeMainCurrency } = useFinance();
  const t = useT(data.settings.language);
  const [newMainCode, setNewMainCode] = useState<string | null>(null);
  const [newMainRate, setNewMainRate] = useState('');

  const pickMainCurrency = (code: string) => {
    if (code === data.settings.mainCurrency) {
      setNewMainCode(null);
      return;
    }
    const known = data.settings.subCurrencies.find((s) => s.code === code)?.rateToMain;
    setNewMainCode(code);
    setNewMainRate(known ? String(Number(known.toPrecision(8))) : '');
  };

  const applyMainCurrency = () => {
    const rate = readRate(newMainRate);
    if (!newMainCode || !rate) return;
    const message = t('mainCurrencyConfirm')
      .replaceAll('{code}', newMainCode)
      .replace('{rate}', String(rate))
      .replace('{old}', data.settings.mainCurrency);
    if (!window.confirm(message)) return;
    changeMainCurrency(newMainCode, rate);
    onClose();
  };

  return (
    <div className="p-4 space-y-2">
      {Object.entries(CURRENCY_SYMBOLS).filter(([code]) => code !== GOLD).map(([code, sym]) => (
        <button
          key={code}
          type="button"
          onClick={() => pickMainCurrency(code)}
          className={`w-full flex items-center justify-between px-4 py-3 rounded-xl surface-bg border cursor-pointer ${
            (newMainCode ?? data.settings.mainCurrency) === code
              ? 'border-expense text-expense'
              : 'subtle-border'
          }`}
        >
          <span className="font-medium">{code}</span>
          <span>{sym}</span>
        </button>
      ))}
      {newMainCode && (
        <div className="surface-bg p-4 rounded-2xl border subtle-border space-y-3">
          <div className="text-xs text-secondary">{t('mainCurrencyInfo')}</div>
          <label className="flex items-center gap-2 text-sm">
            <span>1 {newMainCode} =</span>
            <input
              type="text"
              inputMode="decimal"
              value={newMainRate}
              onChange={(e) => setNewMainRate(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2 rounded-xl input-bg text-sm outline-none"
            />
            <span>{data.settings.mainCurrency}</span>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => exportJsonBackup(data)}
              className="flex-1 py-2.5 rounded-xl elevated-bg border subtle-border text-sm font-medium cursor-pointer"
            >
              {t('downloadBackup')}
            </button>
            <button
              type="button"
              onClick={applyMainCurrency}
              disabled={!readRate(newMainRate)}
              className="flex-1 py-2.5 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {t('convert')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/** The other currencies and their rates. What is being typed stays when the screen is left. */
export const SubCurrencySettings: React.FC<{
  newCode: string;
  onNewCodeChange: (code: string) => void;
  rateText: string;
  onRateTextChange: (text: string) => void;
  /** Kept by the parent: a second save during the first would be lost, also after the screen was left. */
  isSaving: boolean;
  onSavingChange: (isSaving: boolean) => void;
}> = ({ newCode, onNewCodeChange, rateText, onRateTextChange, isSaving, onSavingChange }) => {
  const { data, updateSettings } = useFinance();
  const t = useT(data.settings.language);

  /** Without a typed rate, today's is fetched. */
  const saveCurrency = async () => {
    let rate = readRate(rateText);
    if (!rate) {
      onSavingChange(true);
      const perUsd = await fetchRates().catch((err: unknown) => {
        console.warn('Exchange rates are not available', err);
        return null;
      });
      onSavingChange(false);
      rate = (perUsd && getRate(data.settings.mainCurrency, newCode, perUsd)) || null;
      if (!rate) {
        window.alert(t('rateUnavailable'));
        return;
      }
    }
    const others = data.settings.subCurrencies.filter((s) => s.code !== newCode);
    updateSettings({
      subCurrencies: [...others, { code: newCode, symbol: CURRENCY_SYMBOLS[newCode] ?? newCode, rateToMain: rate }],
    });
    onRateTextChange('');
  };

  /** Without its rate every record in the currency would count one to one, so only an unused one can go. */
  const removeCurrency = (code: string) => {
    const uses = countCurrencyUses(data, code);
    if (Object.values(uses).some((n) => n > 0)) {
      const text = t('currencyInUse')
        .replace('{code}', code)
        .replace('{accounts}', String(uses.accounts))
        .replace('{tx}', String(uses.transactions))
        .replace('{rules}', String(uses.rules))
        .replace('{bookmarks}', String(uses.bookmarks));
      window.alert(text);
      return;
    }
    if (!window.confirm(t('deleteConfirm').replace('{name}', code))) return;
    updateSettings({ subCurrencies: data.settings.subCurrencies.filter((s) => s.code !== code) });
  };

  return (
    <div className="p-4 space-y-4">
      <div className="surface-bg p-3 rounded-2xl border subtle-border flex gap-2">
        <select
          value={newCode}
          onChange={(e) => onNewCodeChange(e.target.value)}
          className="px-3 py-2 rounded-xl input-bg text-sm outline-none"
        >
          {Object.keys(CURRENCY_SYMBOLS)
            .filter((c) => c !== data.settings.mainCurrency)
            .map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
        </select>
        <input
          type="text"
          inputMode="decimal"
          aria-label={t('rate')}
          value={rateText}
          onChange={(e) => onRateTextChange(e.target.value)}
          className="flex-1 min-w-0 px-3 py-2 rounded-xl input-bg text-sm outline-none"
          placeholder={t('rateEmpty')}
        />
        <button
          type="button"
          disabled={isSaving || (rateText.trim() !== '' && !readRate(rateText))}
          onClick={saveCurrency}
          className="shrink-0 px-4 py-2 rounded-xl bg-income-fill text-white text-sm font-medium cursor-pointer disabled:opacity-50"
        >
          {t('save')}
        </button>
      </div>
      <label className="surface-bg p-4 rounded-2xl border subtle-border flex items-start gap-3 text-sm cursor-pointer">
        <input
          type="checkbox"
          checked={data.settings.autoRates !== false}
          onChange={(e) => updateSettings({ autoRates: e.target.checked })}
          className="w-4 h-4 mt-0.5 accent-expense"
        />
        <span>
          {t('autoRates')}
          <span className="block text-xs text-muted">{t('autoRatesInfo')}</span>
          {data.settings.ratesDate && (
            <span className="block text-xs text-muted">
              {t('autoRatesDate').replace('{day}', formatDay(data.settings.ratesDate, data.settings.language, true))}
            </span>
          )}
        </span>
      </label>
      <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border">
        {data.settings.subCurrencies.map((sc) => (
          <div key={sc.code} className="flex items-center justify-between px-4 py-3 text-sm">
            <span>
              1 {sc.code} ({sc.symbol}) = {Number(sc.rateToMain.toPrecision(6))} {data.settings.mainCurrency}
            </span>
            <button
              type="button"
              aria-label={`${t('delete')}: ${sc.code}`}
              onClick={() => removeCurrency(sc.code)}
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
