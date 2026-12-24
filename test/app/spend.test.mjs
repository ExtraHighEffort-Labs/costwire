import test from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../../src/sync/run.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';
import { assign, createProject, matchProjects, mergeProjects } from '../../src/app/projects.mjs';
import { readPeriod } from '../../src/app/query.mjs';
import { explainRecord, intervalFor, records, sortRows, spend } from '../../src/app/spend.mjs';
import { connect, createAccount } from '../../src/app/accounts.mjs';
import { listAccounts } from '../../src/app/accounts-view.mjs';
import { budgetPage, createBudget, listBudgets } from '../../src/app/budgets.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { report, reportPage } from '../../src/app/reports.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { saveResult } from '../../src/store/ledger.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, plainly, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

const net = (rows, unit = 'USD') => Object.fromEntries(rows.map((r) => [r.name, r.units.find((u) => u.unit === unit)?.total.net]));
const sum = (list) => toDecimal(list.reduce((a, b) => a + parseAmount(b), 0n));

/**
 * December 10th, noon. Harbor costs $2 a day and $0.50 so far today; Lantern cost $30 once and got
 * $10 back; $1 belongs to nobody. Orbit gives $10 a month from December on. In November Harbor cost $1 a day.
 */
async function books(options) {
  const app = await withOrbit({
    a: {
      name: 'Studio',
      sources: [project('p1', 'Harbor'), project('p2', 'Lantern'), project('p4', 'default')],
      entries: [
        ...daily('2026-11-01', '2026-11-30', 'p1', '1'), ...daily('2026-12-01', '2026-12-09', 'p1', '2'), charge('2026-12-10', 'p1', '0.5'),
        charge('2026-12-05', 'p2', '30'), charge('2026-12-06', 'p2', '-10', { kind: 'refund', item: 'Refund' }), charge('2026-12-07', 'p4', '1'),
      ],
    },
  }, options);
  matchProjects(app);
  const id = app.store.insert('credits', { uid: 'crd_1', name: 'Orbit credit', scope: 'provider', target: 'orbit', unit: 'USD', every: 1, period: 'month', anchor: '2000-01-01', starts_on: '2026-12-01', created_at: '2026-12-01', updated_at: '2026-12-01' });
  app.store.write(() => app.store.insert('credit_amounts', { credit_id: id, from_day: '2026-12-01', amount: 10_000_000_000n }));
  return app;
}

test('two plans of one day come round one by one', async () => {
  const plan = (day, amount, item) => charge(day, 'p1', amount, { kind: 'fee', item });
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [plan('2026-11-12', '20', 'Plan'), plan('2026-11-12', '5', 'Numbers'), plan('2026-12-09', '20', 'Plan')] },
  });
  // The plan came three days early. The numbers are still due on the 12th.
  const month = plainly(spend(app, { period: 'month' }));
  assert.deepEqual([month.units[0].total.net, month.units[0].forecast.net], ['20', '25']);
  assert.deepEqual(month.series.points.filter((p) => Number(p.expected)).map((p) => [p.day, p.expected]), [['2026-12-12', '5']]);
});

test('every way of splitting the same spend adds up to the same total', async () => {
  const app = await books();
  // 18 + 0.5 + 30 − 10 + 1 = 39.50 charged, less the $10 credit.
  for (const group of ['project', 'provider', 'account', 'source', 'environment', 'class', 'kind', 'category', 'item']) {
    const s = plainly(spend(app, { group }));
    const [usd] = s.units;
    assert.deepEqual([usd.unit, usd.total.gross, usd.total.credits, usd.total.net], ['USD', '39.5', '-10', '29.5'], group);
    assert.equal(sum(s.rows.map((r) => r.units[0].total.net)), '29.5', group);
    assert.equal(sum(s.rows.map((r) => r.units[0].total.gross)), '39.5', group);
    for (const interval of ['day', 'week', 'month']) {
      const points = plainly(spend(app, { group, interval })).series.points;
      assert.equal(sum(points.map((p) => p.net)), '29.5', `${group} by ${interval}`);
    }
  }
});

test('spend can be split by what it is for and where it runs', async () => {
  const app = await withOrbit({ a: {
    name: 'Studio', sources: [{ ...project('p1', 'Harbor'), environment: 'production' }, { ...project('p2', 'Lantern'), environment: 'staging' }, project('p3', 'Odd')],
    entries: [charge('2026-12-02', 'p1', '8'), charge('2026-12-02', 'p2', '3'), charge('2026-12-02', 'p3', '1')],
  } });
  createExpense(app, { name: 'harbor.example', category: 'domain', amount: '12', currency: 'USD', period: 'year', startsOn: '2026-12-01' });
  createExpense(app, { name: 'Office', category: 'other', amount: '40', currency: 'USD', period: 'month', startsOn: '2026-12-05' });
  const rows = (group) => plainly(spend(app, { group })).rows.map((r) => [r.key, r.name, r.units[0].total.net]);
  assert.deepEqual(rows('environment'), [['none', 'Not set', '53'], ['production', 'Production', '8'], ['staging', 'Staging', '3']]);
  assert.deepEqual(rows('category').map(([key, , net]) => [key, net]), [['other', '40'], ['domain', '12'], ['usage', '12']].sort((a, b) => b[1] - a[1] || (a[0] === 'usage' ? -1 : 1)));
  // Split by fixed cost there is no row for what services charge. It still counts in the total.
  const s = plainly(spend(app, { group: 'expense' }));
  assert.deepEqual(s.rows.map((r) => [r.name, r.units[0].total.net]), [['Office', '40'], ['harbor.example', '12']]);
  assert.equal(s.units[0].total.net, '64');
});

test('days for three months, weeks for a year, then months', () => {
  const of = (from, to, wanted) => intervalFor({ from, to }, wanted);
  // October 1 to December 31 are 92 days. 2027 has 365, and 35 more end on February 4.
  assert.deepEqual([of('2026-10-01', '2026-12-31'), of('2026-09-30', '2026-12-31')], ['day', 'week']);
  assert.deepEqual([of('2027-01-01', '2028-02-04'), of('2027-01-01', '2028-02-05')], ['week', 'month']);
  assert.deepEqual([of('2026-10-01', '2026-12-31', 'month'), of('2026-10-01', '2026-12-31', 'auto')], ['month', 'day']);
});

test('a chart that is split shows its biggest parts, and all others as one', async () => {
  const costs = { a: '7', b: '6', c: '5', d: '4', e: '3', f: '2', g: '1' };
  const app = await withOrbit({ all: {
    name: 'Studio', sources: [...Object.keys(costs), 'h'].map((id) => project(id, `App ${id}`)),
    entries: [...Object.entries(costs).flatMap(([id, amount]) => daily('2026-12-08', '2026-12-10', id, amount)), charge('2026-12-09', 'h', '-9.5', { kind: 'refund' })],
  } });
  const days = { from: '2026-12-08', to: '2026-12-10', group: 'source' };
  const key = Object.fromEntries([...Object.keys(costs), 'h'].map((id) => [id, String(sourceId(app, id))]));
  const chart = (params) => plainly(spend(app, { ...days, stack: 1, ...params }).series);
  const { parts, points } = chart();
  assert.deepEqual(parts, ['a', 'b', 'c', 'd', 'e'].map((id) => key[id]), 'the biggest first');
  assert.deepEqual(points.map((p) => p.parts.map((x) => [x.key, x.net])), [['rest', '3'], ['rest', '-6.5'], ['rest', '3']].map((rest) => [...parts.map((k, i) => [k, String(7 - i)]), rest]));
  for (const p of points) assert.equal(sum(p.parts.map((x) => x.net)), p.net, 'the parts are the whole');

  // One more than five is shown by its name: a rest of one is not a rest.
  const six = chart({ source: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => key[id]) });
  assert.deepEqual([six.parts.length, six.points.every((p) => p.parts.every((x) => x.key !== 'rest'))], [6, true]);
  // What only got money back is no part of a bar.
  const back = chart({ source: [key.a, key.h] });
  assert.deepEqual([back.parts, back.points[1].parts], [[key.a], [{ key: key.a, net: '7' }, { key: 'rest', net: '-9.5' }]]);
  for (const params of [{ stack: undefined }, { group: 'item' }]) assert.ok(!('parts' in chart(params)) && !('parts' in chart(params).points[0]));
});

test('a chart is the numbers above it, credits on the bill included', async () => {
  // $3 a day, less $1 a day of credit that Orbit lists itself.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-12-01', '2026-12-09', 'p1', '3'), ...daily('2026-12-01', '2026-12-09', 'p1', '-1', { kind: 'credit', item: 'Startup credit' })] } });
  const ask = (params) => plainly(spend(app, params));
  const added = (points, key) => sum(points.map((p) => p[key]));
  const { units: [month], series: { points } } = ask({});
  // Nine days recorded, and 21.5 to come. Nobody knows whether Orbit goes on giving its credit.
  assert.deepEqual([month.total.gross, month.total.net, month.forecast.gross, month.forecast.net], ['27', '18', '91.5', '82.5']);
  assert.deepEqual([added(points, 'gross'), added(points, 'net'), added(points, 'expected'), added(points, 'expectedNet')], ['27', '18', '64.5', '64.5']);
  assert.deepEqual([points[8], points[9], points[10]].map((p) => [p.day, p.to, p.gross, p.net, p.expected, p.expectedNet, p.future]), [
    ['2026-12-09', '2026-12-09', '3', '2', '0', '0', false], ['2026-12-10', '2026-12-10', '0', '0', '1.5', '1.5', false], ['2026-12-11', '2026-12-11', '0', '0', '3', '3', true],
  ]);
  // Weeks are cut where the month is: December 2026 begins on a Tuesday and ends on a Thursday.
  assert.deepEqual(ask({ interval: 'week' }).series.points.map((p) => [p.day, p.to, p.net]), [['2026-12-01', '2026-12-06', '12'], ['2026-12-07', '2026-12-13', '6'], ['2026-12-14', '2026-12-20', '0'], ['2026-12-21', '2026-12-27', '0'], ['2026-12-28', '2026-12-31', '0']]);

  // $30 of a credit entered here pay for all $18 so far, for $10.50 until the 13th, and for $1.50 on the 14th.
  createCredit(app, { name: 'Voucher', scope: 'provider', target: 'orbit', unit: 'USD', amount: '30', startsOn: '2026-12-01' });
  const later = ask({});
  assert.deepEqual([later.units[0].total.net, later.units[0].forecast.gross, later.units[0].forecast.net], ['0', '91.5', '52.5']);
  assert.deepEqual([added(later.series.points, 'net'), added(later.series.points, 'expected'), added(later.series.points, 'expectedNet')], ['0', '64.5', '52.5']);
  assert.deepEqual(later.series.points.slice(12, 15).map((p) => p.expectedNet), ['0', '1.5', '3']);
});

