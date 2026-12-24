import assert from 'node:assert/strict';
import test from 'node:test';
import fal from '../../src/providers/fal.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const MODELS = 'GET https://api.fal.ai/v1/models/usage';
const APPS = 'GET https://api.fal.ai/v1/serverless/usage';
const BILLING = 'GET https://api.fal.ai/v1/account/billing';
const CREDITS = [BILLING, { username: 'harbor-team', credits: { current_balance: 24.5, currency: 'USD' } }];
const forbidden = reply(403, { error: { type: 'authorization_error', message: 'Access denied' } });

const web = { detail: 'harbor-web', api_key_id: 'key_web1' };
const call = (endpoint_id, cost_subtotal, cost_discount, auth_method_structured = web, more = {}) => ({
  endpoint_id, unit: 'image', quantity: 4, unit_price: 0.1, percent_discount: cost_discount ? 20 : null,
  cost_subtotal, cost_discount, cost_total: 0, cost: 0, currency: 'USD', auth_method_structured, ...more,
});
const seconds = (app, machine_type, cost_subtotal, more = {}) => ({
  app, environment: null, machine_type, unit: 'second', quantity: 1200, unit_price: 0.00099, net_unit_price: 0.00099, percent_discount: null,
  cost_subtotal, cost_discount: 0, cost_total: cost_subtotal, cost: cost_subtotal, currency: 'USD', is_surge: false, ...more,
});
const usage = (days, next_cursor = null) => ({
  next_cursor, has_more: next_cursor !== null,
  time_series: Object.entries(days).map(([day, results]) => ({ bucket: `${day}T00:00:00+00:00`, results })),
});
const none = usage({});
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);

test('gives the cost and discount per day, key and model', async () => {
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, usage({
    '2026-12-05': [call('fal-ai/flux/dev', 0.4, 0.08), call('fal-ai/kling-video', 1.123456789, 0)],
    '2026-12-06': [call('fal-ai/flux/dev', 0.025, 0, { detail: 'papercrane', api_key_id: 'key_pc2' }), call('fal-ai/flux/dev', 0.5, 0, { detail: 'alice', login_username: 'alice' })],
  })]]);
  assert.deepEqual(lines(r), [
    ['2026-12-05', 'key_web1', 'fal-ai/flux/dev', 'usage', '0.4'],
    ['2026-12-05', 'key_web1', 'fal-ai/flux/dev', 'discount', '-0.08'],
    ['2026-12-05', 'key_web1', 'fal-ai/kling-video', 'usage', '1.123456789'],
    ['2026-12-06', 'key_pc2', 'fal-ai/flux/dev', 'usage', '0.025'],
    ['2026-12-06', 'alice', 'fal-ai/flux/dev', 'usage', '0.5'],
  ]);
  assert.deepEqual(new Set(r.entries.map((e) => `${e.unit} ${e.class}`)), new Set(['USD reported']));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['api_key', 'key_web1', 'harbor-web'], ['api_key', 'key_pc2', 'papercrane'], ['user', 'alice', 'alice']]);
  assert.deepEqual(r.identity, { id: 'harbor-team', label: 'harbor-team' });
  assert.deepEqual(r.readings, [{ unit: 'USD', amount: '24.5', label: 'Credits', parts: null, pays: null, after: 'stops' }]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('adds what your own Serverless apps cost', async () => {
  const r = await syncWith(fal, [CREDITS, [MODELS, none], [APPS, usage({
    '2026-12-05': [
      seconds('resizer-prod', 'GPU-H100', 1.188, { environment: 'production' }),
      seconds('resizer-prod', 'GPU-H100', 0.5, { environment: 'production', is_surge: true }),
      seconds('captions', 'L', 0.0002, { environment: 'main', cost_discount: 0.0001 }),
      seconds(null, 'L', 0.03),
    ],
  })]]);
  assert.deepEqual(lines(r), [
    ['2026-12-05', 'resizer-prod', 'Serverless GPU-H100', 'usage', '1.188'],
    ['2026-12-05', 'resizer-prod', 'Serverless GPU-H100, surge price', 'usage', '0.5'],
    ['2026-12-05', 'captions', 'Serverless L', 'usage', '0.0002'],
    ['2026-12-05', 'captions', 'Serverless L', 'discount', '-0.0001'],
    ['2026-12-05', '', 'Serverless L', 'usage', '0.03'],
  ]);
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.environment]), [['app', 'resizer-prod', 'production'], ['app', 'captions', null]]);
});

