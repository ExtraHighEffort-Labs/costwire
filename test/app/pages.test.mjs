import test from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../../src/sync/run.mjs';
import { connect, disconnect, updateAccount } from '../../src/app/accounts.mjs';
import { accountPage, listAccounts, providerCatalog } from '../../src/app/accounts-view.mjs';
import { createBudget } from '../../src/app/budgets.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { overview } from '../../src/app/overview.mjs';
import { listProjects, projectPage } from '../../src/app/project-page.mjs';
import { assign, createProject, matchProjects, mergeProjects } from '../../src/app/projects.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { spend } from '../../src/app/spend.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { daily, plainly, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

const TODAY = '2026-12-10';
const net = (units, unit = 'USD') => plainly(units.find((u) => u.unit === unit)?.total?.net ?? null);
const ahead = (units, unit = 'USD') => plainly(units.find((u) => u.unit === unit)?.forecast?.net ?? null);

/** Harbor at $4 a day and Atlas at $6 a day, both since October 20. It is noon on December 10. */
async function studio(options) {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Atlas')], entries: [...daily('2026-10-20', TODAY, 'p1', '4'), ...daily('2026-10-20', TODAY, 'p2', '6')] } }, options);
  matchProjects(app);
  return app;
}

test('the overview adds up: today, the month so far, what is still to come', async () => {
  const app = await studio();
  const o = overview(app);
  assert.equal(o.main, 'USD');
  assert.deepEqual(plainly(o.headline.today).map((u) => [u.unit, u.net]), [['USD', '10']]);
  assert.deepEqual(plainly(o.headline.yesterday).map((u) => u.net), ['10']);
  assert.deepEqual(plainly(o.headline.week).map((u) => u.net), ['70'], 'today and the six days before it');
  assert.equal(net(o.headline.month), '100', 'ten days');
  assert.equal(ahead(o.headline.month), '315', 'the $100, half a day and 21 days at $10');
  assert.deepEqual(plainly(o.headline.perDay), [{ unit: 'USD', amount: '10' }]);
  assert.deepEqual(o.projects.map((p) => [p.name, net(p.units), ahead(p.units)]), [['Atlas', '60', '189'], ['Harbor', '40', '126']]);
  assert.deepEqual(o.providers.map((p) => [p.name, net(p.units)]), [['Orbit', '100']]);
  // December 1 to 9 against November 1 to 9: today is not over yet.
  assert.deepEqual(plainly(o.headline.month[0].compare), { now: '90', before: '90', from: '2026-11-01', to: '2026-11-09', since: '2026-12-01', until: '2026-12-09', without: [], late: [] });
  assert.deepEqual([o.headline.basis.without, o.headline.basis.thin], [[], []]);
  assert.deepEqual([o.alerts, o.budgets, o.upcoming, o.balances, o.quotas, o.coverage], [[], [], [], [], [], []]);
});

test('the overview names accounts the forecast knows nothing about, but not the ones that never cost anything', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-11-01', '2026-12-10', 'p1', '4') },
    b: { name: 'Shop', sources: [], entries: [] },
  });
  const forget = (provider) => app.store.write(() => {
    app.store.run('DELETE FROM coverage WHERE account_id = (SELECT id FROM accounts WHERE uid = ?)', app.uids.b);
    app.store.run('UPDATE accounts SET provider = ? WHERE uid = ?', provider, app.uids.b);
  });
  forget('orbit');
  assert.deepEqual([overview(app).headline.basis.days, overview(app).headline.basis.without], [0, ['Shop']]);
  forget('stripe'); // read for income only
  assert.deepEqual([overview(app).headline.basis.days, overview(app).headline.basis.without], [7, []]);

  const young = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-10', 'p1', '4') } });
  young.store.write(() => young.store.run("DELETE FROM coverage WHERE day < '2026-12-08'"));
  assert.deepEqual([overview(young).headline.basis.days, overview(young).headline.basis.thin], [2, ['Studio']]);
});

