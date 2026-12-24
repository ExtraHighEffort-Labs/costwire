import assert from 'node:assert/strict';
import test from 'node:test';
import openai from '../../src/providers/openai.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const ORG = 'GET https://api.openai.com/v1/organization';
const COSTS = `${ORG}/costs`;
const PROJECTS = `${ORG}/projects`;
const LIMIT = `${ORG}/spend_limit`;

const acme = { object: 'organization', id: 'org-acme1', name: 'acme-x1', title: 'Acme', personal: false };
const projects = { object: 'list', data: [{ id: 'proj_1', name: 'Harbor' }, { id: 'proj_2', name: 'Papercrane' }], has_more: false };
const noLimit = reply(404, { error: { message: 'The organization does not have a hard spend limit.' } });
const refused = reply(403, { error: { message: 'You have insufficient permissions for this operation.' } });

// Every endpoint the adapter uses, with one of them replaced.
const routes = (costs, other = {}) => Object.entries({ [COSTS]: costs, [ORG]: acme, [PROJECTS]: projects, [LIMIT]: noLimit, ...other });

const NOVEMBER_30 = 1795996800;
const DECEMBER_1 = 1796083200;
const DAY = 86_400;
const bucket = (start, results = []) => ({ object: 'bucket', start_time: start, end_time: start + DAY, results });
const december = (day, results) => bucket(DECEMBER_1 + (day - 1) * DAY, results);
const report = (data, next = null) => ({ object: 'page', data, has_more: next !== null, next_page: next });
const cost = (project, item, value, list = null) => ({
  object: 'organization.costs.result',
  amount: { value, currency: 'usd' },
  list_amount: list === null ? null : { value: list, currency: 'usd' },
  line_item: item,
  project_id: project,
});

const short = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);
const paths = (r) => r.calls.map((c) => c.url.pathname);

test('costs per project, line item and day, to the last digit', async () => {
  const r = await syncWith(openai, routes(report([
    december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 0.13080438340307526), cost('proj_2', 'gpt-6.3-astra, output_tokens', 12.5)]),
    december(2, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 3.2e-7)]),
  ])));
  assert.deepEqual(short(r), [
    ['2026-12-01', 'proj_1', 'gpt-6.3-astra, input_tokens', 'usage', '0.130804383'],
    ['2026-12-01', 'proj_2', 'gpt-6.3-astra, output_tokens', 'usage', '12.5'],
    ['2026-12-02', 'proj_1', 'gpt-6.3-astra, input_tokens', 'usage', '0.00000032'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['project', 'proj_1', 'Harbor'], ['project', 'proj_2', 'Papercrane']]);
  assert.deepEqual(r.identity, { id: 'org-acme1', label: 'Acme' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected, r.quotas], [[], [], []]);
});

test('asks for whole UTC days, by project and line item', async () => {
  const r = await syncWith(openai, routes(report([december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 1)])])));
  assert.deepEqual(paths(r), ['/v1/organization', '/v1/organization/costs', '/v1/organization/projects', '/v1/organization/spend_limit']);
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
  assert.equal(r.calls[1].url.search, '?start_time=1796083200&end_time=1797984000&bucket_width=1d&group_by=project_id&group_by=line_item&limit=60');
  assert.equal(r.calls[2].url.search, '?limit=100&include_archived=true');
});

test('adds up every page', async () => {
  const pages = {
    first: report([december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 1.25)])], 'page_2'),
    page_2: report([december(2, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 2.5)])], 'page_3'),
    page_3: report([december(3, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 0.75)])]),
  };
  const r = await syncWith(openai, routes(({ url }) => pages[url.searchParams.get('page') ?? 'first']));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-01', '1.25'], ['2026-12-02', '2.5'], ['2026-12-03', '0.75']]);
  // The cursor is only valid with the same parameters.
  const [first, second, third] = r.calls.slice(1, 4).map((c) => c.url.search);
  assert.deepEqual([second, third], [`${first}&page=page_2`, `${first}&page=page_3`]);
  assert.equal(r.covered[0].state, 'complete');
});

