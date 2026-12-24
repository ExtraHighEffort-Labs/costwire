import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { dayOf } from '../../src/engine/days.mjs';
import { matchProjects } from '../../src/app/projects.mjs';
import { ALERT_KINDS } from '../../src/app/settings.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { ROUTE_LIST } from '../../src/server/api.mjs';
import { charge, daily, project, withOrbit } from '../helpers/scenes.mjs';
import { dollars, orbit, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { serveApp } from '../helpers/server.mjs';

const settled = async (app) => { while (app.runs.size) await Promise.all([...app.runs].map((r) => r.done)); };

async function serving(t, app, more) {
  const server = await serveApp(app, more);
  t.after(async () => {
    await server.close();
    await app.close();
  });
  const call = (method) => async (target, body, headers) => {
    const res = await server.send(method, `/api/v1${target}`, { body, headers });
    return res;
  };
  const ok = (method) => async (target, body) => {
    const res = await call(method)(target, body);
    assert.equal(res.status, 200, `${method} ${target}: ${res.text.slice(0, 300)}`);
    return res.json;
  };
  return { app, server, get: ok('GET'), post: ok('POST'), patch: ok('PATCH'), drop: ok('DELETE'), raw: { get: call('GET'), post: call('POST'), patch: call('PATCH'), drop: call('DELETE') } };
}

/** $4 a day for Harbor since November 20, $6 once for Atlas. */
const studio = () => withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Atlas')], entries: [...daily('2026-11-20', '2026-12-10', 'p1', '4'), charge('2026-12-05', 'p2', '6.123456789')] } });

test('amounts are exact text, and every page agrees on them', async (t) => {
  const app = await studio();
  matchProjects(app);
  const s = await serving(t, app);
  const { headline, projects } = await s.get('/overview');
  assert.deepEqual(headline.month.map((u) => [u.unit, u.total.net]), [['USD', '46.123456789']]);
  assert.deepEqual(projects.map((p) => [p.name, p.units[0].total.net]), [['Harbor', '40'], ['Atlas', '6.123456789']]);
  const spend = await s.get('/spend?period=month&group=provider');
  assert.equal(spend.units[0].total.net, '46.123456789');
  const list = await s.get('/records?period=month');
  assert.deepEqual([list.count, list.units[0].total.net], [11, '46.123456789']);
  const atlas = projects.find((p) => p.name === 'Atlas');
  const lines = await s.get(`/records?period=month&project=${atlas.key}`);
  assert.deepEqual(lines.records.map((r) => [r.day, r.amount]), [['2026-12-05', '6.123456789']]);
  const line = await s.get(`/records/${lines.records[0].id}`);
  assert.deepEqual([line.class, line.amount, line.projects[0].name, line.provider.name], ['reported', '6.123456789', 'Atlas', 'Orbit']);
  const report = await s.get('/reports/projects?period=month');
  assert.equal(report.tables[0].totals[0].net, '46.123456789');
  // The addresses of 0.1.0 answer as they did, with plain numbers.
  const old = await s.server.send('GET', '/api/overview');
  assert.deepEqual([old.json.headline.month, Object.hasOwn(old.json, 'readOnly')], [46.123457, false]);
  assert.equal((await s.server.send('GET', '/api/data')).json.rows.length, 22);
});

test('a question it does not understand is an error, never an answer to another question', async (t) => {
  const s = await serving(t, await studio());
  for (const [target, field] of [['/spend?projct=x', 'projct'], ['/spend?period=lastweek', 'period'], ['/spend?from=2026-13-01', 'from'], ['/spend?group=color', 'group'], ['/spend?month=2026-12&month=2026-11', 'month'], ['/overview?period=month', 'period'], ['/spend?month=0000-01', 'month'], ['/spend?month=9999-12', 'month'], ['/spend?from=0002-01-01&to=2026-12-01', 'from'], ['/spend?period=constructor', 'period'], ['/reports/budgets?from=2026-12-01&to=9999-12-31', 'to']]) {
    const res = await s.raw.get(target);
    assert.deepEqual([res.status, res.json.field], [400, field], target);
  }
  for (const [query, field] of [['project=prj_unknown', 'project'], ['account=1', 'account'], ['source=p1', 'source'], ['provider=orbt', 'provider'], ['kind=usag', 'kind'], ['class=__proto__', 'class'], ['environment=live', 'environment'], ['expense=exp_x', 'expense']]) {
    // An empty answer would read as if nothing had been spent.
    const reports = ['source', 'kind', 'expense'].includes(field) ? [] : ['/reports/records', '/reports/summary', '/reports/summary/file'];
    for (const path of ['/spend', '/records', ...reports, ...(field === 'project' ? ['/revenue'] : [])]) {
      const res = await s.raw.get(`${path}?period=month&${query}`);
      assert.deepEqual([res.status, res.json.code, res.json.field], [404, 'not_found', field], `${path}?${query}`);
    }
  }
  for (const [method, target, status] of [['get', '/nothing', 404], ['get', '/projects/prj_unknown', 404], ['get', '/records/999999', 404], ['get', '/reports/nonsense', 404], ['get', '/reports/constructor', 404], ['get', '/reports/__proto__', 404], ['drop', '/overview', 405], ['patch', '/projects/prj_unknown', 404], ['get', '/projects/%E0%A4%A', 404]]) {
    const res = await s.raw[method](target);
    assert.equal(res.status, status, target);
    assert.equal(typeof res.json.error, 'string');
  }
  assert.equal((await s.server.send('GET', '/api/nothing')).status, 404);
});

test('two answers to which days, and a line to begin with that is no number, are refused', async (t) => {
  const s = await serving(t, await studio());
  const refused = async (target, field, status = 400) => {
    const res = await s.raw.get(target);
    assert.deepEqual([res.status, res.json.field], [status, field], target);
  };
  for (const path of ['/spend', '/records', '/reports/summary', '/reports/summary/file', '/projects', '/revenue']) {
    await refused(`${path}?period=year&month=2026-11`, 'month');
    await refused(`${path}?month=2026-11&from=2026-01-01&to=2026-12-31`, 'from');
    await refused(`${path}?period=month&to=2026-12-05`, 'to');
  }
  for (const offset of ['abc', '-5', '1.5', '1e3', '0x10', ' 1']) await refused(`/records?offset=${encodeURIComponent(offset)}`, 'offset');
  await refused('/records?offset=1&offset=2', 'offset');
  // One of them is fine, and so is a page after the last one.
  for (const query of ['period=year', 'month=2026-11', 'from=2026-12-01&to=2026-12-05', 'from=2026-12-01', 'to=2026-12-05']) assert.ok((await s.get(`/records?${query}`)).count > 0, query);
  assert.deepEqual((await s.get('/records?month=2026-12&offset=9')).records.length, 2);
  assert.deepEqual((await s.get('/records?month=2026-12&offset=500')).records, []);
  // The last day alone is that day alone.
  assert.deepEqual((await s.get('/spend?to=2026-12-05')).units[0].total.net, '10.123456789');
});

test('a share without a project is a mistake of the request, not one of CostWire', async (t) => {
  const s = await serving(t, await studio());
  const cost = { name: 'Server', amount: '5', currency: 'USD', period: 'month', startsOn: '2026-12-01' };
  for (const shares of [[null], ['prj_x'], [5], [[]]]) {
    const res = await s.raw.post('/expenses', { ...cost, shares });
    assert.ok([400, 404].includes(res.status), `${JSON.stringify(shares)}: ${res.status} ${res.text}`);
  }
  const res = await s.raw.post('/expenses', { ...cost, shares: [null] });
  assert.deepEqual([res.status, res.json.field, res.json.error], [400, 'share', 'Every share needs a project and a percentage.']);
  assert.deepEqual((await s.raw.post('/mapping/preview', { items: [], to: [null] })).status, 400);
});

test('several values for one filter are read as "any of these"', async (t) => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-12-01', 'p1', '1')] },
    b: { name: 'Lab', sources: [project('p1', 'Atlas')], entries: [charge('2026-12-02', 'p1', '2')] },
    c: { name: 'Home', sources: [project('p1', 'Garden')], entries: [charge('2026-12-03', 'p1', '4')] },
  });
  const s = await serving(t, app);
  const net = async (query) => (await s.get(`/spend?period=month&${query}`)).units[0]?.total.net;
  assert.equal(await net(`account=${app.uids.a}`), '1');
  assert.equal(await net(`account=${app.uids.a}&account=${app.uids.c}`), '5');
});

