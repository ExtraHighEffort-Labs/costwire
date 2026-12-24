import assert from 'node:assert/strict';
import test from 'node:test';
import xai from '../../src/providers/xai.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'https://management-api.x.ai';
const TEAM = '65c1e471-0000-4000-8000-000000000001';
const WEB = 'faf5f6c2-0000-4000-8000-000000000001';
const BOT = 'faf5f6c2-0000-4000-8000-000000000002';
const GONE = 'faf5f6c2-0000-4000-8000-000000000003';

const series = (group, days) => ({ group, groupLabels: group, dataPoints: Object.entries(days).map(([day, ...value]) => ({ timestamp: `${day}T00:00:00Z`, values: value })) });
const usage = (timeSeries, limitReached = false) => ({ timeSeries, limitReached });
const cents = (val) => ({ val });
const change = (changeOrigin, val, more) => ({ teamId: TEAM, changeOrigin, topupStatus: 'SUCCEEDED', amount: cents(val), invoiceId: 'inv_1', createTime: '2026-11-02T10:00:00.308840Z', ...more });
const bill = (prepaidCredits, prepaidCreditsUsed, effectiveSpendingLimit = '0') => ({ coreInvoice: { lines: [], amountAfterVat: '0', prepaidCredits: cents(prepaidCredits), prepaidCreditsUsed: cents(prepaidCreditsUsed) }, effectiveSpendingLimit, billingCycle: { year: 2026, month: 12 } });
const denied = reply(403, { code: 7, message: 'The caller does not have permission' });

const routes = (costs, more = {}) => Object.entries({
  'GET /auth/management-keys/validation': { apiKeyId: 'key_1', teamId: TEAM, scope: 'SCOPE_TEAM', scopeId: TEAM, name: 'CostWire', acls: [] },
  [`POST /v1/billing/teams/${TEAM}/usage`]: Array.isArray(costs) ? usage(costs) : costs,
  [`GET /auth/teams/${TEAM}/api-keys`]: { apiKeys: [{ apiKeyId: WEB, name: 'harbor-web', redactedApiKey: 'xai-a**b' }, { apiKeyId: BOT, name: '', redactedApiKey: 'xai-c**d' }] },
  [`GET /v1/billing/teams/${TEAM}/prepaid/balance`]: { changes: [], total: cents('0') },
  [`GET /v1/billing/teams/${TEAM}/postpaid/invoice/preview`]: bill('0', '0'),
  ...more,
}).map(([line, answer]) => [line.replace(' ', ` ${API}`), answer]);
const credits = (total, changes, preview) => ({
  [`GET /v1/billing/teams/${TEAM}/prepaid/balance`]: { changes, total: cents(total) },
  [`GET /v1/billing/teams/${TEAM}/postpaid/invoice/preview`]: preview,
});
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount]);
const asked = (call) => JSON.parse(call.body).analyticsRequest.timeRange;

test('reads cost per day, API key and model to the last digit', async () => {
  const r = await syncWith(xai, routes([
    series([WEB, 'Chat grok-4.7'], { '2026-12-20': 0.75973725, '2026-12-21': 0, '2026-12-22': 1.5 }),
    series([BOT, 'Chat grok-4-fast'], { '2026-12-20': 0, '2026-12-21': 0.0001037, '2026-12-22': 0 }),
    series([GONE, 'Image grok-imagine'], { '2026-12-20': 0.07, '2026-12-21': 0, '2026-12-22': 0 }),
    series(['', 'Chat grok-4.7'], { '2026-12-20': 0, '2026-12-21': 0, '2026-12-22': 2 }),
  ], credits('-1000', [change('PURCHASE', '-1000')], bill('-1000', '0'))));
  assert.deepEqual(lines(r), [
    ['2026-12-20', WEB, 'Chat grok-4.7', '0.75973725'],
    ['2026-12-22', WEB, 'Chat grok-4.7', '1.5'],
    ['2026-12-21', BOT, 'Chat grok-4-fast', '0.0001037'],
    ['2026-12-20', GONE, 'Image grok-imagine', '0.07'],
    ['2026-12-22', '', 'Chat grok-4.7', '2'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.kind === 'usage' && e.class === 'reported'));
  // A key without a name goes by its shortened form, and a deleted one by its id.
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['api_key', WEB, 'harbor-web'], ['api_key', BOT, 'xai-c**d'], ['api_key', GONE, GONE]]);
  assert.deepEqual(r.identity, { id: TEAM, label: null });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual(r.readings.map((x) => [x.label, x.unit, x.amount]), [['Credits', 'USD', '10']]);
  assert.deepEqual([r.gaps, r.rejected, r.spendFromBalance], [[], [], false]);
});

