import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import digitalocean from '../../src/providers/digitalocean.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const API = 'https://api.digitalocean.com/v2';
const item = (name, gross, discount = '0.00', credit = '0.00') => ({ name, gross, discount, credit, net: 'not read', resource_count: 1 });
const day = (date, items, net_total = '0.00') => ({ period_start: date, period_end: date, status: 'estimated', gross_total: '0.00', net_total, items });
const refused = (status) => reply(status, { id: status === 401 ? 'unauthorized' : 'forbidden', message: status === 401 ? 'Unable to authenticate you.' : 'You are not authorized to perform this operation' });

const PROJECTS = {
  projects: [
    { id: 'proj_1', name: 'Harbor', environment: 'Production', is_default: false },
    { id: 'proj_2', name: 'Papercrane', environment: 'Development', is_default: true },
    { id: 'proj_3', name: 'Unused', environment: 'Staging', is_default: false },
  ],
  meta: { total: 3 },
};
const WALLETS = { account_prepaid_balance: '0.00', wallets: [] };

const routes = (over = {}) => Object.entries({
  'GET /billing/my/costs': { periods: [] },
  'GET /projects': PROJECTS,
  'GET /account': { account: { uuid: 'user_1', name: 'Robin', email: 'robin@example.com', team: { uuid: 'team_1', name: 'Acme' } } },
  'GET /customers/my/billing_history': { billing_history: [], meta: { total: 0 } },
  'GET /billing/my/wallets': WALLETS,
  'GET /billing/my/spend_alerts': { spend_alerts: [] },
  ...over,
}).map(([line, answer]) => [line.replace(' ', ` ${API}`), answer]);

const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.kind, e.amount]);
const asked = (r, path) => r.calls.filter((c) => c.url.pathname === `/v2${path}`);

test('reads every project and day: cost, discount and credit to the cent', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': {
      periods: [
        day('2026-12-20', [item('Harbor', '80.00', '-5.00', '-10.00'), item('No project', '40.07', '0.00', '-5.01')]),
        day('2026-12-21', [item('Harbor', '2.40'), item('Papercrane', '0.036')]),
      ],
    },
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'proj_1', 'usage', '80'],
    ['2026-12-20', 'proj_1', 'discount', '-5'],
    ['2026-12-20', 'proj_1', 'credit', '-10'],
    ['2026-12-20', '', 'usage', '40.07'],
    ['2026-12-20', '', 'credit', '-5.01'],
    ['2026-12-21', 'proj_1', 'usage', '2.4'],
    ['2026-12-21', 'proj_2', 'usage', '0.036'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.class === 'reported' && e.item === 'All products'));
  assert.deepEqual(r.sources, [
    { kind: 'project', ref: 'proj_1', name: 'Harbor', environment: 'production' },
    { kind: 'project', ref: 'proj_2', name: 'Papercrane', environment: 'development' },
  ]);
  assert.deepEqual(r.identity, { id: 'team_1', label: 'Acme' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('asks for daily costs by project, with the token in the header', async () => {
  const r = await syncWith(digitalocean, routes());
  assert.deepEqual(Object.fromEntries(asked(r, '/billing/my/costs')[0].url.searchParams), {
    start_date: '2026-12-01', end_date: '2026-12-22', granularity: 'daily', group_by: 'project',
  });
  assert.ok(r.calls.every((c) => c.method === 'GET' && c.headers.authorization === 'Bearer test-token-not-a-real-credential'));
});

test('a long range is read in windows of 31 days, the newest first, back to the first day there is', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': ({ url }) => ({ periods: [day(url.searchParams.get('start_date'), [item('Harbor', '1.00')])] }),
  }), { range: { from: '2025-11-18', to: '2026-02-05' } });
  assert.deepEqual(asked(r, '/billing/my/costs').map((c) => [c.url.searchParams.get('start_date'), c.url.searchParams.get('end_date')]), [
    ['2026-01-06', '2026-02-05'],
    ['2025-12-06', '2026-01-05'],
    ['2025-12-01', '2025-12-05'],
  ]);
  assert.deepEqual(lines(r).map(([date, , , amount]) => [date, amount]), [['2025-12-01', '1'], ['2025-12-06', '1'], ['2026-01-06', '1']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2025-12-01', '2025-12-05'], ['2025-12-06', '2026-01-05'], ['2026-01-06', '2026-02-05']]);
});

