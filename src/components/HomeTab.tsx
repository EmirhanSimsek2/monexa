import React, { useMemo, useState } from 'react';
import { ArrowUpRight, CircleAlert, Plus } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { usePlan } from '../hooks/usePlan';
import { useT } from '../i18n/translations';
import type { Account, Goal, MainTab } from '../types/finance';
import { TRANSFER_FEE_CATEGORY, toStatEntries } from '../utils/accounting';
import { getAccountChange, getBalanceOn, getCards, getSpendingAccounts, getTotalOn } from '../utils/balances';
import {
  formatDay,
  formatMoney,
  formatMonthTitle,
  getFinancialMonthOf,
  getFinancialMonthRange,
  isInDays,
  round2,
  toDateOnly,
} from '../utils/format';
import { getBudgetPace, getBudgetStatuses } from '../utils/budgets';
import { addDays } from '../utils/recurring';
import { BudgetSuggestDialog } from './BudgetSuggestDialog';
import { EqualizeDialog } from './EqualizeDialog';
import { ForecastChart } from './ForecastChart';
import { GoalDialog } from './GoalDialog';
import { GoalList } from './GoalList';
import { PayCardDialog } from './PayCardDialog';
import { LinkButton, Panel, Tile } from './planUi';
import { TransactionModal } from './TransactionModal';
import { UpcomingList } from './UpcomingList';

const FORECAST_DAYS = 90;
const UPCOMING_DAYS = 30;

