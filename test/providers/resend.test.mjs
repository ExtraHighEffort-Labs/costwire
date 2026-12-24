import assert from 'node:assert/strict';
import test from 'node:test';
import resend from '../../src/providers/resend.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const USAGE = 'GET https://api.resend.com/usage';
const METRICS = 'GET https://api.resend.com/emails/metrics';
const HARBOR = '00000000-0000-4000-8000-000000000001';
const PAPERCRANE = '00000000-0000-4000-8000-000000000002';

const free = {
  object: 'usage',
  emails: {
    daily: { used: 10, limit: 100, sent: 8, received: 2, resets_at: '2026-12-23T00:00:00.000Z' },
    monthly: { used: 1240, limit: 3000, sent: 1200, received: 40, resets_at: '2027-01-01T00:00:00.000Z' },
  },
  rate_limit: { limit: 10, duration: '1000ms' },
};
const paid = { ...free, emails: { daily: { ...free.emails.daily, limit: null }, monthly: { ...free.emails.monthly, used: 52_000, limit: 50_000 } } };
const row = (period, id, name, sent) => ({ period, domain_id: id, domain_name: name, sent });
const metrics = (...data) => ({ object: 'metrics', granularity: 'daily', dimensions: ['period', 'domain'], metrics: ['sent'], totals: {}, data });
const refusal = (status, name, message) => reply(status, { statusCode: status, name, message });

test('counts emails per day and domain, by the id of the domain', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, metrics(
    row('2026-12-20', HARBOR, 'harbor.example.com', 172),
    row('2026-12-20', PAPERCRANE, 'papercrane.example.com', 3),
    row('2026-12-21', HARBOR, 'harbor.example.com', 0),
    row('2026-12-22', HARBOR, 'harbor.example.com', 41),
  )]]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.source.kind, e.source.ref, e.item, e.amount, e.unit, e.class]), [
    ['2026-12-20', 'domain', HARBOR, 'Emails sent', '172', 'emails', 'reported'],
    ['2026-12-20', 'domain', PAPERCRANE, 'Emails sent', '3', 'emails', 'reported'],
    ['2026-12-22', 'domain', HARBOR, 'Emails sent', '41', 'emails', 'reported'],
  ]);
  assert.deepEqual(r.sources.map((s) => [s.ref, s.name]), [[HARBOR, 'harbor.example.com'], [PAPERCRANE, 'papercrane.example.com']]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected, r.identity], [[], [], null]);
});

test('a free account has a monthly and a daily allowance', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, metrics()]]);
  assert.deepEqual(r.quotas, [
    { id: 'monthly', label: 'Emails this month', used: 1240, limit: 3000, unit: 'emails', period: 'month', resetsAt: '2027-01-01T00:00:00.000Z', after: 'stops' },
    { id: 'daily', label: 'Emails today', used: 10, limit: 100, unit: 'emails', period: 'day', resetsAt: '2026-12-23T00:00:00.000Z', after: 'stops' },
  ]);
});

test('a paid plan has no daily limit and can go over the monthly one', async () => {
  const r = await syncWith(resend, [[USAGE, paid], [METRICS, metrics()]]);
  assert.deepEqual(r.quotas.map((q) => [q.id, q.used, q.limit, q.after]), [['monthly', 52_000, 50_000, undefined]], 'whether going over it is billed or stops is a setting the API does not show');
  assert.deepEqual(r.gaps, []);
});

test('sends the documented headers and parameters, for whole UTC days', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, metrics()]]);
  assert.deepEqual(r.calls.map((c) => c.url.pathname), ['/usage', '/emails/metrics']);
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
  assert.deepEqual(Object.fromEntries(r.calls[1].url.searchParams), {
    start_date: '2026-12-01T00:00:00Z', end_date: '2026-12-22T23:59:59Z', granularity: 'daily', metrics: 'sent', dimensions: 'period,domain',
  });
});

test('days older than Resend keeps are never claimed as read', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, metrics()]], { range: { from: '2026-10-01', to: '2026-12-22' } });
  assert.equal(r.calls[1].url.searchParams.get('start_date'), '2026-11-23T00:00:00Z');
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-23', '2026-12-22']]);
});

