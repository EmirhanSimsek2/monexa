import type { AppDataSnapshot, RepeatRule, Transaction, UserSettings } from '../types/finance';

/** Snapshot collections that map 1:1 to a cloud table, parents before children (foreign keys). */
export const SYNC_TABLES = [
  'accountGroups',
  'accounts',
  'categories',
  'tags',
  'repeatRules',
  'transactions',
  'bookmarks',
  'budgets',
  'goals',
] as const;

export type SyncTable = (typeof SYNC_TABLES)[number];
type SyncRows = Pick<AppDataSnapshot, SyncTable>;

interface SettingsParts {
  rest: string;
  rates: string;
  /** Empty when no rates were fetched yet. */
  ratesDate: string;
}

/**
 * Fingerprints of the last state known to be in the cloud. Comparing local data with it tells a row that was
 * deleted here from a row that this device has never seen, so stale devices do not undo each other's changes.
 */
export interface SyncBase {
  /** Owner of the data; null while it belongs to no account (never signed in). */
  userId: string | null;
  /** Cloud revision these fingerprints belong to. A push that names an older one is refused. */
  revision: number;
  settings: string;
  /** The exchange rates and the other settings apart; missing in a base from before the rates were updated daily. */
  settingsParts?: SettingsParts;
  rows: Record<SyncTable, Record<string, string>>;
}

export interface SyncDiff {
  settings: UserSettings | null;
  upserts: SyncRows;
  deletes: Record<SyncTable, string[]>;
  /** Changed transactions whose account no longer exists: the cloud would reject them, so they only stay here. */
  skipped: Transaction[];
}

function perTable<T>(make: (table: SyncTable) => T): Record<SyncTable, T> {
  return Object.fromEntries(SYNC_TABLES.map((table) => [table, make(table)])) as Record<SyncTable, T>;
}

function rowsOf(snap: SyncRows, table: SyncTable): Array<{ id: string }> {
  return snap[table] ?? [];
}

/** Rows are immutable, so each object is hashed once. */
const fingerprintCache = new WeakMap<object, string>();

function fingerprint(row: object): string {
  const cached = fingerprintCache.get(row);
  if (cached) return cached;

  const text = JSON.stringify(row, (_key, value: unknown) => {
    if (value === null) return undefined; // optional fields: null and absent are the same
    if (typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value as object).sort(([a], [b]) => (a < b ? -1 : 1)));
    }
    return value;
  });

  // cyrb53: 53-bit non-cryptographic hash
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);

  fingerprintCache.set(row, hash);
  return hash;
}

/**
 * Clears optional references to rows that no longer exist (e.g. the category of an old transaction), as the
 * database does with `on delete set null`. Otherwise a foreign key error would block every later sync.
 */
function withoutDanglingRefs(snap: AppDataSnapshot): AppDataSnapshot {
  const ids = perTable((table) => new Set(rowsOf(snap, table).map((r) => r.id)));

  const clean = <T extends object>(row: T, refs: Partial<Record<keyof T, SyncTable>>): T => {
    let result = row;
    for (const [key, table] of Object.entries(refs) as Array<[keyof T, SyncTable]>) {
      const ref = row[key];
      if (typeof ref === 'string' && !ids[table].has(ref)) result = { ...result, [key]: null };
    }
    return result;
  };

  const entryRefs = {
    toAccountId: 'accounts',
    categoryId: 'categories',
    subcategoryId: 'categories',
  } as const;

  return {
    ...snap,
    accounts: (snap.accounts ?? []).map((r) => clean(r, { linkedAccountId: 'accounts' })),
    categories: (snap.categories ?? []).map((r) => clean(r, { parentId: 'categories' })),
    transactions: (snap.transactions ?? []).map((r) => clean(r, { ...entryRefs, repeatRuleId: 'repeatRules' })),
    bookmarks: (snap.bookmarks ?? []).map((r) => clean(r, { ...entryRefs, accountId: 'accounts' })),
    // A null category means "overall budget", so the budget of a deleted category is dropped instead.
    budgets: (snap.budgets ?? []).filter((b) => !b.categoryId || ids.categories.has(b.categoryId)),
    goals: (snap.goals ?? []).map((r) => clean(r, { accountId: 'accounts' })),
  };
}

function getSettingsParts(settings: UserSettings): SettingsParts {
  const currencies = settings.subCurrencies ?? [];
  return {
    rest: fingerprint({ ...settings, ratesDate: null, subCurrencies: currencies.map((s) => ({ ...s, rateToMain: 0 })) }),
    rates: fingerprint(currencies.map((s) => [s.code, s.rateToMain])),
    ratesDate: settings.ratesDate ?? '',
  };
}

