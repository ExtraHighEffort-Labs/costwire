// Checks a copy of the demo made by demo-site.mjs: it is opened in a browser from plain files, and
// everything it answers has to be what the demo answers in Node, before and after changing things.
//
//   npm install --no-save playwright-core && npx playwright-core install chromium-headless-shell
//   node scripts/check-demo-site.mjs FOLDER [--at /costwire/demo]
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { toJson } from '../src/app/json.mjs';
import { demoBox } from '../src/demo/demo.mjs';
import { Download, findRoute, readQuery, ROUTE_LIST } from '../src/server/api.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const { values: { at: AT }, positionals: [folder] } = parseArgs({ allowPositionals: true, options: { at: { type: 'string', default: '/costwire/demo' } } });
const ROOT = path.resolve(folder ?? '');
const { NOW } = await import(`data:text/javascript,${encodeURIComponent(readFileSync(path.join(ROOT, 'package.js'), 'utf8'))}`);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

// A server that knows nothing but files.
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://here');
  let file = path.join(ROOT, decodeURIComponent(pathname).slice(AT.length));
  if (!pathname.startsWith(`${AT}/`) || !file.startsWith(ROOT)) return res.writeHead(404).end();
  try {
    if (statSync(file).isDirectory()) file = path.join(file, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
  return undefined;
});
await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
const origin = `http://127.0.0.1:${server.address().port}`;

// ---- The demo in Node, asked without a server ------------------------------------------------

const box = demoBox({ now: NOW });
async function here(method, address, body = null) {
  const { pathname, searchParams } = new URL(`/api/v1${address}`, 'http://demo');
  const { route, values } = findRoute(method, pathname);
  try {
    const answer = await route.run({ app: box.app, query: readQuery(searchParams, route.query), body: body && structuredClone(body), ...values });
    // Only the host platform differs between the native and in-browser demos.
    if (pathname === '/api/v1/desktop' && answer.platform === process.platform) answer.platform = 'browser';
    return answer instanceof Download ? { status: 200, text: Buffer.from(answer.body).toString('latin1') } : { status: 200, text: toJson(answer ?? { ok: true }) };
  } catch (err) {
    return { status: err.status ?? 500, text: err.message };
  }
}

// ---- What is asked ---------------------------------------------------------------------------

