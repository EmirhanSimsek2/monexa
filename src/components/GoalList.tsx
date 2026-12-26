import React from 'react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import type { Goal } from '../types/finance';
import { formatDay, formatMoney, toDateOnly } from '../utils/format';
import { getGoalStatus } from '../utils/goals';

export const GoalList: React.FC<{ onEdit: (goal: Goal) => void }> = ({ onEdit }) => {
  const { data } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const today = toDateOnly(new Date());
  const money = (value: number) => formatMoney(value, data.settings.mainCurrency, data.settings.subCurrencies);

  return (
    <ul className="space-y-1">
      {data.goals.map((goal) => {
        const { saved, left, percent, perMonth, isLate } = getGoalStatus(data, goal, today);
        const account = data.accounts.find((a) => a.id === goal.accountId);
        return (
          <li key={goal.id}>
            <button
              type="button"
              onClick={() => onEdit(goal)}
              className="w-[calc(100%+1rem)] text-left rounded-xl px-2 py-2.5 -mx-2 hover:bg-tint cursor-pointer space-y-1.5"
            >
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium truncate">{goal.name}</span>
                <span className="shrink-0 text-xs text-secondary">
                  {money(saved)} / {money(goal.targetAmount)}
                </span>
              </span>
              <span className="block h-2 rounded-full bg-tint-strong overflow-hidden">
                <span className="block h-full rounded-full bg-income" style={{ width: `${percent}%` }} />
              </span>
              <span className="flex justify-between gap-3 text-xs text-muted">
                <span className={isLate ? 'text-expense' : ''}>
                  {left === 0
                    ? `✓ ${t('goalDone')}`
                    : isLate
                      ? t('goalLate').replace('{amount}', money(left))
                      : perMonth !== null
                        ? t('goalPerMonth')
                            .replace('{amount}', money(perMonth))
                            .replace('{day}', formatDay(goal.targetDate!, lang, true))
                        : t('goalLeft').replace('{amount}', money(left))}
                </span>
                <span className="shrink-0">
                  {account && `${account.name} · `}
                  {percent}%
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};
