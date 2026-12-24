import test from 'node:test';
import assert from 'node:assert/strict';
import { saveResult } from '../../src/store/ledger.mjs';
import { createAccount } from '../../src/app/accounts.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { groupBy, matcher, total } from '../../src/engine/figures.mjs';
import { addDays, eachDay } from '../../src/engine/days.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';
import { loadProjects, openBook, openLedger } from '../../src/store/book.mjs';
import { testApp } from '../helpers/app.mjs';
import { plainly } from '../helpers/scenes.mjs';

const NOW = new Date('2026-12-21T12:00:00Z');
const MONTH = { from: '2026-12-01', to: '2026-12-31', now: NOW };
const at = NOW.toISOString();

/** A store filled by hand. `lines` are [day, project id, amount, more]. */
function filled(accounts) {
  const app = testApp({ now: NOW });
  const ids = {};
  for (const [name, { provider = 'orbit', from = '2026-11-01', to = '2026-12-21', lines }] of Object.entries(accounts)) {
    ids[name] = app.store.write(() => createAccount(app, { provider, name }));
    const range = { from, to };
    saveResult(app.store, { id: ids[name], provider }, readResult({
      sources: [...new Set(lines.map((l) => l[1]))].map((id) => ({ kind: 'project', id, name: id })),
      covered: [range],
      entries: lines.map(([day, id, amount, more]) => ({ day, source: { kind: 'project', id }, item: 'x', unit: 'USD', amount, ...more })),
    }, { range }), { now: NOW });
  }
  const source = (name) => app.store.get('SELECT id FROM sources WHERE ref = ?', name).id;
  const project = (name) => app.store.insert('projects', { uid: name, name, created_at: at, updated_at: at });
  const assign = (row) => app.store.insert('assignments', { origin: 'manual', created_at: at, ...row });
  return { app, ids, source, project, assign };
}
const net = (cells, unit = 'USD') => toDecimal(total(cells).unit(unit).net);
const gross = (cells, unit = 'USD') => toDecimal(total(cells).unit(unit).gross);

test('a source goes to its project, split between several exactly', () => {
  const { app, source, project, assign } = filled({ Work: { lines: [['2026-12-05', 'a', '10'], ['2026-12-05', 'b', '1'], ['2026-12-12', 'b', '1'], ['2026-12-05', 'c', '7']] } });
  const [harbor, crane] = app.store.write(() => {
    const p = [project('Harbor'), project('Papercrane')];
    assign({ source_id: source('a'), project_id: p[0] });
    assign({ source_id: source('b'), project_id: p[0], share: 333_333 });
    assign({ source_id: source('b'), project_id: p[1], share: 333_333, from_day: '2026-12-10' });
    return p;
  });
  const book = app.book(MONTH);
  const by = groupBy(book.cells, (c) => c.project);
  assert.equal(toDecimal(by.get(harbor).unit('USD').net), '10.666666');
  assert.equal(toDecimal(by.get(crane).unit('USD').net), '0.333333');
  assert.equal(toDecimal(by.get(null).unit('USD').net), '8.000001');
  assert.equal(net(book.cells), '19');
});

test('a merged project is counted under the one it went into, and comes back when separated', () => {
  const { app, source, project, assign } = filled({ Work: { lines: [['2026-12-05', 'a', '10'], ['2026-12-05', 'b', '5']] } });
  const [one, two] = app.store.write(() => {
    const p = [project('One'), project('Two')];
    assign({ source_id: source('a'), project_id: p[0] });
    assign({ source_id: source('b'), project_id: p[1] });
    app.store.update('projects', p[1], { merged_into: p[0] });
    return p;
  });
  const totals = () => Object.fromEntries([...groupBy(app.book(MONTH).cells, (c) => c.project)].map(([k, t]) => [k, toDecimal(t.unit('USD').net)]));
  assert.deepEqual(totals(), { [one]: '15' });
  app.store.write(() => app.store.update('projects', two, { merged_into: null }));
  assert.deepEqual(totals(), { [one]: '10', [two]: '5' });
});

