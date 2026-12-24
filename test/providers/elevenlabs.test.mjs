import assert from 'node:assert/strict';
import test from 'node:test';
import elevenlabs from '../../src/providers/elevenlabs.mjs';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { testApp } from '../helpers/app.mjs';
import { addDecimals, checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const USER = 'GET https://api.elevenlabs.io/v1/user';
const CREDITS = 'POST https://api.elevenlabs.io/v1/workspace/analytics/query/usage-by-product-over-time';
const COSTS = 'POST https://api.elevenlabs.io/v1/workspace/analytics/usage';

const user = (more) => ({
  user_id: 'user_1',
  workspace_id: 'workspace_1',
  email: 'someone@example.com',
  first_name: 'Someone',
  subscription: {
    tier: 'creator', character_count: 17_231, character_limit: 100_000, next_character_count_reset_unix: 1_798_761_600,
    current_overage: { amount: '0', currency: 'usd' }, currency: 'usd', status: 'active', ...more,
  },
});

// A report: each column is [name, type, unit], each row a list of cells.
const table = (columns, ...rows) => ({ columns: columns.map((c) => c[0]), column_types: columns.map((c) => c[1]), column_units: columns.map((c) => c[2] ?? null), rows });
const TIME = ['timestamp', 'DateTime'];
const KEY = ['hashed_xi_api_key', 'String'];
const PRODUCT = ['product_type', 'String'];
const USED = ['credits_used', 'Float', 'credits'];
const NAME = ['api_key_name', 'String'];
const credits = (...rows) => table([TIME, KEY, PRODUCT, USED, NAME], ...rows);
const costs = (unit, ...rows) => table([TIME, KEY, ['model', 'String'], ['total_cost', 'Float', unit], ['total_charge_count', 'Float'], NAME], ...rows);
const refusal = (status, code, message) => reply(status, { detail: { type: 'error', code, message, request_id: 'req_1' } });
const byCost = refusal(400, 'invalid_request', 'This workspace is billed by cost. Use /v1/workspace/analytics/usage instead.');
/** The days of a question. Its end is midnight or now, and may not belong to it. */
const spanOf = ({ body }) => {
  const { start_time: from, end_time: to } = JSON.parse(body);
  return [from, to - 1].map((time) => new Date(time).toISOString().slice(0, 10));
};
/** Billed in credits before this day, and by cost since. */
const movedOn = (day, answer = credits()) => (call) => (spanOf(call)[1] >= day ? byCost : answer);

test('counts credits per day, API key and product, to the last digit', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, credits(
    ['2026-12-20T00:00:00+00:00', 'hash_1', 'tts', 1200.5, 'Harbor'],
    ['2026-12-20T00:00:00+00:00', 'hash_1', 'dubbing', 300, 'Harbor'],
    ['2026-12-20T00:00:00+00:00', 'hash_2', 'tts', 0.25, 'Papercrane'],
    ['2026-12-21T00:00:00+00:00', 'hash_1', 'tts', 0, 'Harbor'],
    ['2026-12-22T00:00:00+00:00', 'hash_1', 'tts', 41, 'Harbor'],
  )]]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.source.kind, e.source.ref, e.item, e.amount, e.unit, e.class]), [
    ['2026-12-20', 'api_key', 'hash_1', 'tts', '1200.5', 'credits', 'reported'],
    ['2026-12-20', 'api_key', 'hash_1', 'dubbing', '300', 'credits', 'reported'],
    ['2026-12-20', 'api_key', 'hash_2', 'tts', '0.25', 'credits', 'reported'],
    ['2026-12-22', 'api_key', 'hash_1', 'tts', '41', 'credits', 'reported'],
  ]);
  assert.equal(addDecimals(r.entries.map((e) => e.amount)), '1541.75');
  assert.deepEqual(r.sources.map((s) => [s.ref, s.name]), [['hash_1', 'Harbor'], ['hash_2', 'Papercrane']]);
  assert.deepEqual(r.quotas, [{ id: 'credits', label: 'Credits', used: 17_231, limit: 100_000, unit: 'credits', period: 'billing period', resetsAt: '2027-01-01T00:00:00.000Z', after: undefined }]);
  assert.deepEqual(r.identity, { id: 'workspace_1', label: null });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
  assert.doesNotMatch(JSON.stringify({ ...r, calls: null }), /example\.com|Someone/, 'the name and email address are not kept');
});

