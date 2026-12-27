// Takes the pictures in docs/images from the demo, so they always show what CostWire really looks
// like. scripts/with-demo.mjs says what it needs.
//
//   node scripts/pictures.mjs            all of them
//   node scripts/pictures.mjs overview   those with this in their name
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openBrowser, openPage, ROOT, tidy, withDemo } from './with-demo.mjs';

const OUT = path.resolve(process.env.OUT ?? path.join(ROOT, 'docs', 'images'));

const both = (name, rest) => ['light', 'dark'].map((theme) => ({ name: `${name}-${theme}`, theme, ...rest }));
const PICTURES = [
  ...both('overview', { path: () => '/' }),
  ...both('simulate', { path: () => '/simulate' }),
  ...both('project', { path: ({ project }) => `/projects/${project('Inkwren')}` }),
  ...both('spend', { path: () => '/spend?from=2026-12-15&to=2026-12-15' }),
  ...both('connect', { path: () => '/accounts/connect' }),
  ...both('accounts', { path: () => '/accounts' }),
  ...both('assign', { path: () => '/projects/assign' }),
  ...both('budgets', { path: () => '/budgets' }),
  ...both('alerts', { path: () => '/alerts' }),
  // A day that DeepSeek does not report, with the readings it was worked out from.
  ...both('line', { path: ({ account }) => `/spend?view=lines&account=${account('DeepSeek')}`, click: 'tbody tr:nth-child(2) a' }),
];

mkdirSync(OUT, { recursive: true });
const browser = await openBrowser();
try {
  await withDemo(async ({ address, ids }) => {
    for (const { name, theme, path: where, click } of PICTURES.filter((p) => p.name.includes(process.argv[2] ?? ''))) {
      const page = await openPage(browser, { address, path: where(ids), theme, width: 1280, height: 850 });
      if (click) {
        await page.click(click);
        await tidy(page);
      }
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      console.log(`${name}.png`);
      await page.context().close();
    }
  });
} finally {
  await browser.close();
}
