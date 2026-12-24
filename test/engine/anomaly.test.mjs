import test from 'node:test';
import assert from 'node:assert/strict';
import { leastWorthSaying, median, movedUp, standsOut, wokeUp } from '../../src/engine/anomaly.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';

const usd = (list) => list.map((n) => parseAmount(String(n)));
const context = (before, more) => ({ total: before.reduce((a, b) => a + b, 0n), unit: 'USD', sensitivity: 'normal', ...more });
const spike = (amount, before, more) => {
  const list = usd(before);
  const hit = standsOut(parseAmount(String(amount)), list, context(list, more));
  return hit && [toDecimal(hit.usual), toDecimal(hit.extra)];
};
const repeat = (n, value) => Array(n).fill(value);

test('the median is the middle, or the mean of the two middles', () => {
  assert.equal(toDecimal(median(usd([3, 1, 2]))), '2');
  assert.equal(toDecimal(median(usd([4, 1, 2, 3]))), '2.5');
  assert.equal(median([]), 0n);
});

test('a day stands out when it is far from the usual and worth mentioning', () => {
  // Usual 10, variation 1 → 1.4826. Five times that is 7.41.
  const before = [9, 11, 10, 9, 11, 10, 9, 11, 10, 9, 11, 10, 9, 11];
  assert.equal(spike(17, before), null);
  assert.deepEqual(spike(18, before), ['10', '8']);
  assert.equal(spike(18, before, { sensitivity: 'low' }), null);
  assert.deepEqual(spike(15, before, { sensitivity: 'high' }), ['10', '5']);
});

test('each of the three settings draws its line where it says', () => {
  const steady = [9, 11, 10, 9, 11, 10, 9, 11, 10, 9, 11, 10, 9, 11]; // usual 10, and 1.4826 more or less
  const even = repeat(28, 1);
  const level = (amount, sensitivity) => movedUp(usd(repeat(7, amount)), usd(repeat(28, 100)), { unit: 'USD', sensitivity }) !== null;
  for (const [sensitivity, normally, least, part, ratio] of [
    // more than 9, 5 or 3 times what is normal, $10, $3 or $1 at least, and a part of all that was spent
    ['low', ['23.3434', '23.3435'], ['10.99', '11'], ['100.99', '101'], ['249.99', '250']],
    ['normal', ['17.413', '17.4131'], ['3.99', '4'], ['40.99', '41'], ['174.99', '175']],
    ['high', ['14.4478', '14.4479'], ['1.99', '2'], ['15.99', '16'], ['134.99', '135']],
  ]) {
    const says = (amounts, before, total) => amounts.map((amount) => spike(amount, before, { sensitivity, total: parseAmount(total) }) !== null);
    assert.deepEqual(says(normally, steady, '100'), [false, true], `${sensitivity}: how far from the usual`);
    assert.deepEqual(says(least, even, '28'), [false, true], `${sensitivity}: the least worth saying`);
    assert.deepEqual(says(part, even, '1000'), [false, true], `${sensitivity}: 10%, 4% or 1.5% of $1,000`);
    assert.deepEqual(ratio.map((amount) => level(amount, sensitivity)), [false, true], `${sensitivity}: a new level`);
  }
});

test('an odd day last week does not hide one today, or make a normal day look odd', () => {
  assert.deepEqual(spike(30, [10, 10, 10, 90, 10, 10, 10, 10]), ['10', '20']);
  assert.equal(spike(10, [10, 10, 10, 90, 10, 10, 10, 10]), null);
});

test('small change is not an alert, however unusual', () => {
  assert.equal(spike(2, repeat(20, 0.01)), null);
  assert.equal(spike(40, repeat(28, 38)), null);
  // $4 more than usual, but 0.3% of what the month cost.
  const list = usd(repeat(28, 1));
  assert.equal(standsOut(parseAmount('5'), list, context(list, { total: parseAmount('1500') })), null);
  assert.equal(spike(100, repeat(6, 1)), null, 'six days are not enough to know what is usual');
  assert.deepEqual(spike(100, repeat(7, 1)), ['1', '99'], 'seven are');
  assert.ok(leastWorthSaying('normal', 'JPY') > leastWorthSaying('normal', 'USD') * 100n);
});

