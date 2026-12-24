import assert from 'node:assert/strict';
import test from 'node:test';
import supabase from '../../src/providers/supabase.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'https://api.supabase.com';
const ORG = '/v2/organizations/acme-slug';
const credentials = { token: 'sbp_fc-not-a-real-credential' };
const invoice = (invoice_date, amount_due, over = {}) => ({
  type: 'invoice',
  id: `in_${invoice_date}_${amount_due}`,
  attributes: {
    invoice_number: 'EXAMPLE-0001', status: 'paid', invoice_date, due_date: invoice_date, subtotal: 'not read', total: 'not read', amount_due,
    prepaid_credits_applied: '0.00', amount_refunded: '0.00', credit_notes_applied: '0.00', payment_attempted: true, payment_is_processing: false, payment_details: null, ...over,
  },
});
const CARD = { type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2028 } };
const page = (data, next = null) => ({ data, links: { prev: null, next } });
const refused = (status, code = 'forbidden') => reply(status, { error: { code, message: 'Forbidden action' } });

const rate = (meter, variant, name, base_units, price, included = null) => ({
  meter, variant, display_name: `${meter} ${variant ?? ''}`.trim(), unit: { name, base_units }, price, included, discounts: [], overage_behaviour: 'billed', effective_to: null,
});
const plan = (over = {}) => ({
  data: {
    type: 'billing_subscription',
    id: 'acme-slug',
    attributes: {
      billing_cycle: { start: '2026-12-06T00:00:00Z', end: '2027-01-06T00:00:00Z' }, plan: { id: 'pro', name: 'Pro' }, billed_via: 'platform', net_terms: 0,
      rates: [], fees: [], discounts: [], minimums: [], ...over,
    },
  },
});
const meter = (id, quantity, variants = []) => ({ data: { type: 'organization_usage_meter', id, attributes: { granularity: 'day', aggregation: 'sum', summary: { quantity, breakdown: [], variants }, buckets: [] } } });

const routes = (over = {}) => Object.entries({
  'GET /v1/organizations': [{ id: 'acme-slug', slug: 'acme-slug', name: 'Acme' }],
  [`GET ${ORG}/billing/invoices`]: page([]),
  [`GET ${ORG}/billing/subscription`]: plan(),
  [`GET ${ORG}/projects`]: page([]),
  ...over,
}).map(([line, answer]) => [line.replace(' ', ` ${API}`), answer]);

const sync = (over, options) => syncWith(supabase, routes(over), { credentials, ...options });
const lines = (r) => r.entries.map((e) => [e.day, e.item, e.kind, e.amount]);
const asked = (r, path) => r.calls.filter((c) => c.url.pathname === path);
const YEAR = { range: { from: '2025-11-18', to: '2026-12-22' } };

