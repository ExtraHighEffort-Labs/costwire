// Whether more was used or each unit cost more, and what changed between any two periods. Every
// amount here can be worked out in the head.

import test from 'node:test';
import assert from 'node:assert/strict';
import { openAlerts } from '../../src/app/alerts.mjs';
import { comparePeriods } from '../../src/app/change.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { investigate } from '../../src/app/investigate.mjs';
import { assign, createProject, matchProjects } from '../../src/app/projects.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { explainRecord, records, spend } from '../../src/app/spend.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { connect, disconnect } from '../../src/app/accounts.mjs';
import { orbit } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, plainly, project, sourceId, withOrbit } from '../helpers/scenes.mjs';

const NOW = '2026-12-18T12:00:00Z';
const DAY = '2026-12-15';
/** So many tokens for so many dollars. */
const tokens = (quantity) => ({ quantity: String(quantity), measure: 'tokens' });
const without = (entries, day) => entries.filter((e) => e.day !== day);
const harbor = async (entries, options = {}) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Atlas')], entries } }, { now: NOW, ...options });
  matchProjects(app);
  return app;
};
const spike = (app) => plainly(investigate(app, openAlerts(app).find((a) => a.kind === 'spike').id));
const compare = (app, params) => plainly(comparePeriods(app, params));
const rows = (change, by) => change.cuts.find((c) => c.by === by).rows.map((r) => [r.name, r.now, r.usual, r.extra]);
/** $4 for 2 million tokens on every day but one. */
const steady = without(daily('2026-11-01', '2026-12-18', 'p1', '4', tokens(2_000_000)), DAY);

test('more used at the same price, and the same use at a higher price', async () => {
  // 13 million at $2 a million are $26.
  const more = spike(await harbor([...steady, charge(DAY, 'p1', '26', tokens(13_000_000))]));
  assert.deepEqual(more.changes[0].why, { usage: '22', price: '0', added: '0', ended: '0', other: '0', unread: '0', unknown: '0' });
  assert.deepEqual(more.changes[0].summary.slice(1, 3), ['Using more added $22.00. Prices were about the same.', 'It used 13 million tokens, up from 2 million. 1 million tokens cost $2.00, about the same.']);
  assert.ok(!more.certainty.some((t) => /does not say how much/.test(t)));
  // The same 2 million at $13 a million.
  const dearer = spike(await harbor([...steady, charge(DAY, 'p1', '26', tokens(2_000_000))]));
  assert.deepEqual(dearer.changes[0].why, { usage: '0', price: '22', added: '0', ended: '0', other: '0', unread: '0', unknown: '0' });
  assert.equal(dearer.changes[0].summary[1], 'Higher prices added $22.00.');
  assert.equal(dearer.changes[0].summary[2], 'It used 2 million tokens, about the same. 1 million tokens cost $13.00, up from $2.00.');
  assert.ok(dearer.certainty.includes('A price is the amount divided by what was used. It also moves when a part of it is free or when the price depends on how much is used.'));
});

test('both at once: more is counted at the old price, the new price on all that is used now', async () => {
  // 5 million at $4: 3 million more at $2 are $6, and 5 million at $2 more are $10.
  const [c] = spike(await harbor([...steady, charge(DAY, 'p1', '20', tokens(5_000_000))])).changes;
  assert.deepEqual([c.extra, c.why], ['16', { usage: '6', price: '10', added: '0', ended: '0', other: '0', unread: '0', unknown: '0' }]);
  assert.equal(c.summary[1], 'Using more added $6.00 and higher prices added $10.00.');
  assert.deepEqual(c.cuts[0].rows[0].used, { measure: 'tokens', now: { amount: '20', quantity: '5000000' }, usual: { amount: '4', quantity: '2000000' }, isMixed: false });
  // 20 million at $1: 18 million more at $2 are $36, and $1 less on 20 million takes $20 off.
  const [d] = spike(await harbor([...steady, charge(DAY, 'p1', '20', tokens(20_000_000))])).changes;
  assert.deepEqual([d.extra, d.why.usage, d.why.price], ['16', '36', '-20']);
  assert.equal(d.summary[1], 'Using more added $36.00 and lower prices took off $20.00.');
});

test('a dearer model that is used more is more use, not a higher price', async () => {
  // A day is 1 million small for $1 and 1 million large for $10. Then 1 and 4.
  const usual = without([...daily('2026-11-01', '2026-12-18', 'p1', '1', { item: 'small', ...tokens(1_000_000) }), ...daily('2026-11-01', '2026-12-18', 'p1', '10', { item: 'large', ...tokens(1_000_000) })], DAY);
  const [c] = spike(await harbor([...usual, charge(DAY, 'p1', '1', { item: 'small', ...tokens(1_000_000) }), charge(DAY, 'p1', '40', { item: 'large', ...tokens(4_000_000) })])).changes;
  assert.deepEqual([c.extra, c.why.usage, c.why.price], ['30', '30', '0']);
});

