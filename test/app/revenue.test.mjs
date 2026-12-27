import test from 'node:test';
import assert from 'node:assert/strict';
import { contribution, contributionByMonth, contributionOf, createRevenue, deleteRevenue, hasRevenue, listRevenue, updateRevenue } from '../../src/app/revenue.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { assign, matchProjects } from '../../src/app/projects.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { parseAmount } from '../../src/engine/money.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { charge, daily, plainly, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

/** December 10th: Harbor cost $18 in usage, Lantern $6. */
const setup = async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: [...daily('2026-12-01', '2026-12-09', 'p1', '2'), charge('2026-12-02', 'p2', '6')] } });
  matchProjects(app);
  return app;
};

test('costs alone never become a loss while revenue tracking is unavailable', async (t) => {
  const app = await setup();
  t.after(() => app.close());
  const harbor = uidOf(app, 'Harbor');
  for (const [params, cost] of [[{}, '24'], [{ project: harbor }, '18']]) {
    const result = plainly(contribution(app, params));
    assert.equal(result.enabled, false);
    assert.equal(result.units[0].cost, cost);
    for (const u of [...result.units, ...result.projects.flatMap((p) => p.units)]) {
      for (const key of ['income', 'refunds', 'discounts', 'passedOn', 'fees', 'scheduled', 'sales', 'net', 'contribution', 'margin', 'breakEven']) {
        assert.equal(u[key], null, key);
      }
    }
    const { points } = plainly(contributionByMonth(app, params))[0];
    assert.equal(points.at(-1).cost, cost);
    assert.ok(points.every((p) => p.net === null && p.netAhead === null));
  }
  // Known sales of $9 with a $9 refund have a real zero balance.
  const add = (type) => createRevenue(app, { name: type, type, currency: 'USD', amount: '9', project: harbor, day: '2026-12-03' });
  add('income');
  add('refund');
  const known = plainly(contribution(app, { project: harbor })).units[0];
  assert.deepEqual([known.sales, known.net, known.contribution], ['0', '0', '-18']);
});

test('what is left after refunds, discounts, fees and tracked costs', async () => {
  const app = await setup();
  const harbor = uidOf(app, 'Harbor');
  assert.equal(contribution(app).enabled, false);
  createExpense(app, { name: 'Server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-12-01', shares: [{ project: harbor }] });
  const add = (type, amount, more) => createRevenue(app, { name: type, type, amount, currency: 'USD', project: harbor, day: '2026-12-05', ...more });
  add('income', '100');
  add('refund', '10');
  add('discount', '10');
  add('fee', '4');
  const c = plainly(contribution(app, {}));
  const h = c.projects.find((p) => p.project.name === 'Harbor').units[0];
  // Sales 100 − 10 − 10 = 80, less 4 in fees = 76. Costs 18 + 12 = 30. Left: 46, 57.5% of sales.
  assert.deepEqual([h.sales, h.net, h.cost, h.contribution, h.margin], ['80', '76', '30', '46', 0.575]);
  // Costs by the end of the month: 30 + 21.5 × 2 = 73... today has no charge yet, so half of it is still to come.
  assert.equal(h.forecastCost, '73');
  // Fees take 5%, so 73 ÷ 0.95 in sales covers them; 80 are already in.
  assert.deepEqual(h.breakEven, { sales: '76.842105263', left: '0', feeRate: 0.05 });
  assert.deepEqual([c.units[0].cost, c.units[0].contribution], ['36', '40'], 'the total includes what Lantern cost');
  assert.deepEqual(c.projects.map((p) => [p.project.name, p.hasRevenue]), [['Harbor', true], ['Lantern', false]]);
  // Sales tax, or the share of your sellers, was never yours: 80 − 15 = 65 in sales.
  add('passed_on', '15');
  const less = plainly(contribution(app, {})).projects.find((p) => p.project.name === 'Harbor').units[0];
  assert.deepEqual([less.passedOn, less.sales, less.net, less.contribution], ['15', '65', '61', '31']);
});

