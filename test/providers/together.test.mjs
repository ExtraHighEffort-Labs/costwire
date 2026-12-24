import assert from 'node:assert/strict';
import test from 'node:test';
import together from '../../src/providers/together.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const WHO = 'GET https://api.together.ai/v3/whoami';
const USAGE = 'GET https://api.together.ai/v1/org/billing/usage';
const PROJECTS = 'GET https://api.together.ai/v1/projects';

const orgKey = { type: 'org_api_key', api_key: { id: 'key_1' }, organization: { id: 'org_1', name: 'Acme' } };
const project = (id, name) => ({ id, name, slug: name.toLowerCase(), organization_id: 'org_1', organization_name: 'Acme' });
const projects = { object: 'list', data: [project('proj_1', 'Harbor'), project('proj_2', 'Papercrane'), project('proj_3', 'Unused')], next_cursor: '' };

const usage = (cost, more = {}) => ({
  type: 'usage', product_name: 'Serverless Inference - Input Tokens', quantity: '1000', unit_price: '0.000001', cost,
  pricing_dimensions: { model: 'openai/gpt-oss-120b' }, attributes: { project_id: 'proj_1', api_key_id: 'key_9' }, ...more,
});
const next = (date) => new Date(Date.parse(date) + 86_400_000).toISOString();
const day = (date, ...items) => ({ date, start_time: `${date}T00:00:00.000Z`, end_time: next(date), line_items: items });
const report = (windows, cursor = null) => ({ object: 'list', organization_id: 'org_1', billing_period: '2026-12', currency: 'USD', data: windows, next_cursor: cursor });
const refused = (status, message) => reply(status, { error: { message, type: 'invalid_request_error', param: null, code: null } });

const routes = (answer, more = {}) => Object.entries({ [WHO]: orgKey, [PROJECTS]: projects, [USAGE]: answer, ...more });
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);

test('reads every line of the bill to the last digit, per project', async () => {
  const r = await syncWith(together, routes(report([
    day('2026-12-20', usage('0.123456789'), usage('2.5', { product_name: 'Serverless Inference - Output Tokens' })),
    day('2026-12-21', usage('0.0000004', { attributes: { project_id: 'proj_2' } }), usage('7.25', { product_name: 'Model Storage', pricing_dimensions: {}, attributes: {} })),
  ])));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'proj_1', 'Serverless Inference - Input Tokens, openai/gpt-oss-120b', 'usage', '0.123456789'],
    ['2026-12-20', 'proj_1', 'Serverless Inference - Output Tokens, openai/gpt-oss-120b', 'usage', '2.5'],
    ['2026-12-21', 'proj_2', 'Serverless Inference - Input Tokens, openai/gpt-oss-120b', 'usage', '0.0000004'],
    ['2026-12-21', '', 'Model Storage', 'usage', '7.25'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources, [
    { kind: 'project', ref: 'proj_1', name: 'Harbor', environment: null },
    { kind: 'project', ref: 'proj_2', name: 'Papercrane', environment: null },
  ]);
  assert.deepEqual(r.identity, { id: 'org_1', label: 'Acme' });
  // Today is not finished, so Together does not list it yet.
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-21', 'complete']]);
  assert.deepEqual([r.gaps, r.rejected, r.readings], [[], [], []]);
});

