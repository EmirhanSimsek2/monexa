import type { Account, AppDataSnapshot, Category } from '../types/finance';
import { CLOUD_TABLES, readSnapshot, toSettingsRow, type CloudState } from '../utils/cloudRows';
import { toReceiptImage } from '../utils/photo';
import type { RatesPerUsd } from '../utils/rates';
import { getReceiptCategories, type ScannedReceipt } from '../utils/receipts';
import {
  SYNC_TABLES,
  mustHoldDeletes,
  writtenPart,
  type SyncBase,
  type SyncDiff,
  type SyncTable,
} from '../utils/sync';

/** The one owner of the cloud data. */
export const OWNER_ID = 'owner';

/** An answer of the Worker other than success. `code` is null when something else answered, such as a static host. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null
  ) {
    super(`Cloud request failed: ${status} ${code ?? 'no Worker'}`);
  }
}

export const isSignedOutError = (err: unknown): boolean => err instanceof ApiError && err.code === 'signed_out';
/** The cloud changed since the base was read, so nothing was written. */
export const isStaleRevisionError = (err: unknown): boolean => err instanceof ApiError && err.code === 'stale_revision';
/** The rows themselves were refused, so sending them again cannot help. */
const isRowError = (err: unknown): boolean =>
  err instanceof ApiError && (err.code === 'row_refused' || err.code === 'too_large');

/** Rejects with a TypeError when there is no answer at all (offline). */
async function request<T>(method: string, path: string, body?: BodyInit, contentType?: string): Promise<T> {
  const response = await fetch(path, {
    method,
    body,
    headers: contentType ? { 'Content-Type': contentType } : undefined,
    cache: 'no-store',
  });
  const isJson = (response.headers.get('Content-Type') ?? '').includes('application/json');
  const answer = isJson ? await response.json() : null;
  if (!response.ok || !isJson) throw new ApiError(response.status, answer?.code ?? null);
  return answer as T;
}

const requestJson = <T>(method: string, path: string, body: object): Promise<T> =>
  request<T>(method, path, JSON.stringify(body), 'application/json');

/**
 * The session cookie cannot be read here, so this tells whether the device has one, also offline.
 * `ending`: signed out while offline; the Worker still has to be told.
 */
const SESSION_KEY = 'monexa_session';
type SessionState = 'active' | 'expired' | 'ending';

export function getSessionState(): SessionState | null {
  return localStorage.getItem(SESSION_KEY) as SessionState | null;
}

function setSessionState(state: SessionState | null): void {
  try {
    if (state) localStorage.setItem(SESSION_KEY, state);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // storage full: the session lasts until the app closes
  }
}

export const markSessionExpired = (): void => setSessionState('expired');

let pendingLogout: Promise<void> = Promise.resolve();

/** Ends the session on this device. Offline it is ended here at once, and in the cloud at the next start. */
export function logout(): Promise<void> {
  setSessionState('ending');
  pendingLogout = request('POST', '/api/logout').then(
    () => {
      if (getSessionState() === 'ending') setSessionState(null);
    },
    () => {}
  );
  return pendingLogout;
}

export type LoginResult = 'ok' | 'wrong_password' | 'too_many' | 'no_password' | 'not_set_up' | 'offline' | 'failed';

function toLoginResult(err: unknown): LoginResult {
  if (!(err instanceof ApiError)) return 'offline';
  if (err.code === null) return 'not_set_up';
  if (err.code === 'password_not_set') return 'no_password';
  if (err.code === 'wrong_password') return 'wrong_password';
  return err.code === 'too_many_attempts' ? 'too_many' : 'failed';
}

export async function login(password: string): Promise<LoginResult> {
  await pendingLogout; // its answer would clear the new cookie
  try {
    await requestJson('POST', '/api/login', { password });
  } catch (err) {
    return toLoginResult(err);
  }
  setSessionState('active');
  return 'ok';
}

/** This device stays signed in; the others have to sign in again. */
export async function changePassword(
  current: string,
  next: string,
  disconnectClaude: boolean
): Promise<LoginResult | 'signed_out'> {
  try {
    await requestJson('PUT', '/api/password', { current, next, disconnectClaude });
    return 'ok';
  } catch (err) {
    return isSignedOutError(err) ? 'signed_out' : toLoginResult(err);
  }
}

/**
 * Reads everything from the cloud, with the revision it belongs to. `snapshot` is null only when the cloud is really
 * empty; a failed read throws, so it can never look like a new cloud.
 */
export async function fetchCloudSnapshot(): Promise<{ revision: number; snapshot: AppDataSnapshot | null }> {
  const state = await request<CloudState>('GET', '/api/state');
  return { revision: state.revision, snapshot: readSnapshot(state) };
}

/** The revision of the cloud now, to see cheaply whether someone else changed it. */
export async function fetchCloudRevision(): Promise<number> {
  return (await request<{ revision: number }>('GET', '/api/session')).revision;
}

/** Today's rates, for the main currency and gold. */
export const fetchRates = async (): Promise<RatesPerUsd> =>
  (await request<{ rates: RatesPerUsd }>('GET', '/api/rates')).rates;

/** What Claude may do through the custom connector. */
export type ConnectorLevel = 'off' | 'read' | 'write' | 'full';
export interface ConnectorState {
  /** The address to enter in Claude. */
  url: string;
  level: ConnectorLevel;
  connections: Array<{ createdAt: number; lastUsedAt: number }>;
}

