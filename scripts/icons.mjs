// Draws the PNG icons from public/icon.svg. Browsers want them for an installed app; everything
// else uses the drawing itself. Needs playwright-core and its headless shell, which CostWire does
// not depend on:
//
//   npm install --no-save playwright-core && npx playwright-core install chromium-headless-shell
//   node scripts/icons.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const folder = path.resolve(import.meta.dirname, '../public');
const drawing = readFileSync(path.join(folder, 'icon.svg'), 'utf8');
// Systems cut a "maskable" icon to a shape of their own, so its corners are filled and the logo stays in the middle.
const square = drawing.replace(/ rx="[^"]*"/, '');

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  for (const [name, size, svg] of [['icon-192.png', 192, drawing], ['icon-512.png', 512, drawing], ['icon-maskable-512.png', 512, square], ['apple-touch-icon.png', 180, square]]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(folder, name), omitBackground: true });
  }
} finally {
  await browser.close();
}
