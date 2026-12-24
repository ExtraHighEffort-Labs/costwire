import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import { connect } from '../../src/app/accounts.mjs';
import { addDays } from '../../src/engine/days.mjs';
import google from '../../src/providers/google.mjs';
import { isRefusal } from '../../src/sync/http.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { addDecimals, checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const file = {
  type: 'service_account',
  project_id: 'harbor-billing',
  private_key_id: 'kid_1',
  private_key: privateKey,
  client_email: 'costs@harbor-billing.iam.gserviceaccount.com',
  token_uri: 'https://example.com/never-used',
};

const NAME = 'harbor-billing.costs.gcp_billing_export_v1_010101_F0FFF0_61C528';
const API = 'https://bigquery.googleapis.com/bigquery/v2/projects/harbor-billing';
const TOKEN = 'POST https://oauth2.googleapis.com/token';
const TABLE = `GET ${API}/datasets/costs/tables/gcp_billing_export_v1_010101_F0FFF0_61C528`;
const QUERY = `POST ${API}/queries`;
const RESULTS = `GET ${API}/queries/job_1`;

const token = { access_token: 'ya29.test-token', token_type: 'Bearer', expires_in: 3599 };
const table = { type: 'TABLE', creationTime: String(Date.parse('2025-03-04T10:00:00Z')), timePartitioning: { type: 'DAY' } };
const jobReference = { projectId: 'harbor-billing', jobId: 'job_1', location: 'EU' };
const row = (...values) => ({ f: values.map((v) => ({ v })) });
const shop = ['harbor-shop', 'Harbor shop'];
const answer = (rows, more = {}) => ({ jobComplete: true, jobReference, totalRows: String(rows.length), rows, ...more });

const setup = { credentials: { key: JSON.stringify(file) }, options: { table: NAME } };
const routes = (query, more = []) => [[TOKEN, token], [TABLE, table], [QUERY, query], ...more];
const sync = (query, { more, ...options } = {}) => syncWith(google, routes(query, more), { ...setup, ...options });
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount, e.unit]);

test('reads costs per day, project and service to the last digit', async () => {
  const r = await sync(answer([
    row('2026-12-21', ...shop, 'Cloud Run', null, 'USD', 'regular', '0.000000001'),
    row('2026-12-21', 'papercrane-api', 'Papercrane API', 'Cloud Storage', null, 'USD', 'regular', '1234.567891234'),
    row('2026-12-01', 'harbor-shop', 'Old shop name', 'Cloud Run', null, 'USD', 'regular', '0.1'),
  ]));
  assert.deepEqual(lines(r), [
    ['2026-12-21', 'harbor-shop', 'Cloud Run', 'usage', '0.000000001', 'USD'],
    ['2026-12-21', 'papercrane-api', 'Cloud Storage', 'usage', '1234.567891234', 'USD'],
    ['2026-12-01', 'harbor-shop', 'Cloud Run', 'usage', '0.1', 'USD'],
  ]);
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [
    ['project', 'harbor-shop', 'Harbor shop'], // the newest name wins
    ['project', 'papercrane-api', 'Papercrane API'],
  ]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-21', state: 'complete', reason: null }]);
  assert.deepEqual(r.identity, { id: '010101-F0FFF0-61C528', label: null });
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
  assert.ok(r.entries.every((e) => e.class === 'reported'));
});

test('credits, discounts, tax and corrections each keep their own kind', async () => {
  const line = (kind, amount, project = shop) => row('2026-12-10', ...project, 'Compute Engine', null, 'EUR', kind, amount);
  const r = await sync(answer([
    line('regular', '10'),
    line('credit:SUSTAINED_USAGE_DISCOUNT', '-1.5'),
    line('credit:FREE_TIER', '-0.25'),
    line('credit:FEE_UTILIZATION_OFFSET', '-0.125'),
    line('credit:PROMOTION', '-3'),
    line('credit:', '-0.5'),
    line('adjustment', '-0.75'),
    line('rounding_error', '0.000489'),
    line('tax', '1.9', [null, null]),
  ]));
  assert.deepEqual(lines(r), [
    ['2026-12-10', 'harbor-shop', 'Compute Engine', 'usage', '10', 'EUR'],
    ['2026-12-10', 'harbor-shop', 'Compute Engine', 'discount', '-1.875', 'EUR'],
    ['2026-12-10', 'harbor-shop', 'Compute Engine', 'credit', '-3.5', 'EUR'],
    ['2026-12-10', 'harbor-shop', 'Compute Engine', 'adjustment', '-0.749511', 'EUR'],
    ['2026-12-10', '', 'Compute Engine', 'tax', '1.9', 'EUR'], // tax on support belongs to no project
  ]);
});