test('older days that fail are asked for again on the next sync, and the newest have to work', async () => {
  const range = { from: '2026-10-22', to: '2026-12-22' };
  const costs = (broken) => ({ url }) => (url.searchParams.get('start_date') === broken ? reply(500, { id: 'server_error', message: 'Unexpected server-side error' }) : { periods: [day(url.searchParams.get('start_date'), [item('Harbor', '1.00')])] });
  const r = await syncWith(digitalocean, routes({ 'GET /billing/my/costs': costs('2026-10-22') }), { range });
  assert.deepEqual(lines(r).map(([date]) => date), ['2026-11-22']);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-11-22', '2026-12-22']]);
  assert.deepEqual(r.unread, { from: '2026-10-22', to: '2026-11-21' });
  assert.deepEqual(r.gaps.map((g) => [g.what, Boolean(g.minor)]), [['costs from 2026-10-22 to 2026-11-21', false]]);
  const next = await syncWith(digitalocean, routes({ 'GET /billing/my/costs': costs() }), { older: r.unread });
  assert.deepEqual(next.covered.map((c) => [c.from, c.to]), [['2026-10-22', '2026-11-21'], ['2026-12-01', '2026-12-22']]);
  await assert.rejects(syncWith(digitalocean, routes({ 'GET /billing/my/costs': costs('2026-11-22') }), { range }), { kind: 'unavailable' });
});

test('an amount that is missing or malformed is rejected, never read as zero', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': {
      periods: [
        day('2026-12-19', [{ name: 'Harbor', discount: '0.00', credit: '0.00' }]),
        day('2026-12-20', [item('Harbor', '1.00', 'n/a')]),
        day('2026-12-21', undefined, '3.00'),
        day('2026-12-18', [], '0.70'),
        { period_start: '2026-12-22', period_end: '2026-12-22', status: 'estimated' },
      ],
    },
  }));
  r.entries.sort((a, b) => a.day.localeCompare(b.day));
  assert.deepEqual(lines(r), [['2026-12-18', '', 'usage', '0.7'], ['2026-12-20', 'proj_1', 'usage', '1'], ['2026-12-21', '', 'usage', '3']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [['2026-12-19', 'amount is missing'], ['2026-12-20', 'amount is not a number'], ['2026-12-22', 'amount is missing']]);
});

test('an answer that is not a cost report fails the sync', async () => {
  await assert.rejects(syncWith(digitalocean, routes({ 'GET /billing/my/costs': { message: 'ok' } })), /not a cost report/);
});

test('a refused token fails with a sentence that helps', async () => {
  for (const [status, kind, words] of [[401, 'auth', /did not accept this token/], [403, 'permission', /billing:read/]]) {
    const over = routes({ 'GET /billing/my/costs': refused(status) });
    await assert.rejects(syncWith(digitalocean, over), (err) => err.kind === kind && words.test(digitalocean.explain(err)));
    await assert.rejects(checkWith(digitalocean, over), { kind });
  }
  assert.equal(digitalocean.explain({ status: 500 }), null);
});

test('the check reads one day and says which team the token belongs to', async () => {
  const range = { from: '2026-12-22', to: '2026-12-22' };
  assert.deepEqual(await checkWith(digitalocean, routes(), { range }), { identity: { id: 'team_1', label: 'Acme' }, warnings: [] });
  // The token of an organization has no team. The person who made it can have several organizations.
  const organization = await checkWith(digitalocean, routes({ 'GET /account': { account: { uuid: 'user_1', name: 'Robin', email: 'robin@example.com' } } }), { range });
  assert.equal(organization.identity, null);
  assert.match(organization.warnings[0], /belongs to no single team/);
  const blind = await checkWith(digitalocean, routes({ 'GET /account': refused(403) }), { range });
  assert.equal(blind.identity, null);
  assert.match(blind.warnings[0], /account:read/);
});