test('asks for the documented report, a calendar month at a time in UTC', async () => {
  const r = await syncWith(xai, routes([series([WEB, 'a'], { '2026-12-20': 1 })]), { range: { from: '2026-10-20', to: '2026-12-22' } });
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
  const reports = r.calls.filter((c) => c.method === 'POST').sort((a, b) => (asked(a).startTime < asked(b).startTime ? -1 : 1));
  assert.equal(reports[0].headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(reports[0].body), {
    analyticsRequest: {
      timeRange: { startTime: '2026-10-20 00:00:00', endTime: '2026-11-01 00:00:00', timezone: 'Etc/GMT' },
      timeUnit: 'TIME_UNIT_DAY',
      values: [{ name: 'usd', aggregation: 'AGGREGATION_SUM' }],
      groupBy: ['api_key_id', 'description'],
      filters: [],
    },
  });
  assert.deepEqual(reports.map((c) => [asked(c).startTime, asked(c).endTime]), [
    ['2026-10-20 00:00:00', '2026-11-01 00:00:00'],
    ['2026-11-01 00:00:00', '2026-12-01 00:00:00'],
    ['2026-12-01 00:00:00', '2026-12-23 00:00:00'],
  ]);
  assert.deepEqual(r.calls.filter((c) => c.method === 'GET').map((c) => `${c.url.pathname}${c.url.search}`), [
    '/auth/management-keys/validation',
    `/auth/teams/${TEAM}/api-keys`,
    `/v1/billing/teams/${TEAM}/prepaid/balance`,
  ]);
});

test('an answer that hit the row limit is read again in halves, not added up as it is', async () => {
  const days = { '2026-12-19': 1, '2026-12-20': 2, '2026-12-21': 4, '2026-12-22': 8 };
  const answer = ({ body }) => {
    const { startTime, endTime } = JSON.parse(body).analyticsRequest.timeRange;
    const inside = Object.entries(days).filter(([d]) => d >= startTime.slice(0, 10) && d < endTime.slice(0, 10));
    return inside.length > 2 ? usage([series([WEB, 'a'], { '2026-12-19': 1 })], true) : usage([series([WEB, 'a'], Object.fromEntries(inside))]);
  };
  const r = await syncWith(xai, routes(answer), { range: { from: '2026-12-19', to: '2026-12-22' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-19', '1'], ['2026-12-20', '2'], ['2026-12-21', '4'], ['2026-12-22', '8']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-19', '2026-12-20', 'complete'], ['2026-12-21', '2026-12-22', 'complete']]);
});

