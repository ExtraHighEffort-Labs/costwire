import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../../src/app/accounts.mjs';
import { listAccounts } from '../../src/app/accounts-view.mjs';
import { listAlerts, openAlerts } from '../../src/app/alerts.mjs';
import { listBudgets } from '../../src/app/budgets.mjs';
import { refreshRates } from '../../src/app/fx.mjs';
import { toJson } from '../../src/app/json.mjs';
import { overview } from '../../src/app/overview.mjs';
import { createProject, suggestions } from '../../src/app/projects.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { spend } from '../../src/app/spend.mjs';
import { state } from '../../src/app/state.mjs';
import { ACCOUNTS } from '../../src/demo/data.mjs';
import { demoBox, openDemo } from '../../src/demo/demo.mjs';
import { fromParts, parseAmount, partsSql, sumSql } from '../../src/engine/money.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { plainly } from '../helpers/scenes.mjs';

const NOW = '2026-12-23T15:20:00Z';
const demo = openDemo({ now: NOW });
const TABLES = ['accounts', 'account_sync', 'entries', 'coverage', 'readings', 'balance_events', 'projects', 'assignments', 'expenses', 'expense_prices', 'budgets', 'revenue', 'revenue_days', 'alerts'];
const rows = (app) => TABLES.map((table) => {
  const statement = app.store.db.prepare(`SELECT * FROM ${table}`);
  statement.setReadBigInts(true);
  return [table, statement.all()];
});
const print = (app) => toJson(rows(app));

test('the same moment always gives the same demo', () => {
  assert.equal(print(openDemo({ now: NOW })), print(demo));
  assert.throws(() => openDemo({ now: 'soon' }), /is not a date/);
});

test('it tells its story on any day of the year', () => {
  // Month ends, a leap day, just after midnight and just before.
  for (const now of [NOW, '2027-01-01T00:04:00Z', '2027-03-01T09:00:00Z', '2028-02-29T12:00:00Z', '2027-06-30T23:58:00Z', '2027-08-09T00:00:00Z']) {
    const app = now === NOW ? demo : openDemo({ now });
    const open = openAlerts(app);
    const of = (kind) => open.filter((a) => a.kind === kind).map((a) => [a.severity, a.title]);
    assert.deepEqual(of('balance'), [['critical', 'DeepSeek runs out in about a day']], now);
    assert.deepEqual(of('sync'), [['warning', 'AWS refuses its key']], now);
    assert.equal(of('quota').length, 1, now);
    assert.match(of('quota')[0][1], /^ElevenLabs /, now);
    assert.deepEqual(of('idle'), [['warning', 'training-box is stopped but still costs money']], now);
    assert.deepEqual(of('renewal'), [['warning', 'The Error tracking trial ends in 6 days'], ['info', 'inkwren.example renews in 10 days']], now);
    assert.equal(of('spike').length, 1, now);
    assert.match(of('spike')[0][1], /^Clayframe used at least \$6\d\.\d\d on /, now);
    assert.deepEqual(of('revision'), [['info', 'Twilio changed a bill']], now);
    for (const kind of ['quiet', 'step', 'development', 'duplicate', 'identity', 'credit']) assert.deepEqual(of(kind), [], `${kind} on ${now}`);
    assert.ok(open.length <= 9, `${open.length} alerts on ${now}`);
    assert.ok(listAlerts(app).past.some((a) => a.title.startsWith('OpenRouter runs out')), 'one that was solved');
    assert.deepEqual(suggestions(app).map((s) => [s.source.name, s.project.name]), [['inkwren-staging', 'Inkwren'], ['kitebook-dev', 'Kitebook']], now);
    assert.equal(app.store.check(), 'ok');
    assert.equal(app.store.get('SELECT COUNT(*) AS n FROM readings WHERE balance < 0').n, 0, 'no balance ever went below zero');
    if (app !== demo) app.close();
  }
});

