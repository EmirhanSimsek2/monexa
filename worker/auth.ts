import { PASSWORD_ITERATIONS, isAllowedPassword, normalizePassword } from '../src/utils/password';
import { digest, randomHex, toHex } from './crypto';
import type { Env } from './http';

const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_TRIES = 10;
export const LOGIN_RETRY_SECONDS = LOGIN_WINDOW_MS / 1000;

export type PasswordCheck = 'ok' | 'password_not_set' | 'too_many_attempts' | 'wrong_password';

/** PBKDF2-SHA256 as hex. `scripts/set-password.mjs` makes the same value. */
async function hashPassword(password: string, salt: string, iterations: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(normalizePassword(password)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const params = { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations };
  return toHex(new Uint8Array(await crypto.subtle.deriveBits(params, key, 256)));
}

/** Checks the password. Every place that takes it shares one limit per address, so none can be used to guess more. */
export async function checkPassword(request: Request, env: Env, password: unknown): Promise<PasswordCheck> {
  const now = Date.now();
  const address = request.headers.get('CF-Connecting-IP') ?? 'local';
  const bucket = await digest(`${address}:${Math.floor(now / LOGIN_WINDOW_MS)}`);
  const [saved, counted] = await env.DB.batch([
    env.DB.prepare('SELECT salt, hash, iterations FROM owner_password'),
    env.DB.prepare(
      `INSERT INTO login_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
       ON CONFLICT (bucket) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`
    ).bind(bucket, now + 2 * LOGIN_WINDOW_MS),
  ]);
  const row = saved.results[0] as { salt: string; hash: string; iterations: number } | undefined;
  const { attempts } = counted.results[0] as { attempts: number };
  if (attempts > LOGIN_TRIES) return 'too_many_attempts';
  if (!row) return 'password_not_set';

  // Both sides are hashes, so the time this comparison takes says nothing about the password
  if (typeof password !== 'string' || (await hashPassword(password, row.salt, row.iterations)) !== row.hash) {
    return 'wrong_password';
  }
  await env.DB.prepare('DELETE FROM login_attempts WHERE expires_at < ? OR bucket = ?').bind(now, bucket).run();
  return 'ok';
}

/** Changes the password; every other device has to sign in again. False when the new one is not allowed. */
export async function savePassword(env: Env, password: unknown, currentSession: string): Promise<boolean> {
  if (!isAllowedPassword(password)) return false;
  const salt = randomHex(16);
  const hash = await hashPassword(password, salt, PASSWORD_ITERATIONS);
  await env.DB.batch([
    env.DB.prepare('UPDATE owner_password SET salt = ?, hash = ?, iterations = ?').bind(salt, hash, PASSWORD_ITERATIONS),
    env.DB.prepare('DELETE FROM sessions WHERE token_hash <> ?').bind(currentSession),
  ]);
  return true;
}
