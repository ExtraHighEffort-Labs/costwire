import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetPage, budgetPeriods, createBudget, deleteBudget, listBudgets, percentOf, updateBudget } from '../../src/app/budgets.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { openAlerts } from '../../src/app/alerts.mjs';
import { createProject, matchProjects, mergeProjects } from '../../src/app/projects.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { charge, daily, plainly, project, uidOf, withOrbit } from '../helpers/scenes.mjs';

/** December 10th, noon: $2 a day since December 1st, $1 so far today. 21.5 days are left. */
const app2 = async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: [...daily('2026-12-01', '2026-12-09', 'p1', '2'), charge('2026-12-10', 'p1', '1'), charge('2026-12-02', 'p2', '6')] } });
  matchProjects(app);
  return app;
};
const only = (app) => plainly(listBudgets(app))[0];

test('a monthly budget says what is used, what is coming and what is still possible', async () => {
  const app = await app2();
  createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '50', currency: 'usd' });
  const b = only(app);
  // Spent 9 × 2 + 1 = 19. Ahead 21.5 × 2 = 43, so 62 in the end, 12 too much.
  assert.deepEqual([b.name, b.window.name, b.spent, b.forecast, b.remaining, b.over, b.used, b.expected, b.state], ['Harbor', 'December 2026', '19', '62', '31', '12', 38, 124, 'projected']);
  // 31 ÷ 21.5 days
  assert.deepEqual([b.pace, b.sustainable, b.window.daysLeft], ['2', '1.441860465', 21]);
});

test('one budget day by day, and how the periods before it ended', async () => {
  const app = await app2();
  app.at('2026-11-15T12:00:00Z');
  const { budget } = createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '50', currency: 'USD', includeExpenses: false });
  app.at('2026-12-10T12:00:00Z');
  createExpense(app, { name: 'Server', amount: '10', currency: 'USD', period: 'month', startsOn: '2026-11-20', shares: [{ project: uidOf(app, 'Harbor') }] });
  const page = plainly(budgetPage(app, budget));
  const sum = (key) => page.points.reduce((s, p) => s + Number(p[key]), 0);
  assert.deepEqual([page.points.length, sum('net'), sum('net') + sum('expectedNet')], [31, Number(page.budget.spent), Number(page.budget.forecast)], 'the days add up to the budget above them, without the server it does not count');
  assert.deepEqual([page.points[8].net, page.points[9].net, page.points[10].net, page.points[10].future], ['2', '1', '0', true]);
  assert.deepEqual(page.earlier.map((p) => [p.window.name, p.spent, p.state]), [['November 2026', '0', 'kept']], 'nothing before it was made');
  assert.throws(() => budgetPage(app, 'bud_none'), { name: 'UserError' });
});

test('fixed costs still to come are kept aside', async () => {
  const app = await app2();
  createExpense(app, { name: 'Server', amount: '10', currency: 'USD', period: 'month', startsOn: '2026-11-20', shares: [{ project: uidOf(app, 'Harbor') }] });
  createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '72', currency: 'USD' });
  const b = only(app);
  assert.deepEqual([b.spent, b.due, b.forecast, b.pace, b.sustainable, b.state], ['19', '10', '72', '2', '2', 'ok'], 'exactly on budget is not over it');
  updateBudget(app, b.uid, { includeExpenses: false });
  assert.deepEqual([only(app).due, only(app).forecast], ['0', '62']);
});

test('a budget counts spend after credits unless told otherwise', async () => {
  const app = await app2();
  createCredit(app, { scope: 'provider', target: 'orbit', amount: '15', unit: 'USD', startsOn: '2026-12-01' });
  createBudget(app, { scope: 'provider', target: 'orbit', amount: '12.50', currency: 'USD' });
  let b = only(app);
  // 19 + 6 = 25 charged, 15 of it covered.
  assert.deepEqual([b.spent, b.used, b.passed, b.state], ['10', 80, 80, 'projected']);
  updateBudget(app, b.uid, { basis: 'gross', amount: '20' });
  b = only(app);
  assert.deepEqual([b.spent, b.used, b.state, b.remaining, b.sustainable], ['25', 125, 'over', '-5', '0']);
});