test('knows whether more credits can be bought once the plan is used up', async () => {
  const after = async (more) => (await syncWith(elevenlabs, [[USER, user(more)], [CREDITS, credits()]])).quotas[0].after;
  assert.equal(await after({ can_extend_character_limit: true, max_credit_limit_extension: 10_000 }), 'billed');
  assert.equal(await after({ can_extend_character_limit: true, max_credit_limit_extension: 'unlimited' }), 'billed');
  // Otherwise credits bought in advance may still be left, and the answer does not say so.
  assert.equal(await after({ can_extend_character_limit: true, max_credit_limit_extension: 0 }), undefined);
  assert.equal(await after({ can_extend_character_limit: false, max_credit_limit_extension: 10_000 }), undefined);
});

test('sends the documented header and body, and asks for a hundred days at a time', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, credits()]], { range: { from: '2025-11-18', to: '2026-12-22' } });
  assert.deepEqual(r.calls.map((c) => [c.method, c.url.pathname, c.url.search]), [['GET', '/v1/user', ''], ...Array(4).fill(['POST', '/v1/workspace/analytics/query/usage-by-product-over-time', ''])]);
  assert.ok(r.calls.every((c) => c.headers['xi-api-key'] === 'test-key-not-a-real-credential'));
  assert.equal(r.calls[1].headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(r.calls[1].body), {
    start_time: Date.parse('2026-09-14T00:00:00Z'),
    end_time: Date.parse('2026-12-22T15:00:00Z'), // now, not the coming midnight
    interval_seconds: 86_400,
    group_by: ['hashed_xi_api_key', 'product_type'],
  });
  const asked = r.calls.slice(2).map((c) => JSON.parse(c.body)).map((b) => [new Date(b.start_time).toISOString(), new Date(b.end_time).toISOString()]);
  assert.deepEqual(asked, [
    ['2026-06-06T00:00:00.000Z', '2026-09-14T00:00:00.000Z'],
    ['2026-02-26T00:00:00.000Z', '2026-06-06T00:00:00.000Z'],
    ['2025-11-18T00:00:00.000Z', '2026-02-26T00:00:00.000Z'],
  ]);

  // Whether the end belongs to a question is not documented. If it does, the next day is in two answers.
  const twice = await syncWith(elevenlabs, [[USER, user()], [CREDITS, ({ body }) => {
    const { start_time: from, end_time: to } = JSON.parse(body);
    return credits(...[from, to].map((time) => [new Date(time).toISOString(), 'hash_1', 'tts', 1, 'Harbor']));
  }]], { range: { from: '2026-09-01', to: '2026-12-22' } });
  assert.deepEqual(twice.entries.map((e) => [e.day, e.amount]), [['2026-09-01', '1'], ['2026-09-14', '1'], ['2026-12-22', '1']]);
});

test('days that are too much for one answer, or that fail, cost no other days', async () => {
  const range = { from: '2026-06-01', to: '2026-12-22' };
  const daily = ([from, to]) => {
    const rows = [];
    for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) rows.push([new Date(t).toISOString(), 'hash_1', 'tts', 1, 'Harbor']);
    return credits(...rows);
  };
  const large = await syncWith(elevenlabs, [[USER, user()], [CREDITS, (call) => {
    const [from, to] = spanOf(call);
    return Date.parse(to) - Date.parse(from) > 60 * 86_400_000 ? reply(200, {}, { headers: { 'content-length': String(20 * 1024 * 1024) } }) : daily([from, to]);
  }]], { range });
  assert.deepEqual([large.entries.length, new Set(large.entries.map((e) => e.day)).size, large.gaps], [205, 205, []]);

  const failing = await syncWith(elevenlabs, [[USER, user()], [CREDITS, (call) => (spanOf(call)[1] < '2026-09-20' ? reply(503, {}) : daily(spanOf(call)))]], { range });
  assert.deepEqual([failing.entries.length, failing.unread, failing.covered.map((c) => [c.from, c.to])], [100, { from: '2026-06-01', to: '2026-09-13' }, [['2026-09-14', '2026-12-22']]]);
  assert.match(failing.gaps[0].what, /usage from 2026-06-01 to 2026-09-13/);
});

