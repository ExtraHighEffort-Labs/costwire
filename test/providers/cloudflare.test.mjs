import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import cloudflare from '../../src/providers/cloudflare.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const ACCOUNT = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const OTHER = 'ffffffffffffffff0000000000000000';
const API = 'GET https://api.cloudflare.com/client/v4';
const ok = (result, more = {}) => ({ success: true, errors: [], messages: [], result, ...more });
const refused = (status, message) => reply(status, { success: false, errors: [{ code: 10000, message }], messages: [], result: null });

// One row of the usage report, with the fields Cloudflare documents.
const row = (day, ServiceName, BilledCost, more = {}) => ({
  BilledCost,
  BillingAccountId: ACCOUNT,
  BillingAccountName: 'Harbor',
  BillingCurrency: 'USD',
  BillingPeriodStart: '2026-12-14T00:00:00Z',
  ChargeCategory: 'Usage',
  ChargePeriodStart: `${day}T00:00:00Z`,
  ChargePeriodEnd: `${day}T23:59:59Z`,
  ContractedCost: BilledCost,
  ServiceFamilyName: ServiceName.split(' ')[0],
  ServiceName,
  SubscriptionId: 'SUB1',
  ...more,
});
const harbor = { ZoneId: 'zone_1', ZoneName: 'harbor.example' };
const paygo = (more = {}) => ({ covered: true, subscriptions: [{ id: 'SUB1', start_timestamp: '2025-03-14T09:30:00Z', billing_cycle_anchor_timestamp: '2025-03-14T00:00:00Z' }], ...more });
const plan = (public_name, price, start, more = {}) => ({
  id: 'sub_1', state: 'Paid', price, currency: 'USD', frequency: 'monthly', current_period_start: `${start}T12:20:00Z`, rate_plan: { id: 'plan', public_name }, zone: { id: null, name: null }, ...more,
});
// Answers with the rows of the billing cycle that was asked for.
const usage = (...rows) => ({ url }) => {
  const [from, to] = ['from', 'to'].map((name) => url.searchParams.get(name));
  return ok(rows.filter((r) => {
    const day = r.ChargePeriodStart?.slice(0, 10) ?? '2026-12-22';
    return day >= from && day <= to;
  }));
};

const noCredit = ok({ eligible: false, has_record: false });
const routes = ({ accounts = ok([{ id: ACCOUNT, name: 'Harbor' }]), info = ok(paygo()), rows = usage(), plans = ok([]), credit = noCredit, limits = ok([]) } = {}) => [
  [`${API}/accounts`, accounts],
  [`${API}/accounts/${ACCOUNT}/billable-usage/info`, info],
  [`${API}/accounts/${ACCOUNT}/billable-usage`, rows],
  [`${API}/accounts/${ACCOUNT}/subscriptions`, plans],
  [`${API}/accounts/${ACCOUNT}/billing/credits`, credit],
  [`${API}/accounts/${ACCOUNT}/billing/spend-policies`, limits],
];
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);
const spans = (r) => r.covered.map((c) => [c.from, c.to, c.state]);

