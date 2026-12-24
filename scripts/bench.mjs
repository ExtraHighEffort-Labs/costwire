// How long things take with a lot of data: node scripts/bench.mjs [small] [ten] [fifty] [million]
//
// It makes up charges and saves them in a temporary folder the way a sync does. Then it starts the
// server on them, asks what the pages ask, and writes the files. Nothing is sent anywhere, no provider
// is asked, and the folder is deleted at the end. The numbers are printed as a table for
// docs/performance.md. "small ten fifty" takes about half a minute, "million" one and a half.

import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAccount } from '../src/app/accounts.mjs';
import { makeBackup } from '../src/app/backups.mjs';
import { openApp } from '../src/app/context.mjs';
import { createExpense } from '../src/app/expenses.mjs';
import { createProject, matchProjects } from '../src/app/projects.mjs';
import { exportReport } from '../src/app/reports.mjs';
import { addDays, dayOf } from '../src/engine/days.mjs';
import { PROVIDERS } from '../src/providers/index.mjs';
import { readResult, waysIn } from '../src/providers/contract.mjs';
import { saveAnswer } from '../src/sync/run.mjs';

// Records a day = accounts × keys × items, so many records also mean many years.
const SIZES = {
  small: { providers: 1, accounts: 1, keys: 5, items: 3, projects: 5, records: 10_000 },
  ten: { providers: 10, accounts: 10, keys: 3, items: 1, projects: 20, records: 10_000 },
  fifty: { providers: 10, accounts: 50, keys: 3, items: 1, projects: 100, records: 100_000 },
  million: { providers: 10, accounts: 50, keys: 6, items: 3, projects: 100, records: 1_000_000 },
};
const WHO = ['openai', 'anthropic', 'twilio', 'deepseek', 'openrouter', 'elevenlabs', 'minimax', 'resend', 'vast', 'digitalocean'];
const ITEMS = ['input tokens', 'output tokens', 'cached input'];
const HOME = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Numbers that look random and are the same every time. */
function chance(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** One account's charges for every day of the range, in millionths of a dollar. */
function charges(size, n, days, from) {
  const random = chance(1000 + n);
  const entries = [];
  for (let k = 0; k < size.keys; k++) {
    const usual = Math.exp(random() * 5 - 4); // 2 cents to 3 dollars a day
    for (let d = 0; d < days; d++) for (const item of ITEMS.slice(0, size.items)) {
      const millionths = String(Math.max(1, Math.round(usual * (0.6 + 0.8 * random()) * 1e6))).padStart(7, '0');
      entries.push({ day: addDays(from, d), source: { kind: 'project', id: `key-${k}` }, item, unit: 'USD', amount: `${millionths.slice(0, -6)}.${millionths.slice(-6)}`, kind: 'usage', class: 'reported' });
    }
  }
  return entries;
}

function fill(folder, size) {
  const app = openApp({ dataDir: folder, env: {} });
  const now = app.now();
  const days = Math.ceil(size.records / (size.accounts * size.keys * size.items));
  const range = { from: addDays(dayOf(now), 1 - days), to: dayOf(now) };
  let spent = 0;
  for (let n = 0; n < size.accounts; n++) {
    const provider = WHO[n % size.providers];
    const id = app.store.write(() => {
      const row = createAccount(app, { provider, identity: `org-${n}`, state: 'verified' });
      app.store.insert('credentials', { account_id: row, store: 'demo', ref: String(row), fingerprint: `bench-${row}`, type: waysIn(PROVIDERS.get(provider))[0].type, hint: '', added_at: now.toISOString() });
      return row;
    });
    const sources = Array.from({ length: size.keys }, (_, k) => ({ kind: 'project', id: `key-${k}`, name: `App ${((n * size.keys + k) % size.projects) + 1}` }));
    const entries = charges(size, n, days, range.from);
    const start = performance.now();
    const result = readResult({ covered: [range], sources, entries }, { range, billing: PROVIDERS.get(provider).billing });
    app.store.write(() => saveAnswer(app.store, { id, provider }, result, { trigger: 'auto', range, started: now, now, requests: 1, deep: true }));
    spent += performance.now() - start;
  }
  for (let i = 1; i <= size.projects; i++) createProject(app, { name: `App ${i}` });
  matchProjects(app);
  for (let i = 1; i <= 10; i++) createExpense(app, { name: `Fixed cost ${i}`, amount: String(4 + i), currency: 'USD', period: 'month', startsOn: range.from });
  return { app, spent, days };
}

const freePort = () => new Promise((resolve) => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

/** What a process holds in memory right now, as the system counts it. */
function memoryOf(pid) {
  if (process.platform === 'win32') return Number(execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('","').at(-1).replace(/\D/g, '')) * 1024;
  return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) * 1024;
}

/** Start the real server on the folder and use it: how long until it answers, and how long its answers take. */
async function serve(folder, use) {
  const port = await freePort();
  const env = { ...process.env, COSTWIRE_PORT: String(port), COSTWIRE_DATA_DIR: folder, COSTWIRE_ENV_FILE: path.join(folder, 'none.env'), SYNC_INTERVAL_MINUTES: '0' };
  for (const name of ['COSTWIRE_ACCESS_TOKEN', 'COSTWIRE_CONTAINER', 'DASHBOARD_HOSTS']) delete env[name];
  const agent = new http.Agent({ keepAlive: true });
  const ask = (target) => new Promise((resolve) => {
    const start = performance.now();
    http.get({ host: '127.0.0.1', port, path: target, agent }, (res) => {
      let bytes = 0;
      res.on('data', (part) => { bytes += part.length; }).on('end', () => resolve({ status: res.statusCode, ms: performance.now() - start, bytes }));
    }).on('error', () => resolve({ status: 0 }));
  });
  const start = performance.now();
  const child = spawn(process.execPath, ['src/server.mjs'], { cwd: HOME, env, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  const gone = new Promise((resolve) => { child.once('exit', resolve); });
  try {
    while ((await ask('/')).status !== 200) {
      if (child.exitCode !== null || performance.now() - start > 60_000) throw new Error('the server did not start');
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
    return await use(ask, performance.now() - start, child.pid);
  } finally {
    agent.destroy();
    child.kill();
    await gone;
  }
}

const QUESTIONS = [
  ['Overview', '/api/v1/overview'],
  ['Projects', '/api/v1/projects'],
  ['This month by project', '/api/v1/spend?period=month&group=project&stack=1'],
  ['12 months by project', '/api/v1/spend?period=12m&group=project&stack=1'],
  ['Single charges of 12 months, one page', '/api/v1/records?period=12m'],
  ['Summary report of 12 months', '/api/v1/reports/summary?period=12m&rows=200'],
];

async function measure(name) {
  const size = SIZES[name];
  const folder = mkdtempSync(path.join(os.tmpdir(), 'costwire-bench-'));
  const rows = new Map();
  let app = null;
  try {
    const filled = fill(folder, size);
    app = filled.app;
    rows.set('Accounts, projects, days', `${size.accounts}, ${size.projects}, ${filled.days.toLocaleString('en-US')}`);
    rows.set('Check and save all records', `${Math.round(filled.spent).toLocaleString('en-US')} ms`);
    await app.close();
    app = null;
    rows.set('Size of the data', `${(statSync(path.join(folder, 'costwire.db')).size / 1e6).toFixed(1)} MB`);

    // Three starts, and the best of each: another program that is busy for a moment is not what is measured.
    const best = new Map();
    const keep = (what, ms) => best.set(what, Math.min(ms, best.get(what) ?? Infinity));
    for (let i = 0; i < 3; i++) await serve(folder, async (ask, ready, pid) => {
      keep('Start', ready);
      for (const [what, target] of QUESTIONS) {
        const first = await ask(target);
        if (first.status !== 200) throw new Error(`${what}: ${first.status}`);
        keep(what, first.ms);
        for (let n = 0; n < 3; n++) keep(`${what} again`, (await ask(target)).ms);
      }
      keep('Memory', memoryOf(pid));
    });
    const ms = (n) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));
    rows.set('Start', `${ms(best.get('Start'))} ms`);
    for (const [what] of QUESTIONS) rows.set(what, `${ms(best.get(what))} / ${ms(best.get(`${what} again`))} ms`);
    rows.set('Memory after these questions', `${Math.round(best.get('Memory') / 1e6)} MB`);

    app = openApp({ dataDir: folder, env: {} });
    let start = performance.now();
    const file = exportReport(app, 'records', { period: '12m', format: 'csv' });
    rows.set('Every charge of 12 months as CSV', `${Math.round(performance.now() - start).toLocaleString('en-US')} ms, ${(file.body.length / 1e6).toFixed(1)} MB`);
    start = performance.now();
    await makeBackup(app);
    rows.set('Backup', `${Math.round(performance.now() - start).toLocaleString('en-US')} ms`);
  } finally {
    await app?.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  return rows;
}

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : ['small', 'ten', 'fifty'];
const unknown = names.find((n) => !Object.hasOwn(SIZES, n));
if (unknown) {
  console.error(`There is no size called ${unknown}. There are: ${Object.keys(SIZES).join(', ')}.`);
  process.exit(2);
}
const results = [];
for (const name of names) {
  results.push(await measure(name));
  console.error(`${name}: done`);
}
console.log(`\n${os.cpus()[0].model.trim()}, ${os.type()} ${os.release()}, Node.js ${process.version}. Answers: the first one after a start / the same again.\n`);
console.log(`| | ${names.map((n) => `${SIZES[n].records.toLocaleString('en-US')} records`).join(' | ')} |`);
console.log(`| --- | ${names.map(() => '---:').join(' | ')} |`);
for (const what of results[0].keys()) console.log(`| ${what} | ${results.map((r) => r.get(what)).join(' | ')} |`);
