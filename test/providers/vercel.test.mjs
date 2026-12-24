import assert from 'node:assert/strict';
import test from 'node:test';
import vercel from '../../src/providers/vercel.mjs';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { spend } from '../../src/app/spend.mjs';
import { testApp } from '../helpers/app.mjs';
import { plainly } from '../helpers/scenes.mjs';
import { broken, checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const API = 'https://api.vercel.com';
const HARBOR = { ProjectId: 'prj_1', ProjectName: 'harbor' };
const PAPERCRANE = { ProjectId: 'prj_2', ProjectName: 'papercrane' };
// In December a billing day starts at 08:00 UTC, in summer at 07:00.
const charge = (day, ServiceName, cost, over = {}) => ({
  BilledCost: cost, EffectiveCost: cost, BillingCurrency: 'USD', ChargeCategory: 'Usage', ServiceName,
  ChargePeriodStart: `${day}T08:00:00.000Z`, SubAccountId: 'team_1', SubAccountName: 'Acme',
  Tags: HARBOR, x_CostAttribution: null, ...over,
});
const jsonl = (rows) => reply(200, null, { text: rows.map((row) => `${JSON.stringify(row)}\n`).join('') });
const refused = (status, more) => reply(status, { error: { code: 'forbidden', message: 'Not authorized', ...more } });
const teams = (...list) => ({ teams: list, pagination: { count: list.length, next: null, prev: null } });
const ACME = { id: 'team_1', slug: 'acme', name: 'Acme' };
const EXAMPLE = { id: 'team_2', slug: 'example', name: 'Example' };

const routes = (over = {}) => Object.entries({
  'GET /v1/billing/charges': jsonl([]),
  'GET /ai-gateway/budgets/list': { budgets: [] },
  'GET /v2/teams': teams(ACME),
  ...over,
}).map(([line, answer]) => [line.replace(' ', ` ${API}`), answer]);

const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);
const asked = (r, path) => r.calls.filter((c) => c.url.pathname === path);
const windows = (r) => asked(r, '/v1/billing/charges').map((c) => [c.url.searchParams.get('from'), c.url.searchParams.get('to')]);

test('reads every project, product and day to the last digit', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([
      charge('2026-12-20', 'Edge Requests', 1.25, { RegionId: 'iad1' }),
      charge('2026-12-20', 'Edge Requests', 0.000184, { RegionId: 'fra1' }),
      charge('2026-12-20', 'Fluid Active CPU', 3.1, { Tags: PAPERCRANE }),
      charge('2026-12-20', 'Web Analytics Events', 0),
      charge('2026-12-21', 'Seats', 40, { ChargeCategory: 'Purchase', Tags: {} }),
      charge('2026-12-21', 'Sales tax', 3.55, { ChargeCategory: 'Tax', Tags: {} }),
    ]),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'prj_1', 'Edge Requests', 'usage', '1.250184'],
    ['2026-12-20', 'prj_2', 'Fluid Active CPU', 'usage', '3.1'],
    ['2026-12-21', '', 'Seats', 'fee', '40'],
    ['2026-12-21', '', 'Sales tax', 'tax', '3.55'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources, [
    { kind: 'project', ref: 'prj_1', name: 'harbor', environment: null },
    { kind: 'project', ref: 'prj_2', name: 'papercrane', environment: null },
  ]);
  assert.deepEqual(r.identity, { id: 'team_1', label: 'Acme' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected, r.readings], [[], [], []]);
});