test('reads usage and plan prices to the last digit', async () => {
  const r = await syncWith(cloudflare, routes({
    rows: usage(
      row('2026-11-30', 'Workers Standard', 9), // before the days asked for
      row('2026-12-13', 'Workers Standard', 0.75),
      row('2026-12-14', 'Workers Standard', 0.1234567),
      row('2026-12-14', 'Workers CPU time', 0), // inside the free allowance
      row('2026-12-15', 'R2 Storage', 1.05, { ZoneId: null, ZoneName: null }),
      row('2026-12-15', 'Argo Smart Routing', 0.1, harbor),
      row('2026-12-16', 'Something new', 0.02, { ServiceFamilyName: undefined }),
    ),
    plans: ok([
      plan('Workers Paid', 5, '2026-12-14'),
      plan('Pro Plan', 25, '2026-12-20', { zone: { id: 'zone_1', name: 'harbor.example' } }),
      plan('Free Plan', 0, '2026-12-14', { zone: { id: 'zone_2', name: 'papercrane.example' } }),
    ]),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-13', 'Workers', 'Workers Standard', 'usage', '0.75'],
    ['2026-12-14', 'Workers', 'Workers Standard', 'usage', '0.1234567'],
    ['2026-12-15', 'R2', 'R2 Storage', 'usage', '1.05'],
    ['2026-12-15', 'zone_1', 'Argo Smart Routing', 'usage', '0.1'],
    ['2026-12-16', '', 'Something new', 'usage', '0.02'],
    ['2026-12-14', '', 'Workers Paid', 'fee', '5'],
    ['2026-12-20', 'zone_1', 'Pro Plan', 'fee', '25'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['service', 'Workers', 'Workers'], ['service', 'R2', 'R2'], ['domain', 'zone_1', 'harbor.example']]);
  assert.deepEqual(r.identity, { id: ACCOUNT, label: 'Harbor' });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual([r.gaps, r.rejected, r.readings], [[], [], []]);
});

test('gives no quantity, because it may include what is free', async () => {
  const more = { ConsumedQuantity: 150000, ConsumedUnit: 'GB-months', PricingQuantity: 150000, PricingUnit: 'Count', CumulatedPricingQuantity: 4500000 };
  const r = await syncWith(cloudflare, routes({ rows: usage(row('2026-12-15', 'Workers Standard', 0.75, more)) }));
  assert.deepEqual(r.entries.map((e) => [e.amount, e.quantity, e.measure]), [['0.75', null, null]]);
  assert.equal(cloudflare.can.counts, undefined);
});

test('asks for one billing cycle at a time, as the documentation describes', async () => {
  const r = await syncWith(cloudflare, routes());
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer test-token-not-a-real-credential'));
  assert.deepEqual(r.calls.map((c) => `${c.url.pathname}${c.url.search}`), [
    '/client/v4/accounts?page=1&per_page=50',
    `/client/v4/accounts/${ACCOUNT}/billable-usage/info`,
    `/client/v4/accounts/${ACCOUNT}/billable-usage?from=2026-12-14&to=2026-12-22`, // the one that still runs
    `/client/v4/accounts/${ACCOUNT}/billable-usage?from=2026-11-14&to=2026-12-14`, // with a day more, in case the last one is left out
    `/client/v4/accounts/${ACCOUNT}/subscriptions?page=1&per_page=50`,
    `/client/v4/accounts/${ACCOUNT}/billing/credits`,
    `/client/v4/accounts/${ACCOUNT}/billing/spend-policies`,
  ]);
});

test('a cycle that begins on the 31st begins on the last day of a shorter month, and is asked for with a 31st in it', async () => {
  const subscriptions = [
    { id: 'OLD', start_timestamp: '2024-05-03T00:00:00Z', billing_cycle_anchor_timestamp: '2024-05-03T00:00:00Z', end_timestamp: '2025-01-31T00:00:00Z' },
    { id: 'NEW', start_timestamp: '2025-01-31T00:00:00Z', billing_cycle_anchor_timestamp: '2025-01-31T00:00:00Z' },
  ];
  const r = await syncWith(cloudflare, routes({ info: ok(paygo({ subscriptions })) }), { range: { from: '2026-09-15', to: '2026-12-22' } });
  assert.deepEqual(r.calls.filter((c) => c.url.searchParams.has('from')).map((c) => [c.url.searchParams.get('from'), c.url.searchParams.get('to')]), [
    ['2026-10-31', '2026-12-22'], ['2026-09-30', '2026-11-30'], ['2026-08-31', '2026-10-31'], ['2026-07-31', '2026-09-30'],
  ]);
});

test('the last day of a cycle counts once, whether Cloudflare includes the day it is asked up to or not', async () => {
  const days = Array.from({ length: 69 }, (_, i) => new Date(Date.UTC(2026, 9, 14 + i)).toISOString().slice(0, 10)); // Oct 14 to Dec 21
  for (const includes of [true, false]) {
    const answer = ({ url }) => {
      const [from, to] = ['from', 'to'].map((name) => url.searchParams.get(name));
      return ok(days.filter((d) => d >= from && (includes ? d <= to : d < to)).map((d) => row(d, 'Workers Standard', 1)));
    };
    const r = await syncWith(cloudflare, routes({ rows: answer }), { range: { from: '2026-10-14', to: '2026-12-22' } });
    assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), days.map((d) => [d, '1']));
  }
});