test('Gemini API spend names the model and the project', async () => {
  const sku = 'Generate content output token count gemini 2.5 flash short output text';
  const r = await sync(answer([
    row('2026-12-10', ...shop, 'Gemini API', sku, 'USD', 'regular', '0.4231'),
    row('2026-12-10', 'papercrane-api', 'Papercrane API', 'Gemini API', sku, 'USD', 'regular', '7.01'),
  ]));
  assert.deepEqual(lines(r).map(([, project, item, , amount]) => [project, item, amount]), [
    ['harbor-shop', `Gemini API, ${sku}`, '0.4231'],
    ['papercrane-api', `Gemini API, ${sku}`, '7.01'],
  ]);
});

const used = (r) => r.entries.map((e) => [e.item, e.kind, e.amount, e.quantity, e.measure]);

test('says how much was used for the Gemini API, where a line is one SKU', async () => {
  const sku = 'Generate content output token count gemini 2.5 flash short output text';
  const line = (service, name, kind, amount, ...more) => row('2026-12-10', ...shop, service, name, 'USD', kind, amount, ...more);
  const r = await sync(answer([
    line('Gemini API', sku, 'regular', '0.4231', '169240', 'count', 'AAAA-1'),
    line('Gemini API', sku, 'credit:PROMOTION', '-0.4231', '169240', 'count', 'AAAA-1'),
    line('Vertex AI', 'Online prediction', 'regular', '1.5', '0.013458950', 'hour', 'AAAA-2'),
    line('Vertex AI', 'Without a quantity', 'regular', '2', null, 'count', 'AAAA-3'),
    line('Vertex AI', 'Without a unit', 'regular', '3', '7', null, 'AAAA-4'),
    line('Vertex AI', 'Malformed', 'regular', '4', 'many', 'count', 'AAAA-5'),
    line('Vertex AI', 'Not asked for', 'regular', '5'),
    line('Cloud Run', null, 'regular', '6', '12', 'count', null), // several SKUs, each with its own price
  ]));
  assert.deepEqual(used(r), [
    [`Gemini API, ${sku}`, 'usage', '0.4231', '169240', 'units'],
    [`Gemini API, ${sku}`, 'credit', '-0.4231', null, null],
    ['Vertex AI, Online prediction', 'usage', '1.5', '0.01345895', 'hours'],
    ['Vertex AI, Without a quantity', 'usage', '2', null, null],
    ['Vertex AI, Without a unit', 'usage', '3', null, null],
    ['Vertex AI, Malformed', 'usage', '4', null, null],
    ['Vertex AI, Not asked for', 'usage', '5', null, null],
    ['Cloud Run', 'usage', '6', null, null],
  ]);
  assert.deepEqual(r.rejected, []);
});

test('two lines for one SKU add up what they used, unless one of them does not say it', async () => {
  const both = async (...second) => used(await sync(answer([
    row('2026-12-10', ...shop, 'Gemini API', 'Input', 'USD', 'regular', '0.5', '100', 'count', 'AAAA-1'),
    row('2026-12-10', ...shop, 'Gemini API', 'Input', 'USD', null, ...second, 'AAAA-1'), // an old row without a cost type
  ])));
  assert.deepEqual(await both('0.25', '50', 'count'), [['Gemini API, Input', 'usage', '0.75', '150', 'units']]);
  assert.deepEqual(await both('0', '50', 'count'), [['Gemini API, Input', 'usage', '0.5', '150', 'units']]);
  assert.deepEqual(await both('0.25', null, null), [['Gemini API, Input', 'usage', '0.75', null, null]]);
  assert.deepEqual(await both('0.25', '50', 'hour'), [['Gemini API, Input', 'usage', '0.75', null, null]]);
});

