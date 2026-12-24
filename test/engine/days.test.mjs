import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, bucketEnd, bucketOf, countDays, daysInMonth, diffDays, eachDay, isDay, isMoment, monthEnd, monthOf, periodAt, periodStart, periodsIn, today, weekStart } from '../../src/engine/days.mjs';

test('a day is checked against the calendar', () => {
  assert.equal(isDay('2028-02-29'), true);
  for (const bad of ['2026-02-29', '2026-02-30', '2026-13-01', '2026-1-1', '2026-01-01T00:00:00Z', '', null, 20260101]) assert.equal(isDay(bad), false, String(bad));
});

test('a day nobody can mean is not a day, and no question about one runs forever', () => {
  // 0001-01-01 and 9999-12-31 are how other systems write "never".
  for (const day of ['0000-01-01', '0001-01-01', '1999-12-31', '2200-01-01', '9999-12-31']) assert.equal(isDay(day), false, day);
  for (const day of ['2000-01-01', '2199-12-31']) assert.equal(isDay(day), true, day);
  for (const moment of ['0001-01-01T00:00:00Z', '9999-12-31T23:59:59Z', '+010000-01-01T00:00:00Z', 'soon', '', null, undefined]) assert.equal(isMoment(moment), false, String(moment));
  for (const moment of ['2026-12-01', '2026-12-01T10:00:00Z', '2026-12-01T10:00:00+02:00']) assert.equal(isMoment(moment), true, moment);
  // The callers check their days. Should one forget to, it gets an error and not an endless loop.
  const ends = (fn, what) => {
    try {
      assert.ok(fn().length < 4000, what);
    } catch (err) {
      assert.ok(err instanceof RangeError, `${what}: ${err}`);
    }
  };
  for (const unit of ['day', 'week', 'month', 'quarter', 'year']) {
    const cadence = { unit, every: 1, anchor: '2026-01-31' };
    ends(() => [periodAt(cadence, addDays('0000-01-01', -1))], `the ${unit} before the first year`);
    ends(() => periodsIn(cadence, '9990-01-01', '9999-12-31'), `every ${unit} up to the last year`);
  }
});

test('today is the day in UTC, whatever the computer is set to', () => {
  assert.equal(today(new Date('2026-12-31T23:59:59Z')), '2026-12-31');
  assert.equal(today(new Date('2026-12-31T23:59:59-05:00')), '2027-01-01');
});

test('days are counted across month ends, leap years and clock changes', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-28', 2), '2026-03-30'); // clocks change in Europe on the 29th
  assert.equal(diffDays('2026-02-28', '2026-03-01'), 1);
  assert.equal(countDays('2026-12-01', '2026-12-31'), 31);
  assert.equal(countDays('2026-12-02', '2026-12-01'), 0);
  assert.deepEqual(eachDay('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(daysInMonth('2028-02-10'), 29);
  assert.equal(monthEnd('2026-02-10'), '2026-02-28');
  assert.equal(monthOf('2026-02-10'), '2026-02');
  assert.deepEqual(['2000-02-01', '2100-02-01', '2199-12-31'].map(daysInMonth), [29, 28, 31], 'every fourth century has its leap day');
});

test('months are counted from the first anchor, so the 31st comes back', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
  assert.equal(addMonths('2028-02-29', 48), '2032-02-29');
  assert.equal(addMonths('2026-01-15', -1), '2025-12-15');
});

test('weeks start on Monday', () => {
  assert.equal(weekStart('2026-12-22'), '2026-12-21'); // a Tuesday
  assert.equal(weekStart('2026-12-20'), '2026-12-14'); // a Sunday
  assert.equal(bucketOf('2026-12-20', 'week'), '2026-12-14');
  assert.equal(bucketEnd('2026-12-14', 'week'), '2026-12-20');
  assert.equal(bucketOf('2026-12-20', 'month'), '2026-12-01');
  assert.equal(bucketEnd('2026-02-01', 'month'), '2026-02-28');
  assert.equal(bucketOf('2026-12-20', 'day'), '2026-12-20');
});

