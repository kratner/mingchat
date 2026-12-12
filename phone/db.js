// FILE: phone/db.js
// IndexedDB shared by the page and the service worker (localStorage isn't reachable from a worker).
//   kv      settings and the thread (key → value)
//   inbox   messages a push delivered while the app was closed; the page merges and clears them
//   shares  what Android's share sheet handed over, until the page sends it

import { isSealed, open as unseal } from './seal.js';

const NAME = 'mingchat';
const STORES = ['kv', 'inbox', 'shares'];

let opening = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const out = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(out?.result);
    tx.onerror = () => reject(tx.error);
  });
}

export const get = (key, store = 'kv') => run(store, 'readonly', (s) => s.get(key));
export const put = (key, value, store = 'kv') => run(store, 'readwrite', (s) => s.put(value, key));
export const del = (key, store = 'kv') => run(store, 'readwrite', (s) => s.delete(key));
export const all = (store) => run(store, 'readonly', (s) => s.getAll());
/** [key, value] pairs, oldest key first. */
export async function entries(store) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store);
    const keys = tx.objectStore(store).getAllKeys();
    const values = tx.objectStore(store).getAll();
    tx.oncomplete = () => resolve(keys.result.map((k, i) => [k, values.result[i]]));
    tx.onerror = () => reject(tx.error);
  });
}
export const clear = (store) => run(store, 'readwrite', (s) => s.clear());

// ---- shared message logic (page + worker) ----


/** The desktop app tags what it sends `computer`; the `phone` command titles it "From Mac" (or "From PC"). Everything else is ours. */
export const fromComputer = (m) => (m.tags || []).includes('computer') || m.title === 'From Mac';

export function firstLink(text) {
  const w = (text || '').split(/\s+/).find((w) => /^https?:\/\//.test(w));
  return w ? w.replace(/[)>"',.]+$/, '') : null;
}

/**
 * Any ntfy message → what the thread keeps, or null. `mine` = sent from this phone's side. Encrypted messages are
 * unlocked with `key`; one that won't unlock is kept as `locked` (sent with another key). Since v0.3 plain text is
 * refused (null): everything MingChat sends is encrypted, so plain text is from something else.
 */
export async function decode(m, key) {
  if (!isSealed(m.message)) return null;
  try {
    const e = await unseal(key, m.message);
    return {
      id: m.id,
      time: m.time,
      mine: e.from === 'phone',
      text: e.text,
      click: null,
      att: m.attachment ? { name: e.name || 'file', mime: e.mime || '', url: m.attachment.url, sealed: true } : null,
    };
  } catch {
    return { id: m.id, time: m.time, mine: !fromComputer(m), text: '', click: null, att: null, locked: true };
  }
}