const list = async (address, pick) => pick(JSON.parse((await here('GET', address)).text));
const ids = {
  project: await list('/projects', (a) => a.projects.map((p) => p.key)), account: await list('/accounts?archived=1', (a) => a.map((x) => x.uid)), budget: await list('/budgets', (a) => a.map((b) => b.uid)),
  investigated: await list('/alerts', (a) => a.open.filter((x) => x.kind === 'spike' || x.kind === 'step').map((x) => x.id)),
  alert: await list('/alerts', (a) => [...a.open, ...a.past].map((x) => x.id)), record: await list('/records', (a) => a.records.filter((r) => r.id).slice(0, 25).map((r) => r.id)), source: await list('/mapping', (a) => a.sources.map((s) => s.id)),
  expense: await list('/expenses', (a) => a.expenses.map((e) => e.uid)), provider: await list('/accounts?archived=1', (a) => [...new Set(a.map((x) => x.provider))]),
};
const { periods, reports, classes } = await list('/choices', (a) => a);
const CUTS = ['project', 'provider', 'account', 'source', 'item', 'environment', 'kind', 'class', 'category', 'expense'];
/** What cannot be answered, and is refused in the same words. */
const MISTAKES = new Set(['/spend?group=nothing', '/projects/prj_nothing', '/spend?month=2026-13']);
const questions = new Set([
  ...['/state', '/overview', '/choices', '/settings', '/mapping', '/mapping/changes', '/mapping/file', '/accounts', '/accounts?archived=1', '/imports', '/sync', '/credits', '/budgets', '/budgets?archived=1', '/expenses', '/revenue', '/alerts', '/rates', '/reports', '/backups'],
  ...periods.flatMap(({ id }) => [...CUTS.map((group) => `/spend?period=${id}&group=${group}&stack=1`), `/projects?period=${id}`, `/revenue?period=${id}`, `/records?period=${id}&offset=100`]),
  ...['2026-11', '2026-10', '2026-02'].map((month) => `/spend?month=${month}&group=provider&interval=week&stack=1`), '/spend?from=2026-12-01&to=2026-12-05&group=item', '/spend?method=month&group=project&stack=1', '/spend?expenses=spread&group=project',
  ...ids.project.flatMap((id) => [`/projects/${id}`, `/projects/${id}?period=12m`, `/projects/${id}?period=last_month`, `/spend?project=${id}&group=source`]),
  ...ids.account.flatMap((id) => [`/accounts/${id}`, `/spend?account=${id}&group=item&period=30d`, `/imports?account=${id}`]),
  ...ids.provider.map((id) => `/spend?provider=${id}&group=account&stack=1`), ...classes.map((c) => `/records?class=${c.id}`), ...ids.source.map((id) => `/spend?source=${id}&group=item`), ...ids.expense.map((id) => `/spend?expense=${id}&group=expense&period=12m`),
  ...ids.budget.map((id) => `/budgets/${id}`), ...ids.alert.map((id) => `/alerts/${id}/history`), ...ids.record.map((id) => `/records/${id}`),
  ...reports.flatMap(({ id }) => [`/reports/${id}?rows=200`, `/reports/${id}?period=last_month&basis=gross`, `/reports/${id}/file?format=json`, `/reports/${id}/file?format=csv`]),
  '/spend/changes', '/spend/changes?from=2026-12-15&to=2026-12-15&against=2026-12-14',
  ...ids.investigated.map((id) => `/alerts/${id}/investigation`),
  '/dashboard', '/planning', '/calendar', '/invoices', '/desktop', '/brief', '/brief/file?format=csv',
  ...MISTAKES,
]);
const [first, second] = ids.project;
const csv = 'Date,Description,Amount,Currency\n2026-12-01,Domain renewal,14.99,USD\n2026-12-03,Müller hosting,"1,204.50",EUR\n2026-12-04,Sticker sheet,8.00,USD\n';
const CHANGES = [
  ['POST', '/budgets', { name: 'Everything we run', scope: 'all', amount: '900', currency: 'USD', period: 'month' }],
  ['POST', '/projects', { name: 'Paper kite', description: 'Made in a browser tab.' }],
  ['PATCH', `/projects/${first}`, { name: 'Another name', color: 'teal' }],
  ['POST', '/projects/merge', { from: [second], into: first }],
  ['POST', '/mapping', { items: [`source:${ids.source[0]}`], to: [{ project: first, share: 60 }, { project: second, share: 40 }] }],
  ['POST', '/expenses', { name: 'Post box', amount: '12.34', currency: 'USD', period: 'month', startsOn: '2026-10-03', shares: [{ project: second }] }],
  ['POST', '/revenue', { name: 'A talk', type: 'income', amount: '250', currency: 'EUR', day: '2026-12-10', project: first }],
  ['PATCH', '/settings', { view: { currency: 'USD' } }],
  ['POST', '/imports/preview', { text: csv, file: 'costs.csv', service: 'Müller' }],
  ['POST', '/imports', { text: csv, file: 'costs.csv', service: 'Müller' }],
  ['POST', '/accounts', { provider: 'openai', name: 'x', values: { key: 'not-a-key' } }],
  ['POST', '/sync', {}],
];
/** What a demo does not do, wherever it runs. */
const REFUSED = new Set(['/accounts', '/sync']);

// ---- And whether it is the same --------------------------------------------------------------

