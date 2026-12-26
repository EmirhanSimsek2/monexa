import type { LanguageCode, SubCurrency } from '../types/finance';

/** A gram of gold. It can hold savings but is no main currency. */
export const GOLD = 'GAU';

export const CURRENCY_SYMBOLS: Record<string, string> = {
  TRY: '₺',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CHF: 'CHF',
  CAD: 'C$',
  [GOLD]: 'gr',
};

/** The ISO code of a currency as people type it: "TL", "₺" and "try" are TRY. An unknown text only becomes upper case. */
export function normalizeCurrency(text: string): string {
  const code = text.trim().toUpperCase();
  if (code === 'TL') return 'TRY';
  return Object.keys(CURRENCY_SYMBOLS).find((known) => CURRENCY_SYMBOLS[known] === code) ?? code;
}

export function getCurrencySymbol(code: string, subCurrencies?: SubCurrency[]): string {
  const fromSub = subCurrencies?.find((s) => s.code === code);
  if (fromSub) return fromSub.symbol;
  return CURRENCY_SYMBOLS[code] ?? code;
}

/** Rounds to the cent. Adding 0 turns -0 into 0. */
export const round2 = (n: number): number => Math.round(n * 100) / 100 + 0;

/** An amount as the forms show it for editing: "12", "12,50". Both `evaluateCalculatorExpr` and `readAmount` read it back. */
export const toAmountText = (amount: number): string =>
  (Number.isInteger(amount) ? String(amount) : amount.toFixed(2)).replace('.', ',');

/** A number without decimals, for charts and other small places. */
export const formatWhole = (value: number): string =>
  new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(value);

export function formatMoney(
  amount: number,
  currencyCode = 'TRY',
  subCurrencies?: SubCurrency[],
  showSymbol = true
): string {
  // Less than half a cent is zero; a tiny negative would be shown as "-0,00"
  const safe = Number.isFinite(amount) && Math.abs(amount) >= 0.005 ? amount : 0;
  const formatted = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);

  if (!showSymbol) return formatted;
  const sym = getCurrencySymbol(currencyCode, subCurrencies);
  return `${sym} ${formatted}`;
}

export function formatDateHeader(isoDate: string, lang: LanguageCode): { dayNum: string; weekday: string } {
  const d = new Date(isoDate);
  const dayNum = String(d.getDate()).padStart(2, '0');
  const weekday = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-US', { weekday: 'short' }).format(d);
  return { dayNum, weekday };
}

export function formatInputDate(isoDate: string, lang: LanguageCode): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-US', {
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function formatMonthTitle(year: number, monthIndex: number, lang: LanguageCode): string {
  const d = new Date(year, monthIndex, 1);
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-US', {
    month: 'short',
    year: 'numeric',
  }).format(d);
}

/** "5 Oca" or "5 Oca 2027" for a day (YYYY-MM-DD), whatever the time zone. */
export function formatDay(day: string, lang: LanguageCode, withYear = false): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    ...(withYear && { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
}

/** "Ocak 2027" for a month (YYYY-MM). */
export function formatMonthName(month: string, lang: LanguageCode): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-15T12:00:00Z`));
}

export function toDateOnly(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * The day (YYYY-MM-DD) an entry belongs to; filters and groups must both use it. The app saves a chosen day as noon UTC,
 * which is that day everywhere. Any other time comes from old or repaired data and counts on its local day.
 */
export function toDayKey(isoDate: string): string {
  return /^\d{4}-\d{2}-\d{2}(T12:00:00(\.000)?Z)?$/.test(isoDate) ? isoDate.slice(0, 10) : toDateOnly(new Date(isoDate));
}

/** Tells whether an entry's date is in the days from `start` to `end`, both included. No date is in an invalid range. */
export function isInDays(start: Date, end: Date): (isoDate: string) => boolean {
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return () => false;
  const [first, last] = [toDateOnly(start), toDateOnly(end)];
  return (isoDate) => {
    const day = toDayKey(isoDate);
    return day >= first && day <= last;
  };
}

/**
 * Returns [startDate, endDate] inclusive for a Money Manager financial month
 * respecting `monthlyStartDay` (e.g. if monthlyStartDay=15, Dec 2026 runs Dec 15..Jan 14).
 */
export function getFinancialMonthRange(year: number, monthIndex: number, monthlyStartDay = 1): { start: Date; end: Date } {
  const safeDay = Math.max(1, Math.min(28, monthlyStartDay));
  const start = new Date(year, monthIndex, safeDay, 0, 0, 0, 0);
  const end = new Date(year, monthIndex + 1, safeDay, 0, 0, 0, 0);
  end.setMilliseconds(-1);
  return { start, end };
}

/** The financial month a day belongs to: with start day 15, 3 January is in December of the year before. */
export function getFinancialMonthOf(date: Date, monthlyStartDay = 1): { year: number; month: number } {
  const safeDay = Math.max(1, Math.min(28, monthlyStartDay));
  const first = new Date(date.getFullYear(), date.getMonth() - (date.getDate() < safeDay ? 1 : 0), 1);
  return { year: first.getFullYear(), month: first.getMonth() };
}

/**
 * Evaluates a simple calculator expression safely (no eval).
 * Supports digits, decimal dot/comma, +, -, *, /, parentheses. It knows no thousands: "1.234,50" is null, see `readAmount`.
 */
export function evaluateCalculatorExpr(raw: string): number | null {
  const normalized = raw
    .replace(/,/g, '.')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '');

  if (!normalized) return null;
  if (!/^[0-9+\-*/().]+$/.test(normalized)) return null;

  try {
    // Recursive descent parser for +, -, *, /
    let pos = 0;
    const peek = () => normalized[pos];
    const consume = () => normalized[pos++];

    const parseNumber = (): number => {
      let start = pos;
      if (peek() === '-' || peek() === '+') consume();
      while (pos < normalized.length && /[0-9.]/.test(normalized[pos])) {
        pos++;
      }
      const text = normalized.slice(start, pos);
      // `parseFloat` would read "1.2.3" as 1.2. A number that is still being typed can end with its comma.
      if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) throw new Error('Invalid number');
      const val = Number.parseFloat(text);
      return val;
    };

    const parseFactor = (): number => {
      if (peek() === '(') {
        consume();
        const val = parseExpr();
        if (peek() === ')') consume();
        return val;
      }
      return parseNumber();
    };

    const parseTerm = (): number => {
      let left = parseFactor();
      while (peek() === '*' || peek() === '/') {
        const op = consume();
        const right = parseFactor();
        if (op === '*') left *= right;
        else {
          if (right === 0) throw new Error('Divide by zero');
          left /= right;
        }
      }
      return left;
    };

    const parseExpr = (): number => {
      let left = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = consume();
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };

    const result = parseExpr();
    if (pos < normalized.length || !Number.isFinite(result)) return null;
    return round2(result);
  } catch {
    return null;
  }
}

/** Whole number typed by the user, moved into min..max; null while the text is empty or not a number. */
export function parseWholeInRange(text: string, min: number, max: number): number | null {
  const n = text.trim() === '' ? NaN : Math.trunc(Number(text));
  return Number.isNaN(n) ? null : Math.max(min, Math.min(max, n));
}

/** The last character as people see it: an emoji made of several code points stays whole. */
export function lastCharacter(text: string): string {
  return [...new Intl.Segmenter().segment(text.trim())].pop()?.segment ?? '';
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