test('where nobody says how much was used, nothing is made up', async () => {
  const [some] = [await harbor([...steady, charge(DAY, 'p1', '26')])].map(spike);
  assert.equal(some.changes[0].why, null, 'the usual days say it, the expensive one does not');
  assert.ok(some.certainty.at(-1).startsWith('Studio does not say how much was used'));
  // One model says it and one does not: $8 more of the first, $10 more of the second.
  const both = [...steady, ...without(daily('2026-11-01', '2026-12-18', 'p1', '1', { item: 'voice' }), DAY), charge(DAY, 'p1', '12', tokens(6_000_000)), charge(DAY, 'p1', '11', { item: 'voice' })];
  const found = spike(await harbor(both));
  assert.deepEqual(found.changes[0].why, { usage: '8', price: '0', added: '0', ended: '0', other: '0', unread: '0', unknown: '10' });
  assert.equal(found.changes[0].summary[1], 'Using more added $8.00 and for $10.00 more nobody says how much was used. Where it is known, prices were about the same.');
  // Another word for what is counted cannot be compared.
  const other = spike(await harbor([...steady, charge(DAY, 'p1', '26', { quantity: '3', measure: 'hours' })]));
  assert.equal(other.changes[0].why, null);
});

test('something new is neither more of the same nor a higher price', async () => {
  const [c] = spike(await harbor([...steady, charge(DAY, 'p1', '4', tokens(2_000_000)), charge(DAY, 'p1', '22', { item: 'video', quantity: '11', measure: 'minutes' })])).changes;
  assert.deepEqual([c.why.usage, c.why.price, c.why.added], ['0', '0', '22']);
  assert.ok(c.summary.includes('It used 11 minutes. 100 minutes cost $200.00.'));
  // One model instead of another: $4 of the old are gone, $26 of the new came.
  const [d] = spike(await harbor([...steady, charge(DAY, 'p1', '26', { item: 'model-y' })])).changes;
  assert.deepEqual([d.extra, d.why], ['22', { usage: '0', price: '0', added: '26', ended: '-4', other: '0', unread: '0', unknown: '0' }]);
  assert.equal(d.summary[1], 'What is not there on a usual day added $26.00 and what is usually there and was not took off $4.00.');
});

test('a shared key: each project used its part', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'both')], entries: [...steady, charge(DAY, 'p1', '40', tokens(10_000_000))] } }, { now: NOW });
  const [one, two] = ['Harbor', 'Atlas'].map((name) => createProject(app, { name }).project);
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: one, share: '75' }, { project: two, share: '25' }] });
  const mine = openAlerts(app).find((a) => a.kind === 'spike' && a.scope.project === one);
  const [c] = plainly(investigate(app, mine.id)).changes;
  // Three quarters of 10 million for $30, and of 2 million for $3. 8 million more at $2, and $2 more on 10 million.
  assert.deepEqual([c.why.usage, c.why.price, c.cuts[0].rows[0].used.now.quantity], ['12', '15', '7500000']);
});

test('a higher level is divided the same way, per day', async () => {
  // From $2 for 1 million a day to $6 for 2 million: $2 more use and $2 of price a day.
  const app = await harbor([...daily('2026-11-01', '2026-12-10', 'p1', '2', tokens(1_000_000)), ...daily('2026-12-11', '2026-12-18', 'p1', '6', tokens(2_000_000))]);
  const [c] = plainly(investigate(app, openAlerts(app).find((a) => a.kind === 'step').id)).changes;
  assert.deepEqual([c.extra, c.why.usage, c.why.price], ['4', '2', '2']);
});

test('how much was used is kept, corrected and shown with its line', async () => {
  const app = await harbor([charge(DAY, 'p1', '4', tokens(2_000_000)), charge(DAY, 'p1', '1', { item: 'voice' })]);
  const line = (item) => explainRecord(app, records(app, { from: DAY, to: DAY, item }).records[0].id);
  assert.deepEqual(plainly(line('model-x').used), { quantity: '2000000', measure: 'tokens' });
  assert.equal(line('voice').used, null);
  // Only the count changes: no bill was corrected.
  app.answers.a.entries[0].quantity = '2500000';
  await runSync(app.at('2026-12-18T13:00:00Z'));
  assert.equal(plainly(line('model-x').used).quantity, '2500000');
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM revisions').n, 0);
});

// ---------- Any two periods ----------

/** November: Harbor $2 a day, Atlas $1. December until the 17th: $3 and $1. */
const months = [
  ...daily('2026-10-20', '2026-11-30', 'p1', '2', tokens(1_000_000)), ...daily('2026-12-01', '2026-12-18', 'p1', '3', tokens(1_500_000)),
  ...daily('2026-10-20', '2026-12-18', 'p2', '1', tokens(500_000)),
];

