import { reply } from './http';

/** Daily rates of central banks, free and without a key. The request says nothing about the owner. */
const RATES_URL = 'https://api.frankfurter.dev/v2/rates?base=USD';
const TIMEOUT_MS = 8000;
const GRAMS_PER_OUNCE = 31.1034768;

/** `{ rates }`: units of each currency for one US dollar. GAU is a gram of gold. */
export async function readRates(): Promise<Response> {
  let rows: unknown;
  try {
    const answer = await fetch(RATES_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!answer.ok) throw new Error(`status ${answer.status}`);
    rows = await answer.json();
  } catch (error) {
    console.warn('Reading the exchange rates failed', error instanceof Error ? error.message : error);
    return reply({ code: 'rates_unavailable' }, 502);
  }

  const rates: Record<string, number> = { USD: 1 };
  for (const row of Array.isArray(rows) ? (rows as Array<{ quote?: unknown; rate?: unknown } | null>) : []) {
    if (typeof row?.quote === 'string' && /^[A-Z]{3}$/.test(row.quote) && typeof row.rate === 'number' && row.rate > 0) {
      rates[row.quote] = row.rate;
    }
  }
  if (rates.XAU) rates.GAU = rates.XAU * GRAMS_PER_OUNCE;
  return Object.keys(rates).length > 1 ? reply({ rates }) : reply({ code: 'rates_unavailable' }, 502);
}