test('the parts of a chart that cost the same are in the order of their names, and what came to nothing is none', async () => {
  const names = { a: 'Delta', b: 'Alpha', c: 'Charlie', d: 'Bravo' };
  const app = await withOrbit({ all: {
    name: 'Studio', sources: Object.entries(names).map(([id, name]) => project(id, name)),
    entries: [...['a', 'b', 'd'].map((id) => charge('2026-12-08', id, '5')), charge('2026-12-09', 'd', '1'), charge('2026-12-08', 'c', '4'), charge('2026-12-09', 'c', '-4', { kind: 'refund' })],
  } });
  const { series: { parts, points } } = plainly(spend(app, { from: '2026-12-08', to: '2026-12-09', group: 'source', stack: 1 }));
  const nameOf = Object.fromEntries(Object.entries(names).map(([id, name]) => [String(sourceId(app, id)), name]));
  assert.deepEqual(parts.map((key) => nameOf[key]), ['Bravo', 'Alpha', 'Delta']);
  assert.deepEqual(points.map((p) => p.parts.map((x) => [nameOf[x.key] ?? x.key, x.net])), [[['Bravo', '5'], ['Alpha', '5'], ['Delta', '5'], ['rest', '4']], [['Bravo', '1'], ['rest', '-4']]]);
});

test('small lines show what was left to pay', async () => {
  const app = await books();
  const row = (params, name = 'Harbor') => spend(app, { group: 'project', ...params }).rows.find((r) => r.name === name).units[0].spark;
  // The credit pays for four days, and for an eighth of a dollar on the fifth.
  assert.deepEqual(row({}), [0, 0, 0, 0, 1.875, 2, 2, 2, 2, 0.5]);
  assert.deepEqual(row({ from: '2026-12-09', to: '2026-12-10' }), [2, 0.5], 'two days are a line');
});

test('small lines have a number for each day, and for several days in a long period', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  readOnce(app, { name: 'June', from: '2025-06-01', to: '2025-06-30', at: '2026-12-10T12:00:00Z' });
  readOnce(app, { name: 'Autumn', from: '2026-10-01', to: '2026-12-10', at: '2026-12-10T12:00:00Z' });
  const line = (from, to = '2026-12-10') => spend(app, { from, to }).rows[0].units[0].spark;
  assert.deepEqual(line('2026-09-29').slice(0, 4), [0, 0, 0.1, 0.1]);
  assert.equal(line('2026-09-09').length, 93, 'three months, day by day');
  assert.deepEqual([line('2026-09-08').length, line('2026-09-08').slice(-2)], [47, [0.2, 0.2]], 'one day more, and two days share a number');
  // Two years and four months: 14 days in each number, and the last one has what is left.
  const long = line('2024-08-01');
  assert.deepEqual([long.length, long.filter(Boolean).length, long.reduce((a, b) => a + b, 0).toFixed(1)], [62, 3 + 6, '10.1'], '30 days in June and 71 in autumn');
  assert.deepEqual(line('2026-12-10'), null, 'one day has no line');
});

test('an account that only counts credits gets a chart of credits, not an empty one in dollars', async () => {
  const app = await withOrbit({ a: { name: 'Voices', sources: [project('p1', 'Harbor')], entries: daily('2026-12-08', '2026-12-10', 'p1', '250', { unit: 'credits' }) }, b: { name: 'Studio', sources: [project('p2', 'Lantern')], entries: daily('2026-12-08', '2026-12-10', 'p2', '3') } });
  const drawn = (params) => { const { series } = plainly(spend(app, { group: 'source', from: '2026-12-08', to: '2026-12-10', ...params })); return [series.unit, series.points.map((p) => p.net)]; };
  assert.deepEqual(drawn({ account: app.uids.a }), ['credits', ['250', '250', '250']]);
  assert.deepEqual(drawn({}), ['USD', ['3', '3', '3']], 'money leads wherever there is some');
  assert.deepEqual(drawn({ unit: 'credits' }), ['credits', ['250', '250', '250']]);
});

test('the credit is used in date order and shared by that day’s charges', async () => {
  const app = await books();
  // Dec 1–4 use $8. On the 5th $2 is left for charges of 2 and 30: 0.125 and 1.875.
  assert.deepEqual(net(plainly(spend(app, { group: 'project' })).rows), { Lantern: '18.125', Harbor: '10.375', Unassigned: '1' });
});

test('from a project down to a single line, nothing is lost on the way', async () => {
  const app = await books();
  const harbor = uidOf(app, 'Harbor');
  const top = plainly(spend(app, { group: 'project' })).rows.find((r) => r.name === 'Harbor').units[0].total;
  const providers = plainly(spend(app, { group: 'provider', project: harbor }));
  assert.deepEqual(providers.rows.map((r) => [r.name, r.units[0].total.net]), [['Orbit', top.net]]);
  const sources = plainly(spend(app, { group: 'source', project: harbor, provider: 'orbit' }));
  assert.deepEqual(sources.rows.map((r) => [r.name, r.ref, r.accountName, r.units[0].total.net]), [['Harbor', 'p1', 'Studio', top.net]]);
  const lines = plainly(records(app, { project: harbor, source: sources.rows[0].key }));
  assert.equal(lines.count, 10);
  assert.equal(sum(lines.records.map((r) => r.net)), top.net);
  assert.equal(sum(lines.records.map((r) => r.credit)), top.credits);
  assert.equal(lines.records[0].day, '2026-12-10', 'newest first');
});

test('page by page, the lines are the same as all of them at once, and only the days of a page are read', async () => {
  const models = (id, ...items) => items.flatMap((item, i) => daily('2026-10-25', '2026-12-10', id, String(i + 0.25), { item }));
  const app = await withOrbit({ a: {
    name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')],
    entries: [...models('p1', 'Large', 'Small', 'Voice'), ...models('p2', 'Large', 'Tiny'), charge('2026-12-06', 'p2', '-10', { kind: 'refund', item: 'Refund' })],
  } });
  matchProjects(app);
  createCredit(app, { name: 'Orbit credit', scope: 'provider', target: 'orbit', unit: 'USD', amount: '10', period: 'month', startsOn: '2026-12-01' });
  createExpense(app, { name: 'Server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-10-28' });
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: uidOf(app, 'Harbor'), share: '50' }, { project: uidOf(app, 'Lantern'), share: '50' }] });
  // Which days the single lines are read for.
  const asked = [];
  const prepare = app.store.prepare.bind(app.store);
  app.store.prepare = (sql) => {
    const statement = prepare(sql);
    return !/\bid, item\b/.test(sql) ? statement : { setReturnArrays: (on) => statement.setReturnArrays(on), all: (...given) => { asked.push(given.slice(0, 2)); return statement.all(...given); } };
  };
  const span = { from: '2026-10-25', to: '2026-12-10' };
  const face = (l) => [l.day, l.id, l.item, l.project, l.net].join(' ');
  const whole = report(app, 'records', span).tables[0];
  const all = plainly(whole.rows).map(face).reverse();
  // Two projects share each line of one key, so it is there twice. Two fixed costs, on October 28 and November 28.
  const { n, shared } = app.store.get("SELECT COUNT(*) AS n, SUM(s.ref = 'p2') AS shared FROM entries e JOIN sources s ON s.id = e.source_id WHERE day >= '2026-10-25'");
  assert.equal(all.length, n + shared + 2);
  assert.ok(all.length > 300);

  const pages = [];
  for (let offset = 0; offset < all.length; offset += 100) {
    asked.length = 0;
    const page = plainly(records(app, { ...span, offset: String(offset) }));
    assert.deepEqual([page.count, page.units[0].total.net], [all.length, plainly(whole.totals)[0].net], 'the count and the total are of every line');
    assert.deepEqual(asked, [[page.records.at(-1).day, page.records[0].day]]);
    pages.push(...page.records.map((l) => face({ ...l, project: l.project.name })));
  }
  assert.deepEqual(pages, all);
  assert.deepEqual(plainly(records(app, { ...span, offset: '5000' })), { ...plainly(records(app, span)), offset: 5000, records: [] });
  asked.length = 0;
  const first = reportPage(app, 'records', { ...span, rows: '7' }).tables[0];
  assert.deepEqual(plainly([first.rows, first.count, first.totals]), plainly([whole.rows.slice(0, 7), all.length, whole.totals]));
  assert.deepEqual(asked, [['2026-10-25', first.rows.at(-1).day]]);

  // One model: how often it was charged only its lines know.
  const tiny = plainly(records(app, { ...span, item: 'Tiny' }));
  assert.deepEqual([tiny.count, tiny.records.length], [94, 94]);
  assert.equal(tiny.units[0].total.net, sum(tiny.records.map((l) => l.net)));
  assert.deepEqual(tiny.records.map((l) => face({ ...l, project: l.project.name })), all.filter((l) => / Tiny /.test(l)));
  assert.equal(tiny.units[0].total.net, net(plainly(spend(app, { ...span, group: 'item' })).rows).Tiny);
});

test('rows are sorted by what they cost, then by name, and what nobody knows comes last', () => {
  const row = (name, net, unit = 'USD') => ({ name, units: [{ unit, total: { net } }] });
  const rows = [row('Unknown', null), row('Bravo', 5n), row('Back', -3n), row('Alpha', 5n), row('Voices', 900n, 'credits'), row('Nothing', 0n), row('Most', 7n)];
  const wanted = ['Most', 'Alpha', 'Bravo', 'Nothing', 'Back', 'Unknown', 'Voices'];
  for (let i = 0; i < rows.length; i++) {
    assert.deepEqual(sortRows([...rows.slice(i), ...rows.slice(0, i)], 'USD').map((r) => r.name), wanted);
    assert.deepEqual(sortRows([...rows.slice(i), ...rows.slice(0, i)].reverse(), 'USD').map((r) => r.name), wanted);
  }
});

