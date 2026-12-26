import React, { useRef } from 'react';
import { Delete, Globe, X } from 'lucide-react';
import type { SubCurrency, TransactionType } from '../types/finance';
import { useFinance } from '../context/FinanceContext';
import { useKeys } from '../hooks/useKeys';
import { useT } from '../i18n/translations';
import { evaluateCalculatorExpr, getCurrencySymbol, toAmountText } from '../utils/format';

interface CalculatorKeypadProps {
  label: string;
  expression: string;
  currency: string;
  mainCurrency: string;
  subCurrencies: SubCurrency[];
  txType: TransactionType;
  onChangeExpr: (next: string) => void;
  onCycleCurrency: () => void;
  onConfirm: (resolvedValue: number) => void;
  onClose: () => void;
}

export const CalculatorKeypad: React.FC<CalculatorKeypadProps> = ({
  label,
  expression,
  currency,
  mainCurrency,
  subCurrencies,
  txType,
  onChangeExpr,
  onCycleCurrency,
  onConfirm,
  onClose,
}) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  const accentBg =
    txType === 'income' ? 'bg-income-fill text-white' : 'bg-expense-fill text-white';

  const append = (ch: string) => {
    if (ch === ',' || ch === '.') {
      const lastSeg = expression.split(/[+\-×÷]/).pop() ?? '';
      if (lastSeg.includes(',') || lastSeg.includes('.')) return;
      onChangeExpr(expression ? expression + ',' : '0,');
      return;
    }
    if (['+', '-', '×', '÷'].includes(ch)) {
      if (!expression) return;
      if (/[+\-×÷]$/.test(expression)) {
        onChangeExpr(expression.slice(0, -1) + ch);
      } else {
        onChangeExpr(expression + ch);
      }
      return;
    }
    onChangeExpr(expression === '0' ? ch : expression + ch);
  };

  const handleEquals = () => {
    const val = evaluateCalculatorExpr(expression);
    if (val !== null) {
      onChangeExpr(toAmountText(val));
    }
  };

  const handleOk = () => {
    const val = evaluateCalculatorExpr(expression);
    onConfirm(val ?? 0);
  };

  const rootRef = useRef<HTMLDivElement | null>(null);
  useKeys(rootRef, (key) => {
    const sign = { '*': '×', '/': '÷' }[key] ?? key;
    if (/^[0-9+\-×÷,.]$/.test(sign)) append(sign);
    else if (key === 'Backspace') onChangeExpr(expression.slice(0, -1));
    else if (key === '=') handleEquals();
    else if (key === 'Enter') handleOk();
    else return false;
    return true;
  });

  const previewVal = /[+\-×÷]/.test(expression) ? evaluateCalculatorExpr(expression) : null;
  const symbol = getCurrencySymbol(currency, subCurrencies);

  return (
    // A click must not move the focus to a key, or Enter would press that key again
    <div
      ref={rootRef}
      onMouseDown={(e) => e.preventDefault()}
      className="surface-bg border-t subtle-border select-none"
    >
      {/* Header bar */}
      <div className="flex items-center justify-between px-4 py-2.5 sm:py-1.5 bg-strip border-b subtle-border">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-secondary">{label}</span>
          {previewVal !== null && (
            <span className="text-xs px-2 py-0.5 rounded bg-tint-strong text-expense">
              = {symbol} {previewVal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCycleCurrency}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-tint hover:bg-tint-strong text-xs font-medium text-primary transition cursor-pointer"
            title={t('switchCurrency')}
            aria-label={`${t('switchCurrency')}: ${currency}`}
          >
            <Globe className="w-4 h-4 text-secondary" />
            <span>
              {currency}
              {currency !== mainCurrency ? ` (${symbol})` : ''}
            </span>
          </button>
          <button
            type="button"
            aria-label={t('close')}
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-tint-strong text-secondary cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Keypad 4-column grid */}
      <div className="grid grid-cols-4 divide-x divide-y divide-line text-lg font-medium">
        {['+', '-', '×', '÷'].map((op) => (
          <button
            key={op}
            type="button"
            onClick={() => append(op)}
            className="h-12 sm:h-11 flex items-center justify-center bg-key hover:bg-line text-secondary active:scale-95 transition cursor-pointer"
          >
            {op}
          </button>
        ))}

        {['7', '8', '9'].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => append(n)}
            className="h-13 sm:h-11 flex items-center justify-center hover:bg-tint active:bg-tint-strong transition cursor-pointer"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          onClick={handleEquals}
          className="h-13 sm:h-11 flex items-center justify-center bg-key hover:bg-line text-secondary cursor-pointer"
        >
          =
        </button>

        {['4', '5', '6'].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => append(n)}
            className="h-13 sm:h-11 flex items-center justify-center hover:bg-tint active:bg-tint-strong transition cursor-pointer"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          onClick={() => append(',')}
          className="h-13 sm:h-11 flex items-center justify-center bg-key hover:bg-line text-secondary cursor-pointer"
        >
          ,
        </button>

        {['1', '2', '3'].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => append(n)}
            className="h-13 sm:h-11 flex items-center justify-center hover:bg-tint active:bg-tint-strong transition cursor-pointer"
          >
            {n}
          </button>
        ))}
        <button
          type="button"
          aria-label={t('backspace')}
          onClick={() => onChangeExpr(expression.slice(0, -1))}
          className="h-13 sm:h-11 flex items-center justify-center bg-key hover:bg-line text-secondary cursor-pointer"
        >
          <Delete className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => append('00')}
          className="h-13 sm:h-11 flex items-center justify-center hover:bg-tint text-secondary cursor-pointer"
        >
          00
        </button>
        <button
          type="button"
          onClick={() => append('0')}
          className="h-13 sm:h-11 flex items-center justify-center hover:bg-tint active:bg-tint-strong transition cursor-pointer"
        >
          0
        </button>
        <button
          type="button"
          onClick={handleOk}
          className={`col-span-2 h-13 sm:h-11 flex items-center justify-center font-semibold tracking-wide ${accentBg} active:opacity-90 transition cursor-pointer`}
        >
          {t('ok')}
        </button>
      </div>
    </div>
  );
};
