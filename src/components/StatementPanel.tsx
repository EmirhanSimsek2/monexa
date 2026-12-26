import React, { useMemo, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Transaction } from '../types/finance';
import { getCards } from '../utils/balances';
import { formatDay, formatMoney, toDayKey } from '../utils/format';
import {
  guessColumns,
  guessEntries,
  guessPositiveIsSpending,
  matchStatement,
  readStatementFile,
  readStatementLines,
  toTransactions,
  type StatementColumns,
  type StatementEntry,
  type StatementFile,
} from '../utils/statement';
import { CategoryOptions } from './CategoryOptions';
import { Panel } from './planUi';
import { TransactionModal } from './TransactionModal';

interface OpenFile {
  name: string;
  file: StatementFile;
  columns: StatementColumns;
  positiveIsSpending: boolean;
}

/** Compares the file of a bank with an account. The file stays on this device. */
export const StatementPanel: React.FC = () => {
  const { data, addTransactions } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const [chosenId, setChosenId] = useState('');
  const [opened, setOpened] = useState<OpenFile | null>(null);
  /** What the user changed in the lines that are missing in the app. */
  const [changes, setChanges] = useState<Record<string, Partial<StatementEntry> & { isLeftOut?: boolean }>>({});
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);

  const cardIds = useMemo(() => new Set(getCards(data).map((c) => c.id)), [data]);
  const account = data.accounts.find((a) => a.id === chosenId) ?? data.accounts[0];
  const lines = useMemo(
    () => (opened ? readStatementLines(opened.file, opened.columns, opened.positiveIsSpending) : []),
    [opened]
  );
  const result = useMemo(
    () => (account && lines.length ? matchStatement(data, account, lines) : null),
    [data, account, lines]
  );
  const guesses = useMemo(
    () => (account && result ? guessEntries(data, account, result.missing) : new Map<string, StatementEntry>()),
    [data, account, result]
  );
  const entryOf = (id: string): StatementEntry => ({ ...guesses.get(id)!, ...changes[id] });
  const picks = (result?.missing ?? [])
    .filter((line) => !changes[line.id]?.isLeftOut)
    .map((line) => ({ line, entry: entryOf(line.id) }));

  const chooseFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const chosen = input.files?.[0];
    if (!chosen) return;
    setMessage(null);
    setChanges({});
    try {
      const file = await readStatementFile(chosen);
      const columns = guessColumns(file);
      const isCard = Boolean(account && cardIds.has(account.id));
      setOpened({ name: chosen.name, file, columns, positiveIsSpending: guessPositiveIsSpending(file, columns, isCard) });
    } catch (err) {
      console.error('Reading the statement failed', err);
      setOpened(null);
      setMessage({ text: t('stFailed'), failed: true });
    } finally {
      input.value = ''; // the same file can be chosen again
    }
  };
  const changeFile = (patch: Partial<OpenFile>) => {
    setOpened((prev) => prev && { ...prev, ...patch });
    setChanges({});
  };
  const changeEntry = (id: string, patch: (typeof changes)[string]) =>
    setChanges((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  const chooseAccount = (id: string) => {
    setChosenId(id);
    setMessage(null);
    if (opened) changeFile({ positiveIsSpending: guessPositiveIsSpending(opened.file, opened.columns, cardIds.has(id)) });
  };
  const add = () => {
    if (!account || !picks.length) return;
    addTransactions(toTransactions(data, account, picks));
    setChanges({});
    setMessage({ text: t('stAdded').replace('{n}', String(picks.length)) });
  };

  const money = (value: number) => formatMoney(value, account?.currency, data.settings.subCurrencies);
  const width = opened ? Math.max(0, ...opened.file.rows.slice(0, 100).map((row) => row.length)) : 0;
  const headerRow = opened && opened.columns.header >= 0 ? opened.file.rows[opened.columns.header] : [];
  const columnName = (i: number) => String(headerRow[i] ?? '').trim() || t('stColumn').replace('{n}', String(i + 1));
  const fieldClass = 'px-3 py-2 rounded-xl input-bg text-sm outline-none min-w-0';
  const columnSelect = (key: 'date' | 'text' | 'amount' | 'credit', label: string) => (
    <label className="text-xs text-muted">
      {label}
      <select
        value={opened!.columns[key]}
        onChange={(e) => changeFile({ columns: { ...opened!.columns, [key]: Number(e.target.value) } })}
        className={`${fieldClass} block w-full mt-1 text-primary`}
      >
        <option value={-1}>{t('stNoColumn')}</option>
        {Array.from({ length: width }, (_, i) => (
          <option key={i} value={i}>
            {columnName(i)}
          </option>
        ))}
      </select>
    </label>
  );
  const amountClass = (value: number) =>
    `text-right whitespace-nowrap font-medium ${value > 0 ? 'text-income' : 'text-expense'}`;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
      <Panel>
        <p className="text-xs text-muted mb-3">{t('stInfo')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label={t('account')} value={account?.id ?? ''} onChange={(e) => chooseAccount(e.target.value)} className={fieldClass}>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 px-4 py-2 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer focus-within:outline-2 outline-income">
            <FileUp className="w-4 h-4" />
            {t('stFile')}
            <input type="file" accept=".xlsx,.xls,.csv" onChange={chooseFile} className="sr-only" />
          </label>
          {opened && <span className="text-sm text-secondary truncate">{opened.name}</span>}
          {message && (
            <span role="status" className={`text-sm ${message.failed ? 'text-expense' : 'text-emerald-400 light:text-emerald-700'}`}>
              {message.text}
            </span>
          )}
        </div>
        {opened && (
          <details className="mt-3" open={!lines.length || undefined}>
            <summary className="py-1.5 text-xs font-semibold text-secondary cursor-pointer">{t('stColumns')}</summary>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-2">
              {columnSelect('date', t('date'))}
              {columnSelect('text', t('description'))}
              {columnSelect('amount', t(opened.columns.credit >= 0 ? 'stAmountOut' : 'stAmount'))}
              {columnSelect('credit', t('stCredit'))}
            </div>
            {opened.columns.credit < 0 && (
              <label className="flex items-center gap-2 mt-3 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={opened.positiveIsSpending}
                  onChange={(e) => changeFile({ positiveIsSpending: e.target.checked })}
                  className="w-4 h-4 accent-expense"
                />
                {t('stPositive')}
              </label>
            )}
          </details>
        )}
        {opened && !lines.length && <p className="mt-3 text-sm text-expense">{t('stNoLines')}</p>}
      </Panel>

      {result && (
        <>
          <Panel
            title={`${t('stMissing')} (${result.missing.length})`}
            action={
              result.missing.length > 0 && (
                <button
                  type="button"
                  onClick={add}
                  disabled={!picks.length}
                  className="px-4 py-2 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {t('stAdd').replace('{n}', String(picks.length))}
                </button>
              )
            }
          >
            {result.missing.length ? (
              <>
                <p className="text-xs text-muted mb-2">{t('stMissingInfo')}</p>
                <ul className="divide-y divide-line text-sm">
                  {result.missing.map((line) => {
                    const entry = entryOf(line.id);
                    return (
                      <li
                        key={line.id}
                        className={`flex flex-wrap lg:flex-nowrap items-center gap-x-3 py-1 ${changes[line.id]?.isLeftOut ? 'opacity-50' : ''}`}
                      >
                        <label className="flex items-center h-10 pr-1 cursor-pointer">
                          <input
                            type="checkbox"
                            aria-label={`${formatDay(line.day, lang)} ${line.text}`}
                            checked={!changes[line.id]?.isLeftOut}
                            onChange={(e) => changeEntry(line.id, { isLeftOut: !e.target.checked })}
                            className="w-4 h-4 pointer-coarse:w-5 pointer-coarse:h-5 accent-expense"
                          />
                        </label>
                        <span className="shrink-0 w-22 text-secondary">{formatDay(line.day, lang, true)}</span>
                        <span className="flex-1 min-w-0 wrap-anywhere">{line.text}</span>
                        <span className="flex gap-2 max-lg:order-last max-lg:w-full max-lg:pl-8 max-lg:pb-1">
                          <select
                            aria-label={`${t('type')}: ${line.text}`}
                            value={entry.type === 'transfer' ? 'transfer' : 'entry'}
                            onChange={(e) =>
                              changeEntry(
                                line.id,
                                e.target.value === 'transfer'
                                  ? { type: 'transfer', otherAccountId: data.accounts.find((a) => a.id !== account!.id)?.id ?? null }
                                  : { type: line.change < 0 ? 'expense' : 'income', otherAccountId: null }
                              )
                            }
                            className={`${fieldClass} py-1.5 w-28`}
                          >
                            <option value="entry">{t(line.change < 0 ? 'expense' : 'income')}</option>
                            {data.accounts.length > 1 && <option value="transfer">{t('transfer')}</option>}
                          </select>
                          {entry.type === 'transfer' ? (
                            <select
                              aria-label={`${t(line.change < 0 ? 'to' : 'from')}: ${line.text}`}
                              value={entry.otherAccountId ?? ''}
                              onChange={(e) => changeEntry(line.id, { otherAccountId: e.target.value })}
                              className={`${fieldClass} py-1.5 w-44 max-lg:flex-1`}
                            >
                              {data.accounts
                                .filter((a) => a.id !== account!.id)
                                .map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.name}
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <select
                              aria-label={`${t('category')}: ${line.text}`}
                              value={entry.categoryId ?? ''}
                              onChange={(e) => changeEntry(line.id, { categoryId: e.target.value || null })}
                              className={`${fieldClass} py-1.5 w-44 max-lg:flex-1`}
                            >
                              <option value="">{t('stNoCategory')}</option>
                              <CategoryOptions categories={data.categories} type={line.change < 0 ? 'expense' : 'income'} />
                            </select>
                          )}
                        </span>
                        <span className={`shrink-0 lg:w-28 ${amountClass(line.change)}`}>{money(line.change)}</span>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <p className="py-3 text-sm text-secondary">✓ {t('stAllMatch')}</p>
            )}
          </Panel>

          <div className="grid xl:grid-cols-2 gap-4 items-start">
            <Panel title={`${t('stExtra')} (${result.extra.length})`}>
              {result.extra.length > 0 && (
                <>
                  <p className="text-xs text-muted mb-2">{t('stExtraInfo')}</p>
                  <ul className="divide-y divide-line">
                    {result.extra.map(({ tx, change, isTwice }) => (
                      <li key={tx.id}>
                        <button
                          type="button"
                          onClick={() => setEditing(tx)}
                          className="w-full flex items-center gap-3 py-2 text-sm text-left hover:bg-tint cursor-pointer"
                        >
                          <span className="w-24 shrink-0 text-secondary">{formatDay(toDayKey(tx.date), lang, true)}</span>
                          <span className="flex-1 min-w-0 truncate">
                            {tx.note || t(tx.type)}
                            {isTwice && <span className="text-amber-300 light:text-amber-800"> · {t('stTwice')}</span>}
                          </span>
                          <span className={amountClass(change)}>{money(change)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Panel>
            <Panel title={`${t('stMatched')} (${result.matched.length})`}>
              <ul className="divide-y divide-line max-h-96 overflow-y-auto">
                {result.matched.map(({ line, tx }) => (
                  <li key={line.id} className="flex items-center gap-3 py-2 text-sm">
                    <span className="w-24 shrink-0 text-secondary">{formatDay(line.day, lang, true)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{line.text}</span>
                      <span className="block truncate text-xs text-muted">
                        {formatDay(toDayKey(tx.date), lang)} · {tx.note || t(tx.type)}
                      </span>
                    </span>
                    <span className={amountClass(line.change)}>{money(line.change)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        </>
      )}
      {editing && <TransactionModal initialTx={editing} onClose={() => setEditing(null)} />}
    </div>
  );
};