test('repeating revenue counts when it is due, and what is still to come is separate', async () => {
  const app = await setup();
  const { revenue } = createRevenue(app, { name: 'Plan', amount: '50', currency: 'USD', period: 'month', day: '2026-10-20' });
  assert.deepEqual(plainly(contribution(app, {})).units[0].scheduled, '50');
  assert.equal(plainly(contribution(app, { month: '2026-11' })).units[0].income, '50');
  // The new amount is paid on the 20th as well, not on the day it was agreed on.
  updateRevenue(app, revenue, { amount: '70', from: '2026-12-01' });
  assert.deepEqual(plainly(listRevenue(app)).map((r) => [r.amount, r.day, r.state, r.next]), [['70', '2026-12-20', 'upcoming', { day: '2026-12-20', amount: '70' }], ['50', '2026-10-20', 'ended', null]]);
  const december = plainly(contribution(app, {})).units[0];
  assert.deepEqual([december.income, december.scheduled], ['0', '70']);
  assert.equal(plainly(contribution(app, { month: '2026-11' })).units[0].income, '50');
  for (const r of listRevenue(app)) deleteRevenue(app, r.uid);
  assert.equal(hasRevenue(app.store), false);
});

test('a new amount keeps the days the payments come on', async () => {
  const app = await setup();
  const came = (from, to = from) => plainly(contribution(app, { from, to })).units.find((u) => u.unit === 'USD')?.income ?? '0';
  const only = () => plainly(listRevenue(app)).map((r) => [r.amount, r.day, r.endsOn, r.next?.day ?? null]);
  const clear = () => { for (const r of listRevenue(app)) deleteRevenue(app, r.uid); };
  const add = (more) => createRevenue(app, { name: 'Plan', amount: '50', currency: 'USD', period: 'month', ...more }).revenue;

  // Agreed on the 20th of November and paid on the 15th: November has the old amount once and nothing else.
  updateRevenue(app, add({ day: '2026-09-15' }), { amount: '80', from: '2026-11-20' });
  assert.deepEqual(only(), [['80', '2026-12-15', null, '2026-12-15'], ['50', '2026-09-15', '2026-11-19', null]]);
  assert.deepEqual([came('2026-09-01', '2026-10-31'), came('2026-11-01', '2026-11-30')], ['100', '50']);
  // On the very day of a payment it is that payment already.
  clear();
  updateRevenue(app, add({ day: '2026-09-15' }), { amount: '80', from: '2026-11-15' });
  assert.deepEqual([came('2026-11-14'), came('2026-11-15'), came('2026-10-15')], ['0', '80', '50']);

  // The last day of every month stays the last day, also after a short one, and through a second change.
  clear();
  const { revenue: second } = updateRevenue(app, add({ day: '2026-08-31' }), { amount: '60', from: '2026-09-10' });
  assert.deepEqual([came('2026-08-31'), came('2026-09-30'), came('2026-10-31'), came('2026-10-30'), came('2026-11-30')], ['50', '60', '60', '0', '60']);
  updateRevenue(app, second, { name: 'Plan', amount: '60', currency: 'USD', period: 'month', every: 1, day: '2026-09-30', note: 'as the page sends it' });
  assert.equal(only()[0][3], '2026-12-31', 'an entry that is saved again keeps its rhythm');
  const { revenue: third } = updateRevenue(app, second, { amount: '65', from: '2026-11-02' });
  assert.deepEqual([came('2026-10-31'), came('2026-11-30'), only()[0][3]], ['60', '65', '2026-12-31']);
  // Another first day is another rhythm.
  updateRevenue(app, third, { day: '2026-11-05' });
  assert.deepEqual([came('2026-11-05'), came('2026-11-30'), came('2026-12-05'), only()[0][3]], ['65', '0', '65', '2027-01-05']);

  // Every second week: October 5 and 19, November 2, 16 and 30.
  clear();
  updateRevenue(app, add({ period: 'week', every: 2, day: '2026-10-05' }), { amount: '90', from: '2026-11-17' });
  assert.deepEqual([came('2026-11-16'), came('2026-11-17', '2026-11-29'), came('2026-11-30'), only()[0][3]], ['50', '0', '90', '2026-12-14']);

  // Paid by the year from a day on: that day is the first one.
  clear();
  const { revenue: yearly } = updateRevenue(app, add({ day: '2026-08-31' }), { amount: '500', period: 'year', from: '2026-11-10' });
  assert.deepEqual(only(), [['500', '2026-11-10', null, '2027-11-10'], ['50', '2026-08-31', '2026-11-09', null]]);
  assert.deepEqual([came('2026-11-10'), came('2026-11-30')], ['500', '0']);
  // The last day of the month until somebody says otherwise: then it is counted from the first day of the entry.
  clear();
  const { revenue: turned } = updateRevenue(app, add({ day: '2026-08-31' }), { amount: '60', from: '2026-09-10' });
  updateRevenue(app, turned, { period: 'quarter' });
  assert.deepEqual([came('2026-09-30'), only()[0][3]], ['60', '2026-12-30']);
  assert.ok(yearly);
});