test('projects merged in a circle do not stop anything', () => {
  // Nothing in CostWire makes one. A file somebody changed by hand could.
  const { app, project } = filled({ Work: { lines: [['2026-12-05', 'a', '10']] } });
  const [one, two, three] = app.store.write(() => {
    const p = [project('One'), project('Two'), project('Three')];
    app.store.update('projects', p[0], { merged_into: p[1] });
    app.store.update('projects', p[1], { merged_into: p[0] });
    app.store.update('projects', p[2], { merged_into: p[1] });
    return p;
  });
  const projects = loadProjects(app.store);
  for (const id of [one, two, three]) assert.ok([one, two].includes(projects.get(id).target));
});

test('the whole account can belong to a project, except where a source says otherwise', () => {
  const { app, ids, source, project, assign } = filled({ Work: { lines: [['2026-12-05', 'a', '10'], ['2026-12-05', 'b', '5']] } });
  const harbor = app.store.write(() => {
    const p = project('Harbor');
    assign({ account_id: ids.Work, project_id: p });
    assign({ source_id: source('b'), project_id: null });
    return p;
  });
  const by = groupBy(app.book(MONTH).cells, (c) => c.project);
  assert.equal(toDecimal(by.get(harbor).unit('USD').net), '10');
  assert.equal(toDecimal(by.get(null).unit('USD').net), '5');
});

test('credits: the Claude and OpenAI case, from the database to the forecast', () => {
  // $70 of usage in the last 7 days against an $80 credit; $10 at another provider on the last day.
  const { app } = filled({
    Claude: { lines: eachDay('2026-12-14', '2026-12-20').map((d) => [d, 'claude', '10']) },
    Other: { provider: 'wallet', lines: [['2026-12-21', 'other', '10']] },
  });
  app.store.write(() => {
    const id = app.store.insert('credits', { uid: 'c', name: 'Monthly credit', scope: 'provider', target: 'orbit', unit: 'USD', every: 1, period: 'month', anchor: '2000-01-01', created_at: at, updated_at: at });
    app.store.insert('credit_amounts', { credit_id: id, from_day: '2026-01-01', amount: parseAmount('80') });
  });
  const book = app.book(MONTH);
  const other = matcher({ provider: 'wallet' });
  assert.equal(net(book.cells), '10');
  assert.equal(net(book.cells.filter(other)), '10');
  // The forecast: Claude goes on at $10 a day for 10.5 days. $80 of $175 is covered.
  assert.equal(net(book.forecast.filter(matcher({ provider: 'orbit' }))), '95');
  assert.ok(Number(net(book.forecast)) >= 105);
  assert.equal(toDecimal(book.creditUse[0].left), '10');
});

/** A credit of a given size, added by hand. */
const credit = (app, amount, more) => app.store.write(() => {
  const id = app.store.insert('credits', { uid: 'c', name: 'Credit', scope: 'provider', target: 'orbit', unit: 'USD', created_at: at, updated_at: at, ...more });
  app.store.insert('credit_amounts', { credit_id: id, from_day: more.starts_on ?? '2026-01-01', amount: parseAmount(amount) });
  return id;
});

test('a credit for three months counts them from its own first day', () => {
  // From August 15 on: the second three months are November 15 to February 14.
  const { app } = filled({ Work: { lines: [['2026-11-10', 'a', '20'], ['2026-11-20', 'a', '20'], ['2026-12-10', 'a', '20'], ['2026-12-16', 'a', '20']] } });
  credit(app, '30', { period: 'month', every: 3, anchor: '2026-08-15', starts_on: '2026-08-15' });
  // November 20 took 20 of the 30, December 10 the other 10, and nothing is left for the 16th.
  assert.equal(net(app.book({ from: '2026-11-15', to: '2026-11-30', now: NOW }).cells), '0');
  assert.equal(net(app.book({ ...MONTH, to: '2026-12-21' }).cells), '30');
  // November 10 was in the three months before, which had 30 of their own.
  assert.equal(net(app.book({ from: '2026-11-10', to: '2026-11-10', now: NOW }).cells), '0');
});

