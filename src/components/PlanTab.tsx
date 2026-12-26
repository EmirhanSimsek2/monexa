import React, { useMemo, useState } from 'react';
import { usePlan, type Plan } from '../hooks/usePlan';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { formatDay, formatMoney, formatMonthName } from '../utils/format';
import { getForecastMonths } from '../utils/forecast';
import type { Goal } from '../types/finance';
import { ForecastChart } from './ForecastChart';
import { GoalDialog } from './GoalDialog';
import { GoalList } from './GoalList';
import { PaymentsPanel } from './PaymentsPanel';
import { LinkButton, Panel, Segments, Tile } from './planUi';
import { PurchasePanel } from './PurchasePanel';
import { UpcomingList } from './UpcomingList';

const RANGES = [30, 60, 90, 180, 365];
type PlanView = 'cash' | 'payments' | 'purchase' | 'goals';

const CashView: React.FC<{ plan: Plan }> = ({ plan }) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const [days, setDays] = useState(90);
  const forecast = useMemo(() => plan.forecast(days), [plan.forecast, days]);
  const money = (value: number) => formatMoney(value, data.settings.mainCurrency, data.settings.subCurrencies);
  const end = forecast.points[forecast.points.length - 1];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Segments
          label={t('selectPeriod')}
          value={days}
          onChange={setDays}
          options={RANGES.map((n) => ({ value: n, text: t('planDays').replace('{n}', String(n)) }))}
        />
        {plan.dailySpending !== null && (
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={plan.includeDaily}
              onChange={(e) => plan.setIncludeDaily(e.target.checked)}
              className="w-4 h-4 accent-expense"
            />
            {t('planDaily').replace('{amount}', money(plan.dailySpending))}
          </label>
        )}
      </div>
      {forecast.cardsWithoutDays.length > 0 && (
        <p className="text-xs text-amber-300 light:text-amber-800">
          {t('planCardDays').replace('{cards}', () => forecast.cardsWithoutDays.map((c) => c.name).join(', '))}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Tile label={t('homeMoney')} value={money(forecast.startBalance)} isBad={forecast.startBalance < 0} />
        <Tile
          label={t('planLowest')}
          value={money(forecast.lowest.balance)}
          isBad={forecast.lowest.balance < 0}
          sub={
            forecast.firstNegative
              ? t('homeRunsOut').replace('{day}', formatDay(forecast.firstNegative, lang, true))
              : formatDay(forecast.lowest.day, lang, true)
          }
        />
        <Tile label={formatDay(end.day, lang, true)} value={money(end.balance)} isBad={end.balance < 0} />
      </div>
      <Panel title={t('planCash')}>
        <ForecastChart forecast={forecast} label={t('planCash')} />
        <p className="text-xs text-muted mt-2">{t(plan.includeDaily ? 'planBasisDaily' : 'planBasis')}</p>
      </Panel>
      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <Panel title={t('planMonths')}>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="text-left font-medium pb-2">{t('periodMonthly')}</th>
                <th className="text-right font-medium pb-2">{t('income')}</th>
                <th className="text-right font-medium pb-2">{t('expense')}</th>
                <th className="text-right font-medium pb-2">{t('planLowest')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {getForecastMonths(forecast).map((m) => (
                <tr key={m.month}>
                  <td className="py-2 capitalize">{formatMonthName(m.month, lang)}</td>
                  <td className="py-2 text-right">{money(m.income)}</td>
                  <td className="py-2 text-right">{money(m.spending)}</td>
                  <td className={`py-2 text-right font-medium ${m.lowest < 0 ? 'text-expense' : ''}`}>{money(m.lowest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title={t('planEvents')}>
          <div className="max-h-96 overflow-y-auto pr-1">
            <UpcomingList events={forecast.events} showShort={forecast.startBalance >= 0} />
          </div>
        </Panel>
      </div>
    </div>
  );
};

const GoalsView: React.FC = () => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  /** null: a new one; undefined: the dialog is closed. */
  const [editing, setEditing] = useState<Goal | null | undefined>(undefined);
  return (
    <Panel title={t('goals')} action={<LinkButton onClick={() => setEditing(null)}>+ {t('goalNew')}</LinkButton>} className="max-w-3xl">
      {data.goals.length ? <GoalList onEdit={setEditing} /> : <p className="py-6 text-center text-sm text-muted">{t('goalNone')}</p>}
      {editing !== undefined && <GoalDialog goal={editing} onClose={() => setEditing(undefined)} />}
    </Panel>
  );
};

/** Looking ahead: the money of the coming months, regular payments, and trying out a purchase. */
export const PlanTab: React.FC = () => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  const plan = usePlan();
  const [view, setView] = useState<PlanView>('cash');

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6 space-y-4 max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-bold">{t('navPlan')}</h1>
          <Segments
            label={t('navPlan')}
            value={view}
            onChange={setView}
            options={[
              { value: 'cash', text: t('planCash') },
              { value: 'payments', text: t('planPayments') },
              { value: 'purchase', text: t('planPurchase') },
              { value: 'goals', text: t('goals') },
            ]}
          />
        </div>
        {view === 'cash' && <CashView plan={plan} />}
        {view === 'payments' && <PaymentsPanel plan={plan} />}
        {view === 'purchase' && <PurchasePanel plan={plan} />}
        {view === 'goals' && <GoalsView />}
      </div>
    </div>
  );
};
