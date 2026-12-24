import test from 'node:test';
import assert from 'node:assert/strict';
import { charged, nextCharge, perMonth, perYear, spreadOut, stateOn } from '../../src/engine/schedule.mjs';
import { convert, convertCells, formatRate, parseRate, rateTable } from '../../src/engine/fx.mjs';
import { parseAmount, sum, toDecimal } from '../../src/engine/money.mjs';

const plan = (more) => ({ period: 'month', every: 1, startsOn: '2026-01-10', prices: [{ from: '2026-01-10', amount: parseAmount('20') }], ...more });
const list = (rows) => rows.map((r) => [r.day, toDecimal(r.amount)]);
const totalOf = (rows) => toDecimal(sum(rows.map((r) => r.amount)));

test('a yearly domain is $120 once, or $10 a month, never both', () => {
  const domain = plan({ period: 'year', startsOn: '2026-01-01', prices: [{ from: '2026-01-01', amount: parseAmount('120') }] });
  assert.deepEqual(list(charged(domain, '2026-01-01', '2026-12-31')), [['2026-01-01', '120']]);
  assert.equal(totalOf(spreadOut(domain, '2026-01-01', '2026-12-31')), '120');
  assert.equal(spreadOut(domain, '2026-01-01', '2026-12-31').length, 365);
  assert.equal(toDecimal(perMonth(parseAmount('120'), { period: 'year' })), '10');
});

test('a plan charged on the 31st is charged on the last day of short months', () => {
  const p = plan({ startsOn: '2026-01-31', prices: [{ from: '2026-01-31', amount: parseAmount('5') }] });
  assert.deepEqual(list(charged(p, '2026-01-01', '2026-04-30')), [['2026-01-31', '5'], ['2026-02-28', '5'], ['2026-03-31', '5'], ['2026-04-30', '5']]);
});

test('a price change applies from the next charge, and old charges keep the old price', () => {
  const p = plan({ prices: [{ from: '2026-01-10', amount: parseAmount('20') }, { from: '2026-03-01', amount: parseAmount('25') }] });
  assert.deepEqual(list(charged(p, '2026-02-01', '2026-03-31')), [['2026-02-10', '20'], ['2026-03-10', '25']]);
});

test('charges can be counted from a day before the first one', () => {
  // Paid on the last day of the month since August, and this part of it begins on the 30th of September.
  const p = plan({ anchor: '2026-08-31', startsOn: '2026-09-30' });
  assert.deepEqual(charged(p, '2026-01-01', '2026-12-31').map((c) => c.day), ['2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31']);
  assert.deepEqual(['2026-01-01', '2026-09-29', '2026-09-30', '2026-10-30', '2026-10-31'].map((day) => nextCharge(p, day).day), ['2026-09-30', '2026-09-30', '2026-10-31', '2026-10-31', '2026-11-30']);
  assert.deepEqual(spreadOut(p, '2026-09-01', '2026-10-30').map((c) => c.day).slice(0, 2), ['2026-09-30', '2026-10-01']);
  assert.equal(totalOf(spreadOut(p, '2026-09-01', '2026-10-30')), '20', 'the 30th of September to the day before the next one');
  // A first day between two of them: nothing is due before it, and nothing on it.
  const between = plan({ anchor: '2026-08-31', startsOn: '2026-10-10' });
  assert.deepEqual([charged(between, '2026-09-01', '2026-11-30').map((c) => c.day), nextCharge(between, '2026-09-01').day], [['2026-10-31', '2026-11-30'], '2026-10-31']);
});

test('pauses, trials and cancellations', () => {
  const p = plan({ pauses: [{ from: '2026-02-05', until: '2026-04-01' }], endsOn: '2026-05-31' });
  assert.deepEqual(charged(p, '2026-01-01', '2026-12-31').map((c) => c.day), ['2026-01-10', '2026-04-10', '2026-05-10']);
  assert.deepEqual([stateOn(p, '2026-01-09'), stateOn(p, '2026-01-20'), stateOn(p, '2026-03-01'), stateOn(p, '2026-06-01')], ['upcoming', 'active', 'paused', 'ended']);
  assert.equal(nextCharge(p, '2026-05-10'), null);
  assert.deepEqual(nextCharge(p, '2026-01-10').day, '2026-04-10');

  const trial = plan({ trialUntil: '2026-01-24' });
  assert.equal(stateOn(trial, '2026-01-12'), 'trial');
  assert.deepEqual(charged(trial, '2026-01-01', '2026-02-28').map((c) => c.day), ['2026-01-24', '2026-02-24']);
  assert.equal(nextCharge(plan({ pauses: [{ from: '2026-02-05', until: null }] }), '2026-02-06'), null);
});

