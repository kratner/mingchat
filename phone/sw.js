// FILE: phone/sw.js
// MingChat phone app service worker:
//  - push: ntfy.sh Web Push delivers each message on the topic; it's unlocked here with the key (seal.js), and
//    messages from the computer become notifications (tap opens the link if there is one, else the app) and are
//    kept in the inbox for the page.
//  - share target: Android's share sheet POSTs to ./share; the files and text are kept and the app sends them.
//  - app shell: cached so the app opens offline; attachments from ntfy (still encrypted) are cached because
//    ntfy.sh drops them after a few hours. The page unlocks them.
import { all, decode, firstLink, get, put } from './db.js';

const VERSION = 'mingchat-phone-v3';
const SHELL = ['./', './index.html', './app.js', './db.js', './seal.js', './app.css', './tokens.css', './manifest.webmanifest',
  './icons/icon-192.png', './icons/badge-96.png'];
const MEDIA = 'mingchat-media';
const MEDIA_KEEP = 300;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k !== MEDIA) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share')) {
    e.respondWith(takeShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;
  // Attachments (ntfy.sh/file/…): keep a copy, since the relay deletes them within hours.
  if (/\/file\/[^/]+$/.test(url.pathname) && url.origin !== location.origin) {
    e.respondWith(media(e.request));
    return;
  }
  if (url.origin === location.origin) {
    // App shell: network first (so updates land), the cache when offline.
    e.respondWith(
      fetch(e.request)
        .then((r) => {
          if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, r.clone()));
          return r;
        })
        .catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || caches.match('./index.html')),
    );
  }
});

async function media(req) {
  const cache = await caches.open(MEDIA);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  const r = await fetch(req.url, { mode: 'cors' }).catch(() => fetch(req));
  if (r.ok || r.type === 'opaque') {
    await cache.put(req.url, r.clone());
    const keys = await cache.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - MEDIA_KEEP))) await cache.delete(k);
  }
  return r;
}

async function takeShare(req) {
  const form = await req.formData();
  const files = form.getAll('files').filter((f) => f && f.size > 0);
  const text = [form.get('title'), form.get('text'), form.get('url')]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    // Apps often put the URL in both text and url.
    .filter((v, i, a) => a.indexOf(v) === i)
    .join('\n');
  await put(`${Date.now()}-${Math.random()}`, { text, files, at: Date.now() }, 'shares');
  return Response.redirect('./?share=1', 303);
}

// ---------- push ----------

self.addEventListener('push', (e) => {
  e.waitUntil(onPush(e.data ? safeJson(e.data) : null));
});

function safeJson(data) {
  try {
    return data.json();
  } catch {
    return null;
  }
}

// Tests call this directly (headless Chrome can't receive a real push).
self.mingchatPush = (data) => onPush(data);

async function onPush(data) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const looking = windows.some((w) => w.visibilityState === 'visible');

  if (data?.event === 'subscription_expiring') {
    await self.registration.showNotification('MingChat', {
      body: 'Open MingChat to keep getting notifications.',
      icon: './icons/icon-192.png',
      badge: './icons/badge-96.png',
      tag: 'expiring',
      data: { open: './' },
    });
    return;
  }

  const m = data?.event === 'message' ? data.message : null;
  if (!m || m.event !== 'message') {
    // Android needs something shown for every push; a deletion or the like gets a quiet one that goes away.
    if (!looking) await quiet();
    return;
  }

  const key = (await get('settings'))?.key || '';
  const msg = await decode(m, key);
  if (!msg) {
    // Plain text: refused since v0.3 (nothing MingChat sends is unencrypted).
    if (!looking) await quiet();
    return;
  }
  await put(m.id, msg, 'inbox');
  for (const w of windows) w.postMessage({ type: 'inbox' });

  if (msg.mine) {
    // Our own message coming back. The app is normally open when we send; if not (a share), stay quiet.
    if (!looking) await quiet();
    return;
  }
  if (looking) return; // the open thread shows it

  const text = msg.text;
  const att = msg.att;
  const link = msg.click || firstLink(text);
  const unread = (await all('inbox')).filter((x) => !x.mine).length;
  if (self.navigator.setAppBadge) self.navigator.setAppBadge(unread).catch(() => {});
  // An encrypted picture can't go in the notification itself (it's unlocked in the app), so it's named instead.
  const body = msg.locked
    ? "🔒 A message this phone can't unlock. Pair it again from MingChat on your computer."
    : text || (att ? `${/^image\//.test(att.mime) ? '🖼️' : '📎'} ${att.name}` : '');
  await self.registration.showNotification('MingChat', {
    body,
    icon: './icons/icon-192.png',
    badge: './icons/badge-96.png',
    image: att && !att.sealed && /^image\//.test(att.mime || '') ? att.url : undefined,
    tag: m.id,
    timestamp: m.time * 1000,
    data: { link, open: './' },
    actions: link ? [{ action: 'open-app', title: 'Open MingChat' }] : [],
  });
}

async function quiet() {
  await self.registration.showNotification('MingChat', { body: 'Sent', tag: 'quiet', silent: true, badge: './icons/badge-96.png' });
  const shown = await self.registration.getNotifications({ tag: 'quiet' });
  shown.forEach((n) => n.close());
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { link, open } = e.notification.data || {};
  // Tapping a message with a link opens the link (as the ntfy app did); the button opens MingChat instead.
  const target = e.action === 'open-app' || !link ? open : link;
  e.waitUntil((async () => {
    if (target === open) {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = windows.find((w) => new URL(w.url).pathname.startsWith(new URL('./', location.href).pathname));
      if (mine) return mine.focus();
    }
    return self.clients.openWindow(target);
  })());
});