test('what credits paid is a line of its own, and the lines add up to what is billed', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([
      charge('2026-12-19', 'Edge Requests', 12.5, { BilledCost: 2.5 }), // the example in the documentation
      charge('2026-12-20', 'Function Invocations', 0.6, { BilledCost: 0 }),
      charge('2026-12-21', 'Monthly credit', -20, { ChargeCategory: 'Credit', Tags: {} }),
      charge('2026-12-21', 'Correction', -1.75, { ChargeCategory: 'Adjustment' }),
      charge('2026-12-22', 'Commitment', 0, { BilledCost: 500, ChargeCategory: 'Purchase', Tags: {} }), // paid ahead, used later
    ]),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-19', 'prj_1', 'Edge Requests', 'usage', '12.5'],
    ['2026-12-19', 'prj_1', 'Edge Requests', 'credit', '-10'],
    ['2026-12-20', 'prj_1', 'Function Invocations', 'usage', '0.6'],
    ['2026-12-20', 'prj_1', 'Function Invocations', 'credit', '-0.6'],
    ['2026-12-21', '', 'Monthly credit', 'credit', '-20'],
    ['2026-12-21', 'prj_1', 'Correction', 'adjustment', '-1.75'],
    ['2026-12-22', '', 'Commitment', 'purchase', '500'],
  ]);
});

test('asks for whole days in Los Angeles until now, with the token in the header', async () => {
  const r = await syncWith(vercel, routes());
  const [first] = asked(r, '/v1/billing/charges');
  assert.deepEqual(Object.fromEntries(first.url.searchParams), { from: '2026-12-01T08:00:00.000Z', to: '2026-12-22T15:00:00.000Z' });
  assert.equal(first.headers.accept, 'application/jsonl');
  assert.deepEqual(Object.fromEntries(asked(r, '/ai-gateway/budgets/list')[0].url.searchParams), { includeDefaultCovered: 'false' });
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer test-token-not-a-real-credential'));

  // At 10 in the evening there, the next day has begun in UTC only.
  const evening = { now: new Date('2026-12-22T06:00:00Z') };
  assert.deepEqual(windows(await syncWith(vercel, routes(), { ...evening, range: { from: '2026-12-20', to: '2026-12-22' } })), [['2026-12-20T08:00:00.000Z', '2026-12-22T06:00:00.000Z']]);
  assert.deepEqual(windows(await syncWith(vercel, routes(), { ...evening, range: { from: '2026-12-22', to: '2026-12-22' } })), []);
});

test('days keep their date when the clocks change', async () => {
  // Summer time in Los Angeles ran from March 8 to November 1, 2026.
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([
      charge('', 'Edge Requests', 1, { ChargePeriodStart: '2026-10-31T07:00:00.000Z' }),
      charge('', 'Edge Requests', 2, { ChargePeriodStart: '2026-11-01T07:00:00.000Z' }),
      charge('', 'Edge Requests', 3, { ChargePeriodStart: '2026-11-02T08:00:00.000Z' }),
    ]),
  }), { range: { from: '2026-10-31', to: '2026-11-02' } });
  assert.deepEqual(windows(r), [['2026-10-31T07:00:00.000Z', '2026-11-03T08:00:00.000Z']]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-10-31', '1'], ['2026-11-01', '2'], ['2026-11-02', '3']]);

  const spring = await syncWith(vercel, routes(), { range: { from: '2026-03-08', to: '2026-03-08' } });
  assert.deepEqual(windows(spring), [['2026-03-08T08:00:00.000Z', '2026-03-09T07:00:00.000Z']]);
});

test('a long range is read in months, the newest first, and the newest name of a project is kept', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': ({ url }) => jsonl({
      '2026-11-22T08:00:00.000Z': [charge('2026-11-25', 'Edge Requests', 4, { Tags: { ...HARBOR, ProjectName: 'harbor-beta' } }), charge('2026-12-21', 'Edge Requests', 5)],
      '2026-10-22T07:00:00.000Z': [charge('2026-11-21', 'Edge Requests', 6, { Tags: { ...HARBOR, ProjectName: 'harbor-alpha' } })],
      '2026-10-10T07:00:00.000Z': [charge('2026-10-10', 'Edge Requests', 7, { ChargePeriodStart: '2026-10-10T07:00:00.000Z' })],
    }[url.searchParams.get('from')]),
  }), { range: { from: '2026-10-10', to: '2026-12-22' } });
  assert.deepEqual(windows(r), [
    ['2026-11-22T08:00:00.000Z', '2026-12-22T15:00:00.000Z'],
    ['2026-10-22T07:00:00.000Z', '2026-11-22T08:00:00.000Z'],
    ['2026-10-10T07:00:00.000Z', '2026-10-22T07:00:00.000Z'],
  ]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-10-10', '7'], ['2026-11-21', '6'], ['2026-11-25', '4'], ['2026-12-21', '5']]);
  assert.deepEqual(r.sources.map((s) => s.name), ['harbor']);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-10-10', '2026-12-22']]);
});