test('finds the columns wherever they are, and does without a name', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, table([USED, PRODUCT, ['seconds', 'Float', 's'], ['region', 'String'], TIME, KEY], [7, 'tts', 99, 'us', '2026-12-20 00:00:00', 'hash_1'])]]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount, e.unit]), [['2026-12-20', 'hash_1', 'tts', '7', 'credits']]);
  assert.deepEqual(r.sources.map((s) => [s.ref, s.name]), [['hash_1', 'hash_1']]);
});

test('credits used without a key are counted but not assigned', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, credits(['2026-12-20T00:00:00Z', null, 'tts', 5, null], ['2026-12-20T00:00:00Z', '', 'dubbing', 6, ''])]]);
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.item, e.amount]), [['none', 'tts', '5'], ['none', 'dubbing', '6']]);
  assert.deepEqual(r.sources, []);
});

test('a workspace billed by cost gets money, for the days that report speaks for', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, movedOn('2026-12-03')], [COSTS, costs('eur',
    ['2026-12-05T00:00:00Z', 'hash_1', 'eleven_v3', 1.234567, 900, 'Harbor'],
    ['2026-12-04T00:00:00Z', 'hash_2', 'eleven_v3', 0.5, 300, 'Papercrane'],
    ['2026-12-05T00:00:00Z', 'hash_1', null, 2, 10, 'Harbor'],
  )]]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount, e.unit]), [
    ['2026-12-05', 'hash_1', 'eleven_v3', '1.234567', 'EUR'],
    ['2026-12-04', 'hash_2', 'eleven_v3', '0.5', 'EUR'],
    ['2026-12-05', 'hash_1', 'Usage', '2', 'EUR'],
  ]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-12-04', '2026-12-22']], 'before that the workspace may have paid in credits');
  assert.deepEqual(r.gaps, []);
  assert.deepEqual(JSON.parse(r.calls[2].body).group_by, ['hashed_xi_api_key', 'model']);

  const idle = await syncWith(elevenlabs, [[USER, user()], [CREDITS, movedOn('2026-12-03')], [COSTS, costs('eur')]]);
  assert.deepEqual(idle.covered.map((c) => [c.from, c.to]), [['2026-12-22', '2026-12-22']]);

  // Refused for the first of these days as well: all of them are billed by cost, also the ones without any.
  const always = await syncWith(elevenlabs, [[USER, user()], [CREDITS, byCost], [COSTS, costs('eur')]]);
  assert.deepEqual(always.covered.map((c) => [c.from, c.to]), [['2026-12-01', '2026-12-22']]);

  // A day with a zero is a day before the move as well: its credits are not in this report.
  const zeros = await syncWith(elevenlabs, [[USER, user()], [CREDITS, movedOn('2026-12-05')], [COSTS, costs('usd', ['2026-12-04T00:00:00Z', 'hash_1', 'eleven_v3', 0, 0, 'Harbor'], ['2026-12-05T00:00:00Z', 'hash_1', 'eleven_v3', 1.5, 1, 'Harbor'])]]);
  assert.deepEqual([zeros.entries.map((e) => [e.day, e.amount]), zeros.covered.map((c) => [c.from, c.to])], [[['2026-12-05', '1.5']], [['2026-12-05', '2026-12-22']]]);
});

test('what was used before the move to billing by cost stays in credits', async () => {
  const used = (call) => (spanOf(call)[1] >= '2026-12-05' ? byCost : credits([`${spanOf(call)[1]}T00:00:00Z`, 'hash_1', 'tts', 9, 'Harbor']));
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, used], [COSTS, costs('usd', ['2026-12-06T00:00:00Z', 'hash_1', 'eleven_v3', 2, 1, 'Harbor'])]], { range: { from: '2026-08-01', to: '2026-12-22' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount, e.unit]), [['2026-09-13', '9', 'credits'], ['2026-12-06', '2', 'USD']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-08-01', '2026-09-13'], ['2026-12-06', '2026-12-22']]);
});