test('with only billing:read the costs arrive under the project names', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': { periods: [day('2026-12-21', [item('Harbor', '2.40'), item('No project', '1.00')])] },
    'GET /projects': refused(403),
    'GET /account': refused(403),
  }));
  assert.deepEqual(lines(r), [['2026-12-21', 'Harbor', 'usage', '2.4'], ['2026-12-21', '', 'usage', '1']]);
  assert.deepEqual(r.sources, [{ kind: 'project', ref: 'Harbor', name: 'Harbor', environment: null, byName: true }]);
  assert.equal(r.identity, null);
  assert.deepEqual(r.gaps, [{ what: 'project ids and environments', why: 'This token may not read them.', minor: true }]);
});

test('projects on a second page are found, and a deleted one keeps its name', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': { periods: [day('2026-12-21', [item('Harbor', '1.00'), item('Lantern', '2.00')])] },
    'GET /projects': ({ url }) => (url.searchParams.get('page') === '2'
      ? { projects: [{ id: 'proj_1', name: 'Harbor', environment: 'Production' }], links: { pages: { prev: `${API}/projects?page=1&per_page=200` } } }
      : { projects: [{ id: 'proj_2', name: 'Papercrane', environment: 'Staging' }], links: { pages: { next: `${API}/projects?page=2&per_page=200` } } }),
  }));
  assert.deepEqual(asked(r, '/projects').map((c) => c.url.search), ['?per_page=200', '?page=2&per_page=200']);
  assert.deepEqual(r.sources.map((s) => [s.ref, s.name, s.environment]), [['proj_1', 'Harbor', 'production'], ['Lantern', 'Lantern', null]]);
});

test('tax is taken from the invoices issued in the range', async () => {
  const history = [
    { type: 'Invoice', amount: '54.00', date: '2026-12-09T10:00:00Z', invoice_uuid: 'inv_deposit', description: 'Invoice' },
    { type: 'Payment', amount: '-31.90', date: '2026-12-01T09:00:00Z' },
    { type: 'Invoice', amount: '31.90', date: '2026-12-01T08:44:38Z', invoice_uuid: 'inv_nov', description: 'Invoice for November 2026' },
    { type: 'Invoice', amount: '30.00', date: '2026-11-01T08:44:38Z', invoice_uuid: 'inv_oct', description: 'Invoice for October 2026' },
  ];
  const summary = (amount) => ({ amount: '1.00', taxes: { name: 'Taxes', amount } });
  const r = await syncWith(digitalocean, routes({
    'GET /customers/my/billing_history': ({ url }) => (url.searchParams.get('page') === '2'
      ? { billing_history: history.slice(2) }
      : { billing_history: history.slice(0, 2), links: { pages: { next: `${API}/customers/my/billing_history?page=2&per_page=200` } } }),
    'GET /customers/my/invoices/inv_deposit/summary': summary('4.00'),
    'GET /customers/my/invoices/inv_nov/summary': summary('4.56'),
  }));
  assert.deepEqual(r.entries.map((e) => [e.day, e.source.kind, e.item, e.kind, e.amount]), [
    ['2026-12-09', 'none', 'Tax', 'tax', '4'],
    ['2026-12-01', 'none', 'Tax', 'tax', '4.56'],
  ]);

  const broken = await syncWith(digitalocean, routes({
    'GET /customers/my/billing_history': { billing_history: history.slice(1, 3) },
    'GET /customers/my/invoices/inv_nov/summary': { taxes: { name: 'Taxes' } },
  }));
  assert.deepEqual([broken.entries, broken.rejected.map((x) => [x.day, x.item, x.why])], [[], [['2026-12-01', 'Tax', 'amount is missing']]]);
});

