import test from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../../src/sync/run.mjs';
import { connect } from '../../src/app/accounts.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { overview } from '../../src/app/overview.mjs';
import { balancesOf, isHushed, lowLevel, quotasOf } from '../../src/app/remaining.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, plainly, project, withOrbit } from '../helpers/scenes.mjs';

const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T12:00:00Z');

/** What is left at every account, with what the last answers said put in by hand. */
const left = (app, said) => {
  const book = app.book({ from: '2026-12-01', to: '2026-12-31', now: NOW });
  const accounts = [...book.accounts.values()];
  const sync = new Map(accounts.map((a) => [a.id, { last_good_at: NOW.toISOString(), ...said, state: { ...said.state } }]));
  return { book, store: app.store, sync, now: NOW, today: TODAY, accounts };
};
const balances = (app, said = {}) => { const { accounts, ...context } = left(app, said); return balancesOf(context, accounts); };
const quotas = (app, quota, said = {}) => { const { accounts, ...context } = left(app, { ...said, state: { quotas: [{ id: 'q', label: 'Units', unit: 'units', used: 0, limit: 100, ...quota }] } }); return quotasOf(context, accounts); };

test('low is about five dollars in every currency that has a level, and what the owner set anywhere', () => {
  const level = (unit, own = null) => plainly(lowLevel({ low_balance: own }, unit));
  assert.deepEqual(['USD', 'EUR', 'GBP', 'CNY', 'INR', 'JPY'].map((unit) => [unit, level(unit)]), [['USD', '5'], ['EUR', '5'], ['GBP', '5'], ['CNY', '35'], ['INR', '400'], ['JPY', '750']]);
  assert.deepEqual([level('CHF'), level('credits')], [null, null], 'nobody knows what is little there');
  assert.deepEqual([level('USD', 12_500_000_000n), level('credits', 3_000_000_000n), level('USD', 0n)], ['12.5', '3', '0'], 'zero is a level too: never say it is low');
});

test('only a real copy that others look at keeps quiet about why something failed', () => {
  assert.deepEqual([{ readOnly: true, demo: false }, { readOnly: true, demo: true }, { readOnly: false, demo: false }, { readOnly: false, demo: true }].map(isHushed), [true, false, false, false]);
});

test('a balance is the current one while the provider has not answered without it', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', TODAY, 'p1', '4'), readings: dollars('20') } });
  const at = (time) => balances(app, { last_good_at: time }).map((b) => [b.current, b.runway.days ?? b.runway.reason]);
  assert.equal(plainly(balances(app)[0].reading.until), NOW.toISOString());
  // An answer can take a while to come in: up to an hour later it still belongs to the same reading.
  assert.deepEqual([at('2026-12-10T12:00:00Z'), at('2026-12-10T13:00:00Z'), at('2026-12-10T13:00:00.001Z'), at(null)], [[[true, 5]], [[true, 5]], [[false, 'not_read']], [[true, 5]]]);
  assert.deepEqual(balances(app).map((b) => [b.usedLately, b.label, b.pays, b.after]), [[true, 'Balance', null, 'stops']]);
  // Money that only came back is no use.
  const back = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-12-05', 'p1', '-3', { kind: 'refund' })], readings: dollars('20') } });
  assert.deepEqual(balances(back).map((b) => [b.usedLately, b.runway]), [[false, { reason: 'no_spend' }]]);
});

test('an allowance is over the moment it starts again', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', TODAY, 'p1', '10', { unit: 'units' }) } });
  const count = (resetsAt) => quotas(app, { resetsAt }).length;
  assert.deepEqual([count('2026-12-10T11:59:59.999Z'), count('2026-12-10T12:00:00Z'), count('2026-12-10T12:00:00.001Z'), count(null)], [0, 0, 1, 1]);

  // 60 of 100 are left, at 10 a day: six days from the moment it was read.
  const early = (resetsAt) => { const [q] = quotas(app, { used: 40, resetsAt }); return [plainly(q.left), q.part, q.runway.on, q.early]; };
  assert.deepEqual(early('2026-12-16T12:00:00.001Z'), ['60', 0.4, '2026-12-16T12:00:00.000Z', true]);
  assert.deepEqual(early('2026-12-16T12:00:00Z'), ['60', 0.4, '2026-12-16T12:00:00.000Z', false], 'it starts again just as it is used up');
  assert.deepEqual(early(null), ['60', 0.4, '2026-12-16T12:00:00.000Z', true], 'one that never starts again runs out');
  // It is counted from the reading, not from now.
  assert.equal(quotas(app, { used: 40, resetsAt: null }, { last_good_at: '2026-12-10T06:00:00.000Z' })[0].runway.on, '2026-12-16T06:00:00.000Z');
});

