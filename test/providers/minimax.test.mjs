import assert from 'node:assert/strict';
import test from 'node:test';
import minimax from '../../src/providers/minimax.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const GLOBAL = 'https://api.minimax.io';
const CHINA = 'https://api.minimax.cn';
const COSTS = `GET ${GLOBAL}/v1/admin/billing/costs`;
const BALANCE = `GET ${GLOBAL}/v1/admin/balance`;
const WALLET = `GET ${GLOBAL}/account/query_balance`;
const PLAN = `GET ${GLOBAL}/backend/account/token_plan/remains_percent`;

const API_KEY = { credentials: { key: 'sk-api-test-not-a-real-credential' } };
const PLAN_KEY = { credentials: { key: 'sk-cp-test-not-a-real-credential' } };
const OK = { status_code: 0, status_msg: 'success' };

const at = (day, hour = '00') => Date.parse(`${day}T${hour}:00:00Z`) / 1000;
const bucket = (day, ...results) => ({ start_time: at(day), end_time: at(day) + 86400, results });
const page = (data, next = null) => ({ data, has_more: next !== null, next_page: next });
const money = (list, discounted, voucher, paid, currency = 'USD') => ({ list_amount: list, discounted_amount: discounted, voucher_amount: voucher, actual_amount: paid, currency });
const cost = (amount, more) => ({
  amount, fee_id: 'US-TEXT-1', fee_name: 'MiniMax-M4 output_tokens (global)', product_id: 'MiniMax-M4', usage_item: 'output_tokens', usage_item_name: 'Output Tokens',
  api_key_id: '7001', api_key_name: 'harbor-web', quantity: '2850000', quantity_unit: 'token', ...more,
});
const admin = { group_id: '1900000000000000042', available_amount: '152.35', cash_balance: '102.35', voucher_balance: '20.00', overdraft_limit: '30.00', owed_amount: '0.00', currency: 'USD', balance_as_of: 1797900000 };
const failed = (status, type, code, message) => reply(status, { error: { type, code, message, request_id: 'req_1' } });

const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);
const paths = (r) => r.calls.map((c) => c.url.pathname);

test('reads daily costs as list price, discount and voucher, which add up to what was paid', async () => {
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, page([
    bucket('2026-12-19', cost(money('8.835', '7.9515', '2', '5.9515')), cost(money('0.925', '0.8325', '0', '0.8325'), { usage_item_name: 'Cached Input Tokens' })),
    bucket('2026-12-20'),
    bucket('2026-12-21', cost(money('0.0000000155', '0.0000000155', '0', '0.0000000155'), { api_key_id: null, api_key_name: null }), cost(money('0.5', '0.5', '0', '0.5'), { api_key_id: '7002', api_key_name: null })),
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-19', '7001', 'MiniMax-M4, Output Tokens', 'usage', '8.835'],
    ['2026-12-19', '7001', 'MiniMax-M4, Output Tokens', 'discount', '-0.8835'],
    ['2026-12-19', '7001', 'MiniMax-M4, Output Tokens', 'credit', '-2'],
    ['2026-12-19', '7001', 'MiniMax-M4, Cached Input Tokens', 'usage', '0.925'],
    ['2026-12-19', '7001', 'MiniMax-M4, Cached Input Tokens', 'discount', '-0.0925'],
    ['2026-12-21', '', 'MiniMax-M4, Output Tokens', 'usage', '0.000000016'],
    ['2026-12-21', '7002', 'MiniMax-M4, Output Tokens', 'usage', '0.5'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['api_key', '7001', 'harbor-web'], ['api_key', '7002', '7002']]);
  assert.deepEqual(r.identity, { id: '1900000000000000042', label: null });
  assert.equal(r.spendFromBalance, false);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('only the days MiniMax has billed count as read', async () => {
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, page([bucket('2026-12-19'), bucket('2026-12-20')])]]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-19', '2026-12-19', 'complete'], ['2026-12-20', '2026-12-20', 'complete']]);
  assert.deepEqual([r.entries, r.sources], [[], []]);
});

test('follows the cursor with the same question each time', async () => {
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, ({ url }) => (url.searchParams.get('page') === 'c2'
    ? page([bucket('2026-12-02', cost(money('2', '2', '0', '2')))])
    : page([bucket('2026-12-01', cost(money('1.5', '1.5', '0', '1.5')))], 'c2'))]]);
  assert.deepEqual(lines(r).map((l) => [l[0], l[4]]), [['2026-12-01', '1.5'], ['2026-12-02', '2']]);
  const asked = `start_time=${at('2026-12-01')}&end_time=${at('2026-12-23')}&bucket_width=1d&group_by=fee_id&group_by=api_key_id&limit=31`;
  assert.deepEqual(r.calls.slice(1).map((c) => c.url.search), [`?${asked}`, `?${asked}&page=c2`]);
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
});