test('puts every invoice on the day it was issued, to the cent', async () => {
  const r = await sync({
    [`GET ${ORG}/billing/invoices`]: page([
      invoice('2026-12-06T00:00:00Z', '47.53', { status: 'open' }),
      invoice('2026-11-06T00:00:00.000+00:00', '35.00'),
      invoice('2026-10-06T00:00:00Z', '312.40', { status: 'void' }),
    ]),
  }, YEAR);
  assert.deepEqual(lines(r), [['2026-12-06', 'Invoice', 'fee', '47.53'], ['2026-11-06', 'Invoice', 'fee', '35']]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported' && e.source.kind === 'none'));
  assert.deepEqual(r.identity, { id: 'acme-slug', label: 'Acme' });
  assert.deepEqual(r.covered, [{ from: '2025-11-18', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.sources, r.quotas, r.resources, r.gaps, r.rejected], [[], [], [], [], []]);
});

test('an invoice counts at what was charged: credits, a balance and credit notes are off it already', async () => {
  const r = await sync({
    [`GET ${ORG}/billing/invoices`]: page([
      // $45 of which prepaid credits paid $20, then one they paid in full. Buying them made an
      // invoice of its own, so counting them here would count them twice.
      invoice('2026-12-06T00:00:00Z', '25.00', { prepaid_credits_applied: '20.00' }),
      invoice('2026-11-06T00:00:00Z', '0.00', { prepaid_credits_applied: '45.00' }),
      invoice('2026-10-06T00:00:00Z', '30.25', { credit_notes_applied: '4.75' }),
      invoice('2026-09-06T00:00:00Z', '35.00', { amount_refunded: '10.00', credit_notes_applied: '10.00' }),
    ]),
  }, YEAR);
  assert.deepEqual(lines(r), [
    ['2026-12-06', 'Invoice', 'fee', '25'],
    ['2026-12-06', 'Paid with prepaid credits', 'memo', '-20'],
    ['2026-11-06', 'Paid with prepaid credits', 'memo', '-45'],
    ['2026-10-06', 'Invoice', 'fee', '30.25'],
    ['2026-10-06', 'Credit note', 'memo', '-4.75'],
    ['2026-09-06', 'Invoice', 'fee', '35'],
    ['2026-09-06', 'Refund', 'refund', '-10'],
    ['2026-09-06', 'Credit note', 'memo', '-10'],
  ]);
});

test('an invoice from another day than the billing cycle starts on was bought once', async () => {
  const kinds = async (billing_cycle, ...days) => {
    const r = await sync({
      [`GET ${ORG}/billing/invoices`]: page(days.map((day) => invoice(`${day}T00:00:00Z`, '300.00'))),
      [`GET ${ORG}/billing/subscription`]: plan({ billing_cycle }),
    }, YEAR);
    return r.entries.map((e) => [e.day, e.kind]);
  };
  assert.deepEqual(await kinds({ start: '2026-12-06T00:00:00Z', end: '2027-01-06T00:00:00Z' }, '2026-12-06', '2026-11-19', '2026-11-06'), [['2026-12-06', 'fee'], ['2026-11-19', 'purchase'], ['2026-11-06', 'fee']]);
  // A cycle from the 31st starts on the last day of shorter months.
  assert.deepEqual(await kinds({ start: '2026-11-30T00:00:00Z', end: '2026-12-31T00:00:00Z' }, '2026-11-30', '2026-10-31', '2026-02-28', '2026-02-14'), [['2026-11-30', 'fee'], ['2026-10-31', 'fee'], ['2026-02-28', 'fee'], ['2026-02-14', 'purchase']]);
  // Changing the plan on the 20th moved the cycle. The invoices from before came every month too.
  assert.deepEqual(await kinds({ start: '2026-12-20T00:00:00Z', end: '2027-01-20T00:00:00Z' }, '2026-12-20', '2026-12-06', '2026-11-06', '2026-10-09'), [['2026-12-20', 'fee'], ['2026-12-06', 'fee'], ['2026-11-06', 'fee'], ['2026-10-09', 'purchase']]);
  // Credits bought two days after the cycle starts are not the monthly invoice.
  assert.deepEqual(await kinds({ start: '2026-12-06T00:00:00Z', end: '2027-01-06T00:00:00Z' }, '2026-12-08'), [['2026-12-08', 'purchase']]);
  // The invoice of a whole year does not come back a month later.
  assert.deepEqual(await kinds({ start: '2026-01-06T00:00:00Z', end: '2027-01-06T00:00:00Z' }, '2026-01-06'), [['2026-01-06', 'purchase']]);
});

test('of several invoices around the billing day one is the monthly one, and credits are bought once', async () => {
  const kinds = async (list, over = {}) => {
    const r = await sync({ [`GET ${ORG}/billing/invoices`]: page(list.map(([day, amount]) => invoice(`${day}T00:00:00Z`, amount))), ...over }, YEAR);
    return r.entries.map((e) => [e.day, e.amount, e.kind]);
  };
  const months = [['2026-11-06', '25.00'], ['2026-10-06', '25.00']];
  const before = [['2026-11-06', '25', 'fee'], ['2026-10-06', '25', 'fee']];
  // A day later, and on the very same day.
  assert.deepEqual(await kinds([['2026-12-07', '500.00'], ['2026-12-06', '25.00'], ...months]), [['2026-12-07', '500', 'purchase'], ['2026-12-06', '25', 'fee'], ...before]);
  assert.deepEqual(await kinds([['2026-12-06', '500.00'], ['2026-12-06', '27.10'], ...months]), [['2026-12-06', '500', 'purchase'], ['2026-12-06', '27.1', 'fee'], ...before]);
  // Without the plan, an invoice that came a month before as well is the monthly one.
  const unknown = { [`GET ${ORG}/billing/subscription`]: refused(404, 'not_found') };
  assert.deepEqual(await kinds([['2026-12-15', '500.00'], ['2026-12-06', '25.00'], ...months], unknown), [['2026-12-15', '500', 'purchase'], ['2026-12-06', '25', 'fee'], ...before]);
  assert.deepEqual(await kinds([['2026-12-15', '25.00']], unknown), [['2026-12-15', '25', 'fee']]);
});

test('the day of an invoice is the UTC day, whatever offset its date has', async () => {
  const r = await sync({ [`GET ${ORG}/billing/invoices`]: page([invoice('2026-12-07T01:30:00+02:00', '5.00'), invoice('2026-12-05T23:30:00-05:00', '4.00')]) }, { range: { from: '2025-11-18', to: '2026-12-06' } });
  assert.deepEqual(lines(r).map(([day, , , amount]) => [day, amount]), [['2026-12-06', '5'], ['2026-12-06', '4']]);
});

test('an invoice that comes again on the next page counts once', async () => {
  const [a, b, c] = [invoice('2026-12-06T00:00:00Z', '10.00'), invoice('2026-11-06T00:00:00Z', '20.00'), invoice('2026-10-06T00:00:00Z', '30.00')];
  const r = await sync({ [`GET ${ORG}/billing/invoices`]: ({ url }) => (url.searchParams.has('page[offset]') ? page([b, c]) : page([a, b], `${ORG}/billing/invoices?page[limit]=2&page[offset]=2`)) }, YEAR);
  assert.deepEqual(r.entries.map((e) => e.amount), ['10', '20', '30']);
});

test('reads every page, and leaves out what is older than the range', async () => {
  const next = `${ORG}/billing/invoices?page[limit]=20&page[offset]=20`;
  const r = await sync({
    [`GET ${ORG}/billing/invoices`]: ({ url }) => (url.searchParams.get('page[offset]') === '20'
      ? page([invoice('2026-01-06T00:00:00Z', '25.00'), invoice('2025-11-06T00:00:00Z', '99.00')])
      : page([invoice('2026-12-06T00:00:00Z', '47.53')], next)),
  }, YEAR);
  assert.deepEqual(lines(r).map(([day, , , amount]) => [day, amount]), [['2026-12-06', '47.53'], ['2026-01-06', '25']]);
  assert.equal(asked(r, `${ORG}/billing/invoices`).length, 2);
  assert.deepEqual(r.gaps, []);
});

test('a list that never ends is marked as cut short', async () => {
  const r = await sync({ [`GET ${ORG}/billing/invoices`]: page([], `${ORG}/billing/invoices?page[offset]=20`) }, YEAR);
  assert.deepEqual(r.covered.map((c) => [c.state, c.reason]), [['partial', 'truncated']]);
  assert.deepEqual(r.gaps, [{ what: 'some invoices', why: 'Supabase has more than 20 pages of them.' }]);
});

test('asks only for the range, with the token in the header', async () => {
  const r = await sync({}, YEAR);
  assert.deepEqual(r.calls.map((c) => [c.url.pathname, Object.fromEntries(c.url.searchParams)]), [
    ['/v1/organizations', {}],
    [`${ORG}/billing/invoices`, { start_at: '2025-11-18T00:00:00Z' }],
    [`${ORG}/billing/subscription`, {}],
    [`${ORG}/projects`, { 'page[size]': '100' }],
  ]);
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer sbp_fc-not-a-real-credential'));
});

test('an amount or date that is missing or malformed is rejected, never read as zero', async () => {
  const r = await sync({
    [`GET ${ORG}/billing/invoices`]: page([
      invoice('2026-12-06T00:00:00Z', undefined),
      invoice('2026-11-06T00:00:00Z', '35.00', { prepaid_credits_applied: 'n/a', amount_refunded: null }),
      invoice('soon', '12.00'),
    ]),
  }, YEAR);
  assert.deepEqual(lines(r), [['2026-11-06', 'Invoice', 'fee', '35']]);
  assert.deepEqual(r.rejected.filter((x) => x.day).map((x) => [x.day, x.item, x.why]), [
    ['2026-12-06', 'Invoice', 'amount is missing'],
    ['2026-11-06', 'Refund', 'amount is missing'],
    ['2026-11-06', 'Paid with prepaid credits', 'amount is not a number'],
  ]);
  assert.ok(r.rejected.some((x) => x.item === 'Invoice' && x.why === 'has no readable date'));
});

test('an answer that is not a list of invoices fails the sync', async () => {
  await assert.rejects(sync({ [`GET ${ORG}/billing/invoices`]: { message: 'ok' } }), /invoices: the answer is not a list/);
});

test('included usage is measured against the plan, for this billing cycle', async () => {
  const included = (quantity, scope = 'organization') => ({ quantity, scope });
  const r = await sync({
    [`GET ${ORG}/billing/subscription`]: plan({
      rates: [
        rate('egress', 'uncached', 'GB', 1e9, { model: 'unit', unit_price: '0.09' }, included(250e9)),
        rate('egress', 'cached', 'GB', 1e9, { model: 'unit', unit_price: '0.03' }, included(250e9)),
        rate('function_invocations', null, 'invocation', 1, { model: 'package', package_size: 1e6, package_price: '2' }, included(2e6)),
        rate('monthly_active_users', 'sso', 'user', 1, { model: 'unit', unit_price: '0.015' }, included(50)),
        rate('storage_size', null, 'GB', 1e9, { model: 'unit', unit_price: '0.021' }, included(100e9)), // counted in GB-hours
        rate('disk_size_provisioned', 'gp3', 'GB', 1, { model: 'unit', unit_price: '0.125' }, included(8, 'project')),
        rate('compute_hours', 'micro', 'Hours', 1, { model: 'unit', unit_price: '0.01344' }),
      ],
    }),
    [`GET ${ORG}/usage/meters/egress`]: meter('egress', 87_500_000_000, [{ variant: 'uncached', quantity: 84_250_000_000 }, { variant: 'cached', quantity: 3_250_000_000 }]),
    [`GET ${ORG}/usage/meters/function_invocations`]: meter('function_invocations', 1_900_000),
    [`GET ${ORG}/usage/meters/monthly_active_users`]: meter('monthly_active_users', 141, [{ variant: 'platform', quantity: 141 }]),
  });
  const cycle = { period: 'billing period', resetsAt: '2027-01-06T00:00:00.000Z', after: 'billed' };
  assert.deepEqual(r.quotas, [
    { id: 'included:egress:uncached', label: 'egress uncached', used: 84.25, limit: 250, unit: 'GB', ...cycle },
    { id: 'included:egress:cached', label: 'egress cached', used: 3.25, limit: 250, unit: 'GB', ...cycle },
    { id: 'included:function_invocations', label: 'function_invocations', used: 1_900_000, limit: 2_000_000, unit: 'invocation', ...cycle },
    { id: 'included:monthly_active_users:sso', label: 'monthly_active_users sso', used: 0, limit: 50, unit: 'user', ...cycle },
  ]);
  assert.deepEqual(Object.fromEntries(asked(r, `${ORG}/usage/meters/egress`)[0].url.searchParams), { start_at: '2026-12-06T00:00:00Z', end_at: '2026-12-22T15:00:00.000Z' });
  assert.equal(r.calls.filter((c) => c.url.pathname.includes('/usage/meters/')).length, 3);
});

test('a billing cycle longer than one question may span is not measured', async () => {
  const r = await sync({
    [`GET ${ORG}/billing/subscription`]: plan({
      billing_cycle: { start: '2026-01-01T00:00:00Z', end: '2027-01-01T00:00:00Z' },
      rates: [rate('egress', null, 'GB', 1e9, null, { quantity: 1e12, scope: 'organization' })],
    }),
  });
  assert.deepEqual([r.quotas, r.gaps], [[], [{ what: 'included usage', why: 'Your billing cycle is longer than the 60 days that Supabase adds up at once.', minor: true }]]);
});

test('one meter that is refused does not cost you the others', async () => {
  const included = { quantity: 2_000_000, scope: 'organization' };
  const r = await sync({
    [`GET ${ORG}/billing/subscription`]: plan({ rates: [rate('egress', null, 'GB', 1e9, null, included), rate('function_invocations', null, 'invocation', 1, null, included)] }),
    [`GET ${ORG}/usage/meters/egress`]: refused(400, 'bad_request'),
    [`GET ${ORG}/usage/meters/function_invocations`]: meter('function_invocations', 1_900_000),
  });
  assert.deepEqual(r.quotas.map((q) => [q.id, q.used, q.limit]), [['included:function_invocations', 1_900_000, 2_000_000]]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['included usage of egress', true]]);
});

test('every database is listed with its price per hour', async () => {
  const database = (identifier, infra_compute_size, type = 'PRIMARY', status = 'ACTIVE_HEALTHY') => ({ identifier, infra_compute_size, type, status, cloud_provider: 'AWS', region: 'us-east-1' });
  const project = (id, name, status, ...databases) => ({ type: 'project', id, attributes: { name, status, databases } });
  const r = await sync({
    [`GET ${ORG}/billing/subscription`]: plan({
      rates: [
        { ...rate('compute_hours', 'micro', 'Hours', 1, { model: 'unit', unit_price: '0.02' }), effective_to: '2026-12-01T00:00:00Z' }, // an old price
        rate('compute_hours', 'micro', 'Hours', 1, { model: 'unit', unit_price: '0.01344' }),
        rate('compute_hours', 'large', 'Hours', 1, { model: 'tiered', tiers: [{ up_to: null, unit_price: '0.1517' }] }),
        // A tenth off this price. The dollar is taken off once per billing cycle, not every hour.
        { ...rate('replica_compute_hours', 'micro', 'Hours', 1, { model: 'unit', unit_price: '0.0135' }), discounts: [{ type: 'percentage', percent: '10' }, { type: 'amount', amount: '1', interval: 'billing_cycle' }] },
      ],
    }),
    [`GET ${ORG}/projects`]: ({ url }) => (url.searchParams.get('page[after]') === 'cursor_1'
      ? page([project('projectc', 'Paused', 'INACTIVE', database('projectc', 'micro')), project('projectd', 'Deleted', 'REMOVED', database('projectd', 'micro'))])
      : page([project('projecta', 'Harbor', 'ACTIVE_HEALTHY', database('projecta', 'micro'), database('projecta-rr-1', 'micro', 'READ_REPLICA'), database('projecta-rr-2', 'micro', 'READ_REPLICA', 'REMOVED')), project('projectb', 'Papercrane', 'ACTIVE_HEALTHY', database('projectb', 'large'))], `${ORG}/projects?page[size]=100&page[after]=cursor_1`)),
  });
  assert.deepEqual(r.resources.map((x) => [x.id, x.name, x.kind, x.state, x.perHour, x.source.id]), [
    ['projecta', 'Harbor', 'database', 'running', '0.01344', 'projecta'],
    ['projecta-rr-1', 'Harbor', 'read replica', 'running', '0.01215', 'projecta'],
    ['projectb', 'Papercrane', 'database', 'running', null, 'projectb'],
    ['projectc', 'Paused', 'database', 'stopped', null, 'projectc'],
  ]);
  assert.deepEqual(r.sources, []);
});

test('invoices still count when the rest is refused or has changed', async () => {
  const invoices = { [`GET ${ORG}/billing/invoices`]: page([invoice('2026-12-06T00:00:00Z', '47.53', { payment_details: CARD })]) };
  const shut = await sync({ ...invoices, [`GET ${ORG}/billing/subscription`]: refused(403), [`GET ${ORG}/projects`]: refused(403) });
  assert.deepEqual(shut.entries.map((e) => e.amount), ['47.53']);
  assert.deepEqual(shut.gaps, [{ what: 'prices and included usage, projects', why: 'This token may not read them.', minor: true }]);
  const changed = await sync({ ...invoices, [`GET ${ORG}/billing/subscription`]: { data: { plan: 'pro' } }, [`GET ${ORG}/projects`]: { projects: [] } });
  assert.deepEqual(changed.entries.map((e) => e.amount), ['47.53']);
  assert.deepEqual(changed.gaps, [{ what: 'prices and included usage, projects', why: 'Supabase has changed this part of its API.', minor: true }]);
  const half = await sync({
    ...invoices,
    [`GET ${ORG}/billing/subscription`]: plan({ rates: [rate('egress', null, 'GB', 1e9, null, { quantity: 5e9, scope: 'organization' })] }),
    [`GET ${ORG}/usage/meters/egress`]: { data: { quantity: 1 } },
  });
  assert.deepEqual(half.entries.map((e) => e.amount), ['47.53']);
  assert.deepEqual([half.quotas, half.gaps.map((g) => g.what)], [[], ['included usage of egress']]);
});

test('without the plan nobody knows who sends the bill, and that is said', async () => {
  const over = (billing) => ({
    [`GET ${ORG}/billing/invoices`]: page([invoice('2026-12-06T00:00:00Z', '25.00'), invoice('2026-11-06T00:00:00Z', '25.00', { payment_details: CARD })]),
    [`GET ${ORG}/billing/subscription`]: billing,
  });
  const down = await sync(over(refused(500, 'internal_error')), YEAR);
  assert.deepEqual(down.entries.map((e) => e.amount), ['25', '25']);
  assert.deepEqual(down.gaps.map((g) => [g.what, g.minor ?? false]), [['prices and included usage', true], ['who sends the bill', false]]);
  assert.match(down.gaps[1].why, /AWS or Vercel .* counts twice/);
  // It may work the next time, so days that were read with the plan stay as they are.
  assert.deepEqual(down.covered.map((c) => c.state), ['partial']);
  assert.deepEqual((await sync(over(refused(404, 'not_found')), YEAR)).covered.map((c) => c.state), ['complete']);
});

test('a paid invoice with nothing due counts when a card paid it, and is named in any case', async () => {
  const r = await sync({
    [`GET ${ORG}/billing/invoices`]: page([
      invoice('2026-12-06T00:00:00Z', '0.00', { total: '27.50', payment_details: CARD }),
      invoice('2026-11-06T00:00:00Z', '0.00', { total: '45.00', prepaid_credits_applied: '20.00', payment_details: CARD }),
      invoice('2026-10-06T00:00:00Z', '0.00', { total: '35.00' }), // from the balance, or not by card
      invoice('2026-09-06T00:00:00Z', '0.00', { total: '45.00', prepaid_credits_applied: '45.00' }),
      invoice('2026-08-06T00:00:00Z', '0.00', { total: '27.50', status: 'open' }),
      invoice('2026-07-06T00:00:00Z', '27.50', { total: '27.50', payment_details: CARD }),
    ]),
  }, YEAR);
  assert.deepEqual(lines(r).filter(([, item]) => item === 'Invoice'), [
    ['2026-12-06', 'Invoice', 'fee', '27.5'], ['2026-11-06', 'Invoice', 'fee', '25'], ['2026-07-06', 'Invoice', 'fee', '27.5'],
  ]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor ?? false]), [['invoices of 2026-11-06, 2026-12-06', false], ['invoices of 2026-10-06', false]]);
});

