import { describe, expect, it } from 'vitest';
import { snapshot } from './planning.fixtures';
import { needsRates, withRates } from './rates';

const DATA = snapshot();
const settings = {
  ...DATA.settings,
  subCurrencies: [
    { code: 'EUR', symbol: '€', rateToMain: 1 },
    { code: 'GAU', symbol: 'gr', rateToMain: 1 },
    { code: 'XTS', symbol: 'x', rateToMain: 3 },
  ],
};

describe('withRates', () => {
  it('turns units per dollar into rates to the main currency and keeps an unknown one', () => {
    const next = withRates(settings, { USD: 1, TRY: 50, EUR: 0.8, GAU: 0.01 }, '2026-12-25');
    expect(next.subCurrencies.map((s) => s.rateToMain)).toEqual([62.5, 5000, 3]);
    expect(next.ratesDate).toBe('2026-12-25');
  });

  it('changes no rate when the main currency is unknown', () => {
    expect(withRates(settings, { USD: 1, EUR: 0.8 }, '2026-12-25').subCurrencies).toEqual(settings.subCurrencies);
  });
});

describe('needsRates', () => {
  const needs = (patch: object) => needsRates({ ...DATA, settings: { ...settings, ...patch } }, '2026-12-25');

  it('is true once a day, unless it is switched off or there is nothing to fetch', () => {
    expect(needs({})).toBe(true);
    expect(needs({ ratesDate: '2026-12-24', autoRates: true })).toBe(true);
    expect(needs({ ratesDate: '2026-12-25' })).toBe(false);
    expect(needs({ autoRates: false })).toBe(false);
    expect(needs({ subCurrencies: [] })).toBe(false);
  });
});
