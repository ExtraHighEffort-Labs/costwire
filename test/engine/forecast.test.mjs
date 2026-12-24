import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageOf, dayState, unknownMs } from '../../src/engine/coverage.mjs';
import { burn, expectedCharges, feesStart, pace, paceDays, paceStart, runway } from '../../src/engine/forecast.mjs';
import { addDays, eachDay } from '../../src/engine/days.mjs';
import { groupBy, total } from '../../src/engine/figures.mjs';
import { applyCredits } from '../../src/engine/credits.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';

const TODAY = '2026-12-21';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const done = (day) => ({ state: 'complete', checkedAt: `${addDays(day, 1)}T12:00:00.000Z` });
const covered = (from, to) => new Map(eachDay(from, to).map((day) => [day, done(day)]));
const cell = (day, amount, more = {}) => ({ day, account: 1, provider: 'openai', source: 1, project: null, environment: null, unit: 'USD', kind: 'usage', class: 'reported', amount: parseAmount(amount), ...more });
const usd = (cells) => toDecimal(total(cells).unit('USD').gross);

test('unknown is told apart from zero', () => {
  const state = (record, day, more) => dayState(record, day, { today: TODAY, ...more });
  assert.deepEqual(state(undefined, '2026-12-10'), { state: 'missing', reason: 'no_reading' });
  assert.deepEqual(state(undefined, '2026-12-10', { since: '2026-12-15' }), { state: 'untracked', reason: 'before_first_reading' });
  assert.equal(state(undefined, TODAY).state, 'open');
  assert.equal(state(undefined, '2026-12-22').state, 'future');
  assert.equal(state(done('2026-12-10'), '2026-12-10').state, 'complete');
  assert.deepEqual(state({ state: 'complete', checkedAt: '2026-12-10T15:00:00.000Z' }, '2026-12-10'), { state: 'partial', reason: 'not_read_since' });
  assert.equal(state({ state: 'complete', checkedAt: '2026-12-11T05:00:00.000Z' }, '2026-12-10', { settleHours: 24 }).state, 'settling');
  assert.equal(state({ state: 'complete', checkedAt: '2026-12-12T00:00:00.000Z' }, '2026-12-10', { settleHours: 24 }).state, 'complete');
  // To the moment: read as the day ended it is complete, and a millisecond before it is not.
  assert.equal(state({ state: 'complete', checkedAt: '2026-12-11T00:00:00.000Z' }, '2026-12-10').state, 'complete');
  assert.equal(state({ state: 'complete', checkedAt: '2026-12-10T23:59:59.999Z' }, '2026-12-10').state, 'partial');
  assert.equal(state(undefined, '2026-12-15', { since: '2026-12-15' }).state, 'missing', 'the first day itself was being watched');
  // What is known in part stays that, today and while it can still change.
  const part = { state: 'partial', reason: 'top_up', checkedAt: '2026-12-21T15:00:00.000Z' };
  assert.deepEqual(state(part, TODAY), { state: 'partial', reason: 'top_up' });
  assert.deepEqual(state(part, '2026-12-20', { settleHours: 48 }), { state: 'partial', reason: 'top_up' });
  assert.equal(state({ ...part, reason: null }, TODAY).reason, 'incomplete');
  assert.deepEqual(state({ state: 'spread', reason: 'long_gap', checkedAt: '2026-12-12T00:00:00.000Z' }, '2026-12-10'), { state: 'spread', reason: 'long_gap' });
});

test('how much of a day is still open', () => {
  const at = (checkedAt, more = {}) => ({ state: 'complete', checkedAt, ...more });
  const open = (record, day, more) => unknownMs(record, day, { today: TODAY, ...more }) / HOUR;
  assert.equal(open(at('2026-12-21T18:00:00.000Z'), TODAY), 6);
  assert.equal(open(at('2026-12-21T18:00:00.000Z'), TODAY, { lagHours: 4 }), 10);
  assert.equal(open(done('2026-12-10'), '2026-12-10', { lagHours: 24 }), 0, 'a settled day is closed');
  assert.equal(open(undefined, '2026-12-10'), 24);
  assert.equal(open(undefined, '2026-12-10', { since: '2026-12-15' }), 0, 'nothing is made up for days before the first record');
  assert.equal(open(undefined, '2026-12-15', { since: '2026-12-15' }), 24, 'the first day itself was being watched');
  assert.equal(open(at('2026-12-11T10:00:00.000Z', { state: 'partial', knownMs: 20 * HOUR }), '2026-12-10'), 4);
  assert.equal(open(at('2026-12-11T10:00:00.000Z', { state: 'partial' }), '2026-12-10'), 0, 'an unreadable line has no size');
});