test('this month next to the one before: the same finished days', async () => {
  const app = await harbor(months);
  const found = compare(app, { period: 'month' });
  assert.deepEqual([found.period, found.against], [{ from: '2026-12-01', to: '2026-12-17', days: 17 }, { from: '2026-11-01', to: '2026-11-17', days: 17 }]);
  const [c] = found.changes;
  // 17 x $4 = $68, and 17 x $3 = $51.
  assert.deepEqual([c.now, c.usual, c.extra], ['68', '51', '17']);
  assert.deepEqual(rows(c, 'project'), [['Harbor', '51', '34', '17'], ['Atlas', '17', '17', '0']]);
  assert.deepEqual(c.why, { usage: '17', price: '0', added: '0', ended: '0', other: '0', unread: '0', unknown: '0' });
  assert.deepEqual(c.summary, ['It came to $68.00, $17.00 more than $51.00.', 'All of the $17.00 came from Harbor.', 'Using more added $17.00. Prices were about the same.', 'It used 34 million tokens, up from 25.5 million. 1 million tokens cost $2.00, about the same.']);
  assert.deepEqual(found.certainty, ['The providers reported every amount, and all of these days were read in full.']);
  // The page about spend says the same.
  const { compare: told } = plainly(spend(app, { period: 'month' })).units[0];
  assert.deepEqual([told.now, told.before], [c.now, c.usual]);
});

test('two whole months, two stretches of days, and less than before', async () => {
  const app = await harbor(months);
  const found = compare(app, { month: '2026-11', against: '2026-12-01..2026-12-10' });
  const [c] = found.changes;
  // 30 x $3 = $90 and 10 x $4 = $40.
  assert.deepEqual([found.labels, c.now, c.usual], [{ now: 'November 2026', usual: 'Dec 1 to Dec 10, 2026' }, '90', '40']);
  assert.ok(found.certainty.includes('The two are not equally long: 30 days and 10 days.'));
  const less = compare(app, { from: '2026-11-01', to: '2026-11-10', against: '2026-12-01..2026-12-10' }).changes[0];
  assert.deepEqual([less.now, less.usual, less.extra, less.why.usage], ['30', '40', '-10', '-10']);
  assert.deepEqual(less.summary.slice(0, 3), ['It came to $30.00, $10.00 less than $40.00.', 'All of the $10.00 came from Harbor.', 'Using less took off $10.00. Prices were about the same.']);
  assert.deepEqual(rows(less, 'project')[0], ['Harbor', '20', '30', '-10']);
  // A day next to a day, and a filter.
  const one = compare(app, { from: '2026-12-02', to: '2026-12-02', against: '2026-11-02', project: found.changes[0].cuts[0].rows[0].key }).changes[0];
  assert.deepEqual([one.now, one.usual, one.cuts[0].by], ['3', '2', 'item'], 'one project is no split');
});

test('nothing changed, and nothing changed in sum', async () => {
  const [same] = compare(await harbor(daily('2026-11-01', '2026-12-18', 'p1', '2')), { period: 'month' }).changes;
  assert.deepEqual([same.extra, same.summary], ['0', ['It came to $34.00 both times.']]);
  const [moved] = compare(await harbor([...daily('2026-11-01', '2026-11-30', 'p1', '2'), ...daily('2026-12-01', '2026-12-18', 'p2', '2')]), { period: 'month' }).changes;
  assert.deepEqual([moved.extra, moved.summary[0]], ['0', 'It came to $34.00 both times, but not for the same things.']);
  assert.deepEqual(rows(moved, 'project'), [['Atlas', '34', '0', '34'], ['Harbor', '0', '34', '-34']]);
  const none = compare(await harbor([]), { period: 'month' });
  assert.deepEqual(none.changes, []);
});

test('plans, refunds and fixed costs are neither more use nor a higher price', async () => {
  const app = await harbor([...months, charge('2026-12-05', 'p1', '20', { kind: 'fee', item: 'plan' }), charge('2026-11-05', 'p1', '-6', { kind: 'refund', item: 'refund' })]);
  createExpense(app, { name: 'Domain', amount: '12', currency: 'USD', period: 'month', startsOn: '2026-12-03' });
  const [c] = compare(app, { period: 'month' }).changes;
  // $17 of use, a plan of $20, a refund of $6 that did not come again, and $12 for the domain.
  assert.deepEqual([c.extra, c.why], ['55', { usage: '17', price: '0', added: '0', ended: '0', other: '38', unread: '0', unknown: '0' }]);
  assert.ok(c.summary.includes('Using more added $17.00 and discounts, plans and other charges added $38.00. Prices were about the same.'));
  assert.deepEqual(rows(c, 'project').map((r) => [r[0], r[3]]), [['Harbor', '43'], ['Unassigned', '12'], ['Atlas', '0']]);
});

test('refunds that are more than the charges break nothing', async () => {
  const [c] = compare(await harbor([charge('2026-11-05', 'p1', '5'), charge('2026-12-05', 'p1', '-30', { kind: 'refund', item: 'refund' }), charge('2026-12-06', 'p2', '10')]), { period: 'month' }).changes;
  assert.deepEqual([c.now, c.usual, c.extra], ['-20', '5', '-25']);
  assert.deepEqual(rows(c, 'project'), [['Harbor', '-30', '5', '-35'], ['Atlas', '10', '0', '10']]);
});