test('sends the key and the documented parameters, one request per month', async () => {
  const r = await syncWith(together, routes(report([])), { range: { from: '2026-10-15', to: '2026-12-22' } });
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
  assert.deepEqual(r.calls.map((c) => `${c.method} ${c.url.pathname}${c.url.search}`), [
    'GET /v3/whoami',
    'GET /v1/org/billing/usage?month=2026-12&granularity=day&prorate_fixed_spend=true&limit=100',
    'GET /v1/org/billing/usage?month=2026-11&granularity=day&prorate_fixed_spend=true&limit=100',
    'GET /v1/org/billing/usage?month=2026-10&granularity=day&prorate_fixed_spend=true&limit=100',
  ]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-10-15', '2026-12-21']]);
});

test('follows the cursor to the last page and leaves out days outside the range', async () => {
  const r = await syncWith(together, routes(({ url }) => {
    const after = url.searchParams.get('after');
    if (!after) return report([day('2026-12-09', usage('100')), day('2026-12-10', usage('1.1'))], 'c1');
    if (after === 'c1') return report([day('2026-12-11', usage('2.2'))], 'c2');
    return report([day('2026-12-12', usage('3.3'))]);
  }), { range: { from: '2026-12-10', to: '2026-12-22' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-10', '1.1'], ['2026-12-11', '2.2'], ['2026-12-12', '3.3']]);
  assert.deepEqual(r.calls.filter((c) => c.url.searchParams.has('after')).map((c) => c.url.searchParams.get('after')), ['c1', 'c2']);
});

test('free credit is taken off, credit that was paid for is not', async () => {
  const r = await syncWith(together, routes(report([day(
    '2026-12-20',
    usage('4.000000001', { applied_credit: { type: 'CREDIT' } }),
    usage('3', { applied_credit: { type: 'PREPAID' }, product_name: 'Batch' }),
    usage('2', { applied_credit: { type: 'POSTPAID' }, product_name: 'Images' }),
  )])));
  assert.deepEqual(lines(r).map((l) => l.slice(2)), [
    ['Serverless Inference - Input Tokens, openai/gpt-oss-120b', 'usage', '4.000000001'],
    ['Serverless Inference - Input Tokens, openai/gpt-oss-120b', 'credit', '-4.000000001'],
    ['Batch, openai/gpt-oss-120b', 'usage', '3'],
    ['Images, openai/gpt-oss-120b', 'usage', '2'],
  ]);
});

test('a reservation is a fee for the whole account, one share per day', async () => {
  const share = { type: 'fixed', product_name: 'Reserved H100', cost: '33.333333333', prorated: true, pricing_dimensions: { region: 'us', gpu: 'H100' }, attributes: { reservation_id: 'res_1' } };
  const r = await syncWith(together, routes(report([day('2026-12-01', share), day('2026-12-02', share)])));
  assert.deepEqual(lines(r), [
    ['2026-12-01', '', 'Reserved H100, H100, us', 'fee', '33.333333333'],
    ['2026-12-02', '', 'Reserved H100, H100, us', 'fee', '33.333333333'],
  ]);
  assert.ok(!r.calls.some((c) => c.url.pathname === '/v1/projects')); // no project to look up
});

test('a missing or malformed cost is rejected, never read as zero', async () => {
  const r = await syncWith(together, routes(report([
    day('2026-12-18', usage(undefined, { product_name: 'A', applied_credit: { type: 'CREDIT' } })),
    day('2026-12-19', usage('n/a', { product_name: 'B' })),
    day('2026-12-20', usage('1.5', { product_name: 'C' }), usage('0', { product_name: 'D' })),
  ])));
  assert.deepEqual(lines(r).map((l) => l[4]), ['1.5']);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-18', 'A, openai/gpt-oss-120b', 'amount is missing'],
    ['2026-12-19', 'B, openai/gpt-oss-120b', 'amount is not a number'],
  ]);
});

test('an account without usage is read in full and costs nothing', async () => {
  const r = await syncWith(together, routes(report([])));
  assert.deepEqual([r.entries, r.sources, r.gaps], [[], [], []]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-21', 'complete']]);
});

test('without project names the ids are shown, and it says why', async () => {
  const r = await syncWith(together, routes(report([day('2026-12-20', usage('1'))]), { [PROJECTS]: refused(403, 'Organization keys cannot access projects') }));
  assert.deepEqual(r.sources, [{ kind: 'project', ref: 'proj_1', name: 'proj_1', environment: null }]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['project names', true]]);
});

test('project names are read from every page', async () => {
  const r = await syncWith(together, routes(report([day('2026-12-20', usage('1', { attributes: { project_id: 'proj_8' } }))]), {
    [PROJECTS]: ({ url }) => (url.searchParams.get('after') === 'p2'
      ? { object: 'list', data: [project('proj_8', 'Lantern')], next_cursor: '' }
      : { object: 'list', data: [project('proj_1', 'Harbor')], next_cursor: 'p2' }),
  }));
  assert.deepEqual(r.sources.map((s) => s.name), ['Lantern']);
});

test('an old month that is refused is left out, not counted as free', async () => {
  const r = await syncWith(together, routes(({ url }) => (url.searchParams.get('month') === '2026-10'
    ? refused(400, 'month is out of range')
    : report([day('2026-12-20', usage('1'))]))), { range: { from: '2026-10-01', to: '2026-12-22' } });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-01', '2026-12-21']]);
  assert.deepEqual([r.gaps.map((g) => g.what), r.unread], [['usage from 2026-10-01 to 2026-10-31'], null]);
});

test('trouble with an old month, the names or the account costs nothing that was read', async () => {
  const down = reply(503, {});
  const r = await syncWith(together, routes(({ url }) => (url.searchParams.get('month') === '2026-10' ? down : report([day(`${url.searchParams.get('month')}-20`, usage('1'))])), { [WHO]: down, [PROJECTS]: down }), {
    range: { from: '2026-11-05', to: '2026-12-22' }, older: { from: '2026-10-05', to: '2026-10-30' },
  });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-11-20', '1'], ['2026-12-20', '1']]);
  assert.deepEqual([r.identity, r.unread, r.sources.map((s) => s.name)], [{ unread: true }, { from: '2026-10-05', to: '2026-10-30' }, ['proj_1']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-05', '2026-12-21']]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor ?? false]), [['whose account it is', true], ['usage from 2026-10-05 to 2026-10-30', false], ['project names', true]]);
});

test('a month with more pages than CostWire reads is marked partial', async () => {
  const r = await syncWith(together, routes(report([], 'again')));
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-21', state: 'partial', reason: 'truncated' }]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['part of 2026-12']);
});

test('credit is bought before it is used, so the account is prepaid', () => {
  assert.equal(together.billing, 'prepaid');
});

test('a refused key fails the sync with a sentence that helps', async () => {
  await assert.rejects(syncWith(together, routes(refused(401, 'Invalid API key'), { [WHO]: refused(401, 'Invalid API key') })), (err) => {
    assert.equal(err.kind, 'auth');
    assert.match(together.explain(err), /did not accept this key/);
    return true;
  });
  await assert.rejects(syncWith(together, routes(refused(403, 'Forbidden'))), (err) => {
    assert.equal(err.kind, 'permission');
    assert.match(together.explain(err), /organization key/);
    return true;
  });
});

test('an answer in another shape is an error, not an empty bill', async () => {
  await assert.rejects(syncWith(together, routes({ object: 'list' })), /not a usage report/);
});

test('a project key is recognized before and after it is sent', async () => {
  assert.match(together.credential.problem({ key: 'tgp_v1_aaaaaaaaaaaaaaaaaaaa' }), /project key/);
  assert.equal(together.credential.problem({ key: 'tgo_v1_aaaaaaaaaaaaaaaaaaaa' }), null);
  assert.ok(together.credential.looksLike('tgo_v1_aaaaaaaaaaaaaaaaaaaa'));
  assert.ok(!together.credential.looksLike('sk-aaaaaaaaaaaaaaaaaaaaaaaa'));
  const old = { type: 'project_api_key', api_key: { id: 'key_1' }, organization: { id: 'org_1', name: 'Acme' }, project: { id: 'proj_1', name: 'Harbor', slug: 'harbor' } };
  await assert.rejects(checkWith(together, routes(report([]), { [WHO]: old })), /This is a project key/);
  await assert.rejects(syncWith(together, routes(report([]), { [WHO]: old })), /This is a project key/);
});

test('a check names the organization and proves the bill can be read', async () => {
  const calls = [];
  const checked = await checkWith(together, routes(({ url }) => {
    calls.push(url.search);
    return report([]);
  }));
  assert.deepEqual(checked.identity, { id: 'org_1', label: 'Acme' });
  assert.deepEqual(calls, ['?month=2026-12&granularity=day&prorate_fixed_spend=true&limit=1']);
  await assert.rejects(checkWith(together, routes(refused(403, 'Forbidden'))), (err) => err.kind === 'permission');
});

const used = (r) => r.entries.map((e) => [e.item, e.kind, e.amount, e.quantity, e.measure]);

test('metered use says how many units it was, a fixed charge and a credit do not', async () => {
  const r = await syncWith(together, routes(report([day(
    '2026-12-20',
    usage('0.0025', { quantity: '2500', product_name: 'Input', pricing_dimensions: {} }),
    usage('3', { quantity: '1.5', unit_price: '2', product_name: 'GPU', pricing_dimensions: {}, applied_credit: { type: 'CREDIT' } }),
    { type: 'fixed', product_name: 'Reserved', cost: '5', quantity: '9', pricing_dimensions: {}, attributes: {} },
  )])));
  assert.deepEqual(used(r), [
    ['Input', 'usage', '0.0025', '2500', 'units'],
    ['GPU', 'usage', '3', '1.5', 'units'],
    ['GPU', 'credit', '-3', null, null],
    ['Reserved', 'fee', '5', null, null],
  ]);
  assert.deepEqual(together.can.counts, ['units']);
});

test('two keys of a project are one line, and what they used is added up', async () => {
  const key = (id) => ({ attributes: { project_id: 'proj_1', api_key_id: id }, pricing_dimensions: {} });
  const r = await syncWith(together, routes(report([day(
    '2026-12-20',
    usage('1', { ...key('key_1'), product_name: 'A', quantity: '1000' }),
    usage('2', { ...key('key_2'), product_name: 'A', quantity: '2000' }),
    usage('1', { ...key('key_1'), product_name: 'B', quantity: '1000' }),
    usage('2', { ...key('key_2'), product_name: 'B', quantity: undefined }), // then the sum is not known
  )])));
  assert.deepEqual(used(r), [['A', 'usage', '3', '3000', 'units'], ['B', 'usage', '3', null, null]]);
});

test('a missing or malformed quantity is left out, and the cost counts', async () => {
  const r = await syncWith(together, routes(report([day('2026-12-20', ...[undefined, null, '', 'n/a', '-4'].map((quantity, i) => usage('1.5', { quantity, product_name: `P${i}`, pricing_dimensions: {} })))])));
  assert.deepEqual(used(r), ['P0', 'P1', 'P2', 'P3', 'P4'].map((item) => [item, 'usage', '1.5', null, null]));
  assert.deepEqual(r.rejected, []);
});
