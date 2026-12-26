import { TYPES, type Args } from './connector-args';
import type { Env } from './http';

export type ToolLevel = 'read' | 'write' | 'full';

export interface Tool {
  name: string;
  title: string;
  description: string;
  /** What the owner must allow: `full` is for everything that deletes or rewrites. */
  level: ToolLevel;
  inputSchema: object;
  run: (env: Env, args: Args) => Promise<object>;
}

// --- pieces of the input schemas

export const str = (description?: string) => ({ type: 'string', ...(description && { description }) });
export const num = (description?: string) => ({ type: 'number', ...(description && { description }) });
export const flag = (description?: string) => ({ type: 'boolean', ...(description && { description }) });
export const oneOf = (values: readonly string[], description?: string) => ({ type: 'string', enum: values, ...(description && { description }) });
export const list = (items: object, description?: string) => ({ type: 'array', items, ...(description && { description }) });
export const object = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const DATE = 'YYYY-MM-DD';
export const ID = 'id of the entry to change; leave it out to create a new one';
export const ENTRY_FIELDS = {
  type: oneOf(TYPES),
  amount: num('positive, in `currency`'),
  currency: str('ISO code; default: the currency of the account'),
  account: str('id or name; for a transfer the source'),
  to_account: str('id or name; transfers only'),
  category: str('id, name or "Parent > Child"; income and expense only'),
  note: str('short title, such as the shop'),
  description: str('longer text'),
  tags: list({ type: 'string' }, 'tag names; new ones are created'),
  fee: num('transfer fee, in `currency`'),
};
export const TRANSACTION_FIELDS = {
  date: str(DATE),
  ...ENTRY_FIELDS,
  to_amount: num('transfers to an account in another currency: what arrived there, in its currency; default: at the current rate'),
  important: flag(),
};