test('a sentence begins with a capital, also with what has no project', async () => {
  const first = async (entries, fixed) => {
    const app = await harbor(entries);
    if (fixed) createExpense(app, { name: 'Domain', amount: '12', currency: 'USD', startsOn: '2026-12-03' });
    return compare(app, { period: 'month' }).changes[0].summary[1];
  };
  const unassigned = [charge('2026-11-05', null, '10'), charge('2026-12-05', null, '30')]; // $20 more
  assert.equal(await first([...unassigned, charge('2026-11-06', 'p1', '8'), charge('2026-12-06', 'p1', '2')]), 'Spend without a project went up by $20.00. Everything else together went down by $6.00.');
  assert.equal(await first([...unassigned, charge('2026-11-06', 'p1', '2'), charge('2026-12-06', 'p1', '8')]), '$20.00 of the $26.00 came from spend without a project.');
  assert.equal(await first([charge('2026-11-05', null, '10'), charge('2026-12-05', null, '4')], true), 'Fixed costs went up by $12.00. Everything else together went down by $6.00.');
});

test('a charge and its refund in another project cancel out, and both projects are still there', async () => {
  // $10 in Harbor and $10 back in Atlas for the same item, next to nothing: 10 - 10 = 0.
  const [c] = compare(await harbor([charge('2026-12-05', 'p1', '10'), charge('2026-12-06', 'p2', '-10', { kind: 'refund' })]), { period: 'month' }).changes;
  assert.deepEqual([c.now, c.usual, c.summary], ['0', '0', ['It came to $0.00 both times, but not for the same things.', 'What is new added $10.00 and discounts, plans and other charges took off $10.00.']]);
  assert.deepEqual(rows(c, 'project'), [['Harbor', '10', '0', '10'], ['Atlas', '-10', '0', '-10']]);
});

test('an account that was not read on all days is left out of both, and named', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-11-01', '2026-12-18', 'p1', '2') },
    b: { name: 'Storage', sources: [project('p2', 'Atlas')], entries: daily('2026-11-01', '2026-12-18', 'p2', '5') },
  }, { now: NOW });
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day = '2026-11-09' AND account_id = (SELECT id FROM accounts WHERE name = 'Storage')"));
  const found = compare(app, { period: 'month' });
  assert.deepEqual([found.changes[0].now, found.changes[0].usual], ['34', '34']);
  assert.equal(found.certainty[0], 'Storage is left out on both sides, because not every one of these days is known in full.');
  // One that was disconnected in between may still cost something.
  await disconnect(app, app.uids.a);
  app.at('2026-12-25T12:00:00Z');
  const later = compare(app, { period: 'month' });
  assert.deepEqual(later.changes, []);
  assert.match(later.certainty[0], /^Storage and Studio are left out/);
});

test('credits are not part of it, and one currency can be', async () => {
  const app = await harbor(months);
  createCredit(app, { scope: 'provider', target: 'orbit', name: 'Grant', amount: '500', unit: 'USD', startsOn: '2026-12-01' });
  const found = compare(app, { period: 'month' });
  assert.deepEqual([found.changes[0].now, found.certainty[0]], ['68', 'All amounts are before credits.']);
  updateSettings(app, { view: { rates: 'manual' } });
  addRate(app, { base: 'USD', quote: 'EUR', day: '2026-10-01', rate: '0.5' });
  const euro = compare(app, { period: 'month', currency: 'EUR' });
  assert.deepEqual(euro.changes.map((c) => [c.unit, c.now, c.usual, c.why.usage]), [['EUR', '34', '25.5', '8.5']]);
  assert.ok(euro.certainty.includes('Exchange rates are part of the change.'));
});

test('what cannot be compared is refused in words', async () => {
  const app = await harbor(months);
  const refused = (params, field, words) => assert.throws(() => comparePeriods(app, params), (err) => err.field === field && words.test(err.message), JSON.stringify(params));
  for (const against of ['last week', '2026-13', '2026-11-31', '2026-11-05..', '..', '2026-11-01..2026-11-02..2026-11-03']) refused({ period: 'month', against }, 'against', /Say what to compare with|First day/i);
  refused({ period: 'month', against: '2026-11-09..2026-11-01' }, 'against', /first day is after/i);
  refused({ period: 'month', against: '2026-12' }, 'against', /share some days/);
  refused({ period: 'month', against: '2027-01' }, 'against', /Only finished days/);
  refused({ period: 'today' }, 'period', /Only finished days/);
  refused({ period: 'month', against: '2010-01-01..2026-11-01' }, 'against', /ten years/);
});

// ---------- Found by testing it hard ----------