export const fetchConnector = (): Promise<ConnectorState> => request('GET', '/api/connector');
export const setConnectorLevel = (level: ConnectorLevel): Promise<ConnectorState> =>
  requestJson('PUT', '/api/connector', { level });
/** Ends every connection; Claude has to be let in again with the password. */
export const disconnectClaude = (): Promise<ConnectorState> => request('DELETE', '/api/connector');

/** One changed row on its way to the cloud; `table` is null for the settings. */
interface OutgoingRow {
  table: SyncTable | null;
  source: object;
  row: object;
}

/** Well below the limit of one request (1.9 MB); only a first upload or a large import needs more than one. */
const PART_BYTES = 1_000_000;

/** All changed rows, parents before children. */
function toOutgoingRows(diff: SyncDiff): OutgoingRow[] {
  const refersToOwnTable = (row: object) =>
    Boolean((row as Category).parentId ?? (row as Account).linkedAccountId);
  return [
    ...(diff.settings ? [{ table: null, source: diff.settings, row: toSettingsRow(diff.settings) }] : []),
    ...SYNC_TABLES.flatMap((table) => {
      const toRow = CLOUD_TABLES[table].toRow as (row: object) => object;
      const rows: object[] = [...diff.upserts[table]];
      rows.sort((a, b) => Number(refersToOwnTable(a)) - Number(refersToOwnTable(b)));
      return rows.map((source) => ({ table, source, row: toRow(source) }));
    }),
  ];
}

function splitBySize(rows: OutgoingRow[]): OutgoingRow[][] {
  const encoder = new TextEncoder();
  const parts: OutgoingRow[][] = [];
  let bytes = Infinity;
  for (const item of rows) {
    const size = encoder.encode(JSON.stringify(item.row)).length;
    if (bytes + size > PART_BYTES) {
      parts.push([]);
      bytes = 0;
    }
    parts[parts.length - 1].push(item);
    bytes += size;
  }
  return parts;
}

/**
 * Writes local changes to the cloud, normally all together or not at all. When the database refuses a row, that row is
 * searched for and left out, so it does not block the others. Any other error throws, also a stale revision; sending
 * the same diff again is safe. Returns what was written, how many rows were refused and the new revision.
 */
export async function pushCloudChanges(
  base: SyncBase,
  diff: SyncDiff
): Promise<{ written: SyncDiff; rejectedCount: number; revision: number }> {
  let revision = base.revision;
  const put = async (rows: OutgoingRow[], deletes: SyncDiff['deletes'] | null) => {
    const upserts: Record<string, object[]> = {};
    for (const { table, row } of rows) if (table) (upserts[CLOUD_TABLES[table].name] ??= []).push(row);
    const answer = await requestJson<{ revision: number }>('PUT', '/api/state', {
      baseRevision: revision,
      settings: rows.find((r) => !r.table)?.row ?? null,
      upserts,
      deletes: deletes
        ? // An older Worker refuses a table that it does not know, so only name those with something to delete
          Object.fromEntries(
            SYNC_TABLES.filter((table) => deletes[table].length).map((table) => [CLOUD_TABLES[table].name, deletes[table]])
          )
        : {},
    });
    revision = answer.revision;
  };

  const rejected = new Set<object>();
  const parts = splitBySize(toOutgoingRows(diff));

  if (parts.length <= 1 && !mustHoldDeletes(base, diff, rejected)) {
    try {
      await put(parts[0] ?? [], diff.deletes);
      return { written: writtenPart(diff, rejected, false), rejectedCount: 0, revision };
    } catch (err) {
      if (!isRowError(err)) throw err;
    }
  }

  const send = async (rows: OutgoingRow[]): Promise<void> => {
    try {
      await put(rows, null);
    } catch (err) {
      if (!isRowError(err)) throw err;
      if (rows.length === 1) {
        console.warn(`Cloud refused a row of ${rows[0].table ?? 'settings'}`);
        rejected.add(rows[0].source);
        return;
      }
      const middle = Math.ceil(rows.length / 2);
      await send(rows.slice(0, middle));
      await send(rows.slice(middle));
    }
  };
  for (const part of parts) await send(part);

  const written = writtenPart(diff, rejected, mustHoldDeletes(base, diff, rejected));
  if (SYNC_TABLES.some((table) => written.deletes[table].length)) await put([], written.deletes);
  return { written, rejectedCount: rejected.size, revision };
}

export type ReceiptScanError = 'signed_out' | 'offline' | 'bad_photo' | 'not_a_receipt' | 'daily_limit' | 'failed';
export type ReceiptScanResult = { receipt: ScannedReceipt } | { error: ReceiptScanError };

/** Has the Worker read the photo of a receipt. The photo is only sent, never stored; it needs the session. */
export async function scanReceipt(file: File, categories: Category[]): Promise<ReceiptScanResult> {
  if (getSessionState() !== 'active') return { error: 'signed_out' };
  const image = await toReceiptImage(file);
  if (!image) return { error: 'bad_photo' };
  try {
    const body = { image, categories: getReceiptCategories(categories) };
    return { receipt: await requestJson<ScannedReceipt>('POST', '/api/receipt', body) };
  } catch (err) {
    if (!(err instanceof ApiError)) return { error: 'offline' };
    if (err.code === 'signed_out' || err.code === 'not_a_receipt' || err.code === 'daily_limit') return { error: err.code };
    return { error: 'failed' };
  }
}
