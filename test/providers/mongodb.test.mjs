import assert from 'node:assert/strict';
import test from 'node:test';
import mongodb from '../../src/providers/mongodb.mjs';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const ORG = '32b6e34b3d91647abb20e7b8';
const SITE = 'https://cloud.mongodb.com/api';
const SIGN_IN = `POST ${SITE}/oauth/token`;
const ORGS = `GET ${SITE}/atlas/v2/orgs`;
const INVOICES = `${ORGS}/${ORG}/invoices`;
const HARBOR = { groupId: 'aaaaaaaaaaaaaaaaaaaaaaaa', groupName: 'Harbor' };
const PAPERCRANE = { groupId: 'bbbbbbbbbbbbbbbbbbbbbbbb', groupName: 'Papercrane' };
const credentials = { clientId: 'mdb_sa_id_1234567890abcdef12345678', clientSecret: 'mdb_sa_sk_not-a-real-secret-0000' };

const dayAfter = (day) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
// One line of an invoice, with the fields Atlas documents. Amounts are whole cents.
const line = (day, sku, totalPriceCents, more = {}) => ({
  created: `${dayAfter(day)}T03:20:11Z`,
  startDate: `${day}T00:00:00Z`,
  endDate: `${dayAfter(day)}T00:00:00Z`,
  sku,
  quantity: 24,
  unit: 'server hours',
  unitPriceDollars: 0.08,
  totalPriceCents,
  ...more,
});
const december = (more = {}) => ({ id: 'dec', orgId: ORG, statusName: 'PENDING', startDate: '2026-12-01T00:00:00Z', endDate: '2027-01-01T00:00:00Z', updated: '2026-12-22T03:20:11Z', lineItems: [], ...more });
const november = (more = {}) => ({ id: 'nov', orgId: ORG, statusName: 'PAID', startDate: '2026-11-01T00:00:00Z', endDate: '2026-12-01T00:00:00Z', updated: '2026-12-01T04:00:00Z', lineItems: [], ...more });

// Atlas with these invoices, newest first. The list leaves the lines out, like the real one.
const atlas = (invoices, more = {}) => [
  [SIGN_IN, more.signIn ?? { access_token: 'token-1', expires_in: 3600, token_type: 'Bearer' }],
  [ORGS, more.orgs ?? { results: [{ id: ORG, name: 'Acme', isDeleted: false }], totalCount: 1 }],
  [INVOICES, more.list ?? { results: invoices.map(({ lineItems, refunds, ...head }) => head), totalCount: invoices.length }],
  ...invoices.map((invoice) => [`${INVOICES}/${invoice.id}`, invoice]),
  ...(more.routes ?? []),
];
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);
const sync = (invoices, { range, options, ...more } = {}) => syncWith(mongodb, atlas(invoices, more), { credentials, range, options });

