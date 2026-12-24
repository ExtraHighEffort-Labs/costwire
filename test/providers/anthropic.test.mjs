import assert from 'node:assert/strict';
import test from 'node:test';
import claude from '../../src/providers/anthropic.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'GET https://api.anthropic.com/v1/organizations';
const COSTS = `${API}/analytics/cost`;
const ME = `${API}/me`;
const KEYS = `${API}/api_keys`;
const WORKSPACES = `${API}/workspaces`;

const acme = { type: 'organization', id: '0a1b2c3d-0000-4000-8000-000000000001', name: 'Acme' };
const keys = { data: [{ type: 'api_key', id: 'apikey_1', name: 'harbor-web' }, { type: 'api_key', id: 'apikey_2', name: 'Papercrane' }], has_more: false, last_id: 'apikey_2' };
const workspaces = { data: [{ type: 'workspace', id: 'wrkspc_1', name: 'Default' }, { type: 'workspace', id: 'wrkspc_2', name: 'Claude Code' }], has_more: false, last_id: 'wrkspc_2' };
const error = (status, type, message, details) => reply(status, { type: 'error', error: { type, message, ...(details && { details }) }, request_id: 'req_1' });
const refused = error(403, 'permission_error', 'Your API key does not have permission to use the specified resource.');

// Every endpoint the adapter uses, with one of them replaced.
const routes = (costs, other = {}) => Object.entries({ [COSTS]: costs, [ME]: acme, [KEYS]: keys, [WORKSPACES]: workspaces, ...other });

const report = (data, more = {}) => ({ data, data_refreshed_at: '2026-12-22T12:02:11Z', has_more: false, next_page: null, ...more });
const row = (day, group, amount, list = amount) => ({
  starting_at: `${day}T00:00:00Z`,
  ending_at: new Date(Date.parse(day) + 86_400_000).toISOString().replace('.000', ''),
  group: {
    api_key_id: 'apikey_1', workspace_id: 'wrkspc_1', model: 'claude-opus-5-5', service_tier: 'standard', speed: 'standard',
    cost_type: 'tokens', token_type: 'output_tokens', product: null, actor: null, inference_geo: null, ...group,
  },
  cost: { currency: 'USD', amount, list_amount: list, requests: null },
});

const paths = (r) => r.calls.map((c) => c.url.pathname.replace('/v1/organizations', ''));
const costCalls = (r) => r.calls.filter((c) => c.url.pathname.endsWith('/analytics/cost'));
const covered = (r) => r.covered.map((c) => [c.from, c.to, c.state]);

