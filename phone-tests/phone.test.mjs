// End-to-end test of the phone app (phone/) against the real ntfy.sh, on a throwaway topic, in installed Chrome.
// Run: npm run test:phone [screenshot prefix]. ntfy.sh rate-limits by address: a few runs in a row hit 429.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const root = fileURLToPath(new URL('../phone', import.meta.url)), shots = process.argv[2] || '/tmp/mingchat-phone';
const types = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json' };
const srv = createServer((q,r)=>{ let p=q.url.split('?')[0].replace(/^\/mingchat\/app/,''); p=join(root,p); if(!existsSync(p)||statSync(p).isDirectory()) p=join(root,'index.html'); r.writeHead(200,{'content-type':types[extname(p)]||'application/octet-stream'}); r.end(readFileSync(p)); }).listen(5198);
const topic = 'ming-test' + Math.random().toString(36).slice(2, 14) + 'x7q';
const ntfy = `https://ntfy.sh/${topic}`;
const history = async (want) => { for (let i = 0; i < 60; i++) { const t = (await (await fetch(`${ntfy}/json?poll=1&since=all`)).text()).trim(); const l = t ? t.split('\n').map(JSON.parse) : []; if (l.some(want)) return l; await new Promise((r) => setTimeout(r, 500)); } return []; };
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const b = await chromium.launch({ channel: 'chrome' }); const ctx = await b.newContext({ viewport: { width: 400, height: 780 }, colorScheme: 'dark' });
await ctx.grantPermissions(['notifications'], { origin: 'http://localhost:5198' });
let pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await pg.goto(`http://localhost:5198/mingchat/app/#t=${topic}`);
await pg.waitForSelector('#setup:not([hidden])');
ok((await pg.inputValue('#setup [name=topic]')) === topic, 'topic from #t= link prefilled');
ok(!pg.url().includes('#'), 'topic removed from the address');
await pg.screenshot({ path: `${shots}-setup.png` });
await pg.click('#setup [type=submit]');
await pg.waitForSelector('#chat:not([hidden])');
await pg.waitForSelector('#dot.on', { timeout: 10000 }); ok(true, 'connected to ntfy.sh');
// incoming from the computer
await fetch(ntfy, { method: 'POST', body: 'From the Mac: https://fourounces.live/mingchat/', headers: { Title: 'From Mac', Tags: 'computer' } });
await pg.waitForSelector('.msg.in', { timeout: 10000 }); ok(await pg.isVisible('.msg.in a[href="https://fourounces.live/mingchat/"]'), 'computer message on the left with its link');
// outgoing text
await pg.fill('#draft', 'hello from the phone ✓'); await pg.click('#send');
await pg.waitForSelector('.msg.out', { timeout: 8000 }).catch(async (e) => { console.log('ERRBOX:', await pg.textContent('#error'), 'ERRS:', errs.join(' / ')); throw e; }); 
const back = await history((m) => m.message === 'hello from the phone ✓');
const mine = back.find((m) => m.message === 'hello from the phone ✓');
ok(mine && mine.tags?.includes('phone') && !mine.tags?.includes('computer'), 'phone message reached ntfy tagged phone (desktop shows it as incoming)');
// a file with a caption
await pg.setInputFiles('#file', { name: 'shot.png', mimeType: 'image/png', buffer: readFileSync(`${root}/icons/icon-192.png`) });
await pg.waitForSelector('.msg.out img', { timeout: 30000 }).catch(async (e) => { console.log('ERRBOX:', await pg.textContent('#error'), 'ERRS:', errs.join(' / ')); throw e; }); ok(true, 'picture sent and shown');
// share target: a POST like Android's share sheet makes
await pg.evaluate(async () => { const f = new FormData(); f.append('text', 'shared text https://example.com'); f.append('files', new File([new Uint8Array([137,80,78,71])], 'share.png', { type: 'image/png' })); await navigator.serviceWorker.ready; await fetch('./share', { method: 'POST', body: f }); });
await pg.reload(); await pg.waitForSelector('#chat:not([hidden])');
await pg.waitForFunction(() => [...document.querySelectorAll('.msg.out .text')].some((t) => t.textContent.includes('shared text')), null, { timeout: 15000 });
ok(true, 'share target: shared file + text sent');
const after = await history((m) => m.attachment?.name === 'share.png');
ok(after.some((m) => m.attachment?.name === 'share.png' && m.message === 'shared text https://example.com'), 'shared file arrived on ntfy with its caption');
// push while the app is closed (as when the phone is locked)
await pg.goto('about:blank');
const payload = { event: 'message', subscription_id: ntfy, message: { id: 'pushTest1', time: Math.floor(Date.now()/1000), event: 'message', topic, message: 'pushed https://example.org/x', tags: ['computer'] } };
const own = { event: 'message', subscription_id: ntfy, message: { id: 'pushTest2', time: Math.floor(Date.now()/1000), event: 'message', topic, message: 'my own', tags: ['phone'] } };
const worker = ctx.serviceWorkers().find((w) => w.url().includes('/mingchat/app/sw.js'));
await worker.evaluate(async ([a, b]) => { await self.mingchatPush(a); await self.mingchatPush(b); }, [payload, own]);
const sw = worker;
const notes = await sw.evaluate(async () => (await self.registration.getNotifications()).map((n) => ({ body: n.body, tag: n.tag, data: n.data })));
ok(notes.some((n) => n.body === 'pushed https://example.org/x' && n.data.link === 'https://example.org/x'), 'app closed: push from the computer shows a notification that opens its link');
ok(!notes.some((n) => n.body === 'my own' || n.tag === 'quiet'), 'our own message coming back shows no notification');
pg = await ctx.newPage(); await pg.goto('http://localhost:5198/mingchat/app/'); await pg.waitForSelector('#chat:not([hidden])');
await pg.waitForFunction(() => [...document.querySelectorAll('.msg.in .text')].some((t) => t.textContent.includes('pushed')), null, { timeout: 5000 });
ok(true, 'reopening the app shows the pushed message');
await pg.waitForSelector('#dot.on', { timeout: 10000 }); ok(true, 'reopened app reconnects (green dot)');
await pg.waitForSelector('#notify:not([hidden])', { timeout: 10000 }); ok(true, 'Turn on notifications offered while push is off');
await pg.screenshot({ path: `${shots}-chat.png` });
await pg.click('#open-settings'); await pg.screenshot({ path: `${shots}-settings.png` });
const real = errs.filter((e) => !/incognito/.test(e)); ok(real.length === 0, 'no page errors' + (real.length ? ': ' + real.join(' | ') : ''));
await b.close(); srv.close();
