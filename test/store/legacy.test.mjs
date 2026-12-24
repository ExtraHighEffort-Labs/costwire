import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findLegacy, importLegacy } from '../../src/store/legacy.mjs';
import { saveResult } from '../../src/store/ledger.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { addDecimals } from '../helpers/provider.mjs';
import { dollars, spent, testApp } from '../helpers/app.mjs';
import { keyring } from '../helpers/cli.mjs';
import { adoptEnvironment, hasRoomForOld } from '../../src/app/accounts.mjs';
import { openAlerts, refreshAlerts } from '../../src/app/alerts.mjs';
import { comparePeriods } from '../../src/app/change.mjs';
import { restoreBackup } from '../../src/app/backups.mjs';
import { importCharges } from '../../src/app/imports.mjs';
import { spend } from '../../src/app/spend.mjs';
import { plainly } from '../helpers/scenes.mjs';
import { MIGRATIONS } from '../../src/store/schema.mjs';
import { eachDay } from '../../src/engine/days.mjs';
import { groupBy } from '../../src/engine/figures.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';

const row = (provider, date, sourceId, sourceName, item, amount, currency) => ({ provider, date, sourceId, sourceName, item, amount, ...(currency ? { currency } : {}) });
const old = {
  syncedAt: { openai: '2026-12-10T09:00:00.000Z', anthropic: '2026-12-10T09:00:00.000Z', deepseek: '2026-12-10T09:00:00.000Z', resend: '2026-12-10T09:00:00.000Z' },
  sources: [
    { provider: 'openai', id: 'proj_1', name: 'Harbor' }, { provider: 'openai', id: 'proj_2', name: '東京' }, { provider: 'openai', id: 'proj_3', name: '大阪' }, { provider: 'openai', id: null, name: 'Default project' },
    { provider: 'anthropic', id: 'apikey_1', name: 'harbor' }, { provider: 'anthropic', id: 'wrkspc_1', name: 'Papercrane' }, { provider: 'resend', id: 'example.com', name: 'example.com' },
  ],
  rows: [
    row('openai', '2026-12-01', 'proj_1', 'Harbor', 'gpt-x', 0.1), row('openai', '2026-12-01', 'proj_1', 'Harbor', 'gpt-x', 0.2), // two lines alike stay two lines
    row('openai', '2026-12-02', 'proj_2', '東京', 'gpt-x', 0.30000000000000004), row('openai', '2026-12-02', 'proj_3', '大阪', 'gpt-x', 1e-7), row('openai', '2026-12-03', null, 'Default project', 'gpt-x', 5),
    row('anthropic', '2026-12-02', 'apikey_1', 'harbor', 'claude-x', 12.345678912345), row('anthropic', '2026-12-02', 'wrkspc_1', 'Papercrane', 'claude-x', 3),
    row('deepseek', '2026-12-09', null, 'DeepSeek account', 'Measured from balance change', 7, 'USD'),
  ],
  usage: [
    { provider: 'resend', date: '2026-12-02', metric: 'emails', amount: 41, sourceId: 'example.com', sourceName: 'example.com' },
    { provider: 'openrouter', date: '2026-12-02', metric: 'byok_usd', amount: 9.5, sourceId: 'hash1', sourceName: 'key one' },
  ],
  status: {
    openai: { lastAttemptAt: '2026-12-10T09:00:00.000Z', lastGoodAt: '2026-12-10T09:00:00.000Z', error: null, coverageFrom: '2026-12-01', partialDays: [] },
    deepseek: { lastAttemptAt: '2026-12-10T09:00:00.000Z', lastGoodAt: '2026-12-10T09:00:00.000Z', error: null, coverageFrom: '2026-12-08', partialDays: ['2026-12-09'] },
  },
  snapshots: {
    deepseek: [['2026-12-08T20:00:00.000Z', 17], ['2026-12-09T08:00:00.000Z', 10], ['2026-12-09T20:00:00.000Z', 14], ['2026-12-10T09:00:00.000Z', 14]].map(([at, amount]) => ({ at, balance: { amount, unit: 'USD', label: 'Balance' } })),
  },
};
const settings = { credits: { anthropic: 200, openai: 0 }, thresholds: { deepseek: 25 } };

