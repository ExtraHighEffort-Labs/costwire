// Every page there is, drawn and looked through: with the demo in it, with nothing in it yet, and
// as a copy that can only be looked at.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openFiles } from '../../src/server/files.mjs';
import { demoBox } from '../../src/demo/demo.mjs';
import { testApp } from '../helpers/app.mjs';
import { nameOf, openPage } from '../helpers/browser.mjs';
import { lint } from '../helpers/lint.mjs';

const NOW = '2026-12-18T15:30:00Z';
const START = ['/', '/spend', '/projects', '/projects/assign', '/projects/changes', '/accounts', '/accounts?view=credits', '/accounts/connect', '/accounts/import', '/costs', '/revenue', '/budgets', '/alerts', '/reports', '/settings', '/settings/currency', '/settings/counting', '/settings/alerts', '/settings/data', '/settings/about'];
const PATTERNS = [...readFileSync('public/app/main.js', 'utf8').matchAll(/^ {2}\['(\/[^']*)', \w+\],$/gm)].map((m) => m[1]);

/** Spend can be looked at in thousands of ways: these are the same one with other things in it. */
const kindOf = (to) => {
  const { pathname, searchParams } = new URL(to, 'http://page');
  return `${pathname}?${[...searchParams.keys()].sort().join('&')}`;
};

/** Follow every link there is, a few of each kind. Fails with a list of what is wrong, and where. */
async function walk(page) {
  const wrong = new Map();
  const known = new Set(START);
  const kinds = new Map();
  for (const at of known) {
    await page.open(at);
    const found = lint(page);
    if (page.title === 'Nothing here') found.push('A link leads here, and there is nothing');
    for (const text of found) wrong.set(text, [...(wrong.get(text) ?? []), at]);
    for (const link of page.document.querySelectorAll('a[href]')) {
      const to = link.getAttribute('href');
      if (known.has(to) || !to.startsWith('/') || /^\/(api|demo)(\/|$)/.test(to) || link.hasAttribute('download')) continue;
      const kind = kindOf(to);
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      if (kinds.get(kind) <= 2) known.add(to);
    }
  }
  assert.deepEqual([...wrong].map(([text, where]) => `${text} (${where.slice(0, 3).join(', ')}${where.length > 3 ? ` and ${where.length - 3} more` : ''})`), []);
  assert.deepEqual(page.server.errors, []);
  assert.deepEqual(page.document.left, [], 'no page loads another one');
  return known;
}
const visited = (known) => PATTERNS.filter((pattern) => ![...known].some((at) => new RegExp(`^${pattern.replace(/:\w+/g, '[^/]+')}$`).test(at.split('?')[0])));

test('every page of the demo is sound, and every link leads somewhere', async (t) => {
  assert.ok(PATTERNS.length > 20, 'the addresses are read from main.js');
  const page = await openPage(t, { demo: demoBox({ now: NOW }) });
  assert.equal(page.title, 'Overview');
  const known = await walk(page);
  assert.deepEqual(visited(known), [], 'addresses that nothing leads to');
  assert.ok(page.asked.every((a) => a.startsWith('GET ')), 'looking around changes nothing');
});

test('every page works before there is anything to show', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), demo: demoBox({ now: NOW }) });
  assert.equal(page.title, 'Welcome');
  await walk(page);
  assert.ok(page.asked.every((a) => a.startsWith('GET ')));
});

test('a copy that is only to be looked at offers nothing to change', async (t) => {
  const page = await openPage(t, { demo: demoBox({ now: NOW, readOnly: true }) });
  const known = await walk(page);
  // What is left to press only changes what is shown, or keeps a copy of it.
  const words = /\b(add|save|connect|remove|delete|edit|merge|assign|archive|dismiss|snooze|undo|read now|pause|disconnect|reset|restore|encrypt)\b/i;
  const offers = new Set();
  for (const at of [...known].filter((to) => !to.startsWith('/spend?'))) {
    await page.open(at);
    for (const name of page.all('button').map(nameOf)) if (words.test(name)) offers.add(name);
  }
  assert.deepEqual([...offers].sort(), ['Pause flow', 'Save or print']);
  // Pausing the diagram is a browser preference. It must never pause a cost.
  await page.open('/');
  await page.click('button', 'Pause flow');
  assert.ok(page.has('button', 'Animate flow'));
  assert.ok(page.asked.every((request) => request.startsWith('GET ')));
});

test('everything the page asks for is there', () => {
  const files = openFiles('public');
  const missing = [];
  const known = new Set();
  const need = (from, address) => {
    const url = new URL(address, `http://page${from}`).pathname;
    if (known.has(url)) return;
    known.add(url);
    if (!files.has(url)) missing.push(`${url} (from ${from})`);
    else if (/\.m?js$/.test(url)) {
      const text = readFileSync(url.startsWith('/engine/') ? `src${url}` : `public${url}`, 'utf8');
      for (const m of text.matchAll(/^(?:import|export)\b[^'"]*?from ?['"]([^'"]+)['"]|^import ?['"]([^'"]+)['"]/gm)) need(url, m[1] ?? m[2]);
      if (url.startsWith('/vendor/')) for (const m of text.matchAll(/from"([^"]+)"/g)) need(url, m[1]);
    } else if (url.endsWith('.css')) {
      for (const m of readFileSync(`public${url}`, 'utf8').matchAll(/url\(["']?(?!data:)([^)"']+)["']?\)/g)) need(url, m[1]);
    }
  };
  for (const m of readFileSync('public/index.html', 'utf8').matchAll(/(?:href|src)="([^"]+)"/g)) need('/', m[1]);
  for (const icon of JSON.parse(readFileSync('public/app.webmanifest', 'utf8')).icons) need('/app.webmanifest', icon.src);
  assert.deepEqual(missing, []);
  assert.ok(known.has('/vendor/preact.js') && known.has('/engine/money.mjs') && known.has('/fonts/manrope-latin.woff2'), 'the list goes all the way down');
  assert.ok([...known].every((url) => !/^https?:/.test(url)));
});
