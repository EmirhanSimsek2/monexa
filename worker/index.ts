import { LOGIN_RETRY_SECONDS, checkPassword, savePassword, type PasswordCheck } from './auth';
import { answerMcp, changeConnector, readConnector } from './connector';
import { digest, randomHex } from './crypto';
import { parseObject, readText, reply, type Env } from './http';
import { answerOAuth } from './oauth';
import { readRates } from './rates';
import { readReceipt } from './receipt';
import { readState, writeState } from './state';

const DAY_MS = 86_400_000;
const SESSION_DAYS = 30;

/** Cookies ignore the port, so a local Worker must not replace the live session of an app opened on localhost. */
const cookieName = (url: URL) => (url.protocol === 'https:' ? 'monexa_session' : 'monexa_session_local');

function sessionCookie(url: URL, token: string, maxAge: number): string {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function readToken(request: Request, url: URL): string | null {
  const prefix = `${cookieName(url)}=`;
  const cookies = (request.headers.get('Cookie') ?? '').split(';').map((part) => part.trim());
  const token = cookies.find((part) => part.startsWith(prefix))?.slice(prefix.length) ?? '';
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

async function isSignedIn(request: Request, url: URL, env: Env): Promise<boolean> {
  const token = readToken(request, url);
  if (!token) return false;
  const row = await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(await digest(token), Date.now())
    .first();
  return row !== null;
}

const refusePassword = (check: Exclude<PasswordCheck, 'ok'>, wrongStatus: number): Response =>
  check === 'too_many_attempts'
    ? reply({ code: check }, 429, { 'Retry-After': String(LOGIN_RETRY_SECONDS) })
    : reply({ code: check }, check === 'wrong_password' ? wrongStatus : 503);

async function login(request: Request, url: URL, env: Env): Promise<Response> {
  const check = await checkPassword(request, env, parseObject(await readText(request, 2000))?.password);
  if (check !== 'ok') return refusePassword(check, 401);

  const now = Date.now();
  const token = randomHex();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').bind(
      await digest(token),
      now + SESSION_DAYS * DAY_MS
    ),
  ]);
  return reply({ ok: true }, 200, { 'Set-Cookie': sessionCookie(url, token, SESSION_DAYS * 86_400) });
}

/** `{ current, next, disconnectClaude? }`. It needs the old password too, so an unlocked device is not enough to take the account over. */
async function changePassword(request: Request, url: URL, env: Env): Promise<Response> {
  const { current, next, disconnectClaude } = parseObject(await readText(request, 4000)) ?? {};
  const check = await checkPassword(request, env, current);
  if (check !== 'ok') return refusePassword(check, 403);
  const isSaved = await savePassword(env, next, await digest(readToken(request, url) ?? ''), disconnectClaude === true);
  return isSaved ? reply({ ok: true }) : reply({ code: 'invalid_request' }, 400);
}

async function logout(request: Request, url: URL, env: Env): Promise<Response> {
  const token = readToken(request, url);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digest(token)).run();
  return reply({ ok: true }, 200, { 'Set-Cookie': sessionCookie(url, '', 0) });
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;

  // Claude comes with a token instead of the cookie
  if (url.pathname === '/mcp') return answerMcp(request, url, env);
  const oauthAnswer = await answerOAuth(request, url, env);
  if (oauthAnswer) return oauthAnswer;

  // Another site must not write with the owner's cookie
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return reply({ code: 'origin_mismatch' }, 403);
  }
  if (route === 'POST /api/login') return login(request, url, env);
  if (route === 'POST /api/logout') return logout(request, url, env);

  if (!(await isSignedIn(request, url, env))) return reply({ code: 'signed_out' }, 401);

  if (route === 'GET /api/session') {
    return reply({ revision: await env.DB.prepare('SELECT revision FROM app_meta').first<number>('revision') });
  }
  if (route === 'PUT /api/password') return changePassword(request, url, env);
  if (route === 'GET /api/state') return readState(env);
  if (route === 'PUT /api/state') return writeState(request, env);
  if (route === 'GET /api/rates') return readRates();
  if (route === 'POST /api/receipt') return readReceipt(request, env);
  if (route === 'GET /api/connector') return readConnector(url, env);
  if (route === 'PUT /api/connector' || route === 'DELETE /api/connector') return changeConnector(request, url, env);
  return reply({ code: 'not_found' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error('Request failed', error instanceof Error ? error.message : error);
      return reply({ code: 'server_error' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
