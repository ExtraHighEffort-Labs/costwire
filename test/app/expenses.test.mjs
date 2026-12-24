import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelExpense, createExpense, deleteExpense, listExpenses, pauseExpense, removePrice, resumeExpense, upcoming, updateExpense } from '../../src/app/expenses.mjs';
import { createProject } from '../../src/app/projects.mjs';
import { spend } from '../../src/app/spend.mjs';
import { testApp } from '../helpers/app.mjs';
import { plainly } from '../helpers/scenes.mjs';

const net = (app, params) => plainly(spend(app, params)).units[0]?.total.net ?? '0';
const one = (app, uid) => plainly(listExpenses(app)).expenses.find((e) => e.uid === uid);

test('a $120 renewal is $120 in its month or $10 every month, never both', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const { expense } = createExpense(app, { name: 'Domain', category: 'domain', amount: '120', currency: 'USD', period: 'year', startsOn: '2026-03-15' });
  const e = one(app, expense);
  assert.deepEqual([e.perMonth, e.perYear, e.next, e.state, e.paid, e.month], ['10', '120', { day: '2027-03-15', amount: '120' }, 'active', '120', { charged: '0', due: '0', spread: '10.191780813' }]);
  // 31 parts of 120 ÷ 365 cut to a billionth. The billionths left over are on the first days of the year it pays for.
  assert.equal(net(app, { month: '2026-03' }), '120');
  assert.equal(net(app, { month: '2026-12' }), '0');
  assert.equal(net(app, { from: '2026-03-15', to: '2026-12-10', expenses: 'charged' }), '120');
  // Spread: 120 ÷ 365 a day, and exactly 120 over the year it pays for.
  const year = testApp({ now: '2027-03-20T12:00:00Z' });
  createExpense(year, { name: 'Domain', amount: '120', currency: 'USD', period: 'year', startsOn: '2026-03-15', endsOn: '2026-03-15' });
  assert.equal(net(year, { from: '2026-03-15', to: '2027-03-14', expenses: 'spread' }), '120');
});

test('every way of repeating, and a trial', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const add = (input) => one(app, createExpense(app, { name: 'x', amount: '30', currency: 'USD', startsOn: '2026-12-01', ...input }).expense);
  // By the 10th, and from then to the end of the month: 10 and 21 days, the 1st and 8th and then three weeks, the 1st and then the 11th, 21st and 31st.
  assert.deepEqual([{ period: 'day' }, { period: 'week' }, { period: 'day', every: 10 }].map((c) => add(c).month).map((m) => [m.charged, m.due]), [['300', '630'], ['60', '90'], ['30', '90']]);
  assert.deepEqual([add({}).month.charged, add({}).state, add({}).perMonth, add({ period: 'quarter' }).perMonth], ['30', 'once', null, '10']);
  const trial = add({ period: 'month', trialUntil: '2026-12-15' });
  assert.deepEqual([trial.state, trial.next.day, trial.paid], ['trial', '2026-12-15', '0']);
  assert.deepEqual(plainly(upcoming(app, { days: 7 })).filter((u) => u.kind === 'trial_ends').map((u) => [u.day, u.amount]), [['2026-12-15', '30']]);
});

test('a new price leaves the past alone; a correction does not', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const { expense } = createExpense(app, { name: 'Host', amount: '20', currency: 'USD', period: 'month', startsOn: '2026-09-01' });
  updateExpense(app, expense, { amount: '25', from: '2026-11-01' });
  assert.equal(net(app, { from: '2026-09-01', to: '2026-12-10' }), '90'); // 20 + 20 + 25 + 25
  updateExpense(app, expense, { amount: '26' });
  assert.equal(net(app, { from: '2026-09-01', to: '2026-12-10' }), '92');
  assert.deepEqual(one(app, expense).prices, [{ from: '2026-09-01', amount: '20' }, { from: '2026-11-01', amount: '26' }]);
  removePrice(app, expense, '2026-11-01');
  assert.throws(() => removePrice(app, expense, '2026-09-01'), /at least one/);
  updateExpense(app, expense, { startsOn: '2026-08-01' });
  assert.equal(net(app, { from: '2026-08-01', to: '2026-12-10' }), '100');
});