test('the credit of a merged project pays for the project it went into', () => {
  const { app, source, project, assign } = filled({ Work: { lines: [['2026-12-05', 'a', '10'], ['2026-12-05', 'b', '5']] } });
  const [one, two] = app.store.write(() => {
    const p = [project('One'), project('Two')];
    assign({ source_id: source('a'), project_id: p[0] });
    assign({ source_id: source('b'), project_id: p[1] });
    return p;
  });
  credit(app, '12', { scope: 'project', target: String(two) });
  const left = () => Object.fromEntries([...groupBy(app.book(MONTH).cells, (c) => c.project)].map(([k, t]) => [k, toDecimal(t.unit('USD').net)]));
  assert.deepEqual(left(), { [one]: '10', [two]: '0' }, 'on its own it only pays for Two');
  app.store.write(() => app.store.update('projects', two, { merged_into: one }));
  assert.deepEqual(left(), { [one]: '3' }, '$15 are one project now, and $12 of them are paid');
});

test('a filter never changes what a credit covers', () => {
  const { app } = filled({ Work: { lines: [['2026-12-02', 'a', '30'], ['2026-12-03', 'b', '30']] } });
  app.store.write(() => {
    const id = app.store.insert('credits', { uid: 'c', name: 'Credit', scope: 'provider', target: 'orbit', unit: 'USD', every: 1, period: 'month', anchor: '2000-01-01', created_at: at, updated_at: at });
    app.store.insert('credit_amounts', { credit_id: id, from_day: '2026-01-01', amount: parseAmount('40') });
  });
  // Looking only at December 3 still knows that December 2 used 30 of the 40.
  assert.equal(net(app.book({ from: '2026-12-03', to: '2026-12-03', now: NOW }).cells), '20');
  const b = app.store.get("SELECT id FROM sources WHERE ref = 'b'").id;
  assert.equal(net(app.book(MONTH).cells.filter(matcher({ source: b }))), '20');
});

test('memo lines are never part of a total', () => {
  const { app } = filled({ Work: { lines: [['2026-12-05', 'a', '10'], ['2026-12-05', 'a', '99', { kind: 'memo' }], ['2026-12-05', 'a', '-3', { kind: 'credit' }], ['2026-12-05', 'a', '2', { kind: 'tax' }]] } });
  const figures = total(app.book(MONTH).cells).unit('USD');
  assert.deepEqual([toDecimal(figures.gross), toDecimal(figures.credits), toDecimal(figures.net)], ['12', '-3', '9']);
});

test('fixed costs: charged on the day or spread out, shared between projects, never both', () => {
  const { app, project } = filled({ Work: { lines: [['2026-12-05', 'a', '10']] } });
  const [harbor, crane] = app.store.write(() => {
    const p = [project('Harbor'), project('Papercrane')];
    const add = (name, more, price) => {
      const id = app.store.insert('expenses', { uid: name, name, unit: 'USD', created_at: at, updated_at: at, ...more });
      app.store.insert('expense_prices', { expense_id: id, from_day: more.starts_on, amount: parseAmount(price) });
      return id;
    };
    const domain = add('Domain', { period: 'year', every: 1, starts_on: '2026-12-10' }, '365');
    app.store.insert('expense_shares', { expense_id: domain, project_id: p[0], share: 500_000 });
    app.store.insert('expense_shares', { expense_id: domain, project_id: p[1], share: 250_000 });
    add('Server', { period: 'month', every: 1, starts_on: '2026-01-28' }, '20'); // still to come this month
    return p;
  });
  const cash = app.book(MONTH);
  assert.equal(net(cash.cells), '375');
  assert.equal(net(cash.forecast.filter((c) => c.kind === 'fixed')), '385');
  const by = groupBy(cash.cells, (c) => c.project);
  assert.deepEqual([harbor, crane, null].map((p) => toDecimal(by.get(p).unit('USD').net)), ['182.5', '91.25', '101.25']);
  // $1 a day from the 10th; the server's $20 a month is spread over the days it pays for.
  const spread = app.book({ ...MONTH, expenses: 'spread' });
  const domainDays = spread.forecast.filter((c) => c.expense === 1);
  assert.equal(gross(domainDays), '22');
  assert.equal(net(spread.cells.filter((c) => c.expense === 1)), '12');
  // One that belongs to an environment says so.
  app.store.write(() => app.store.update('expenses', 1, { environment: 'staging' }));
  const where = groupBy(app.book(MONTH).forecast.filter((c) => c.kind === 'fixed'), (c) => c.environment);
  assert.deepEqual([...where].map(([k, t]) => [k, toDecimal(t.unit('USD').net)]), [['staging', '365'], [null, '20']]);
});