test('a range with too many charges for one answer is read in halves', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': ({ url }) => {
      const [from, to] = ['from', 'to'].map((name) => url.searchParams.get(name).slice(0, 10));
      if (Date.parse(to) - Date.parse(from) > 2 * 86_400_000) return reply(200, null, { text: '', headers: { 'content-length': '99999999999' } });
      return jsonl([charge(from, 'Edge Requests', 1)]);
    },
  }), { range: { from: '2026-12-19', to: '2026-12-22' } });
  assert.deepEqual(windows(r).map(([from]) => from.slice(0, 10)), ['2026-12-19', '2026-12-21', '2026-12-19']);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-19', '1'], ['2026-12-21', '1']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-12-19', '2026-12-22']]);
});

test('a range that takes too long is asked for once, and then in fewer days', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': ({ url }) => {
      const [from, to] = ['from', 'to'].map((name) => Date.parse(url.searchParams.get(name)));
      if (to - from > 16 * 86_400_000) return broken({ name: 'TimeoutError' });
      return jsonl([charge(url.searchParams.get('from').slice(0, 10), 'Edge Requests', 1)]);
    },
  }), { range: { from: '2026-11-22', to: '2026-12-22' } });
  assert.deepEqual(windows(r).map(([from]) => from.slice(0, 10)), ['2026-11-22', '2026-12-07', '2026-11-22']);
  assert.deepEqual([r.entries.length, r.covered.map((c) => [c.from, c.to]), r.unread, r.gaps], [2, [['2026-11-22', '2026-12-22']], null, []]);
});

test('older months that are refused or fail leave the newer ones standing, and are named', async () => {
  const rest = { from: '2026-09-01', to: '2026-11-21' };
  const wait = { headers: { 'retry-after': '120' } };
  for (const [answer, why, unread, requests] of [
    [reply(404, { error: { code: 'not_found', message: 'Not found' } }), /no billing data for this team on these days/, null, 4],
    [reply(500, { error: { code: 'internal_server_error', message: 'An internal error occurred' } }), /HTTP 500.* tries again on the next sync/, rest, 1 + 3 * 4],
    [reply(429, { error: { code: 'rate_limited', message: 'Too many requests' } }, wait), /HTTP 429/, rest, 2],
    [reply(503, { error: { code: 'billing_data_rate_limited', message: 'Billing data is temporarily unavailable' } }, wait), /HTTP 503/, rest, 2],
  ]) {
    const r = await syncWith(vercel, routes({
      'GET /v1/billing/charges': ({ url }) => (url.searchParams.get('from').startsWith('2026-11-22') ? jsonl([charge('2026-12-21', 'Edge Requests', 5)]) : answer),
    }), { range: { from: '2026-09-01', to: '2026-12-22' } });
    assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-22', '2026-12-22']]);
    assert.deepEqual(r.entries.map((e) => e.amount), ['5']);
    assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['charges from 2026-09-01 to 2026-11-21', undefined]]);
    assert.match(r.gaps[0].why, why);
    assert.deepEqual([r.unread, windows(r).length], [unread, requests]);
  }
});