function folder(t, files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-old-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const [name, value] of Object.entries(files)) writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  return dir;
}
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const sumOf = (rows) => addDecimals(rows.map((r) => (Math.abs(r.amount) < 1e-6 ? r.amount.toFixed(9) : String(r.amount).slice(0, String(r.amount).indexOf('.') + 10 || undefined))));

test('every charge arrives with its amount, and the files are not touched', (t) => {
  const dir = folder(t, { 'costs.json': old, 'settings.json': settings, 'keys.json': { anthropic: { key: 'old-key-for-tests-0001' } } });
  const before = ['costs.json', 'settings.json', 'keys.json'].map((f) => readFileSync(path.join(dir, f), 'utf8'));
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  const report = importLegacy(app, findLegacy(dir));
  assert.equal(report.lines, 10);
  assert.equal(report.rejectedCount, 0);
  assert.equal(spent(app, { ...DECEMBER, filter: (c) => c.provider === 'openai' }), '5.6000001'); // 0.1 + 0.2 + 0.3 + 0.0000001 + 5
  assert.equal(spent(app, { ...DECEMBER, filter: (c) => c.provider === 'anthropic' && c.source }), '0', 'the first $200 are covered by the credit');
  assert.equal(toDecimal([...groupBy(app.book({ ...DECEMBER, now: app.now() }).cells, (c) => c.provider).get('anthropic').units.values()][0].gross), '15.345678912');
  assert.equal(spent(app, { ...DECEMBER, unit: 'emails' }), '41');
  assert.deepEqual(['costs.json', 'settings.json', 'keys.json'].map((f) => readFileSync(path.join(dir, f), 'utf8')), before);
  assert.equal(app.store.check(), 'ok');
  assert.equal(sumOf([{ amount: 0.1 }, { amount: 0.2 }]), '0.3');
});

test('importing the same files again changes nothing', (t) => {
  const dir = folder(t, { 'costs.json': old, 'settings.json': settings });
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  importLegacy(app, findLegacy(dir));
  const count = () => ['accounts', 'entries', 'readings', 'coverage', 'projects', 'credits', 'imports'].map((table) => app.store.get(`SELECT COUNT(*) AS n FROM ${table}`).n);
  const before = count();
  assert.equal(importLegacy(app, findLegacy(dir)).already, '2026-12-10T10:00:00.000Z');
  assert.deepEqual(count(), before);
});

test('how sure 0.1.0 was about an amount is kept', (t) => {
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': old })));
  const classes = app.store.all('SELECT a.provider, s.kind, e.class, e.kind AS line FROM entries e JOIN accounts a ON a.id = e.account_id JOIN sources s ON s.id = e.source_id GROUP BY 1, 2, 3, 4 ORDER BY 1, 2').map((r) => Object.values(r).join(' '));
  assert.deepEqual(classes, ['anthropic api_key allocated usage', 'anthropic workspace reported usage', 'deepseek none incomplete usage', 'openai none reported usage', 'openai project reported usage', 'openrouter api_key reported memo', 'resend domain reported usage']);
  const days = app.store.all("SELECT day, state, reason FROM coverage c JOIN accounts a ON a.id = c.account_id WHERE a.provider = 'deepseek' ORDER BY day").map((r) => Object.values(r));
  assert.deepEqual(days, [['2026-12-08', 'partial', 'first_reading'], ['2026-12-09', 'partial', 'imported_partial'], ['2026-12-10', 'complete', null]]);
});

test('names 0.1.0 mixed up are separate again, real matches stay together', (t) => {
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  const report = importLegacy(app, findLegacy(folder(t, { 'costs.json': old })));
  assert.deepEqual(report.separated, [{ names: ['東京', '大阪'], why: '0.1.0 showed these as one project' }]);
  const shared = app.store.all('SELECT p.name, COUNT(*) AS n FROM assignments a JOIN projects p ON p.id = a.project_id GROUP BY p.id').map((r) => ({ ...r }));
  assert.deepEqual(shared, [{ name: 'Harbor', n: 2 }]);
});