test('an entry that has ended is not made longer by a change', async () => {
  const app = await setup();
  const { revenue } = createRevenue(app, { name: 'Plan', amount: '50', currency: 'USD', period: 'month', day: '2026-08-20', endsOn: '2026-10-31' });
  const only = () => plainly(listRevenue(app)).map((r) => [r.amount, r.day, r.endsOn]);
  const none = { name: 'UserError', field: 'from', message: 'Nothing is due any more from that day on.' };
  assert.throws(() => updateRevenue(app, revenue, { amount: '70', from: '2026-12-01' }), none);
  assert.throws(() => updateRevenue(app, revenue, { amount: '70', from: '2026-10-21' }), none, 'the last payment was on the 20th');
  assert.throws(() => updateRevenue(app, revenue, { amount: '70', from: '2026-08-20' }), { field: 'from', message: 'Choose a day after it started.' });
  assert.throws(() => updateRevenue(app, createRevenue(app, { name: 'Sale', amount: '9', currency: 'EUR', day: '2026-08-01' }).revenue, { amount: '8', from: '2026-09-01' }), { field: 'from', message: 'Only repeating revenue can change from a day on.' });
  assert.deepEqual(only(), [['50', '2026-08-20', '2026-10-31'], ['9', '2026-08-01', null]]);
  // Taken up again in December, for another amount: November stays without a payment.
  updateRevenue(app, revenue, { amount: '70', from: '2026-12-01', endsOn: null });
  assert.deepEqual(only().slice(0, 2), [['70', '2026-12-20', null], ['50', '2026-08-20', '2026-10-31']]);
  assert.deepEqual(plainly(contribution(app, { month: '2026-11' })).units, []);
});

test('month by month: what came in, what it cost, and what the running month still expects', async () => {
  const app = await setup();
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Plan', amount: '50', currency: 'USD', period: 'month', day: '2026-10-20', project: harbor });
  createRevenue(app, { name: 'Fee', type: 'fee', amount: '3', currency: 'USD', day: '2026-11-21', project: harbor });
  createRevenue(app, { name: 'Sale', amount: '9', currency: 'EUR', day: '2026-12-01' });
  const months = plainly(contributionByMonth(app, { month: '2026-11' }));
  assert.deepEqual(months.map((m) => [m.unit, m.points.length]), [['USD', 12], ['EUR', 12]]);
  const [oct, nov, dec] = months[0].points.slice(-3);
  assert.deepEqual([oct.day, oct.net, nov.net, dec.net, dec.netAhead], ['2026-10-01', '50', '47', '0', '50']);
  // The same numbers as the page of that month, whichever month is open.
  const now = plainly(contribution(app, {})).units.find((u) => u.unit === 'USD');
  assert.deepEqual([dec.cost, dec.net], [now.cost, now.net]);
  assert.equal(Number(dec.cost) + Number(dec.costAhead), Number(now.forecastCost));
  const one = plainly(contributionByMonth(app, { project: uidOf(app, 'Lantern') }));
  assert.deepEqual(one.map((m) => [m.unit, m.points.at(-1).cost, m.points.at(-1).net]), [['USD', '6', '0']]);
});

