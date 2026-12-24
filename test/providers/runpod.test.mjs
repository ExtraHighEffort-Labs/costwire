import assert from 'node:assert/strict';
import test from 'node:test';
import runpod from '../../src/providers/runpod.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'GET https://api.runpod.io/v2';
const next = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const bucket = (day, amounts) => ({ startTime: `${day}T00:00:00Z`, endTime: `${next(day)}T00:00:00Z`, ...amounts });
const report = (records) => ({ records, metadata: { recordCount: records.length } });
const page = (list, items, nextCursor = null) => ({ [list]: items, pagination: { nextCursor, hasNextPage: Boolean(nextCursor) } });
const problem = (status, detail) => reply(status, { title: 'Error', status, detail });
const noScope = problem(403, 'missing scope');

const pod = (day, podId, gpuAmount, cpuAmount, diskAmount, totalAmount) => bucket(day, { podId, gpuAmount, cpuAmount, diskAmount, totalAmount, timeBilledMs: 43200000, diskSpaceBilledGb: 50 });

const routes = (more = {}) => Object.entries({
  '/account': { id: 'user_1', email: 'dev@example.com' },
  '/account/limits': { spendRate: { limit: 80, current: 12.4 }, serverlessWorkers: { limit: 10 } },
  '/billing/balance': { balanceAmount: 42.18, billingMode: 'PREPAID' },
  '/billing': report([]),
  '/billing/pods': report([]),
  '/billing/serverless': report([]),
  '/billing/network-volumes': report([]),
  '/billing/clusters': report([]),
  '/billing/endpoints': report([]),
  '/pods': page('pods', [{ id: 'pod_1', name: 'harbor-trainer', status: 'RUNNING', cost: 0.69, env: { SOME_KEY: 'not kept' } }, { id: 'pod_2', name: 'papercrane-lab', status: 'EXITED', cost: 1.99 }]),
  '/serverless': page('endpoints', [{ id: 'sls_1', name: 'harbor-inference' }]),
  '/network-volumes': page('networkVolumes', [{ id: 'vol_1', name: 'harbor-data', size: 100, type: 'STANDARD' }]),
  '/clusters': page('clusters', [{ id: 'clu_1', name: 'papercrane-cluster' }]),
  ...more,
}).map(([path, answer]) => [`${API}${path}`, answer]);
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount]);

test('reads cost per day, resource and part to the last digit', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([pod('2026-12-20', 'pod_1', 11.1, 0, 1.24, 12.34), pod('2026-12-21', 'pod_1', 0, 0, 0, 0), pod('2026-12-22', 'pod_1', 0.000123456, 0, 0, 0.000123456)]),
    '/billing/serverless': report([bucket('2026-12-20', { serverlessId: 'sls_1', gpuAmount: 8.5, cpuAmount: 0.05, diskAmount: 0.4, feeAmount: 0, totalAmount: 8.95 })]),
    '/billing/network-volumes': report([bucket('2026-12-20', { networkVolumeId: 'vol_1', standardAmount: 0.23, highPerformanceAmount: 5.79, totalAmount: 6.02 })]),
    '/billing/clusters': report([bucket('2026-12-21', { clusterId: 'clu_1', gpuAmount: 95, diskAmount: 3, networkingAmount: 1, totalAmount: 99 })]),
    '/billing/endpoints': report([bucket('2026-12-20', { totalAmount: 3.21 }), bucket('2026-12-21', { totalAmount: 0 })]),
    '/billing': report([bucket('2026-12-20', { totalAmount: 30.52 }), bucket('2026-12-21', { totalAmount: 99 }), bucket('2026-12-22', { totalAmount: 0.000123456 })]),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'pod_1', 'Pod GPU', '11.1'],
    ['2026-12-20', 'pod_1', 'Pod disk', '1.24'],
    ['2026-12-22', 'pod_1', 'Pod GPU', '0.000123456'],
    ['2026-12-20', 'sls_1', 'Serverless GPU', '8.5'],
    ['2026-12-20', 'sls_1', 'Serverless CPU', '0.05'],
    ['2026-12-20', 'sls_1', 'Serverless disk', '0.4'],
    ['2026-12-20', 'vol_1', 'Network volume', '0.23'],
    ['2026-12-20', 'vol_1', 'High-performance network volume', '5.79'],
    ['2026-12-21', 'clu_1', 'Cluster GPU', '95'],
    ['2026-12-21', 'clu_1', 'Cluster disk', '3'],
    ['2026-12-21', 'clu_1', 'Cluster networking', '1'],
    ['2026-12-20', '', 'Public endpoints', '3.21'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.kind === 'usage' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['pod', 'pod_1', 'harbor-trainer'], ['endpoint', 'sls_1', 'harbor-inference'], ['volume', 'vol_1', 'harbor-data'], ['cluster', 'clu_1', 'papercrane-cluster']]);
  assert.deepEqual(r.identity, { id: 'user_1', label: 'dev@example.com' });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual(r.readings.map((x) => [x.label, x.unit, x.amount]), [['Balance', 'USD', '42.18']]);
  assert.deepEqual([r.gaps, r.rejected, r.spendFromBalance], [[], [], false]);
});