test('projects.json keeps its meaning', (t) => {
  const projects = { projects: { 'Harbor app': { openai: ['proj_1'], anthropic: ['harbor'] }, Tokyo: { openai: ['東京'], twilio: ['AC_later'] }, 'A mess': { openai: ['proj-1'] } } };
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': old, 'projects.json': projects })));
  const map = app.store.all('SELECT p.name AS project, s.ref FROM assignments a JOIN projects p ON p.id = a.project_id JOIN sources s ON s.id = a.source_id ORDER BY a.id').map((r) => `${r.project}: ${r.ref}`);
  assert.deepEqual(map, ['Harbor app: proj_1', 'Harbor app: apikey_1', 'Tokyo: proj_2']);
  assert.deepEqual(app.store.all("SELECT value FROM project_rules WHERE provider = 'twilio'").map((r) => r.value), ['AC_later'], 'kept for a source that does not exist yet');
});

test('projects.json could also list what has no id: all of DeepSeek, or the default project of OpenAI', (t) => {
  const bring = (projects, costs = old) => {
    const app = testApp({ now: '2026-12-10T10:00:00Z' });
    const report = importLegacy(app, findLegacy(folder(t, { 'costs.json': costs, 'projects.json': { projects } })));
    const { rows } = plainly(spend(app, { from: '2026-12-01', to: '2026-12-10', group: 'project' }));
    return { report, by: Object.fromEntries(rows.map((r) => [r.key === 'none' ? 'none' : r.name, r.units.find((u) => u.unit === 'USD')?.total.gross]).filter(([, gross]) => gross)) };
  };
  // Harbor alone is 0.1 + 0.2 at OpenAI and 12.345678912 of a Claude key.
  const { by, report } = bring({ 'Acme App': { openai: ['Default project'], deepseek: ['deepseek account'] }, Later: { twilio: ['AC_later'], openai: 'proj_9' } });
  assert.equal(by['Acme App'], '12', '$5 of the default project and $7 of DeepSeek');
  assert.deepEqual(report.waiting, [{ project: 'Later', provider: 'twilio', name: 'AC_later' }, { project: 'Later', provider: 'openai', name: 'proj_9' }]);
  assert.deepEqual(report.problems, []);
  assert.equal(bring({ 'Default project': {} }).by['Default project'], '5', 'a project with that name got it as well');
  assert.equal(bring({}).by.none, '15.3000001', 'without a map: $5 and $7 have no project, nor $3 of Claude, $0.30 and $0.0000001 of OpenAI');

  // Vast.ai had several names for charges without an id. They are one part of the bill now.
  const vast = { ...old, rows: [row('vast', '2026-12-02', null, 'storage', 'x', 2), row('vast', '2026-12-02', null, 'Vast.ai', 'x', 1)] };
  const split = bring({ Disks: { vast: ['storage'] } }, vast);
  assert.deepEqual(split.by, { none: '3' });
  assert.match(split.report.problems[0], /^What Vast\.ai charged without an id counts as one part of its bill now, .* split it by name: “storage”, “Vast\.ai”\.$/);
  assert.deepEqual(bring({ Disks: { vast: ['storage', 'vast ai'] } }, vast).by, { Disks: '3' });
});

test('two CostWires that start at the same moment bring the old data in once', async (t) => {
  const dir = folder(t, { 'costs.json': old });
  const [one, two] = [1, 2].map(() => testApp({ dataDir: dir, now: '2026-12-10T10:00:00Z', secrets: keyring(dir) }));
  const legacy = findLegacy(dir);
  // The second one has looked already and found nothing, and waits for the first one to finish.
  const write = two.store.write;
  two.store.write = (fn) => {
    two.store.write = write;
    importLegacy(one, legacy);
    return write.call(two.store, fn);
  };
  const { already } = importLegacy(two, legacy);
  const count = (sql) => two.store.get(`SELECT COUNT(*) AS n FROM ${sql}`).n;
  const found = [count("entries e JOIN accounts a ON a.id = e.account_id WHERE a.provider = 'openai'"), count("accounts WHERE provider = 'openai'"), count('imports')];
  await Promise.all([one.close(), two.close()]);
  assert.equal(already, '2026-12-10T10:00:00.000Z');
  assert.deepEqual(found, [5, 1, 1]);
});