test('costs per API key, model and token type, to the last digit', async () => {
  const r = await syncWith(claude, routes(report([
    row('2026-12-01', { token_type: 'cache_read_input_tokens' }, '41280.000000'), // $412.80 in the docs
    row('2026-12-01', { api_key_id: 'apikey_2', token_type: 'uncached_input_tokens' }, '0.123456'),
    row('2026-12-02', {}, '1250.500000'),
  ])));
  assert.deepEqual(r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount]), [
    ['2026-12-01', 'apikey_1', 'claude-opus-5-5, cache reads', '412.8'],
    ['2026-12-01', 'apikey_2', 'claude-opus-5-5, input', '0.00123456'],
    ['2026-12-02', 'apikey_1', 'claude-opus-5-5, output', '12.505'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.kind === 'usage' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['api_key', 'apikey_1', 'harbor-web'], ['api_key', 'apikey_2', 'Papercrane']]);
  assert.deepEqual(r.identity, { id: '0a1b2c3d-0000-4000-8000-000000000001', label: 'Acme' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('asks for whole UTC days in the documented way', async () => {
  const r = await syncWith(claude, routes(report([row('2026-12-01', {}, '100.000000')])));
  assert.deepEqual(paths(r), ['/me', '/analytics/cost', '/api_keys']);
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer test-key-not-a-real-credential' && c.headers['anthropic-version'] === '2026-10-21'));
  assert.deepEqual(r.calls.map((c) => c.headers['anthropic-beta']), [undefined, 'analytics-usage-cost-2026-08-24', undefined]);
  assert.deepEqual([...r.calls[1].url.searchParams], [
    ['starting_at', '2026-12-01T00:00:00Z'],
    ['ending_at', '2026-12-23T00:00:00Z'],
    ['time_bucket_width', '1d'],
    ['group_by[]', 'api_key_id'],
    ['group_by[]', 'workspace_id'],
    ['group_by[]', 'model'],
    ['group_by[]', 'service_tier'],
    ['group_by[]', 'speed'],
    ['group_by[]', 'cost_type'],
    ['group_by[]', 'token_type'],
    ['order_by', 'time'],
    ['order', 'desc'],
    ['limit', '1000'],
  ]);
  assert.equal(r.calls[2].url.search, '?limit=1000');
});

test('adds up every page', async () => {
  const pages = {
    first: report([row('2026-12-01', {}, '100.000000')], { has_more: true, next_page: 'page_2' }),
    page_2: report([row('2026-12-01', {}, '50.000000'), row('2026-12-02', {}, '25.000000')]),
  };
  const r = await syncWith(claude, routes(({ url }) => pages[url.searchParams.get('page') ?? 'first']));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-01', '1.5'], ['2026-12-02', '0.25']]);
  // The cursor is only valid with the same parameters.
  const [first, second] = costCalls(r);
  assert.equal(second.url.search, `${first.url.search}&page=page_2`);
  assert.deepEqual(covered(r), [['2026-12-01', '2026-12-22', 'complete']]);
});

test('says what was bought', async () => {
  const items = [
    [{ service_tier: 'batch' }, 'claude-opus-5-5, output, batch'],
    [{ speed: 'fast', token_type: 'cache_creation.ephemeral_5m_input_tokens' }, 'claude-opus-5-5, 5-minute cache writes, fast'],
    [{ service_tier: 'priority_on_demand', token_type: 'cache_creation.ephemeral_1h_input_tokens' }, 'claude-opus-5-5, 1-hour cache writes, priority on demand'],
    [{ model: 'no-model' }, 'output'],
    [{ cost_type: 'web_search', token_type: null }, 'Web search'],
    [{ cost_type: 'code_execution', token_type: null, model: null, service_tier: null, speed: null }, 'Code execution'],
    [{ cost_type: 'session_usage', token_type: null, model: null }, 'Managed agent session time'],
    [{ cost_type: 'something_new', token_type: null }, 'something_new'],
  ];
  const r = await syncWith(claude, routes(report(items.map(([group]) => row('2026-12-01', group, '100.000000')))));
  assert.deepEqual(r.entries.map((e) => e.item), items.map(([, item]) => item));
});

test('usage without an API key stays with its workspace', async () => {
  const r = await syncWith(claude, routes(report([
    row('2026-12-01', { api_key_id: null, workspace_id: 'wrkspc_2' }, '900.000000'),
    row('2026-12-01', { api_key_id: null, workspace_id: null }, '300.000000'),
    row('2026-12-01', {}, '100.000000'),
  ])));
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.source.ref, e.amount]), [['workspace', 'wrkspc_2', '9'], ['none', '', '3'], ['api_key', 'apikey_1', '1']]);
  // Neither the unused key nor the unused workspace turns into an app.
  assert.deepEqual(r.sources.map((s) => s.name), ['harbor-web', 'Claude Code']);
  assert.equal(r.calls.at(-1).url.search, '?limit=1000&include_archived=true&include_default=true');
});

test('names come from every page', async () => {
  const r = await syncWith(claude, routes(report([row('2026-12-01', { api_key_id: 'apikey_9' }, '100.000000')]), {
    [KEYS]: ({ url }) => (url.searchParams.get('after_id') === 'apikey_2' ? { data: [{ id: 'apikey_9', name: 'Old site' }], has_more: false } : { ...keys, has_more: true }),
  }));
  assert.deepEqual(r.sources.map((s) => s.name), ['Old site']);
});

