/** Choices of the planning screens. They stay on this device: the numbers they change are only a view of the data. */
export interface PlanPreferences {
  /** Keys of `RegularPayment` that the owner does not want in lists and forecasts. */
  hiddenPayments: string[];
  includeDaily: boolean;
}

const KEY = 'monexa_plan_v1';

export function loadPlanPreferences(): PlanPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PlanPreferences>;
    return {
      hiddenPayments: Array.isArray(saved.hiddenPayments) ? saved.hiddenPayments : [],
      includeDaily: saved.includeDaily !== false,
    };
  } catch {
    return { hiddenPayments: [], includeDaily: true };
  }
}

export function savePlanPreferences(preferences: PlanPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    // storage full: the choice lasts until the app closes
  }
}

/** The keys hold notes of the owner, so they go with the data at sign-out. */
export const removePlanPreferences = (): void => localStorage.removeItem(KEY);