test('a second subscription with a later billing day is not left out of the current cycle', async () => {
  const subscriptions = [
    { id: 'OLD', start_timestamp: '2025-02-25T00:00:00Z', billing_cycle_anchor_timestamp: '2025-02-25T00:00:00Z' },
    { id: 'NEW', start_timestamp: '2025-03-10T00:00:00Z', billing_cycle_anchor_timestamp: '2025-03-10T00:00:00Z' },
  ];
  // Like Cloudflare: nothing for a subscription whose billing day is not among the dates asked for.
  const rows = [row('2026-12-05', 'R2 Storage', 1, { SubscriptionId: 'OLD' }), row('2026-12-12', 'R2 Storage', 2, { SubscriptionId: 'OLD' }), row('2026-12-12', 'Workers Standard', 4, { SubscriptionId: 'NEW' })];
  const billing = { OLD: 25, NEW: 10 };
  const answer = ({ url }) => {
    const [from, to] = ['from', 'to'].map((name) => url.searchParams.get(name));
    const has = (n) => ['10', '11', '12'].some((m) => { const d = `2026-${m}-${String(n).padStart(2, '0')}`; return d >= from && d <= to; });
    return ok(rows.filter((r) => has(billing[r.SubscriptionId]) && r.ChargePeriodStart.slice(0, 10) >= from && r.ChargePeriodStart.slice(0, 10) <= to));
  };
  const r = await syncWith(cloudflare, routes({ info: ok(paygo({ subscriptions })), rows: answer }));
  assert.deepEqual(lines(r).map(([d, , item, , amount]) => [d, item, amount]), [['2026-12-05', 'R2 Storage', '1'], ['2026-12-12', 'R2 Storage', '2'], ['2026-12-12', 'Workers Standard', '4']]);
});

test('days a plan was billed on before are known in part, because CostWire does not read them', async () => {
  const more = {
    rows: usage(row('2026-07-20', 'Workers Standard', 1), row('2026-10-20', 'Workers Standard', 2)),
    plans: ok([plan('Workers Paid', 5, '2026-12-14'), plan('Load Balancing', 15, '2026-10-02', { frequency: 'quarterly' })]),
  };
  const long = await syncWith(cloudflare, routes(more), { range: { from: '2026-08-01', to: '2026-12-22' } });
  assert.deepEqual(lines(long), [
    ['2026-10-20', 'Workers', 'Workers Standard', 'usage', '2'],
    ['2026-12-14', '', 'Workers Paid', 'fee', '5'],
    ['2026-10-02', '', 'Load Balancing', 'purchase', '15'],
  ]);
  assert.deepEqual(spans(long), [
    ['2026-08-01', '2026-12-22', 'complete'],
    ['2026-11-14', '2026-11-14', 'partial'],
    ['2026-10-14', '2026-10-14', 'partial'],
    ['2026-09-14', '2026-09-14', 'partial'],
    ['2026-08-14', '2026-08-14', 'partial'],
  ]);
  assert.deepEqual(long.gaps.map((g) => g.what), ['earlier plan fees']);

  // On later syncs those days are in the ledger already. A partial answer does not replace them.
  const short = await syncWith(cloudflare, routes(more), { range: { from: '2026-11-10', to: '2026-12-22' } });
  assert.deepEqual(spans(short), [['2026-11-10', '2026-12-22', 'complete'], ['2026-11-14', '2026-11-14', 'partial']]);
  assert.deepEqual(short.gaps, []);
});

