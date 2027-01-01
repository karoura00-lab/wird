// وِرد service worker: the app opens without a connection, keeps the Quran text
// of the current portion on the device, and lets a session be recorded offline.
const VERSION = 'wird-v4';
const SHELL = `wird-shell-${VERSION}`;
const DATA = `wird-data-${VERSION}`;
const MEDIA = `wird-media-${VERSION}`;

const SHELL_FILES = [
  '/', '/index.html', '/styles.css', '/app.js', '/listen.js', '/manifest.webmanifest',
  '/offline.html', '/assets/amiri-quran.ttf',
  '/icons/icon-192.png', '/icons/icon-512.png',
  '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(async (url) => {
      try { await cache.add(new Request(url, { cache: 'reload' })); } catch (e) { /* one miss must not fail install */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, DATA, MEDIA]);
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone()).catch(() => {});
  return res;
}

async function networkFirst(request, cacheName, fallback) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(request);
    if (hit) return hit;
    if (fallback) {
      const shell = await caches.open(SHELL);
      const page = await shell.match(fallback);
      if (page) return page;
    }
    throw e;
  }
}

self.addEventListener('push', (event) => {
  let data = { title: 'وِرد', body: 'وِرد النهاردة مستنيك.', url: '/#/session' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (e) {}
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    tag: 'wird-reminder',
    renotify: false,
    data: { url: data.url || '/#/session' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/#/session';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.indexOf(self.location.origin) === 0) {
        try { await c.navigate(target); } catch (e) {}
        return c.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});

// The app shell itself must not go stale: a cached app.js would keep serving old
// code to an installed app. Icons, font and offline.html stay cache-first.
const ALWAYS_FRESH = new Set(['/app.js', '/listen.js', '/styles.css', '/index.html']);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // grades and sign-in go straight to the network
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    // a reciter's audio, once heard, stays available without a connection
    if (url.pathname.endsWith('.mp3') || req.destination === 'audio') {
      event.respondWith(cacheFirst(req, MEDIA).catch(() => new Response('', { status: 504 })));
    }
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(req, DATA).catch(() => new Response(
      JSON.stringify({ offline: true, error: 'مفيش نت' }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } })));
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, SHELL, '/index.html').catch(async () => {
      const shell = await caches.open(SHELL);
      return (await shell.match('/offline.html')) || new Response('offline', { status: 503 });
    }));
    return;
  }

  if (ALWAYS_FRESH.has(url.pathname)) {
    event.respondWith(networkFirst(req, SHELL).catch(async () => {
      const shell = await caches.open(SHELL);
      return (await shell.match(req)) || new Response('', { status: 504 });
    }));
    return;
  }
  // ملفات الكود بتتجاب من الشبكة الأول، عشان أي نشر جديد يبان من أول فتحة،
  // والكاش بيبقى احتياطي وقت مفيش نت بس.
  if (/\/(app\.js|styles\.css|index\.html|admin\.html|download\.html)$/.test(url.pathname)) {
    event.respondWith(networkFirst(req, SHELL).catch(() => new Response('', { status: 504 })));
    return;
  }
  event.respondWith(cacheFirst(req, SHELL).catch(() => new Response('', { status: 504 })));
});
