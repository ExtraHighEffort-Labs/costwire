// Charges from files: what counts, what is asked, and how a file goes away again.

import test from 'node:test';
import assert from 'node:assert/strict';
import { addBalanceEvent, answerIdentity, connect, eraseAccount, joinAccounts, openQuestions, removeBalanceEvent, updateAccount } from '../../src/app/accounts.mjs';
import { accountPage, listAccounts } from '../../src/app/accounts-view.mjs';
import { createBudget } from '../../src/app/budgets.mjs';
import { importCharges, listImports, planImport, providerOf, turnImport } from '../../src/app/imports.mjs';
import { matchProjects } from '../../src/app/projects.mjs';
import { report } from '../../src/app/reports.mjs';
import { explainRecord, records, spend } from '../../src/app/spend.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { dollars, spent, testApp } from '../helpers/app.mjs';
import { folder } from '../helpers/cli.mjs';
import { charge, daily, plainly, project, withOrbit } from '../helpers/scenes.mjs';

const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const csv = (rows, head = 'Date,Description,Project,Cost,Currency') => `${head}\n${rows.map((r) => r.join(',')).join('\n')}\n`;
const NOV = csv([
  ['2026-11-01', 'Server CX22', 'inkwren', '4.51', 'EUR'],
  ['2026-11-01', 'Backup', 'inkwren', '0.90', 'EUR'],
  ['2026-11-15', 'Server CX32', 'kitebook', '7.40', 'EUR'],
  ['2026-11-30', 'VAT 19%', '', '2.43', 'EUR'],
  ['2026-11-30', 'Promo credit', '', '-5.00', 'EUR'],
]);
const euros = (app, range, more) => spent(app, { ...range, unit: 'EUR', ...more });
const status = (app, name) => app.store.get('SELECT status FROM accounts WHERE name = ?', name)?.status;
const hetzner = (app, text = NOV, more = {}) => importCharges(app, { text, file: 'hetzner-11.csv', service: 'Hetzner', ...more });

test('the bill of a service without a connection is counted, line by line', async () => {
  const app = testApp();
  const plan = plainly(planImport(app, { text: NOV, file: 'hetzner-11.csv', service: 'Hetzner' }));
  assert.deepEqual(plan.ask, []);
  assert.deepEqual(plan.use, { day: 0, item: 1, source: 2, amount: 3, currency: 4 });
  assert.deepEqual(plan.totals, [{ unit: 'EUR', amount: '10.24', lines: 5 }]);
  assert.deepEqual([plan.first, plan.last, plan.count, plan.provider, plan.service, plan.settings.currencyFrom], ['2026-11-01', '2026-11-30', 5, 'own:Hetzner', 'Hetzner', 'column']);
  assert.deepEqual(plan.sources, { kind: 'project', names: ['inkwren', 'kitebook'], count: 2 });
  assert.deepEqual(plan.sample.map((l) => [l.line, l.kind, l.amount]), [[2, 'usage', '4.51'], [3, 'usage', '0.9'], [4, 'usage', '7.4'], [5, 'tax', '2.43'], [6, 'credit', '-5']]);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 0, 'looking changes nothing');

  const done = await hetzner(app);
  assert.deepEqual([done.created, done.lines, done.from, done.to], [true, 5, '2026-11-01', '2026-11-30']);
  assert.equal(euros(app, NOVEMBER), '10.24');
  const [account] = listAccounts(app);
  assert.deepEqual([account.name, account.providerName, account.provider, account.state, account.credential, account.about], ['Hetzner', 'Hetzner', 'own:Hetzner', 'file', null, null]);
  assert.deepEqual(account.files, { count: 1, from: '2026-11-01', to: '2026-11-30' });

  // Tax and credits keep their meaning.
  const { units } = spend(app, { month: '2026-11' });
  assert.deepEqual(plainly(units[0].total), { gross: '15.24', credits: '-5', net: '10.24', classes: { manual: '15.24' } });
});