test('the same model at two providers is two rows, and a project has only its own lines', async () => {
  const app = await withOrbit({ a: {
    name: 'Studio', sources: [project('p1', 'Harbor web'), project('p2', 'Harbor api'), project('p3', 'Lantern')],
    entries: ['p1', 'p2', 'p3'].flatMap((id, i) => [charge('2026-12-08', id, String(i + 1), { item: 'Large' }), charge('2026-12-08', id, String((i + 1) * 10), { item: 'Small' })]),
  } });
  const elsewhere = createAccount(app, { provider: 'aws', name: 'Cloud' });
  const range = { from: '2026-12-08', to: '2026-12-08' };
  saveResult(app.store, { id: elsewhere, provider: 'aws' }, readResult({ entries: [charge('2026-12-08', null, '4', { item: 'Large' })], covered: [range] }, { range }), { now: app.now() });
  assert.deepEqual(plainly(spend(app, { group: 'item' })).rows.map((r) => [r.providerName, r.name, r.units[0].total.net]), [['Orbit', 'Small', '60'], ['Orbit', 'Large', '6'], ['AWS', 'Large', '4']]);

  const { project: harbor } = createProject(app, { name: 'Harbor' });
  assign(app, { items: ['p1', 'p2'].map((ref) => `source:${sourceId(app, ref)}`), to: [{ project: harbor }] });
  createExpense(app, { name: 'Server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-12-08', shares: [{ project: harbor, share: '100' }] });
  const { records: lines } = plainly(records(app, { project: harbor }));
  assert.deepEqual(lines.map((l) => [l.item, l.source?.name ?? null, l.expense?.name ?? null, l.net]), [
    ['Small', 'Harbor api', null, '20'], ['Large', 'Harbor api', null, '2'], ['Small', 'Harbor web', null, '10'], ['Large', 'Harbor web', null, '1'], ['Server', 'Fixed costs', 'Server', '12'],
  ], 'the newest line of a day first');
});

test('a charge and its correction are two lines, for everybody who shares them and in any currency', async () => {
  const euro = { unit: 'EUR' };
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Shared')], entries: [
    charge('2026-12-08', 'p1', '40', { ...euro, item: 'Large' }), charge('2026-12-08', 'p1', '-40', { ...euro, item: 'Correction' }),
    charge('2026-12-07', 'p1', '10', { item: 'Large' }), charge('2026-12-07', 'p1', '-4', { item: 'Correction' }),
    charge('2026-12-06', 'p1', '1000000', { ...euro, item: 'Large' }), charge('2026-12-06', 'p1', '-999999.99', { ...euro, item: 'Correction' }),
  ] } });
  app.store.write(() => app.store.insert('fx_rates', { source: 'ecb', base: 'EUR', quote: 'USD', day: '2026-12-04', rate: '1.5', added_at: '2026-12-05' }));
  const [harbor, lantern] = ['Harbor', 'Lantern'].map((name) => createProject(app, { name }).project);
  const lines = (project, day) => plainly(records(app, { project, currency: 'USD', from: day, to: day })).records.map((l) => [l.item, l.original?.amount ?? null, l.amount]);
  assert.deepEqual(lines(undefined, '2026-12-08'), [['Correction', '-40', '-60'], ['Large', '40', '60']], 'not nothing twice');
  assert.deepEqual(lines(undefined, '2026-12-06'), [['Correction', '-999999.99', '-1499999.985'], ['Large', '1000000', '1500000']], 'to the last digit, however little is left of them');
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: harbor, share: '25' }, { project: lantern, share: '75' }] });
  assert.deepEqual([lines(harbor, '2026-12-08'), lines(lantern, '2026-12-08')], [[['Correction', '-10', '-15'], ['Large', '10', '15']], [['Correction', '-30', '-45'], ['Large', '30', '45']]]);
  assert.deepEqual([lines(harbor, '2026-12-07'), lines(lantern, '2026-12-07')], [[['Correction', null, '-1'], ['Large', null, '2.5']], [['Correction', null, '-3'], ['Large', null, '7.5']]]);

  // $3 of a credit pay for what was charged. A correction is taken off by itself.
  createCredit(app, { name: 'Voucher', scope: 'provider', target: 'orbit', unit: 'USD', amount: '3', startsOn: '2026-12-07' });
  const paid = plainly(records(app, { from: '2026-12-07', to: '2026-12-07' }));
  assert.deepEqual([paid.units[0].total.credits, sum(paid.records.map((l) => l.credit))], ['-3', '-3']);
  assert.deepEqual(paid.records.map((l) => [l.item, l.project.name, l.credit]).sort(), [['Correction', 'Harbor', '0'], ['Correction', 'Lantern', '0'], ['Large', 'Harbor', '-0.75'], ['Large', 'Lantern', '-2.25']]);
  // One line explained is that line only.
  const { id } = records(app, { from: '2026-12-07', to: '2026-12-07', project: harbor }).records.find((l) => l.item === 'Large');
  assert.deepEqual(plainly(explainRecord(app, id)).parts.map((p) => [p.project.name, p.amount]), [['Harbor', '2.5'], ['Lantern', '7.5']]);
});

test('the lines of a charge add up to it, and the parts of a line to that line, however they are divided and converted', async () => {
  // Small and uneven amounts, corrections among them, for three projects that share them in thirds.
  let seed = 11;
  const next = (below) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const amount = () => toDecimal(BigInt(next(9_000_001) - 2_000_000));
  const days = ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Shared'), project('p2', 'Whole')], entries: days.flatMap((day, i) => ['p1', 'p2'].flatMap((id) => Array.from({ length: 9 }, (_, n) => charge(day, id, amount(), { item: `Model ${n}`, unit: i % 2 ? 'EUR' : 'USD' })))) } });
  app.store.write(() => app.store.insert('fx_rates', { source: 'ecb', base: 'EUR', quote: 'USD', day: '2026-12-04', rate: '1.1387', added_at: '2026-12-05' }));
  const names = ['Harbor', 'Lantern', 'Crane'];
  const uids = names.map((name) => createProject(app, { name }).project);
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: uids.map((uid, i) => ({ project: uid, share: ['33.3333', '33.3333', '33.3334'][i] })) });
  createCredit(app, { name: 'Voucher', scope: 'provider', target: 'orbit', unit: 'USD', amount: '0.005', startsOn: '2026-12-01' });
  const span = { from: days[0], to: days.at(-1) };
  const linesOf = (params) => {
    const out = [];
    for (let page; !page || out.length < page.count; out.push(...page.records)) page = plainly(records(app, { ...params, offset: String(out.length) }));
    return out;
  };
  for (const currency of ['none', 'USD', 'EUR']) {
    const all = linesOf({ ...span, currency });
    assert.equal(all.length, 4 * 9 * (3 + 1));
    for (const filter of [{}, ...uids.map((uid) => ({ project: uid })), { project: 'none' }, { source: sourceId(app, 'p1') }, ...days.map((day) => ({ from: day, to: day }))]) {
      const s = plainly(spend(app, { ...span, currency, ...filter }));
      const lines = linesOf({ ...span, currency, ...filter });
      for (const { unit, total } of s.units) {
        const mine = lines.filter((l) => l.unit === unit);
        assert.deepEqual([sum(mine.map((l) => l.amount)), sum(mine.map((l) => l.credit)), sum(mine.map((l) => l.net))], [total.gross, total.credits, total.net], `${currency} ${JSON.stringify(filter)}`);
      }
    }
    // A line and its three parts, in the currency it was charged in and in the one that was asked for.
    const whole = new Map(app.store.all('SELECT id, amount FROM entries').map((e) => [e.id, toDecimal(BigInt(e.amount))]));
    for (const [id, parts] of Map.groupBy(all, (l) => l.id)) assert.equal(sum(parts.map((l) => l.original?.amount ?? l.amount)), whole.get(id), `line ${id}`);
  }
});

test('charges without an exchange rate are listed with the others, and said to be in no total', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [
    charge('2026-12-08', 'p1', '40', { unit: 'NOK', item: 'Large' }), charge('2026-12-08', 'p1', '2', { unit: 'NOK', item: 'Small' }), charge('2026-12-07', 'p1', '10', { item: 'Large' }), charge('2026-12-06', 'p1', '3', { unit: 'credits', item: 'Voices' }),
  ] } });
  matchProjects(app);
  const about = (r) => [r.count, r.units.map((u) => [u.unit, u.total.net]), r.unconverted, r.records.map((l) => [l.item, l.unit, l.amount])];
  assert.deepEqual(about(plainly(records(app, { currency: 'USD' }))), [4, [['USD', '10'], ['credits', '3']], [{ unit: 'NOK', net: '42' }], [['Small', 'NOK', '2'], ['Large', 'NOK', '40'], ['Large', 'USD', '10'], ['Voices', 'credits', '3']]]);
  // Asked for one item, only what that item has.
  assert.deepEqual(about(plainly(records(app, { currency: 'USD', item: 'Large' }))), [2, [['USD', '10']], [{ unit: 'NOK', net: '40' }], [['Large', 'NOK', '40'], ['Large', 'USD', '10']]]);
  assert.deepEqual(about(plainly(records(app, { currency: 'USD', item: ['Small', 'Voices'] }))), [2, [['credits', '3']], [{ unit: 'NOK', net: '2' }], [['Small', 'NOK', '2'], ['Voices', 'credits', '3']]]);
  // The line itself can be opened, and the same total stands above the page and the report.
  const { id } = records(app, { currency: 'USD', item: 'Small' }).records[0];
  assert.deepEqual(plainly(explainRecord(app, id, { currency: 'USD' })).parts.map((p) => [p.project.name, p.amount, p.unit, p.original]), [['Harbor', '2', 'NOK', null]]);
  assert.deepEqual(plainly(spend(app, { currency: 'USD' })).unconverted, [{ unit: 'NOK', net: '42' }]);
  assert.deepEqual(about(plainly(records(app, {}))).slice(1, 3), [[['USD', '10'], ['NOK', '42'], ['credits', '3']], []], 'nothing to convert, nothing left out');
});

test('lines for information are listed when they are asked for, and are in no total', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: [
    charge('2026-12-07', 'p1', '10', { item: 'Large' }), charge('2026-12-08', 'p1', '25', { item: 'On your own key', kind: 'memo' }), charge('2026-12-08', 'p2', '5', { item: 'On your own key', kind: 'memo' }),
  ] } });
  matchProjects(app);
  const about = (r) => [r.count, r.units.map((u) => [u.unit, u.total.net]), r.unconverted, r.records.map((l) => [l.item, l.kind, l.amount])];
  assert.deepEqual(about(plainly(records(app, {}))), [1, [['USD', '10']], [], [['Large', 'usage', '10']]]);
  assert.deepEqual(about(plainly(records(app, { kind: 'memo' }))), [2, [], [], [['On your own key', 'memo', '5'], ['On your own key', 'memo', '25']]]);
  assert.deepEqual(about(plainly(records(app, { kind: ['memo', 'usage'], project: uidOf(app, 'Harbor') }))), [2, [['USD', '10']], [], [['On your own key', 'memo', '25'], ['Large', 'usage', '10']]]);
  assert.deepEqual(about(plainly(records(app, { kind: 'memo', item: 'On your own key', project: uidOf(app, 'Lantern') }))), [1, [], [], [['On your own key', 'memo', '5']]]);
  assert.deepEqual(plainly(spend(app, { kind: 'memo' })).units, []);
});