test('a team with a great many charges gets the months there was time for', async (t) => {
  let clock = 0;
  t.mock.method(Date, 'now', () => clock);
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': () => {
      clock += 60_000;
      return jsonl([]);
    },
  }), { range: { from: '2026-01-01', to: '2026-12-22' }, now: new Date('2026-12-22T15:00:00Z') });
  assert.equal(windows(r).length, 2);
  assert.deepEqual(r.covered.map((c) => c.from), ['2026-10-22']);
  assert.deepEqual(r.gaps.map((g) => g.what), ['charges from 2026-01-01 to 2026-10-21']);
  assert.deepEqual(r.unread, { from: '2026-01-01', to: '2026-10-21' });

  // The next sync reads the last weeks again, and then goes on where this one stopped.
  const next = await syncWith(vercel, routes({
    'GET /v1/billing/charges': () => {
      clock += 40_000;
      return jsonl([]);
    },
  }), { range: { from: '2026-12-01', to: '2026-12-22' }, older: r.unread });
  assert.deepEqual(windows(next).map(([from]) => from.slice(0, 10)), ['2026-12-01', '2026-09-21', '2026-08-21']);
  assert.deepEqual(next.covered.map((c) => [c.from, c.to]), [['2026-08-21', '2026-10-21'], ['2026-12-01', '2026-12-22']]);
  assert.deepEqual([next.unread, next.gaps.map((g) => g.what)], [{ from: '2026-01-01', to: '2026-08-20' }, ['charges from 2026-01-01 to 2026-08-20']]);

  // Once everything is read, or Vercel has nothing from before, there is no rest.
  const last = await syncWith(vercel, routes(), { range: { from: '2026-12-01', to: '2026-12-22' }, older: { from: '2026-08-01', to: '2026-08-20' } });
  assert.deepEqual([last.covered.map((c) => [c.from, c.to]), last.unread, last.gaps], [[['2026-08-01', '2026-08-20'], ['2026-12-01', '2026-12-22']], null, []]);
  const none = await syncWith(vercel, routes({ 'GET /v1/billing/charges': ({ url }) => (url.searchParams.get('from') < '2026-09' ? refused(404) : jsonl([])) }), { range: { from: '2026-12-01', to: '2026-12-22' }, older: { from: '2026-08-01', to: '2026-08-20' } });
  assert.deepEqual([none.covered.map((c) => c.from), none.unread, none.gaps.length], [['2026-12-01'], null, 1]);
  // A sync that has no time for the last weeks keeps the older rest in mind.
  const slow = await syncWith(vercel, routes({
    'GET /v1/billing/charges': () => {
      clock += 200_000;
      return jsonl([]);
    },
  }), { range: { from: '2026-10-01', to: '2026-12-22' }, older: { from: '2026-08-01', to: '2026-08-20' } });
  assert.deepEqual([slow.covered.map((c) => c.from), slow.unread], [['2026-11-22'], { from: '2026-08-01', to: '2026-11-21' }]);
});

test('an amount that is missing or malformed is rejected, never read as zero', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([
      charge('2026-12-18', 'Edge Requests', undefined),
      charge('2026-12-19', 'Edge Requests', 1, { BilledCost: null }),
      charge('2026-12-20', 'Edge Requests', 'n/a'),
      charge('2026-12-21', 'Edge Requests', 2, { BillingCurrency: undefined }),
      charge('2026-12-22', 'Edge Requests', 0.5),
    ]),
  }));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-22', '0.5']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [
    ['2026-12-18', 'amount is missing'],
    ['2026-12-19', 'amount is missing'],
    ['2026-12-20', 'amount is not a number'],
    ['2026-12-21', 'has no readable currency'],
  ]);
});

test('an answer that breaks off or is something else fails the sync', async () => {
  for (const text of [`${JSON.stringify(charge('2026-12-21', 'Edge Requests', 5))}\n{"BilledCost":1,"Charge`, '{"message":"ok"}\n', '<html></html>']) {
    await assert.rejects(syncWith(vercel, routes({ 'GET /v1/billing/charges': reply(200, null, { text }) })), /not a list of charges/);
  }
});

test('the share of an organization bill is marked as divided', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([charge('2026-12-21', 'Fast Data Transfer', 8.25, { Tags: {}, x_CostAttribution: 'calibrated_estimate' })]),
  }));
  assert.deepEqual(r.entries.map((e) => [e.source.ref, e.amount, e.class]), [['', '8.25', 'allocated']]);
});

test('a team without charges is an empty account, still under its own id', async () => {
  const r = await syncWith(vercel, routes());
  assert.deepEqual([r.entries, r.sources, r.quotas, r.gaps, r.rejected], [[], [], [], [], []]);
  assert.deepEqual(r.identity, { id: 'team_1', label: 'Acme' });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-12-01', '2026-12-22']]);
  // A token for one team may not list them. Its answer is about that team.
  const blind = await syncWith(vercel, routes({ 'GET /v2/teams': refused(403) }));
  assert.deepEqual([blind.identity, blind.covered.length, blind.gaps], [null, 1, []]);
});

