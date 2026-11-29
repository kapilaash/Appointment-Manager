/* Service worker: shows push notifications, opens the right page when one is tapped, and
 * keeps the app shell available on a weak or missing connection.
 *
 * Registered as /sw.js?v=<build id>. A new build id installs a new worker and clears the
 * previous build's caches. With v=dev (local development) nothing is cached.
 */
const BUILD = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHING = BUILD !== 'dev';
const ASSETS_CACHE = `assets-${BUILD}`;
const SHELL_CACHE = `shell-${BUILD}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (CACHING) {
        const shell = await caches.open(SHELL_CACHE);
        // The HTML shell lets the installed app open offline; API data is never cached here.
        await shell.addAll(['/', '/manifest.webmanifest', '/icon.svg', '/theme-init.js']).catch(() => undefined);
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([ASSETS_CACHE, SHELL_CACHE]);
      for (const name of await caches.keys()) {
        if (!keep.has(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  if (!CACHING || event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Build files are fingerprinted, so a cached copy is always correct.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSETS_CACHE);
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
      })(),
    );
    return;
  }

  // Pages: always try the network first so a new release shows at once; fall back offline.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(event.request);
          if (response.ok) {
            const shell = await caches.open(SHELL_CACHE);
            await shell.put('/', response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match('/');
          return cached || Response.error();
        }
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Thirumal Chess Academy', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Thirumal Chess Academy';
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, {
        body: data.body || '',
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        data: { link: data.link || '/' },
      });
      // Open windows refresh their bell straight away.
      for (const client of await self.clients.matchAll({ type: 'window' })) {
        client.postMessage({ type: 'push-received' });
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  const target = new URL(link, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((client) => new URL(client.url).origin === target.origin);
      if (existing) {
        await existing.focus();
        if ('navigate' in existing) await existing.navigate(target.href);
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});

// The browser rotated this device's push address. Re-subscribe here; the app registers the
// new address with the server the next time it opens (requests need the page's CSRF token).
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const options = event.oldSubscription && event.oldSubscription.options;
      if (!options || !options.applicationServerKey) return;
      await self.registration.pushManager.subscribe(options);
      for (const client of await self.clients.matchAll({ type: 'window' })) {
        client.postMessage({ type: 'push-subscription-changed' });
      }
    })(),
  );
});