test('a line says whether its project comes from its source or from its account', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Web')], entries: daily('2026-12-01', '2026-12-08', 'p1', '1') } });
  const [harbor, lantern] = ['Harbor', 'Lantern'].map((name) => createProject(app, { name }).project);
  const about = (day) => {
    const { projects } = explainRecord(app, records(app, { from: day, to: day }).records[0].id);
    return projects.map((p) => [p.name, p.how, p.through]);
  };
  assert.deepEqual(about('2026-12-02'), [['Unassigned', 'none', 'none']]);
  assign(app, { items: [`account:${app.uids.a}`], to: [{ project: harbor }] });
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: lantern }], from: '2026-12-05' });
  assert.deepEqual([about('2026-12-04'), about('2026-12-05')], [[['Harbor', 'manual', 'account']], [['Lantern', 'manual', 'source']]]);
});

test('one line can be explained', async () => {
  const app = await books();
  const line = plainly(records(app, { project: uidOf(app, 'Lantern') })).records.find((r) => r.amount === '30');
  const e = plainly(explainRecord(app, line.id));
  assert.deepEqual([e.provider.name, e.account.name, e.source.ref, e.day, e.amount, e.unit, e.class, e.kind], ['Orbit', 'Studio', 'p2', '2026-12-05', '30', 'USD', 'reported', 'usage']);
  assert.deepEqual(e.parts, [{ project: { key: uidOf(app, 'Lantern'), name: 'Lantern', color: e.parts[0].project.color, icon: '', archived: false }, unit: 'USD', amount: '30', credit: '-1.875', net: '28.125', original: null }]);
  assert.equal(e.projects[0].how, 'matched');
  assert.equal(e.coverage.state, 'complete');
  assert.equal(e.readAt, '2026-12-10T12:00:00.000Z');
  assert.throws(() => explainRecord(app, 999_999), /not found|no longer/i);
});

test('a line shared by projects shows each its own part, credit included', async () => {
  const app = await books();
  const b = createProject(app, { name: 'Beacon' }).project;
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: uidOf(app, 'Lantern'), share: '70' }, { project: b, share: '30' }] });
  const all = plainly(spend(app, { group: 'project' }));
  assert.equal(all.units[0].total.net, '29.5');
  for (const name of ['Lantern', 'Beacon']) {
    const mine = plainly(records(app, { project: uidOf(app, name) }));
    assert.equal(sum(mine.records.map((r) => r.net)), net(all.rows)[name], name);
  }
  const line = plainly(records(app, { project: b })).records.find((r) => r.amount === '9');
  assert.equal(line.share, 300000);
  const e = plainly(explainRecord(app, line.id));
  assert.deepEqual(e.parts.map((p) => [p.project.name, p.amount]), [['Lantern', '21'], ['Beacon', '9']]);
});

test('periods, and what they are compared with', () => {
  const today = '2026-12-10';
  const of = (params) => {
    const { from, to, through, before, compare, name, daysLeft } = readPeriod(params, today);
    return [name, from, to, through, daysLeft, before && `${before.from}..${before.to}`, compare && `${compare.from}..${compare.to}`];
  };
  assert.deepEqual(of({}), ['This month', '2026-12-01', '2026-12-31', '2026-12-10', 21, '2026-11-01..2026-11-09', '2026-12-01..2026-12-09']);
  assert.deepEqual(of({ period: 'last_month' }), ['Last month', '2026-11-01', '2026-11-30', '2026-11-30', 0, '2026-10-01..2026-10-31', '2026-11-01..2026-11-30']);
  assert.deepEqual(of({ period: '7d' }), ['Last 7 days', '2026-12-04', '2026-12-10', '2026-12-10', 0, '2026-11-28..2026-12-03', '2026-12-04..2026-12-09']);
  assert.deepEqual(of({ period: 'today' }), ['Today', '2026-12-10', '2026-12-10', '2026-12-10', 0, null, null]);
  assert.deepEqual(of({ period: 'quarter' }).slice(1, 3), ['2026-10-01', '2026-12-31']);
  assert.deepEqual(of({ month: '2026-02' }), ['February 2026', '2026-02-01', '2026-02-28', '2026-02-28', 0, '2026-01-01..2026-01-31', '2026-02-01..2026-02-28']);
  assert.deepEqual(of({ from: '2026-11-05', to: '2026-11-05' }).slice(0, 3), ['Nov 5, 2026', '2026-11-05', '2026-11-05']);
  assert.equal(readPeriod({ period: 'month' }, '2028-03-31').before.to, '2028-02-29', 'a shorter month is compared in full');
  for (const bad of [{ month: '2026-13' }, { from: '2026-02-30' }, { from: '2026-12-02', to: '2026-12-01' }, { period: 'soon' }, { from: '1900-01-01' }]) assert.throws(() => readPeriod(bad, today), { name: 'UserError' });
});

test('growth is only shown when both sides were fully recorded', async () => {
  const app = await books();
  const change = (params) => plainly(spend(app, params)).units[0].compare;
  // Nine days of December against nine of November, today left out.
  assert.deepEqual(change({}), { now: '29', before: '9', from: '2026-11-01', to: '2026-11-09', since: '2026-12-01', until: '2026-12-09', without: [], late: [] });
  app.store.run("DELETE FROM coverage WHERE day = '2026-11-04'");
  app.store.write(() => {});
  assert.equal(change({}), null, 'a day is missing');
  assert.equal(change({ period: '90d' }), null, 'nobody was watching ninety days before');
  app.store.write(() => app.store.run('DELETE FROM coverage'));
  assert.equal(change({}), null, 'nothing is known about any day');
});

test('an account that was not fully read is left out of both sides, and named', async () => {
  const app = await books();
  const change = (params) => plainly(spend(app, params));
  const tiny = createAccount(app, { provider: 'deepseek', name: 'Tiny' });
  const range = { from: '2026-11-01', to: '2026-12-10' };
  saveResult(app.store, { id: tiny, provider: 'deepseek' }, readResult({ entries: daily(range.from, range.to, null, '0.1'), covered: [range] }, { range }), { now: app.now() });
  const gap = () => app.store.write(() => app.store.run('DELETE FROM coverage WHERE account_id = ? AND day = ?', tiny, '2026-12-03'));
  assert.deepEqual(change({}).units[0].compare, { now: '29.9', before: '9.9', from: '2026-11-01', to: '2026-11-09', since: '2026-12-01', until: '2026-12-09', without: [], late: [] });
  gap();
  assert.deepEqual(change({}).units[0].compare, { now: '29', before: '9', from: '2026-11-01', to: '2026-11-09', since: '2026-12-01', until: '2026-12-09', without: ['Tiny'], late: [] });
  const rows = Object.fromEntries(change({ group: 'account' }).rows.map((r) => [r.name, r.units[0].compare]));
  assert.equal(rows.Tiny, null, 'nothing is left to compare it with');
  // A quarter of the money is the limit. $29 are compared, so with $9.67 left out nothing is offered any more.
  const costs = (amount) => app.store.write(() => app.store.run("UPDATE entries SET amount = CASE day WHEN '2026-12-02' THEN ? ELSE 0 END WHERE account_id = ?", parseAmount(amount), tiny));
  costs('9.666666666');
  assert.deepEqual(change({}).units[0].compare.without, ['Tiny']);
  costs('9.666666667');
  assert.equal(change({}).units[0].compare, null);
  app.store.write(() => app.store.run("UPDATE entries SET amount = 2000000000 WHERE day = '2026-12-07' AND amount = 1000000000")); // $30 now
  assert.equal(change({}).units[0].compare.now, '30');
  costs('10');
  assert.equal(change({}).units[0].compare, null, 'exactly a quarter');
  app.store.write(() => app.store.run('UPDATE entries SET amount = 100000000 WHERE account_id = ?', tiny));
  // When most of the money was not read, the rest says nothing about it. That goes for money that came back too.
  for (const times of [200, -1]) {
    app.store.write(() => app.store.run('UPDATE entries SET amount = amount * ? WHERE account_id = ?', times, tiny));
    assert.equal(change({}).units[0].compare, null);
  }
});

/** An account that was read from one day to another, the last time at a given moment. It costs $0.10 a day. `known`: read up to this day, without a charge after `to`. */
function readOnce(app, { name, from, to, known = to, at, provider = 'deepseek', ...more }) {
  const id = createAccount(app, { provider, name, ...more });
  const range = { from, to: known };
  saveResult(app.store, { id, provider }, readResult({ entries: daily(from, to, null, '0.1'), covered: [range] }, { range }), { now: new Date(at) });
  return id;
}

test('a day that a provider has not finished does not look like a saving', async () => {
  const app = await books();
  // AWS trails by a day. Read at noon, it has told half of yesterday, December 9.
  const entries = [...daily('2026-10-01', '2026-12-08', null, '1'), charge('2026-12-09', null, '0.2')];
  const range = { from: '2026-10-01', to: '2026-12-10' };
  const slow = createAccount(app, { provider: 'aws', name: 'Slow' });
  saveResult(app.store, { id: slow, provider: 'aws' }, readResult({ entries, covered: [range] }, { range }), { now: app.now() });
  const change = (params = {}) => plainly(spend(app, { group: 'account', ...params }));
  const rowOf = (s, name) => s.rows.find((r) => r.name === name).units[0].compare;

  // Eight days of it against eight in November, and nine against nine of the other.
  const month = change();
  assert.deepEqual(rowOf(month, 'Slow'), { now: '8', before: '8', from: '2026-11-01', to: '2026-11-08', since: '2026-12-01', until: '2026-12-08', without: [], late: ['Slow'] });
  assert.deepEqual(rowOf(month, 'Studio'), { now: '29', before: '9', from: '2026-11-01', to: '2026-11-09', since: '2026-12-01', until: '2026-12-09', without: [], late: [] });
  assert.deepEqual(month.units[0].compare, { now: '37', before: '17', from: '2026-11-01', to: '2026-11-09', since: '2026-12-01', until: '2026-12-09', without: [], late: ['Slow'] });
  assert.deepEqual(rowOf(change({ period: '7d' }), 'Slow'), { now: '5', before: '5', from: '2026-11-28', to: '2026-12-02', since: '2026-12-04', until: '2026-12-08', without: [], late: ['Slow'] });
  // Yesterday alone cannot be compared at all.
  const yesterday = change({ period: 'yesterday' });
  assert.equal(rowOf(yesterday, 'Slow'), null);
  assert.deepEqual(yesterday.units[0].compare, null, 'it is a third of what the day before cost');
  // A month that is long over is compared with all of the one before.
  assert.deepEqual(rowOf(change({ period: 'last_month' }), 'Slow'), { now: '30', before: '31', from: '2026-10-01', to: '2026-10-31', since: '2026-11-01', until: '2026-11-30', without: [], late: [] });
});