test('two SKUs with one description have no quantity, also when each has a day of its own', async () => {
  const day = (date, amount, id) => row(date, ...shop, 'Gemini API', 'Cached input', 'USD', 'regular', amount, '100', 'count', id);
  assert.deepEqual(used(await sync(answer([day('2026-12-11', '2', 'AAAA-1'), day('2026-12-10', '1', 'AAAA-1')]))).map((e) => e[3]), ['100', '100']);
  assert.deepEqual(used(await sync(answer([day('2026-12-11', '2', 'AAAA-1'), day('2026-12-10', '1', 'BBBB-2')]))).map((e) => e[3]), [null, null]);
});

test('asks for quantities only when that cannot take a sync over its limit, and groups the same way', async () => {
  const ask = async (more) => {
    const r = await syncWith(google, [[TOKEN, token], [TABLE, { ...table, ...more }], [QUERY, answer([])]], setup);
    return JSON.parse(r.calls[2].body).query;
  };
  const plain = await ask({}); // the size is not known
  assert.doesNotMatch(plain, /usage\.amount/);
  const counted = await ask({ numBytes: '5000000000' }); // twice that is the limit of 10 GB
  assert.match(counted, /amount_in_pricing_units.* AS quantity,\n {2}MAX\(t\.usage\.pricing_unit\) AS pricing_unit,\n {2}IF\(COUNT\(DISTINCT t\.sku\.id\) = 1, MAX\(t\.sku\.id\), NULL\) AS sku_id\nFROM/);
  assert.equal(counted.replace(/ AS total,[^]*AS sku_id\n/, ' AS total\n'), plain); // nothing else is different
  assert.equal(await ask({ numBytes: '5000000001' }), plain);
  assert.equal(await ask({ numBytes: '4999999999', streamingBuffer: { estimatedBytes: '2' } }), plain);
});

test('waits for the query, then reads every page', async () => {
  const pages = {
    first: answer([row('2026-12-20', ...shop, 'Cloud Run', null, 'USD', 'regular', '0.3')], { pageToken: 'page_2' }),
    page_2: answer([row('2026-12-19', ...shop, 'Cloud Run', null, 'USD', 'regular', '0.6')]),
  };
  let polls = 0;
  const results = ({ url }) => (++polls === 1 ? { jobComplete: false, jobReference } : pages[url.searchParams.get('pageToken') ?? 'first']);
  const r = await sync({ jobComplete: false, jobReference }, { more: [[RESULTS, results]] });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-20', '0.3'], ['2026-12-19', '0.6']]);
  assert.equal(r.calls.at(-1).url.search, '?location=EU&pageToken=page_2&maxResults=10000&timeoutMs=20000');
  assert.equal(r.calls.at(-1).headers.authorization, 'Bearer ya29.test-token');
});

test('gives up on a query that never finishes', async () => {
  let polls = 0;
  const running = () => (polls++, { jobComplete: false, jobReference });
  await assert.rejects(sync({ jobComplete: false, jobReference }, { more: [[RESULTS, running]] }), (err) => err.kind === 'timeout');
  assert.equal(polls, 6); // of 20 seconds each. A sync has three minutes in all.
});