test('an amount that cannot be read is reported, never taken as zero', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, credits(
    ['2026-12-20T00:00:00Z', 'hash_1', 'tts', null, 'Harbor'],
    ['2026-12-21T00:00:00Z', 'hash_1', 'tts', 'n/a', 'Harbor'],
    [null, 'hash_1', 'tts', 3, 'Harbor'],
    ['2026-12-22T00:00:00Z', 'hash_1', 'tts', 7, 'Harbor'],
  )]]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [['2026-12-20', 'amount is missing'], ['2026-12-21', 'amount is not a number'], [null, 'has no readable date']]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-22', '7']]);

  const noCurrency = await syncWith(elevenlabs, [[USER, user()], [CREDITS, byCost], [COSTS, costs(null, ['2026-12-20T00:00:00Z', 'hash_1', 'eleven_v3', 1, 1, 'Harbor'])]]);
  assert.deepEqual([noCurrency.entries, noCurrency.rejected.map((x) => x.why)], [[], ['has no readable currency']]);
});

test('a permission that was missing at first still gives all days once it is there', async (t) => {
  let allowed = false;
  const app = testApp({
    now: '2026-12-10T09:00:00Z',
    transport: transport([[USER, user()], [CREDITS, ({ body }) => {
      if (!allowed) return refusal(403, 'insufficient_permissions', 'You do not have the required permissions for this action.');
      const { start_time: from, end_time: to } = JSON.parse(body);
      const rows = [];
      for (let time = from; time < to; time += 86_400_000) rows.push([new Date(time).toISOString(), 'hash_1', 'tts', 1, 'Harbor']);
      return credits(...rows);
    }]]),
  });
  t.after(() => app.close());
  await connect(app, { provider: 'elevenlabs', values: { key: 'test-key-not-a-real-credential' } });
  await runSync(app);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM entries').n, 0);
  allowed = true;
  app.at('2026-12-10T15:00:00Z');
  await runSync(app);
  assert.deepEqual({ ...app.store.get('SELECT COUNT(*) AS n, MIN(day) AS first FROM entries') }, { n: 400, first: '2025-11-06' });
});

test('without the usage permission the plan is still read, and no days are claimed', async () => {
  // The cost report is not tried: an empty answer there would pass for a day without usage.
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, refusal(403, 'insufficient_permissions', 'You do not have the required permissions for this action.')]]);
  assert.deepEqual(r.quotas.map((q) => [q.used, q.limit]), [[17_231, 100_000]]);
  assert.deepEqual([r.entries, r.covered], [[], []]);
  assert.deepEqual(r.gaps, [{ what: 'usage per day', why: 'This key is missing a permission. ElevenLabs says: You do not have the required permissions for this action.' }]);

  const why = async (...routes) => (await syncWith(elevenlabs, [[USER, user()], ...routes])).gaps[0].why;
  assert.equal(await why([CREDITS, refusal(401, 'missing_permissions', 'The key may not do this.')]), 'This key is missing a permission. ElevenLabs says: The key may not do this.');
  assert.equal(await why([CREDITS, byCost], [COSTS, refusal(401, 'missing_permissions')]), 'This key is missing a permission.');
});

test('when neither report is for this workspace, the first refusal is shown', async () => {
  const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, refusal(403, 'subscription_required', 'A paid subscription is required to access this feature.')], [COSTS, refusal(403, 'feature_not_available', 'This feature is not available on your current plan.')]]);
  assert.deepEqual([r.entries, r.covered], [[], []]);
  assert.match(r.gaps[0].why, /A paid subscription is required/);
});

test('a report in an unknown form is a gap, not an account without usage', async () => {
  const odd = [
    { columns: ['timestamp'], rows: [] },
    table([TIME, KEY, PRODUCT, ['amount', 'Float']], ['2026-12-20T00:00:00Z', 'hash_1', 'tts', 5]), // nothing says these are credits
    table([TIME, PRODUCT, USED], ['2026-12-20T00:00:00Z', 'tts', 5]),
  ];
  for (const answer of odd) {
    const r = await syncWith(elevenlabs, [[USER, user()], [CREDITS, answer]]);
    assert.deepEqual([r.entries, r.covered], [[], []]);
    assert.match(r.gaps[0].why, /not in the documented form/);
    assert.equal(r.quotas.length, 1);
  }
});

