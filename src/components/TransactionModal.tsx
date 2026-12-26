import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  Repeat,
  ScanLine,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { fold } from '../i18n/defaultNames';
import { useT } from '../i18n/translations';
import { scanReceipt, type ReceiptScanResult } from '../lib/api';
import type { Bookmark, Category, RepeatFrequency, Transaction, TransactionType } from '../types/finance';
import {
  evaluateCalculatorExpr,
  formatInputDate,
  formatMoney,
  getCurrencySymbol,
  parseWholeInRange,
  toAmountText,
  toDateOnly,
  toDayKey,
} from '../utils/format';
import { advanceDateByFrequency, computeMainValues, getFeeInTxCurrency, withAccountAmounts } from '../utils/accounting';
import { clickable } from '../utils/a11y';
import { readAmount } from '../utils/importExport';
import { isValidDate } from '../utils/repair';
import { CalculatorKeypad } from './CalculatorKeypad';
import { BookmarkModal } from './BookmarkModal';
import { Dialog } from './Dialog';
import { AccountPickerSheet } from './entry/AccountPickerSheet';
import { CategoryPickerSheet } from './entry/CategoryPickerSheet';
import { RepInstSheet, type RepInstMode } from './entry/RepInstSheet';
import { TagSheet } from './entry/TagSheet';
import { ReceiptImage } from './ReceiptImage';
import { ReceiptScanDialog } from './ReceiptScanDialog';

