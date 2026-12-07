// FILE: phone/seal.js
// MingChat's end-to-end encryption, format "mc1". Shared by the phone page, its service worker, the `phone`
// command (cli/phone.mjs) and the tests; src-tauri/src/seal.rs is the same thing in Rust, and the two are held
// together by one test vector (seal.rs tests + phone-tests/seal.test.mjs).
//
//   key        32 random bytes, written as 43 characters of base64url (no padding). One per computer + phone pair.
//   message    ntfy's message field = "mc1:" + base64url(nonce(12) ‖ AES-256-GCM(JSON envelope)), AAD "mingchat1".
//   envelope   { v: 1, from: "computer" | "phone", text, name?, mime? }  (name + mime when a file comes with it)
//   file       the uploaded attachment = nonce(12) ‖ AES-256-GCM(file bytes), AAD "mingchat1-file", named mc1.bin.
//
// The relay sees only the topic, the time, the sizes and the `computer` / `phone` tag.

export const PREFIX = 'mc1:';
export const FILE_NAME = 'mc1.bin';
const enc = new TextEncoder();
const AAD_MSG = enc.encode('mingchat1');
const AAD_FILE = enc.encode('mingchat1-file');

export function toB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url');
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export const newKey = () => toB64url(crypto.getRandomValues(new Uint8Array(32)));

/** Why a key can't be used, or null. */
export function keyProblem(k) {
  if (!k) return 'No key yet: open the pairing link from MingChat on your computer.';
  try {
    if (k.length === 43 && fromB64url(k).length === 32) return null;
  } catch {}
  return "That isn't a MingChat key: copy the pairing link again.";
}

const keys = new Map();
function cryptoKey(k) {
  if (!keys.has(k)) keys.set(k, crypto.subtle.importKey('raw', fromB64url(k), 'AES-GCM', false, ['encrypt', 'decrypt']));
  return keys.get(k);
}

async function sealWith(k, bytes, aad, nonce = crypto.getRandomValues(new Uint8Array(12))) {
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, await cryptoKey(k), bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(nonce);
  out.set(ct, 12);
  return out;
}

async function openWith(k, data, aad) {
  data = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (data.length < 28) throw new Error('too short');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12), additionalData: aad }, await cryptoKey(k), data.subarray(12));
  return new Uint8Array(pt);
}

export const isSealed = (s) => typeof s === 'string' && s.startsWith(PREFIX);

/** An envelope → the text for ntfy's message field. `nonce` is for the test vector only. */
export async function seal(k, envelope, nonce) {
  return PREFIX + toB64url(await sealWith(k, enc.encode(JSON.stringify(envelope)), AAD_MSG, nonce));
}

/** ntfy's message field → the envelope. Throws if the key is wrong or the message was changed. */
export async function open(k, text) {
  if (!isSealed(text)) throw new Error('not an mc1 message');
  const e = JSON.parse(new TextDecoder().decode(await openWith(k, fromB64url(text.slice(PREFIX.length)), AAD_MSG)));
  if (e?.v !== 1 || typeof e.text !== 'string' || (e.from !== 'computer' && e.from !== 'phone')) throw new Error('odd envelope');
  return e;
}

export const sealFile = (k, bytes) => sealWith(k, bytes, AAD_FILE);
export const openFile = (k, data) => openWith(k, data, AAD_FILE);

/**
 * A short code worked out from the key: every device holding the same key shows the same eight digits. Compare the
 * phone's with the computer's to see that they're paired (src/App.tsx makes the same code). SHA-256 of
 * "mingchat-safety1" + the key's 32 bytes; the first 4 bytes as a number, mod 10^8, shown as "1234 5678".
 */
export async function safetyCode(k) {
  const tag = enc.encode('mingchat-safety1');
  const raw = fromB64url(k);
  const buf = new Uint8Array(tag.length + raw.length);
  buf.set(tag);
  buf.set(raw, tag.length);
  const d = new DataView(await crypto.subtle.digest('SHA-256', buf));
  const n = String(d.getUint32(0) % 100000000).padStart(8, '0');
  return n.slice(0, 4) + ' ' + n.slice(4);
}

// For the cross-language test vector.
export const _sealRaw = (k, bytes, nonce) => sealWith(k, bytes, AAD_MSG, nonce);
