// End-to-end test of the phone app (phone/) and the `phone` command (cli/) against the real ntfy.sh, on a throwaway
// topic and key, in installed Chrome. Checks that the relay only ever holds mc1 ciphertext.
// Run: npm run test:phone [screenshot prefix]. ntfy.sh rate-limits by address: a few runs in a row hit 429.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import * as mc from '../phone/seal.js';
const root = fileURLToPath(new URL('../phone', import.meta.url)), shots = process.argv[2] || '/tmp/mingchat-phone';
const cli = fileURLToPath(new URL('../cli/phone.mjs', import.meta.url));
const types = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json' };
const srv = createServer((q,r)=>{ let p=q.url.split('?')[0].replace(/^\/mingchat\/app/,''); p=join(root,p); if(!existsSync(p)||statSync(p).isDirectory()) p=join(root,'index.html'); r.writeHead(200,{'content-type':types[extname(p)]||'application/octet-stream'}); r.end(readFileSync(p)); }).listen(5198);
const topic = 'ming-test' + Math.random().toString(36).slice(2, 14) + 'x7q';
const key = mc.newKey();
const ntfy = `https://ntfy.sh/${topic}`;
const history = async (want) => { for (let i = 0; i < 60; i++) { const t = (await (await fetch(`${ntfy}/json?poll=1&since=all`)).text()).trim(); const l = t ? t.split('\n').map(JSON.parse) : []; if (await want(l)) return l; await new Promise((r) => setTimeout(r, 500)); } return []; };
const opened = async (m) => { try { return await mc.open(key, m.message); } catch { return null; } };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const phoneCmd = (...args) => execFileSync('node', [cli, ...args], { env: { ...process.env, PHONE_TOPIC: topic, PHONE_KEY: key }, encoding: 'utf8' });
const b = await chromium.launch({ channel: 'chrome' }); const ctx = await b.newContext({ viewport: { width: 400, height: 780 }, colorScheme: 'dark' });
await ctx.grantPermissions(['notifications'], { origin: 'http://localhost:5198' });
let pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
const dump = async (e) => { console.log('ERRBOX:', await pg.textContent('#error'), 'ERRS:', errs.join(' / ')); throw e; };

// pairing link
await pg.goto(`http://localhost:5198/mingchat/app/#t=${topic}&k=${key}`);
await pg.waitForSelector('#setup:not([hidden])');
ok((await pg.inputValue('#setup [name=topic]')) === topic && (await pg.inputValue('#setup [name=key]')) === key, 'pairing link fills topic and key');
ok(!pg.url().includes('#'), 'topic and key removed from the address');
await pg.screenshot({ path: `${shots}-setup.png` });
await pg.click('#setup [type=submit]');
await pg.waitForSelector('#chat:not([hidden])');
await pg.waitForSelector('#dot.on', { timeout: 10000 }); ok(true, 'connected to ntfy.sh');
ok((await pg.textContent('#e2e .code')) === (await mc.safetyCode(key)) && (await pg.isVisible('#e2e')), 'header shows encrypted + the safety code');

// incoming from the computer, sealed by the `phone` command
ok(phoneCmd('From the Mac: https://fourounces.live/mingchat/').trim() === 'sent', 'phone command sent text');
await pg.waitForSelector('.msg.in', { timeout: 10000 }); ok(await pg.isVisible('.msg.in a[href="https://fourounces.live/mingchat/"]'), 'computer message unlocked, on the left with its link');
ok(!(await pg.isVisible('.msg.in .plain')), 'encrypted message has no "not encrypted" mark');

// outgoing text
await pg.fill('#draft', 'hello from the phone ✓'); await pg.click('#send');
await pg.waitForSelector('.msg.out', { timeout: 8000 }).catch(dump);
let back = await history(async (l) => { for (const m of l) if ((await opened(m))?.text === 'hello from the phone ✓') return true; });
const mine = (await Promise.all(back.map(async (m) => [m, await opened(m)]))).find(([, e]) => e?.text === 'hello from the phone ✓');
ok(mine && mine[1].from === 'phone' && mine[0].tags?.includes('phone'), 'phone message reached ntfy, sealed, from the phone');
ok(back.every((m) => m.event !== 'message' || mc.isSealed(m.message)) && !JSON.stringify(back).includes('hello from') && !JSON.stringify(back).includes('fourounces.live'), 'the relay holds only ciphertext (no text, no links)');
ok(back.every((m) => !m.click), 'no Click header leaks the link');

// a file with a caption, from the phone
await pg.fill('#draft', 'my caption');
await pg.setInputFiles('#file', { name: 'shot.png', mimeType: 'image/png', buffer: readFileSync(`${root}/icons/icon-192.png`) });
await pg.waitForSelector('.msg.out img[src^="blob:"]', { timeout: 30000 }).catch(dump); ok(true, 'picture sent and shown');
back = await history(async (l) => l.some((m) => m.attachment));
const up = back.find((m) => m.attachment);
const upEnv = up && (await opened(up));
ok(up?.attachment.name === 'mc1.bin' && upEnv?.name === 'shot.png' && upEnv?.text === 'my caption' && upEnv?.mime === 'image/png', 'relay sees mc1.bin; name, type and caption are inside');
const upBytes = new Uint8Array(await (await fetch(up.attachment.url)).arrayBuffer());
ok(!Buffer.from(upBytes).includes(Buffer.from('PNG')), 'uploaded file is encrypted (no PNG header)');
ok(Buffer.from(await mc.openFile(key, upBytes)).equals(readFileSync(`${root}/icons/icon-192.png`)), 'and unlocks to the same bytes');

