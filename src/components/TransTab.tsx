import React, { useCallback, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Filter,
  Image as ImageIcon,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { fold } from '../i18n/defaultNames';
import { useT } from '../i18n/translations';
import type { Bookmark, Transaction, TransSubTab } from '../types/finance';
import { getFlow } from '../utils/accounting';
import { clickable } from '../utils/a11y';
import {
  formatDateHeader,
  formatMoney,
  formatMonthTitle,
  getFinancialMonthOf,
  getFinancialMonthRange,
  isInDays,
  round2,
  toDateOnly,
  toDayKey,
} from '../utils/format';
import { BookmarkModal } from './BookmarkModal';
import { ReceiptImage } from './ReceiptImage';
import { TransactionModal } from './TransactionModal';

export const TransTab: React.FC = () => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  const lang = data.settings.language;

  const [currentMonth] = useState(() => getFinancialMonthOf(new Date(), data.settings.monthlyStartDay));
  const [year, setYear] = useState(currentMonth.year);
  const [month, setMonth] = useState(currentMonth.month);
  const [subTab, setSubTab] = useState<TransSubTab>('daily');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchesAllTime, setSearchesAllTime] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense' | 'transfer'>('all');
  const [filterAccountId, setFilterAccountId] = useState<string>('all');
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<string | null>(null);

  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [creatingTx, setCreatingTx] = useState(false);
  const [prefillBookmark, setPrefillBookmark] = useState<Bookmark | null>(null);
  const [prefillDate, setPrefillDate] = useState<string | undefined>(undefined);
  const [showBookmarks, setShowBookmarks] = useState(false);

  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);
  const accMap = useMemo(() => new Map(data.accounts.map((a) => [a.id, a])), [data.accounts]);

  const { start, end } = useMemo(
    () => getFinancialMonthRange(year, month, data.settings.monthlyStartDay),
    [year, month, data.settings.monthlyStartDay]
  );

  const query = fold(searchQuery.trim());
  // The calendar and the year table show one period only
  const isAllTime = searchOpen && searchesAllTime && query !== '' && subTab !== 'calendar' && subTab !== 'monthly';

  /** What the lists show: the selected month, or all matches of a search in all time. */
  const monthTransactions = useMemo(() => {
    const isInMonth = isInDays(start, end);
    return data.transactions
      .filter((tx) => {
        if (!isAllTime && !isInMonth(tx.date)) return false;
        if (filterType !== 'all' && tx.type !== filterType) return false;
        if (filterAccountId !== 'all' && tx.accountId !== filterAccountId && tx.toAccountId !== filterAccountId) {
          return false;
        }
        if (query) {
          const names = [
            catMap.get(tx.categoryId ?? '')?.name,
            catMap.get(tx.subcategoryId ?? '')?.name,
            accMap.get(tx.accountId)?.name,
            accMap.get(tx.toAccountId ?? '')?.name,
          ];
          const text = [tx.note, tx.description, ...names, ...tx.tags].filter(Boolean).join(' ');
          if (!fold(text).includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [data.transactions, start, end, filterType, filterAccountId, query, isAllTime, catMap, accMap]);

  /** The fee of a transfer belongs to its source account, so it does not count when only the target is shown. */
  const flowOf = useCallback(
    (tx: Transaction) =>
      filterAccountId !== 'all' && tx.accountId !== filterAccountId ? { income: 0, expense: 0 } : getFlow(tx),
    [filterAccountId]
  );

  const monthTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    let fees = 0;
    for (const tx of monthTransactions) {
      const flow = flowOf(tx);
      income += flow.income;
      expense += flow.expense;
      if (tx.type === 'transfer') fees += flow.expense;
    }
    return { income: round2(income), expense: round2(expense), fees: round2(fees), total: round2(income - expense) };
  }, [monthTransactions, flowOf]);

  // Group by date YYYY-MM-DD for Daily view
  const groupedByDay = useMemo(() => {
    const map = new Map<string, { dayIncome: number; dayExpense: number; items: Transaction[] }>();
    for (const tx of monthTransactions) {
      const key = toDayKey(tx.date);
      const entry = map.get(key) ?? { dayIncome: 0, dayExpense: 0, items: [] };
      const flow = flowOf(tx);
      entry.dayIncome += flow.income;
      entry.dayExpense += flow.expense;
      entry.items.push(tx);
      map.set(key, entry);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [monthTransactions, flowOf]);

  // Annual 12-month breakdown for Monthly sub-tab
  const yearlyMonths = useMemo(() => {
    const rows = Array.from({ length: 12 }, (_, idx) => ({
      monthIdx: idx,
      income: 0,
      expense: 0,
    }));
    for (const tx of data.transactions) {
      const fin = getFinancialMonthOf(new Date(`${toDayKey(tx.date)}T12:00:00`), data.settings.monthlyStartDay);
      if (fin.year !== year) continue;
      const flow = getFlow(tx);
      rows[fin.month].income += flow.income;
      rows[fin.month].expense += flow.expense;
    }
    return rows;
  }, [data.transactions, year, data.settings.monthlyStartDay]);

  // Calendar grid for the days of the selected financial month
  const calendarDays = useMemo(() => {
    // Monday-first (0..6)
    const startPad = (start.getDay() + 6) % 7;
    const cells: Array<{ dateKey: string | null; label: string }> = [];
    for (let i = 0; i < startPad; i++) cells.push({ dateKey: null, label: '' });
    const monthName = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-US', { month: 'short' });
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      // The grid can span two months: name the month where it starts and where it changes
      const showMonth = start.getDate() !== 1 && (d.getTime() === start.getTime() || d.getDate() === 1);
      cells.push({
        dateKey: toDateOnly(d),
        label: showMonth ? `${d.getDate()} ${monthName.format(d)}` : String(d.getDate()),
      });
    }
    return cells;
  }, [start, end, lang]);

  const dailyTotalsLookup = useMemo(() => {
    const map = new Map<string, { income: number; expense: number }>();
    for (const tx of monthTransactions) {
      const key = toDayKey(tx.date);
      const cur = map.get(key) ?? { income: 0, expense: 0 };
      const flow = flowOf(tx);
      cur.income += flow.income;
      cur.expense += flow.expense;
      map.set(key, cur);
    }
    return map;
  }, [monthTransactions, flowOf]);

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
    setSelectedCalendarDay(null);
  };

  /** The year table shows a whole year, so there the arrows move by one. */
  const step = subTab === 'monthly' ? 12 : 1;
  const periodTitle = isAllTime ? t('allTime') : subTab === 'monthly' ? String(year) : formatMonthTitle(year, month, lang);

  const renderTxRow = (tx: Transaction) => {
    const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
    const sub = tx.subcategoryId ? catMap.get(tx.subcategoryId) : undefined;
    const acc = accMap.get(tx.accountId);
    const toAcc = tx.toAccountId ? accMap.get(tx.toAccountId) : undefined;

    const amountColor =
      tx.type === 'income'
        ? 'text-income'
        : tx.type === 'expense'
          ? 'text-expense'
          : 'text-primary';

    const instBadge =
      tx.installmentIndex && tx.installmentTotal
        ? `(${tx.installmentIndex}/${tx.installmentTotal})`
        : '';

    return (
      <div
        key={tx.id}
        {...clickable(() => setEditingTx(tx))}
        className="flex items-center justify-between px-4 py-2.5 hover:bg-tint cursor-pointer transition gap-3"
      >
        {/* Left Category */}
        <div className="w-24 sm:w-28 shrink-0 flex items-center gap-1.5 min-w-0">
          <span className="text-base shrink-0">{cat?.icon ?? (tx.type === 'transfer' ? '🔁' : '📌')}</span>
          <div className="min-w-0">
            <div className="text-xs text-secondary truncate">
              {tx.type === 'transfer' ? t('transfer') : cat?.name ?? ''}
            </div>
            {sub && <div className="text-[10px] text-muted truncate">{sub.name}</div>}
          </div>
        </div>

        {/* Center Note + Account */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {tx.isImportant && (
              <span className="px-1 rounded bg-expense/20 text-expense text-[10px] font-bold shrink-0">
                !
              </span>
            )}
            <span className="text-sm font-medium text-primary truncate">
              {tx.note || (tx.type === 'transfer' ? t('transfer') : cat?.name ?? '')}
              {instBadge && <span className="text-secondary ml-1 font-normal">{instBadge}</span>}
            </span>
            {tx.photoUrl && <ImageIcon className="w-3.5 h-3.5 text-muted shrink-0" />}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted truncate">
            <span>
              {acc?.name ?? ''}
              {toAcc ? ` → ${toAcc.name}` : ''}
            </span>
            {tx.tags.length > 0 && (
              <span className="text-income truncate">
                {tx.tags.map((tg) => `#${tg}`).join(' ')}
              </span>
            )}
          </div>
        </div>

        {/* Right Amount */}
        <div className="text-right shrink-0">
          <div className={`text-sm font-medium ${amountColor}`}>
            {formatMoney(tx.mainAmount, data.settings.mainCurrency, data.settings.subCurrencies)}
          </div>
          {tx.currency !== data.settings.mainCurrency && (
            <div className="text-[10px] text-muted">
              {formatMoney(tx.amount, tx.currency, data.settings.subCurrencies)}
            </div>
          )}
          {tx.type === 'transfer' && tx.feeAmount > 0 && (
            <div className="text-[10px] text-muted">
              + {formatMoney(tx.feeAmount, data.settings.mainCurrency, data.settings.subCurrencies)} {t('fees')}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full relative">
      {/* Top Header */}
      <div className="surface-bg px-4 pt-3 pb-2 space-y-2 border-b subtle-border">
        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-label={t('search')}
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen((v) => !v)}
            className={`p-1.5 rounded-lg hover:bg-tint-strong cursor-pointer ${
              searchOpen ? 'text-expense' : 'text-secondary'
            }`}
          >
            <Search className="w-5 h-5" />
          </button>
          <h1 className="text-base font-semibold">{t('navTrans')}</h1>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t('bookmark')}
              onClick={() => setShowBookmarks(true)}
              className="p-1.5 rounded-lg text-secondary hover:text-amber-400 hover:bg-tint-strong cursor-pointer"
            >
              <Star className="w-5 h-5" />
            </button>
            <button
              type="button"
              aria-label={t('filter')}
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen((v) => !v)}
              className={`p-1.5 rounded-lg hover:bg-tint-strong cursor-pointer ${
                filterType !== 'all' || filterAccountId !== 'all'
                  ? 'text-expense'
                  : 'text-secondary'
              }`}
            >
              <Filter className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search Input */}
        {searchOpen && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl input-bg">
            <Search className="w-4 h-4 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`${t('search')}...`}
              className="flex-1 bg-transparent text-sm outline-none"
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={t('clear')}
                onClick={() => setSearchQuery('')}
                className="text-muted hover:text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              aria-pressed={searchesAllTime}
              onClick={() => setSearchesAllTime((v) => !v)}
              className={`shrink-0 px-2 py-0.5 rounded-full border text-xs cursor-pointer ${
                searchesAllTime ? 'border-expense bg-expense/15 text-expense' : 'border-line-strong text-secondary'
              }`}
            >
              {t('allTime')}
            </button>
          </div>
        )}

        {/* Filter Bar */}
        {filterOpen && (
          <div className="flex flex-wrap items-center gap-2 py-1 text-xs">
            {(['all', 'income', 'expense', 'transfer'] as const).map((ft) => (
              <button
                key={ft}
                type="button"
                onClick={() => setFilterType(ft)}
                className={`px-2.5 py-1 rounded-full border cursor-pointer ${
                  filterType === ft
                    ? 'border-expense bg-expense/15 text-expense'
                    : 'border-line-strong text-secondary'
                }`}
              >
                {ft === 'all' ? t('all') : t(ft)}
              </button>
            ))}
            <select
              value={filterAccountId}
              onChange={(e) => setFilterAccountId(e.target.value)}
              className="px-2.5 py-1 rounded-full input-bg text-secondary outline-none border border-line-strong"
            >
              <option value="all">{t('account')}: {t('all')}</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Period Navigator */}
        <div className="flex items-center justify-between py-1">
          <button
            type="button"
            aria-label={t('previous')}
            disabled={isAllTime}
            onClick={() => shiftMonth(-step)}
            className="p-1.5 rounded-lg hover:bg-tint-strong text-secondary cursor-pointer disabled:opacity-30"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="text-sm font-medium capitalize">{periodTitle}</span>
          <button
            type="button"
            aria-label={t('next')}
            disabled={isAllTime}
            onClick={() => shiftMonth(step)}
            className="p-1.5 rounded-lg hover:bg-tint-strong text-secondary cursor-pointer disabled:opacity-30"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-5 text-xs font-medium -mx-4 px-2">
          {(
            [
              ['daily', t('daily')],
              ['calendar', t('calendar')],
              ['monthly', t('monthly')],
              ['summary', t('summary')],
              ['description', t('description')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`py-2 text-center border-b-2 transition cursor-pointer ${
                subTab === id
                  ? 'border-expense text-primary'
                  : 'border-transparent text-muted hover:text-secondary'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Income / Exp / Total Strip */}
      <div className="grid grid-cols-3 text-center py-2 surface-bg border-b subtle-border text-xs">
        <div>
          <div className="text-muted">{t('income')}</div>
          <div className="text-income font-semibold mt-0.5">
            {formatMoney(monthTotals.income, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
        <div>
          <div className="text-muted">{t('expShort')}</div>
          <div className="text-expense font-semibold mt-0.5">
            {formatMoney(monthTotals.expense, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
        <div>
          <div className="text-muted">{t('total')}</div>
          <div className="text-primary font-semibold mt-0.5">
            {formatMoney(monthTotals.total, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto pb-[calc(9rem+env(safe-area-inset-bottom))] md:pb-24">
        {subTab === 'daily' && (
          <div className="divide-y divide-line">
            {groupedByDay.length === 0 ? (
              <div className="py-16 text-center text-sm text-muted">{t('noData')}</div>
            ) : (
              groupedByDay.map(([dayKey, group]) => {
                const { dayNum, weekday } = formatDateHeader(dayKey + 'T12:00:00', lang);
                return (
                  <div key={dayKey} className="app-bg">
                    <div className="flex items-center justify-between px-4 py-2 bg-strip border-b subtle-border">
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-bold text-primary">{dayNum}</span>
                        <span className="px-1.5 py-0.5 rounded bg-tint-strong text-[11px] text-secondary">
                          {weekday}
                        </span>
                        {isAllTime && (
                          <span className="text-xs text-secondary capitalize">
                            {formatMonthTitle(Number(dayKey.slice(0, 4)), Number(dayKey.slice(5, 7)) - 1, lang)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-6 text-xs font-medium">
                        <span className="text-income">
                          {formatMoney(group.dayIncome, data.settings.mainCurrency, data.settings.subCurrencies)}
                        </span>
                        <span className="text-expense">
                          {formatMoney(group.dayExpense, data.settings.mainCurrency, data.settings.subCurrencies)}
                        </span>
                      </div>
                    </div>
                    <div className="divide-y divide-line">
                      {group.items.map(renderTxRow)}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {subTab === 'calendar' && (
          <div className="p-3 space-y-3">
            <div className="grid grid-cols-7 text-center text-[11px] text-muted pb-1">
              {t('weekdaysShort').split(' ').map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarDays.map((cell, idx) => {
                if (!cell.dateKey) {
                  return <div key={`pad-${idx}`} className="h-16 rounded-lg bg-tint" />;
                }
                const totals = dailyTotalsLookup.get(cell.dateKey);
                const isSelected = selectedCalendarDay === cell.dateKey;
                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    onClick={() => setSelectedCalendarDay(cell.dateKey)}
                    onDoubleClick={() => {
                      setPrefillDate(cell.dateKey ?? undefined);
                      setCreatingTx(true);
                    }}
                    className={`h-16 p-1 rounded-lg border text-left flex flex-col justify-between cursor-pointer transition ${
                      isSelected
                        ? 'border-expense bg-expense/10'
                        : 'border-line-strong surface-bg hover:bg-tint'
                    }`}
                  >
                    <span className="text-[11px] font-semibold text-secondary">{cell.label}</span>
                    <div className="text-[9px] leading-tight truncate space-y-0.5">
                      {totals && totals.income > 0 && (
                        <div className="text-income truncate">
                          +{totals.income.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}
                        </div>
                      )}
                      {totals && totals.expense > 0 && (
                        <div className="text-expense truncate">
                          -{totals.expense.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedCalendarDay && (
              <div className="surface-bg rounded-xl border subtle-border overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2 border-b subtle-border text-xs">
                  <span className="font-semibold">{selectedCalendarDay}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPrefillDate(selectedCalendarDay);
                      setCreatingTx(true);
                    }}
                    className="text-expense font-medium cursor-pointer"
                  >
                    + {t('add')}
                  </button>
                </div>
                <div className="divide-y divide-line">
                  {monthTransactions
                    .filter((tx) => toDayKey(tx.date) === selectedCalendarDay)
                    .map(renderTxRow)}
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === 'monthly' && (
          <div className="divide-y divide-line">
            {yearlyMonths.map((row) => {
              const net = round2(row.income - row.expense);
              const isActive = row.monthIdx === month;
              return (
                <button
                  key={row.monthIdx}
                  type="button"
                  onClick={() => {
                    setMonth(row.monthIdx);
                    setSubTab('daily');
                  }}
                  className={`w-full flex items-center justify-between px-4 py-3 text-sm hover:bg-tint cursor-pointer ${
                    isActive ? 'bg-expense/5' : ''
                  }`}
                >
                  <span className="font-medium capitalize w-24 text-left">
                    {formatMonthTitle(year, row.monthIdx, lang)}
                  </span>
                  <span className="text-income text-xs">
                    {formatMoney(row.income, data.settings.mainCurrency, data.settings.subCurrencies)}
                  </span>
                  <span className="text-expense text-xs">
                    {formatMoney(row.expense, data.settings.mainCurrency, data.settings.subCurrencies)}
                  </span>
                  <span className="text-primary text-xs font-semibold">
                    {formatMoney(net, data.settings.mainCurrency, data.settings.subCurrencies)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {subTab === 'summary' && (
          <div className="p-4 space-y-4">
            <div className="surface-bg rounded-2xl p-4 border subtle-border space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">
                {periodTitle} — {t('summary')}
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-secondary">{t('income')}</span>
                <span className="text-income font-semibold">
                  {formatMoney(monthTotals.income, data.settings.mainCurrency, data.settings.subCurrencies)}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-secondary">{t('expense')}</span>
                <span className="text-expense font-semibold">
                  {formatMoney(monthTotals.expense, data.settings.mainCurrency, data.settings.subCurrencies)}
                </span>
              </div>
              {monthTotals.fees > 0 && (
                <div className="flex justify-between text-xs text-muted">
                  <span>{t('transferFeesIncluded')}</span>
                  <span>{formatMoney(monthTotals.fees, data.settings.mainCurrency, data.settings.subCurrencies)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm pt-2 border-t subtle-border">
                <span className="font-medium">{t('total')}</span>
                <span className="font-bold">
                  {formatMoney(monthTotals.total, data.settings.mainCurrency, data.settings.subCurrencies)}
                </span>
              </div>
            </div>

            <div className="surface-bg rounded-2xl p-4 border subtle-border space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted mb-2">
                {t('accountsTitle')}
              </div>
              {data.accounts.map((acc) => {
                const flows = monthTransactions.filter((tx) => tx.accountId === acc.id).map(getFlow);
                const spent = flows.reduce((s, flow) => s + flow.expense, 0);
                const inc = flows.reduce((s, flow) => s + flow.income, 0);
                if (spent === 0 && inc === 0) return null;
                return (
                  <div key={acc.id} className="flex items-center justify-between text-sm py-1">
                    <span>{acc.name}</span>
                    <div className="flex gap-4 text-xs">
                      <span className="text-income">
                        +{formatMoney(inc, data.settings.mainCurrency, data.settings.subCurrencies)}
                      </span>
                      <span className="text-expense">
                        -{formatMoney(spent, data.settings.mainCurrency, data.settings.subCurrencies)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {subTab === 'description' && (
          <div className="divide-y divide-line">
            {monthTransactions.filter((tx) => tx.description || tx.photoUrl || tx.tags.length > 0).length === 0 ? (
              <div className="py-16 text-center text-sm text-muted">{t('noData')}</div>
            ) : (
              monthTransactions
                .filter((tx) => tx.description || tx.photoUrl || tx.tags.length > 0)
                .map((tx) => (
                  <div
                    key={tx.id}
                    {...clickable(() => setEditingTx(tx))}
                    className="px-4 py-3 hover:bg-tint cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs text-muted">
                      <span>{toDayKey(tx.date)}</span>
                      <span className={tx.type === 'income' ? 'text-income' : 'text-expense'}>
                        {formatMoney(tx.mainAmount, data.settings.mainCurrency, data.settings.subCurrencies)}
                      </span>
                    </div>
                    <div className="text-sm font-medium">{tx.note}</div>
                    {tx.description && <div className="text-xs text-secondary">{tx.description}</div>}
                    {tx.photoUrl && (
                      <ReceiptImage photoUrl={tx.photoUrl} className="w-16 h-16 rounded-lg mt-1" />
                    )}
                  </div>
                ))
            )}
          </div>
        )}
      </div>

      {/* Red + FAB */}
      <button
        type="button"
        onClick={() => {
          setPrefillBookmark(null);
          setPrefillDate(undefined);
          setCreatingTx(true);
        }}
        className="absolute bottom-[calc(5rem+env(safe-area-inset-bottom))] right-5 md:bottom-6 sm:right-6 w-14 h-14 rounded-full bg-expense-fill hover:opacity-90 text-white shadow-xl flex items-center justify-center active:scale-95 transition z-30 cursor-pointer"
        aria-label={t('addTransaction')}
      >
        <Plus className="w-7 h-7" />
      </button>

      {/* Modals */}
      {(creatingTx || editingTx) && (
        <TransactionModal
          initialTx={editingTx}
          initialBookmark={prefillBookmark}
          initialDate={prefillDate}
          onClose={() => {
            setCreatingTx(false);
            setEditingTx(null);
            setPrefillBookmark(null);
            setPrefillDate(undefined);
          }}
        />
      )}

      {showBookmarks && (
        <BookmarkModal
          onClose={() => setShowBookmarks(false)}
          onSelectBookmark={(bm) => {
            setShowBookmarks(false);
            setPrefillBookmark(bm);
            setCreatingTx(true);
          }}
        />
      )}
    </div>
  );
};
