import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { StatsPeriodMode, StatsSubTab, Transaction } from '../types/finance';
import { TRANSFER_FEE_CATEGORY, getFlow, toStatEntries } from '../utils/accounting';
import { clickable } from '../utils/a11y';
import { getBudgetPace, getBudgetStatuses, type BudgetStatus } from '../utils/budgets';
import {
  formatMoney,
  formatMonthTitle,
  getFinancialMonthOf,
  getFinancialMonthRange,
  isInDays,
  formatWhole,
  round2,
  toDateOnly,
  toDayKey,
  uid,
} from '../utils/format';
import { BudgetSuggestDialog } from './BudgetSuggestDialog';
import { readAmount } from '../utils/importExport';
import { Dialog } from './Dialog';

export const StatsTab: React.FC = () => {
  const { data, upsertBudget, deleteBudget, updateSettings } = useFinance();
  const t = useT(data.settings.language);
  const lang = data.settings.language;

  const now = new Date();
  const [subTab, setSubTab] = useState<StatsSubTab>('stats');
  const [chosenPeriodMode, setPeriodMode] = useState<StatsPeriodMode>('monthly');
  // Budgets are monthly amounts, so that tab always shows the selected month
  const periodMode: StatsPeriodMode = subTab === 'budget' ? 'monthly' : chosenPeriodMode;
  const [showPeriodSheet, setShowPeriodSheet] = useState(false);

  const [currentMonth] = useState(() => getFinancialMonthOf(now, data.settings.monthlyStartDay));
  const [year, setYear] = useState(currentMonth.year);
  const [month, setMonth] = useState(currentMonth.month);
  const [weekAnchor, setWeekAnchor] = useState(now);
  const [customStart, setCustomStart] = useState(() =>
    toDateOnly(getFinancialMonthRange(currentMonth.year, currentMonth.month, data.settings.monthlyStartDay).start)
  );
  const [customEnd, setCustomEnd] = useState(() => toDateOnly(now));

  const [txTypeFilter, setTxTypeFilter] = useState<'income' | 'expense'>('expense');
  const [noteSortBy, setNoteSortBy] = useState<'count' | 'amount'>('count');
  const [drilldown, setDrilldown] = useState<{ title: string; items: Transaction[] } | null>(null);
  const [editingBudgetCatId, setEditingBudgetCatId] = useState<string | null | undefined>(undefined);
  const [budgetAmountInput, setBudgetAmountInput] = useState('');
  /** An empty field or 0 removes the budget; null: not a number, so nothing is saved. */
  const budgetAmount = budgetAmountInput.trim() ? readAmount(budgetAmountInput) : 0;
  const [isSuggesting, setIsSuggesting] = useState(false);

  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);

  // Compute active date window
  const dateRange = useMemo(() => {
    if (periodMode === 'weekly') {
      const d = new Date(weekAnchor);
      const day = (d.getDay() + 6) % 7; // Mon=0
      const start = new Date(d);
      start.setDate(d.getDate() - day);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      return { start, end };
    }
    if (periodMode === 'annually') {
      return {
        start: getFinancialMonthRange(year, 0, data.settings.monthlyStartDay).start,
        end: getFinancialMonthRange(year, 11, data.settings.monthlyStartDay).end,
      };
    }
    if (periodMode === 'period') {
      return {
        start: new Date(`${customStart}T00:00:00`),
        end: new Date(`${customEnd}T23:59:59.999`),
      };
    }
    return getFinancialMonthRange(year, month, data.settings.monthlyStartDay);
  }, [periodMode, weekAnchor, year, month, customStart, customEnd, data.settings.monthlyStartDay]);

  const periodTxs = useMemo(() => {
    const isInPeriod = isInDays(dateRange.start, dateRange.end);
    return toStatEntries(data.transactions.filter((tx) => isInPeriod(tx.date)));
  }, [data.transactions, dateRange]);

  const totalIncome = useMemo(
    () => round2(periodTxs.filter((tx) => tx.type === 'income').reduce((s, tx) => s + tx.mainAmount, 0)),
    [periodTxs]
  );
  const totalExpense = useMemo(
    () => round2(periodTxs.filter((tx) => tx.type === 'expense').reduce((s, tx) => s + tx.mainAmount, 0)),
    [periodTxs]
  );

  const activeTxs = useMemo(
    () => periodTxs.filter((tx) => tx.type === txTypeFilter),
    [periodTxs, txTypeFilter]
  );

  const activeTotal = txTypeFilter === 'income' ? totalIncome : totalExpense;

  // Group by top-level category
  const categoryStats = useMemo(() => {
    const map = new Map<string, { catId: string; name: string; icon: string; color: string; amount: number; items: Transaction[] }>();
    for (const tx of activeTxs) {
      const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
      const isFee = tx.categoryId === TRANSFER_FEE_CATEGORY;
      const key = cat?.id ?? (isFee ? TRANSFER_FEE_CATEGORY : 'uncategorized');
      const existing = map.get(key) ?? {
        catId: key,
        name: cat?.name ?? t(isFee ? 'transferFees' : 'uncategorized'),
        icon: cat?.icon ?? (isFee ? '🔁' : '📌'),
        color: cat?.color ?? '#71717a',
        amount: 0,
        items: [],
      };
      existing.amount += tx.mainAmount;
      existing.items.push(tx);
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [activeTxs, catMap, lang]);

  // Group by Note
  const noteStats = useMemo(() => {
    const map = new Map<string, { note: string; count: number; amount: number; items: Transaction[] }>();
    for (const tx of activeTxs) {
      const isFee = tx.categoryId === TRANSFER_FEE_CATEGORY;
      const key = isFee ? t('transferFees') : tx.note.trim() || (tx.categoryId ? catMap.get(tx.categoryId)?.name ?? '—' : '—');
      const cur = map.get(key) ?? { note: key, count: 0, amount: 0, items: [] };
      cur.count += 1;
      cur.amount += tx.mainAmount;
      cur.items.push(tx);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) =>
      noteSortBy === 'count' ? b.count - a.count || b.amount - a.amount : b.amount - a.amount
    );
  }, [activeTxs, catMap, noteSortBy, lang]);

  // 6-month trend data
  const trendBars = useMemo(() => {
    const bars: Array<{ label: string; income: number; expense: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(year, month - i, 1);
      const rng = getFinancialMonthRange(d.getFullYear(), d.getMonth(), data.settings.monthlyStartDay);
      const isInMonth = isInDays(rng.start, rng.end);
      let inc = 0;
      let exp = 0;
      for (const tx of data.transactions) {
        if (isInMonth(tx.date)) {
          const { income, expense } = getFlow(tx);
          inc += income;
          exp += expense;
        }
      }
      bars.push({
        label: new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-US', { month: 'short' }).format(d),
        income: inc,
        expense: exp,
      });
    }
    return bars;
  }, [data.transactions, year, month, data.settings.monthlyStartDay, lang]);

  const shiftPeriod = (delta: number) => {
    if (periodMode === 'weekly') {
      const next = new Date(weekAnchor);
      next.setDate(next.getDate() + delta * 7);
      setWeekAnchor(next);
    } else if (periodMode === 'annually') {
      setYear((y) => y + delta);
    } else {
      const d = new Date(year, month + delta, 1);
      setYear(d.getFullYear());
      setMonth(d.getMonth());
    }
  };

  const periodLabels: Record<StatsPeriodMode, string> = {
    weekly: t('periodWeekly'),
    monthly: t('periodMonthly'),
    annually: t('periodAnnually'),
    period: t('periodCustom'),
    list: t('periodList'),
    trend: t('periodTrend'),
  };

  const periodTitle = () => {
    if (periodMode === 'weekly') {
      return `${toDateOnly(dateRange.start)} ~ ${toDateOnly(dateRange.end)}`;
    }
    if (periodMode === 'annually') return String(year);
    if (periodMode === 'period') return `${customStart} ~ ${customEnd}`;
    return formatMonthTitle(year, month, lang);
  };

  // Pie / Donut geometry
  const pieSlices = useMemo(() => {
    if (activeTotal <= 0) return [];
    let currentAngle = -Math.PI / 2;
    return categoryStats.map((c) => {
      const ratio = c.amount / activeTotal;
      const angle = ratio * Math.PI * 2;
      const startAngle = currentAngle;
      const endAngle = currentAngle + angle;
      const midAngle = startAngle + angle / 2;
      currentAngle = endAngle;
      return { ...c, ratio, startAngle, endAngle, midAngle };
    });
  }, [categoryStats, activeTotal]);

  const describeArc = (cx: number, cy: number, r: number, startAngle: number, endAngle: number) => {
    if (endAngle - startAngle >= Math.PI * 1.999) {
      return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
    }
    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
    return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
  };

  // Budget calculations
  const budgets = useMemo(
    () => (subTab === 'budget' ? new Map(getBudgetStatuses(data, year, month).map((b) => [b.categoryId, b])) : new Map()),
    [subTab, data, year, month]
  ) as Map<string | null, BudgetStatus>;
  const overall = budgets.get(null);
  const overallBudget = overall?.amount ?? 0;
  const overallAvailable = overall?.available ?? 0;
  const toPercent = (spent: number, available: number) =>
    available > 0 ? Math.round((spent / available) * 100) : spent > 0 ? 101 : 0;
  const overallPct = overall ? toPercent(totalExpense, overallAvailable) : 0;
  // Negative when the budget is exceeded; without a budget there is nothing to exceed
  const overallRemaining = overall?.left ?? 0;
  const pace = overall && getBudgetPace(overall, year, month, data.settings.monthlyStartDay);
  const money = (value: number) => formatMoney(value, data.settings.mainCurrency, data.settings.subCurrencies);
  const carriedText = ({ carried }: BudgetStatus) =>
    carried !== 0 && `${carried > 0 ? '+' : ''}${money(carried)} ${t('budgetCarried')}`;
  const todayMarkerPct = useMemo(() => {
    const totalMs = dateRange.end.getTime() - dateRange.start.getTime();
    if (totalMs <= 0) return 50;
    const elapsed = Math.min(totalMs, Math.max(0, Date.now() - dateRange.start.getTime()));
    return Math.round((elapsed / totalMs) * 100);
  }, [dateRange]);

  return (
    <div className="flex flex-col h-full relative">
      {/* Top Header */}
      <div className="surface-bg px-4 pt-3 pb-2 space-y-2 border-b subtle-border">
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 grid grid-cols-3 rounded-xl input-bg p-1 text-xs font-medium">
            {(
              [
                ['stats', t('statsTab')],
                ['budget', t('budgetTab')],
                ['note', t('noteTab')],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`py-1.5 rounded-lg transition cursor-pointer ${
                  subTab === id
                    ? 'bg-expense-fill text-white shadow-xs'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {subTab !== 'budget' && (
            <button
              type="button"
              onClick={() => setShowPeriodSheet(true)}
              aria-label={t('selectPeriod')}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-line-strong text-xs font-semibold text-primary hover:bg-tint cursor-pointer"
            >
              <span>{periodLabels[periodMode].charAt(0)}</span>
              <ChevronDown className="w-3.5 h-3.5 text-secondary" />
            </button>
          )}
        </div>

        {/* Period Navigator */}
        {periodMode === 'period' ? (
          <div className="flex items-center justify-center gap-2 py-1 text-xs">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-2 py-1 rounded input-bg outline-none"
            />
            <span>~</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-2 py-1 rounded input-bg outline-none"
            />
          </div>
        ) : (
          <div className="flex items-center justify-between py-1">
            <button
              type="button"
              aria-label={t('previous')}
              onClick={() => shiftPeriod(-1)}
              className="p-1.5 rounded-lg hover:bg-tint-strong text-secondary cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium capitalize">{periodTitle()}</span>
            <button
              type="button"
              aria-label={t('next')}
              onClick={() => shiftPeriod(1)}
              className="p-1.5 rounded-lg hover:bg-tint-strong text-secondary cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Income vs Exp Switcher; budgets are for expenses only */}
        {subTab !== 'budget' && (
          <div className="grid grid-cols-2 text-center text-sm -mx-4">
            <button
              type="button"
              onClick={() => setTxTypeFilter('income')}
              className={`py-2 border-b-2 transition cursor-pointer ${
                txTypeFilter === 'income'
                  ? 'border-income text-primary font-semibold'
                  : 'border-transparent text-muted'
              }`}
            >
              {t('income')} {formatMoney(totalIncome, data.settings.mainCurrency, data.settings.subCurrencies)}
            </button>
            <button
              type="button"
              onClick={() => setTxTypeFilter('expense')}
              className={`py-2 border-b-2 transition cursor-pointer ${
                txTypeFilter === 'expense'
                  ? 'border-expense text-primary font-semibold'
                  : 'border-transparent text-muted'
              }`}
            >
              {t('expShort')} {formatMoney(totalExpense, data.settings.mainCurrency, data.settings.subCurrencies)}
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))]">
        {subTab === 'stats' && (
          <div>
            {periodMode === 'trend' ? (
              <div className="p-4 space-y-4">
                <div className="surface-bg rounded-2xl p-4 border subtle-border">
                  <div className="text-xs font-semibold text-muted mb-3">
                    {t('periodTrend')} (6 {t('months')})
                  </div>
                  <div className="flex items-end justify-between gap-1 sm:gap-3 pt-4">
                    {trendBars.map((b) => {
                      const maxVal = Math.max(
                        1,
                        ...trendBars.map((x) => Math.max(x.income, x.expense))
                      );
                      const incH = Math.round((b.income / maxVal) * 100);
                      const expH = Math.round((b.expense / maxVal) * 100);
                      return (
                        <div key={b.label} className="flex-1 min-w-0 flex flex-col items-center gap-1.5">
                          <div className="w-full flex items-end justify-center gap-1 h-32">
                            <div
                              style={{ height: `${Math.max(4, incH)}%` }}
                              className="w-3 rounded-t bg-income"
                              title={`${t('income')}: ${b.income}`}
                            />
                            <div
                              style={{ height: `${Math.max(4, expH)}%` }}
                              className="w-3 rounded-t bg-expense"
                              title={`${t('expense')}: ${b.expense}`}
                            />
                          </div>
                          <span className="text-[11px] text-secondary capitalize">{b.label}</span>
                          {/* A finger cannot open the tooltips of the bars */}
                          <span className="text-[10px] sm:text-[11px] leading-tight text-center">
                            <span className="block text-income">{formatWhole(b.income)}</span>
                            <span className="block text-expense">{formatWhole(b.expense)}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Pie Chart with callout labels */}
                {periodMode !== 'list' && (
                  <div className="py-4 px-2 flex flex-col items-center">
                    {pieSlices.length === 0 ? (
                      <div className="py-14 text-sm text-muted">{t('noData')}</div>
                    ) : (
                      <svg viewBox="0 0 360 230" className="w-full max-w-sm h-56 overflow-visible" aria-hidden="true">
                        {pieSlices.map((s) => {
                          const cx = 180;
                          const cy = 115;
                          const r = 74;
                          const pct = Math.round(s.ratio * 1000) / 10;
                          const p1x = cx + (r + 4) * Math.cos(s.midAngle);
                          const p1y = cy + (r + 4) * Math.sin(s.midAngle);
                          const p2x = cx + (r + 22) * Math.cos(s.midAngle);
                          const p2y = cy + (r + 22) * Math.sin(s.midAngle);
                          const isRight = Math.cos(s.midAngle) >= 0;
                          const p3x = isRight ? p2x + 14 : p2x - 14;
                          return (
                            <g
                              key={s.catId}
                              onClick={() => setDrilldown({ title: `${s.icon} ${s.name}`, items: s.items })}
                              className="cursor-pointer hover:opacity-90"
                            >
                              <path
                                d={describeArc(cx, cy, r, s.startAngle, s.endAngle)}
                                fill={s.color}
                                stroke="var(--bg-app)"
                                strokeWidth={1.5}
                              />
                              {pct >= 2 && (
                                <>
                                  <polyline
                                    points={`${p1x},${p1y} ${p2x},${p2y} ${p3x},${p2y}`}
                                    fill="none"
                                    stroke={s.color}
                                    strokeWidth={1.2}
                                  />
                                  <text
                                    x={isRight ? p3x + 4 : p3x - 4}
                                    y={p2y - 2}
                                    textAnchor={isRight ? 'start' : 'end'}
                                    className="text-[10px] font-medium fill-ink"
                                  >
                                    {s.icon} {s.name.length > 10 ? s.name.slice(0, 9) + '…' : s.name}
                                  </text>
                                  <text
                                    x={isRight ? p3x + 4 : p3x - 4}
                                    y={p2y + 10}
                                    textAnchor={isRight ? 'start' : 'end'}
                                    className="text-[9px] fill-ink-muted"
                                  >
                                    {pct.toFixed(1)} %
                                  </text>
                                </>
                              )}
                            </g>
                          );
                        })}
                      </svg>
                    )}
                  </div>
                )}

                {/* Category Breakdown List */}
                <div className="divide-y divide-line border-t subtle-border">
                  {categoryStats.map((cat) => {
                    const pct = activeTotal > 0 ? Math.round((cat.amount / activeTotal) * 100) : 0;
                    return (
                      <div
                        key={cat.catId}
                        {...clickable(() => setDrilldown({ title: `${cat.icon} ${cat.name}`, items: cat.items }))}
                        className="flex items-center justify-between px-4 py-3 hover:bg-tint cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            style={{ backgroundColor: cat.color }}
                            className="w-10 text-center py-0.5 rounded text-[11px] font-bold text-zinc-950 shrink-0"
                          >
                            {pct}%
                          </span>
                          <span className="text-base">{cat.icon}</span>
                          <span className="text-sm font-medium truncate">{cat.name}</span>
                        </div>
                        <span className="text-sm font-medium">
                          {formatMoney(cat.amount, data.settings.mainCurrency, data.settings.subCurrencies)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {subTab === 'budget' && (
          <div className="p-4 space-y-4">
            <div className="surface-bg rounded-2xl p-4 border subtle-border space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs text-muted">{t('remainingMonthly')}</div>
                  <div className={`text-2xl font-bold mt-0.5 ${overallRemaining < 0 ? 'text-expense' : ''}`}>
                    {formatMoney(overallRemaining, data.settings.mainCurrency, data.settings.subCurrencies)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBudgetCatId(null);
                    setBudgetAmountInput(String(overallBudget).replace('.', ','));
                  }}
                  className="px-3 py-1.5 rounded-xl elevated-bg border subtle-border text-xs font-medium text-secondary hover:text-primary cursor-pointer"
                >
                  {t('budgetSetting')} &gt;
                </button>
              </div>

              {/* Overall Progress Bar with Today Marker */}
              <div className="space-y-1.5 pt-2">
                <div className="relative h-5 rounded-lg bg-tint-strong overflow-visible">
                  <div
                    style={{ width: `${Math.min(100, overallPct)}%` }}
                    className={`h-full rounded-lg transition-all ${
                      overallPct > 100 ? 'bg-expense' : 'bg-income'
                    }`}
                  />
                  <div
                    style={{ left: `${todayMarkerPct}%` }}
                    className="absolute -top-5 -translate-x-1/2 flex flex-col items-center"
                  >
                    <span className="px-1.5 py-0.5 rounded bg-zinc-700 text-[9px] text-white">
                      {t('today')}
                    </span>
                    <div className="w-0.5 h-6 bg-zinc-400" />
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-muted">
                  <span>{money(overallAvailable)}</span>
                  <span className="text-income">{formatMoney(totalExpense, data.settings.mainCurrency, data.settings.subCurrencies, false)}</span>
                  <span>{overallPct}%</span>
                </div>
                {overall && carriedText(overall) && <div className="text-xs text-muted">{carriedText(overall)}</div>}
                {pace && (
                  <div className="text-xs text-secondary">
                    {t('budgetPace')
                      .replace('{n}', String(pace.daysLeft))
                      .replace('{week}', money(pace.perWeek))
                      .replace('{day}', money(pace.perDay))}
                    {pace.isFast && <div className="text-amber-300 light:text-amber-800">{t('budgetFast')}</div>}
                  </div>
                )}
              </div>
            </div>

            <div className="surface-bg rounded-2xl px-4 py-3 border subtle-border flex flex-wrap items-center gap-3">
              <label className="flex flex-1 basis-56 items-start gap-3 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={data.settings.carryOver}
                  onChange={(e) => updateSettings({ carryOver: e.target.checked })}
                  className="w-4 h-4 mt-0.5 accent-expense"
                />
                <span>
                  {t('budgetCarry')}
                  <span className="block text-xs text-muted">{t('budgetCarryInfo')}</span>
                </span>
              </label>
              <button
                type="button"
                onClick={() => setIsSuggesting(true)}
                className="px-3 py-1.5 rounded-xl elevated-bg border subtle-border text-xs font-medium text-secondary hover:text-primary cursor-pointer"
              >
                {t('budgetSuggest')}
              </button>
            </div>

            {/* Per-category budgets */}
            <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border overflow-hidden">
              {data.categories
                .filter((c) => !c.parentId && c.type === 'expense')
                .map((cat) => {
                  const spent = periodTxs
                    .filter((tx) => tx.type === 'expense' && tx.categoryId === cat.id)
                    .reduce((s, tx) => s + tx.mainAmount, 0);
                  const status = budgets.get(cat.id);
                  const bgt = status?.amount ?? 0;
                  const pct = status ? toPercent(spent, status.available) : 0;
                  return (
                    <div
                      key={cat.id}
                      {...clickable(() => {
                        setEditingBudgetCatId(cat.id);
                        setBudgetAmountInput(String(bgt).replace('.', ','));
                      })}
                      className="px-4 py-3 hover:bg-tint cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-sm">
                        <span className="flex items-center gap-2 font-medium">
                          <span>{cat.icon}</span>
                          <span>{cat.name}</span>
                        </span>
                        <div className="text-right">
                          <span className="font-medium">
                            {formatMoney(spent, data.settings.mainCurrency, data.settings.subCurrencies, false)}
                          </span>
                          {bgt > 0 && (
                            <span className="text-xs text-muted ml-1">
                              / {formatMoney(status?.available ?? 0, data.settings.mainCurrency, data.settings.subCurrencies, false)} ({pct}%)
                            </span>
                          )}
                        </div>
                      </div>
                      {bgt > 0 && (
                        <div className="h-1.5 rounded-full bg-tint-strong overflow-hidden">
                          <div
                            style={{ width: `${Math.min(100, pct)}%` }}
                            className={`h-full rounded-full ${
                              pct > 100 ? 'bg-expense' : 'bg-income'
                            }`}
                          />
                        </div>
                      )}
                      {status && carriedText(status) && <div className="text-xs text-muted">{carriedText(status)}</div>}
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {subTab === 'note' && (
          <div>
            <div className="grid grid-cols-12 px-4 py-2 text-xs text-muted border-b subtle-border surface-bg">
              <div className="col-span-6">{t('note')}</div>
              {(
                [
                  ['count', 'col-span-2 justify-center'],
                  ['amount', 'col-span-4 justify-end'],
                ] as const
              ).map(([column, position]) => (
                <button
                  key={column}
                  type="button"
                  aria-pressed={noteSortBy === column}
                  onClick={() => setNoteSortBy(column)}
                  className={`${position} flex items-center gap-1 cursor-pointer ${
                    noteSortBy === column ? 'text-expense' : 'hover:text-primary'
                  }`}
                >
                  {noteSortBy === column && <ArrowUpDown className="w-3.5 h-3.5" />}
                  <span>{t(column)}</span>
                </button>
              ))}
            </div>
            <div className="divide-y divide-line">
              {noteStats.length === 0 ? (
                <div className="py-16 text-center text-sm text-muted">{t('noData')}</div>
              ) : (
                noteStats.map((row) => (
                  <div
                    key={row.note}
                    {...clickable(() => setDrilldown({ title: row.note, items: row.items }))}
                    className="grid grid-cols-12 items-center px-4 py-3 hover:bg-tint cursor-pointer text-sm"
                  >
                    <div className="col-span-6 truncate font-medium">{row.note}</div>
                    <div className="col-span-2 text-center text-secondary">{row.count}</div>
                    <div className="col-span-4 text-right font-medium">
                      {formatMoney(row.amount, data.settings.mainCurrency, data.settings.subCurrencies)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Period Dropdown Sheet */}
      {showPeriodSheet && (
        <Dialog
          label={t('selectPeriod')}
          onClose={() => setShowPeriodSheet(false)}
          closeOnOverlay
          overlayClassName="fixed inset-0 z-50 bg-black/60 flex items-end justify-center"
          className="w-full max-w-md surface-bg rounded-t-2xl p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] space-y-1 border-t subtle-border"
        >
          {(Object.entries(periodLabels) as Array<[StatsPeriodMode, string]>).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setPeriodMode(mode);
                setShowPeriodSheet(false);
              }}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm cursor-pointer ${
                periodMode === mode ? 'text-expense bg-expense/10 font-semibold' : 'hover:bg-tint'
              }`}
            >
              <span>{label}</span>
              {periodMode === mode && <span>✓</span>}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowPeriodSheet(false)}
            className="w-full py-3 mt-1 rounded-xl elevated-bg text-sm font-medium cursor-pointer"
          >
            {t('cancel')}
          </button>
        </Dialog>
      )}

      {/* Drilldown Modal */}
      {drilldown && (
        <Dialog
          label={drilldown.title}
          onClose={() => setDrilldown(null)}
          closeOnOverlay
          overlayClassName="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center"
          className="w-full max-w-md max-h-[75vh] pb-[env(safe-area-inset-bottom)] sm:pb-0 surface-bg rounded-t-2xl sm:rounded-2xl border subtle-border flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b subtle-border">
            <span className="font-semibold text-sm">{drilldown.title}</span>
            <button type="button" aria-label={t('close')} onClick={() => setDrilldown(null)} className="p-1 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="overflow-y-auto divide-y divide-line">
            {drilldown.items.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <div>
                  <div className="font-medium">{tx.note || drilldown.title}</div>
                  <div className="text-xs text-muted">{toDayKey(tx.date)}</div>
                </div>
                <span className={tx.type === 'income' ? 'text-income' : 'text-expense'}>
                  {formatMoney(tx.mainAmount, data.settings.mainCurrency, data.settings.subCurrencies)}
                </span>
              </div>
            ))}
          </div>
        </Dialog>
      )}

      {isSuggesting && <BudgetSuggestDialog onClose={() => setIsSuggesting(false)} />}

      {/* Budget Edit Modal */}
      {editingBudgetCatId !== undefined && (
        <Dialog
          label={t('budgetSetting')}
          onClose={() => setEditingBudgetCatId(undefined)}
          overlayClassName="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          className="w-full max-w-xs surface-bg rounded-2xl p-4 space-y-3 border subtle-border"
        >
          <div className="text-sm font-semibold">{t('budgetSetting')}</div>
          <input
            type="text"
            inputMode="decimal"
            aria-label={t('amount')}
            value={budgetAmountInput}
            onChange={(e) => setBudgetAmountInput(e.target.value)}
            className="w-full px-3 py-2 rounded-xl input-bg text-sm outline-none"
            autoFocus
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingBudgetCatId(undefined)}
              className="flex-1 py-2 rounded-xl elevated-bg text-sm cursor-pointer"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              disabled={budgetAmount === null || budgetAmount < 0}
              onClick={() => {
                const amt = budgetAmount ?? 0;
                const existing = data.budgets.find((b) => b.categoryId === editingBudgetCatId);
                if (amt > 0) {
                  upsertBudget({
                    id: existing?.id ?? uid(),
                    categoryId: editingBudgetCatId,
                    period: 'monthly',
                    amount: amt,
                  });
                } else if (existing) {
                  deleteBudget(existing.id);
                }
                setEditingBudgetCatId(undefined);
              }}
              className="flex-1 py-2 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {t('save')}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
};