test('the day a plan goes on, its last day and the day of a single cost belong to it', () => {
  // Paused from the 10th of February until the 10th of April, when it is charged again. Its last day is the 10th of May.
  const p = plan({ pauses: [{ from: '2026-02-10', until: '2026-04-10' }], endsOn: '2026-05-10' });
  assert.deepEqual(charged(p, '2026-01-10', '2026-12-31').map((c) => c.day), ['2026-01-10', '2026-04-10', '2026-05-10']);
  assert.deepEqual([nextCharge(p, '2026-04-09').day, nextCharge(p, '2026-04-10').day, nextCharge(p, '2026-05-10')], ['2026-04-10', '2026-05-10', null]);
  assert.deepEqual(['2026-02-09', '2026-02-10', '2026-04-09', '2026-04-10', '2026-05-10', '2026-05-11'].map((day) => stateOn(p, day)), ['active', 'paused', 'paused', 'active', 'active', 'ended']);

  const trial = plan({ trialUntil: '2026-01-24' });
  assert.deepEqual(['2026-01-09', '2026-01-10', '2026-01-23', '2026-01-24'].map((day) => stateOn(trial, day)), ['upcoming', 'trial', 'trial', 'active']);
  assert.equal(nextCharge(trial, '2026-01-10').day, '2026-01-24');

  const once = plan({ period: null, startsOn: '2026-03-03' });
  const inRange = (from, to) => charged(once, from, to).length;
  assert.deepEqual([inRange('2026-03-01', '2026-03-02'), inRange('2026-03-01', '2026-03-03'), inRange('2026-03-03', '2026-03-31'), inRange('2026-03-04', '2026-03-31')], [0, 1, 1, 0]);
  assert.deepEqual([nextCharge(once, '2026-03-02').day, nextCharge(once, '2026-03-03')], ['2026-03-03', null]);
  assert.equal(stateOn(once, '2026-03-03'), 'once');
});

test('what is left out has its usual meaning', () => {
  const { every, ...monthly } = plan();
  assert.deepEqual(charged(monthly, '2026-01-01', '2026-03-31').map((c) => c.day), ['2026-01-10', '2026-02-10', '2026-03-10']);
  // The first price also counts for the time before it. Without a price it costs nothing.
  const later = plan({ prices: [{ from: '2026-03-01', amount: parseAmount('20') }, { from: '2026-04-01', amount: parseAmount('30') }] });
  assert.deepEqual(list(charged(later, '2026-02-01', '2026-04-30')), [['2026-02-10', '20'], ['2026-03-10', '20'], ['2026-04-10', '30']]);
  assert.deepEqual(list(charged(plan({ prices: [] }), '2026-01-01', '2026-01-31')), [['2026-01-10', '0']]);
});

test('what it comes to in a year and in a month', () => {
  // A year has 365.25 days on average, and a twelfth of that is 30.4375.
  for (const [amount, period, every, year, month] of [
    ['10', 'month', 1, '120', '10'], ['10', 'month', 2, '60', '5'],
    ['30', 'quarter', 1, '120', '10'], ['30', 'quarter', 2, '60', '5'],
    ['120', 'year', 1, '120', '10'], ['120', 'year', 2, '60', '5'],
    ['1', 'day', 1, '365.25', '30.4375'], ['1', 'day', 2, '182.625', '15.21875'],
    ['7', 'week', 1, '365.25', '30.4375'], ['7', 'week', 2, '182.625', '15.21875'],
    ['49.99', null, 1, '0', '0'],
  ]) {
    assert.deepEqual([perYear, perMonth].map((f) => toDecimal(f(parseAmount(amount), { period, every }))), [year, month], `${amount} every ${every} ${period}`);
  }
  assert.deepEqual([perYear, perMonth].map((f) => toDecimal(f(parseAmount('10'), { period: 'month' }))), ['120', '10']);
});

