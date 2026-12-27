import test from 'node:test';
import assert from 'node:assert/strict';
import { createExpense } from '../../src/app/expenses.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { createProject, mergeProjects } from '../../src/app/projects.mjs';
import { testApp } from '../helpers/app.mjs';
import { session } from '../../src/mcp/session.mjs';

function fixture() {
  const app = testApp();
  const make = (name) => createProject(app, { name, color: 'blue', icon: 'box' }).project;
  const one = make('One');
  const two = make('Excluded');
  for (const [project, amount] of [[one, '12'], [two, '9876']]) {
    createExpense(app, { name: 'Private charge', amount, currency: 'USD', startsOn: '2026-12-04', shares: [{ project }] });
    createRevenue(app, { name: 'Secret customer', amount: '150', currency: 'USD', day: '2026-12-02', project });
  }
  return { app, one, two };
}
function start(app, grants) {
  const handle = session(app, grants);
  const ask = (method, params) => handle({ jsonrpc: '2.0', id: 1, method, params });
  assert.ok(ask('tools/list').error);
  assert.equal(ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } }).result.protocolVersion, '2025-06-18');
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  return { ask, call: (name, args) => ask('tools/call', { name, arguments: args }) };
}

test('explicit project and amount permissions, no raw rows or writes', () => {
  const { app, one, two } = fixture();
  const before = app.store.revision;
  const { ask, call } = start(app, { [one]: ['expenses'] });
  const args = { project: one, from: '2026-12-01', to: '2026-12-09' };
  assert.deepEqual(ask('tools/list').result.tools.map((t) => t.name), ['expenses']);
  const result = call('expenses', args).result;
  assert.match(result.content[0].text, /"12"/);
  assert.doesNotMatch(result.content[0].text, /9876|150|Secret|Excluded|Private|credential|revenue/);
  for (const bad of [{ ...args, project: two }, { ...args, project: [one, two] }, { ...args, account: 'any' }, { ...args, project: 'none' }]) assert.ok(call('expenses', bad).result.isError);
  for (const tool of ['sync', 'profitability', 'report', 'constructor']) assert.ok(call(tool, args).error);
  assert.equal(app.store.revision, before);
  assert.deepEqual(app.calls, []);
  app.close();
});

test('a permitted contribution returns 138 and a merged-away project loses access', () => {
  const { app, one, two } = fixture();
  const { call } = start(app, { [one]: ['expenses', 'revenue', 'profitability', 'report'] });
  const args = { project: one, from: '2026-12-01', to: '2026-12-09' };
  const r = call('profitability', args).result;
  assert.match(r.content[0].text, /"138"/);
  assert.doesNotMatch(r.content[0].text, /9876|Secret|Excluded|Private/);
  mergeProjects(app, { from: [one], into: two });
  assert.ok(call('profitability', args).result.isError);
  app.close();
});

test('all eight tools honor project scope, amounts, time windows and prerequisites', () => {
  const { app, one, two } = fixture();
  const before = app.store.revision;
  assert.throws(() => start(app, { [one]: ['profitability'] }));
  const { ask, call } = start(app, { [one]: ['expenses', 'revenue', 'profitability', 'investigate', 'compare', 'report', 'savings', 'simulate'], [two]: ['revenue'] });
  assert.equal(ask('tools/list').result.tools.length, 8);
  const range = { project: one, from: '2026-12-01', to: '2026-12-09' };
  const compare = { ...range, priorFrom: '2026-11-01', priorTo: '2026-11-09' };
  const read = (name, args) => JSON.parse(call(name, args).result.content[0].text);
  assert.equal(read('report', range).units[0].profit, '138');
  assert.equal(read('investigate', compare)[0].earlier, null);
  assert.equal(read('compare', compare).units[0].profitChange, null);
  assert.deepEqual(read('savings', { project: one }), []);
  assert.deepEqual(read('revenue', range), [{ unit: 'USD', revenue: '150', fees: '0' }]);
  assert.ok(call('expenses', { ...range, project: two }).result.isError);
  assert.ok(call('investigate', { ...compare, priorFrom: '2020-01-01' }).result.isError);
  const input = { currency: 'USD', provider: 'Local', model: 'Mini', growth: '0', churn: '0', hosting: '18', overhead: '1', fee: '0', perPayment: '0', upgrade: '0', target: '0', rate: '1', free: 0, freeUsage: 0, limit: 2, tiers: [{ name: 'Test', customers: 2, price: '11', usage: 1 }] };
  assert.equal(read('simulate', { project: one, input }).annual.profit, '12');
  assert.equal(app.store.revision, before);
  app.close();
});