test('asks with the documented headers and parameters', async () => {
  const r = await syncWith(fal, [CREDITS, [MODELS, none], [APPS, none]]);
  const [billing, models, apps] = r.calls;
  assert.equal(models.url.search, '?start=2026-12-16T00%3A00%3A00Z&end=2026-12-23T00%3A00%3A00Z&timeframe=day&timezone=UTC&bound_to_timeframe=false&expand=time_series&expand=auth_method_structured');
  assert.equal(apps.url.search, '?start=2026-12-16T00%3A00%3A00Z&end=2026-12-23T00%3A00%3A00Z&timeframe=day&timezone=UTC&bound_to_timeframe=false&expand=time_series');
  assert.equal(billing.url.search, '?expand=credits');
  for (const { headers } of r.calls) assert.equal(headers.authorization, 'Key test-key-not-a-real-credential');
});

test('reads every page', async () => {
  const pages = {
    first: usage({ '2026-12-05': [call('fal-ai/flux/dev', 0.1, 0)] }, 'Mg=='),
    'Mg==': usage({ '2026-12-05': [call('fal-ai/flux/dev', 0.2, 0)] }, 'Mw=='),
    'Mw==': usage({ '2026-12-07': [call('fal-ai/flux/dev', 0.4, 0)] }),
  };
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, ({ url }) => pages[url.searchParams.get('cursor') ?? 'first']]], { range: { from: '2026-12-02', to: '2026-12-08' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-05', '0.3'], ['2026-12-07', '0.4']]);
});

test('asks for a long history a week at a time, newest first', async () => {
  const r = await syncWith(fal, [CREDITS, [MODELS, none], [APPS, none]], { range: { from: '2026-06-01', to: '2026-12-22' } });
  assert.deepEqual(r.covered, [{ from: '2026-06-01', to: '2026-12-22', state: 'complete', reason: null }]);
  const asked = r.calls.filter((c) => c.url.pathname === '/v1/models/usage').map((c) => [c.url.searchParams.get('start').slice(0, 10), c.url.searchParams.get('end').slice(0, 10)]);
  assert.deepEqual([asked.length, asked[0], asked.toSorted()[0]], [30, ['2026-12-16', '2026-12-23'], ['2026-06-01', '2026-06-03']]);
});

/** An API with a row on each page, the oldest days first. */
const onePerPage = (rows) => ({ url }) => {
  const [start, end] = ['start', 'end'].map((name) => url.searchParams.get(name).slice(0, 10));
  const asked = rows.filter(([day]) => day >= start && day < end);
  const at = Number(url.searchParams.get('cursor') ?? 0);
  return asked[at] ? usage({ [asked[at][0]]: [asked[at][1]] }, at + 1 < asked.length ? String(at + 1) : null) : none;
};

test('the newest days are read however many pages there are', async () => {
  const days = Array.from({ length: 22 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
  const rows = days.flatMap((day) => ['a', 'b', 'c'].map((model) => [day, call(model, 1, 0)]));
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, onePerPage(rows)]]);
  assert.deepEqual(days.map((day) => r.entries.filter((e) => e.day === day).length), days.map(() => 3));
  assert.deepEqual([r.covered.map((c) => [c.from, c.to, c.state]), r.gaps], [[['2026-12-01', '2026-12-22', 'complete']], []]);
});

test('says so when a single day has more than it can read', async () => {
  const rows = Array.from({ length: 70 }, (_, i) => ['2026-12-21', call(`model-${i}`, 0.01, 0)]);
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, onePerPage([...rows, ['2026-12-22', call('fal-ai/flux/dev', 0.4, 0)]])]], { range: { from: '2026-12-20', to: '2026-12-22' } });
  assert.equal(r.entries.filter((e) => e.day === '2026-12-21').length, 60);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state, c.reason]), [
    ['2026-12-20', '2026-12-20', 'complete', null], ['2026-12-22', '2026-12-22', 'complete', null], ['2026-12-21', '2026-12-21', 'partial', 'truncated'],
  ]);
  assert.deepEqual(r.gaps, [{ what: 'part of the costs on 2026-12-21', why: 'You have more usage than CostWire reads in one go.' }]);
});

test('a row that comes again on the next page is counted once', async () => {
  const twice = call('b', 0.2, 0);
  const pages = { first: usage({ '2026-12-05': [call('a', 0.1, 0), twice] }, '2'), 2: usage({ '2026-12-05': [twice, call('c', 0.4, 0)] }) };
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, ({ url }) => pages[url.searchParams.get('cursor') ?? 'first']]], { range: { from: '2026-12-05', to: '2026-12-05' } });
  assert.deepEqual(r.entries.map((e) => [e.item, e.amount]), [['a', '0.1'], ['b', '0.2'], ['c', '0.4']]);
});

