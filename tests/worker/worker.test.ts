import { createHash, pbkdf2Sync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSnapshot } from '../../src/data/seedData';
import type { AppDataSnapshot, Transaction } from '../../src/types/finance';
import { computeAccountsSummary } from '../../src/utils/accounting';
import { CLOUD_TABLES, readSnapshot, toSettingsRow, type CloudState } from '../../src/utils/cloudRows';
import { SYNC_TABLES } from '../../src/utils/sync';
import { readText, type Env } from '../../worker/http';
import worker from '../../worker/index';
import { createFakeD1 } from './fakeD1';

const ORIGIN = 'https://monexa.test';
const PASSWORD = 'correct horse';
const NEW_PASSWORD = 'another long one';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

let env: Env;

interface Options {
  cookie?: string;
  token?: string;
  origin?: string | null;
  ip?: string;
}

function send(method: string, path: string, body?: unknown, { cookie, token, origin = ORIGIN, ip }: Options = {}) {
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (origin) headers.set('Origin', origin);
  if (ip) headers.set('CF-Connecting-IP', ip);
  const isForm = body instanceof URLSearchParams;
  const request = new Request(ORIGIN + path, {
    method,
    headers,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  type Handler = (request: Request, env: Env) => Promise<Response>;
  return (worker.fetch as unknown as Handler)(request, env);
}

const read = async <T = Record<string, unknown>>(response: Response) => (await response.json()) as T;

/** As `scripts/set-password.mjs` does it. */
async function setPassword(password: string) {
  const hash = pbkdf2Sync(password, 'salt', 10_000, 32, 'sha256').toString('hex');
  await env.DB.prepare('INSERT INTO owner_password (id, salt, hash, iterations) VALUES (1, ?, ?, 10000)').bind('salt', hash).run();
}

async function signIn(password = PASSWORD, options: Options = {}): Promise<string> {
  const response = await send('POST', '/api/login', { password }, options);
  expect(response.status).toBe(200);
  return response.headers.get('Set-Cookie')!.split(';')[0];
}

/** Goes through the sign-in of Claude's connector and returns its access token. */
async function connectClaude(): Promise<string> {
  const verifier = 'v'.repeat(50);
  const form = new URLSearchParams({
    client_id: 'claude',
    redirect_uri: CALLBACK,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    password: PASSWORD,
    decision: 'allow',
  });
  const consent = await send('POST', '/oauth/authorize', form);
  expect(consent.status).toBe(302);
  const code = new URL(consent.headers.get('Location')!).searchParams.get('code')!;
  const tokenForm = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
  });
  const answer = await send('POST', '/oauth/token', tokenForm, { origin: null });
  expect(answer.status).toBe(200);
  // A code works once
  expect((await send('POST', '/oauth/token', tokenForm, { origin: null })).status).toBe(400);
  return (await read<{ access_token: string }>(answer)).access_token;
}

async function callTool(token: string, name: string, args: object = {}) {
  const response = await send(
    'POST',
    '/mcp',
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { token, origin: null }
  );
  expect(response.status).toBe(200);
  const { result } = await read<{ result: { isError: boolean; content: [{ text: string }] } }>(response);
  return { isError: result.isError, text: result.content[0].text };
}

const setLevel = (cookie: string, level: string) => send('PUT', '/api/connector', { level }, { cookie });

const toPush = (data: AppDataSnapshot, baseRevision: number) => ({
  baseRevision,
  settings: toSettingsRow(data.settings),
  upserts: Object.fromEntries(
    SYNC_TABLES.map((table) => {
      const { name, toRow } = CLOUD_TABLES[table];
      return [name, (data[table] as never[]).map(toRow)];
    })
  ),
  deletes: {},
});

async function readCloud(cookie: string) {
  const state = await read<CloudState>(await send('GET', '/api/state', undefined, { cookie }));
  return { revision: state.revision, data: readSnapshot(state) };
}

const defaults = createDefaultSnapshot();
const cash = defaults.accounts[0];
const data: AppDataSnapshot = {
  ...defaults,
  settings: { ...defaults.settings, mainCurrency: 'TRY', subCurrencies: [{ code: 'USD', symbol: '$', rateToMain: 35.5 }] },
  accounts: [cash, { ...cash, id: 'usd', name: 'Dollar', currency: 'USD', sortOrder: 1 }],
};
const transfer: Transaction = {
  id: 'transfer',
  type: 'transfer',
  date: '2026-12-01T12:00:00.000Z',
  amount: 35_500,
  currency: 'TRY',
  exchangeRate: 1,
  mainAmount: 35_500,
  feeAmount: 0,
  accountId: cash.id,
  toAccountId: 'usd',
  note: 'Savings',
  isImportant: false,
  description: '',
  tags: ['Trip'],
  createdAt: '2026-12-01T12:00:00.000Z',
};

