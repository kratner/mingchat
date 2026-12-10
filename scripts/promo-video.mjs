// MingChat promo video: the real desktop panel (the built frontend in dist/) and the real phone app (phone/) side
// by side on one stage, with made-up messages, captioned in the Four Ounces style and assembled with ffmpeg into a
// silent 1920x1080 H.264 MP4. Made to loop in the Bright Hall on fourounces.live, and to use as a marketing clip.
//
//   npm run promo [-- out.mp4]        (or: node scripts/promo-video.mjs [out.mp4])
//
// Default output: release/mingchat-promo.mp4. Needs ffmpeg with libx264 on PATH and Playwright's Chromium.
//
// Nothing real is touched. The panel runs in Chromium, not Tauri: an init script stands in for
// window.__TAURI_INTERNALS__ (invoke, transformCallback, the plugin:event|listen command) and answers each command
// the panel calls with made-up state. The phone app talks to a fake relay on this script's own local server (set by
// the pairing link's s= parameter), and every request that isn't to that server is aborted, so ntfy.sh is never
// contacted. The key and topic below are made up for the video; the messages are sealed with phone/seal.js (the real
// mc1 format), and both sides work out the safety code from that key the same way the app does.
//
// Frames are full-resolution screenshots (1280x720 at 1.5x = 1920x1080) of the stage, held for set times and
// cross-faded between beats, so the UI stays sharp (Playwright's own screen recording is soft).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { open as unseal, seal, sealFile } from '../phone/seal.js';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const phoneDir = path.join(root, 'phone');
const out = path.resolve(process.argv[2] ?? path.join(root, 'release', 'mingchat-promo.mp4'));
const work = path.join(os.tmpdir(), `mingchat-promo-${process.pid}`);
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(path.dirname(out), { recursive: true });

const FPS = 30;
const FADE = 0.5;
const VERSION = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;

// Made up for the video: never Keith's config, never a real topic.
const KEY = 'POBbptX5mCqxVEt_rOG4kMwCZFGg7-_-9aMwB88H1Yc';
const TOPIC = 'ming-xhzhemuqj9cxbeiurz2d';

// The panel as it ships.
execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });

// Brand art: the MingChat icon (branding/) and the Four Ounces mark, whose geometry lives in MingTab's
// src/app/FourOuncesMark.tsx (drawn at the kit's large-size stroke of 6).
const icon = readFileSync(path.join(root, 'branding', 'mingchat.svg'), 'utf8').replace(/<title>.*?<\/title>/, '');
const ENSO_SRC = path.join(os.homedir(), 'Projects', 'mingtab', 'src', 'app', 'FourOuncesMark.tsx');
const enso = existsSync(ENSO_SRC) ? readFileSync(ENSO_SRC, 'utf8').match(/const ENSO = '([^']+)'/)?.[1] : null;
const mark = enso
  ? `<svg viewBox="0 0 104 72" width="208" height="144"><g fill="none" stroke="#EDE8DE" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M16 12 L4 44 H32 M26 26 V62"/><path d="M76 32 H98 L76 62 H98"/></g><g transform="translate(52 47) scale(0.43) translate(-50 -50)" fill="#C9A24A"><path d="${enso}"/></g></svg>`
  : '';
// Archivo Black + Inter from the Four Ounces kit (or MingTab's copy); system fonts if neither is here.
const fontDir = [
  path.join(os.homedir(), 'Projects', 'four-ounces-brand', 'fonts'),
  path.join(os.homedir(), 'Projects', 'mingtab', 'public', 'fonts'),
].find((d) => existsSync(path.join(d, 'Inter.latin.woff2')));