test('days without charges only count when it is certain whose they are', async () => {
  const several = await syncWith(vercel, routes({ 'GET /v2/teams': teams(ACME, EXAMPLE) }));
  assert.deepEqual([several.identity, several.covered], [null, []]);
  assert.deepEqual(several.gaps, [{ what: 'charges', why: 'Vercel sent none, and CostWire cannot tell for which team. Enter your team under Team.' }]);
  // The team is asked for by name, so the answer is about that one, listed or not.
  for (const [team, identity] of [['example', { id: 'team_2', label: 'Example' }], ['unlisted', null]]) {
    const chosen = await syncWith(vercel, routes({ 'GET /v2/teams': teams(ACME, EXAMPLE) }), { options: { team } });
    assert.deepEqual([chosen.identity, chosen.covered.length, chosen.gaps], [identity, 1, []]);
  }
  // Vercel lists teams a token does not open with a name and little more.
  const limited = await syncWith(vercel, routes({ 'GET /v2/teams': teams({ ...EXAMPLE, limited: true, limitedBy: ['scope'] }, { ...ACME, limited: false }) }));
  assert.deepEqual([limited.identity, limited.covered.length, limited.gaps], [{ id: 'team_1', label: 'Acme' }, 1, []]);
  // A team on Hobby has nothing to read, whatever it paid before.
  const hobby = await syncWith(vercel, routes({ 'GET /v2/teams': teams({ ...ACME, billing: { plan: 'hobby' } }) }));
  assert.deepEqual([hobby.identity, hobby.covered, hobby.gaps.map((g) => g.why)], [{ id: 'team_1', label: 'Acme' }, [], ['Vercel has no usage charges to read for a team on Hobby.']]);
  // Without the list nothing is known at all, and nothing is lost by trying again.
  await assert.rejects(syncWith(vercel, routes({ 'GET /v2/teams': refused(500) })), { kind: 'unavailable' });
});

test('saved charges stay when the token turns to another team that has none', async () => {
  const charges = Array.from({ length: 22 }, (_, i) => charge(`2026-12-${String(i + 1).padStart(2, '0')}`, 'Edge Requests', 1));
  let now = { 'GET /v1/billing/charges': jsonl(charges) };
  const app = testApp({ now: '2026-12-22T15:00:00Z', transport: (...call) => transport(routes({ 'GET /v2/teams': teams(ACME, EXAMPLE), ...now }))(...call) });
  await connect(app, { provider: 'vercel', values: { token: 'test-token-not-a-real-credential' }, name: 'Vercel' });
  const total = () => app.store.get('SELECT SUM(amount) / 1000000000 AS dollars FROM entries').dollars;
  assert.equal((await runSync(app)).results[0].outcome, 'ok');
  assert.equal(total(), 22);
  now = {}; // the default team of the token's owner is another one now
  const { results: [after] } = await runSync(app);
  assert.deepEqual([after.outcome, total()], ['partial', 22]);
});

test('a day at Vercel begins at eight in the morning UTC, and what is expected of today knows that', async () => {
  // Made up: $1 an hour, all of December. At noon on the 10th four hours of the 10th are on the bill.
  const hours = [...Array.from({ length: 9 }, (_, i) => [`2026-12-0${i + 1}`, 24]), ['2026-12-10', 4]];
  const app = testApp({
    now: '2026-12-10T12:00:00Z',
    transport: transport(routes({
      'GET /v1/billing/charges': ({ url }) => {
        const [from, to] = ['from', 'to'].map((name) => url.searchParams.get(name));
        return jsonl(hours.map(([day, cost]) => charge(day, 'Fluid Active CPU', cost)).filter((c) => c.ChargePeriodStart >= from && c.ChargePeriodStart < to));
      },
    })),
  });
  await connect(app, { provider: 'vercel', values: { token: 'test-token-not-a-real-credential' } });
  await runSync(app);
  const [{ total, forecast }] = plainly(spend(app, { period: 'month' })).units;
  assert.deepEqual([total.net, forecast.net], ['220', '744'], '31 days of 24 hours');
});