test('one line leads back to its place in the file', async () => {
  const app = testApp();
  await hetzner(app, csv([
    ['2026-11-01', 'Traffic', 'inkwren', '1.10', 'EUR'], ['2026-11-01', 'Server', 'inkwren', '4.00', 'EUR'], ['2026-11-01', 'Traffic', 'inkwren', '0.15', 'EUR'], ['2026-11-01', 'Requests', 'inkwren', '0.00012345678', 'EUR'],
  ]));
  const lines = records(app, { month: '2026-11' }).records;
  const about = (item) => explainRecord(app, lines.find((l) => l.item === item).id);
  const { file, at, ...place } = about('Traffic').file;
  assert.deepEqual([file, at, place], ['hetzner-11.csv', '2026-12-10T12:00:00.000Z', { id: 1, line: 2, lines: 2 }]);
  assert.equal(plainly(about('Traffic')).amount, '1.25', 'two lines alike are one charge');
  assert.deepEqual([about('Server').file.line, about('Server').file.lines, about('Server').raw, about('Server').readAt], [3, 1, null, '2026-12-10T12:00:00.000Z']);
  assert.deepEqual([plainly(about('Requests')).amount, about('Requests').raw], ['0.000123457', '0.00012345678'], 'more decimals than are counted with are kept as they were written');
  assert.equal(about('Server').coverage.state, 'complete');
});

test('taking a file out leaves nothing behind, and putting it back brings all of it', async () => {
  const app = testApp();
  const { id } = await hetzner(app);
  const before = app.store.all('SELECT day, item, unit, amount, kind FROM entries ORDER BY day, item').map((r) => ({ ...r }));

  const out = await turnImport(app, id);
  assert.equal(out.undoneAt, '2026-12-10T12:00:00.000Z');
  assert.equal(euros(app, NOVEMBER), '0');
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM entries').n + app.store.get('SELECT COUNT(*) AS n FROM coverage').n, 0);
  assert.equal(status(app, 'Hetzner'), 'archived', 'a service without files is out of the way');

  await turnImport(app, id, { back: true });
  assert.deepEqual(app.store.all('SELECT day, item, unit, amount, kind FROM entries ORDER BY day, item').map((r) => ({ ...r })), before);
  assert.equal(status(app, 'Hetzner'), 'file');
  await assert.rejects(turnImport(app, 99), { code: 'not_found' });
});

test('a later file takes the place of an earlier one for its days, or is added to it', async () => {
  const app = testApp();
  const first = await hetzner(app);
  // The final invoice for the second half of the month.
  const final = csv([['2026-11-15', 'Server CX32', 'kitebook', '8.00', 'EUR'], ['2026-11-30', 'VAT 19%', '', '2.00', 'EUR']]);
  const plan = planImport(app, { text: final, file: 'final.csv', service: 'hetzner' });
  assert.equal(plan.account.name, 'Hetzner', 'found again however it is written');
  assert.deepEqual(plan.earlier.map((f) => f.file), ['hetzner-11.csv']);
  const second = await hetzner(app, final, { file: 'final.csv' });
  assert.equal(euros(app, NOVEMBER), '15.41', '4.51 + 0.90 of the first file, 8 + 2 of the second');

  // Something that was billed on its own.
  const extra = await hetzner(app, csv([['2026-11-15', 'Domain', 'kitebook', '3.00', 'EUR']]), { file: 'domain.csv', mode: 'add' });
  assert.equal(euros(app, NOVEMBER), '18.41');
  assert.deepEqual(plainly(listImports(app)).map((f) => [f.file, f.mode, f.totals[0].amount, f.replacedBy]), [['domain.csv', 'add', '3', null], ['final.csv', 'replace', '10', null], ['hetzner-11.csv', 'replace', '10.24', null]]);

  // Without the one in the middle, the first one counts again on those days.
  await turnImport(app, second.id);
  assert.equal(euros(app, NOVEMBER), '13.24');
  await turnImport(app, extra.id);
  assert.equal(euros(app, NOVEMBER), '10.24');

  // The second one says nothing about the first half. Without the first one nobody knows it.
  const known = () => app.store.get('SELECT MIN(day) AS first, MAX(day) AS last, COUNT(*) AS n FROM coverage');
  await turnImport(app, second.id, { back: true });
  await turnImport(app, first.id);
  assert.equal(euros(app, NOVEMBER), '10');
  assert.deepEqual({ ...known() }, { first: '2026-11-15', last: '2026-11-30', n: 16 });
  await turnImport(app, first.id, { back: true });
  assert.equal(euros(app, NOVEMBER), '15.41');
  assert.deepEqual({ ...known() }, { first: '2026-11-01', last: '2026-11-30', n: 30 });
});

test('a file made today counts for today as far as it goes', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  await hetzner(app, csv([['2026-12-09', 'Server', 'a', '4.00', 'EUR'], ['2026-12-10', 'Server', 'a', '1.50', 'EUR']]));
  assert.equal(euros(app, DECEMBER), '5.5');
  assert.deepEqual(app.store.all('SELECT day, state FROM coverage ORDER BY day DESC LIMIT 2').map((r) => [r.day, r.state]), [['2026-12-10', 'complete'], ['2026-12-09', 'complete']]);
});