test('trouble with old days or the account costs nothing that was read', async () => {
  const down = reply(503, {});
  const r = await syncWith(fal, [[BILLING, down], [APPS, none], [MODELS, ({ url }) => (url.searchParams.get('start') < '2026-12-01' ? down : usage({ '2026-12-20': [call('fal-ai/flux/dev', 0.4, 0)] }))]], {
    range: { from: '2026-12-02', to: '2026-12-22' }, older: { from: '2026-11-10', to: '2026-11-12' },
  });
  assert.deepEqual([r.entries.map((e) => [e.day, e.amount]), r.identity, r.readings], [[['2026-12-20', '0.4']], { unread: true }, []]);
  assert.deepEqual([r.covered.map((c) => [c.from, c.to]), r.unread], [[['2026-12-02', '2026-12-22']], { from: '2026-11-10', to: '2026-11-12' }]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor ?? false]), [['whose account it is', true], ['costs from 2026-11-10 to 2026-11-12', false], ['credits', true]]);
});

test('an amount, date or currency that cannot be read is listed, never counted as zero', async () => {
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, {
    next_cursor: null, has_more: false,
    time_series: [
      { bucket: '2026-12-05T00:00:00+00:00', results: [call('a', undefined, 0), call('b', 'free', 0), call('c', 0.5, null), call('d', 0.5, 0, web, { currency: undefined })] },
      { results: [call('e', 0.5, 0)] },
    ],
  }]], { range: { from: '2026-12-02', to: '2026-12-08' } });
  assert.deepEqual(lines(r), [['2026-12-05', 'key_web1', 'c', 'usage', '0.5']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-05', 'a', 'amount is missing'],
    ['2026-12-05', 'b', 'amount is not a number'],
    ['2026-12-05', 'c', 'amount is missing'],
    ['2026-12-05', 'd', 'has no readable currency'],
    ['2026-12-05', 'd', 'has no readable currency'],
    [null, 'e', 'has no readable date'],
    [null, 'e', 'has no readable date'],
  ]);
});

test('without the Serverless report the days are known in part', async () => {
  const r = await syncWith(fal, [CREDITS, [APPS, forbidden], [MODELS, usage({ '2026-12-05': [call('fal-ai/flux/dev', 0.4, 0)] })]]);
  assert.equal(r.entries[0].amount, '0.4');
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'partial', reason: 'refused' }]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['Serverless apps']);
  assert.equal(r.calls.filter((c) => c.url.pathname === '/v1/serverless/usage').length, 1); // the answer would be the same
  // Refused for old days only: the others are known.
  const old = await syncWith(fal, [CREDITS, [APPS, ({ url }) => (url.searchParams.get('start') < '2026-12-09' ? forbidden : none)], [MODELS, none]], { range: { from: '2026-12-02', to: '2026-12-22' } });
  assert.deepEqual(old.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-09', '2026-12-22', 'complete'], ['2026-12-02', '2026-12-08', 'partial']]);
  assert.deepEqual(old.gaps.map((g) => g.what), ['Serverless apps from 2026-12-02 to 2026-12-08']);
});

test('without the credits the costs are still read', async () => {
  const r = await syncWith(fal, [[BILLING, forbidden], [APPS, none], [MODELS, usage({ '2026-12-05': [call('fal-ai/flux/dev', 0.4, 0)] })]]);
  assert.equal(r.entries[0].amount, '0.4');
  assert.equal(r.covered[0].state, 'complete');
  assert.deepEqual([r.identity, r.readings], [null, []]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['credits']);
});

test('an account that used nothing has no lines and no gaps', async () => {
  for (const nothing of [none, { next_cursor: null, has_more: false }]) { // the documentation allows both
    const r = await syncWith(fal, [CREDITS, [MODELS, nothing], [APPS, nothing]]);
    assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected, r.covered.length], [[], [], [], [], 1]);
  }
});

test('a refused key fails the check and the sync', async () => {
  const modelKey = [CREDITS, [APPS, none], [MODELS, forbidden]];
  for (const run of [checkWith, syncWith]) {
    await assert.rejects(run(fal, modelKey), (err) => {
      assert.equal(err.kind, 'permission');
      assert.match(fal.explain(err), /billing:usage:read, auth:keys:read and account:users:read/);
      return true;
    });
  }
  await assert.rejects(checkWith(fal, [[MODELS, reply(401, { error: { type: 'authorization_error', message: 'Authentication required' } })]]), (err) => {
    assert.equal(err.kind, 'auth');
    assert.match(fal.explain(err), /does not accept this key/);
    return true;
  });
  const locked = reply(401, { error: { type: 'authorization_error', message: 'User is locked. Reason: Exhausted balance.' } });
  await assert.rejects(checkWith(fal, [[MODELS, locked]]), (err) => /The key is fine\. Add credits/.test(fal.explain(err)));
  await assert.rejects(syncWith(fal, [CREDITS, [APPS, none], [MODELS, { next_cursor: null, has_more: false, series: [] }]]), { kind: 'bad_response' });
  assert.equal(fal.explain(new Error('something else')), null);
});

