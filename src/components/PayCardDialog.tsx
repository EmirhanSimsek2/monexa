import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Account } from '../types/finance';
import { computeMainValues, getRateToMain } from '../utils/accounting';
import { getBalanceOn, getCards, getPayingAccount } from '../utils/balances';
import { formatMoney, round2, toDateOnly } from '../utils/format';
import { readAmount } from '../utils/importExport';
import { isValidDate } from '../utils/repair';
import { Dialog } from './Dialog';

const toText = (amount: number) => (amount > 0 ? String(amount).replace('.', ',') : '');

/** Records a card payment: a transfer from the paying account to the card. It moves no real money. */
export const PayCardDialog: React.FC<{ card: Account; onClose: () => void }> = ({ card, onClose }) => {
  const { data, accountsSummary, addTransaction } = useFinance();
  const t = useT(data.settings.language);
  const today = toDateOnly(new Date());
  const { settings } = data;

  const debt = Math.max(0, -getBalanceOn(card, data.transactions, settings, today));
  const statement = Math.min(debt, accountsSummary.byAccountId[card.id]?.balancePayable ?? 0);
  const [fromId, setFromId] = useState(() => getPayingAccount(data, card, today)?.id ?? '');
  const [amountText, setAmountText] = useState(() => toText(statement || debt));
  const [day, setDay] = useState(today);

  const cardIds = new Set(getCards(data).map((c) => c.id));
  const from = data.accounts.find((a) => a.id === fromId);
  const amount = readAmount(amountText) ?? 0;
  const canSave = Boolean(from) && amount > 0 && isValidDate(day);
  const available = from ? getBalanceOn(from, data.transactions, settings, today) : 0;
  const cost = from ? round2((amount * getRateToMain(card.currency, settings)) / getRateToMain(from.currency, settings)) : 0;
  const money = (value: number, currency = card.currency) => formatMoney(value, currency, settings.subCurrencies);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!from || !canSave) return;
    addTransaction({
      type: 'transfer',
      date: `${day}T12:00:00.000Z`,
      amount,
      currency: card.currency,
      ...computeMainValues({ amount, currency: card.currency, fee: 0 }, settings),
      accountId: from.id,
      toAccountId: card.id,
      categoryId: null,
      subcategoryId: null,
      note: t('cardPayment'),
      description: '',
      tags: [],
      isImportant: false,
    });
    onClose();
  };

  const inputClass = 'w-full mt-1 px-3 py-2 rounded-xl input-bg outline-none';
  return (
    <Dialog
      label={`${t('payCard')} — ${card.name}`}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border max-h-[85dvh] overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold truncate">
          {t('payCard')} — {card.name}
        </h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
      <p className="text-xs text-muted">{t('payCardInfo')}</p>
      <form onSubmit={save} className="space-y-2.5 text-sm">
        <label className="block">
          <span className="text-xs text-muted">{t('from')}</span>
          <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={inputClass}>
            {!from && <option value="">—</option>}
            {data.accounts
              .filter((a) => !cardIds.has(a.id) && a.id !== card.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
        <label className="block">
          <span className="text-xs text-muted">
            {t('amount')} ({card.currency})
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-invalid={amount <= 0}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            className={inputClass}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {[
            { text: t('payStatement'), value: statement },
            { text: t('payAll'), value: debt },
          ]
            .filter((o, i) => o.value > 0 && (i === 0 || o.value !== statement))
            .map((option) => (
              <button
                key={option.text}
                type="button"
                onClick={() => setAmountText(toText(option.value))}
                className="px-3 py-1.5 rounded-xl elevated-bg border subtle-border text-xs cursor-pointer"
              >
                {option.text}: {money(option.value)}
              </button>
            ))}
        </div>
        <label className="block">
          <span className="text-xs text-muted">{t('date')}</span>
          <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} />
        </label>
        {from && cost > available && (
          <p role="status" className="text-xs text-expense">
            {t('payCardShort')
              .replace('{account}', () => from.name)
              .replace('{amount}', money(available, from.currency))}
          </p>
        )}
        <button
          type="submit"
          disabled={!canSave}
          className="w-full py-2.5 rounded-xl bg-expense-fill text-white font-semibold cursor-pointer disabled:opacity-50"
        >
          {t('payCardSave')}
        </button>
      </form>
    </Dialog>
  );
};