test('asks for the documented reports, a quarter at a time in UTC', async () => {
  const r = await syncWith(runpod, routes(), { range: { from: '2026-08-15', to: '2026-12-22' } });
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
  const asked = r.calls.map((c) => `${c.url.pathname}${c.url.search}`);
  const first = 'startTime=2026-08-15T00%3A00%3A00Z&endTime=2026-10-01T00%3A00%3A00Z&bucketSize=day';
  const second = 'startTime=2026-10-01T00%3A00%3A00Z&endTime=2026-12-23T00%3A00%3A00Z&bucketSize=day';
  // Of what can grow, the day before is asked for as well: its size, not its charges.
  const before = { [first]: first.replace('08-15', '08-14'), [second]: second.replace('10-01', '09-30') };
  assert.deepEqual(asked, [
    '/v2/account',
    ...[second, first].flatMap((q) => ['', '/pods', '/serverless', '/network-volumes', '/clusters', '/endpoints'].map((path) => `/v2/billing${path}?${path === '/network-volumes' ? before[q] : q}`)),
    '/v2/account/limits',
    '/v2/billing/balance',
  ]); // no list is read when there is nothing to name
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-08-15', '2026-12-22']]);
});

test('days that Runpod did not answer for are not read, instead of free', async () => {
  const echo = (records, since) => ({ url }) => {
    const [startTime, endTime] = ['startTime', 'endTime'].map((name) => url.searchParams.get(name));
    const query = { startTime: startTime < since ? since : startTime, endTime, bucketSize: 'day' };
    return { records: records.filter((x) => x.startTime >= query.startTime && x.startTime < endTime), metadata: { query, recordCount: 0 } };
  };
  const range = { from: '2026-08-15', to: '2026-12-22' };
  const costs = [pod('2026-09-20', 'pod_1', 5, 0, 0, 5), pod('2026-09-30', 'pod_1', 2, 0, 0, 2)];
  const since = '2026-09-24T00:00:00Z';
  const r = await syncWith(runpod, routes({ '/billing': echo([], ''), '/billing/pods': echo(costs, since), '/billing/serverless': echo([], since) }), { range });
  assert.deepEqual([lines(r), r.covered.map((c) => [c.from, c.to])], [[['2026-09-30', 'pod_1', 'Pod GPU', '2']], [['2026-09-24', '2026-12-22']]]);
  assert.deepEqual(r.gaps, [{ what: 'costs from 2026-08-15 to 2026-09-23', why: 'Runpod answered for fewer days than CostWire asked for.' }]);
  // Nothing at all of the older quarter.
  const none = await syncWith(runpod, routes({ '/billing/pods': echo(costs, '2026-10-05T00:00:00Z') }), { range });
  assert.deepEqual([none.entries, none.covered.map((c) => [c.from, c.to]), none.gaps[0].what], [[], [['2026-10-05', '2026-12-22']], 'costs from 2026-08-15 to 2026-10-04']);
});