test('a warning level of 0 stays a level at which nothing is ever said', (t) => {
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': { ...old, snapshots: { deepseek: [{ at: '2026-12-10T09:00:00.000Z', balance: { amount: 3, unit: 'USD', label: 'Balance' } }] } }, 'settings.json': { thresholds: { deepseek: 0 } } })));
  assert.equal(app.store.get("SELECT low_balance FROM accounts WHERE provider = 'deepseek'").low_balance, '0');
  app.store.write(() => app.store.run("UPDATE accounts SET status = 'active' WHERE provider = 'deepseek'"));
  refreshAlerts(app);
  assert.deepEqual(openAlerts(app).filter((a) => a.kind === 'balance'), []);
  app.store.write(() => app.store.run("UPDATE accounts SET low_balance = NULL WHERE provider = 'deepseek'"));
  refreshAlerts(app);
  assert.equal(openAlerts(app).filter((a) => a.kind === 'balance').length, 1, 'at the usual level there is something to say about $3');
});

test('a credit of a provider that 0.1.0 never read is there when its key is, and named when it is not', (t) => {
  const files = { 'costs.json': old, 'settings.json': { credits: { twilio: 25, vast: 10 }, thresholds: { minimax: 4, inception: 5 } } };
  const app = testApp({ now: '2026-12-10T10:00:00Z', env: { VAST_API_KEY: 'from-the-environment' } });
  const report = importLegacy(app, findLegacy(folder(t, files)));
  assert.deepEqual(app.store.all('SELECT name FROM credits').map((c) => c.name), ['Vast.ai monthly credit']);
  assert.deepEqual(report.accounts.find((a) => a.provider === 'vast'), { provider: 'vast', name: 'Vast.ai', connected: true });
  assert.deepEqual(report.problems, [
    'settings.json has a monthly credit of $25.00 for Twilio, but no Twilio account came with it. Enter it again when you connect one.',
    'settings.json has a warning level of 4 for MiniMax, but no MiniMax account came with it. Enter it again when you connect one.',
  ], 'Inception is no provider any more');
});

test('accounts that a key in the environment made already are taken over by the old data', (t) => {
  const env = { DEEPSEEK_API_KEY: 'k1', OPENAI_ADMIN_KEY__SHOP: 'k2', RESEND_API_KEY: 'k3' };
  const app = testApp({ now: '2026-12-10T10:00:00Z', env });
  adoptEnvironment(app);
  const before = app.store.all('SELECT id, name FROM accounts ORDER BY id').map((a) => a.name);
  assert.deepEqual(before, ['OpenAI shop', 'DeepSeek', 'Resend']);
  assert.equal(hasRoomForOld(app.store), true);
  delete env.RESEND_API_KEY; // set once, and gone again
  importLegacy(app, findLegacy(folder(t, { 'costs.json': old })));
  assert.deepEqual(app.store.all('SELECT a.name, a.status, (SELECT COUNT(*) FROM credentials WHERE account_id = a.id) AS keys, (SELECT name FROM accounts WHERE id = a.replaces) AS asked FROM accounts a ORDER BY a.name').map((a) => Object.values(a)), [
    ['Claude', 'disconnected', 0, null], ['DeepSeek', 'active', 1, null], ['OpenAI', 'disconnected', 0, null], ['OpenAI shop', 'active', 1, 'OpenAI'], ['OpenRouter', 'disconnected', 0, null], ['Resend', 'disconnected', 0, null],
  ]);
  assert.equal(hasRoomForOld(app.store), false);
  assert.equal(spent(app, { ...DECEMBER, filter: (c) => c.provider === 'openai' }), '5.6000001');
  // Its variable is set again: the account of the old data has its key.
  env.RESEND_API_KEY = 'k3';
  adoptEnvironment(app);
  assert.deepEqual(app.store.all("SELECT name, status FROM accounts WHERE provider = 'resend'").map((a) => Object.values(a)), [['Resend', 'active']]);
});

