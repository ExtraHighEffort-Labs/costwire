import assert from 'node:assert/strict';
import test from 'node:test';
import deepgram from '../../src/providers/deepgram.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'GET https://api.deepgram.com/v1/projects';
const WEB = '11111111-aaaa-4aaa-8aaa-111111111111';
const BOT = '22222222-bbbb-4bbb-8bbb-222222222222';
const GONE = '33333333-cccc-4ccc-8ccc-333333333333';

const row = (day, accessor, item, dollars) => ({ dollars, grouping: { start: day, end: day, accessor, deployment: null, line_item: item, tags: null } });
const costs = (rows, url) => ({ start: url.searchParams.get('start'), end: url.searchParams.get('end'), resolution: { units: 'day', amount: 1 }, results: rows });
const key = (id, comment) => ({ member: { member_id: 'member_1', email: 'owner@example.com' }, api_key: { api_key_id: id, comment, scopes: ['member'], created: '2026-01-02T03:04:05.000000Z' } });
const balance = (id, amount, units = 'USD') => ({ balance_id: id, amount, units, purchase_order_id: 'po_1' });
const order = (id, amount, type) => ({ order_id: id, expiration: '2027-11-02T10:00:00Z', created: '2026-11-02T10:00:00.000Z', amount, units: 'usd', order_type: type });
const noRight = reply(401, { err_code: 'INSUFFICIENT_PERMISSIONS', err_msg: 'User does not have sufficient permissions.', request_id: 'req_1' });

const routes = (rows, more = {}) => Object.entries({
  '': { projects: [{ project_id: 'proj_1', name: 'Harbor' }] },
  '/proj_1/billing/breakdown': typeof rows === 'function' ? rows : ({ url }) => costs(rows, url),
  '/proj_1/keys': { api_keys: [key(WEB, 'harbor-web'), key(BOT, 'papercrane-bot')] },
  '/proj_1/balances': { balances: [balance('bal_1', 187.654321)] },
  '/proj_1/purchases': { orders: [] },
  ...more,
}).map(([path, answer]) => [`${API}${path}`, answer]);
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount]);

test('reads cost per day, API key and product to the last digit', async () => {
  const r = await syncWith(deepgram, routes([
    row('2026-12-20', WEB, 'streaming::nova-3', 0.25),
    row('2026-12-20', WEB, 'speak::aura-2', 0.0000125),
    row('2026-12-21', BOT, 'batch::nova-3', '12.345678901'),
    row('2026-12-21', GONE, 'batch::nova-3', 1),
    row('2026-12-22', null, 'agent::standard', 2.5),
  ]));
  assert.deepEqual(lines(r), [
    ['2026-12-20', WEB, 'streaming::nova-3', '0.25'],
    ['2026-12-20', WEB, 'speak::aura-2', '0.0000125'],
    ['2026-12-21', BOT, 'batch::nova-3', '12.345678901'],
    ['2026-12-21', GONE, 'batch::nova-3', '1'],
    ['2026-12-22', '', 'agent::standard', '2.5'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.kind === 'usage' && e.class === 'reported'));
  // A key that was deleted has no name any more, only its id.
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['api_key', WEB, 'harbor-web'], ['api_key', BOT, 'papercrane-bot'], ['api_key', GONE, GONE]]);
  assert.deepEqual(r.identity, { id: 'proj_1', label: 'Harbor' });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual(r.readings.map((x) => [x.label, x.unit, x.amount]), [['Credits', 'USD', '187.654321']]);
  assert.deepEqual([r.gaps, r.rejected, r.spendFromBalance], [[], [], false]);
});

test('sends Deepgram\'s own kind of token and the documented parameters, a month at a time', async () => {
  const r = await syncWith(deepgram, routes([row('2026-12-20', WEB, 'a', 1)]), { range: { from: '2026-10-20', to: '2026-12-22' } });
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Token test-key-not-a-real-credential'));
  assert.deepEqual(r.calls.map((c) => `${c.url.pathname}${c.url.search}`), [
    '/v1/projects',
    '/v1/projects/proj_1/billing/breakdown?start=2026-12-01&end=2026-12-22&grouping=accessor&grouping=line_item',
    '/v1/projects/proj_1/billing/breakdown?start=2026-11-01&end=2026-12-01&grouping=accessor&grouping=line_item',
    '/v1/projects/proj_1/billing/breakdown?start=2026-10-20&end=2026-11-01&grouping=accessor&grouping=line_item',
    '/v1/projects/proj_1/keys',
    '/v1/projects/proj_1/balances',
    '/v1/projects/proj_1/purchases?limit=1000',
  ]);
});

test('a day that two answers contain is counted once', async () => {
  const all = [row('2026-11-30', WEB, 'a', 1), row('2026-12-01', WEB, 'a', 2), row('2026-12-02', WEB, 'a', 4)];
  const r = await syncWith(deepgram, routes(({ url }) => costs(all.filter((x) => x.grouping.start >= url.searchParams.get('start') && x.grouping.start <= url.searchParams.get('end')), url)), {
    range: { from: '2026-11-15', to: '2026-12-22' },
  });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-11-30', '1'], ['2026-12-01', '2'], ['2026-12-02', '4']]);
});