test('an account that nobody could read is missing from a comparison too, and may be most of it', () => {
  // Studio costs $2 a day. Another one was read until the end of October, and nobody knows about it since.
  const compared = (amount) => {
    const app = testApp({ now: '2026-12-18T12:00:00Z' });
    for (const [name, cost, to, at] of [['Studio', '2', '2026-12-18', '2026-12-18T12:00:00Z'], ['Lost', amount, '2026-10-31', '2026-11-03T00:00:00Z']]) {
      const range = { from: '2026-10-01', to };
      saveResult(app.store, { id: createAccount(app, { provider: 'deepseek', name }), provider: 'deepseek' }, readResult({ entries: daily(range.from, to, null, cost), covered: [range] }, { range }), { now: new Date(at) });
    }
    return (params) => plainly(spend(app, { group: 'account', ...params }));
  };
  const month = { from: '2026-11-01', to: '2026-11-17', since: '2026-12-01', until: '2026-12-17' };
  const small = compared('0.1');
  assert.deepEqual(small({}).units[0].compare, { now: '34', before: '34', ...month, without: ['Lost'], late: [] });
  const [lost, studio] = ['Lost', 'Studio'].map((name) => small({}).rows.find((r) => r.name === name).units[0]);
  assert.deepEqual([lost.total.net, lost.compare, studio.compare.now, studio.compare.without], [null, null, '34', []]);
  // How sure the charges would be that nobody saw cannot be said, so no such row is made up. The total names the account.
  const sure = small({ group: 'class' });
  assert.deepEqual([sure.rows.map((r) => [r.key, r.units[0].compare?.now ?? null]), sure.units[0].compare.without], [[['reported', '34'], ['estimated', null]], ['Lost']]);
  // $8 a day would be four fifths of everything.
  const big = compared('8');
  for (const period of ['month', '7d', 'yesterday', '30d']) assert.equal(big({ period }).units[0].compare, null, period);
});

test('spend without an exchange rate on one side never looks like growth', async () => {
  // Every day the same: $4 at Studio and €0.50 at Haus, a domain for $3 and a server for €2 a month. The euro has a rate from December 1 on.
  const steady = async (euros) => {
    const app = await withOrbit({
      a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-10-20', '2026-12-18', 'p1', '4') },
      b: { name: 'Haus', sources: [project('p2', 'Lantern')], entries: daily('2026-10-20', '2026-12-18', 'p2', euros, { unit: 'EUR' }) },
    }, { now: '2026-12-18T12:00:00Z' });
    matchProjects(app);
    createExpense(app, { name: 'Domain', amount: '3', currency: 'USD', period: 'month', startsOn: '2026-10-02' });
    createExpense(app, { name: 'Server', amount: '2', currency: 'EUR', period: 'month', startsOn: '2026-10-05', shares: [{ project: uidOf(app, 'Harbor') }] });
    updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
    addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-01', rate: '1.15' });
    return app;
  };
  const compared = (u) => u.compare && [u.compare.now, u.compare.before, u.compare.without];
  let app = await steady('0.5');
  // 17 days of $4 and the domain, on both sides.
  assert.deepEqual(plainly(spend(app, {})).units.map(compared), [['71', '71', ['Haus', 'Server']]]);
  const rows = (group) => Object.fromEntries(plainly(spend(app, { group })).rows.map((r) => [r.name, compared(r.units[0])]));
  assert.deepEqual(rows('project'), { Harbor: ['68', '68', ['Server']], Lantern: null, Unassigned: ['3', '3', []] });
  assert.deepEqual(rows('expense'), { Domain: ['3', '3', []], Server: null });
  // A row of the report has both amounts of the same things, or neither.
  const moved = () => Object.fromEntries(plainly(report(app, 'summary', {})).tables.find((t) => t.id === 'projects').rows.map((r) => [r.project, [r.before, r.change]]));
  assert.deepEqual(moved(), { Harbor: [null, null], Lantern: [null, null], Unassigned: ['3', 0] });
  // Too much of the money is in euros for what is left to say anything: 17 × 3 × 1.15 of 126.65.
  app = await steady('3');
  assert.deepEqual([compared(plainly(spend(app, {})).units[0]), moved()], [null, { Harbor: [null, null], Lantern: [null, null], Unassigned: ['3', 0] }]);
  // With a rate for both months everything is in it: 17 × (4 + 3 × 1.15) + 3 + 2 × 1.15.
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-10-01', rate: '1.15' });
  assert.deepEqual(plainly(spend(app, {})).units.map(compared), [['131.95', '131.95', []]]);
  assert.deepEqual(moved(), { Harbor: ['70.3', 0], Lantern: ['58.65', 0], Unassigned: ['3', 0] });
});

test('what is still to come without an exchange rate is named, where there is a forecast', async () => {
  const app = await books();
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  createExpense(app, { name: 'Server', amount: '200', currency: 'NOK', period: 'month', startsOn: '2026-12-20', shares: [{ project: uidOf(app, 'Harbor') }] });
  const ahead = (params) => plainly(spend(app, params)).unconvertedAhead;
  const crowns = [{ unit: 'NOK', net: '200' }];
  assert.deepEqual([ahead({}), ahead({ project: uidOf(app, 'Harbor') }), ahead({ class: ['manual'] }), ahead({ period: 'year' })], [crowns, crowns, crowns, crowns]);
  assert.deepEqual([ahead({ project: uidOf(app, 'Lantern') }), ahead({ class: ['reported'] }), ahead({ period: '7d' }), ahead({ period: 'last_month' }), ahead({ currency: 'none' })], [[], [], [], [], []]);
  assert.ok(plainly(report(app, 'summary', {})).notes.some((n) => n.text === '200.00 NOK still to come has no exchange rate and is in no forecast.'));
  assert.ok(!plainly(report(app, 'summary', { estimates: '0' })).notes.some((n) => n.text.includes('still to come')), 'without estimates there is no forecast');
});

test('there is a forecast with estimates, or of fixed costs alone, and the report says the same', async () => {
  const app = await books();
  createExpense(app, { name: 'Server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-10-03' });
  createExpense(app, { name: 'Domain', amount: '11', currency: 'USD', period: 'year', startsOn: '2025-12-25' });
  const classes = ['reported', 'allocated', 'estimated', 'incomplete', 'manual'];
  // Spent 29.5 and the server. To come are the domain and 21.5 days, at what Harbor ($2 a day) and the rest ($31 in seven days) cost.
  const expected = (picked) => (!picked.length || (picked.includes('estimated') && picked.includes('reported') && picked.includes('manual')) ? '190.714285714'
    : picked.every((c) => c === 'manual') ? '23' : undefined);
  for (let i = 0; i < 2 ** classes.length; i++) {
    const picked = classes.filter((_, bit) => i & (1 << bit));
    const s = plainly(spend(app, picked.length ? { class: picked } : {}));
    const doc = plainly(report(app, 'summary', picked.length ? { class: picked } : {}));
    const [here, there] = [s.units[0]?.forecast?.net ?? null, doc.figures.find((f) => f.id === 'expected')?.value ?? null];
    assert.equal(there, here, picked.join(', '));
    assert.equal(here !== null, !picked.length || picked.includes('estimated') || picked.every((c) => c === 'manual'), picked.join(', '));
    if (expected(picked)) assert.equal(here, expected(picked), picked.join(', '));
  }
});

test('a service with its first charges on the days that are left out for it is named', async () => {
  const app = await books();
  const range = { from: '2026-10-01', to: '2026-12-10' };
  // Used for the first time yesterday, and its provider trails by a day.
  saveResult(app.store, { id: createAccount(app, { provider: 'aws', name: 'Droplets' }), provider: 'aws' }, readResult({ entries: [charge('2026-12-09', null, '2')], covered: [range] }, { range }), { now: app.now() });
  const s = plainly(spend(app, { group: 'account' }));
  const { now, before, late, without } = s.units[0].compare;
  assert.deepEqual([s.units[0].total.net, now, before, late, without], ['31.5', '29', '9', ['Droplets'], []]);
  const row = s.rows.find((r) => r.name === 'Droplets').units[0];
  assert.deepEqual([row.total.net, row.compare.now, row.compare.until, row.compare.late], ['2', '0', '2026-12-08', ['Droplets']]);
});

test('a late day is left out of an account that took over from another, and never adds one to a shorter month', async () => {
  const compared = (today, last) => {
    const app = testApp({ now: `${today}T12:00:00Z` });
    const read = (name, from, to, more) => {
      const id = createAccount(app, { provider: 'aws', name, ...more });
      const range = { from, to };
      saveResult(app.store, { id, provider: 'aws' }, readResult({ entries: daily(from, to < last ? to : last, null, '1'), covered: [range] }, { range }), { now: app.now() });
      return id;
    };
    const old = read('Old', '2026-01-01', '2026-03-10', { status: 'disconnected' });
    read('New', '2026-03-11', today, { replaces: old });
    const { now, before, from, to, since, until, late, without } = plainly(spend(app, {})).units[0].compare;
    return [now, before, `${from}..${to}`, `${since}..${until}`, late, without];
  };
  // The 23rd is not finished there, so it is left out in both months.
  assert.deepEqual(compared('2026-03-24', '2026-03-22'), ['22', '22', '2026-02-01..2026-02-22', '2026-03-01..2026-03-22', ['New', 'Old'], []]);
  // February has no 29th, so March 1 to 28 is what can be set against it, and the unfinished 30th is not in that.
  assert.deepEqual(compared('2026-03-31', '2026-03-29'), ['28', '28', '2026-02-01..2026-02-28', '2026-03-01..2026-03-28', [], []]);
  // On the 29th the 28th is not finished: one day less on both sides.
  assert.deepEqual(compared('2026-03-29', '2026-03-27'), ['27', '27', '2026-02-01..2026-02-27', '2026-03-01..2026-03-27', ['New', 'Old'], []]);
});

test('an account that was disconnected is left out unless it was still read on every day compared', async () => {
  // December 1 to 9 against November 1 to 9. What it cost after its last reading, nobody knows.
  const compared = async (to, at) => {
    const app = await books();
    readOnce(app, { name: 'Gone', from: '2026-10-01', to, at, status: 'disconnected' });
    const { now, before, without } = plainly(spend(app, {})).units[0].compare;
    return [now, before, without];
  };
  assert.deepEqual(await compared('2026-12-10', '2026-12-10T09:00:00Z'), ['29.9', '9.9', []], 'disconnected this morning');
  assert.deepEqual(await compared('2026-12-05', '2026-12-05T15:30:00Z'), ['29', '9', ['Gone']], 'during the days now');
  assert.deepEqual(await compared('2026-11-20', '2026-11-20T15:30:00Z'), ['29', '9', ['Gone']], 'between the two');
  assert.deepEqual(await compared('2026-11-05', '2026-11-05T15:30:00Z'), ['29', '9', ['Gone']], 'during the days before');
  assert.deepEqual(await compared('2026-10-20', '2026-10-20T15:30:00Z'), ['29', '9', []], 'before all of it: there is nothing to leave out');
});