test('project names come from every page, archived projects included', async () => {
  // OpenAI describes the last id of a page as something it may leave out.
  for (const lastId of ['proj_1', null, undefined]) {
    const r = await syncWith(openai, routes(report([december(1, [cost('proj_1', 'Images', 1), cost('proj_9', 'Images', 1)])]), {
      [PROJECTS]: ({ url }) => (url.searchParams.get('after') === 'proj_1'
        ? { data: [{ id: 'proj_9', name: 'Old site', archived_at: 1795996800 }], has_more: false }
        : { data: [{ id: 'proj_1', name: 'Harbor' }], has_more: true, last_id: lastId }),
    }));
    assert.deepEqual(r.sources.map((s) => s.name), ['Harbor', 'Old site']);
  }
});

test('a discount is a line of its own next to the list price', async () => {
  const r = await syncWith(openai, routes(report([december(17, [
    cost('proj_1', 'gpt-6.3-astra, input_tokens', 0.054, 0.06),
    cost('proj_1', 'gpt-6.3-astra, output_tokens', 0, 0.5),
    cost('proj_1', 'Web search', 2, 2),
    cost('proj_1', 'Above list price', 2, 1.5),
  ])])));
  assert.deepEqual(r.entries.map((e) => [e.item, e.kind, e.amount]), [
    ['gpt-6.3-astra, input_tokens', 'usage', '0.06'],
    ['gpt-6.3-astra, input_tokens', 'discount', '-0.006'],
    ['gpt-6.3-astra, output_tokens', 'usage', '0.5'],
    ['gpt-6.3-astra, output_tokens', 'discount', '-0.5'],
    ['Web search', 'usage', '2'],
    ['Above list price', 'usage', '2'],
  ]);
});

test('a negative line is an adjustment', async () => {
  const r = await syncWith(openai, routes(report([december(3, [cost('proj_1', 'gpt-6.3-astra, input_tokens', -3.25, -3)])])));
  assert.deepEqual(short(r), [['2026-12-03', 'proj_1', 'gpt-6.3-astra, input_tokens', 'adjustment', '-3.25']]);
});

test('a cost of the whole organization belongs to no project', async () => {
  const r = await syncWith(openai, routes(report([december(1, [cost(null, 'Purchased capacity', 90)])])));
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.amount]), [['none', '90']]);
  assert.deepEqual(r.sources, []);
  assert.ok(!paths(r).includes('/v1/organization/projects'));
});

test('a missing or malformed amount is rejected, never read as zero', async () => {
  const r = await syncWith(openai, routes(report([december(4, [
    cost('proj_1', 'good', 1.5),
    { ...cost('proj_1', 'no amount', 0), amount: undefined },
    cost('proj_1', 'null', null),
    cost('proj_1', 'text', 'about 2'),
    { ...cost('proj_1', 'no currency', 2), amount: { value: 2 } },
  ])])));
  assert.deepEqual(r.entries.map((e) => [e.item, e.amount]), [['good', '1.5']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-04', 'no amount', 'has no readable currency'],
    ['2026-12-04', 'null', 'amount is missing'],
    ['2026-12-04', 'text', 'amount is not a number'],
    ['2026-12-04', 'no currency', 'has no readable currency'],
  ]);
});

test('an account without spend is known to be empty', async () => {
  const r = await syncWith(openai, routes(report([december(1), december(2, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 0)])])));
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
});

test('an answer in another shape is an error, not a month without spend', async () => {
  for (const answer of [{}, { data: null }, { data: [{ start_time: DECEMBER_1 }] }]) {
    await assert.rejects(syncWith(openai, routes(answer)), { kind: 'bad_response' });
  }
});

