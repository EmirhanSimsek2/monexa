import React, { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { foldText } from '../utils/importExport';
import { useT } from '../i18n/translations';
import type { Transaction, TransactionType } from '../types/finance';
import { getFlow } from '../utils/accounting';
import { formatDay, formatMoney, round2, toDayKey } from '../utils/format';
import type { BulkChanges } from '../utils/edits';
import { CategoryOptions } from './CategoryOptions';
import { TransactionModal } from './TransactionModal';

const PAGE_SIZE = 200;
type SortKey = 'date' | 'amount' | 'category' | 'account' | 'note';

/** All entries in one table, to find, check and change many of them with the keyboard. */
export const EntriesTable: React.FC = () => {
  const { data, changeTransactions, deleteTransactions } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const { settings } = data;

  const [query, setQuery] = useState('');
  const [type, setType] = useState<TransactionType | ''>('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; isUp: boolean }>({ key: 'date', isUp: false });
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** The row of the keyboard, and where a selection with Shift began. */
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [tag, setTag] = useState('');
  const [message, setMessage] = useState('');
  const pointerRef = useRef('');
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const accounts = useMemo(() => new Map(data.accounts.map((a) => [a.id, a.name])), [data.accounts]);
  const categories = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);

  const rows = useMemo(() => {
    const words = foldText(query).split(/\s+/).filter(Boolean);
    return data.transactions
      .map((tx) => {
        const main = categories.get(tx.categoryId ?? '');
        const sub = categories.get(tx.subcategoryId ?? '');
        return {
          tx,
          day: toDayKey(tx.date),
          category: main ? `${main.name}${sub ? ` › ${sub.name}` : ''}` : '',
          icon: main?.icon ?? '',
          account: `${accounts.get(tx.accountId) ?? ''}${tx.toAccountId ? ` → ${accounts.get(tx.toAccountId) ?? ''}` : ''}`,
        };
      })
      .filter(({ tx, day, category, account }) => {
        if (type && tx.type !== type) return false;
        if (accountId && tx.accountId !== accountId && tx.toAccountId !== accountId) return false;
        if (categoryId && tx.categoryId !== categoryId && tx.subcategoryId !== categoryId) return false;
        if ((from && day < from) || (to && day > to)) return false;
        if (!words.length) return true;
        const text = foldText(
          [
            tx.note,
            tx.description,
            category,
            account,
            ...tx.tags,
            tx.amount,
            tx.amount.toFixed(2).replace('.', ','),
            formatMoney(tx.amount, tx.currency, undefined, false),
          ].join(' ')
        );
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => {
        const byDay = b.day.localeCompare(a.day) || b.tx.createdAt.localeCompare(a.tx.createdAt);
        const order = {
          date: () => -byDay,
          amount: () => a.tx.mainAmount - b.tx.mainAmount,
          category: () => a.category.localeCompare(b.category, lang),
          account: () => a.account.localeCompare(b.account, lang),
          note: () => a.tx.note.localeCompare(b.tx.note, lang),
        }[sort.key]();
        return (sort.isUp ? order : -order) || byDay;
      });
  }, [data.transactions, categories, accounts, query, type, accountId, categoryId, from, to, sort, lang]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, { tx }) => {
          const { income, expense } = getFlow(tx);
          return { income: sum.income + income, expense: sum.expense + expense };
        },
        { income: 0, expense: 0 }
      ),
    [rows]
  );
  const shown = rows.slice(0, limit);
  // A filter, the order or the page can hide a selected row; what is not in the table is not changed
  const chosen = shown.filter(({ tx }) => selected.has(tx.id));
  const chosenIds = () => new Set(chosen.map(({ tx }) => tx.id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const selectRange = (toId: string, fromId = anchorId ?? cursorId ?? toId) => {
    const end = shown.findIndex(({ tx }) => tx.id === toId);
    const from = shown.findIndex(({ tx }) => tx.id === fromId);
    const start = from < 0 ? end : from; // the row it began at may be gone
    if (end < 0) return;
    if (from < 0) setAnchorId(toId);
    const range = shown.slice(Math.min(start, end), Math.max(start, end) + 1);
    setSelected(new Set(range.map(({ tx }) => tx.id)));
  };
  const goTo = (index: number, extend: boolean) => {
    const row = shown[Math.max(0, Math.min(shown.length - 1, index))];
    if (!row) return;
    if (extend) {
      const isShown = (id: string | null) => shown.some(({ tx }) => tx.id === id);
      const start = isShown(anchorId) ? anchorId! : isShown(cursorId) ? cursorId! : row.tx.id;
      setAnchorId(start);
      selectRange(row.tx.id, start);
    } else {
      setAnchorId(null);
    }
    setCursorId(row.tx.id);
    bodyRef.current?.querySelector(`[data-id="${CSS.escape(row.tx.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const describe = ({ tx, day, category }: (typeof rows)[number]) =>
    [formatDay(day, lang, true), tx.note || category, formatMoney(tx.amount, tx.currency, settings.subCurrencies)]
      .filter(Boolean)
      .join(' · ');
  const removeChosen = (fallbackId?: string | null) => {
    const ids = chosen.length ? chosenIds() : new Set(fallbackId ? [fallbackId] : []);
    const [first] = shown.filter(({ tx }) => ids.has(tx.id));
    if (!first) return;
    const question =
      ids.size === 1
        ? t('deleteConfirm').replace('{name}', describe(first))
        : t('tableDeleteConfirm').replace('{n}', String(ids.size));
    if (!window.confirm(question)) return;
    deleteTransactions(ids);
    setSelected(new Set());
    // Stay at this place, so several can be deleted one after another
    const index = shown.findIndex(({ tx }) => ids.has(tx.id));
    const rest = shown.filter(({ tx }) => !ids.has(tx.id));
    setCursorId((rest[index] ?? rest[rest.length - 1])?.tx.id ?? null);
    setAnchorId(null);
    setMessage('');
  };
  /** `target` names what the entries get. */
  const change = (changes: BulkChanges, target: string, fits: (tx: Transaction) => boolean) => {
    const question = t('tableBulkConfirm').replace('{n}', String(chosen.length)).replace('{target}', target);
    if (!chosen.length || !window.confirm(question)) return;
    changeTransactions(chosenIds(), changes);
    const skipped = chosen.filter(({ tx }) => !fits(tx)).length;
    setMessage(skipped ? t('tableNoSkipped').replace('{n}', String(skipped)) : '');
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return; // a checkbox handles its own keys
    const index = shown.findIndex(({ tx }) => tx.id === cursorId);
    const steps: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, PageDown: index + 15, PageUp: index - 15, Home: 0, End: shown.length - 1 };
    if (e.key in steps) goTo(steps[e.key], e.shiftKey);
    else if (e.key === ' ' && index >= 0) toggle(shown[index].tx.id);
    else if (e.key === 'Enter' && index >= 0) setEditing(shown[index].tx);
    else if (e.key === 'Delete') removeChosen(index >= 0 ? cursorId : null);
    else if (e.key === 'Escape') setSelected(new Set());
    else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) setSelected(new Set(shown.map(({ tx }) => tx.id)));
    else return;
    e.preventDefault();
  };

  /** The whole cell chooses the row, not only the small box. */
  const boxClass = 'flex items-center h-9 pointer-coarse:h-11 pl-4 pr-1 cursor-pointer';
  const fieldClass = 'px-3 py-2 rounded-xl input-bg text-sm outline-none min-w-0';
  const buttonClass = 'px-3 py-2 rounded-xl elevated-bg border subtle-border text-xs font-semibold cursor-pointer hover:bg-tint';
  const money = (value: number) => formatMoney(value, settings.mainCurrency, settings.subCurrencies);
  const header = (key: SortKey, label: string, align = 'text-left') => (
    <th className={`px-3 font-medium ${align}`} aria-sort={sort.key === key ? (sort.isUp ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => setSort({ key, isUp: sort.key === key ? !sort.isUp : key !== 'date' && key !== 'amount' })}
        className="inline-flex items-center gap-1 py-2 pointer-coarse:py-3 hover:text-primary cursor-pointer"
      >
        {label}
        {sort.key === key && (sort.isUp ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
      </button>
    </th>
  );

  return (
    // In a low or narrow window the page scrolls, so the rows below the filters keep some height
    <div className="flex-1 min-h-128 max-sm:min-h-176 flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('tableSearch')}
          aria-label={t('tableSearch')}
          className={`${fieldClass} flex-1 basis-64`}
        />
        <select aria-label={t('type')} value={type} onChange={(e) => setType(e.target.value as TransactionType | '')} className={fieldClass}>
          <option value="">{t('tableAllTypes')}</option>
          {(['expense', 'income', 'transfer'] as const).map((value) => (
            <option key={value} value={value}>
              {t(value)}
            </option>
          ))}
        </select>
        <select aria-label={t('account')} value={accountId} onChange={(e) => setAccountId(e.target.value)} className={fieldClass}>
          <option value="">{t('tableAllAccounts')}</option>
          {data.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select aria-label={t('category')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={`${fieldClass} max-w-48`}>
          <option value="">{t('tableAllCategories')}</option>
          {(['expense', 'income'] as const).map((group) => (
            <optgroup key={group} label={t(group)}>
              <CategoryOptions categories={data.categories} type={group} />
            </optgroup>
          ))}
        </select>
        {/* iPadOS shows nothing in an empty date field */}
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-2 text-xs text-muted">
            {t('dateFrom')}
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={`${fieldClass} min-w-32 text-primary`} />
          </label>
          <label className="flex items-center gap-2 text-xs text-muted">
            {t('dateTo')}
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={`${fieldClass} min-w-32 text-primary`} />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 min-h-10 text-xs">
        {chosen.length === 0 ? (
          <>
            <span className="font-semibold">{t('tableCount').replace('{n}', String(rows.length))}</span>
            <span className="text-secondary">
              {t('income')}: {money(round2(totals.income))} · {t('expense')}: {money(round2(totals.expense))}
            </span>
            <span className="ml-auto text-muted pointer-coarse:hidden">{t('tableKeys')}</span>
            <span className="ml-auto text-muted hidden pointer-coarse:inline">{t('tableTouch')}</span>
          </>
        ) : (
          <>
            <span className="font-semibold">{t('tableSelected').replace('{n}', String(chosen.length))}</span>
            <select
              aria-label={t('tableSetCategory')}
              value=""
              onChange={(e) => {
                const category = categories.get(e.target.value);
                if (category) change({ category }, category.name, (tx) => tx.type === category.type);
              }}
              className={`${buttonClass} max-w-40`}
            >
              <option value="">{t('tableSetCategory')}</option>
              {(['expense', 'income'] as const).map((group) => (
                <optgroup key={group} label={t(group)}>
                  <CategoryOptions categories={data.categories} type={group} />
                </optgroup>
              ))}
            </select>
            <select
              aria-label={t('tableSetAccount')}
              value=""
              onChange={(e) => {
                const id = e.target.value;
                if (id) change({ accountId: id }, accounts.get(id) ?? '', (tx) => tx.toAccountId !== id);
              }}
              className={`${buttonClass} max-w-40`}
            >
              <option value="">{t('tableSetAccount')}</option>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!tag.trim()) return;
                change({ addTag: tag }, `#${tag.trim()}`, () => true);
                setTag('');
              }}
              className="flex gap-1"
            >
              <input
                type="text"
                list="table-tags"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder={t('tableAddTag')}
                aria-label={t('tableAddTag')}
                className="w-28 px-3 py-2 rounded-xl input-bg outline-none"
              />
              <datalist id="table-tags">
                {data.tags.map((item) => (
                  <option key={item.id} value={item.name} />
                ))}
              </datalist>
              <button type="submit" disabled={!tag.trim()} className={`${buttonClass} disabled:opacity-50`}>
                {t('add')}
              </button>
            </form>
            <button type="button" onClick={() => removeChosen()} className={`${buttonClass} text-expense flex items-center gap-1`}>
              <Trash2 className="w-3.5 h-3.5" />
              {t('delete')}
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className="px-2 py-2 text-secondary hover:text-primary cursor-pointer">
              {t('tableClear')}
            </button>
          </>
        )}
        {message && (
          <span role="status" className="text-secondary">
            {message}
          </span>
        )}
      </div>

      <div
        ref={bodyRef}
        tabIndex={0}
        role="region"
        aria-label={t('tableEntries')}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          if (e.target === e.currentTarget && !cursorId && shown[0]) setCursorId(shown[0].tx.id);
        }}
        className="flex-1 min-h-0 overflow-auto scroll-pt-10 pointer-coarse:scroll-pt-12 surface-bg rounded-2xl border subtle-border outline-none focus-visible:border-expense"
      >
        <table className="w-full text-sm pointer-coarse:[&_td]:py-3">
          <thead className="sticky top-0 z-10 surface-bg text-xs text-muted">
            <tr className="border-b subtle-border">
              <th className="w-10">
                <label className={boxClass}>
                  <input
                    type="checkbox"
                    aria-label={t('tableSelectAll')}
                    checked={shown.length > 0 && shown.every(({ tx }) => selected.has(tx.id))}
                    onChange={(e) => setSelected(new Set(e.target.checked ? shown.map(({ tx }) => tx.id) : []))}
                    className="w-4 h-4 pointer-coarse:w-5 pointer-coarse:h-5 accent-expense"
                  />
                </label>
              </th>
              {header('date', t('date'))}
              {header('category', t('category'), 'text-left max-sm:hidden')}
              {header('note', t('note'))}
              {header('account', t('account'), 'text-left max-sm:hidden')}
              {header('amount', t('amount'), 'text-right')}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map(({ tx, day, category, icon, account }) => {
              const isSelected = selected.has(tx.id);
              const kind =
                tx.type === 'transfer' ? `🔁 ${t('transfer')}` : category ? `${icon} ${category}` : <span className="text-muted">{t('uncategorized')}</span>;
              return (
                <tr
                  key={tx.id}
                  data-id={tx.id}
                  aria-selected={isSelected}
                  onPointerDown={(e) => (pointerRef.current = e.pointerType)}
                  onClick={(e) => {
                    const target = e.target as Element;
                    const isBox = target.closest('label') !== null;
                    if (isBox && target.tagName !== 'INPUT') {
                      if (!e.shiftKey) return; // the click on the box itself follows
                      e.preventDefault(); // some browsers send no such click with Shift
                    }
                    if (pointerRef.current !== 'mouse' && !isBox) return setEditing(tx); // no double click and no keys there
                    if (e.shiftKey) selectRange(tx.id);
                    else setAnchorId(tx.id);
                    setCursorId(tx.id);
                  }}
                  onDoubleClick={() => setEditing(tx)}
                  className={`cursor-default ${isSelected ? 'bg-tint-strong' : 'hover:bg-tint'} ${
                    cursorId === tx.id ? 'outline-2 -outline-offset-2 outline-income' : ''
                  }`}
                >
                  <td className="py-0!">
                    <label className={boxClass}>
                      <input
                        type="checkbox"
                        aria-label={`${formatDay(day, lang)} ${tx.note || category}`}
                        checked={isSelected}
                        onChange={(e) => {
                          // With Shift the row selects the whole range, this box included
                          if (!(e.nativeEvent as MouseEvent).shiftKey) toggle(tx.id);
                        }}
                        className="w-4 h-4 pointer-coarse:w-5 pointer-coarse:h-5 accent-expense"
                      />
                    </label>
                  </td>
                  <td className="py-2 px-3 max-sm:px-2 whitespace-nowrap text-secondary">
                    <span className="max-[420px]:hidden">{formatDay(day, lang, true)}</span>
                    <span className="min-[420px]:hidden">{formatDay(day, lang)}</span>
                  </td>
                  <td className="py-2 px-3 max-w-52 truncate max-sm:hidden">{kind}</td>
                  <td className="py-2 px-3 max-w-0 w-2/5 max-sm:w-full truncate">
                    {tx.note}
                    {tx.installmentTotal ? <span className="text-muted"> ({tx.installmentIndex}/{tx.installmentTotal})</span> : null}
                    {tx.tags.length > 0 && <span className="text-xs text-muted"> {tx.tags.map((name) => `#${name}`).join(' ')}</span>}
                    <span className="block truncate text-xs text-muted sm:hidden">
                      {kind} · {account}
                    </span>
                  </td>
                  <td className="py-2 px-3 max-w-48 truncate text-secondary max-sm:hidden">{account}</td>
                  <td className={`py-2 px-3 max-sm:pl-0 text-right whitespace-nowrap font-medium ${tx.type === 'income' ? 'text-income' : tx.type === 'expense' ? 'text-expense' : ''}`}>
                    {formatMoney(tx.amount, tx.currency, settings.subCurrencies)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="py-16 text-center text-sm text-muted">{t('noData')}</p>}
        {rows.length > limit && (
          <button
            type="button"
            onClick={() => setLimit(limit + PAGE_SIZE)}
            className="w-full py-3 text-xs font-semibold text-income hover:bg-tint cursor-pointer"
          >
            {t('tableMore')} ({rows.length - limit})
          </button>
        )}
      </div>
      {editing && <TransactionModal initialTx={editing} onClose={() => setEditing(null)} />}
    </div>
  );
};