test('a correction is about the price in force, not about one that is still to come', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const prices = (uid) => one(app, uid).prices.map((p) => [p.from, p.amount]);
  const add = (startsOn, more) => createExpense(app, { name: 'Host', amount: '20', currency: 'USD', period: 'month', startsOn, ...more }).expense;
  const host = add('2026-09-01');
  updateExpense(app, host, { amount: '25', from: '2027-01-01' });
  assert.equal(one(app, host).amount, '20');
  updateExpense(app, host, { amount: '21' });
  assert.deepEqual(prices(host), [['2026-09-01', '21'], ['2027-01-01', '25']]);
  updateExpense(app, host, { amount: '23', from: '2026-12-10' });
  updateExpense(app, host, { amount: '24' });
  assert.deepEqual([one(app, host).amount, prices(host)], ['24', [['2026-09-01', '21'], ['2026-12-10', '24'], ['2027-01-01', '25']]], 'a price from today on is in force');

  // Not started yet: the price it starts with.
  const later = add('2027-02-01');
  updateExpense(app, later, { amount: '30', from: '2027-05-01' });
  updateExpense(app, later, { amount: '22' });
  assert.deepEqual([one(app, later).amount, prices(later)], ['22', [['2027-02-01', '22'], ['2027-05-01', '30']]]);

  // Moved to an earlier start and given another price from that start on, in one go.
  updateExpense(app, later, { startsOn: '2027-01-15', amount: '23', from: '2027-01-15' });
  assert.deepEqual(prices(later), [['2027-01-15', '23'], ['2027-05-01', '30']]);
  updateExpense(app, later, { startsOn: '2027-01-10', amount: '24' });
  assert.deepEqual([prices(later), one(app, later).priceFrom], [[['2027-01-10', '24'], ['2027-05-01', '30']], '2027-01-10']);
  updateExpense(app, later, { startsOn: '2027-02-01' });
  updateExpense(app, later, { startsOn: '2027-01-05', amount: '26', from: '2027-03-01' });
  assert.deepEqual(prices(later), [['2027-01-05', '24'], ['2027-03-01', '26'], ['2027-05-01', '30']]);
  removePrice(app, later, '2027-03-01');
  updateExpense(app, later, { startsOn: '2027-02-01' });

  // From its first day on is all of it. Before that there is nothing to change.
  updateExpense(app, host, { amount: '19', from: '2026-09-01' });
  assert.deepEqual(prices(host), [['2026-09-01', '19'], ['2026-12-10', '24'], ['2027-01-01', '25']]);
  assert.throws(() => updateExpense(app, later, { amount: '5', from: '2027-01-31' }), { name: 'UserError', field: 'from', message: 'Choose a day after it started.' });
  const once = add('2026-12-01', { period: null });
  assert.throws(() => updateExpense(app, once, { amount: '5', from: '2026-12-05' }), { name: 'UserError', field: 'from', message: 'Only a repeating cost can change its price from a day on.' });
  updateExpense(app, once, { amount: '18', startsOn: '2026-11-20' });
  assert.deepEqual([one(app, once).amount, prices(once), one(app, once).paid], ['18', [['2026-11-20', '18']], '18']);
});

