import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../../src/app/accounts.mjs';
import { addDays, eachDay } from '../../src/engine/days.mjs';
import aws, { signed } from '../../src/providers/aws.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { addDecimals, checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

// The sample key from AWS's own documentation.
const key = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

const STS = 'POST https://sts.us-east-1.amazonaws.com/';
const COSTS = 'POST https://ce.us-east-1.amazonaws.com/';
const caller = (arn) => reply(200, null, {
  headers: { 'content-type': 'text/xml' },
  text: `<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <GetCallerIdentityResult>
  <Arn>${arn}</Arn>
  <UserId>AIDACKCEVSQ6C2EXAMPLE</UserId>
  <Account>111122223333</Account>
  </GetCallerIdentityResult>
</GetCallerIdentityResponse>`,
});
const user = caller('arn:aws:iam::111122223333:user/costwire');

const group = (owner, name, amount, unit = 'USD') => ({ Keys: [owner, name], Metrics: { UnblendedCost: { Amount: amount, Unit: unit } } });
const next = { '2026-12-01': '2026-12-02', '2026-12-02': '2026-12-03', '2026-12-03': '2026-12-04' };
const day = (start, ...groups) => ({ TimePeriod: { Start: start, End: next[start] }, Total: {}, Groups: groups, Estimated: true });
const accounts = [
  { Value: '111122223333', Attributes: { description: 'Harbor' } },
  { Value: '444455556666', Attributes: { description: 'Papercrane' } },
];
const page = (days, more = {}) => ({ GroupDefinitions: [], ResultsByTime: days, DimensionValueAttributes: accounts, ...more });

// AWS answers both reports at the same address. They differ in what they group by.
const reports = (usage, other) => ({ body }) => (JSON.parse(body).GroupBy[1].Key === 'SERVICE' ? usage : other);
const sync = (usage, other = page([]), options = {}) => syncWith(aws, [[STS, user], [COSTS, reports(usage, other)]], { credentials: key, ...options });
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);