test('gaps are listed as ranges a person can read', () => {
  const records = covered('2026-12-10', '2026-12-20');
  records.delete('2026-12-13');
  records.delete('2026-12-14');
  records.set('2026-12-16', { state: 'partial', reason: 'top_up', checkedAt: '2026-12-17T01:00:00.000Z' });
  const { counts, gaps } = coverageOf(records, '2026-12-08', '2026-12-31', { today: TODAY, since: '2026-12-10' });
  assert.deepEqual(gaps, [
    { from: '2026-12-08', to: '2026-12-09', state: 'untracked', reason: 'before_first_reading' },
    { from: '2026-12-13', to: '2026-12-14', state: 'missing', reason: 'no_reading' },
    { from: '2026-12-16', to: '2026-12-16', state: 'partial', reason: 'top_up' },
  ]);
  assert.deepEqual(counts, { complete: 8, spread: 0, settling: 0, open: 1, partial: 1, missing: 2, untracked: 2 });
  const known = (from, to) => Object.values(coverageOf(records, from, to, { today: TODAY }).counts).reduce((a, b) => a + b);
  assert.deepEqual([known('2026-12-12', '2026-12-12'), known(TODAY, TODAY), known('2026-12-22', '2026-12-31')], [1, 1, 0], 'one day, today and only days to come');
});

test('the pace uses only days that are fully known', () => {
  const records = covered('2026-11-01', '2026-12-20');
  records.set('2026-12-19', { state: 'partial', reason: 'top_up', checkedAt: '2026-12-20T01:00:00.000Z' });
  records.delete('2026-12-18');
  assert.deepEqual(paceDays(records, { today: TODAY }), ['2026-12-20', '2026-12-17', '2026-12-16', '2026-12-15', '2026-12-14', '2026-12-13', '2026-12-12']);
  assert.equal(paceDays(records, { today: TODAY, method: 'month' }).length, 18);
  // The month method never rests on fewer days than the other one: on the 2nd that would be a single day.
  const all = covered('2026-11-01', '2026-12-20');
  const month = (today) => paceDays(all, { today, method: 'month' });
  assert.deepEqual(month('2026-12-01'), ['2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27', '2026-11-26', '2026-11-25', '2026-11-24']);
  assert.deepEqual(month('2026-12-02'), ['2026-12-01', '2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27', '2026-11-26', '2026-11-25']);
  assert.deepEqual([month('2026-12-08').at(-1), month('2026-12-08').length], ['2026-12-01', 7]);
  assert.deepEqual([month('2026-12-09').at(-1), month('2026-12-09').length], ['2026-12-01', 8]);
});

test('a day counts for the pace once it was read to its end, and for five weeks', () => {
  const read = (checkedAt) => ({ state: 'complete', checkedAt });
  assert.deepEqual(paceDays(new Map([['2026-12-20', read('2026-12-21T00:00:00.000Z')], ['2026-12-19', read('2026-12-19T23:59:59.999Z')]]), { today: TODAY }), ['2026-12-20']);
  // Five weeks before the 21st of December is the 16th of November.
  assert.deepEqual(paceDays(covered('2026-11-10', '2026-11-17'), { today: TODAY }), ['2026-11-17', '2026-11-16']);
  assert.equal(paceStart(TODAY), '2026-11-16');
});

test('each source, currency and kind has a pace of its own, whichever projects it belonged to', () => {
  const records = covered('2026-12-01', '2026-12-20');
  const cells = eachDay('2026-12-14', '2026-12-20').flatMap((d, i) => [
    cell(d, '1', { project: i % 2, environment: 'production' }), cell(d, '3', { project: 7 }), cell(d, '5', { source: 2 }), cell(d, '2', { unit: 'EUR' }), cell(d, '-0.5', { kind: 'discount' }),
  ]);
  const { cells: more } = expectedCharges(cells, { accounts: new Map([[1, { records, live: true }]]), today: TODAY, from: '2026-12-22', to: '2026-12-31' });
  const by = groupBy(more, (c) => [c.source, c.unit, c.kind].join(' '));
  assert.deepEqual([...by].map(([name, totals]) => [name, toDecimal([...totals.units.values()][0].gross)]).sort(), [['1 EUR usage', '20'], ['1 USD discount', '-5'], ['1 USD usage', '40'], ['2 USD usage', '50']]);
  // Whoever gives the recorded charges to their projects does so with these.
  assert.ok(more.every((c) => c.project === null && c.environment === null && c.expected && c.class === 'estimated'));
});

test('a discount counts, whichever source it is on, and an account never costs less than nothing a day', () => {
  const accounts = new Map([[1, { records: covered('2026-12-01', '2026-12-20'), live: true }]]);
  const context = { accounts, today: TODAY, from: '2026-12-22', to: '2026-12-31' };
  const week = (amount, more) => eachDay('2026-12-14', '2026-12-20').map((d) => cell(d, amount, more));
  const discount = (amount, source) => week(amount, { kind: 'discount', source });
  // $10 a day and $3 off: $7 a day, on one source, on two, or on none.
  for (const source of [1, 2, null]) {
    const cells = [...week('10'), ...discount('-3', source)];
    assert.equal(usd(expectedCharges(cells, context).cells), '70');
    assert.equal(toDecimal(burn(cells, context).get('USD')), '7');
  }
  // More off than was used: nothing is expected, and nothing is given back. Euros are another matter.
  const more = [...week('10'), ...discount('-12', 2), ...week('1', { unit: 'EUR' })];
  assert.deepEqual([...groupBy(expectedCharges(more, context).cells, (c) => c.unit)].map(([unit, t]) => [unit, toDecimal(t.unit(unit).gross)]), [['EUR', '10']]);
  assert.deepEqual([...burn(more, context)].map(([unit, n]) => [unit, toDecimal(n)]), [['EUR', '1']]);
});