test('something used now and then is compared with the days it was used on', () => {
  assert.equal(spike(20, repeat(28, 0)), null, 'one charge in weeks is not a pattern');
  const now = [5, 0, 0, 0, 6, 0, 0, 0, 4, 0, 0, 0, 5, 0];
  assert.equal(spike(12, now), null);
  assert.deepEqual(spike(40, now), ['5', '35']);
  // It has to cost three and a half times as much as the most expensive of those days, $6, which is $21.
  const says = (amounts, used, total) => amounts.map((amount) => {
    const hit = standsOut(parseAmount(amount), usd([...used, ...repeat(14 - used.length, 0)]), { total: parseAmount(total), unit: 'USD', sensitivity: 'normal' });
    return hit && [toDecimal(hit.usual), toDecimal(hit.extra), hit.sometimes];
  });
  assert.deepEqual(says(['20.99', '21'], [5, 6, 4], '20'), [null, ['5', '16', true]]);
  assert.deepEqual(says(['3.59', '3.6'], [0.5, 0.6, 0.4], '2'), [null, ['0.5', '3.1', true]], 'three dollars more than the most');
  assert.deepEqual(says(['40.99', '41'], [1, 1, 1], '1000'), [null, ['1', '40', true]], '4% of all that was spent');
  assert.deepEqual(says(['100'], [5, 6], '20'), [null], 'two days are no pattern yet');
  const spikeOf = standsOut(parseAmount('40'), usd(repeat(28, 1)), { total: parseAmount('28'), unit: 'USD', sensitivity: 'normal' });
  assert.equal(spikeOf.sometimes, undefined, 'something used every day has a usual day');
});

test('silence for weeks, then money: that is worth a look', () => {
  const woke = (recent, before) => {
    const hit = wokeUp(usd(recent), usd(before), { unit: 'USD', sensitivity: 'normal' });
    return hit && [toDecimal(hit.total), hit.days];
  };
  assert.deepEqual(woke([2, 9, 0, 0, 0, 0, 0], repeat(28, 0)), ['11', 2]);
  assert.equal(woke([9, 0, 0, 0, 0, 0, 0], repeat(28, 0)), null, 'one charge');
  assert.equal(woke([1, 1, 0, 0, 0, 0, 0], repeat(28, 0)), null, 'small change');
  assert.equal(woke([2, 9, 0, 0, 0, 0, 0], [...repeat(27, 0), 1]), null);
  assert.equal(woke([2, 9], repeat(10, 0)), null, 'ten days say little');
  assert.deepEqual([woke([2, 9], repeat(20, 0)), woke([2, 9], repeat(21, 0))], [null, ['11', 2]], 'three weeks will do');
  assert.deepEqual([woke([1, 1.99], repeat(28, 0)), woke([1, 2], repeat(28, 0))], [null, ['3', 2]], 'three dollars and more');
});

test('a new level has to hold without its most expensive day', () => {
  const up = (recent, before, more) => {
    const hit = movedUp(usd(recent), usd(before), { unit: 'USD', sensitivity: 'normal', ...more });
    return hit && [toDecimal(hit.perDay), toDecimal(hit.usual), toDecimal(hit.perMonth)];
  };
  assert.deepEqual(up(repeat(7, 4), repeat(28, 2)), ['4', '2', '60']);
  assert.equal(up([2, 2, 2, 2, 2, 2, 30], repeat(28, 2)), null, 'that is a spike');
  assert.equal(up(repeat(7, 3), repeat(28, 2)), null, 'half as much again is within reason');
  assert.deepEqual(up(repeat(7, 3), repeat(28, 2), { sensitivity: 'high' }), ['3', '2', '30']);
  assert.equal(up(repeat(7, 4), repeat(28, 0)), null, 'something new has no level to compare with');
  assert.equal(up(repeat(7, 0.2), repeat(28, 0.1)), null, 'three dollars a month is not worth it');
  assert.equal(up(repeat(6, 9), repeat(28, 1)), null);
  assert.deepEqual([up(repeat(7, 9), repeat(13, 1)), up(repeat(7, 9), repeat(14, 1))], [null, ['9', '1', '240']], 'two weeks before it are enough');
  assert.deepEqual([up(repeat(7, 0.59), repeat(28, 0.3)), up(repeat(7, 0.6), repeat(28, 0.3))], [null, ['0.6', '0.3', '9']], 'nine dollars a month and more');
  // Without the most expensive day the others have to be 1.75 times as high themselves.
  assert.deepEqual([up([...repeat(6, 3.4), 30], repeat(28, 2)), up([...repeat(6, 3.5), 14], repeat(28, 2))], [null, ['5', '2', '90']]);
});
