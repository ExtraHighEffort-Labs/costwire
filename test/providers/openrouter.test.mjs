import assert from 'node:assert/strict';
import test from 'node:test';
import openrouter from '../../src/providers/openrouter.mjs';
import { broken, checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'https://openrouter.ai/api/v1';
const row = (day, name, model, credits, byok = 0) => ({ date__day: day, api_key_id: name, model, credits_usage: credits, byok_usage: byok });
const answer = (rows, truncated = false) => ({ data: { data: rows, metadata: { query_time_ms: 12, row_count: rows.length, truncated } } });
const refused = (status, message) => reply(status, { error: { code: status, message } });
const NO_GRANT = refused(403, 'Management key does not have permission for this request');

const routes = (over = {}) => Object.entries({
  'POST /analytics/query': answer([]),
  'GET /credits': { data: { total_credits: 100.5, total_usage: 25.75 } },
  'GET /key': { data: { organization_id: 'org_harbor', creator_user_id: 'user_1', is_management_key: true } },
  ...over,
}).map(([line, value]) => [line.replace(' ', ` ${API}`), value]);

const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);
const amounts = (r) => r.entries.map((e) => [e.day, e.amount]);
const spans = (r) => r.calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body).time_range).map((t) => [t.start.slice(0, 10), t.end.slice(0, 10)]);