test('budgets on the AI Gateway are limits in dollars', async () => {
  const budget = (quotaEntityId, scopeType, refreshPeriod, currentSpend, limitAmount, more) => ({ quotaEntityId, scopeId: quotaEntityId, scopeType, refreshPeriod, currentSpend, limitAmount, active: true, archived: false, ...more });
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([charge('2026-12-21', 'Edge Requests', 5)]),
    'GET /ai-gateway/budgets/list': {
      budgets: [
        budget('team_1', 'team', 'monthly', 110.42, 500),
        budget('prj_1', 'project', 'weekly', 3, 100),
        budget('api_key_id_1', 'api-key', 'daily', 0.5, 5, { name: 'Papercrane key' }),
        budget('usr_1', 'user', 'none', 12, 40),
        budget('app_1', 'app', 'none', 7, 20),
        budget('prj_2', 'project', 'monthly', 1, 10, { active: false }),
        budget('prj_3', 'project', 'monthly', 1, 10, { archived: true }),
      ],
    },
  }));
  const gateway = { covers: 'the AI Gateway', after: 'stops' };
  assert.deepEqual(r.quotas, [
    { id: 'ai_gateway:team_1', label: 'AI Gateway budget, team', used: 110.42, limit: 500, unit: 'USD', period: 'month', resetsAt: '2027-01-01T00:00:00.000Z', spend: true, ...gateway },
    { id: 'ai_gateway:prj_1', label: 'AI Gateway budget, harbor', used: 3, limit: 100, unit: 'USD', period: 'week', resetsAt: '2026-12-28T00:00:00.000Z', spend: true, ...gateway },
    { id: 'ai_gateway:api_key_id_1', label: 'AI Gateway budget, Papercrane key', used: 0.5, limit: 5, unit: 'USD', period: 'day', resetsAt: '2026-12-23T00:00:00.000Z', spend: true, ...gateway },
    { id: 'ai_gateway:usr_1', label: 'AI Gateway budget, user', used: 12, limit: 40, unit: 'USD', period: 'in total', resetsAt: null, spend: true, ...gateway },
    // An app's budget only counts by default, and the answer does not say when a team has changed that.
    { id: 'ai_gateway:app_1', label: 'AI Gateway budget, app', used: 7, limit: 20, unit: 'USD', period: 'in total', resetsAt: null, spend: true, ...gateway, after: 'notice' },
  ]);
});

test('budgets that may not be read do not cost the charges', async () => {
  const r = await syncWith(vercel, routes({
    'GET /v1/billing/charges': jsonl([charge('2026-12-21', 'Edge Requests', 5)]),
    'GET /ai-gateway/budgets/list': refused(403),
  }));
  assert.deepEqual(r.entries.map((e) => e.amount), ['5']);
  assert.deepEqual(r.gaps, [{ what: 'AI Gateway budgets', why: 'This token may not read them.', minor: true }]);
  for (const status of [500, 503, 504]) {
    const down = await syncWith(vercel, routes({ 'GET /v1/billing/charges': jsonl([charge('2026-12-20', 'Edge Requests', 1.25)]), 'GET /ai-gateway/budgets/list': refused(status) }));
    assert.deepEqual([down.entries.map((e) => e.amount), down.covered.length, down.gaps.map((g) => [g.what, g.minor])], [['1.25'], 1, [['AI Gateway budgets', true]]]);
  }
});

test('a refused token fails with a sentence that helps', async () => {
  for (const [answer, kind, words] of [
    [refused(401), 'auth', /did not accept this token/],
    [refused(403, { invalidToken: true }), 'permission', /did not accept this token/],
    [refused(403), 'permission', /role Billing/],
    [reply(404, { error: { code: 'not_found', message: 'Not found' } }), 'not_found', /Hobby teams have no usage charges/],
  ]) {
    const over = routes({ 'GET /v1/billing/charges': answer });
    await assert.rejects(syncWith(vercel, over), (err) => err.kind === kind && words.test(vercel.explain(err)));
    await assert.rejects(checkWith(vercel, over), { kind });
  }
  assert.equal(vercel.explain({ status: 503 }), null);
});