test('it has something of everything', async () => {
  const s = JSON.parse(toJson(await state(demo)));
  assert.equal(s.demo, true);
  assert.deepEqual([s.empty, s.showRevenue, s.data], [false, true, null]);
  const accounts = listAccounts(demo);
  assert.ok(Map.groupBy(accounts, (a) => a.provider).get('openai').length > 1, 'two accounts at one provider');
  assert.deepEqual(new Set(accounts.map((a) => a.state)), new Set(['ok', 'error', 'disconnected']));
  const o = plainly(overview(demo));
  assert.deepEqual(o.headline.month.filter((u) => u.money).map((u) => u.unit), ['USD', 'EUR']);
  assert.ok(o.coverage.gaps?.length ?? Object.keys(o.coverage).length, 'days that are not known');
  assert.ok(o.projects.some((p) => p.name === 'Unassigned'));
  assert.ok(o.projects.every((p) => p.name !== 'Winter quiz'), 'an archived project without spend is not in the way');
  assert.equal(listBudgets(demo).length, 4);
  assert.ok(spend(demo, { period: 'year', group: 'category' }).rows.length >= 5);
  for (const table of ['credits', 'revenue', 'revenue_days', 'expense_pauses', 'balance_events', 'revisions', 'changes', 'fx_rates']) assert.ok(demo.store.get(`SELECT COUNT(*) AS n FROM ${table}`).n > 0, table);
  for (const cls of ['reported', 'estimated', 'incomplete']) assert.ok(demo.store.get('SELECT 1 AS yes FROM entries WHERE class = ?', cls), cls);
});

test('what was charged and what a balance lost are the same money', () => {
  const { store } = demo;
  const [a] = store.all("SELECT id FROM accounts WHERE provider = 'openrouter'");
  const at = (day) => {
    const r = store.get(`SELECT ${partsSql('balance')} FROM readings WHERE account_id = ? AND at <= ? ORDER BY at DESC LIMIT 1`, a.id, `${day}T00:40:00.000Z`);
    return fromParts(r.whole, r.part);
  };
  // Between two top-ups, from the reading after midnight to the one after a later midnight.
  const fell = at('2026-12-16') - at('2026-12-22');
  const used = store.get(`SELECT ${sumSql('amount')} FROM entries WHERE account_id = ? AND day BETWEEN '2026-12-16' AND '2026-12-21'`, a.id);
  const off = fromParts(used.whole, used.part) - fell;
  assert.ok(off < parseAmount('0.1') && off > parseAmount('-0.1'), `${off}`);
});

test('nothing real is near it: no files, no keys, no requests', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('the demo asked for something'));
  assert.deepEqual([demo.dataDir, demo.file, demo.env], [null, ':memory:', {}]);
  assert.equal(await demo.backup(), null);
  assert.deepEqual(await runSync(demo), { results: [] });
  await assert.rejects(() => connect(demo, { provider: 'openai', values: { key: 'sk-admin-not-a-real-key-000000000000' } }), { code: 'demo' });
  updateSettings(demo, { view: { currency: 'EUR', rates: 'ecb' } });
  assert.deepEqual(await refreshRates(demo, { force: true }), { state: 'off' });
  updateSettings(demo, { view: { currency: 'EUR', rates: 'manual' } });
  assert.deepEqual(plainly(overview(demo)).headline.month.filter((u) => u.money).map((u) => u.unit), ['EUR'], 'another currency works without asking anyone');
  updateSettings(demo, { view: { currency: null } });
  assert.deepEqual(demo.store.all('SELECT DISTINCT store, hint FROM credentials').map((r) => ({ ...r })), [{ store: 'demo', hint: '' }]);
});

test('it can be changed, looked at only, and started again', async () => {
  const box = demoBox({ now: NOW });
  createProject(box.app, { name: 'Mine' });
  assert.ok(box.app.store.get("SELECT 1 AS yes FROM projects WHERE name = 'Mine'"));
  const before = box.app;
  box.reset();
  assert.notEqual(box.app, before);
  await new Promise(setImmediate);
  assert.equal(before.store.db.isOpen, false, 'the old one is put away');
  assert.equal(box.app.store.get("SELECT 1 AS yes FROM projects WHERE name = 'Mine'"), undefined);
  box.close();

  const closed = openDemo({ now: NOW, readOnly: true });
  assert.throws(() => createProject(closed, { name: 'Mine' }), { code: 'readonly' });
  assert.ok(openAlerts(closed).length);
  closed.close();
});

test('every account of the demo belongs to a provider CostWire can read', () => {
  assert.equal(new Set(ACCOUNTS.map((a) => a.key)).size, ACCOUNTS.length);
  for (const a of ACCOUNTS) for (const l of a.lines) if (l.source) assert.ok(a.sources[l.source], `${a.key}: ${l.source}`);
});