test('a missing or malformed cost is rejected, never read as zero', async () => {
  const r = await syncWith(deepgram, routes([
    row('2026-12-18', WEB, 'a', undefined),
    row('2026-12-19', WEB, 'b', 'n/a'),
    row('2026-12-20', WEB, 'c', null),
    row('2026-12-21', WEB, 'd', 3),
  ]));
  assert.deepEqual(lines(r).map((l) => l[3]), ['3']);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-18', 'a', 'amount is missing'],
    ['2026-12-19', 'b', 'amount is not a number'],
    ['2026-12-20', 'c', 'amount is missing'],
  ]);
});

test('several balances add up exactly, per unit', async () => {
  const r = await syncWith(deepgram, routes([], { '/proj_1/balances': { balances: [balance('bal_1', 0.1), balance('bal_2', 0.2), balance('bal_3', 7, 'hour')] } }));
  assert.deepEqual(r.readings.map((x) => [x.unit, x.amount]), [['USD', '0.3'], ['hour', '7']]);
  const mixed = await syncWith(deepgram, routes([], { '/proj_1/balances': { balances: [balance('bal_1', 500), balance('bal_2', 3, 'usd')] } }));
  assert.deepEqual(mixed.readings.map((x) => [x.unit, x.amount]), [['USD', '503']]);
});

test('an empty credit is no alarm once you say that Deepgram bills the rest', async () => {
  const left = { '/proj_1/balances': { balances: [balance('bal_1', 5)] } };
  const after = async (options) => (await syncWith(deepgram, routes([], left), { options })).readings[0].after;
  assert.deepEqual([await after({}), await after({ overage: 'yes' })], ['stops', 'billed']);
});

test('one unreadable balance makes the total unknown, not smaller', async () => {
  const r = await syncWith(deepgram, routes([], { '/proj_1/balances': { balances: [balance('bal_1', 50), balance('bal_2', undefined)] } }));
  assert.deepEqual(r.readings, []);
  assert.deepEqual(r.rejected.map((x) => [x.what, x.why]), [['balance', 'amount is missing']]);
});

test('purchases and free credit are listed as what they are', async () => {
  const r = await syncWith(deepgram, routes([], { '/proj_1/purchases': { orders: [order('ord_1', 200, 'promotional'), order('ord_2', '50.25', 'credit_card')] } }));
  assert.deepEqual(r.events.map((e) => [e.ref, e.at, e.kind, e.amount, e.unit]), [
    ['ord_1', '2026-11-02T10:00:00.000Z', 'grant', '200', 'USD'],
    ['ord_2', '2026-11-02T10:00:00.000Z', 'top_up', '50.25', 'USD'],
  ]);
});

test('a full list of purchases may not be all of them', async () => {
  const listed = async (count) => syncWith(deepgram, routes([], { '/proj_1/purchases': { orders: Array.from({ length: count }, (_, i) => order(`ord_${i}`, 5, 'credit_card')) } }));
  const full = await listed(1000);
  assert.deepEqual([full.events.length, full.gaps], [1000, [{ what: 'some credit purchases', why: 'Deepgram lists at most 1,000 of them.', minor: true }]]);
  assert.deepEqual((await listed(999)).gaps, []);
});

test('days before the ones Deepgram answered for are not read, instead of free', async () => {
  const later = ({ url }) => ({ ...costs([row('2026-12-12', WEB, 'a', 2.5)], url), start: '2026-12-10' });
  const r = await syncWith(deepgram, routes(later));
  assert.deepEqual([lines(r), r.covered.map((c) => [c.from, c.to])], [[['2026-12-12', WEB, 'a', '2.5']], [['2026-12-10', '2026-12-22']]]);
  assert.deepEqual([r.gaps, r.unread], [[{ what: 'costs from 2026-12-01 to 2026-12-09', why: 'Deepgram\'s answer begins after these days.' }], null]);
  const whole = await syncWith(deepgram, routes(later), { range: { from: '2026-11-15', to: '2026-12-22' } });
  assert.deepEqual([whole.covered.map((c) => [c.from, c.to]), whole.gaps[0].what], [[['2026-12-10', '2026-12-22']], 'costs from 2026-11-15 to 2026-12-09']);
});

test('credit that is used up reads as zero; a project that never had any has no balance', async () => {
  const used = await syncWith(deepgram, routes([], { '/proj_1/balances': { balances: [] }, '/proj_1/purchases': { orders: [order('ord_1', 200, 'promotional')] } }));
  assert.deepEqual(used.readings.map((x) => [x.unit, x.amount]), [['USD', '0']]);
  const never = await syncWith(deepgram, routes([], { '/proj_1/balances': { balances: [] } }));
  assert.deepEqual(never.readings, []);
  const hidden = await syncWith(deepgram, routes([], { '/proj_1/balances': noRight, '/proj_1/purchases': { orders: [order('ord_1', 200, 'promotional')] } }));
  assert.deepEqual([hidden.readings, hidden.gaps.map((g) => g.what)], [[], ['credit left']]);
});