PROVIDERS.set('late', { ...orbit, id: 'late', name: 'Late', timing: { ...orbit.timing, lagHours: 48, settleHours: 72 } });
/** Studio at $1 a day, and Slow at $10, whose provider needs two days to say so. */
async function withLate(slow = daily('2026-10-01', '2026-12-18', 's1', '10')) {
  const app = await harbor(daily('2026-10-01', '2026-12-18', 'p1', '1'));
  app.answers.s = { identity: { id: 'org_s', label: 'Slow' }, sources: [project('s1', 'Slow app')], entries: slow };
  await connect(app, { provider: 'late', values: { key: 's' }, name: 'Slow' });
  await runSync(app);
  return app;
}
const sums = (found) => { const [c] = found.changes; return [c.now, c.usual]; };

test('an account that reports late loses its last days, and no others', async () => {
  const app = await withLate();
  // Up to the 15th it is final: 15 x $10 and 17 x $1. November is all there: 30 x $11.
  const month = compare(app, { period: 'month', against: '2026-11' });
  assert.deepEqual(sums(month), ['167', '330']);
  assert.ok(month.certainty.includes('Slow counts only up to Dec 15, 2026, because the days after that are not final yet.'), month.certainty.join(' '));
  // Equally long, it loses as many days on both sides: 15 x $10 and 17 x $1 each.
  const even = compare(app, { period: 'month', against: '2026-11-01..2026-11-17' });
  assert.deepEqual(sums(even), ['167', '167']);
  assert.ok(even.certainty.includes('Slow is compared without the last 2 days, on both sides, because not all of them are final yet.'));
  assert.deepEqual(sums(compare(app, { period: 'month' })), ['167', '167'], 'as without a choice');
  // The unfinished days can be on the other side as well.
  assert.deepEqual(sums(compare(app, { from: '2026-11-14', to: '2026-11-17', against: '2026-12-14..2026-12-17' })), ['24', '24']);
});

test('a day that is over and may still grow is not called final', async () => {
  const app = await harbor(daily('2026-11-01', '2026-12-18', 'p1', '2'), { now: '2026-12-18T00:30:00Z' });
  const { certainty } = compare(app, { period: 'yesterday' });
  assert.deepEqual(certainty, ['Studio may still add to the last days.']);
});

test('an amount without an exchange rate takes its account out of both sides, as on every page', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-11-01', '2026-12-18', 'p1', '10') },
    b: { name: 'Euro', sources: [project('p2', 'Atlas')], entries: daily('2026-11-01', '2026-12-18', 'p2', '2', { unit: 'EUR' }) },
  }, { now: NOW });
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-11-11', rate: '1.25' });
  const found = compare(app, { period: 'month' });
  assert.deepEqual([sums(found), found.changes[0].summary], [['170', '170'], ['Without Euro, it came to $170.00 both times.']]);
  assert.deepEqual(found.certainty, ['Euro is left out on both sides, because an amount has no exchange rate to USD.', 'The providers reported every amount, and all of these days were read in full.'].slice(0, 1));
  const { compare: told } = plainly(spend(app, { period: 'month' })).units[0];
  assert.deepEqual([told.now, told.before, told.without], ['170', '170', ['Euro']]);
});

test('whoever is left out is named: never read, ended, or only there on the other side', async () => {
  const app = await harbor(daily('2026-10-01', '2026-12-18', 'p1', '1'));
  app.answers.z = { identity: { id: 'org_z', label: 'Zed' } };
  const { account } = await connect(app, { provider: 'orbit', values: { key: 'z' }, name: 'Zed' });
  app.answers.z = reply(500, {});
  await runSync(app);
  assert.equal(compare(app, { period: 'month' }).certainty[0], 'Zed is left out on both sides, because not every one of these days is known in full.');
  const alone = compare(app, { period: 'month', account });
  assert.deepEqual([alone.changes, alone.certainty.length], [[], 1], 'nothing is called complete');

  // Storage ended in November. It is missed by December, whichever of the two is asked for first.
  const two = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-10-01', '2026-11-15', 'p1', '10') }, b: { name: 'Storage', sources: [project('p2', 'Atlas')], entries: daily('2026-10-01', '2026-11-15', 'p2', '90', { class: 'estimated' }) } }, { now: '2026-11-15T12:00:00Z' });
  await disconnect(two, two.uids.b);
  two.answers.a.entries = daily('2026-10-01', '2026-12-18', 'p1', '10');
  await runSync(two.at(NOW));
  for (const params of [{ month: '2026-10', against: '2026-12-01..2026-12-17' }, { period: 'month', against: '2026-10' }, { period: 'month', against: '2026-10', class: 'estimated' }]) {
    assert.match(compare(two, params).certainty[0], /^Storage is left out/, JSON.stringify(params));
  }
});

test('a key that moved to another project goes on being used as before', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'both')], entries: [...daily('2026-11-01', '2026-11-30', 'p1', '2', tokens(1_000_000)), ...daily('2026-12-01', '2026-12-18', 'p1', '4', tokens(1_000_000))] } }, { now: NOW });
  const [one, two] = ['Harbor', 'Atlas'].map((name) => createProject(app, { name }).project);
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: one }] });
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: two }], from: '2026-12-01' });
  const [c] = compare(app, { period: 'month' }).changes;
  // 17 days at $2 more each: the price, whoever pays for it.
  assert.deepEqual([c.why.price, c.why.added, c.why.ended], ['34', '0', '0']);
  assert.deepEqual(rows(c, 'project'), [['Atlas', '68', '0', '68'], ['Harbor', '0', '34', '-34']]);
});