test('today has a forecast as well, whether or not somebody looked at more before', async () => {
  const app = await studio();
  // $10 a day, and it is noon: $10 so far and half a day still to come.
  for (const period of ['today', '7d']) {
    const [{ total, forecast }] = plainly(spend(app, { period })).units;
    assert.deepEqual([period, total.net, forecast.net], [period, period === 'today' ? '10' : '70', period === 'today' ? '15' : '75']);
  }
});

test('an empty CostWire has an overview too', () => {
  const o = overview(testApp());
  assert.equal(o.main, 'USD');
  assert.deepEqual([o.headline.today, o.headline.month, o.headline.perDay, o.projects, o.accounts, o.alerts], [[], [], [], [], [], []]);
  assert.deepEqual(o.freshness, { oldest: null, newest: null, failing: 0, stale: 0, never: 0 });
});

test('what a day costs starts with the currency most of the money is in', async () => {
  const each = (unit, amount) => ({ sources: [project(unit, unit)], entries: daily('2026-11-20', '2026-12-10', unit, amount, { unit }) });
  const { headline, main } = overview(await withOrbit({ one: each('EUR', '1'), two: each('USD', '10'), three: each('CHF', '2') }));
  assert.equal(main, 'USD');
  assert.deepEqual(plainly(headline.perDay), [{ unit: 'USD', amount: '10' }, { unit: 'CHF', amount: '2' }, { unit: 'EUR', amount: '1' }]);
});

test('what a day costs is in the currency everything is shown in', async () => {
  const app = await studio();
  createExpense(app, { name: 'Domain', amount: '9', currency: 'USD', startsOn: '2026-12-02' });
  updateSettings(app, { view: { currency: 'EUR', rates: 'manual' } });
  // Without a rate it is in no total, and no part of a usual day. With one it is today's: $10 a day at $1.25 for a euro.
  assert.deepEqual([overview(app).headline.perDay, plainly(overview(app).unconverted)], [[], [{ unit: 'USD', net: '109' }]]);
  // The list of accounts says the same of each. The domain belongs to none.
  const [studioRow] = plainly(listAccounts(app));
  assert.deepEqual([studioRow.month, studioRow.unconverted], [[], [{ unit: 'USD', net: '100' }]]);
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-01', rate: '2' });
  addRate(app, { base: 'EUR', quote: 'USD', day: TODAY, rate: '1.25' });
  assert.deepEqual(plainly(overview(app).headline.perDay), [{ unit: 'EUR', amount: '8' }]);
  assert.deepEqual([listAccounts(app)[0].month.map((u) => u.unit), listAccounts(app)[0].unconverted], [['EUR'], []]);
});

test('a day nobody could read yet is unknown at the top of the page, not zero', async () => {
  // Noon on December 1st, at a provider that only answers for days that are over.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-11-01', '2026-11-30', 'p1', '2'), covered: [{ from: '2026-10-02', to: '2026-11-30' }] } }, { now: '2026-12-01T12:00:00Z' });
  const { today, yesterday, week, month } = plainly(overview(app).headline);
  const none = { unit: 'USD', gross: null, credits: null, net: null, classes: {} };
  assert.deepEqual([today, yesterday.map((u) => u.net), week.map((u) => u.net)], [[none], ['2'], ['12']]);
  assert.deepEqual([month[0].total.net, month[0].forecast.net], [null, '62']);
});