test('no sales: no margin and no break-even made up', async () => {
  const app = await setup();
  createRevenue(app, { name: 'Refund', type: 'refund', amount: '5', currency: 'USD', day: '2026-12-05' });
  const [u] = plainly(contribution(app, {})).units;
  assert.deepEqual([u.sales, u.contribution, u.margin], ['-5', '-29', null]);
});

test('money in another currency is not set against costs in dollars', async () => {
  const app = await setup();
  createRevenue(app, { name: 'Sale', amount: '90', currency: 'EUR', day: '2026-12-05' });
  const units = plainly(contribution(app, {})).units;
  assert.deepEqual(units.map((u) => [u.unit, u.sales, u.cost, u.contribution]), [['EUR', '90', '0', '90'], ['USD', '0', '24', '-24']]);
});

test('a change to an entry is that change and nothing else', async () => {
  const app = await setup();
  const [harbor, lantern] = [uidOf(app, 'Harbor'), uidOf(app, 'Lantern')];
  const other = createRevenue(app, { name: 'Sale', type: 'refund', amount: '9', currency: 'EUR', day: '2026-12-01', project: lantern, note: 'Other', endsOn: '2027-01-01' }).revenue;
  const { revenue } = createRevenue(app, { name: 'Retainer', amount: '50', currency: 'USD', period: 'month', every: 2, day: '2026-10-20', endsOn: '2027-10-20', note: 'Signed', project: harbor });
  const fields = (uid) => { const r = plainly(listRevenue(app)).find((x) => x.uid === uid); return { name: r.name, type: r.type, unit: r.unit, amount: r.amount, period: r.period, every: r.every, cadence: r.cadence, day: r.day, endsOn: r.endsOn, note: r.note, project: r.project?.name ?? null }; };
  let now = fields(revenue);
  assert.deepEqual(now, { name: 'Retainer', type: 'income', unit: 'USD', amount: '50', period: 'month', every: 2, cadence: 'Every 2 months', day: '2026-10-20', endsOn: '2027-10-20', note: 'Signed', project: 'Harbor' });
  assert.deepEqual(fields(other), { name: 'Sale', type: 'refund', unit: 'EUR', amount: '9', period: null, every: null, cadence: 'Once', day: '2026-12-01', endsOn: null, note: 'Other', project: 'Lantern' }, 'what comes once has no end');
  for (const [change, result] of [
    [{ name: 'Plan' }, { name: 'Plan' }],
    [{ type: 'fee' }, { type: 'fee' }],
    [{ currency: 'eur' }, { unit: 'EUR' }],
    [{ amount: '55' }, { amount: '55' }],
    [{ every: 1 }, { every: 1, cadence: 'Every month' }],
    [{ period: 'quarter' }, { period: 'quarter', cadence: 'Every quarter' }],
    [{ day: '2026-10-01' }, { day: '2026-10-01' }],
    [{ endsOn: null }, { endsOn: null }],
    [{ endsOn: '2026-10-01' }, { endsOn: '2026-10-01' }],
    [{ endsOn: '2027-01-31' }, { endsOn: '2027-01-31' }],
    [{ note: '' }, { note: '' }],
    [{ project: 'none' }, { project: null }],
    [{ project: lantern }, { project: 'Lantern' }],
    [{ project: null }, { project: null }],
    [{ period: null }, { period: null, every: null, cadence: 'Once', endsOn: null }],
  ]) {
    updateRevenue(app, revenue, change);
    now = { ...now, ...result };
    assert.deepEqual(fields(revenue), now, JSON.stringify(change));
  }
  assert.deepEqual([fields(other).amount, fields(other).name], ['9', 'Sale']);
  const bad = (input, expected) => assert.throws(() => createRevenue(app, { name: 'x', amount: '1', currency: 'USD', ...input }), expected, JSON.stringify(input));
  bad({ name: '' }, { field: 'name' });
  bad({ type: 'gift' }, { field: 'type' });
  bad({ amount: '-1' }, { field: 'amount' });
  bad({ period: 'month', day: '2026-12-02', endsOn: '2026-12-01' }, { field: 'endsOn', message: 'It ends before it starts.' });
  bad({ project: 'prj_none' }, { message: /This project/ });
  assert.throws(() => updateRevenue(app, 'rev_none', {}), { message: /This entry/ });

  // From a day on something else than the amount changes: the amount stays its own.
  const plan = createRevenue(app, { name: 'Plan', amount: '70', currency: 'USD', period: 'month', day: '2026-10-20', project: harbor }).revenue;
  updateRevenue(app, plan, { project: lantern, from: '2026-12-01' });
  assert.deepEqual(plainly(listRevenue(app)).filter((r) => r.name === 'Plan' && r.unit === 'USD').map((r) => [r.day, r.amount, r.project.name]), [['2026-12-20', '70', 'Lantern'], ['2026-10-20', '70', 'Harbor']]);
  assert.deepEqual(listRevenue(app).map((r) => r.day), ['2026-12-20', '2026-12-01', '2026-10-20', '2026-10-01'], 'newest first');
});