test('periods can be weeks, quarters or start on any day', async () => {
  const app = await app2();
  const window = (input) => {
    const { budget } = createBudget(app, { scope: 'all', amount: '100', currency: 'USD', ...input });
    const { window: w, spent } = plainly(listBudgets(app)).find((b) => b.uid === budget);
    return [w.from, w.to, spent];
  };
  assert.deepEqual(window({ period: 'week' }), ['2026-12-07', '2026-12-13', '7']); // Monday to Sunday: 2 + 2 + 2 + 1
  assert.deepEqual(window({ period: 'quarter' }), ['2026-10-01', '2026-12-31', '25']);
  assert.deepEqual(window({ period: 'month', startsOn: '2026-01-05' }), ['2026-12-05', '2027-01-04', '11']);
  assert.deepEqual(window({ period: 'week', every: 2, startsOn: '2026-12-01' }), ['2026-12-01', '2026-12-14', '25']);
});

test('a period is called what people call it', async () => {
  const app = await app2();
  const named = (input) => {
    const { budget } = createBudget(app, { scope: 'all', amount: '100', currency: 'USD', ...input });
    const { window, cadence, every } = listBudgets(app).find((b) => b.uid === budget);
    return [window.name, cadence, every];
  };
  assert.deepEqual(named({ period: 'day' }), ['Dec 10, 2026', 'Every day', 1]);
  assert.deepEqual(named({ period: 'week' }), ['Dec 7, 2026 to Dec 13, 2026', 'Every week', 1]);
  assert.deepEqual(named({ period: 'month' }), ['December 2026', 'Every month', 1]);
  assert.deepEqual(named({ period: 'month', startsOn: '2026-01-05' }), ['Dec 5, 2026 to Jan 4, 2027', 'Every month', 1]);
  assert.deepEqual(named({ period: 'month', every: 2, startsOn: '2026-10-01' }), ['Dec 1, 2026 to Jan 31, 2027', 'Every 2 months', 2]);
  assert.deepEqual(named({ period: 'quarter' }), ['Oct 1, 2026 to Dec 31, 2026', 'Every quarter', 1]);
  assert.deepEqual(named({ period: 'year' }), ['2026', 'Every year', 1]);
  assert.deepEqual(named({ period: 'year', startsOn: '2026-07-01' }), ['Jul 1, 2026 to Jun 30, 2027', 'Every year', 1]);
  assert.deepEqual(named({ period: 'year', every: 2, startsOn: '2026-01-01' }), ['Jan 1, 2026 to Dec 31, 2027', 'Every 2 years', 2]);
});

test('a change to a budget is that change and nothing else', async () => {
  const app = await app2();
  const lantern = uidOf(app, 'Lantern');
  createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '50', currency: 'USD', period: 'month', every: 2, startsOn: '2026-11-05', basis: 'gross', includeExpenses: false, warnAt: [90, 5, 50, 50] });
  const face = (b) => ({ name: b.name, scope: b.scope, target: b.target?.name ?? null, unit: b.unit, amount: b.amount, period: b.period, every: b.every, anchor: b.anchor, basis: b.basis, includeExpenses: b.includeExpenses, warnAt: b.warnAt.join() });
  let now = face(only(app));
  assert.deepEqual(now, { name: 'Harbor', scope: 'project', target: 'Harbor', unit: 'USD', amount: '50', period: 'month', every: 2, anchor: '2026-11-05', basis: 'gross', includeExpenses: false, warnAt: '5,50,90' });
  const { uid } = only(app);
  for (const [change, wanted] of [
    [{ amount: '60' }, { amount: '60' }], [{ currency: 'eur' }, { unit: 'EUR' }], [{ name: ' Bot ' }, { name: 'Bot' }], [{ name: '' }, {}],
    [{ warnAt: [] }, { warnAt: '' }], [{ basis: 'net' }, { basis: 'net' }], [{ includeExpenses: true }, { includeExpenses: true }],
    [{ every: 3 }, { every: 3 }], [{ startsOn: '2026-12-02' }, { anchor: '2026-12-02' }], [{ period: 'month' }, {}],
    // A day of the month says nothing about weeks. Those run from Monday until somebody chooses another day.
    [{ period: 'week' }, { period: 'week', anchor: '2000-01-03' }], [{ period: 'month', every: 1 }, { period: 'month', every: 1, anchor: '2000-01-01' }], [{ period: 'quarter', startsOn: '2026-11-01' }, { period: 'quarter', anchor: '2026-11-01' }], [{ startsOn: '' }, { anchor: '2000-01-01' }],
    [{ target: lantern }, { target: 'Lantern' }], [{ scope: 'all' }, { scope: 'all', target: null }], [{ scope: 'provider', target: 'orbit', name: '' }, { scope: 'provider', target: 'Orbit', name: 'Orbit' }],
  ]) {
    updateBudget(app, uid, change);
    now = { ...now, ...wanted };
    assert.deepEqual(face(only(app)), now, JSON.stringify(change));
  }
  updateBudget(app, uid, { archived: true });
  updateBudget(app, uid, { amount: '70' });
  assert.deepEqual([listBudgets(app), plainly(listBudgets(app, { archived: true })).map((b) => [b.amount, b.archived])], [[], [['70', true]]], 'it stays in the archive');
  updateBudget(app, uid, { archived: false });
  assert.deepEqual([only(app).archived, listBudgets(app, { archived: true })], [false, []]);
});

