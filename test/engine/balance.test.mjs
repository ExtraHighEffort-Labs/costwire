import test from 'node:test';
import assert from 'node:assert/strict';
import { dailySpend, fates, intervals, reach } from '../../src/engine/balance.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';
import { numbers } from '../helpers/numbers.mjs';

const $ = (text) => parseAmount(text);
const at = (text) => new Date(`2026-12-${text}Z`).toISOString();
const reading = (when, balance, more = {}) => ({ at: at(when), balance: balance === null ? null : $(balance), ...more });
const days = (...args) => dailySpend(...args).map((d) => [d.day.slice(8), toDecimal(d.amount), d.state, d.reason]);

test('a falling balance is spend, divided over the days in between by time', () => {
  // $6 over 24 hours: 6 of them on the 10th, 18 on the 11th.
  assert.deepEqual(days([reading('10T00:00', '20'), reading('10T18:00', '17'), reading('11T18:00', '11')]), [
    ['10', '4.5', 'complete', null],
    ['11', '4.5', 'complete', null],
  ]);
});

test('the day a balance is first read is only known from then on', () => {
  const [first, second] = dailySpend([reading('10T15:00', '20'), reading('11T00:00', '18'), reading('12T00:00', '15')]);
  assert.deepEqual([first.state, first.reason, toDecimal(first.amount)], ['partial', 'first_reading', '2']);
  assert.equal(first.knownMs, 86_400_000, 'the hours before the first reading ask for no estimate');
  assert.deepEqual([second.state, toDecimal(second.amount)], ['complete', '3']);
  // First read at 10:00, last without a surprise at 14:00: ten hours nobody asks about, four measured, ten unknown.
  const [torn] = dailySpend([reading('10T10:00', '20'), reading('10T14:00', '18'), reading('11T00:00', '25')]);
  assert.deepEqual([torn.reason, torn.knownMs / 3_600_000], ['top_up', 14]);
});

test('$17, then $10, then $14: at least $7 was spent, and the day says so', () => {
  assert.deepEqual(days([reading('10T00:00', '17'), reading('10T12:00', '10'), reading('10T18:00', '14')]), [
    ['10', '7', 'partial', 'top_up'],
  ]);
});

test('a recorded top-up makes the interval known again', () => {
  const topUp = { at: at('10T15:00'), amount: $('10'), kind: 'top_up', origin: 'user' };
  // 10 + 10 - 14 = $6 on top of the first $7
  assert.deepEqual(days([reading('10T00:00', '17'), reading('10T12:00', '10'), reading('10T18:00', '14')], [topUp]), [
    ['10', '13', 'complete', null],
  ]);
});

test('a top-up smaller than the rise leaves the rest unexplained', () => {
  const [i] = intervals([reading('10T00:00', '10'), reading('10T12:00', '30')], [{ at: at('10T06:00'), amount: $('5'), kind: 'top_up', origin: 'user' }]);
  assert.deepEqual([i.outcome, i.spend, toDecimal(i.inferred)], ['increase', 0n, '15']);
});

test('a refund to the card is not spend', () => {
  assert.deepEqual(days([reading('10T00:00', '50'), reading('11T00:00', '20')], [{ at: at('10T12:00'), amount: $('-25'), kind: 'refund', origin: 'provider' }], { toDay: '2026-12-10' }), [
    ['10', '5', 'complete', null],
  ]);
});

// $34 on the 8th at 08:00. $20 came in early on the 9th, and the balance showed it at 08:00.
const topped = [reading('08T08:00', '34'), reading('09T08:00', '50'), reading('09T14:00', '49'), reading('10T08:00', '45'), { ...reading('12T00:00', '45'), until: at('14T00:00') }];
const entry = (when, amount, more = {}) => ({ at: `2026-12-${when}`, amount: $(amount), kind: 'top_up', origin: 'user', ...more });
const total = (readings, events) => toDecimal(intervals(readings, events).reduce((sum, i) => sum + i.spend, 0n));
const fate = (readings, ...events) => [...fates(readings, events).values()];

test('a top-up entered with only its day belongs to the rise it explains', () => {
  for (const day of ['08', '09', '10']) { // the day it was, in Tokyo, London or Los Angeles, or somebody was a day out
    assert.equal(total(topped, [entry(day, '20')]), '9', day);
    assert.deepEqual(fate(topped, entry(day, '20')), ['counted'], day);
  }
  assert.equal(intervals(topped, [entry('09', '20')])[0].spend, $('4'), 'the money came before 08:00, not at noon');
});