test('what is due today came in, what is due tomorrow is still to come', async () => {
  const app = await setup();
  for (const [name, day, type] of [['Today', '2026-11-10', 'income'], ['Tomorrow', '2026-11-11', 'income'], ['Its fee', '2026-11-11', 'fee']]) createRevenue(app, { name, type, amount: type === 'fee' ? '2' : '30', currency: 'USD', period: 'month', day });
  const [u] = plainly(contribution(app, {})).units;
  assert.deepEqual([u.income, u.fees, u.scheduled], ['30', '0', '28']);
});

test('income a provider reports goes to the projects its sources belong to', async () => {
  const app = await setup();
  const [harbor, lantern] = [uidOf(app, 'Harbor'), uidOf(app, 'Lantern')];
  const came = (id, type, amount, day = '2026-12-03') => ({ day, type, unit: 'USD', amount, source: id && { kind: 'project', id } });
  app.answers.a.sources = [project('p1', 'Harbor'), project('p2', 'Lantern'), project('p3', 'Shop')];
  app.answers.a.revenue = [came('p1', 'income', '100'), came('p1', 'fee', '3'), came('p2', 'income', '10'), came('p3', 'income', '8'), came('p3', 'refund', '2', '2026-12-10')];
  await runSync(app);
  // The second one is shared, the third goes where its account goes.
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: harbor, share: '25' }, { project: lantern, share: '75' }] });
  const of = () => plainly(contribution(app, {})).projects.map((p) => [p.project.name, p.units[0].income, p.units[0].fees, p.units[0].refunds, p.hasRevenue]);
  assert.deepEqual(of(), [['Harbor', '102.5', '3', '0', true], ['Unassigned', '8', '0', '2', true], ['Lantern', '7.5', '0', '0', true]]);
  assign(app, { items: [`account:${app.uids.a}`], to: [{ project: lantern }] });
  assert.deepEqual(of(), [['Harbor', '102.5', '3', '0', true], ['Lantern', '15.5', '0', '2', true]]);
  assert.deepEqual([plainly(contribution(app, {})).units[0].income, plainly(contribution(app, {})).units[0].scheduled], ['118', '0'], 'none of it is still to come');
  // One project alone: what the other one got is not in it.
  assert.deepEqual(plainly(contribution(app, { project: lantern })).units.map((u) => [u.income, u.refunds]), [['15.5', '2']]);
});