test('a discount is a line of its own, and zero lines leave nothing behind', async () => {
  const r = await syncWith(claude, routes(report([
    row('2026-12-01', {}, '41280.000000', '51600.000000'),
    row('2026-12-01', { token_type: 'cache_read_input_tokens' }, '0.000000', '250.000000'),
    row('2026-12-01', { token_type: 'uncached_input_tokens' }, '200.000000', '150.000000'), // above list price
    row('2026-12-01', { api_key_id: 'apikey_2', service_tier: 'priority' }, '0.000000'), // paid for by a commitment
  ])));
  assert.deepEqual(r.entries.map((e) => [e.item, e.kind, e.amount]), [
    ['claude-opus-5-5, output', 'usage', '516'],
    ['claude-opus-5-5, output', 'discount', '-103.2'],
    ['claude-opus-5-5, cache reads', 'usage', '2.5'],
    ['claude-opus-5-5, cache reads', 'discount', '-2.5'],
    ['claude-opus-5-5, input', 'usage', '2'],
  ]);
  assert.deepEqual(r.sources.map((s) => s.name), ['harbor-web']);
});

test('a negative line is an adjustment', async () => {
  const r = await syncWith(claude, routes(report([row('2026-12-01', {}, '-250.000000', '-200.000000')])));
  assert.deepEqual(r.entries.map((e) => [e.kind, e.amount]), [['adjustment', '-2.5']]);
});

test('a missing or malformed amount is rejected, never read as zero', async () => {
  const r = await syncWith(claude, routes(report([
    row('2026-12-01', {}, '100.000000'),
    row('2026-12-02', {}, undefined),
    row('2026-12-03', {}, ''),
    row('2026-12-04', {}, '1,250.00'),
    { ...row('2026-12-05', {}, '1'), cost: null },
    { ...row('2026-12-06', {}, '1'), starting_at: 'yesterday' },
    row('2026-12-07', {}, '300.000000', 'unknown'), // only the list price is unreadable
  ])));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-01', '1'], ['2026-12-07', '3']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [
    ['2026-12-02', 'amount is missing'],
    ['2026-12-03', 'amount is empty'],
    ['2026-12-04', 'amount is not a number'],
    ['2026-12-05', 'has no readable currency'],
    [null, 'has no readable date'],
  ]);
});