interface TransactionModalProps {
  initialTx?: Transaction | null;
  initialBookmark?: Bookmark | null;
  /** Saving changes `initialBookmark` itself instead of adding an entry; fields a bookmark does not have are hidden. */
  isEditingBookmark?: boolean;
  initialDate?: string;
  initialAccountId?: string;
  onClose: () => void;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  initialTx,
  initialBookmark,
  isEditingBookmark = false,
  initialDate,
  initialAccountId,
  onClose,
}) => {
  const {
    data,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    addBookmark,
    updateBookmark,
  } = useFinance();
  const t = useT(data.settings.language);

  const defaultAccId =
    initialAccountId ||
    initialTx?.accountId ||
    initialBookmark?.accountId ||
    data.accounts[0]?.id ||
    '';

  const [type, setType] = useState<TransactionType>(
    initialTx?.type ?? initialBookmark?.type ?? 'expense'
  );
  const [dateStr, setDateStr] = useState<string>(() => {
    if (initialTx?.date) return toDayKey(initialTx.date);
    if (initialDate) return initialDate.slice(0, 10);
    return toDateOnly(new Date());
  });
  const [amountExpr, setAmountExpr] = useState<string>(() => {
    const amt = initialTx?.amount ?? initialBookmark?.amount ?? 0;
    return amt > 0 ? toAmountText(amt) : '';
  });
  const [feeExpr, setFeeExpr] = useState<string>(() => {
    const fee = initialTx ? getFeeInTxCurrency(initialTx, data.settings) : 0;
    return fee > 0 ? toAmountText(fee) : '';
  });
  const [currency, setCurrency] = useState<string>(
    initialTx?.currency ?? initialBookmark?.currency ?? data.settings.mainCurrency
  );
  const [accountId, setAccountId] = useState<string>(defaultAccId);
  const [toAccountId, setToAccountId] = useState<string>(
    initialTx?.toAccountId ?? initialBookmark?.toAccountId ?? data.accounts[1]?.id ?? ''
  );
  const [categoryId, setCategoryId] = useState<string>(
    initialTx?.categoryId ?? initialBookmark?.categoryId ?? ''
  );
  const [subcategoryId, setSubcategoryId] = useState<string>(
    initialTx?.subcategoryId ?? initialBookmark?.subcategoryId ?? ''
  );
  const [note, setNote] = useState<string>(initialTx?.note ?? initialBookmark?.note ?? '');
  const [isImportant, setIsImportant] = useState<boolean>(initialTx?.isImportant ?? false);
  const [description, setDescription] = useState<string>(
    initialTx?.description ?? initialBookmark?.description ?? ''
  );
  const [tags, setTags] = useState<string[]>(initialTx?.tags ?? initialBookmark?.tags ?? []);
  // Only old entries have a photo; it can be removed, not added
  const [photoUrl, setPhotoUrl] = useState<string | null>(initialTx?.photoUrl ?? null);
  const [receiptScan, setReceiptScan] = useState<Promise<ReceiptScanResult> | null>(null);

  /** What arrives in a target account of another currency, as typed for that account; null while it is computed. */
  const [received, setReceived] = useState<{ accountId: string; text: string } | null>(null);
  const receivedText = received?.accountId === toAccountId ? received.text : null;
  const receivedInputRef = useRef<HTMLInputElement | null>(null);

  // Active keypad / pickers
  const [activeKeypad, setActiveKeypad] = useState<'amount' | 'fee' | null>(
    initialTx || isEditingBookmark ? null : 'amount'
  );
  const [showRepInstSheet, setShowRepInstSheet] = useState(false);
  const [repInstMode, setRepInstMode] = useState<RepInstMode>('none');
  // As typed, so "18" is not changed after the "1"
  const [installmentText, setInstallmentText] = useState('3');
  const typedMonths = parseWholeInRange(installmentText, 2, 60);
  const installmentMonths = typedMonths ?? 2;
  const [repeatFreq, setRepeatFreq] = useState<RepeatFrequency>('monthly');

  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState<'from' | 'to' | null>(null);
  const [showTagSheet, setShowTagSheet] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [bookmarkToast, setBookmarkToast] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const topCategories = useMemo(
    () =>
      data.categories.filter(
        (c) => !c.parentId && c.type === (type === 'income' ? 'income' : 'expense')
      ),
    [data.categories, type]
  );

  const recentNoteSuggestions = useMemo(() => {
    const q = fold(note.trim());
    const seen = new Set<string>();
    const list: string[] = [];
    for (const tx of data.transactions) {
      if (!tx.note) continue;
      if (q && !fold(tx.note).includes(q)) continue;
      if (!seen.has(tx.note)) {
        seen.add(tx.note);
        list.push(tx.note);
      }
      if (list.length >= 6) break;
    }
    return list;
  }, [data.transactions, note]);

  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);
  const accMap = useMemo(() => new Map(data.accounts.map((a) => [a.id, a])), [data.accounts]);

  const chooseCategory = (cat: Category | undefined) => {
    setCategoryId(cat?.parentId ?? cat?.id ?? '');
    setSubcategoryId(cat?.parentId ? cat.id : '');
  };

  /** The entry being written follows its category like the saved ones do; the deleted id must not be saved with it. */
  const handleCategoryDeleted = (deleted: Category, targetId: string | null) => {
    if (deleted.id !== categoryId && deleted.id !== subcategoryId) return;
    chooseCategory(catMap.get(targetId ?? deleted.parentId ?? ''));
  };

  const cycleCurrency = () => {
    const allCodes = [
      data.settings.mainCurrency,
      ...data.settings.subCurrencies.map((s) => s.code),
    ];
    const idx = allCodes.indexOf(currency);
    const next = allCodes[(idx + 1) % allCodes.length];
    setCurrency(next);
  };

  const resolvedAmount = evaluateCalculatorExpr(amountExpr) ?? 0;
  const typedFee = feeExpr.trim() ? evaluateCalculatorExpr(feeExpr) : 0;
  const resolvedFee = typedFee ?? 0;
  const mainValues = computeMainValues(
    { amount: resolvedAmount, currency, fee: type === 'transfer' ? resolvedFee : 0 },
    data.settings,
    initialTx
  );

  const targetAccount = type === 'transfer' ? accMap.get(toAccountId) : undefined;
  const showsReceived = Boolean(
    !isEditingBookmark &&
      targetAccount &&
      targetAccount.currency !== accMap.get(accountId)?.currency &&
      targetAccount.currency !== currency
  );
  const typedReceived = showsReceived && receivedText?.trim() ? readAmount(receivedText) : undefined;
  const isReceivedWrong = typedReceived === null || (typedReceived !== undefined && typedReceived <= 0);
  const computedReceived = showsReceived
    ? withAccountAmounts(
        { type, amount: resolvedAmount, currency, ...mainValues, accountId, toAccountId },
        data,
        initialTx
      ).toAmount
    : null;
  const computedText = computedReceived ? toAmountText(computedReceived) : '';

  const handleSave = (keepOpen: boolean) => {
    const isoDate = `${dateStr}T12:00:00.000Z`;
    if (!isValidDate(isoDate)) return;
    if (resolvedAmount <= 0 || !accountId) {
      setActiveKeypad('amount');
      return;
    }
    if (type !== 'transfer' && !categoryId && topCategories.length > 0) {
      setShowCategoryPicker(true);
      return;
    }
    if (type === 'transfer' && (!toAccountId || toAccountId === accountId)) {
      setShowAccountPicker('to');
      return;
    }
    if (type === 'transfer' && (typedFee === null || typedFee < 0)) {
      setActiveKeypad('fee');
      return;
    }
    if (isReceivedWrong) {
      receivedInputRef.current?.focus();
      return;
    }
    const toAmount = typedReceived ?? undefined;

    if (initialTx) {
      updateTransaction({
        ...initialTx,
        type,
        date: isoDate,
        amount: resolvedAmount,
        currency,
        ...mainValues,
        accountId,
        toAccountId: type === 'transfer' ? toAccountId : null,
        toAmount,
        categoryId: type === 'transfer' ? null : categoryId || null,
        subcategoryId: type === 'transfer' ? null : subcategoryId || null,
        note: note.trim(),
        isImportant,
        description: description.trim(),
        photoUrl,
        tags,
      });
      onClose();
      return;
    }

    addTransaction(
      {
        type,
        date: isoDate,
        amount: resolvedAmount,
        currency,
        ...mainValues,
        accountId,
        toAccountId: type === 'transfer' ? toAccountId : null,
        toAmount,
        categoryId: type === 'transfer' ? null : categoryId || null,
        subcategoryId: type === 'transfer' ? null : subcategoryId || null,
        note: note.trim(),
        isImportant,
        description: description.trim(),
        photoUrl,
        tags,
      },
      {
        installmentMonths: repInstMode === 'installment' ? installmentMonths : undefined,
        repeatRule:
          repInstMode === 'repeat'
            ? {
                frequency: repeatFreq,
                intervalCount: 1,
                nextDate: advanceDateByFrequency(dateStr, repeatFreq, 1),
                active: true,
                template: {
                  type,
                  amount: resolvedAmount,
                  currency,
                  accountId,
                  toAccountId: type === 'transfer' ? toAccountId : null,
                  fee: type === 'transfer' && resolvedFee > 0 ? resolvedFee : undefined,
                  categoryId: type === 'transfer' ? null : categoryId || null,
                  subcategoryId: type === 'transfer' ? null : subcategoryId || null,
                  note: note.trim(),
                  description: description.trim(),
                  tags,
                  anchorDay: Number(dateStr.slice(8, 10)),
                },
              }
            : null,
      }
    );

    if (keepOpen) {
      setAmountExpr('');
      setFeeExpr('');
      setReceived(null);
      setNote('');
      setDescription('');
      setRepInstMode('none');
      setActiveKeypad('amount');
    } else {
      onClose();
    }
  };

  const handleSaveAsBookmark = () => {
    if (resolvedAmount <= 0) {
      setActiveKeypad('amount');
      return;
    }
    const fields = {
      type,
      amount: resolvedAmount,
      currency,
      accountId,
      toAccountId: type === 'transfer' ? toAccountId : null,
      categoryId: type === 'transfer' ? null : categoryId || null,
      subcategoryId: type === 'transfer' ? null : subcategoryId || null,
      note: note.trim(),
      description: description.trim(),
      tags,
    };
    if (isEditingBookmark && initialBookmark) {
      updateBookmark({ ...initialBookmark, ...fields });
      onClose();
      return;
    }
    addBookmark(fields);
    setBookmarkToast(true);
    setTimeout(() => setBookmarkToast(false), 1800);
  };

  const applyBookmark = (bm: Bookmark) => {
    setType(bm.type);
    setAmountExpr(bm.amount > 0 ? toAmountText(bm.amount) : '');
    setCurrency(bm.currency);
    if (bm.accountId) setAccountId(bm.accountId);
    if (bm.toAccountId) setToAccountId(bm.toAccountId);
    setCategoryId(bm.categoryId ?? '');
    setSubcategoryId(bm.subcategoryId ?? '');
    setNote(bm.note);
    setDescription(bm.description);
    setTags(bm.tags);
    setShowBookmarks(false);
    setActiveKeypad(null);
  };

  const handleReceiptFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same photo can be chosen again
    if (!file) return;
    setActiveKeypad(null);
    setReceiptScan(scanReceipt(file, data.categories));
  };

  const titleLabel =
    type === 'income' ? t('income') : type === 'expense' ? t('expense') : t('transfer');

  const saveBtnStyle =
    type === 'income'
      ? 'bg-income-fill text-white'
      : type === 'expense'
        ? 'bg-expense-fill text-white'
        : 'bg-zinc-200 text-zinc-900';

  const selectedCat = categoryId ? catMap.get(categoryId) : undefined;
  const selectedSub = subcategoryId ? catMap.get(subcategoryId) : undefined;
  const selectedAcc = accMap.get(accountId);
  const selectedToAcc = accMap.get(toAccountId);

  return (
    <Dialog
      label={isEditingBookmark ? `${t('edit')} — ${t('bookmark')}` : titleLabel}
      onClose={onClose}
      overlayClassName="safe-top fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-xs"
      className="w-full h-full sm:h-[760px] max-h-full sm:max-w-md sm:rounded-2xl app-bg border subtle-border pb-[env(safe-area-inset-bottom)] flex flex-col overflow-hidden shadow-2xl relative"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between px-3 py-3 surface-bg">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-0.5 text-sm text-secondary hover:text-primary cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
          <span>{t(isEditingBookmark ? 'bookmark' : 'navTrans')}</span>
        </button>
        <h2 className="text-base font-semibold">{isEditingBookmark ? t('edit') : titleLabel}</h2>
        {isEditingBookmark ? (
          <span className="w-20" />
        ) : (
          <div className="flex items-center gap-1">
            {!initialTx && type === 'expense' && (
              <>
                <input ref={fileInputRef} type="file" accept="image/*" onChange={handleReceiptFile} className="hidden" />
                <button
                  type="button"
                  aria-label={t('scanReceipt')}
                  title={t('scanReceipt')}
                  onClick={() => fileInputRef.current?.click()}
                  className="p-1.5 text-secondary hover:text-expense cursor-pointer"
                >
                  <ScanLine className="w-5 h-5" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={t('addBookmark')}
              onClick={handleSaveAsBookmark}
              onContextMenu={(e) => {
                e.preventDefault();
                setShowBookmarks(true);
              }}
              className="p-1.5 text-secondary hover:text-amber-400 cursor-pointer"
              title={t('addBookmark')}
            >
              <Star className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowBookmarks(true)}
              className="text-xs px-2 py-1 rounded bg-tint hover:bg-tint-strong text-secondary cursor-pointer"
            >
              {t('bookmark')}
            </button>
          </div>
        )}
      </div>

      {bookmarkToast && (
        <div className="mx-4 mt-1 px-3 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 light:text-amber-800 text-xs text-center">
          {t('savedToBookmark')}
        </div>
      )}

      {/* 3-Tab Type Switcher */}
      <div className="grid grid-cols-3 gap-2 px-4 py-2.5 surface-bg border-b subtle-border">
        <button
          type="button"
          onClick={() => {
            setType('income');
            setCategoryId('');
            setSubcategoryId('');
          }}
          className={`py-2 rounded-lg text-sm font-medium border transition cursor-pointer ${
            type === 'income'
              ? 'border-income text-income bg-income/10'
              : 'border-line-strong text-secondary hover:bg-tint'
          }`}
        >
          {t('income')}
        </button>
        <button
          type="button"
          onClick={() => {
            setType('expense');
            setCategoryId('');
            setSubcategoryId('');
          }}
          className={`py-2 rounded-lg text-sm font-medium border transition cursor-pointer ${
            type === 'expense'
              ? 'border-expense text-expense bg-expense/10'
              : 'border-line-strong text-secondary hover:bg-tint'
          }`}
        >
          {t('expense')}
        </button>
        <button
          type="button"
          onClick={() => setType('transfer')}
          className={`py-2 rounded-lg text-sm font-medium border transition cursor-pointer ${
            type === 'transfer'
              ? 'border-transfer text-primary bg-tint-strong'
              : 'border-line-strong text-secondary hover:bg-tint'
          }`}
        >
          {t('transfer')}
        </button>
      </div>

      {/* Form Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
        {/* Date + Rep/Inst */}
        {!isEditingBookmark && (
          <div className="flex items-center gap-3 py-2 border-b subtle-border">
            <span className="w-20 text-xs text-muted shrink-0">{t('date')}</span>
            <div className="flex-1 flex items-center justify-between gap-2">
              <label className="relative flex-1 cursor-pointer">
                <span className="text-sm text-primary">{formatInputDate(dateStr, data.settings.language)}</span>
                <input
                  type="date"
                  value={dateStr}
                  max="9999-12-31"
                  onChange={(e) => {
                    // Empty when the date is cleared or incomplete: keep the last valid one
                    if (e.target.value) setDateStr(e.target.value);
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
              {!initialTx && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveKeypad(null);
                    setShowRepInstSheet(true);
                  }}
                  className={`flex flex-col items-center px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                    repInstMode !== 'none'
                      ? 'text-expense bg-expense/10'
                      : 'text-muted hover:text-secondary'
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5 mb-0.5" />
                  <span>
                    {repInstMode === 'installment'
                      ? `${installmentMonths} ${t('months')}`
                      : repInstMode === 'repeat'
                        ? t('repeat')
                        : t('repInst')}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Amount */}
        <div
          className={`flex items-center gap-2 border-b ${
            activeKeypad === 'amount'
              ? type === 'income'
                ? 'border-income'
                : type === 'expense'
                  ? 'border-expense'
                  : 'border-transfer'
              : 'subtle-border'
          }`}
        >
          <div
            {...clickable(() => setActiveKeypad('amount'))}
            aria-label={`${t('amount')}: ${getCurrencySymbol(currency, data.settings.subCurrencies)} ${amountExpr || '0,00'}`}
            className="flex-1 min-w-0 flex items-center gap-3 py-2 cursor-pointer"
          >
            <span className="w-20 text-xs text-muted shrink-0">{t('amount')}</span>
            <span className="text-base font-medium text-primary min-h-[24px]">
              {amountExpr ? (
                <>
                  {getCurrencySymbol(currency, data.settings.subCurrencies)} {amountExpr}
                </>
              ) : (
                <span className="text-muted text-sm">0,00</span>
              )}
            </span>
          </div>
          {type === 'transfer' && !isEditingBookmark && (
            <button
              type="button"
              onClick={() => setActiveKeypad('fee')}
              className={`shrink-0 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                feeExpr || activeKeypad === 'fee'
                  ? 'border-transfer text-primary bg-tint-strong'
                  : 'border-line-strong text-secondary hover:bg-tint'
              }`}
            >
              {t('fees')} {feeExpr ? `(${feeExpr})` : ''}
            </button>
          )}
        </div>

        {/* Category or From/To */}
        {type !== 'transfer' ? (
          <>
            <div
              {...clickable(() => {
                setActiveKeypad(null);
                setShowCategoryPicker(true);
              })}
              className="flex items-center gap-3 py-2.5 border-b subtle-border cursor-pointer"
            >
              <span className="w-20 text-xs text-muted shrink-0">{t('category')}</span>
              <div className="flex-1 text-sm">
                {selectedCat ? (
                  <span className="flex items-center gap-2 text-primary">
                    <span>{selectedCat.icon}</span>
                    <span>{selectedCat.name}</span>
                    {selectedSub && <span className="text-secondary">/ {selectedSub.name}</span>}
                  </span>
                ) : (
                  <span className="text-muted">{t('category')}...</span>
                )}
              </div>
            </div>

            <div
              {...clickable(() => {
                setActiveKeypad(null);
                setShowAccountPicker('from');
              })}
              className="flex items-center gap-3 py-2.5 border-b subtle-border cursor-pointer"
            >
              <span className="w-20 text-xs text-muted shrink-0">{t('account')}</span>
              <div className="flex-1 text-sm text-primary">
                {selectedAcc ? selectedAcc.name : <span className="text-muted">{t('account')}...</span>}
              </div>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2">
            <div className="flex-1 space-y-1">
              <div
                {...clickable(() => {
                  setActiveKeypad(null);
                  setShowAccountPicker('from');
                })}
                className="flex items-center gap-3 py-2.5 border-b subtle-border cursor-pointer"
              >
                <span className="w-20 text-xs text-muted shrink-0">{t('from')}</span>
                <span className="text-sm text-primary">{selectedAcc?.name ?? '...'}</span>
              </div>
              <div
                {...clickable(() => {
                  setActiveKeypad(null);
                  setShowAccountPicker('to');
                })}
                className="flex items-center gap-3 py-2.5 border-b subtle-border cursor-pointer"
              >
                <span className="w-20 text-xs text-muted shrink-0">{t('to')}</span>
                <span className="text-sm text-primary">{selectedToAcc?.name ?? '...'}</span>
              </div>
            </div>
            <button
              type="button"
              aria-label={t('swapAccounts')}
              onClick={() => {
                const prev = accountId;
                setAccountId(toAccountId);
                setToAccountId(prev);
              }}
              className="p-2 rounded-lg text-secondary hover:bg-tint-strong cursor-pointer"
              title={t('swapAccounts')}
            >
              <ArrowUpDown className="w-4 h-4" />
            </button>
          </div>
        )}

        {showsReceived && targetAccount && (
          <label className="flex items-center gap-3 py-2 border-b subtle-border">
            <span className="w-20 text-xs text-muted shrink-0">{t('receivedAmount')}</span>
            <input
              ref={receivedInputRef}
              type="text"
              inputMode="decimal"
              aria-invalid={isReceivedWrong}
              value={receivedText ?? computedText}
              placeholder={computedText}
              onFocus={() => setActiveKeypad(null)}
              onChange={(e) => setReceived({ accountId: toAccountId, text: e.target.value })}
              className={`flex-1 min-w-0 bg-transparent text-sm text-primary outline-none ${
                isReceivedWrong ? 'ring-1 ring-expense rounded' : ''
              }`}
            />
            <span className="text-xs text-muted">{targetAccount.currency}</span>
          </label>
        )}

        {/* Note with ! Flag */}
        <div className="flex items-center gap-3 py-2 border-b subtle-border">
          <span className="w-20 text-xs text-muted shrink-0">{t('note')}</span>
          <input
            type="text"
            value={note}
            onFocus={() => setActiveKeypad(null)}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('note')}
            className="flex-1 bg-transparent text-sm text-primary outline-none placeholder:text-muted"
          />
          {!isEditingBookmark && (
            <button
              type="button"
              aria-label={t('important')}
              aria-pressed={isImportant}
              onClick={() => setIsImportant((v) => !v)}
              className={`w-6 h-6 rounded border flex items-center justify-center text-xs font-bold cursor-pointer transition ${
                isImportant
                  ? 'border-expense bg-expense/20 text-expense'
                  : 'border-line-strong text-muted hover:text-secondary'
              }`}
              title={t('important')}
            >
              !
            </button>
          )}
        </div>

        {/* Note quick autocomplete chips */}
        {!activeKeypad && recentNoteSuggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {recentNoteSuggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setNote(s)}
                className="px-2.5 py-1 rounded-full text-xs bg-tint hover:bg-tint-strong text-secondary cursor-pointer"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {/* Divider + Tags + Description */}
        <div className="pt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveKeypad(null);
                setShowTagSheet(true);
              }}
              className="px-3 py-1 rounded-full bg-key hover:bg-line text-xs font-medium text-secondary cursor-pointer"
            >
              {t('addTag')}
            </button>
            {tags.map((tg) => (
              <span
                key={tg}
                {...clickable(() => setTags(tags.filter((x) => x !== tg)))}
                aria-label={`${t('delete')}: ${tg}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-income/20 text-income text-xs cursor-pointer"
              >
                #{tg} <X className="w-3 h-3" />
              </span>
            ))}
          </div>

          <div className="flex items-center gap-2 py-2 border-b subtle-border">
            <input
              type="text"
              value={description}
              onFocus={() => setActiveKeypad(null)}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('description')}
              className="flex-1 bg-transparent text-sm text-primary outline-none placeholder:text-muted"
            />
          </div>

          {photoUrl && (
            <div className="relative w-24 h-24 rounded-lg overflow-hidden border subtle-border">
              <ReceiptImage photoUrl={photoUrl} className="w-full h-full" />
              <button
                type="button"
                aria-label={t('removePhoto')}
                onClick={() => setPhotoUrl(null)}
                className="absolute top-1 right-1 p-0.5 rounded-full bg-black/70 text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {currency !== data.settings.mainCurrency && resolvedAmount > 0 && (
            <div className="text-xs text-muted text-center">
              ≈ {formatMoney(mainValues.mainAmount, data.settings.mainCurrency, data.settings.subCurrencies)}
            </div>
          )}
        </div>
      </div>

      {/* Save & Continue stay in view above the keypad; only the fields scroll. On a low screen the amount needs the room. */}
      <div
        className={`shrink-0 flex items-center gap-2 px-4 py-2 border-t subtle-border ${
          activeKeypad ? '[@media(max-height:620px)]:hidden' : ''
        }`}
      >
        <button
          type="button"
          onClick={() => (isEditingBookmark ? handleSaveAsBookmark() : handleSave(false))}
          className={`flex-1 py-2.5 rounded-xl font-semibold text-sm shadow-sm active:scale-[0.99] transition cursor-pointer ${saveBtnStyle}`}
        >
          {t('save')}
        </button>
        {!initialTx && !isEditingBookmark && (
          <button
            type="button"
            onClick={() => handleSave(true)}
            className="px-4 py-2.5 rounded-xl border border-line-strong text-sm font-medium text-primary hover:bg-tint cursor-pointer"
          >
            {t('continue')}
          </button>
        )}
        {initialTx && (
          <button
            type="button"
            aria-label={t('delete')}
            onClick={() => setConfirmDelete(true)}
            className="px-4 py-2.5 rounded-xl border border-expense/40 text-expense hover:bg-expense/10 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {receiptScan && (
        <ReceiptScanDialog
          scan={receiptScan}
          accountId={accountId}
          onRetry={() => fileInputRef.current?.click()}
          onClose={() => setReceiptScan(null)}
          onSaved={onClose}
        />
      )}

      {/* Inline Calculator Keypad */}
      {activeKeypad && (
        <CalculatorKeypad
          label={activeKeypad === 'fee' ? t('fees') : t('amount')}
          expression={activeKeypad === 'fee' ? feeExpr : amountExpr}
          currency={currency}
          mainCurrency={data.settings.mainCurrency}
          subCurrencies={data.settings.subCurrencies}
          txType={type}
          onChangeExpr={(val) =>
            activeKeypad === 'fee' ? setFeeExpr(val) : setAmountExpr(val)
          }
          onCycleCurrency={cycleCurrency}
          onConfirm={(val) => {
            const str = val > 0 ? toAmountText(val) : '';
            if (activeKeypad === 'fee') setFeeExpr(str);
            else setAmountExpr(str);
            setActiveKeypad(null);
          }}
          onClose={() => setActiveKeypad(null)}
        />
      )}

      {showRepInstSheet && (
        <RepInstSheet
          amount={resolvedAmount}
          currency={currency}
          installmentText={installmentText}
          typedMonths={typedMonths}
          installmentMonths={installmentMonths}
          repeatFreq={repeatFreq}
          onInstallmentText={setInstallmentText}
          onRepeatFreq={setRepeatFreq}
          onChoose={setRepInstMode}
          onClose={() => setShowRepInstSheet(false)}
        />
      )}

      {showCategoryPicker && type !== 'transfer' && (
        <CategoryPickerSheet
          type={type}
          categories={topCategories}
          categoryId={categoryId}
          onChoose={chooseCategory}
          onDeleted={handleCategoryDeleted}
          onClose={() => setShowCategoryPicker(false)}
        />
      )}

      {showAccountPicker && (
        <AccountPickerSheet
          label={showAccountPicker === 'to' ? t('to') : t('account')}
          onChoose={showAccountPicker === 'to' ? setToAccountId : setAccountId}
          onClose={() => setShowAccountPicker(null)}
        />
      )}

      {showTagSheet && (
        <TagSheet
          tags={tags}
          onChange={setTags}
          draft={newTagInput}
          onDraftChange={setNewTagInput}
          onClose={() => setShowTagSheet(false)}
        />
      )}

      {/* Delete confirmation */}
      {confirmDelete && initialTx && (
        <Dialog
          label={t('delete')}
          onClose={() => setConfirmDelete(false)}
          overlayClassName="absolute inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          className="w-full max-w-xs surface-bg rounded-2xl p-4 space-y-3 border subtle-border"
        >
          <div className="text-sm font-semibold">{t('delete')}</div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                deleteTransaction(initialTx.id, false);
                onClose();
              }}
              className="py-2.5 rounded-xl bg-expense-fill text-white text-sm font-medium cursor-pointer"
            >
              {t('delete')}
            </button>
            {initialTx.installmentGroupId && (
              <button
                type="button"
                onClick={() => {
                  deleteTransaction(initialTx.id, true);
                  onClose();
                }}
                className="py-2.5 rounded-xl bg-expense/20 text-expense text-sm font-medium cursor-pointer"
              >
                {t('delete')} ({t('all')} {t('installment')})
              </button>
            )}
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="py-2.5 rounded-xl elevated-bg text-sm text-secondary cursor-pointer"
            >
              {t('cancel')}
            </button>
          </div>
        </Dialog>
      )}

      {showBookmarks && (
        <BookmarkModal
          onClose={() => setShowBookmarks(false)}
          onSelectBookmark={applyBookmark}
        />
      )}
    </Dialog>
  );
};