test('revenue in one currency, and what has no rate', async () => {
  const app = await setup();
  const [harbor, lantern] = [uidOf(app, 'Harbor'), uidOf(app, 'Lantern')];
  const rate = (day, value) => app.store.write(() => app.store.insert('fx_rates', { source: 'ecb', base: 'EUR', quote: 'USD', day, rate: value, added_at: '2026-12-10T00:00:00Z' }));
  rate('2026-12-01', '1.25');
  rate('2026-12-10', '2');
  const add = (type, amount, currency, more) => createRevenue(app, { name: type, type, amount, currency, project: harbor, ...more });
  add('income', '100', 'USD', { day: '2026-12-03' }); // €80
  add('income', '10', 'USD', { day: '2026-12-10' }); // today's rate: €5
  add('income', '20', 'USD', { day: '2026-12-20' }); // still to come, at today's rate: €10
  add('income', '7', 'EUR', { day: '2026-12-03' });
  add('income', '50000', 'UZS', { day: '2026-12-03' });
  add('refund', '20000', 'UZS', { day: '2026-12-04' });
  add('income', '900', 'JPY', { day: '2026-12-04', project: lantern });
  // Without a currency to show everything in, each one stays what it is.
  assert.deepEqual(plainly(contribution(app, {})).units.map((u) => [u.unit, u.income]), [['UZS', '50000'], ['JPY', '900'], ['USD', '110'], ['EUR', '7']]);
  updateSettings(app, { view: { currency: 'EUR' } });
  const c = plainly(contribution(app, {}));
  assert.deepEqual(c.units.map((u) => [u.unit, u.income, u.scheduled]), [['EUR', '92', '10']]);
  // The rate of the 1st is good for a week: the $2 Harbor used on the 9th have none.
  assert.deepEqual(c.unconverted, [{ unit: 'JPY', amount: '900', cost: '0', costAhead: '0' }, { unit: 'UZS', amount: '30000', cost: '0', costAhead: '0' }, { unit: 'USD', amount: '0', cost: '2', costAhead: '0' }], 'what was paid back is off');
  assert.deepEqual(plainly(contribution(app, { project: lantern })).unconverted, [{ unit: 'JPY', amount: '900', cost: '0', costAhead: '0' }], 'only what belongs to the question');
});

test('break-even: fees grow with sales, and some costs can never be covered', () => {
  const of = (income, fees, cost, forecast = null, more = {}) => {
    const c = plainly(contributionOf({ income: parseAmount(income), refunds: 0n, discounts: 0n, passedOn: 0n, fees: parseAmount(fees), scheduled: 0n, ...more }, parseAmount(cost), forecast && parseAmount(forecast)));
    return [c.contribution, c.margin, c.breakEven && [c.breakEven.sales, c.breakEven.left, c.breakEven.feeRate]];
  };
  assert.deepEqual(of('10', '1', '18'), ['-9', -0.9, ['20', '10', 0.1]], 'of $20 in sales $18 are left after fees');
  assert.deepEqual(of('10', '1', '18', '27'), ['-9', -0.9, ['30', '20', 0.1]], 'what is expected by the end of the period counts, once there is a forecast');
  assert.deepEqual(of('20', '2', '18'), ['0', 0, ['20', '0', 0.1]]);
  assert.deepEqual(of('0', '0', '18'), ['-18', null, ['18', '18', 0]]);
  assert.deepEqual(of('0', '3', '18'), ['-21', null, ['21', '21', 0]], 'fees without sales say nothing about the next sale, but they were paid');
  assert.deepEqual(of('10', '0', '0'), ['10', 1, ['0', '0', 0]]);
  assert.deepEqual(of('10', '0', '-4'), ['14', 1.4, ['0', '0', 0]], 'more came back than was spent');
  assert.deepEqual(of('10', '10', '5'), ['-5', -0.5, null], 'every sale goes to fees');
  assert.deepEqual(of('10', '12', '5'), ['-7', -0.7, null]);
});

