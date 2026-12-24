import test from 'node:test';
import assert from 'node:assert/strict';
import { groupBy, matcher, total } from '../../src/engine/figures.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';

const cell = (amount, more = {}) => ({ provider: 'orbit', account: 1, project: 'prj_1', source: 1, environment: 'production', unit: 'USD', class: 'reported', kind: 'usage', amount: parseAmount(amount), ...more });
const read = (totals) => Object.fromEntries([...totals.units].map(([unit, f]) => [unit, {
  gross: toDecimal(f.gross), credits: toDecimal(f.credits), net: toDecimal(f.net),
  classes: Object.fromEntries(Object.entries(f.classes).map(([name, amount]) => [name, toDecimal(amount)])),
}]));

test('what was charged, what credits paid and what is owed, for each unit by itself', () => {
  const cells = [
    cell('10'), cell('2.5', { class: 'estimated' }), cell('-1', { kind: 'discount' }), // $11.50 charged
    cell('-4', { kind: 'credit' }), cell('3', { covered: parseAmount('1.25') }), //        $3 more; credits paid $4 on the bill and $1.25 here
    cell('7', { unit: 'EUR' }), cell('900', { unit: 'emails' }),
  ];
  const expected = {
    USD: { gross: '14.5', credits: '-5.25', net: '9.25', classes: { reported: '12', estimated: '2.5' } },
    EUR: { gross: '7', credits: '0', net: '7', classes: { reported: '7' } },
    emails: { gross: '900', credits: '0', net: '900', classes: { reported: '900' } },
  };
  assert.deepEqual(read(total(cells)), expected);
  // The same in two parts, put together afterwards.
  for (let cut = 0; cut <= cells.length; cut++) assert.deepEqual(read(total(cells.slice(0, cut)).merge(total(cells.slice(cut)))), { ...expected }, `cut at ${cut}`);
});

test('a filter picks charges by any field, with one value or several', () => {
  const first = cell('1');
  const second = cell('2', { provider: 'wallet', account: 2, project: null, source: 2, environment: null, unit: 'EUR', class: 'estimated', kind: 'fee', expense: 'exp_1' });
  const names = ['provider', 'account', 'project', 'source', 'expense', 'environment', 'unit', 'class', 'kind'];
  for (const name of names) {
    const picked = (...values) => [first, second].filter(matcher({ [name]: values }));
    const [a, b] = [first[name] ?? null, second[name] ?? null];
    assert.deepEqual([picked(a), picked(b), picked(a, b), picked('another')], [[first], [second], [first, second], []], name);
  }
  assert.deepEqual([first, second].filter(matcher({ provider: 'wallet' })), [second], 'one value needs no list');
  assert.deepEqual([first, second].filter(matcher({ provider: ['orbit', 'wallet'], unit: 'EUR' })), [second], 'all of them have to fit');
  assert.deepEqual([first, second].filter(matcher()), [first, second]);
});

test('groups hold what their key says, and a charge without a key is in none', () => {
  const cells = [cell('1'), cell('2', { project: null }), cell('4', { project: undefined }), cell('8')];
  assert.deepEqual([...groupBy(cells, (c) => c.project)].map(([key, totals]) => [key, read(totals).USD.gross]), [['prj_1', '9'], [null, '2']]);
});