test('billing periods that start on the 18th', () => {
  const cadence = { unit: 'month', every: 1, anchor: '2026-01-18' };
  assert.deepEqual(periodAt(cadence, '2026-12-17'), { index: 10, start: '2026-11-18', end: '2026-12-17' });
  assert.deepEqual(periodAt(cadence, '2026-12-18'), { index: 11, start: '2026-12-18', end: '2027-01-17' });
  assert.deepEqual(periodAt(cadence, '2025-12-20'), { index: -1, start: '2025-12-18', end: '2026-01-17' });
});

test('periods of several months or weeks', () => {
  const starts = (cadence) => [-1, 0, 1, 2].map((n) => periodStart(cadence, n));
  assert.deepEqual(starts({ unit: 'month', every: 2, anchor: '2026-01-31' }), ['2025-11-30', '2026-01-31', '2026-03-31', '2026-05-31']);
  assert.deepEqual(starts({ unit: 'quarter', every: 2, anchor: '2026-01-15' }), ['2025-07-15', '2026-01-15', '2026-07-15', '2027-01-15']);
  assert.deepEqual(starts({ unit: 'week', every: 3, anchor: '2026-01-07' }), ['2025-12-17', '2026-01-07', '2026-01-28', '2026-02-18']);
  assert.deepEqual(starts({ unit: 'year', anchor: '2024-02-29' }), ['2023-02-28', '2024-02-29', '2025-02-28', '2026-02-28'], 'every one, unless it says something else');
  assert.deepEqual(periodAt({ unit: 'month', every: 2, anchor: '2026-01-31' }, '2026-03-30'), { index: 0, start: '2026-01-31', end: '2026-03-30' });
  assert.deepEqual(periodAt({ unit: 'month', anchor: '2026-01-01' }, '2026-03-30'), { index: 2, start: '2026-03-01', end: '2026-03-31' });
  assert.throws(() => periodStart({ unit: 'fortnight', anchor: '2026-01-01' }, 1), RangeError);
});

test('billing periods anchored on the 31st leave no gap and no overlap', () => {
  const cadence = { unit: 'month', every: 1, anchor: '2025-12-31' };
  const periods = periodsIn(cadence, '2026-01-01', '2026-06-30');
  assert.deepEqual(periods.map((p) => [p.start, p.end]), [
    ['2025-12-31', '2026-01-30'], ['2026-01-31', '2026-02-27'], ['2026-02-28', '2026-03-30'],
    ['2026-03-31', '2026-04-29'], ['2026-04-30', '2026-05-30'], ['2026-05-31', '2026-06-29'], ['2026-06-30', '2026-07-30'],
  ]);
});

test('every kind of period covers each day exactly once', () => {
  for (const cadence of [
    { unit: 'day', every: 10, anchor: '2026-03-05' }, { unit: 'week', every: 2, anchor: '2026-01-07' },
    { unit: 'month', every: 1, anchor: '2024-01-31' }, { unit: 'quarter', every: 1, anchor: '2025-11-30' }, { unit: 'year', every: 1, anchor: '2024-02-29' },
  ]) {
    let expected = '2025-06-01';
    for (const p of periodsIn(cadence, '2025-06-01', '2028-05-31')) {
      if (p.start > '2025-06-01') assert.equal(p.start, expected, `${cadence.unit}: gap or overlap`);
      expected = addDays(p.end, 1);
    }
    for (const day of ['2025-06-01', '2026-02-28', '2028-02-29', '2028-03-01']) {
      const p = periodAt(cadence, day);
      assert.ok(p.start <= day && day <= p.end, `${cadence.unit}: ${day} not in ${p.start}..${p.end}`);
      assert.equal(periodStart(cadence, p.index), p.start);
    }
  }
  assert.throws(() => periodAt({ unit: 'fortnight', anchor: '2026-01-01' }, '2026-01-02'), RangeError);
});