test('the projects that earn come first, and among them what is left', async () => {
  const names = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm'];
  const app = await withOrbit({ a: { name: 'Studio', sources: names.map((n, i) => project(`p${i}`, n)), entries: [charge('2026-12-02', 'p0', '5'), charge('2026-12-02', 'p1', '5'), charge('2026-12-02', 'p3', '4'), charge('2026-12-02', 'p2', '4'), charge('2026-12-02', 'p4', '9'), charge('2026-12-02', 'p4', '700', { unit: 'credits' })] } });
  matchProjects(app);
  for (const [name, amount] of [['Ash', '8'], ['Birch', '12']]) createRevenue(app, { name, amount, currency: 'USD', day: '2026-12-03', project: uidOf(app, name) });
  createExpense(app, { name: 'Later', amount: '3', currency: 'USD', startsOn: '2026-12-28', shares: [{ project: app.store.get("SELECT uid FROM projects WHERE name = 'Elm'").uid }] });
  const c = plainly(contribution(app, {}));
  assert.deepEqual(c.projects.map((p) => [p.project.name, p.units.map((u) => [u.unit, u.contribution])]), [['Birch', [['USD', '7']]], ['Ash', [['USD', '3']]], ['Cedar', [['USD', '-4']]], ['Dogwood', [['USD', '-4']]], ['Elm', [['USD', '-9']]]], 'credits of a provider are not money');
  // What is only going to cost something is there as well, so that the rows add up to what is expected.
  createExpense(app, { name: 'Next', amount: '6', currency: 'USD', startsOn: '2026-12-29' });
  const again = plainly(contribution(app, {}));
  assert.deepEqual([again.projects.length, Number(again.units[0].forecastCost) - Number(c.units[0].forecastCost)], [6, 6]);
  assert.deepEqual(again.projects.filter((p) => p.project.key === 'none').map((p) => p.units.map((u) => [u.unit, u.cost, u.forecastCost, u.contribution])), [[['USD', '0', '6', '0']]]);
  assert.ok(again.projects.every((p) => p.units.length));
});

test('month by month after credits, the largest currency first, and money only', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-11-20', '2026-12-10', 'p1', '2'), charge('2026-12-02', 'p1', '900', { unit: 'credits' }), charge('2026-12-02', 'p1', '40', { unit: 'EUR' })] } });
  matchProjects(app);
  createCredit(app, { scope: 'provider', target: 'orbit', amount: '5', unit: 'USD', startsOn: '2026-12-01' });
  createRevenue(app, { name: 'Sale', amount: '1', currency: 'USD', day: '2026-12-01' });
  createRevenue(app, { name: 'Plan', amount: '3', currency: 'EUR', period: 'month', day: '2026-11-11' });
  createRevenue(app, { name: 'Back', type: 'refund', amount: '1', currency: 'EUR', day: '2026-12-12' });
  const months = plainly(contributionByMonth(app, {}));
  // USD: 22 + 20 − 5 in costs and 1 in sales. EUR: 40 in costs, 3 came in.
  assert.deepEqual(months.map((m) => [m.unit, m.points.at(-2), m.points.at(-1)]), [
    ['EUR', { day: '2026-11-01', to: '2026-11-30', net: '3', cost: '0', netAhead: '0', costAhead: '0', gap: false, early: false }, { day: '2026-12-01', to: '2026-12-31', net: '0', cost: '40', netAhead: '2', costAhead: '0', gap: false, early: false }],
    ['USD', { day: '2026-11-01', to: '2026-11-30', net: '0', cost: '22', netAhead: '0', costAhead: '0', gap: false, early: false }, { day: '2026-12-01', to: '2026-12-31', net: '1', cost: '15', netAhead: '0', costAhead: '43', gap: false, early: false }],
  ]);
});

/** $2 a day in Harbor since November 20th, the first day anybody read. Nobody could read December 4th and 5th. */
const patchy = async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: [...daily('2026-11-20', '2026-12-03', 'p1', '2'), ...daily('2026-12-06', '2026-12-10', 'p1', '2')], covered: [{ from: '2026-11-20', to: '2026-12-03' }, { from: '2026-12-06', to: '2026-12-10' }] } });
  matchProjects(app);
  createRevenue(app, { name: 'Sale', amount: '50', currency: 'USD', day: '2026-12-01', project: uidOf(app, 'Harbor') });
  return app;
};