test('an invoice that is listed twice is taxed once, and one without a number is said to be missing', async () => {
  const invoice = (more) => ({ type: 'Invoice', amount: '31.90', date: '2026-12-01T08:44:38Z', invoice_uuid: 'inv_nov', ...more });
  const read = (...history) => syncWith(digitalocean, routes({
    'GET /customers/my/billing_history': { billing_history: history },
    'GET /customers/my/invoices/inv_nov/summary': { taxes: { name: 'Taxes', amount: '4.56' } },
  }));
  const twice = await read(invoice(), invoice());
  assert.deepEqual([twice.entries.map((e) => e.amount), twice.calls.filter((c) => c.url.pathname.endsWith('/summary')).length, twice.gaps], [['4.56'], 1, []]);

  const nameless = await read(invoice({ invoice_uuid: undefined }), invoice({ invoice_uuid: undefined, date: '2026-10-01T08:44:38Z' }));
  assert.deepEqual(nameless.gaps.map((g) => [g.what, Boolean(g.minor)]), [['tax on an invoice', false]], 'the one from October is not asked for');
  assert.deepEqual(nameless.covered.filter((c) => c.state === 'partial').map((c) => [c.from, c.to]), [['2026-12-01', '2026-12-01']]);
  const undated = await read(invoice({ date: undefined }), invoice({ date: null, invoice_uuid: 'inv_2' }));
  assert.deepEqual([undated.gaps.map((g) => g.what), undated.covered.length, undated.keeps], [['tax on 2 invoices'], 1, ['tax']]);
  assert.deepEqual((await read(invoice())).keeps, [], 'all of it was read');
});

test('more invoices than CostWire reads: the days of the older ones are known in part', async () => {
  const history = Array.from({ length: 102 }, (_, i) => ({ type: 'Invoice', amount: '1.00', date: `2026-12-${String(22 - Math.floor(i / 5)).padStart(2, '0')}T08:00:00Z`, invoice_uuid: `inv_${i}` }));
  const r = await syncWith(digitalocean, routes({
    'GET /customers/my/billing_history': { billing_history: history },
    ...Object.fromEntries(history.map((h) => [`GET /customers/my/invoices/${h.invoice_uuid}/summary`, { taxes: { amount: '0.10' } }])),
  }));
  assert.deepEqual([r.calls.filter((c) => c.url.pathname.endsWith('/summary')).length, r.entries.length, r.entries.at(-1).day], [100, 20, '2026-12-03']);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete'], ['2026-12-02', '2026-12-02', 'partial'], ['2026-12-02', '2026-12-02', 'partial']]);
  assert.deepEqual([r.gaps.map((g) => g.what), r.keeps], [['tax up to 2026-12-02'], ['tax']]);
});

test('one invoice that fails costs its own tax, not that of the others', async () => {
  const history = ['inv_a', 'inv_b', 'inv_c'].map((invoice_uuid, i) => ({ type: 'Invoice', amount: '1.00', date: `2026-12-0${i + 1}T08:00:00Z`, invoice_uuid }));
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': { periods: [day('2026-12-02', [item('Harbor', '2.40')])] },
    'GET /customers/my/billing_history': { billing_history: history },
    'GET /customers/my/invoices/inv_a/summary': { taxes: { amount: '1.00' } },
    'GET /customers/my/invoices/inv_b/summary': reply(404, { id: 'not_found', message: 'The resource you were accessing could not be found.' }),
    'GET /customers/my/invoices/inv_c/summary': { taxes: { amount: '3.00' } },
  }));
  assert.deepEqual(r.entries.filter((e) => e.kind === 'tax').map((e) => [e.day, e.amount]), [['2026-12-03', '3'], ['2026-12-01', '1']]);
  assert.deepEqual(r.gaps.map((g) => [g.what, Boolean(g.minor)]), [['tax on 2026-12-02', false]]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete'], ['2026-12-02', '2026-12-02', 'partial']]);
  assert.deepEqual([r.keeps, r.unread], [['tax'], null], 'asking again for what is not there does not help');
});