test('a single day that is still cut off counts as at least', async () => {
  const answer = ({ body }) => usage([series([WEB, 'a'], { [asked({ body }).startTime.slice(0, 10)]: 3 })], asked({ body }).endTime.startsWith('2026-12-23'));
  const r = await syncWith(xai, routes(answer), { range: { from: '2026-12-21', to: '2026-12-22' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-21', '3'], ['2026-12-22', '3']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.state, c.reason]), [['2026-12-21', 'complete', null], ['2026-12-22', 'partial', 'truncated']]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['part of the costs on 2026-12-22']);
});

test('a missing or malformed cost is rejected, never read as zero', async () => {
  const r = await syncWith(xai, routes([
    { group: [WEB, 'a'], dataPoints: [{ timestamp: '2026-12-18T00:00:00Z', values: [] }, { timestamp: '2026-12-19T00:00:00Z' }, { timestamp: '2026-12-20T00:00:00Z', values: ['n/a'] }, { timestamp: null, values: [5] }] },
    series([WEB, 'b'], { '2026-12-21': 3 }),
  ]));
  assert.deepEqual(lines(r), [['2026-12-21', WEB, 'b', '3']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-18', 'a', 'amount is missing'],
    ['2026-12-19', 'a', 'amount is missing'],
    ['2026-12-20', 'a', 'amount is not a number'],
    [null, 'a', 'has no readable date'],
  ]);
});

test('all pages of API key names are read', async () => {
  const pages = { first: { apiKeys: [{ apiKeyId: WEB, name: 'harbor-web' }], paginationToken: 'next' }, next: { apiKeys: [{ apiKeyId: BOT, name: 'papercrane-bot' }] } };
  const r = await syncWith(xai, routes([series([WEB, 'a'], { '2026-12-20': 1 }), series([BOT, 'a'], { '2026-12-20': 1 })], {
    [`GET /auth/teams/${TEAM}/api-keys`]: ({ url }) => pages[url.searchParams.get('paginationToken') ?? 'first'],
  }));
  assert.deepEqual(r.sources.map((s) => s.name), ['harbor-web', 'papercrane-bot']);
});

test('credit is cents below zero, and this month\'s use is taken off once', async () => {
  const left = async (total, preview) => (await syncWith(xai, routes([], credits(total, [change('PURCHASE', '-5000')], preview)))).readings.map((x) => x.amount);
  assert.deepEqual(await left('-5000', bill('-5000', '1234')), ['37.66']); // the total is from before this month
  assert.deepEqual(await left('-3766', bill('-5000', '1234')), ['37.66']); // the total is up to date
  assert.deepEqual(await left('-5000', bill('-5000', '-1234')), ['37.66']); // whichever sign the use has
  assert.deepEqual(await left('-1', bill('-1', '0')), ['0.01']);
  assert.deepEqual(await left('0', bill('0', '0')), ['0']); // used up
});

test('without credit a team stops, unless xAI may send it an invoice', async () => {
  const credit = async (preview) => (await syncWith(xai, routes([], credits('0', [change('PURCHASE', '-5000')], preview)))).readings.map((x) => [x.amount, x.after]);
  assert.deepEqual(await credit(bill('-5000', '5000', '0')), [['0', 'stops']]);
  assert.deepEqual(await credit(bill('-5000', '5000', '20000')), [['0', 'billed']]);
  assert.deepEqual(await credit(denied), [['0', 'stops']]); // an invoice has to be asked for, so most teams have none
});

test('credit still shows when the bill so far is refused, and it is said that it can be too high', async () => {
  const r = await syncWith(xai, routes([], credits('-5000', [change('PURCHASE', '-5000')], denied)));
  assert.deepEqual(r.readings.map((x) => x.amount), ['50']);
  // Not a minor thing: the figure itself may be wrong.
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['credit used this month', undefined]]);
  assert.match(r.gaps[0].why, /can be too high by what you used this month/);
});

test('names, credit and the bill so far may fail without losing the costs', async () => {
  const down = reply(500, { code: 13, message: 'Internal error' });
  const costs = [series([WEB, 'a'], { '2026-12-20': 1.5 })];
  const r = await syncWith(xai, routes(costs, { [`GET /auth/teams/${TEAM}/api-keys`]: down, [`GET /v1/billing/teams/${TEAM}/prepaid/balance`]: down }));
  assert.deepEqual([lines(r), r.sources[0].name, r.readings], [[['2026-12-20', WEB, 'a', '1.5']], WEB, []]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['names of API keys', true], ['credit left and top-ups', true]]);
  // Without the bill so far the credit could be too high. It is read again next time, so nothing is shown that may be wrong.
  const half = await syncWith(xai, routes(costs, credits('-5000', [change('PURCHASE', '-5000')], down)));
  assert.deepEqual([half.readings, half.events.length, half.gaps.map((g) => [g.what, g.minor])], [[], 1, [['credit left', true]]]);
});