test('a warning is given at the percentage it is for, not before', async () => {
  const app = await app2();
  // Lantern cost $6 once, and nothing since.
  const { budget } = createBudget(app, { scope: 'project', target: uidOf(app, 'Lantern'), amount: '7.5', currency: 'USD', warnAt: [80, 100] });
  const says = (amount) => {
    updateBudget(app, budget, { amount });
    const b = only(app);
    return [b.used, b.passed, b.state];
  };
  assert.deepEqual(says('7.5'), [80, 80, 'warning']);
  assert.deepEqual(says('7.500000001'), [79.9, null, 'ok'], 'less than 80%, however little');
  assert.deepEqual(says('6.000000001'), [99.9, 80, 'warning'], 'and never 100% of what is not used up');
  assert.deepEqual(says('6'), [100, 100, 'warning'], 'all of it is not too much');
  assert.deepEqual(says('5.999999999'), [100, 100, 'over']);
  assert.deepEqual([percentOf(5n, 0n), percentOf(-5n, 100n), percentOf(0n, 1n)], [null, -5, 0]);
});

test('what needs attention comes first', async () => {
  const app = await app2();
  const [harbor, lantern] = ['Harbor', 'Lantern'].map((name) => uidOf(app, name));
  const { project: old } = createProject(app, { name: 'Old' });
  const add = (name, target, amount, warnAt = []) => createBudget(app, { scope: 'project', target, name, amount, currency: 'USD', warnAt });
  add('Merged', old, '1');
  add('Fine', lantern, '100');
  add('Half', lantern, '12');
  add('Warned', lantern, '13', [40]);
  add('Tight', harbor, '40');
  add('Over', harbor, '10');
  add('Far over', harbor, '5');
  add('Will be over', harbor, '30');
  mergeProjects(app, { from: [old], into: lantern });
  assert.deepEqual(plainly(listBudgets(app)).map((b) => [b.name, b.state, b.used]), [
    ['Far over', 'over', 380], ['Over', 'over', 190], ['Will be over', 'projected', 63.3], ['Tight', 'projected', 47.5], ['Warned', 'warning', 46.1], ['Half', 'ok', 50], ['Fine', 'ok', 6], ['Merged', 'waiting', 600],
  ]);
});

test('a budget in the currency everything is shown in counts all of it, any other only its own', async () => {
  const app = await app2();
  app.store.write(() => app.store.insert('fx_rates', { source: 'ecb', base: 'EUR', quote: 'USD', day: '2026-11-30', rate: '1.25', added_at: '2026-12-01' }));
  app.store.write(() => app.store.run("INSERT INTO fx_rates (source, base, quote, day, rate, added_at) VALUES ('ecb', 'EUR', 'USD', '2026-12-04', '1.25', '2026-12-05')"));
  createBudget(app, { scope: 'all', name: 'Euro', amount: '100', currency: 'EUR' });
  createBudget(app, { scope: 'all', name: 'Dollar', amount: '100', currency: 'USD' });
  const seen = () => Object.fromEntries(plainly(listBudgets(app)).map((b) => [b.name, [b.spent, b.converted]]));
  assert.deepEqual(seen(), { Euro: ['0', false], Dollar: ['25', false] });
  updateSettings(app, { view: { currency: 'EUR' } });
  assert.deepEqual(seen(), { Euro: ['20', true], Dollar: ['25', false] });
  assert.deepEqual(plainly(budgetPeriods(app, { from: '2026-12-01', to: '2026-12-10' })).map((p) => [p.name, p.spent]), [['Euro', '20'], ['Dollar', '25']]);
});

