import React, { useMemo, useState } from 'react';
import { ChevronLeft, CreditCard, Pencil, Plus, Scale, Trash2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Account, Transaction } from '../types/finance';
import { getSourceValue, getTargetValue, usesAccount } from '../utils/accounting';
import { getBalanceOn } from '../utils/balances';
import { clickable } from '../utils/a11y';
import { formatMoney, round2, toDateOnly, toDayKey, uid } from '../utils/format';
import { toDayOfMonth } from '../utils/repair';
import { readAmount } from '../utils/importExport';
import { Dialog } from './Dialog';
import { EqualizeDialog } from './EqualizeDialog';
import { PayCardDialog } from './PayCardDialog';
import { TransactionModal } from './TransactionModal';

export const AccountsTab: React.FC = () => {
  const { data, accountsSummary, upsertAccount, deleteAccount } = useFinance();
  const t = useT(data.settings.language);

  const [editMode, setEditMode] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [creatingTxForAccount, setCreatingTxForAccount] = useState<string | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [openDialog, setOpenDialog] = useState<'equalize' | 'pay' | null>(null);

  // Account form state
  const [formName, setFormName] = useState('');
  const [formGroupId, setFormGroupId] = useState(data.accountGroups[0]?.id ?? '');
  const [formCurrency, setFormCurrency] = useState(data.settings.mainCurrency);
  const [formInitial, setFormInitial] = useState('0');
  const [formInclude, setFormInclude] = useState(true);
  const [formSettlementDay, setFormSettlementDay] = useState('25');
  const [formPaymentDay, setFormPaymentDay] = useState('5');
  const [formNote, setFormNote] = useState('');
  const [formLinkedAccountId, setFormLinkedAccountId] = useState('');

  const balanceText = (acc: Account) => String(round2(acc.initialBalance)).replace('.', ',');

  const openAccountForm = (acc?: Account) => {
    if (acc) {
      setEditingAccount(acc);
      setFormName(acc.name);
      setFormGroupId(acc.groupId);
      setFormCurrency(acc.currency);
      setFormInitial(balanceText(acc));
      setFormInclude(acc.includeInTotals);
      setFormSettlementDay(String(acc.settlementDay ?? 25));
      setFormPaymentDay(String(acc.paymentDay ?? 5));
      setFormLinkedAccountId(acc.linkedAccountId ?? '');
      setFormNote(acc.note ?? '');
    } else {
      setEditingAccount(null);
      setCreatingAccount(true);
      setFormName('');
      setFormGroupId(data.accountGroups[0]?.id ?? '');
      setFormCurrency(data.settings.mainCurrency);
      setFormInitial('0');
      setFormInclude(true);
      setFormSettlementDay('25');
      setFormPaymentDay('5');
      setFormLinkedAccountId('');
      setFormNote('');
    }
  };

  const selectedGroupType = data.accountGroups.find((g) => g.id === formGroupId)?.groupType;

  const closeAccountForm = () => {
    setCreatingAccount(false);
    setEditingAccount(null);
  };

  /** null: not a number, so it is not saved as 0. A balance nobody edited keeps every decimal it was saved with. */
  const formBalance =
    editingAccount && formInitial === balanceText(editingAccount)
      ? editingAccount.initialBalance
      : formInitial.trim()
        ? readAmount(formInitial)
        : 0;
  const canSaveForm = Boolean(formName.trim()) && formBalance !== null;

  const saveAccountForm = () => {
    if (!canSaveForm) return;
    const acc: Account = {
      ...editingAccount,
      id: editingAccount?.id ?? uid(),
      groupId: formGroupId,
      name: formName.trim(),
      currency: formCurrency,
      initialBalance: formBalance ?? 0,
      includeInTotals: formInclude,
      settlementDay: selectedGroupType === 'card' ? toDayOfMonth(formSettlementDay) ?? 25 : null,
      paymentDay: selectedGroupType === 'card' ? toDayOfMonth(formPaymentDay) ?? 5 : null,
      linkedAccountId: selectedGroupType === 'card' ? formLinkedAccountId || null : null,
      note: formNote.trim(),
      sortOrder: editingAccount?.sortOrder ?? data.accounts.length,
    };
    upsertAccount(acc);
    closeAccountForm();
  };

  /** Deletes the account after a confirmation that says what else goes with it. Returns false if cancelled. */
  const confirmDeleteAccount = (acc: Account): boolean => {
    const txCount = data.transactions.filter((tx) => usesAccount(tx, acc.id)).length;
    const ruleCount = data.repeatRules.filter((r) => usesAccount(r.template, acc.id)).length;
    const message = t('accountDeleteConfirm')
      .replace('{tx}', String(txCount))
      .replace('{rules}', String(ruleCount))
      .replace('{name}', () => acc.name);
    if (!window.confirm(message)) return false;
    deleteAccount(acc.id);
    return true;
  };

  const catMap = useMemo(() => new Map(data.categories.map((c) => [c.id, c])), [data.categories]);

  // Opened from the list and from the ledger
  const accountForm = (creatingAccount || editingAccount) && (
    <Dialog
      label={`${editingAccount ? t('edit') : t('add')} — ${t('account')}`}
      onClose={closeAccountForm}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border max-h-[85vh] overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          {editingAccount ? t('edit') : t('add')} — {t('account')}
        </h3>
        <button
          type="button"
          aria-label={t('close')}
          onClick={closeAccountForm}
          className="p-1 text-secondary cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="space-y-2.5 text-sm">
        <label className="block">
          <span className="text-xs text-muted">{t('accountGroup')}</span>
          <select
            value={formGroupId}
            onChange={(e) => setFormGroupId(e.target.value)}
            className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
          >
            {data.accountGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-xs text-muted">{t('account')}</span>
          <input
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="Ziraat, Shop&Fly..."
            className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-xs text-muted">{t('initialBalance')}</span>
            <input
              type="text" // the numeric keyboard of a phone has no minus
              value={formInitial}
              onChange={(e) => setFormInitial(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-muted">{t('currency')}</span>
            <select
              value={formCurrency}
              onChange={(e) => setFormCurrency(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
            >
              <option value={data.settings.mainCurrency}>{data.settings.mainCurrency}</option>
              {data.settings.subCurrencies.map((sc) => (
                <option key={sc.code} value={sc.code}>
                  {sc.code}
                </option>
              ))}
            </select>
          </label>
        </div>

        {selectedGroupType === 'card' && (
          <div className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-muted">{t('settlementDay')}</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={formSettlementDay}
                  onChange={(e) => setFormSettlementDay(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg input-bg outline-none"
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted">{t('paymentDay')}</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={formPaymentDay}
                  onChange={(e) => setFormPaymentDay(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg input-bg outline-none"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-xs text-muted">{t('linkedAccount')}</span>
              <select
                value={formLinkedAccountId}
                onChange={(e) => setFormLinkedAccountId(e.target.value)}
                className="w-full mt-1 px-2.5 py-1.5 rounded-lg input-bg outline-none"
              >
                <option value="">—</option>
                {data.accounts
                  .filter((a) => a.id !== editingAccount?.id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        )}

        <label className="block">
          <span className="text-xs text-muted">{t('note')}</span>
          <input
            type="text"
            value={formNote}
            onChange={(e) => setFormNote(e.target.value)}
            className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
          />
        </label>

        <label className="flex items-center justify-between py-1 cursor-pointer">
          <span className="text-sm">{t('includeInTotals')}</span>
          <input
            type="checkbox"
            checked={formInclude}
            onChange={(e) => setFormInclude(e.target.checked)}
            className="w-4 h-4 accent-expense"
          />
        </label>
      </div>

      <div className="flex gap-2 pt-2">
        {editingAccount && (
          <button
            type="button"
            aria-label={t('delete')}
            onClick={() => {
              if (!confirmDeleteAccount(editingAccount)) return;
          setEditingAccount(null);
          setSelectedAccountId(null);
            }}
            className="px-3 py-2.5 rounded-xl border border-expense/40 text-expense cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          onClick={saveAccountForm}
          disabled={!canSaveForm}
          className="flex-1 py-2.5 rounded-xl bg-expense-fill text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
        >
          {t('save')}
        </button>
      </div>
    </Dialog>
  );

  // Ledger view for a specific account
  const comp = selectedAccountId ? accountsSummary.byAccountId[selectedAccountId] : undefined;
  if (comp) {
    const acc = comp.account;
    const isCard = comp.group?.groupType === 'card';
    const ledgerTxs = data.transactions
      .filter((tx) => tx.accountId === acc.id || tx.toAccountId === acc.id)
      .sort((a, b) => b.date.localeCompare(a.date));
    const today = toDateOnly(new Date());
    const laterCount = ledgerTxs.filter((tx) => toDayKey(tx.date) > today).length;
    const balanceToday = getBalanceOn(acc, data.transactions, data.settings, today);

    return (
      <div className="flex flex-col h-full relative">
        <div className="surface-bg px-4 py-3 border-b subtle-border flex items-center justify-between">
          <button
            type="button"
            onClick={() => setSelectedAccountId(null)}
            className="flex items-center gap-1 text-sm text-secondary hover:text-primary cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
            <span>{t('accountsTitle')}</span>
          </button>
          <h2 className="text-base font-semibold">{acc.name}</h2>
          <button
            type="button"
            aria-label={t('edit')}
            onClick={() => openAccountForm(acc)}
            className="p-1.5 text-secondary hover:text-primary cursor-pointer"
          >
            <Pencil className="w-4 h-4" />
          </button>
        </div>

        {/* Account Balance Card */}
        <div className="surface-bg px-4 py-3 border-b subtle-border flex items-center justify-between">
          {isCard ? (
            <>
              <div>
                <div className="text-xs text-muted">{t('balancePayable')}</div>
                <div className="text-lg font-bold text-expense">
                  {formatMoney(comp.balancePayable, acc.currency, data.settings.subCurrencies)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">{t('outstBalance')}</div>
                <div className="text-lg font-bold text-primary">
                  {formatMoney(comp.outstBalance, acc.currency, data.settings.subCurrencies)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreatingTxForAccount(acc.id)}
                className="px-3 py-1.5 rounded-xl bg-expense-fill text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{t('add')}</span>
              </button>
            </>
          ) : (
            <>
              <div>
                <div className="text-xs text-muted">{t('total')}</div>
                <div className={`text-lg font-bold ${comp.balance >= 0 ? 'text-income' : 'text-expense'}`}>
                  {formatMoney(comp.balance, acc.currency, data.settings.subCurrencies)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreatingTxForAccount(acc.id)}
                className="px-3 py-1.5 rounded-xl bg-expense-fill text-white text-xs font-semibold cursor-pointer"
              >
                + {t('add')}
              </button>
            </>
          )}
        </div>

        <div className="surface-bg px-4 py-2 border-b subtle-border flex flex-wrap items-center gap-2 text-xs">
          {!isCard && laterCount > 0 && (
            <span className="basis-full text-muted">
              {t('balanceToday')}:{' '}
              <span className="font-semibold text-primary">
                {formatMoney(balanceToday, acc.currency, data.settings.subCurrencies)}
              </span>{' '}
              ({t('balanceTodayInfo').replace('{n}', String(laterCount))})
            </span>
          )}
          <button
            type="button"
            onClick={() => setOpenDialog('equalize')}
            className="px-3 py-1.5 rounded-xl elevated-bg border subtle-border font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-tint"
          >
            <Scale className="w-3.5 h-3.5" />
            {t('equalize')}
          </button>
          {isCard && (
            <button
              type="button"
              onClick={() => setOpenDialog('pay')}
              className="px-3 py-1.5 rounded-xl elevated-bg border subtle-border font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-tint"
            >
              <CreditCard className="w-3.5 h-3.5" />
              {t('payCard')}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-line pb-[calc(5rem+env(safe-area-inset-bottom))]">
          {ledgerTxs.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted">{t('noData')}</div>
          ) : (
            ledgerTxs.map((tx) => {
              const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
              const isIncomingTransfer = tx.type === 'transfer' && tx.toAccountId === acc.id;
              const color =
                tx.type === 'income' || isIncomingTransfer ? 'text-income' : 'text-expense';
              return (
                <div
                  key={tx.id}
                  {...clickable(() => setEditingTx(tx))}
                  className="flex items-center justify-between px-4 py-3 hover:bg-tint cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {cat?.icon ?? (tx.type === 'transfer' ? '🔁' : '📌')} {tx.note || cat?.name || t(tx.type === 'transfer' ? 'transfer' : 'uncategorized')}
                    </div>
                    <div className="text-xs text-muted">{toDayKey(tx.date)}</div>
                  </div>
                  <span className={`text-sm font-medium ${color}`}>
                    {formatMoney(
                      (isIncomingTransfer ? getTargetValue : getSourceValue)(tx, acc, data.settings),
                      acc.currency,
                      data.settings.subCurrencies
                    )}
                  </span>
                </div>
              );
            })
          )}
        </div>

        {(creatingTxForAccount || editingTx) && (
          <TransactionModal
            initialTx={editingTx}
            initialAccountId={creatingTxForAccount ?? undefined}
            onClose={() => {
              setCreatingTxForAccount(null);
              setEditingTx(null);
            }}
          />
        )}
        {openDialog === 'equalize' && <EqualizeDialog account={acc} onClose={() => setOpenDialog(null)} />}
        {openDialog === 'pay' && <PayCardDialog card={acc} onClose={() => setOpenDialog(null)} />}
        {accountForm}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full relative">
      {/* Header */}
      <div className="surface-bg px-4 py-3.5 border-b subtle-border flex items-center justify-between">
        <div className="w-12" />
        <h1 className="text-base font-semibold">{t('accountsTitle')}</h1>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t('edit')}
            aria-pressed={editMode}
            onClick={() => setEditMode((v) => !v)}
            className={`p-1.5 rounded-lg cursor-pointer ${
              editMode ? 'text-expense bg-expense/10' : 'text-secondary hover:text-primary'
            }`}
          >
            <Pencil className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={t('add')}
            onClick={() => openAccountForm()}
            className="p-1.5 rounded-lg text-secondary hover:text-primary cursor-pointer"
          >
            <Plus className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Assets / Liabilities / Total */}
      <div className="grid grid-cols-3 text-center py-2.5 surface-bg border-b subtle-border text-xs">
        <div>
          <div className="text-muted">{t('assets')}</div>
          <div className="text-income font-semibold mt-0.5">
            {formatMoney(accountsSummary.assets, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
        <div>
          <div className="text-muted">{t('liabilities')}</div>
          <div className="text-expense font-semibold mt-0.5">
            {formatMoney(accountsSummary.liabilities, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
        <div>
          <div className="text-muted">{t('total')}</div>
          <div className="text-primary font-semibold mt-0.5">
            {formatMoney(accountsSummary.total, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
      </div>

      {/* Account Groups */}
      <div className="flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))]">
        {data.accountGroups.map((grp) => {
          const items = data.accounts
            .filter((a) => a.groupId === grp.id)
            .map((a) => accountsSummary.byAccountId[a.id])
            .filter(Boolean);
          if (items.length === 0) return null;

          const isCardGroup = grp.groupType === 'card';
          const groupTotal = round2(items.reduce((s, item) => s + item.main.balance, 0));
          const groupPayable = round2(items.reduce((s, item) => s + item.main.balancePayable, 0));
          const groupOutst = round2(items.reduce((s, item) => s + item.main.outstBalance, 0));

          return (
            <div key={grp.id} className="mb-2">
              {isCardGroup ? (
                <div className="grid grid-cols-12 items-end px-4 py-2 bg-strip border-y subtle-border text-xs">
                  <div className="col-span-4 text-muted font-medium">{grp.name}</div>
                  <div className="col-span-4 text-right">
                    <div className="text-[10px] text-muted">{t('balancePayable')}</div>
                    <div className="text-expense font-medium">
                      {formatMoney(groupPayable, data.settings.mainCurrency, data.settings.subCurrencies)}
                    </div>
                  </div>
                  <div className="col-span-4 text-right">
                    <div className="text-[10px] text-muted">{t('outstBalance')}</div>
                    <div className="text-expense font-medium">
                      {formatMoney(groupOutst, data.settings.mainCurrency, data.settings.subCurrencies)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between px-4 py-2 bg-strip border-y subtle-border text-xs">
                  <span className="text-muted font-medium">{grp.name}</span>
                  <span className={groupTotal >= 0 ? 'text-income font-medium' : 'text-expense font-medium'}>
                    {formatMoney(groupTotal, data.settings.mainCurrency, data.settings.subCurrencies)}
                  </span>
                </div>
              )}

              <div className="divide-y divide-line">
                {items.map((comp) => (
                  <div key={comp.account.id} className="flex items-center hover:bg-tint transition">
                    <div
                      {...clickable(() => {
                        if (editMode) openAccountForm(comp.account);
                        else setSelectedAccountId(comp.account.id);
                      })}
                      className="flex-1 min-w-0 flex items-center justify-between px-4 py-3.5 cursor-pointer"
                    >
                      {isCardGroup ? (
                        <div className="w-full grid grid-cols-12 items-center">
                          <div className="col-span-4 font-medium text-sm truncate pr-2">
                            {comp.account.name}
                            {!comp.account.includeInTotals && (
                              <span className="ml-1 text-[10px] text-muted">({t('excluded')})</span>
                            )}
                          </div>
                          <div className="col-span-4 text-right">
                            <div className="text-sm font-medium text-expense">
                              {formatMoney(comp.balancePayable, comp.account.currency, data.settings.subCurrencies)}
                            </div>
                            <div className="text-[11px] text-muted">
                              {formatMoney(comp.balance, comp.account.currency, data.settings.subCurrencies)}
                            </div>
                          </div>
                          <div className="col-span-4 text-right text-sm font-medium text-expense">
                            {formatMoney(comp.outstBalance, comp.account.currency, data.settings.subCurrencies)}
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-medium truncate">{comp.account.name}</span>
                            {!comp.account.includeInTotals && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-tint-strong text-secondary">
                                {t('excluded')}
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-sm font-medium ${comp.balance >= 0 ? 'text-income' : 'text-expense'}`}
                          >
                            {formatMoney(comp.balance, comp.account.currency, data.settings.subCurrencies)}
                          </span>
                        </>
                      )}
                    </div>
                    {editMode && (
                      <button
                        type="button"
                        aria-label={`${t('delete')}: ${comp.account.name}`}
                        onClick={() => confirmDeleteAccount(comp.account)}
                        className="shrink-0 p-2 mr-2 text-expense cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {accountForm}
    </div>
  );
};