test('mainland China has its own host, currency and midnight', async () => {
  const r = await syncWith(minimax, [
    [`GET ${CHINA}/v1/admin/balance`, { ...admin, currency: 'CNY' }],
    [`GET ${CHINA}/v1/admin/billing/costs`, page([{ start_time: at('2026-11-30', '16'), end_time: at('2026-12-01', '16'), results: [cost(money('7.1', '7.1', '0', '7.1', 'CNY'))] }])],
  ], { options: { region: 'cn' } });
  assert.equal(r.calls[1].url.searchParams.get('start_time'), String(at('2026-11-30', '16')));
  assert.deepEqual(r.entries.map((e) => [e.day, e.unit, e.amount]), [['2026-12-01', 'CNY', '7.1']]);
  assert.equal(r.readings[0].unit, 'CNY');
  // The balance of an API key comes without a currency.
  const wallet = { available_amount: '9.00', cash_balance: '9.00', voucher_balance: '0.00', owed_amount: '0.00', base_resp: OK };
  const simple = await syncWith(minimax, [[`GET ${CHINA}/account/query_balance`, wallet]], { ...API_KEY, options: { region: 'cn' } });
  assert.deepEqual([simple.readings[0].unit, simple.readings[0].amount], ['CNY', '9']);
  assert.deepEqual(minimax.options[0].choices.map((c) => c.value), ['global', 'cn']);
});

test('an amount that is missing or malformed is rejected with its day, never read as zero', async () => {
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, page([
    bucket('2026-12-18', cost(money('4', '4', '0', '4'))),
    bucket('2026-12-19', cost(money('5', undefined, '0', '5'))),
    bucket('2026-12-20', cost(money('5', '5', '0', 'n/a'))),
    bucket('2026-12-21', cost(undefined)),
  ])]]);
  assert.deepEqual(lines(r).map((l) => [l[0], l[4]]), [['2026-12-18', '4']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [
    ['2026-12-19', 'amount is missing'],
    ['2026-12-20', 'amount is not a number'],
    ['2026-12-21', 'has no readable currency'],
  ]);
});

test('asks for fewer lines when a page would hold too many', async () => {
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, ({ url }) => (url.searchParams.getAll('group_by')[0] === 'fee_id'
    ? failed(400, 'invalid_request_error', 'invalid_param', 'too many aggregated rows, reduce limit or add filters')
    : page([bucket('2026-12-20', cost(money('3', '3', '0', '3'), { fee_id: null, fee_name: null, usage_item_name: null }))]))]]);
  assert.deepEqual(lines(r), [['2026-12-20', '7001', 'MiniMax-M4', 'usage', '3']]);
  assert.deepEqual(r.calls.at(-1).url.searchParams.getAll('group_by'), ['product_id', 'api_key_id']);
});