test('prices that moved apart are not called the same, and what is not known is said to be', async () => {
  const both = (from, to, large, small) => [...daily(from, to, 'p1', large, { item: 'large', ...tokens(1_000_000) }), ...daily(from, to, 'p1', small, { item: 'small', ...tokens(1_000_000) })];
  // One costs $5 more, the other $5 less.
  const [c] = compare(await harbor([...both('2026-11-01', '2026-11-30', '10', '10'), ...both('2026-12-01', '2026-12-18', '15', '5')]), { period: 'month' }).changes;
  assert.deepEqual(c.summary.slice(0, 2), ['It came to $340.00 both times, but not for the same things.', 'Some prices went up and others went down, which came to about the same.']);
  // A few cents are counted, and $170 more are not.
  const [d] = compare(await harbor([...daily('2026-11-01', '2026-11-30', 'p1', '10', { item: 'voice' }), ...daily('2026-12-01', '2026-12-18', 'p1', '20', { item: 'voice' }), ...daily('2026-11-01', '2026-11-30', 'p1', '0.001', tokens(1000)), ...daily('2026-12-01', '2026-12-18', 'p1', '0.002', tokens(2000))]), { period: 'month' }).changes;
  assert.equal(d.summary[2], 'For $170.00 more nobody says how much was used.');
});

test('two prices that differ look different, and rounding is no other price', async () => {
  const at = async (before, after) => compare(await harbor([...daily('2026-11-01', '2026-11-30', 'p1', before, tokens(100_000_000)), ...daily('2026-12-01', '2026-12-18', 'p1', after, tokens(100_000_000))]), { period: 'month' }).changes[0].summary.at(-1);
  assert.equal(await at('2', '2.4'), 'It used 1.7 billion tokens, about the same. 1 million tokens cost $0.024, up from $0.020.');
  assert.match(await at('2', '2.008'), /1 million tokens cost \$0\.02, about the same\.$/);
});

test('what a day that was not read in full came to says nothing about the use', async () => {
  // Storage usually costs $3 for 300 GB. $1 for 100 GB was found before it broke off.
  const gb = (n) => ({ item: 'storage', quantity: String(n), measure: 'GB' });
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'live')], entries: [...steady, charge(DAY, 'p1', '26', tokens(13_000_000))] },
    b: { name: 'Storage', sources: [project('p2', 'files')], entries: [...without(daily('2026-11-01', '2026-12-18', 'p2', '3', gb(300)), DAY), charge(DAY, 'p2', '1', gb(100))] },
  }, { now: NOW });
  const { project: uid } = createProject(app, { name: 'Harbor' });
  assign(app, { items: Object.values(app.uids).map((id) => `account:${id}`), to: [{ project: uid }] });
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day = ? AND account_id = (SELECT id FROM accounts WHERE name = 'Storage')", DAY));
  const [c] = spike(app).changes;
  assert.deepEqual([c.why.usage, c.why.unread], ['22', '-2']);
  assert.equal(c.summary[1], 'Using more added $22.00 and for $2.00 less not everything could be read. Prices were about the same.');
  assert.equal(c.cuts.find((x) => x.by === 'item').rows.find((r) => r.name === 'storage').used, null, 'a minimum has no exact use');
});

test('a period next to a later one: nothing is called new or gone', async () => {
  const app = await harbor([...daily('2026-10-20', '2026-11-30', 'p1', '2', { item: 'old' }), ...daily('2026-12-01', '2026-12-18', 'p1', '3', { item: 'fresh' }), ...daily('2026-10-20', '2026-12-18', 'p1', '1', { item: 'always' })]);
  const [c] = compare(app, { from: '2026-11-01', to: '2026-11-17', against: '2026-12-01..2026-12-17' }).changes;
  assert.equal(c.summary[2], 'What the other period does not have added $34.00 and what only the other period has took off $51.00.');
  assert.ok(c.cuts.every((x) => x.rows.every((r) => !r.isNew)));
  assert.equal(compare(app, { period: 'month' }).changes[0].summary[2], 'What is new added $51.00 and what is no longer there took off $34.00.');
});