test('one-time costs, custom intervals', () => {
  const once = plan({ period: null, startsOn: '2026-03-03', prices: [{ from: '2026-03-03', amount: parseAmount('49.99') }] });
  assert.deepEqual(list(charged(once, '2026-03-01', '2026-03-31')), [['2026-03-03', '49.99']]);
  assert.deepEqual(list(spreadOut(once, '2026-03-01', '2026-03-31')), [['2026-03-03', '49.99']]);
  assert.deepEqual(charged(once, '2026-04-01', '2026-04-30'), []);
  const biweekly = plan({ period: 'week', every: 2, startsOn: '2026-12-01' });
  assert.deepEqual(charged(biweekly, '2026-12-01', '2026-12-31').map((c) => c.day), ['2026-12-01', '2026-12-15', '2026-12-29']);
});

test('both views agree over whole periods, to the last billionth', () => {
  const p = plan({ period: 'quarter', startsOn: '2026-01-31', prices: [{ from: '2026-01-31', amount: parseAmount('100.000000001') }] });
  assert.equal(totalOf(charged(p, '2026-01-31', '2027-01-30')), '400.000000004');
  assert.equal(totalOf(spreadOut(p, '2026-01-31', '2027-01-30')), '400.000000004');
  // A period that began before the range still pays for the days inside it.
  assert.ok(spreadOut(p, '2026-02-01', '2026-02-28').length === 28);
  // Three billionths over a week are three days with one, and four with nothing.
  assert.deepEqual(spreadOut(plan({ period: 'week', prices: [{ from: '2026-01-10', amount: 3n }] }), '2026-01-10', '2026-01-16').map((c) => c.amount), [1n, 1n, 1n]);
});

test('exchange rates: direct, inverse, and through the euro', () => {
  const table = rateTable([
    { base: 'EUR', quote: 'USD', day: '2026-12-18', rate: '1.25' }, { base: 'EUR', quote: 'CNY', day: '2026-12-18', rate: '8.75' }, { base: 'GBP', quote: 'USD', day: '2026-12-18', rate: '1.3' },
  ]);
  const one = (from, to, day) => { const r = table.find(from, to, day); return r && toDecimal(convert(parseAmount('1'), r.rate)); };
  assert.equal(one('EUR', 'USD', '2026-12-18'), '1.25');
  assert.equal(one('USD', 'EUR', '2026-12-18'), '0.8');
  assert.equal(one('CNY', 'USD', '2026-12-18'), '0.142857143');
  assert.equal(one('USD', 'CNY', '2026-12-18'), '7');
  assert.equal(one('USD', 'USD', '2026-12-18'), '1');
  assert.equal(table.find('EUR', 'USD', '2026-12-20').day, '2026-12-18', 'the weekend uses Friday');
  assert.equal(table.find('EUR', 'USD', '2026-12-25').day, '2026-12-18', 'a week old is still used');
  assert.equal(table.find('EUR', 'USD', '2026-12-26'), null, 'more than a week old is not used');
  assert.equal(table.find('EUR', 'USD', '2026-12-17'), null, 'a later rate is not used for an earlier day');
  assert.equal(table.find('EUR', 'JPY', '2026-12-18'), null);
  assert.equal(formatRate(parseRate('7.1200')), '7.12');
  assert.deepEqual([parseRate('0.000000000001'), formatRate(1n), parseRate('16250')], [1n, '0.000000000001', 16_250_000_000_000_000n], 'a rate has twelve digits');
  for (const bad of ['', '0', '-1', 'abc', '1e3', '1,2']) assert.throws(() => parseRate(bad), RangeError, bad);
});

test('converted charges keep the original, and charges without a rate are set aside', () => {
  const table = rateTable([{ base: 'EUR', quote: 'USD', day: '2026-12-18', rate: '1.25' }]);
  const cells = [
    { day: '2026-12-18', unit: 'EUR', amount: parseAmount('8'), covered: parseAmount('2') }, { day: '2026-12-18', unit: 'JPY', amount: parseAmount('500'), covered: 0n },
    { day: '2026-12-18', unit: 'credits', amount: parseAmount('9'), covered: 0n }, { day: '2026-12-31', unit: 'EUR', amount: parseAmount('4'), covered: 0n },
  ];
  const { cells: done, left } = convertCells(cells, 'USD', table, '2026-12-19');
  assert.deepEqual(done.map((c) => [c.unit, toDecimal(c.amount)]), [['USD', '10'], ['credits', '9'], ['USD', '5']]);
  assert.deepEqual([done[0].original.unit, toDecimal(done[0].original.amount), done[0].original.rateDay, toDecimal(done[0].covered)], ['EUR', '8', '2026-12-18', '2.5']);
  assert.deepEqual(left.map((c) => c.unit), ['JPY']);
  assert.equal(done[2].original.rateDay, '2026-12-18', 'charges still to come use the latest rate');
});
