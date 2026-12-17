/* NOOR service worker (website and installed PWA only — the Android/iOS apps do not register it):
 * offline app shell and cached assets, including the bundled fonts.
 * Prayer-time API calls are NOT cached here — the app stores them itself with their date,
 * location and calculation settings, so outdated times are never served as live data. */
const BUILD = new URL(self.location.href).searchParams.get('build') || 'dev';
const SHELL = `noor-shell-${BUILD}`;
const CORE = ['./manifest.webmanifest', './favicon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];

// Hosts such as Cloudflare Pages, or Vercel with cleanUrls, redirect /index.html to /. Browsers refuse a
// redirected response as the answer to a page navigation, so the cached app shell must be a clean copy.
async function withoutRedirect(response) {
  if (!response.redirected) return response;
  const body = await response.blob();
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      let page = await fetch('./', { cache: 'reload' });
      if (!page.ok) page = await fetch('./index.html', { cache: 'reload' });
      if (!page.ok) throw new Error(`index.html: HTTP ${page.status}`);
      page = await withoutRedirect(page);
      const html = await page.clone().text();
      await cache.put('./index.html', page);
      const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await Promise.all(
        [...assets, ...CORE].map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload' });
            if (res.ok) await cache.put(url, res);
          } catch (e) {
            /* optional file */
          }
        }),
      );
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      // Fonts are bundled now; 'noor-fonts-v1' held the Google Fonts files of earlier versions.
      await Promise.all(names.filter((n) => (n.startsWith('noor-shell-') && n !== SHELL) || n === 'noor-fonts-v1').map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function pageNetworkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await Promise.race([fetch(request), timeout(4000)]);
    if (response && response.ok && !response.redirected) cache.put('./index.html', response.clone());
    return response;
  } catch (e) {
    const cached = await cache.match('./index.html');
    return cached ? withoutRedirect(cached) : Response.error();
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return hit || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.endsWith('/sw.js')) return;
    if (request.mode === 'navigate') return event.respondWith(pageNetworkFirst(request));
    if (url.pathname.includes('/assets/')) return event.respondWith(cacheFirst(request, SHELL));
    return event.respondWith(staleWhileRevalidate(request, SHELL));
  }
  // Anything else (e.g. api.aladhan.com) goes straight to the network.
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow('./');
    })(),
  );
});