test('an account in use that nobody could read for a long time goes on as before', () => {
  // $9 a day until October 10. A plan of $25 came on September 20 and would have come round on October 20.
  const records = covered('2026-08-01', '2026-10-10');
  const cells = [...eachDay('2026-08-01', '2026-10-10').map((d) => cell(d, d < '2026-10-04' ? '1' : '9')), cell('2026-09-20', '25', { kind: 'fee' })];
  const ask = (info, from = '2026-12-01') => expectedCharges(cells, { accounts: new Map([[1, { records, since: '2026-08-01', ...info }]]), today: TODAY, from, to: '2026-12-31' });
  const { cells: more, basis } = ask({ live: true, until: '2026-10-10' });
  assert.equal(usd(more), '304', '31 days at $9 and the plan on the 20th');
  assert.deepEqual(basis, [{ account: 1, days: 7, from: '2026-10-04', to: '2026-10-10', unreadDays: 20, state: 'ok' }]);
  assert.deepEqual(more.filter((c) => c.due).map((c) => [c.day, toDecimal(c.amount)]), [['2026-12-20', '25']]);
  assert.deepEqual(ask({ live: true, until: '2026-10-10' }, '2026-10-01').cells.filter((c) => c.due).map((c) => c.day), ['2026-10-20', '2026-11-20', '2026-12-20']);
  assert.equal(toDecimal(burn(cells, { accounts: new Map([[1, { records, live: true, until: '2026-10-10' }]]), today: TODAY }).get('USD')), '9');
  // Five weeks from the last day anything is known about, and no more than that.
  assert.deepEqual([paceStart(TODAY, { live: true, until: '2026-10-10' }), feesStart(TODAY, { live: true, until: '2026-10-10' })], ['2026-09-06', '2026-08-02']);
  for (const until of [TODAY, '2026-12-20', null]) assert.deepEqual([paceStart(TODAY, { live: true, until }), feesStart(TODAY, { live: true, until })], ['2026-11-16', '2026-10-12']);
  // One that was disconnected has stopped.
  assert.deepEqual([ask({ live: false, until: '2026-10-10' }).cells, paceStart(TODAY, { live: false, until: '2026-10-10' })], [[], '2026-11-16']);
});

