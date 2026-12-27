// All amounts below are independent, invented examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, previewPrice } from '../../src/engine/simulation.mjs';
import { customers, parseUsage } from '../../src/app/customers.mjs';
import { plan, changePlan } from '../../src/app/planning.mjs';
import { createExpense, updateExpense } from '../../src/app/expenses.mjs';
import { testApp } from '../helpers/app.mjs';
import { folder } from '../helpers/cli.mjs';
import { MIGRATIONS } from '../../src/store/schema.mjs';
import { plainly, withOrbit, charge } from '../helpers/scenes.mjs';

test('the provider says a stopped machine still costs two cents per hour', async () => {
  const app = await withOrbit({ a: { name: 'Cloud', entries: [charge('2026-12-02', null, '1')],
    resources: [{ id: '1', state: 'stopped', perHour: '0.02', unit: 'USD', name: 'GPU', kind: 'machine' }] } });
  assert.equal(plan(app).ideas.find((r) => r.reason === 'idle')?.annual, 175_200_000_000n);
  app.close();
});

test('a recorded rate requires a quantity and keeps measures apart', async () => {
  const app = await withOrbit({ a: { name: 'Cloud', entries: [
    charge('2026-12-02', null, '1.5', { quantity: '3000', measure: 'tokens' }),
    charge('2026-12-03', null, '1', { item: 'Other' }),
  ] } });
  assert.deepEqual(plainly(plan(app).baseline.rates), [{ provider: 'orbit', model: 'model-x', measure: 'tokens', rate: '0.0005' }]);
  app.close();
});

test('observed token rates estimate a comparable alternative without mixing images', async () => {
  const app = await withOrbit({ a: { name: 'Cloud', entries: [
    charge('2026-11-03', null, '20', { item: 'Large', quantity: '1000', measure: 'tokens' }),
    charge('2026-11-03', null, '4', { item: 'Small', quantity: '500', measure: 'tokens' }),
    charge('2026-11-03', null, '1', { item: 'Photo', quantity: '2000', measure: 'images' }),
  ] } });
  const idea = plan(app).ideas.find((r) => r.reason === 'model');
  assert.equal(idea?.monthly, 12_000_000_000n);
  assert.match(idea.evidence, /Small/);
  changePlan(app, { kind: 'action', state: 'implemented', id: idea.id });
  assert.equal(plan(app).actions[0].observed, null);
  changePlan(app, { kind: 'verify', id: idea.id, actual: '21.05', note: 'Next invoice on comparable usage' });
  assert.equal(plan(app).actions[0].observed, -1_050_000_000n);
  assert.equal(plan(app).actions[0].source, 'Manually confirmed');
  app.close();
});

test('a loss at zero usage is different from unmetered usage', () => {
  assert.equal(simulate({ ...base, hosting: '900' }).limits.usageState, 'loss');
  assert.equal(simulate({ ...base, rate: '0' }).limits.usageState, 'unmetered');
  assert.equal(simulate({ ...base, rate: '0', limit: 100, upgrade: '900' }).limits.free, 90);
});

test('two capacity jumps can each delay the first profitable subscriber', () => {
  const data = simulate({ ...base, limit: 7, upgrade: '10', steps: [{ limit: 9, upgrade: '10' }] });
  assert.equal(data.months[0].profit, 20_000_000_000n);
  assert.equal(data.limits.customers, 7); // 6 * 6.50 < 45, 7 * 6.50 > 45
  assert.equal(data.months[0].upgrades, 2);
  assert.throws(() => simulate({ ...base, steps: [{ limit: 100, upgrade: '7' }] }));
});

const base = {
  currency: 'USD', tiers: [{ name: 'Desk', customers: 10, price: '10', usage: 2 }],
  growth: '0', churn: '0', free: 4, freeUsage: 1, rate: '1', provider: 'Orbit', model: 'Small',
  hosting: '20', overhead: '1', fee: '10', perPayment: '0.5', limit: 100, upgrade: '10', target: '40',
};

test('an older database upgrades, keeps its amounts and reopens read-only with assumptions', async (t) => {
  const dataDir = folder(t, 'financial');
  const old = testApp({ dataDir, migrations: MIGRATIONS.slice(0, -1) });
  createExpense(old, { name: 'Compute', amount: '2.000000001', currency: 'USD' });
  await old.close();
  const app = testApp({ dataDir });
  changePlan(app, { kind: 'scenario', name: 'Existing', input: base });
  await app.close();
  const copy = testApp({ dataDir, readOnly: true });
  try {
    assert.equal(plan(copy).baseline.cost, 2_000_000_001n);
    assert.equal(plan(copy).scenarios.length, 1);
    assert.throws(() => changePlan(copy, { kind: 'scenario', input: base, name: 'No' }), /read-only/);
  } finally { await copy.close(); }
});

