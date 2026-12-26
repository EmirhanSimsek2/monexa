import type { CloudState } from '../src/utils/cloudRows';
import { parseObject, readText, reply, type Env } from './http';

/** Columns per table, parents before children. Only these names ever reach the SQL text. */
const TABLES = {
  account_groups: ['id', 'name', 'group_type', 'sort_order'],
  accounts: [
    'id',
    'group_id',
    'name',
    'currency',
    'initial_balance',
    'include_in_totals',
    'settlement_day',
    'payment_day',
    'linked_account_id',
    'note',
    'sort_order',
  ],
  categories: ['id', 'type', 'name', 'icon', 'color', 'parent_id', 'sort_order'],
  tags: ['id', 'name', 'color'],
  repeat_rules: ['id', 'frequency', 'interval_count', 'next_date', 'end_date', 'template', 'active'],
  transactions: [
    'id',
    'type',
    'date',
    'amount',
    'currency',
    'exchange_rate',
    'main_amount',
    'fee_amount',
    'account_amount',
    'to_amount',
    'account_id',
    'to_account_id',
    'category_id',
    'subcategory_id',
    'note',
    'is_important',
    'description',
    'photo_url',
    'tags',
    'installment_group_id',
    'installment_index',
    'installment_total',
    'repeat_rule_id',
    'created_at',
  ],
  bookmarks: [
    'id',
    'type',
    'amount',
    'currency',
    'account_id',
    'to_account_id',
    'category_id',
    'subcategory_id',
    'note',
    'description',
    'tags',
    'sort_order',
  ],
  budgets: ['id', 'category_id', 'period', 'amount'],
  goals: ['id', 'name', 'target_amount', 'saved_amount', 'target_date', 'account_id', 'sort_order'],
};
const SETTINGS_COLUMNS = [
  'id',
  'language',
  'theme',
  'accent_color',
  'main_currency',
  'sub_currencies',
  'monthly_start_day',
  'carry_over',
  'passcode_hash',
  'alarm_enabled',
  'alarm_time',
  'copy_paste_enabled',
  'auto_rates',
  'rates_date',
];
const TABLE_NAMES = Object.keys(TABLES) as Array<keyof typeof TABLES>;

/** Below D1's 2 MB limit for one bound value, because the rows of a table travel as one JSON text. */
const MAX_BODY_BYTES = 1_900_000;
/** In UTF-16 units; one of them takes at most 2 bytes in the text we store, but for rare signs. */
const MAX_VALUE_LENGTH = 900_000;

/** Which transactions to read: all, none, those with these ids, or those of these days (YYYY-MM-DD, both included). */
export type TransactionFilter = 'all' | 'none' | string[] | { from: string; to: string };

/** The owner's days, not those of UTC. Istanbul has had no summer time since 2016, so a fixed offset is enough. */
export const OWNER_UTC_OFFSET_HOURS = 3;
const OWNER_DAY = `COALESCE(date(date, '+${OWNER_UTC_OFFSET_HOURS} hours'), substr(date, 1, 10))`;

/**
 * What balances are computed from. The texts, photos and references of every entry would take most of the CPU time of a
 * request. `tags` has to be there, because `readSnapshot` parses it.
 */
const BALANCE_COLUMNS = `type, ${OWNER_DAY} || 'T12:00:00.000Z' AS date, amount, currency, exchange_rate, main_amount,
  fee_amount, account_amount, to_amount, account_id, to_account_id, '[]' AS tags`;

/** Rows plus the revision they belong to; the batch is one transaction, so they always match. */
export async function readRows(env: Env, transactions: TransactionFilter | 'balances' = 'all'): Promise<CloudState> {
  const select = (name: keyof typeof TABLES) => {
    const sql = `SELECT ${TABLES[name].join(', ')} FROM ${name}`;
    if (name !== 'transactions' || transactions === 'all') return env.DB.prepare(sql);
    if (transactions === 'balances') return env.DB.prepare(`SELECT ${BALANCE_COLUMNS} FROM transactions`);
    if (typeof transactions === 'object' && !Array.isArray(transactions)) {
      return env.DB.prepare(`${sql} WHERE ${OWNER_DAY} BETWEEN ? AND ?`).bind(transactions.from, transactions.to);
    }
    const ids = JSON.stringify(transactions === 'none' ? [] : transactions);
    return env.DB.prepare(`${sql} WHERE id IN (SELECT value FROM json_each(?))`).bind(ids);
  };
  const [meta, settings, ...tables] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT revision FROM app_meta'),
    env.DB.prepare(`SELECT ${SETTINGS_COLUMNS.join(', ')} FROM user_settings`),
    ...TABLE_NAMES.map(select),
  ]);
  return {
    revision: meta.results[0].revision as number,
    settings: settings.results[0] ?? null,
    rows: Object.fromEntries(TABLE_NAMES.map((name, i) => [name, tables[i].results])),
  };
}