test('a change to a cost is that change and nothing else', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const [a, b] = ['A', 'B'].map((name) => createProject(app, { name }).project);
  const other = createExpense(app, { name: 'Other', amount: '7', currency: 'EUR', period: 'month', startsOn: '2026-10-01', shares: [{ project: b }] }).expense;
  const { expense } = createExpense(app, {
    name: 'Server', vendor: 'Hetzner', category: 'server', amount: '40', currency: 'USD', period: 'month', every: 2, startsOn: '2026-10-05', endsOn: '2027-10-05', trialUntil: '2026-10-20',
    environment: 'production', note: 'The big one', shares: [{ project: a }],
  });
  const fields = (uid) => { const e = one(app, uid); return { name: e.name, vendor: e.vendor, category: e.category, unit: e.unit, period: e.period, every: e.every, startsOn: e.startsOn, endsOn: e.endsOn, trialUntil: e.trialUntil, environment: e.environment, note: e.note, prices: e.prices, shares: e.shares.map((s) => [s.name, s.share]) }; };
  const before = fields(expense);
  const rest = fields(other);
  assert.deepEqual(before, { name: 'Server', vendor: 'Hetzner', category: 'server', unit: 'USD', period: 'month', every: 2, startsOn: '2026-10-05', endsOn: '2027-10-05', trialUntil: '2026-10-20', environment: 'production', note: 'The big one', prices: [{ from: '2026-10-05', amount: '40' }], shares: [['A', 1_000_000]] });
  let now = before;
  for (const [change, result] of [
    [{ name: 'Machine' }, { name: 'Machine' }],
    [{ vendor: '' }, { vendor: '' }],
    [{ category: 'hosting' }, { category: 'hosting' }],
    [{ category: '' }, { category: 'other' }],
    [{ currency: 'eur' }, { unit: 'EUR' }],
    [{ period: 'quarter' }, { period: 'quarter' }],
    [{ every: 3 }, { every: 3 }],
    [{ endsOn: '2028-01-31' }, { endsOn: '2028-01-31' }],
    [{ endsOn: null }, { endsOn: null }],
    [{ trialUntil: '2026-10-25' }, { trialUntil: '2026-10-25' }],
    [{ trialUntil: null }, { trialUntil: null }],
    [{ environment: 'staging' }, { environment: 'staging' }],
    [{ environment: null }, { environment: null }],
    [{ note: 'Another' }, { note: 'Another' }],
    [{ amount: '41' }, { prices: [{ from: '2026-10-05', amount: '41' }] }],
    // Two costs with a price on the same day: moving one of them leaves the other where it is.
    [{ startsOn: '2026-10-01' }, { startsOn: '2026-10-01', prices: [{ from: '2026-10-01', amount: '41' }] }],
    [{ startsOn: '2026-09-15' }, { startsOn: '2026-09-15', prices: [{ from: '2026-09-15', amount: '41' }] }],
    [{ shares: [{ project: a, share: '40' }, { project: b, share: '60' }] }, { shares: [['A', 400_000], ['B', 600_000]] }],
    [{ shares: [] }, { shares: [] }],
  ]) {
    updateExpense(app, expense, change);
    now = { ...now, ...result };
    const got = fields(expense);
    assert.deepEqual({ ...got, shares: got.shares.sort() }, now, JSON.stringify(change));
  }
  assert.deepEqual(fields(other), rest, 'and the other cost has nothing to do with it');

  // Paid once: neither an end nor a trial.
  updateExpense(app, expense, { endsOn: '2027-12-31', trialUntil: '2026-09-20' });
  updateExpense(app, expense, { period: null });
  const single = fields(expense);
  assert.deepEqual([single.period, single.every, single.endsOn, single.trialUntil, one(app, expense).cadence], [null, null, null, null, 'Once']);
});

test('pausing, resuming and cancelling keep what was paid', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const { expense } = createExpense(app, { name: 'Tool', amount: '10', currency: 'USD', period: 'month', startsOn: '2026-08-05' });
  pauseExpense(app, expense, { from: '2026-10-01', until: '2026-12-01' });
  assert.equal(net(app, { from: '2026-08-01', to: '2026-12-10' }), '30'); // Aug, Sep, Dec
  assert.throws(() => pauseExpense(app, expense, { from: '2026-11-01' }), /already paused/);
  pauseExpense(app, expense);
  assert.deepEqual([one(app, expense).state, one(app, expense).next], ['paused', null]);
  resumeExpense(app, expense);
  assert.equal(one(app, expense).next.day, '2027-01-05');
  cancelExpense(app, expense, { on: '2026-12-31' });
  assert.deepEqual([one(app, expense).next, one(app, expense).paid], [null, '30']);
  assert.equal(one(app.at('2027-01-10T00:00:00Z'), expense).state, 'ended');
  deleteExpense(app, expense);
  assert.deepEqual(listExpenses(app).expenses, []);
});