test('a chosen team is sent with every request, by id or by the name in its address', async () => {
  const all = teams(ACME, EXAMPLE);
  for (const [team, key] of [['team_2', 'teamId'], ['example', 'slug']]) {
    const r = await syncWith(vercel, routes({ 'GET /v2/teams': all }), { options: { team } });
    for (const path of ['/v1/billing/charges', '/ai-gateway/budgets/list']) assert.equal(asked(r, path)[0].url.searchParams.get(key), team);
    assert.deepEqual(r.identity, { id: 'team_2', label: 'Example' });
  }
});

test('the check reads two days and says which team it found', async () => {
  const range = { from: '2026-12-22', to: '2026-12-22' };
  let window;
  const one = await checkWith(vercel, routes({
    'GET /v1/billing/charges': ({ url }) => {
      window = ['from', 'to'].map((name) => url.searchParams.get(name));
      return jsonl([charge('2026-12-21', 'Edge Requests', 5)]);
    },
  }), { range });
  assert.deepEqual(window, ['2026-12-21T08:00:00.000Z', '2026-12-22T15:00:00.000Z']);
  assert.deepEqual(one, { identity: { id: 'team_1', label: 'Acme' }, warnings: [] });

  const all = teams(ACME, EXAMPLE);
  const several = await checkWith(vercel, routes({ 'GET /v2/teams': all }), { range });
  assert.equal(several.identity, null);
  assert.match(several.warnings[0], /opens 2 teams, and CostWire reads your default one/);
  assert.deepEqual(await checkWith(vercel, routes({ 'GET /v2/teams': all }), { range, options: { team: 'acme' } }), { identity: { id: 'team_1', label: 'Acme' }, warnings: [] });
  // Only teams the token opens are counted.
  assert.deepEqual(await checkWith(vercel, routes({ 'GET /v2/teams': teams(ACME, { ...EXAMPLE, limited: true }) }), { range }), { identity: { id: 'team_1', label: 'Acme' }, warnings: [] });
  assert.deepEqual((await checkWith(vercel, routes({ 'GET /v2/teams': teams({ ...ACME, billing: { plan: 'hobby' } }) }), { range })).warnings, ['Vercel has no usage charges to read for a team on Hobby.']);
  // The list of teams is not needed when a charge names the team.
  const down = { 'GET /v2/teams': refused(500) };
  assert.deepEqual(await checkWith(vercel, routes({ ...down, 'GET /v1/billing/charges': jsonl([charge('2026-12-21', 'Edge Requests', 5)]) }), { range }), { identity: { id: 'team_1', label: 'Acme' }, warnings: [] });
  await assert.rejects(checkWith(vercel, routes(down), { range }), { kind: 'unavailable' });
});

test('only a Vercel access token is recognized by its shape', () => {
  assert.ok(vercel.credential.looksLike('vcp_xxxxxxxxxxxxxxxxxxxxxxxx'));
  for (const text of ['vcp_short', 'sk-xxxxxxxxxxxxxxxxxxxxxxxx', ' vcp_xxxxxxxxxxxxxxxxxxxxxxxx']) assert.ok(!vercel.credential.looksLike(text));
});

test('gives no quantity, because regions with different prices share a line', async () => {
  const r = await syncWith(vercel, routes({ 'GET /v1/billing/charges': jsonl([
    charge('2026-12-20', 'Fast Data Transfer', 1.5, { RegionId: 'iad1', ConsumedQuantity: 10, ConsumedUnit: 'GB' }),
    charge('2026-12-20', 'Fast Data Transfer', 0.75, { RegionId: 'gru1', ConsumedQuantity: 2.5, ConsumedUnit: 'GB' }), // twice the price
  ]) }));
  assert.deepEqual(r.entries.map((e) => [e.item, e.amount, e.quantity, e.measure]), [['Fast Data Transfer', '2.25', null, null]]);
  assert.equal(vercel.can.counts, undefined);
});