test('a top-up that no rise explains is not counted, until somebody says it is right', () => {
  const steady = [reading('08T00:00', '50'), reading('09T00:00', '49'), reading('09T06:00', '48'), reading('09T18:00', '47'), reading('11T00:00', '42')];
  const spent = (events) => days(steady, events).slice(0, 3).map(([, amount]) => amount);
  assert.deepEqual(spent([entry('09', '20')]), ['1', '3', '4']);
  assert.deepEqual(fate(steady, entry('09', '20')), ['unmatched']);
  assert.deepEqual(spent([entry('09', '20', { sure: true })]), ['1', '23', '4'], 'all of it on the day it was entered for');
  assert.deepEqual(spent([entry('09T10:00:00Z', '20')]), ['1', '23', '4'], 'a time says where it belongs, so with one it counts as it is');
});

test('for somebody who uses that much all the time, a top-up can hide in a fall', () => {
  const busy = Array.from({ length: 12 }, (_, i) => reading(`${String(i + 3).padStart(2, '0')}T09:00`, String(900 - 60 * i + (i > 5 ? 20 : 0))));
  assert.equal(total(busy, []), '640');
  assert.equal(total(busy, [entry('09', '20')]), '660');
  assert.equal(intervals(busy, [entry('09', '20')])[5].spend, $('60'), 'in the fall that was smaller than the others');
});

test('until the balance has been read for long enough, a top-up waits for it', () => {
  const soFar = [reading('08T08:00', '34'), reading('09T05:00', '33')];
  assert.equal(total(soFar, [entry('09', '20')]), '1');
  assert.deepEqual(fate(soFar, entry('09', '20')), ['waiting']);
  assert.deepEqual(fate([], entry('09', '20')), ['waiting']);
  assert.deepEqual(fate([...soFar, reading('09T08:00', '52')], entry('09', '20')), ['counted']);
  assert.deepEqual(fate(topped, entry('01', '20')), ['before'], 'it was in the balance already');
  assert.deepEqual(fate(topped, entry('08', '3')), ['counted'], 'a smaller one explains a part of the rise');
  assert.deepEqual(fate([reading('08T00:00', '9'), reading('09T00:00', null), reading('11T00:00', '8'), reading('12T00:00', '8')], entry('09', '20')), ['unread']);
});

test('several top-ups on one day each find their own rise', () => {
  const list = [reading('09T00:00', '5'), reading('09T06:00', '52'), reading('09T12:00', '40'), reading('09T18:00', '48.5'), reading('12T00:00', '48.5')];
  // $50 and $10 came in; $3, $12 and $1.50 were spent.
  assert.deepEqual(intervals(list, [entry('09', '10'), entry('09', '50')]).map((i) => toDecimal(i.spend)), ['3', '12', '1.5', '0']);
  // Both before one reading: together they explain the rise.
  assert.equal(total([reading('09T00:00', '5'), reading('09T12:00', '62')], [entry('09', '10'), entry('09', '50')]), '3');
});

test('a date from a bank statement is days late, and still finds its rise', () => {
  assert.equal(total(topped, [entry('12', '20')]), '9');
  // Only if the amount fits: $60 is not what made the balance go up by $16.
  assert.equal(total(topped, [entry('12', '60')]), '5');
  assert.equal(total(topped, [entry('12', '20', { sure: true })]), '25', 'somebody who is sure of the day is not second-guessed');
});