test('a team without credit has no balance, and an unreadable one is not zero', async () => {
  assert.deepEqual((await syncWith(xai, routes([]))).readings, []);
  const r = await syncWith(xai, routes([], { ...credits(undefined, [change('PURCHASE', '-5000')], bill('-5000', '0')) }));
  assert.deepEqual([r.readings, r.rejected.map((x) => [x.what, x.why])], [[], [['balance', 'amount is missing']]]);
});

test('top-ups, refunds and corrections are listed; use and failed purchases are not', async () => {
  const r = await syncWith(xai, routes([], credits('-3000', [
    change('PURCHASE', '-5000'),
    change('AUTO_PURCHASE', '-500', { invoiceId: 'inv_2', createTs: '2026-11-20T08:00:00Z' }),
    change('PURCHASE', '-9900', { invoiceId: 'inv_3', topupStatus: 'FAILED_TO_CHARGE' }),
    change('PURCHASE', '-9900', { invoiceId: 'inv_4', topupStatus: 'TO_CHARGE' }),
    change('REFUND', '-250', { invoiceId: undefined, topupStatus: undefined, createTs: '2026-11-21T08:00:00Z' }),
    change('MANUAL', '300', { invoiceId: 'inv_5', topupStatus: 'INVALID_STATUS' }),
    change('SPEND', '2450', { invoiceId: 'inv_6', spendBpKeyYear: 2026, spendBpKeyMonth: 11 }),
  ], bill('-3000', '0'))));
  assert.deepEqual(r.events.map((e) => [e.ref, e.at, e.kind, e.amount, e.unit]), [
    ['PURCHASE inv_1', '2026-11-02T10:00:00.308Z', 'top_up', '50', 'USD'],
    ['AUTO_PURCHASE inv_2', '2026-11-20T08:00:00.000Z', 'top_up', '5', 'USD'],
    ['REFUND 2026-11-21T08:00:00Z', '2026-11-21T08:00:00.000Z', 'refund', '2.5', 'USD'],
    ['MANUAL inv_5', '2026-11-02T10:00:00.308Z', 'adjustment', '-3', 'USD'],
  ]);
});

test('names and credit may be refused without losing the costs', async () => {
  const r = await syncWith(xai, routes([series([WEB, 'a'], { '2026-12-20': 1.5 })], {
    [`GET /auth/teams/${TEAM}/api-keys`]: denied,
    [`GET /v1/billing/teams/${TEAM}/prepaid/balance`]: denied,
  }));
  assert.deepEqual(lines(r), [['2026-12-20', WEB, 'a', '1.5']]);
  assert.equal(r.sources[0].name, WEB);
  assert.deepEqual(r.gaps, [{ what: 'names of API keys, credit left and top-ups', why: 'This management key may not read it.', minor: true }]);
});

test('a team without usage is read in full and costs nothing', async () => {
  const r = await syncWith(xai, routes([]));
  assert.deepEqual([r.entries, r.sources, r.gaps, r.covered[0].state], [[], [], [], 'complete']);
  assert.ok(!r.calls.some((c) => c.url.pathname.endsWith('/api-keys'))); // no key to name
});

test('an old month that is refused is left out, not counted as free', async () => {
  const r = await syncWith(xai, routes((call) => (asked(call).startTime < '2026-11-01' ? reply(400, { code: 3, message: 'Invalid time range' }) : usage([]))), {
    range: { from: '2026-10-01', to: '2026-12-22' },
  });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-22']]);
  assert.deepEqual([r.gaps.map((g) => g.what), r.unread], [['costs from 2026-10-01 to 2026-10-31'], null]);
});

