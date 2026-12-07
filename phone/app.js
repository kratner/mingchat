// FILE: phone/app.js
// MingChat for the phone: the same ntfy topic the computer's MingChat uses. Messages from the computer are on the
// left, this phone's on the right. History: what this phone has seen (kept here, up to 500 messages), plus
// whatever ntfy.sh still holds (about 12 hours) when the app opens. Since v0.2 every message is end-to-end encrypted
// with the key from the pairing link (seal.js); since v0.3 plain-text ones are refused. Ones already kept from
// before still show, marked "not encrypted".
import { all, clear, decode, del, entries, get, put } from './db.js';
import { FILE_NAME, keyProblem, openFile, safetyCode, seal, sealFile } from './seal.js';

const KEEP = 500;
const DEFAULT_SERVER = 'https://ntfy.sh';
const $ = (sel) => document.querySelector(sel);

const state = {
  server: DEFAULT_SERVER,
  topic: '',
  key: '',
  msgs: [],
  live: null, // EventSource while the app is in view
  pushOn: false,
};

// ---------- topic rules (same as the desktop app's topic_problem) ----------

function topicProblem(t) {
  if (!/^[A-Za-z0-9_-]*$/.test(t)) return 'Only letters, digits, - and _.';
  if (t.length < 16) return 'Too short: the desktop app makes 25-character topics. Copy yours from there.';
  if (new Set(t.toLowerCase()).size < 8) return 'Too easy to guess.';
  return null;
}

// ---------- storage ----------

async function load() {
  const s = (await get('settings')) || {};
  state.server = s.server || DEFAULT_SERVER;
  state.topic = s.topic || '';
  state.key = s.key || '';
  state.msgs = (await get('msgs')) || [];
}

const saveSettings = () => put('settings', { server: state.server, topic: state.topic, key: state.key });
const decodeAll = async (list) =>
  (await Promise.all(list.filter((m) => m.event === 'message').map((m) => decode(m, state.key)))).filter(Boolean);
const topicUrl = () => `${state.server.replace(/\/+$/, '')}/${state.topic}`;

async function saveMsgs() {
  state.msgs.sort((a, b) => a.time - b.time);
  if (state.msgs.length > KEEP) state.msgs = state.msgs.slice(-KEEP);
  await put('msgs', state.msgs);
}

/** Adds messages not seen yet; returns how many were new. */
async function merge(list) {
  const known = new Set(state.msgs.map((m) => m.id));
  let added = 0;
  for (const m of list) {
    if (known.has(m.id)) continue;
    state.msgs.push(m);
    known.add(m.id);
    added++;
  }
  if (added) {
    await saveMsgs(); // sorts by time
  }
  return added;
}

/** Messages the service worker kept from pushes while the app was closed. */
async function drainInbox() {
  const got = await all('inbox');
  await clear('inbox');
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  if (await merge(got)) render();
}

// ---------- relay ----------

const sinceParam = () => (state.msgs.length ? String(state.msgs.at(-1).time) : 'all');

async function catchUp() {
  // poll=1 returns what ntfy still has and closes. Asked by time (the newest message we hold), not by id: an id
  // ntfy no longer has is refused. The same second can come back twice; merge drops what we already hold.
  const since = sinceParam();
  try {
    const r = await fetch(`${topicUrl()}/json?poll=1&since=${encodeURIComponent(since)}`);
    if (!r.ok) throw new Error(`${r.status}`);
    const lines = (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    if (await merge(await decodeAll(lines))) render();
    setOnline(true);
  } catch {
    setOnline(false);
  }
}

function connect() {
  disconnect();
  if (!state.topic) return;
  const es = new EventSource(`${topicUrl()}/sse?since=${sinceParam()}`);
  es.onopen = () => setOnline(true);
  es.onerror = () => setOnline(false); // EventSource reconnects by itself
  es.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.event === 'message' && (await merge(await decodeAll([m])))) render();
  };
  state.live = es;
}

function disconnect() {
  state.live?.close();
  state.live = null;
}

function setOnline(on) {
  const dot = $('#dot');
  dot.className = `dot ${on ? 'on' : 'off'}`;
  dot.title = on ? 'Connected' : 'Offline: reconnecting';
}