test('invoices that a marketplace bills are only shown, and those paid by card before that still count', async () => {
  const r = await sync({
    [`GET ${ORG}/billing/invoices`]: page([
      invoice('2026-12-06T00:00:00Z', '47.53', { prepaid_credits_applied: '20.00' }),
      invoice('2026-11-06T00:00:00Z', '60.00', { payment_details: CARD }),
    ]),
    [`GET ${ORG}/billing/subscription`]: plan({ billed_via: 'aws_marketplace' }),
  }, YEAR);
  assert.deepEqual(lines(r), [['2026-12-06', 'Invoice', 'memo', '47.53'], ['2026-12-06', 'Paid with prepaid credits', 'memo', '-20'], ['2026-11-06', 'Invoice', 'fee', '60']]);
});

test('an organization on the free plan is an empty account', async () => {
  const r = await sync({ [`GET ${ORG}/billing/subscription`]: plan({ plan: { id: 'free', name: 'Free' } }) }, YEAR);
  assert.deepEqual([r.entries, r.sources, r.quotas, r.resources, r.gaps, r.rejected], [[], [], [], [], [], []]);
  assert.deepEqual(r.identity, { id: 'acme-slug', label: 'Acme' });
});

test('a refused token fails with a sentence that helps', async () => {
  for (const path of ['/v1/organizations', `${ORG}/billing/invoices`]) {
    for (const [answer, kind, words] of [[refused(401, 'unauthorized'), 'auth', /did not accept this token/], [refused(403), 'permission', /Organization Billing And Invoices/]]) {
      const over = { [`GET ${path}`]: answer };
      await assert.rejects(sync(over), (err) => err.kind === kind && words.test(supabase.explain(err)));
      await assert.rejects(checkWith(supabase, routes(over), { credentials }), { kind });
    }
  }
  assert.equal(supabase.explain({ status: 500 }), null);
});