test('an account without spend is known to be empty', async () => {
  const r = await syncWith(claude, routes(report([])));
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.deepEqual(covered(r), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual(paths(r), ['/me', '/analytics/cost']);
});

test('an answer in another shape is an error, not a month without spend', async () => {
  for (const answer of [{}, { data: null }, report([{ starting_at: '2026-12-01T00:00:00Z' }])]) {
    await assert.rejects(syncWith(claude, routes(answer)), { kind: 'bad_response' });
  }
});

test('a year is read 31 days at a time, and never from before 2026', async () => {
  const r = await syncWith(claude, routes(report([])), { range: { from: '2025-12-23', to: '2026-12-22' } });
  const asked = costCalls(r).map((c) => [c.url.searchParams.get('starting_at').slice(0, 10), c.url.searchParams.get('ending_at').slice(0, 10)]);
  assert.deepEqual(asked.sort(), [
    ['2026-01-01', '2026-01-16'],
    ['2026-01-16', '2026-02-16'],
    ['2026-02-16', '2026-03-19'],
    ['2026-03-19', '2026-04-19'],
    ['2026-04-19', '2026-05-20'],
    ['2026-05-20', '2026-06-20'],
    ['2026-06-20', '2026-07-21'],
    ['2026-07-21', '2026-08-21'],
    ['2026-08-21', '2026-09-21'],
    ['2026-09-21', '2026-10-22'],
    ['2026-10-22', '2026-11-22'],
    ['2026-11-22', '2026-12-23'],
  ]);
  assert.deepEqual([r.covered[0].from, r.covered.at(-1).to, r.covered.every((c) => c.state === 'complete')], ['2026-01-01', '2026-12-22', true]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs before 2026-01-01']);
});

test('days Claude has not published yet are unknown, not free', async () => {
  const at = (refreshed, data = [], range) => syncWith(claude, routes(report(data, { data_refreshed_at: refreshed })), { range });

  // It is 15:00 on December 22. Up to a day behind is normal: today is left out without a word.
  const yesterday = await at('2026-12-21T20:02:11Z');
  assert.deepEqual([covered(yesterday), yesterday.gaps], [[['2026-12-01', '2026-12-21', 'complete']], []]);
  const newer = await at('2026-12-21T20:02:11Z', [row('2026-12-22', {}, '100.000000')]);
  assert.deepEqual(covered(newer), [['2026-12-01', '2026-12-22', 'complete']]);

  const late = await at('2026-12-19T04:02:11Z', [row('2026-12-19', {}, '100.000000')]);
  assert.deepEqual(covered(late), [['2026-12-01', '2026-12-18', 'complete'], ['2026-12-19', '2026-12-19', 'partial']]);
  assert.equal(late.covered.at(-1).reason, 'unpublished');
  assert.deepEqual(late.gaps, [{ what: 'costs from 2026-12-19 to 2026-12-22', why: 'Claude has not published a report for these days.' }]);

  // What is there already for the days after that is a part of them.
  const ahead = await at('2026-12-19T04:02:11Z', [row('2026-12-21', {}, '200.000000'), row('2026-12-19', {}, '100.000000')]);
  assert.deepEqual(ahead.covered.map((c) => [c.from, c.to, c.reason]), [['2026-12-01', '2026-12-18', null], ['2026-12-19', '2026-12-19', 'unpublished'], ['2026-12-21', '2026-12-21', 'unpublished']]);
  assert.deepEqual([ahead.entries.length, ahead.gaps], [2, late.gaps]);

  // A report from before the days that were asked for.
  const old = await at('2026-11-20T04:02:11Z', [row('2026-12-02', {}, '100.000000')]);
  assert.deepEqual(old.covered.map((c) => [c.from, c.to, c.reason]), [['2026-12-02', '2026-12-02', 'unpublished']]);
  assert.deepEqual(old.gaps.map((g) => g.what), ['costs from 2026-12-01 to 2026-12-22']);

  // The report being late says nothing against the month before.
  const longer = await at('2026-12-19T04:02:11Z', [], { from: '2026-11-01', to: '2026-12-22' });
  assert.deepEqual(covered(longer), [['2026-11-01', '2026-11-21', 'complete'], ['2026-11-22', '2026-12-18', 'complete'], ['2026-12-19', '2026-12-19', 'partial']]);
});

test('a line that is early does not finish the days before it', async () => {
  const r = await syncWith(claude, routes(report([row('2026-12-21', {}, '100.000000'), row('2026-12-20', {}, '100.000000')], { data_refreshed_at: '2026-12-20T06:00:00Z' })), {
    range: { from: '2026-12-15', to: '2026-12-22' }, now: new Date('2026-12-22T00:30:00Z'),
  });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.reason]), [['2026-12-15', '2026-12-19', null], ['2026-12-20', '2026-12-20', 'unpublished'], ['2026-12-21', '2026-12-21', 'unpublished']]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs from 2026-12-20 to 2026-12-22']);
});