/** Base for an account that has nothing in the cloud yet: every local row counts as a change. */
export function emptyBase(userId: string, revision: number): SyncBase {
  return { userId, revision, settings: '', rows: perTable(() => ({})) };
}

export function buildBase(userId: string | null, snapshot: AppDataSnapshot, revision = 0): SyncBase {
  const snap = withoutDanglingRefs(snapshot);
  return {
    userId,
    revision,
    settings: fingerprint(snap.settings),
    settingsParts: getSettingsParts(snap.settings),
    rows: perTable((table) => Object.fromEntries(rowsOf(snap, table).map((r) => [r.id, fingerprint(r)]))),
  };
}

/** A base without a revision comes from the time of the Supabase accounts and says nothing about this cloud. */
export function isSyncBase(value: unknown): value is SyncBase {
  const base = value as SyncBase | null | undefined;
  if (!base?.rows || !SYNC_TABLES.every((table) => base.rows[table])) return false;
  return base.userId === null || Number.isInteger(base.revision);
}

/** Local changes since `base`. */
export function diffSnapshot(base: SyncBase, snapshot: AppDataSnapshot): SyncDiff {
  const snap = withoutDanglingRefs(snapshot);
  const accountIds = new Set(snap.accounts.map((a) => a.id));
  const changed = perTable((table) =>
    rowsOf(snap, table).filter((r) => base.rows[table][r.id] !== fingerprint(r))
  ) as unknown as SyncRows;
  return {
    settings: fingerprint(snap.settings) === base.settings ? null : snap.settings,
    upserts: { ...changed, transactions: changed.transactions.filter((t) => accountIds.has(t.accountId)) },
    skipped: changed.transactions.filter((t) => !accountIds.has(t.accountId)),
    deletes: perTable((table) => {
      const present = new Set(rowsOf(snap, table).map((r) => r.id));
      return Object.keys(base.rows[table]).filter((id) => !present.has(id));
    }),
  };
}

/** True when this device has no unsent change; skipped transactions count as unsent. */
export function isEmptyDiff(diff: SyncDiff): boolean {
  return (
    !diff.settings &&
    !diff.skipped.length &&
    SYNC_TABLES.every((t) => !diff.upserts[t].length && !diff.deletes[t].length)
  );
}

/** How many changes `diff` holds; the settings count as one. */
export function countChanges(diff: SyncDiff): number {
  const rows = SYNC_TABLES.reduce((n, t) => n + diff.upserts[t].length + diff.deletes[t].length, 0);
  return rows + diff.skipped.length + (diff.settings ? 1 : 0);
}

/**
 * Deleting an account also deletes its transactions in the cloud (`on delete cascade`). While a local row could not be
 * written, that may remove its only cloud copy, so the deletes wait. A skipped row that was never in the cloud has no
 * copy to lose.
 */
export function mustHoldDeletes(base: SyncBase, diff: SyncDiff, rejected: ReadonlySet<object>): boolean {
  return rejected.size > 0 || diff.skipped.some((t) => t.id in base.rows.transactions);
}

/** The part of `diff` that reached the cloud. The rest stays out of the base, so it remains an unsent change. */
export function writtenPart(diff: SyncDiff, rejected: ReadonlySet<object>, deletesHeld: boolean): SyncDiff {
  return {
    settings: diff.settings && !rejected.has(diff.settings) ? diff.settings : null,
    upserts: perTable((table) =>
      rowsOf(diff.upserts, table).filter((r) => !rejected.has(r))
    ) as unknown as SyncRows,
    deletes: deletesHeld ? perTable(() => []) : diff.deletes,
    skipped: [],
  };
}

/** The base after `diff` has been written to the cloud as `revision`. */
export function applyDiffToBase(base: SyncBase, diff: SyncDiff, revision: number): SyncBase {
  return {
    userId: base.userId,
    revision,
    settings: diff.settings ? fingerprint(diff.settings) : base.settings,
    settingsParts: diff.settings ? getSettingsParts(diff.settings) : base.settingsParts,
    rows: perTable((table) => {
      const rows = { ...base.rows[table] };
      for (const id of diff.deletes[table]) delete rows[id];
      for (const row of rowsOf(diff.upserts, table)) rows[row.id] = fingerprint(row);
      return rows;
    }),
  };
}