test('connecting an account reads it right away and never shows the key', async (t) => {
  const app = testApp();
  const s = await serving(t, app);
  const key = 'orbit-secret-key-1234567890';
  app.answers[key] = { identity: { id: 'org_1', label: 'Studio' }, sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-10', 'p1', '1') };
  assert.equal((await s.get('/state')).empty, true);

  const bad = await s.raw.post('/accounts', { provider: 'orbit', values: {} });
  assert.deepEqual([bad.status, bad.json.field], [400, 'key']);
  app.answers.wrong = reply(401, { error: 'bad key wrong' });
  const refused = await s.raw.post('/accounts', { provider: 'orbit', values: { key: 'wrong' } });
  assert.deepEqual([refused.status, refused.json.code], [422, 'refused']);

  const { account, created } = await s.post('/accounts', { provider: 'orbit', values: { key }, name: 'Studio' });
  assert.equal(created, true);
  await settled(app);
  const page = await s.get(`/accounts/${account}`);
  assert.deepEqual([page.state, page.name, page.month[0].total.net, page.credential.hint], ['ok', 'Studio', '10', '7890']);
  assert.equal((await s.get('/state')).empty, false);

  // The same key again is a question, and the answer goes with a second request.
  const again = await s.raw.post('/accounts', { provider: 'orbit', values: { key } });
  assert.deepEqual([again.status, again.json.code, again.json.ask.kind, again.json.ask.account], [409, 'question', 'replace_key', account]);
  assert.equal((await s.post('/accounts', { provider: 'orbit', values: { key }, answer: 'replace' })).created, false);
  await settled(app);

  for (const target of ['/state', '/overview', '/accounts', `/accounts/${account}`, '/providers', '/alerts', '/reports/records?period=month', '/mapping', '/mapping/file']) {
    assert.doesNotMatch((await s.raw.get(target)).text, /orbit-secret|secret-key/, target);
  }
  assert.equal((await s.get('/sync')).running, false);
  assert.deepEqual(s.server.errors, []);
});

test('recognizing pasted keys says where they are in the text and never repeats them', async (t) => {
  const app = testApp();
  const s = await serving(t, app);
  const key = 'sk-admin-abcdefghijklmnopqrstuvwxyz0123456789';
  const text = `# my keys\nOPENAI_ADMIN_KEY=${key}\nSOMETHING_ELSE=whatever-this-is-it-is-long\n`;
  const answer = await s.raw.post('/accounts/recognize', { text });
  assert.equal(answer.status, 200);
  assert.ok(!answer.text.includes('abcdefghij') && !answer.text.includes('whatever'), 'nothing of the text comes back');
  const { found, unknown } = answer.json;
  assert.deepEqual([found.length, found[0].provider, found[0].missing, unknown], [1, 'openai', [], 1]);
  assert.equal(text.slice(found[0].parts[0].from, found[0].parts[0].to), key);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 0, 'looking is not connecting');
  assert.equal(app.calls.length, 0, 'and nobody is asked');
  // Nothing that could be a key is kept in a log either.
  assert.deepEqual(s.server.errors, []);
  assert.equal((await s.raw.post('/accounts/recognize', { text: 'x'.repeat(200_000) })).status, 413);
});