beforeEach(() => {
  env = { DB: createFakeD1(), AI: undefined as never };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('sign-in', () => {
  it('says so while there is no password', async () => {
    const response = await send('POST', '/api/login', { password: PASSWORD });
    expect([response.status, await read(response)]).toEqual([503, { code: 'password_not_set' }]);
  });

  it('gives a cookie for the right password only', async () => {
    await setPassword(PASSWORD);
    expect((await send('POST', '/api/login', { password: 'wrong password' })).status).toBe(401);
    expect((await send('GET', '/api/state')).status).toBe(401);
    expect((await send('GET', '/api/state', undefined, { cookie: `monexa_session=${'0'.repeat(64)}` })).status).toBe(401);
    const response = await send('POST', '/api/login', { password: PASSWORD });
    expect(response.headers.get('Set-Cookie')).toMatch(/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
    const cookie = response.headers.get('Set-Cookie')!.split(';')[0];
    expect((await send('GET', '/api/state', undefined, { cookie })).status).toBe(200);
  });

  it('refuses writes from another site, also with the cookie', async () => {
    await setPassword(PASSWORD);
    const cookie = await signIn();
    for (const origin of [null, 'https://evil.test']) {
      expect((await send('PUT', '/api/state', toPush(data, 0), { cookie, origin })).status).toBe(403);
      expect((await send('POST', '/api/login', { password: PASSWORD }, { origin })).status).toBe(403);
    }
  });

  it('stops after ten tries from one network, and lets another one in', async () => {
    await setPassword(PASSWORD);
    for (let i = 0; i < 10; i++) {
      expect((await send('POST', '/api/login', { password: 'wrong password' }, { ip: '192.0.2.1' })).status).toBe(401);
    }
    const response = await send('POST', '/api/login', { password: PASSWORD }, { ip: '192.0.2.1' });
    expect([response.status, response.headers.get('Retry-After')]).toEqual([429, '900']);
    await signIn(PASSWORD, { ip: '198.51.100.1' });
  });

  it('ends the session at sign-out', async () => {
    await setPassword(PASSWORD);
    const cookie = await signIn();
    await send('POST', '/api/logout', undefined, { cookie });
    expect((await send('GET', '/api/session', undefined, { cookie })).status).toBe(401);
  });
});

describe('a new password', () => {
  const change = (cookie: string, body: object) => send('PUT', '/api/password', body, { cookie });

  it.each([
    [undefined, true],
    [false, true],
    [true, false],
  ])('with disconnectClaude: %s keeps Claude: %s', async (disconnectClaude, keepsClaude) => {
    await setPassword(PASSWORD);
    const [cookie, other] = [await signIn(), await signIn()];
    const token = await connectClaude();
    expect((await change(cookie, { current: PASSWORD, next: NEW_PASSWORD, disconnectClaude })).status).toBe(200);

    expect((await send('GET', '/api/session', undefined, { cookie })).status).toBe(200);
    expect((await send('GET', '/api/session', undefined, { cookie: other })).status).toBe(401);
    expect(await isConnected(token)).toBe(keepsClaude);
    expect((await send('POST', '/api/login', { password: PASSWORD })).status).toBe(401);
    await signIn(NEW_PASSWORD);
  });

  const isConnected = async (token: string) =>
    (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { token, origin: null })).status === 200;

  it('needs the old one and a long enough new one', async () => {
    await setPassword(PASSWORD);
    const cookie = await signIn();
    const token = await connectClaude();
    expect((await change(cookie, { current: 'wrong password', next: NEW_PASSWORD, disconnectClaude: true })).status).toBe(403);
    expect((await change(cookie, { current: PASSWORD, next: 'short', disconnectClaude: true })).status).toBe(400);
    expect(await isConnected(token)).toBe(true);
    await signIn();
  });
});

describe('saving', () => {
  let cookie: string;
  beforeEach(async () => {
    await setPassword(PASSWORD);
    cookie = await signIn();
  });
  const push = (body: unknown) => send('PUT', '/api/state', body, { cookie });

  it('gives back what was sent, with the account amounts', async () => {
    const full = { ...data, transactions: [{ ...transfer, accountAmount: null, toAmount: 1000.55 }] };
    expect(await read(await push(toPush(full, 0)))).toEqual({ revision: 1 });
    const cloud = await readCloud(cookie);
    expect(cloud.revision).toBe(1);
    expect(cloud.data?.transactions).toMatchObject([{ id: 'transfer', accountAmount: null, toAmount: 1000.55, tags: ['Trip'] }]);
    expect(cloud.data?.accounts.map((a) => a.name)).toEqual(data.accounts.map((a) => a.name));
  });

  it('takes the rows of an older app, which has no account amounts', async () => {
    const body = toPush({ ...data, transactions: [transfer] }, 0);
    for (const row of body.upserts.transactions as Array<Record<string, unknown>>) {
      delete row.account_amount;
      delete row.to_amount;
    }
    expect((await push(body)).status).toBe(200);
    expect((await readCloud(cookie)).data?.transactions).toMatchObject([{ accountAmount: null, toAmount: null }]);
  });

  it('keeps goals, and takes the account out of one when an older app deletes it', async () => {
    const goal = { id: 'trip', name: 'Trip', targetAmount: 900.5, savedAmount: 0, targetDate: '2027-06-01', accountId: 'usd', sortOrder: 0 };
    await push(toPush({ ...data, goals: [goal] }, 0));
    expect((await readCloud(cookie)).data?.goals).toEqual([goal]);
    await push({ baseRevision: 1, settings: null, upserts: {}, deletes: { accounts: ['usd'] } });
    expect((await readCloud(cookie)).data?.goals).toEqual([{ ...goal, accountId: null }]);
  });

  it('keeps whether the rates are automatic', async () => {
    const settings = { ...data.settings, autoRates: false, ratesDate: '2026-12-25' };
    await push(toPush({ ...data, settings }, 0));
    expect((await readCloud(cookie)).data?.settings).toEqual(settings);
  });

  it('keeps settings that an older app does not know', async () => {
    const settings = { ...data.settings, autoRates: false, ratesDate: '2026-12-25' };
    await push(toPush({ ...data, settings }, 0));
    const { auto_rates: _auto, rates_date: _date, ...oldRow } = toSettingsRow({
      ...settings,
      theme: 'light',
    }) as Record<string, unknown>;
    await push({ ...toPush(data, 1), settings: oldRow });
    expect((await readCloud(cookie)).data?.settings).toEqual({ ...settings, theme: 'light' });
  });

  it('refuses a change that is based on an old revision, and writes none of it', async () => {
    await push(toPush(data, 0));
    const response = await push(toPush({ ...data, transactions: [transfer] }, 0));
    expect([response.status, await read(response)]).toEqual([409, { code: 'stale_revision' }]);
    const cloud = await readCloud(cookie);
    expect([cloud.revision, cloud.data?.transactions]).toEqual([1, []]);
  });

  it('writes all rows or none', async () => {
    const lost = { ...transfer, id: 'lost', accountId: 'gone' };
    const response = await push(toPush({ ...data, transactions: [transfer, lost] }, 0));
    expect([response.status, await read(response)]).toEqual([422, { code: 'row_refused' }]);
    expect(await readCloud(cookie)).toEqual({ revision: 0, data: null });
  });

  it.each([
    ['no revision', { upserts: {} }],
    ['an unknown table', { baseRevision: 0, upserts: { sessions: [{}] } }],
    ['no object', []],
  ])('refuses a body with %s', async (_case, body) => {
    expect((await push(body)).status).toBe(400);
  });
});

describe('exchange rates', () => {
  const answerWith = (answer: () => Promise<Response>) => vi.spyOn(globalThis, 'fetch').mockImplementation(answer);
  const get = async () => {
    await setPassword(PASSWORD);
    return send('GET', '/api/rates', undefined, { cookie: await signIn() });
  };
  afterEach(() => vi.restoreAllMocks());

  it('are given per dollar, with the gram of gold', async () => {
    const fetched = answerWith(async () =>
      Response.json([{ quote: 'TRY', rate: 50 }, { quote: 'XAU', rate: 0.0002 }, { quote: 'bad', rate: 1 }, { quote: 'EUR', rate: 'x' }, null])
    );
    const { rates } = await read<{ rates: Record<string, number> }>(await get());
    expect(rates).toEqual({ USD: 1, TRY: 50, XAU: 0.0002, GAU: expect.closeTo(0.0062207, 6) });
    expect(fetched.mock.calls[0][0]).toBe('https://api.frankfurter.dev/v2/rates?base=USD');
  });

  it.each([
    ['is down', async () => new Response('no', { status: 500 })],
    ['cannot be reached', () => Promise.reject(new Error('offline'))],
    ['answers something else', async () => Response.json({ ok: true })],
  ])('are unavailable when the service %s', async (_case, answer) => {
    answerWith(answer);
    const response = await get();
    expect([response.status, await read(response)]).toEqual([502, { code: 'rates_unavailable' }]);
  });

  it('need the session', async () => {
    const fetched = answerWith(async () => Response.json([]));
    expect((await send('GET', '/api/rates')).status).toBe(401);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("Claude's access", () => {
  let cookie: string;
  let token: string;
  beforeEach(async () => {
    await setPassword(PASSWORD);
    cookie = await signIn();
    await send('PUT', '/api/state', toPush({ ...data, transactions: [transfer] }, 0), { cookie });
    token = await connectClaude();
  });

  it('needs a token; the cookie of the app is not enough', async () => {
    const body = { jsonrpc: '2.0', id: 1, method: 'ping' };
    expect((await send('POST', '/mcp', body, { cookie })).status).toBe(401);
    expect((await send('POST', '/mcp', body, { token: 'f'.repeat(64) })).status).toBe(401);
    expect((await send('GET', '/api/state', undefined, { token })).status).toBe(401);
  });

  it.each([
    ['off', [true, true, true]],
    ['read', [false, true, true]],
    ['write', [false, false, true]],
    ['full', [false, false, false]],
  ])('at level "%s" refuses reading, writing, deleting: %s', async (level, refused) => {
    expect((await setLevel(cookie, level)).status).toBe(200);
    const answers = [
      await callTool(token, 'get_overview'),
      await callTool(token, 'save_tag', { name: 'New' }),
      await callTool(token, 'delete_transactions', { ids: ['transfer'] }),
    ];
    expect(answers.map((a) => a.isError)).toEqual(refused);
    const cloud = await readCloud(cookie);
    expect(cloud.data?.tags).toHaveLength(refused[1] ? 0 : 1);
    expect(cloud.data?.transactions).toHaveLength(refused[2] ? 1 : 0);
  });

  it('does not take an unknown level', async () => {
    expect((await setLevel(cookie, 'owner')).status).toBe(400);
  });

  it('keeps old balances when Claude changes a rate', async () => {
    const answer = await callTool(token, 'update_settings', { rates: [{ code: 'USD', rate_to_main: 45 }] });
    expect(answer).toMatchObject({ isError: false });
    const cloud = (await readCloud(cookie)).data!;
    expect(cloud.settings.subCurrencies[0].rateToMain).toBe(45);
    expect(cloud.transactions[0].toAmount).toBe(1000);
    const { byAccountId } = computeAccountsSummary(cloud.accountGroups, cloud.accounts, cloud.transactions, cloud.settings);
    expect(byAccountId.usd.balance).toBe(1000);
  });

  it('saves what a transfer brought to an account in another currency', async () => {
    const entry = { type: 'transfer', date: '2026-12-02', amount: 3550, account: cash.name, to_account: 'Dollar' };
    for (const args of [entry, { ...entry, to_amount: 98.7 }]) {
      expect(await callTool(token, 'add_transactions', { transactions: [args] })).toMatchObject({ isError: false });
    }
    const added = (await readCloud(cookie)).data!.transactions.filter((tx) => tx.id !== 'transfer');
    expect(added.map((tx) => tx.toAmount).sort()).toEqual([100, 98.7].sort());
  });

  it('counts the fee of a transfer as an expense', async () => {
    const entry = { type: 'transfer', date: '2026-12-02', amount: 100, fee: 7.5, account: cash.name, to_account: 'Dollar' };
    await callTool(token, 'add_transactions', { transactions: [entry] });
    const { text } = await callTool(token, 'get_stats', { from: '2026-12-01', to: '2026-12-31', group_by: 'category' });
    expect(text).toContain('Transfer fees');
    expect(text).toContain('7.5');
  });

  it('sets budgets for main categories only, by month', async () => {
    const sub = data.categories.find((c) => c.parentId)!;
    const main = data.categories.find((c) => c.id === sub.parentId)!;
    expect((await callTool(token, 'save_budget', { category: sub.id, amount: 100 })).isError).toBe(true);
    expect((await callTool(token, 'save_budget', { category: main.id, amount: 100, period: 'weekly' })).isError).toBe(true);
    expect((await callTool(token, 'save_budget', { category: main.id, amount: 100 })).isError).toBe(false);
    expect((await readCloud(cookie)).data?.budgets).toMatchObject([{ categoryId: main.id, period: 'monthly', amount: 100 }]);
  });
});

describe('readText', () => {
  /** Sends chunks without a length, and counts how many were asked for. */
  function streamed(chunks: number, size: number) {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent++ < chunks) controller.enqueue(new Uint8Array(size).fill(97));
          else controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const init = { method: 'POST', body, duplex: 'half' } as RequestInit;
    return { request: new Request(ORIGIN, init), getSent: () => sent };
  }

  it('stops reading at the limit when no length was sent', async () => {
    const { request, getSent } = streamed(1000, 100);
    expect(await readText(request, 250)).toBeNull();
    expect(getSent()).toBeLessThan(10);
  });

  it('reads a body up to the limit, and signs that are split between chunks', async () => {
    expect(await readText(streamed(2, 100).request, 200)).toHaveLength(200);
    const bytes = new TextEncoder().encode('şğ');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const init = { method: 'POST', body, duplex: 'half' } as RequestInit;
    expect(await readText(new Request(ORIGIN, init), 10)).toBe('şğ');
    expect(await readText(new Request(ORIGIN, { method: 'POST' }), 10)).toBe('');
  });
});
