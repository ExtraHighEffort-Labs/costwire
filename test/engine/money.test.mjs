import test from 'node:test';
import assert from 'node:assert/strict';
import { AmountError, divRound, fromParts, parseAmount, parseDetailed, scale, split, sum, toDecimal, toFixed } from '../../src/engine/money.mjs';
import { currencyCode, formatAmount, isMoney, readUnit } from '../../src/engine/units.mjs';

const exact = (value, options) => toDecimal(parseAmount(value, options));

test('ten thousand ten-cent charges are exactly a thousand dollars', () => {
  assert.equal(toDecimal(sum(Array.from({ length: 10_000 }, () => parseAmount(0.1)))), '1000');
  assert.equal(toDecimal(sum(['0.1', '0.2'].map((x) => parseAmount(x)))), '0.3');
});

test('decimals are read exactly, as text or as numbers', () => {
  assert.equal(exact('12.3456789'), '12.3456789');
  assert.equal(exact('  -0.000000001 '), '-0.000000001');
  assert.equal(exact('+.5'), '0.5');
  assert.equal(exact('7.'), '7');
  assert.equal(exact(1e-7), '0.0000001');
  assert.equal(exact('1.5e3'), '1500');
  assert.equal(exact('9007199254740993'.slice(0, 10)), '9007199254');
  assert.equal(exact('0'), '0');
  assert.equal(exact('-0.00'), '0');
});

test('cents become dollars without floating point', () => {
  assert.equal(exact('4217', { shift: -2 }), '42.17');
  assert.equal(exact('123.78912', { shift: -2 }), '1.2378912');
  assert.equal(exact(5, { shift: -3 }), '0.005');
});

test('a missing or malformed amount is an error, never zero', () => {
  for (const bad of [undefined, null, '', '  ', 'abc', '1,000', '$5', '1.2.3', '.', '-', 'NaN', 'Infinity', NaN, Infinity, -Infinity, {}, [], true, '0x10', '1e999', '1e-9999']) {
    assert.throws(() => parseAmount(bad), AmountError, `accepted ${String(bad)}`);
  }
});

test('a sum may be larger than one record can hold', () => {
  const total = sum([parseAmount('9223372036.854775807'), parseAmount('9223372036.854775807'), 1n]);
  assert.equal(toDecimal(total), '18446744073.709551615');
  assert.equal(parseAmount(toDecimal(total), { sum: true }), total);
  assert.equal(parseAmount('-18446744073.709551615', { sum: true }), -total);
  assert.throws(() => parseAmount('1e50', { sum: true }), AmountError);
});

test('an amount too large to store is refused', () => {
  assert.equal(exact('9223372036.854775807'), '9223372036.854775807');
  assert.equal(exact('-9223372036.854775807'), '-9223372036.854775807');
  assert.throws(() => parseAmount('9223372036.854775808'), AmountError);
  assert.throws(() => parseAmount('1e30'), AmountError);
  assert.throws(() => parseAmount('-9223372036.854775808'), AmountError);
});

test('more than nine decimals round half to even, and say so', () => {
  assert.deepEqual(parseDetailed('0.0000000005'), { amount: 0n, exact: false });
  assert.deepEqual(parseDetailed('0.0000000015'), { amount: 2n, exact: false });
  assert.deepEqual(parseDetailed('0.0000000025'), { amount: 2n, exact: false });
  assert.deepEqual(parseDetailed('-0.0000000015'), { amount: -2n, exact: false });
  assert.deepEqual(parseDetailed('0.1234567890'), { amount: 123456789n, exact: true });
  assert.deepEqual([parseDetailed('5'), parseDetailed('0'), parseDetailed('-0.0')], [{ amount: 5_000_000_000n, exact: true }, { amount: 0n, exact: true }, { amount: 0n, exact: true }]);
  assert.equal(divRound(7n, 2n), 4n);
  assert.equal(divRound(5n, 2n), 2n);
  assert.equal(divRound(-7n, 2n), -4n);
  for (const divisor of [0n, -2n]) assert.throws(() => divRound(7n, divisor), /must be positive/);
  assert.equal(scale(100n, 1, 3), 33n);
  assert.equal(scale(-100n, 2, 3), -67n);
});

