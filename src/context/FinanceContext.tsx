import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Account,
  AccountGroup,
  AppDataSnapshot,
  Bookmark,
  Budget,
  Category,
  Goal,
  RepeatRule,
  Tag,
  Transaction,
  UserSettings,
} from '../types/finance';
import { createDefaultSnapshot } from '../data/seedData';
import { localizeNames } from '../i18n/defaultNames';
import { translations } from '../i18n/translations';
import {
  OWNER_ID,
  fetchCloudRevision,
  fetchCloudSnapshot,
  fetchRates,
  getSessionState,
  isSignedOutError,
  isStaleRevisionError,
  login,
  logout,
  markSessionExpired,
  pushCloudChanges,
  type LoginResult,
} from '../lib/api';
import {
  buildInstallmentTransactions,
  computeAccountsSummary,
  convertMainCurrency,
  editRepeatRule,
  resumeRepeatRule,
  withAccount,
  withAccountAmounts,
  withSettings,
  type AccountsSummary,
  type RepeatRuleChanges,
} from '../utils/accounting';
import { removeCategory } from '../utils/categories';
import {
  removeAccount,
  withBulkChanges,
  withDueRepeats,
  withEditedBookmark,
  withImported,
  withTagNames,
  withTag,
  type BulkChanges,
} from '../utils/edits';
import { toDateOnly, uid } from '../utils/format';
import { withGoal } from '../utils/goals';
import type { ParsedImportResult } from '../utils/importExport';
import {
  clearPasscodeFailures,
  getPasscodeWaitMs,
  hashPasscode,
  isPlainPasscode,
  recordPasscodeFailure,
  verifyPasscode,
} from '../utils/passcode';
import { removePlanPreferences } from '../utils/planPreferences';
import { needsRates, withRates } from '../utils/rates';
import { readSavedData, repairSnapshot, withBudget } from '../utils/repair';
import {
  applyDiffToBase,
  buildBase,
  countChanges,
  diffSnapshot,
  emptyBase,
  findConflicts,
  isEmptyDiff,
  mergeLocalChanges,
  type SyncBase,
  type SyncConflict,
} from '../utils/sync';

export const LOCAL_STORAGE_KEY = 'monexa_data_v1';

const LOCAL_COPIES_KEY = 'monexa_local_copies_v1';
/** Less than PUSH_DELAY_MS, so a change is on this device before it is in the cloud. */
const SAVE_DELAY_MS = 300;
const PUSH_DELAY_MS = 800;
const RETRY_DELAY_MS = 30_000;
const LOCK_AFTER_HIDDEN_MS = 5 * 60_000;

/** The signed-in owner; the cloud has only one. */
export interface CloudUser {
  id: string;
}
const OWNER: CloudUser = { id: OWNER_ID };

/** Data and its sync base always change and are saved together: a mismatched pair would look like deletions. */
interface Store {
  data: AppDataSnapshot;
  /** null: data saved by an older version, origin unknown. */
  base: SyncBase | null;
}

/** Data of this device that a sign-in replaced with the cloud data. */
export interface LocalCopy {
  savedAt: string;
  data: AppDataSnapshot;
}

/** Returns false when the storage is full; the copies stored before then stay. */
function saveLocalCopies(copies: LocalCopy[]): boolean {
  try {
    if (copies.length) localStorage.setItem(LOCAL_COPIES_KEY, JSON.stringify(copies));
    else localStorage.removeItem(LOCAL_COPIES_KEY);
    return true;
  } catch (err) {
    // The second name is the one of older Firefox versions
    const names = ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'];
    if (err instanceof DOMException && names.includes(err.name)) return false;
    throw err;
  }
}

interface PendingCloud {
  snapshot: AppDataSnapshot;
  revision: number;
}

function loadLocalStore(): Store {
  const saved = readSavedStore();
  // Outside the try of readSavedStore: a failure here must reach the ErrorBoundary, not replace the data with defaults.
  if (saved) return { ...saved, data: repairSnapshot(saved.data) };
  const data = createDefaultSnapshot();
  return { data, base: buildBase(null, data) };
}

function readSavedStore(): Store | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const { _sync, ...saved } = JSON.parse(raw) as AppDataSnapshot & { _sync?: unknown };
      if (saved.settings) return readSavedData(saved, _sync);
    }
  } catch {
    // ignore corrupted local storage
  }
  return null;
}

function loadLocalCopies(): LocalCopy[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LOCAL_COPIES_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as LocalCopy[]) : [];
  } catch {
    return [];
  }
}