test('months without any report are one gap', async () => {
  const costs = ({ url }) => (url.searchParams.get('ending_at') === '2026-12-23T00:00:00Z' ? report([]) : report([], { data_refreshed_at: null }));
  const r = await syncWith(claude, routes(costs), { range: { from: '2026-09-21', to: '2026-12-22' } });
  assert.deepEqual(covered(r), [['2026-11-22', '2026-12-22', 'complete']]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs from 2026-09-21 to 2026-11-21']);
});

test('when Claude refreshes its data halfway, the pages are read again and nothing counts twice', async () => {
  let refreshes = 1;
  const costs = ({ url }) => {
    if (!url.searchParams.has('page')) return report([row('2026-12-01', {}, '100.000000')], { has_more: true, next_page: 'page_2' });
    return refreshes-- > 0 ? error(410, 'invalid_request_error', 'The cursor has expired.') : report([row('2026-12-02', {}, '200.000000')]);
  };
  const r = await syncWith(claude, routes(costs));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-01', '1'], ['2026-12-02', '2']]);

  refreshes = Infinity;
  await assert.rejects(syncWith(claude, routes(costs)), { status: 410 });
});

test('if today may not be asked for, the days before it still arrive', async () => {
  const costs = ({ url }) => (url.searchParams.get('ending_at') > '2026-12-22T15:00:00Z'
    ? error(400, 'invalid_request_error', 'ending_at must not be in the future')
    : report([row('2026-12-21', {}, '100.000000')]));
  const r = await syncWith(claude, routes(costs));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-21', '1']]);
  assert.deepEqual([covered(r), r.gaps], [[['2026-12-01', '2026-12-21', 'complete']], []]);
});

test('a very large organization is read from today back, and the rest on the next sync', async (t) => {
  let clock = 0;
  t.mock.method(Date, 'now', () => clock);
  const range = { from: '2026-10-01', to: '2026-12-22' };
  // Every page takes 20 seconds and holds the rest of one day and the start of the day before.
  const slow = ({ url }) => {
    clock += 20_000;
    const day = url.searchParams.get('page') ?? new Date(Date.parse(url.searchParams.get('ending_at')) - 86_400_000).toISOString().slice(0, 10);
    const before = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
    return report([row(day, {}, '100.000000'), row(before, {}, '1.000000')], { has_more: true, next_page: before });
  };
  const r = await syncWith(claude, routes(slow), { range });
  assert.equal(costCalls(r).length, 6);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state, c.reason]), [['2026-12-16', '2026-12-16', 'partial', 'truncated'], ['2026-12-17', '2026-12-22', 'complete', null]]);
  // The day where it stopped is read again, because more charges may follow.
  assert.deepEqual(r.unread, { from: '2026-10-01', to: '2026-12-16' });
  assert.deepEqual(r.gaps, [{ what: 'costs from 2026-10-01 to 2026-12-16', why: 'There is a lot to read, so CostWire gets the older days on the next syncs.' }]);

  // The next sync reads the last weeks again, and then goes on where this one stopped.
  const quick = ({ url }) => {
    clock += 40_000;
    return report([row(url.searchParams.get('starting_at').slice(0, 10), {}, '100.000000')]);
  };
  const next = await syncWith(claude, routes(quick), { range: { from: '2026-12-01', to: '2026-12-22' }, older: { from: '2026-06-01', to: '2026-11-30' } });
  assert.deepEqual(covered(next), [['2026-09-30', '2026-10-30', 'complete'], ['2026-10-31', '2026-11-30', 'complete'], ['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual([next.unread, next.gaps.map((g) => g.what)], [{ from: '2026-06-01', to: '2026-09-29' }, ['costs from 2026-06-01 to 2026-09-29']]);

  // Once everything is read there is no rest.
  const last = await syncWith(claude, routes(report([])), { range: { from: '2026-12-01', to: '2026-12-22' }, older: { from: '2026-06-01', to: '2026-06-20' } });
  assert.deepEqual([covered(last), last.unread, last.gaps], [[['2026-06-01', '2026-06-20', 'complete'], ['2026-12-01', '2026-12-22', 'complete']], null, []]);
});

test('a report that breaks off counts only the days that were read', async () => {
  const more = { has_more: true, next_page: null };
  const r = await syncWith(claude, routes(report([row('2026-12-20', {}, '100.000000'), row('2026-12-03', {}, '200.000000')], more)));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-20', '1'], ['2026-12-03', '2']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state, c.reason]), [['2026-12-03', '2026-12-03', 'partial', 'truncated'], ['2026-12-04', '2026-12-22', 'complete', null]]);
  assert.deepEqual([r.gaps, r.unread], [[{ what: 'costs from 2026-12-01 to 2026-12-03', why: 'CostWire could not read the report to its end.' }], null]);

  // The same page over and over is no way forward either.
  const stuck = await syncWith(claude, routes(report([row('2026-12-03', {}, '100.000000')], { has_more: true, next_page: 'page_2' })));
  assert.deepEqual([costCalls(stuck).length, stuck.gaps.length], [2, 1]);

  // Late at one end and cut off at the other.
  const both = await syncWith(claude, routes(report([row('2026-12-19', {}, '100.000000'), row('2026-12-05', {}, '100.000000')], { ...more, data_refreshed_at: '2026-12-19T04:02:11Z' })));
  assert.deepEqual(both.covered.map((c) => [c.from, c.to, c.reason]), [['2026-12-05', '2026-12-05', 'truncated'], ['2026-12-06', '2026-12-18', null], ['2026-12-19', '2026-12-19', 'unpublished']]);
  assert.deepEqual(both.gaps.map((g) => g.what), ['costs from 2026-12-19 to 2026-12-22', 'costs from 2026-12-01 to 2026-12-05']);
});

test('a Claude Enterprise organization is split by product, with a key that can only read', async () => {
  const credentials = { analyticsKey: 'test-analytics-not-a-real-credential' };
  const none = { api_key_id: null, workspace_id: null };
  const r = await syncWith(claude, routes(report([
    row('2026-12-01', { ...none, product: 'claude_code' }, '900.000000'),
    row('2026-12-01', { ...none, product: 'chat_cowork_unified' }, '300.000000'),
    row('2026-12-01', { ...none, product: 'something_new' }, '200.000000'),
    row('2026-12-01', { ...none, cost_type: 'code_execution', token_type: null, model: null }, '100.000000'), // belongs to no product
  ])), { credentials });
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.source.ref, e.item, e.amount]), [
    ['product', 'claude_code', 'claude-opus-5-5, output', '9'],
    ['product', 'chat_cowork_unified', 'claude-opus-5-5, output', '3'],
    ['product', 'something_new', 'claude-opus-5-5, output', '2'],
    ['none', '', 'Code execution', '1'],
  ]);
  assert.deepEqual(r.sources.map((s) => s.name), ['Claude Code', 'Chat and Cowork unified', 'Something New']);
  assert.deepEqual(costCalls(r)[0].url.searchParams.getAll('group_by[]'), ['product', 'model', 'service_tier', 'speed', 'cost_type', 'token_type']);
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-analytics-not-a-real-credential'));
  assert.deepEqual(paths(r), ['/me', '/analytics/cost']); // keys and workspaces do not exist there
  assert.equal(claude.credential.alternative.power, 'read-only');
});