test('an account that gets invoices has no credit that can run out', async () => {
  const { readings } = await syncWith(fal, [CREDITS, [MODELS, none], [APPS, none]], { options: { invoiced: 'yes' } });
  assert.deepEqual(readings.map((x) => [x.amount, x.after]), [['24.5', 'billed']]);
});

test('checking a key asks for one page of today', async () => {
  const routes = [CREDITS, [MODELS, ({ url }) => {
    assert.equal(url.searchParams.get('start'), '2026-12-22T00:00:00Z');
    return usage({}, 'more');
  }]];
  assert.deepEqual(await checkWith(fal, routes, { range: { from: '2026-12-22', to: '2026-12-22' } }), { identity: { id: 'harbor-team', label: 'harbor-team' } });
});

test('recognizes a whole fal key and says when half of it is missing', () => {
  const { looksLike, problem } = fal.credential;
  const id = '0a1b2c3d-0000-4000-8000-0123456789ab';
  assert.equal(looksLike(`${id}:${'0f'.repeat(16)}`), true);
  assert.equal(looksLike(id), false);
  assert.match(problem({ key: id }), /two parts with a colon/);
  assert.equal(problem({ key: `${id}:${'0f'.repeat(16)}` }), null);
});

const used = (r) => r.entries.map((e) => [e.item, e.kind, e.amount, e.quantity, e.measure]);

test('a Serverless app comes with its seconds per machine, added up', async () => {
  const r = await syncWith(fal, [CREDITS, [MODELS, none], [APPS, usage({ '2026-12-05': [
    seconds('resizer-prod', 'GPU-H100', 1.188, { cost_discount: 0.1 }),
    seconds('resizer-prod', 'GPU-H100', 0.297, { environment: 'staging', quantity: 300 }),
    seconds('resizer-prod', 'GPU-H100', 0.6, { quantity: 400, unit_price: 0.0015, is_surge: true }),
    seconds('resizer-prod', 'GPU-A100', 0.05, { quantity: 100, unit_price: 0.0005 }),
  ] })]]);
  assert.deepEqual(used(r), [
    ['Serverless GPU-H100', 'usage', '1.485', '1500', 'seconds'],
    ['Serverless GPU-H100', 'discount', '-0.1', null, null],
    ['Serverless GPU-H100, surge price', 'usage', '0.6', '400', 'seconds'],
    ['Serverless GPU-A100', 'usage', '0.05', '100', 'seconds'],
  ]);
});

test('a model has no quantity, because its line can hold several prices', async () => {
  const r = await syncWith(fal, [CREDITS, [APPS, none], [MODELS, usage({ '2026-12-05': [
    call('fal-ai/flux/dev', 0.4, 0), // 4 images at 0.1
    call('fal-ai/flux/dev', 0.1, 0, web, { quantity: 2, unit_price: 0.05 }),
    call('fal-ai/kling-video', 1.05, 0, web, { unit: 'second', quantity: 7.5, unit_price: 0.14 }),
  ] })]]);
  assert.deepEqual(used(r), [
    ['fal-ai/flux/dev', 'usage', '0.5', null, null],
    ['fal-ai/kling-video', 'usage', '1.05', null, null],
  ]);
});

test('without readable seconds the cost of an app still counts', async () => {
  const r = await syncWith(fal, [CREDITS, [MODELS, none], [APPS, usage({ '2026-12-05': [
    seconds('no-quantity', 'GPU-H100', 0.1, { quantity: undefined }),
    seconds('malformed', 'GPU-H100', 0.2, { quantity: 'many' }),
    seconds('below-zero', 'GPU-H100', 0.3, { quantity: -4 }),
    seconds('no-unit', 'GPU-H100', 0.4, { unit: null }),
  ] })]]);
  assert.deepEqual(used(r).map(([, , ...rest]) => rest), [['0.1', null, null], ['0.2', null, null], ['0.3', null, null], ['0.4', null, null]]);
  assert.deepEqual(r.rejected, []);
});