test('a charge dated tomorrow waits until its day has come', () => {
  // A provider in another time zone can be a day ahead.
  const { app, ids } = filled({ Work: { lines: [['2026-12-05', 'a', '10']] } });
  const range = { from: '2026-12-21', to: '2026-12-22' };
  const answer = () => readResult({ sources: [], covered: [range], entries: ['2026-12-21', '2026-12-22'].map((day) => ({ day, item: 'x', unit: 'USD', amount: '4', kind: 'purchase' })) }, { range });
  const both = (now) => ['cells', 'forecast'].map((list) => net(app.book({ ...MONTH, now })[list].filter(matcher({ kind: 'purchase' }))));
  saveResult(app.store, { id: ids.Work, provider: 'orbit' }, answer(), { now: NOW });
  assert.deepEqual(both(NOW), ['4', '4']);
  const next = new Date('2026-12-22T00:00:00Z');
  saveResult(app.store, { id: ids.Work, provider: 'orbit' }, answer(), { now: next });
  assert.deepEqual(both(next), ['8', '8']);
});

test('currencies stay apart unless a reporting currency is chosen', () => {
  const { app } = filled({ Work: { lines: [['2026-12-05', 'a', '10'], ['2026-12-05', 'a', '70', { unit: 'CNY' }], ['2026-12-05', 'a', '900', { unit: 'credits' }], ['2026-12-05', 'a', '500', { unit: 'JPY' }]] } });
  app.store.write(() => {
    for (const [quote, rate] of [['USD', '1.25'], ['CNY', '8.75']]) app.store.insert('fx_rates', { source: 'ecb', base: 'EUR', quote, day: '2026-12-04', rate, added_at: at });
  });
  const apart = total(app.book(MONTH).cells);
  assert.deepEqual([...apart.units.keys()].sort(), ['CNY', 'JPY', 'USD', 'credits']);
  const book = app.book({ ...MONTH, currency: 'USD' });
  assert.equal(net(book.cells), '20'); // 70 / 7 + 10
  assert.equal(net(book.cells, 'credits'), '900');
  assert.deepEqual(book.unconverted.map((c) => c.unit), ['JPY']);
});

test('environments come from the assignment, then the provider, then the account', () => {
  const { app, ids, source, project, assign } = filled({ Work: { lines: [['2026-12-05', 'a', '1'], ['2026-12-05', 'b', '2'], ['2026-12-05', 'c', '4']] } });
  app.store.write(() => {
    app.store.update('accounts', ids.Work, { environment: 'production' });
    app.store.update('sources', source('a'), { detail: '{"environment":"development"}' });
    app.store.update('sources', source('b'), { detail: '{"environment":"development"}' });
    assign({ source_id: source('b'), project_id: project('P'), environment: 'staging' });
  });
  const by = groupBy(app.book(MONTH).cells, (c) => c.environment);
  assert.deepEqual(Object.fromEntries([...by].map(([k, t]) => [k, toDecimal(t.unit('USD').net)])), { development: '1', staging: '2', production: '4' });
  // Shared by two projects, one of which says what its half is for.
  app.store.write(() => {
    assign({ source_id: source('a'), project_id: project('Q'), share: 500_000 });
    assign({ source_id: source('a'), project_id: project('R'), share: 500_000, environment: 'staging' });
  });
  const halves = groupBy(app.book(MONTH).cells.filter(matcher({ source: source('a') })), (c) => c.environment);
  assert.deepEqual(Object.fromEntries([...halves].map(([k, t]) => [k, toDecimal(t.unit('USD').net)])), { development: '0.5', staging: '0.5' });
});