test('tax that fails for a moment is asked for again, however old it is', async () => {
  const range = { from: '2026-07-01', to: '2026-12-22' };
  const down = reply(500, { id: 'server_error', message: 'Unexpected server-side error' });
  const costs = { 'GET /billing/my/costs': ({ url }) => ({ periods: [day(url.searchParams.get('start_date'), [item('Harbor', '1.00')])] }) };
  const nothing = await syncWith(digitalocean, routes({ ...costs, 'GET /customers/my/billing_history': down }), { range });
  assert.equal(nothing.entries.length, 6);
  assert.ok(nothing.covered.filter((c) => c.state === 'partial').some((c) => c.from === '2026-07-01'));
  assert.deepEqual([nothing.unread, nothing.gaps.map((g) => [g.what, Boolean(g.minor)])], [range, [['tax', false]]]);

  const history = { billing_history: ['2026-08-01', '2026-12-01'].map((date) => ({ type: 'Invoice', amount: '1.00', date: `${date}T08:00:00Z`, invoice_uuid: `inv_${date}` })) };
  const one = await syncWith(digitalocean, routes({
    ...costs, 'GET /customers/my/billing_history': history,
    'GET /customers/my/invoices/inv_2026-08-01/summary': down,
    'GET /customers/my/invoices/inv_2026-12-01/summary': { taxes: { amount: '1.00' } },
  }), { range });
  assert.deepEqual(one.unread, { from: '2026-08-01', to: '2026-08-01' });
});

test('a refused extra is listed, and the costs are kept', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': { periods: [day('2026-12-21', [item('Harbor', '2.40')])] },
    'GET /customers/my/billing_history': refused(403),
    'GET /billing/my/wallets': refused(403),
    'GET /billing/my/spend_alerts': reply(404, { id: 'not_found', message: 'The resource you requested could not be found.' }),
  }));
  assert.deepEqual(lines(r), [['2026-12-21', 'proj_1', 'usage', '2.4']]);
  assert.deepEqual([r.covered.at(-1), r.unread], [{ from: '2026-12-01', to: '2026-12-22', state: 'partial', reason: 'truncated' }, null]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['tax', 'prepaid balances', 'spend alerts']);
  assert.deepEqual(r.gaps.map((g) => g.minor), [false, true, true], 'without tax, a charge is missing');
  assert.match(r.gaps[2].why, /could not be found/);
  assert.deepEqual([r.readings, r.quotas], [[], []]);
});

test('adds up prepaid money and credit, and lists the top-ups that went through', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/wallets': {
      account_prepaid_balance: '100.00',
      trial_credit: { balance: '10.50', expires_at: '2027-01-31T23:59:59Z' },
      wallets: [{ type: 'agents_and_inference', balance: '25.25' }],
    },
    'GET /billing/my/wallets/agents_and_inference/deposits': {
      deposits: [
        { id: 'dep_3', amount: '50.00', status: 'settling', created_at: '2026-12-20T10:00:00Z' },
        { id: 'dep_2', amount: '50.00', tax_amount: '4.00', total_amount: '54.00', status: 'completed', created_at: '2026-12-09T15:04:05Z', completed_at: '2026-12-09T15:04:09Z' },
        { id: 'dep_1', amount: '5.00', status: 'failed', created_at: '2026-12-08T10:00:00Z' },
      ],
    },
  }));
  assert.deepEqual(r.readings, [{ unit: 'USD', amount: '135.75', label: 'Prepaid balance and credit (credit expires from 2027-01-31)', parts: { toppedUp: '125.25', granted: '10.5' }, pays: 'all products, part of it only for inference and agents', after: 'stops' }]);
  assert.deepEqual(r.events, [{ ref: 'dep_2', at: '2026-12-09T15:04:09.000Z', kind: 'top_up', amount: '50', unit: 'USD' }]);
  assert.equal(r.spendFromBalance, false);

  const broken = await syncWith(digitalocean, routes({ 'GET /billing/my/wallets': { wallets: [{ type: 'agents_and_inference', balance: '25.25' }] }, 'GET /billing/my/wallets/agents_and_inference/deposits': { deposits: [] } }));
  assert.deepEqual([broken.readings, broken.rejected.map((x) => [x.what, x.why])], [[], [['balance', 'amount is missing']]]);
});

