// Makes docs/images/demo.gif: someone finds out why a day was expensive. It is a real visit to the
// demo with real clicks. scripts/with-demo.mjs says what it needs, and ffmpeg makes the file.
//
//   node scripts/demo-gif.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openBrowser, openPage, ROOT, withDemo } from './with-demo.mjs';

const RATE = 15; // pictures per second while something moves
const SIZE = { width: 940, height: 600 };
const OUT = path.join(path.resolve(process.env.OUT ?? path.join(ROOT, 'docs', 'images')), 'demo.gif');

const folder = mkdtempSync(path.join(tmpdir(), 'costwire-gif-'));
const pictures = [];

async function visit({ address }, browser) {
  const page = await openPage(browser, { address, mode: 'costs', scale: 1.5, ...SIZE }, { bypassCSP: true });
  const calm = async () => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(250); };
  const place = async (where) => page.locator(where).first().boundingBox();
  const row = (text) => `.page tbody tr:has-text("${text}")`;

  // A browser without a window shows no pointer, so the page gets one, on top of everything.
  let at = { x: 560, y: 420 };
  const point = (press = false) => page.evaluate(([x, y, size]) => {
    let el = document.querySelector('#pointer');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'pointer', popover: 'manual' });
      el.style.cssText = 'position:fixed;inset:0 auto auto 0;width:24px;height:30px;margin:0;padding:0;border:0;overflow:visible;background:none;pointer-events:none;transform-origin:2px 2px';
      el.innerHTML = '<svg viewBox="0 0 24 30" width="24" height="30" style="display:block"><path d="M2 2v22l5.6-5.2 3.6 8.4 4.2-1.8-3.6-8.2H20z" fill="#111113" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
      document.body.append(el);
    }
    el.style.transform = `translate(${x - 2}px, ${y - 2}px) scale(${size})`;
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
  }, [at.x, at.y, press ? 0.82 : 1]);

  const take = async (seconds, press) => {
    await point(press);
    const file = `${String(pictures.length).padStart(4, '0')}.png`;
    await page.screenshot({ path: path.join(folder, file) });
    pictures.push({ file, seconds });
  };
  /** Several pictures of one movement: `step` gets how far it is, from 0 to 1. */
  const move = async (seconds, step) => {
    const count = Math.round(seconds * RATE);
    for (let i = 1; i <= count; i++) {
      const x = i / count;
      await step(x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
      await take(1 / RATE);
    }
  };
  const go = (seconds, to) => {
    const from = at;
    return move(seconds, async (way) => {
      at = { x: from.x + (to.x - from.x) * way, y: from.y + (to.y - from.y) * way };
      await page.mouse.move(at.x, at.y);
    });
  };
  /** Into a place on the page: 0.5 is its middle. */
  const into = async (where, across = 0.5) => { const b = await place(where); return { x: b.x + b.width * across, y: b.y + b.height / 2 + 3 }; };
  const click = async () => {
    await take(0.12, true);
    await page.mouse.down();
    await page.mouse.up();
    await calm();
  };

  await page.mouse.move(at.x, at.y);
  await calm();
  await take(1.4);
  await go(0.8, await into('.segments label:has-text("Per day")'));
  await click();
  await take(0.5);
  const plot = await place('.figure .plot svg[role=img]');
  const axis = 47; // the amounts at the left
  await go(0.9, { x: plot.x + axis + ((plot.width - axis) / 31) * 14.5, y: plot.y + plot.height * 0.55 });
  await take(1.5);
  await click();
  await take(2);
  await go(0.9, await into('main a:text-is("Projects"), .page a:text-is("Projects")'));
  await click();
  await take(1.1);
  await go(0.7, await into(`${row('Clayframe')} a`, 0.7));
  await take(0.7);
  await click();
  await take(1);
  const far = Math.max(0, Math.round((await place(row('OpenAI'))).y - SIZE.height + 190));
  let done = 0;
  await move(0.7, async (way) => { const to = Math.round(far * way); await page.mouse.wheel(0, to - done); done = to; await page.waitForTimeout(60); });
  await go(0.7, await into(row('OpenAI'), 0.42));
  await take(3);
}

const browser = await openBrowser();
try {
  await withDemo((demo) => visit(demo, browser));
  // ffmpeg forgets how long the last picture stays unless the picture is named once more.
  writeFileSync(path.join(folder, 'list.txt'), `${pictures.map(({ file, seconds }) => `file '${file}'\nduration ${seconds.toFixed(4)}\n`).join('')}file '${pictures.at(-1).file}'\n`);
  const made = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-i', path.join(folder, 'list.txt'), '-vf', 'split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-fps_mode', 'vfr', '-loop', '0', OUT], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(made.stderr || 'ffmpeg is not there');
  console.log(`demo.gif: ${pictures.length} pictures, ${pictures.reduce((sum, p) => sum + p.seconds, 0).toFixed(1)} s, ${Math.round(statSync(OUT).size / 1024)} KB`);
} finally {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
}