test('a question about a project is about every account that had something for it on one of the days', () => {
  // Nothing was charged. What matters is where a charge would have gone.
  const { app, ids, source, project, assign } = filled({ Work: { lines: [['2026-11-05', 'a', '1']] }, Home: { lines: [['2026-11-05', 'b', '1']] } });
  const [harbor, crane, later] = app.store.write(() => {
    const p = [project('Harbor'), project('Papercrane'), project('Later')];
    assign({ source_id: source('a'), project_id: p[0], until_day: '2026-12-10' });
    assign({ source_id: source('a'), project_id: p[1], from_day: '2026-12-10' });
    assign({ source_id: source('b'), project_id: p[2], from_day: '2026-12-21', environment: 'staging' });
    return p;
  });
  const about = (filter, range = MONTH) => [...app.book({ now: NOW, ...range }).accountsFor(filter)];
  assert.deepEqual(about({ project: [harbor] }), [ids.Work], 'until the 9th');
  assert.deepEqual(about({ project: [crane] }), [ids.Work], 'from the 10th on');
  assert.deepEqual(about({ project: [harbor] }, { from: '2026-12-10', to: '2026-12-31' }), []);
  assert.deepEqual(about({ project: [crane] }, { from: '2026-12-01', to: '2026-12-09' }), []);
  // Home changes on the last day asked for. A day earlier nobody could have known.
  assert.deepEqual(about({ project: [later] }), [ids.Home]);
  assert.deepEqual(about({ project: [later], environment: ['staging'] }), [ids.Home]);
  assert.deepEqual(about({ project: [later], environment: ['production'] }), []);
  assert.deepEqual(about({ project: [later] }, { from: '2026-12-01', to: '2026-12-20' }), []);
});

test('a question about a kind of charge is about every account that had one lately, or before it fell silent', () => {
  // Work was read until November 5, almost seven weeks ago. Home is read to this day and stopped costing anything in October.
  const { app, ids } = filled({
    Work: { from: '2026-10-01', to: '2026-11-05', lines: [['2026-11-05', 'a', '1'], ['2026-10-02', 'a', '4', { kind: 'fee' }]] },
    Home: { from: '2026-10-01', lines: [['2026-10-05', 'b', '1', { unit: 'EUR' }]] },
  });
  const about = (filter) => [...app.book(MONTH).accountsFor(filter)];
  assert.deepEqual([about({ kind: ['usage'] }), about({ class: ['reported'] }), about({ unit: ['USD'] })], [[ids.Work], [ids.Work], [ids.Work]]);
  assert.deepEqual([about({ kind: ['tax'] }), about({ unit: ['EUR'] })], [[], []]);
});

test('every way of cutting the same month adds up to the same total', () => {
  const lines = (seed) => eachDay('2026-11-01', '2026-12-21').flatMap((day, i) => ['a', 'b', 'c'].map((s, k) => [day, `${seed}${s}`, `${((i * 7919 + k * 104729 + seed.length * 31) % 100003) / 9973}`.slice(0, 12)]));
  const { app, ids, source, project, assign } = filled({ One: { lines: lines('x') }, Two: { lines: lines('yy') }, Three: { provider: 'wallet', from: '2026-12-09', lines: lines('zzz').filter((l) => l[0] >= '2026-12-09') } });
  app.store.write(() => {
    const p = [project('P1'), project('P2'), project('P3')];
    assign({ source_id: source('xa'), project_id: p[0], share: 333_333 });
    assign({ source_id: source('xa'), project_id: p[1], share: 142_857 });
    assign({ source_id: source('yyb'), project_id: p[2], from_day: '2026-12-03', until_day: '2026-12-17' });
    assign({ account_id: ids.Three, project_id: p[1], share: 777_777 });
    for (const [i, [scope, target, amount]] of [['provider', 'orbit', '91.7'], ['account', String(ids.Two), '33.33'], ['project', String(p[1]), '7.77']].entries()) {
      const id = app.store.insert('credits', { uid: `c${i}`, name: scope, scope, target, unit: 'USD', every: 1, period: 'month', anchor: '2026-01-13', created_at: at, updated_at: at });
      app.store.insert('credit_amounts', { credit_id: id, from_day: '2026-01-01', amount: parseAmount(amount) });
    }
  });
  const book = app.book(MONTH);
  for (const cells of [book.cells, book.forecast]) {
    const all = total(cells).unit('USD');
    for (const key of ['project', 'provider', 'account', 'source', 'day', 'environment']) {
      const parts = [...groupBy(cells, (c) => c[key]).values()].map((t) => t.unit('USD'));
      for (const figure of ['gross', 'credits', 'net']) assert.equal(parts.reduce((sum, f) => sum + f[figure], 0n), all[figure], `${key} ${figure}`);
    }
  }
  // Recorded gross equals the ledger, summed by SQLite.
  const ledger = app.store.get("SELECT SUM(amount / 1000000000) AS whole, SUM(amount % 1000000000) AS part FROM entries WHERE day BETWEEN '2026-12-01' AND '2026-12-21'");
  assert.equal(total(book.cells).unit('USD').gross, BigInt(ledger.whole) * 1_000_000_000n + BigInt(ledger.part));
  // Two halves of the month give the whole month.
  const half = (from, to) => total(app.book({ from, to, now: NOW }).cells).unit('USD');
  const [first, second] = [half('2026-12-01', '2026-12-14'), half('2026-12-15', '2026-12-31')];
  for (const figure of ['gross', 'credits', 'net']) assert.equal(first[figure] + second[figure], total(book.cells).unit('USD')[figure], figure);
});

