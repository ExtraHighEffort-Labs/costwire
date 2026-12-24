import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudget, listBudgets, updateBudget } from '../../src/app/budgets.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { parseCsv } from '../../src/app/csv.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { createProject, assign, matchProjects, mergeProjects } from '../../src/app/projects.mjs';
import { exportReport, report, reportPage, REPORTS } from '../../src/app/reports.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { spend } from '../../src/app/spend.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { fromParts, parseAmount, toDecimal } from '../../src/engine/money.mjs';
import { dollars } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, plainly, project, uidOf, withOrbit } from '../helpers/scenes.mjs';

/**
 * December 10th, noon. Harbor costs $2 a day and $0.50 so far today, $1 a day in November;
 * Lantern cost $30 once and got $10 back; $1 belongs to nobody. Orbit gives $10 a month from
 * December on. Harbor also has a server for $12 a month, due on the 3rd.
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
  createCredit(app, { name: 'Orbit credit', scope: 'provider', target: 'orbit', unit: 'USD', amount: '10', period: 'month', startsOn: '2026-12-01' });
  createExpense(app, { name: 'Server', vendor: 'Rackhost', category: 'server', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-10-03', shares: [{ project: uidOf(app, 'Harbor') }] });
  return app;
}
const make = (app, kind, params) => plainly(report(app, kind, params));
const tableOf = (doc, id) => doc.tables.find((t) => t.id === id);
const pick = (rows, ...keys) => rows.map((r) => keys.map((k) => r[k]));
const figure = (doc, id, unit = 'USD') => doc.figures.find((f) => f.id === id && f.unit === unit)?.value;
const add = (list) => toDecimal(list.reduce((a, b) => a + parseAmount(b || '0'), 0n));

test('the summary shows the month the way the dashboard does', async () => {
  const app = await books();
  const doc = make(app, 'summary');
  // Usage 18 + 0.5 + 30 − 10 + 1 = 39.5, the server 12: 51.5 charged, 10 of it paid by credits.
  assert.deepEqual([doc.title, figure(doc, 'gross'), figure(doc, 'credits'), figure(doc, 'net')], ['Summary, December 2026', '51.5', '-10', '41.5']);
  assert.deepEqual(pick(tableOf(doc, 'projects').rows, 'project', 'gross', 'credits', 'net', 'share'), [['Harbor', '30.5', '-8.125', '22.375', 53.9], ['Lantern', '20', '-1.875', '18.125', 43.7], ['Unassigned', '1', '0', '1', 2.4]]);
  assert.deepEqual(pick(tableOf(doc, 'providers').rows, 'provider', 'gross', 'net'), [['Orbit', '39.5', '29.5'], ['Fixed costs', '12', '12']]);
  assert.deepEqual(pick(tableOf(doc, 'kinds').rows, 'kind', 'gross'), [['Usage', '49.5'], ['Fixed costs', '12'], ['Refunds', '-10']]);
  assert.deepEqual(pick(tableOf(doc, 'certainty').rows, 'class', 'gross'), [['Reported', '39.5'], ['Manual', '12']]);
  assert.equal(tableOf(doc, 'months'), undefined);
  assert.equal(doc.period.running, true);
  assert.match(doc.notes[0].text, /still running. Amounts go up to Dec 10, 2026/);
  for (const t of doc.tables.filter((x) => x.totals.length)) assert.equal(add(t.rows.map((r) => r.gross)), '51.5', t.id);
});

test('what nobody could read has no amount in any report', async () => {
  // Harbor is paid at Studio, $8 a day. Its key is refused since November 25, so nothing of December is known.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-10-20', '2026-11-25', 'p1', '8') } }, { now: '2026-11-25T15:30:00Z' });
  matchProjects(app);
  const harbor = uidOf(app, 'Harbor');
  createBudget(app, { scope: 'project', target: harbor, amount: '300', currency: 'USD' });
  createRevenue(app, { name: 'Sales', type: 'income', amount: '100', currency: 'USD', project: harbor, day: '2026-12-05' });
  app.answers.a = reply(401, { error: 'gone' });
  await runSync(app.at('2026-12-18T15:30:00Z'));
  // Which columns mean "nobody knows" when they are empty is part of the answer.
  const unknowns = (table) => table.columns.filter((c) => c.unknown).map((c) => c.id);

  const budgets = tableOf(make(app, 'budgets'), 'budgets');
  assert.deepEqual(pick(budgets.rows, 'from', 'spent', 'left', 'used', 'expected', 'state', 'unread'), [['2026-12-01', null, null, null, '248', 'Not fully known', 17]]);
  assert.deepEqual(unknowns(budgets), ['spent', 'left', 'used']);
  // November is known up to the afternoon of the 25th.
  assert.deepEqual(pick(tableOf(make(app, 'budgets', { month: '2026-11' }), 'budgets').rows, 'spent', 'left', 'used', 'unread'), [['200', '100', 66.6, 6]]);

  const doc = make(app, 'revenue');
  const revenue = tableOf(doc, 'projects');
  assert.deepEqual(pick(revenue.rows, 'project', 'net', 'cost', 'contribution', 'margin'), [['Harbor', '100', null, null, null]]);
  assert.deepEqual(unknowns(revenue), ['cost', 'contribution']);
  assert.deepEqual([figure(doc, 'net'), figure(doc, 'cost'), figure(doc, 'contribution')], ['100', null, null]);
  // A file has no word for it: the cell stays empty.
  const [head, ...rows] = parseCsv(exportReport(app, 'budgets', { format: 'csv', table: 'budgets' }).body);
  assert.deepEqual(rows.map((r) => ['Spent', 'Left', 'State'].map((name) => r[head.findIndex((h) => h.startsWith(name))])), [['', '', 'Not fully known']]);
});

test('today is unknown in a report as long as it is unknown on the page', async () => {
  // Quiet and Studio were read yesterday, and Lab this morning. $4 a day at Studio and Lab.
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-11-20', '2026-12-17', 'p1', '4') },
    b: { name: 'Quiet', sources: [], entries: [] },
  }, { now: '2026-12-17T20:00:00Z' });
  matchProjects(app);
  app.at('2026-12-18T09:00:00Z');
  const today = { period: 'today' };
  const doc = make(app, 'summary', today);
  assert.deepEqual([plainly(spend(app, today)).units.map((u) => u.total.net), figure(doc, 'gross'), figure(doc, 'net')], [[null], null, null]);
  assert.deepEqual(pick(tableOf(doc, 'projects').rows, 'project', 'gross', 'net'), [['Harbor', null, null]]);
  assert.deepEqual(pick(tableOf(doc, 'providers').rows, 'provider', 'net'), [['Orbit', null]]);
  assert.deepEqual(tableOf(doc, 'projects').totals.map((t) => t.net), [null]);
  // What is certain about an amount nobody knows? Nothing, so that table has no row for it.
  assert.deepEqual(tableOf(doc, 'certainty').rows, []);
  assert.deepEqual(pick(tableOf(doc, 'sources').rows, 'account', 'amounts'), [['Quiet', 'Nothing recorded'], ['Studio', 'Nothing recorded']]);
  for (const kind of ['projects', 'providers', 'records']) assert.equal(figure(make(app, kind, today), 'net') ?? null, null, kind);
  // With estimates left out it is as unknown as before.
  assert.deepEqual(pick(tableOf(make(app, 'summary', { ...today, estimates: '0' }), 'projects').rows, 'project', 'net'), [['Harbor', null]]);
  // One word about today, and it is what there is so far.
  app.answers.a = { ...app.answers.a, entries: [...app.answers.a.entries, charge('2026-12-18', 'p1', '1')] };
  await runSync(app);
  assert.deepEqual([figure(make(app, 'summary', today), 'net'), pick(tableOf(make(app, 'summary', today), 'sources').rows, 'account', 'amounts')], ['1', [['Quiet', 'No charges'], ['Studio', 'Reported']]]);
});

test('every report takes the filters the page takes, with the same amounts', async () => {
  const app = await books();
  const [studio] = app.store.all('SELECT uid FROM accounts');
  const total = (params) => plainly(spend(app, params)).units.find((u) => u.unit === 'USD')?.total.net ?? null;
  for (const params of [{ account: 'fixed' }, { provider: 'fixed' }, { provider: 'orbit' }, { provider: 'aws' }, { account: studio.uid }, { account: ['fixed', studio.uid] }, { project: 'none' }, { project: [uidOf(app, 'Harbor'), 'none'] }, { environment: 'none' }]) {
    for (const kind of ['summary', 'projects', 'providers', 'records']) assert.equal(figure(make(app, kind, params), 'net') ?? null, total(params), `${kind} ${JSON.stringify(params)}`);
  }
  assert.equal(total({ account: 'fixed' }), '12');
  assert.deepEqual(make(app, 'summary', { account: ['fixed', studio.uid], provider: 'aws' }).options.filters.map((f) => [f.name, f.values.map((v) => v.name)]), [['Provider', ['AWS']], ['Account', ['Fixed costs', 'Studio']]]);
});

test('every report adds up to the ledger', async () => {
  const app = await books();
  const row = app.store.get(`SELECT SUM(amount / 1000000000) AS whole, SUM(amount % 1000000000) AS part FROM entries WHERE day LIKE '2026-12-%' AND kind <> 'memo'`);
  const ledger = toDecimal(fromParts(row.whole, row.part));
  assert.equal(ledger, '39.5');
  const [, ...lines] = parseCsv(exportReport(app, 'records', { month: '2026-12' }).body, ',');
  const usage = lines.filter((l) => l[9] !== 'Fixed costs');
  assert.equal(add(usage.map((l) => l[12])), ledger);
  assert.equal(add(lines.map((l) => l[14])), '41.5');
  for (const kind of ['summary', 'projects', 'providers']) {
    for (const t of make(app, kind).tables.filter((x) => x.totals.length)) assert.equal(add(t.rows.map((r) => r.net)), '41.5', `${kind}: ${t.id}`);
  }
});

test('a report can be narrowed to a project, a provider and an account', async () => {
  const app = await books();
  const harbor = uidOf(app, 'Harbor');
  const doc = make(app, 'projects', { project: harbor, provider: 'orbit', account: app.uids.a });
  assert.deepEqual(pick(tableOf(doc, 'detail').rows, 'project', 'provider', 'account', 'net'), [['Harbor', 'Orbit', 'Studio', '10.375']]);
  assert.deepEqual(doc.options.filters, [{ id: 'project', name: 'Project', values: [{ key: harbor, name: 'Harbor' }] }, { id: 'provider', name: 'Provider', values: [{ key: 'orbit', name: 'Orbit' }] }, { id: 'account', name: 'Account', values: [{ key: app.uids.a, name: 'Studio' }] }]);
  assert.throws(() => report(app, 'projects', { project: 'prj_gone' }), /project was not found/);
  assert.throws(() => report(app, 'projects', { provider: 'nobody' }), /provider was not found/);
  assert.throws(() => report(app, 'taxes'), /no report called "taxes"/);
});

test('gross amounts leave credits out of every column', async () => {
  const app = await books();
  const doc = make(app, 'projects', { basis: 'gross' });
  assert.deepEqual(tableOf(doc, 'projects').columns.map((c) => c.id), ['project', 'unit', 'gross', 'share']);
  assert.deepEqual(pick(tableOf(doc, 'projects').rows, 'project', 'gross'), [['Harbor', '30.5'], ['Lantern', '20'], ['Unassigned', '1']]);
  assert.deepEqual(doc.figures.map((f) => f.id), ['gross', 'expected']);
  assert.throws(() => report(app, 'projects', { basis: 'both' }), /net \(after credits\) or gross/);
});

test('a whole year has a table by month and a name that stays true', async () => {
  const app = await books();
  const doc = make(app, 'summary', { period: 'year' });
  assert.equal(doc.title, 'Summary, 2026');
  // October: the server. November: 30 + 12.
  assert.deepEqual(pick(tableOf(doc, 'months').rows, 'month', 'gross', 'net'), [['October 2026', '12', '12'], ['November 2026', '42', '42'], ['December 2026', '51.5', '41.5']]);
  const titles = [{ month: '2026-02' }, { from: '2026-10-01', to: '2026-12-31' }, { from: '2026-11-03', to: '2026-11-05' }, { from: '2025-12-30', to: '2026-01-02' }, { from: '2026-11-03', to: '2026-11-03' }];
  assert.deepEqual(titles.map((p) => exportReport(app, 'projects', p).name), ['costwire-projects-2026-02.csv', 'costwire-projects-2026-q4.csv', 'costwire-projects-2026-11-03-to-2026-11-05.csv', 'costwire-projects-2025-12-30-to-2026-01-02.csv', 'costwire-projects-2026-11-03.csv']);
  assert.deepEqual(titles.map((p) => report(app, 'projects', p).title.slice(10)), ['February 2026', 'Q4 2026', 'Nov 3 to Nov 5, 2026', 'Dec 30, 2025 to Jan 2, 2026', 'Nov 3, 2026']);
});

test('estimates and minimums can be left out, and the report says how much that was', async () => {
  const app = await books();
  app.answers.w = dollars('20');
  await connect(app, { provider: 'wallet', values: { key: 'w' }, name: 'Prepaid' });
  await runSync(app);
  app.at('2026-12-11T12:00:00Z').answers.w = dollars('17');
  await runSync(app);
  app.at('2026-12-12T12:00:00Z').answers.w = dollars('15');
  await runSync(app);
  // $3 over the noon-to-noon day, then $2: 1.50 on the 10th, of which the morning was not watched, 2.50 and 1 after it.
  assert.equal(figure(make(app, 'summary'), 'gross'), '56.5');
  const sure = make(app, 'summary', { estimates: '0' });
  assert.equal(figure(sure, 'gross'), '53');
  assert.ok(sure.notes.some((n) => n.text === 'Estimated amounts were left out: $3.50 before credits.'), sure.notes.map((n) => n.text).join('\n'));
  assert.equal(sure.options.estimates, false);
  const stated = make(app, 'summary', { estimates: '0', incomplete: 'no' });
  assert.equal(figure(stated, 'gross'), '51.5');
  assert.ok(stated.notes.some((n) => n.text === 'Incomplete amounts were left out: $1.50 before credits.'));
  assert.throws(() => report(app, 'summary', { estimates: 'perhaps' }), /yes or no/);
});

test('days nobody could read are named, never shown as zero', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-12-01', '2026-12-05', 'p1', '1'), ...daily('2026-12-08', '2026-12-10', 'p1', '1')], covered: [{ from: '2026-12-01', to: '2026-12-03' }, { from: '2026-12-04', to: '2026-12-05', state: 'partial', reason: 'refused' }, { from: '2026-12-08', to: '2026-12-10' }] } });
  const doc = make(app, 'providers');
  const texts = doc.notes.map((n) => n.text);
  assert.ok(texts.includes('Studio (Orbit), not read: Dec 6 to Dec 7, 2026.'), texts.join('\n'));
  assert.ok(texts.includes('Studio (Orbit), known only in part: Dec 4 to Dec 5, 2026.'));
  const [studio] = tableOf(doc, 'sources').rows;
  assert.deepEqual([studio.account, studio.amounts, studio.known, studio.open, studio.unknown], ['Studio', 'Reported', 5, 1, 4]);
  const november = make(app, 'providers', { month: '2026-11' });
  assert.deepEqual([november.figures, tableOf(november, 'accounts').rows], [[], []]);
  assert.ok(november.notes.some((n) => n.text === 'Studio (Orbit), before the first reading: Nov 1 to Nov 30, 2026.'));
});

test('credits: which one paid how much, here and in all', async () => {
  const app = await books();
  createCredit(app, { name: 'Lantern launch', scope: 'project', target: uidOf(app, 'Lantern'), unit: 'USD', amount: '4', startsOn: '2026-12-01', endsOn: '2027-03-31', period: 'once' });
  const doc = make(app, 'credits', { month: '2026-12' });
  // The project's own credit goes first and pays 4 of Lantern's 30. The refund of 10 gives none of
  // it back: 20 are still open. Orbit's 10 then go: 8 to Harbor by the 4th, 2 on the 5th over 2 and 26.
  assert.deepEqual(pick(tableOf(doc, 'credits').rows, 'credit', 'applies', 'from', 'until', 'amount', 'used', 'left'), [
    ['Lantern launch', 'Lantern', '2026-12-01', '2027-03-31', '4', '4', '0'], ['Orbit credit', 'Orbit', '2026-12-01', '2026-12-31', '10', '10', '0'],
  ]);
  assert.deepEqual(pick(tableOf(doc, 'listed').rows, 'provider', 'kind', 'item', 'amount'), [['Orbit', 'Refunds', 'Refund', '-10']]);
  assert.deepEqual([figure(doc, 'own'), figure(doc, 'refund')], ['-14', '-10']);
  const harbor = make(app, 'credits', { month: '2026-12', project: uidOf(app, 'Harbor') });
  assert.deepEqual(pick(tableOf(harbor, 'credits').rows, 'credit', 'used', 'left'), [['Orbit credit', '8.142857143', '0']]);
  // A range that ends in the middle of a month knows what was left then: 6 were used by the 3rd, 4 of them in it.
  const early = make(app, 'credits', { from: '2026-12-02', to: '2026-12-03' });
  assert.deepEqual(pick(tableOf(early, 'credits').rows, 'credit', 'used', 'left'), [['Lantern launch', '0', '4'], ['Orbit credit', '4', '4']]);
});

test('fixed costs: what was charged and what it evens out to are never one total', async () => {
  const app = await books();
  createExpense(app, { name: 'Domain', vendor: 'Registrar', category: 'domain', amount: '36.5', currency: 'USD', period: 'year', startsOn: '2026-01-01' });
  createExpense(app, { name: 'Backup', amount: '5', currency: 'USD', period: 'month', startsOn: '2026-11-20' });
  const doc = make(app, 'expenses');
  assert.deepEqual(pick(tableOf(doc, 'charged').rows, 'day', 'name', 'category', 'project', 'amount'), [['2026-12-03', 'Server', 'Dedicated servers', 'Harbor', '12']]);
  assert.deepEqual(pick(tableOf(doc, 'due').rows, 'day', 'name', 'amount'), [['2026-12-20', 'Backup', '5']]);
  // Ten days of a $36.50 year are $1. The server's $12 of Nov 3 – Dec 2 pay for 30 days, those of Dec 3 – Jan 2 for 31.
  const spread = tableOf(doc, 'spread');
  assert.deepEqual(pick(spread.rows, 'name', 'repeats', 'month', 'year', 'next'), [['Backup', 'Every month', '5', '60', '2026-12-20'], ['Domain', 'Every year', '3.041666667', '36.5', '2027-01-01'], ['Server', 'Every month', '12', '144', '2027-01-03']]);
  assert.equal(spread.rows[1].amount, '1');
  assert.deepEqual([figure(doc, 'charged'), figure(doc, 'due')], ['12', '5']);
  const lantern = make(app, 'expenses', { project: uidOf(app, 'Lantern') });
  assert.deepEqual(tableOf(lantern, 'charged').rows, []);
});

test('fixed costs shared between projects show each its own part', async () => {
  const app = await books();
  createExpense(app, { name: 'Database', amount: '20', currency: 'USD', period: 'month', startsOn: '2026-12-01', shares: [{ project: uidOf(app, 'Harbor'), share: 25 }, { project: uidOf(app, 'Lantern'), share: 50 }] });
  const doc = make(app, 'expenses', { month: '2026-12' });
  assert.deepEqual(pick(tableOf(doc, 'charged').rows.filter((r) => r.name === 'Database'), 'project', 'amount'), [['Harbor', '5'], ['Lantern', '10'], ['Unassigned', '5']]);
  const lantern = make(app, 'expenses', { project: uidOf(app, 'Lantern') });
  assert.deepEqual(pick(tableOf(lantern, 'spread').rows, 'name', 'month', 'year'), [['Database', '10', '120']]);
});

test('revenue says what it leaves out and calls the rest a contribution', async () => {
  const app = await books();
  assert.match(make(app, 'revenue').notes.at(-2).text, /No revenue has been entered/);
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Subscriptions', amount: '100', currency: 'USD', project: harbor, day: '2026-12-05' });
  createRevenue(app, { name: 'Card fees', type: 'fee', amount: '4', currency: 'USD', project: harbor, day: '2026-12-06' });
  const doc = make(app, 'revenue', { provider: 'orbit' });
  // 100 − 4 = 96 came in; everything together cost 41.5.
  assert.deepEqual(['income', 'net', 'cost', 'contribution', 'margin'].map((id) => figure(doc, id)), ['100', '96', '41.5', '54.5', 54.5]);
  assert.deepEqual(pick(tableOf(doc, 'projects').rows, 'project', 'net', 'cost', 'contribution'), [['Harbor', '96', '22.375', '73.625'], ['Unassigned', '0', '1', '-1'], ['Lantern', '0', '18.125', '-18.125']]);
  assert.deepEqual(pick(tableOf(doc, 'entries').rows, 'day', 'name', 'type', 'amount'), [['2026-12-05', 'Subscriptions', 'Income', '100'], ['2026-12-06', 'Card fees', 'Payment fee', '-4']]);
  assert.ok(doc.notes.some((n) => n.text.startsWith('Not included: Payroll and contractors; taxes')));
  assert.ok(doc.notes.some((n) => n.text === 'Contribution is what is left after every cost and credit, so this was not used: provider.'), doc.notes.map((n) => n.text).join('\n'));
});

test('budgets are measured period by period from when they were made', async () => {
  const app = await books();
  createBudget(app, { name: 'Harbor', scope: 'project', target: uidOf(app, 'Harbor'), amount: '20', currency: 'USD' });
  createBudget(app, { name: 'Weekly', scope: 'all', amount: '15', currency: 'USD', period: 'week' });
  app.at('2026-12-15T12:00:00Z');
  // Nothing was read since the 10th: being inside the budget is not certain, being over it is.
  assert.deepEqual(pick(tableOf(make(app, 'budgets'), 'budgets').rows, 'budget', 'from', 'state', 'unread'), [['Harbor', '2026-12-01', 'Over', 5], ['Weekly', '2026-12-07', 'Not fully known', 4], ['Weekly', '2026-12-14', 'Will go over', 1]]);
  await runSync(app);
  const doc = make(app, 'budgets', { month: '2026-12' });
  const rows = tableOf(doc, 'budgets').rows;
  assert.deepEqual(pick(rows, 'budget', 'from', 'until', 'spent', 'left', 'used', 'state'), [
    ['Harbor', '2026-12-01', '2026-12-31', '22.375', '-2.375', 111.8, 'Over'],
    // From Monday the 7th: 2 + 1 + 2 + 2 + 0.5. The week of the 1st ended before there was a budget.
    ['Weekly', '2026-12-07', '2026-12-13', '7.5', '7.5', 50, 'Kept'],
    ['Weekly', '2026-12-14', '2026-12-20', '0', '15', 0, 'Within so far'],
  ]);
  assert.deepEqual(make(app, 'budgets', { month: '2026-11' }).figures, []);
  const [weekly] = app.store.all("SELECT uid FROM budgets WHERE name = 'Weekly'");
  updateBudget(app, weekly.uid, { archived: true });
  app.at('2026-12-28T12:00:00Z');
  assert.deepEqual(pick(tableOf(make(app, 'budgets', { month: '2026-12' }), 'budgets').rows, 'budget', 'from'), [['Harbor', '2026-12-01'], ['Weekly', '2026-12-07'], ['Weekly', '2026-12-14']], 'none after it was archived');
});

test('a budget is the same in the report as on its page, whatever else was asked for', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-12-01', '2026-12-03', 'p1', '2'), ...daily('2026-12-06', '2026-12-10', 'p1', '2')], covered: [{ from: '2026-10-12', to: '2026-12-03' }, { from: '2026-12-06', to: '2026-12-10' }] } });
  matchProjects(app);
  createCredit(app, { name: 'Grant', scope: 'provider', target: 'orbit', unit: 'USD', amount: '5', startsOn: '2026-12-01' });
  createExpense(app, { name: 'Server', amount: '3', currency: 'USD', period: 'month', startsOn: '2026-12-02', shares: [{ project: uidOf(app, 'Harbor') }] });
  createBudget(app, { name: 'Harbor', scope: 'project', target: uidOf(app, 'Harbor'), amount: '40', currency: 'USD' });
  const [page] = plainly(listBudgets(app));
  // $16 on the eight days that are known and $3 for the server, less the credit. Then two days nobody read, and 21.5 to come.
  const expected = ['USD', '14', '61', 2];
  assert.deepEqual([page.unit, page.spent, page.forecast], expected.slice(0, 3));
  const rows = (params) => pick(tableOf(make(app, 'budgets', params), 'budgets').rows, 'unit', 'spent', 'expected', 'unread');
  const asked = [{}, { class: 'manual' }, { currency: 'EUR' }, { estimates: '0' }, { incomplete: '0' }, { basis: 'gross' }, { expenses: 'spread' }, { environment: 'production' }, { method: 'month' }];
  for (const params of asked) assert.deepEqual(rows(params), [expected], JSON.stringify(params));
  updateSettings(app, { view: { currency: 'EUR' } });
  assert.deepEqual(rows({}), [expected], 'with a currency chosen for everything');
  // What it had no use for is said, and nothing in the report claims that it was used.
  const doc = make(app, 'budgets', { currency: 'EUR', estimates: '0', basis: 'gross' });
  assert.ok(doc.notes.some((n) => n.text === 'Every budget counts in its own way, so this was not used: amounts before credits, leaving out estimates, currency.'), doc.notes.map((n) => n.text).join('\n'));
  assert.deepEqual([doc.options.basis, doc.options.estimates, doc.options.currency, tableOf(doc, 'rates')], ['net', true, null, undefined]);
  // A choice that is a filter still filters, also by a project that was merged into it.
  const { project: old } = createProject(app, { name: 'Old harbor' });
  mergeProjects(app, { from: [old], into: uidOf(app, 'Harbor') });
  assert.deepEqual([rows({ project: old }), rows({ provider: 'orbit' })], [[expected], []]);
});

test('what belongs to no project, with the days it was charged on', async () => {
  const app = await books();
  createExpense(app, { name: 'Domain', amount: '9', currency: 'USD', startsOn: '2026-12-08' });
  const doc = make(app, 'unassigned');
  assert.deepEqual(pick(tableOf(doc, 'unassigned').rows, 'provider', 'account', 'name', 'ref', 'net', 'first', 'last'), [['Fixed costs', '', 'Domain', '', '9', '2026-12-08', '2026-12-08'], ['Orbit', 'Studio', 'default', 'p4', '1', '2026-12-07', '2026-12-07']]);
  assert.deepEqual([figure(doc, 'unassigned'), figure(doc, 'share')], ['10', 19.8]); // 10 of 50.5
  // More was given back than charged. A part of that says nothing, so it is not there at all.
  const back = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p4', 'default')], entries: [charge('2026-12-02', 'p4', '-3'), charge('2026-12-04', 'p1', '-5')] } });
  assert.deepEqual(plainly(make(back, 'unassigned')).figures.map((f) => [f.id, f.value]), [['unassigned', '-8']]);
  // One source with two currencies: each has days of its own.
  const two = await withOrbit({ a: { name: 'Studio', sources: [project('p4', 'default')], entries: [charge('2026-12-02', 'p4', '1'), charge('2026-12-04', 'p4', '1'), charge('2026-12-06', 'p4', '3', { unit: 'EUR' })] } });
  assert.deepEqual(pick(tableOf(make(two, 'unassigned'), 'unassigned').rows, 'unit', 'net', 'first', 'last').sort(), [['EUR', '3', '2026-12-06', '2026-12-06'], ['USD', '2', '2026-12-02', '2026-12-04']]);
});

test('an account says whether nothing was charged or nothing is known', async () => {
  const app = await withOrbit({
    a: { name: 'Quiet', sources: [], entries: [] },
    b: { name: 'Patchy', sources: [], entries: [], covered: [{ from: '2026-12-01', to: '2026-12-03' }] },
    c: { name: 'Francs', sources: [project('p1', 'Harbor')], entries: [charge('2026-12-02', 'p1', '7', { unit: 'CHF' })] },
  });
  const says = () => Object.fromEntries(pick(tableOf(make(app, 'summary'), 'sources').rows, 'account', 'amounts'));
  assert.deepEqual(says(), { Quiet: 'No charges', Patchy: 'Nothing recorded', Francs: 'Reported' });
  updateSettings(app, { view: { currency: 'EUR' } });
  assert.deepEqual(says(), { Quiet: 'No charges', Patchy: 'Nothing recorded', Francs: 'Reported' }, 'a charge without an exchange rate is still a charge');
});

test('costs nobody could read are left empty in the revenue report, which is still made', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: daily('2026-11-01', '2026-11-30', 'p1', '2'), covered: [{ from: '2026-10-02', to: '2026-11-30' }] } }, { now: '2026-12-01T12:00:00Z' });
  matchProjects(app);
  createRevenue(app, { name: 'Sale', amount: '100', currency: 'USD', day: '2026-12-01', project: uidOf(app, 'Harbor') });
  createRevenue(app, { name: 'Tip', amount: '3', currency: 'USD', day: '2026-12-01', project: uidOf(app, 'Lantern') });
  const doc = make(app, 'revenue');
  assert.deepEqual(['net', 'cost', 'contribution', 'margin'].map((id) => figure(doc, id)), ['103', null, null, undefined]);
  assert.deepEqual(pick(tableOf(doc, 'projects').rows, 'project', 'net', 'cost', 'contribution', 'margin'), [['Lantern', '3', '0', '3', 100], ['Harbor', '100', null, null, null]]);
  assert.ok(doc.notes.some((n) => n.text === 'Where no costs are given they are not known, because their days could not be read.'));
  const [head, ...rows] = parseCsv(exportReport(app, 'revenue').body, ',');
  assert.deepEqual(rows.map((r) => [r[0].replace('\uFEFF', ''), r[head.indexOf('Tracked costs')], r[head.indexOf('Contribution')]]), [['Lantern', '0', '3'], ['Harbor', '', '']], 'an empty cell, not a zero');
});

test('nothing is expected without estimates, and nothing is compared with days before the first', async () => {
  const app = await books();
  const has = (params) => make(app, 'summary', params).figures.some((f) => f.id === 'expected');
  assert.deepEqual([has({}), has({ incomplete: '0' }), has({ estimates: '0' }), has({ class: 'reported' })], [true, true, false, false]);
  const compares = (doc) => Boolean(tableOf(doc, 'projects').note?.startsWith('Change compares Dec 1 to Dec 9, 2026 with Nov 1 to Nov 9, 2026.'));
  assert.equal(compares(make(app, 'summary')), true);
  const fresh = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-10', 'p1', '2'), covered: [{ from: '2026-12-01', to: '2026-12-10' }] } });
  const doc = make(fresh, 'summary');
  assert.deepEqual([tableOf(doc, 'projects').rows[0].change, compares(doc)], [null, false]);
});

test('lines of one day keep their order, so the code of a report stays the same', async () => {
  const app = await books();
  const came = (type, amount) => ({ day: '2026-12-03', type, unit: 'USD', amount, source: { kind: 'project', id: 'p1' } });
  app.answers.a.revenue = [came('income', '100'), came('fee', '3'), came('refund', '2')];
  await runSync(app);
  const doc = make(app, 'revenue');
  assert.deepEqual(pick(tableOf(doc, 'entries').rows, 'type', 'amount'), [['Payment fee', '-3'], ['Income', '100'], ['Refund', '-2']]);
  // The same three lines, stored the other way round.
  app.store.write(() => {
    const rows = app.store.all('SELECT * FROM revenue_days ORDER BY id DESC');
    app.store.run('DELETE FROM revenue_days');
    for (const { id, ...row } of rows) app.store.insert('revenue_days', row);
  });
  assert.equal(make(app, 'revenue').code, doc.code);
});

test('a reporting currency shows the rates it used and what it could not convert', async () => {
  const app = await books();
  createExpense(app, { name: 'Hosting', amount: '20', currency: 'EUR', startsOn: '2026-12-04' });
  createExpense(app, { name: 'Office', amount: '7', currency: 'CHF', startsOn: '2026-12-04' });
  const own = make(app, 'summary');
  assert.deepEqual([figure(own, 'net'), figure(own, 'net', 'EUR'), figure(own, 'net', 'CHF')], ['41.5', '20', '7'], 'nothing is added up across currencies');
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-01', rate: '1.1' });
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  const doc = make(app, 'summary');
  assert.equal(figure(doc, 'net'), '63.5'); // 41.5 + 22
  assert.deepEqual(pick(tableOf(doc, 'rates').rows, 'unit', 'original', 'to', 'converted', 'first', 'last'), [['EUR', '20', 'USD', '22', '2026-12-01', '2026-12-01']]);
  assert.ok(doc.notes.some((n) => n.text === '7.00 CHF has no exchange rate and is in no total.'));
  const [head, ...lines] = parseCsv(exportReport(app, 'records').body, ',');
  const hosting = Object.fromEntries(head.map((h, i) => [h.replace('\uFEFF', ''), lines.find((l) => l[8] === 'Hosting')[i]]));
  assert.deepEqual([hosting.Unit, hosting.Amount, hosting['Original currency'], hosting['Original amount'], hosting['Exchange rate'], hosting['Rate of']], ['USD', '22', 'EUR', '20', '1.1', '2026-12-01']);
  // The user can still ask for the originals.
  assert.equal(figure(make(app, 'summary', { currency: 'none' }), 'net', 'EUR'), '20');
});

test('files: text a spreadsheet would run stays text, names keep their letters', async () => {
  const app = await withOrbit({ a: { name: '=HYPERLINK("x")', sources: [project('p1', '東京, "Harbor"'), project('p2', '+1')], entries: [charge('2026-12-02', 'p1', '1.000000001', { item: '@sum' }), charge('2026-12-03', 'p2', '-0.5', { kind: 'refund' })] } });
  matchProjects(app);
  const file = exportReport(app, 'records', { month: '2026-12' });
  assert.equal(file.type, 'text/csv; charset=utf-8');
  assert.ok(file.body.startsWith('\uFEFFDate,Provider,Account,'));
  const rows = parseCsv(file.body, ',').slice(1);
  assert.deepEqual(rows.map((l) => [l[0], l[2], l[3], l[8], l[12]]), [['2026-12-02', `'=HYPERLINK("x")`, '東京, "Harbor"', "'@sum", '1.000000001'], ['2026-12-03', `'=HYPERLINK("x")`, "'+1", 'model-x', '-0.5']]);
  const providers = exportReport(app, 'providers', { month: '2026-12', table: 'items' });
  assert.equal(providers.name, 'costwire-providers-items-2026-12.csv');
  assert.throws(() => exportReport(app, 'providers', { table: 'nope' }), /no table "nope". It has: accounts, items, sources/);
  assert.throws(() => exportReport(app, 'providers', { format: 'xls' }), /csv or json/);
});

test('JSON holds the whole report in exact amounts, and the code only changes with the content', async () => {
  const app = await books();
  const file = exportReport(app, 'projects', { format: 'json', month: '2026-11' });
  const doc = JSON.parse(file.body);
  assert.deepEqual([file.name, doc.report, doc.period.from, doc.tables[0].rows[0].net], ['costwire-projects-2026-11.json', 'projects', '2026-11-01', '42']);
  app.at('2026-12-11T09:30:00Z');
  const later = JSON.parse(exportReport(app, 'projects', { format: 'json', month: '2026-11' }).body);
  assert.notEqual(later.generatedAt, doc.generatedAt);
  assert.equal(later.code, doc.code);
  const { project: atlas } = createProject(app, { name: 'Atlas' });
  assign(app, { items: [`source:${app.store.get("SELECT id FROM sources WHERE ref = 'p1'").id}`], to: [{ project: atlas }] });
  assert.notEqual(report(app, 'projects', { month: '2026-11' }).code, doc.code);
});

test('every report works on an empty CostWire and for a period that has not begun', async () => {
  const app = await withOrbit({});
  for (const kind of Object.keys(REPORTS)) {
    const doc = report(app, kind);
    assert.ok(doc.tables.every((t) => t.rows.length === 0), kind);
    assert.ok(exportReport(app, kind).body.length > 1);
  }
  const full = await books();
  for (const kind of Object.keys(REPORTS)) {
    const doc = report(full, kind, { month: '2027-03' });
    if (kind !== 'expenses') assert.equal(doc.figures.filter((f) => typeof f.value === 'bigint' && f.value !== 0n && f.id !== 'expected').length, 0, kind);
    assert.ok(doc.notes.some((n) => /not started/.test(n.text)), kind);
  }
});

test('a page asks for the first rows only, and is told how many there are', async () => {
  const app = await books();
  const whole = report(app, 'records', {});
  const [lines] = whole.tables;
  assert.ok(lines.rows.length > 5);
  const page = reportPage(app, 'records', { rows: '5' });
  assert.deepEqual([page.tables[0].rows.length, page.tables[0].count], [5, lines.rows.length]);
  assert.deepEqual(plainly(page.tables[0].rows), plainly(lines.rows.slice(0, 5)));
  assert.deepEqual(plainly([page.tables[0].totals, page.figures]), plainly([lines.totals, whole.figures]), 'totals are of every row, not of those that are shown');
  // The code stands for every line. Where some were not even looked at there is none.
  assert.equal(page.code, null);
  assert.equal(reportPage(app, 'summary', { rows: '1' }).code, report(app, 'summary', {}).code);
  for (const rows of [undefined, '500']) {
    const full = reportPage(app, 'records', { rows });
    assert.ok(full.tables.every((t) => t.rows.length === t.count));
    assert.equal(full.code, whole.code);
  }
  for (const rows of ['0', '-1', 'many']) assert.throws(() => reportPage(app, 'records', { rows }), { field: 'rows' });
});