test('pages that never end: only the days that were read count', async () => {
  const stuck = report([december(3, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 1)])], 'page_2');
  const r = await syncWith(openai, routes(({ url }) => (url.searchParams.has('page') ? stuck : report([december(1), december(2)], 'page_2'))));
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), ['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => [d, d, 'complete']));
  assert.deepEqual(r.gaps, [{ what: 'costs from 2026-12-04 to 2026-12-22', why: 'CostWire could not read the report to its end.' }]);

  let page = 0;
  const endless = await syncWith(openai, routes(() => report([], `page_${++page}`)));
  assert.equal(page, 40);
  assert.deepEqual([endless.covered, endless.gaps[0].what], [[], 'costs from 2026-12-01 to 2026-12-22']);
});

const seconds = (day) => Date.parse(day) / 1000;
/** The first and the last day a request for costs asks for. */
const asked = (c) => ['start_time', 'end_time'].map((name, i) => new Date((c.url.searchParams.get(name) - i) * 1000).toISOString().slice(0, 10));
const costCalls = (r) => r.calls.filter((c) => c.url.pathname.endsWith('/costs')).map(asked);

test('more than a year is cut to a year, and says so', async () => {
  const r = await syncWith(openai, routes(report([])), { range: { from: '2025-06-01', to: '2026-12-22' } });
  // Sixty days at a time, the newest first.
  assert.deepEqual(costCalls(r), [
    ['2026-10-24', '2026-12-22'], ['2026-08-25', '2026-10-23'], ['2026-06-26', '2026-08-24'], ['2026-04-27', '2026-06-25'],
    ['2026-02-26', '2026-04-26'], ['2025-12-28', '2026-02-25'], ['2025-12-22', '2025-12-27'],
  ]);
  assert.deepEqual([r.covered.at(0).from, r.covered.at(-1).to], ['2025-12-22', '2026-12-22']);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs before 2025-12-22']);
});

test('an answer that is too large is asked for in halves, and an old part that fails is read next time', async () => {
  const year = { from: '2026-01-01', to: '2026-12-22' };
  const daily = ({ url }) => {
    const [from, to] = asked({ url });
    if (from <= '2026-07-01' && to >= '2026-07-01') return reply(500, { error: { message: 'The server had an error' } });
    const data = [];
    for (let at = seconds(from); at <= seconds(to); at += DAY) data.push(bucket(at, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 1)]));
    return report(data);
  };
  // Three days of this many projects and line items are as much as CostWire takes at once.
  const large = (call) => (asked(call)[0] < '2026-12-20' && asked(call)[1] === '2026-12-22' ? reply(200, null, { headers: { 'content-length': String(1e9) } }) : daily(call));
  const r = await syncWith(openai, routes(large), { range: year });
  assert.deepEqual(costCalls(r).slice(0, 7), [
    ['2026-10-24', '2026-12-22'], ['2026-11-23', '2026-12-22'], ['2026-12-08', '2026-12-22'], ['2026-12-15', '2026-12-22'],
    ['2026-12-19', '2026-12-22'], ['2026-12-21', '2026-12-22'], ['2026-12-19', '2026-12-20'],
  ]);
  const days = r.entries.map((e) => e.day);
  assert.equal(new Set(days).size, days.length);
  assert.equal(days.length, 356 - 60); // every day but the part with July 1
  assert.deepEqual(r.unread, { from: '2026-06-26', to: '2026-08-24' });
  assert.deepEqual(r.gaps, [{ what: 'costs from 2026-06-26 to 2026-08-24', why: 'OpenAI costs: HTTP 500, The server had an error. CostWire tries again on the next sync.' }]);

  const next = await syncWith(openai, routes(report([])), { range: { from: '2026-12-01', to: '2026-12-22' }, older: r.unread });
  assert.deepEqual(costCalls(next), [['2026-12-01', '2026-12-22'], ['2026-06-26', '2026-08-24']]);
  // Without the newest days nothing is known about today.
  await assert.rejects(syncWith(openai, routes(reply(500, {})), { range: year }), { kind: 'unavailable' });
});

