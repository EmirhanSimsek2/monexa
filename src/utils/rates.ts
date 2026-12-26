import type { AppDataSnapshot, UserSettings } from '../types/finance';

/** Units of each currency for one US dollar, as the Worker answers. */
export type RatesPerUsd = Record<string, number>;

/** A rate the app shows with 6 digits; more would only make two devices differ. */
const toRate = (value: number) => Number(value.toPrecision(6));

/** Units of `main` for one `code`; null when one of them is unknown. */
export function getRate(main: string, code: string, perUsd: RatesPerUsd): number | null {
  const rate = perUsd[main] / perUsd[code];
  return Number.isFinite(rate) && rate > 0 ? toRate(rate) : null;
}

/** The settings with the rates of `day`. A currency the service does not know keeps its rate. */
export function withRates(settings: UserSettings, perUsd: RatesPerUsd, day: string): UserSettings {
  return {
    ...settings,
    ratesDate: day,
    subCurrencies: settings.subCurrencies.map((s) => ({
      ...s,
      rateToMain: getRate(settings.mainCurrency, s.code, perUsd) ?? s.rateToMain,
    })),
  };
}

/** Once a day, and only when there is another currency. */
export function needsRates({ settings }: AppDataSnapshot, today: string): boolean {
  return settings.autoRates !== false && settings.ratesDate !== today && settings.subCurrencies.length > 0;
}