/** True when `cloud` lacks a record that exists in `local`. */
function hasRecordsMissingFrom(cloud: AppDataSnapshot, local: AppDataSnapshot): boolean {
  const { rows } = buildBase(null, cloud);
  const localRows = buildBase(null, local).rows;
  return (Object.keys(localRows) as Array<keyof typeof localRows>).some((table) =>
    Object.keys(localRows[table]).some((id) => !(id in rows[table]))
  );
}

interface FinanceContextValue {
  data: AppDataSnapshot;
  accountsSummary: AccountsSummary;
  user: CloudUser | null;
  /** The data here belongs to the cloud account. Before that the app stays closed, so nobody works on data of nowhere. */
  hasCloudData: boolean;
  /** The last cloud read or write failed; local data is kept and the sync is retried. */
  syncError: boolean;
  /** Records the cloud refused or that were not sent because their account is gone; they stay on this device. */
  unsyncedCount: number;
  /** The cloud ended the session (30 days): the data and unsent changes stay on this device until the next sign-in. */
  sessionExpired: boolean;
  /** Rows changed here and in the cloud. Nothing is sent or replaced until `resolveConflicts` is called. */
  conflicts: SyncConflict[];
  /** Takes the cloud version of the conflicts in `cloudWins` (their keys) and keeps this device's version of the rest. */
  resolveConflicts: (cloudWins: ReadonlySet<string>) => void;
  /** The last save to this device failed (usually the storage is full): changes are lost when the app closes. */
  saveError: boolean;
  /**
   * The old data of this device, when the storage was too full to keep it as a copy. Until the user deletes it, nothing
   * else is saved on this device: the storage still holds that data, and it may be the only version.
   */
  unsavedCopy: LocalCopy | null;
  isLocked: boolean;
  /** False for a wrong PIN or while a wait is running. Throws when the browser cannot check the PIN. */
  unlockWithPasscode: (code: string) => Promise<boolean>;
  /** Sets the PIN, or removes it with null. Throws when the browser cannot hash it. */
  setPasscode: (pin: string | null) => Promise<void>;
  /** For an answer of the Worker outside the sync that says that the session is over. */
  expireSession: () => void;
  signIn: (key: string) => Promise<LoginResult>;
  /** Signs out on this device only and keeps the data here. */
  signOut: () => Promise<void>;
  /**
   * Sends the last changes, then signs out and removes the data and the saved copies from this device. If changes
   * could not be sent, it does nothing and returns their number, unless `discardUnsent` is set.
   */
  signOutAndRemove: (discardUnsent: boolean) => Promise<number>;
  updateSettings: (patch: Partial<UserSettings>) => void;
  /** Converts all main-currency values; 1 `code` = `rate` units of the current main currency. */
  changeMainCurrency: (code: string, rate: number) => void;

  // Transactions
  addTransaction: (
    tx: Omit<Transaction, 'id' | 'createdAt'>,
    options?: { installmentMonths?: number; repeatRule?: Omit<RepeatRule, 'id'> | null }
  ) => void;
  updateTransaction: (tx: Transaction) => void;
  deleteTransaction: (id: string, deleteInstallmentGroup?: boolean) => void;
  /** Finished rows, as the comparison with a bank file makes them. */
  addTransactions: (transactions: Transaction[]) => void;
  changeTransactions: (ids: ReadonlySet<string>, changes: BulkChanges) => void;
  deleteTransactions: (ids: ReadonlySet<string>) => void;

  // Bookmarks
  addBookmark: (bm: Omit<Bookmark, 'id' | 'sortOrder'>) => void;
  updateBookmark: (bm: Bookmark) => void;
  deleteBookmark: (id: string) => void;

  // Accounts & Groups
  upsertAccount: (account: Account) => void;
  deleteAccount: (id: string) => void;
  upsertAccountGroup: (group: AccountGroup) => void;

  // Categories
  upsertCategory: (cat: Category) => void;
  /** Moves the entries of the category to `targetId`, or leaves them without a category when it is null. */
  deleteCategory: (id: string, targetId: string | null) => void;

  // Tags
  upsertTag: (tag: Tag) => void;
  deleteTag: (id: string) => void;

  // Budgets
  upsertBudget: (budget: Budget) => void;
  deleteBudget: (id: string) => void;

  // Goals
  upsertGoal: (goal: Goal) => void;
  deleteGoal: (id: string) => void;