/** The days of a question, and an answer with a cost of $1 on each. */
const daysOf = ({ url }) => {
  const [from, to] = ['start_time', 'end_time'].map((name) => Number(url.searchParams.get(name)));
  return Array.from({ length: (to - from) / 86_400 }, (_, i) => new Date((from + i * 86_400) * 1000).toISOString().slice(0, 10));
};
const daily = (call) => page(daysOf(call).map((day) => bucket(day, cost(money('1', '1', '0', '1')))));

test('asks for fewer days when even the short list is too long', async () => {
  const tooMany = failed(400, 'invalid_request_error', 'invalid_param', 'too many aggregated rows, reduce limit or add filters');
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, (call) => (daysOf(call).length > 16 ? tooMany : daily(call))]]);
  assert.deepEqual(r.calls.slice(1).map((call) => [daysOf(call)[0], daysOf(call).length, call.url.searchParams.getAll('group_by')[0]]), [
    ['2026-12-01', 22, 'fee_id'], ['2026-12-01', 22, 'product_id'], ['2026-12-12', 11, 'product_id'], ['2026-12-01', 11, 'product_id'],
  ]);
  assert.deepEqual([r.entries.length, r.covered.length, r.gaps, r.readings[0].amount], [22, 22, [], '122.35']);
});

test('a long history is read a month at a time, newest first, and goes on with the next sync', async (t) => {
  const now = new Date('2026-12-22T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const slow = (call) => {
    t.mock.timers.tick(101_000);
    return daily(call);
  };
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, slow]], { range: { from: '2026-02-16', to: '2026-12-22' }, now });
  assert.deepEqual([r.calls.length, r.covered.length, r.covered.map((c) => c.from).sort()[0]], [2, 31, '2026-11-22']);
  assert.deepEqual([r.unread, r.readings[0].amount], [{ from: '2026-02-16', to: '2026-11-21' }, '122.35']);
  assert.match(r.gaps[0].why, /older days on the next syncs/);
});

test('trouble with the balance does not cost the charges, and old days that fail cost no others', async () => {
  const r = await syncWith(minimax, [[BALANCE, reply(503, {})], [COSTS, (call) => (daysOf(call)[0] < '2026-10-22' ? reply(503, {}) : daily(call))]], { range: { from: '2026-10-15', to: '2026-12-22' } });
  assert.deepEqual([r.entries.length, r.readings, r.identity, r.unread], [62, [], { unread: true }, { from: '2026-10-15', to: '2026-10-21' }]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['whose account it is', 'balance', 'costs from 2026-10-15 to 2026-10-21']);
});

test('pages without an end are an error, not a complete answer', async () => {
  let n = 0;
  await assert.rejects(syncWith(minimax, [[BALANCE, admin], [COSTS, () => page([bucket('2026-12-01')], `c${++n}`)]]), { kind: 'bad_response' });
  assert.equal(n, 31);
});

test('waits when MiniMax says five requests a minute are used up', async () => {
  const waits = [];
  let n = 0;
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, () => (n++ ? page([bucket('2026-12-20', cost(money('3', '3', '0', '3')))])
    : reply(429, { error: { type: 'rate_limit_error', code: 'rate_limit_exceeded', message: 'rate limit exceeded' } }, { headers: { 'retry-after': '42' } }))]], { wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [42_000]);
  assert.deepEqual(lines(r).map((l) => l[4]), ['3']);
});

test('the balance is cash and vouchers less what is owed, without the overdraft', async () => {
  const good = await syncWith(minimax, [[BALANCE, admin], [COSTS, page([])]]);
  assert.deepEqual(good.readings, [{ unit: 'USD', amount: '122.35', label: 'Balance', parts: { granted: '20', toppedUp: '102.35' }, pays: null, after: 'stops' }]);
  const overdue = await syncWith(minimax, [[BALANCE, { ...admin, available_amount: '-7.30', cash_balance: '0.00', voucher_balance: '2.00', overdraft_limit: '3.00', owed_amount: '12.30' }], [COSTS, page([])]]);
  assert.deepEqual(overdue.readings, [{ unit: 'USD', amount: '-10.3', label: 'Balance', parts: { granted: '2', toppedUp: '-12.3' }, pays: null, after: 'stops' }]);
  const broken = await syncWith(minimax, [[BALANCE, { ...admin, cash_balance: '' }], [COSTS, page([])]]);
  assert.deepEqual([broken.readings, broken.rejected.map((x) => [x.what, x.why])], [[], [['balance', 'amount is empty']]]);
});