test('weekly and yearly plans step back by their own period, and a yearly one is not expected next month', async () => {
  const r = await syncWith(cloudflare, routes({ plans: ok([plan('Weekly', 2, '2026-12-18', { frequency: 'weekly' }), plan('Yearly', 240, '2026-12-05', { frequency: 'yearly' })]) }));
  assert.deepEqual(lines(r), [['2026-12-18', '', 'Weekly', 'fee', '2'], ['2026-12-05', '', 'Yearly', 'purchase', '240']]);
  assert.deepEqual(spans(r), [['2026-12-01', '2026-12-22', 'complete'], ['2026-12-11', '2026-12-11', 'partial'], ['2026-12-04', '2026-12-04', 'partial']]);
});

test('only plans whose period was billed are counted', async () => {
  const r = await syncWith(cloudflare, routes({ plans: ok([
    plan('Paid', 1, '2026-12-14'),
    plan('Unpaid', 2, '2026-12-14', { state: 'AwaitingPayment' }),
    plan('Ended', 4, '2026-12-14', { state: 'Cancelled' }),
    ...['Trial', 'Provisioned', 'Failed', 'Expired'].map((state) => plan(state, 100, '2026-12-14', { state })),
  ]) }));
  assert.deepEqual(r.entries.map((e) => [e.item, e.amount]), [['Paid', '1'], ['Unpaid', '2'], ['Ended', '4']]);
});

test('a plan in a state Cloudflare does not explain is not counted, and that is said', async () => {
  const read = (...states) => syncWith(cloudflare, routes({ plans: ok(states.map((state) => plan('Pro Plan', 25, '2026-12-05', { state }))) }));
  for (const state of ['Provisioned', 'Expired', 'Something new', undefined]) {
    const r = await read(state);
    assert.deepEqual([r.entries, spans(r)], [[], [['2026-12-01', '2026-12-22', 'complete'], ['2026-12-05', '2026-12-05', 'partial']]]);
    assert.deepEqual(r.gaps.map((g) => [g.what, Boolean(g.minor)]), [['Pro Plan, $25 from 2026-12-05', false]]);
    assert.match(r.gaps[0].why, new RegExp(`"${state}"`));
  }
  const free = await read('Trial', 'Failed');
  assert.deepEqual([free.entries, free.gaps, spans(free)], [[], [], [['2026-12-01', '2026-12-22', 'complete']]]);
  const old = await syncWith(cloudflare, routes({ plans: ok([plan('Pro Plan', 25, '2026-08-05', { state: 'Expired' }), plan('Free Plan', 0, '2026-12-05', { state: 'Provisioned' })]) }));
  assert.deepEqual([old.gaps, spans(old)], [[], [['2026-12-01', '2026-12-22', 'complete']]], 'from before the days asked for, or free');
});

test('history starts with the first billing cycle that has usage, or with an earlier fee', async () => {
  const range = { from: '2025-12-23', to: '2026-12-22' };
  const rows = usage(row('2026-09-20', 'Workers Standard', 1.5));
  const late = await syncWith(cloudflare, routes({ rows }), { range });
  assert.deepEqual(spans(late), [['2026-09-14', '2026-12-22', 'complete']]); // the cycle, not the row
  assert.equal(late.calls.filter((c) => c.url.searchParams.has('from')).length, 13);

  // A fee from before that still counts. What was used up to then is not known.
  const yearly = await syncWith(cloudflare, routes({ rows, plans: ok([plan('Pro Plan', 240, '2026-03-05', { frequency: 'yearly' })]) }), { range });
  assert.deepEqual(lines(yearly), [['2026-09-20', 'Workers', 'Workers Standard', 'usage', '1.5'], ['2026-03-05', '', 'Pro Plan', 'purchase', '240']]);
  assert.deepEqual(spans(yearly), [['2026-03-05', '2026-09-13', 'partial'], ['2026-09-14', '2026-12-22', 'complete']]);

  // No usage at all: the last two cycles are known to be free, older ones may just be gone.
  const none = await syncWith(cloudflare, routes(), { range });
  assert.deepEqual([none.entries, spans(none)], [[], [['2026-11-14', '2026-12-22', 'complete']]]);
});