/** The start page of wide screens: where the money stands today, and what is coming. */
export const HomeTab: React.FC<{ onOpen: (tab: MainTab) => void }> = ({ onOpen }) => {
  const { data } = useFinance();
  const plan = usePlan();
  const lang = data.settings.language;
  const t = useT(lang);
  const [equalizing, setEqualizing] = useState<Account | null>(null);
  const [paying, setPaying] = useState<Account | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);

  const { settings, transactions } = data;
  const today = toDateOnly(new Date());
  const money = (value: number) => formatMoney(value, settings.mainCurrency, settings.subCurrencies);

  const spending = useMemo(() => getSpendingAccounts(data), [data]);
  const cards = useMemo(() => getCards(data), [data]);
  const cardDebt = useMemo(() => Math.max(0, -getTotalOn(data, cards, today)), [data, cards, today]);
  const forecast = useMemo(() => plan.forecast(FORECAST_DAYS), [plan.forecast]);
  const upcoming = forecast.events.filter((e) => e.day <= addDays(today, UPCOMING_DAYS));
  const nextStatement = forecast.events.find((e) => e.kind === 'card');

  const month = useMemo(() => {
    const now = new Date();
    const { year, month: index } = getFinancialMonthOf(now, settings.monthlyStartDay);
    const { start } = getFinancialMonthRange(year, index, settings.monthlyStartDay);
    const before = getFinancialMonthRange(year, index - 1, settings.monthlyStartDay);
    // The same number of days of the month before, so half a month is not compared with a whole one
    const sameDay = new Date(before.start);
    sameDay.setDate(sameDay.getDate() + Math.round((new Date(now).setHours(0, 0, 0, 0) - start.getTime()) / 86_400_000));
    const spentIn = (from: Date, to: Date) => {
      const isIn = isInDays(from, to);
      return toStatEntries(transactions.filter((tx) => isIn(tx.date))).filter((tx) => tx.type === 'expense');
    };
    const entries = spentIn(start, now);
    const total = (rows: typeof entries) => round2(rows.reduce((sum, tx) => sum + tx.mainAmount, 0));
    const byCategory = new Map<string, number>();
    for (const tx of entries) {
      const key = tx.categoryId ?? '';
      byCategory.set(key, (byCategory.get(key) ?? 0) + tx.mainAmount);
    }
    return {
      title: formatMonthTitle(year, index, lang),
      spent: total(entries),
      before: total(spentIn(before.start, sameDay < before.end ? sameDay : before.end)),
      categories: [...byCategory].sort((a, b) => b[1] - a[1]).slice(0, 6),
    };
  }, [transactions, settings.monthlyStartDay, lang]);

  const budgets = useMemo(() => {
    const now = new Date();
    const { year, month: index } = getFinancialMonthOf(now, settings.monthlyStartDay);
    return getBudgetStatuses(data, year, index).map((status) => ({
      ...status,
      pace: getBudgetPace(status, year, index, settings.monthlyStartDay, now),
    }));
  }, [data, settings.monthlyStartDay]);

  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const categoryName = (id: string) => {
    const category = categories.get(id);
    if (category) return `${category.icon} ${category.name}`;
    return id === TRANSFER_FEE_CATEGORY ? `🔁 ${t('transferFees')}` : `📌 ${t('uncategorized')}`;
  };

  // Entries of expenses alone make every balance fall below zero, and then no forecast means anything
  const unreal = [
    ...spending.filter((a) => getBalanceOn(a, transactions, settings, today) < 0),
    ...cards.filter(
      (card) =>
        card.initialBalance === 0 && // otherwise it has been set already
        getBalanceOn(card, transactions, settings, addDays(today, -60)) < 0 &&
        !transactions.some((tx) => getAccountChange(tx, card, settings) > 0)
    ),
  ];
  const expenses = plan.regularPayments.filter((p) => p.type === 'expense');
  const yearlyCost = round2(expenses.reduce((sum, p) => sum + p.yearlyCost, 0));
  const rises = expenses.filter((p) => p.change && p.change.to > p.change.from).slice(0, 4);
  const change = month.before > 0 ? Math.round(((month.spent - month.before) / month.before) * 100) : null;

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6 space-y-4 max-w-7xl mx-auto">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold">{t('navHome')}</h1>
          <button
            type="button"
            onClick={() => setIsAdding(true)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {t('addTransaction')}
          </button>
        </div>

        {unreal.length > 0 && (
          <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm space-y-3">
            <div className="flex gap-2">
              <CircleAlert className="w-5 h-5 shrink-0 text-amber-300 light:text-amber-800" />
              <div>
                <div className="font-semibold">{t('setupTitle')}</div>
                <div className="text-secondary">{t('setupInfo')}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {unreal.map((account) => (
                <button
                  key={account.id}
                  type="button"
                  onClick={() => setEqualizing(account)}
                  className="px-3 py-1.5 rounded-xl surface-bg border subtle-border text-xs font-semibold cursor-pointer hover:bg-tint"
                >
                  {account.name}: {t('equalize')}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4 gap-4">
          <Tile
            label={t('homeMoney')}
            value={money(forecast.startBalance)}
            isBad={forecast.startBalance < 0}
            sub={spending.map((a) => a.name).join(', ')}
          />
          <Tile
            label={t('homeCardDebt')}
            value={money(cardDebt)}
            sub={
              nextStatement
                ? t('homeNextStatement')
                    .replace('{day}', formatDay(nextStatement.day, lang))
                    .replace('{amount}', money(-nextStatement.amount))
                : t('homeNoStatement')
            }
          />
          <Tile
            label={`${t('homeSpent')} · ${month.title}`}
            value={money(month.spent)}
            sub={
              change === null
                ? undefined
                : t(change >= 0 ? 'homeSpentMore' : 'homeSpentLess')
                    .replace('{percent}', String(Math.abs(change)))
                    .replace('{amount}', money(month.before))
            }
          />
          <Tile
            label={t('homeLowest').replace('{n}', String(FORECAST_DAYS))}
            value={money(forecast.lowest.balance)}
            isBad={forecast.lowest.balance < 0}
            sub={
              forecast.firstNegative
                ? t('homeRunsOut').replace('{day}', formatDay(forecast.firstNegative, lang, true))
                : formatDay(forecast.lowest.day, lang, true)
            }
          />
        </div>

        <div className="grid xl:grid-cols-3 gap-4 items-start">
          <div className="xl:col-span-2 space-y-4 min-w-0">
            <Panel
              title={t('planCash')}
              action={<LinkButton onClick={() => onOpen('plan')}>{t('homeDetails')}</LinkButton>}
            >
              <ForecastChart forecast={forecast} label={t('planCash')} />
              <p className="text-xs text-muted mt-2">{t(plan.includeDaily ? 'planBasisDaily' : 'planBasis')}</p>
            </Panel>
            <Panel
              title={`${t('homeCategories')} · ${month.title}`}
              action={<LinkButton onClick={() => onOpen('stats')}>{t('homeDetails')}</LinkButton>}
            >
              {month.categories.length ? (
                <ul className="space-y-2.5">
                  {month.categories.map(([id, amount]) => (
                    <li key={id} className="grid grid-cols-[minmax(0,11rem)_1fr_7rem] items-center gap-3 text-sm">
                      <span className="truncate">{categoryName(id)}</span>
                      <span className="h-2 rounded-full bg-tint-strong overflow-hidden">
                        <span
                          className="block h-full rounded-full bg-income"
                          style={{ width: `${Math.max(1, (amount / month.categories[0][1]) * 100)}%` }}
                        />
                      </span>
                      <span className="font-medium text-right">{money(amount)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-6 text-center text-sm text-muted">{t('noData')}</p>
              )}
            </Panel>
            <Panel title={t('homeBudgets')} action={<LinkButton onClick={() => onOpen('stats')}>{t('homeDetails')}</LinkButton>}>
              {budgets.length ? (
                <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
                  {budgets.map((b) => (
                    <li key={b.categoryId ?? ''} className="text-sm space-y-1.5">
                      <div className="flex justify-between gap-3">
                        <span className="truncate font-medium">{b.categoryId ? categoryName(b.categoryId) : t('budgetOverall')}</span>
                        <span className={`shrink-0 text-xs ${b.left < 0 ? 'text-expense' : 'text-secondary'}`}>
                          {t(b.left < 0 ? 'homeBudgetOver' : 'homeBudgetLeft').replace('{amount}', money(Math.abs(b.left)))}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-tint-strong overflow-hidden">
                        <div
                          className={`h-full rounded-full ${b.left < 0 ? 'bg-expense' : 'bg-income'}`}
                          style={{ width: `${b.available > 0 ? Math.min(100, (b.spent / b.available) * 100) : 100}%` }}
                        />
                      </div>
                      {b.pace && (
                        <div className="text-xs text-muted">
                          {t('budgetPace')
                            .replace('{n}', String(b.pace.daysLeft))
                            .replace('{week}', money(b.pace.perWeek))
                            .replace('{day}', money(b.pace.perDay))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="py-3 flex flex-wrap items-center gap-x-3 text-sm text-muted">
                  {t('homeNoBudget')}
                  <LinkButton onClick={() => setIsSuggesting(true)}>{t('budgetSuggest')}</LinkButton>
                </div>
              )}
            </Panel>
          </div>

          <div className="space-y-4 min-w-0">
            {cards.length > 0 && cardDebt > 0 && (
              <Panel title={t('homeCards')}>
                <ul className="space-y-2">
                  {cards.map((card) => (
                    <li key={card.id} className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{card.name}</span>
                        <span className="text-xs text-muted">
                          {formatMoney(
                            Math.max(0, -getBalanceOn(card, transactions, settings, today)),
                            card.currency,
                            settings.subCurrencies
                          )}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setPaying(card)}
                        className="shrink-0 px-3 py-1.5 rounded-xl elevated-bg border subtle-border text-xs font-semibold cursor-pointer hover:bg-tint"
                      >
                        {t('payCard')}
                      </button>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel title={t('homeUpcoming').replace('{n}', String(UPCOMING_DAYS))}>
              <UpcomingList events={upcoming.slice(0, 8)} showShort={forecast.startBalance >= 0} />
              {upcoming.length > 8 && (
                <LinkButton onClick={() => onOpen('plan')}>
                  {t('homeMoreEvents').replace('{n}', String(upcoming.length - 8))}
                </LinkButton>
              )}
            </Panel>
            {data.goals.length > 0 && (
              <Panel title={t('goals')}>
                <GoalList onEdit={setEditingGoal} />
              </Panel>
            )}
            <Panel title={t('homeRegular')}>
              <div className="text-xl font-bold">{money(yearlyCost)}</div>
              <div className="text-xs text-muted">{t('homeRegularSub').replace('{n}', String(expenses.length))}</div>
              {rises.length > 0 && (
                <ul className="mt-3 pt-3 border-t subtle-border space-y-1.5 text-sm">
                  {rises.map((p) => (
                    <li key={p.key} className="flex items-center gap-2">
                      <ArrowUpRight className="w-4 h-4 shrink-0 text-expense" />
                      <span className="flex-1 truncate">{p.label}</span>
                      <span className="shrink-0 text-xs text-secondary">
                        {formatMoney(p.change!.from, p.currency, settings.subCurrencies)} →{' '}
                        {formatMoney(p.change!.to, p.currency, settings.subCurrencies)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      </div>

      {equalizing && <EqualizeDialog account={equalizing} onClose={() => setEqualizing(null)} />}
      {paying && <PayCardDialog card={paying} onClose={() => setPaying(null)} />}
      {editingGoal && <GoalDialog goal={editingGoal} onClose={() => setEditingGoal(null)} />}
      {isSuggesting && <BudgetSuggestDialog onClose={() => setIsSuggesting(false)} />}
      {isAdding && <TransactionModal onClose={() => setIsAdding(false)} />}
    </div>
  );
};