test('an API key reads the balance and nothing else', async () => {
  const wallet = { available_amount: '98.00', cash_balance: '40.00', voucher_balance: '58.00', credit_balance: '0.00', owed_amount: '0.00', balance_alert_switch: false, balance_alert_threshold: '', base_resp: OK };
  const r = await syncWith(minimax, [[WALLET, wallet]], API_KEY);
  assert.deepEqual(r.readings, [{ unit: 'USD', amount: '98', label: 'Balance', parts: { granted: '58', toppedUp: '40' }, pays: null, after: 'stops' }]);
  assert.equal(r.spendFromBalance, true);
  assert.deepEqual([r.identity, r.covered, paths(r)], [null, [], ['/account/query_balance']]);
  assert.equal(r.calls[0].headers.authorization, 'Bearer sk-api-test-not-a-real-credential');
  const checked = await checkWith(minimax, [[WALLET, wallet]], API_KEY);
  assert.equal(checked.identity, null);
  assert.match(checked.warnings[0], /estimated from the balance/);
});

const pool = {
  model_name: 'general', current_interval_used_percent: '8%', current_interval_total_percent: '100%', current_interval_status: 1, end_time: Date.parse('2026-12-22T18:00:00Z'), remains_time: 1553506,
  current_weekly_used_percent: '19.5%', current_weekly_total_percent: '150%', current_weekly_status: 1, weekly_end_time: Date.parse('2026-12-28T09:30:00Z'), weekly_remains_time: 544690664,
};

test('an M Plan key shows how much of each limit is used', async () => {
  const r = await syncWith(minimax, [[PLAN, { model_remains: [pool], base_resp: OK }]], PLAN_KEY);
  assert.deepEqual(r.quotas, [
    { id: 'general:interval', label: '5-hour limit', used: 8, limit: 100, unit: '%', period: '5 hours', resetsAt: '2026-12-22T18:00:00.000Z' },
    { id: 'general:weekly', label: 'Weekly limit', used: 19.5, limit: 150, unit: '%', period: 'week', resetsAt: '2026-12-28T09:30:00.000Z' },
  ], 'what happens at the limit depends on settings the key cannot see');
  assert.deepEqual([r.covered, r.readings, r.gaps, r.spendFromBalance], [[], [], [], false]);
});

test('a plan without a 5-hour limit shows the weekly one, and unreadable figures are a gap', async () => {
  const scale = await syncWith(minimax, [[PLAN, { model_remains: [{ ...pool, current_interval_status: 3 }], base_resp: OK }]], PLAN_KEY);
  assert.deepEqual(scale.quotas.map((q) => q.id), ['general:weekly']);
  const odd = await syncWith(minimax, [[PLAN, { model_remains: [{ ...pool, current_weekly_used_percent: 'a lot' }], base_resp: OK }]], PLAN_KEY);
  assert.deepEqual(odd.quotas.map((q) => q.id), ['general:interval']);
  assert.equal(odd.gaps[0].what, 'plan usage');
  const empty = await syncWith(minimax, [[PLAN, { base_resp: OK }]], PLAN_KEY);
  assert.deepEqual([empty.quotas, empty.gaps.length], [[], 1]);
});

