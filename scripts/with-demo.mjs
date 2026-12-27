// The demo at a fixed moment and a browser without a window, for the scripts that take pictures.
// The same code gives the same pictures, and there is never anything but invented data in them.
//
//   npm install --no-save playwright-core && npx playwright-core install chromium-headless-shell
//
// PLAYWRIGHT and CHROME say where those two are when they are somewhere else.
import { spawn } from 'node:child_process';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const MOMENT = '2026-12-18T15:30:00Z';
export const ROOT = path.resolve(import.meta.dirname, '..');

export const openBrowser = () => chromium.launch({ executablePath: process.env.CHROME, args: ['--hide-scrollbars', '--force-color-profile=srgb'] });

/**
 * Runs the demo for as long as `use` takes.
 *
 * @param {(demo: { address: string, ask: Function, ids: { project: (name: string) => string, account: (name: string) => string } }) => Promise<any>} use
 */
export async function withDemo(use) {
  const demo = spawn(process.execPath, [path.join(ROOT, 'bin', 'costwire.mjs'), 'demo', '--no-open', '--port', '0', '--now', MOMENT], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  try {
    const address = await new Promise((done, fail) => {
      demo.stdout.setEncoding('utf8').on('data', (text) => { const found = /http:\/\/localhost:\d+/.exec(text); if (found) done(found[0]); });
      demo.once('exit', (code) => fail(new Error(`The demo ended with ${code}.`)));
    });
    const ask = async (question) => (await fetch(`${address}/api/v1${question}`)).json();
    const [{ projects }, accounts] = await Promise.all([ask('/projects'), ask('/accounts')]);
    const ids = { project: (name) => projects.find((p) => p.name === name).key, account: (name) => accounts.find((a) => a.name === name).uid };
    return await use({ address, ask, ids });
  } finally {
    demo.removeAllListeners('exit');
    demo.kill();
  }
}

/** A page as in a picture: light or dark, nothing moving, nothing highlighted. */
export async function openPage(browser, { address, path: where = '/', theme = 'light', mode = 'auto', scale = 2, ...size }, more = {}) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC', ...more });
  await context.addInitScript(({ theme, mode }) => {
    if (location.protocol === 'http:') {
      localStorage.setItem('costwire:theme', theme);
      localStorage.setItem('costwire:workspace-mode', JSON.stringify(mode));
    }
  }, { theme, mode });
  const page = await context.newPage();
  page.on('pageerror', (err) => { throw err; });
  await page.goto(address + where, { waitUntil: 'networkidle' });
  await tidy(page);
  return page;
}

/** No empty strip where the scroll bar would be, and nothing highlighted by a pointer. */
export async function tidy(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => { document.documentElement.style.scrollbarGutter = 'auto'; document.activeElement?.blur(); scrollTo(0, 0); });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
}