test('credits, warning levels and keys come along', (t) => {
  const app = testApp({ now: '2026-12-10T10:00:00Z', env: { DEEPSEEK_API_KEY: 'from-the-environment' } });
  const report = importLegacy(app, findLegacy(folder(t, { 'costs.json': old, 'settings.json': settings, 'keys.json': { anthropic: { key: 'old-key-for-tests-0001' } } })));
  const credit = app.store.get('SELECT c.scope, c.unit, c.period, a.provider, m.amount FROM credits c JOIN accounts a ON a.id = CAST(c.target AS INTEGER) JOIN credit_amounts m ON m.credit_id = c.id');
  assert.deepEqual({ ...credit }, { scope: 'account', unit: 'USD', period: 'month', provider: 'anthropic', amount: 200_000_000_000 });
  assert.equal(app.store.get("SELECT low_balance FROM accounts WHERE provider = 'deepseek'").low_balance, '25000000000');
  const keys = app.store.all('SELECT a.provider, k.store, k.ref, k.hint FROM credentials k JOIN accounts a ON a.id = k.account_id').map((k) => ({ ...k }));
  assert.deepEqual(keys, [{ provider: 'anthropic', store: 'file', ref: 'legacy:anthropic', hint: '0001' }]);
  assert.deepEqual(report.accounts.filter((a) => a.connected).map((a) => a.provider).sort(), ['anthropic', 'deepseek']);
  assert.equal(JSON.stringify(app.store.all('SELECT * FROM imports')).includes('old-key-for-tests'), false);
});

test('unreadable lines are listed and mark their day; they are not zeros', (t) => {
  const broken = { ...old, rows: [...old.rows, row('openai', '2026-12-04', 'proj_1', 'Harbor', 'x', null), row('openai', '2026-12-05', 'proj_1', 'Harbor', 'x', 'abc'), row('openai', 'soon', 'proj_1', 'Harbor', 'x', 1), row('nobody', '2026-12-05', null, 'x', 'x', 1), null, row('openai', '2026-12-06', 'proj_1', 'Harbor', 'x', 1, '???')] };
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  const report = importLegacy(app, findLegacy(folder(t, { 'costs.json': broken })));
  assert.deepEqual(report.rejected.map((r) => [r.where, r.why]), [
    ['rows[8]', 'amount is missing'], ['rows[9]', 'amount is not a number'], ['rows[10]', 'no readable date'], ['rows[11]', 'unknown provider "nobody"'], ['rows[12]', 'unknown provider null'], ['rows[13]', 'no readable currency'],
  ]);
  const states = app.store.all("SELECT day, state FROM coverage c JOIN accounts a ON a.id = c.account_id WHERE a.provider = 'openai' AND day BETWEEN '2026-12-03' AND '2026-12-06' ORDER BY day").map((r) => r.state);
  assert.deepEqual(states, ['complete', 'partial', 'partial', 'complete']);
});

test('a file cut off in the middle stops the import with a clear message and changes nothing', (t) => {
  const dir = folder(t, { 'costs.json': JSON.stringify(old).slice(0, 700) });
  const app = testApp();
  assert.throws(() => importLegacy(app, findLegacy(dir)), /costs\.json cannot be read: .* It was left as it is\./);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 0);
  assert.equal(findLegacy(folder(t)), null);
  // What a program says about broken JSON repeats a piece of it, and in this file that is a key.
  const { problems } = findLegacy(folder(t, { 'costs.json': old, 'keys.json': '{"openai":{"key":sk-admin-secret-0000}}' }));
  assert.match(problems.join(), /^keys\.json cannot be read: /);
  assert.doesNotMatch(problems.join(), /sk-|secret|openai/);
});