test('a service known from files counts as over two months after the last one', () => {
  // October 1 to December 9 against July 1 to September 8, seventy days each.
  const compared = (to) => {
    const app = testApp({ now: new Date('2026-12-10T12:00:00Z') });
    readOnce(app, { name: 'Studio', from: '2026-06-01', to: '2026-12-10', at: '2026-12-10T12:00:00Z' });
    readOnce(app, { name: 'Hosting', from: '2026-06-01', to, at: '2026-12-10T12:00:00Z', status: 'file' });
    const { now, before, without } = plainly(spend(app, { period: 'quarter' })).units[0].compare ?? {};
    return [now, before, without];
  };
  assert.deepEqual(compared('2026-10-08'), ['7.8', '14', []]);
  assert.deepEqual(compared('2026-10-09'), [undefined, undefined, undefined], 'one day later it is half of everything that is not known');
});

test('an account and the one that took over from it are compared together, or not at all', async () => {
  const following = async (old, since) => {
    const app = await books();
    const replaces = old ? readOnce(app, { name: 'Old', from: '2026-10-01', status: 'disconnected', ...old }) : createAccount(app, { provider: 'deepseek', name: 'Old', status: 'disconnected' });
    readOnce(app, { name: 'New', from: since, to: '2026-12-10', at: '2026-12-10T12:00:00Z', replaces });
    const { now, before, without } = plainly(spend(app, {})).units[0].compare;
    const gaps = spend(app, { period: 'last_month' }).coverage.map((c) => [c.name, ...c.gaps.map((g) => `${g.from}..${g.to} ${g.state}`)]);
    return [[now, before, without], gaps];
  };
  const partly = '2026-11-20..2026-11-20 partial'; // the day it was disconnected
  assert.deepEqual(await following({ to: '2026-11-20', at: '2026-11-20T15:30:00Z' }, '2026-11-20'), [['29.9', '9.9', []], [['Old', partly]]]);
  assert.deepEqual(await following({ from: '2026-11-03', to: '2026-11-20', at: '2026-11-20T15:30:00Z' }, '2026-11-20'),
    [['29', '9', ['New', 'Old']], [['Old', '2026-11-01..2026-11-02 untracked', partly]]], 'the first days are not known');
  assert.deepEqual(await following({ to: '2026-11-05', at: '2026-11-06T09:00:00Z' }, '2026-11-08'),
    [['29', '9', ['New', 'Old']], [['New', '2026-11-06..2026-11-07 untracked']]], 'two days belong to neither');
  assert.deepEqual(await following({ to: '2026-11-20', at: '2026-11-20T15:30:00Z', status: 'active' }, '2026-11-20'),
    [['29', '9', ['New', 'Old']], [['Old', partly, '2026-11-21..2026-11-30 missing']]], 'the old one is connected again, and was not read since');
  assert.deepEqual(await following(null, '2026-10-01'), [['29.9', '9.9', []], []], 'the old one was never read');
});

test('days nobody read are unknown, not free', async () => {
  const app = await withOrbit({
    lost: { name: 'Lost', sources: [project('p', 'Harbor')], entries: daily('2026-12-01', '2026-12-13', 'p', '1') },
    known: { name: 'Known', sources: [project('w', 'Lantern')], entries: daily('2026-12-01', '2026-12-13', 'w', '2') },
  }, { now: '2026-12-14T12:00:00Z' });
  const [harbor, lantern] = ['Harbor', 'Lantern'].map((name) => createProject(app, { name }).project);
  assign(app, { items: [`source:${sourceId(app, 'p')}`], to: [{ project: harbor }] });
  assign(app, { items: [`source:${sourceId(app, 'w')}`], to: [{ project: lantern }] });
  // From December 14 on one of them is refused. The other is read, and says that December 15 to 17 cost nothing.
  app.answers.lost = reply(401, { error: 'gone' });
  app.answers.known = { ...app.answers.known, entries: [...app.answers.known.entries, charge('2026-12-14', 'w', '2'), charge('2026-12-18', 'w', '5')] };
  const later = app.at('2026-12-18T12:00:00Z');
  await runSync(later);
  const asked = (params) => {
    const s = plainly(spend(later, { group: 'project', ...params }));
    const say = (u) => u.total.net ?? 'unknown';
    return [s.units.map(say).join(), Object.fromEntries(s.rows.map((r) => [r.name, r.units.map(say).join()]))];
  };

  assert.deepEqual(asked({ from: '2026-12-15', to: '2026-12-17' }), ['unknown', { Harbor: 'unknown' }]);
  assert.deepEqual(asked({ from: '2026-12-15', to: '2026-12-18' }), ['5', { Harbor: 'unknown', Lantern: '5' }], 'what is known is a minimum');
  assert.deepEqual(asked({ from: '2026-12-13', to: '2026-12-17' }), ['5', { Harbor: '1', Lantern: '4' }]);
  assert.deepEqual(asked({ from: '2026-12-15', to: '2026-12-17', project: lantern }), ['', {}], 'this one was read, and it was nothing');
  // Today is never over. For what was read today it is nothing so far, for the other nobody knows.
  later.answers.known = { ...later.answers.known, entries: later.answers.known.entries.filter((e) => e.day !== '2026-12-18') };
  await runSync(later);
  assert.deepEqual(asked({ period: 'today' }), ['unknown', { Harbor: 'unknown', Lantern: '0' }]);
  assert.deepEqual(asked({ period: 'today', project: lantern }), ['0', { Lantern: '0' }]);
  assert.deepEqual(asked({ from: '2026-12-19', to: '2026-12-20' }), ['0', { Harbor: '0', Lantern: '0' }], 'days to come have cost nothing yet');

  // In the lines nothing is found either, so the days that were not read come with the answer.
  const { count, coverage } = records(later, { from: '2026-12-15', to: '2026-12-17' });
  assert.deepEqual([count, coverage.map((c) => [c.name, c.gaps.map((g) => `${g.from}..${g.to} ${g.state}`)])], [0, [['Lost', ['2026-12-15..2026-12-17 missing']]]]);
  // AWS needs a day to say what one cost. It was read at noon, and about yesterday it has said nothing yet.
  const slow = later.store.get('SELECT uid FROM accounts WHERE id = ?', readOnce(later, { provider: 'aws', name: 'Slow', from: '2026-12-01', to: '2026-12-16', known: '2026-12-17', at: '2026-12-18T12:00:00Z' })).uid;
  assert.deepEqual(asked({ period: 'yesterday', account: slow }), ['unknown', { Unassigned: 'unknown' }]);
  assert.deepEqual(asked({ from: '2026-12-16', to: '2026-12-17', account: slow }), ['0.1', { Unassigned: '0.1' }]);
  // In the lines it is the same: there are none, and what they come to is unknown.
  const lines = plainly(records(later, { period: 'yesterday', account: slow }));
  assert.deepEqual([lines.count, lines.units.map((u) => [u.unit, u.total.net]), lines.coverage], [0, [['USD', null]], []]);
  assert.deepEqual(plainly(records(later, { period: 'yesterday', account: slow, item: 'model-x' })).units, [], 'whether this model is among them, nobody knows');
  // It was asked about today as well, and has not said a word about it: that is a day away.
  const { uid: eager } = later.store.get('SELECT uid FROM accounts WHERE id = ?', readOnce(later, { provider: 'aws', name: 'Eager', from: '2026-12-01', to: '2026-12-16', known: '2026-12-18', at: '2026-12-18T12:00:00Z' }));
  assert.deepEqual(asked({ period: 'today', account: eager }), ['unknown', { Unassigned: 'unknown' }]);
  // A month that began without it.
  const months = (moment) => Object.fromEntries(plainly(listAccounts(app.at(moment))).map((a) => [a.name, a.month.map((m) => m.total.net ?? 'unknown').join()]));
  assert.deepEqual(months('2026-12-18T12:00:00Z'), { Known: '28', Lost: '13', Slow: '1.6', Eager: '1.6' });
  assert.deepEqual(months('2027-01-03T12:00:00Z'), { Known: 'unknown', Lost: 'unknown', Slow: 'unknown', Eager: 'unknown' }, 'none of them was read this year');
});

test('what a provider has yet to report is expected in a time that is over, too. What nobody read is only marked', () => {
  const app = testApp({ now: '2026-12-18T06:00:00Z' });
  // AWS trails by a day, so of the 17th it knows six hours, and says nothing about them yet. The 12th could not be read.
  const range = { from: '2026-11-01', to: '2026-12-18' };
  const [first, second] = [{ from: range.from, to: '2026-12-11' }, { from: '2026-12-13', to: range.to }];
  const entries = daily('2026-11-01', '2026-12-16', null, '3').filter((c) => c.day !== '2026-12-12');
  saveResult(app.store, { id: createAccount(app, { provider: 'aws', name: 'Slow' }), provider: 'aws' }, readResult({ entries, covered: [first, second] }, { range }), { now: app.now() });
  const points = (params) => plainly(spend(app, params)).series.points.filter((p) => p.day >= '2026-12-11' && p.day <= '2026-12-17').map((p) => [p.day.slice(-2), p.net, p.expectedNet, p.gap]);
  const week = [['11', '3', '0', false], ['12', '0', '0', true], ['13', '3', '0', false], ['14', '3', '0', false], ['15', '3', '0', false], ['16', '3', '0', false], ['17', '0', '2.25', false]];
  assert.deepEqual(points({ from: '2026-12-11', to: '2026-12-17' }), week);
  // The month is still running, so there the day nobody read is expected as well.
  assert.deepEqual(points({}), week.map((p) => (p[0] === '12' ? ['12', '0', '3', true] : p)));
});