test('a missing or malformed amount or date is rejected, never read as zero', async () => {
  const r = await syncWith(cloudflare, routes({
    rows: usage(row('2026-12-15', 'Workers Standard', null), row('2026-12-16', 'R2 Storage', 'n/a'), row('2026-12-17', 'R2 Storage', 1, { BillingCurrency: null }), row('2026-12-18', 'D1 Rows', 1, { ChargePeriodStart: null }), row('2026-12-19', 'D1 Rows', 1)),
    plans: ok([plan('Workers Paid', undefined, '2026-12-14'), plan('Pro Plan', 25, '2026-12-14', { current_period_start: null })]),
  }));
  assert.deepEqual(lines(r), [['2026-12-19', 'D1', 'D1 Rows', 'usage', '1']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-15', 'Workers Standard', 'amount is missing'],
    ['2026-12-16', 'R2 Storage', 'amount is not a number'],
    ['2026-12-17', 'R2 Storage', 'has no readable currency'],
    [null, 'D1 Rows', 'has no readable date'],
    ['2026-12-14', 'Workers Paid', 'amount is missing'],
    [null, 'Pro Plan', 'has no readable date'],
  ]);
});

test('reads every page of plans, and says so when it stops', async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => plan(`Plan ${i}`, 1, '2026-12-14'));
  const two = await syncWith(cloudflare, routes({ plans: ({ url }) => ok(url.searchParams.get('page') === '1' ? many(50) : [plan('Last one', 7, '2026-12-20')]) }));
  assert.equal(two.entries.length, 51);
  assert.deepEqual([two.entries.at(-1).item, two.entries.at(-1).amount, two.gaps], ['Last one', '7', []]);

  const endless = await syncWith(cloudflare, routes({ plans: ok(many(50)) }));
  assert.equal(endless.calls.filter((c) => c.url.pathname.endsWith('/subscriptions')).length, 20);
  assert.deepEqual([spans(endless), endless.gaps.map((g) => g.what)], [[['2026-12-01', '2026-12-22', 'partial']], ['some plans']]);
});

const down = refused(500, 'An unexpected server error occurred.');

test('an old billing cycle that fails is asked for again, and the newest has to work', async () => {
  const range = { from: '2026-09-14', to: '2026-12-22' };
  const rows = [row('2026-09-20', 'Workers Standard', 1), row('2026-10-20', 'Workers Standard', 2), row('2026-12-20', 'Workers Standard', 4)];
  const broken = (cycle) => ({ url }) => (url.searchParams.get('from') === cycle ? down : usage(...rows)({ url }));
  const plans = ok([plan('Workers Paid', 5, '2026-10-25', { frequency: 'yearly' })]);
  const r = await syncWith(cloudflare, routes({ rows: broken('2026-10-14'), plans }), { range });
  assert.deepEqual(lines(r).map(([day, , item]) => [day, item]), [['2026-09-20', 'Workers Standard'], ['2026-12-20', 'Workers Standard'], ['2026-10-25', 'Workers Paid']]);
  assert.deepEqual(spans(r), [['2026-09-14', '2026-10-13', 'complete'], ['2026-11-14', '2026-12-22', 'complete'], ['2026-10-25', '2026-10-25', 'partial']]);
  assert.deepEqual([r.unread, r.gaps.map((g) => [g.what, Boolean(g.minor)])], [{ from: '2026-10-14', to: '2026-11-13' }, [['costs from 2026-10-14 to 2026-11-13', false]]]);

  const next = await syncWith(cloudflare, routes({ rows: usage(...rows), plans }), { range: { from: '2026-11-18', to: '2026-12-22' }, older: r.unread });
  assert.deepEqual(lines(next).map(([day, , item]) => [day, item]), [['2026-10-20', 'Workers Standard'], ['2026-12-20', 'Workers Standard'], ['2026-10-25', 'Workers Paid']]);
  assert.deepEqual([spans(next), next.unread], [[['2026-10-14', '2026-11-13', 'complete'], ['2026-11-18', '2026-12-22', 'complete']], null]);
  await assert.rejects(syncWith(cloudflare, routes({ rows: broken('2026-12-14') }), { range }), { kind: 'unavailable' });
});