test('a row leads to a page with the same amount, without who was left out', async () => {
  const app = await withLate();
  const missing = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-11-01', '2026-12-18', 'p1', '2') },
    b: { name: 'Storage', sources: [project('p2', 'files')], entries: daily('2026-11-01', '2026-12-18', 'p2', '5') },
  }, { now: NOW });
  const { project: uid } = createProject(missing, { name: 'Harbor' });
  assign(missing, { items: Object.values(missing.uids).map((id) => `account:${id}`), to: [{ project: uid }] });
  missing.store.write(() => missing.store.run("DELETE FROM coverage WHERE day = '2026-11-09' AND account_id = (SELECT id FROM accounts WHERE name = 'Storage')"));
  const leads = (world, { go }) => { const question = Object.fromEntries(new URLSearchParams(go.replace('spend?', ''))); return plainly(spend(world, { ...question, group: 'account', view: undefined, item: undefined })).units[0].total.gross; };
  const [m] = compare(missing, { month: '2026-11', against: '2026-12-01..2026-12-17' }).changes;
  assert.equal(leads(missing, m.cuts[0].rows[0]), m.now);
  const slow = compare(app, { period: 'month' }).changes[0].cuts.find((c) => c.by === 'account').rows.find((r) => r.name === 'Slow');
  assert.deepEqual([slow.now, leads(app, slow)], ['150', '150']);
});

// ---------- Found when it was tested again ----------

const seen = (world, { go }) => { const question = Object.fromEntries(new URLSearchParams(go.replace('spend?', ''))); return plainly(spend(world, { ...question, group: 'account', view: undefined, item: undefined })).units[0].total.gross; };

/** Studio at $1 a day. Old at $10 until it was disconnected on the 10th, and Fresh in its place, which nobody could read yet. */
async function withHeir(studio = daily('2026-11-01', '2026-12-18', 'p1', '1')) {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'live')], entries: studio },
    o: { name: 'Old', sources: [project('p2', 'files')], entries: daily('2026-11-01', '2026-12-10', 'p2', '10') },
  }, { now: '2026-12-10T12:00:00Z' });
  await disconnect(app, app.uids.o);
  app.answers.f = { identity: { id: 'org_f', label: 'Fresh' } };
  const { account } = await connect(app, { provider: 'orbit', values: { key: 'f' }, name: 'Fresh' });
  app.answers.f = reply(500, {});
  await runSync(app.at(NOW));
  app.store.write(() => app.store.run('UPDATE accounts SET replaces = (SELECT id FROM accounts WHERE uid = ?) WHERE uid = ?', app.uids.o, account));
  return app;
}

test('an account whose place was taken by one nobody could read yet is not free', async () => {
  const app = await withHeir();
  const found = compare(app, { from: '2026-12-11', to: '2026-12-17', against: '2026-12-01..2026-12-07' });
  // Only Studio is known on both sides: 7 x $1. Old would have been $70 before and $0 now.
  assert.deepEqual(sums(found), ['7', '7']);
  assert.match(found.certainty[0], /^Fresh and Old are left out on both sides/);
  // Days that Old told in full are still there: 3 x $11 each.
  assert.deepEqual(sums(compare(app, { from: '2026-12-04', to: '2026-12-06', against: '2026-12-01..2026-12-03' })), ['33', '33']);
});

test('nor does an alert count it as nothing', async () => {
  const app = await withHeir([...without(daily('2026-11-01', '2026-12-18', 'p1', '1'), DAY), charge(DAY, 'p1', '60')]);
  const { project: uid } = createProject(app, { name: 'Harbor' });
  assign(app, { items: Object.values(app.uids).map((id) => `account:${id}`), to: [{ project: uid }] });
  const old = spike(app).changes[0].cuts.find((c) => c.by === 'account').rows.find((r) => r.name === 'Old');
  assert.deepEqual([old.now, old.extra], [null, null]);
});

test('the last days of an account that was disconnected before they were final are left out', async () => {
  // Half an hour after midnight only $3 of the $10 of the 17th were there.
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'live')], entries: daily('2026-11-01', '2026-12-18', 'p1', '1') },
    o: { name: 'Old', sources: [project('p2', 'files')], entries: [...daily('2026-11-01', '2026-12-16', 'p2', '10'), charge('2026-12-17', 'p2', '3')] },
  }, { now: '2026-12-18T00:30:00Z' });
  await disconnect(app, app.uids.o);
  await runSync(app.at('2026-12-25T12:00:00Z'));
  const found = compare(app, { from: '2026-12-15', to: '2026-12-17', against: '2026-12-12..2026-12-14' });
  // Without that day, and as many less before: 2 x $10 each, next to 3 x $1 of Studio.
  assert.deepEqual(sums(found), ['23', '23']);
  assert.ok(!found.certainty.some((t) => /read in full/.test(t)), found.certainty.join(' '));
  assert.ok(found.certainty.some((t) => /^Old /.test(t)), found.certainty.join(' '));
});

test('a small thing that costs twice as much is said next to a large one', async () => {
  const both = (from, to, small) => [...daily(from, to, 'p1', '1000', { item: 'large', ...tokens(1_000_000) }), ...daily(from, to, 'p1', small, { item: 'small', ...tokens(1000) })];
  // $17,000 at the same price, and 17 x $1 more for the same 1,000 tokens.
  const [c] = compare(await harbor([...both('2026-11-01', '2026-11-30', '1'), ...both('2026-12-01', '2026-12-18', '2')]), { period: 'month' }).changes;
  assert.equal(c.why.price, '17');
  assert.equal(c.summary[2], 'Higher prices added $17.00.');
});