test('reads spend per day, key and model to the last digit', async () => {
  const r = await syncWith(openrouter, routes({
    'POST /analytics/query': answer([
      row('2026-12-21', 'harbor-web', 'anthropic/claude-sonnet-5', 4.270000123),
      row('2026-12-21', 'harbor-web', 'openai/gpt-5.6-luna', '0.0000004'),
      row('2026-12-20', 'papercrane-bot', 'openai/gpt-5.6-luna', 1.1),
    ]),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-21', 'name:harbor-web', 'anthropic/claude-sonnet-5', 'usage', '4.270000123'],
    ['2026-12-21', 'name:harbor-web', 'openai/gpt-5.6-luna', 'usage', '0.0000004'],
    ['2026-12-20', 'name:papercrane-bot', 'openai/gpt-5.6-luna', 'usage', '1.1'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['api_key', 'name:harbor-web', 'harbor-web'], ['api_key', 'name:papercrane-bot', 'papercrane-bot']]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual(r.identity, { id: 'org_harbor', label: null });
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('asks for the whole range at once, up to this moment', async () => {
  const r = await syncWith(openrouter, routes());
  assert.deepEqual(r.calls.map((c) => `${c.method} ${c.url.pathname}${c.url.search}`), ['GET /api/v1/key', 'POST /api/v1/analytics/query', 'GET /api/v1/credits']);
  assert.deepEqual(JSON.parse(r.calls[1].body), {
    metrics: ['credits_usage', 'byok_usage'],
    dimensions: ['api_key_id', 'model'],
    granularity: 'day',
    time_range: { start: '2026-12-01T00:00:00Z', end: '2026-12-22T15:00:00.000Z' },
    limit: 10000,
  });
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
});

test('spend on your own provider keys is a memo; the fee on it is in the credits', async () => {
  const r = await syncWith(openrouter, routes({
    'POST /analytics/query': answer([
      row('2026-12-21', 'harbor-web', 'anthropic/claude-opus-5.6', 0.5, 10),
      row('2026-12-20', 'harbor-web', 'anthropic/claude-opus-5.6', 2, null),
    ]),
  }));
  assert.deepEqual(r.entries.map((e) => [e.day, e.kind, e.amount]), [
    ['2026-12-21', 'usage', '0.5'],
    ['2026-12-21', 'memo', '10'],
    ['2026-12-20', 'usage', '2'],
  ]);
  assert.deepEqual(r.rejected, []);
});

test('an amount that is missing or malformed is rejected, never read as zero', async () => {
  const r = await syncWith(openrouter, routes({
    'POST /analytics/query': answer([
      { date__day: '2026-12-21', api_key_id: 'harbor-web', model: 'a', byok_usage: 0 },
      row('2026-12-20', 'harbor-web', 'b', 'n/a'),
      row('2026-12-19', 'harbor-web', 'c', 3),
      row(undefined, 'harbor-web', 'd', 4, null),
    ]),
  }));
  assert.deepEqual(amounts(r), [['2026-12-19', '3']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-21', 'a', 'amount is missing'],
    ['2026-12-20', 'b', 'amount is not a number'],
    [null, 'd', 'has no readable date'],
  ]);
});

test('a cut-off answer is read again in halves, without counting a day twice', async () => {
  const r = await syncWith(openrouter, routes({
    'POST /analytics/query': ({ body }) => {
      const { start, end } = JSON.parse(body).time_range;
      if (start.startsWith('2026-12-01') && end.startsWith('2026-12-05')) return answer([row('2026-12-04', 'harbor-web', 'm', 9)], true);
      if (start.startsWith('2026-12-01')) return answer([row('2026-12-03', 'harbor-web', 'm', 5), row('2026-12-02', 'harbor-web', 'm', 1.5)]);
      return answer([{ created_at__day: '2026-12-03T00:00:00.000Z', api_key_id: 'harbor-web', model: 'm', credits_usage: 5, byok_usage: 0 }]);
    },
  }), { range: { from: '2026-12-01', to: '2026-12-04' } });
  assert.deepEqual(spans(r), [['2026-12-01', '2026-12-05'], ['2026-12-03', '2026-12-05'], ['2026-12-01', '2026-12-03']]);
  assert.deepEqual(amounts(r), [['2026-12-02', '1.5'], ['2026-12-03', '5']]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-04', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.unread], [[], null]);
});

test('one day with too many lines is marked partial', async () => {
  const full = ({ body }) => {
    const { start, end } = JSON.parse(body).time_range;
    return answer(end > '2026-12-22T01' ? [row('2026-12-22', 'harbor-web', 'm', 9)] : [], start < '2026-12-21' || end > '2026-12-22T01');
  };
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': full }), { range: { from: '2026-12-20', to: '2026-12-22' } });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state, c.reason]), [
    ['2026-12-21', '2026-12-21', 'complete', null], ['2026-12-20', '2026-12-20', 'partial', 'truncated'], ['2026-12-22', '2026-12-22', 'partial', 'truncated'],
  ]);
  assert.deepEqual(amounts(r), [['2026-12-22', '9']]);
  assert.deepEqual(r.gaps, [{ what: 'part of the spend on 2026-12-20 and on 2026-12-22', why: 'OpenRouter returns at most 10,000 lines at a time, and one day had more.' }]);
});

const DAY = 86_400_000;
const lengthOf = ({ body }) => {
  const { start, end } = JSON.parse(body).time_range;
  return Math.ceil((Date.parse(end) - Date.parse(start)) / DAY);
};
const daysOf = (ranges) => new Set(ranges.flatMap(({ from, to }) => Array.from({ length: (Date.parse(to) - Date.parse(from)) / DAY + 1 }, (_, i) => new Date(Date.parse(from) + i * DAY).toISOString().slice(0, 10))));

test('an account with too much spend for one sync gets its older days with the next ones', async (t) => {
  // 128 days, only a single one fits in an answer, and each answer takes a second.
  const now = new Date('2026-12-22T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const dense = (call) => {
    t.mock.timers.tick(1000);
    return answer([], lengthOf(call) > 1);
  };
  const read = new Set();
  let older = null;
  for (let sync = 1; ; sync++) {
    const range = sync === 1 ? { from: '2026-08-17', to: '2026-12-22' } : { from: '2026-12-15', to: '2026-12-22' };
    const r = await syncWith(openrouter, routes({ 'POST /analytics/query': dense }), { range, older, now });
    for (const day of daysOf(r.covered)) read.add(day);
    if (sync === 1) {
      assert.ok(daysOf(r.covered).isSupersetOf(daysOf([{ from: '2026-11-22', to: '2026-12-22' }])));
      assert.ok(r.unread && r.covered.every((c) => c.state === 'complete'));
      assert.deepEqual(r.gaps.map((g) => g.why), ['There is a lot to read, so CostWire gets the older days on the next syncs.']);
    }
    older = r.unread;
    if (!older) {
      assert.deepEqual([read.size, sync < 6], [128, true]);
      break;
    }
  }
});

test('a query that takes too long is split, down to a single day, and not sent twice', async () => {
  const slow = refused(408, 'Operation timed out. Please try again later.');
  const range = { from: '2026-12-01', to: '2026-12-02' };
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': (call) => (lengthOf(call) > 1 ? slow : answer([])) }), { range });
  assert.deepEqual(spans(r), [['2026-12-01', '2026-12-03'], ['2026-12-02', '2026-12-03'], ['2026-12-01', '2026-12-02']]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-02', state: 'complete', reason: null }]);
  await assert.rejects(syncWith(openrouter, routes({ 'POST /analytics/query': slow }), { range }), { status: 408 });
});

test('a year is read although no answer comes for more than fifteen days at once', async (t) => {
  const now = new Date('2026-12-22T15:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const lengths = [];
  const slow = (call) => {
    lengths.push(lengthOf(call));
    if (lengthOf(call) <= 15) return answer(spanOf(call).has('2026-12-20') ? [row('2026-12-20', 'harbor-web', 'm', 1.25)] : []);
    t.mock.timers.tick(30_000);
    return broken(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
  };
  const spanOf = ({ body }) => {
    const { start, end } = JSON.parse(body).time_range;
    return daysOf([{ from: start.slice(0, 10), to: new Date(Date.parse(end) - 1).toISOString().slice(0, 10) }]);
  };
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': slow }), { range: { from: '2025-12-23', to: '2026-12-22' }, now });
  assert.deepEqual([amounts(r), r.covered, r.unread, r.gaps], [[['2026-12-20', '1.25']], [{ from: '2025-12-23', to: '2026-12-22', state: 'complete', reason: null }], null, []]);
  assert.deepEqual(lengths.filter((days) => days > 15), [31, 16]); // and never again
});

test('trouble with old days, the balance or the name of the account costs no spend', async () => {
  const down = reply(503, {});
  const spend = ({ body }) => (JSON.parse(body).time_range.start < '2026-11-01' ? down : answer([row('2026-12-21', 'harbor-web', 'm', 3), row('2026-11-05', 'harbor-web', 'm', 2)]));
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': spend, 'GET /credits': down, 'GET /key': down }), { range: { from: '2026-10-20', to: '2026-12-22' } });
  assert.deepEqual([amounts(r), r.identity, r.readings], [[['2026-11-05', '2'], ['2026-12-21', '3']], { unread: true }, []]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-01', '2026-12-22']]);
  assert.deepEqual(r.unread, { from: '2026-10-20', to: '2026-10-31' });
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor ?? false]), [['whose account it is', true], ['spend from 2026-10-20 to 2026-10-31', false], ['balance', true]]);
});

test('website chats are a service, and a line without a key has no source', async () => {
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': answer([row('2026-12-21', 'Chatroom', 'm', 2), row('2026-12-21', null, 'm', 4)]) }));
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.source.ref, e.amount]), [['service', 'chatroom', '2'], ['none', '', '4']]);
  assert.deepEqual(r.sources.map((s) => s.name), ['Chatroom']);
});

test('the balance is credits bought minus credits used, with grants apart', async () => {
  const plain = await syncWith(openrouter, routes());
  assert.deepEqual(plain.readings, [{ unit: 'USD', amount: '74.75', label: 'Credits', parts: null, pays: null, after: 'stops' }]);
  assert.equal(plain.spendFromBalance, false);
  const granted = await syncWith(openrouter, routes({ 'GET /credits': { data: { total_credits: 10, total_usage: 10.1, grant_credits: 250, grant_usage: 102.43 } } }));
  assert.deepEqual(granted.readings, [{ unit: 'USD', amount: '147.47', label: 'Credits', parts: { toppedUp: '-0.1', granted: '147.57' }, pays: null, after: 'stops' }]);
  const broken = await syncWith(openrouter, routes({ 'GET /credits': { data: { total_credits: 10 } } }));
  assert.deepEqual([broken.readings, broken.rejected.map((x) => [x.what, x.why])], [[], [['balance', 'amount is missing']]]);
});

test('without the Billing permission the spend is still read', async () => {
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': answer([row('2026-12-21', 'harbor-web', 'm', 3)]), 'GET /credits': NO_GRANT, 'GET /key': NO_GRANT }));
  assert.deepEqual(amounts(r), [['2026-12-21', '3']]);
  assert.deepEqual([r.identity, r.readings], [null, []]);
  assert.deepEqual(r.gaps, [{ what: 'balance', why: 'This key has no Billing permission.', minor: true }]);
});

test('a key for one workspace is turned away: it would look like the whole account', async () => {
  const one = refused(403, 'Management key is scoped to a workspace; this request requires an organization-scoped management key');
  for (const run of [checkWith, syncWith]) {
    await assert.rejects(run(openrouter, routes({ 'GET /credits': one })), (err) => err.kind === 'permission' && /belongs to one workspace/.test(openrouter.explain(err)));
  }
});

test('an account with no spend covers its days with nothing', async () => {
  const r = await syncWith(openrouter, routes());
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.equal(r.covered[0].state, 'complete');
});

test('an answer without rows fails instead of looking like no spend', async () => {
  await assert.rejects(syncWith(openrouter, routes({ 'POST /analytics/query': { data: {} } })), { kind: 'bad_response' });
});

test('the check asks for one line of today and names the account', async () => {
  let asked;
  const analytics = ({ body }) => {
    asked = JSON.parse(body);
    return answer([]);
  };
  const personal = { data: { organization_id: null, creator_user_id: 'user_1' } };
  assert.deepEqual(await checkWith(openrouter, routes({ 'POST /analytics/query': analytics, 'GET /key': personal })), { identity: { id: 'user_1' }, warnings: [] });
  assert.deepEqual([asked.limit, asked.dimensions], [1, ['api_key_id', 'model']]);

  const limited = await checkWith(openrouter, routes({ 'GET /key': NO_GRANT }));
  assert.equal(limited.identity, null);
  assert.match(limited.warnings[0], /no Billing permission/);
});

test('refusals are explained in plain words', async () => {
  const why = async (status, message) => {
    const err = await checkWith(openrouter, routes({ 'POST /analytics/query': refused(status, message) })).then(() => null, (e) => e);
    return [err.kind, openrouter.explain(err)];
  };
  assert.deepEqual(await why(401, 'Invalid management key'), ['auth', null]);
  assert.match((await why(401, 'API key expired'))[1], /has expired/);
  assert.match((await why(403, 'Only management keys can perform this operation'))[1], /normal OpenRouter key/);
  assert.match((await why(403, 'Management key is scoped to a workspace; this request requires an organization-scoped management key'))[1], /belongs to one workspace/);
  assert.deepEqual(await why(403, 'Management key does not have permission for this request'), ['permission', 'This key is missing a permission. Spend needs Read Only on Analytics and on API keys.']);
});

test('a refused key is not repeated in the error', async () => {
  const echo = ({ headers }) => refused(401, `Invalid management key ${headers.authorization.slice(7)}`);
  await assert.rejects(checkWith(openrouter, routes({ 'POST /analytics/query': echo })), (err) => {
    assert.match(err.message, /OpenRouter analytics: HTTP 401/);
    assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
    return true;
  });
});

test('recognizes an OpenRouter key and nothing else', () => {
  const { looksLike } = openrouter.credential;
  assert.ok(looksLike(`sk-or-v1-${'0f'.repeat(32)}`));
  for (const other of [`sk-${'0f'.repeat(16)}`, 'sk-or-v1-short', `sk-ant-admin01-${'0f'.repeat(32)}`]) assert.ok(!looksLike(other));
});

test('counts no tokens: one amount can be for several kinds of them, and for web search and fees', async () => {
  const r = await syncWith(openrouter, routes({ 'POST /analytics/query': answer([{ ...row('2026-12-21', 'harbor-web', 'openai/gpt-5.6-luna', 1.1, 0.4), tokens_total: '6331', request_count: '6' }]) }));
  assert.deepEqual(r.entries.map((e) => [e.kind, e.amount, e.quantity, e.measure]), [['usage', '1.1', null, null], ['memo', '0.4', null, null]]);
});
