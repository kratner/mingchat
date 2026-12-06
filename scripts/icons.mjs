// Builds MingChat's icons from branding/mingchat.svg (the Four Ounces product-icon grid: 128, tile radius 28,
// stroke 10, cream glyph on its own ground; ochre #7A4E12, cream at 6.0:1).
//
//   node scripts/icons.mjs        (npm run icons)
//
// Writes:
//   branding/app-icon-1024.png        824 px tile centred on a 1024 canvas (Apple's icon grid)
//   src-tauri/icons/tray-template.png  44 px black glyph for the menu bar (a template image macOS recolours)
//   src-tauri/icons/*                  every app icon size, from the 1024 PNG, by `tauri icon`
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const svg = readFileSync(path.join(root, 'branding/mingchat.svg'), 'utf8');
const tile = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<title>.*?<\/title>/, '');

const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <g transform="translate(100 100) scale(${824 / 128})">${tile}</g></svg>`;
const appIconPath = path.join(root, 'branding/app-icon-1024.png');
writeFileSync(appIconPath, new Resvg(appIcon, { fitTo: { mode: 'width', value: 1024 } }).render().asPng());
console.log('wrote branding/app-icon-1024.png');

// Menu bar: just the glyph (no tile), black, cropped to the live area 24..104 with a little air.
// The front bubble masks the back one, so its fill is black too (one solid shape reads better at 22 pt).
const glyph = tile.replace(/<rect[^>]*\/>/, '').replace(/#F4EAD5/g, '#000').replace(/fill="#7A4E12"/g, 'fill="#fff"');
const tray = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 92 92">
  <defs><mask id="m"><rect x="0" y="0" width="128" height="128" fill="#fff"/>
  <path d="M34 52 H74 Q84 52 84 62 V82 Q84 92 74 92 H50 L34 104 V92 Q24 92 24 82 V62 Q24 52 34 52 Z" fill="#000" stroke="#000" stroke-width="2"/></mask></defs>
  <g fill="none" stroke="#000" stroke-width="11" stroke-linecap="round" stroke-linejoin="round">
    <path mask="url(#m)" d="M54 44 V34 Q54 24 64 24 H94 Q104 24 104 34 V58 Q104 68 94 68"/>
    <path d="M34 52 H74 Q84 52 84 62 V82 Q84 92 74 92 H50 L34 104 V92 Q24 92 24 82 V62 Q24 52 34 52 Z"/></g></svg>`;
void glyph;
writeFileSync(path.join(root, 'src-tauri/icons/tray-template.png'),
  new Resvg(tray, { fitTo: { mode: 'width', value: 44 } }).render().asPng());
console.log('wrote src-tauri/icons/tray-template.png');

execFileSync('npx', ['tauri', 'icon', appIconPath], { cwd: root, stdio: 'inherit' });
for (const d of ['android', 'ios']) rmSync(path.join(root, 'src-tauri/icons', d), { recursive: true, force: true });