test('the same file does not count twice', async () => {
  const app = testApp();
  const { id } = await hetzner(app);
  const seen = (more) => { const { already } = planImport(app, { text: NOV, service: 'Hetzner', ...more }); return already && [already.id, already.same]; };
  assert.deepEqual([seen(), seen({ columns: { source: null } }), seen({ from: '2026-11-01', to: '2026-11-15' })], [[id, true], [id, false], [id, false]]);
  await assert.rejects(hetzner(app), { code: 'already', message: 'This file is counted already.' });
  await assert.rejects(hetzner(app, NOV, { mode: 'add' }), { code: 'already' });
  assert.equal(euros(app, NOVEMBER), '10.24');

  // Understood differently, it takes its own place.
  const again = await hetzner(app, NOV, { columns: { source: null } });
  assert.equal(euros(app, NOVEMBER), '10.24');
  assert.deepEqual(listImports(app).map((f) => [f.id, Boolean(f.undoneAt)]), [[again.id, false], [id, true]]);
  // Once it is out, it can be read again.
  await turnImport(app, again.id);
  await hetzner(app);
  assert.equal(euros(app, NOVEMBER), '10.24');
});

test('the same file does not count twice either when two CostWires read it at the same moment', async (t) => {
  const open = [];
  t.after(() => Promise.all(open.map((app) => app.close()))); // before their folder is removed
  const dir = folder(t, 'files');
  const [one, two] = [testApp({ dataDir: dir }), testApp({ dataDir: dir })];
  open.push(one, two);
  // The second one has read the file and is about to write, when the first one is done.
  const write = two.store.write.bind(two.store);
  let first;
  two.store.write = (...args) => {
    two.store.write = write;
    first = hetzner(one);
    return write(...args);
  };
  await assert.rejects(hetzner(two), { code: 'already' });
  await first;
  assert.equal(euros(two, NOVEMBER), '10.24');
  assert.equal(listImports(two).length, 1);
});

test('the same file is about the same days as the first time', async () => {
  const app = testApp();
  const part = csv([['2026-11-03', 'Server', 'a', '4.00', 'EUR']]);
  await hetzner(app, part, { from: '2026-11-01', to: '2026-11-30' });
  const second = planImport(app, { text: part, service: 'Hetzner' });
  assert.deepEqual([second.from, second.to, second.whole, second.already.same], ['2026-11-01', '2026-11-30', null, true]);
});

test('what a file leaves open is asked, never guessed', async () => {
  const app = testApp();
  const open = (text, more = {}) => planImport(app, { text, service: 'Hetzner', ...more });

  const dates = 'Date;Item;Amount\n03/04/2026;Server;€4,50\n05/04/2026;Server;€4,50\n';
  assert.deepEqual(open(dates).ask, ['dayFirst']);
  assert.deepEqual(open(dates).dates, { text: '03/04/2026', monthFirst: '2026-03-04', dayFirst: '2026-04-03' });
  await assert.rejects(hetzner(app, dates), { code: 'open', field: 'dayFirst' });
  assert.equal(open(dates, { dayFirst: true }).first, '2026-04-03');
  assert.deepEqual([open(dates, { dayFirst: true }).ask, open(dates, { dayFirst: true }).dates.text], [[], '03/04/2026'], 'the answer can still be changed');
  assert.deepEqual(open('Date;Item;Amount\n05/05/2026;Server;€4,50\n').ask, [], 'the fifth of May either way');

  const amounts = 'Date;Item;Amount\n2026-11-03;Server;1.234\n2026-11-04;Server;2.500\n';
  assert.deepEqual(open(amounts).ask, ['decimal', 'currency']);
  assert.deepEqual(plainly(open(amounts).amounts), { text: '1.234', point: '1.234', comma: '1234' });
  assert.deepEqual(plainly(open(amounts, { decimal: ',', currency: 'EUR' }).totals), [{ unit: 'EUR', amount: '3734', lines: 2 }]);

  assert.deepEqual(planImport(app, { text: NOV }).ask, ['service']);
  assert.deepEqual(open('when,who\n2026-11-03,3\n').ask, ['currency'], 'names nobody knows, but only one number');
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM imports').n, 0);
});

