import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  Pencil,
  Plus,
  Repeat,
  ScanLine,
  Star,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { scanReceipt, type ReceiptScanResult } from '../lib/api';
import type { Bookmark, Category, RepeatFrequency, Transaction, TransactionType } from '../types/finance';
import {
  evaluateCalculatorExpr,
  formatInputDate,
  formatMoney,
  getCurrencySymbol,
  parseWholeInRange,
  toDateOnly,
  toDayKey,
} from '../utils/format';
import { advanceDateByFrequency, computeMainValues, getFeeInTxCurrency } from '../utils/accounting';
import { clickable } from '../utils/a11y';
import { isValidDate } from '../utils/repair';
import { CalculatorKeypad } from './CalculatorKeypad';
import { CategoryDialog } from './CategoryDialog';
import { BookmarkModal } from './BookmarkModal';
import { Dialog } from './Dialog';
import { ReceiptImage } from './ReceiptImage';
import { ReceiptScanDialog } from './ReceiptScanDialog';

interface TransactionModalProps {
  initialTx?: Transaction | null;
  initialBookmark?: Bookmark | null;
  initialDate?: string;
  initialAccountId?: string;
  onClose: () => void;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  initialTx,
  initialBookmark,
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
    return amt > 0 ? String(amt).replace('.', ',') : '';
  });
  const [feeExpr, setFeeExpr] = useState<string>(() => {
    const fee = initialTx ? getFeeInTxCurrency(initialTx, data.settings) : 0;
    return fee > 0 ? String(fee).replace('.', ',') : '';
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

  // Active keypad / pickers
  const [activeKeypad, setActiveKeypad] = useState<'amount' | 'fee' | null>(
    initialTx ? null : 'amount'
  );
  const [showRepInstSheet, setShowRepInstSheet] = useState(false);
  const [repInstMode, setRepInstMode] = useState<'none' | 'installment' | 'repeat'>('none');
  // As typed, so "18" is not changed after the "1"
  const [installmentText, setInstallmentText] = useState('3');
  const typedMonths = parseWholeInRange(installmentText, 2, 60);
  const installmentMonths = typedMonths ?? 2;
  const [repeatFreq, setRepeatFreq] = useState<RepeatFrequency>('monthly');

  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  // In the picker, a tap opens the category for editing instead of choosing it
  const [isEditingCategories, setIsEditingCategories] = useState(false);
  const [categoryDialog, setCategoryDialog] = useState<{ category?: Category } | null>(null);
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

  const subCategoriesFor = (parentId: string) =>
    data.categories.filter((c) => c.parentId === parentId);

  const recentNoteSuggestions = useMemo(() => {
    const q = note.trim().toLowerCase();
    const seen = new Set<string>();
    const list: string[] = [];
    for (const tx of data.transactions) {
      if (!tx.note) continue;
      if (q && !tx.note.toLowerCase().includes(q)) continue;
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

  const closeCategoryPicker = () => {
    setShowCategoryPicker(false);
    setIsEditingCategories(false);
  };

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
  const resolvedFee = evaluateCalculatorExpr(feeExpr) ?? 0;
  const mainValues = computeMainValues(
    { amount: resolvedAmount, currency, fee: type === 'transfer' ? resolvedFee : 0 },
    data.settings,
    initialTx
  );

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
    addBookmark({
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
    });
    setBookmarkToast(true);
    setTimeout(() => setBookmarkToast(false), 1800);
  };

  const applyBookmark = (bm: Bookmark) => {
    setType(bm.type);
    setAmountExpr(bm.amount > 0 ? String(bm.amount).replace('.', ',') : '');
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
      ? 'bg-[#4a90e2] text-white'
      : type === 'expense'
        ? 'bg-[#ef5350] text-white'
        : 'bg-zinc-200 text-zinc-900';

  const selectedCat = categoryId ? catMap.get(categoryId) : undefined;
  const selectedSub = subcategoryId ? catMap.get(subcategoryId) : undefined;
  const selectedAcc = accMap.get(accountId);
  const selectedToAcc = accMap.get(toAccountId);

  return (
    <Dialog
      label={titleLabel}
      onClose={onClose}
      overlayClassName="safe-top fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-xs"
      className="w-full h-full sm:h-[720px] sm:max-w-md sm:rounded-2xl app-bg border subtle-border pb-[env(safe-area-inset-bottom)] flex flex-col overflow-hidden shadow-2xl relative"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between px-3 py-3 surface-bg">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-0.5 text-sm text-secondary hover:text-primary cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
          <span>{t('navTrans')}</span>
        </button>
        <h2 className="text-base font-semibold">{titleLabel}</h2>
        <div className="flex items-center gap-1">
          {!initialTx && type === 'expense' && (
            <>
              <input ref={fileInputRef} type="file" accept="image/*" onChange={handleReceiptFile} className="hidden" />
              <button
                type="button"
                aria-label={t('scanReceipt')}
                title={t('scanReceipt')}
                onClick={() => fileInputRef.current?.click()}
                className="p-1.5 text-secondary hover:text-[#ef5350] cursor-pointer"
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
              ? 'border-[#4a90e2] text-[#4a90e2] bg-[#4a90e2]/10'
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
              ? 'border-[#ef5350] text-[#ef5350] bg-[#ef5350]/10'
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
                    ? 'text-[#ef5350] bg-[#ef5350]/10'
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

        {/* Amount */}
        <div
          className={`flex items-center gap-2 border-b ${
            activeKeypad === 'amount'
              ? type === 'income'
                ? 'border-[#4a90e2]'
                : type === 'expense'
                  ? 'border-[#ef5350]'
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
          {type === 'transfer' && (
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
          <button
            type="button"
            aria-label={t('important')}
            aria-pressed={isImportant}
            onClick={() => setIsImportant((v) => !v)}
            className={`w-6 h-6 rounded border flex items-center justify-center text-xs font-bold cursor-pointer transition ${
              isImportant
                ? 'border-[#ef5350] bg-[#ef5350]/20 text-[#ef5350]'
                : 'border-line-strong text-muted hover:text-secondary'
            }`}
            title={t('important')}
          >
            !
          </button>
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#4a90e2]/20 text-[#4a90e2] text-xs cursor-pointer"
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

          {/* Save & Continue buttons */}
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => handleSave(false)}
              className={`flex-1 py-3 rounded-xl font-semibold text-sm shadow-sm active:scale-[0.99] transition cursor-pointer ${saveBtnStyle}`}
            >
              {t('save')}
            </button>
            {!initialTx && (
              <button
                type="button"
                onClick={() => handleSave(true)}
                className="px-4 py-3 rounded-xl border border-line-strong text-sm font-medium text-primary hover:bg-tint cursor-pointer"
              >
                {t('continue')}
              </button>
            )}
            {initialTx && (
              <button
                type="button"
                aria-label={t('delete')}
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-3 rounded-xl border border-[#ef5350]/40 text-[#ef5350] hover:bg-[#ef5350]/10 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          {currency !== data.settings.mainCurrency && resolvedAmount > 0 && (
            <div className="text-xs text-muted text-center">
              ≈ {formatMoney(mainValues.mainAmount, data.settings.mainCurrency, data.settings.subCurrencies)}
            </div>
          )}
        </div>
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
            const str = val > 0 ? String(val).replace('.', ',') : '';
            if (activeKeypad === 'fee') setFeeExpr(str);
            else setAmountExpr(str);
            setActiveKeypad(null);
          }}
          onClose={() => setActiveKeypad(null)}
        />
      )}

      {/* Rep / Inst Sheet */}
      {showRepInstSheet && (
        <Dialog
          label={t('repInst')}
          onClose={() => setShowRepInstSheet(false)}
          overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
          className="w-full surface-bg rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 border-t subtle-border"
        >
          <div className="text-sm font-semibold text-center pb-1 border-b subtle-border">
            {t('repInst')}
          </div>

          <div className="space-y-2">
            <div className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('installment')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setRepInstMode('installment');
                    setShowRepInstSheet(false);
                  }}
                  className="text-xs px-3 py-1 rounded-lg bg-[#ef5350] text-white cursor-pointer"
                >
                  {t('ok')}
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {[2, 3, 4, 6, 9, 12].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setInstallmentText(String(m))}
                    className={`px-3 py-1 rounded-lg text-xs border cursor-pointer ${
                      typedMonths === m
                        ? 'border-[#ef5350] text-[#ef5350] bg-[#ef5350]/10'
                        : 'border-line-strong text-secondary'
                    }`}
                  >
                    {m} {t('months')}
                  </button>
                ))}
                <input
                  type="number"
                  min={2}
                  max={60}
                  aria-label={t('installmentCount')}
                  value={installmentText}
                  onChange={(e) => setInstallmentText(e.target.value)}
                  onBlur={() => setInstallmentText(String(installmentMonths))}
                  className="w-16 px-2 py-1 rounded-lg input-bg text-xs text-center outline-none"
                />
              </div>
              {resolvedAmount > 0 && typedMonths !== null && (
                <div className="text-xs text-muted">
                  ≈ {formatMoney(resolvedAmount / typedMonths, currency, data.settings.subCurrencies)} / {t('perMonth')}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('repeat')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setRepInstMode('repeat');
                    setShowRepInstSheet(false);
                  }}
                  className="text-xs px-3 py-1 rounded-lg bg-[#4a90e2] text-white cursor-pointer"
                >
                  {t('ok')}
                </button>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    ['daily', t('freqDaily')],
                    ['weekly', t('freqWeekly')],
                    ['biweekly', t('freqBiweekly')],
                    ['monthly', t('freqMonthly')],
                    ['yearly', t('freqYearly')],
                  ] as const
                ).map(([freq, lbl]) => (
                  <button
                    key={freq}
                    type="button"
                    onClick={() => setRepeatFreq(freq)}
                    className={`px-2.5 py-1 rounded-lg text-xs border cursor-pointer ${
                      repeatFreq === freq
                        ? 'border-[#4a90e2] text-[#4a90e2] bg-[#4a90e2]/10'
                        : 'border-line-strong text-secondary'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setRepInstMode('none');
                setShowRepInstSheet(false);
              }}
              className="py-2.5 rounded-xl elevated-bg text-sm text-secondary cursor-pointer"
            >
              {t('none')}
            </button>
            <button
              type="button"
              onClick={() => setShowRepInstSheet(false)}
              className="py-2.5 rounded-xl elevated-bg text-sm font-medium cursor-pointer"
            >
              {t('cancel')}
            </button>
          </div>
        </Dialog>
      )}

      {/* Category Picker Sheet */}
      {showCategoryPicker && (
        <Dialog
          label={t('category')}
          onClose={closeCategoryPicker}
          overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
          className="w-full max-h-[75%] surface-bg rounded-t-2xl pb-[env(safe-area-inset-bottom)] flex flex-col border-t subtle-border"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b subtle-border">
            <span className="text-sm font-semibold">{t('category')}</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsEditingCategories(!isEditingCategories)}
                className="px-2 py-1 text-sm text-[#4a90e2] cursor-pointer"
              >
                {t(isEditingCategories ? 'done' : 'edit')}
              </button>
              <button
                type="button"
                aria-label={t('close')}
                onClick={closeCategoryPicker}
                className="p-1 text-secondary cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div className="overflow-y-auto p-3 grid grid-cols-3 gap-2">
            {topCategories.map((cat) => {
              const subs = subCategoriesFor(cat.id);
              const isSel = categoryId === cat.id;
              return (
                <div key={cat.id} className="col-span-1 space-y-1">
                  <button
                    type="button"
                    aria-label={isEditingCategories ? `${t('edit')}: ${cat.name}` : undefined}
                    onClick={() => {
                      if (isEditingCategories) {
                        setCategoryDialog({ category: cat });
                        return;
                      }
                      chooseCategory(cat);
                      if (subs.length === 0) closeCategoryPicker();
                    }}
                    className={`relative w-full p-2.5 rounded-xl border text-center flex flex-col items-center gap-1 cursor-pointer transition ${
                      isSel && !isEditingCategories
                        ? 'border-[#ef5350] bg-[#ef5350]/10'
                        : 'border-line-strong elevated-bg hover:bg-tint'
                    }`}
                  >
                    {isEditingCategories && <Pencil className="absolute top-2 right-2 w-3.5 h-3.5 text-muted" />}
                    <span className="text-xl">{cat.icon}</span>
                    <span className="text-xs font-medium truncate w-full">{cat.name}</span>
                  </button>
                  {(isSel || isEditingCategories) && subs.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {subs.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          aria-label={isEditingCategories ? `${t('edit')}: ${sub.name}` : undefined}
                          onClick={() => {
                            if (isEditingCategories) {
                              setCategoryDialog({ category: sub });
                              return;
                            }
                            setSubcategoryId(sub.id);
                            closeCategoryPicker();
                          }}
                          className="px-2 py-1 rounded bg-tint-strong text-[11px] text-primary flex items-center gap-1 cursor-pointer"
                        >
                          {sub.name}
                          {isEditingCategories && <Pencil className="w-3 h-3 text-muted" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setCategoryDialog({})}
              className="self-start w-full p-2.5 rounded-xl border border-dashed border-line-strong text-secondary text-center flex flex-col items-center gap-1 cursor-pointer transition hover:bg-tint"
            >
              <span className="h-7 flex items-center">
                <Plus className="w-5 h-5" />
              </span>
              <span className="text-xs font-medium truncate w-full">{t('newCategory')}</span>
            </button>
          </div>
        </Dialog>
      )}

      {/* New category or the edited one, above the picker */}
      {categoryDialog && type !== 'transfer' && (
        <CategoryDialog
          type={type}
          category={categoryDialog.category}
          onClose={() => setCategoryDialog(null)}
          onSaved={(cat) => {
            if (categoryDialog.category) return;
            chooseCategory(cat);
            closeCategoryPicker();
          }}
          onDeleted={handleCategoryDeleted}
        />
      )}

      {/* Account Picker Sheet */}
      {showAccountPicker && (
        <Dialog
          label={showAccountPicker === 'to' ? t('to') : t('account')}
          onClose={() => setShowAccountPicker(null)}
          overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
          className="w-full max-h-[75%] surface-bg rounded-t-2xl pb-[env(safe-area-inset-bottom)] flex flex-col border-t subtle-border"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b subtle-border">
            <span className="text-sm font-semibold">
              {showAccountPicker === 'to' ? t('to') : t('account')}
            </span>
            <button
              type="button"
              aria-label={t('close')}
              onClick={() => setShowAccountPicker(null)}
              className="p-1 text-secondary cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="overflow-y-auto divide-y divide-line">
            {data.accountGroups.map((grp) => {
              const accs = data.accounts.filter((a) => a.groupId === grp.id);
              if (accs.length === 0) return null;
              return (
                <div key={grp.id}>
                  <div className="px-4 py-1.5 text-xs font-medium text-muted bg-strip">
                    {grp.name}
                  </div>
                  {accs.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => {
                        if (showAccountPicker === 'to') setToAccountId(acc.id);
                        else setAccountId(acc.id);
                        setShowAccountPicker(null);
                      }}
                      className="w-full text-left px-4 py-3 text-sm hover:bg-tint flex items-center justify-between cursor-pointer"
                    >
                      <span>{acc.name}</span>
                      <span className="text-xs text-muted">{acc.currency}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </Dialog>
      )}

      {/* Tag Sheet */}
      {showTagSheet && (
        <Dialog
          label={t('tags')}
          onClose={() => setShowTagSheet(false)}
          overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
          className="w-full surface-bg rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 border-t subtle-border"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold flex items-center gap-1.5">
              <TagIcon className="w-4 h-4" /> {t('tags')}
            </span>
            <button
              type="button"
              aria-label={t('close')}
              onClick={() => setShowTagSheet(false)}
              className="p-1 text-secondary cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newTagInput}
              onChange={(e) => setNewTagInput(e.target.value)}
              placeholder={t('newTag')}
              className="flex-1 px-3 py-2 rounded-xl input-bg text-sm outline-none"
            />
            <button
              type="button"
              onClick={() => {
                const clean = newTagInput.trim();
                if (clean && !tags.includes(clean)) setTags([...tags, clean]);
                setNewTagInput('');
              }}
              className="px-4 py-2 rounded-xl bg-[#4a90e2] text-white text-sm font-medium cursor-pointer"
            >
              {t('add')}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {data.tags.map((tg) => {
              const active = tags.includes(tg.name);
              return (
                <button
                  key={tg.id}
                  type="button"
                  onClick={() =>
                    setTags(
                      active ? tags.filter((x) => x !== tg.name) : [...tags, tg.name]
                    )
                  }
                  className={`px-3 py-1.5 rounded-full text-xs border cursor-pointer ${
                    active
                      ? 'border-[#4a90e2] bg-[#4a90e2]/20 text-[#4a90e2]'
                      : 'border-line-strong text-secondary'
                  }`}
                >
                  #{tg.name}
                </button>
              );
            })}
          </div>
        </Dialog>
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
              className="py-2.5 rounded-xl bg-[#ef5350] text-white text-sm font-medium cursor-pointer"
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
                className="py-2.5 rounded-xl bg-[#ef5350]/20 text-[#ef5350] text-sm font-medium cursor-pointer"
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