test('too many lines: the newest days are whole, the oldest is partial', async () => {
  const page = (n) => answer([row(`2026-12-${String(22 - Math.ceil(n / 2)).padStart(2, '0')}`, ...shop, 'Cloud Run', null, 'USD', 'regular', '1')], { pageToken: `${n + 1}` });
  const r = await sync(page(1), { more: [[RESULTS, ({ url }) => page(Number(url.searchParams.get('pageToken')))]] });
  assert.equal(r.calls.length, 2 + 20); // sign-in, table, then 20 pages
  assert.deepEqual(r.covered, [
    { from: '2026-12-12', to: '2026-12-12', state: 'partial', reason: 'truncated' },
    { from: '2026-12-13', to: '2026-12-21', state: 'complete', reason: null },
  ]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs from 2026-12-01 to 2026-12-12']);
  assert.match(r.gaps[0].why, /a lot to read.*next syncs/);
  assert.deepEqual(r.unread, { from: '2026-12-01', to: '2026-12-12' });
});

// A made-up export with one line of 1.00 a day, of which a page holds nine. A query is a job, and
// `fails(job, line)` says what goes wrong with the page of a job that begins with that line.
function daily(first, last, { fails = () => null } = {}) {
  const jobs = [];
  const page = (id, at = 0) => {
    const { from, to } = jobs[id];
    const days = [];
    for (let day = to < last ? to : last; day >= (from > first ? from : first); day = addDays(day, -1)) days.push(day);
    return { jobComplete: true, jobReference: { projectId: 'harbor-billing', jobId: String(id), location: 'EU' }, totalBytesProcessed: '3000000000',
      rows: days.slice(at, at + 9).map((day) => row(day, ...shop, 'Cloud Run', null, 'USD', 'regular', '1')), ...(at + 9 < days.length ? { pageToken: String(at + 9) } : {}) };
  };
  const query = ({ body }) => {
    const { queryParameters, maximumBytesBilled, dryRun } = JSON.parse(body);
    if (dryRun) return { jobComplete: true, totalBytesProcessed: '3000000000' };
    const [from, to] = queryParameters.map((p) => p.parameterValue.value);
    jobs.push({ from, to, most: maximumBytesBilled });
    return fails(jobs.length, 0) ?? page(jobs.length - 1);
  };
  const results = ({ url }) => {
    const [id, at] = [Number(url.pathname.split('/').at(-1)), Number(url.searchParams.get('pageToken'))];
    return fails(id + 1, at) ?? page(id, at);
  };
  return { jobs, routes: [[TOKEN, token], [TABLE, table], [QUERY, query], [`GET ${API}/queries`, results]] };
}

test('an export too long for one sync is read to its first day on the next ones', async () => {
  const costs = daily('2025-11-18', '2026-12-22');
  const app = testApp({ now: '2026-12-22T15:00:00Z', transport: transport(costs.routes) });
  await connect(app, { provider: 'google', values: setup.credentials, options: { table: NAME, maxGb: '7' }, name: 'Acme' });
  const syncs = [];
  for (const hour of ['06', '12', '18', '23']) {
    const { results: [{ outcome, message }] } = await runSync(app.at(`2026-12-22T${hour}:00:00Z`));
    const { whole } = app.store.get("SELECT COUNT(*) AS whole FROM coverage WHERE state = 'complete'");
    syncs.push([spent(app, { from: '2025-11-18', to: '2026-12-22' }), whole, outcome, message]);
  }
  assert.deepEqual(costs.jobs.map(({ from, to, most }) => [from, to, most]), [
    ['2025-11-18', '2026-12-22', '7000000000'], // all 400 days, of which 20 pages hold the newest 180
    ['2026-10-19', '2026-12-22', '7000000000'],
    ['2025-11-18', '2026-06-26', '4000000000'], // what is left of the limit for one sync
    ['2026-10-19', '2026-12-22', '7000000000'],
    ['2025-11-18', '2025-12-29', '4000000000'],
    ['2026-10-19', '2026-12-22', '7000000000'],
  ]);
  const later = 'There is a lot to read, so CostWire gets the older days on the next syncs.';
  // The oldest day of each may have more lines on the next page. So it does not count as whole, and is read once more.
  assert.deepEqual(syncs, [['180', 179, 'partial', later], ['359', 358, 'partial', later], ['400', 400, 'ok', undefined], ['400', 400, 'ok', undefined]]);
});

test('tries again when Google asks for that, and sends a failed query anew', async () => {
  const refuse = (status, reason) => reply(status, { error: { errors: [{ domain: 'global', reason, message: 'Try again.' }], code: status, message: 'Try again.' } });
  const good = answer([row('2026-12-21', ...shop, 'Cloud Run', null, 'USD', 'regular', '7')]);
  for (const [status, reason] of [[403, 'rateLimitExceeded'], [403, 'apiLimitExceeded'], [400, 'jobBackendError'], [400, 'jobInternalError'], [400, 'jobRateLimitExceeded'], [400, 'storageUnusable'], [400, 'streamingDataUnavailable'], [400, 'vortexDataUnavailable']]) {
    let asked = 0;
    const once = await sync(() => (++asked === 1 ? refuse(status, reason) : good));
    assert.deepEqual([asked, lines(once).map((l) => l[4])], [2, ['7']], reason);
    // Every time: something is wrong with BigQuery, not with the key.
    asked = 0;
    await assert.rejects(sync(() => (asked++, refuse(status, reason))), (err) => err.kind === 'unavailable' && !isRefusal(err) && google.explain(err) === null, reason);
    assert.equal(asked, 4);
  }
  // The table is asked for again too. A quota that is used up for the day is not worth it.
  let asked = 0;
  assert.equal((await syncWith(google, [[TOKEN, token], [TABLE, () => (++asked === 1 ? refuse(403, 'rateLimitExceeded') : table)], [QUERY, good]], setup)).entries.length, 1);
  asked = 0;
  await assert.rejects(sync(() => (asked++, refuse(403, 'quotaExceeded'))), { kind: 'permission' });
  assert.equal(asked, 1);

  // A query that failed while CostWire waited for it answers the same for ever.
  const waiting = { jobComplete: false, jobReference };
  let [queries, results] = [0, 0];
  const r = await sync(() => (++queries === 1 ? waiting : good), { more: [[RESULTS, () => (results++, refuse(400, 'jobBackendError'))]] });
  assert.deepEqual([queries, results, lines(r).map((l) => l[4])], [2, 1, ['7']]);
  [queries, results] = [0, 0];
  await assert.rejects(sync(() => (queries++, waiting), { more: [[RESULTS, () => (results++, refuse(400, 'jobInternalError'))]] }), { kind: 'unavailable' });
  assert.deepEqual([queries, results], [4, 4]);
});

test('older days that cannot be read now do not cost the newest ones', async () => {
  const older = { from: '2025-11-18', to: '2026-06-26' };
  const now = { range: { from: '2026-10-19', to: '2026-12-22' }, older };
  const read = (fails, options = now) => syncWith(google, daily('2025-11-18', '2026-12-22', { fails }).routes, { ...setup, ...options });
  const days = (r) => addDecimals(r.entries.map((e) => e.amount));

  // The second query fails: only the days of the first one are there, and the others are asked for again.
  const broke = await read((job) => (job > 1 ? reply(500, {}) : null));
  assert.deepEqual([days(broke), broke.covered, broke.unread], ['65', [{ ...now.range, state: 'complete', reason: null }], older]);
  assert.deepEqual(broke.gaps.map((g) => g.what), ['costs from 2025-11-18 to 2026-06-26']);

  // It would read more than the limit: asking again would not help.
  const large = await read((job) => (job > 1 ? reply(400, { error: { errors: [{ reason: 'bytesBilledLimitExceeded', message: 'Query exceeded limit' }] } }) : null));
  assert.deepEqual([days(large), large.unread], ['65', null]);
  assert.match(large.gaps[0].why, /raise the limit/);

  // A later page of the first query fails: the lines before it count, and their oldest day may lack some.
  const cut = await read((job, line) => (line === 18 ? reply(503, {}) : null), { range: now.range });
  assert.deepEqual([days(cut), cut.covered, cut.unread], ['18', [
    { from: '2026-12-05', to: '2026-12-05', state: 'partial', reason: 'truncated' },
    { from: '2026-12-06', to: '2026-12-22', state: 'complete', reason: null },
  ], { from: '2026-10-19', to: '2026-12-05' }]);
  assert.match(cut.gaps[0].why, /HTTP 503.*tries again on the next sync/);
});

test('a missing or malformed amount is reported, never read as zero', async () => {
  const r = await sync(answer([
    row('2026-12-21', ...shop, 'Cloud Run', null, 'USD', 'regular', null),
    row('2026-12-20', ...shop, 'Cloud Run', null, 'USD', 'regular', 'NaN'),
    row('2026-12-20', ...shop, 'Cloud Run', null, '', 'regular', '1'),
    row('2026-12-19', ...shop, 'Cloud Run', null, 'USD', 'regular', '2'),
  ]));
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-12-19', '2']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [
    ['2026-12-21', 'amount is missing'],
    ['2026-12-20', 'amount is not a number'],
    ['2026-12-20', 'has no readable currency'],
  ]);
});