test('lists of projects and accounts name the days nobody could read', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-11-20', '2026-12-03', 'p1', '4'), ...daily('2026-12-06', TODAY, 'p1', '4')], covered: [{ from: '2026-11-20', to: '2026-12-03' }, { from: '2026-12-06', to: TODAY }] },
    b: { name: 'Shop', sources: [], entries: [] },
  });
  await connect(app, { provider: 'orbit', values: { key: 'c' }, name: 'New' }).catch(() => {});
  app.answers.c = { identity: { id: 'org_c', label: 'New' }, sources: [], entries: [] };
  await connect(app, { provider: 'orbit', values: { key: 'c' }, name: 'New' });
  matchProjects(app);
  const gaps = (a) => a.gaps.map((g) => [g.state, g.from, g.to]);
  assert.deepEqual(listProjects(app).coverage.map((a) => [a.name, a.never, gaps(a)]), [['Studio', false, [['missing', '2026-12-04', '2026-12-05']]], ['New', true, []]]);
  assert.deepEqual(gaps(listProjects(app, { month: '2026-11' }).coverage[0]), [['untracked', '2026-11-01', '2026-11-19']]);
  const known = Object.fromEntries(listAccounts(app).map((a) => [a.name, a.coverage]));
  assert.deepEqual([known.Studio.never, gaps(known.Studio), known.Studio.counts.missing], [false, [['missing', '2026-12-04', '2026-12-05']], 2]);
  assert.deepEqual([known.Shop.never, known.Shop.gaps], [false, []]);
  assert.deepEqual(known.New, { never: true, counts: null, gaps: [] });
});

test('of several budgets a project has, the list shows the one that matters most', async () => {
  const app = await studio();
  const harbor = { scope: 'project', target: uidOf(app, 'Harbor'), currency: 'USD' };
  // $40 so far and $126 expected.
  for (const [name, amount] of [['Plenty', '500'], ['Tight', '100'], ['Loose', '200']]) createBudget(app, { ...harbor, name, amount });
  const shown = () => { const { budget } = listProjects(app).projects.find((p) => p.name === 'Harbor'); return [budget.name, budget.state]; };
  assert.deepEqual(shown(), ['Tight', 'projected']);
  createBudget(app, { ...harbor, name: 'Gone', amount: '39' });
  assert.deepEqual(shown(), ['Gone', 'over']);
  assert.equal(listProjects(app).projects.find((p) => p.name === 'Atlas').budget, null);
});

test('two currencies are never added up', async () => {
  const app = await studio();
  createExpense(app, { name: 'Office', category: 'other', currency: 'EUR', amount: '50', period: 'month', startsOn: '2026-12-01' });
  const o = overview(app);
  assert.deepEqual(plainly(o.headline.month.map((u) => [u.unit, u.total.net, u.forecast.net])), [['USD', '100', '315'], ['EUR', '50', '50']]);
  assert.equal(o.main, 'USD');
  const unassigned = o.projects.find((p) => p.key === 'none');
  assert.deepEqual(plainly(unassigned.units.map((u) => [u.unit, u.total.net])), [['EUR', '50']]);
});

test('an account says how it stands, in the terms its provider bills in', async () => {
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  app.answers.w = dollars('50');
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' }, name: 'Relay' });
  assert.equal(listAccounts(app)[0].state, 'never');
  await runSync(app);
  for (let i = 1; i <= 8; i++) {
    app.answers.w = dollars(String(50 - 2 * i));
    await runSync(app.at(`2026-12-0${i + 1}T00:00:00Z`));
  }
  updateAccount(app, account, { lowBalance: '10' });
  const [a] = listAccounts(app);
  assert.deepEqual([a.state, a.providerName, a.lastGoodAt], ['ok', 'Wallet', '2026-12-09T00:00:00.000Z']);
  // $34 left at $2 a day.
  assert.deepEqual(plainly(a.balances.map((b) => [b.unit, b.amount, b.perDay, b.runway.days, b.low, b.lowIsDefault])), [['USD', '34', '2', 17, '10', false]]);
  assert.equal(net(a.month), '16');
  assert.equal(a.spark.values.length, 30);
  assert.equal(a.spark.values.slice(-9).reduce((x, y) => x + y, 0), 16);
  assert.equal(a.credential.store, 'demo');
  assert.equal(JSON.stringify(plainly(a)).includes('"w"'), false, 'the key itself is nowhere in it');

  app.answers.w = () => reply(401, { error: 'no' });
  await runSync(app.at('2026-12-09T02:00:00Z'));
  assert.equal(listAccounts(app)[0].state, 'error');
  assert.ok(listAccounts(app)[0].error);
  assert.equal(plainly(listAccounts(app)[0].balances[0].amount), '34', 'the last balance stays, with its time');

  app.answers.w = dollars('33');
  await runSync(app.at('2026-12-09T03:00:00Z'));
  assert.equal(listAccounts(app.at('2026-12-09T08:59:00Z'))[0].state, 'ok');
  assert.equal(listAccounts(app.at('2026-12-09T09:01:00Z'))[0].state, 'stale', 'six hours without a reading');
  updateAccount(app, account, { paused: true });
  assert.equal(listAccounts(app)[0].state, 'paused');
  await disconnect(app, account);
  assert.equal(listAccounts(app)[0].state, 'disconnected');
  updateAccount(app, account, { archived: true });
  assert.deepEqual(listAccounts(app), []);
  assert.equal(listAccounts(app, { archived: true }).length, 1);
});