test('when Resend keeps fewer days than that, it says from which day it answers', async () => {
  const answer = { ...metrics(row('2026-12-20', HARBOR, 'harbor.example.com', 5)), start_date: '2026-12-16T00:00:00.000Z' };
  const covered = async (json) => (await syncWith(resend, [[USAGE, free], [METRICS, json]])).covered.map((c) => [c.from, c.to]);
  assert.deepEqual(await covered(answer), [['2026-12-16', '2026-12-22']]);
  assert.deepEqual(await covered({ ...answer, start_date: '2026-12-01T00:00:00.000Z' }), [['2026-12-01', '2026-12-22']]);
  assert.deepEqual(await covered({ ...answer, start_date: '2026-11-20T00:00:00.000Z' }), [['2026-12-01', '2026-12-22']]);
  assert.deepEqual(await covered({ ...answer, start_date: '2026-12-21T00:00:00.000Z' }), [['2026-12-20', '2026-12-22']], 'a figure for a day says that the day was read');
});

test('a count that cannot be read is reported, never taken as zero', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, metrics(
    row('2026-12-20', HARBOR, 'harbor.example.com'),
    row('2026-12-21', HARBOR, 'harbor.example.com', 'many'),
    { domain_id: HARBOR, domain_name: 'harbor.example.com', sent: 5 },
    row('2026-12-22', HARBOR, 'harbor.example.com', 7),
  )]]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [['2026-12-20', 'amount is missing'], ['2026-12-21', 'amount is not a number'], [null, 'has no readable date']]);
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-22', '7']]);
});

test('emails without a domain are counted but not assigned', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, metrics(row('2026-12-20', null, null, 4))]]);
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.amount]), [['none', '4']]);
  assert.deepEqual(r.sources, []);
});

test('an account that never sent anything is complete and empty', async () => {
  const nothing = { emails: { daily: { used: 0, limit: 100, resets_at: null }, monthly: { used: 0, limit: 3000, resets_at: null } } };
  const r = await syncWith(resend, [[USAGE, nothing], [METRICS, metrics()]]);
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.deepEqual(r.quotas.map((q) => [q.used, q.limit, q.resetsAt]), [[0, 3000, null], [0, 100, null]]);
  assert.equal(r.covered.length, 1);
});

test('refused metrics leave the allowance and claim no days', async () => {
  const r = await syncWith(resend, [[USAGE, free], [METRICS, refusal(403, 'invalid_permission', 'Access token is missing required scopes.')]]);
  assert.equal(r.quotas.length, 2);
  assert.deepEqual([r.entries, r.covered], [[], []]);
  assert.equal(r.gaps[0].what, 'emails per domain');
  assert.match(r.gaps[0].why, /missing required scopes/);
});

test('an answer that is not in the documented form is not taken for an empty account', async () => {
  await assert.rejects(syncWith(resend, [[USAGE, free], [METRICS, { object: 'metrics', totals: {} }]]), { kind: 'bad_response' });
  const r = await syncWith(resend, [[USAGE, { object: 'usage' }], [METRICS, metrics()]]);
  assert.deepEqual(r.quotas, []);
  assert.equal(r.gaps[0].what, 'email allowance');
});

test('a refused key says what to do about it', async () => {
  const cases = [
    [refusal(401, 'restricted_api_key', 'This API key is restricted to only send emails.'), 'auth', /needs a key with Full access/],
    [refusal(400, 'validation_error', 'API key is invalid'), 'auth', /does not know this key/],
    [refusal(403, 'restricted_api_key', 'API key is not active'), 'permission', /switched this key off/],
    [refusal(403, 'suspended_api_key', 'This API key is suspended'), 'permission', /switched this key off/],
    [refusal(400, 'validation_error', 'An error was found with one or more fields in the request.'), 'rejected', null],
  ];
  for (const [answer, kind, advice] of cases) {
    await assert.rejects(checkWith(resend, [[USAGE, answer]]), (err) => {
      assert.equal(err.kind, kind);
      if (advice) assert.match(resend.explain(err), advice);
      else assert.equal(resend.explain(err), null);
      return true;
    });
    await assert.rejects(syncWith(resend, [[USAGE, answer]]), { kind });
  }
});

test('Resend gives no account id and no money', async () => {
  assert.deepEqual(await checkWith(resend, [[USAGE, free]]), { identity: null });
  assert.equal(resend.can.spend, 'none');
});

test('recognizes its own keys and nobody else’s', () => {
  const { looksLike } = resend.credential;
  assert.ok(looksLike(`re_${'aB3'.repeat(2)}xx_${'c4D'.repeat(8)}`));
  for (const other of [`re_${'a'.repeat(24)}`, `re_${'a'.repeat(8)}_${'b'.repeat(23)}`, `sk_${'a'.repeat(8)}_${'b'.repeat(24)}`, '']) assert.equal(looksLike(other), false, other);
});
