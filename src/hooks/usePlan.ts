import { useCallback, useMemo, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import type { Transaction } from '../types/finance';
import { buildForecast, estimateDailySpending, type Forecast } from '../utils/forecast';
import { loadPlanPreferences, savePlanPreferences, type PlanPreferences } from '../utils/planPreferences';
import { findRegularPayments, type RegularPayment } from '../utils/recurring';

export interface Plan {
  /** Regular payments and income without the hidden ones. */
  regularPayments: RegularPayment[];
  hiddenPayments: RegularPayment[];
  setHidden: (key: string, isHidden: boolean) => void;
  /** Everyday spending a day; null when there are too few entries to tell. */
  dailySpending: number | null;
  includeDaily: boolean;
  setIncludeDaily: (include: boolean) => void;
  /** The forecast with the choices of the owner. */
  forecast: (days: number, purchase?: Transaction[]) => Forecast;
}

/** What the planning screens share: the same choices always give the same numbers. */
export function usePlan(): Plan {
  const { data } = useFinance();
  const [preferences, setPreferences] = useState(loadPlanPreferences);
  const change = useCallback((patch: Partial<PlanPreferences>) => {
    // From the storage: another screen may have saved a choice after this one was opened
    const next = { ...loadPlanPreferences(), ...patch };
    savePlanPreferences(next);
    setPreferences(next);
  }, []);

  const found = useMemo(() => findRegularPayments(data), [data]);
  const { hiddenPayments: hiddenKeys, includeDaily } = preferences;
  const regularPayments = useMemo(() => found.filter((p) => !hiddenKeys.includes(p.key)), [found, hiddenKeys]);
  const dailySpending = useMemo(() => estimateDailySpending(data, regularPayments), [data, regularPayments]);
  const forecast = useCallback(
    (days: number, purchase?: Transaction[]) =>
      buildForecast(data, {
        days,
        purchase,
        regularPayments,
        dailySpending: includeDaily ? (dailySpending ?? 0) : 0,
      }),
    [data, regularPayments, dailySpending, includeDaily]
  );

  return {
    regularPayments,
    hiddenPayments: found.filter((p) => hiddenKeys.includes(p.key)),
    setHidden: (key, isHidden) =>
      change({ hiddenPayments: isHidden ? [...hiddenKeys, key] : hiddenKeys.filter((k) => k !== key) }),
    dailySpending,
    includeDaily,
    setIncludeDaily: (include) => change({ includeDaily: include }),
    forecast,
  };
}