test('the same question is answered from memory until something is written', () => {
  const { app } = filled({ Work: { lines: [['2026-12-05', 'a', '10']] } });
  const book = app.book(MONTH);
  assert.equal(app.book({ ...MONTH }), book);
  app.store.write(() => app.store.setSetting('x', 1));
  assert.notEqual(app.book(MONTH), book);
  assert.notEqual(app.book({ ...MONTH, now: new Date(+NOW + 60_000) }), app.book(MONTH));
});

test('a change that is not saved yet counts for the one who makes it, and never happened when it is undone', () => {
  const { app } = filled({ Work: { lines: [['2026-12-05', 'a', '10']] } });
  const now = () => net(app.book(MONTH).cells);
  assert.equal(now(), '10');
  assert.throws(() => app.store.write(() => {
    app.store.run('UPDATE entries SET amount = amount * 2');
    assert.equal(now(), '20');
    app.store.run('UPDATE entries SET amount = amount * 2');
    assert.equal(now(), '40');
    throw new Error('something in the middle of it');
  }), /in the middle/);
  assert.equal(now(), '10');
});

/** Three months in two currencies, a source of two projects, and credits for one account and one project. */
function mixed() {
  const lines = (id, amount, more) => eachDay('2026-10-01', '2026-12-21').map((day) => [day, id, amount, more]);
  const made = filled({
    Work: { from: '2026-10-01', lines: [...lines('a', '3'), ...lines('b', '1.000000001'), ...lines('a', '0.5', { kind: 'fee', item: 'seat' })] },
    Home: { from: '2026-10-01', lines: lines('c', '2', { unit: 'EUR' }) },
  });
  const { app, ids, source, project, assign } = made;
  app.store.write(() => {
    const [harbor, crane] = [project('Harbor'), project('Papercrane')];
    assign({ source_id: source('a'), project_id: harbor });
    assign({ source_id: source('b'), project_id: harbor, share: 300_000 });
    assign({ source_id: source('b'), project_id: crane, share: 700_000, from_day: '2026-11-10' });
    for (const [uid, scope, target, period, amount] of [['c1', 'account', ids.Work, 'month', 40n], ['c2', 'project', crane, null, 5n]]) {
      const credit = app.store.insert('credits', { uid, name: uid, scope, target, unit: 'USD', period, every: period && 1, anchor: '2026-10-01', starts_on: '2026-10-15', ends_on: null, created_at: at, updated_at: at });
      app.store.insert('credit_amounts', { credit_id: credit, from_day: '2026-10-01', amount: amount * 1_000_000_000n });
    }
    for (const [day, rate] of [['2026-09-30', '1.1'], ['2026-12-10', '1.2']]) app.store.insert('fx_rates', { base: 'EUR', quote: 'USD', day, rate, source: 'manual', added_at: at });
  });
  return made;
}
const QUESTIONS = [
  MONTH, { ...MONTH, from: '2026-10-05', to: '2026-10-20' }, { ...MONTH, from: '2026-10-01' }, { ...MONTH, currency: 'USD', rates: 'manual' },
  { ...MONTH, from: '2026-11-01', to: '2026-11-30', currency: 'EUR', rates: 'manual', method: 'month' }, { ...MONTH, from: '2026-12-21', to: '2026-12-21', expenses: 'spread' },
  { ...MONTH, currency: 'USD', rates: 'manual', method: 'month' }, { ...MONTH, from: '2026-09-01', to: '2026-09-30' },
];
const everythingIn = ({ accounts, accountsFor, notes, ...book }) => plainly({ ...book, notes: notes(), about: [{}, { project: [1] }, { kind: ['fee'] }].map((filter) => [...accountsFor(filter)]), basis: [...book.basis], projects: [...book.projects] });