test('100 sales less 15 fees, 21 fixed and 24 usage leaves 40', () => {
  const { months, annual, limits } = plainly(simulate(base));
  assert.equal(months[0].profit, '40');
  assert.equal(annual.profit, '480');
  assert.equal(annual.margin, '40.00');
  assert.equal(limits.price, '10');
  assert.equal(limits.customers, 4); // 25 / 6.50
  assert.equal(limits.totalCustomers, 4);
  assert.equal(limits.usage, 6);
  assert.equal(limits.free, 44);
  assert.equal(limits.cac, '48');
  assert.equal(plainly(simulate({ ...base, growth: '20', churn: '10' })).months[1].customers, 11);
  assert.equal(plainly(simulate({ ...base, tiers: [...base.tiers, { name: 'Team', price: '20', customers: 1, usage: 3 }] })).months[0].profit, '54.5');
});

test('previewing a 25 percent price lift preserves the original and recalculates fees', () => {
  const preview = previewPrice(base, 0, 25);
  assert.equal(base.tiers[0].price, '10');
  assert.equal(preview.tiers[0].price, '12.5');
  assert.equal(simulate(preview).annual.profit, 750_000_000_000n);
  assert.equal(simulate(base).annual.profit, 480_000_000_000n);
  assert.throws(() => previewPrice(base, 2, 10));
  assert.throws(() => previewPrice(base, 0, -101));
});

test('break-even before a hosting jump is not lost, missing amounts fail', () => {
  assert.equal(simulate({ ...base, limit: 8, upgrade: '900' }).limits.customers, 4);
  assert.equal(simulate({ ...base, limit: 7, upgrade: '900' }).limits.customers, 143);
  assert.equal(simulate({ ...base, fee: '100' }).limits.customers, null);
  assert.equal(simulate({ ...base, rate: '0', upgrade: '0' }).limits.usage, null);
  for (const rate of ['', null, '-1', 'no', undefined]) assert.throws(() => simulate({ ...base, rate }));
});

test('120 costs split 1 to 3. Free carries 30. Paid earns 110 and pays back 40 in two months', () => {
  const rows = parseUsage('customer,tier,units,revenue,cac,weight\nA,Free,1,0,,1\nB,Team,3,110,40,3');
  const data = plainly(customers(rows, 120_000_000_000n));
  assert.equal(data.freeCost, '30');
  assert.equal(data.perPaying, '120');
  assert.equal(data.perActive, '60');
  assert.equal(data.perUnit, '30');
  assert.equal(data.people[1].profit, '20');
  assert.equal(data.people[1].payback, '2');
  assert.equal(customers(rows, null).people[1].profit, null);
  assert.throws(() => parseUsage('customer,tier,units,revenue,cac,weight\nB,Team,3,,5,1'));
});

test('local scenarios and evidence persist without altering the books', () => {
  const app = testApp();
  const { expense: uid } = createExpense(app, { name: 'Render seat', currency: 'USD', amount: '20', period: 'month' });
  changePlan(app, { kind: 'scenario', name: 'Launch', input: base });
  assert.equal(plan(app).scenarios[0].name, 'Launch');
  changePlan(app, { kind: 'review', expense: uid, reason: 'annual', quote: '180', evidence: 'Written offer' });
  const idea = plan(app).ideas[0];
  assert.equal(idea.monthly, 5_000_000_000n);
  assert.equal(idea.annual, 60_000_000_000n);
  changePlan(app, { kind: 'action', id: idea.id, state: 'implemented' });
  assert.equal(plan(app).actions[0].observed, null);
  app.at('2027-01-01T12:00:00Z');
  updateExpense(app, uid, { amount: '15', from: '2027-01-01' });
  assert.equal(plan(app).actions[0].observed, 5_000_000_000n);
  app.close();
});

test('a one-billionth remainder, zero denominators and unknown costs stay distinct', () => {
  const text = 'customer,tier,units,revenue,cac,weight\na,T,0,0,,1\nb,T,0,0,,1';
  const data = customers(parseUsage(text), 1n);
  assert.deepEqual(data.people.map((r) => r.cost), [1n, 0n]);
  assert.equal(data.perPaying, null);
  assert.equal(data.perUnit, null);
  assert.equal(data.margin, null);
  const app = testApp();
  const input = { kind: 'usage', text, month: '2026-12', currency: 'USD', basis: 'ledger', measure: 'request' };
  assert.throws(() => changePlan(app, input), /recorded cost/);
  changePlan(app, { ...input, basis: 'manual', cost: '0' });
  assert.equal(plan(app).history[0].cost, 0n);
  assert.equal(plan(app).baseline.cost, null);
  assert.throws(() => changePlan(app, { ...input, basis: 'manual', cost: '20' }), /previous/);
  app.close();
});

test('a 30-day snooze expires, a dismissal stays, reopening restores both estimates', () => {
  const app = testApp();
  for (let i = 0; i < 2; i++) createExpense(app, { name: 'Box', currency: 'USD', amount: '12', period: 'month' });
  const { id } = plan(app).ideas[0];
  const act = (state) => changePlan(app, { kind: 'action', state, id });
  act('snoozed');
  assert.equal(plan(app).ideas.length, 0);
  app.at('2027-01-09T12:00:00Z');
  assert.equal(plan(app).ideas[0].monthly, 12_000_000_000n);
  act('dismissed');
  app.at('2027-04-09T12:00:00Z');
  assert.equal(plan(app).ideas.length, 0);
  act('reopen');
  assert.equal(plan(app).ideas[0].annual, 144_000_000_000n);
  app.close();
});