test('two keys with prices of their own have no price together', async () => {
  // $1 and $10 a million. Only the dear one is used more, and no price changed.
  const at = (id, amount, n) => [id, amount, { ...tokens(n) }];
  const [c] = compare(await harbor([
    ...daily('2026-11-01', '2026-12-18', ...at('p1', '1', 1_000_000)),
    ...daily('2026-11-01', '2026-11-30', ...at('p2', '10', 1_000_000)), ...daily('2026-12-01', '2026-12-18', ...at('p2', '20', 2_000_000)),
  ]), { period: 'month' }).changes;
  // 17 x 3 million next to 17 x 2 million.
  assert.deepEqual(c.summary.slice(2), ['Using more added $170.00. Prices were about the same.', 'It used 51 million tokens, up from 34 million, at several prices.']);
  assert.equal(c.cuts.find((x) => x.by === 'item')?.rows[0].used.isMixed ?? true, true);
});

test('one key that ended and another that began at its own price are no change of a price', async () => {
  // $1 a million until November, and another key at $3 a million since.
  const [c] = compare(await harbor([...daily('2026-11-01', '2026-11-30', 'p1', '1', tokens(1_000_000)), ...daily('2026-12-01', '2026-12-18', 'p2', '6', tokens(2_000_000)), ...daily('2026-11-01', '2026-12-18', 'p1', '1', { item: 'other', ...tokens(1_000_000) })]), { period: 'month' }).changes;
  assert.deepEqual([c.why.price, c.why.added, c.why.ended], ['0', '102', '-17']);
  assert.equal(c.summary.at(-1), 'It used 34 million tokens, up from 17 million, at several prices.');
});

test('the first sentence says who is left out, however many', async () => {
  const names = ['Ash', 'Birch', 'Cedar', 'Elm', 'Fir'];
  const app = await withOrbit(Object.fromEntries(names.map((name, i) => [name, { name, sources: [project(`q${i}`, name)], entries: daily('2026-11-01', '2026-12-18', `q${i}`, '1') }])), { now: NOW });
  const lose = (name) => app.store.write(() => app.store.run("DELETE FROM coverage WHERE day = '2026-11-09' AND account_id = (SELECT id FROM accounts WHERE name = ?)", name));
  lose('Ash');
  lose('Birch');
  assert.equal(compare(app, { period: 'month' }).changes[0].summary[0], 'Without Ash and Birch, it came to $51.00 both times.');
  lose('Cedar');
  lose('Elm');
  const [c] = compare(app, { period: 'month' }).changes;
  assert.deepEqual([c.summary[0], c.without], ['Without Ash, Birch and 2 more, it came to $17.00 both times.', ['Ash', 'Birch', 'Cedar', 'Elm']]);
});

test('a row leads to the same amount with accounts chosen, and with days that are not final', async () => {
  const app = await withOrbit(Object.fromEntries(['a', 'b'].map((k, i) => [k, { name: k, sources: [project(k, k)], entries: daily('2026-11-01', '2026-12-18', k, String(i + 2)) }])), { now: NOW });
  const { project: uid } = createProject(app, { name: 'Harbor' });
  assign(app, { items: Object.values(app.uids).map((id) => `account:${id}`), to: [{ project: uid }] });
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day = '2026-11-09' AND account_id = (SELECT id FROM accounts WHERE name = 'b')"));
  const [c] = compare(app, { month: '2026-11', against: '2026-12-01..2026-12-17', account: [app.uids.a, app.uids.b] }).changes;
  // 30 x $2. With b it would be 30 x $5.
  assert.equal(c.now, '60');
  const row = c.cuts[0].rows[0];
  assert.deepEqual([row.now, seen(app, row)], ['60', '60']);
  assert.deepEqual(new URLSearchParams(row.go.split('?')[1]).getAll('account'), [app.uids.a]);
  // Slow is known up to the 15th, so its project is as well: 15 x $10.
  const late = await withLate();
  const slow = compare(late, { period: 'month' }).changes[0].cuts.find((x) => x.by === 'project').rows.find((r) => /slow/i.test(r.name) || r.now === '150');
  assert.deepEqual([slow.now, seen(late, slow)], ['150', '150']);
});

test('days on which it was free are not passed off as less use without a word', async () => {
  // The same million every day, but free for the first ten days of December.
  const app = await harbor([...daily('2026-11-01', '2026-11-30', 'p1', '2', tokens(1_000_000)), ...daily('2026-12-01', '2026-12-10', 'p1', '0', tokens(1_000_000)), ...daily('2026-12-11', '2026-12-18', 'p1', '2', tokens(1_000_000))]);
  const found = compare(app, { period: 'month' });
  assert.deepEqual(sums(found), ['14', '34']);
  assert.ok(found.certainty.includes('Some of it had no charge on more days than in the other period. What was used for free on them is not counted.'), found.certainty.join(' '));
});