const safeName = (n) => (n || 'file').replace(/[^A-Za-z0-9._-]/g, '_') || 'file';
// ntfy keeps a message up to 4096 bytes and turns a longer one into a file; longer sealed text goes as message.txt.
const MAX_SEALED = 4000;
const MAX_CAPTION = 1000;

/** Posts to the relay; returns ntfy's JSON for the new message. */
async function publish(init) {
  const r = await fetch(topicUrl(), { ...init, headers: { Tags: 'phone', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`The relay said ${r.status}: ${(await r.text()).trim()}`);
  return r.json();
}

async function sendText(text) {
  text = text.trim();
  if (!text) return;
  const body = await seal(state.key, { v: 1, from: 'phone', text });
  if (body.length > MAX_SEALED) {
    const file = new File([text], 'message.txt', { type: 'text/plain' });
    return sendFile(file, 'Long message, in the file');
  }
  // No Click header: the link is inside the encrypted message.
  const m = await publish({ method: 'POST', body });
  await merge([{ id: m.id, time: m.time, mine: true, text, click: null, att: null }]);
  render();
}

async function sendFile(file, caption) {
  const name = safeName(file.name);
  const text = [...(caption || '').trim()].slice(0, MAX_CAPTION).join('');
  const mime = file.type || '';
  const envelope = { v: 1, from: 'phone', text, name, ...(mime ? { mime } : {}) };
  const body = await sealFile(state.key, new Uint8Array(await file.arrayBuffer()));
  const m = await publish({ method: 'PUT', body, headers: { Filename: FILE_NAME, Message: await seal(state.key, envelope) } });
  // Our own copy shows from the file we have, not a round trip to the relay.
  unlocked.set(m.id, Promise.resolve(URL.createObjectURL(file)));
  await merge([{ id: m.id, time: m.time, mine: true, text, click: null, att: { name, mime, url: m.attachment?.url, sealed: true } }]);
  render();
}

// ---------- attachments: the relay holds them encrypted; unlock on demand ----------

const unlocked = new Map(); // message id → Promise of an object URL

function unlockedUrl(m) {
  if (!m.att.sealed) return Promise.resolve(m.att.url);
  if (!unlocked.has(m.id)) {
    const p = (async () => {
      const r = await fetch(m.att.url); // through the service worker, which keeps a copy
      if (!r.ok) throw new Error(`${r.status}`);
      const bytes = await openFile(state.key, new Uint8Array(await r.arrayBuffer()));
      return URL.createObjectURL(new Blob([bytes], { type: m.att.mime || 'application/octet-stream' }));
    })();
    p.catch(() => setTimeout(() => unlocked.delete(m.id), 30000)); // try again later
    unlocked.set(m.id, p);
  }
  return unlocked.get(m.id);
}

async function openAttachment(m) {
  try {
    const url = await unlockedUrl(m);
    const a = document.createElement('a');
    a.href = url;
    if (m.att.sealed && !/^image\//.test(m.att.mime)) a.download = m.att.name;
    else a.target = '_blank';
    a.click();
  } catch {
    showError(`${m.att.name} is no longer on the relay (it keeps files a few hours).`);
  }
}

// ---------- notifications (ntfy.sh Web Push) ----------

const b64urlToBytes = (s) => {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

async function serverKey() {
  // /v1/config is the JSON form of the web app's config.js, and the one browsers on other sites may read.
  const r = await fetch(`${state.server.replace(/\/+$/, '')}/v1/config`);
  const key = r.ok ? (await r.json()).web_push_public_key : null;
  if (!key) throw new Error("This relay doesn't offer notifications to web apps.");
  return key;
}

/** Tell the relay where to push for our topic. Done on every open: ntfy drops subscriptions it hasn't heard from. */
async function registerPush(ask) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !state.topic) return false;
  if (Notification.permission !== 'granted') {
    if (!ask) return false;
    if ((await Notification.requestPermission()) !== 'granted') return false;
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(await serverKey()) });
  const { endpoint, keys } = sub.toJSON();
  const r = await fetch(`${state.server.replace(/\/+$/, '')}/v1/webpush`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint, auth: keys.auth, p256dh: keys.p256dh, topics: [state.topic] }),
  });
  if (!r.ok) throw new Error(`Couldn't turn on notifications (${r.status}).`);
  return true;
}