test('says what the money can pay for', async () => {
  const pays = async (general, credit, inference) => {
    const r = await syncWith(digitalocean, routes({
      'GET /billing/my/wallets': { account_prepaid_balance: general, trial_credit: credit && { balance: credit }, wallets: [{ type: 'agents_and_inference', balance: inference }] },
      'GET /billing/my/wallets/agents_and_inference/deposits': { deposits: [] },
    }));
    return r.readings.map((x) => [x.amount, x.pays]);
  };
  assert.deepEqual(await pays('0.00', null, '25.25'), [['25.25', 'inference and agents only']]);
  assert.deepEqual(await pays('0.00', '10.00', '25.25'), [['35.25', 'all products, part of it only for inference and agents']]);
  assert.deepEqual(await pays('5.00', '10.00', '0.00'), [['15', null]]);
  assert.deepEqual(await pays('0.00', '0.00', '0.00'), [['0', null]]);
});

test('an empty balance is an alarm for those who paid for inference, and only for them', async () => {
  const after = async (wallet, deposits = []) => {
    const r = await syncWith(digitalocean, routes({
      'GET /billing/my/wallets': { account_prepaid_balance: '0.00', wallets: [{ type: 'agents_and_inference', balance: '0.00', ...wallet }] },
      'GET /billing/my/wallets/agents_and_inference/deposits': { deposits },
    }));
    return r.readings.map((x) => [x.amount, x.after, x.pays])[0];
  };
  assert.deepEqual(await after({}), ['0', 'billed', null]);
  assert.deepEqual(await after({ balance: '4.00' }), ['4', 'stops', 'inference and agents only']);
  assert.deepEqual(await after({ blocked_products: ['inference'] }), ['0', 'stops', 'inference and agents only']);
  assert.deepEqual(await after({}, [{ id: 'dep_1', amount: '5.00', status: 'completed', completed_at: '2026-12-09T15:04:09Z' }]), ['0', 'stops', 'inference and agents only']);
  assert.deepEqual(await after({}, [{ id: 'dep_1', amount: '5.00', status: 'failed' }]), ['0', 'billed', null]);
});

test('without a team behind the token, an alert is not compared with the wrong amount', async () => {
  for (const account of [{ account: { uuid: 'user_1', name: 'Robin' } }, refused(403)]) {
    const r = await syncWith(digitalocean, routes({
      'GET /account': account,
      'GET /billing/my/costs': { periods: [day('2026-12-21', [item('No project', '4000.00')])] },
      'GET /billing/my/spend_alerts': { spend_alerts: [{ id: '7', name: 'One team', threshold_amount: '500.00', scope: { type: 'account' } }] },
    }));
    assert.deepEqual([r.quotas, r.gaps.map((g) => [g.what, g.minor])], [[], [['spend alerts', true]]]);
  }
});

test('an alert on the whole account is compared with this month after credits', async () => {
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': ({ url }) => (url.searchParams.get('granularity') === 'monthly'
      ? { periods: [{ period_start: '2026-12-01', period_end: '2026-12-31', status: 'estimated', gross_total: '80.00', net_total: '65.40', items: [] }] }
      : { periods: [] }),
    'GET /billing/my/spend_alerts': {
      spend_alerts: [
        { id: '7', name: 'Monthly budget', threshold_amount: '250.00', milestones_percentages: [50, 100], scope: { type: 'account' } },
        { id: '8', name: 'One key', threshold_amount: '5.00', scope: { type: 'model_access_key', model_access_key_name: 'harbor' } },
      ],
    },
  }));
  assert.deepEqual(r.quotas, [{ id: 'spend_alert:7', label: 'Monthly budget', used: 65.4, limit: 250, unit: 'USD', period: 'month', resetsAt: '2027-01-01T00:00:00.000Z', spend: true, after: 'notice' }]);
  assert.deepEqual(Object.fromEntries(asked(r, '/billing/my/costs')[1].url.searchParams), { start_date: '2026-12-01', end_date: '2026-12-22', granularity: 'monthly', group_by: 'project' });
});