let wrong = 0;
const outside = [];
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const context = await browser.newContext({ timezoneId: 'America/Los_Angeles', locale: 'en-US' });
  context.on('request', (r) => { if (!r.url().startsWith(origin) && !/^(blob|data):/.test(r.url())) outside.push(r.url()); });
  const page = await context.newPage();
  page.on('pageerror', (err) => { wrong += 1; console.log(`The page had an error: ${err.message}`); });
  page.on('console', (msg) => { if (msg.type() === 'error') console.log(msg.text().slice(0, 250)); });
  const began = performance.now();
  await page.goto(`${origin}${AT}/`);
  await page.waitForSelector('h1');
  console.log(`Started in ${Math.round(performance.now() - began)} ms.`);

  const compare = async (asked, right) => {
    const theirs = await page.evaluate(async ({ all, base }) => {
      const answers = [];
      for (const [method, address, body] of all) {
        const res = await fetch(`${base}/api/v1${address}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
        const text = [...new Uint8Array(await res.arrayBuffer())].map((byte) => String.fromCharCode(byte)).join('');
        answers.push({ status: res.status, text });
      }
      return answers;
    }, { all: asked, base: AT });
    for (const [i, [method, address, body]] of asked.entries()) {
      const ours = await here(method, address, body);
      if (right && !right(ours.status, address)) throw new Error(`${method} ${address} was answered with ${ours.status} ${ours.text}`);
      const same = ours.status === theirs[i].status && (ours.status === 200 ? Buffer.from(theirs[i].text, 'latin1').toString() === (address.includes('/file') ? Buffer.from(ours.text, 'latin1').toString() : ours.text) : theirs[i].text.length > 0 && JSON.parse(Buffer.from(theirs[i].text, 'latin1').toString()).error === ours.text);
      if (same) continue;
      wrong += 1;
      console.log(`${method} ${address}\n  Node:    ${ours.status} ${ours.text.slice(0, 200)}\n  browser: ${theirs[i].status} ${theirs[i].text.slice(0, 200)}`);
    }
    return asked.length;
  };
  const reads = [...questions].map((address) => ['GET', address]);
  const known = new Set(reads.map(([, address]) => findRoute('GET', new URL(`/api/v1${address}`, 'http://demo').pathname).route.pattern));
  // The list of providers says how this computer keeps keys, and a backup needs files.
  const missed = ROUTE_LIST.filter((r) => r.method === 'GET' && !known.has(r.path.slice(7)) && !['/providers', '/backups/:name/file'].includes(r.path.slice(7)));
  if (missed.length) throw new Error(`Nothing asks ${missed.map((r) => r.path).join(', ')}.`);
  // Two that refuse something for the same silly reason would agree as well.
  let count = await compare(reads, (status, address) => (MISTAKES.has(address) ? status >= 400 && status < 500 : status === 200));
  count += await compare(CHANGES, (status, address) => status === (REFUSED.has(address) ? 403 : 200));
  count += await compare(reads); // everything again, now that things have changed
  // Open the same example the public quick start describes, then discard it.
  await page.goto(origin + AT + '/simulate/');
  await page.getByRole('button', { name: 'First month', exact: true }).click();
  const total = page.locator('.impact-income .wire-total');
  const original = await total.textContent();
  await page.getByRole('slider', { name: 'Preview price change' }).fill('25');
  await page.locator('.impact-income p').filter({ hasText: '349.56' }).waitFor();
  await page.getByRole('button', { name: 'Discard preview' }).click();
  await page.waitForFunction((value) => document.querySelector('.impact-income .wire-total')?.textContent === value, original);
  console.log('Price preview and discard matched the example.');
  // Use only the built-in fictional workspace for the public release pictures.
  if (process.env.DEMO_PICTURES) {
    const output = process.env.DEMO_PICTURES;
    mkdirSync(output, { recursive: true });
    for (const [name, width, height, scale] of [['demo', 1002, 600, 2], ['demo-small', 390, 580, 2], ['overview', 1280, 850, 1], ['month', 1504, 786, 1]]) {
      for (const theme of name === 'month' ? ['light'] : ['light', 'dark']) {
        const shot = await browser.newPage({
          viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme,
          reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-US',
        });
        try {
          await shot.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
          await shot.addInitScript(value => localStorage.setItem('costwire:theme', value), theme);
          await shot.goto(origin + AT + '/');
          await shot.locator('.insight-stack').waitFor();
          await shot.evaluate(() => document.fonts.ready);
          await shot.waitForLoadState('networkidle');
          if (name === 'overview') {
            await shot.screenshot({ path: path.join(output, name + '-' + theme + '.png'), animations: 'disabled' });
          } else {
            const session = await shot.context().newCDPSession(shot);
            const { data } = await session.send('Page.captureScreenshot', { format: 'webp', quality: 94 });
            const file = name + (theme === 'dark' ? '-dark' : '') + '.webp';
            writeFileSync(path.join(output, file), Buffer.from(data, 'base64'));
          }
        } finally {
          await shot.close();
        }
      }
    }
  }
  console.log(`${count} answers compared, ${wrong} different. Asked of other computers: ${outside.length ? outside.join(', ') : 'nothing'}.`);
} finally {
  await browser.close();
  server.close();
  await box.close();
}
if (wrong || outside.length) process.exitCode = 1;
