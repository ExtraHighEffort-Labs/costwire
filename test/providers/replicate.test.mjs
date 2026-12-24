import assert from 'node:assert/strict';
import test from 'node:test';
import replicate from '../../src/providers/replicate.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'https://api.replicate.com/v1';
const ACCOUNT = [`GET ${API}/account`, { type: 'organization', username: 'harbor', name: 'Harbor Tools' }];
const RUNS = `GET ${API}/predictions`;
const TRAININGS = `GET ${API}/trainings`;
const DEPLOYMENTS = `GET ${API}/deployments`;

const page = (results, next = null) => ({ next, previous: null, results });
const none = page([]);
const run = (created_at, model, predict_time, more = {}) => ({
  id: 'gm3q', model, version: 'hidden', created_at, status: 'succeeded', source: 'api', data_removed: true, error: null, input: {}, output: null,
  ...(predict_time === undefined ? {} : { metrics: { predict_time, total_time: 60 } }), ...more,
});
const lines = (r) => r.entries.map((e) => [e.day, `${e.source.kind}:${e.source.ref}`, e.item, e.amount, e.unit]);

test('adds up run time per day, deployment and model, and shows no costs', async () => {
  const r = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, none], [RUNS, page([
    run('2026-12-06T23:59:59.999999Z', 'acme/upscaler', 12.5, { deployment: 'upscaler-live' }),
    run('2026-12-05T10:00:00.123456Z', 'black-forest-labs/flux-schnell', 0.012683),
    run('2026-12-05T00:00:00Z', 'black-forest-labs/flux-schnell', 1.5),
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-06', 'deployment:upscaler-live', 'acme/upscaler', '12.5', 'seconds'],
    ['2026-12-05', 'model:black-forest-labs/flux-schnell', 'black-forest-labs/flux-schnell', '1.512683', 'seconds'],
  ]);
  assert.deepEqual(r.identity, { id: 'harbor', label: 'Harbor Tools' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.readings, r.gaps, r.rejected], [[], [], []]);
  assert.equal(replicate.can.spend, 'none');
});