test('signs in with a claim that the public key confirms', async () => {
  const r = await sync(answer([]));
  const call = r.calls[0];
  assert.equal(call.headers['content-type'], 'application/x-www-form-urlencoded');
  const form = new URLSearchParams(call.body);
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [head, claim, signature] = form.get('assertion').split('.');
  const read = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());
  assert.deepEqual(read(head), { alg: 'RS256', typ: 'JWT', kid: 'kid_1' });
  assert.deepEqual(read(claim), {
    iss: 'costs@harbor-billing.iam.gserviceaccount.com',
    scope: 'https://www.googleapis.com/auth/cloud-platform.read-only',
    aud: 'https://oauth2.googleapis.com/token',
    iat: 1797951600, // 2026-12-22T15:00:00Z
    exp: 1797955200,
  });
  assert.ok(verify('sha256', Buffer.from(`${head}.${claim}`), publicKey, Buffer.from(signature, 'base64url')));
});

test('asks for the range with parameters and a limit on what the query may read', async () => {
  const r = await sync(answer([]));
  const { query, ...body } = JSON.parse(r.calls[2].body);
  assert.deepEqual(body, {
    useLegacySql: false,
    parameterMode: 'NAMED',
    queryParameters: [
      { name: 'from', parameterType: { type: 'DATE' }, parameterValue: { value: '2026-12-01' } },
      { name: 'to', parameterType: { type: 'DATE' }, parameterValue: { value: '2026-12-22' } },
    ],
    maximumBytesBilled: '10000000000',
    maxResults: 10000,
    timeoutMs: 20000,
  });
  assert.match(query, /FROM `harbor-billing\.costs\.gcp_billing_export_v1_010101_F0FFF0_61C528` AS t/);
  assert.match(query, /BETWEEN @from AND @to/);
  assert.match(query, /_PARTITIONTIME >= /);
  assert.doesNotMatch(query, /2026-/);

  // Without days to skip by, that column does not exist or would leave rows out.
  for (const timePartitioning of [undefined, { type: 'DAY', field: 'export_time' }, { type: 'MONTH' }]) {
    const other = await syncWith(google, [[TOKEN, token], [TABLE, { ...table, timePartitioning }], [QUERY, answer([])]], { ...setup, options: { table: NAME, maxGb: '0.5' } });
    assert.doesNotMatch(other.calls[2].body, /_PARTITIONTIME/);
    assert.equal(JSON.parse(other.calls[2].body).maximumBytesBilled, '500000000');
  }
});

