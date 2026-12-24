import React, { useMemo, useState } from 'react';
import { ChevronLeft, CreditCard, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Account, Transaction } from '../types/finance';
import { usesAccount } from '../utils/accounting';
import { clickable } from '../utils/a11y';
import { formatMoney, round2, toDayKey, uid } from '../utils/format';
import { toDayOfMonth } from '../utils/repair';
import { Dialog } from './Dialog';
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

  // Account form state
  const [formName, setFormName] = useState('');
  const [formGroupId, setFormGroupId] = useState(data.accountGroups[0]?.id ?? '');
  const [formCurrency, setFormCurrency] = useState(data.settings.mainCurrency);
  const [formInitial, setFormInitial] = useState('0');
  const [formInclude, setFormInclude] = useState(true);
  const [formSettlementDay, setFormSettlementDay] = useState('25');
  const [formPaymentDay, setFormPaymentDay] = useState('5');
  const [formLinkedAccountId, setFormLinkedAccountId] = useState('');

  const openAccountForm = (acc?: Account) => {
    if (acc) {
      setEditingAccount(acc);
      setFormName(acc.name);
      setFormGroupId(acc.groupId);
      setFormCurrency(acc.currency);
      setFormInitial(String(acc.initialBalance));
      setFormInclude(acc.includeInTotals);
      setFormSettlementDay(String(acc.settlementDay ?? 25));
      setFormPaymentDay(String(acc.paymentDay ?? 5));
      setFormLinkedAccountId(acc.linkedAccountId ?? '');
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
    }
  };

  const selectedGroupType = data.accountGroups.find((g) => g.id === formGroupId)?.groupType;

  const closeAccountForm = () => {
    setCreatingAccount(false);
    setEditingAccount(null);
  };

  const saveAccountForm = () => {
    if (!formName.trim()) return;
    const acc: Account = {
      id: editingAccount?.id ?? uid(),
      groupId: formGroupId,
      name: formName.trim(),
      currency: formCurrency,
      initialBalance: Number.parseFloat(formInitial) || 0,
      includeInTotals: formInclude,
      settlementDay: selectedGroupType === 'card' ? toDayOfMonth(formSettlementDay) ?? 25 : null,
      paymentDay: selectedGroupType === 'card' ? toDayOfMonth(formPaymentDay) ?? 5 : null,
      linkedAccountId: selectedGroupType === 'card' ? formLinkedAccountId || null : null,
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
      closeOnOverlay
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
        <div>
          <label className="text-xs text-muted">{t('accountGroup')}</label>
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
        </div>

        <div>
          <label className="text-xs text-muted">{t('account')}</label>
          <input
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="Ziraat, Shop&Fly..."
            className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-muted">{t('initialBalance')}</label>
            <input
              type="number"
              step="0.01"
              value={formInitial}
              onChange={(e) => setFormInitial(e.target.value)}
              className="w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none"
            />
          </div>
          <div>
            <label className="text-xs text-muted">{t('currency')}</label>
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
          </div>
        </div>

        {selectedGroupType === 'card' && (
          <div className="p-3 rounded-xl elevated-bg border subtle-border space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-muted">{t('settlementDay')}</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={formSettlementDay}
                  onChange={(e) => setFormSettlementDay(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg input-bg outline-none"
                />
              </div>
              <div>
                <label className="text-xs text-muted">{t('paymentDay')}</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={formPaymentDay}
                  onChange={(e) => setFormPaymentDay(e.target.value)}
                  className="w-full mt-1 px-2.5 py-1.5 rounded-lg input-bg outline-none"
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-muted">{t('linkedAccount')}</label>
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
            </div>
          </div>
        )}

        <label className="flex items-center justify-between py-1 cursor-pointer">
          <span className="text-sm">{t('includeInTotals')}</span>
          <input
            type="checkbox"
            checked={formInclude}
            onChange={(e) => setFormInclude(e.target.checked)}
            className="w-4 h-4 accent-[#ef5350]"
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
            className="px-3 py-2.5 rounded-xl border border-[#ef5350]/40 text-[#ef5350] cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          onClick={saveAccountForm}
          className="flex-1 py-2.5 rounded-xl bg-[#ef5350] text-white font-semibold text-sm cursor-pointer"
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
                <div className="text-lg font-bold text-[#ef5350]">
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
                className="px-3 py-1.5 rounded-xl bg-[#ef5350] text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{t('add')}</span>
              </button>
            </>
          ) : (
            <>
              <div>
                <div className="text-xs text-muted">{t('total')}</div>
                <div className={`text-lg font-bold ${comp.balance >= 0 ? 'text-[#4a90e2]' : 'text-[#ef5350]'}`}>
                  {formatMoney(comp.balance, acc.currency, data.settings.subCurrencies)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreatingTxForAccount(acc.id)}
                className="px-3 py-1.5 rounded-xl bg-[#ef5350] text-white text-xs font-semibold cursor-pointer"
              >
                + {t('add')}
              </button>
            </>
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
                tx.type === 'income' || isIncomingTransfer ? 'text-[#4a90e2]' : 'text-[#ef5350]';
              return (
                <div
                  key={tx.id}
                  {...clickable(() => setEditingTx(tx))}
                  className="flex items-center justify-between px-4 py-3 hover:bg-tint cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">
                      {cat?.icon ?? '🔁'} {tx.note || cat?.name || t('transfer')}
                    </div>
                    <div className="text-xs text-muted">{toDayKey(tx.date)}</div>
                  </div>
                  <span className={`text-sm font-medium ${color}`}>
                    {formatMoney(tx.mainAmount, data.settings.mainCurrency, data.settings.subCurrencies)}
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
              editMode ? 'text-[#ef5350] bg-[#ef5350]/10' : 'text-secondary hover:text-primary'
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
          <div className="text-[#4a90e2] font-semibold mt-0.5">
            {formatMoney(accountsSummary.assets, data.settings.mainCurrency, data.settings.subCurrencies, false)}
          </div>
        </div>
        <div>
          <div className="text-muted">{t('liabilities')}</div>
          <div className="text-[#ef5350] font-semibold mt-0.5">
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
                    <div className="text-[#ef5350] font-medium">
                      {formatMoney(groupPayable, data.settings.mainCurrency, data.settings.subCurrencies)}
                    </div>
                  </div>
                  <div className="col-span-4 text-right">
                    <div className="text-[10px] text-muted">{t('outstBalance')}</div>
                    <div className="text-[#ef5350] font-medium">
                      {formatMoney(groupOutst, data.settings.mainCurrency, data.settings.subCurrencies)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between px-4 py-2 bg-strip border-y subtle-border text-xs">
                  <span className="text-muted font-medium">{grp.name}</span>
                  <span className={groupTotal >= 0 ? 'text-[#4a90e2] font-medium' : 'text-[#ef5350] font-medium'}>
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
                            <div className="text-sm font-medium text-[#ef5350]">
                              {formatMoney(comp.balancePayable, comp.account.currency, data.settings.subCurrencies)}
                            </div>
                            <div className="text-[11px] text-muted">
                              {formatMoney(comp.balance, comp.account.currency, data.settings.subCurrencies)}
                            </div>
                          </div>
                          <div className="col-span-4 text-right text-sm font-medium text-[#ef5350]">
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
                            className={`text-sm font-medium ${comp.balance >= 0 ? 'text-[#4a90e2]' : 'text-[#ef5350]'}`}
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
                        className="shrink-0 p-2 mr-2 text-[#ef5350] cursor-pointer"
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