test('days without a reading are named next to what is left, and mark their month', async () => {
  const app = await patchy();
  const c = plainly(contribution(app, {}));
  assert.deepEqual([c.units[0].cost, c.units[0].contribution], ['16', '34'], 'the eight days that are known');
  assert.deepEqual(c.coverage.map((a) => [a.name, a.gaps.map((g) => [g.state, g.from, g.to])]), [['Studio', [['missing', '2026-12-04', '2026-12-05']]]]);
  const [{ unit, points }] = plainly(contributionByMonth(app, {}));
  assert.deepEqual([unit, points.slice(-3).map((p) => [p.day, p.net, p.cost, p.gap, p.early])], ['USD', [['2026-10-01', '0', '0', false, true], ['2026-11-01', '0', '22', false, true], ['2026-12-01', '50', '16', true, false]]]);
  assert.deepEqual(plainly(contribution(app, { month: '2026-11' })).coverage[0].gaps.map((g) => [g.state, g.from, g.to]), [['untracked', '2026-11-01', '2026-11-19']]);
});

test('costs nobody could read yet are not zero, and what is left is not known', async () => {
  // Noon on December 1st, at a provider that only answers for days that are over.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: daily('2026-11-01', '2026-11-30', 'p1', '2'), covered: [{ from: '2026-10-02', to: '2026-11-30' }] } }, { now: '2026-12-01T12:00:00Z' });
  matchProjects(app);
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Sale', amount: '100', currency: 'USD', day: '2026-12-01', project: harbor });
  createRevenue(app, { name: 'Card', type: 'fee', amount: '5', currency: 'USD', day: '2026-12-01', project: harbor });
  createRevenue(app, { name: 'Tip', amount: '3', currency: 'USD', day: '2026-12-01', project: uidOf(app, 'Lantern') });
  const c = plainly(contribution(app, {}));
  // 31 days at $2 are expected. $5 of every $100 go to fees: 62 × 100 ÷ 95.
  const harborRow = c.projects.find((p) => p.project.key === harbor).units;
  assert.deepEqual(harborRow.map((u) => [u.net, u.cost, u.contribution, u.margin, u.forecastCost, u.breakEven.sales]), [['95', null, null, null, '62', '65.263157895']]);
  assert.deepEqual([c.units[0].net, c.units[0].cost, c.units[0].contribution], ['98', null, null], 'and neither is the total');
  // Lantern never cost anything, so nothing is unknown about it.
  assert.deepEqual(c.projects.find((p) => p.project.name === 'Lantern').units.map((u) => [u.net, u.cost, u.contribution]), [['3', '0', '3']]);
  // A cost that is known makes the total known: it is what was spent so far.
  createExpense(app, { name: 'Domain', amount: '9', currency: 'USD', startsOn: '2026-12-01', shares: [{ project: uidOf(app, 'Lantern') }] });
  assert.deepEqual([plainly(contribution(app, {})).units[0].cost, plainly(contribution(app, { month: '2026-11' })).units[0].cost], ['9', '60']);
});

test('break-even is worked out exactly and rounded once', () => {
  const of = (income, refunds, fees, cost) => plainly(contributionOf({ income: parseAmount(income), refunds: parseAmount(refunds), discounts: 0n, passedOn: 0n, fees: parseAmount(fees), scheduled: 0n }, parseAmount(cost))).breakEven;
  // 500 × 987 ÷ 956.55 = 515.916575192…, which a rate rounded to millionths would miss.
  assert.deepEqual(of('987', '0', '30.45', '500'), { sales: '515.916575192', left: '0', feeRate: 0.030851 });
  // More was paid back than came in. The fees are spent, and the refunds have to be earned again.
  assert.deepEqual(of('20', '120', '13.2', '50'), { sales: '63.2', left: '163.2', feeRate: 0 });
  // Costs that were paid back make up for a part of the refunds, or for all of them.
  assert.deepEqual(of('0', '626.7', '0', '-6'), { sales: '0', left: '620.7', feeRate: 0 });
  assert.deepEqual(of('0', '15', '4', '-36.759057801'), { sales: '0', left: '0', feeRate: 0 }, '17.76 is left without any sale');
  assert.deepEqual(plainly(contributionOf({ income: parseAmount('10'), refunds: 0n, discounts: 0n, passedOn: 0n, fees: 0n, scheduled: 0n }, null)), { income: '10', refunds: '0', discounts: '0', passedOn: '0', fees: '0', scheduled: '0', sales: '10', net: '10', cost: null, forecastCost: null, contribution: null, margin: null, breakEven: null });
});