test('an old month that fails is read next time, and does not lose the others', async () => {
  const answer = (call) => (asked(call).startTime < '2026-11-01' ? reply(500, { code: 13, message: 'Internal error' }) : usage([series([WEB, 'a'], { [asked(call).startTime.slice(0, 10)]: 2 })]));
  const r = await syncWith(xai, routes(answer), { range: { from: '2026-10-01', to: '2026-12-22' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-11-01', '2'], ['2026-12-01', '2']]);
  assert.deepEqual([r.unread, r.gaps.map((g) => [g.what, g.minor])], [{ from: '2026-10-01', to: '2026-10-31' }, [['costs from 2026-10-01 to 2026-10-31', undefined]]]);
  const next = await syncWith(xai, routes((call) => usage([series([WEB, 'a'], { [asked(call).startTime.slice(0, 10)]: 2 })])), { older: r.unread });
  assert.deepEqual([next.covered.map((c) => [c.from, c.to]), next.unread, next.gaps], [[['2026-10-01', '2026-10-31'], ['2026-12-01', '2026-12-22']], null, []]);
});

test('a line with only the model still counts, for the whole team', async () => {
  const r = await syncWith(xai, routes([series(['Chat grok-4-0709'], { '2026-12-20': 0.75973725 })]));
  assert.deepEqual(lines(r), [['2026-12-20', '', 'Chat grok-4-0709', '0.75973725']]);
});

test('an answer that is not a usage report is an error, not a day without spend', async () => {
  for (const answer of [{}, { timeSeries: [{ group: [WEB, 'a'] }] }]) await assert.rejects(syncWith(xai, routes(() => answer)), /not a usage report/);
});

test('an older key names its team in another field; a key without a team is turned away', async () => {
  const older = await syncWith(xai, routes([], { 'GET /auth/management-keys/validation': { teamId: TEAM } }));
  assert.equal(older.identity.id, TEAM);
  const wide = syncWith(xai, routes([], { 'GET /auth/management-keys/validation': { teamId: '', scope: 'SCOPE_ORGANIZATION', scopeId: 'org_1' } }));
  await assert.rejects(wide, (err) => err.kind === 'permission' && /does not belong to a team/.test(err.message));
});

test('a refused key fails with the reason', async () => {
  const said = async (r) => {
    const err = await syncWith(xai, r).then(() => assert.fail('It should have been refused'), (e) => e);
    return [err.kind, xai.explain(err)];
  };
  const [auth, wrong] = await said(routes([], { 'GET /auth/management-keys/validation': reply(401, { code: 16, message: 'Invalid bearer token' }) }));
  assert.equal(auth, 'auth');
  assert.match(wrong, /needs a management key/);
  // xAI's own list of errors has a wrong key under 400.
  const [, malformed] = await said(routes([], { 'GET /auth/management-keys/validation': reply(400, { code: 3, message: 'Incorrect API key provided' }) }));
  assert.match(malformed, /needs a management key/);
  const [, question] = await said(routes(() => reply(400, { code: 3, message: 'Invalid time range' })));
  assert.equal(question, null, 'a request it does not like is not the fault of the key');
  const [permission, narrow] = await said(routes(() => denied));
  assert.equal(permission, 'permission');
  assert.match(narrow, /may not read billing/);
});

test('a check names the team and proves billing can be read', async () => {
  const today = { range: { from: '2026-12-22', to: '2026-12-22' } };
  assert.deepEqual(await checkWith(xai, routes([]), today), { identity: { id: TEAM } });
  await assert.rejects(checkWith(xai, routes(() => denied), today), (err) => err.kind === 'permission');
});

test('no charge has a quantity: per model xAI adds up units with different prices', async () => {
  const r = await syncWith(xai, routes([series([WEB, 'Chat grok-4.7'], { '2026-12-20': 1.5 })]));
  assert.deepEqual(r.entries.map((e) => [e.amount, e.quantity, e.measure]), [['1.5', null, null]]);
  assert.equal(xai.can.counts, undefined);
});