test('failed runs and trainings are lines of their own, unfinished runs are left out', async () => {
  const r = await syncWith(replicate, [ACCOUNT, [DEPLOYMENTS, none], [RUNS, page([
    run('2026-12-05T10:00:00Z', 'acme/upscaler', 3, { status: 'failed', error: 'out of memory' }),
    run('2026-12-05T10:00:00Z', 'acme/upscaler', 4, { status: 'canceled' }),
    run('2026-12-05T10:00:00Z', 'acme/upscaler', undefined, { status: 'processing' }),
    run('2026-12-05T10:00:00Z', 'acme/upscaler', undefined, { status: 'aborted' }),
  ])], [TRAININGS, page([
    run('2026-12-04T10:00:00Z', 'stability-ai/sdxl', 502.713876),
    run('2026-11-30T10:00:00Z', 'stability-ai/sdxl', 900), // before the days asked for
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-05', 'model:acme/upscaler', 'acme/upscaler, failed', '3', 'seconds'],
    ['2026-12-05', 'model:acme/upscaler', 'acme/upscaler', '4', 'seconds'],
    ['2026-12-04', 'model:stability-ai/sdxl', 'stability-ai/sdxl, training', '502.713876', 'seconds'],
  ]);
});

test('asks with the documented headers and parameters', async () => {
  const r = await syncWith(replicate, [ACCOUNT, [RUNS, none], [TRAININGS, none], [DEPLOYMENTS, none]]);
  assert.deepEqual(r.calls.map((c) => c.url.href), [
    `${API}/account`,
    `${API}/predictions?created_after=2026-12-01T00%3A00%3A00Z`,
    `${API}/trainings`,
    `${API}/deployments`,
  ]);
  for (const { headers } of r.calls) assert.equal(headers.authorization, 'Bearer test-token-not-a-real-credential');
});

test('follows the link to the next page, always encrypted', async () => {
  const pages = {
    first: page([run('2026-12-06T10:00:00Z', 'acme/upscaler', 1)], 'http://api.replicate.com/v1/predictions?cursor=two'),
    two: page([run('2026-12-05T10:00:00Z', 'acme/upscaler', 2)], `${API}/predictions?cursor=three`),
    three: page([run('2026-12-04T10:00:00Z', 'acme/upscaler', 4)]),
  };
  const r = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, none], [RUNS, ({ url }) => pages[url.searchParams.get('cursor') ?? 'first']]]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-06', '1'], ['2026-12-05', '2'], ['2026-12-04', '4']]);
  assert.deepEqual(r.calls.filter((c) => c.url.pathname === '/v1/predictions').map((c) => `${c.url.protocol} ${c.url.searchParams.get('cursor')}`), ['https: null', 'https: two', 'https: three']);
});

test('stops at the first page that is older than the days asked for', async () => {
  let asked = 0;
  const r = await syncWith(replicate, [ACCOUNT, [RUNS, none], [DEPLOYMENTS, none], [TRAININGS, () => {
    asked++;
    return page([run('2026-12-02T10:00:00Z', 'stability-ai/sdxl', 5), run('2026-11-29T10:00:00Z', 'stability-ai/sdxl', 7)], `${API}/trainings?cursor=more`);
  }]]);
  assert.equal(asked, 1);
  assert.deepEqual(r.entries.map((e) => e.amount), ['5']);
  assert.equal(r.covered[0].state, 'complete');
});

test('with too many runs the oldest days are left out, and the last one is known in part', async (t) => {
  let asked = 0;
  const r = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, none], [RUNS, () => {
    asked++;
    return page([run(asked < 100 ? '2026-12-20T10:00:00Z' : '2026-12-15T10:00:00Z', 'acme/upscaler', 1)], `${API}/predictions?cursor=more`);
  }]]);
  assert.equal(asked, 120);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-20', '99'], ['2026-12-15', '21']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-15', '2026-12-15', 'partial'], ['2026-12-16', '2026-12-22', 'complete']]);
  assert.deepEqual(r.gaps, [{ what: 'days before 2026-12-15, and a part of that day', why: 'You have more runs than CostWire reads in one go.' }]);

  // All of them today, and another training list that ends earlier.
  const busy = page(Array.from({ length: 100 }, () => run('2026-12-22T10:00:00Z', 'acme/upscaler', 1.5)), `${API}/predictions?cursor=more`);
  const today = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, none], [RUNS, busy]]);
  assert.deepEqual(today.entries.map((e) => [e.day, e.amount]), [['2026-12-22', '18000']]);
  assert.deepEqual(today.covered, [{ from: '2026-12-22', to: '2026-12-22', state: 'partial', reason: 'truncated' }]);

  // A slow answer: what fits in the time counts.
  const now = new Date('2026-12-22T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  let n = 0;
  const slow = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, none], [RUNS, () => {
    t.mock.timers.tick(10_000);
    return page([run(`2026-12-${22 - n++}T10:00:00Z`, 'acme/upscaler', 1)], `${API}/predictions?cursor=more`);
  }]], { now });
  assert.deepEqual([n, slow.entries.length, slow.covered.map((c) => [c.from, c.to, c.state])], [10, 10, [['2026-12-13', '2026-12-13', 'partial'], ['2026-12-14', '2026-12-22', 'complete']]]);
});

test('a run time or date that cannot be read is listed, never counted as zero', async () => {
  const r = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, none], [RUNS, page([
    run('2026-12-05T10:00:00Z', 'acme/upscaler', undefined),
    run('2026-12-05T10:00:00Z', 'acme/upscaler', 'long'),
    run('yesterday', 'acme/upscaler', 5),
  ])]]);
  assert.deepEqual(r.entries, []);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [['2026-12-05', 'amount is missing'], ['2026-12-05', 'amount is not a number'], [null, 'has no readable date']]);
});