test('of several pauses, resuming ends the one it is in, and any of them can be taken back', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const { expense } = createExpense(app, { name: 'Tool', amount: '10', currency: 'USD', period: 'month', startsOn: '2026-08-05' });
  const { expense: other } = createExpense(app, { name: 'Other', amount: '7', currency: 'EUR', period: 'month', startsOn: '2026-08-05' });
  pauseExpense(app, other, { from: '2026-12-01' });
  const pauses = (uid = expense) => one(app, uid).pauses.map((p) => [p.from, p.until]);
  // One until the 20th, and another from January on, for as long as it takes.
  pauseExpense(app, expense, { from: '2026-12-01', until: '2026-12-20' });
  pauseExpense(app, expense, { from: '2027-01-01' });
  assert.equal(one(app, expense).state, 'paused');
  resumeExpense(app, expense);
  assert.deepEqual([one(app, expense).state, pauses()], ['active', [['2026-12-01', '2026-12-10'], ['2027-01-01', null]]]);
  assert.throws(() => resumeExpense(app, expense), { name: 'UserError', message: 'It is not paused then.' });
  assert.throws(() => resumeExpense(app, expense, { on: '2026-11-30' }), /not paused then/);

  // Two pauses may touch each other, and not share a day.
  for (const [from, until] of [['2026-12-09', '2026-12-15'], ['2026-11-01', '2026-12-02'], ['2026-12-02', '2026-12-03'], ['2026-11-01', null], ['2027-03-01', null], ['2026-12-20', '2027-01-02']]) {
    assert.throws(() => pauseExpense(app, expense, { from, until }), { name: 'UserError', field: 'from' }, `${from} ${until}`);
  }
  pauseExpense(app, expense, { from: '2026-12-10', until: '2027-01-01' });
  for (const [from, until] of [['2026-10-02', '2026-10-02'], ['2026-10-02', '2026-10-01']]) assert.throws(() => pauseExpense(app, expense, { from, until }), { name: 'UserError', field: 'until' });
  pauseExpense(app, expense, { from: '2026-10-02', until: '2026-10-03' });
  assert.deepEqual(pauses(), [['2026-10-02', '2026-10-03'], ['2026-12-01', '2026-12-10'], ['2026-12-10', '2027-01-01'], ['2027-01-01', null]]);

  // With its first day a pause is gone, also one that has not begun or is long over.
  for (const on of ['2027-01-01', '2026-12-01', '2026-12-10']) resumeExpense(app, expense, { on });
  assert.deepEqual([pauses(), pauses(other)], [[['2026-10-02', '2026-10-03']], [['2026-12-01', null]]], 'and the other cost has nothing to do with it');
  // Paused from the 20th: the charge on the 5th of January is not due, the one in December was.
  pauseExpense(app, expense, { from: '2026-12-20' });
  assert.deepEqual([one(app, expense).state, one(app, expense).next, one(app, expense).paid], ['active', null, '50']);
  resumeExpense(app, expense, { on: '2027-01-05' });
  assert.equal(one(app, expense).next.day, '2027-01-05', 'the day it resumes on counts again');
});

test('a cost ends on a day it has begun by, and nothing is charged after it', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const add = (startsOn, more) => createExpense(app, { name: startsOn, amount: '10', currency: 'USD', period: 'month', startsOn, ...more }).expense;
  // Ending one that starts in January would still charge it once. It has to be deleted.
  const later = add('2027-01-05');
  assert.throws(() => cancelExpense(app, later), { name: 'UserError', field: 'on', message: 'It starts on Jan 5, 2027. Choose a day from then on, or delete it.' });
  cancelExpense(app, later, { on: '2027-01-05' });
  assert.deepEqual([one(app, later).endsOn, one(app, later).next.day], ['2027-01-05', '2027-01-05']);
  const old = add('2026-08-10');
  assert.throws(() => cancelExpense(app, old, { on: '2026-08-09' }), { field: 'on' });
  cancelExpense(app, old);
  // The charge of today is made, the one in January is not.
  assert.deepEqual([one(app, old).endsOn, one(app, old).paid, one(app, old).next], ['2026-12-10', '50', null]);
  const trial = add('2026-12-01', { trialUntil: '2026-12-15' });
  cancelExpense(app, trial);
  assert.deepEqual([one(app, trial).paid, one(app, trial).next], ['0', null], 'a trial that ends before it costs anything');
  const once = createExpense(app, { name: 'Domain', amount: '9', currency: 'USD', startsOn: '2026-12-02' }).expense;
  assert.throws(() => cancelExpense(app, once), /one-time cost cannot be canceled/);
  assert.throws(() => pauseExpense(app, once), /one-time cost cannot be paused/);
});