// a picture from the computer (phone command -f): unlocked and shown inline
ok(phoneCmd('-f', `${root}/icons/badge-96.png`, 'from mac').includes('sent badge-96.png'), 'phone command sent a file');
await pg.waitForSelector('.msg.in img[src^="blob:"]', { timeout: 15000 }).catch(dump); ok(true, 'computer picture unlocked and shown');

// plain text (refused since v0.3) and a message sealed with another key
await fetch(ntfy, { method: 'POST', body: 'old plain message', headers: { Title: 'From Mac', Tags: 'computer' } });
await fetch(ntfy, { method: 'POST', body: await mc.seal(mc.newKey(), { v: 1, from: 'computer', text: 'secret' }), headers: { Tags: 'computer' } });
await pg.waitForSelector('.msg .locked', { timeout: 10000 }).catch(dump);
ok(!(await pg.textContent('#thread')).includes('old plain message'), 'plain-text message is refused');
ok(!(await pg.textContent('#thread')).includes('secret'), 'other-key message shows as locked');

// share target: a POST like Android's share sheet makes
await pg.evaluate(async () => { const f = new FormData(); f.append('text', 'shared text https://example.com'); f.append('files', new File([new Uint8Array([137,80,78,71])], 'share.png', { type: 'image/png' })); await navigator.serviceWorker.ready; await fetch('./share', { method: 'POST', body: f }); });
await pg.reload(); await pg.waitForSelector('#chat:not([hidden])');
await pg.waitForFunction(() => [...document.querySelectorAll('.msg.out .text')].some((t) => t.textContent.includes('shared text')), null, { timeout: 15000 });
ok(true, 'share target: shared file + text sent');
const after = await history(async (l) => { for (const m of l) if ((await opened(m))?.name === 'share.png') return true; });
let shared = null; for (const m of after) { const e = await opened(m); if (e?.name === 'share.png') shared = e; }
ok(shared?.text === 'shared text https://example.com', 'shared file arrived sealed with its caption');

// push while the app is closed (as when the phone is locked)
await pg.goto('about:blank');
const now = Math.floor(Date.now() / 1000);
const payload = { event: 'message', subscription_id: ntfy, message: { id: 'pushTest1', time: now, event: 'message', topic, message: await mc.seal(key, { v: 1, from: 'computer', text: 'pushed https://example.org/x' }), tags: ['computer'] } };
const own = { event: 'message', subscription_id: ntfy, message: { id: 'pushTest2', time: now, event: 'message', topic, message: await mc.seal(key, { v: 1, from: 'phone', text: 'my own' }), tags: ['phone'] } };
const worker = ctx.serviceWorkers().find((w) => w.url().includes('/mingchat/app/sw.js'));
await worker.evaluate(async ([a, b]) => { await self.mingchatPush(a); await self.mingchatPush(b); }, [payload, own]);
const notes = await worker.evaluate(async () => (await self.registration.getNotifications()).map((n) => ({ body: n.body, tag: n.tag, data: n.data })));
ok(notes.some((n) => n.body === 'pushed https://example.org/x' && n.data.link === 'https://example.org/x'), 'app closed: sealed push unlocked into a notification that opens its link');
ok(!notes.some((n) => n.body === 'my own' || n.tag === 'quiet'), 'our own message coming back shows no notification');
pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); await pg.goto('http://localhost:5198/mingchat/app/'); await pg.waitForSelector('#chat:not([hidden])');
await pg.waitForFunction(() => [...document.querySelectorAll('.msg.in .text')].some((t) => t.textContent.includes('pushed')), null, { timeout: 5000 });
ok(true, 'reopening the app shows the pushed message');
await pg.waitForSelector('#dot.on', { timeout: 10000 }); ok(true, 'reopened app reconnects (green dot)');
await pg.screenshot({ path: `${shots}-chat.png` });
await pg.click('#open-settings'); await pg.screenshot({ path: `${shots}-settings.png` });

// a phone set up before v0.2 (topic, no key) is asked to pair
await pg.evaluate(async (t) => { const db = await import('./db.js'); await db.put('settings', { server: 'https://ntfy.sh', topic: t }); }, topic);
await pg.reload(); await pg.waitForSelector('#setup:not([hidden])');
ok(await pg.isVisible('#setup .notice'), 'a phone without a key is asked to pair');
await pg.screenshot({ path: `${shots}-pair-again.png` });

const real = errs.filter((e) => !/incognito/.test(e)); ok(real.length === 0, 'no page errors' + (real.length ? ': ' + real.join(' | ') : ''));
await b.close(); srv.close();
