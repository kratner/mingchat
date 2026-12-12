#!/usr/bin/env node
// FILE: cli/phone.mjs
// phone: send a message or a file to your phone's MingChat, end-to-end encrypted (format mc1, ../phone/seal.js).
//   phone "text with https://links"   send text
//   phone -f shot.png ["caption"]     send a picture or any other file
//   echo text | phone                 send stdin
//   phone                             send the clipboard (macOS)
// Topic: ~/.config/phone/topic. Key: ~/.config/phone/key (MingChat writes it there when the topics match).
// Server: ntfy.sh. Installed as ~/.local/bin/phone by scripts/install-phone-command.sh.
import { readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { FILE_NAME, keyProblem, seal, sealFile } from '../phone/seal.js';

const dir = join(homedir(), '.config/phone');
const read = (f) => {
  try {
    return readFileSync(join(dir, f), 'utf8').trim();
  } catch {
    return '';
  }
};
const fail = (msg) => {
  console.error(`phone: ${msg}`);
  process.exit(1);
};

const topic = process.env.PHONE_TOPIC || read('topic');
const key = process.env.PHONE_KEY || read('key');
const server = (process.env.PHONE_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
if (!topic) fail(`no topic in ${dir}/topic`);
if (keyProblem(key)) fail(`no key in ${dir}/key: open MingChat once (it writes the key there when its topic is this one)`);

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.heic': 'image/heic', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/plain', '.mp4': 'video/mp4', '.mov': 'video/quicktime' };
const safeName = (n) => (n || 'file').replace(/[^A-Za-z0-9._-]/g, '_') || 'file';

async function post(init) {
  const r = await fetch(`${server}/${topic}`, { ...init, headers: { Title: process.platform === 'win32' ? 'From PC' : 'From Mac', Tags: 'computer', ...(init.headers || {}) } });
  if (!r.ok) fail(`the relay said ${r.status}: ${(await r.text()).trim()}`);
  return r.json();
}

async function sendFile(name, bytes, caption = '') {
  name = safeName(name);
  const mime = MIME[extname(name).toLowerCase()];
  const envelope = { v: 1, from: 'computer', text: caption.trim().slice(0, 1000), name, ...(mime ? { mime } : {}) };
  await post({ method: 'PUT', body: await sealFile(key, bytes), headers: { Filename: FILE_NAME, Message: await seal(key, envelope) } });
  console.log(`sent ${name}`);
}

const args = process.argv.slice(2);
if (args[0] === '-f') {
  if (!args[1]) fail('-f needs a file');
  let bytes;
  try {
    bytes = new Uint8Array(readFileSync(args[1]));
  } catch (e) {
    fail(`couldn't read ${args[1]}: ${e.message}`);
  }
  await sendFile(basename(args[1]), bytes, args.slice(2).join(' '));
} else {
  let text = args.join(' ');
  if (!text && !process.stdin.isTTY) text = readFileSync(0, 'utf8');
  else if (!text) text = execFileSync('pbpaste', { encoding: 'utf8' });
  text = text.trim();
  if (!text) fail('nothing to send');
  const body = await seal(key, { v: 1, from: 'computer', text });
  if (body.length > 4000) await sendFile('message.txt', new TextEncoder().encode(text), 'Long message, in the file');
  else {
    await post({ method: 'POST', body });
    console.log('sent');
  }
}