test('names, balances and alerts that fail never cost you the charges', async () => {
  const down = reply(500, { id: 'server_error', message: 'Unexpected server-side error' });
  const r = await syncWith(digitalocean, routes({
    'GET /billing/my/costs': { periods: [day('2026-12-21', [item('Harbor', '2.40')])] },
    'GET /projects': down, 'GET /billing/my/wallets': down, 'GET /billing/my/spend_alerts': down,
  }));
  assert.deepEqual(lines(r), [['2026-12-21', 'Harbor', 'usage', '2.4']]);
  assert.deepEqual(r.gaps.map((g) => [g.what, g.minor]), [['project ids and environments', true], ['prepaid balances', true], ['spend alerts', true]]);
  const nobody = await syncWith(digitalocean, routes({ 'GET /account': down, 'GET /billing/my/costs': { periods: [day('2026-12-21', [item('Harbor', '2.40')])] } }));
  assert.deepEqual([nobody.identity, lines(nobody).length], [{ unread: true }, 1]);
});

test('from sync to sync: a project keeps its history without its id, and saved tax stays', async (t) => {
  const costs = ({ url }) => {
    const [from, to] = ['start_date', 'end_date'].map((name) => url.searchParams.get(name));
    return { periods: Array.from({ length: 20 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`).filter((d) => d >= from && d <= to).map((d) => day(d, [item('Harbor', '1.00')])) };
  };
  const history = { billing_history: [{ type: 'Invoice', amount: '31.90', date: '2026-12-01T08:44:38Z', invoice_uuid: 'inv_nov' }] };
  const answers = {
    'GET /billing/my/costs': costs,
    'GET /customers/my/billing_history': history,
    'GET /customers/my/invoices/inv_nov/summary': { taxes: { name: 'Taxes', amount: '4.56' } },
  };
  let now = routes(answers);
  const app = testApp({ now: '2026-12-21T12:00:00Z', transport: (...args) => transport(now)(...args) });
  t.after(() => app.close());
  await connect(app, { provider: 'digitalocean', values: { token: 'test-token-not-a-real-credential' }, name: 'DigitalOcean' });
  await runSync(app);
  const total = () => spent(app, { from: '2026-12-01', to: '2026-12-21' });
  const sources = () => app.store.all("SELECT s.ref, s.name, COUNT(e.id) AS n FROM sources s LEFT JOIN entries e ON e.source_id = s.id WHERE s.kind = 'project' GROUP BY s.id").map((s) => [s.ref, s.name, s.n]);
  assert.deepEqual([total(), sources()], ['24.56', [['proj_1', 'Harbor', 20]]]);

  now = routes({ ...answers, 'GET /projects': refused(403), 'GET /customers/my/invoices/inv_nov/summary': reply(404, { id: 'not_found', message: 'Not found' }) });
  app.at('2026-12-21T14:00:00Z');
  await runSync(app);
  assert.deepEqual([total(), sources()], ['24.56', [['proj_1', 'Harbor', 20]]]);
  now = routes({ ...answers, 'GET /customers/my/billing_history': reply(500, {}) });
  app.at('2026-12-21T16:00:00Z');
  await runSync(app);
  assert.deepEqual([total(), sources()], ['24.56', [['proj_1', 'Harbor', 20]]]);
});

test('an account without any costs is covered, with nothing in it', async () => {
  const r = await syncWith(digitalocean, routes({ 'GET /billing/my/costs': { periods: [day('2026-12-21', []), day('2026-12-22', null)] } }));
  assert.deepEqual([r.entries, r.sources, r.quotas, r.events, r.gaps, r.rejected], [[], [], [], [], [], []]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
  assert.equal(asked(r, '/projects').length, 0);
});

test('recognizes a personal access token by its documented shape', () => {
  const { looksLike } = digitalocean.credential;
  assert.ok(looksLike(`dop_v1_${'0a'.repeat(32)}`));
  assert.ok(!looksLike(`doo_v1_${'0a'.repeat(32)}`));
  assert.ok(!looksLike('dop_v1_short'));
});

test('the number of resources in a project is not what was used, so no amount has a quantity', async () => {
  const r = await syncWith(digitalocean, routes({ 'GET /billing/my/costs': { periods: [day('2026-12-20', [{ ...item('Harbor', '80.00', '-5.00'), resource_count: 12 }])] } }));
  assert.deepEqual(r.entries.map((e) => [e.kind, e.amount, e.quantity, e.measure]), [['usage', '80', null, null], ['discount', '-5', null, null]]);
  assert.equal(digitalocean.can.counts, undefined);
});