// --- made-up conversation ------------------------------------------------------------------------------------
// A fixed afternoon clock (today, 2:41 PM local) for both the browser and the relay, so the times read right.
const demoDate = new Date();
demoDate.setHours(14, 41, 0, 0);
const now = Math.floor(demoDate.getTime() / 1000);
const nowSec = () => now;
let seq = 0;
const newId = () => `demo${(++seq).toString(36).padStart(4, '0')}${now.toString(36)}`;
const history = [
  { id: newId(), time: now - 3 * 3600, out: true, text: 'Read later: https://fourounces.live/mingtab' },
  { id: newId(), time: now - 3 * 3600 + 240, out: false, text: 'Parking: level 3, row F' },
  { id: newId(), time: now - 95 * 60, out: true, text: 'Dentist moved to Thursday 10:15' },
];
const SEND_TEXT = 'Pickup at 5:30, Harbor Rd entrance. Gate code 4417';
const REPLY_TEXT = 'Note to self: book the 9:40 train, not the 10:15';
const CAPTION = "Saturday's route";

// The fake relay (ntfy's API, only what the phone app uses): history, a live SSE stream, posts, sealed files.
const relay = { lines: [], streams: new Set(), files: new Map(), posted: [] };
const toLine = async (m, attachment) => ({
  id: m.id,
  time: m.time,
  event: 'message',
  topic: TOPIC,
  tags: [m.out ? 'computer' : 'phone'],
  message: await seal(KEY, { v: 1, from: m.out ? 'computer' : 'phone', text: m.text, ...(m.envelope || {}) }),
  ...(attachment ? { attachment } : {}),
});
for (const m of history) relay.lines.push(await toLine(m));
const deliver = (line) => {
  relay.lines.push(line);
  for (const res of relay.streams) res.write(`data: ${JSON.stringify(line)}\n\n`);
};
let postedWaiter = null;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const sendFile = (res, file) => {
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
};
let stageHtml = '';
const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = decodeURIComponent(u.pathname);
  if (p === '/stage.html') return res.writeHead(200, { 'content-type': 'text/html' }).end(stageHtml);
  if (p.startsWith('/fonts/') && fontDir) return sendFile(res, path.join(fontDir, path.basename(p)));
  if (p.startsWith('/app/')) return sendFile(res, path.join(phoneDir, p.slice(5) || 'index.html'));
  if (p.startsWith('/relay/file/')) {
    const bytes = relay.files.get(p.slice(12));
    return bytes ? res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(bytes) : res.writeHead(404).end();
  }
  if (p === `/relay/${TOPIC}/json`) {
    return res.writeHead(200, { 'content-type': 'application/x-ndjson' }).end(relay.lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  }
  if (p === `/relay/${TOPIC}/sse`) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': open\n\n');
    relay.streams.add(res);
    req.on('close', () => relay.streams.delete(res));
    return;
  }
  if (p === `/relay/${TOPIC}` && req.method === 'POST') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString();
    const line = { id: newId(), time: nowSec(), event: 'message', topic: TOPIC, tags: ['phone'], message: body };
    relay.lines.push(line);
    relay.posted.push(line);
    postedWaiter?.(line);
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(line));
  }
  // The panel: dist/ at the root (its build asks for /assets/… and /app-icon.png).
  return sendFile(res, path.join(dist, p === '/' ? 'index.html' : p.slice(1)));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