// An account with steady use and three top-ups, in cents, read about every `gap` hours for four weeks.
function made(seed, { gap, perDay, late = 0 }) {
  const random = numbers(seed);
  const start = Date.parse('2026-12-01T00:00:00Z');
  const time = (hours) => new Date(start + hours * 3_600_000).toISOString();
  const zone = Math.floor(random() * 26) - 11;
  const use = Array.from({ length: 28 * 24 + 1 }, () => (random() < 0.4 ? 0 : Math.round(random() * perDay * 14)));
  const topUps = Array.from({ length: 3 }, () => ({ at: 11 * 24 + random() * 11 * 24, cents: [500, 1000, 2000, 5000][Math.floor(random() * 4)] }));
  const sum = (list) => list.reduce((total, n) => total + n, 0);
  const added = (hours) => sum(topUps.filter((t) => t.at <= hours).map((t) => t.cents));
  const readings = [];
  let last = 0;
  for (let hours = 0; hours < 28 * 24; hours += (0.7 + random() * 0.6) * gap) {
    last = hours;
    readings.push({ at: time(hours), balance: BigInt(1e5 + added(hours) - sum(use.slice(0, Math.floor(hours)))) });
  }
  const events = topUps.map((t) => ({ at: time(t.at + zone + 24 * late).slice(0, 10), amount: BigInt(t.cents), kind: 'top_up', origin: 'user' }));
  return { truth: sum(use.slice(0, Math.floor(last))), found: Number(intervals(readings, events).reduce((total, i) => total + i.spend, 0n)), added: added(last) };
}

test('with every top-up on record by its day, what was used comes out right for people of all kinds', () => {
  const wrong = [];
  for (const gap of [1, 6, 24]) {
    for (const perDay of [2, 20, 100]) {
      for (let seed = 1; seed <= 20; seed++) {
        const { truth, found } = made(seed * 7919 + gap + perDay, { gap, perDay });
        if (found !== truth) wrong.push(`every ${gap} h, $${perDay} a day, ${seed}: ${found} instead of ${truth}`);
      }
    }
  }
  assert.ok(wrong.length <= 3, `${wrong.length} of 180:\n${wrong.join('\n')}`);
});

test('top-ups with a wrong date are left out rather than made into spend', () => {
  let [invented, added] = [0, 0];
  for (let seed = 1; seed <= 60; seed++) {
    const account = made(seed * 104_729, { gap: 1, perDay: 2, late: 9 });
    invented += Math.max(0, account.found - account.truth);
    added += account.added;
  }
  assert.ok(invented < added / 50, `${invented} of ${added} cents`);
});

test('money that arrives after the time it was sent is not spend in the meantime', () => {
  const late = [reading('09T09:00', '10'), reading('09T10:00', '9'), reading('09T11:00', '28')];
  assert.deepEqual(intervals(late, [entry('09T09:58:00Z', '20')]).map((i) => [i.outcome, toDecimal(i.spend)]), [['measured', '1'], ['measured', '1']]);
});

test('a clock that is a little ahead does not move a top-up into the next stretch', () => {
  // The balance showed the $20 at 08:00, and the provider says they came at 08:30.
  assert.equal(total(topped, [entry('09T08:30:00Z', '20')]), '9');
  assert.equal(total(topped, [entry('09T09:30:00Z', '20')]), '25', 'more than an hour is not a matter of clocks');
});

test('a day on a calendar begins and ends at another time in every part of the world', () => {
  const times = (list) => list.map((ms) => new Date(ms).toISOString().slice(5, 16));
  // The 10th begins on Kiritimati (UTC+14) when it is 10:00 on the 9th in UTC, and ends on Baker Island (UTC-12) at noon on the 11th.
  assert.deepEqual(times(reach('2026-12-10').own), ['12-09T10:00', '12-11T12:00']);
  assert.deepEqual(times(reach('2026-12-10').wide), ['12-05T10:00', '12-15T12:00'], 'and four days for a slow bank');
});

test('an entry with a time comes before one with only a day', () => {
  // One rise of $19, and $20 on record twice: once with its time, once with its day.
  const list = [reading('08T00:00', '10'), reading('09T00:00', '10'), reading('09T06:00', '29'), reading('09T12:00', '27'), reading('12T00:00', '27')];
  const [exact, dated] = [entry('09T03:00:00Z', '20'), entry('09', '20')];
  for (const events of [[exact, dated], [dated, exact]]) {
    assert.equal(total(list, events), '3');
    assert.deepEqual([fates(list, events).get(exact), fates(list, events).get(dated)], ['counted', 'unmatched']);
  }
});

test('while its day is not over, a top-up does not hide in a fall', () => {
  // $60 a day. $20 came in before the reading of the 9th, which fell by only $40.
  const busy = (days) => Array.from({ length: days }, (_, i) => reading(`${String(i + 3).padStart(2, '0')}T09:00`, String(900 - 60 * i + (i > 5 ? 20 : 0))));
  assert.deepEqual([total(busy(7), [entry('09', '20')]), ...fate(busy(7), entry('09', '20'))], ['340', 'waiting'], 'its rise may still come');
  assert.deepEqual([total(busy(9), [entry('09', '20')]), ...fate(busy(9), entry('09', '20'))], ['480', 'counted']);
});