test('two accounts of one provider stay two accounts', async () => {
  const app = await withOrbit({
    a: { name: 'Work', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', TODAY, 'p1', '3') },
    b: { name: 'Home', sources: [project('p1', 'Hobby')], entries: daily('2026-12-01', TODAY, 'p1', '1') },
  });
  matchProjects(app);
  assert.deepEqual(listAccounts(app).map((a) => [a.name, a.provider, net(a.month), a.projects.map((p) => p.name)]), [['Home', 'orbit', '10', ['Hobby']], ['Work', 'orbit', '30', ['Harbor']]]);
  const o = overview(app);
  assert.deepEqual(o.providers.map((p) => [p.name, net(p.units)]), [['Orbit', '40']]);
});

test('an account page shows how it was read and what its bill is split by', async () => {
  const app = await studio();
  const page = accountPage(app, app.uids.a);
  // What a provider can and cannot do is a page of text. The list does not repeat it for every account.
  const { about } = listAccounts(app)[0];
  assert.deepEqual([Object.keys(about), about.billing, about.can], [['billing', 'can'], page.about.billing, page.about.can]);
  assert.ok(page.about.ways.length > 0 && Array.isArray(page.about.limits));
  assert.deepEqual(page.sources.map((s) => [s.name, s.kindName, s.ref, s.projects.map((p) => [p.name, p.origin]), plainly(s.spend)]), [
    ['Atlas', 'Project', 'p2', [['Atlas', 'matched']], [{ unit: 'USD', net: '180' }]],
    ['Harbor', 'Project', 'p1', [['Harbor', 'matched']], [{ unit: 'USD', net: '120' }]],
  ]);
  assert.equal(page.syncs.length, 1);
  assert.deepEqual([page.syncs[0].outcome, page.syncs[0].trigger], ['ok', 'manual']);
  assert.ok(page.about.limits && page.about.ways[0].steps.length);
  assert.throws(() => accountPage(app, 'acc_nope'), { status: 404 });
});

test('a project page explains where the money went and how it got there', async () => {
  const app = await studio();
  const harbor = uidOf(app, 'Harbor');
  createExpense(app, { name: 'Domain', category: 'domain', currency: 'USD', amount: '12', period: 'year', startsOn: '2026-12-03', shares: [{ project: harbor }] });
  createExpense(app, { name: 'Office', category: 'other', currency: 'USD', amount: '7', period: 'month', startsOn: '2026-12-02' });
  createBudget(app, { name: 'Harbor', scope: 'project', target: harbor, amount: '100', currency: 'USD', period: 'month' });
  const page = projectPage(app, harbor);
  assert.equal(net(page.units), '52', '$40 of usage and $12 for the domain');
  assert.equal(ahead(page.units), '138', '$126 and the domain');
  assert.deepEqual(page.providers.map((p) => [p.name, net(p.units)]), [['Orbit', '40'], ['Fixed costs', '12']]);
  assert.deepEqual(plainly(page.attribution).map((a) => [a.name, a.net]), [['Matched by name', '40'], ['Fixed costs you entered', '12']]);
  assert.deepEqual(page.assigned.map((a) => [a.name, a.kind, a.origin, a.providerName]), [['Harbor', 'project', 'matched', 'Orbit']]);
  assert.deepEqual(page.budgets.map((b) => [b.name, b.state]), [['Harbor', 'projected']]);
  assert.deepEqual(page.expenses.map((e) => e.name), ['Domain']);
  assert.deepEqual(plainly(page.unassigned), [{ unit: 'USD', net: '7' }], 'the office is for no project');
  assert.equal(page.money, null, 'no revenue is entered, so there is nothing to show');
  assert.equal(page.months.points.length, 12);
  assert.deepEqual(plainly(page.months.points.slice(-3).map((p) => p.net)), ['48', '120', '52'], 'October 20 to 31, November, December so far');
  assert.deepEqual(page.freshness.map((f) => f.name), ['Studio']);

  // Someone confirms it by hand: the page says so.
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: harbor }] });
  assert.equal(projectPage(app, harbor).attribution[0].name, 'Assigned by you');
});