test('names, organization and spend limit are extras: costs arrive without them', async () => {
  const r = await syncWith(openai, routes(report([december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 7)])]), { [ORG]: refused, [PROJECTS]: refused, [LIMIT]: refused }));
  assert.deepEqual(r.entries.map((e) => e.amount), ['7']);
  assert.deepEqual([r.identity, r.sources.map((s) => s.name)], [null, ['proj_1']]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['organization, project names, spend limit', true]]);

  // The same when OpenAI has trouble with them.
  const down = reply(500, { error: { message: 'The server had an error' } });
  const trouble = await syncWith(openai, routes(report([december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 7)])]), { [PROJECTS]: down, [LIMIT]: down }));
  assert.deepEqual([trouble.entries.map((e) => e.amount), trouble.identity.id], [['7'], 'org-acme1']);
  assert.deepEqual(trouble.gaps.map((g) => [g.what, g.why, g.minor]), [
    ['project names', 'OpenAI projects: HTTP 500, The server had an error', true],
    ['spend limit', 'OpenAI spend limit: HTTP 500, The server had an error', true],
  ]);
  const nobody = await syncWith(openai, routes(report([december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 7)])]), { [ORG]: down }));
  assert.deepEqual([nobody.entries.length, nobody.identity, nobody.gaps.map((g) => [g.what, g.minor])], [1, { unread: true }, [['whose account it is', true]]]);
});

test('the monthly spend limit, with what this month cost so far', async () => {
  const limit = { object: 'organization.spend_limit', threshold_amount: 10000, currency: 'USD', interval: 'month', enforcement: { status: 'inactive' } };
  const costs = report([
    bucket(NOVEMBER_30, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 40)]),
    december(1, [cost('proj_1', 'gpt-6.3-astra, input_tokens', 12.5, 15), cost(null, 'gpt-6.3-astra, output_tokens', 0.25)]),
    december(22, [cost('proj_2', 'gpt-6.3-astra, input_tokens', -0.5)]),
  ]);
  const range = { from: '2026-11-30', to: '2026-12-22' };
  const r = await syncWith(openai, routes(costs, { [LIMIT]: limit }), { range });
  assert.deepEqual(r.quotas, [{ id: 'spend_limit', label: 'Monthly spend limit', used: 12.25, limit: 100, unit: 'USD', period: 'month', resetsAt: '2027-01-01T00:00:00.000Z', spend: true, after: 'stops' }]);

  // Without the whole month, or with an unreadable amount in it, what was used is not known.
  const part = await syncWith(openai, routes(report([december(5, [cost('proj_1', 'Images', 1)])]), { [LIMIT]: limit }), { range: { from: '2026-12-05', to: '2026-12-22' } });
  const unreadable = await syncWith(openai, routes(report([december(1, [cost('proj_1', 'Images', null)])]), { [LIMIT]: limit }));
  assert.deepEqual([part.quotas, unreadable.quotas], [[], []]);
});

test('a refused key says what to do, without repeating the key', async () => {
  const echo = (status) => ({ headers }) => reply(status, { error: { message: `Incorrect API key provided: ${headers.authorization.slice(7)}` } });
  for (const [status, kind, advice] of [[401, 'auth', /did not accept this key.*Admin key/], [403, 'permission', /read access to the Usage API/]]) {
    for (const run of [checkWith, syncWith]) {
      await assert.rejects(run(openai, routes(echo(status))), (err) => {
        assert.equal(err.kind, kind);
        assert.match(err.message, new RegExp(`^OpenAI costs: HTTP ${status}`));
        assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
        assert.match(openai.explain(err), advice);
        return true;
      });
    }
  }
  assert.equal(openai.explain({ status: 401, detail: 'Your IP is not authorized to use this API key.' }), null);
  assert.equal(openai.explain({ status: 403, detail: 'Country, region, or territory not supported' }), null);
  assert.equal(openai.explain({ status: 500 }), null);
});

test('the check reads one day and names the organization', async () => {
  let query;
  const costs = ({ url }) => {
    query = url.search;
    return report([december(22)]);
  };
  assert.deepEqual(await checkWith(openai, routes(costs)), { identity: { id: 'org-acme1', label: 'Acme' }, warnings: [] });
  assert.match(query, /^\?start_time=1797897600&end_time=1797984000&/);

  const without = await checkWith(openai, routes(costs, { [ORG]: refused }));
  assert.equal(without.identity, null);
  assert.match(without.warnings[0], /may not read the organization/);
});