test('a file and an account in the archive are named for the days nobody knows about', async () => {
  const app = await books();
  const { id } = app.store.get("SELECT id FROM accounts WHERE name = 'Studio'");
  // The bills of a service go to November 30. Another one was disconnected on November 20 at half past three.
  readOnce(app, { name: 'Hosting', from: '2026-11-01', to: '2026-11-30', at: '2026-12-10T12:00:00Z', status: 'file' });
  const gone = readOnce(app, { name: 'Gone', from: '2026-10-01', to: '2026-11-20', at: '2026-11-20T15:30:00Z', status: 'disconnected' });
  const named = (params) => spend(app, params).coverage.map((c) => [c.name, ...c.gaps.map((g) => `${g.from.slice(5)}..${g.to.slice(5)} ${g.state}`)]);
  const marked = (params) => spend(app, params).series.points.filter((p) => p.gap).map((p) => p.day);
  const seen = () => [named({ period: 'last_month' }), marked({ period: 'last_month' }), named({}), marked({})];
  const december = daily('2026-12-01', '2026-12-09', null, '0').map((c) => c.day);
  const before = [[['Gone', '11-20..11-20 partial']], ['2026-11-20'], [['Hosting', '12-01..12-09 unfiled']], december];
  assert.deepEqual(seen(), before);
  // Tidying up does not make it any better known.
  app.store.write(() => app.store.run("UPDATE accounts SET status = 'archived' WHERE id = ?", gone));
  assert.deepEqual(seen(), before);
  assert.deepEqual(named({ from: '2026-11-21', to: '2026-11-30' }), [], 'nobody waits for it any more');
  // A budget says the same as the chart above it.
  createBudget(app, { scope: 'all', amount: '100', currency: 'USD' });
  createBudget(app, { scope: 'account', target: app.store.get('SELECT uid FROM accounts WHERE id = ?', id).uid, amount: '100', currency: 'USD' });
  assert.deepEqual(listBudgets(app).map((b) => [b.name, b.unread]).sort(), [['All spend', 9], ['Studio', 0]]);
});

test('without a single full day there is no forecast, and none for a time that has not begun', async () => {
  const app = await books();
  const first = app.store.get('SELECT uid FROM accounts WHERE id = ?', readOnce(app, { name: 'New', from: '2026-12-10', to: '2026-12-10', at: '2026-12-10T12:00:00Z' })).uid;
  const ahead = (params) => { const s = plainly(spend(app, params)); return [s.units[0].forecast?.net ?? null, Object.fromEntries(s.rows.map((r) => [r.name, r.units[0].forecast?.net ?? null]))]; };
  // The last seven days of Studio came to $45, so the 21.5 that are left make $138.21 on top of $29.50. Nobody can say what New will cost.
  assert.deepEqual(ahead({ group: 'account' }), ['167.814285714', { Studio: '167.714285714', New: null }]);
  assert.deepEqual(ahead({ group: 'account', account: first }), [null, { New: null }]);
  assert.deepEqual(plainly(spend(app, { account: first })).units[0].total.net, '0.1');
  assert.deepEqual(plainly(listAccounts(app)).map((a) => [a.name, a.month[0].forecast?.net ?? null]).sort(), [['New', null], ['Studio', '167.714285714']]);
  // From the next day on there is one.
  app.at('2026-12-11T12:00:00Z');
  assert.equal(ahead({ group: 'account', account: first })[0], null, 'nobody read the rest of that day');
  // Of next week nothing is known, which is not the same as nothing.
  const { units: [usd], series } = plainly(spend(app, { from: '2026-12-21', to: '2026-12-27' }));
  assert.deepEqual([usd.total.net, usd.forecast, usd.compare, series.points.map((p) => [p.net, p.expected, p.expectedNet])], ['0', null, null, Array(7).fill(['0', null, null])]);
});

test('every day of a chart and the forecast above it say the same, whatever is asked for', async () => {
  // $1 a day until noon of December 18, the 5th was not read, and a credit of $10 a month.
  const entries = daily('2026-11-01', '2026-12-18', 'p1', '1').filter((c) => c.day !== '2026-12-05');
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries, covered: [{ from: '2026-10-20', to: '2026-12-04' }, { from: '2026-12-06', to: '2026-12-18' }] } }, { now: '2026-12-18T12:00:00Z' });
  matchProjects(app);
  createCredit(app, { scope: 'provider', target: 'orbit', name: 'Gift', amount: '10', unit: 'USD', period: 'month' });
  const harbor = uidOf(app, 'Harbor');
  for (const params of [{}, { project: harbor }, { provider: 'orbit' }, { kind: 'usage' }, { unit: 'USD' }, { interval: 'week' }, { period: 'quarter' }, { period: 'quarter', unit: 'USD', interval: 'month' }]) {
    const { units: [usd], series: { points } } = plainly(spend(app, params));
    const [so, ahead] = [sum(points.map((p) => p.net)), sum(points.map((p) => p.expectedNet))];
    assert.deepEqual([so, sum([so, ahead])], [usd.total.net, usd.forecast.net], JSON.stringify(params));
    // $17 less the credit. Then the day that was not read, half of today and 13 days.
    if (!params.period) assert.deepEqual([usd.total.net, usd.forecast.net], ['7', '21.5']);
  }
  createBudget(app, { scope: 'project', target: harbor, amount: '50', currency: 'USD' });
  const [{ uid, spent, forecast }] = listBudgets(app);
  const page = plainly(budgetPage(app, uid));
  assert.deepEqual([toDecimal(spent), toDecimal(forecast), sum(page.points.map((p) => p.net)), sum(page.points.map((p) => p.expectedNet))], ['7', '21.5', '7', '14.5']);
});

test('an account that cannot be read is named wherever something of it belongs, however long that has been', async () => {
  const web = (to) => ({ sources: [project('w', 'Harbor web')], entries: daily('2026-10-01', to, 'w', '1') });
  const app = await withOrbit({
    one: { name: 'Orbit', sources: [project('p', 'Harbor'), project('q', 'Lantern')], entries: daily('2026-10-01', '2026-11-01', 'p', '3') },
    two: { name: 'Second', ...web('2026-11-01') },
  }, { now: '2026-11-02T12:00:00Z' });
  const [harbor, lantern] = ['Harbor', 'Lantern'].map((name) => createProject(app, { name }).project);
  const move = (ref, to, { from = null, ...more } = {}) => assign(app, { items: [`source:${sourceId(app, ref)}`], to: [{ project: to, ...more }], from });
  move('p', harbor);
  move('w', harbor);
  move('q', lantern, { environment: 'staging' });
  createBudget(app, { scope: 'project', target: harbor, amount: '50', currency: 'USD' });
  app.answers.one = reply(401, { error: 'gone' });
  app.answers.two = web('2026-12-18');
  await runSync(app.at('2026-12-18T12:00:00Z'));

  const named = (params) => spend(app, { period: 'month', ...params }).coverage.map((c) => c.name);
  assert.deepEqual(named({}), ['Orbit']);
  assert.deepEqual(named({ project: harbor }), ['Orbit'], 'its last charge was seven weeks ago');
  assert.deepEqual(named({ project: lantern }), ['Orbit'], 'it never had one, and might by now');
  assert.deepEqual(named({ project: harbor, provider: 'orbit', source: sourceId(app, 'w') }), [], 'only the other account has that one');
  assert.deepEqual([named({ environment: 'staging' }), named({ environment: 'production' })], [['Orbit'], []]);
  assert.deepEqual(named({ project: 'none' }), ['Orbit'], 'a new key would belong to nobody');
  assert.ok(spend(app, { period: 'month', project: harbor }).series.points.slice(0, 17).every((p) => p.gap));
  assert.equal(listBudgets(app)[0].unread, 17, 'and a budget says that its number is a minimum');

  // From the day it belongs to another project, this one has nothing to do with it any more.
  const { project: crane } = createProject(app, { name: 'Crane' });
  move('p', crane, { from: '2026-11-20' });
  assert.deepEqual([named({ project: harbor }), named({ project: harbor, period: 'last_month' })], [[], ['Orbit']]);
  assert.deepEqual([named({ project: crane, period: 'last_month' }), named({ project: crane, period: null, from: '2026-11-01', to: '2026-11-19' })], [['Orbit'], []]);
  // One that belongs to it from next week on does not matter yet: no day of it can be missing.
  move('p', lantern);
  assert.deepEqual(named({ project: crane }), []);
  move('q', crane, { from: '2026-12-25' });
  assert.deepEqual(named({ project: crane }), []);
  assert.deepEqual(spend(app.at('2026-12-26T12:00:00Z'), { period: 'month', project: crane }).coverage.map((c) => c.name), ['Orbit']);
  app.at('2026-12-18T12:00:00Z');
  const { uid } = app.store.get("SELECT uid FROM accounts WHERE name = 'Orbit'");
  assign(app, { items: [`account:${uid}`], to: [{ project: lantern }] });
  assert.deepEqual(named({ project: 'none' }), [], 'unless all of the account belongs to somebody');
  // What is asked by something else than its place is answered by the charges there are.
  assert.deepEqual([named({ project: lantern, period: 'last_month', kind: 'usage' }), named({ project: lantern, period: 'last_month', kind: 'fee' })], [['Orbit'], []]);
  // An account or a service somebody names is always meant.
  assert.deepEqual([named({ provider: 'orbit', kind: 'fee' }), named({ account: uid, kind: 'fee' }), named({ kind: 'fee' })], [['Orbit'], ['Orbit'], []]);
  assert.deepEqual([named({ kind: 'usage' }), named({ class: 'reported' }), named({ unit: 'USD' }), named({ unit: 'EUR' })], [['Orbit'], ['Orbit'], ['Orbit'], []], 'also when its last charge is more than five weeks old');
  assert.deepEqual([named({ account: app.uids.two }), named({ account: uid }), named({ provider: 'wallet' }), named({ provider: 'orbit' })], [[], ['Orbit'], [], ['Orbit']]);
});

test('the forecast is what is recorded plus the usual pace for the time left', async () => {
  const app = await books();
  const s = plainly(spend(app, { group: 'project', project: uidOf(app, 'Harbor') }));
  // Harbor: 7 full days at $2. Left: half of today and 21 days = 21.5 days = $43. All above the credit.
  assert.deepEqual([s.units[0].total.gross, s.units[0].forecast.gross], ['18.5', '61.5']);
  const points = s.series.points;
  assert.equal(points.length, 31);
  assert.deepEqual([points[9].net, points[9].expected, points[10].expected, points[30].expected], ['0.5', '1', '2', '2']);
  assert.equal(spend(app, { period: 'last_month' }).units[0].forecast, null, 'a finished month has no forecast');
});

test('filters never widen by mistake', async () => {
  const app = await books();
  // An id nobody knows is an error. "Nothing" would read as if nothing had been spent.
  for (const [name, value] of [['project', 'prj_nope'], ['account', 'acc_nope'], ['expense', 'exp_nope'], ['provider', 'nobody'], ['source', '999999'], ['source', 'p1'], ['environment', 'moon'], ['class', 'guessed'], ['class', 'constructor'], ['kind', 'gift'], ['kind', '__proto__']]) {
    for (const asked of [value, ['none', value], [value, value]]) assert.throws(() => spend(app, { [name]: asked }), { name: 'UserError', code: 'not_found', field: name }, `${name}=${asked}`);
  }
  assert.deepEqual(net(plainly(spend(app, { project: 'none' })).rows), { Unassigned: '1' });
  assert.deepEqual(net(plainly(spend(app, { project: ['none', uidOf(app, 'Lantern')] })).rows), { Lantern: '18.125', Unassigned: '1' });
  assert.throws(() => spend(app, { group: 'moon' }), { name: 'UserError' });
  assert.throws(() => spend(app, { interval: 'hour' }), { name: 'UserError' });
});

