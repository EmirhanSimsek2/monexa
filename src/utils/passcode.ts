const PREFIX = 'pbkdf2';
const ITERATIONS = 300_000;
const GUARD_KEY = 'monexa_pin_guard_v1';

const FREE_TRIES = 5;
const FIRST_WAIT_MS = 30_000;
const MAX_WAIT_MS = 60 * 60_000;

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return toBase64(new Uint8Array(bits));
}

/**
 * `pbkdf2$iterations$salt$hash`. It keeps the PIN out of backups and the cloud as plain text; four digits can still be
 * guessed by trying all of them. Throws without `crypto.subtle` (only HTTPS and localhost have it).
 */
export async function hashPasscode(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return [PREFIX, ITERATIONS, toBase64(salt), await derive(pin, salt, ITERATIONS)].join('$');
}

/** Older versions stored the PIN itself. */
export function isPlainPasscode(stored: string): boolean {
  return !stored.startsWith(`${PREFIX}$`);
}

export async function verifyPasscode(pin: string, stored: string): Promise<boolean> {
  if (isPlainPasscode(stored)) return pin === stored;
  const [, iterations, salt, hash] = stored.split('$');
  return (await derive(pin, fromBase64(salt), Number(iterations))) === hash;
}

interface Guard {
  fails: number;
  until: number;
}

function readGuard(): Guard {
  try {
    const guard = JSON.parse(localStorage.getItem(GUARD_KEY) ?? '') as Guard;
    if (Number.isFinite(guard.fails) && Number.isFinite(guard.until)) return guard;
  } catch {
    // none saved
  }
  return { fails: 0, until: 0 };
}

/** Time left before the next try is allowed. */
export function getPasscodeWaitMs(now = Date.now()): number {
  return Math.min(MAX_WAIT_MS, Math.max(0, readGuard().until - now));
}

/** From the 5th wrong try on, each one doubles the wait: 30 s, 1 min, 2 min ... 1 h. Saved, so a reload does not help. */
export function recordPasscodeFailure(now = Date.now()): void {
  const fails = readGuard().fails + 1;
  const wait = fails < FREE_TRIES ? 0 : Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (fails - FREE_TRIES));
  try {
    localStorage.setItem(GUARD_KEY, JSON.stringify({ fails, until: wait ? now + wait : 0 }));
  } catch {
    // storage full
  }
}

export function clearPasscodeFailures(): void {
  localStorage.removeItem(GUARD_KEY);
}