test('only an export table name reaches the query', async () => {
  const bad = ['', 'harbor-billing.costs.orders', `${NAME}\` WHERE TRUE --`, `${NAME}\n`.replace('costs', 'co`sts'), NAME.replace('harbor-billing.', ''), NAME.replace('costs', '../costs'), NAME.replace('v1', 'v2')];
  for (const name of bad) {
    await assert.rejects(syncWith(google, [], { ...setup, options: { table: name } }), /must be written like/);
  }
  await assert.rejects(syncWith(google, [], { ...setup, options: { table: NAME, maxGb: 'lots' } }), /number of GB/);
});

test('an export without rows covers nothing', async () => {
  const r = await sync(answer([]));
  assert.deepEqual([r.entries, r.covered], [[], []]);
  assert.match(r.gaps[0].why, /no rows from 2026-12-01 on/);
});

test('days the export does not reach stay unknown', async () => {
  const query = answer([
    row('2026-12-14', ...shop, 'Cloud Run', null, 'USD', 'regular', '2'),
    row('2026-12-08', ...shop, 'Cloud Run', null, 'USD', 'regular', '0'),
  ]);
  const created = { ...table, creationTime: String(Date.parse('2026-12-08T18:00:00Z')) };
  const r = await syncWith(google, [[TOKEN, token], [TABLE, created], [QUERY, query]], setup);
  assert.deepEqual(r.covered, [{ from: '2026-12-08', to: '2026-12-14', state: 'complete', reason: null }]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs after 2026-12-14', 'costs before 2026-12-08']);
});

test('keeps clear of days a dataset is deleting', async () => {
  const day = 86_400_000;
  const expiring = { ...table, timePartitioning: { type: 'DAY', expirationMs: String(10 * day) } };
  const r = await syncWith(google, [[TOKEN, token], [TABLE, expiring], [QUERY, answer([row('2026-12-20', ...shop, 'Cloud Run', null, 'USD', 'regular', '2')])]], setup);
  assert.equal(JSON.parse(r.calls[2].body).queryParameters[0].parameterValue.value, '2026-12-14');
  assert.deepEqual(r.covered, [{ from: '2026-12-14', to: '2026-12-20', state: 'complete', reason: null }]);
  assert.equal(r.gaps[0].what, 'costs before 2026-12-14');
});

test('checking a key runs nothing that costs money', async () => {
  let asked;
  const dryRun = (bytes) => routes(({ body }) => {
    asked = JSON.parse(body);
    return { jobComplete: true, totalBytesProcessed: bytes };
  });
  const today = { ...setup, range: { from: '2026-12-22', to: '2026-12-22' } }; // all the app knows when a key is added
  assert.deepEqual(await checkWith(google, dryRun('5242880'), today), { identity: { id: '010101-F0FFF0-61C528' }, warnings: [] });
  assert.equal(asked.dryRun, true);
  assert.deepEqual(asked.queryParameters.map((p) => p.parameterValue.value), ['2025-11-18', '2026-12-22']); // 400 days, like the first sync
  assert.match((await checkWith(google, dryRun('0'), setup)).warnings[0], /no rows yet/);
  assert.match((await checkWith(google, dryRun('25000000000'), setup)).warnings[0], /25\.0 GB, which is over your limit of 10 GB/);
});

test('refusals say what to do', async () => {
  const refused = (status, reason, message) => reply(status, { error: { errors: [{ domain: 'global', reason, message }], code: status, message } });
  const jobs = 'Access Denied: Project harbor-billing: User does not have bigquery.jobs.create permission in project harbor-billing.';
  const cases = [
    [[[TOKEN, reply(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' })]], 'rejected', /no longer accepts this key/],
    [[[TOKEN, reply(400, { error: 'invalid_grant', error_description: 'Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your \'iat\' and \'exp\' values and use a clock with skew.' })]], 'rejected', /clock on this computer/],
    [[[TOKEN, token], [TABLE, refused(401, 'unauthenticated', 'Request had invalid authentication credentials.')]], 'auth', null],
    [[[TOKEN, token], [TABLE, refused(403, 'accessDenied', 'Access Denied: Table harbor-billing:costs.x: User does not have permission.')]], 'permission', /BigQuery Data Viewer/],
    [[[TOKEN, token], [TABLE, refused(404, 'notFound', 'Not Found: Dataset harbor-billing:costs')]], 'not_found', /no such table/],
    [routes(refused(403, 'accessDenied', jobs)), 'permission', /BigQuery Job User/],
    [routes(refused(400, 'bytesBilledLimitExceeded', 'Query exceeded limit for bytes billed: 10000000000. 25000000000 or higher required.')), 'rejected', /Nothing was charged/],
  ];
  for (const [answers, kind, advice] of cases) {
    await assert.rejects(syncWith(google, answers, setup), (err) => {
      assert.equal(err.kind, kind);
      if (advice) assert.match(google.explain(err), advice);
      else assert.equal(google.explain(err), null);
      return true;
    });
  }
});

test('recognizes a service account key and never repeats it', async () => {
  const { looksLike, problem } = google.credential;
  assert.ok(looksLike(setup.credentials.key));
  assert.equal(problem(setup.credentials), null);
  for (const key of ['not-a-google-key-file', '{"type":"authorized_user","client_id":"1"}', '{"type":"service_account"}', '']) {
    assert.equal(looksLike(key), false);
    assert.match(problem({ key }), /not the key file of a service account/);
  }
  const damaged = `${setup.credentials.key.slice(0, -1)},`;
  const unreadable = JSON.stringify({ ...file, private_key: 'BEGIN secret-part END' });
  for (const key of [damaged, unreadable]) {
    await assert.rejects(syncWith(google, [], { ...setup, credentials: { key } }), (err) => {
      assert.equal(err.kind, 'auth');
      assert.doesNotMatch(`${err.message} ${err.detail} ${err.stack}`, /PRIVATE KEY|secret-part/);
      return true;
    });
  }
});
