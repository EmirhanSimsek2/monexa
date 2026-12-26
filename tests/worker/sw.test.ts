import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CODE = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url).href), 'utf8');
const ORIGIN = 'https://monexa.test';
const STATIC = ['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

type Files = Record<string, string>;
const page = (entry: string) => `<script type="module" src="/assets/${entry}"></script><link href="/assets/index-aaaaaaaa.css">`;

/** Two versions of the app as Vite builds it: the page names the entry only, the entry names the files of the tabs. */
const V1: Files = {
  '/': page('index-11111111.js'),
  '/assets/index-aaaaaaaa.css': 'body{}',
  '/assets/index-11111111.js': 'm.f=["assets/StatsTab-1111-_11.js","assets/shared-11111111.js"];import("./StatsTab-1111-_11.js")',
  '/assets/StatsTab-1111-_11.js': 'import{a}from"./shared-11111111.js";import"./index-11111111.js";fetch("./not-a-build-file.js")',
  '/assets/shared-11111111.js': "import('./deep-11111111.js')",
  '/assets/deep-11111111.js': 'export{}',
};
const V2: Files = {
  '/': page('index-22222222.js'),
  '/assets/index-aaaaaaaa.css': 'body{}',
  '/assets/index-22222222.js': 'import("./StatsTab-22222222.js")',
  '/assets/StatsTab-22222222.js': 'export{}',
};
const assetsOf = (files: Files) => Object.keys(files).filter((path) => path !== '/').sort();

/** `public/sw.js` with a cache in memory and a host that, like ours, answers with the page for a missing file. */
function startWorker(first: Files) {
  let files: Files | null = first; // null: offline
  const stores = new Map<string, Map<string, Response>>();
  const handlers: Record<string, (event: object) => void> = {};
  const toPath = (request: string | Request) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;

  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const rows = stores.get(name)!;
    return {
      match: async (request: string | Request) => rows.get(toPath(request))?.clone(),
      put: async (request: string | Request, response: Response) => {
        rows.set(toPath(request), new Response(await response.text(), { headers: response.headers }));
      },
      keys: async () => [...rows.keys()].map((path) => new Request(ORIGIN + path)),
      delete: async (request: string | Request) => rows.delete(toPath(request)),
    };
  };
  const caches = {
    open: async (name: string) => open(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: string | Request, { cacheName }: { cacheName: string }) => open(cacheName).match(request),
  };
  const fetch = async (request: string | Request) => {
    if (!files) throw new TypeError('Failed to fetch');
    const path = toPath(request);
    const isPage = !(path in files) && !STATIC.includes(path);
    const type = path === '/' || isPage ? 'text/html' : 'text/plain';
    return new Response(files[isPage ? '/' : path] ?? 'static', { headers: { 'Content-Type': type } });
  };
  const self = {
    location: { origin: ORIGIN },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener: (name: string, handler: (event: object) => void) => (handlers[name] = handler),
  };
  new Function('self', 'caches', 'fetch', CODE)(self, caches, fetch);

  const run = async (name: string, request?: object) => {
    const waiting: Array<Promise<unknown>> = [];
    let answer: Promise<Response> | undefined;
    handlers[name]({
      request,
      waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
      respondWith: (promise: Promise<Response>) => (answer = promise),
    });
    const response = await answer;
    await Promise.all(waiting);
    return response;
  };
  return {
    setHost: (next: Files | null) => (files = next),
    addCache: (name: string) => open(name),
    cacheNames: () => [...stores.keys()],
    storedAssets: () => [...[...stores.values()][0].keys()].filter((path) => path.startsWith('/assets/')).sort(),
    install: () => run('install'),
    activate: () => run('activate'),
    openPage: () => run('fetch', { method: 'GET', url: `${ORIGIN}/`, mode: 'navigate' }),
    load: (path: string) => run('fetch', { method: 'GET', url: ORIGIN + path, mode: 'cors' }),
  };
}

describe('service worker', () => {
  it('stores the files that scripts load later, so every tab opens offline', async () => {
    const worker = startWorker(V1);
    await worker.install();
    expect(worker.storedAssets()).toEqual(assetsOf(V1));

    worker.setHost(null);
    expect(await (await worker.openPage())!.text()).toBe(V1['/']);
    for (const path of assetsOf(V1)) expect(await (await worker.load(path))!.text()).toBe(V1[path]);
  });

  it('replaces the files of the old version when a new page is opened', async () => {
    const worker = startWorker(V1);
    await worker.install();
    worker.setHost(V2);
    await worker.openPage();
    expect(worker.storedAssets()).toEqual(assetsOf(V2));
  });

  it('removes old files also when the page has loaded the new ones first', async () => {
    const worker = startWorker(V1);
    await worker.install();
    worker.setHost(V2);
    for (const path of assetsOf(V2)) await worker.load(path);
    await worker.openPage();
    expect(worker.storedAssets()).toEqual(assetsOf(V2));
  });

  it('keeps the old version whole when a file of the new one cannot be loaded', async () => {
    const worker = startWorker(V1);
    await worker.install();
    const { '/assets/StatsTab-22222222.js': _missing, ...broken } = V2;
    worker.setHost(broken);
    await worker.openPage();
    worker.setHost(null);
    expect(await (await worker.openPage())!.text()).toBe(V1['/']);
    for (const path of assetsOf(V1)) expect((await worker.load(path))!.ok).toBe(true);
  });

  it('loads a lost file again at the next visit', async () => {
    const worker = startWorker(V1);
    const cache = worker.addCache('monexa-shell-v3');
    await worker.install();
    await cache.delete('/assets/deep-11111111.js');
    await worker.openPage();
    expect(worker.storedAssets()).toEqual(assetsOf(V1));
  });

  it('deletes the caches of older workers only', async () => {
    const worker = startWorker(V1);
    await worker.install();
    worker.addCache('monexa-shell-v2');
    worker.addCache('other');
    await worker.activate();
    expect(worker.cacheNames()).toEqual(['monexa-shell-v3', 'other']);
  });
});