/** A row changed on this device and in the cloud since the last sync. The side that deleted it has null. */
export interface SyncConflict {
  key: string;
  table: SyncTable | 'settings';
  local: object | null;
  cloud: object | null;
}

const conflictKey = (table: SyncTable, id: string) => `${table}:${id}`;

/** Another device may already have generated the same occurrence of a repeating transaction. */
function withoutKnownOccurrences(changed: Transaction[], cloud: AppDataSnapshot, base: SyncBase): Transaction[] {
  const occurrence = (t: Transaction) => `${t.repeatRuleId}|${t.date.slice(0, 10)}`;
  const cloudOccurrences = new Set(cloud.transactions.filter((t) => t.repeatRuleId).map(occurrence));
  return changed.filter(
    (t) => base.rows.transactions[t.id] || !t.repeatRuleId || !cloudOccurrences.has(occurrence(t))
  );
}

/** Two devices that only added different due dates: the later date is right, because its entries exist already. */
function mergeNextDate(local: RepeatRule, cloud: RepeatRule | undefined): RepeatRule {
  if (!cloud || local.nextDate >= cloud.nextDate) return local;
  const moved = { ...local, nextDate: cloud.nextDate };
  return fingerprint(moved) === fingerprint(cloud) ? cloud : local;
}

/**
 * The changed local settings on top of those in the cloud; null when the user has to choose. The rates change by
 * themselves every day, so they are looked at on their own: a new rate on one side and another setting on the other
 * side both stay. With the automatic rates off, they count like any other setting.
 */
function mergeSettings(local: UserSettings, cloud: UserSettings, base: SyncBase): UserSettings | null {
  const now = fingerprint(cloud);
  if (now === base.settings || now === fingerprint(local)) return local;
  if (local.autoRates === false || cloud.autoRates === false) return null;

  const known = base.settingsParts;
  const [mine, theirs] = [getSettingsParts(local), getSettingsParts(cloud)];
  const isMineKept = mine.rest === theirs.rest || theirs.rest === known?.rest;
  if (!isMineKept && mine.rest !== known?.rest) return null;
  const [kept, other] = isMineKept ? [local, cloud] : [cloud, local];
  // A rate says nothing without its main currency
  if (local.mainCurrency !== cloud.mainCurrency) return kept;

  let ratesFrom: UserSettings;
  if (mine.rates === theirs.rates || theirs.rates === known?.rates) ratesFrom = local;
  else if (mine.rates === known?.rates) ratesFrom = cloud;
  else if (mine.ratesDate !== theirs.ratesDate) ratesFrom = mine.ratesDate > theirs.ratesDate ? local : cloud;
  // Changed on both sides without a new day: typed by hand
  else if (mine.ratesDate === (known?.ratesDate ?? '')) return null;
  else ratesFrom = local;
  if (ratesFrom === kept) return kept;

  const rates = new Map(other.subCurrencies.map((s) => [s.code, s.rateToMain]));
  return {
    ...kept,
    ratesDate: other.ratesDate,
    subCurrencies: kept.subCurrencies.map((s) => ({ ...s, rateToMain: rates.get(s.code) ?? s.rateToMain })),
  };
}

/**
 * Rows that would lose a change whichever side wins, so the user has to choose. Equal changes on both sides and
 * repeats that both sides generated are no conflict.
 */
export function findConflicts(cloud: AppDataSnapshot, local: AppDataSnapshot, base: SyncBase): SyncConflict[] {
  const diff = diffSnapshot(base, local);
  const now = buildBase(null, cloud);
  const conflicts: SyncConflict[] = [];

  if (diff.settings && !mergeSettings(diff.settings, cloud.settings, base)) {
    conflicts.push({ key: 'settings', table: 'settings', local: diff.settings, cloud: cloud.settings });
  }
  for (const table of SYNC_TABLES) {
    const cloudById = new Map(rowsOf(cloud, table).map((r) => [r.id, r]));
    const changedInCloud = (id: string) => now.rows[table][id] !== base.rows[table][id];

    let changed = rowsOf(diff.upserts, table);
    if (table === 'transactions') {
      changed = withoutKnownOccurrences([...diff.upserts.transactions, ...diff.skipped], cloud, base);
    }
    for (const row of changed) {
      const other = cloudById.get(row.id);
      if (!changedInCloud(row.id) || now.rows[table][row.id] === fingerprint(row)) continue;
      if (table === 'repeatRules' && other) {
        const [mine, theirs] = [row as RepeatRule, other as RepeatRule];
        if (mergeNextDate(mine, theirs) === theirs || mergeNextDate(theirs, mine) === mine) continue;
      }
      conflicts.push({ key: conflictKey(table, row.id), table, local: row, cloud: other ?? null });
    }
    for (const id of diff.deletes[table]) {
      const other = cloudById.get(id);
      if (other && changedInCloud(id)) conflicts.push({ key: conflictKey(table, id), table, local: null, cloud: other });
    }
  }
  return conflicts;
}