test('without the plans what was used still counts, and all days are read again for their fees', async () => {
  const rows = usage(row('2026-12-15', 'Workers Standard', 1));
  const second = ({ url }) => (url.searchParams.get('page') === '1' ? ok(Array.from({ length: 50 }, () => plan('Pro Plan', 25, '2026-12-05'))) : down);
  for (const plans of [down, second]) {
    const r = await syncWith(cloudflare, routes({ rows, plans }));
    assert.deepEqual([lines(r).length, spans(r), r.unread], [1, [['2026-12-01', '2026-12-22', 'partial']], { from: '2026-12-01', to: '2026-12-22' }]);
    assert.deepEqual(r.gaps.map((g) => [g.what, Boolean(g.minor)]), [['plan fees', false]]);
  }
});

test('credit and limits that fail never cost you the charges', async () => {
  const r = await syncWith(cloudflare, routes({ rows: usage(row('2026-12-15', 'Workers Standard', 1)), credit: down, limits: down }));
  assert.deepEqual([lines(r).length, r.gaps.map((g) => [g.what, g.minor])], [1, [['credit left', true], ['spending limits', true]]]);
});

test('from sync to sync: a fee stays when its plan has ended, and goes when its payment failed', async (t) => {
  let plans = [];
  const app = testApp({ now: '2026-10-02T12:00:00Z', transport: (...args) => transport(routes({ info: ok(paygo({ subscriptions: [] })), plans: ok(plans) }))(...args) });
  t.after(() => app.close());
  const zone = { id: 'zone_1', name: 'harbor.example' };
  const read = async (at, ...list) => {
    plans = list;
    app.at(at);
    if (at === '2026-10-02T12:00:00Z') await connect(app, { provider: 'cloudflare', values: { token: 'test-token-not-a-real-credential' }, name: 'Cloudflare' });
    await runSync(app);
    return spent(app, { from: '2026-09-01', to: at.slice(0, 10) });
  };
  const pro = (start, more = {}) => plan('Pro Plan', 25, start, { zone, ...more });
  assert.equal(await read('2026-10-02T12:00:00Z', pro('2026-09-25')), '25');
  assert.equal(await read('2026-10-30T12:00:00Z', pro('2026-10-25')), '50');
  assert.equal(await read('2026-12-20T12:00:00Z', pro('2026-11-25')), '75');
  assert.equal(await read('2026-12-28T12:00:00Z', plan('Free Plan', 0, '2026-12-25', { zone })), '75');
  assert.equal(await read('2026-12-30T12:00:00Z', pro('2026-12-29', { state: 'AwaitingPayment' })), '100');
  assert.equal(await read('2027-01-08T12:00:00Z', pro('2026-12-29', { state: 'Failed' })), '75');
});

test('an account without a usage report still shows its plans', async () => {
  const info = ok(paygo({ covered: false, subscriptions: [] }));
  const r = await syncWith(cloudflare, routes({ info, plans: ok([plan('Business Plan', 250, '2026-12-14')]) }));
  assert.deepEqual(lines(r), [['2026-12-14', '', 'Business Plan', 'fee', '250']]);
  assert.deepEqual(spans(r), [['2026-12-14', '2026-12-22', 'partial']]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['usage charges']);

  const nothing = await syncWith(cloudflare, routes({ info }));
  assert.deepEqual([nothing.entries, nothing.covered], [[], []]);
  assert.match((await checkWith(cloudflare, routes({ info }))).warnings[0], /pay-as-you-go/);
});