test('trouble with an old quarter, the account, the names or the balance costs nothing that was read', async () => {
  const down = problem(503, 'try again');
  const r = await syncWith(runpod, routes({
    '/billing/pods': ({ url }) => (url.searchParams.get('startTime') < '2026-10-01' ? down : report([pod('2026-12-20', 'pod_1', 1, 0, 0, 1)])),
    '/account': down, '/account/limits': down, '/pods': down, '/billing/balance': down,
  }), { range: { from: '2026-10-03', to: '2026-12-22' }, older: { from: '2026-09-10', to: '2026-09-20' } });
  assert.deepEqual([lines(r), r.identity, r.readings, r.quotas], [[['2026-12-20', 'pod_1', 'Pod GPU', '1']], { unread: true }, [], []]);
  assert.deepEqual([r.covered.map((c) => [c.from, c.to]), r.unread], [[['2026-10-03', '2026-12-22']], { from: '2026-09-10', to: '2026-09-20' }]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor ?? false]), [
    ['whose account it is', true], ['costs from 2026-09-10 to 2026-09-20', false], ['spending limit', true], ['names of Pods', true], ['balance', true],
  ]);
});

test('parts that are not the whole total give way to the total', async () => {
  const r = await syncWith(runpod, routes({ '/billing/pods': report([
    pod('2026-12-20', 'pod_1', 1, 0, 0.5, 2), // a part CostWire does not know yet
    pod('2026-12-21', 'pod_1', 1, undefined, 0.5, 1.5),
    pod('2026-12-22', 'pod_1', 0.1, 0, 0.2, 0.30000000000000004), // the same number, as computers write it
  ]) }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'pod_1', 'Pod', '2'],
    ['2026-12-21', 'pod_1', 'Pod', '1.5'],
    ['2026-12-22', 'pod_1', 'Pod GPU', '0.1'],
    ['2026-12-22', 'pod_1', 'Pod disk', '0.2'],
  ]);
});

test('a missing or malformed total is rejected, never read as zero', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([pod('2026-12-19', 'pod_1', 1, 0, 1, undefined), pod('2026-12-20', 'pod_1', 1, 0, 1, 'n/a'), pod('2026-12-21', 'pod_1', 1, 0, 1, 2)]),
    // The account's total for these days holds the unreadable lines too. It must not be added on top.
    '/billing': report([bucket('2026-12-19', { totalAmount: 2 }), bucket('2026-12-20', { totalAmount: 2 }), bucket('2026-12-21', { totalAmount: null })]),
  }));
  assert.deepEqual(lines(r), [['2026-12-21', 'pod_1', 'Pod GPU', '1'], ['2026-12-21', 'pod_1', 'Pod disk', '1']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-19', 'Pod', 'amount is missing'],
    ['2026-12-20', 'Pod', 'amount is not a number'],
    ['2026-12-21', 'Not listed by resource', 'amount is missing'],
  ]);
});

test('what no report lists by resource is still counted, once the day is over', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([pod('2026-12-20', 'pod_1', 1, 0, 0, 1), pod('2026-12-21', 'pod_1', 1, 0, 0, 1), pod('2026-12-22', 'pod_1', 1, 0, 0, 1)]),
    '/billing': report([bucket('2026-12-20', { totalAmount: 3.5 }), bucket('2026-12-21', { totalAmount: 1.009 }), bucket('2026-12-22', { totalAmount: 1.4 })]),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'pod_1', 'Pod GPU', '1'],
    ['2026-12-21', 'pod_1', 'Pod GPU', '1'], // under a cent of difference is rounding
    ['2026-12-22', 'pod_1', 'Pod GPU', '1'], // today still grows between two requests
    ['2026-12-20', '', 'Not listed by resource', '2.5'],
  ]);
  assert.deepEqual([r.entries[3].class, r.entries[3].basis], ['allocated', { rule: 'remainder', total: '3.5' }]);
});

