// Παράγει τα PNG από το icon.svg: node icons/render.js
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '../tests/helpers.js';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const svg = await readFile(here('icon.svg'), 'utf8');
const browser = await chromium.launch();
for (const [name, size, scale] of [
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['icon-maskable-512.png', 512, 0.86],
  ['apple-touch-icon.png', 180, 1],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const inner = size * scale;
  await page.setContent(
    `<style>body{margin:0;display:grid;place-items:center;height:100vh;background:#96a1a5}svg{width:${inner}px;height:${inner}px;display:block}</style>${svg}`,
  );
  await page.screenshot({ path: here(name) });
  await page.close();
}
await browser.close();
