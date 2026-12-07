// FILE: phone/app.js
// MingChat for the phone: the same ntfy topic the computer's MingChat uses. Messages from the computer are on the
// left, this phone's on the right. History: what this phone has seen (kept here, up to 500 messages), plus
// whatever ntfy.sh still holds (about 12 hours) when the app opens.
import { all, clear, del, entries, firstLink, get, put, toMsg } from './db.js';

const KEEP = 500;
const DEFAULT_SERVER = 'https://ntfy.sh';
const $ = (sel) => document.querySelector(sel);

const state = {
  server: DEFAULT_SERVER,
  topic: '',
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
  state.msgs = (await get('msgs')) || [];
}

const saveSettings = () => put('settings', { server: state.server, topic: state.topic });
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
    if (await merge(lines.filter((m) => m.event === 'message').map(toMsg))) render();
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
    if (m.event === 'message' && (await merge([toMsg(m)]))) render();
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

// Headers are ASCII-only; ntfy decodes RFC 2047 for anything else (as the desktop app sends captions).
const header = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`);
const safeName = (n) => (n || 'file').replace(/[^A-Za-z0-9._-]/g, '_') || 'file';

async function publish(init) {
  const r = await fetch(topicUrl(), { ...init, headers: { Tags: 'phone', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`The relay said ${r.status}: ${(await r.text()).trim()}`);
  return toMsg(await r.json());
}

async function sendText(text) {
  text = text.trim();
  if (!text) return;
  const link = firstLink(text);
  const m = await publish({ method: 'POST', body: text, headers: link ? { Click: link } : {} });
  await merge([{ ...m, mine: true, text }]);
  render();
}

async function sendFile(file, caption) {
  const headers = { Filename: safeName(file.name) };
  if (caption?.trim()) headers.Message = header(caption.trim());
  const m = await publish({ method: 'PUT', body: file, headers });
  await merge([{ ...m, mine: true, text: caption?.trim() || '' }]);
  render();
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
      if (/^image\//.test(m.att.mime) || /\.(png|jpe?g|gif|webp|heic)$/i.test(m.att.name)) {
        const img = document.createElement('img');
        img.src = m.att.url;
        img.alt = m.att.name;
        img.loading = 'lazy';
        img.onclick = () => window.open(m.att.url, '_blank');
        bubble.append(img);
      } else {
        const a = document.createElement('a');
        a.href = m.att.url;
        a.target = '_blank';
        a.textContent = `📎 ${m.att.name}`;
        bubble.append(a);
      }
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
  const server = form.querySelector('[name=server]');
  const hint = form.querySelector('.warn');
  const save = form.querySelector('[type=submit]');
  const check = () => {
    const p = topicProblem(topic.value.trim());
    hint.textContent = topic.value.trim() ? p || '' : '';
    hint.hidden = !hint.textContent;
    save.disabled = !!p;
  };
  topic.addEventListener('input', check);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nextServer = (server.value.trim() || DEFAULT_SERVER).replace(/\/+$/, '');
    if (!/^https?:\/\//.test(nextServer)) return showError('The server must start with https://');
    const nextTopic = topic.value.trim();
    const changed = nextTopic !== state.topic || nextServer !== state.server;
    if (changed && state.topic) await unregisterPush();
    state.server = nextServer;
    state.topic = nextTopic;
    if (changed) {
      state.msgs = [];
      await saveMsgs();
    }
    await saveSettings();
    showError('');
    onSaved();
  });
  return () => {
    topic.value = state.topic;
    server.value = state.server;
    check();
  };
}

async function startChat() {
  showScreen('chat');
  render();
  await drainInbox();
  await catchUp();
  connect();
  await refreshPush(false);
  await sendShares();
}

async function main() {
  await load();

  // A link from the computer can carry the topic: …/app/#t=<topic>. Read it, then take it out of the address.
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('t');
  if (fromLink && !topicProblem(fromLink) && fromLink !== state.topic) {
    $('#setup [name=topic]').value = fromLink;
  }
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

  if (state.topic) await startChat();
  else {
    fillSetup();
    if (fromLink) $('#setup [name=topic]').value = fromLink;
    $('#setup [name=topic]').dispatchEvent(new Event('input'));
    showScreen('setup');
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { type: 'module', scope: './' });
main();
