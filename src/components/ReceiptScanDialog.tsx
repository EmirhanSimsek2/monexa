import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT, type TranslationKey } from '../i18n/translations';
import type { ReceiptScanError, ReceiptScanResult } from '../lib/api';
import { computeMainValues } from '../utils/accounting';
import { formatMoney, toDateOnly } from '../utils/format';
import { readAmount } from '../utils/importExport';
import {
  buildReceiptEntries,
  getReceiptCategories,
  readReceiptDate,
  sumItems,
  type ScannedReceipt,
} from '../utils/receipts';
import { Dialog } from './Dialog';

const ERROR_TEXTS: Record<ReceiptScanError, TranslationKey> = {
  signed_out: 'sessionExpired',
  offline: 'receiptOffline',
  bad_photo: 'receiptBadPhoto',
  not_a_receipt: 'receiptNotReadable',
  daily_limit: 'receiptDailyLimit',
  failed: 'receiptFailed',
};

interface ReceiptScanDialogProps {
  /** The running scan. It is started outside, so rendering twice does not read the photo twice. */
  scan: Promise<ReceiptScanResult>;
  accountId: string;
  onRetry: () => void;
  onClose: () => void;
  onSaved: () => void;
}

/** Waits for the scan, then lets the user check the lines before they become expenses. */
export const ReceiptScanDialog: React.FC<ReceiptScanDialogProps> = ({ scan, accountId, onRetry, onClose, onSaved }) => {
  const { data, expireSession } = useFinance();
  const t = useT(data.settings.language);
  const [result, setResult] = useState<ReceiptScanResult | null>(null);

  useEffect(() => {
    let isCurrent = true;
    setResult(null);
    void scan.then((r) => {
      if (!isCurrent) return;
      setResult(r);
      if ('error' in r && r.error === 'signed_out') expireSession();
    });
    return () => {
      isCurrent = false;
    };
  }, [scan, expireSession]);

  return (
    <Dialog
      label={t('scanReceipt')}
      onClose={onClose}
      overlayClassName="safe-top absolute inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center"
      className="w-full max-h-full surface-bg rounded-t-2xl sm:rounded-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 border subtle-border flex flex-col"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{t('scanReceipt')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1.5 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>

      {!result && (
        <div role="status" className="py-10 flex flex-col items-center gap-3 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-expense" />
          <span className="text-sm">{t('receiptReading')}</span>
          <span className="text-xs text-muted">{t('receiptNotStored')}</span>
        </div>
      )}
      {result && 'error' in result && (
        <>
          <p role="alert" className="py-4 text-sm text-secondary">
            {t(ERROR_TEXTS[result.error])}
          </p>
          <button
            type="button"
            onClick={result.error === 'signed_out' ? onClose : onRetry}
            className="py-2.5 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer"
          >
            {t(result.error === 'signed_out' ? 'close' : 'receiptRetry')}
          </button>
        </>
      )}
      {result && 'receipt' in result && (
        <ReceiptReview receipt={result.receipt} initialAccountId={accountId} onSaved={onSaved} />
      )}
    </Dialog>
  );
};

/** `amountText` is what the user typed, so a half-written number is not changed. */
interface Line {
  name: string;
  amountText: string;
  categoryId: string;
}

const ReceiptReview: React.FC<{ receipt: ScannedReceipt; initialAccountId: string; onSaved: () => void }> = ({
  receipt,
  initialAccountId,
  onSaved,
}) => {
  const { data, addTransaction } = useFinance();
  const { mainCurrency, subCurrencies, language } = data.settings;
  const t = useT(language);
  const currencies = [mainCurrency, ...subCurrencies.map((s) => s.code)];
  const choices = getReceiptCategories(data.categories);
  const printedDate = readReceiptDate(receipt.date);
  const isKnownCurrency = !receipt.currency || currencies.includes(receipt.currency);

  const [store, setStore] = useState(receipt.store);
  const [dateStr, setDateStr] = useState(printedDate ?? toDateOnly(new Date()));
  const [accountId, setAccountId] = useState(initialAccountId);
  const [currency, setCurrency] = useState(receipt.currency && isKnownCurrency ? receipt.currency : mainCurrency);
  const [lines, setLines] = useState<Line[]>(() =>
    receipt.items.map((item) => ({
      name: item.name,
      amountText: String(item.amount).replace('.', ','),
      categoryId: item.categoryId ?? '',
    }))
  );

  const change = (index: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const money = (amount: number) => formatMoney(amount, currency, subCurrencies);

  const amounts = lines.map((line) => readAmount(line.amountText));
  const items = lines.map((line, i) => ({
    name: line.name,
    amount: amounts[i] ?? 0,
    categoryId: line.categoryId || null,
  }));
  const entries = buildReceiptEntries(items, data.categories);
  const sum = sumItems(items);
  const isMismatch = receipt.total !== null && receipt.total !== sum;
  const canSave =
    Boolean(dateStr && accountId && entries.length) &&
    amounts.every((amount) => amount !== null) &&
    lines.every((line) => line.categoryId) &&
    entries.every((entry) => entry.amount > 0);

  const save = () => {
    for (const { amount, ...entry } of entries) {
      addTransaction({
        type: 'expense',
        date: `${dateStr}T12:00:00.000Z`,
        amount,
        currency,
        ...computeMainValues({ amount, currency, fee: 0 }, data.settings),
        accountId,
        toAccountId: null,
        ...entry,
        note: store.trim(),
        isImportant: false,
        photoUrl: null,
        tags: [],
      });
    }
    onSaved();
  };

  const fieldClass = 'w-full mt-1 px-2.5 py-2 rounded-lg input-bg outline-none text-sm text-primary';
  const warningClass = 'px-3 py-2 rounded-lg bg-amber-500/20 text-amber-300 light:text-amber-800 text-xs';

  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto space-y-3">
        <div className="grid grid-cols-2 gap-2 text-xs text-muted">
          <label>
            {t('note')}
            <input type="text" value={store} onChange={(e) => setStore(e.target.value)} className={fieldClass} />
          </label>
          <label>
            {t('date')}
            <input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} className={fieldClass} />
          </label>
          <label>
            {t('account')}
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={fieldClass}>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('currency')}
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={fieldClass}>
              {currencies.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
        </div>

        {!printedDate && <p className={warningClass}>{t('receiptDateUnread')}</p>}
        {!isKnownCurrency && (
          <p className={warningClass}>{t('receiptCurrencyUnknown').replace('{code}', receipt.currency ?? '')}</p>
        )}
        {isMismatch && (
          <p className={warningClass}>
            {t('receiptMismatch').replace('{total}', money(receipt.total ?? 0)).replace('{sum}', money(sum))}
          </p>
        )}

        <ul className="space-y-2">
          {lines.map((line, i) => (
            <li key={i} className="p-2.5 rounded-xl elevated-bg border subtle-border space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="flex-1 min-w-0 text-sm break-words">{line.name || '—'}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`${t('amount')}: ${line.name}`}
                  aria-invalid={amounts[i] === null}
                  value={line.amountText}
                  onChange={(e) => change(i, { amountText: e.target.value })}
                  className={`w-24 px-2 py-1.5 rounded-lg input-bg outline-none text-sm text-right ${
                    amounts[i] === null ? 'ring-1 ring-expense' : ''
                  }`}
                />
                <button
                  type="button"
                  aria-label={`${t('delete')}: ${line.name}`}
                  onClick={() => setLines((prev) => prev.filter((_, n) => n !== i))}
                  className="p-1 text-muted hover:text-expense cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <select
                aria-label={`${t('category')}: ${line.name}`}
                value={line.categoryId}
                onChange={(e) => change(i, { categoryId: e.target.value })}
                className={`w-full px-2 py-1.5 rounded-lg input-bg outline-none text-xs ${
                  line.categoryId ? 'text-secondary' : 'ring-1 ring-expense text-expense'
                }`}
              >
                {!line.categoryId && <option value="">{t('receiptPickCategory')}</option>}
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      </div>

      <div className="pt-2 border-t subtle-border space-y-1 text-xs text-secondary">
        <div className="text-muted">{t('receiptEntries')}</div>
        {entries.map((entry) => {
          const id = entry.subcategoryId ?? entry.categoryId;
          return (
            <div key={id} className="flex justify-between gap-3">
              <span className="truncate">{choices.find((c) => c.id === id)?.name}</span>
              <span className={entry.amount > 0 ? '' : 'text-expense'}>{money(entry.amount)}</span>
            </div>
          );
        })}
        <div className="flex justify-between gap-3 font-semibold text-primary">
          <span>{t('total')}</span>
          <span>{money(sum)}</span>
        </div>
      </div>
      <button
        type="button"
        disabled={!canSave}
        onClick={save}
        className="py-3 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
      >
        {t('save')}
      </button>
    </>
  );
};