  // Repeat Rules
  toggleRepeatRule: (id: string) => void;
  updateRepeatRule: (id: string, changes: RepeatRuleChanges) => void;
  deleteRepeatRule: (id: string) => void;

  // Backup / Import
  importFullSnapshot: (snap: AppDataSnapshot) => void;
  mergeImportedData: (imported: ParsedImportResult) => void;
  completeReset: () => void;
  localCopies: LocalCopy[];
  deleteLocalCopy: (savedAt: string) => void;
}

const FinanceContext = createContext<FinanceContextValue | null>(null);
/** Separate, because it changes twice on every push and only one screen shows it. */
const SyncingContext = createContext(false);

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [store, setStore] = useState<Store>(loadLocalStore);
  const { data } = store;
  const setData = useCallback((update: AppDataSnapshot | ((prev: AppDataSnapshot) => AppDataSnapshot)) => {
    setStore((prev) => {
      const next = typeof update === 'function' ? update(prev.data) : update;
      return next === prev.data ? prev : { ...prev, data: next };
    });
  }, []);
  /** The latest state, also when it is not in `storeRef` yet because React has not rendered it. */
  const readStore = useCallback(
    () =>
      new Promise<Store>((resolve) => {
        setStore((prev) => {
          resolve(prev);
          return prev;
        });
      }),
    []
  );
  const [user, setUser] = useState<CloudUser | null>(() => (getSessionState() === 'active' ? OWNER : null));
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [saveError, setSaveError] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(() => getSessionState() === 'expired');
  /** Cloud data that waits for the user's answer about the conflicts; the base stays the old one until then. */
  const [pendingCloud, setPendingCloud] = useState<PendingCloud | null>(null);
  /** Counts the cloud loads; the exchange rates wait for the first, so they never compete with newer settings. */
  const [loadCount, setLoadCount] = useState(0);
  const [localCopies, setLocalCopies] = useState<LocalCopy[]>(loadLocalCopies);
  const [unsavedCopy, setUnsavedCopy] = useState<LocalCopy | null>(null);
  const hasCloudData = store.base?.userId === OWNER.id;
  const passcodeHash = data.settings.passcodeHash;
  const hasPasscode = Boolean(passcodeHash);
  const [lockRequested, setLockRequested] = useState(hasPasscode);
  const isLocked = lockRequested && hasPasscode;

  const storeRef = useRef(store);
  const savedStoreRef = useRef<Store | null>(null);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const userIdRef = useRef<string | null>(user?.id ?? null);
  /** Cloud reads and writes run one at a time, in order. */
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingLoadRef = useRef<string | null>(null);
  const loadFailedRef = useRef(false);
  const triedRatesDayRef = useRef<string | null>(null);
  const pendingCloudRef = useRef<PendingCloud | null>(null);
  const unsavedCopyRef = useRef<LocalCopy | null>(null);

  // Lock again after some time in the background. A cloud load never locks: it also runs while the user is typing.
  useEffect(() => {
    if (!hasPasscode) {
      setLockRequested(false); // a PIN set later must not lock at once
      return;
    }
    let hiddenAt = document.hidden ? Date.now() : null;
    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else {
        if (hiddenAt !== null && Date.now() - hiddenAt >= LOCK_AFTER_HIDDEN_MS) setLockRequested(true);
        hiddenAt = null;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [hasPasscode]);

  // Sync theme & html lang
  useEffect(() => {
    const html = document.documentElement;
    if (data.settings.theme === 'light') {
      html.classList.remove('dark');
      html.classList.add('light');
    } else {
      html.classList.remove('light');
      html.classList.add('dark');
    }
    html.lang = data.settings.language;
    document.title = translations[data.settings.language].windowTitle;
  }, [data.settings.theme, data.settings.language]);

  const holdCloud = useCallback((cloud: PendingCloud | null) => {
    pendingCloudRef.current = cloud;
    setPendingCloud(cloud);
  }, []);

  const holdUnsavedCopy = useCallback((copy: LocalCopy | null) => {
    unsavedCopyRef.current = copy;
    setUnsavedCopy(copy);
  }, []);

  /** Forgets the session in this tab; the data stays. */
  const endSession = useCallback(() => {
    userIdRef.current = null;
    loadFailedRef.current = false;
    holdCloud(null);
    setUser(null);
    setSyncError(false);
    setUnsyncedCount(0);
  }, [holdCloud]);

  const expireSession = useCallback(() => {
    markSessionExpired();
    setSessionExpired(true);
    endSession();
  }, [endSession]);

  const enqueueSync = useCallback((userId: string, job: () => Promise<void>) => {
    syncQueueRef.current = syncQueueRef.current.then(async () => {
      if (userIdRef.current !== userId) {
        // Signed out or switched meanwhile. The skipped job may be a load, so the next sign-in must load again.
        pendingLoadRef.current = null;
        return;
      }
      setIsSyncing(true);
      try {
        await job();
        setSyncError(false);
      } catch (err) {
        console.error('Cloud sync failed', err);
        if (userIdRef.current !== userId) return;
        if (isSignedOutError(err)) {
          expireSession();
        } else {
          setSyncError(true);
        }
      } finally {
        setIsSyncing(false);
      }
    });
  }, [expireSession]);

  /** Puts the unsent local changes on top of `cloud` and makes it the new base. */
  const applyCloud = useCallback(
    (userId: string, { snapshot, revision }: PendingCloud, cloudWins?: ReadonlySet<string>) => {
      holdCloud(null);
      // Reads the latest state, so edits made while loading are merged too.
      setStore((prev) => {
        const merged =
          prev.base?.userId === userId ? mergeLocalChanges(snapshot, prev.data, prev.base, cloudWins) : snapshot;
        return { data: withDueRepeats(merged), base: buildBase(userId, snapshot, revision) };
      });
      setLoadCount((n) => n + 1);
    },
    [holdCloud]
  );

  const loadFromCloud = useCallback(
    (userId: string) => {
      if (pendingLoadRef.current === userId) return;
      pendingLoadRef.current = userId;
      enqueueSync(userId, async () => {
        try {
          const { revision, snapshot } = await fetchCloudSnapshot();
          const { data: local, base } = await readStore();
          if (userIdRef.current !== userId) return;
          loadFailedRef.current = false;

          if (!snapshot) {
            holdCloud(null);
            // Untouched defaults may still be the sample data of an older version, which must not reach the cloud
            setStore((prev) => {
              const isUntouched = prev.base?.userId === null && isEmptyDiff(diffSnapshot(prev.base, prev.data));
              const first = isUntouched ? createDefaultSnapshot() : prev.data;
              return { data: withDueRepeats(first), base: emptyBase(userId, revision) };
            });
            return;
          }
          const cloud = { snapshot, revision };
          if (base?.userId === userId) {
            if (findConflicts(snapshot, local, base).length) holdCloud(cloud);
            else applyCloud(userId, cloud);
            return;
          }

          // Local data that is neither merged nor uploaded is kept as a copy. If the storage is full, the app still
          // opens, but `saveNow` leaves the stored data alone until the user has dealt with it.
          const unsaved = !base || !isEmptyDiff(diffSnapshot(base, local));
          if (unsaved && hasRecordsMissingFrom(snapshot, local)) {
            const copy: LocalCopy = { savedAt: new Date().toISOString(), data: local };
            const copies = [...loadLocalCopies(), copy];
            if (!saveLocalCopies(copies)) holdUnsavedCopy(copy);
            setLocalCopies(copies);
          }
          applyCloud(userId, cloud);
        } catch (err) {
          loadFailedRef.current = true;
          if (userIdRef.current === userId) setData(withDueRepeats); // offline
          throw err;
        } finally {
          pendingLoadRef.current = null;
        }
      });
    },
    [enqueueSync, setData, readStore, applyCloud, holdCloud, holdUnsavedCopy]
  );

  const pushToCloud = useCallback(
    (userId: string) =>
      enqueueSync(userId, async () => {
        if (pendingCloudRef.current) return; // the user has to choose first
        const { data: local, base } = await readStore();
        if (base?.userId !== userId) return; // the cloud data has not been loaded yet
        const diff = diffSnapshot(base, local);
        if (isEmptyDiff(diff)) {
          setUnsyncedCount(0);
          return;
        }
        // Nothing to send but rows that can only stay here
        const sendable = { ...diff, skipped: [] };
        if (isEmptyDiff(sendable)) {
          setUnsyncedCount(diff.skipped.length);
          return;
        }
        try {
          const { written, rejectedCount, revision } = await pushCloudChanges(base, diff);
          setUnsyncedCount(rejectedCount + diff.skipped.length);
          // A new base schedules another push, so a push that wrote nothing must not set one: it would never stop.
          if (isEmptyDiff(written)) return;
          setStore((prev) =>
            prev.base?.userId === userId ? { ...prev, base: applyDiffToBase(prev.base, written, revision) } : prev
          );
        } catch (err) {
          if (!isStaleRevisionError(err)) throw err;
          // Another device wrote first. The load merges both sides, or asks, and the new base brings us back here.
          loadFromCloud(userId);
        }
      }),
    [enqueueSync, readStore, loadFromCloud]
  );

  const conflicts = useMemo(
    () => (pendingCloud && store.base ? findConflicts(pendingCloud.snapshot, store.data, store.base) : []),
    [pendingCloud, store]
  );
  const resolveConflicts = useCallback(
    (cloudWins: ReadonlySet<string>) => {
      if (userIdRef.current && pendingCloudRef.current) {
        applyCloud(userIdRef.current, pendingCloudRef.current, cloudWins);
      }
    },
    [applyCloud]
  );
  // An edit made while the question was open can remove the last conflict
  useEffect(() => {
    if (pendingCloud && !conflicts.length) resolveConflicts(new Set());
  }, [pendingCloud, conflicts, resolveConflicts]);

  /** Writes data and base to this device now. */
  const saveNow = useCallback(() => {
    window.clearTimeout(saveTimerRef.current);
    const current = storeRef.current;
    if (savedStoreRef.current === current) return;
    if (unsavedCopyRef.current) {
      setSaveError(true);
      return;
    }
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({ ...current.data, _sync: current.base ?? undefined }));
      savedStoreRef.current = current;
      setSaveError(false);
    } catch {
      // storage quota exceeded: the previous data and base stay saved together
      setSaveError(true);
    }
  }, []);

  // Save shortly after the last change
  useEffect(() => {
    storeRef.current = store;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(saveNow, SAVE_DELAY_MS);
  }, [store, saveNow]);

  // The page may be closed or frozen without another chance to save
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) saveNow();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', saveNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', saveNow);
      saveNow();
    };
  }, [saveNow]);

  // Debounce cloud push
  useEffect(() => {
    if (!user) return;
    // After a failed load, load first: it merges the local changes and brings us back here to push them.
    const sync = () => (loadFailedRef.current ? loadFromCloud(user.id) : pushToCloud(user.id));
    const timer = window.setTimeout(sync, PUSH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [store, user, pushToCloud, loadFromCloud]);

  // After a failed sync, retry when the connection returns and at intervals
  useEffect(() => {
    if (!syncError || !user) return;
    const retry = () => loadFromCloud(user.id);
    const timer = window.setInterval(retry, RETRY_DELAY_MS);
    window.addEventListener('online', retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }, [syncError, user, loadFromCloud]);

  // Claude or another device may have changed the cloud while the app was in the background
  useEffect(() => {
    if (!user) return;
    const onVisibilityChange = () => {
      if (document.hidden) return;
      enqueueSync(user.id, async () => {
        const revision = await fetchCloudRevision();
        const { base } = await readStore();
        if (base?.userId === user.id && base.revision !== revision) loadFromCloud(user.id);
      });
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [user, enqueueSync, readStore, loadFromCloud]);

  // Exchange rates of the day, tried once per day and app start
  useEffect(() => {
    const today = toDateOnly(new Date());
    if (!user || !loadCount || triedRatesDayRef.current === today || !needsRates(data, today)) return;
    // Old settings with new rates would look like a change of this device. A load that succeeds comes back here.
    const mustWait = () =>
      !userIdRef.current || Boolean(pendingLoadRef.current) || loadFailedRef.current || Boolean(pendingCloudRef.current);
    if (mustWait()) return;
    triedRatesDayRef.current = today;
    fetchRates().then(
      (perUsd) => {
        if (mustWait()) triedRatesDayRef.current = null;
        else setData((prev) => (needsRates(prev, today) ? withSettings(prev, withRates(prev.settings, perUsd, today)) : prev));
      },
      (err) => console.warn('Exchange rates are not available', err)
    );
  }, [user, loadCount, pendingCloud, data, setData]);

  // Add the repeats of a new day while the app stays open. Timers sleep in the background, so also look on return.
  useEffect(() => {
    let day = toDateOnly(new Date());
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const now = new Date();
      if (toDateOnly(now) !== day) {
        day = toDateOnly(now);
        // Signed in, the load adds them: another device may have added, and the user changed, the same entries
        if (userIdRef.current) loadFromCloud(userIdRef.current);
        else setData(withDueRepeats);
      }
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(check, midnight.getTime() - now.getTime() + 1000);
    };
    const onVisibilityChange = () => {
      if (!document.hidden) check();
    };
    check();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadFromCloud, setData]);

  // Local data does not need the cloud, so the app opens at once. Signed in, the load also adds the due repeats.
  useEffect(() => {
    if (userIdRef.current) loadFromCloud(userIdRef.current);
    else setData(withDueRepeats);
    if (getSessionState() === 'ending') void logout();
  }, [loadFromCloud, setData]);

  /** What the screens see. Sync, storage and the changes below work on `store.data`, which keeps the saved names. */
  const shownData = useMemo(() => localizeNames(data, data.settings.language), [data]);

  const accountsSummary = useMemo(
    () => computeAccountsSummary(shownData.accountGroups, shownData.accounts, shownData.transactions, shownData.settings),
    [shownData]
  );

  const setPasscode = useCallback(async (pin: string | null) => {
    const hash = pin === null ? null : await hashPasscode(pin);
    setData((prev) => ({ ...prev, settings: { ...prev.settings, passcodeHash: hash } }));
  }, []);

  const unlockWithPasscode = useCallback(
    async (code: string) => {
      if (passcodeHash) {
        if (getPasscodeWaitMs() > 0) return false;
        if (!(await verifyPasscode(code, passcodeHash))) {
          recordPasscodeFailure();
          return false;
        }
        // Without `crypto.subtle` the old plain PIN simply stays
        if (isPlainPasscode(passcodeHash)) await setPasscode(code).catch(() => {});
      }
      clearPasscodeFailures();
      setLockRequested(false);
      return true;
    },
    [passcodeHash, setPasscode]
  );

  const signIn = useCallback(
    async (password: string) => {
      const result = await login(password);
      if (result === 'ok') {
        setSessionExpired(false);
        setLockRequested(false); // the password proves more than the PIN
        userIdRef.current = OWNER.id;
        setUser(OWNER);
        loadFromCloud(OWNER.id);
      }
      return result;
    },
    [loadFromCloud]
  );

  const signOut = useCallback(async () => {
    saveNow();
    endSession();
    void logout(); // the device is signed out already; the Worker may answer later
  }, [saveNow, endSession]);

  const signOutAndRemove = useCallback(
    async (discardUnsent: boolean) => {
      if (user && !discardUnsent) {
        // The second pass sends what a load has merged
        for (const sync of [loadFailedRef.current ? loadFromCloud : pushToCloud, pushToCloud]) {
          sync(user.id);
          // A push that finds a newer cloud adds a load to the queue
          let queue;
          do {
            queue = syncQueueRef.current;
            await queue;
          } while (queue !== syncQueueRef.current);
        }
        const { data: local, base } = await readStore();
        const unsent = countChanges(diffSnapshot(base ?? emptyBase(user.id, 0), local));
        if (unsent > 0) return unsent;
      }
      await signOut();
      // Only now, and never with the user's base: the missing records would look deleted and be removed from the cloud
      const fresh = createDefaultSnapshot();
      const next: Store = { data: fresh, base: buildBase(null, fresh) };
      localStorage.removeItem(LOCAL_COPIES_KEY);
      removePlanPreferences();
      setLocalCopies([]);
      holdUnsavedCopy(null);
      // Unlike a save, this cannot fail on a full storage; the effect saves `next` later
      localStorage.removeItem(LOCAL_STORAGE_KEY);
      storeRef.current = next; // a save before the next render must not bring the old data back
      setStore(next);
      return 0;
    },
    [user, signOut, readStore, loadFromCloud, pushToCloud, holdUnsavedCopy]
  );

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setData((prev) => withSettings(prev, { ...prev.settings, ...patch }));
  }, []);

  const changeMainCurrency = useCallback((code: string, rate: number) => {
    setData((prev) => convertMainCurrency(prev, code, rate));
  }, []);

  const addTransaction = useCallback(
    (
      entry: Omit<Transaction, 'id' | 'createdAt'>,
      options?: { installmentMonths?: number; repeatRule?: Omit<RepeatRule, 'id'> | null }
    ) => {
      setData((prev) => {
        const tx = withAccountAmounts(entry, prev);
        let added: Transaction[] = [];
        let nextRepeatRules = prev.repeatRules;

        if (options?.installmentMonths && options.installmentMonths > 1) {
          added = buildInstallmentTransactions(tx, options.installmentMonths);
        } else {
          let ruleId: string | null = null;
          if (options?.repeatRule) {
            const newRule: RepeatRule = { ...options.repeatRule, id: uid() };
            ruleId = newRule.id;
            nextRepeatRules = [...prev.repeatRules, newRule];
          }
          added = [
            {
              ...tx,
              id: uid(),
              repeatRuleId: ruleId,
              createdAt: new Date().toISOString(),
            },
          ];
        }

        const next = {
          ...prev,
          tags: withTagNames(prev.tags, tx.tags),
          repeatRules: nextRepeatRules,
          transactions: [...added, ...prev.transactions],
        };
        return options?.repeatRule ? withDueRepeats(next) : next;
      });
    },
    []
  );

  const updateTransaction = useCallback((tx: Transaction) => {
    setData((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) => (t.id === tx.id ? withAccountAmounts(tx, prev, t) : t)),
    }));
  }, []);

  const deleteTransaction = useCallback((id: string, deleteInstallmentGroup = false) => {
    setData((prev) => {
      const target = prev.transactions.find((t) => t.id === id);
      if (!target) return prev;
      if (deleteInstallmentGroup && target.installmentGroupId) {
        return {
          ...prev,
          transactions: prev.transactions.filter((t) => t.installmentGroupId !== target.installmentGroupId),
        };
      }
      return {
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== id),
      };
    });
  }, []);

  const addTransactions = useCallback((transactions: Transaction[]) => {
    setData((prev) => withImported(prev, { newAccounts: [], newCategories: [], transactions }));
  }, []);

  const changeTransactions = useCallback((ids: ReadonlySet<string>, changes: BulkChanges) => {
    setData((prev) => withBulkChanges(prev, ids, changes));
  }, []);

  const deleteTransactions = useCallback((ids: ReadonlySet<string>) => {
    setData((prev) => ({ ...prev, transactions: prev.transactions.filter((t) => !ids.has(t.id)) }));
  }, []);

  const addBookmark = useCallback((bm: Omit<Bookmark, 'id' | 'sortOrder'>) => {
    setData((prev) => ({
      ...prev,
      bookmarks: [...prev.bookmarks, { ...bm, id: uid(), sortOrder: prev.bookmarks.length }],
    }));
  }, []);

  const updateBookmark = useCallback((bm: Bookmark) => {
    setData((prev) => withEditedBookmark(prev, bm));
  }, []);

  const deleteBookmark = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      bookmarks: prev.bookmarks.filter((b) => b.id !== id),
    }));
  }, []);

  const upsertAccount = useCallback((account: Account) => {
    setData((prev) => withAccount(prev, account));
  }, []);

  const deleteAccount = useCallback((id: string) => {
    setData((prev) => removeAccount(prev, id));
  }, []);

  const upsertAccountGroup = useCallback((group: AccountGroup) => {
    setData((prev) => {
      const exists = prev.accountGroups.some((g) => g.id === group.id);
      return {
        ...prev,
        accountGroups: exists
          ? prev.accountGroups.map((g) => (g.id === group.id ? group : g))
          : [...prev.accountGroups, group],
      };
    });
  }, []);

  const upsertCategory = useCallback((cat: Category) => {
    setData((prev) => {
      const exists = prev.categories.some((c) => c.id === cat.id);
      return {
        ...prev,
        categories: exists
          ? prev.categories.map((c) => (c.id === cat.id ? cat : c))
          : [...prev.categories, cat],
      };
    });
  }, []);

  const deleteCategory = useCallback((id: string, targetId: string | null) => {
    setData((prev) => removeCategory(prev, id, targetId));
  }, []);

  const upsertTag = useCallback((tag: Tag) => {
    setData((prev) => withTag(prev, tag));
  }, []);

  const deleteTag = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      tags: prev.tags.filter((t) => t.id !== id),
    }));
  }, []);

  const upsertBudget = useCallback((budget: Budget) => {
    setData((prev) => ({ ...prev, budgets: withBudget(prev.budgets, budget) }));
  }, []);

  const deleteBudget = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      budgets: prev.budgets.filter((b) => b.id !== id),
    }));
  }, []);

  const upsertGoal = useCallback((goal: Goal) => {
    setData((prev) => withGoal(prev, goal));
  }, []);

  const deleteGoal = useCallback((id: string) => {
    setData((prev) => ({ ...prev, goals: prev.goals.filter((g) => g.id !== id) }));
  }, []);

  const toggleRepeatRule = useCallback((id: string) => {
    setData((prev) =>
      withDueRepeats({
        ...prev,
        repeatRules: prev.repeatRules.map((r) =>
          r.id !== id ? r : r.active ? { ...r, active: false } : resumeRepeatRule(r)
        ),
      })
    );
  }, []);

  const updateRepeatRule = useCallback((id: string, changes: RepeatRuleChanges) => {
    setData((prev) =>
      withDueRepeats({
        ...prev,
        repeatRules: prev.repeatRules.map((r) => (r.id === id ? editRepeatRule(r, changes) : r)),
      })
    );
  }, []);

  const deleteRepeatRule = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      repeatRules: prev.repeatRules.filter((r) => r.id !== id),
    }));
  }, []);

  const importFullSnapshot = useCallback((snap: AppDataSnapshot) => {
    triedRatesDayRef.current = null; // the rates of a backup are old
    setData(repairSnapshot(snap));
  }, []);

  const mergeImportedData = useCallback(
    (imported: ParsedImportResult) => setData((prev) => withImported(prev, imported)),
    []
  );

  const completeReset = useCallback(() => {
    const data = createDefaultSnapshot();
    triedRatesDayRef.current = null;
    // Signed in: the old records count as deleted, also in the cloud. Otherwise this is an untouched start again.
    setStore((prev) => ({ data, base: prev.base?.userId ? prev.base : buildBase(null, data) }));
  }, []);

  const deleteLocalCopy = useCallback(
    (savedAt: string) => {
      const held = unsavedCopyRef.current;
      const copies = [...loadLocalCopies(), ...(held ? [held] : [])].filter((c) => c.savedAt !== savedAt);
      // The deleted copy made room, so the one that did not fit may fit now
      const allSaved = saveLocalCopies(copies);
      if (!allSaved) saveLocalCopies(copies.filter((c) => c !== held));
      holdUnsavedCopy(allSaved ? null : held);
      setLocalCopies(copies);
      saveNow();
    },
    [holdUnsavedCopy, saveNow]
  );

  const value = useMemo<FinanceContextValue>(
    () => ({
      data: shownData,
      accountsSummary,
      user,
      hasCloudData,
      syncError,
      unsyncedCount,
      sessionExpired,
      conflicts,
      resolveConflicts,
      saveError,
      unsavedCopy,
      isLocked,
      unlockWithPasscode,
      setPasscode,
      expireSession,
      signIn,
      signOut,
      signOutAndRemove,
      updateSettings,
      changeMainCurrency,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      addTransactions,
      changeTransactions,
      deleteTransactions,
      addBookmark,
      updateBookmark,
      deleteBookmark,
      upsertAccount,
      deleteAccount,
      upsertAccountGroup,
      upsertCategory,
      deleteCategory,
      upsertTag,
      deleteTag,
      upsertBudget,
      deleteBudget,
      upsertGoal,
      deleteGoal,
      toggleRepeatRule,
      updateRepeatRule,
      deleteRepeatRule,
      importFullSnapshot,
      mergeImportedData,
      completeReset,
      localCopies,
      deleteLocalCopy,
    }),
    [
      shownData,
      accountsSummary,
      user,
      hasCloudData,
      syncError,
      unsyncedCount,
      sessionExpired,
      conflicts,
      resolveConflicts,
      saveError,
      isLocked,
      unlockWithPasscode,
      setPasscode,
      expireSession,
      signIn,
      signOut,
      signOutAndRemove,
      updateSettings,
      changeMainCurrency,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      addTransactions,
      changeTransactions,
      deleteTransactions,
      addBookmark,
      updateBookmark,
      deleteBookmark,
      upsertAccount,
      deleteAccount,
      upsertAccountGroup,
      upsertCategory,
      deleteCategory,
      upsertTag,
      deleteTag,
      upsertBudget,
      deleteBudget,
      upsertGoal,
      deleteGoal,
      toggleRepeatRule,
      updateRepeatRule,
      deleteRepeatRule,
      importFullSnapshot,
      mergeImportedData,
      completeReset,
      localCopies,
      deleteLocalCopy,
    ]
  );

  return (
    <FinanceContext.Provider value={value}>
      <SyncingContext.Provider value={isSyncing}>{children}</SyncingContext.Provider>
    </FinanceContext.Provider>
  );
};

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used within FinanceProvider');
  return ctx;
}

/** True while a cloud read or write runs. */
export function useIsSyncing(): boolean {
  return useContext(SyncingContext);
}