test('reads the cost of every project and cluster per day, to the last cent', async () => {
  const r = await sync([december({ lineItems: [
    line('2026-12-01', 'Cluster hours, M10', 192, { ...HARBOR, clusterName: 'main' }),
    line('2026-12-01', 'Data transfer', 7, { ...HARBOR, clusterName: 'main' }),
    line('2026-12-01', 'Data transfer', 5, { ...HARBOR, clusterName: 'main' }), // same thing on the same day: added up
    line('2026-12-02', 'Cluster hours, M10', 192, { ...HARBOR, clusterName: 'main', discountCents: 20, percentDiscount: 10 }), // copied as it is
    line('2026-12-02', 'Cluster hours, M30', 123456789, { ...PAPERCRANE, clusterName: 'big' }),
    line('2026-12-02', 'Backup storage', 0, { groupId: 'cccccccccccccccccccccccc', groupName: 'Unused' }),
    line('2026-12-03', 'Support', 161), // not for one project
  ] })]);
  assert.deepEqual(lines(r), [
    ['2026-12-01', HARBOR.groupId, 'Cluster hours, M10, main', 'usage', '1.92'],
    ['2026-12-01', HARBOR.groupId, 'Data transfer, main', 'usage', '0.12'],
    ['2026-12-02', HARBOR.groupId, 'Cluster hours, M10, main', 'usage', '1.92'],
    ['2026-12-02', PAPERCRANE.groupId, 'Cluster hours, M30, big', 'usage', '1234567.89'],
    ['2026-12-03', '', 'Support', 'usage', '1.61'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported'));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['project', HARBOR.groupId, 'Harbor'], ['project', PAPERCRANE.groupId, 'Papercrane']]);
  assert.deepEqual(r.identity, { id: ORG, label: 'Acme' });
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.deepEqual([r.gaps, r.rejected, r.readings], [[], [], []]);
});

const used = (r) => r.entries.map((e) => [e.item, e.kind, e.amount, e.quantity, e.measure]);

test('says how much was used when the amount is that times the price of a unit', async () => {
  const r = await sync([december({ salesTaxCents: 10, lineItems: [
    line('2026-12-01', 'Cluster hours, M10', 192, { ...HARBOR, clusterName: 'main' }), // 24 × 0.08
    line('2026-12-01', 'Backup storage', 5063, { ...HARBOR, quantity: 361.61, unit: 'GB months', unitPriceDollars: 0.14 }), // 50.6254, in whole cents
    line('2026-12-02', 'Cluster hours, M10', 173, { ...HARBOR, clusterName: 'main', percentDiscount: 10 }), // not 24 × 0.08
    line('2026-12-02', 'Data transfer', 1, { ...HARBOR, quantity: 0.06, unit: 'GB', unitPriceDollars: 0.09 }), // 0.54 cents. By this one a GB costs 0.17
    line('2026-12-03', 'Atlas Support', 192),
    line('2026-12-03', 'Support plan minimum', 192, { endDate: '2027-01-01T00:00:00Z' }),
    line('2026-12-03', 'Credit', -192),
  ] })]);
  assert.deepEqual(used(r), [
    ['Cluster hours, M10, main', 'usage', '1.92', '24', 'server hours'],
    ['Backup storage', 'usage', '50.63', '361.61', 'GB months'],
    ['Cluster hours, M10, main', 'usage', '1.73', null, null],
    ['Data transfer', 'usage', '0.01', null, null],
    ['Atlas Support', 'usage', '1.92', null, null],
    ['Support plan minimum', 'fee', '1.92', null, null],
    ['Credit', 'credit', '-1.92', null, null],
  ]);
});

test('rounding to whole cents makes no other price', async () => {
  const gigabytes = (day, cents, quantity) => line(day, 'Data transfer', cents, { ...HARBOR, quantity, unit: 'GB', unitPriceDollars: 0.09 });
  // 50.4 cents are billed as 50, which is 0.8% off. 154.8 as 155 is 0.13%, and 500.04 as 500 is next to nothing.
  const r = await sync([december({ lineItems: [gigabytes('2026-12-01', 50, 5.6), gigabytes('2026-12-02', 155, 17.2), gigabytes('2026-12-03', 500, 55.56)] })]);
  assert.deepEqual(used(r).map((e) => e[3]), [null, null, '55.56']);
});

test('two charges on one line add up what they used, unless it is not clear for one of them', async () => {
  const transfer = (totalPriceCents, quantity, more) => line('2026-12-01', 'Data transfer', totalPriceCents, { ...HARBOR, quantity, unit: 'GB', unitPriceDollars: 0.1, ...more });
  const both = async (...lineItems) => used(await sync([december({ lineItems })]));
  assert.deepEqual(await both(transfer(500, 50), transfer(300, 30)), [['Data transfer', 'usage', '8', '80', 'GB']]);
  assert.deepEqual(await both(transfer(500, 50), transfer(0, 5, { unitPriceDollars: 0 })), [['Data transfer', 'usage', '5', '55', 'GB']]); // free up to there
  assert.deepEqual(await both(transfer(500, 50), transfer(0, 0.04)), [['Data transfer', 'usage', '5', null, null]]); // 0.4 cents
  assert.deepEqual(await both(transfer(500, 50), transfer(300, undefined)), [['Data transfer', 'usage', '8', null, null]]);
  assert.deepEqual(await both(transfer(500, 50), transfer(300, 30, { unit: 'GB hours' })), [['Data transfer', 'usage', '8', null, null]]);
});

test('a quantity that cannot be read is unknown, and the amount still counts', async () => {
  for (const wrong of [{ quantity: undefined }, { quantity: null }, { quantity: 'many' }, { quantity: -24 }, { unit: undefined }, { unitPriceDollars: 'n/a' }]) {
    const r = await sync([december({ lineItems: [line('2026-12-01', 'Cluster hours', 192, { ...HARBOR, ...wrong })] })]);
    assert.deepEqual([used(r), r.rejected], [[['Cluster hours', 'usage', '1.92', null, null]], []], JSON.stringify(wrong));
  }
});

test('what MongoDB forgives has no quantity, only what was used', async () => {
  const r = await sync([november({ statusName: 'FORGIVEN', lineItems: [line('2026-11-02', 'Cluster hours', 192, HARBOR)] })], { range: { from: '2026-11-01', to: '2026-12-22' } });
  assert.deepEqual(used(r), [['Cluster hours', 'usage', '1.92', '24', 'server hours'], ['Forgiven by MongoDB', 'refund', '-1.92', null, null]]);
});

test('signs in once and asks for what the documentation describes', async () => {
  const r = await sync([december()]);
  const [signIn, ...reads] = r.calls;
  assert.equal(signIn.method, 'POST');
  assert.equal(signIn.headers.authorization, 'Basic bWRiX3NhX2lkXzEyMzQ1Njc4OTBhYmNkZWYxMjM0NTY3ODptZGJfc2Ffc2tfbm90LWEtcmVhbC1zZWNyZXQtMDAwMA==');
  assert.equal(signIn.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(signIn.headers.accept, 'application/json');
  assert.equal(signIn.body, 'grant_type=client_credentials');
  assert.ok(reads.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer token-1' && c.headers.accept === 'application/vnd.atlas.2023-01-01+json'));
  assert.deepEqual(reads.map((c) => `${c.url.pathname}${c.url.search}`), [
    '/api/atlas/v2/orgs',
    `/api/atlas/v2/orgs/${ORG}/invoices?viewLinkedInvoices=false&itemsPerPage=500&pageNum=1`,
    `/api/atlas/v2/orgs/${ORG}/invoices/dec`,
  ]);
});

test('reads the invoices of the days asked for, and older ones that changed since', async () => {
  const old = (id, start, end, updated, more) => november({ id, startDate: `${start}T00:00:00Z`, endDate: `${end}T00:00:00Z`, updated: `${updated}T04:00:00Z`, ...more });
  const r = await sync([
    december({ lineItems: [line('2026-12-20', 'Cluster hours', 300, { ...HARBOR, groupName: 'Harbor 2' })] }),
    november({ lineItems: [line('2026-11-09', 'Cluster hours', 100, HARBOR), line('2026-11-10', 'Cluster hours', 200, HARBOR)] }),
    old('oct', '2026-10-01', '2026-11-01', '2026-11-01'),
    old('sep', '2026-09-01', '2026-10-01', '2026-12-05', { lineItems: [line('2026-09-03', 'Cluster hours', 900, HARBOR)], refunds: [{ amountCents: 450, created: '2026-12-05T10:00:00Z', reason: 'Outage' }] }),
  ], { range: { from: '2026-11-10', to: '2026-12-22' } });
  assert.deepEqual(r.calls.slice(3).map((c) => c.url.pathname.split('/').at(-1)), ['dec', 'nov', 'sep']);
  assert.deepEqual(lines(r), [
    ['2026-12-05', '', 'Refund', 'refund', '-4.5'],
    ['2026-11-10', HARBOR.groupId, 'Cluster hours', 'usage', '2'],
    ['2026-12-20', HARBOR.groupId, 'Cluster hours', 'usage', '3'],
  ]);
  assert.deepEqual(r.sources.map((s) => s.name), ['Harbor 2']); // the newest name
});

test('credit, sales tax and charges for a longer period are kept apart', async () => {
  const range = { from: '2026-11-01', to: '2026-12-22' };
  const r = await sync([
    december({ salesTaxCents: 99, lineItems: [line('2026-12-01', 'Cluster hours', 1000, HARBOR)] }), // still growing
    november({ salesTaxCents: 825, lineItems: [
      line('2026-11-02', 'Cluster hours', 6100, HARBOR),
      line('2026-11-02', 'Credit', -2550),
      line('2026-11-01', 'Support plan minimum', 4900, { endDate: '2026-12-01T00:00:00Z' }),
    ] }),
  ], { range });
  assert.deepEqual(lines(r), [
    ['2026-11-02', HARBOR.groupId, 'Cluster hours', 'usage', '61'],
    ['2026-11-02', '', 'Credit', 'credit', '-25.5'],
    ['2026-11-01', '', 'Support plan minimum', 'fee', '49'],
    ['2026-11-30', '', 'Sales tax', 'tax', '8.25'],
    ['2026-12-01', HARBOR.groupId, 'Cluster hours', 'usage', '10'],
  ]);
});

test('an invoice MongoDB dropped costs nothing', async () => {
  const r = await sync([november({
    statusName: 'FORGIVEN',
    salesTaxCents: 100,
    lineItems: [line('2026-11-02', 'Cluster hours', 6100, HARBOR), line('2026-11-02', 'Credit', -1000)],
    refunds: [{ amountCents: 5200, created: '2026-12-10T10:00:00Z' }], // the same money, not once more
  })], { range: { from: '2026-11-01', to: '2026-12-22' } });
  assert.deepEqual(lines(r), [
    ['2026-11-02', HARBOR.groupId, 'Cluster hours', 'usage', '61'],
    ['2026-11-02', '', 'Credit', 'credit', '-10'],
    ['2026-11-30', '', 'Sales tax', 'tax', '1'],
    ['2026-11-02', HARBOR.groupId, 'Forgiven by MongoDB', 'refund', '-61'],
    ['2026-11-02', '', 'Forgiven by MongoDB', 'refund', '10'],
    ['2026-11-30', '', 'Forgiven by MongoDB', 'refund', '-1'],
  ]);
});

test('an old invoice that is dropped has its days read again, with everything since', async () => {
  const august = november({
    id: 'aug', statusName: 'FORGIVEN', startDate: '2026-08-01T00:00:00Z', endDate: '2026-09-01T00:00:00Z', updated: '2026-12-20T09:00:00Z', salesTaxCents: 500,
    lineItems: [line('2026-08-02', 'Cluster hours', 6000, HARBOR), line('2026-08-31', 'Credit', -1000)],
  });
  const september = november({ id: 'sep', startDate: '2026-09-01T00:00:00Z', endDate: '2026-10-01T00:00:00Z', updated: '2026-10-01T04:00:00Z', lineItems: [line('2026-09-05', 'Cluster hours', 700, HARBOR)] });
  // A refund for an invoice from before those days is on one of them, and must not get lost.
  const july = november({ id: 'jul', startDate: '2026-07-01T00:00:00Z', endDate: '2026-08-01T00:00:00Z', updated: '2026-08-20T04:00:00Z', lineItems: [line('2026-07-05', 'Cluster hours', 900, HARBOR)], refunds: [{ amountCents: 300, created: '2026-08-20T04:00:00Z' }] });
  const june = november({ id: 'jun', startDate: '2026-06-01T00:00:00Z', endDate: '2026-07-01T00:00:00Z', updated: '2026-07-01T04:00:00Z' });
  const r = await sync([december(), september, august, july, june], { range: { from: '2026-11-18', to: '2026-12-22' } });
  assert.deepEqual(r.calls.slice(3).map((c) => c.url.pathname.split('/').at(-1)), ['dec', 'sep', 'aug', 'jul']);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-08-01', '2026-12-22', 'complete']]);
  assert.deepEqual(lines(r), [
    ['2026-08-20', '', 'Refund', 'refund', '-3'],
    ['2026-08-02', HARBOR.groupId, 'Cluster hours', 'usage', '60'],
    ['2026-08-31', '', 'Credit', 'credit', '-10'],
    ['2026-08-31', '', 'Sales tax', 'tax', '5'],
    ['2026-08-02', HARBOR.groupId, 'Forgiven by MongoDB', 'refund', '-60'],
    ['2026-08-31', '', 'Forgiven by MongoDB', 'refund', '5'],
    ['2026-09-05', HARBOR.groupId, 'Cluster hours', 'usage', '7'],
  ]);
});

test('a dropped invoice that changes once more later is not taken off twice', async (t) => {
  let invoices = [];
  const app = testApp({
    now: '2026-12-10T12:00:00Z',
    transport: transport([
      [SIGN_IN, { access_token: 'token-1' }],
      [ORGS, { results: [{ id: ORG, name: 'Acme' }] }],
      [INVOICES, () => ({ results: invoices.map(({ lineItems, ...head }) => head) })],
      ...['nov', 'dec', 'mar'].map((id) => [`${INVOICES}/${id}`, () => invoices.find((i) => i.id === id)]),
    ]),
  });
  t.after(() => app.close());
  const of = (id, start, end, cents, more) => ({ id, statusName: 'PAID', startDate: `${start}T00:00:00Z`, endDate: `${end}T00:00:00Z`, updated: `${end}T04:00:00Z`, lineItems: [line(start, 'Cluster hours', cents, HARBOR)], ...more });
  const dropped = (updated) => of('nov', '2026-11-01', '2026-12-01', 2800, { statusName: 'FORGIVEN', updated });
  invoices = [of('dec', '2026-12-01', '2027-01-01', 1, { statusName: 'PENDING' }), dropped('2026-12-09T10:00:00Z')];
  await connect(app, { provider: 'mongodb', values: credentials });
  await runSync(app);
  const all = { from: '2026-11-01', to: '2027-03-03', unit: 'USD' };
  assert.equal(spent(app, all), '0.01');

  app.at('2027-03-03T12:00:00Z');
  invoices = [of('mar', '2027-03-01', '2027-04-01', 2, { statusName: 'PENDING' }), of('dec', '2026-12-01', '2027-01-01', 1), dropped('2027-03-02T10:00:00Z')];
  assert.equal((await runSync(app)).results[0].outcome, 'ok');
  assert.equal(spent(app, all), '0.03');
});

test('credit without a line of its own is taken off on the last day of the invoice', async () => {
  const range = { from: '2026-11-01', to: '2026-12-22' };
  const used = [line('2026-11-02', 'Cluster hours', 1296, HARBOR), line('2026-11-03', 'Cluster hours', 1296, HARBOR)];
  const total = async (more) => {
    const r = await sync([november({ salesTaxCents: 246, ...more })], { range });
    return [r.entries.map((e) => Number(e.amount)).reduce((a, b) => a + b, 0).toFixed(2), r.entries.filter((e) => e.kind === 'credit').map((e) => [e.day, e.amount])];
  };
  assert.deepEqual(await total({ creditsCents: 1000, lineItems: used }), ['18.38', [['2026-11-30', '-10']]]); // 25.92 + 2.46 - 10.00
  assert.deepEqual(await total({ creditsCents: 1000, lineItems: [...used, line('2026-11-03', 'Credit', -1000)] }), ['18.38', [['2026-11-03', '-10']]]);
  assert.deepEqual(await total({ creditsCents: 1000, lineItems: [...used, line('2026-11-03', 'Credit', -400)] }), ['18.38', [['2026-11-03', '-4'], ['2026-11-30', '-6']]]);
  assert.deepEqual(await total({ creditsCents: 1000, lineItems: used, statusName: 'PENDING', salesTaxCents: 246 }), ['25.92', []]); // it still grows
  assert.deepEqual(await total({ creditsCents: 1000, lineItems: used, statusName: 'FORGIVEN' }), ['0.00', [['2026-11-30', '-10']]]);
  const unreadable = await sync([november({ creditsCents: 'n/a', lineItems: used })], { range });
  assert.deepEqual(unreadable.rejected.map((x) => [x.day, x.item, x.why]), [['2026-11-30', 'Credit', 'amount is not a number']]);
});

test('an old invoice that cannot be read costs only its own days', async () => {
  const range = { from: '2026-11-01', to: '2026-12-22' };
  const now = december({ lineItems: [line('2026-12-02', 'Cluster hours', 700, HARBOR)] });
  const failing = (status, head = november()) => ({ range, list: { results: [now, head].map(({ lineItems, ...rest }) => rest) }, routes: [[`${INVOICES}/${head.id}`, reply(status, { detail: 'No.' })]] });
  for (const [status, unread, later] of [[500, { from: '2026-11-01', to: '2026-11-30' }, true], [404, null, false]]) {
    const r = await sync([now], failing(status));
    assert.deepEqual(lines(r), [['2026-12-02', HARBOR.groupId, 'Cluster hours', 'usage', '7']]);
    assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-11-01', '2026-12-22', 'complete'], ['2026-11-01', '2026-11-30', 'partial']]);
    assert.deepEqual([r.gaps.map((g) => [g.what, g.minor ?? false]), r.unread], [[['invoice from 2026-11-01 to 2026-11-30', false]], unread], later);
  }
  // One from before these days is wanted for a refund, and that is as new as its last change.
  const old = november({ id: 'aug', startDate: '2026-08-01T00:00:00Z', endDate: '2026-09-01T00:00:00Z', updated: '2026-12-05T04:00:00Z' });
  assert.deepEqual((await sync([now], failing(500, old))).covered.map((c) => [c.from, c.to, c.state]), [['2026-11-01', '2026-12-22', 'complete'], ['2026-12-05', '2026-12-05', 'partial']]);
  // Without the one of today nothing is known about this month.
  await assert.rejects(sync([], { list: { results: [december()] }, routes: [[`${INVOICES}/dec`, reply(500, {})]] }), { kind: 'unavailable' });
});

test('days an earlier sync could not read are read together with these', async () => {
  const r = await syncWith(mongodb, atlas([december(), november({ lineItems: [line('2026-11-05', 'Cluster hours', 100, HARBOR)] })]), { credentials, older: { from: '2026-11-01', to: '2026-11-30' } });
  assert.deepEqual([lines(r), r.covered.map((c) => [c.from, c.to])], [[['2026-11-05', HARBOR.groupId, 'Cluster hours', 'usage', '1']], [['2026-11-01', '2026-12-22']]]);
});

test('a very large invoice is read by itself, and one that is too large says so', async () => {
  const range = { from: '2026-11-01', to: '2026-12-22' };
  const big = (invoice, size) => [`${INVOICES}/${invoice.id}`, reply(200, invoice, { headers: { 'content-length': String(size) } })];
  const now = december({ lineItems: [line('2026-12-02', 'Cluster hours', 700, HARBOR)] });
  const list = { results: [now, november()].map(({ lineItems, ...head }) => head) };
  const large = await sync([], { range, list, routes: [big(now, 22 * 1024 * 1024), [`${INVOICES}/nov`, november()]] });
  assert.deepEqual([lines(large), large.gaps], [[['2026-12-02', HARBOR.groupId, 'Cluster hours', 'usage', '7']], []]);
  const tooLarge = await sync([], { range, list, routes: [[`${INVOICES}/dec`, now], big(november(), 65 * 1024 * 1024)] });
  assert.deepEqual([lines(tooLarge).length, tooLarge.gaps.map((g) => g.what), tooLarge.unread], [1, ['invoice from 2026-11-01 to 2026-11-30'], null]); // it would be as large the next time
});

test('a payment that was undone does not make the use free', async () => {
  const paid = (statusName) => sync([november({
    lineItems: [line('2026-11-02', 'Cluster hours', 10000, HARBOR)],
    payments: [{ id: 'pay-1', statusName, amountPaidCents: 10000 }, { id: 'pay-2', statusName: 'PAID', amountPaidCents: 10000 }],
    refunds: [{ paymentId: 'pay-1', amountCents: 10000, created: '2026-12-10T10:00:00Z' }],
  })], { range: { from: '2026-11-01', to: '2026-12-22' } });
  const kinds = async (status) => lines(await paid(status)).slice(1).map(([, , item, kind, amount]) => [item, kind, amount]);
  assert.deepEqual(await kinds('REFUNDED'), [['Refund, to be paid in another way', 'memo', '-100']]);
  assert.deepEqual(await kinds('PENDING_REVERSAL'), [['Refund, to be paid in another way', 'memo', '-100']]);
  assert.deepEqual(await kinds('PAID'), [['Refund', 'refund', '-100']]);
});

test('billed through a marketplace, the lines are shown but not counted', async () => {
  const r = await sync([december({ lineItems: [line('2026-12-01', 'Cluster hours', 192, HARBOR), line('2026-12-01', 'Credit', -20)] })], { options: { marketplace: 'yes' } });
  assert.deepEqual(r.entries.map((e) => [e.item, e.kind, e.amount]), [['Cluster hours', 'memo', '1.92'], ['Credit', 'memo', '-0.2']]);
  assert.deepEqual(r.sources.map((s) => s.name), ['Harbor']);
});

test('a missing or malformed amount or date is rejected, never read as zero', async () => {
  const r = await sync([
    december({ lineItems: [
      line('2026-12-03', 'Cluster hours', null, HARBOR),
      line('2026-12-04', 'Cluster hours', 'n/a', HARBOR),
      line('2026-12-05', 'Cluster hours', 100, { ...HARBOR, startDate: null }),
      line('2026-12-06', 'Cluster hours', 100, HARBOR),
    ] }),
    november({ salesTaxCents: 'n/a', endDate: null, refunds: [{ created: '2026-12-07T10:00:00Z' }] }),
  ]);
  assert.deepEqual(lines(r), [['2026-12-06', HARBOR.groupId, 'Cluster hours', 'usage', '1']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    [null, 'Sales tax', 'has no readable date'],
    ['2026-12-07', 'Refund', 'amount is missing'],
    ['2026-12-03', 'Cluster hours', 'amount is missing'],
    ['2026-12-04', 'Cluster hours', 'amount is not a number'],
    [null, 'Cluster hours', 'has no readable date'],
  ]);
});

test('reads every page of invoices, and says so when it stops', async () => {
  const heads = (n, more = {}) => Array.from({ length: n }, (_, i) => ({ id: `old-${i}`, startDate: '2020-01-01T00:00:00Z', endDate: '2020-02-01T00:00:00Z', updated: '2020-02-01T00:00:00Z', ...more }));
  const invoice = december({ lineItems: [line('2026-12-20', 'Cluster hours', 300, HARBOR)] });
  const two = await sync([invoice], { list: ({ url }) => ({ results: url.searchParams.get('pageNum') === '1' ? heads(500) : [{ id: 'dec', endDate: invoice.endDate }] }) });
  assert.deepEqual([lines(two), two.gaps], [[['2026-12-20', HARBOR.groupId, 'Cluster hours', 'usage', '3']], []]);

  const endless = await sync([], { list: { results: heads(500) } });
  assert.equal(endless.calls.filter((c) => c.url.pathname.endsWith('/invoices')).length, 10);
  assert.deepEqual([endless.covered[0].state, endless.covered[0].reason, endless.gaps.map((g) => g.what)], ['partial', 'truncated', ['older invoices']]);
});

test('an organization without charges is known to be free', async () => {
  const none = await sync([]);
  const free = await sync([december({ statusName: 'FREE', subtotalCents: 0, salesTaxCents: 0, lineItems: undefined })]);
  for (const r of [none, free]) {
    assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
    assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  }
});

test('an answer without the documented lists fails instead of showing no cost', async () => {
  const failing = async (invoices, more) => (await sync(invoices, more).catch((e) => e)).kind;
  assert.equal(await failing([december({ subtotalCents: 500, lineItems: undefined })]), 'bad_response');
  assert.equal(await failing([], { list: {} }), 'bad_response');
  assert.equal(await failing([], { signIn: {} }), 'bad_response');
  assert.equal(await failing([], { orgs: { results: [{ id: ORG, name: 'Acme', isDeleted: true }] } }), 'bad_response');
});

test('the check signs in, finds the organization and proves that billing can be read', async () => {
  const calls = [];
  const list = (call) => { calls.push(call.url.search); return { results: [] }; };
  assert.deepEqual(await checkWith(mongodb, atlas([], { list }), { credentials }), { identity: { id: ORG, label: 'Acme' } });
  assert.deepEqual(calls, ['?viewLinkedInvoices=false&itemsPerPage=1']);
});

test('a refusal is explained by its cause, and never shows the secret', async () => {
  const failing = async (more) => {
    const err = await checkWith(mongodb, atlas([], more), { credentials }).catch((e) => e);
    return [err.kind, mongodb.explain(err), err.message];
  };
  const refused = (error, errorCode, detail) => reply(error, { error, errorCode, detail, reason: 'Refused' });

  const wrongId = await failing({ signIn: reply(400, { error: 'invalid_request', error_description: 'The provided credentials are not valid.' }) });
  const wrongSecret = await failing({ signIn: reply(401, { error: 'invalid_client', error_description: 'Invalid credentials provided.' }) });
  assert.deepEqual([wrongId[0], wrongSecret[0]], ['rejected', 'auth']);
  for (const [, text] of [wrongId, wrongSecret]) assert.match(text, /did not accept this client ID and secret/);

  const role = await failing({ list: refused(401, 'USER_UNAUTHORIZED', 'Current user is not authorized to perform this action.') });
  assert.equal(role[0], 'auth');
  assert.match(role[1], /Organization Billing Viewer/);

  const address = await failing({ orgs: refused(403, 'IP_ADDRESS_NOT_ON_WHITELIST', 'IP address 203.0.113.7 is not allowed to access this resource.') });
  assert.equal(address[0], 'permission');
  assert.match(address[1], /IP address/);
  const signIn = await failing({ signIn: reply(403, { error: 'access_denied', error_description: 'IP access list validation failed for the service account.' }) });
  assert.match(signIn[1], /Add it to the access list of the service account/);

  const unpaid = await failing({ list: refused(402, 'ACCOUNT_SUSPENDED', 'Organization has an unpaid invoice that is more than 30 days old. token-1') });
  assert.equal(unpaid[1], null); // Atlas says it well enough itself
  assert.match(unpaid[2], /unpaid invoice that is more than 30 days old\. \[hidden\]/);
});

test('knows the client ID and secret of a service account', () => {
  const { looksLike, problem } = mongodb.credential;
  assert.ok(looksLike(credentials.clientId) && looksLike(credentials.clientSecret));
  assert.ok(!looksLike('mdb_sa_id_123') && !looksLike('abcdefgh') && !looksLike('mongodb+srv://user:pass@harbor.example.com'));
  assert.equal(problem(credentials), null);
  assert.match(problem({ clientId: 'abcdefgh', clientSecret: '01234567-89ab-cdef-0123-456789abcdef' }), /starts with mdb_sa_id_/); // an API key pair
});