test('what has no exchange rate is named next to a budget, and nobody says the budget was kept', async () => {
  // $2 a day in both months, €300 in November and €100 on December 2. The euro has a rate from December 5 on.
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-11-01', '2026-12-09', 'p1', '2'), charge('2026-12-10', 'p1', '1')] },
    b: { name: 'Haus', sources: [project('p2', 'Lantern')], entries: [['2026-11-10', '150'], ['2026-11-20', '150'], ['2026-12-02', '100']].map(([day, amount]) => charge(day, 'p2', amount, { unit: 'EUR' })) },
  });
  matchProjects(app);
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-05', rate: '1.15' });
  app.at('2026-11-15T12:00:00Z');
  const { budget } = createBudget(app, { scope: 'all', amount: '100', currency: 'USD', warnAt: [10] });
  const own = createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '100', currency: 'USD' }).budget;
  app.at('2026-12-10T12:00:00Z');
  const about = (b) => [b.window.name, b.spent, b.state, b.unread, b.unconverted];
  const eur = (net) => [{ unit: 'EUR', net }];
  const now = () => plainly(listBudgets(app)).find((b) => b.uid === budget);
  // Spent 9 × 2 + 1 = 19. Ahead 21.5 × 2 = 43.
  assert.deepEqual([...about(now()), now().forecast], ['December 2026', '19', 'warning', 0, eur('100'), '62']);
  assert.deepEqual(plainly(budgetPage(app, budget)).earlier.map(about), [['November 2026', '60', 'unsure', 0, eur('300')]]);
  assert.deepEqual(plainly(budgetPeriods(app, { from: '2026-11-01', to: '2026-12-31' })).filter((b) => b.uid === budget).map(about), [['November 2026', '60', 'unsure', 0, eur('300')], ['December 2026', '19', 'unsure', 0, eur('100')]]);
  const alert = openAlerts(app).find((a) => a.kind === 'budget');
  assert.deepEqual([alert.detail, alert.evidence[2]], ['$19.00 of $100.00 is used, without what has no exchange rate.', { label: 'Not counted, no exchange rate', amount: '100', unit: 'EUR' }]);
  // The budget of a project that never had a euro is not touched by it.
  assert.deepEqual(plainly(budgetPeriods(app, { from: '2026-11-01', to: '2026-12-31' })).filter((b) => b.uid === own).map((b) => [b.state, b.unconverted]), [['kept', []], ['running', []]]);

  // A plan of 200 crowns is due on the 20th. Nobody can say what that is in dollars.
  createExpense(app, { name: 'Server', amount: '200', currency: 'NOK', period: 'month', startsOn: '2026-12-20', shares: [{ project: uidOf(app, 'Harbor') }] });
  const [harbor] = plainly(budgetPeriods(app, { from: '2026-12-01', to: '2026-12-31' })).filter((b) => b.uid === own);
  assert.deepEqual([harbor.state, harbor.forecast, harbor.unconverted, harbor.unconvertedAhead], ['unsure', '62', [], [{ unit: 'NOK', net: '200' }]]);
  updateBudget(app, own, { includeExpenses: false });
  assert.deepEqual(plainly(budgetPeriods(app, { from: '2026-12-01', to: '2026-12-31' })).filter((b) => b.uid === own).map((b) => [b.state, b.unconvertedAhead]), [['running', []]], 'a budget without fixed costs does not wait for one');

  // With a rate all of it counts: 60 + 300 × 1.15 and 19 + 100 × 1.15.
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-10-01', rate: '1.15' });
  assert.deepEqual([about(now()), plainly(budgetPage(app, budget)).earlier.map(about)], [['December 2026', '134', 'over', 0, []], [['November 2026', '405', 'over', 0, []]]]);
});