test('running Pods are listed with their hourly rate; a stopped one has none', async () => {
  const r = await syncWith(runpod, routes({ '/billing/pods': report([pod('2026-12-20', 'pod_1', 1, 0, 0, 1)]) }));
  assert.deepEqual(r.resources, [
    { id: 'pod_1', name: 'harbor-trainer', kind: 'Pod', state: 'running', perHour: '0.69', unit: 'USD', source: { kind: 'pod', id: 'pod_1' } },
    { id: 'pod_2', name: 'papercrane-lab', kind: 'Pod', state: 'stopped', perHour: null, unit: 'USD', source: { kind: 'pod', id: 'pod_2' } },
  ]);
  assert.ok(!JSON.stringify(r).includes('not kept')); // environment variables are not passed on
});

test('the machines of a cluster are listed as running, and belong to the cluster', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/clusters': report([bucket('2026-12-21', { clusterId: 'clu_1', gpuAmount: 95, diskAmount: 3, networkingAmount: 1, totalAmount: 99 })]),
    '/billing': report([bucket('2026-12-21', { totalAmount: 99 })]),
    '/pods': page('pods', [{ id: 'pod_7', name: 'papercrane-node-1', status: 'RUNNING', cost: 12, cluster: { id: 'clu_1', role: 'PRIMARY' } }]),
  }));
  assert.deepEqual(r.resources, [{ id: 'pod_7', name: 'papercrane-node-1', kind: 'Pod', state: 'running', perHour: '12', unit: 'USD', source: { kind: 'cluster', id: 'clu_1' } }]);
  assert.deepEqual([r.sources.map((s) => s.kind), r.gaps], [['cluster'], []]);
});

test('resources that add up to more than the account was charged are pointed out', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([pod('2026-12-20', 'pod_1', 10, 0, 0, 10), pod('2026-12-21', 'pod_1', 10, 0, 0, 10), pod('2026-12-22', 'pod_1', 10, 0, 0, 10)]),
    '/billing/clusters': report([bucket('2026-12-20', { clusterId: 'clu_1', gpuAmount: 10, diskAmount: 0, networkingAmount: 0, totalAmount: 10 })]),
    '/billing': report([bucket('2026-12-20', { totalAmount: 10 }), bucket('2026-12-21', { totalAmount: 10 }), bucket('2026-12-22', { totalAmount: 9 })]), // today still moves
  }));
  assert.deepEqual(r.gaps.map((g) => g.what), ['the total of 2026-12-20']);
});

test('a list that is refused for another reason than the key says so', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([pod('2026-12-20', 'pod_1', 1, 0, 0, 1)]),
    '/pods': problem(413, 'Response too large for one request. Request fewer items and retry.'),
  }));
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['names of Pods', true]]);
  assert.match(r.gaps[0].why, /^They are shown by id\. .*too large/);
});

test('all pages of names are read', async () => {
  const pages = { first: page('pods', [{ id: 'pod_9', name: 'papercrane-new', status: 'RUNNING', cost: 1 }], 'c2'), c2: page('pods', [{ id: 'pod_1', name: 'harbor-trainer', status: 'EXITED', cost: 1 }]) };
  const r = await syncWith(runpod, routes({ '/billing/pods': report([pod('2026-12-20', 'pod_1', 1, 0, 0, 1)]), '/pods': ({ url }) => pages[url.searchParams.get('cursor') ?? 'first'] }));
  assert.deepEqual(r.sources.map((s) => s.name), ['harbor-trainer']); // pod_9 cost nothing, so it is not a source
  assert.deepEqual(r.calls.filter((c) => c.url.pathname === '/v2/pods').map((c) => c.url.search), ['?includeClusterPods=true&limit=100', '?includeClusterPods=true&limit=100&cursor=c2']);
});