test('books of one moment share the charges, and none of them changes one', () => {
  const { app } = mixed();
  const ledger = openLedger(app.store);
  for (const cell of ledger.charges('2026-01-01', '2026-12-31')) Object.freeze(cell);
  for (const question of [...QUESTIONS, ...QUESTIONS.toReversed()]) {
    assert.deepEqual(everythingIn(openBook(app.store, question, ledger)), everythingIn(openBook(app.store, question)), JSON.stringify(question));
  }
  // Only what a credit may pay for is copied, and what was converted once stays converted.
  const [a, b] = [openBook(app.store, QUESTIONS[3], ledger), openBook(app.store, QUESTIONS[6], ledger)];
  const [euros, dollars] = [a, b].map((book) => book.cells.filter((c) => c.original)).map((cells) => [cells.length, cells]);
  assert.equal(euros[0], 21);
  assert.deepEqual(plainly([...new Set(euros[1].map((c) => c.amount))]), ['2.2', '2.4'], 'each day at its own rate');
  assert.ok(euros[1].every((c, i) => c === dollars[1][i]));
  assert.ok(a.cells.filter((c) => !c.original).every((c) => !Object.isFrozen(c)));
  assert.equal(ledger.converted('USD', 'manual').size, 21, 'what only one book has is not kept: expected charges, fixed costs, copies');
});

test('a ledger that may keep little reads again what it let go, and says the same', () => {
  const { app } = mixed();
  const [large, small] = [openLedger(app.store), openLedger(app.store, null, { keep: 320 })]; // two months
  const all = (ledger) => ledger.charges('2026-01-01', '2027-12-31');
  assert.equal(all(large).length, 82 * 5, 'four charges a day, one of them for two');
  assert.deepEqual(plainly(all(small)), plainly(all(large)));
  const first = (ledger, day) => ledger.charges(day, day)[0];
  assert.equal(first(large, '2026-10-05'), all(large).find((c) => c.day === '2026-10-05'));
  const [october, december] = ['2026-10-05', '2026-12-05'].map((day) => first(small, day));
  assert.deepEqual([first(small, '2026-10-05'), first(small, '2026-12-05')].map((c, i) => c === [october, december][i]), [true, true], 'what was used last stays');
  first(small, '2026-11-05');
  assert.equal(first(small, '2026-12-05'), december);
  assert.notEqual(first(small, '2026-10-05'), october, 'what was not used for longest had to go');
  assert.deepEqual(plainly(first(small, '2026-10-05')), plainly(october));
  for (const question of QUESTIONS) assert.deepEqual(everythingIn(openBook(app.store, question, small)), everythingIn(openBook(app.store, question, large)));
  assert.deepEqual([small.charges('2026-01-01', '2026-02-01'), openLedger(testApp().store).charges('2026-01-01', '2026-12-31')], [[], []]);
});