test('names, balance and purchases may be refused without losing the costs', async () => {
  const r = await syncWith(deepgram, routes([row('2026-12-20', WEB, 'a', 1.5)], { '/proj_1/keys': noRight, '/proj_1/balances': noRight, '/proj_1/purchases': noRight }));
  assert.deepEqual(lines(r), [['2026-12-20', WEB, 'a', '1.5']]);
  assert.equal(r.sources[0].name, WEB);
  assert.deepEqual(r.gaps, [{ what: 'names of API keys, credit left, credit purchases', why: 'This key may not read that. An Admin key can.', minor: true }]);
});

test('a project without usage is read in full and costs nothing', async () => {
  const r = await syncWith(deepgram, routes([]));
  assert.deepEqual([r.entries, r.sources, r.gaps], [[], [], []]);
  assert.equal(r.covered[0].state, 'complete');
  assert.ok(!r.calls.some((c) => c.url.pathname.endsWith('/keys'))); // no key to name
});

test('an old month that is refused is left out, not counted as free', async () => {
  const r = await syncWith(deepgram, routes(({ url }) => (url.searchParams.get('start') < '2026-11-01' ? reply(400, { err_code: 'Bad Request', err_msg: 'Invalid range' }) : costs([], url))), {
    range: { from: '2026-10-01', to: '2026-12-22' },
  });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-01', '2026-12-22']]);
  assert.deepEqual([r.gaps.map((g) => g.what), r.unread], [['costs from 2026-10-01 to 2026-10-31'], null]);
});

test('trouble with an old month, the names or the credit costs nothing that was read', async () => {
  const down = reply(503, {});
  const r = await syncWith(deepgram, routes(({ url }) => (url.searchParams.get('start') < '2026-11-01' ? down : costs([row(url.searchParams.get('start'), WEB, 'a', 1)], url)), {
    '/proj_1/keys': down, '/proj_1/balances': down, '/proj_1/purchases': down,
  }), { range: { from: '2026-11-03', to: '2026-12-22' }, older: { from: '2026-10-10', to: '2026-10-20' } });
  assert.deepEqual([r.entries.map((e) => e.day), r.sources[0].name, r.readings], [['2026-11-03', '2026-12-01'], WEB, []]);
  assert.deepEqual([r.covered.map((c) => [c.from, c.to]), r.unread], [[['2026-11-03', '2026-12-22']], { from: '2026-10-10', to: '2026-10-20' }]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor ?? false]), [['costs from 2026-10-10 to 2026-10-20', false], ['names of API keys', true], ['credit left', true], ['credit purchases', true]]);
});

test('figures per week or in another shape are an error, not a guess', async () => {
  const week = { dollars: 7, grouping: { start: '2026-12-01', end: '2026-12-07', accessor: WEB, line_item: 'a' } };
  await assert.rejects(syncWith(deepgram, routes([week])), /not a cost per day/);
  await assert.rejects(syncWith(deepgram, routes(() => ({ start: '2026-12-01' }))), /not a cost per day/);
  await assert.rejects(syncWith(deepgram, routes([], { '': { projects: [] } })), /belongs to no project/);
});

test('a refused key fails with the reason: wrong key, or the wrong role', async () => {
  const said = async (more, rows = []) => {
    const err = await syncWith(deepgram, routes(rows, more)).then(() => assert.fail('It should have been refused'), (e) => e);
    assert.deepEqual([err.kind, err.status], ['auth', 401]);
    return deepgram.explain(err);
  };
  assert.match(await said({ '': reply(401, { err_code: 'INVALID_AUTH', err_msg: 'Invalid credentials.', request_id: 'req_1' }) }), /did not accept this key/);
  assert.match(await said({}, () => noRight), /billing:read/);
  const forbidden = await syncWith(deepgram, routes(() => reply(403, { err_code: 'FORBIDDEN' }))).catch((e) => e);
  assert.deepEqual([forbidden.kind, deepgram.explain(forbidden)], ['permission', null]);
});

test('other projects behind the same key are named, not mixed in', async () => {
  const r = await syncWith(deepgram, routes([], { '': { projects: [{ project_id: 'proj_1', name: 'Harbor' }, { project_id: 'proj_2', name: 'Papercrane' }] } }));
  assert.equal(r.identity.id, 'proj_1');
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs of Papercrane']);
});

test('a check names the project and proves billing can be read', async () => {
  const checked = await checkWith(deepgram, routes([]), { range: { from: '2026-12-22', to: '2026-12-22' } });
  assert.deepEqual(checked, { identity: { id: 'proj_1', label: 'Harbor' } });
  await assert.rejects(checkWith(deepgram, routes(() => noRight)), (err) => err.kind === 'auth');
});

test('costs come without a quantity: the cost report has none', async () => {
  const r = await syncWith(deepgram, routes([row('2026-12-20', WEB, 'streaming::nova-3', 0.25)]));
  assert.deepEqual(r.entries.map((e) => [e.amount, e.quantity, e.measure]), [['0.25', null, null]]);
});