test('the currency comes from the column, the sign or the name, and a choice wins over a sign', () => {
  const app = testApp();
  const plan = (text, more) => plainly(planImport(app, { text, service: 'Hetzner', ...more }));
  const totals = (text, more) => { const p = plan(text, more); return [p.totals.map((t) => `${t.amount} ${t.unit}`), p.settings.currencyFrom]; };
  assert.deepEqual(totals('Date,Cost,Currency\n2026-11-03,1.50,EUR\n2026-11-03,2,USD\n2026-11-04,1,EUR\n'), [['2.5 EUR', '2 USD'], 'column']);
  assert.deepEqual(totals('Date,Cost\n2026-11-03,$1.50\n'), [['1.5 USD'], 'amounts']);
  assert.deepEqual(totals('Date,Cost\n2026-11-03,$1.50\n', { currency: 'cad' }), [['1.5 CAD'], 'given']);
  assert.deepEqual(totals('Date,Cost (GBP)\n2026-11-03,1.50\n'), [['1.5 GBP'], 'name']);
  const odd = plan('Date,Cost,Currency\n2026-11-03,1.50,EUR\n2026-11-04,1.50,credits\n');
  assert.deepEqual(odd.rejected, [{ line: 3, why: '“credits” is not a currency.' }]);
});

test('lines that cannot be read are listed, and the rest still counts', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const text = csv([['2026-11-03', 'Server', 'a', '4.00', 'EUR'], ['soon', 'Server', 'a', '4.00', 'EUR'], ['2026-11-04', 'Server', 'a', 'free', 'EUR'], ['2026-11-05', 'Server', 'a', '', 'EUR'],
    ['2026-12-24', 'Server', 'a', '4.00', 'EUR'], ['2026-11-06', 'Server', 'a', '0.00', 'EUR'], ['', 'thank you', '', '', ''], ['', 'Total', '', '4.00', 'EUR']]);
  const plan = plainly(planImport(app, { text, service: 'Hetzner' }));
  assert.deepEqual(plan.rejected, [
    { line: 3, why: '“soon” is not a date.' }, { line: 4, why: '“free” is not an amount.' }, { line: 5, why: 'No amount.' }, { line: 6, why: '2026-12-24 is still to come.' }, { line: 9, why: 'No date. It may be a total.' },
  ]);
  assert.deepEqual(plan.left, { empty: 1, zero: 1, outside: 0, stated: 0 });
  assert.deepEqual(plan.totals, [{ unit: 'EUR', amount: '4', lines: 1 }]);
  await hetzner(app, text);
  const [file] = listImports(app);
  assert.deepEqual([file.lines, file.rejectedCount, file.rejected.length], [1, 5, 5]);
});

test('money paid in does not count next to what it was used for', async () => {
  const app = testApp();
  const both = csv([['2026-11-01', 'Credit purchase', '', '50.00', 'USD'], ['2026-11-03', 'Requests', '', '1.25', 'USD'], ['2026-11-04', 'Payment received', '', '-50.00', 'USD'], ['2026-11-05', 'Refund', '', '-0.25', 'USD']]);
  const plan = plainly(planImport(app, { text: both, service: 'Tidepool' }));
  assert.deepEqual([plan.settings.purchases, plan.memo.lines, plan.memo.buying, plan.totals], ['leave', 2, 1, [{ unit: 'USD', amount: '1', lines: 2 }]]);
  await importCharges(app, { text: both, service: 'Tidepool' });
  assert.equal(spent(app, NOVEMBER), '1');
  // A list of invoices has nothing else in it.
  const only = csv([['2026-11-01', 'Credit purchase', '', '50.00', 'USD'], ['2026-11-20', 'Top-up', '', '20.00', 'USD']]);
  assert.deepEqual(plainly(planImport(app, { text: only, service: 'Brightgate' })).totals, [{ unit: 'USD', amount: '70', lines: 2 }]);
  // And the choice is the user's.
  assert.deepEqual(plainly(planImport(app, { text: both, service: 'Tidepool', purchases: 'count' })).totals, [{ unit: 'USD', amount: '51', lines: 3 }]);
});