test('an import that fails halfway leaves nothing behind', (t) => {
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  const legacy = findLegacy(folder(t, { 'costs.json': old, 'settings.json': settings }));
  app.store.db.exec("CREATE TEMP TRIGGER stop BEFORE INSERT ON credit_amounts BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  assert.throws(() => importLegacy(app, legacy), /disk full/);
  for (const table of ['accounts', 'entries', 'readings', 'imports', 'projects']) assert.equal(app.store.get(`SELECT COUNT(*) AS n FROM ${table}`).n, 0, table);
  app.store.db.exec('DROP TRIGGER stop');
  assert.equal(importLegacy(app, legacy).lines, 10, 'and trying again works');
});

test('days Resend had forgotten when 0.1.0 read it are unknown, not days without an email', (t) => {
  // 0.1.0 asked for 90 days every time and kept only the answer. Resend has 30: from November 11 to December 10.
  const emails = (date, amount) => ({ provider: 'resend', date, metric: 'emails', amount, sourceId: 'example.com', sourceName: 'example.com' });
  const claimed = { ...old.status.openai, coverageFrom: '2026-09-11' };
  const known = (usage) => {
    const app = testApp({ now: '2026-12-10T10:00:00Z' });
    importLegacy(app, findLegacy(folder(t, { 'costs.json': { ...old, usage, status: { openai: claimed, resend: claimed } } })));
    const from = (provider) => ({ ...app.store.get('SELECT MIN(c.day) AS first, COUNT(*) AS days, s.history_from AS since FROM accounts a JOIN coverage c ON c.account_id = a.id JOIN account_sync s ON s.account_id = a.id WHERE a.provider = ?', provider) });
    return { app, from };
  };
  const { app, from } = known([emails('2026-11-20', 4), emails('2026-11-30', 3), emails('2026-12-02', 41)]);
  assert.deepEqual(from('resend'), { first: '2026-11-11', days: 30, since: '2026-11-11' });
  assert.deepEqual(from('openai'), { first: '2026-09-11', days: 91, since: '2026-09-11' }, 'OpenAI forgets nothing in that time');
  assert.equal(spent(app, { ...DECEMBER, unit: 'emails' }), '41');
  const { changes, certainty } = plainly(comparePeriods(app, { month: '2026-11', against: '2026-10' }));
  assert.deepEqual(changes.filter((c) => c.unit === 'emails'), [], '7 emails in the days that are known are not 7 more than in October');
  assert.ok(certainty.some((text) => /Resend.* left out on both sides, because not every one of these days is known in full/.test(text)), certainty.join('\n'));
  assert.equal(from('anthropic').since, null, 'nothing was said about it, so the next sync reads all there is');
  // An email it still had from before that shows how far it went back.
  assert.deepEqual(known([emails('2026-11-05', 2), emails('2026-12-02', 41)]).from('resend'), { first: '2026-11-05', days: 36, since: '2026-11-05' });
  // One from before the 90 days was left over from an earlier read. It says nothing about the days after it.
  assert.deepEqual(known([emails('2026-09-01', 2), emails('2026-12-02', 41)]).from('resend'), { first: '2026-09-01', days: 31, since: '2026-09-01' });
});

test('a file that said more than what 0.1.0 claimed to know counts after the update', async (t) => {
  const dir = folder(t);
  let app = testApp({ dataDir: dir, now: '2026-12-10T10:00:00Z', migrations: MIGRATIONS.slice(0, 2) });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': { ...old, status: { resend: { ...old.status.openai, coverageFrom: '2026-09-11' } } } })));
  const { id, uid } = app.store.get("SELECT id, uid FROM accounts WHERE provider = 'resend'");
  // As versions up to 0.1.109 brought it in.
  app.store.write(() => { for (const day of eachDay('2026-09-11', '2026-11-10')) app.store.insert('coverage', { account_id: id, day, state: 'complete', checked_at: '2026-12-10T09:00:00.000Z' }); });
  await importCharges(app, { text: 'Date,Description,Cost,Currency\n2026-08-20,Plan,10.00,USD\n2026-10-15,Plan,25.00,USD\n', account: uid, file: 'resend.csv' });
  const range = { from: '2026-08-01', to: '2026-10-31', filter: (c) => c.provider === 'resend' };
  assert.equal(spent(app, range), '10', 'October 15 was taken for a day without a charge');
  await app.close();
  const backup = path.join(folder(t), 'before.db');
  copyFileSync(path.join(dir, 'costwire.db'), backup);
  for (const time of ['first', 'second']) {
    app = testApp({ dataDir: dir, now: '2026-12-11T10:00:00Z' });
    assert.equal(spent(app, range), '35', time);
    assert.equal(app.store.get("SELECT reason FROM coverage WHERE account_id = ? AND day = '2026-10-15'", id).reason, 'file');
    assert.equal(app.store.get("SELECT COUNT(*) AS n FROM coverage WHERE account_id = ? AND day BETWEEN '2026-10-16' AND '2026-11-10'", id).n, 0);
    assert.equal(app.store.meta('count_files'), null, 'once is enough');
    if (time === 'second') {
      await restoreBackup(app, backup);
      assert.equal(spent(app, range), '35', 'and at once after a backup from before was restored');
    }
    await app.close();
  }
});

test('the first sync after the upgrade goes on where 0.1.0 stopped', async (t) => {
  // 0.1.0 last read $14 at 09:00. Now it is $12 at 21:00: two dollars, not the whole day again.
  const provider = PROVIDERS.get('wallet');
  const wallets = { ...old, sources: [], usage: [], rows: [row('wallet', '2026-12-09', null, 'Wallet account', 'Measured from balance change', 7, 'USD')], syncedAt: { wallet: '2026-12-10T09:00:00.000Z' }, status: { wallet: old.status.deepseek }, snapshots: { wallet: old.snapshots.deepseek } };
  const app = testApp({ now: '2026-12-10T21:00:00Z', env: { [provider.credential.fields[0].env]: 'k' } });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': wallets })));
  app.answers.k = dollars('12');
  await runSync(app);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 1);
  assert.equal(spent(app, DECEMBER), '9');
  const day = app.store.get("SELECT state, reason FROM coverage WHERE day = '2026-12-10'");
  assert.deepEqual({ ...day }, { state: 'complete', reason: null });
});