export const readState = async (env: Env): Promise<Response> => reply(await readRows(env));

/** One statement per table, so rows may refer to each other in any order: SQLite checks references when it ends. */
function upsert(
  env: Env,
  table: string,
  columns: string[],
  rows: unknown[],
  updated = columns
): D1PreparedStatement {
  const updates = updated.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`);
  // `WHERE true` keeps SQLite from reading ON CONFLICT as a join condition
  return env.DB.prepare(
    `INSERT INTO ${table} (${columns.join(', ')})
     SELECT ${columns.map((c) => `value ->> '${c}'`).join(', ')} FROM json_each(?) WHERE true
     ON CONFLICT (id) DO UPDATE SET ${updates.join(', ')}`
  ).bind(JSON.stringify(rows));
}

/** One change set, all or nothing: `{ baseRevision, settings, upserts: { table: rows }, deletes: { table: ids } }`. */
export async function writeState(request: Request, env: Env): Promise<Response> {
  const text = await readText(request, MAX_BODY_BYTES);
  if (text === null) return reply({ code: 'too_large' }, 413);
  const body = parseObject(text);
  const { baseRevision, settings } = body ?? {};
  if (!body || !Number.isSafeInteger(baseRevision) || (baseRevision as number) < 0) {
    return reply({ code: 'invalid_request' }, 400);
  }

  const lists: Record<'upserts' | 'deletes', Map<string, unknown[]>> = { upserts: new Map(), deletes: new Map() };
  for (const kind of ['upserts', 'deletes'] as const) {
    for (const [table, list] of Object.entries(body[kind] ?? {})) {
      // An unknown table comes from a newer app: refusing it is better than losing it silently
      if (!Object.hasOwn(TABLES, table) || !Array.isArray(list)) return reply({ code: 'invalid_request' }, 400);
      if (list.length) lists[kind].set(table, list);
    }
  }

  const result = await writeRows(env, {
    baseRevision: baseRevision as number,
    settings: (settings as object | null) ?? null,
    upserts: lists.upserts,
    deletes: lists.deletes,
  });
  if (typeof result === 'number') return reply({ revision: result });
  return reply({ code: result }, result === 'stale_revision' ? 409 : 422);
}

export interface RowChanges {
  baseRevision: number;
  settings: object | null;
  /** Rows and ids per table of `TABLES`. */
  upserts: Map<string, unknown[]>;
  deletes: Map<string, unknown[]>;
}

/** The rows as groups that each stay below D1's limit for one bound value. */
function splitRows(rows: unknown[]): unknown[][] {
  const groups: unknown[][] = [[]];
  let length = 0;
  for (const row of rows) {
    const size = JSON.stringify(row).length;
    if (length + size > MAX_VALUE_LENGTH && groups[groups.length - 1].length) {
      groups.push([]);
      length = 0;
    }
    groups[groups.length - 1].push(row);
    length += size;
  }
  return groups;
}

/** Writes the changes, all or nothing. Returns the new revision, or why nothing was written. */
export async function writeRows(
  env: Env,
  { baseRevision, settings, upserts, deletes }: RowChanges
): Promise<number | 'stale_revision' | 'row_refused'> {
  const statements = [
    env.DB.prepare(
      'UPDATE app_meta SET revision = CASE revision WHEN ? THEN revision + 1 ELSE -1 END RETURNING revision'
    ).bind(baseRevision),
  ];
  if (settings) {
    // An older app that is still open does not send the newer columns, and must not clear them
    const sent = SETTINGS_COLUMNS.filter((c) => c in settings);
    statements.push(upsert(env, 'user_settings', SETTINGS_COLUMNS, [{ ...settings, id: 1 }], sent));
  }
  for (const table of TABLE_NAMES) {
    const rows = upserts.get(table);
    if (!rows) continue;
    for (const group of splitRows(rows)) statements.push(upsert(env, table, TABLES[table], group));
  }
  for (const table of [...TABLE_NAMES].reverse()) {
    const ids = deletes.get(table);
    if (!ids) continue;
    statements.push(
      env.DB.prepare(`DELETE FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids))
    );
  }

  try {
    const results = await env.DB.batch<{ revision: number }>(statements);
    return results[0].results[0].revision;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('stale_revision')) return 'stale_revision';
    // The data itself was refused, so sending the same rows again cannot help
    if (/constraint|cannot store|too big/i.test(message)) {
      console.warn('Rows refused', message);
      return 'row_refused';
    }
    throw error;
  }
}