test('trouble at ElevenLabs is an error, not a refusal', async () => {
  await assert.rejects(syncWith(elevenlabs, [[USER, user()], [CREDITS, reply(503, {})]]), { kind: 'unavailable' });
  await assert.rejects(syncWith(elevenlabs, [[USER, user()], [CREDITS, byCost], [COSTS, reply(503, {})]]), { kind: 'unavailable' });
});

test('the cost of extra usage is mentioned, because it has no days', async () => {
  const r = await syncWith(elevenlabs, [[USER, user({ character_count: 104_000, current_overage: { amount: '12.40', currency: 'usd' } })], [CREDITS, credits()]]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['the cost of extra usage']);
  assert.match(r.gaps[0].why, /has cost 12\.40 USD so far in this billing period/);
  assert.deepEqual(r.quotas.map((q) => [q.used, q.limit]), [[104_000, 100_000]]);
  for (const current_overage of [{ amount: '0.00', currency: 'usd' }, {}, null]) {
    assert.deepEqual((await syncWith(elevenlabs, [[USER, user({ current_overage })], [CREDITS, credits()]])).gaps, []);
  }
});

test('an account that used nothing is complete and empty', async () => {
  const r = await syncWith(elevenlabs, [[USER, user({ character_count: 0, next_character_count_reset_unix: null })], [CREDITS, { columns: [], column_types: [], column_units: [], rows: [] }]]);
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-12-01', '2026-12-22']]);
  assert.deepEqual(r.quotas.map((q) => [q.used, q.resetsAt]), [[0, null]]);
});

test('a plan without credits is a gap', async () => {
  const r = await syncWith(elevenlabs, [[USER, { user_id: 'user_1' }], [CREDITS, credits()]]);
  assert.deepEqual([r.quotas, r.identity], [[], null]);
  assert.equal(r.gaps[0].what, 'credits of the plan');
});

test('checking a key names the workspace and tells when usage cannot be read', async () => {
  const today = ({ body }) => {
    const { start_time: from, end_time: to } = JSON.parse(body);
    assert.deepEqual([from, to], [Date.parse('2026-12-22T00:00:00Z'), Date.parse('2026-12-22T15:00:00Z')]);
    return credits();
  };
  const range = { from: '2026-12-22', to: '2026-12-22' };
  assert.deepEqual(await checkWith(elevenlabs, [[USER, user()], [CREDITS, today]], { range }), { identity: { id: 'workspace_1' }, warnings: [] });

  const missing = refusal(403, 'insufficient_permissions', 'You do not have the required permissions for this action.');
  const limited = await checkWith(elevenlabs, [[USER, user()], [CREDITS, missing]], { range });
  assert.deepEqual(limited.identity, { id: 'workspace_1' });
  assert.match(limited.warnings[0], /can read your plan, but not your usage per day\. This key is missing a permission/);
});

test('a refused key says so without repeating it', async () => {
  const echo = ({ headers }) => refusal(401, 'invalid_api_key', `Invalid API key: ${headers['xi-api-key']}`);
  await assert.rejects(checkWith(elevenlabs, [[USER, echo]]), (err) => {
    assert.equal(err.kind, 'auth');
    assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
    assert.match(elevenlabs.explain(err), /does not accept this key/);
    return true;
  });
  await assert.rejects(syncWith(elevenlabs, [[USER, refusal(403, 'insufficient_permissions', 'You do not have the required permissions for this action.')]]), (err) => {
    assert.equal(err.kind, 'permission');
    assert.match(elevenlabs.explain(err), /missing a permission/);
    return true;
  });
  await assert.rejects(checkWith(elevenlabs, [[USER, refusal(403, 'ip_not_allowed', 'This key only works from other addresses.')]]), (err) => {
    assert.equal(elevenlabs.explain(err), null);
    assert.match(err.message, /only works from other addresses/);
    return true;
  });
});
