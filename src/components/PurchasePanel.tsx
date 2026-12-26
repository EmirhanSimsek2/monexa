import React, { useMemo, useState } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import type { Plan } from '../hooks/usePlan';
import { useT } from '../i18n/translations';
import { getCards, getSpendingAccounts } from '../utils/balances';
import { formatDay, formatMoney, formatMonthName, parseWholeInRange, round2 } from '../utils/format';
import { buildPurchase, getForecastMonths } from '../utils/forecast';
import { readAmount } from '../utils/importExport';
import { ForecastChart } from './ForecastChart';
import { Panel, Segments } from './planUi';

const MAX_INSTALLMENTS = 60; // as in the entry form

/** What a purchase would do to the coming months. It saves nothing. */
export const PurchasePanel: React.FC<{ plan: Plan }> = ({ plan }) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const { settings } = data;
  const accounts = useMemo(() => [...getCards(data), ...getSpendingAccounts(data)], [data]);

  const [label, setLabel] = useState('');
  const [priceText, setPriceText] = useState('');
  const [chosenId, setAccountId] = useState('');
  const [countText, setCountText] = useState('1');
  const account = accounts.find((a) => a.id === chosenId) ?? accounts[0];
  const price = readAmount(priceText) ?? 0;
  const installments = parseWholeInRange(countText, 1, MAX_INSTALLMENTS) ?? 1;
  const money = (value: number) => formatMoney(value, settings.mainCurrency, settings.subCurrencies);

  const result = useMemo(() => {
    if (!account || price <= 0) return null;
    // Long enough for the last installment to be paid, also when it waits for the statement of a card
    const days = Math.max(90, installments * 31 + 45);
    const input = { price, accountId: account.id, label: label.trim() || t('kindPurchase') };
    const run = (count: number) => plan.forecast(days, buildPurchase(data, { ...input, installments: count }));
    return { before: plan.forecast(days), chosen: run(installments), atOnce: installments > 1 ? run(1) : null };
  }, [plan.forecast, data, account, price, installments, label, lang]);

  const beforeMonths = result && getForecastMonths(result.before);
  const { before, chosen } = result ?? {};
  const isEnough = chosen && !chosen.firstNegative;
  const verdict = () => {
    if (!before || !chosen) return '';
    if (!chosen.firstNegative) {
      return t('buyEnough')
        .replace('{amount}', money(chosen.lowest.balance))
        .replace('{day}', formatDay(chosen.lowest.day, lang, true));
    }
    const day = formatDay(chosen.firstNegative, lang, true);
    if (!before.firstNegative) return t('buyShort').replace('{amount}', money(-chosen.lowest.balance)).replace('{day}', day);
    return t(before.firstNegative === chosen.firstNegative ? 'buyShortSame' : 'buyShortEarlier')
      .replace('{before}', formatDay(before.firstNegative, lang, true))
      .replace('{day}', day)
      .replace('{amount}', money(round2(before.lowest.balance - chosen.lowest.balance)));
  };

  const inputClass = 'w-full mt-1 px-3 py-2 rounded-xl input-bg text-sm outline-none';
  return (
    <div className="grid xl:grid-cols-3 gap-4 items-start">
      <Panel title={t('planPurchase')}>
        <p className="text-xs text-muted mb-3">{t('buyInfo')}</p>
        <div className="space-y-3">
          <label className="block">
            <span className="text-xs text-muted">{t('buyWhat')}</span>
            <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} className={inputClass} />
          </label>
          <label className="block">
            <span className="text-xs text-muted">
              {t('buyPrice')} ({account?.currency ?? settings.mainCurrency})
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              placeholder="0,00"
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="text-xs text-muted">{t('buyFrom')}</span>
            <select value={account?.id ?? ''} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span className="block text-xs text-muted mb-1">{t('installmentCount')}</span>
            {/* In a narrow panel the field moves below, instead of breaking the buttons into two lines */}
            <div className="flex flex-wrap items-center gap-2">
              <Segments
                label={t('installmentCount')}
                value={installments}
                onChange={(n) => setCountText(String(n))}
                options={[1, 3, 6, 9, 12].map((n) => ({ value: n, text: n === 1 ? t('buyAtOnce') : String(n) }))}
              />
              <input
                type="number"
                min={1}
                max={MAX_INSTALLMENTS}
                aria-label={t('installmentCount')}
                value={countText}
                onChange={(e) => setCountText(e.target.value)}
                className="w-16 px-2 py-2 rounded-xl input-bg text-sm text-center outline-none"
              />
            </div>
          </div>
        </div>
      </Panel>

      <div className="xl:col-span-2 space-y-4 min-w-0">
        {!result || !before || !chosen || !beforeMonths ? (
          <Panel>
            <p className="py-16 text-center text-sm text-muted">{t('buyEmpty')}</p>
          </Panel>
        ) : (
          <>
            <Panel>
              <div role="status" className="flex items-start gap-3">
                {isEnough ? (
                  <CircleCheck className="w-6 h-6 shrink-0 text-emerald-400 light:text-emerald-700" />
                ) : (
                  <CircleAlert className="w-6 h-6 shrink-0 text-expense" />
                )}
                <div className="space-y-1">
                  <div className="font-semibold">{verdict()}</div>
                  {result.atOnce && (
                    <div className="text-sm text-secondary">
                      {t('buyCompare')
                        .replace('{amount}', money(result.atOnce.lowest.balance))
                        .replace('{day}', formatDay(result.atOnce.lowest.day, lang, true))}
                    </div>
                  )}
                  <div className="text-xs text-muted">{t(plan.includeDaily ? 'planBasisDaily' : 'planBasis')}</div>
                </div>
              </div>
            </Panel>
            <Panel title={t('planCash')}>
              <ForecastChart forecast={chosen} before={before} label={t('planCash')} />
            </Panel>
            <Panel title={t('planMonths')}>
              <table className="w-full text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="text-left font-medium pb-2">{t('periodMonthly')}</th>
                    <th className="text-right font-medium pb-2">{t('buyExtra')}</th>
                    <th className="text-right font-medium pb-2">{t('planWithout')}</th>
                    <th className="text-right font-medium pb-2">{t('planWithPurchase')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {getForecastMonths(chosen).map((m, i) => (
                    <tr key={m.month}>
                      <td className="py-2 capitalize">{formatMonthName(m.month, lang)}</td>
                      <td className="py-2 text-right">{money(round2(m.spending - beforeMonths[i].spending))}</td>
                      <td className="py-2 text-right text-secondary">{money(beforeMonths[i].end)}</td>
                      <td className={`py-2 text-right font-medium ${m.end < 0 ? 'text-expense' : ''}`}>{money(m.end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          </>
        )}
      </div>
    </div>
  );
};