test('syncs run in the background, can be watched, waited for and stopped', async (t) => {
  const app = testApp();
  const s = await serving(t, app);
  app.answers.a = dollars('30');
  const { account } = await s.post('/accounts', { provider: 'wallet', values: { key: 'a' }, name: 'One' });
  await settled(app);

  let release;
  app.answers.a = () => new Promise((resolve) => { release = () => resolve(dollars('28')); });
  const started = await s.post('/sync', { accounts: [account] });
  assert.deepEqual([started.running, started.runs[0].all, started.runs[0].trigger], [true, false, 'manual']);
  while (!release) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual((await s.get('/sync')).runs[0].accounts, [{ account, name: 'One', provider: 'wallet', state: 'reading' }]);
  assert.equal((await s.get('/state')).sync.running, true);
  release();
  await settled(app);
  assert.equal((await s.get('/sync')).running, false);

  app.answers.a = () => new Promise(() => {});
  const waiting = s.post('/sync', { wait: true });
  while (![...app.runs].some((r) => r.accounts.get(account)?.state === 'reading')) await new Promise((r) => { setTimeout(r, 5); });
  await s.post('/sync/cancel');
  assert.deepEqual((await waiting).results.map((r) => r.outcome), ['cancelled']);
  assert.equal((await s.get(`/accounts/${account}`)).error, null, 'stopping is not a failure of the account');
  assert.equal((await s.raw.post('/sync', { accounts: ['acc_unknown'] })).status, 404);
});