test('says when there are more Pods than it reads the names of', async () => {
  const endless = ({ url }) => {
    const n = Number(url.searchParams.get('cursor') ?? 0);
    return page('pods', Array.from({ length: 100 }, (_, i) => ({ id: `pod_${n * 100 + i}`, name: `worker ${n * 100 + i}`, status: 'EXITED', cost: 1 })), String(n + 1));
  };
  const named = async (id) => {
    const r = await syncWith(runpod, routes({ '/billing/pods': report([pod('2026-12-20', id, 1, 0, 0, 1)]), '/pods': endless }));
    return [r.sources.map((s) => s.name), r.gaps];
  };
  assert.deepEqual(await named('pod_5099'), [['pod_5099'], [{ what: 'names of Pods', why: 'You have more than the 5,000 that CostWire reads. The others are shown by id.', minor: true }]]);
  assert.deepEqual(await named('pod_77'), [['worker 77'], []]); // the one with a cost has its name
});

test('a key that may only read billing still gets the costs, by id', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([pod('2026-12-20', 'pod_1', 1.5, 0, 0, 1.5)]),
    '/billing/network-volumes': report([bucket('2026-12-20', { networkVolumeId: 'vol_1', standardAmount: 0.25, highPerformanceAmount: 0, totalAmount: 0.25 })]),
    '/account': noScope,
    '/pods': noScope,
    '/network-volumes': noScope,
  }));
  assert.deepEqual(lines(r), [['2026-12-20', 'pod_1', 'Pod GPU', '1.5'], ['2026-12-20', 'vol_1', 'Network volume', '0.25']]);
  assert.deepEqual([r.identity, r.sources.map((s) => s.name), r.resources], [null, ['pod_1', 'vol_1'], []]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['account id and spending limit', true], ['names of Pods, network volumes', true]]); // no cost is missing
  assert.match(r.gaps[1].why, /pods:read, volumes:read/);
  assert.ok(!r.calls.some((c) => c.url.pathname.endsWith('/limits'))); // the same scope: it would be refused too
});

test('spending per hour is shown next to its limit, for accounts that have one', async () => {
  const limits = async (answer) => {
    const r = await syncWith(runpod, routes({ '/account/limits': answer }));
    return [r.quotas, r.gaps];
  };
  const spendRate = { id: 'spend_rate', label: 'Spend rate', used: 12.4, limit: 80, unit: 'USD', period: 'hour', resetsAt: null, spend: true, covers: 'spending per hour' };
  assert.deepEqual(await limits({ spendRate: { limit: 80, current: 12.4 }, serverlessWorkers: { limit: 10 } }), [[spendRate], []]);
  assert.deepEqual(await limits({ spendRate: { limit: null, current: 12.4 }, serverlessWorkers: { limit: null } }), [[], []]); // paid by invoice
  assert.deepEqual(await limits(problem(403, 'not available for organizations')), [[], []]);
});

test('an account that pays by invoice, or has no billing account, shows no balance', async () => {
  const readings = async (answer) => {
    const r = await syncWith(runpod, routes({ '/billing/balance': answer }));
    return [r.readings.map((x) => x.amount), r.rejected.map((x) => x.why), r.gaps];
  };
  assert.deepEqual(await readings({ balanceAmount: 0, billingMode: 'POSTPAID' }), [[], [], []]);
  assert.deepEqual(await readings(problem(404, 'no billing account')), [[], [], []]);
  assert.deepEqual(await readings({ balanceAmount: -0.42, billingMode: 'PREPAID' }), [['-0.42'], [], []]);
  assert.deepEqual(await readings({ billingMode: 'PREPAID' }), [[], ['amount is missing'], []]);
});

test('an account without costs is read in full and costs nothing', async () => {
  const r = await syncWith(runpod, routes());
  assert.deepEqual([r.entries, r.sources, r.gaps, r.covered[0].state], [[], [], [], 'complete']);
});