test('a filter understands what the rows of the same answer are called', async () => {
  const app = await books();
  const crane = createProject(app, { name: 'Crane' }).project;
  createExpense(app, { name: 'Server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-12-08', shares: [{ project: crane, share: '100' }] });
  for (const group of ['project', 'account', 'provider', 'source', 'environment', 'class', 'kind', 'expense']) {
    const { rows } = plainly(spend(app, { group }));
    const asked = rows.filter((r) => r.key !== 'none' || ['project', 'environment'].includes(group));
    assert.ok(asked.length, group);
    // "none" belongs to projects and environments. A fixed cost has no account, provider or source: "fixed".
    for (const row of asked) {
      // In the split, what is certain is a part of the forecast. By itself it has none.
      const alone = row.units.map((u) => (row.key === 'reported' ? { ...u, forecast: null } : u));
      assert.deepEqual(plainly(spend(app, { group, [group]: row.key })).rows.map((r) => [r.key, r.units]), [[row.key, alone]], `${group}=${row.key}`);
    }
  }
  assert.deepEqual(net(plainly(spend(app, { group: 'account', account: 'fixed' })).rows), { 'Fixed costs': '12' });
  assert.deepEqual(net(plainly(spend(app, { group: 'account', provider: ['fixed', 'orbit'] })).rows), net(plainly(spend(app, { group: 'account' })).rows));
  // A currency in any spelling, and a project that is part of another one by now.
  assert.deepEqual(plainly(spend(app, { unit: 'usd' })).rows, plainly(spend(app, { unit: 'USD' })).rows);
  const lantern = uidOf(app, 'Lantern');
  mergeProjects(app, { from: lantern, into: crane });
  const together = plainly(spend(app, { project: crane }));
  assert.equal(together.units[0].total.net, '30.125');
  assert.deepEqual(plainly(spend(app, { project: lantern })).rows, together.rows);
  assert.deepEqual(plainly(spend(app, { project: [lantern, crane] })).units, together.units, 'and never counted twice');
});

test('amounts that are certain have no forecast, because what is still to come never is', async () => {
  const app = await books();
  createExpense(app, { name: 'Server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-11-20', shares: [] });
  const usd = (more) => plainly(spend(app, { period: 'month', ...more })).units.find((u) => u.unit === 'USD');
  const all = usd({});
  // $39.50 before the credit of $10 is on the bills. The server is due on the 20th.
  assert.deepEqual([all.total.classes, usd({ class: 'reported' }).total.net, usd({ class: 'reported' }).forecast], [{ reported: '39.5' }, '29.5', null]);
  assert.equal(usd({ class: ['reported', 'allocated'] }).forecast, null);
  assert.deepEqual([usd({ class: 'manual' }).total.net, usd({ class: 'manual' }).forecast.net], ['0', '12']);
  const expected = sum([all.forecast.net, `-${usd({ class: 'manual' }).forecast.net}`, `-${all.total.net}`]);
  assert.deepEqual([usd({ class: 'estimated' }).total.net, usd({ class: 'estimated' }).forecast.net], ['0', expected]);
  assert.equal(usd({ class: ['reported', 'estimated', 'manual'] }).forecast.net, all.forecast.net);
});

test('money in several currencies is kept apart, and converted only on request', async () => {
  const app = await books();
  app.answers.a.entries.push(charge('2026-12-08', 'p4', '70', { unit: 'CNY' }), charge('2026-12-08', 'p4', '500', { unit: 'credits' }));
  await runSync(app);
  const s = plainly(spend(app, { group: 'project' }));
  assert.deepEqual(s.units.map((u) => [u.unit, u.money, u.total.net]), [['USD', true, '29.5'], ['CNY', true, '70'], ['credits', false, '500']]);

  const missing = plainly(spend(app, { group: 'project', currency: 'usd' }));
  assert.equal(missing.units[0].total.net, '29.5', 'no rate: nothing is guessed');
  assert.deepEqual(missing.unconverted, [{ unit: 'CNY', net: '70' }]);

  app.store.write(() => app.store.insert('fx_rates', { source: 'ecb', base: 'USD', quote: 'CNY', day: '2026-12-07', rate: '7', added_at: '2026-12-08' }));
  const done = plainly(spend(app, { group: 'project', currency: 'USD' }));
  assert.equal(done.units[0].total.net, '39.5');
  assert.deepEqual(done.unconverted, []);
  assert.deepEqual(done.units.map((u) => u.unit), ['USD', 'credits']);
  const line = plainly(records(app, { project: 'none', currency: 'USD' })).records.find((r) => r.original);
  assert.deepEqual([line.amount, line.original], ['10', { unit: 'CNY', amount: '70', rate: '0.142857142857', rateDay: '2026-12-07' }]);
  const e = plainly(explainRecord(app, line.id, { currency: 'USD' }));
  assert.deepEqual([e.amount, e.unit, e.parts[0].amount, e.parts[0].unit, e.parts[0].original.rate], ['70', 'CNY', '10', 'USD', '0.142857142857']);

  // Asked for by unit, what is converted is found by both of its currencies: the one of the answer, and the one it was charged in.
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day = '2026-12-04'"));
  const asked = (unit) => {
    const { units, series, coverage } = plainly(spend(app, { unit, currency: 'USD' }));
    return [units.map((u) => [u.unit, u.total.net]), series.unit, sum(series.points.map((p) => p.net)), coverage.map((c) => c.name)];
  };
  assert.deepEqual(asked('CNY'), [[['USD', '10']], 'USD', '10', ['Studio']]);
  assert.deepEqual(asked('usd'), [[['USD', '39.5']], 'USD', '39.5', ['Studio']]);
  assert.deepEqual(asked('credits'), [[['credits', '500']], 'credits', '500', ['Studio']]);
  assert.deepEqual(plainly(spend(app, { unit: 'CNY' })).units.map((u) => [u.unit, u.total.net]), [['CNY', '70']]);
});

test('each line of a converted charge has its own original amount, also where projects share it', async () => {
  const app = await books();
  // Two models on one day, in one currency: they are converted as one charge.
  app.answers.a.entries.push(charge('2026-12-08', 'p2', '70', { unit: 'CNY', item: 'Large' }), charge('2026-12-08', 'p2', '35', { unit: 'CNY', item: 'Small' }));
  await runSync(app);
  app.store.write(() => app.store.insert('fx_rates', { source: 'ecb', base: 'USD', quote: 'CNY', day: '2026-12-07', rate: '7', added_at: '2026-12-08' }));
  const lantern = uidOf(app, 'Lantern');
  const lines = (project) => plainly(records(app, { project, currency: 'USD' })).records.filter((r) => r.original).map((r) => [r.item, r.amount, r.original.amount]).sort();
  assert.deepEqual(lines(lantern), [['Large', '10', '70'], ['Small', '5', '35']]);
  const beacon = createProject(app, { name: 'Beacon' }).project;
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: lantern, share: '80' }, { project: beacon, share: '20' }] });
  assert.deepEqual([lines(lantern), lines(beacon)], [[['Large', '8', '56'], ['Small', '4', '28']], [['Large', '2', '14'], ['Small', '1', '7']]]);
});

test('a measured amount comes with the readings behind it', async () => {
  const app = testApp({ now: '2026-12-10T00:00:00Z' });
  app.answers.w = dollars('17');
  await connect(app, { provider: 'wallet', values: { key: 'w' } });
  await runSync(app);
  app.answers.w = dollars('10');
  await runSync(app.at('2026-12-10T12:00:00Z'));
  app.answers.w = dollars('14');
  await runSync(app.at('2026-12-11T00:00:00Z'));
  const s = plainly(spend(app, { period: 'month' }));
  assert.equal(s.units[0].total.net, '7');
  assert.deepEqual(s.units[0].total.classes, { incomplete: '7' });
  assert.deepEqual(s.coverage.map((c) => [c.name, c.gaps.at(-1).from, c.gaps.at(-1).state, c.gaps.at(-1).reason]), [['Wallet', '2026-12-10', 'partial', 'top_up']]);
  const [line] = plainly(records(app)).records;
  const e = plainly(explainRecord(app, line.id));
  assert.deepEqual(e.balance.readings.map((r) => r.amount), ['17', '10', '14']);
  assert.deepEqual(e.balance.intervals.map((i) => [i.before, i.after, i.outcome]), [['17', '10', 'measured'], ['10', '14', 'increase']]);
  assert.deepEqual([e.coverage.state, e.coverage.reason], ['partial', 'top_up']);
});

test('a chart tells days that were not read from days before anybody was reading', async () => {
  const app = await books();
  const marks = (params) => spend(app, params).series.points.flatMap((p) => (p.gap || p.early ? [[p.day, p.gap ? 'gap' : 'early']] : []));
  assert.deepEqual(marks({}), [], 'everything is known');
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day IN ('2026-12-03', '2026-12-04')"));
  assert.deepEqual(marks({}), [['2026-12-03', 'gap'], ['2026-12-04', 'gap']]);
  // The account was read for the first time on December 10th and got the 60 days before that.
  const from = spend(app, { from: '2026-10-01', to: '2026-10-31' }).series.points;
  const first = from.findIndex((p) => !p.early);
  assert.ok(first > 0 && from.slice(0, first).every((p) => p.early && !p.gap) && from.slice(first).every((p) => !p.early && !p.gap), 'one line between not yet read and read');
  assert.ok(from.slice(0, first).every((p) => p.net === 0n), 'and nothing is made up for the days before');
  // Days ahead are neither.
  const ahead = spend(app, {}).series.points.filter((p) => p.future);
  assert.ok(ahead.length === 21 && ahead.every((p) => !p.gap && !p.early));
  // An account that never gave an answer has no first day, so nothing is marked for it. It is named instead.
  app.store.write(() => createAccount(app, { provider: 'orbit', name: 'Silent' }));
  const silent = spend(app, {});
  assert.deepEqual([silent.series.points.filter((p) => p.early).length, silent.coverage.map((c) => [c.name, c.never])], [0, [['Studio', false], ['Silent', true]]]);
  // A month that was partly read says so as a whole.
  assert.deepEqual(marks({ period: '12m', interval: 'month' }).at(-1), ['2026-12-01', 'gap']);
});
