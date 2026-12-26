const CACHE_NAME = 'monexa-shell-v3';
const STATIC_FILES = ['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

const isHtml = (response) => (response.headers.get('Content-Type') || '').includes('text/html');

/** Fetches and stores a file. The host answers with index.html for a missing file, which must not be stored as an asset. */
async function store(cache, url) {
  const response = await fetch(url);
  if (!response.ok || isHtml(response)) throw new Error(`Cannot cache ${url}`);
  await cache.put(url, response.clone());
  return response;
}

/** The files of the build that a page or a script names: "/assets/x-<hash>.js" in the page, "./x-<hash>.js" in a script. */
const findAssets = (text) =>
  [...text.matchAll(/["'`](?:\.\/|\/?assets\/)([\w.-]+-[\w-]{8}\.\w+)["'`]/g)].map((match) => `/assets/${match[1]}`);

/** Stores what is missing of the files the page needs, also of those its scripts load later. Returns all of them. */
async function storeAssets(cache, html) {
  const assets = new Set();
  const add = async (url) => {
    if (assets.has(url)) return;
    assets.add(url);
    const response = (await cache.match(url, { ignoreVary: true })) || (await store(cache, url));
    if (url.endsWith('.js')) await Promise.all(findAssets(await response.text()).map(add));
  };
  await Promise.all(findAssets(html).map(add));
  return assets;
}

/**
 * Stores the page with every /assets/ file it can load. The page goes last: if a file fails, the old page and its files
 * stay usable together. Files of an older version are removed afterwards.
 */
async function storeShell(page) {
  if (!page.ok || page.redirected || !isHtml(page)) throw new Error('Not the app page');
  const cache = await caches.open(CACHE_NAME);
  const html = await page.clone().text();
  const assets = await storeAssets(cache, html);
  const stored = await cache.match('/', { ignoreVary: true });
  if (stored && (await stored.text()) === html) return;
  await cache.put('/', page);

  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/assets/') && !assets.has(pathname)) await cache.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(STATIC_FILES.map((url) => store(cache, url)));
      await storeShell(await fetch('/', { cache: 'no-cache' }));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith('monexa-') && name !== CACHE_NAME).map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

/** Pages: network first, so a new version shows at once; the stored page when offline. */
async function answerPage(event) {
  try {
    const response = await fetch(event.request);
    // Every path is the same page. A failure here keeps the previous version for offline use.
    event.waitUntil(storeShell(response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    const page = await caches.match('/', { cacheName: CACHE_NAME, ignoreVary: true });
    if (page) return page;
    throw error;
  }
}

/** Assets have a hash in their name and never change: cache first. */
async function answerAsset(event) {
  const cached = await caches.match(event.request, { cacheName: CACHE_NAME, ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(event.request);
  if (response.ok && !isHtml(response)) {
    const copy = response.clone();
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The page that lets Claude in comes from the Worker; it must not be stored as the app
  if (url.pathname.startsWith('/oauth/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(answerPage(event));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(answerAsset(event));
  } else if (STATIC_FILES.includes(url.pathname)) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(url.pathname, { cacheName: CACHE_NAME, ignoreVary: true });
        return cached || Response.error();
      })
    );
  }
});