async function unregisterPush() {
  const reg = await navigator.serviceWorker?.ready;
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await fetch(`${state.server.replace(/\/+$/, '')}/v1/webpush`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

async function refreshPush(ask = false) {
  try {
    state.pushOn = await registerPush(ask);
  } catch (e) {
    state.pushOn = false;
    if (ask) showError(e.message);
  }
  $('#notify').hidden = state.pushOn || !('PushManager' in window);
}

// ---------- shares from Android's share sheet ----------

async function sendShares() {
  if (!state.topic) return;
  for (const [key, s] of await entries('shares')) {
    try {
      if (s.files?.length) {
        for (const [j, f] of s.files.entries()) await sendFile(f, j === 0 ? s.text : '');
      } else if (s.text) {
        await sendText(s.text);
      }
      await del(key, 'shares');
      toast('Sent to your computer');
    } catch (e) {
      showError(`Couldn't send what you shared: ${e.message}`);
      return;
    }
  }
}

// ---------- view ----------

function linkified(text) {
  const frag = document.createDocumentFragment();
  for (const part of text.split(/(https?:\/\/[^\s]+)/)) {
    if (/^https?:\/\//.test(part)) {
      const url = part.replace(/[)>"',.]+$/, '');
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = url;
      frag.append(a, part.slice(url.length));
    } else frag.append(part);
  }
  return frag;
}

function when(t) {
  const d = new Date(t * 1000);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function render() {
  const list = $('#thread');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  list.replaceChildren();
  if (!state.msgs.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Nothing yet. Send a message, or share a screenshot to MingChat, and it goes to your computer.';
    list.append(p);
  }
  for (const m of state.msgs) {
    const row = document.createElement('div');
    row.className = `msg ${m.mine ? 'out' : 'in'}`;
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    if (m.att) {
      const fileLink = () => {
        const a = document.createElement('a');
        a.href = '#';
        a.textContent = `📎 ${m.att.name}`;
        a.onclick = (e) => {
          e.preventDefault();
          openAttachment(m);
        };
        return a;
      };
      if (/^image\//.test(m.att.mime) || /\.(png|jpe?g|gif|webp|heic)$/i.test(m.att.name)) {
        const img = document.createElement('img');
        img.alt = m.att.name;
        img.onclick = () => openAttachment(m);
        unlockedUrl(m).then((u) => (img.src = u), () => img.replaceWith(fileLink()));
        bubble.append(img);
      } else bubble.append(fileLink());
    }
    if (m.locked) {
      const t = document.createElement('div');
      t.className = 'text locked';
      t.textContent = "🔒 Can't unlock this message: it was sent with a different key. Pair this phone again from MingChat on your computer.";
      bubble.append(t);
    }
    if (m.text) {
      const t = document.createElement('div');
      t.className = 'text';
      t.append(linkified(m.text));
      bubble.append(t);
    }
    const w = document.createElement('div');
    w.className = 'when';
    w.textContent = when(m.time);
    if (m.plain) {
      const p = document.createElement('span');
      p.className = 'plain';
      p.title = 'Sent before encryption, or by an app without the key: the relay could read it';
      p.textContent = ' · not encrypted';
      w.append(p);
    }
    row.append(bubble, w);
    list.append(row);
  }
  if (atBottom || list.dataset.first !== 'done') {
    list.scrollTop = list.scrollHeight;
    list.dataset.first = 'done';
  }
}

function showError(text) {
  const e = $('#error');
  e.textContent = text;
  e.hidden = !text;
}

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2500);
}

function showScreen(name) {
  for (const s of ['setup', 'chat', 'settings']) $(`#${s}`).hidden = s !== name;
}

// ---------- setup + settings ----------

function wireTopicForm(form, onSaved) {
  const topic = form.querySelector('[name=topic]');
  const key = form.querySelector('[name=key]');
  const server = form.querySelector('[name=server]');
  const hint = form.querySelector('.warn');
  const save = form.querySelector('[type=submit]');
  const check = () => {
    const tp = topicProblem(topic.value.trim());
    const kp = keyProblem(key.value.trim());
    hint.textContent = (topic.value.trim() && tp) || (key.value.trim() && kp) || '';
    hint.hidden = !hint.textContent;
    save.disabled = !!(tp || kp);
  };
  topic.addEventListener('input', check);
  key.addEventListener('input', check);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nextServer = (server.value.trim() || DEFAULT_SERVER).replace(/\/+$/, '');
    if (!/^https?:\/\//.test(nextServer)) return showError('The server must start with https://');
    const nextTopic = topic.value.trim();
    const changed = nextTopic !== state.topic || nextServer !== state.server;
    if (changed && state.topic) await unregisterPush();
    state.server = nextServer;
    state.topic = nextTopic;
    state.key = key.value.trim();
    if (changed) {
      state.msgs = [];
      await saveMsgs();
    }
    await saveSettings();
    showError('');
    onSaved();
  });
  return (fill = {}) => {
    topic.value = fill.topic ?? state.topic;
    key.value = fill.key ?? state.key;
    server.value = fill.server ?? state.server;
    check();
  };
}

/** The lock line under the header and in Settings: the safety code to compare with the computer's. */
async function showSafety() {
  const code = keyProblem(state.key) ? '' : await safetyCode(state.key);
  for (const el of document.querySelectorAll('.code')) el.textContent = code;
  $('#e2e').hidden = !code;
  $('#settings .safety').hidden = !code;
}

async function startChat() {
  showScreen('chat');
  await showSafety();
  render();
  await drainInbox();
  await catchUp();
  connect();
  await refreshPush(false);
  await sendShares();
}

async function main() {
  await load();

  // The pairing link from the computer: …/app/#t=<topic>&k=<key>[&s=<server>]. Read it, then take it out of the
  // address (the part after # never reaches a server, but it shouldn't sit in the history either).
  const hash = new URLSearchParams(location.hash.slice(1));
  const link = { topic: hash.get('t') || undefined, key: hash.get('k') || undefined, server: hash.get('s') || undefined };
  const fromLink = !!(link.topic || link.key);
  const linkDiffers = fromLink && (link.topic !== state.topic || link.key !== state.key || (link.server && link.server !== state.server));
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);

  const fillSetup = wireTopicForm($('#setup form'), startChat);
  const fillSettings = wireTopicForm($('#settings form'), startChat);

  $('#open-settings').onclick = () => {
    fillSettings();
    showScreen('settings');
  };
  $('#close-settings').onclick = () => showScreen('chat');
  $('#notify').onclick = () => refreshPush(true);
  $('#forget').onclick = async () => {
    if (!confirm('Forget the topic and the messages on this phone? Your computer keeps its copy.')) return;
    await unregisterPush();
    await clear('kv');
    await clear('inbox');
    location.reload();
  };
  $('#error').onclick = () => showError('');

  const draft = $('#draft');
  const send = $('#send');
  const grow = () => {
    draft.style.height = 'auto';
    draft.style.height = `${Math.min(draft.scrollHeight, 120)}px`;
    send.disabled = !draft.value.trim();
  };
  draft.addEventListener('input', grow);
  $('#composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = draft.value;
    if (!text.trim()) return;
    send.disabled = true;
    try {
      await sendText(text);
      draft.value = '';
      showError('');
    } catch (err) {
      showError(err.message);
    }
    grow();
  });
  $('#attach').onclick = () => $('#file').click();
  $('#file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    const caption = draft.value;
    try {
      for (const [i, f] of files.entries()) await sendFile(f, i === 0 ? caption : '');
      if (caption.trim()) draft.value = '';
      showError('');
    } catch (err) {
      showError(err.message);
    }
    grow();
  });

  document.addEventListener('visibilitychange', async () => {
    if (!state.topic) return;
    if (document.visibilityState === 'visible') {
      await drainInbox();
      await catchUp();
      connect();
      await sendShares();
    } else disconnect();
  });
  navigator.serviceWorker?.addEventListener('message', (e) => e.data?.type === 'inbox' && drainInbox());

  const needsKey = state.topic && keyProblem(state.key);
  if (state.topic && !needsKey && !linkDiffers) await startChat();
  else {
    fillSetup(fromLink ? link : {});
    const notice = $('#setup .notice');
    notice.textContent = needsKey && !fromLink
      ? 'MingChat now encrypts your messages. Pair this phone once: open the pairing link or scan the code from MingChat on your computer.'
      : '';
    notice.hidden = !notice.textContent;
    showScreen('setup');
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { type: 'module', scope: './' });
main();
