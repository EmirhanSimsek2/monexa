/** Reads and checks what Claude sends to a tool. */
export type Args = Record<string, unknown>;

/** A refusal Claude can act on; any other error stays in the log. */
export class ToolError extends Error {}

export const has = (args: Args, key: string) => args[key] !== undefined;

export function toText(value: unknown, name: string, max = 200): string {
  if (typeof value !== 'string' || value.length > max) throw new ToolError(`${name} must be a text of at most ${max} characters.`);
  return value.trim();
}

export function toName(value: unknown, name = 'name'): string {
  const text = toText(value, name, 100);
  if (!text) throw new ToolError(`${name} is required.`);
  return text;
}

export function toNumber(value: unknown, name: string, min: number, max = 1e12): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new ToolError(`${name} must be a number from ${min} to ${max}.`);
  }
  return value;
}

/** Money: two decimals, as everywhere in the app. */
export const toMoney = (value: unknown, name: string, min = 0.01) => Math.round(toNumber(value, name, min) * 100) / 100;

export function toWhole(value: unknown, name: string, min: number, max: number): number {
  const n = toNumber(value, name, min, max);
  if (!Number.isInteger(n)) throw new ToolError(`${name} must be a whole number.`);
  return n;
}

export function toFlag(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new ToolError(`${name} must be true or false.`);
  return value;
}

export function toDate(value: unknown, name: string): string {
  const text = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
  const date = new Date(`${text}T12:00:00.000Z`);
  if (!text || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(text)) {
    throw new ToolError(`${name} must be a real date as YYYY-MM-DD.`);
  }
  return text;
}

export function toChoice<T extends string>(value: unknown, name: string, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new ToolError(`${name} must be one of: ${choices.join(', ')}.`);
  return value as T;
}

export function toList(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || !value.length || value.length > max) {
    throw new ToolError(`${name} must be a list of 1 to ${max} entries.`);
  }
  return value;
}

export const toIds = (value: unknown): string[] => [...new Set(toList(value, 'ids', 200).map((id) => toText(id, 'id')))];

export function toObject(value: unknown, name: string): Args {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolError(`${name} must be an object.`);
  return value as Args;
}

export const toTags = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 20) throw new ToolError('tags must be a list of at most 20 names.');
  return [...new Set(value.map((tag) => toName(tag, 'tag')))];
};

export const TYPES = ['income', 'expense', 'transfer'] as const;
export const FREQUENCIES = ['daily', 'weekly', 'biweekly', 'monthly', 'yearly'] as const;
/** The app shows budgets by month only. */
export const PERIODS = ['monthly'] as const;
export const GROUP_TYPES = ['cash', 'bank', 'card', 'savings', 'other'] as const;