test('says which kind of key was pasted when it is the wrong one', () => {
  const { problem, alternative } = claude.credential;
  assert.match(problem({ key: 'sk-ant-api03-not-a-real-key-0000' }), /for calling Claude/);
  assert.match(problem({ key: 'sk-ant-api01-not-a-real-key-0000' }), /Analytics API key from claude\.ai/);
  assert.equal(problem({ key: 'sk-ant-admin01-not-a-real-key-0000' }), null);
  assert.match(alternative.problem({ analyticsKey: 'sk-ant-admin01-not-a-real-key-0000' }), /Admin key from the Claude Console/);
  assert.equal(alternative.problem({ analyticsKey: 'sk-ant-api01-not-a-real-key-0000' }), null);
});

test('names and organization are extras: costs arrive without them', async () => {
  const data = [row('2026-12-01', {}, '100.000000'), row('2026-12-01', { api_key_id: null }, '200.000000')];
  const r = await syncWith(claude, routes(report(data), { [ME]: refused, [KEYS]: refused, [WORKSPACES]: refused }));
  assert.deepEqual(r.entries.map((e) => e.amount), ['1', '2']);
  assert.deepEqual([r.identity, r.sources.map((s) => s.name)], [null, ['apikey_1', 'wrkspc_1']]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['organization', true], ['names of API keys, names of workspaces', true]]);
});