test('days nobody read matter to the budgets they are about', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-10', 'p1', '1') },
    b: { name: 'Second', sources: [project('p2', 'Lantern')], entries: [...daily('2026-12-01', '2026-12-03', 'p2', '1'), ...daily('2026-12-06', '2026-12-10', 'p2', '1')], covered: [{ from: '2026-11-20', to: '2026-12-03' }, { from: '2026-12-06', to: '2026-12-10' }] },
  });
  matchProjects(app);
  for (const name of ['Harbor', 'Lantern']) createBudget(app, { scope: 'project', target: uidOf(app, name), amount: '100', currency: 'USD' });
  const seen = () => Object.fromEntries(listBudgets(app).map((b) => [b.name, b.unread]));
  assert.deepEqual(seen(), { Harbor: 0, Lantern: 2 });
  const lantern = budgetPage(app, listBudgets(app).find((b) => b.name === 'Lantern').uid);
  assert.deepEqual(lantern.points.filter((p) => p.gap).map((p) => p.day), ['2026-12-04', '2026-12-05']);
  // Two accounts, each with days of its own that are missing.
  createBudget(app, { scope: 'all', amount: '100', currency: 'USD' });
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day IN ('2026-12-05', '2026-12-08') AND account_id = (SELECT id FROM accounts WHERE name = 'Studio')"));
  assert.deepEqual(seen(), { Harbor: 2, Lantern: 2, 'All spend': 3 }, 'December 5 is one day');
  // One in the archive is not waited for any more. What it cost still counts, and so do the days nobody read of it.
  app.store.write(() => app.store.run("UPDATE accounts SET status = 'archived' WHERE name = 'Second'"));
  assert.deepEqual(seen(), { Harbor: 2, Lantern: 2, 'All spend': 3 });
  app.at('2026-12-13T12:00:00Z');
  assert.deepEqual(seen(), { Harbor: 5, Lantern: 3, 'All spend': 6 }, 'nobody read Studio since noon of the 10th, and Second ended there');
});

test('what a day may still cost leaves out what days nobody could read have probably cost', async () => {
  // $10 a day, and noon of December 18: 13.5 days are left. Fully read, $175 of $400 are gone.
  const lines = daily('2026-12-01', '2026-12-17', 'p1', '10');
  const at = { now: '2026-12-18T12:00:00Z' };
  const budgetOf = async (account, more = {}) => {
    const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], ...account } }, at);
    matchProjects(app);
    if (more.expense) createExpense(app, more.expense);
    createBudget(app, { scope: 'all', amount: '400', currency: 'USD', ...more.budget });
    return only(app);
  };
  const rates = (b) => [b.spent, b.forecast, b.due, b.available, b.pace, b.sustainable, b.unread];
  const today = charge('2026-12-18', 'p1', '5');
  assert.deepEqual(rates(await budgetOf({ entries: [...lines, today] })), ['175', '310', '0', '225', '10', '16.666666667', 0]);
  // Five of those days could not be read: they have probably cost $50, which nobody can spend again.
  const holes = [{ from: '2026-11-01', to: '2026-12-11' }, { from: '2026-12-17', to: '2026-12-18' }];
  const unread = await budgetOf({ entries: [...lines.filter((c) => c.day < '2026-12-12' || c.day > '2026-12-16'), today], covered: holes });
  assert.deepEqual(rates(unread), ['125', '310', '0', '225', '10', '16.666666667', 5]);
  // Nobody has read anything since the evening of the 16th.
  const old = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-12-01', '2026-12-15', 'p1', '10'), charge('2026-12-16', 'p1', '7.5')] } }, { now: '2026-12-16T18:00:00Z' });
  matchProjects(old);
  createBudget(old, { scope: 'all', amount: '400', currency: 'USD' });
  old.at(at.now);
  assert.deepEqual(rates(only(old)), ['157.5', '310', '0', '225', '10', '16.666666667', 2]);
  // A plan of $60 that is due on the 28th is no use per day, whether a provider charges it or somebody typed it in.
  const plan = charge('2026-11-28', 'p1', '60', { kind: 'fee', item: 'Plan' });
  assert.deepEqual(rates(await budgetOf({ entries: [plan, ...lines, today] })), ['175', '370', '60', '165', '10', '12.222222222', 0]);
  assert.deepEqual(rates(await budgetOf({ entries: [...lines, today] }, { expense: { name: 'Plan', amount: '60', currency: 'USD', period: 'month', startsOn: '2026-11-28' } })), ['175', '370', '60', '165', '10', '12.222222222', 0]);
  // What credits pay for is taken off everywhere: $20 of what was spent, and nothing of what comes.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...lines, today] } }, at);
  matchProjects(app);
  createCredit(app, { scope: 'provider', target: 'orbit', name: 'Gift', amount: '20', unit: 'USD', period: 'month' });
  createBudget(app, { scope: 'all', amount: '400', currency: 'USD' });
  assert.deepEqual(rates(only(app)), ['155', '290', '0', '245', '10', '18.148148148', 0]);
});