test('the days a file is about can be wider than its lines, or narrower', async () => {
  const app = testApp();
  const text = csv([['2026-11-03', 'Server', 'a', '4.00', 'EUR'], ['2026-11-20', 'Server', 'a', '5.00', 'EUR']]);
  assert.deepEqual(planImport(app, { text, service: 'Hetzner' }).whole, { from: '2026-11-01', to: '2026-11-30' });
  await hetzner(app, text, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(spend(app, { month: '2026-11' }).coverage, [], 'every day of the month is known');
  assert.equal(euros(app, NOVEMBER), '9');
  const part = planImport(app, { text, service: 'Other', from: '2026-11-10', to: '2026-11-30' });
  assert.deepEqual([part.count, part.left.outside], [1, 1]);
  assert.throws(() => planImport(app, { text, service: 'Other', from: '2026-11-30', to: '2026-11-10' }), { field: 'from' });
  assert.throws(() => planImport(app, { text, service: 'Other', to: '2026-12-31' }), { field: 'to' });
  assert.equal(planImport(app, { text, service: 'Other', from: '2026-10-01', to: '2026-10-31' }).problem, 'No line of this file is about these days.');
});

test('days a provider has answered for are never counted from a file as well', async () => {
  const app = await withOrbit({ a: { name: 'Orbit', sources: [project('p1', 'inkwren')], entries: daily('2026-11-20', '2026-12-10', 'p1', '1.00') } });
  // Orbit was read back to October 12. The file goes further back.
  const text = csv([['2026-10-05', 'Old months', 'inkwren', '7.00', 'USD'], ['2026-11-25', 'Twice', 'inkwren', '9.00', 'USD']]);
  const uid = app.uids.a;
  const plan = plainly(planImport(app, { text, account: uid }));
  assert.deepEqual([plan.left.stated, plan.count, plan.totals], [1, 1, [{ unit: 'USD', amount: '7', lines: 1 }]]);
  await importCharges(app, { text, account: uid, file: 'orbit.csv' });
  assert.equal(spent(app, { from: '2026-10-01', to: '2026-12-31' }), '28');
  assert.equal(app.store.get("SELECT COUNT(*) AS n FROM sources WHERE name = 'inkwren'").n, 1, 'the project is the one the provider named');
  assert.equal(app.store.get("SELECT status FROM accounts WHERE uid = ?", uid).status, 'active');

  const all = planImport(app, { text: csv([['2026-11-25', 'Twice', 'inkwren', '9.00', 'USD']]), account: uid });
  assert.equal(all.problem, 'Orbit has already said what was spent on these days, so nothing in this file would count.');
});

test('when a provider answers later, its figures take the place of the file’s', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  await importCharges(app, { text: csv([['2026-08-05', 'August', '', '7.00', 'USD'], ['2026-11-25', 'November', '', '9.00', 'USD']]), service: 'orbit', file: 'orbit.csv' });
  assert.equal(app.store.get('SELECT provider FROM accounts').provider, 'orbit', 'a name CostWire knows is that provider');

  app.answers.a = { identity: { id: 'org_a', label: 'Orbit Ltd' }, sources: [project('p1', 'inkwren')], entries: daily('2026-11-20', '2026-12-09', 'p1', '1.00') };
  await assert.rejects(connect(app, { provider: 'orbit', values: { key: 'a' } }), (err) => err.code === 'question' && err.ask.kind === 'from_files' && /charges you added from files/.test(err.message));
  await connect(app, { provider: 'orbit', values: { key: 'a' }, answer: 'same' });
  await runSync(app);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 1);
  assert.equal(spent(app, { from: '2026-08-01', to: '2026-12-31' }), '27', '7 from the file, 20 from the provider');
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM revisions').n, 0, 'the provider did not change its mind');

  // Taking the file out changes only the days that were its own.
  await turnImport(app, 1);
  assert.equal(spent(app, { from: '2026-08-01', to: '2026-12-31' }), '20');
  assert.equal(status(app, 'Orbit'), 'active');
});