test('much of a top-up can be used in a day, but not in six hours', () => {
  // $20 came in, and the balance rose by $5.
  const rose = (from, to) => [reading('08T00:00', '10'), reading(from, '10'), reading(to, '15'), reading('13T00:00', '15')];
  assert.equal(total(rose('09T00:00', '10T00:00'), [entry('09', '20')]), '15');
  assert.deepEqual([total(rose('09T06:00', '09T12:00'), [entry('09', '20')]), ...fate(rose('09T06:00', '09T12:00'), entry('09', '20'))], ['0', 'unmatched']);
});

test('of two rises that fit, an entry takes the one on its own day, and otherwise rather an earlier one', () => {
  const rises = (list, event) => intervals(list, [event]).map((i) => (i.events.length ? i.to.slice(8, 10) : null)).filter(Boolean);
  const near = [reading('07T12:00', '10'), reading('08T12:00', '10'), reading('08T18:00', '19'), reading('09T06:00', '19'), reading('09T12:00', '28'), reading('13T00:00', '28')];
  assert.deepEqual([rises(near, entry('08', '10')), rises(near, entry('09', '10'))], [['08'], ['09']]);
  // A bank is late more often than early, so a day after the date weighs as much as two before it.
  const far = (before) => [reading('06T12:00', '10'), reading(`${before}T06:00`, '10'), reading(`${before}T12:00`, '19'), reading('14T12:00', '19'), reading('14T18:00', '28'), reading('20T00:00', '28')];
  assert.deepEqual(rises(far('09'), entry('12', '10')), ['09'], '46 hours before the 12th, or 24 after it');
  assert.deepEqual(rises(far('08'), entry('12', '10')), ['14'], '70 hours before the 12th, or 24 after it');
});

test('money taken out belongs to a fall that is large enough', () => {
  const list = [reading('08T00:00', '50'), reading('09T06:00', '49'), reading('09T12:00', '18'), reading('09T18:00', '17'), reading('12T00:00', '17')];
  assert.deepEqual(intervals(list, [entry('09', '-30', { kind: 'refund' })]).map((i) => toDecimal(i.spend)), ['1', '1', '1', '0']);
  assert.equal(total(list, [entry('09', '-40', { kind: 'refund' })]), '33', 'nothing fell by that much');
  assert.deepEqual(fate(list, entry('09', '-40', { kind: 'refund' })), ['unmatched']);
});

test('an entry changes the part of the balance it is about', () => {
  const parts = (granted, toppedUp) => ({ parts: { granted: $(granted), toppedUp: $(toppedUp) } });
  const of = (events, ...ends) => intervals(ends.map(([when, g, t]) => reading(when, toDecimal($(g) + $(t)), parts(g, t))), events).map((i) => [i.outcome, toDecimal(i.spend), toDecimal(i.promo), toDecimal(i.inferred)])[0];
  // $25 of granted credit ran out unused, and $5 that was paid for was spent.
  assert.deepEqual(of([entry('09', '-25', { kind: 'expiry' })], ['09T00:00', '25', '10'], ['10T00:00', '0', '5']), ['measured', '5', '0', '0']);
  // Granted credit went up by 7 of the 10 that were added, so 3 of it were used.
  assert.deepEqual(of([entry('09', '10', { kind: 'grant' })], ['09T00:00', '5', '10'], ['10T00:00', '12', '10']), ['measured', '3', '3', '0']);
  // $30 of granted credit went, and $20 came in, of which $5 are on record.
  assert.deepEqual(of([entry('09', '5')], ['09T00:00', '30', '0'], ['10T00:00', '0', '20']), ['increase', '30', '30', '15']);
  // Both rose: $8 of the $10 granted are left, and $9 of the $12 paid.
  const [grant, paid] = [entry('09', '10', { kind: 'grant' }), entry('09', '12')];
  for (const both of [[grant, paid], [paid, grant]]) assert.deepEqual(of(both, ['09T00:00', '5', '10'], ['10T00:00', '13', '19']), ['measured', '5', '2', '0']);
  assert.deepEqual(of([grant], ['09T00:00', '5', '10'], ['10T00:00', '13', '19']), ['increase', '2', '2', '9']);
  assert.deepEqual(of([paid], ['09T00:00', '5', '10'], ['10T00:00', '13', '19']), ['increase', '3', '0', '8']);
  // Nothing rose, and somebody is sure of the $5: they were paid, so they went from what was paid.
  assert.deepEqual(of([entry('09', '5', { sure: true })], ['09T00:00', '5', '10'], ['10T00:00', '4', '8']), ['measured', '8', '1', '0']);
});