test('a failure inside a normal-looking answer is still a failure', async () => {
  const failing = async (code, message, key, url) => {
    const err = await checkWith(minimax, [[url, { base_resp: { status_code: code, status_msg: message } }]], key).then(() => null, (e) => e);
    return [err.kind, minimax.explain(err), err];
  };
  const [kind, , err] = await failing(1004, 'not authorized: sk-api-test-not-a-real-credential', API_KEY, WALLET);
  assert.equal(kind, 'auth');
  assert.match(err.message, /MiniMax balance: error 1004/);
  assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
  assert.deepEqual((await failing(2062, 'rate limit', PLAN_KEY, PLAN)).slice(0, 2), ['permission', 'MiniMax says there is no active M Plan for this key.']);
  assert.equal((await failing(1016, 'invalid API key', PLAN_KEY, PLAN))[0], 'auth');
  assert.equal((await failing(1024, 'internal error', PLAN_KEY, PLAN))[0], 'unavailable');
});

test('a refused key is explained', async () => {
  const refuse = async (answer) => {
    const err = await checkWith(minimax, [[BALANCE, answer]]).then(() => null, (e) => e);
    return [err.kind, minimax.explain(err)];
  };
  const [kind, why] = await refuse(failed(401, 'authentication_error', 'invalid_api_key', 'invalid admin api key'));
  assert.equal(kind, 'auth');
  assert.match(why, /mainland China platform, choose that platform/);
  assert.match((await refuse(failed(403, 'permission_error', 'token_type_mismatch', 'api key is not an admin key')))[1], /not an Admin key/);
});

test('an Admin key without costs fails instead of looking like no spend', async () => {
  let asked = 0;
  const refuse = () => {
    asked++;
    return failed(403, 'permission_error', 'token_type_mismatch', 'api key is not an admin key');
  };
  await assert.rejects(syncWith(minimax, [[BALANCE, admin], [COSTS, refuse]]), { kind: 'permission' });
  assert.equal(asked, 1); // a refusal is not a page with too many lines
  for (const answer of [{}, { data: [{ results: [] }] }, { data: [{ start_time: 1796083200 }] }, { data: [], has_more: true }]) {
    await assert.rejects(syncWith(minimax, [[BALANCE, admin], [COSTS, answer]]), { kind: 'bad_response' });
  }
});

test('the check names the workspace of an Admin key, and says what a plan key cannot show', async () => {
  assert.deepEqual(await checkWith(minimax, [[BALANCE, admin]]), { identity: { id: '1900000000000000042' }, warnings: [] });
  const plan = await checkWith(minimax, [[PLAN, { model_remains: [pool], base_resp: OK }]], PLAN_KEY);
  assert.equal(plan.identity, null);
  assert.match(plan.warnings[0], /no spend/);
});

test('recognizes MiniMax keys and nothing else', () => {
  const { looksLike } = minimax.credential;
  assert.ok(looksLike(`sk-api-${'aB3-_'.repeat(8)}`) && looksLike(`sk-cp-${'aB3-_'.repeat(8)}`));
  for (const other of ['sk-api-short', `sk-${'0f'.repeat(16)}`, `sk-or-v1-${'0f'.repeat(32)}`, `sk-ant-api03-${'aB3'.repeat(20)}`]) assert.ok(!looksLike(other));
});

test('gives no quantity, because one line can hold fees with different prices', async () => {
  const r = await syncWith(minimax, [[BALANCE, admin], [COSTS, page([bucket(
    '2026-12-19',
    cost(money('3', '3', '0', '3'), { fee_id: 'US-TEXT-1', quantity: '1000000' }),
    cost(money('3', '3', '0', '3'), { fee_id: 'US-TEXT-2', quantity: '500000' }), // twice the price
  )])]]);
  assert.deepEqual(r.entries.map((e) => [e.item, e.amount, e.quantity, e.measure]), [['MiniMax-M4, Output Tokens', '6', null, null]]);
  assert.equal(minimax.can.counts, undefined);
});