test('knows an Admin key from a project key', () => {
  const { looksLike, problem } = openai.credential;
  const key = (kind) => `sk-${kind}-not-a-real-key-0000000000`;
  assert.deepEqual(['admin', 'proj', 'svcacct', 'ant-api03'].map((kind) => looksLike(key(kind))), [true, true, true, false]);
  assert.equal(problem({ key: key('admin') }), null);
  assert.match(problem({ key: key('proj') }), /This is a project key/);
  assert.equal(problem({}), null);
});

const used = (r) => r.entries.map((e) => [e.item, e.kind, e.amount, e.quantity, e.measure]);
const counted = (item, value, list, quantity, unit, project = 'proj_1') => ({ ...cost(project, item, value, list), quantity, quantity_unit: unit });

test('a line item says how much was used, next to its list price', async () => {
  const r = await syncWith(openai, routes(report([december(17, [
    counted('gpt-6.3-astra, input_tokens', 0.054, 0.06, 10000, 'tokens'),
    counted('gpt-6.3-astra, output_tokens', 2, 2, 50000.5, 'tokens'),
    counted('Above list price', 2, 1.5, 3, 'images'),
    counted('Free', 0, 0.5, 7, 'duration_minutes'),
  ])])));
  assert.deepEqual(used(r), [
    ['gpt-6.3-astra, input_tokens', 'usage', '0.06', '10000', 'tokens'],
    ['gpt-6.3-astra, input_tokens', 'discount', '-0.006', null, null],
    ['gpt-6.3-astra, output_tokens', 'usage', '2', '50000.5', 'tokens'],
    ['Above list price', 'usage', '2', '3', 'images'],
    ['Free', 'usage', '0.5', '7', 'minutes'],
    ['Free', 'discount', '-0.5', null, null],
  ]);
});

test('every unit OpenAI lists has a word', async () => {
  const units = ['tokens', '1000_tokens', 'duration_seconds', 'duration_minutes', 'duration_hours', 'gibibyte_hours', 'images', 'characters'];
  const r = await syncWith(openai, routes(report([december(17, units.map((unit) => counted(unit, 1, 1, 4, unit)))])));
  assert.deepEqual(r.entries.map((e) => [e.quantity, e.measure]), [
    ['4', 'tokens'], ['4', 'thousand tokens'], ['4', 'seconds'], ['4', 'minutes'], ['4', 'hours'], ['4', 'GiB hours'], ['4', 'images'], ['4', 'characters'],
  ]);
  assert.deepEqual(openai.can.counts, r.entries.map((e) => e.measure));
});

test('a quantity that is missing, malformed or says nothing about the price is left out, and the cost counts', async () => {
  const r = await syncWith(openai, routes(report([december(17, [
    cost('proj_1', 'no quantity', 1, 1),
    counted('null', 1, 1, null, null),
    counted('no unit', 1, 1, 5, null),
    counted('new unit', 1, 1, 5, 'widgets'),
    counted('text', 1, 1, 'about 5', 'tokens'),
    counted('negative', 1, 1, -5, 'tokens'),
    counted('correction', -1, -1, 5, 'tokens'),
    counted('no list price, so a discount may be off it', 1, null, 5, 'tokens'),
    counted('Scale Tier', 1, 1, 5, 'tokens', null),
  ])])));
  assert.deepEqual(used(r).map(([item, , ...rest]) => [item, ...rest]), [
    ['no quantity', '1', null, null],
    ['null', '1', null, null],
    ['no unit', '1', null, null],
    ['new unit', '1', null, null],
    ['text', '1', null, null],
    ['negative', '1', null, null],
    ['correction', '-1', null, null],
    ['no list price, so a discount may be off it', '1', null, null],
    ['Scale Tier', '1', null, null],
  ]);
  assert.deepEqual(r.rejected, []);
});