test('projects, mapping, budgets, credits, costs, revenue and rates from start to end', async (t) => {
  const s = await serving(t, await studio());
  const { project: harbor } = await s.post('/projects', { name: 'Harbor', color: 'teal', icon: 'chat' });
  const { project: lab } = await s.post('/projects', { name: 'Lab' });
  const map = await s.get('/mapping');
  const source = map.sources.find((x) => x.name === 'Harbor').key;
  const change = { items: [source], to: [{ project: harbor, share: '75' }, { project: lab }] };
  const preview = await s.post('/mapping/preview', change);
  assert.deepEqual(preview.rows.map((r) => [r.project.name, r.monthAfter]).sort(), [['Harbor', '30'], ['Lab', '10'], ['Unassigned', '6.123456789']]);
  assert.equal((await s.get(`/projects/${harbor}?period=month`)).units.length, 0, 'a preview changes nothing');
  await s.post('/mapping', change);
  assert.equal((await s.get(`/projects/${harbor}?period=month`)).units[0].total.net, '30');
  const [last] = await s.get('/mapping/changes');
  await s.post(`/mapping/changes/${last.id}/undo`);
  assert.equal((await s.get(`/projects/${harbor}?period=month`)).units.length, 0);
  await s.post(`/mapping/changes/${last.id}/redo`);
  await s.patch(`/projects/${lab}`, { name: 'Laboratory', archived: true });
  await s.post('/projects/merge', { from: [lab], into: harbor });
  assert.equal((await s.get(`/projects/${harbor}?period=month`)).units[0].total.net, '40');
  assert.deepEqual((await s.get(`/projects/${lab}`)).movedTo.key, harbor);
  await s.post(`/projects/${lab}/separate`);
  const { project: part } = await s.post(`/projects/${harbor}/split`, { name: 'Pier', items: [source] });
  assert.equal((await s.get(`/projects/${part}?period=month`)).units[0].total.net, '30');
  const refused = await s.raw.drop(`/projects/${part}`);
  assert.deepEqual([refused.status, refused.json.code], [400, 'in_use']);

  const { budget } = await s.post('/budgets', { name: 'Everything', amount: '50', currency: 'USD' });
  await s.patch(`/budgets/${budget}`, { amount: '40' });
  assert.deepEqual((await s.get('/budgets')).map((b) => [b.name, b.spent, b.state]), [['Everything', '46.123456789', 'over']]);
  assert.ok((await s.get('/alerts')).open.some((a) => a.kind === 'budget' && a.severity === 'critical'));
  const alert = (await s.get('/alerts')).open.find((a) => a.kind === 'budget');
  await s.post(`/alerts/${alert.id}/snooze`, { days: 3 });
  assert.equal((await s.get('/alerts')).snoozed.length, 1);
  await s.post(`/alerts/${alert.id}/reopen`);
  await s.post(`/alerts/${alert.id}/dismiss`);
  assert.deepEqual((await s.get(`/alerts/${alert.id}/history`)).map((h) => h.state), ['open', 'snoozed', 'open', 'dismissed']);
  await s.drop(`/budgets/${budget}`);

  const { credit } = await s.post('/credits', { scope: 'provider', target: 'orbit', amount: '10', currency: 'USD' });
  await s.patch(`/credits/${credit}`, { amount: '20' });
  assert.deepEqual((await s.get('/credits')).map((c) => [c.amount, c.used]), [['20', '20']]);
  await s.drop(`/credits/${credit}`);

  const { expense } = await s.post('/expenses', { name: 'Hosting', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-12-01', shares: [{ project: harbor }] });
  await s.patch(`/expenses/${expense}`, { amount: '15', from: '2027-01-01' });
  await s.post(`/expenses/${expense}/pause`, { from: '2027-02-01' });
  await s.post(`/expenses/${expense}/resume`, { on: '2027-03-01' });
  await s.drop(`/expenses/${expense}/prices/2027-01-01`);
  await s.post(`/expenses/${expense}/cancel`, { on: '2027-04-01' });
  const { expenses, upcoming } = await s.get('/expenses');
  assert.deepEqual([expenses[0].amount, expenses[0].endsOn, upcoming.map((u) => u.day)], ['12', '2027-04-01', ['2027-01-01']]);
  await s.drop(`/expenses/${expense}`);

  const { revenue } = await s.post('/revenue', { name: 'Sales', amount: '100', currency: 'USD', day: '2026-12-02', project: harbor });
  await s.patch(`/revenue/${revenue}`, { amount: '120' });
  const money = await s.get('/revenue?period=month');
  assert.deepEqual([money.entries.length, money.units[0].contribution], [1, '73.876543211']);
  await s.drop(`/revenue/${revenue}`);

  await s.post('/rates', { base: 'EUR', quote: 'USD', day: '2026-12-01', rate: '1.1' });
  assert.equal((await s.get('/rates')).manual.length, 1);
  await s.drop('/rates/EUR/USD/2026-12-01');
  assert.equal((await s.get('/rates')).manual.length, 0);
  assert.equal((await s.post('/rates/refresh')).state, 'off');

  assert.equal((await s.patch('/settings', { alerts: { sensitivity: 'high' } })).alerts.sensitivity, 'high');
  assert.equal((await s.get('/settings')).alerts.sensitivity, 'high');
  const choices = await s.get('/choices');
  assert.ok(choices.periods.length && choices.icons.length && choices.reports.length === 9);
  assert.deepEqual(s.server.errors, []);
});

test('accounts: change, enter a top-up, disconnect, join and erase', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-api-'));
  const app = testApp({ now: '2026-12-01T00:00:00Z', dataDir: dir, secrets: undefined });
  const s = await serving(t, app);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  app.answers.a = dollars('30');
  app.answers.b = dollars('9');
  const connect = async (key, name) => (await s.post('/accounts', { provider: 'wallet', values: { key }, name, store: 'file' })).account;
  const one = await connect('a', 'One');
  await settled(app);
  app.at('2026-12-03T00:00:00Z').answers.a = dollars('45');
  await s.post('/sync', { wait: true });
  const { event } = await s.post(`/accounts/${one}/events`, { amount: '20', unit: 'USD', at: '2026-12-02' });
  assert.deepEqual((await s.get(`/accounts/${one}`)).events.map((e) => [e.id, e.amount]), [[event, '20']]);
  assert.equal((await s.get('/spend?period=month')).units[0].total.net, '5', '30 + 20 − 45');
  await s.drop(`/accounts/${one}/events/${event}`);
  await s.patch(`/accounts/${one}`, { name: 'Main', lowBalance: '50', environment: 'production' });
  assert.deepEqual((await s.get(`/accounts/${one}`)).balances.map((b) => b.low), ['50']);

  const two = await connect('b', 'Two');
  await settled(app);
  await s.post(`/accounts/${two}/disconnect`);
  assert.equal((await s.get(`/accounts/${two}`)).credential, null);
  const wrong = await s.raw.post(`/accounts/${two}/erase`, { confirm: 'two' });
  assert.deepEqual([wrong.status, wrong.json.code], [400, 'confirm']);
  await s.post(`/accounts/${two}/erase`, { confirm: 'Two' });
  assert.equal((await s.raw.get(`/accounts/${two}`)).status, 404);
  const three = await connect('b', 'Three');
  await settled(app);
  await s.post('/accounts/join', { from: three, into: one });
  assert.deepEqual((await s.get('/accounts')).map((a) => a.name), ['Main']);
  assert.deepEqual((await s.get('/backups')).map((b) => b.why).sort(), ['Before erasing an account', 'Before joining two accounts']);
  assert.deepEqual(s.server.errors, []);
});

test('a file with charges: look, use, take out, put back', async (t) => {
  const s = await serving(t, testApp());
  const text = 'Date,Item,Cost\n2026-11-03,Server,€4.51\n2026-11-04,Server,€0.49\n';
  const plan = await s.post('/imports/preview', { text, file: 'november.csv', service: 'Hetzner' });
  assert.deepEqual([plan.totals, plan.ask], [[{ unit: 'EUR', amount: '5', lines: 2 }], []]);
  assert.deepEqual(await s.get('/imports'), []);
  const done = await s.post('/imports', { text, file: 'november.csv', service: 'Hetzner' });
  const total = async () => (await s.get('/spend?month=2026-11')).units[0]?.total.net ?? null;
  assert.equal(await total(), '5');
  assert.deepEqual((await s.get(`/imports?account=${done.account}`)).map((f) => [f.file, f.lines]), [['november.csv', 2]]);
  assert.deepEqual((await s.get(`/accounts/${done.account}`)).imports.map((f) => f.id), [done.id]);
  assert.ok((await s.post(`/imports/${done.id}/undo`)).undoneAt);
  assert.equal(await total(), null);
  await s.post(`/imports/${done.id}/redo`);
  assert.equal(await total(), '5');

  const twice = await s.raw.post('/imports', { text, service: 'Hetzner' });
  assert.deepEqual([twice.status, twice.json.code], [400, 'already']);
  const open = await s.raw.post('/imports', { text: 'Date,Cost\n2026-11-03,4.51\n', service: 'Hetzner' });
  assert.deepEqual([open.status, open.json.code, open.json.field], [400, 'open', 'currency']);
  // A bill can be larger than anything else that is sent here.
  const long = `Date,Item,Cost\n${'2026-11-05,Traffic for a server with quite a long name,€0.01\n'.repeat(20_000)}`;
  assert.equal((await s.post('/imports/preview', { text: long, service: 'Hetzner' })).totals[0].amount, '200');
});

test('files are offered under a clear name', async (t) => {
  const app = await studio();
  matchProjects(app);
  const s = await serving(t, app);
  const csv = await s.raw.get('/reports/projects/file?month=2026-12');
  assert.equal(csv.headers['content-disposition'], 'attachment; filename="costwire-projects-2026-12.csv"');
  assert.match(csv.headers['content-type'], /^text\/csv/);
  assert.match(csv.text, /\r\nHarbor,/);
  const json = await s.raw.get('/reports/records/file?month=2026-11&format=json');
  assert.equal(json.headers['content-disposition'], 'attachment; filename="costwire-records-2026-11.json"');
  const map = await s.raw.get('/mapping/file');
  assert.match(map.headers['content-disposition'], /costwire-projects-2026-12-10\.json/);
  const plan = await s.post('/mapping/import', { file: map.json });
  assert.deepEqual([plan.created, plan.reused.sort()], [[], ['Atlas', 'Harbor']]);
  assert.equal((await s.raw.get('/reports/projects/file?table=nothing')).status, 400);
});

test('large answers are packed when the browser can unpack them', async (t) => {
  const s = await serving(t, await studio());
  const res = await s.raw.get('/overview', undefined, { 'accept-encoding': 'gzip, br' });
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.equal(JSON.parse(gunzipSync(res.raw)).main, 'USD');
  assert.equal((await s.raw.get('/overview')).headers['content-encoding'], undefined);
});

test('a read-only copy refuses every write before looking at it, and keeps private things to itself', async (t) => {
  const app = await studio();
  matchProjects(app);
  app.readOnly = true;
  const s = await serving(t, app);
  const before = app.store.revision;
  for (const route of ROUTE_LIST.filter((r) => r.method !== 'GET')) {
    const target = route.path.replace(/:\w+/g, 'x');
    for (const [body, headers] of [[{}, {}], ['{not json', {}], ['a=1', { 'content-type': 'application/x-www-form-urlencoded' }]]) {
      const res = await s.server.send(route.method, target, { body, headers });
      assert.deepEqual([res.status, res.json], [403, { error: 'This CostWire is read-only.' }], `${route.method} ${target}`);
    }
  }
  for (const [method, target] of [['POST', '/api/sync'], ['POST', '/api/connections'], ['DELETE', '/api/connections/openai']]) assert.equal((await s.server.send(method, target, { body: {} })).status, 403);
  assert.equal(app.store.revision, before);

  assert.equal((await s.server.send('GET', '/api/overview')).json.readOnly, true);
  const state = await s.get('/state');
  assert.deepEqual([state.readOnly, state.data, state.sync.automatic], [true, null, false]);
  assert.equal((await s.raw.get('/backups')).status, 403);
  assert.equal((await s.raw.get('/backups/costwire-2026-12-10-12-00-00-manual.db/file')).status, 403);
  const [account] = await s.get('/accounts');
  assert.deepEqual([account.credential, account.identity.label, account.identity.id], [null, null, null], 'how the owner signs in is not shown');
  assert.deepEqual((await s.get('/providers')).stores, []);
});

test('a read-only copy never says whose an account is, what it is read with, or what a provider answered', async (t) => {
  PROVIDERS.set('guild', { ...orbit, id: 'guild', name: 'Guild', options: [{ name: 'org', label: 'Organization', env: 'GUILD_ORG' }] });
  const app = testApp({ env: { GUILD_ORG: 'option-from-the-environment' } });
  const s = await serving(t, app);
  t.after(() => PROVIDERS.delete('guild'));
  // As a provider answers that names an account by the e-mail address of its owner.
  const says = (n) => ({ identity: { id: `account-id-${n}`, label: 'jane.owner@private.example' }, sources: [project(`p${n}`, 'Harbor')], entries: [...daily('2026-12-01', '2026-12-10', `p${n}`, '1'), charge('2026-12-09', `p${n}`, '40')], gaps: [{ what: 'credits', why: 'HTTP 500 for jane.owner@private.example' }] });
  Object.assign(app.answers, { 'key-one-abcdef1111': says(1), 'key-two-abcdef2222': says(2) });
  await s.post('/accounts', { provider: 'orbit', values: { key: 'key-one-abcdef1111' } });
  const { account } = await s.post('/accounts', { provider: 'guild', values: { key: 'key-two-abcdef2222' }, options: { org: 'option-from-the-page' } });
  await settled(app);
  matchProjects(app);
  const [first] = (await s.get('/projects')).projects;
  await s.post('/budgets', { scope: 'all', amount: '5', currency: 'USD' });
  await s.post('/credits', { scope: 'account', target: account, amount: '1', unit: 'USD', period: 'month' });
  // One of them is refused from now on, and the refusal names the owner as well.
  app.answers['key-two-abcdef2222'] = reply(401, { error: 'jane.owner@private.example of account-id-2 may not' });
  await s.post('/sync', { accounts: [account] });
  await settled(app);
  const told = await s.get(`/accounts/${account}`);
  assert.match(`${told.error} ${told.alerts[0].detail} ${told.syncs[0].message} ${told.gaps[0].why}`, /(jane\.owner@private\.example.*){4}/, 'the owner is told everything');
  assert.match(told.alerts[0].detail, /may not\. Figures are from Dec 10, 2026\.$/);
  assert.deepEqual([told.name, told.options], ['Guild', { org: 'option-from-the-page' }]);

  app.at('2026-12-10T14:00:00Z').readOnly = app.store.readOnly = true;
  const line = (await s.get('/records?period=month')).records[0].id;
  const [budget] = await s.get('/budgets');
  const { open } = await s.get('/alerts');
  assert.ok(open.some((a) => a.kind === 'sync') && open.every((a) => a.kind in ALERT_KINDS));
  const spikes = open.filter((a) => a.kind === 'spike').map((a) => a.id);
  assert.equal(spikes.length, 1);
  const reports = (await s.get('/reports')).map((r) => r.id);
  const ids = { accounts: [account], projects: [first.key], budgets: [budget.uid], records: [line], alerts: open.map((a) => a.id), reports };
  const addresses = ROUTE_LIST.filter((r) => r.method === 'GET').flatMap(({ path: route }) => {
    const many = (route.endsWith('/investigation') ? spikes : route.includes(':') ? ids[route.split('/')[3]] : [null]) ?? [];
    return many.flatMap((id) => (route.endsWith('/:kind/file') ? ['?format=csv', '?format=json'] : ['']).map((query) => ({ route, target: `${route.replace(/:\w+/, id)}${query}` })));
  });
  const seen = new Set();
  for (const { route, target } of [...addresses, { target: '/api/overview' }, { target: '/api/data' }]) {
    const res = await s.server.send('GET', target);
    if (res.status === 403) continue;
    assert.equal(res.status, 200, target);
    seen.add(route);
    assert.doesNotMatch(res.text, /jane\.owner|account-id-|option-from|1111\b|2222\b/, target);
  }
  const closed = ROUTE_LIST.filter((r) => r.method === 'GET' && !seen.has(r.path)).map((r) => r.path.replace('/api/v1', ''));
  assert.deepEqual(closed, ['/backups', '/backups/:name/file'], 'every other address was looked at');

  const shown = await s.get(`/accounts/${account}`);
  assert.deepEqual([shown.state, shown.error, shown.errorKind, shown.connected, shown.syncs, shown.gaps], ['error', 'A read-only copy does not say why.', 'auth', true, [], []]);
  const cards = (await s.server.send('GET', '/api/overview')).json.cards.filter((c) => ['orbit', 'guild'].includes(c.id));
  assert.deepEqual(cards.map((c) => [c.id, c.connected, c.status.state]), [['guild', true, 'stale'], ['orbit', true, 'ok']], 'and 0.1.0 still sees what is connected');
});

test('a read-only copy with an access token can be opened in a browser', async (t) => {
  const app = await studio();
  app.readOnly = true;
  const token = 'a-long-enough-access-token';
  const server = await serveApp(app, { token });
  t.after(() => server.close());
  const session = (method, body, headers) => server.send(method, '/api/v1/session', { body, headers });
  assert.equal((await session('POST', { token: 'wrong' })).status, 401);
  assert.equal((await session('POST', `token=${token}`, { 'content-type': 'application/x-www-form-urlencoded' })).status, 415);
  const signed = await session('POST', { token });
  assert.equal(signed.status, 200);
  const cookie = signed.headers['set-cookie'][0].split(';')[0];
  assert.equal((await server.send('GET', '/api/v1/state', { headers: { cookie } })).json.readOnly, true);
  assert.equal((await server.send('POST', '/api/v1/projects', { body: { name: 'Harbor' }, headers: { cookie } })).status, 403);
  assert.equal((await session('DELETE', undefined, { cookie })).status, 200);
  assert.equal((await server.send('GET', '/api/v1/state', { headers: { cookie } })).status, 401);
});

test('every GET route answers on an empty CostWire', async (t) => {
  const s = await serving(t, testApp());
  for (const route of ROUTE_LIST.filter((r) => r.method === 'GET' && !r.path.includes(':'))) {
    const res = await s.server.send('GET', route.path);
    assert.equal(res.status, 200, `${route.path}: ${res.text.slice(0, 200)}`);
  }
  for (const kind of (await s.get('/reports')).map((r) => r.id)) assert.equal((await s.raw.get(`/reports/${kind}?period=month`)).status, 200, kind);
  assert.deepEqual(s.server.errors, []);
});

test('words that every object in JavaScript knows are wrong answers like any other', async (t) => {
  const { server } = await serving(t, await studio());
  const found = {};
  for (const { method, path: at, query } of ROUTE_LIST) {
    if (method !== 'GET' || at.includes(':')) continue;
    for (const name of query ?? []) {
      for (const word of ['constructor', '__proto__', 'toString']) {
        const { status } = await server.send('GET', `${at}?${name}=${word}`);
        if (status >= 500 || (status === 200 && ['group', 'period', 'forecast', 'format'].includes(name))) found[`${at}?${name}=${word}`] = status;
      }
    }
  }
  assert.deepEqual([found, server.errors], [{}, []]);
});

test('a mistake inside CostWire is logged, not shown', async (t) => {
  const app = await studio();
  const s = await serving(t, app);
  app.book = () => { throw new TypeError('secret internals at C:\\Users\\someone'); };
  const res = await s.raw.get('/overview');
  assert.deepEqual([res.status, res.json.code], [500, 'internal']);
  assert.doesNotMatch(res.text, /internals|someone/);
  assert.equal(s.server.errors.length, 1);
});

test('backups can be made, fetched and gone back to while the dashboard runs', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-api-'));
  const app = testApp({ dataDir: dir });
  const s = await serving(t, app);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  await s.post('/projects', { name: 'Harbor' });
  const made = await s.post('/backups');
  assert.match(made.name, /^costwire-2026-12-10-12-00-00-manual\.db$/);
  const copy = await s.raw.get(`/backups/${made.name}/file`);
  assert.equal(copy.raw.subarray(0, 15).toString(), 'SQLite format 3');
  assert.deepEqual(copy.raw, readFileSync(path.join(dir, 'backups', made.name)));

  await s.post('/projects', { name: 'Atlas' });
  assert.equal((await s.get('/projects')).projects.length, 2);
  app.at('2026-12-10T12:05:00Z');
  await s.post(`/backups/${made.name}/restore`);
  assert.deepEqual((await s.get('/projects')).projects.map((p) => p.name), ['Harbor'], 'nothing remembered from before');
  const [latest] = await s.get('/backups');
  assert.equal(latest.why, 'Before restoring another backup');
  app.at('2026-12-10T12:06:00Z');
  await s.post(`/backups/${latest.name}/restore`);
  assert.equal((await s.get('/projects')).projects.length, 2, 'and back again');

  for (const name of ['../costwire.db', 'costwire.db', '..%2F..%2Fcostwire.db', 'costwire-2026-12-10-12-00-00-other.db']) assert.equal((await s.raw.get(`/backups/${encodeURIComponent(name)}/file`)).status, 404, name);
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.part')), [], 'nothing is left behind');
  assert.equal(dayOf(app.now()), '2026-12-10');
});

test('the page is told what it can offer, and what somebody put away', async (t) => {
  const s = await serving(t, await studio());
  const { methods, periods, alerts, reports } = await s.get('/choices');
  assert.deepEqual(methods.map((m) => m.id), ['recent', 'month']);
  assert.ok([...methods, ...periods, ...alerts, ...reports].every((x) => x.id && x.name) && methods.every((m) => m.detail));
  const { setup, notices } = await s.get('/state');
  assert.deepEqual(setup, { account: true, read: true, cost: false, project: false, budget: false, hidden: false });
  assert.deepEqual(notices, []);
  await s.post('/notices/setup/dismiss');
  assert.equal((await s.get('/state')).setup.hidden, true);
  assert.equal((await s.raw.post(`/notices/${'x'.repeat(101)}/dismiss`)).status, 400);
});