test('before the first account was read, nobody knows whether a budget was kept', async () => {
  const app = testApp({ now: '2026-11-10T12:00:00Z' });
  createExpense(app, { name: 'Server', amount: '10', currency: 'USD', period: 'month', startsOn: '2026-11-05' });
  createBudget(app, { scope: 'all', amount: '100', currency: 'USD' });
  const only = () => listBudgets(app)[0];
  assert.equal(only().unread, 0, 'fixed costs are always known');
  // A wallet is connected on December 4 and says nothing about the time before. That day is known in part.
  app.answers.w = dollars('50');
  await connect(app.at('2026-12-04T12:00:00Z'), { provider: 'wallet', values: { key: 'w' } });
  assert.equal(only().unread, 4, 'connected, and not read yet');
  await runSync(app);
  app.answers.w = dollars('48');
  await runSync(app.at('2026-12-10T12:00:00Z'));
  const page = plainly(budgetPage(app, only().uid));
  assert.deepEqual([page.budget.spent, page.budget.unread, page.points.filter((p) => p.early).map((p) => p.day), page.points.filter((p) => p.gap).map((p) => p.day)], ['12', 4, ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], []], 'the day reading began is no failure');
  assert.deepEqual(page.earlier.map((p) => [p.window.name, p.spent, p.unread, p.state]), [['November 2026', '10', 30, 'unsure']]);
  // One that comes later is new for all CostWire knows, and says nothing about the time before it.
  app.answers.v = dollars('20');
  await connect(app, { provider: 'wallet', values: { key: 'v' }, name: 'Second' });
  await runSync(app);
  assert.equal(only().unread, 5, 'December 10 is its first day');
  // The one that took over from another has nothing before that to be known.
  createBudget(app, { scope: 'account', target: app.store.get("SELECT uid FROM accounts WHERE name = 'Second'").uid, amount: '5', currency: 'USD' });
  const second = () => listBudgets(app).find((b) => b.name === 'Second').unread;
  assert.equal(second(), 10);
  app.store.write(() => app.store.run("UPDATE accounts SET replaces = (SELECT id FROM accounts WHERE name = 'Wallet') WHERE name = 'Second'"));
  assert.equal(second(), 1);
});

