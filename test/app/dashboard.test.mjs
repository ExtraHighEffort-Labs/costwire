// A tiny independent ledger for the workspace and its charts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from '../helpers/app.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { createProject } from '../../src/app/projects.mjs';
import { dashboard } from '../../src/app/dashboard.mjs';
import { plan, changePlan } from '../../src/app/planning.mjs';

test('overview, project drill-down and daily series use the same after-fee amounts', (t) => {
  const app = testApp();
  t.after(() => app.close());
  const { project } = createProject(app, { name: 'North', color: 'teal', icon: 'box' });
  createExpense(app, { name: 'Hosting', currency: 'USD', amount: '30.000000001', startsOn: '2026-12-02', shares: [{ project }] });
  createExpense(app, { name: 'Elsewhere', currency: 'USD', amount: '50', startsOn: '2026-12-04' });
  createExpense(app, { name: 'Euros', currency: 'EUR', amount: '87', startsOn: '2026-12-04' });
  for (const [type, amount] of [['income', '110'], ['refund', '10'], ['fee', '5']]) {
    createRevenue(app, { name: 'Desk', currency: 'USD', type, amount, day: '2026-12-03', project });
  }
  const all = dashboard(app, { unit: 'USD' });
  const one = dashboard(app, { project, unit: 'USD' });
  assert.equal(all.summary.left, 14_999_999_999n);
  assert.deepEqual(all.flow.outgoing.map((r) => r.value), [14_999_999_999n, 80_000_000_001n, 5_000_000_000n]);
  assert.equal(all.flow.total, 100_000_000_000n);
  assert.equal(one.summary.left, 64_999_999_999n);
  assert.equal(one.summary.margin, '65.00');
  assert.equal(one.points[0].running.cost, null);
  assert.equal(one.points[1].running.cost, 30_000_000_001n);
  assert.equal(one.points[2].running.sales, 100_000_000_000n);
  assert.equal(one.points.at(-1).running.left, one.summary.left);
  assert.equal(all.ranking.find((r) => r.key === project).left, one.summary.left);
  assert.equal(all.ranking.find((r) => r.key === 'none').sales, null);
  assert.equal(dashboard(app, { unit: 'EUR' }).summary.left, null);
  assert.equal(dashboard(app, { month: '2026-11' }).summary.cost, null);
});

test('a firm without connected sales gets costs, never a fabricated loss', (t) => {
  const app = testApp();
  t.after(() => app.close());
  createExpense(app, { name: 'GPU', currency: 'USD', amount: '32' });
  const r = dashboard(app);
  assert.equal(r.summary.cost, 32_000_000_000n);
  assert.equal(r.summary.sales, null);
  assert.equal(r.summary.margin, null);
  assert.equal(r.summary.left, null);
  assert.equal(r.flow, null);
  assert.equal(r.services[0].amount, 32_000_000_000n);
});

test('a shortfall is a separate inflow in the diagram and cannot inflate sales', (t) => {
  const app = testApp();
  t.after(() => app.close());
  createExpense(app, { name: 'Compute', currency: 'USD', amount: '78' });
  createRevenue(app, { name: 'Trial', currency: 'USD', amount: '50' });
  const { flow, summary } = dashboard(app);
  assert.equal(summary.left, -28_000_000_000n);
  assert.equal(flow.total, 78_000_000_000n);
  assert.equal(flow.incoming.at(-1).name, 'Shortfall');
  assert.equal(flow.incoming.at(-1).value, 28_000_000_000n);
  assert.equal(summary.sales, 50_000_000_000n);
});

test('the project picker keeps estimates for a shared bill out of the individual project', (t) => {
  const app = testApp();
  t.after(() => app.close());
  const make = (name) => createProject(app, { name, color: 'teal', icon: 'box' }).project;
  const one = make('One');
  const two = make('Two');
  for (const group of [[one], [one,two]]) {
    const { expense } = createExpense(app, { name: group.length === 1 ? 'Mail' : 'Shared', amount: '20', currency: 'USD', period: 'month', shares: group.map((project) => ({ project })) });
    changePlan(app, { kind: 'review', expense, reason: 'annual', quote: '180', evidence: 'Written offer' });
  }
  assert.equal(plan(app).ideas.length, 2);
  assert.equal(dashboard(app, { project: one }).opportunity.monthly, 5_000_000_000n);
  assert.equal(plan(app, { project: one }).ideas.length, 1);
  assert.equal(dashboard(app, { project: two }).opportunity, null);
  assert.equal(plan(app, { project: two }).ideas.length, 0);
  assert.equal(dashboard(app, { project: two }).summary.cost, 10_000_000_000n);
});