test('a split adds up to the total, whatever the weights', () => {
  assert.deepEqual(split(10n, [1, 1, 1]), [4n, 3n, 3n]);
  assert.deepEqual(split(-10n, [1, 1, 1]), [-4n, -3n, -3n]);
  assert.deepEqual(split(100n, [0, 5, 0]), [0n, 100n, 0n]);
  assert.deepEqual(split(1n, [1, 3]), [0n, 1n]);
  assert.throws(() => split(1n, [0, 0]), /add up to zero/);
  assert.throws(() => split(1n, [2, -1]), /cannot be negative/);
  // What is left over goes to the largest rests, and between equal ones to the first.
  // 7 over 1, 2, 4 and 4: 7/11, 14/11, 28/11 and 28/11. Rests of 7, 3, 6 and 6 elevenths share 2.
  assert.deepEqual(split(7n, [1, 2, 4, 4]), [1n, 1n, 3n, 2n]);
  assert.deepEqual(split(7n, [4, 4, 2, 1]), [3n, 2n, 1n, 1n]);
  // 2 over five equal parts: the first two get it.
  assert.deepEqual(split(2n, [3, 3, 3, 3, 3]), [1n, 1n, 0n, 0n, 0n]);

  // A fixed, uneven sequence instead of random numbers, so a failure can be repeated.
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 500; i++) {
    const total = BigInt(next(2_000_000_000)) - 1_000_000_000n;
    const weights = Array.from({ length: 1 + next(9) }, () => next(1_000_000) + (i % 3 === 0 ? 0 : 1));
    if (!weights.some(Boolean)) continue;
    const parts = split(total, weights);
    assert.equal(parts.reduce((a, b) => a + b, 0n), total);
    const all = weights.reduce((a, b) => a + b, 0);
    parts.forEach((p, k) => assert.ok(Math.abs(Number(p) - (Number(total) * weights[k]) / all) <= 1.000001, 'a part is more than one step off'));
  }
});

test('display rounds half away from zero and never shows minus zero', () => {
  assert.equal(toFixed(parseAmount('1.005')), '1.01');
  assert.equal(toFixed(parseAmount('-1.005')), '-1.01');
  assert.equal(toFixed(parseAmount('-0.004')), '0.00');
  assert.equal(toFixed(parseAmount('1234.5'), 0), '1235');
  assert.equal(toDecimal(parseAmount('-0.5')), '-0.5');
});

test('sums past 64 bits come back from the database whole', () => {
  assert.equal(toDecimal(fromParts(20_000_000_000, 1_500_000_000)), '20000000001.5');
  assert.equal(fromParts(null, null), 0n);
});

test('units: currencies in capitals, everything else in small letters', () => {
  assert.equal(currencyCode('usd'), 'USD');
  assert.equal(currencyCode(' eur '), 'EUR');
  assert.equal(currencyCode('dollars'), null);
  assert.equal(currencyCode(''), null);
  assert.equal(readUnit('cny'), 'CNY');
  assert.equal(readUnit('credits'), 'credits');
  assert.equal(readUnit(undefined), null);
  for (const code of ['USD', 'AUD', 'ZAR', 'NZD', 'MGA']) assert.equal(isMoney(code), true, code);
  for (const other of ['credits', 'usd', 'uSD', 'UsD', 'USd', 'US', 'USDT', '@SD', 'U[D', 'US1', '', null, 978]) assert.equal(isMoney(other), false, String(other));
});

test('amounts read well in a terminal', () => {
  const show = (text, unit, options) => formatAmount(parseAmount(text), unit, options);
  assert.equal(show('1234.5', 'USD'), '$1,234.50');
  assert.equal(show('-1234567.891', 'USD'), '-$1,234,567.89');
  assert.equal(show('0.0012', 'USD'), '$0.0012');
  assert.equal(show('0', 'USD'), '$0.00');
  assert.equal(show('12', 'CNY'), 'CN¥12.00');
  assert.equal(show('1500', 'JPY'), '1,500 JPY');
  assert.equal(show('21400', 'credits'), '21,400 credits');
  assert.equal(show('3.25', 'credits'), '3.3 credits');
  assert.equal(formatAmount(null, 'USD'), '—');
});