test('an account that never bought anything is known to be free', async () => {
  const r = await syncWith(cloudflare, routes({ info: ok(paygo({ subscriptions: [] })), plans: ok(null) })); // null: no plans
  assert.deepEqual([r.entries, r.sources, r.gaps], [[], [], []]);
  assert.deepEqual(spans(r), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.ok(!r.calls.some((c) => c.url.pathname.endsWith('/billable-usage'))); // no billing cycle to ask for
});

test('credit is cents, and credit that expired is not shown', async () => {
  const left = (more) => syncWith(cloudflare, routes({ credit: ok({ has_record: true, eligible: true, currency: 'USD', original_amount_cents: 500000, valid_to: '2027-06-30T00:00:00Z', ...more }) }));
  const some = await left({ confirmed_balance_cents: 412005 });
  assert.deepEqual(some.readings.map((x) => [x.label, x.unit, x.amount]), [['Credit', 'USD', '4120.05']]);
  assert.deepEqual((await left({ confirmed_balance_cents: 0 })).readings.map((x) => x.amount), ['0']);
  assert.deepEqual((await left({ confirmed_balance_cents: 412005, valid_to: '2026-12-01T00:00:00Z' })).readings, []); // expired
  const later = await left({ confirmed_balance_cents: 412005, valid_from: '2027-01-01T00:00:00Z' });
  assert.deepEqual([later.readings, later.gaps], [[], [{ what: 'credit', why: 'It is valid from 2027-01-01 on, so it does not count yet.', minor: true }]]);
  assert.equal((await left({ confirmed_balance_cents: 412005, valid_from: '2026-12-22T00:00:00Z' })).readings.length, 1);
  const unreadable = await left({});
  assert.deepEqual([unreadable.readings, unreadable.rejected.map((x) => [x.what, x.why])], [[], [['balance', 'amount is missing']]]);
});

test('credit may be refused, or missing, without losing the costs', async () => {
  const rows = usage(row('2026-12-15', 'Workers Standard', 1));
  const denied = await syncWith(cloudflare, routes({ rows, credit: refused(403, 'Authentication error') }));
  assert.deepEqual([denied.entries.length, denied.readings, denied.gaps.map((g) => [g.what, g.minor])], [1, [], [['credit left', true]]]);
  const nothing = await syncWith(cloudflare, routes({ rows, credit: ok(null) }));
  assert.deepEqual([nothing.entries.length, nothing.readings, nothing.gaps], [1, [], []]);
});

// A spending limit or email alert, with the fields Cloudflare documents.
const policy = (id, more = {}, state = {}) => ({
  id, account_id: 1234567, name: `Policy ${id}`, product_id: 'workers', enabled: true, threshold_cents: 5000, action: 'usage_block', notification_email: '', version: 1,
  current_state: { status: 'below_limit', balance_cents: 0, billing_period_start: '2026-12-14T00:00:00Z', billing_period_end: '2027-01-14T00:00:00Z', evaluated_at: '2026-12-22T14:55:00Z', enforcement: null, ...state },
  ...more,
});

test('spending limits are cents, and say whether the product stops or someone gets an email', async () => {
  const r = await syncWith(cloudflare, routes({ limits: ok([
    policy('a', { name: 'Workers cap' }, { balance_cents: 4125 }),
    policy('b', { name: 'Early warning', product_id: 'durable_objects', threshold_cents: 1999, action: 'notification' }, { balance_cents: 2001, status: 'limit_reached' }),
    policy('c', { enabled: false }, { status: 'disabled' }),
  ]) }));
  assert.deepEqual(r.quotas, [
    { id: 'spend_policy:a', label: 'Workers cap', used: 41.25, limit: 50, unit: 'USD', period: 'billing period', resetsAt: '2027-01-14T00:00:00.000Z', spend: true, covers: 'spending on Workers', after: 'stops' },
    { id: 'spend_policy:b', label: 'Early warning', used: 20.01, limit: 19.99, unit: 'USD', period: 'billing period', resetsAt: '2027-01-14T00:00:00.000Z', spend: true, covers: 'spending on Durable Objects', after: 'notice' },
  ]);
  assert.deepEqual(r.gaps, []);
});

test('an unknown amount is not an unused limit, and limits never cost you the rest', async () => {
  const rows = usage(row('2026-12-15', 'Workers Standard', 1));
  const seen = async (limits) => {
    const r = await syncWith(cloudflare, routes({ rows, limits }));
    return [r.entries.length, r.quotas.map((q) => q.id), r.gaps.map((g) => [g.what, g.minor])];
  };
  const unknown = ok([policy('a', {}, { status: 'unavailable', balance_cents: null }), policy('b', { current_state: undefined }), policy('c')]);
  assert.deepEqual(await seen(unknown), [1, ['spend_policy:c'], [['how much of a spending limit is used', true]]]);
  assert.deepEqual(await seen(refused(403, 'Missing permission')), [1, [], [['spending limits', true]]]);
  assert.deepEqual(await seen(ok({ policies: [] })), [1, [], [['spending limits', true]]]); // another shape than documented
  assert.deepEqual(await seen(refused(404, 'Not found')), [1, [], []]); // this account cannot have limits yet
});

test('when the token sees several accounts, the user says which one', async () => {
  const accounts = ok([{ id: ACCOUNT, name: 'Harbor' }, { id: OTHER, name: 'Papercrane' }]);
  await assert.rejects(checkWith(cloudflare, routes({ accounts })), new RegExp(`several accounts: Harbor \\(${ACCOUNT}\\), Papercrane \\(${OTHER}\\)`));
  assert.deepEqual((await checkWith(cloudflare, routes({ accounts }), { options: { account: ` ${ACCOUNT} ` } })).identity, { id: ACCOUNT, label: 'Harbor' });
  await assert.rejects(checkWith(cloudflare, routes({ accounts }), { options: { account: 'Harbor' } }), /not an account ID/);
});

test('a token that cannot list accounts works with an account ID', async () => {
  const accounts = refused(403, 'Forbidden');
  await assert.rejects(checkWith(cloudflare, routes({ accounts })), /enter your account ID/);
  const r = await syncWith(cloudflare, routes({ accounts, rows: usage(row('2026-12-15', 'Workers Standard', 1)) }), { options: { account: ACCOUNT } });
  assert.deepEqual([r.identity, r.entries.length], [{ id: ACCOUNT, label: null }, 1]);
});

test('a refused token is explained', async () => {
  const failing = async (more) => {
    const err = await syncWith(cloudflare, routes(more)).catch((e) => e);
    return [err.kind, cloudflare.explain(err)];
  };
  const unauthorized = await failing({ accounts: refused(401, 'Invalid API Token') });
  assert.equal(unauthorized[0], 'auth');
  assert.match(unauthorized[1], /did not accept this token/);
  const forbidden = await failing({ info: refused(403, 'Authentication error') });
  assert.equal(forbidden[0], 'permission');
  assert.match(forbidden[1], /Billing with access level Read/);
  // Plans are part of the bill: without them the sync fails instead of showing too little.
  assert.equal((await failing({ plans: refused(403, 'Authentication error') }))[0], 'permission');
  assert.deepEqual(await failing({ rows: { success: false, errors: [{ message: 'Something broke' }] } }), ['bad_response', null]);
  assert.deepEqual(await failing({ rows: ok({}) }), ['bad_response', null]);
});

test('knows its own tokens, and the key that can do everything', () => {
  const { looksLike, problem } = cloudflare.credential;
  assert.ok(looksLike(`cfut_${'a1B2'.repeat(12)}`) && looksLike(`cfat_${'a1B2'.repeat(12)}`));
  assert.ok(!looksLike(`cfk_${'a1B2'.repeat(12)}`) && !looksLike('a1b2'.repeat(10)));
  assert.match(problem({ token: `cfk_${'a1B2'.repeat(12)}` }), /Global API Key/);
  assert.equal(problem({ token: 'a1b2'.repeat(10) }), null); // tokens from before 2026 have no prefix
});