test('forecast = recorded + pace × what is not covered', () => {
  // $2 a day for twenty days, $1 so far today, read at 12:00. 12 hours of today and 10 days are open.
  const records = covered('2026-12-01', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-21T12:00:00.000Z' });
  const cells = [...eachDay('2026-12-01', '2026-12-20').map((d) => cell(d, '2')), cell(TODAY, '1')];
  const { cells: more, basis } = expectedCharges(cells, { accounts: new Map([[1, { records, live: true }]]), today: TODAY, from: '2026-12-01', to: '2026-12-31' });
  assert.equal(usd(more), '21'); // 2 × 10.5
  assert.equal(usd([...cells, ...more]), '62');
  assert.deepEqual(basis, [{ account: 1, days: 7, from: '2026-12-14', to: '2026-12-20', unreadDays: 0, state: 'ok' }]);
});

test('a monthly fee is expected again on its day, and never averaged into a daily pace', () => {
  const records = covered('2026-11-01', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-22T00:00:00.000Z' });
  const accounts = new Map([[1, { records, live: true }]]);
  const fee = (day, amount, more) => cell(day, amount, { kind: 'fee', ...more });
  const ahead = (cells, to = '2026-12-31') => expectedCharges(cells, { accounts, today: TODAY, from: '2026-12-01', to }).cells.map((c) => [c.day, c.kind, toDecimal(c.amount)]);

  // Charged three days ago: it is in the total already, and nothing more is due this month.
  assert.deepEqual(ahead([fee('2026-12-18', '25')]), []);
  assert.deepEqual(ahead([fee('2026-12-18', '25')], '2027-02-28'), [['2027-01-18', 'fee', '25'], ['2027-02-18', 'fee', '25']]);
  // Charged late last month: it is still to come.
  assert.deepEqual(ahead([fee('2026-11-25', '25')]), [['2026-12-25', 'fee', '25']]);
  assert.deepEqual(ahead([fee('2026-11-10', '25')]), [], 'due eleven days ago and not charged again: it has ended');
  assert.deepEqual(ahead([fee('2026-11-10', '25')], '2027-02-28'), [], 'and it does not start again later');
  // Renewed two days early this time, or five. Six days early is another fee.
  assert.deepEqual(ahead([fee('2026-11-22', '25'), fee('2026-12-20', '25')]), []);
  assert.deepEqual(ahead([fee('2026-11-25', '25'), fee('2026-12-20', '25')]), []);
  assert.deepEqual(ahead([fee('2026-11-26', '25'), fee('2026-12-20', '25')]), [['2026-12-26', 'fee', '25']]);
  // Charged today: due again in a month. Money given back is not.
  assert.deepEqual(ahead([fee(TODAY, '25')], '2027-01-31'), [['2027-01-21', 'fee', '25']]);
  assert.deepEqual(ahead([fee('2026-12-18', '-25')], '2027-01-31'), []);
  // Of a period that begins later, only what falls into it.
  const later = (from) => expectedCharges([fee('2026-12-18', '25')], { accounts, today: TODAY, from, to: '2027-02-28' }).cells.map((c) => c.day);
  assert.deepEqual([later('2027-01-18'), later('2027-01-19')], [['2027-01-18', '2027-02-18'], ['2027-02-18']]);
  // The 31st comes round on the last day of a shorter month.
  assert.deepEqual(expectedCharges([fee('2026-12-31', '9')], { accounts: new Map([[1, { records: covered('2026-12-01', '2027-01-04'), live: true }]]), today: '2027-01-05', from: '2027-01-01', to: '2027-04-30' }).cells.map((c) => c.day), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(expectedCharges([fee('2026-11-25', '25')], { accounts: new Map([[1, { records, live: false }]]), today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells, [], 'not after the account was disconnected');

  // Next to usage of $2 a day, both rules apply on their own.
  const both = [...eachDay('2026-12-01', '2026-12-21').map((d) => cell(d, '2')), fee('2026-12-18', '25'), fee('2026-11-30', '7')];
  assert.equal(usd(expectedCharges(both, { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells), '27'); // 10 × 2 + 7
  assert.equal(toDecimal(burn(both, { accounts, today: TODAY }).get('USD')), '2');
});

test('a plan of the last day of a month stays one, however long the month is', () => {
  const at = (today, ...days) => {
    const yesterday = addDays(today, -1);
    const records = covered('2026-08-01', yesterday).set(yesterday, { state: 'complete', checkedAt: `${today}T08:00:00.000Z` });
    return expectedCharges(days.map((day) => cell(day, '50', { kind: 'fee' })), { accounts: new Map([[1, { records, live: true }]]), today, from: `${today.slice(0, 8)}01`, to: '2027-05-31' }).cells.map((c) => c.day);
  };
  // October 31 and November 30: December's comes on the 31st, and is not given up on the day before.
  assert.deepEqual(at('2026-12-31', '2026-10-31', '2026-11-30'), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  // The short month in between does not turn the 31st into the 28th, nor the 30th into it.
  for (const today of ['2027-03-28', '2027-03-29', '2027-03-31']) assert.equal(at(today, '2026-12-31', '2027-01-31', '2027-02-28')[0], '2027-03-31', today);
  assert.equal(at('2027-03-29', '2026-12-30', '2027-01-30', '2027-02-28')[0], '2027-03-30');
  assert.equal(at('2027-03-31', '2026-12-30', '2027-01-30', '2027-02-28')[0], undefined, 'due on the 30th, and that day is over');
  // One charge alone does not say which it is, so it has until the last day.
  assert.equal(at('2027-03-30', '2027-02-28')[0], '2027-03-31');
  // One in the middle of a month, or a day before its end, keeps its day.
  assert.equal(at('2026-12-15', '2026-11-29')[0], '2026-12-29');
  assert.equal(at('2027-03-30', '2027-01-27', '2027-02-27')[0], undefined);
});

test('of several fees, each comes round for itself', () => {
  const accounts = new Map([[1, { records: covered('2026-11-01', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-21T12:00:00.000Z' }), live: true }]]);
  const ahead = (...fees) => expectedCharges(fees.map(([day, amount]) => cell(day, amount, { kind: 'fee' })), { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells.map((c) => [c.day, toDecimal(c.amount)]).sort();

  // Ten phone numbers on the 20th and a short code on the 23rd: the numbers came, the code is still to come.
  assert.deepEqual(ahead(['2026-11-20', '11.5'], ['2026-11-23', '1000'], ['2026-12-20', '11.5']), [['2026-12-23', '1000']]);
  // A charge on its own day comes before one of the same amount, and that before the nearest.
  assert.deepEqual(ahead(['2026-11-20', '7'], ['2026-11-23', '9'], ['2026-12-20', '9']), [['2026-12-23', '9']], 'the first got dearer');
  assert.deepEqual(ahead(['2026-11-22', '5'], ['2026-11-24', '1000'], ['2026-12-20', '1000']), [['2026-12-22', '5']], 'the second came four days early');
  assert.deepEqual(ahead(['2026-11-22', '5'], ['2026-11-24', '6'], ['2026-12-20', '7']), [['2026-12-24', '6']], 'no amount says which it was');
  // Two that came, two that are due.
  assert.deepEqual(ahead(['2026-11-19', '1'], ['2026-11-20', '2'], ['2026-11-24', '3'], ['2026-11-25', '4'], ['2026-12-19', '1'], ['2026-12-20', '2']), [['2026-12-24', '3'], ['2026-12-25', '4']]);
});

test('fees of one source and one day are told apart', () => {
  const accounts = new Map([[1, { records: covered('2026-11-01', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-21T12:00:00.000Z' }), live: true }]]);
  const ahead = (...fees) => expectedCharges(fees.map(([day, amount, item]) => cell(day, amount, { kind: 'fee', item })), { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells.map((c) => [c.day, toDecimal(c.amount)]).sort();

  // Two plans of the 22nd. One came two days early, so the other is still to come.
  assert.deepEqual(ahead(['2026-11-22', '20', 'Plan'], ['2026-11-22', '5', 'Numbers'], ['2026-12-20', '20', 'Plan']), [['2026-12-22', '5']]);
  assert.deepEqual(ahead(['2026-11-22', '20', 'Plan'], ['2026-11-22', '5', 'Numbers'], ['2026-12-20', '5', 'Numbers']), [['2026-12-22', '20']]);
  assert.deepEqual(ahead(['2026-11-22', '5', 'North'], ['2026-11-22', '5', 'South'], ['2026-12-20', '5', 'Something else']), [['2026-12-22', '5']], 'one for one, whatever they are called');
  assert.deepEqual(ahead(['2026-11-22', '20', 'Plan'], ['2026-11-22', '5', 'Numbers'], ['2026-12-20', '20', 'Plan'], ['2026-12-20', '5', 'Numbers']), []);
  // What is left of one day comes round as one amount.
  assert.deepEqual(ahead(['2026-11-22', '20', 'Plan'], ['2026-11-22', '5', 'Numbers'], ['2026-11-22', '3', 'Storage'], ['2026-12-19', '20', 'Plan']), [['2026-12-22', '8']]);
  // The name says more than the day, and the day more than the amount.
  assert.deepEqual(ahead(['2026-11-22', '10', 'Plan'], ['2026-11-22', '12', 'Numbers'], ['2026-12-20', '12', 'Plan']), [['2026-12-22', '12']], 'the plan got dearer');
  assert.deepEqual(ahead(['2026-11-20', '10', 'Plan'], ['2026-11-22', '12', 'Numbers'], ['2026-12-20', '12', 'Numbers']), [], 'the numbers came early, and the plan did not come');
  assert.deepEqual(ahead(['2026-11-19', '10', 'Plan'], ['2026-11-22', '10', 'Plan'], ['2026-12-19', '12', 'Plan']), [['2026-12-22', '10']]);
  assert.deepEqual(ahead(['2026-11-22', '0.010680447'], ['2026-11-22', '0.020881599'], ['2026-12-20', '0.006755321']), [['2026-12-22', '0.020881599']], 'nothing says which it was, so the nearest');

  // Seats come round with their discount, and what was paid back on the same day does not come again.
  assert.deepEqual(ahead(['2026-11-25', '21', 'Seats'], ['2026-11-25', '-6', 'Seats, discount']), [['2026-12-25', '15']]);
  assert.deepEqual(ahead(['2026-11-25', '21', 'Plan'], ['2026-11-25', '-21', 'Plan, paid back']), []);
  assert.deepEqual(ahead(['2026-11-22', '21', 'Seats'], ['2026-11-22', '-6', 'Seats, discount'], ['2026-12-20', '28', 'Seats'], ['2026-12-20', '-8', 'Seats, discount']), []);
  // An invoice with very many lines counts as one charge.
  const invoice = (day, lines) => Array.from({ length: lines }, (_, i) => [day, '1', `Domain ${i}`]);
  assert.deepEqual(ahead(...invoice('2026-11-22', 50), ...invoice('2026-12-20', 49)), [['2026-12-22', '1']]);
  assert.deepEqual(ahead(...invoice('2026-11-22', 51), ...invoice('2026-12-20', 49)), []);
});

test('a fee is expected until the day it is due on is fully known', () => {
  const fee = (day, amount = '25') => cell(day, amount, { kind: 'fee' });
  const ahead = (records, cells, to = '2027-02-28', today = TODAY) => expectedCharges(cells, { accounts: new Map([[1, { records, live: true }]]), today, from: '2026-12-01', to }).cells.map((c) => [c.day, toDecimal(c.amount)]);
  const noon = (records) => records.set(TODAY, { state: 'complete', checkedAt: '2026-12-21T12:00:00.000Z' });

  // Due today, and today is only half over.
  assert.deepEqual(ahead(noon(covered('2026-11-01', '2026-12-20')), [fee('2026-11-21')], '2026-12-31'), [['2026-12-21', '25']]);
  assert.deepEqual(ahead(noon(covered('2026-11-01', '2026-12-20')), [fee('2026-11-21')]), [['2026-12-21', '25'], ['2027-01-21', '25'], ['2027-02-21', '25']]);
  assert.deepEqual(ahead(noon(covered('2026-11-01', '2026-12-20')), [fee('2026-11-21'), fee(TODAY)], '2026-12-31'), [], 'it came this morning');
  // The day is over and it did not come: it has ended, for good.
  assert.deepEqual(ahead(covered('2026-11-01', TODAY).set(TODAY, { state: 'complete', checkedAt: '2026-12-22T00:00:00.000Z' }), [fee('2026-11-21')], '2027-02-28', '2026-12-22'), []);
  // Due on the 18th, which could not be read. The usage of that day is estimated, and so is this.
  const torn = covered('2026-11-01', '2026-12-20');
  torn.delete('2026-12-18');
  assert.deepEqual(ahead(torn, [fee('2026-11-18')], '2026-12-31'), [['2026-12-18', '25']]);
  assert.deepEqual(ahead(torn, [fee('2026-11-17')], '2026-12-31'), []);
  // The same when that day was read in part. Nothing is made up for the day itself, but the plan may be in what is missing.
  const part = covered('2026-11-01', '2026-12-20').set('2026-12-18', { state: 'partial', reason: 'unreadable', checkedAt: '2026-12-20T12:00:00.000Z' });
  assert.deepEqual(ahead(part, [fee('2026-11-18')], '2026-12-31'), [['2026-12-18', '25']]);
  // Also when that day is all that is asked about, so that there is nothing else to estimate.
  assert.deepEqual(expectedCharges([fee('2026-11-18')], { accounts: new Map([[1, { records: part, live: true }]]), today: TODAY, from: '2026-12-17', to: '2026-12-18' }).cells.map((c) => [c.day, toDecimal(c.amount)]), [['2026-12-18', '25']]);
  // Due on December 5, which was never read, and charged last on November 5: further back than the pace looks.
  const early = covered('2026-10-01', '2026-12-20');
  early.delete('2026-12-05');
  assert.deepEqual(ahead(early, [fee('2026-11-05')]), [['2026-12-05', '25'], ['2027-01-05', '25'], ['2027-02-05', '25']]);
  assert.deepEqual(ahead(covered('2026-10-01', '2026-12-20'), [fee('2026-11-05')]), []);
});

test('fees that come round again are marked, a price per day is not', () => {
  const records = covered('2026-11-01', '2026-12-20');
  const cells = [cell('2026-11-25', '25', { kind: 'fee' }), ...eachDay('2026-12-01', '2026-12-20').flatMap((d) => [cell(d, '3', { kind: 'fee', source: 2 }), cell(d, '1', { source: 3 })])];
  const { cells: more } = expectedCharges(cells, { accounts: new Map([[1, { records, live: true }]]), today: TODAY, from: '2026-12-22', to: '2026-12-31' });
  assert.deepEqual([true, false].map((due) => usd(more.filter((c) => c.due === due))), ['25', '40']);
});

test('the plan of a new account is not taken for a price per day', () => {
  // $25 for the month, charged on the first day the account was there.
  const known = (from) => ({ accounts: new Map([[1, { records: covered(from, '2026-12-20'), since: from, live: true }]]), today: TODAY });
  const plan = (day) => cell(day, '25', { kind: 'fee' });
  for (const first of ['2026-12-20', '2026-12-19', '2026-12-18']) {
    const rest = expectedCharges([plan(first)], { ...known(first), from: '2026-12-01', to: '2027-01-31' }).cells;
    assert.deepEqual(rest.map((c) => [c.day, toDecimal(c.amount)]), [[`2027-01-${first.slice(8)}`, '25']], `known since ${first}`);
    assert.equal(burn([plan(first)], known(first)).size, 0);
  }
  // Three days, and it came on two of them: that is a price per day.
  assert.equal(toDecimal(burn([plan('2026-12-18'), plan('2026-12-20')], known('2026-12-18')).get('USD')), '16.666666667');
});

test('a fee that is charged every day is a daily price', () => {
  const records = covered('2026-12-01', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-22T00:00:00.000Z' });
  const accounts = new Map([[1, { records, live: true }]]);
  const cells = eachDay('2026-12-01', '2026-12-21').map((d) => cell(d, '3', { kind: 'fee' }));
  assert.equal(usd(expectedCharges(cells, { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells), '30');
  assert.equal(toDecimal(burn(cells, { accounts, today: TODAY }).get('USD')), '3');

  // On more than half of the days, that is. $7 on four of the last seven days is $4 a day.
  const perDay = (days, method) => burn(days.map((d) => cell(`2026-12-${String(d).padStart(2, '0')}`, '7', { kind: 'fee' })), { accounts, today: TODAY, method }).get('USD');
  assert.equal(toDecimal(perDay([14, 16, 18, 20])), '4');
  assert.equal(perDay([14, 16, 18]), undefined, 'on three of them, those are three fees');
  // On the 2nd of a month that is counted by itself, a plan of the 1st is one of one day. It is a plan all the same.
  const second = { accounts: new Map([[1, { records: covered('2026-10-01', '2026-12-01'), live: true }]]), today: '2026-12-02', method: 'month' };
  const plan = ['2026-10-01', '2026-11-01', '2026-12-01'].map((d) => cell(d, '100', { kind: 'fee' }));
  assert.equal(burn(plan, second).size, 0);
  assert.equal(toDecimal(burn(eachDay('2026-11-20', '2026-12-01').map((d) => cell(d, '3', { kind: 'fee' })), second).get('USD')), '3');
  // This month has twenty full days.
  assert.equal(perDay([1, 3, 5, 7, 9, 11, 13, 15, 17, 19], 'month'), undefined);
  assert.equal(toDecimal(perDay([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 20], 'month')), '3.85');
});

test('what is spent per day leaves out ended accounts and days that can still change', () => {
  // The 20th was read six hours after it ended, when only $0.40 of it had arrived.
  const records = covered('2026-12-01', '2026-12-19').set('2026-12-20', { state: 'complete', checkedAt: '2026-12-21T06:00:00.000Z' });
  const cells = [...eachDay('2026-12-01', '2026-12-19').map((d) => cell(d, '2')), cell('2026-12-20', '0.4')];
  const perDay = (info) => toDecimal(burn(cells, { accounts: new Map(info ? [[1, { records, ...info }]] : []), today: TODAY }).get('USD') ?? 0n);
  assert.equal(perDay({ live: true, settleHours: 12 }), '2');
  assert.equal(perDay({ live: true }), '1.771428571', '(6 × 2 + 0.40) ÷ 7');
  assert.equal(perDay({ live: false }), '0');
  assert.equal(perDay(null), '0');
});

test('discounts that are larger than the usage do not make the rest of the month cheaper', () => {
  const accounts = new Map([[1, { records: covered('2026-12-01', '2026-12-20'), live: true }]]);
  const cells = eachDay('2026-12-14', '2026-12-20').flatMap((d) => [cell(d, '1'), cell(d, '-3', { kind: 'discount' })]);
  assert.deepEqual(expectedCharges(cells, { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells, []);
  assert.equal(burn(cells, { accounts, today: TODAY }).size, 0);
});

test('the smallest amounts are rounded once, and nothing is added to them', () => {
  const accounts = new Map([[1, { records: covered('2026-12-01', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-22T00:00:00.000Z' }), live: true }]]);
  const next = (billionths) => expectedCharges([cell('2026-12-18', '0', { amount: billionths })], { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells.map((c) => c.amount);
  // Ten days are left, and the pace is a seventh of it: 1 × 10 ÷ 7 = 1.43 and 2 × 10 ÷ 7 = 2.86.
  assert.deepEqual([next(1n), next(2n)], [[1n], [1n, 1n, 1n]]);
  const perDay = (billionths) => burn([cell('2026-12-18', '0', { amount: billionths })], { accounts, today: TODAY }).get('USD');
  assert.deepEqual([perDay(3n), perDay(4n)], [0n, 1n], '3 ÷ 7 is less than a half, 4 ÷ 7 is more');
});

test('purchases, tax and corrections are not expected again', () => {
  const accounts = new Map([[1, { records: covered('2026-11-01', TODAY), live: true }]]);
  for (const kind of ['purchase', 'tax', 'refund', 'adjustment', 'credit']) {
    const cells = [cell('2026-12-18', '1000', { kind }), cell('2026-11-28', '1000', { kind })];
    assert.deepEqual(expectedCharges(cells, { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' }).cells, [], kind);
  }
});

test('a day that was never read is estimated; days before the account was known are not', () => {
  const records = covered('2026-12-10', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: '2026-12-21T23:59:59.999Z' });
  records.delete('2026-12-15');
  const cells = eachDay('2026-12-10', '2026-12-20').filter((d) => d !== '2026-12-15').map((d) => cell(d, '3'));
  const run = (since) => expectedCharges(cells, { accounts: new Map([[1, { records, since, live: true }]]), today: TODAY, from: '2026-12-01', to: TODAY });
  const known = run('2026-12-10');
  assert.equal(known.basis[0].unreadDays, 1);
  assert.ok(Math.abs(Number(usd(known.cells)) - 3) < 0.0001);
});

test('one-off lines do not set the pace', () => {
  const records = covered('2026-12-01', '2026-12-20');
  const cells = [...eachDay('2026-12-14', '2026-12-20').map((d) => cell(d, '1')), cell('2026-12-16', '700', { kind: 'adjustment' }), cell('2026-12-17', '-500', { kind: 'refund' }), cell('2026-12-18', '40', { kind: 'tax' })];
  const { cells: more } = expectedCharges(cells, { accounts: new Map([[1, { records, live: true }]]), today: TODAY, from: '2026-12-22', to: '2026-12-31' });
  assert.equal(usd(more), '10');
});

test('disconnected accounts and accounts without a full day add nothing, and say why', () => {
  const cells = [cell('2026-12-20', '5'), cell('2026-12-21', '5', { account: 2 })];
  const { cells: more, basis } = expectedCharges(cells, {
    accounts: new Map([
      [1, { records: covered('2026-12-01', '2026-12-20'), live: false }],
      [2, { records: new Map([[TODAY, { state: 'partial', reason: 'first_reading', checkedAt: '2026-12-21T12:00:00.000Z' }]]), live: true }],
    ]),
    today: TODAY, from: '2026-12-01', to: '2026-12-31',
  });
  assert.equal(more.length, 0);
  assert.deepEqual(basis.map((b) => b.state), ['stopped', 'no_basis']);
  const after = (first) => expectedCharges([], { accounts: new Map([[1, { records: covered(first, '2026-12-20'), live: true }]]), today: TODAY, from: TODAY, to: TODAY }).basis[0].state;
  assert.deepEqual([after('2026-12-19'), after('2026-12-18')], ['thin', 'ok'], 'two full days are few, three will do');
});

test('the forecast of every project, provider and account adds up to the total', () => {
  // Awkward amounts on purpose: nothing here divides evenly.
  const accounts = new Map();
  const cells = [];
  const providers = ['openai', 'anthropic', 'twilio'];
  for (let a = 1; a <= 6; a++) {
    const records = covered('2026-11-10', '2026-12-20').set(TODAY, { state: 'complete', checkedAt: `2026-12-21T0${a}:17:43.021Z` });
    if (a % 2) records.delete(`2026-12-1${a}`);
    accounts.set(a, { records, since: '2026-11-10', live: true, settleHours: a === 2 ? 30 : 0 });
    for (const [i, day] of [...records.keys()].entries()) {
      for (let s = 0; s < 3; s++) cells.push(cell(day, `${((i * 37 + s * 11 + a) % 97) / 7}`.slice(0, 11), { account: a, provider: providers[a % 3], source: a * 10 + s, project: ['harbor', 'papercrane', null][(a + s) % 3] }));
    }
  }
  const { cells: more } = expectedCharges(cells, { accounts, today: TODAY, from: '2026-12-01', to: '2026-12-31' });
  const month = [...cells.filter((c) => c.day >= '2026-12-01'), ...more];
  applyCredits(month, [{ id: 1, scope: 'provider', target: 'anthropic', unit: 'USD', cadence: { unit: 'month', every: 1, anchor: '2026-01-01' }, amounts: [{ from: '2026-01-01', amount: parseAmount('80.123456789') }] }], { from: '2026-12-01', to: '2026-12-31' });
  const all = total(month).unit('USD');
  for (const key of ['project', 'provider', 'account', 'source', 'day', 'class', 'expected']) {
    const parts = [...groupBy(month, (c) => c[key] ?? null).values()].map((t) => t.unit('USD'));
    assert.equal(parts.reduce((sum, f) => sum + f.gross, 0n), all.gross, `${key}: gross`);
    assert.equal(parts.reduce((sum, f) => sum + f.credits, 0n), all.credits, `${key}: credits`);
    assert.equal(parts.reduce((sum, f) => sum + f.net, 0n), all.net, `${key}: net`);
  }
  assert.ok(all.gross >= total(cells.filter((c) => c.day >= '2026-12-01')).unit('USD').gross, 'never below what is recorded');
  assert.equal(Object.values(all.classes).reduce((a, b) => a + b, 0n), all.gross);
});

test('runway is the balance divided by the measured pace', () => {
  const now = new Date('2026-12-21T00:00:00Z');
  const days = ['2026-12-19', '2026-12-20'];
  const spent = pace([cell(days[0], '1'), cell(days[1], '4')], days); // $2.50 a day
  // Another day, a one-off purchase and what is only expected do not count.
  const others = [cell('2026-12-18', '100'), cell(days[1], '100', { kind: 'purchase' }), cell(days[1], '100', { expected: true })];
  assert.deepEqual(pace([cell(days[0], '1'), ...others, cell(days[1], '4')], days), spent);
  assert.deepEqual(runway(parseAmount('10'), spent, now), { days: 4, on: '2026-12-25T00:00:00.000Z' });
  assert.deepEqual(runway(parseAmount('10'), { total: 0n, days: 2 }, now), { reason: 'no_spend' });
  assert.deepEqual(runway(parseAmount('10'), { total: 0n, days: 0 }, now), { reason: 'no_full_day' });
  assert.equal(runway(parseAmount('-1'), spent, now).days, 0);
  assert.equal(runway(parseAmount('9000000000'), { total: 1n, days: 7 }, now).on, null, 'past the end of the calendar');
});

test('$17, $10, $14 gives no runway, because no full day is known', () => {
  const records = new Map([['2026-12-20', { state: 'partial', reason: 'top_up', checkedAt: '2026-12-21T00:00:00.000Z' }]]);
  const days = paceDays(records, { today: TODAY });
  assert.deepEqual(runway(parseAmount('14'), pace([cell('2026-12-20', '7')], days), new Date('2026-12-21T01:00:00Z')), { reason: 'no_full_day' });
});
