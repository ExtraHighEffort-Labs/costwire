// Writes the demo as plain files, for a web host that can only send files. The demo on the website
// is made with this.
//
//   node scripts/demo-site.mjs FOLDER [--at /costwire/demo] [--now 2026-12-18T15:30:00Z]
//
//   FOLDER   where the files go. It has to be empty, or hold an earlier copy, which is replaced
//   --at     the address the folder will have on the website
//   --now    the moment the demo shows
//
// It is not a recording. CostWire itself runs in the browser of whoever opens it: the page as it
// is, and the program in a worker, with the SQLite that its authors compile for browsers. What
// Node would do is done by the small files in scripts/demo-site/. Nothing is asked over the
// network once it has started, and what someone changes is gone when they close the page.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { listAccounts, providerCatalog } from '../src/app/accounts-view.mjs';
import { listAlerts } from '../src/app/alerts.mjs';
import { listBudgets } from '../src/app/budgets.mjs';
import { listExpenses } from '../src/app/expenses.mjs';
import { listProjects } from '../src/app/project-page.mjs';
import { REPORTS } from '../src/app/reports.mjs';
import { listRevenue } from '../src/app/revenue.mjs';
import { openDemo } from '../src/demo/demo.mjs';
import { program } from './demo-site/program.mjs';
import { packageFiles } from './registry.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SQLITE = ['3.55.0-build1', 'sha512-2ajHNbyUy2uYQRSRJzHOV/AofeV2Cf0EuXg/3oCvlvJa7QXurx2BEn5YiDsCpnUcilXbtc178Tf5um1ZpYZ5BA=='];
/** What makes no sense on somebody else's website: a demo is not something to install. */
const LEFT_OUT = /^(index\.html|boot\.js|app\.webmanifest|icon-.*\.png)$/;
const POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

const { values: { at: AT, now: NOW }, positionals: [folder] } = parseArgs({ allowPositionals: true, options: { at: { type: 'string', default: '/costwire/demo' }, now: { type: 'string', default: '2026-12-18T15:30:00Z' } } });
if (!folder || !/^(\/[\w-]+)+$/.test(AT)) throw new Error('Say which folder the files should go to, and where the website will have it: node scripts/demo-site.mjs FOLDER --at /costwire/demo');
const OUT = path.resolve(folder);
if (existsSync(OUT) && readdirSync(OUT).length) {
  if (!existsSync(path.join(OUT, 'program', 'demo', 'demo.mjs'))) throw new Error(`${OUT} is not empty, and what is in it is not a copy of the demo.`);
  rmSync(OUT, { recursive: true });
}

const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const written = new Map();
const put = (name, data) => {
  const file = path.join(OUT, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  written.set(name, Buffer.byteLength(data));
};
const read = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

// ---- The program: the demo and the server, and whatever they import --------------------------

const PAGE = path.join(ROOT, 'public');
const pageFiles = new Map(readdirSync(PAGE, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name)).map((file) => [path.relative(PAGE, file).replaceAll(path.sep, '/'), readFileSync(file)])
  .filter(([name]) => !LEFT_OUT.test(name)));
