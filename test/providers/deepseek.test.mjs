import assert from 'node:assert/strict';
import test from 'node:test';
import deepseek from '../../src/providers/deepseek.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const URL = 'GET https://api.deepseek.com/user/balance';
const wallet = (currency, total, granted, toppedUp) => ({ currency, total_balance: total, granted_balance: granted, topped_up_balance: toppedUp });

test('reads the balance with its paid and granted parts', async () => {
  const r = await syncWith(deepseek, [[URL, { is_available: true, balance_infos: [wallet('CNY', '110.00', '10.00', '100.00')] }]]);
  assert.deepEqual(r.readings, [{ unit: 'CNY', amount: '110', label: 'Balance', parts: { granted: '10', toppedUp: '100' }, pays: null, after: 'stops' }]);
  assert.equal(r.spendFromBalance, true);
  assert.equal(r.calls[0].headers.authorization, 'Bearer test-key-not-a-real-credential');
  assert.equal(r.calls.length, 1);
});

test('every wallet is its own reading, in its own currency', async () => {
  const r = await syncWith(deepseek, [[URL, { balance_infos: [wallet('CNY', '7.10', '0', '7.10'), wallet('USD', '0.00', '0.00', '0.00')] }]]);
  assert.deepEqual(r.readings.map((x) => [x.unit, x.amount]), [['CNY', '7.1'], ['USD', '0']]);
});

test('a balance of zero is a reading, not a missing one', async () => {
  const r = await syncWith(deepseek, [[URL, { balance_infos: [wallet('USD', '0.00', '0.00', '0.00')] }]]);
  assert.deepEqual(r.readings.map((x) => x.amount), ['0']);
});

test('an unreadable balance is reported, never read as zero', async () => {
  const r = await syncWith(deepseek, [[URL, { balance_infos: [{ currency: 'USD', total_balance: '' }] }]]);
  assert.deepEqual(r.readings, []);
  assert.deepEqual(r.rejected.map((x) => [x.what, x.why]), [['balance', 'amount is empty']]);
});

test('an answer without balances is a gap', async () => {
  const r = await syncWith(deepseek, [[URL, { is_available: false }]]);
  assert.deepEqual(r.readings, []);
  assert.equal(r.gaps[0].what, 'balance');
});

test('a refused key says so without repeating it', async () => {
  const echo = ({ headers }) => reply(401, { error: { message: `Authentication Fails, your api key: ${headers.authorization.slice(7)} is invalid` } });
  await assert.rejects(checkWith(deepseek, [[URL, echo]]), (err) => {
    assert.equal(err.kind, 'auth');
    assert.match(err.message, /DeepSeek balance: HTTP 401/);
    assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
    return true;
  });
});

test('DeepSeek gives no account id', async () => {
  assert.deepEqual(await checkWith(deepseek, [[URL, { balance_infos: [wallet('USD', '1', '0', '1')] }]]), { identity: null });
});
