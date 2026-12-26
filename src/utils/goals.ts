import type { AppDataSnapshot, Goal } from '../types/finance';
import { getRateToMain } from './accounting';
import { getBalanceOn } from './balances';
import { round2 } from './format';

export interface GoalStatus {
  goal: Goal;
  saved: number;
  left: number;
  /** 0..100 */
  percent: number;
  /** To save each month from now on; null without a date, or when nothing is left to do. */
  perMonth: number | null;
  /** The date has passed and money is still missing. */
  isLate: boolean;
}

/** Months to save in, this one included: a goal for the end of this month has one. */
function getMonthsLeft(today: string, target: string): number {
  const [year, month] = today.split('-').map(Number);
  const [targetYear, targetMonth] = target.split('-').map(Number);
  return Math.max(1, (targetYear - year) * 12 + targetMonth - month + 1);
}

export function getGoalStatus(data: AppDataSnapshot, goal: Goal, today: string): GoalStatus {
  const account = goal.accountId ? data.accounts.find((a) => a.id === goal.accountId) : undefined;
  const saved = account
    ? round2(
        Math.max(0, getBalanceOn(account, data.transactions, data.settings, today)) *
          getRateToMain(account.currency, data.settings)
      )
    : goal.savedAmount;
  const left = Math.max(0, round2(goal.targetAmount - saved));
  const isLate = left > 0 && Boolean(goal.targetDate) && goal.targetDate! < today;
  return {
    goal,
    saved,
    left,
    percent: goal.targetAmount > 0 ? Math.min(100, Math.floor((saved / goal.targetAmount) * 100)) : 0,
    perMonth: left > 0 && goal.targetDate && !isLate ? round2(left / getMonthsLeft(today, goal.targetDate)) : null,
    isLate,
  };
}

/** Adds the goal, or saves it in the place of the one with its id. */
export function withGoal(data: AppDataSnapshot, goal: Goal): AppDataSnapshot {
  const exists = data.goals.some((g) => g.id === goal.id);
  return { ...data, goals: exists ? data.goals.map((g) => (g.id === goal.id ? goal : g)) : [...data.goals, goal] };
}