/** Some files of the program are used in the page as well. */
const shared = [...pageFiles].filter(([name]) => name.endsWith('.js')).flatMap(([, data]) => [...data.toString().matchAll(/from '\/(engine\/[^']+)'/g)].map(([, name]) => name));
const { files, standIns } = program('server/server.mjs', 'demo/demo.mjs', ...shared);
for (const [name, text] of files) put(`program/${name}`, text);
for (const name of ['boot.js', 'globals.js', ...standIns]) put(name, read('scripts', 'demo-site', name));
put('package.js', `export const PACKAGE = ${JSON.stringify({ version })};\nexport const NOW = ${JSON.stringify(NOW)};\n`);
// Named one by one in the worker, they all come at once instead of one after the other.
put('server.js', read('scripts', 'demo-site', 'server.js').replace('/* every file of the program */', () => [...files.keys()].map((name) => `import './program/${name}';`).join('\n')));

const sqlite = await packageFiles('@sqlite.org/sqlite-wasm', SQLITE);
const [, api] = /from "\.\/(sqlite3-bundler-friendly-\w+\.mjs)"/.exec(sqlite.get('dist/index.mjs')) ?? [];
if (!api) throw new Error('SQLite for browsers is put together in another way now.');
put('sqlite/index.mjs', `export { t as default } from './${api}';\n`);
for (const name of [api, 'sqlite3.wasm', 'LICENSE.md']) put(`sqlite/${name}`, sqlite.bytes(`dist/${name}`));

// ---- The page --------------------------------------------------------------------------------

/** Our page asks for its files from the top of its own server. Here it lives further down. */
const lower = (text) => text
  .replace(/(from ')\/engine\//g, `$1${AT}/program/engine/`)
  .replace(/(from '|url\(|href="|src=")\/(?=(?:app|css|fonts|vendor|icon|apple|boot)\b)/g, `$1${AT}/`);

for (const [name, data] of pageFiles) put(name, /\.(js|css)$/.test(name) ? lower(data.toString()) : data);

const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`public/index.html no longer has ${from}`);
  return text.replace(from, () => to);
};
let page = lower(swap(read('public', 'index.html'), '<link rel="manifest" href="/app.webmanifest">\n', ''));
page = swap(page, '<title>CostWire</title>', `<meta http-equiv="Content-Security-Policy" content="${POLICY}">\n<meta name="robots" content="noindex">\n<title>CostWire</title>`);
// The app's marketing description can change independently of the demo.
const description = page.match(/<meta name="description" content="[^"]*">/)?.[0];
if (!description) throw new Error('The CostWire page needs a description.');
page = swap(page, description, '<meta name="description" content="Try CostWire with invented projects, costs and sales. Changes stay in this tab.">');
page = swap(page, '<div id="app"></div>', '<div id="app"></div>\n<p id="starting" class="no-script" role="status">Starting CostWire in this tab…</p>');
page = page.replace(/<noscript>.*<\/noscript>/, '<noscript><p class="no-script">The demo needs JavaScript, which is switched off in this browser.</p></noscript>');

// Every address is a folder with the same page in it, so that a link to it and a reload work.
const demo = openDemo({ now: NOW, readOnly: true });
const keys = (list, key) => list.map((one) => String(one[key]));
const { open, snoozed, dismissed, past } = listAlerts(demo);
const VALUES = {
  '/projects/:id': keys(listProjects(demo, {}).projects, 'key'), '/accounts/:id': keys(listAccounts(demo, { archived: true }), 'uid'), '/accounts/connect/:provider': keys(providerCatalog().providers, 'id'),
  '/costs/:id': keys(listExpenses(demo).expenses, 'uid'), '/revenue/:id': keys(listRevenue(demo), 'uid'), '/budgets/:id': keys(listBudgets(demo), 'uid'), '/alerts/:id': keys([open, snoozed, dismissed, past].flat(), 'id'),
  '/reports/:kind': Object.keys(REPORTS), '/settings/:section': [...read('public', 'app', 'pages', 'settings.js').match(/^const PARTS = (.*);$/m)[1].matchAll(/\['(\w+)'/g)].map(([, id]) => id).filter((id) => id !== 'general'),
};
await demo.close();
const routes = [...read('public', 'app', 'main.js').matchAll(/^ {2}\['(\/[^']*)', \w+\],$/gm)].map(([, route]) => route);
const addresses = routes.flatMap((route) => {
  if (!route.includes(':')) return [route];
  if (!VALUES[route]?.length) throw new Error(`Which pages does ${route} have?`);
  return VALUES[route].map((value) => route.replace(/:\w+$/, value));
});
for (const address of addresses) put(`${address.slice(1)}/index.html`.replace(/^\//, ''), page);

// ---- What belongs to it ----------------------------------------------------------------------

for (const name of ['LICENSE', 'NOTICE']) put(name, read(name));
put('THIRD-PARTY-NOTICES.md', `${read('THIRD-PARTY-NOTICES.md').replaceAll('`public/', '`').trimEnd()}\n\n## Only in this copy of the demo\n\nSQLite ${SQLITE[0]} for browsers, in \`sqlite/\`, from the package @sqlite.org/sqlite-wasm. SQLite is in the public domain, what is around it is licensed under the Apache License 2.0. See \`sqlite/LICENSE.md\`.\n`);

for (const [name] of written) {
  if (!/\.(m?js|css|html)$/.test(name) || name.startsWith('sqlite/')) continue;
  const text = readFileSync(path.join(OUT, name), 'utf8');
  const lost = /from 'node:[^']+'|(?:from '|url\(|href="|src=")\/(?!costwire\/demo\/)[a-z][^'")]*/.exec(text.replaceAll(`${AT}/`, '/costwire/demo/'));
  if (lost) throw new Error(`${name} still asks for something that is not there: ${lost[0]}`);
}
const sum = [...written.values()].reduce((a, b) => a + b, 0);
console.log(`${written.size} files, ${(sum / 1e6).toFixed(1)} MB, ${addresses.length} pages, in ${OUT}`);