test('a day 0.1.0 could not measure is not whole because of the next reading', async (t) => {
  // 0.1.0 said the 10th is known in part. The balances it kept do not say why.
  const provider = PROVIDERS.get('wallet');
  const wallets = {
    ...old, sources: [], usage: [], rows: [row('wallet', '2026-12-10', null, 'Wallet account', 'Measured from balance change', 1, 'USD')],
    syncedAt: { wallet: '2026-12-10T09:00:00.000Z' }, status: { wallet: { ...old.status.deepseek, coverageFrom: '2026-12-10', partialDays: ['2026-12-10'] } },
    snapshots: { wallet: [['2026-12-10T00:00:00.000Z', 14], ['2026-12-10T09:00:00.000Z', 13]].map(([at, amount]) => ({ at, balance: { amount, unit: 'USD', label: 'Balance' } })) },
  };
  const app = testApp({ now: '2026-12-10T21:00:00Z', env: { [provider.credential.fields[0].env]: 'k' } });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': wallets })));
  const days = () => app.store.all('SELECT day, state, reason FROM coverage ORDER BY day').map((r) => [r.day, r.state, r.reason]);
  app.answers.k = dollars('12');
  await runSync(app);
  assert.equal(spent(app, DECEMBER), '2');
  assert.deepEqual(days(), [['2026-12-10', 'partial', 'imported_partial']]);
  app.answers.k = dollars('11');
  await runSync(app.at('2026-12-11T21:00:00Z'));
  assert.equal(spent(app, DECEMBER), '3');
  assert.deepEqual(days(), [['2026-12-10', 'partial', 'imported_partial'], ['2026-12-11', 'complete', null]]);
});

test('a provider that is read again replaces the imported charges, and fills in ids 0.1.0 never knew', (t) => {
  const app = testApp({ now: '2026-12-10T21:00:00Z' });
  importLegacy(app, findLegacy(folder(t, { 'costs.json': old })));
  const account = app.store.get("SELECT id, provider FROM accounts WHERE provider = 'resend'");
  const range = { from: '2026-12-01', to: '2026-12-10' };
  saveResult(app.store, account, readResult({
    sources: [{ kind: 'domain', id: 'dom_77', name: 'example.com' }], covered: [range],
    entries: [{ day: '2026-12-02', source: { kind: 'domain', id: 'dom_77' }, item: 'Emails', unit: 'emails', amount: 43 }],
  }, { range }), { now: app.now() });
  assert.equal(spent(app, { ...DECEMBER, unit: 'emails' }), '43');
  assert.deepEqual(app.store.all('SELECT ref, name, detail FROM sources WHERE account_id = ?', account.id).map((r) => ({ ...r })), [{ ref: 'dom_77', name: 'example.com', detail: '{}' }]);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM revisions').n, 0, 'replacing imported numbers is not a correction by the provider');
});

test('a large history imports in one go', (t) => {
  const rows = [];
  for (let i = 0; i < 40_000; i++) rows.push(row('openai', `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, `proj_${i % 40}`, `App ${i % 40}`, `model-${i % 5}`, 0.01));
  const app = testApp({ now: '2026-12-10T10:00:00Z' });
  const report = importLegacy(app, findLegacy(folder(t, { 'costs.json': { ...old, rows, usage: [] } })));
  assert.equal(report.lines, 40_000);
  assert.deepEqual(report.totals, [{ provider: 'openai', unit: 'USD', total: '400' }]);
});