test('what a key will cost belongs to the project it belongs to on that day, and the total stays the same', () => {
  const days = eachDay('2026-12-01', '2026-12-21');
  // $10 a day, a plan that is due on the 28th, and noon of December 21: 10.5 days are still to come.
  const { app, source, project, assign } = filled({ Work: { lines: [...days.map((d) => [d, 'a', d === '2026-12-21' ? '5' : '10']), ['2026-11-28', 'a', '30', { kind: 'fee' }]] } });
  const by = (key) => Object.fromEntries([...groupBy(app.book(MONTH).forecast, (c) => c[key])].map(([k, t]) => [k, toDecimal(t.unit('USD').net)]));
  const [harbor, crane] = app.store.write(() => [project('Harbor'), project('Papercrane')]);
  const first = app.store.write(() => assign({ source_id: source('a'), project_id: harbor }));
  assert.deepEqual(by('project'), { [harbor]: '340' });
  // Moved on the 17th: $160 were spent before that, and nothing more will be.
  app.store.write(() => {
    app.store.update('assignments', first, { until_day: '2026-12-17' });
    assign({ source_id: source('a'), project_id: crane, from_day: '2026-12-17' });
  });
  assert.deepEqual(by('project'), { [harbor]: '160', [crane]: '180' });
  // It will move on the 26th, for a third of it: 5 of the days and the plan are still Papercrane's alone.
  app.store.write(() => {
    app.store.run('DELETE FROM assignments');
    assign({ source_id: source('a'), project_id: crane, share: 666_667, environment: 'production' });
    assign({ source_id: source('a'), project_id: harbor, share: 333_333, from_day: '2026-12-26', environment: 'staging' });
  });
  assert.deepEqual(by('project'), { [harbor]: '29.99997', [crane]: '226.66678', null: '83.33325' });
  assert.deepEqual(by('environment'), { staging: '29.99997', production: '226.66678', null: '83.33325' });
  assert.equal(net(app.book(MONTH).forecast), '340');
});

test('an account that nobody could read for months is not forgotten', () => {
  // $9 a day until October 10, and a plan on the 20th of every month. The key has been refused since.
  const days = eachDay('2026-08-01', '2026-10-10');
  const { app, ids } = filled({ Small: { provider: 'wallet', from: '2026-12-01', lines: eachDay('2026-12-01', '2026-12-20').map((d) => [d, 's', '2']) }, Big: { lines: [] } });
  const range = { from: days[0], to: days.at(-1) };
  app.store.write(() => app.store.run('DELETE FROM coverage WHERE account_id = ?', ids.Big));
  saveResult(app.store, { id: ids.Big, provider: 'orbit' }, readResult({ sources: [{ kind: 'project', id: 'b', name: 'b' }], covered: [range], entries: [...days.map((day) => ({ day, source: { kind: 'project', id: 'b' }, item: 'x', unit: 'USD', amount: '9' })), { day: '2026-09-20', source: { kind: 'project', id: 'b' }, item: 'Plan', unit: 'USD', amount: '25', kind: 'fee' }] }, { range }), { now: new Date('2026-10-11T12:00:00Z') });
  const book = app.book(MONTH);
  const big = book.forecast.filter(matcher({ account: ids.Big }));
  assert.equal(net(big), '304', '31 days at $9, and the plan');
  assert.deepEqual([book.basis.get(ids.Big).days, book.basis.get(ids.Big).to, book.basis.get(ids.Big).unreadDays], [7, '2026-10-10', 20]);
  assert.equal(net(book.forecast.filter(matcher({ account: ids.Small }))), '61', '$2 a day, the 21st at noon included');
  // Once it is disconnected nothing more is expected of it.
  app.store.write(() => app.store.update('accounts', ids.Big, { status: 'disconnected' }));
  assert.equal(net(app.book(MONTH).forecast), '61');
});

test('a day before the first record is reported as unwatched, not as free', () => {
  const { app, ids } = filled({ Wallet: { provider: 'wallet', from: '2026-12-18', lines: [['2026-12-19', 'w', '2'], ['2026-12-20', 'w', '2']] } });
  const book = app.book(MONTH);
  assert.equal(book.accounts.get(ids.Wallet).since, '2026-12-18');
  // Three full days with $4 in total; 10.5 days to go. Nothing is added for December 1 to 17.
  assert.equal(net(book.forecast), '18');
  assert.equal(addDays('2026-12-18', 3), '2026-12-21');
});