test('a budget is held against the periods it was there for', async () => {
  const app = await app2();
  const make = (moment, name, more = {}) => createBudget(app.at(moment), { scope: 'all', name, amount: '24', currency: 'USD', ...more }).budget;
  const old = make('2026-10-31T12:00:00Z', 'Old');
  make('2026-11-01T12:00:00Z', 'Later');
  make('2026-11-01T12:00:00Z', 'Weekly', { period: 'week', amount: '14' });
  updateBudget(app.at('2026-12-01T12:00:00Z'), old, { archived: true });
  app.at('2026-12-10T12:00:00Z');
  const seen = (range) => plainly(budgetPeriods(app, range)).map((p) => [p.name, p.window.from, p.state, p.spent, p.archived]);
  // October 31 is a day of October, and December 1 one of December.
  assert.deepEqual(seen({ from: '2026-09-01', to: '2026-12-31' }).filter(([name]) => name !== 'Weekly'), [
    ['Old', '2026-10-01', 'unsure', '0', true], ['Old', '2026-11-01', 'kept', '0', true], ['Old', '2026-12-01', 'over', '25', true],
    ['Later', '2026-11-01', 'kept', '0', false], ['Later', '2026-12-01', 'over', '25', false],
  ]);
  updateBudget(app.at('2026-11-30T12:00:00Z'), old, { archived: true });
  app.at('2026-12-10T12:00:00Z');
  assert.deepEqual(seen({ from: '2026-11-01', to: '2026-12-31' }).filter(([name]) => name === 'Old').map(([, from]) => from), ['2026-11-01'], 'archived on the last day of November');
  // Weeks: the first one of December had 6 × $2 + $6. This one has 2 + 2 + 2 + 1 so far, and exactly 14 in the end.
  assert.deepEqual(seen({ from: '2026-12-01', to: '2026-12-31' }).filter(([name]) => name === 'Weekly').map(([, from, state, spent]) => [from, state, spent]), [['2026-11-30', 'over', '18'], ['2026-12-07', 'running', '7']]);
  // On its last day a period still runs, and one day later it is over.
  const week = (moment) => plainly(budgetPeriods(app.at(moment), { from: '2026-12-07', to: '2026-12-13' })).filter((p) => p.name === 'Weekly').map((p) => [p.state === 'running' || p.state === 'projected' || p.forecast !== null, p.window.to]);
  assert.deepEqual([week('2026-12-13T12:00:00Z'), week('2026-12-14T12:00:00Z')], [[[true, '2026-12-13']], [[false, '2026-12-13']]]);
});

test('a budget shows the twelve periods before the one that runs', async () => {
  const app = await app2();
  const { budget } = createBudget(app.at('2025-01-15T12:00:00Z'), { scope: 'all', amount: '50', currency: 'USD' });
  const { earlier, points } = budgetPage(app.at('2026-12-10T12:00:00Z'), budget);
  assert.deepEqual([earlier.length, earlier[0].window.name, earlier.at(-1).window.name], [12, 'November 2026', 'December 2025']);
  assert.deepEqual([points.some((p) => p.early), points[9].future, points[10].future], [false, false, true], 'today is not ahead');
});

test('another currency is never counted, and a merged project pauses its budget', async () => {
  const app = await app2();
  createBudget(app, { scope: 'all', amount: '100', currency: 'EUR' });
  assert.deepEqual([only(app).spent, only(app).state], ['0', 'ok']);
  deleteBudget(app, only(app).uid);
  createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '5', currency: 'USD' });
  mergeProjects(app, { from: [uidOf(app, 'Harbor')], into: uidOf(app, 'Lantern') });
  assert.deepEqual([only(app).state, only(app).note], ['waiting', 'Merged into Lantern']);
});

test('a budget needs an amount, a currency and something to watch', async () => {
  const app = await app2();
  const bad = (input, field) => assert.throws(() => createBudget(app, { scope: 'all', amount: '10', currency: 'USD', ...input }), (err) => err.name === 'UserError' && err.field === field, field);
  bad({ amount: '0' }, 'amount');
  bad({ amount: 'ten' }, 'amount');
  bad({ currency: 'dollars' }, 'currency');
  bad({ scope: 'project', target: 'prj_x' }, 'target');
  bad({ scope: 'provider', target: 'nowhere' }, 'target');
  bad({ currency: undefined }, 'currency');
  bad({ period: 'once' }, 'period');
  for (const warnAt of [[0], [101], [50.5], ['soon'], [50, 0], [1, 2, 3, 4, 5, 6, 7]]) bad({ warnAt }, 'warnAt');
  assert.deepEqual(listBudgets(app), []);
  createBudget(app, { scope: 'all', amount: '10', currency: 'USD', warnAt: [1, 2, 3, 4, 5, 100], name: 'x'.repeat(130) });
  assert.deepEqual([only(app).warnAt, only(app).name.length], [[1, 2, 3, 4, 5, 100], 120]);
});

test('amounts in the billions survive a round trip', async () => {
  const app = await app2();
  const { budget } = createBudget(app, { scope: 'all', amount: '5000000000.01', currency: 'IDR' });
  updateBudget(app, budget, { name: 'Large' });
  assert.deepEqual([only(app).name, only(app).amount], ['Large', '5000000000.01']);
  assert.throws(() => createBudget(app, { scope: 'all', amount: '99999999999', currency: 'IDR' }), { field: 'amount' });
});