// --- the stage: a desktop with the menu-bar panel open on the left, the phone on the right -----------------
const clock = new Date(now * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const day = new Date(now * 1000).toLocaleDateString('en-US', { weekday: 'short' });
const tray = readFileSync(path.join(root, 'src-tauri', 'icons', 'tray-template.png')).toString('base64');
const PANEL_SCALE = 1.08;
const PHONE_SCALE = 0.76;
stageHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Archivo Black';src:url(/fonts/ArchivoBlack-Regular.latin.woff2) format('woff2')}
@font-face{font-family:Inter;src:url(/fonts/Inter.latin.woff2) format('woff2');font-weight:100 900}
html,body{margin:0;height:100%;overflow:hidden;background:#0E0D0B}
.screen{position:absolute;left:28px;top:18px;width:776px;height:626px;border-radius:14px;overflow:hidden;
  border:1px solid #2C2A26;box-shadow:0 30px 80px rgba(0,0,0,.6);
  background:radial-gradient(ellipse 60% 70% at 18% 78%,rgba(201,162,74,.22),transparent 70%),
    radial-gradient(ellipse 70% 60% at 85% 10%,rgba(122,78,18,.35),transparent 70%),linear-gradient(160deg,#1d1a15,#0f0e0c 60%,#17140f)}
.menubar{position:absolute;left:0;right:0;top:0;height:26px;display:flex;align-items:center;gap:14px;padding:0 14px;
  background:rgba(20,18,15,.72);backdrop-filter:blur(12px);font:500 12.5px -apple-system,system-ui,sans-serif;color:#EDE8DE}
.menubar .grow{flex:1}.menubar .dim{opacity:.55}
.menubar .tray{width:22px;height:22px;border-radius:5px;display:flex;align-items:center;justify-content:center;background:rgba(237,232,222,.22)}
.menubar .tray img{width:16px;height:16px;filter:invert(1)}
.panel{position:absolute;top:34px;right:14px;width:${360 * PANEL_SCALE}px;height:${520 * PANEL_SCALE}px;border-radius:10px;overflow:hidden;
  box-shadow:0 18px 50px rgba(0,0,0,.55),0 0 0 1px rgba(0,0,0,.4)}
.panel iframe{width:360px;height:520px;border:0;transform:scale(${PANEL_SCALE});transform-origin:0 0;display:block}
.phone{position:absolute;left:${830 + (420 - (360 * PHONE_SCALE + 20)) / 2}px;top:22px;padding:10px;border-radius:40px;background:#050505;
  border:1px solid #2C2A26;box-shadow:0 30px 80px rgba(0,0,0,.6)}
.phone .glass{width:${360 * PHONE_SCALE}px;border-radius:30px;overflow:hidden;background:#151412}
.phone .status{height:22px;display:flex;align-items:center;justify-content:space-between;padding:0 20px;
  font:600 11px -apple-system,system-ui,sans-serif;color:#EDE8DE;background:#151412}
.phone .status .bat{width:18px;height:9px;border:1.5px solid #EDE8DE;border-radius:3px;position:relative}
.phone .status .bat:after{content:'';position:absolute;inset:1.5px 5px 1.5px 1.5px;background:#EDE8DE;border-radius:1px}
.phone .view{width:${360 * PHONE_SCALE}px;height:${760 * PHONE_SCALE}px;overflow:hidden}
.phone iframe{width:360px;height:760px;border:0;transform:scale(${PHONE_SCALE});transform-origin:0 0;display:block}
</style></head><body>
<div class="screen">
  <div class="menubar"><span class="grow"></span><span class="dim">◐</span><span class="dim">ᯤ</span>
    <span class="tray"><img src="data:image/png;base64,${tray}" alt=""></span><span>${day} ${clock}</span></div>
  <div class="panel"><iframe id="panel" src="${origin}/"></iframe></div>
</div>
<div class="phone"><div class="glass"><div class="status"><span>${clock.replace(/\s[AP]M$/, '')}</span><span class="bat"></span></div>
  <div class="view"><iframe id="phone" src="${origin}/app/#t=${TOPIC}&k=${KEY}&s=${encodeURIComponent(origin + '/relay')}"></iframe></div></div></div>
</body></html>`;

// --- browser ----------------------------------------------------------------------------------------------
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  deviceScaleFactor: 1.5,
  colorScheme: 'dark',
  serviceWorkers: 'block',
  locale: 'en-US',
});
await context.clock.setFixedTime(demoDate);
// Only this script's server: nothing reaches ntfy.sh or anywhere else.
await context.route('**/*', (route) => (route.request().url().startsWith(origin) || route.request().url().startsWith('data:') ? route.continue() : route.abort()));

// The Tauri stand-in for the panel, and no Web Push for the phone (its "Turn on notifications" button stays hidden).
await context.addInitScript(
  ({ snapshot, version }) => {
    if (location.pathname.startsWith('/app/')) {
      delete window.PushManager;
      return;
    }
    if (location.pathname !== '/' && location.pathname !== '/index.html') return;
    const callbacks = new Map();
    const listeners = new Map(); // event name -> Map(eventId -> callback id)
    let next = 1;
    const emit = (event, payload) => {
      for (const [eventId, cb] of listeners.get(event) || []) callbacks.get(cb)?.({ event, id: eventId, payload });
    };
    const reply = {
      snapshot: () => snapshot,
      'plugin:app|version': () => version,
      'plugin:event|listen': ({ event, handler }) => {
        const id = next++;
        if (!listeners.has(event)) listeners.set(event, new Map());
        listeners.get(event).set(id, handler);
        return id;
      },
      'plugin:event|unlisten': ({ event, eventId }) => listeners.get(event)?.delete(eventId),
      send_text: ({ text }) => {
        const m = { id: 'mac' + next++, time: Math.floor(Date.now() / 1000), out: true, text: text.trim(), attachment: null, plain: false, locked: false };
        emit('chat:message', m);
        return m;
      },
      send_bytes: ({ name, data, caption }) => {
        const file = 'data:image/png;base64,' + data;
        const m = { id: 'mac' + next++, time: Math.floor(Date.now() / 1000), out: true, text: (caption || '').trim(),
          attachment: { name, mime: 'image/png', file, url: null, sealed: true }, plain: false, locked: false };
        emit('chat:message', m);
        return m;
      },
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
      plugins: {},
      transformCallback(cb) {
        const id = next++;
        callbacks.set(id, cb);
        return id;
      },
      unregisterCallback: (id) => callbacks.delete(id),
      convertFileSrc: (file) => file,
      invoke: async (cmd, args) => (reply[cmd] ? reply[cmd](args || {}) : null),
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (event, id) => listeners.get(event)?.delete(id) };
    window.__promo = { emit };
  },
  {
    snapshot: {
      msgs: history.map((m) => ({ ...m, attachment: null, plain: false, locked: false })),
      connected: true,
      server: 'https://ntfy.sh',
      topic: TOPIC,
      key: KEY,
      hotkey: 'Ctrl+Alt+M',
      detached: false,
    },
    version: VERSION,
  },
);

// The screenshot that gets pasted: a made-up trail map, rendered here.
const shotPage = await context.newPage();
await shotPage.setViewportSize({ width: 720, height: 480 });
await shotPage.setContent(`<body style="margin:0;background:#E9E4D4;font:600 22px -apple-system,system-ui,sans-serif">
<svg width="720" height="480" viewBox="0 0 720 480" style="display:block">
  <rect width="720" height="480" fill="#E4DFCB"/>
  ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M-20 ${90 + i * 55} C 160 ${40 + i * 60}, 300 ${150 + i * 45}, 460 ${80 + i * 58} S 700 ${130 + i * 50}, 760 ${70 + i * 55}" fill="none" stroke="#C9C1A4" stroke-width="2"/>`).join('')}
  <path d="M0 360 C 120 330, 180 420, 300 400 S 520 330, 720 380 V480 H0Z" fill="#B9CFA8" opacity=".7"/>
  <path d="M470 0 C 450 120, 560 170, 520 260 S 600 420, 640 480 H 720 V0Z" fill="#A9C6D8" opacity=".8"/>
  <path d="M110 390 C 160 300, 230 330, 260 250 S 360 120, 430 170 S 520 280, 470 330 S 300 420, 110 390Z" fill="none" stroke="#C0392B" stroke-width="7" stroke-linejoin="round" stroke-dasharray="1 0"/>
  <circle cx="110" cy="390" r="12" fill="#1A1916"/><circle cx="110" cy="390" r="6" fill="#fff"/>
  <path d="M430 150 l12 -24 l12 24z" fill="#1A1916"/>
  <rect x="24" y="22" width="300" height="84" rx="12" fill="#fff" opacity=".92"/>
  <text x="44" y="58" font-size="24" fill="#1A1916" font-weight="700">Ridge trail loop</text>
  <text x="44" y="88" font-size="18" fill="#5F5A51" font-weight="500">6.2 mi · 3 h 10 min · 1,480 ft</text>
</svg></body>`);
const trailPng = await shotPage.screenshot({ type: 'png' });
await shotPage.close();

const page = await context.newPage();
await page.goto(`${origin}/stage.html`);
const panel = page.frameLocator('#panel');
const phone = page.frameLocator('#phone');
const panelFrame = () => page.frames().find((f) => f.url().startsWith(origin + '/') && !f.url().includes('/app/') && !f.url().includes('stage'));
const phoneFrame = () => page.frames().find((f) => f.url().includes('/app/'));

// The phone opens the pairing link, which fills in the topic and key; Start begins the chat.
await phone.locator('#setup button[type=submit]').click();
await phone.locator('#thread .msg').nth(history.length - 1).waitFor();
await panel.locator('.thread .msg').nth(history.length - 1).waitFor();
await phone.locator('#e2e .code').filter({ hasText: /\d{4} \d{4}/ }).waitFor();
await panel.locator('.e2e .code').filter({ hasText: /\d{4} \d{4}/ }).waitFor();
await phone.locator('#dot.on').waitFor();
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(400);
const codes = [await panel.locator('.e2e .code').textContent(), await phone.locator('#e2e .code').textContent()];
if (codes[0] !== codes[1]) throw new Error(`Safety codes differ: ${codes.join(' / ')}`);

const scrollDown = async () => {
  for (const [frame, sel] of [[panelFrame(), '.thread'], [phoneFrame(), '#thread']]) {
    await frame.evaluate((sel) => { const t = document.querySelector(sel); t.scrollTop = t.scrollHeight; }, sel);
  }
};

// --- overlays -----------------------------------------------------------------------------------------------
const OVERLAY_CSS = `
#promo-cap{position:fixed;left:0;right:0;bottom:0;z-index:2147483646;display:flex;align-items:center;gap:18px;
  padding:16px 32px;background:rgba(14,13,11,.94);border-top:1px solid #2C2A26;pointer-events:none}
#promo-cap .k{font:400 12px 'Archivo Black',sans-serif;letter-spacing:.18em;color:#C9A24A;white-space:nowrap}
#promo-cap .l{font:600 24px/1.2 Inter,sans-serif;color:#EDE8DE;letter-spacing:-.01em}
#promo-card{position:fixed;inset:0;z-index:2147483647;background:#0E0D0B;color:#EDE8DE;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:22px;text-align:center}
#promo-card .row{display:flex;align-items:center;gap:26px}
#promo-card .n{font:400 64px 'Archivo Black',sans-serif;letter-spacing:.04em}
#promo-card .t{font:600 34px Inter,sans-serif;color:#EDE8DE;max-width:1200px}
#promo-card .s{font:400 22px Inter,sans-serif;color:#9A948A}
#promo-card .g{font:400 22px Inter,sans-serif;color:#C9A24A}`;
await page.addStyleTag({ content: OVERLAY_CSS });
const HIT_CSS = '.promo-hit{outline:3px solid #C9A24A !important;outline-offset:-3px !important}';
await panelFrame().addStyleTag({ content: HIT_CSS });
await phoneFrame().addStyleTag({ content: HIT_CSS });

const caption = (label, line) =>
  page.evaluate(([label, line]) => {
    document.getElementById('promo-cap')?.remove();
    if (!line) return;
    const d = document.createElement('div');
    d.id = 'promo-cap';
    d.innerHTML = `<span class="k"></span><span class="l"></span>`;
    d.querySelector('.k').textContent = label;
    d.querySelector('.l').textContent = line;
    document.body.append(d);
  }, [label, line]);

const card = async (html) => {
  await page.evaluate((html) => {
    document.getElementById('promo-card')?.remove();
    if (!html) return;
    const d = document.createElement('div');
    d.id = 'promo-card';
    d.innerHTML = html;
    document.body.append(d);
  }, html);
  await page.evaluate(() => document.fonts.ready);
};

// --- frames -------------------------------------------------------------------------------------------------
const beats = [];
let frameNo = 0;
const beat = () => beats.push([]);
const shot = async (seconds) => {
  const file = path.join(work, `f${String(frameNo++).padStart(4, '0')}.png`);
  await page.screenshot({ path: file });
  beats[beats.length - 1].push({ file, seconds });
};
// Types a few characters per frame so the text visibly builds up.
const typeIn = async (locator, text, per = 2, hold = 0.09) => {
  for (let i = 0; i < text.length; i += per) {
    await locator.pressSequentially(text.slice(i, i + per));
    await shot(hold);
  }
};
const iconAt = (size) => icon.replace('<svg ', `<svg width="${size}" height="${size}" `);

// 1. Title
beat();
await card(
  `<div class="row">${iconAt(120)}<div class="n">MINGCHAT</div></div>` +
    `<div class="t">Messages and screenshots between your Mac or PC and your phone</div>` +
    `<div class="s">End-to-end encrypted · Mac + PC preview</div>`,
);
await shot(3.6);
await card('');

// 2. Both sides
beat();
await caption('MINGCHAT', 'From the menu bar: say it once, clearly, and it is on the other screen.');
await shot(4.2);

// 3. Computer -> phone
beat();
await caption('SEND', 'Type in the menu-bar panel and press Enter. It shows up on your phone.');
const panelBox = panel.locator('footer textarea');
await panelBox.click();
await shot(0.6);
await typeIn(panelBox, SEND_TEXT);
await shot(0.5);
await panelBox.press('Enter');
await panel.locator('.thread .msg.out .text', { hasText: SEND_TEXT }).waitFor();
await scrollDown();
await shot(0.7);
{
  const m = { id: newId(), time: nowSec(), out: true, text: SEND_TEXT };
  deliver(await toLine(m));
  await phone.locator('#thread .msg.in .text', { hasText: SEND_TEXT }).waitFor();
}
await scrollDown();
await shot(3.2);

// 4. Phone -> computer, through the fake relay: the phone seals it, the panel gets what the relay carried.
beat();
await caption('REPLY', 'Write back from your phone. It lands in the panel on your computer.');
const phoneBox = phone.locator('#draft');
await phoneBox.click();
await shot(0.5);
await typeIn(phoneBox, REPLY_TEXT);
await shot(0.4);
const posted = new Promise((r) => (postedWaiter = r));
await phone.locator('#send').click();
const line = await posted;
const envelope = await unseal(KEY, line.message); // proves it went over the wire sealed
await phone.locator('#thread .msg.out .text', { hasText: REPLY_TEXT }).waitFor();
await scrollDown();
await shot(0.7);
await panelFrame().evaluate((m) => window.__promo.emit('chat:message', m), {
  id: line.id, time: line.time, out: false, text: envelope.text, attachment: null, plain: false, locked: false,
});
await panel.locator('.thread .msg.in .text', { hasText: REPLY_TEXT }).waitFor();
await scrollDown();
await shot(3.4);

// 5. A screenshot, pasted into the panel with a caption typed first
beat();
await caption('SCREENSHOTS', 'Paste a screenshot into the panel. Text typed first becomes its caption.');
await panelBox.click();
await typeIn(panelBox, CAPTION);
await shot(0.6);
await panelFrame().evaluate((b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
  document.querySelector('footer textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, trailPng.toString('base64'));
await panel.locator('.thread .msg.out img').waitFor();
await panelFrame().waitForFunction(() => [...document.querySelectorAll('.thread img')].every((i) => i.complete && i.naturalWidth));
await scrollDown();
await shot(0.8);
{
  const m = { id: newId(), time: nowSec(), out: true, text: CAPTION, envelope: { name: 'screenshot.png', mime: 'image/png' } };
  relay.files.set(m.id, Buffer.from(await sealFile(KEY, new Uint8Array(trailPng))));
  deliver(await toLine(m, { name: 'mc1.bin', type: 'application/octet-stream', size: trailPng.length, url: `${origin}/relay/file/${m.id}` }));
  await phone.locator('#thread .msg.in img').waitFor();
  await phoneFrame().waitForFunction(() => [...document.querySelectorAll('#thread img')].every((i) => i.complete && i.naturalWidth));
}
await scrollDown();
await caption('SCREENSHOTS', 'It arrives on your phone, sealed on the way so only your phone can open it.');
await shot(3.6);

// 6. The encryption cue: the same safety code on both
beat();
await caption('PRIVATE', `End-to-end encrypted. Both sides show the same safety code: ${codes[0]}.`);
const hit = (on) =>
  Promise.all([
    panelFrame().evaluate((on) => document.querySelector('.e2e').classList.toggle('promo-hit', on), on),
    phoneFrame().evaluate((on) => document.querySelector('#e2e').classList.toggle('promo-hit', on), on),
  ]);
await hit(true);
await shot(4.4);
await hit(false);

// 7. End card
beat();
await caption('', '');
await card(
  `<div class="row">${iconAt(96)}<div class="n" style="font-size:52px">MINGCHAT</div></div>` +
    `<div class="t"><span class="g" style="font-size:34px;font-weight:600">fourounces.live/mingchat</span></div>` +
    `<div class="s">Mac + PC preview · free</div>` +
    `<div style="margin-top:24px">${mark}</div><div class="s">A Four Ounces tool · <span class="g">fourounces.live</span></div>`,
);
await shot(4.6);

await browser.close();
for (const res of relay.streams) res.end();
server.close();

// --- assemble -----------------------------------------------------------------------------------------------
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const clips = beats.map((frames, i) => {
  // Each frame is looped for exactly its hold time, then the frames are joined.
  const inputs = frames.flatMap((f) => ['-loop', '1', '-framerate', String(FPS), '-t', String(f.seconds), '-i', f.file]);
  const join = frames.map((_, k) => `[${k}:v]scale=1920:1080:flags=lanczos,setsar=1,format=yuv420p[f${k}]`).join(';');
  const concat = `${frames.map((_, k) => `[f${k}]`).join('')}concat=n=${frames.length}:v=1:a=0[v]`;
  const clip = path.join(work, `beat${i}.mp4`);
  ff([...inputs, '-filter_complex', `${join};${concat}`, '-map', '[v]', '-c:v', 'libx264', '-crf', '14', '-preset', 'slow', '-r', String(FPS), clip]);
  // Measure the clip: the concat demuxer's timing differs a little from the sum of holds.
  const seconds = Number(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', clip]).toString().trim(),
  );
  return { clip, seconds };
});

// Cross-fade the beats into one clip.
const inputs = clips.flatMap((c) => ['-i', c.clip]);
let filter = '';
let last = '[0:v]';
let offset = 0;
for (let i = 1; i < clips.length; i++) {
  offset += clips[i - 1].seconds - FADE;
  const label = i === clips.length - 1 ? '[v]' : `[x${i}]`;
  filter += `${last}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(3)}${label};`;
  last = label;
}
const total = offset + clips[clips.length - 1].seconds;
filter += `[v]fade=t=in:st=0:d=0.4,fade=t=out:st=${(total - 0.6).toFixed(3)}:d=0.6[out]`;
ff([...inputs, '-filter_complex', filter, '-map', '[out]', '-an', '-c:v', 'libx264', '-crf', '16', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', out]);
rmSync(work, { recursive: true, force: true });
console.log(`→ ${out} (${total.toFixed(1)} s)`);