test('trouble with a name, the organization or an old month does not cost the charges', async () => {
  const broken = error(500, 'api_error', 'Internal server error');
  const data = [row('2026-12-05', {}, '100.000000'), row('2026-12-05', { api_key_id: null }, '700.000000')];
  const r = await syncWith(claude, routes(report(data), { [ME]: broken, [KEYS]: broken, [WORKSPACES]: broken }));
  assert.deepEqual(r.entries.map((e) => [e.source.ref, e.amount]), [['apikey_1', '1'], ['wrkspc_1', '7']]);
  assert.deepEqual([r.identity, covered(r)], [{ unread: true }, [['2026-12-01', '2026-12-22', 'complete']]]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['whose account it is', true], ['names of API keys', true], ['names of workspaces', true]]);

  const range = { from: '2026-09-21', to: '2026-12-22' };
  const costs = (fails) => ({ url }) => (url.searchParams.get('starting_at').startsWith(fails) ? broken : report([row(url.searchParams.get('starting_at').slice(0, 10), {}, '100.000000')]));
  const old = await syncWith(claude, routes(costs('2026-10-22')), { range });
  assert.deepEqual([covered(old), old.unread], [[['2026-09-21', '2026-10-21', 'complete'], ['2026-11-22', '2026-12-22', 'complete']], { from: '2026-10-22', to: '2026-11-21' }]);
  assert.match(old.gaps[0].why, /HTTP 500.*tries again on the next sync/);
  await assert.rejects(syncWith(claude, routes(costs('2026-11-22')), { range }), { kind: 'unavailable' }); // without the newest days nothing is known about today
});

test('a refused key says what to do, without repeating the key', async () => {
  const echo = (status, type) => ({ headers }) => error(status, type, `invalid key ${headers.authorization.slice(7)}`);
  for (const [status, type, kind, advice] of [
    [401, 'authentication_error', 'auth', /did not accept this key/],
    [403, 'permission_error', 'permission', /need an Admin key/],
  ]) {
    for (const run of [checkWith, syncWith]) {
      await assert.rejects(run(claude, routes(echo(status, type))), (err) => {
        assert.equal(err.kind, kind);
        assert.match(err.message, new RegExp(`^Claude costs: HTTP ${status}`));
        assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
        assert.match(claude.explain(err), advice);
        return true;
      });
    }
  }
});

test('explains what only Claude knows, and leaves the rest in its own words', async () => {
  const hipaa = error(400, 'invalid_request_error', 'The requested features are not available for HIPAA-configured organizations: analytics.');
  const blocked = error(403, 'permission_error', 'Your IP address is not allowed.', { error_code: 'ip_not_in_allowed_range' });
  const reason = async (answer) => claude.explain(await syncWith(claude, routes(answer)).then(() => assert.fail('should fail'), (err) => err));
  assert.match(await reason(hipaa), /HIPAA readiness turned on/);
  assert.equal(await reason(blocked), null);
});

test('the check asks for one row and names the organization', async () => {
  let query;
  const costs = ({ url }) => {
    query = url.search;
    return report([]);
  };
  assert.deepEqual(await checkWith(claude, routes(costs)), { identity: { id: '0a1b2c3d-0000-4000-8000-000000000001', label: 'Acme' }, warnings: [] });
  assert.equal(decodeURIComponent(query), '?starting_at=2026-12-21T00:00:00Z&ending_at=2026-12-22T00:00:00Z&limit=1');

  const without = await checkWith(claude, routes(costs, { [ME]: refused }));
  assert.equal(without.identity, null);
  assert.match(without.warnings[0], /may not read the organization/);
});

test('knows a Claude key by its shape', () => {
  const { looksLike } = claude.credential;
  const keysSeen = ['sk-ant-admin01-', 'sk-ant-api03-', 'sk-ant-oat01-', 'sk-proj-', 'sk-'].map((start) => looksLike(`${start}not-a-real-key-0000000000`));
  assert.deepEqual(keysSeen, [true, true, false, false, false]);
});

test('no charge has a quantity: the report counts requests, and those are not what is charged', async () => {
  const one = row('2026-12-01', {}, '100.000000');
  const r = await syncWith(claude, routes(report([{ ...one, cost: { ...one.cost, requests: 12 } }])));
  assert.deepEqual(r.entries.map((e) => [e.amount, e.quantity, e.measure]), [['1', null, null]]);
  assert.equal(claude.can.counts, undefined);
});
