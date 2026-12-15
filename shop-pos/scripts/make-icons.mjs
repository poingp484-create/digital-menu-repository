// Generates the application icons (PNG + Windows ICO) from SVG artwork.
// Rasterising uses Chromium via Playwright; the generated files are committed, so this only runs when the artwork changes.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icons');
fs.mkdirSync(out, { recursive: true });

const receipt = `
  <path d="M168 120h176a16 16 0 0 1 16 16v248l-26-18-26 18-26-18-26 18-26-18-26 18-26-18-26 18V136a16 16 0 0 1 16-16z" fill="#f5f7fb"/>
  <rect x="196" y="164" width="120" height="16" rx="8" fill="#9fb0c9"/>
  <rect x="196" y="204" width="84" height="14" rx="7" fill="#c7d2e3"/>
  <rect x="196" y="236" width="104" height="14" rx="7" fill="#c7d2e3"/>
  <rect x="196" y="290" width="120" height="22" rx="11" fill="#1f3556"/>`;

const art = {
  server: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22395c"/><stop offset="1" stop-color="#0f1c30"/></linearGradient></defs>
    <rect x="16" y="16" width="480" height="480" rx="108" fill="url(#g)"/>
    ${receipt}
    <circle cx="384" cy="384" r="70" fill="#0f1c30"/>
    <rect x="338" y="346" width="92" height="30" rx="8" fill="#3a5f96"/>
    <rect x="338" y="392" width="92" height="30" rx="8" fill="#3a5f96"/>
    <circle cx="410" cy="361" r="6" fill="#34d399"/><circle cx="410" cy="407" r="6" fill="#34d399"/>
  </svg>`,
  terminal: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a5f96"/><stop offset="1" stop-color="#1f3556"/></linearGradient></defs>
    <rect x="16" y="16" width="480" height="480" rx="108" fill="url(#g)"/>
    ${receipt}
  </svg>`,
};

const SIZES = [16, 24, 32, 48, 64, 128, 256];

function ico(pngs) {
  // ICO with PNG-compressed images (supported since Windows Vista).
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const dir = Buffer.alloc(16 * pngs.length);
  let offset = 6 + dir.length;
  pngs.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o); dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2); dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(data.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, svg] of Object.entries(art)) {
  fs.writeFileSync(path.join(out, `${name}.svg`), svg);
  const pngs = [];
  for (const size of [...SIZES, 512]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    const data = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    if (size === 512) fs.writeFileSync(path.join(out, `${name}.png`), data);
    else pngs.push({ size, data });
  }
  fs.writeFileSync(path.join(out, `${name}.ico`), ico(pngs));
  console.log(`icons: ${name}.png, ${name}.ico`);
}
await browser.close();