test('an old quarter that is refused is left out, not counted as free', async () => {
  const old = ({ url }) => (url.searchParams.get('startTime') < '2026-10-01' ? problem(400, 'startTime is too far back') : report([]));
  const r = await syncWith(runpod, routes({ '/billing': old }), { range: { from: '2026-08-15', to: '2026-12-22' } });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-10-01', '2026-12-22']]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs from 2026-08-15 to 2026-09-30']);
});

test('an answer that is not a report is an error, not a day without spend', async () => {
  await assert.rejects(syncWith(runpod, routes({ '/billing/pods': { records: null } })), /not a billing report/);
});

test('a refused key fails with the reason', async () => {
  const said = async (answer) => {
    const err = await syncWith(runpod, routes({ '/billing/serverless': answer })).then(() => assert.fail('It should have been refused'), (e) => e);
    return [err.kind, runpod.explain(err)];
  };
  const [auth, wrong] = await said(problem(401, 'invalid token'));
  assert.equal(auth, 'auth');
  assert.match(wrong, /did not accept this key/);
  const [permission, narrow] = await said(noScope);
  assert.equal(permission, 'permission');
  assert.match(narrow, /billing:read/);
});

test('a check proves billing can be read and says when the account stays unknown', async () => {
  const today = { range: { from: '2026-12-22', to: '2026-12-22' } };
  assert.deepEqual(await checkWith(runpod, routes(), today), { identity: { id: 'user_1', label: 'dev@example.com' }, warnings: [] });
  const narrow = await checkWith(runpod, routes({ '/account': noScope }), today);
  assert.deepEqual([narrow.identity, narrow.warnings.length], [null, 1]);
  await assert.rejects(checkWith(runpod, routes({ '/billing': noScope }), today), (err) => err.kind === 'permission');
});

const used = (r) => r.entries.map((e) => [e.day, e.item, e.amount, e.quantity, e.measure]);

test('the GPU or CPU of a Pod comes with the hours that were billed, and nothing else does', async () => {
  const r = await syncWith(runpod, routes({
    '/billing/pods': report([
      pod('2026-12-20', 'pod_1', 11.1, 0, 1.24, 12.34),
      pod('2026-12-20', 'pod_2', 0, 0.6, 0, 0.6),
      pod('2026-12-21', 'pod_1', 8.5, 0.05, 0, 8.55), // one time for both
    ]),
    // The workers can have had different GPUs, and the record does not say so.
    '/billing/serverless': report([bucket('2026-12-19', { serverlessId: 'sls_1', gpuAmount: 8.5, cpuAmount: 0, diskAmount: 0.4, feeAmount: 0, totalAmount: 8.9, timeBilledMs: 5400000, diskSpaceBilledGb: 20 })]),
    '/billing/clusters': report([bucket('2026-12-21', { clusterId: 'clu_1', gpuAmount: 95, diskAmount: 3, networkingAmount: 1, totalAmount: 99 })]),
    '/billing/endpoints': report([bucket('2026-12-20', { totalAmount: 3.21 })]),
  }));
  assert.deepEqual(used(r), [
    ['2026-12-20', 'Pod GPU', '11.1', '12', 'hours'],
    ['2026-12-20', 'Pod disk', '1.24', null, null],
    ['2026-12-20', 'Pod CPU', '0.6', '12', 'hours'],
    ['2026-12-21', 'Pod GPU', '8.5', null, null],
    ['2026-12-21', 'Pod CPU', '0.05', null, null],
    ['2026-12-19', 'Serverless GPU', '8.5', null, null],
    ['2026-12-19', 'Serverless disk', '0.4', null, null],
    ['2026-12-21', 'Cluster GPU', '95', null, null],
    ['2026-12-21', 'Cluster disk', '3', null, null],
    ['2026-12-21', 'Cluster networking', '1', null, null],
    ['2026-12-20', 'Public endpoints', '3.21', null, null],
  ]);
});