test('when the token sees several organizations, the user picks one', async () => {
  const several = { 'GET /v1/organizations': [{ id: 'acme-slug', slug: 'acme-slug', name: 'Acme' }, { id: 'other-slug', slug: 'other-slug', name: 'Example' }] };
  await assert.rejects(sync(several), /several organizations: Acme \(acme-slug\), Example \(other-slug\)/);
  for (const organization of ['Acme', 'acme-slug']) {
    assert.deepEqual((await sync(several, { options: { organization } })).identity, { id: 'acme-slug', label: 'Acme' });
  }
  await assert.rejects(sync(several, { options: { organization: 'Harbor' } }), /cannot see an organization called "Harbor"/);
  await assert.rejects(sync({ 'GET /v1/organizations': [] }), /cannot see any organization/);
});

test('the check reads one invoice, and warns about a token that can do everything', async () => {
  let query;
  const over = {
    [`GET ${ORG}/billing/invoices`]: ({ url }) => {
      query = Object.fromEntries(url.searchParams);
      return page([]);
    },
  };
  assert.deepEqual(await checkWith(supabase, routes(over), { credentials }), { identity: { id: 'acme-slug', label: 'Acme' }, warnings: [] });
  assert.deepEqual(query, { 'page[limit]': '1' });
  const full = await checkWith(supabase, routes(over), { credentials: { token: 'sbp_00-not-a-real-credential' } });
  assert.match(full.warnings[0], /full access/);
});

test('only a Supabase access token is recognized by its shape', () => {
  assert.ok(supabase.credential.looksLike('sbp_fcxxxxxxxxxxxxxxxxxxxxxxxx'));
  for (const text of ['sbp_', 'sb_secret_xxxxxxxxxxxxxxxxxxxxxxxx', 'eyJxxxxxxxxxxxxxxxxxxxxxxxxxxx']) assert.ok(!supabase.credential.looksLike(text));
});

test('an invoice has no quantity: it is one amount for many things', async () => {
  const r = await sync({ [`GET ${ORG}/billing/invoices`]: page([invoice('2026-12-06T00:00:00Z', '47.53', { quantity: 3, amount_refunded: '10.00' })]) }, YEAR);
  assert.deepEqual(r.entries.map((e) => [e.item, e.amount, e.quantity, e.measure]), [['Invoice', '47.53', null, null], ['Refund', '-10', null, null]]);
  assert.equal(supabase.can.counts, undefined);
});