test('signs requests exactly like AWS’s own examples', () => {
  const signature = (at, service, request, id = key) => /SignedHeaders=(.*), Signature=(.*)$/.exec(signed(id, new Date(at), service, request).authorization).slice(1);
  const nothing = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  // docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html
  assert.deepEqual(signature('2013-05-24T00:00:00Z', 's3', {
    method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { range: 'bytes=0-9', 'x-amz-content-sha256': nothing },
  }), ['host;range;x-amz-content-sha256;x-amz-date', 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41']);
  assert.deepEqual(signature('2013-05-24T00:00:00Z', 's3', {
    method: 'PUT', url: 'https://examplebucket.s3.amazonaws.com/test%24file.text', body: 'Welcome to Amazon S3.',
    headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY', 'x-amz-content-sha256': '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072' },
  }), ['date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class', '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd']);

  // docs.aws.amazon.com/amazonglacier/latest/dev/amazon-glacier-signing-requests.html
  assert.equal(signed(key, new Date('2012-05-25T00:24:53Z'), 'glacier', {
    method: 'PUT', url: 'https://glacier.us-east-1.amazonaws.com/-/vaults/examplevault', headers: { 'x-amz-glacier-version': '2012-06-01' },
  }).authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20120525/us-east-1/glacier/aws4_request, SignedHeaders=host;x-amz-date;x-amz-glacier-version, Signature=3ce5b2f2fffac9262b4da9256f8d086b4aaf42eba5f111c21681a65a127b7c2a');

  // github.com/awslabs/aws-c-auth, tests/aws-signing-test-suite/v4/post-x-www-form-urlencoded
  assert.deepEqual(signature('2015-08-30T12:36:00Z', 'service', {
    url: 'https://example.amazonaws.com/', body: 'Param1=value1',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '13', 'x-amz-content-sha256': '9095672bbd1f56dfc5b65f3e153adc8731a4a654192329106275f4c7b24d0b6e' },
  }, { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' }), ['content-length;content-type;host;x-amz-content-sha256;x-amz-date', 'd3875051da38690788ef43de4db0d8f280229d82040bfac253562e56c3f20e0b']);
});

test('reads costs per day, account and service to the last digit', async () => {
  const r = await sync(page([
    day('2026-12-01', group('111122223333', 'Amazon Simple Storage Service', '39.1603300457'), group('444455556666', 'AWS Lambda', '0.0000002083')),
    day('2026-12-02', group('111122223333', 'Amazon Simple Storage Service', '0.1337464807')),
    day('2026-12-03'),
  ]));
  assert.deepEqual(lines(r), [
    ['2026-12-01', '111122223333', 'Amazon Simple Storage Service', 'usage', '39.160330046'], // stored to nine decimals
    ['2026-12-01', '444455556666', 'AWS Lambda', 'usage', '0.000000208'],
    ['2026-12-02', '111122223333', 'Amazon Simple Storage Service', 'usage', '0.133746481'],
  ]);
  assert.deepEqual(r.entries.map((e) => [e.unit, e.class, e.raw]), [
    ['USD', 'reported', '39.1603300457'], ['USD', 'reported', '0.0000002083'], ['USD', 'reported', '0.1337464807'],
  ]);
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['account', '111122223333', 'Harbor'], ['account', '444455556666', 'Papercrane']]);
  assert.deepEqual(r.identity, { id: '111122223333', label: 'Harbor' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('every charge type gets its own kind, and usage is not counted twice', async () => {
  const usage = page([day('2026-12-01', group('111122223333', 'Amazon Elastic Compute Cloud - Compute', '100'))]);
  const all = page([day('2026-12-01',
    group('111122223333', 'Usage', '60'),
    group('111122223333', 'DiscountedUsage', '0'),
    group('111122223333', 'SavingsPlanCoveredUsage', '40'),
    group('111122223333', 'SavingsPlanNegation', '-40'),
    group('111122223333', 'SavingsPlanRecurringFee', '28.8'),
    group('111122223333', 'Recurring', '12.5'),
    group('111122223333', 'Upfront', '1200'),
    group('111122223333', 'Fee', '300'),
    group('111122223333', 'Other', '15'),
    group('111122223333', 'Support', '29'),
    group('111122223333', 'BundledDiscount', '-0.75'),
    group('111122223333', 'Credit', '-10.25'),
    group('111122223333', 'Refund', '-3'),
    group('111122223333', 'Tax', '7.35'),
    group('111122223333', 'SomethingNew', '1.5'))]);
  assert.deepEqual(lines(await sync(usage, all)).map(([, , ...rest]) => rest), [
    ['Amazon Elastic Compute Cloud - Compute', 'usage', '100'],
    ['Savings Plan Negation', 'discount', '-40'],
    ['Savings Plan Recurring Fee', 'fee', '28.8'],
    ['Recurring reservation fee', 'fee', '12.5'],
    ['Upfront reservation fee', 'purchase', '1200'], // paid once: the forecast must not expect it every month
    ['Upfront fee', 'purchase', '300'],
    ['Other subscription charges', 'purchase', '15'],
    ['Support', 'fee', '29'],
    ['Bundled Discount', 'discount', '-0.75'],
    ['Credit', 'credit', '-10.25'],
    ['Refund', 'refund', '-3'],
    ['Tax', 'tax', '7.35'],
    ['Something New', 'adjustment', '1.5'],
  ]);
});

test('gives no quantity, because AWS adds up different units for a service', async () => {
  const mixed = group('111122223333', 'Amazon Elastic Compute Cloud - Compute', '100');
  mixed.Metrics.UsageQuantity = { Amount: '173842.5440074444', Unit: 'N/A' };
  const r = await sync(page([day('2026-12-01', mixed)]));
  assert.deepEqual(r.entries.map((e) => [e.amount, e.quantity, e.measure]), [['100', null, null]]);
  assert.equal(aws.can.counts, undefined);
});

test('sends two signed reports, in the shape AWS documents', async () => {
  const r = await sync(page([]));
  const [who, usage, all] = r.calls;
  assert.equal(r.calls.length, 3);
  assert.equal(who.url.href, 'https://sts.us-east-1.amazonaws.com/');
  assert.equal(who.body, 'Action=GetCallerIdentity&Version=2011-06-15');
  assert.equal(who.headers['content-type'], 'application/x-www-form-urlencoded');
  // Worked out apart from the adapter, with Python's hmac.
  assert.equal(who.headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261222/us-east-1/sts/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=eabff7f40f9b4d75bb71cc02854c1abd01b4ee0dbe8c427fc3a703c5b06c680f');

  for (const call of [usage, all]) {
    assert.equal(call.url.href, 'https://ce.us-east-1.amazonaws.com/');
    assert.equal(call.headers['content-type'], 'application/x-amz-json-1.1');
    assert.equal(call.headers['x-amz-target'], 'AWSInsightsIndexService.GetCostAndUsage');
    assert.equal(call.headers['x-amz-date'], '20261222T150000Z');
    assert.match(call.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261222\/us-east-1\/ce\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/);
  }
  const asked = { TimePeriod: { Start: '2026-12-01', End: '2026-12-23' }, Granularity: 'DAILY', Metrics: ['UnblendedCost'] };
  assert.deepEqual(JSON.parse(usage.body), {
    ...asked,
    GroupBy: [{ Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' }, { Type: 'DIMENSION', Key: 'SERVICE' }],
    Filter: { Dimensions: { Key: 'RECORD_TYPE', Values: ['Usage', 'DiscountedUsage', 'SavingsPlanCoveredUsage'] } },
  });
  assert.deepEqual(JSON.parse(all.body), {
    ...asked,
    GroupBy: [{ Type: 'DIMENSION', Key: 'LINKED_ACCOUNT' }, { Type: 'DIMENSION', Key: 'RECORD_TYPE' }],
  });
  assert.ok(!JSON.stringify(r.calls).includes(key.secretAccessKey));
});

test('reads every page and repeats the same question for each', async () => {
  const pages = {
    first: page([day('2026-12-01', group('111122223333', 'AWS Lambda', '0.1'))], { NextPageToken: 'page_2' }),
    page_2: page([day('2026-12-01', group('444455556666', 'AWS Lambda', '0.2')), day('2026-12-02', group('111122223333', 'AWS Lambda', '0.3'))]),
  };
  const r = await syncWith(aws, [[STS, user], [COSTS, (call) => reports(pages[JSON.parse(call.body).NextPageToken ?? 'first'], page([]))(call)]], { credentials: key });
  assert.deepEqual(lines(r).map(([date, account, , , amount]) => [date, account, amount]), [
    ['2026-12-01', '111122223333', '0.1'],
    ['2026-12-01', '444455556666', '0.2'],
    ['2026-12-02', '111122223333', '0.3'],
  ]);
  assert.equal(r.calls.length, 4);
  const [, first, other, second] = r.calls;
  assert.equal(JSON.parse(other.body).GroupBy[1].Key, 'RECORD_TYPE');
  assert.deepEqual(JSON.parse(second.body), { ...JSON.parse(first.body), NextPageToken: 'page_2' });
  assert.notEqual(second.headers.authorization, first.headers.authorization); // signed anew
});

test('a page AWS fails to answer is not asked for again, because that would cost again', async () => {
  let asked = 0;
  await assert.rejects(syncWith(aws, [[STS, user], [COSTS, () => { asked++; return reply(503, null); }]], { credentials: key }), { kind: 'unavailable' });
  assert.equal(asked, 1);
});

// A made-up Cost Explorer. A day has some services of 1.00 each and a tax of 0.50, a page holds
// `most` lines and can end in the middle of a day. `paid` has the first day and the kind of each page.
function explorer({ services, most, fails = () => null }) {
  const paid = [];
  const costs = ({ body }) => {
    const { TimePeriod, GroupBy, NextPageToken = '0' } = JSON.parse(body);
    const at = Number(NextPageToken);
    const kind = GroupBy[1].Key;
    const groups = kind === 'SERVICE'
      ? Array.from({ length: services }, (_, i) => group('111122223333', `Service ${i + 1}`, '1'))
      : [group('111122223333', 'Usage', String(services)), group('111122223333', 'Tax', '0.5')];
    const lines = eachDay(TimePeriod.Start, addDays(TimePeriod.End, -1)).flatMap((date) => groups.map((g) => [date, g]));
    const here = Map.groupBy(lines.slice(at, at + most), ([date]) => date);
    paid.push(`${kind} ${[...here.keys()][0]}`);
    return fails(paid.length) ?? page(
      [...here].map(([date, list]) => ({ TimePeriod: { Start: date, End: addDays(date, 1) }, Total: {}, Groups: list.map(([, g]) => g), Estimated: true })),
      at + most < lines.length ? { NextPageToken: String(at + most) } : {},
    );
  };
  return { paid, routes: [[STS, user], [COSTS, costs]] };
}
/** The days that were read, after checking that each of them is whole and that nothing else came along. */
function wholeDays(r, perDay) {
  assert.ok(r.covered.every((c) => c.state === 'complete'));
  const days = r.covered.flatMap(({ from, to }) => eachDay(from, to));
  for (const date of days) assert.equal(addDecimals(r.entries.filter((e) => e.day === date).map((e) => e.amount)), perDay, date);
  assert.deepEqual([...new Set(r.entries.map((e) => e.day))].sort(), days);
  return days;
}

test('more days than a sync may pay for: the newest ones first, the others on the next syncs', async () => {
  const costs = explorer({ services: 2, most: 24 }); // 12 days on a page, so 390 days take 66 pages
  const app = testApp({ now: '2026-12-22T06:00:00Z', transport: transport(costs.routes) });
  await connect(app, { provider: 'aws', values: key, name: 'Acme' });
  const syncs = [];
  for (const hour of ['06', '12', '18']) {
    costs.paid.length = 0;
    const { results: [{ outcome, message }] } = await runSync(app.at(`2026-12-22T${hour}:00:00Z`));
    const { whole } = app.store.get("SELECT COUNT(*) AS whole FROM coverage WHERE state = 'complete'");
    assert.equal(spent(app, { from: '2025-11-28', to: '2026-12-22' }), String(whole * 2.5));
    assert.equal(spent(app, { from: '2026-12-01', to: '2026-12-22' }), '55'); // this month is there from the start
    assert.ok(costs.paid.length <= 40, `${costs.paid.length} pages`);
    syncs.push([whole, costs.paid.length, outcome, message]);
  }
  const later = 'There is a lot to read, so CostWire gets the older days on the next syncs.';
  assert.deepEqual(syncs, [[224, 40, 'partial', later], [390, 38, 'ok', undefined], [390, 8, 'ok', undefined]]);
});

test('a day with more than a page counts when both reports have all of it', async () => {
  const range = { from: '2026-11-08', to: '2026-12-22' };
  const large = explorer({ services: 30, most: 20 }); // a day and a half takes a page, and 45 days take 73
  const r = await syncWith(aws, large.routes, { credentials: key, range });
  const days = wholeDays(r, '30.5');
  assert.ok(large.paid.length <= 40, `${large.paid.length} pages`);
  assert.ok(days.length >= 20, `${days.length} days`);
  assert.deepEqual(r.covered.at(-1), { from: '2026-12-03', to: '2026-12-22', state: 'complete', reason: null });
  assert.deepEqual(r.unread, { from: '2026-11-08', to: '2026-12-02' });
  assert.equal(r.gaps.length, 1);
});

test('a page that fails costs the days on it, not the ones already paid for', async () => {
  const range = { from: '2026-11-08', to: '2026-12-22' };
  const costs = explorer({ services: 2, most: 24, fails: (n) => (n === 5 ? reply(503, null) : null) });
  const r = await syncWith(aws, costs.routes, { credentials: key, range });
  assert.equal(costs.paid.length, 5); // not asked again
  // Two pages of each report are there, which end with the 1st of December. More of that day could follow.
  assert.deepEqual(wholeDays(r, '2.5'), eachDay('2026-11-08', '2026-11-30'));
  assert.deepEqual(r.unread, { from: '2026-12-01', to: '2026-12-22' });
  assert.deepEqual(r.gaps.map((g) => [g.what, g.why]), [['costs from 2026-12-01 to 2026-12-22', 'AWS costs: HTTP 503. CostWire tries again on the next sync.']]);
});

test('a missing or malformed amount is reported, never read as zero', async () => {
  const r = await sync(page([day('2026-12-01',
    { Keys: ['111122223333', 'AWS Lambda'], Metrics: { UnblendedCost: { Unit: 'USD' } } },
    { Keys: ['111122223333', 'Amazon Route 53'], Metrics: {} },
    { Keys: ['111122223333', 'Amazon SNS'] },
    group('111122223333', 'AWS Fargate', 'NaN'),
    group('111122223333', 'Amazon SES', '2'))]), page([day('2026-12-02', group('111122223333', 'Tax', ''))]));
  assert.deepEqual(lines(r), [['2026-12-01', '111122223333', 'Amazon SES', 'usage', '2']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-01', 'AWS Lambda', 'amount is missing'],
    ['2026-12-01', 'Amazon Route 53', 'has no readable currency'],
    ['2026-12-01', 'Amazon SNS', 'has no readable currency'],
    ['2026-12-01', 'AWS Fargate', 'amount is not a number'],
    ['2026-12-02', 'Tax', 'amount is empty'],
  ]);
});

test('an answer without its list of days fails instead of reading as no spend', async () => {
  await assert.rejects(sync({ GroupDefinitions: [] }));
});

test('with a tag, costs are split by its values', async () => {
  const r = await sync(page([day('2026-12-01', group('app$harbor', 'AWS Lambda', '1.25'), group('app$us$eu', 'AWS Lambda', '2'), group('app$', 'AWS Lambda', '0.5'))], { DimensionValueAttributes: [] }),
    page([day('2026-12-01', group('app$', 'Tax', '0.3'))], { DimensionValueAttributes: undefined }), { options: { tag: 'app' } });
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.source.ref, e.kind, e.amount]), [
    ['tag', 'harbor', 'usage', '1.25'],
    ['tag', 'us$eu', 'usage', '2'],
    ['none', '', 'usage', '0.5'],
    ['none', '', 'tax', '0.3'],
  ]);
  assert.deepEqual(r.sources.map((s) => [s.kind, s.name]), [['tag', 'harbor'], ['tag', 'us$eu']]);
  for (const call of r.calls.slice(1)) assert.deepEqual(JSON.parse(call.body).GroupBy[0], { Type: 'TAG', Key: 'app' });
  assert.deepEqual([r.gaps, r.identity], [[], { id: '111122223333', label: null }]);

  const none = await sync(page([day('2026-12-01', group('App$', 'AWS Lambda', '3'))]), page([]), { options: { tag: 'App' } });
  assert.deepEqual(none.entries.map((e) => [e.source.kind, e.amount]), [['none', '3']]);
  assert.match(none.gaps[0].why, /No cost has the tag “App”/);
});

test('an account without costs has days of zero, not unknown days', async () => {
  const r = await sync(page([day('2026-12-01'), { TimePeriod: { Start: '2026-12-02', End: '2026-12-03' }, Total: {}, Estimated: true }], { DimensionValueAttributes: [] }));
  assert.deepEqual([r.entries, r.gaps, r.rejected], [[], [], []]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
});

test('checking a key asks nothing that AWS charges for', async () => {
  assert.deepEqual(await checkWith(aws, [[STS, user]], { credentials: key }), { identity: { id: '111122223333' }, warnings: [] });
  const root = await checkWith(aws, [[STS, caller('arn:aws:iam::111122223333:root')]], { credentials: key });
  assert.match(root.warnings[0], /root user/);
  await assert.rejects(checkWith(aws, [[STS, reply(200, null, { text: '<html>hello</html>' })]], { credentials: key }), (err) => err.kind === 'bad_response');
});

test('a key that AWS does not accept never reaches a paid request', async () => {
  const xml = (code) => `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>${code}</Code><Message>No.</Message></Error></ErrorResponse>`;
  for (const [status, code] of [[403, 'UnrecognizedClientException'], [403, 'SignatureDoesNotMatch'], [400, 'RequestExpired']]) {
    // There is no route for costs: asking for them would fail this test.
    await assert.rejects(syncWith(aws, [[STS, reply(status, null, { text: xml(code) })]], { credentials: key }), (err) => {
      assert.equal(err.status, status);
      assert.match(aws.explain(err), /does not accept this key.*clock/);
      return true;
    });
  }
});

test('a sign-in that AWS has no time for is tried again, and says nothing against the key', async () => {
  const busy = reply(400, null, { text: '<ErrorResponse><Error><Type>Sender</Type><Code>ThrottlingException</Code><Message>Rate exceeded</Message></Error></ErrorResponse>' });
  let asked = 0;
  const r = await syncWith(aws, [[STS, () => (++asked === 1 ? busy : user)], [COSTS, page([])]], { credentials: key });
  assert.deepEqual([asked, r.identity.id], [2, '111122223333']);
  asked = 0;
  await assert.rejects(syncWith(aws, [[STS, () => (asked++, busy)]], { credentials: key }), (err) => {
    assert.match(aws.explain(err), /too many requests/);
    assert.equal(err.kind, 'unavailable');
    return true;
  });
  assert.equal(asked, 4);
});

test('refusals say what to do', async () => {
  const cases = [
    [400, { __type: 'AccessDeniedException', Message: 'User: arn:aws:iam::111122223333:user/costwire is not authorized to perform: ce:GetCostAndUsage' }, /policy that allows ce:GetCostAndUsage/],
    [403, { __type: 'com.amazon.coral.service#AccessDeniedException', Message: 'no' }, /policy that allows ce:GetCostAndUsage/],
    [401, { __type: 'NotAuthorized' }, /policy that allows ce:GetCostAndUsage/],
    [400, { __type: 'com.amazonaws.costexplorer#DataUnavailableException:http://internal.amazon.com/coral/' }, /no cost data ready/],
    [400, { __type: 'LimitExceededException' }, /too many Cost Explorer requests/],
    [400, { __type: 'ThrottlingException' }, /too many Cost Explorer requests/],
    [400, { __type: 'BillExpirationException', Message: 'The requested report expired.' }, /^AWS costs: The requested report expired\.$/],
    [500, { __type: 'InternalFailure' }, null],
  ];
  for (const [status, body, advice] of cases) {
    let asked = 0;
    const refuse = () => { asked++; return reply(status, body); };
    await assert.rejects(syncWith(aws, [[STS, user], [COSTS, refuse]], { credentials: key, attempts: 1 }), (err) => {
      if (advice) assert.match(aws.explain(err), advice);
      else assert.equal(aws.explain(err), null);
      return true;
    });
    assert.equal(asked, 1); // the second report is not paid for
  }
});

test('recognizes an access key ID, and the wrong kinds', () => {
  const { looksLike, problem } = aws.credential;
  assert.ok(looksLike('AKIAIOSFODNN7EXAMPLE'));
  for (const text of ['ASIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE2', 'akiaiosfodnn7example', key.secretAccessKey, '']) assert.equal(looksLike(text), false);
  assert.equal(problem(key), null);
  assert.match(problem({ ...key, accessKeyId: 'ASIAIOSFODNN7EXAMPLE' }), /temporary key/);
  assert.match(problem({ accessKeyId: key.secretAccessKey, secretAccessKey: key.accessKeyId }), /starts with AKIA/);
});
