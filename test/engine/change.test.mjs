import test from 'node:test';
import assert from 'node:assert/strict';
import { partsOf, portion, typicalDays } from '../../src/engine/change.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';

const usd = (amounts) => amounts.map((n) => parseAmount(String(n)));
const text = (amounts) => amounts.map(toDecimal);
const by = (sums) => new Map(Object.entries(sums).map(([key, n]) => [key, parseAmount(String(n))]));
const rows = (list) => list.map((p) => [p.key, toDecimal(p.now), toDecimal(p.usual), toDecimal(p.extra)]);

test('an amount is divided like the sums, and nothing is lost', () => {
  assert.deepEqual(text(portion(parseAmount('4'), usd([30, 10]))), ['3', '1']);
  // A third each cannot be written down. The last billionth is somewhere, and only once.
  const thirds = portion(parseAmount('1'), usd([1, 1, 1]));
  assert.deepEqual(text(thirds), ['0.333333333', '0.333333334', '0.333333333']);
  // A correction takes something off: 6 and -2 make 4, so half of it is 3 and -1.
  assert.deepEqual(text(portion(parseAmount('2'), usd([6, -2]))), ['3', '-1']);
  assert.deepEqual(text(portion(parseAmount('5'), usd([0, 2, 0]))), ['0', '5', '0'], 'what came to nothing gets nothing');
  assert.throws(() => portion(1n, [0n]), /more than zero/);
  assert.throws(() => portion(1n, usd([1, -1])), /more than zero/);
});

test('typical days are the half that came closest, without the odd ones', () => {
  const days = (amounts) => amounts.map((n, i) => [`d${i + 1}`, parseAmount(String(n))]);
  // Away from 4: 0, 1, 56, 2, 0. The three closest are d1, d5 and d2.
  assert.deepEqual(typicalDays(days([4, 5, 60, 2, 4]), parseAmount('4')), ['d1', 'd2', 'd5']);
  assert.deepEqual(typicalDays(days([4, 4, 4, 4]), parseAmount('4')), ['d1', 'd2', 'd3', 'd4'], 'as close is close enough');
  assert.deepEqual(typicalDays(days([0, 0, 0, 6, 8]), parseAmount('7')), ['d4', 'd5'], 'a day without use shows nothing');
  assert.deepEqual(typicalDays(days([0, 0]), parseAmount('1')), []);
});

test('the parts of an increase add up to it, whatever went up or down', () => {
  assert.deepEqual(rows(partsOf({ now: parseAmount('26'), usual: parseAmount('4'), nowBy: by({ text: 3, image: 23 }), usualBy: by({ text: 42, image: 14 }) })), [
    ['image', '23', '1', '22'], ['text', '3', '3', '0'],
  ]);
  // Something new, and something that was not used that day.
  assert.deepEqual(rows(partsOf({ now: parseAmount('10'), usual: parseAmount('4'), nowBy: by({ a: 1, c: 9 }), usualBy: by({ a: 2, b: 6 }) })), [
    ['c', '9', '0', '9'], ['a', '1', '1', '0'], ['b', '0', '3', '-3'],
  ]);
  assert.deepEqual(rows(partsOf({ now: parseAmount('5'), usual: 0n, nowBy: by({ a: 5 }), usualBy: new Map() })), [['a', '5', '0', '5']]);
  const uneven = partsOf({ now: parseAmount('100'), usual: parseAmount('10'), nowBy: by({ a: 33, b: 33, c: 34 }), usualBy: by({ a: 1, b: 1, c: 1 }) });
  assert.equal(toDecimal(uneven.reduce((sum, p) => sum + p.extra, 0n)), '90');
});
