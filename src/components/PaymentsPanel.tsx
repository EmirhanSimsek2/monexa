import React, { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, EyeOff } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import type { Plan } from '../hooks/usePlan';
import { FREQUENCY_LABELS } from '../i18n/dataLabels';
import { useT } from '../i18n/translations';
import { addMonthsClamped } from '../utils/accounting';
import { formatDay, formatMoney, formatMonthName, formatWhole, round2, toDateOnly } from '../utils/format';
import type { ForecastEvent } from '../utils/forecast';
import { daysBetween, type RegularPayment } from '../utils/recurring';
import { LinkButton, Panel, Tile } from './planUi';
import { UpcomingList } from './UpcomingList';

const MONTHS_AHEAD = 12;

const PaymentCalendar: React.FC<{ events: ForecastEvent[] }> = ({ events }) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const today = toDateOnly(new Date());
  // Late in a month nothing may be left of it
  const [offset, setOffset] = useState(() =>
    events.length > 0 && !events.some((e) => e.day.startsWith(today.slice(0, 7))) ? 1 : 0
  );
  const [selected, setSelected] = useState<string | null>(null);

  const first = addMonthsClamped(`${today.slice(0, 8)}01`, offset);
  const [year, month] = first.split('-').map(Number);
  const dayCount = new Date(year, month, 0).getDate();
  const blanks = (new Date(year, month - 1, 1).getDay() + 6) % 7; // Monday first
  const days = Array.from({ length: dayCount }, (_, i) => `${first.slice(0, 8)}${String(i + 1).padStart(2, '0')}`);
  const byDay = new Map<string, ForecastEvent[]>();
  for (const event of events) byDay.set(event.day, [...(byDay.get(event.day) ?? []), event]);
  const total = round2(events.filter((e) => e.day.startsWith(first.slice(0, 7))).reduce((sum, e) => sum + Math.min(0, e.cash), 0));
  const move = (step: number) => {
    setOffset(offset + step);
    setSelected(null);
  };

  return (
    <Panel
      title={t('payCalendar')}
      action={
        <div className="flex items-center gap-1 text-sm">
          <button
            type="button"
            aria-label={t('previous')}
            disabled={offset === 0}
            onClick={() => move(-1)}
            className="p-1 rounded-lg text-secondary hover:bg-tint cursor-pointer disabled:opacity-30"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="min-w-32 text-center capitalize">{formatMonthName(first.slice(0, 7), lang)}</span>
          <button
            type="button"
            aria-label={t('next')}
            disabled={offset >= MONTHS_AHEAD - 1}
            onClick={() => move(1)}
            className="p-1 rounded-lg text-secondary hover:bg-tint cursor-pointer disabled:opacity-30"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-7 gap-1 text-xs">
        {t('weekdaysShort')
          .split(' ')
          .map((name) => (
            <div key={name} className="text-center text-muted pb-1">
              {name}
            </div>
          ))}
        {Array.from({ length: blanks }, (_, i) => (
          <div key={`blank${i}`} />
        ))}
        {days.map((day) => {
          const list = byDay.get(day) ?? [];
          const cash = list.reduce((sum, e) => sum + e.cash, 0);
          const onCard = list.reduce((sum, e) => sum + (e.cash ? 0 : e.amount), 0);
          return (
            <button
              key={day}
              type="button"
              disabled={!list.length}
              aria-pressed={selected === day}
              onClick={() => setSelected(selected === day ? null : day)}
              className={`h-16 rounded-lg border p-1 xl:text-[11px] text-left flex flex-col min-w-0 ${
                selected === day ? 'border-expense' : 'subtle-border'
              } ${list.length ? 'elevated-bg cursor-pointer hover:bg-tint-strong' : ''}`}
            >
              <span className={day === today ? 'font-bold text-expense' : 'text-secondary'}>{Number(day.slice(8))}</span>
              {cash !== 0 && (
                <span className={`truncate font-semibold ${cash > 0 ? 'text-income' : 'text-primary'}`}>
                  {cash > 0 && '+'}
                  {formatWhole(cash)}
                </span>
              )}
              {onCard !== 0 && <span className="truncate text-muted">{formatWhole(onCard)}</span>}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted mt-3">
        {t('payCalendarTotal')}: {formatMoney(-total, data.settings.mainCurrency, data.settings.subCurrencies)}.{' '}
        {t('payCalendarCard')}
      </p>
      {selected && <UpcomingList events={byDay.get(selected) ?? []} />}
    </Panel>
  );
};

/** Subscriptions, bills and regular income: what they cost a year, what changed, and when they come. */
export const PaymentsPanel: React.FC<{ plan: Plan }> = ({ plan }) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const [showHidden, setShowHidden] = useState(false);
  const { settings } = data;

  const calendarDays = useMemo(() => {
    const today = toDateOnly(new Date());
    return daysBetween(today, addMonthsClamped(`${today.slice(0, 8)}01`, MONTHS_AHEAD)) - 1;
  }, []);
  const events = useMemo(() => plan.forecast(calendarDays).events, [plan.forecast, calendarDays]);
  const accountNames = new Map(data.accounts.map((a) => [a.id, a.name]));
  const money = (value: number) => formatMoney(value, settings.mainCurrency, settings.subCurrencies);
  const sumOf = (type: RegularPayment['type']) =>
    round2(plan.regularPayments.filter((p) => p.type === type).reduce((sum, p) => sum + p.yearlyCost, 0));
  const yearly = sumOf('expense');

  const renderChange = (p: RegularPayment) =>
    p.change && (
      <span className="flex items-center justify-end gap-1 text-secondary">
        {p.change.to > p.change.from ? (
          <ArrowUpRight className="w-4 h-4 text-expense" />
        ) : (
          <ArrowDownRight className="w-4 h-4 text-income" />
        )}
        {formatMoney(p.change.from, p.currency, settings.subCurrencies)} · {formatDay(p.change.day, lang)}
      </span>
    );

  const renderRow = (p: RegularPayment, isHidden: boolean) => (
    <tr key={p.key}>
      <td className="py-2.5 pr-3 max-w-0 w-2/5">
        <div className="truncate font-medium">{p.label || t(FREQUENCY_LABELS[p.frequency])}</div>
        <div className="truncate text-xs text-muted">
          {accountNames.get(p.accountId)}
          {p.ruleId ? ` · ${t('payFromRule')}` : ''}
        </div>
      </td>
      <td className="py-2.5 pr-3 text-right whitespace-nowrap">
        <div className={p.type === 'income' ? 'text-income' : ''}>
          {p.type === 'income' && '+'}
          {formatMoney(p.amount, p.currency, settings.subCurrencies)}
        </div>
        <div className="text-xs text-muted">
          {t(FREQUENCY_LABELS[p.frequency])}
          {p.intervalCount > 1 && ` ×${p.intervalCount}`}
        </div>
        {p.change && <div className="md:hidden text-xs">{renderChange(p)}</div>}
      </td>
      <td className="py-2.5 pr-3 text-right whitespace-nowrap">{formatDay(p.nextDay, lang)}</td>
      <td className="py-2.5 pr-3 text-right whitespace-nowrap font-medium max-sm:hidden">{money(p.yearlyCost)}</td>
      <td className="py-2.5 pr-3 whitespace-nowrap text-xs max-md:hidden">{renderChange(p)}</td>
      <td className="py-2.5 text-right">
        {!p.ruleId &&
          (isHidden ? (
            <LinkButton onClick={() => plan.setHidden(p.key, false)}>{t('payShow')}</LinkButton>
          ) : (
            <button
              type="button"
              aria-label={`${t('payHide')}: ${p.label}`}
              title={t('payHide')}
              onClick={() => plan.setHidden(p.key, true)}
              className="p-2 -my-1 text-muted hover:text-primary cursor-pointer"
            >
              <EyeOff className="w-4 h-4" />
            </button>
          ))}
      </td>
    </tr>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Tile label={t('payYearly')} value={money(yearly)} />
        <Tile label={t('payMonthly')} value={money(round2(yearly / 12))} />
        <Tile label={t('payIncome')} value={money(round2(sumOf('income') / 12))} />
      </div>
      <div className="grid xl:grid-cols-5 gap-4 items-start">
        <Panel title={t('planPayments')} className="xl:col-span-3">
          <p className="text-xs text-muted mb-2">{t('payInfo')}</p>
          {plan.regularPayments.length ? (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="text-left font-medium pb-1">{t('name')}</th>
                  <th className="text-right font-medium pb-1 pr-3">{t('amount')}</th>
                  <th className="text-right font-medium pb-1 pr-3">{t('nextDate')}</th>
                  <th className="text-right font-medium pb-1 pr-3 max-sm:hidden">{t('payAYear')}</th>
                  <th className="text-right font-medium pb-1 pr-3 max-md:hidden">{t('payBefore')}</th>
                  <th>
                    <span className="sr-only">{t('payHide')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">{plan.regularPayments.map((p) => renderRow(p, false))}</tbody>
            </table>
          ) : (
            <p className="py-6 text-center text-sm text-muted">{t('payNone')}</p>
          )}
          {plan.hiddenPayments.length > 0 && (
            <div className="mt-3 pt-3 border-t subtle-border">
              <LinkButton onClick={() => setShowHidden((v) => !v)}>
                {t('payHidden').replace('{n}', String(plan.hiddenPayments.length))}
              </LinkButton>
              {showHidden && (
                <table className="w-full text-sm opacity-70">
                  <tbody className="divide-y divide-line">{plan.hiddenPayments.map((p) => renderRow(p, true))}</tbody>
                </table>
              )}
            </div>
          )}
        </Panel>
        <div className="xl:col-span-2 min-w-0">
          <PaymentCalendar events={events} />
        </div>
      </div>
    </div>
  );
};
