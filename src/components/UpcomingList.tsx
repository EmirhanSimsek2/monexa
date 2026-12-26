import React from 'react';
import { CircleAlert } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT, type TranslationKey } from '../i18n/translations';
import { formatDay, formatMoney } from '../utils/format';
import type { ForecastEvent, ForecastKind } from '../utils/forecast';

const KIND_LABELS = {
  card: 'kindCard',
  installment: 'installment',
  planned: 'kindPlanned',
  repeat: 'repeat',
  regular: 'kindRegular',
  purchase: 'kindPurchase',
} as const satisfies Record<ForecastKind, TranslationKey>;

/**
 * Coming payments and income by day. `showShort` warns where the money would not be enough; below zero from the start,
 * the same warning on every line would say nothing.
 */
export const UpcomingList: React.FC<{ events: ForecastEvent[]; showShort?: boolean }> = ({ events, showShort = false }) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const money = (value: number) => formatMoney(value, data.settings.mainCurrency, data.settings.subCurrencies);
  const accountNames = new Map(data.accounts.map((a) => [a.id, a.name]));

  if (!events.length) return <p className="py-6 text-center text-sm text-muted">{t('upcomingNone')}</p>;
  return (
    <ul className="divide-y divide-line">
      {events.map((event) => {
        const short = showShort && event.cash < 0 && event.balanceAfter < 0 ? -event.balanceAfter : 0;
        return (
          <li key={event.id} className="flex items-center gap-3 py-2.5 text-sm">
            <span className="w-14 shrink-0 text-xs text-secondary">{formatDay(event.day, lang)}</span>
            <span className="flex-1 min-w-0">
              <span className="block truncate font-medium">
                {event.label || t(KIND_LABELS[event.kind])}
              </span>
              <span className="block text-xs text-muted wrap-anywhere">
                {t(event.isOverdue ? 'kindCardLate' : KIND_LABELS[event.kind])}
                {event.kind !== 'card' && ` · ${accountNames.get(event.accountId) ?? ''}`}
                {event.kind !== 'card' && event.cash === 0 && ` · ${t('upcomingOnCard')}`}
              </span>
              {short > 0 && (
                <span className="flex items-center gap-1 text-xs text-expense">
                  <CircleAlert className="w-3.5 h-3.5 shrink-0" />
                  {t('upcomingShort').replace('{amount}', money(short))}
                </span>
              )}
            </span>
            <span className={`shrink-0 font-medium ${event.amount > 0 ? 'text-income' : 'text-primary'}`}>
              {event.amount > 0 && '+'}
              {money(event.amount > 0 ? event.amount : -event.amount)}
            </span>
          </li>
        );
      })}
    </ul>
  );
};
