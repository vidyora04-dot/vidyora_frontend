// VIDYORA portal service worker (scope /portal/).
//
// - App shell (CSS, core JS, icons, offline page) is precached into a versioned cache.
// - /api/ requests are NEVER intercepted or cached (always straight to the network) — no stale API data.
// - Navigations: network-first; when offline → /portal/offline.
// - Static assets under /portal/assets/: cache-first (runtime-cached on first use) in production.
//   On localhost / 127.0.0.1 they are network-first (cache only as offline fallback) so code edits
//   show up immediately during development.
// - Deploying: bump VERSION. The new worker installs, the page shows a "Reload" prompt, the page posts
//   SKIP_WAITING, the worker activates, deletes old caches and claims the open tabs.
const VERSION = 'v3.6.0'; // §39 course builder + course progress (menu entries)
const CACHE = `vidyora-portal-${VERSION}`;
const OFFLINE_URL = '/portal/offline';
const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);

const SHELL = [
  OFFLINE_URL,
  '/portal/manifest.webmanifest',
  '/portal/assets/favicon.svg',
  '/portal/assets/icons/icon-192.png',
  '/portal/assets/icons/icon-512.png',
  '/portal/assets/icons/maskable-512.png',
  '/portal/assets/icons/apple-touch-icon-180.png',
  '/portal/assets/css/tokens.css',
  '/portal/assets/css/base.css',
  '/portal/assets/css/layout.css',
  '/portal/assets/css/components.css',
  '/portal/assets/js/core/api.js',
  '/portal/assets/js/core/auth.js',
  '/portal/assets/js/core/html.js',
  '/portal/assets/js/core/icons.js',
  '/portal/assets/js/core/menu.js',
  '/portal/assets/js/core/notifications.js',
  '/portal/assets/js/core/pwa.js',
  '/portal/assets/js/core/shell.js',
  '/portal/assets/js/core/ui.js',
  '/portal/assets/js/pages/auth/offline.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Add one by one so a single missing file never breaks the install.
    await Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('vidyora-portal-') && k !== CACHE).map((k) => caches.delete(k)));
    if (self.registration.navigationPreload) await self.registration.navigationPreload.disable().catch(() => {});
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const cacheable = (res) => res && res.ok && res.type === 'basic';

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (cacheable(res)) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (cacheable(res)) cache.put(request, res.clone());
  return res;
}

async function navigate(request) {
  try {
    return await fetch(request);
  } catch {
    const cache = await caches.open(CACHE);
    return (await cache.match(OFFLINE_URL)) || new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never intercept or cache API calls
  if (!url.pathname.startsWith('/portal/')) return;
  if (url.pathname === '/portal/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
    return;
  }
  if (url.pathname.startsWith('/portal/assets/') || url.pathname === '/portal/manifest.webmanifest') {
    if (url.search) return; // versioned / dynamic query URLs go straight to the network
    event.respondWith(DEV ? networkFirst(request) : cacheFirst(request));
  }
});