test('revenue and contribution appear once there is revenue', async () => {
  const app = await studio();
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Subscriptions', type: 'income', currency: 'USD', amount: '500', period: null, startsOn: '2026-12-01', project: harbor });
  const page = projectPage(app, harbor);
  assert.ok(page.money);
  const list = listProjects(app);
  assert.equal(list.hasRevenue, true);
  assert.ok(list.projects.find((p) => p.key === harbor).money);
});

test('the list shows every project, the ones without spend too, and what nobody owns', async () => {
  const app = await studio();
  const quiet = createProject(app, { name: 'Quiet idea' }).project;
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [] });
  const list = listProjects(app);
  assert.deepEqual(list.projects.map((p) => [p.name, net(p.units), p.sources]).sort(), [['Atlas', null, 0], ['Harbor', '40', 1], ['Quiet idea', null, 0]]);
  assert.equal(net(list.unassigned.units), '60');
  assert.equal(net(list.units), '100');
  assert.equal(list.projects.find((p) => p.key === quiet).status, 'active');
});

test('a merged project leads to where it went, and brings its sources along', async () => {
  const app = await studio();
  const [harbor, atlas] = [uidOf(app, 'Harbor'), uidOf(app, 'Atlas')];
  mergeProjects(app, { from: [atlas], into: harbor });
  assert.deepEqual(projectPage(app, atlas).movedTo.key, harbor);
  const page = projectPage(app, harbor);
  assert.equal(net(page.units), '100');
  assert.deepEqual(page.project.includes.map((p) => p.name), ['Atlas']);
  assert.deepEqual(page.assigned.map((a) => [a.name, a.through]), [['Harbor', null], ['Atlas', 'Atlas']]);
  assert.deepEqual(listProjects(app).projects.map((p) => [p.name, p.sources, p.includes.map((i) => i.name)]), [['Harbor', 2, ['Atlas']]]);
});

test('credits show as what they paid, on every page alike', async () => {
  const app = await studio();
  createCredit(app, { name: 'Welcome', scope: 'provider', target: 'orbit', amount: '30', currency: 'USD', startsOn: '2026-12-01' });
  const o = overview(app);
  assert.deepEqual(plainly(o.headline.month[0].total), { gross: '100', credits: '-30', net: '70', classes: plainly(o.headline.month[0].total.classes) });
  assert.equal(ahead(o.headline.month), '285');
  assert.equal(net(o.providers[0].units), '70');
  assert.equal(plainly(o.projects.reduce((sum, p) => sum + p.units[0].total.net, 0n)), '70');
  assert.equal(net(listAccounts(app)[0].month), '70');
});

test('the catalog explains every provider before a key is typed in', () => {
  const { providers, retired } = providerCatalog();
  const deepseek = providers.find((p) => p.id === 'deepseek');
  const [way] = deepseek.ways;
  assert.ok(way.steps.length && way.reads.length && way.warning && deepseek.limits.length);
  assert.ok(retired.some((r) => /Inception/i.test(r.name)));
  assert.equal(JSON.stringify(providers).includes('function'), false);
});