test('shows deployments that are always on, without a price', async () => {
  const deployment = (name, min_instances) => ({
    owner: 'harbor', name, current_release: { number: 1, model: 'acme/upscaler', configuration: { hardware: 'gpu-t4', min_instances, max_instances: 5 } },
  });
  const r = await syncWith(replicate, [ACCOUNT, [RUNS, none], [TRAININGS, none], [DEPLOYMENTS, page([deployment('upscaler-live', 2), deployment('upscaler-test', 0)])]]);
  assert.deepEqual(r.resources, [{
    id: 'harbor/upscaler-live', name: 'upscaler-live', kind: 'Always-on deployment, 2 × gpu-t4', state: 'running', perHour: null, source: { kind: 'deployment', id: 'upscaler-live' },
  }]);
  // A run may name its deployment with the owner in front. It is the same one.
  const named = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [RUNS, page([run('2026-12-05T10:00:00Z', 'acme/upscaler', 1.5, { deployment: 'harbor/upscaler-live' })])], [DEPLOYMENTS, page([deployment('upscaler-live', 2)])]]);
  assert.deepEqual([named.entries[0].source, named.resources[0].source], [{ kind: 'deployment', ref: 'upscaler-live' }, { kind: 'deployment', id: 'upscaler-live' }]);
});

test('without the deployments the runs are still read', async () => {
  const r = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, reply(403, { detail: 'You do not have permission.' })], [RUNS, page([run('2026-12-05T10:00:00Z', 'acme/upscaler', 1)])]]);
  assert.equal(r.entries.length, 1);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.why]), [['deployments', 'Replicate does not show your deployments to this token.']]);
  const down = await syncWith(replicate, [ACCOUNT, [TRAININGS, none], [DEPLOYMENTS, reply(500, { detail: 'oops' })], [RUNS, page([run('2026-12-05T10:00:00Z', 'acme/upscaler', 1)])]]);
  assert.deepEqual([down.entries.length, down.gaps[0].why], [1, 'Replicate deployments: HTTP 500, oops']);
});

test('an account that ran nothing has no lines and no gaps', async () => {
  const r = await syncWith(replicate, [ACCOUNT, [RUNS, none], [TRAININGS, none], [DEPLOYMENTS, none]]);
  assert.deepEqual([r.entries, r.sources, r.resources, r.gaps, r.rejected], [[], [], [], [], []]);
  assert.equal(r.covered.length, 1);
});

test('a refused token fails the check and the sync', async () => {
  const unknown = [[`GET ${API}/account`, reply(401, { title: 'Unauthenticated', detail: 'You did not pass a valid authentication token', status: 401 })]];
  for (const run of [checkWith, syncWith]) {
    await assert.rejects(run(replicate, unknown), (err) => {
      assert.equal(err.kind, 'auth');
      assert.match(replicate.explain(err), /may have been disabled/);
      return true;
    });
  }
  await assert.rejects(syncWith(replicate, [ACCOUNT, [RUNS, reply(403, { detail: 'You do not have permission.' })]]), { kind: 'permission' });
  await assert.rejects(syncWith(replicate, [ACCOUNT, [RUNS, {}]]), { kind: 'bad_response' });
  assert.deepEqual(await checkWith(replicate, [ACCOUNT]), { identity: { id: 'harbor', label: 'Harbor Tools' } });
});

test('explains why requests are slowed down', async () => {
  await assert.rejects(checkWith(replicate, [[`GET ${API}/account`, reply(429, { detail: 'Request was throttled. Your rate limit resets in ~30s.' })]]), (err) => {
    assert.match(replicate.explain(err), /credit runs low/);
    return true;
  });
  assert.equal(replicate.explain(new Error('something else')), null);
});

test('recognizes a Replicate token by its documented shape', () => {
  const { looksLike } = replicate.credential;
  assert.equal(looksLike(`r8_${'x'.repeat(37)}`), true);
  assert.equal(looksLike(`r8_${'x'.repeat(36)}`), false);
  assert.equal(looksLike(`re_${'x'.repeat(37)}`), false);
});
