import React, { useState } from 'react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import { parseWholeInRange } from '../../utils/format';

/** Dark or light. */
export const StyleSettings: React.FC = () => {
  const { data, updateSettings } = useFinance();
  const t = useT(data.settings.language);

  return (
    <div className="p-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {(['dark', 'light'] as const).map((theme) => (
          <button
            key={theme}
            type="button"
            onClick={() => updateSettings({ theme })}
            className={`p-4 rounded-2xl border text-sm font-semibold cursor-pointer ${
              data.settings.theme === theme
                ? 'border-expense bg-expense/10 text-expense'
                : 'surface-bg subtle-border'
            }`}
          >
            {t(theme === 'dark' ? 'themeDark' : 'themeLight')}
          </button>
        ))}
      </div>
    </div>
  );
};

/** The first day of the financial month. */
export const TransactionSettings: React.FC = () => {
  const { data, updateSettings } = useFinance();
  const t = useT(data.settings.language);
  /** Text of the month start field while it is edited; null otherwise. */
  const [startDayText, setStartDayText] = useState<string | null>(null);

  const saveStartDay = () => {
    const day = parseWholeInRange(startDayText ?? '', 1, 28);
    if (day !== null && day !== data.settings.monthlyStartDay) updateSettings({ monthlyStartDay: day });
    setStartDayText(null);
  };

  return (
    <div className="p-4 space-y-3">
      <label className="surface-bg p-4 rounded-2xl border subtle-border flex items-center justify-between">
        <span className="text-sm font-medium">{t('monthlyStartDate')}</span>
        <input
          type="number"
          min={1}
          max={28}
          value={startDayText ?? data.settings.monthlyStartDay}
          onChange={(e) => setStartDayText(e.target.value)}
          onBlur={saveStartDay}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          className="w-16 px-3 py-1.5 rounded-xl input-bg text-center text-sm outline-none"
        />
      </label>
    </div>
  );
};