test('a balance that comes in parts only some of the time is compared as a whole', () => {
  const whole = reading('09T00:00', '15');
  const parts = { ...reading('10T00:00', '12'), parts: { granted: $('4'), toppedUp: $('8') } };
  const half = { ...reading('11T00:00', '11'), parts: { granted: $('3'), toppedUp: null } };
  assert.deepEqual(intervals([whole, parts, half, parts, whole]).map((i) => [i.outcome, toDecimal(i.spend), toDecimal(i.promo)]), [
    ['measured', '3', '0'], ['measured', '1', '0'], ['increase', '0', '0'], ['increase', '0', '0'],
  ]);
});

test('a rise of a billionth is a rise', () => {
  assert.deepEqual(intervals([reading('09T00:00', '1'), reading('09T06:00', '1.000000001')]).map((i) => [i.outcome, i.inferred]), [['increase', 1n]]);
});

test('what CostWire 0.1.0 already measured is not measured again', () => {
  // 0.1.0 stored the $5 between its own two readings as a charge. Only the $2 after it is new.
  assert.deepEqual(days([reading('10T00:00', '20', { legacy: true }), reading('10T12:00', '15', { legacy: true }), reading('10T18:00', '13')]), [
    ['10', '2', 'complete', null],
  ]);
});

test('paid and granted credit are compared separately, so topping one up does not hide the other', () => {
  const parts = (granted, toppedUp) => ({ parts: { granted: $(granted), toppedUp: $(toppedUp) } });
  const [day] = dailySpend([reading('10T00:00', '15', parts('5', '10')), reading('10T20:00', '32', parts('2', '30'))]);
  assert.deepEqual([toDecimal(day.amount), toDecimal(day.promo), day.state, day.reason], ['3', '3', 'partial', 'top_up']);
});

test('spend is granted credit only as far as granted credit fell', () => {
  const parts = (granted, toppedUp) => ({ parts: { granted: $(granted), toppedUp: $(toppedUp) } });
  const [day] = dailySpend([reading('10T00:00', '15', parts('5', '10')), reading('11T00:00', '9', parts('0', '9'))]);
  assert.deepEqual([toDecimal(day.amount), toDecimal(day.promo), day.state], ['6', '5', 'complete']);
});

test('nine days without a reading: the total is known, the days are estimates', () => {
  const list = dailySpend([reading('10T00:00', '100'), reading('19T00:00', '91')], [], { fromDay: '2026-12-10', toDay: '2026-12-18' });
  assert.equal(list.length, 9);
  assert.ok(list.every((d) => d.state === 'spread' && toDecimal(d.amount) === '1'));
});

test('an unreadable balance leaves a hole instead of a zero', () => {
  assert.deepEqual(days([reading('10T00:00', '10'), reading('10T06:00', null), reading('10T12:00', '8')]), [
    ['10', '0', 'partial', 'unreadable'],
  ]);
});

test('a balance that stays put is confirmed as no spend', () => {
  assert.deepEqual(days([{ ...reading('10T00:00', '10'), until: at('12T00:00') }]), [
    ['10', '0', 'complete', null], ['11', '0', 'complete', null], ['12', '0', 'complete', null],
  ]);
});

test('the parts of every day add up to what the balance lost', () => {
  const list = [['10T07:13', '100'], ['11T19:47', '88.123456789'], ['13T03:05', '71.000000001'], ['16T23:59', '3.3']].map(([w, b]) => reading(w, b));
  const total = dailySpend(list).reduce((sum, d) => sum + d.amount, 0n);
  assert.equal(toDecimal(total), '96.7');
  assert.deepEqual(dailySpend([]), []);
});
