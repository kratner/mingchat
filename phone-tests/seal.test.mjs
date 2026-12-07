// The JavaScript half of the mc1 format check: the same vector as src-tauri/src/seal.rs's tests, so the computer
// and the phone stay able to read each other. Run: npm run test:seal (no network).
import * as s from '../phone/seal.js';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PLAIN = '{"v":1,"from":"computer","text":"hello https://fourounces.live/"}';
const SEALED = 'mc1:AAECAwQFBgcICQoLPCCgOf_U7jnrM_jmk9NaDuy790GEHi1eFEWR4GUdIogjeMuQw64y8ADQD56yqAdegSwS4i-4wL9MuUZwbobazI1YRVNvZRp_AEmh0E5tXskG';

const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) process.exitCode = 1;
};
const throws = async (p) => p.then(() => false, () => true);

const nonce = Uint8Array.from({ length: 12 }, (_, i) => i);
ok(s.PREFIX + s.toB64url(await s._sealRaw(KEY, new TextEncoder().encode(PLAIN), nonce)) === SEALED, 'matches the Rust vector');
ok((await s.open(KEY, SEALED)).text === 'hello https://fourounces.live/', 'opens the Rust vector');

const k = s.newKey();
ok(s.keyProblem(k) === null && s.keyProblem('short') !== null && s.keyProblem('') !== null, 'keys are checked');
const e = { v: 1, from: 'phone', text: 'caption ✓', name: 'shot.png', mime: 'image/png' };
const a = await s.seal(k, e);
ok(a !== (await s.seal(k, e)), 'a new nonce every time');
ok(JSON.stringify(await s.open(k, a)) === JSON.stringify(e), 'round trip');
ok(await throws(s.open(s.newKey(), a)), 'a different key is refused');
const flipped = a.slice(0, -2) + (a.at(-2) === 'A' ? 'B' : 'A') + a.at(-1);
ok(await throws(s.open(k, flipped)), 'a changed message is refused');
const f = await s.sealFile(k, new TextEncoder().encode(JSON.stringify({ v: 1, from: 'phone', text: 'x' })));
ok(await throws(s.open(k, s.PREFIX + s.toB64url(f))), 'a file is not accepted as a message');
ok(new TextDecoder().decode(await s.openFile(k, f)).includes('"x"'), 'files round trip');

// The safety code: the same vector as safetyCode() in src/App.tsx (checked by hand with Python's hashlib too).
ok((await s.safetyCode(KEY)) === '8726 4955', 'safety code matches the vector');
ok((await s.safetyCode(k)) !== (await s.safetyCode(s.newKey())), 'different keys give different codes');