test('what is due next is listed by day, for a month unless somebody asks for longer', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const add = (name, startsOn, more) => createExpense(app, { name, amount: '1', currency: 'USD', period: 'month', startsOn, ...more });
  add('Zebra', '2026-11-20');
  add('Ant', '2026-11-20');
  add('Today', '2026-10-10');
  add('Trial', '2026-12-05', { trialUntil: '2026-12-19' });
  add('New', '2026-12-31');
  add('Once', '2027-01-09', { period: null });
  add('Past', '2026-12-09', { period: null });
  add('Too late', '2027-01-10', { period: null });
  const list = (more) => upcoming(app, more).map((x) => [x.day, x.name, x.kind]);
  assert.deepEqual(list(), [
    ['2026-12-10', 'Today', 'renews'], ['2026-12-19', 'Trial', 'trial_ends'], ['2026-12-20', 'Ant', 'renews'], ['2026-12-20', 'Zebra', 'renews'],
    ['2026-12-31', 'New', 'starts'], ['2027-01-09', 'Once', 'once'],
  ]);
  assert.deepEqual(list({ days: 31 }).slice(-2), [['2027-01-10', 'Today', 'renews'], ['2027-01-10', 'Too late', 'once']]);
  assert.deepEqual(list({ days: 0 }), [['2026-12-10', 'Today', 'renews']]);
});

test('a shared cost is split between projects, the rest stays unassigned', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const [a, b] = ['A', 'B'].map((name) => createProject(app, { name }).project);
  createExpense(app, { name: 'Server', category: 'server', amount: '100', currency: 'USD', period: 'month', startsOn: '2026-12-02', shares: [{ project: a, share: '50' }, { project: b, share: '33.33' }] });
  const rows = plainly(spend(app, { group: 'project' })).rows;
  assert.deepEqual(rows.map((r) => [r.name, r.units[0].total.net]), [['A', '50'], ['B', '33.33'], ['Unassigned', '16.67']]);
  assert.deepEqual(plainly(spend(app, { group: 'category' })).rows.map((r) => r.name), ['Dedicated servers']);
});

test('totals keep the two views and the currencies apart', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  createExpense(app, { name: 'Year', amount: '120', currency: 'USD', period: 'year', startsOn: '2026-12-01' });
  createExpense(app, { name: 'Month', amount: '7', currency: 'USD', period: 'month', startsOn: '2026-01-31' });
  createExpense(app, { name: 'Euro', amount: '5', currency: 'EUR', period: 'month', startsOn: '2026-01-01' });
  const t = plainly(listExpenses(app)).totals;
  // $7 are due on the 31st.
  assert.deepEqual(t.map((x) => [x.unit, x.charged, x.due, x.perMonth, x.perYear, x.active]), [['USD', '120', '7', '17', '204', 2], ['EUR', '5', '0', '5', '60', 1]]);
  const later = plainly(listExpenses(app.at('2026-12-31T00:00:00Z'))).totals;
  assert.deepEqual(later.map((x) => [x.unit, x.charged, x.due]), [['USD', '127', '0'], ['EUR', '5', '0']], 'a charge counts from the day it is due');
});

test('a form that makes no sense is refused with the field to fix', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const bad = (input, field) => assert.throws(() => createExpense(app, { name: 'x', amount: '1', currency: 'USD', period: 'month', startsOn: '2026-12-01', ...input }), (err) => err.name === 'UserError' && err.field === field, field);
  bad({ name: ' ' }, 'name');
  bad({ amount: '-1' }, 'amount');
  bad({ amount: '1,50' }, 'amount');
  bad({ currency: '$' }, 'currency');
  bad({ period: 'fortnight' }, 'period');
  bad({ every: 0 }, 'every');
  bad({ startsOn: '2026-02-30' }, 'startsOn');
  bad({ endsOn: '2026-11-01' }, 'endsOn');
  bad({ trialUntil: '2026-12-01' }, 'trialUntil');
  bad({ category: 'yacht' }, 'category');
  assert.equal(listExpenses(app).expenses.length, 0);
});