test('a time that is missing or unreadable costs no amount, and a total of several parts has none', async () => {
  const records = [undefined, null, 'half a day', -3600000, 0].map((timeBilledMs, i) => ({ ...pod(`2026-12-1${i}`, 'pod_1', 2, 0, 0, 2), timeBilledMs }));
  const r = await syncWith(runpod, routes({ '/billing/pods': report([...records, pod('2026-12-15', 'pod_1', 2, 0, 1, 3.5)]) }));
  assert.deepEqual(used(r), [
    ...[0, 1, 2, 3, 4].map((i) => [`2026-12-1${i}`, 'Pod GPU', '2', null, null]),
    ['2026-12-15', 'Pod', '3.5', null, null],
  ]);
  assert.deepEqual(r.rejected, []);
});

test('a volume has GB hours on days that began with the size they ended with', async () => {
  const volume = (day, size, hours, amount, more = {}) => bucket(day, { networkVolumeId: 'vol_1', standardAmount: amount, highPerformanceAmount: 0, totalAmount: amount, timeBilledMs: hours * 3600000, diskSpaceBilledGb: size, ...more });
  const r = await syncWith(runpod, routes({ '/billing/network-volumes': report([
    volume('2026-12-14', 100, 10, 0.1), // the first day: the size it began with is not known
    volume('2026-12-15', 100, 24, 0.24),
    volume('2026-12-16', 150, 24, 0.3), // made larger at some hour
    volume('2026-12-17', 150, 24, 0.36),
    volume('2026-12-18', 150, 24, 0.36, { standardAmount: 0.06, highPerformanceAmount: 0.3 }),
    volume('2026-12-19', 150, 1.5, 0.02), // Runpod bills volumes by the whole hour
    volume('2026-12-21', 150, 24, 0.36), // nothing is known of the day before
    volume('2026-12-22', 150, 15, 0.23, { networkVolumeId: 'vol_2' }),
  ]) }));
  assert.deepEqual(used(r), [
    ['2026-12-14', 'Network volume', '0.1', null, null],
    ['2026-12-15', 'Network volume', '0.24', '2400', 'GB hours'],
    ['2026-12-16', 'Network volume', '0.3', null, null],
    ['2026-12-17', 'Network volume', '0.36', '3600', 'GB hours'],
    ['2026-12-18', 'Network volume', '0.06', null, null],
    ['2026-12-18', 'High-performance network volume', '0.3', null, null],
    ['2026-12-19', 'Network volume', '0.02', null, null],
    ['2026-12-21', 'Network volume', '0.36', null, null],
    ['2026-12-22', 'Network volume', '0.23', null, null],
  ]);
});

test('a volume keeps its GB hours when a later sync begins on that day', async () => {
  const all = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map((d) => bucket(d, { networkVolumeId: 'vol_1', standardAmount: 0.24, highPerformanceAmount: 0, totalAmount: 0.24, timeBilledMs: 86400000, diskSpaceBilledGb: 100 }));
  const answer = ({ url }) => report(all.filter((b) => JSON.stringify(b).includes('2026-12-') && ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].some((d) => JSON.stringify(b).includes(d) && d >= url.searchParams.get('startTime').slice(0, 10))));
  for (const from of ['2026-12-11', '2026-12-12']) {
    const r = await syncWith(runpod, routes({ '/billing/network-volumes': answer }), { range: { from, to: '2026-12-22' } });
    assert.deepEqual(used(r)[0], [from, 'Network volume', '0.24', '2400', 'GB hours']);
  }
});

test('the size on the day before the first one counts when Runpod sends it', async () => {
  const day = (d) => bucket(d, { networkVolumeId: 'vol_1', standardAmount: 0, highPerformanceAmount: 0.5, totalAmount: 0.5, timeBilledMs: 86400000, diskSpaceBilledGb: 200 });
  const r = await syncWith(runpod, routes({ '/billing/network-volumes': report([day('2026-11-30'), day('2026-12-01')]) }));
  assert.deepEqual(used(r), [['2026-12-01', 'High-performance network volume', '0.5', '4800', 'GB hours']]);
});