test('a file knows more about a day than a falling balance does', async () => {
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  app.answers.w = dollars('100');
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' } });
  // What the bill of another account says about the same days makes no difference.
  app.answers.o = { identity: { id: 'org_1' }, entries: ['2026-12-01', '2026-12-02'].map((day) => ({ day, item: 'model-a', unit: 'EUR', amount: '1' })) };
  await connect(app, { provider: 'orbit', values: { key: 'o' } });
  await runSync(app);
  for (const [at, left] of [['2026-12-02T00:00:00Z', '90'], ['2026-12-03T00:00:00Z', '85'], ['2026-12-03T12:00:00Z', '84']]) {
    app.answers.w = dollars(left);
    await runSync(app.at(at));
  }
  assert.equal(spent(app, DECEMBER), '16');
  const text = csv([['2026-12-01', 'model-a', 'inkwren', '6.20', 'USD'], ['2026-12-01', 'model-b', 'kitebook', '3.10', 'USD'], ['2026-12-02', 'model-a', 'inkwren', '5.05', 'USD'], ['2026-12-03', 'model-a', 'inkwren', '0.40', 'USD']]);
  const plan = plainly(planImport(app, { text, account }));
  assert.deepEqual([plan.count, plan.left.stated], [3, 1], 'today is not over, so the balance keeps it');
  const { id } = await importCharges(app, { text, account, file: 'wallet.csv' });
  assert.equal(spent(app, DECEMBER), '15.35', '9.30 and 5.05 from the file, 1 measured today');

  // The next reading leaves the days of the file alone.
  app.answers.w = dollars('80');
  await runSync(app.at('2026-12-04T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '19.35');
  // So does an entry about the balance, although it explains what was measured on one of them.
  const about = () => app.store.all("SELECT c.day, c.state, c.reason FROM coverage c JOIN accounts a ON a.id = c.account_id WHERE a.uid = ? AND c.day < '2026-12-03' ORDER BY c.day", account).map((r) => [r.day, r.state, r.reason]);
  const entry = addBalanceEvent(app, account, { kind: 'top_up', amount: '1', unit: 'USD', at: '2026-12-01T12:00:00Z' });
  assert.equal(spent(app, DECEMBER), '19.35');
  assert.deepEqual(about(), [['2026-12-01', 'complete', 'file'], ['2026-12-02', 'complete', 'file']]);
  removeBalanceEvent(app, account, entry);
  await turnImport(app, id);
  assert.equal(spent(app, DECEMBER), '20', 'and without the file the balance speaks for them again');
});

test('a file next to a bill and a balance adds what is in the file, and nothing else', async () => {
  // Orbit says what was spent, and what is left. The balance is not spend a second time.
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  const says = (left, amount) => ({ identity: { id: 'org_1' }, readings: dollars(left), entries: [{ day: '2026-12-01', item: 'model-a', unit: 'USD', amount }] });
  app.answers.o = says('50', '0');
  const { account } = await connect(app, { provider: 'orbit', values: { key: 'o' } });
  await runSync(app);
  app.answers.o = says('40', '9.80');
  await runSync(app.at('2026-12-02T12:00:00Z'));
  assert.equal(spent(app, DECEMBER), '9.8');
  // Older than what the provider still tells.
  const text = csv([['2026-08-10', 'model-a', 'inkwren', '3.00', 'USD']]);
  const { id } = await importCharges(app, { text, account, file: 'august.csv' });
  assert.deepEqual([spent(app, { from: '2026-08-01', to: '2026-08-31' }), spent(app, DECEMBER)], ['3', '9.8']);
  await turnImport(app, id);
  assert.deepEqual([spent(app, { from: '2026-08-01', to: '2026-08-31' }), spent(app, DECEMBER)], ['0', '9.8']);
});

test('a name that is connected already is asked about', async () => {
  const app = await withOrbit({ a: { name: 'Orbit', sources: [project('p1', 'inkwren')], entries: [charge('2026-12-01', 'p1', '1')] } });
  assert.deepEqual(planImport(app, { text: NOV, service: 'ORBIT' }).twins.map((t) => t.name), ['Orbit']);
  await assert.rejects(importCharges(app, { text: NOV, service: 'Orbit' }), (err) => err.code === 'twin' && err.status === 409 && err.ask.accounts[0].key === app.uids.a);
  const done = await importCharges(app, { text: NOV, service: 'Orbit', apart: true });
  assert.equal(done.created, true);
  assert.deepEqual(listAccounts(app).map((a) => [a.name, a.provider, a.state]), [['Orbit', 'orbit', 'ok'], ['Orbit 2', 'orbit', 'file']]);
  // The next file for it goes to the same place.
  assert.equal(planImport(app, { text: NOV, service: 'Orbit 2' }).account.name, 'Orbit 2');
});

test('the next file of the same kind is read like the last one', async () => {
  const app = testApp();
  const text = (month) => `Tag;Was;Euro\n01/${month}/2026;Server;4,50\n02/${month}/2026;Server;1.234\n`;
  assert.deepEqual(planImport(app, { text: text('10'), service: 'Kellerhost' }).ask, ['dayFirst', 'currency']);
  await importCharges(app, { text: text('10'), service: 'Kellerhost', file: 'october.csv', dayFirst: true, decimal: ',', currency: 'EUR' });
  const plan = plainly(planImport(app, { text: text('11'), file: 'november.csv' }));
  assert.deepEqual([plan.ask, plan.account.name, plan.like.file, plan.settings.dayFirst, plan.settings.currency], [[], 'Kellerhost', 'october.csv', true, 'EUR']);
  assert.deepEqual([plan.first, plan.totals], ['2026-11-01', [{ unit: 'EUR', amount: '1238.5', lines: 2 }]]);
  assert.equal(plan.dates.text, '01/11/2026', 'what was remembered can be looked at');
  // A name that was taken out again is asked for, and not filled in once more.
  const nobody = planImport(app, { text: text('11'), service: '' });
  assert.deepEqual([nobody.ask, nobody.account, nobody.settings.dayFirst], [['service'], null, true]);
});

test('a file that only lists payments says so', async () => {
  const app = testApp();
  const text = csv([['2026-11-04', 'Payment received', '', '-50.00', 'USD'], ['2026-11-20', 'Payment received', '', '-20.00', 'USD']]);
  const plan = planImport(app, { text, service: 'Tidepool' });
  assert.deepEqual([plan.count, plan.sample, plan.problem], [0, [], 'This file only lists what was paid. CostWire needs the charges that were paid for.']);
  await assert.rejects(importCharges(app, { text, service: 'Tidepool' }), { message: plan.problem });
});

test('projects are matched as after a sync', async () => {
  const app = testApp();
  app.afterSync = () => matchProjects(app);
  await hetzner(app);
  const by = spend(app, { month: '2026-11', group: 'project' }).rows.map((r) => [r.name, plainly(r.units[0].total.net)]);
  assert.deepEqual(by, [['kitebook', '7.4'], ['inkwren', '5.41'], ['Unassigned', '-2.57']]);
});

test('the days after the last file are unknown for as long as another file can be expected', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  await hetzner(app, NOV);
  const [gap] = spend(app, { period: 'month' }).coverage;
  assert.deepEqual([gap.name, gap.never, gap.gaps], ['Hetzner', false, [{ from: '2026-12-01', to: '2026-12-09', state: 'unfiled', reason: 'no_reading' }]]);
  assert.match(report(app, 'providers', { period: 'month' }).notes.map((n) => n.text).join('\n'), /^Hetzner, not in a file: Dec 1 to Dec 9, 2026\.$/m);
  // November against December would show a saving that is only a file nobody has read yet.
  assert.equal(spend(app, { period: 'month' }).units.find((u) => u.unit === 'EUR')?.compare ?? null, null);
  // Half a year later it is history, and not a gap in every month since.
  assert.deepEqual(spend(app.at('2027-05-10T12:00:00Z'), { period: 'month' }).coverage, []);
  // No forecast is made up from bills that come once a month.
  assert.equal(euros(app.at('2026-12-10T12:00:00Z'), DECEMBER, { forecast: true }), '0');
});

test('a service can be renamed, archived and erased like any account', async () => {
  const app = testApp();
  const { account } = await hetzner(app);
  createBudget(app, { scope: 'provider', target: 'own:Hetzner', amount: '20', currency: 'EUR', period: 'month' });
  updateAccount(app, account, { name: 'Hetzner Cloud' });
  assert.deepEqual([accountPage(app, account).providerName, app.store.get('SELECT target FROM budgets').target], ['Hetzner Cloud', 'own:Hetzner Cloud']);
  updateAccount(app, account, { archived: true });
  assert.equal(status(app, 'Hetzner Cloud'), 'archived');
  updateAccount(app, account, { archived: false });
  assert.equal(status(app, 'Hetzner Cloud'), 'file');
  await eraseAccount(app, account, { confirm: 'Hetzner Cloud' });
  assert.equal(['accounts', 'imports', 'import_lines', 'entries', 'coverage'].reduce((n, t) => n + app.store.get(`SELECT COUNT(*) AS n FROM ${t}`).n, 0), 0);
});

test('without any file that counts, a service stays in the archive', async () => {
  const app = testApp();
  const { id, account } = await hetzner(app);
  await turnImport(app, id);
  assert.throws(() => updateAccount(app, account, { archived: false }), /^UserError: None of its files counts right now\. Put one back, or read another\.$/);
  assert.equal(status(app, 'Hetzner'), 'archived');
  await turnImport(app, id, { back: true });
  assert.equal(status(app, 'Hetzner'), 'file');
});

test('files move along when two accounts turn out to be one', async () => {
  const app = await withOrbit({ a: { name: 'Orbit', sources: [project('p1', 'inkwren')], entries: daily('2026-12-01', '2026-12-10', 'p1', '1.00') } });
  const { account, id } = await importCharges(app, { text: csv([['2026-09-05', 'Before', 'inkwren', '7.00', 'USD'], ['2026-12-05', 'Both', 'inkwren', '1.00', 'USD']]), service: 'Orbital', file: 'old.csv' });
  assert.equal(spent(app, { from: '2026-09-01', to: '2026-12-31' }), '18', 'December 5 is in both');
  await joinAccounts(app, { from: account, into: app.uids.a });
  assert.equal(spent(app, { from: '2026-09-01', to: '2026-12-31' }), '17');
  assert.deepEqual(accountPage(app, app.uids.a).imports.map((f) => [f.id, f.account.name]), [[id, 'Orbit']]);
  assert.equal(app.store.get("SELECT COUNT(*) AS n FROM sources WHERE name = 'inkwren'").n, 2, 'one with an id, one with a name');
  await turnImport(app, id);
  assert.equal(spent(app, { from: '2026-09-01', to: '2026-12-31' }), '10');
});

test('a key from the environment next to files of the same provider raises the question', async () => {
  const app = testApp({ env: { ORBIT_KEY: 'a' } });
  await importCharges(app, { text: csv([['2026-12-05', 'Both', '', '1.00', 'USD']]), service: 'Orbit', file: 'old.csv' });
  app.answers.a = { identity: { id: 'org_a', label: 'Orbit Ltd' }, sources: [project('p1', 'inkwren')], entries: daily('2026-12-01', '2026-12-10', 'p1', '1.00') };
  const { adoptEnvironment } = await import('../../src/app/accounts.mjs');
  adoptEnvironment(app);
  await runSync(app);
  const [q] = openQuestions(app.store);
  assert.deepEqual([q.old_name, q.files], ['Orbit', true]);
  assert.equal(spent(app, DECEMBER), '11');
  await answerIdentity(app, q.uid, 'same');
  assert.equal(spent(app, DECEMBER), '10');
  assert.deepEqual([openQuestions(app.store).length, app.store.get('SELECT COUNT(*) AS n FROM accounts').n], [0, 1]);
});

test('a key for a service that was only known from files', async () => {
  const says = { identity: { id: 'org_a', label: 'Orbit Ltd' }, sources: [project('p1', 'inkwren')], entries: daily('2026-12-01', '2026-12-10', 'p1', '1.00') };
  const begin = async () => {
    const app = testApp();
    app.answers.a = says;
    const { account } = await importCharges(app, { text: csv([['2026-09-05', 'Before', '', '7.00', 'USD'], ['2026-12-05', 'Both', '', '1.00', 'USD']]), service: 'Orbit', file: 'old.csv' });
    // Whether it was asked for on the page of that account or not, the question is the same.
    for (const target of [undefined, account]) await assert.rejects(connect(app, { provider: 'orbit', values: { key: 'a' }, account: target }), (err) => err.code === 'question' && err.ask.kind === 'from_files' && err.ask.account === account);
    assert.equal(app.store.get('SELECT COUNT(*) AS n FROM credentials').n, 0, 'nothing is kept before it is answered');
    return { app, account };
  };
  const all = { from: '2026-09-01', to: '2026-12-31' };

  const one = await begin();
  const same = await connect(one.app, { provider: 'orbit', values: { key: 'a' }, account: one.account, answer: 'same' });
  assert.equal(same.account, one.account);
  await runSync(one.app);
  assert.deepEqual(listAccounts(one.app).map((a) => [a.name, a.state]), [['Orbit', 'ok']]);
  assert.equal(spent(one.app, all), '17', 'December 5 counts once');

  const two = await begin();
  const other = await connect(two.app, { provider: 'orbit', values: { key: 'a' }, account: two.account, answer: 'different' });
  assert.notEqual(other.account, two.account);
  await runSync(two.app);
  assert.deepEqual(listAccounts(two.app).map((a) => a.state).sort(), ['file', 'ok'], 'the one from files is as it was');
  assert.equal(spent(two.app, all), '18');
});

test('names of providers are recognized, others are kept as typed', () => {
  assert.deepEqual(['OpenAI', 'open ai', 'DigitalOcean', 'digital-ocean', 'Hetzner', 'Quiet, Inc.'].map(providerOf), ['openai', 'openai', 'digitalocean', 'digitalocean', 'own:Hetzner', 'own:Quiet, Inc.']);
});