/**
 * Puts the unsent local changes on top of a freshly loaded cloud snapshot. The local change wins per row, except for
 * the conflicts in `cloudWins` (keys of `findConflicts`).
 */
export function mergeLocalChanges(
  cloud: AppDataSnapshot,
  local: AppDataSnapshot,
  base: SyncBase,
  cloudWins: ReadonlySet<string> = new Set()
): AppDataSnapshot {
  const all = diffSnapshot(base, local);
  const isKept = (table: SyncTable) => (row: { id: string }) => !cloudWins.has(conflictKey(table, row.id));
  const diff: SyncDiff = {
    settings:
      !all.settings || cloudWins.has('settings')
        ? null
        : (mergeSettings(all.settings, cloud.settings, base) ?? all.settings),
    upserts: perTable((table) => rowsOf(all.upserts, table).filter(isKept(table))) as unknown as SyncRows,
    deletes: perTable((table) => all.deletes[table].filter((id) => isKept(table)({ id }))),
    skipped: all.skipped.filter(isKept('transactions')),
  };
  if (isEmptyDiff(diff)) return cloud;

  const cloudRules = new Map(cloud.repeatRules.map((r) => [r.id, r]));
  const upserts: SyncRows = {
    ...diff.upserts,
    repeatRules: diff.upserts.repeatRules.map((r) => mergeNextDate(r, cloudRules.get(r.id))),
    // Skipped rows exist only on this device, so the merge must keep them.
    transactions: withoutKnownOccurrences([...diff.upserts.transactions, ...diff.skipped], cloud, base),
  };

  const mergeTable = <T extends { id: string }>(cloudRows: T[], changed: T[], deleted: string[]): T[] => {
    const changedById = new Map(changed.map((r) => [r.id, r]));
    const removed = new Set(deleted);
    const known = new Set(cloudRows.map((r) => r.id));
    return [
      ...changed.filter((r) => !known.has(r.id)),
      ...cloudRows.filter((r) => !removed.has(r.id)).map((r) => changedById.get(r.id) ?? r),
    ];
  };

  const merged: AppDataSnapshot = {
    version: cloud.version,
    settings: diff.settings ?? cloud.settings,
    accountGroups: mergeTable(cloud.accountGroups, upserts.accountGroups, diff.deletes.accountGroups),
    accounts: mergeTable(cloud.accounts, upserts.accounts, diff.deletes.accounts),
    categories: mergeTable(cloud.categories, upserts.categories, diff.deletes.categories),
    tags: mergeTable(cloud.tags, upserts.tags, diff.deletes.tags),
    repeatRules: mergeTable(cloud.repeatRules, upserts.repeatRules, diff.deletes.repeatRules),
    transactions: mergeTable(cloud.transactions, upserts.transactions, diff.deletes.transactions),
    bookmarks: mergeTable(cloud.bookmarks, upserts.bookmarks, diff.deletes.bookmarks),
    budgets: mergeTable(cloud.budgets, upserts.budgets, diff.deletes.budgets),
    goals: mergeTable(cloud.goals, upserts.goals, diff.deletes.goals),
  };

  // A transaction may use an account that the other side deleted: keep the account, not lose the entry.
  const restore = <T extends { id: string }>(rows: T[], otherRows: T[], needed: string[]): T[] => {
    const present = new Set(rows.map((r) => r.id));
    const wanted = new Set(needed);
    return [...rows, ...otherRows.filter((r) => wanted.has(r.id) && !present.has(r.id))];
  };
  const accountsOf = (rows: Transaction[]) =>
    rows.flatMap((t) => (t.toAccountId ? [t.accountId, t.toAccountId] : [t.accountId]));
  merged.accounts = restore(merged.accounts, local.accounts, accountsOf(upserts.transactions));
  merged.accounts = restore(merged.accounts, cloud.accounts, accountsOf(merged.transactions));
  const groupIds = merged.accounts.map((a) => a.groupId);
  merged.accountGroups = restore(merged.accountGroups, local.accountGroups, groupIds);
  merged.accountGroups = restore(merged.accountGroups, cloud.accountGroups, groupIds);
  return merged;
}