test('an allowance can be larger than any amount of money, and more than all of it can be used', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-12-05', 'p1', '1')] } });
  const of = (used, limit) => { const [q] = quotas(app, { used, limit, unit: 'bytes', resetsAt: null }); return [plainly(q.left), q.part, q.runway.reason, q.early]; };
  assert.deepEqual(of(12_000_000_000, 20_000_000_000), ['8000000000', 0.6, 'no_figures', false]);
  assert.deepEqual(of(9_000_000_000, 40_000_000_000), ['31000000000', 0.225, 'no_figures', false]);
  assert.deepEqual(of(130, 100), ['0', 1.3, 'no_figures', false], 'nothing is left, not less than nothing');
  assert.deepEqual(plainly(quotas(app, { covers: 'the gateway' })[0].pace), { total: '0', days: 0 }, 'part of an account has no pace of its own');
});

test('the overview: what runs out first, what is used up most, what is due and how fresh it all is', async () => {
  const quota = (used, limit) => [{ id: 'q', label: 'Units', unit: 'units', used, limit, period: 'month', resetsAt: '2027-01-01T00:00:00Z' }];
  const app = testApp({ now: '2026-12-10T04:00:00Z' });
  const add = async (key, name, answer, provider = 'orbit') => {
    app.answers[key] = provider === 'orbit' ? { identity: { id: `org_${key}`, label: name }, sources: [project(`p${key}`, name)], ...answer } : answer;
    return (await connect(app, { provider, values: { key }, name })).account;
  };
  // $20 at $4 a day, $10 at $5 a day, and three that nobody uses.
  const ash = await add('a', 'Ash', { entries: daily('2026-12-01', TODAY, 'pa', '4'), readings: dollars('20'), quotas: quota(900, 1200) });
  await add('b', 'Birch', { entries: daily('2026-12-01', TODAY, 'pb', '5'), readings: dollars('10'), quotas: quota(8, 10) });
  await add('c', 'Cedar', { entries: [], readings: dollars('3') });
  const dogwood = await add('d', 'Dogwood', { entries: [], readings: dollars('7') });
  await add('e', 'Alder', dollars('9'), 'wallet');
  await runSync(app);
  assert.deepEqual(plainly(overview(app)).balances.map((b) => [b.name, b.runway.days ?? null]), [['Birch', 2], ['Ash', 5], ['Alder', null], ['Cedar', null], ['Dogwood', null]]);
  assert.deepEqual(overview(app).quotas.map((q) => [q.name, q.part]), [['Birch', 0.8], ['Ash', 0.75]], 'by the part that is used, not by the number');

  // Eight hours later: Ash is read again, Dogwood fails, the others were not asked. One was never read.
  app.at('2026-12-10T12:00:00Z');
  await runSync(app, { accounts: [ash] });
  app.answers.d = () => reply(401, { error: 'no' });
  await runSync(app, { accounts: [dogwood] });
  await add('f', 'Fir', { entries: [] });
  assert.deepEqual(overview(app).freshness, { oldest: '2026-12-10T04:00:00.000Z', newest: '2026-12-10T12:00:00.000Z', failing: 1, stale: 3, never: 1 });

  // Thirty days ahead, the last of them included.
  for (const [name, startsOn] of [['Domain', '2027-01-09'], ['Later', '2027-01-10']]) createExpense(app, { name, amount: '12', currency: 'USD', period: 'year', startsOn });
  assert.deepEqual(overview(app).upcoming.map((u) => [u.name, u.day]), [['Domain', '2027-01-09']]);
  assert.equal(overview(testApp()).headline.basis.days, 0, 'no accounts, no history');
});
