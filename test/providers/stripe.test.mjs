import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays } from '../../src/engine/days.mjs';
import stripe from '../../src/providers/stripe.mjs';
import { joined } from '../../src/sync/parts.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const LIST = 'GET https://api.stripe.com/v1/balance_transactions';
const ACCOUNT = ['GET https://api.stripe.com/v1/account', {
  id: 'acct_harbor1', object: 'account', business_profile: { name: 'Harbor Tools Ltd' }, settings: { dashboard: { display_name: 'Harbor', timezone: 'Europe/Paris' } },
}];
const forbidden = reply(403, { error: { type: 'invalid_request_error', message: 'The API key does not have the required permissions for this endpoint.' } });

let next = 1;
const at = (moment) => Date.parse(moment) / 1000;
const txn = (moment, category, amount, fee = 0, more = {}) => ({
  id: `txn_${next++}`, object: 'balance_transaction', amount, fee, net: amount - fee, currency: 'usd', created: at(moment), available_on: at(moment) + 172800,
  balance_type: 'payments', type: category, reporting_category: category, status: 'available', ...more,
});
const page = (data, has_more = false) => ({ object: 'list', url: '/v1/balance_transactions', has_more, data });
const lines = (r) => r.revenue.map((x) => [x.day, x.type, x.unit, x.amount]);
/** A Stripe that knows these payments, newest first, and gives them out a page at a time. */
const shop = (rows, size = 100) => ({ url: { searchParams: q } }) => {
  const list = rows.filter((row) => row.created >= Number(q.get('created[gte]')) && row.created < Number(q.get('created[lt]')));
  const start = list.findIndex((row) => row.id === q.get('starting_after')) + 1;
  return page(list.slice(start, start + size), list.length > start + size);
};
const payments = (count, moment) => Array.from({ length: count }, () => txn(moment, 'charge', 100));
const asked = (r) => r.calls.filter((c) => c.url.pathname === '/v1/balance_transactions').map(({ url: { searchParams: q } }) => [q.get('created[gte]'), q.get('created[lt]')].map((s) => new Date(s * 1000).toISOString().slice(0, 10)));

test('adds up payments, refunds and fees per day', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn('2026-12-06T10:00:00Z', 'refund', -1099),
    txn('2026-12-05T23:59:59Z', 'charge', 1999, 88),
    txn('2026-12-05T00:00:00Z', 'charge', 4901, 172, { type: 'payment' }),
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-06', 'refund', 'USD', '10.99'],
    ['2026-12-05', 'income', 'USD', '69'],
    ['2026-12-05', 'fee', 'USD', '2.6'],
  ]);
  assert.deepEqual(r.identity, { id: 'acct_harbor1', label: 'Harbor' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.entries, r.gaps, r.rejected], [[], [], []]);
});

test('knows how many decimals each currency has', async () => {
  const paid = (currency, amount, fee) => txn('2026-12-05T10:00:00Z', 'charge', amount, fee, { currency });
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    paid('eur', 123456, 1), paid('jpy', 500, 18), paid('krw', 1000, 40), paid('kwd', 1250, 45), paid('isk', 50000, 1500), paid('ugx', 500, 0),
  ])]]);
  assert.deepEqual(r.revenue.map((x) => [x.unit, x.type, x.amount]), [
    ['EUR', 'income', '1234.56'], ['EUR', 'fee', '0.01'],
    ['JPY', 'income', '500'], ['JPY', 'fee', '18'],
    ['KRW', 'income', '1000'], ['KRW', 'fee', '40'],
    ['KWD', 'income', '1.25'], ['KWD', 'fee', '0.045'],
    ['ISK', 'income', '500'], ['ISK', 'fee', '15'],
    ['UGX', 'income', '5'],
  ]);
});

test('disputes, failed debits and refunds that came back', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn('2026-12-08T10:00:00Z', 'dispute_reversal', 5000, 0, { type: 'adjustment' }),
    txn('2026-12-07T12:00:00Z', 'refund_failure', 700),
    txn('2026-12-07T11:00:00Z', 'refund', -2500),
    txn('2026-12-06T10:00:00Z', 'charge_failure', -3000, 0, { type: 'payment_failure_refund' }),
    txn('2026-12-05T10:00:00Z', 'dispute', -5000, 1500, { type: 'adjustment' }),
    txn('2026-12-04T10:00:00Z', 'partial_capture_reversal', -4000, -20, { type: 'refund' }),
    txn('2026-12-04T10:00:00Z', 'charge', 10000, 320),
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-08', 'refund', 'USD', '-50'], // a dispute won: the money is back, and that is no new income
    ['2026-12-07', 'refund', 'USD', '18'],
    ['2026-12-06', 'refund', 'USD', '30'],
    ['2026-12-05', 'refund', 'USD', '50'],
    ['2026-12-05', 'fee', 'USD', '15'],
    ['2026-12-04', 'income', 'USD', '60'],
    ['2026-12-04', 'fee', 'USD', '3'],
  ]);
});

test('moving money is neither income nor a cost, but its fee is', async () => {
  const moment = '2026-12-05T10:00:00Z';
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn(moment, 'payout', -90000, 900), // an instant payout
    txn(moment, 'payout_reversal', 90000, 0, { type: 'payout_failure' }),
    txn(moment, 'topup', 20000),
    txn(moment, 'risk_reserved_funds', -1000, 0, { type: 'reserved_funds' }),
    txn(moment, 'connect_reserved_funds', -1000, 0, { type: 'reserve_transaction' }),
    txn(moment, 'issuing_transaction', -1234, 0, { balance_type: 'issuing' }),
    txn(moment, 'tax_fund', -300),
  ])]]);
  assert.deepEqual(lines(r), [['2026-12-05', 'fee', 'USD', '9']]);
  assert.deepEqual(r.gaps, []);
});

test('a platform keeps its fee, whichever way its sellers are paid', async () => {
  // A destination charge: $10.00 comes in, all of it goes to the seller, $1.23 comes back.
  const at5 = '2026-12-05T10:00:00Z';
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn(at5, 'charge', 1000, 59),
    txn(at5, 'transfer', -1000),
    txn(at5, 'platform_earning', 123, 0, { type: 'application_fee' }),
    // A seller paid later, and part of it taken back.
    txn('2026-12-08T10:00:00Z', 'transfer', -4000),
    txn('2026-12-08T10:00:00Z', 'transfer_reversal', 500, 0, { type: 'transfer_refund' }),
    txn('2026-12-09T10:00:00Z', 'transfer_reversal', 700, 0, { type: 'transfer_cancel' }),
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-05', 'income', 'USD', '11.23'],
    ['2026-12-05', 'fee', 'USD', '0.59'],
    ['2026-12-05', 'passed_on', 'USD', '10'],
    ['2026-12-08', 'passed_on', 'USD', '35'],
    ['2026-12-09', 'passed_on', 'USD', '-7'],
  ]);
  assert.deepEqual(r.gaps, []);
});

test('sales tax that Stripe hands over is neither a fee nor yours', async () => {
  const detail = (type, amount) => ({ type, amount, currency: 'usd', application: null, description: null });
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn('2026-12-05T10:00:00Z', 'charge', 1200, 265, { fee_details: [detail('stripe_fee', 60), detail('tax', 5), detail('withheld_tax', 200)] }),
  ])]]);
  assert.deepEqual(lines(r), [['2026-12-05', 'income', 'USD', '12'], ['2026-12-05', 'fee', 'USD', '0.65'], ['2026-12-05', 'passed_on', 'USD', '2']]);
});

test('money that is gone for another reason is named, not lost', async () => {
  const moment = '2026-12-05T10:00:00Z';
  const names = ['tax_withholding', 'connect_collection_transfer', 'contribution', 'climate_order_purchase'];
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page(names.map((name) => txn(moment, name, -500)))]]);
  assert.deepEqual([r.revenue, r.gaps.map((g) => g.what)], [[], names.map((name) => `1 transaction (${name})`)]);
});

test('fees that Stripe charges apart, their tax, and platform fees', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn('2026-12-06T10:00:00Z', 'platform_earning_refund', -150, 0, { type: 'application_fee_refund' }),
    txn('2026-12-06T09:00:00Z', 'platform_earning', 1500, 0, { type: 'application_fee' }),
    txn('2026-12-05T10:00:00Z', 'fee', -725, 0, { type: 'stripe_fee' }),
    txn('2026-12-05T10:00:00Z', 'tax', -145, 0, { type: 'tax_fee' }),
    txn('2026-12-05T10:00:00Z', 'other_adjustment', -30, 0, { type: 'stripe_fx_fee' }),
  ])]]);
  assert.deepEqual(lines(r), [
    ['2026-12-06', 'refund', 'USD', '1.5'],
    ['2026-12-06', 'income', 'USD', '15'],
    ['2026-12-05', 'fee', 'USD', '9'],
  ]);
});

test('free credit from Stripe is not income, and the fees it pays are not a cost', async () => {
  const credit = { balance_type: 'fee_credits' };
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn('2026-12-05T10:00:00Z', 'fee', -320, 0, { ...credit, type: 'stripe_fee' }),
    txn('2026-12-04T10:00:00Z', 'fee_credit_funding', 100000, 0, credit),
  ])]]);
  assert.deepEqual([r.revenue, r.gaps], [[], []]);
});

test('goes by the type of a transaction when its category says nothing', async () => {
  const other = (moment, type, amount) => txn(moment, 'other_adjustment', amount, 0, { type });
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    other('2026-12-07T10:00:00Z', 'obligation_outbound', -900), // the money only moves
    other('2026-12-06T10:00:00Z', 'payment_reversal', -4000),
    other('2026-12-05T10:00:00Z', 'payment_unreconciled', 2500),
  ])]]);
  assert.deepEqual(lines(r), [['2026-12-06', 'refund', 'USD', '40'], ['2026-12-05', 'income', 'USD', '25']]);
  assert.deepEqual(r.gaps, []);
});

test('an adjustment Stripe does not explain is listed, not counted', async () => {
  const moment = '2026-12-05T10:00:00Z';
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn(moment, 'other_adjustment', -500, 0, { type: 'adjustment' }), txn(moment, 'other_adjustment', 200, 0, { type: 'adjustment' }), txn(moment, 'something_new', 1),
  ])]]);
  assert.deepEqual(r.revenue, []);
  assert.deepEqual(r.gaps.map((g) => g.what), ['2 transactions (other_adjustment)', '1 transaction (something_new)']);
});

test('money that only moves is left out, and a reward for paying by card is named', async () => {
  const moment = '2026-12-05T10:00:00Z';
  const kinds = ['currency_conversion', 'anticipation_repayment', 'issuing_transaction', 'payout', 'reward', 'issuing_disbursement'];
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page(kinds.map((kind) => txn(moment, kind, 1234)))]]);
  assert.deepEqual([r.revenue, r.gaps.map((g) => g.what)], [[], ['1 transaction (reward)', '1 transaction (issuing_disbursement)']]);
});

test('a dispute that is won with its fee, and a refund that never arrived, leave the income as it was', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn('2026-12-10T10:00:00Z', 'dispute_reversal', 2000, -1500, { type: 'adjustment' }),
    txn('2026-12-09T10:00:00Z', 'refund_failure', 5000),
    txn('2026-12-04T10:00:00Z', 'refund', -5000),
    txn('2026-12-03T11:00:00Z', 'dispute', -2000, 1500, { type: 'adjustment' }),
    txn('2026-12-03T10:00:00Z', 'charge', 10000),
  ])]]);
  const of = (type) => r.revenue.filter((x) => x.type === type).map((x) => x.amount);
  assert.deepEqual([of('income'), of('refund'), of('fee')], [['100'], ['-20', '-50', '50', '20'], ['-15', '15']]);
});

test('reads a busy account to the end, and every payment once', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, shop([
    ...payments(1, '2026-12-22T23:59:59Z'), ...payments(1, '2026-12-16T00:00:00Z'), ...payments(130, '2026-12-15T23:59:59Z'),
    ...payments(200, '2026-12-05T10:00:00Z'), ...payments(50, '2026-12-04T10:00:00Z'), ...payments(1, '2026-12-01T00:00:00Z'),
  ])]]);
  assert.deepEqual(lines(r).map(([day, , , amount]) => [day, amount]).sort(), [
    ['2026-12-01', '1'], ['2026-12-04', '50'], ['2026-12-05', '200'], ['2026-12-15', '130'], ['2026-12-16', '1'], ['2026-12-22', '1'],
  ]);
  assert.deepEqual([joined(r.covered), r.gaps], [[{ from: '2026-12-01', to: '2026-12-22' }], []]);
  // First all of it, to see if one page is enough. Then a week at a time, back from today: 1, 2, 3 and 1 pages.
  assert.deepEqual(asked(r).sort(), [
    ['2026-12-01', '2026-12-02'], ['2026-12-01', '2026-12-23'],
    ['2026-12-02', '2026-12-09'], ['2026-12-02', '2026-12-09'], ['2026-12-02', '2026-12-09'],
    ['2026-12-09', '2026-12-16'], ['2026-12-09', '2026-12-16'],
    ['2026-12-16', '2026-12-23'],
  ]);
});

test('a quiet account takes one request for a long history', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, shop(payments(100, '2025-12-24T10:00:00Z'))]], { range: { from: '2025-11-18', to: '2026-12-22' } });
  assert.deepEqual(asked(r), [['2025-11-18', '2026-12-23']]);
  assert.deepEqual(lines(r), [['2025-12-24', 'income', 'USD', '100']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2025-11-18', '2026-12-22']]);
});

test('asks with the documented headers and parameters', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([])]]);
  const [account, list] = r.calls;
  assert.deepEqual(Object.fromEntries(list.url.searchParams), { 'created[gte]': '1796083200', 'created[lt]': '1797984000', limit: '100' });
  assert.equal(account.url.href, 'https://api.stripe.com/v1/account');
  for (const { headers } of r.calls) {
    assert.equal(headers.authorization, 'Bearer test-key-not-a-real-credential');
    assert.equal(headers['stripe-version'], '2026-12-16.endive');
  }
});

test('a shop with more than a page a day is read day by day, and the older days follow on the next sync', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T15:00:00Z') });
  // Three payments a day from December 1 to 22, two on a page. A page takes three seconds.
  const all = shop(Array.from({ length: 22 }, (_, i) => payments(3, `2026-12-${String(22 - i).padStart(2, '0')}T10:00:00Z`)).flat(), 2);
  const slow = (request) => { t.mock.timers.tick(3_000); return all(request); };
  const r = await syncWith(stripe, [ACCOUNT, [LIST, slow]]);
  assert.deepEqual(asked(r).slice(0, 3), [['2026-12-01', '2026-12-23'], ['2026-12-22', '2026-12-23'], ['2026-12-22', '2026-12-23']]);
  const whole = [...new Set(r.revenue.map((x) => x.day))];
  assert.deepEqual(r.revenue.map((x) => x.amount), whole.map(() => '3'), 'no day is read in part');
  assert.deepEqual(r.covered.map((c) => c.from), whole);
  assert.ok(whole.length > 10 && whole.length < 22, `${whole.length} days`);
  assert.deepEqual(r.unread, { from: '2026-12-01', to: addDays(whole[0], -1) });
  assert.deepEqual(r.gaps, [{ what: `payments from 2026-12-01 to ${addDays(whole[0], -1)}`, why: 'There is a lot to read, so CostWire gets the older days on the next syncs.' }]);

  const next = await syncWith(stripe, [ACCOUNT, [LIST, all]], { range: { from: '2026-12-16', to: '2026-12-22' }, older: r.unread });
  assert.deepEqual([next.revenue.length, next.unread, next.gaps], [7 + 22 - whole.length, null, []]);
});

test('an amount, date or currency that cannot be read is listed, never counted as zero', async () => {
  const moment = '2026-12-05T10:00:00Z';
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([
    txn(moment, 'charge', 100, 0, { amount: undefined }),
    txn(moment, 'charge', 100, 0, { amount: 'ten' }),
    txn(moment, 'charge', 100, 0, { fee: null }),
    txn(moment, 'charge', 100, 0, { created: null }),
    txn(moment, 'charge', 5000000, 0, { currency: 'usdc' }),
  ])]]);
  assert.deepEqual(lines(r), [['2026-12-05', 'income', 'USD', '1']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [
    [null, 'revenue has no readable date or currency'],
    ['2026-12-05', 'revenue has no readable date or currency'],
    ['2026-12-05', 'amount is missing'],
    ['2026-12-05', 'amount is not a number'],
    ['2026-12-05', 'amount is missing'],
  ]);
});

test('trouble with the name of the account does not cost you the payments', async () => {
  const r = await syncWith(stripe, [['GET https://api.stripe.com/v1/account', reply(500, { error: { message: 'An unknown error occurred' } })], [LIST, page([txn('2026-12-05T10:00:00Z', 'charge', 700)])]]);
  assert.deepEqual([r.identity, lines(r), r.gaps.map((g) => [g.what, g.minor])], [{ unread: true }, [['2026-12-05', 'income', 'USD', '7']], [['whose account it is', true]]]);
});

test('works without the permission to see the account', async () => {
  const routes = [['GET https://api.stripe.com/v1/account', forbidden], [LIST, page([txn('2026-12-05T10:00:00Z', 'charge', 100)])]];
  const r = await syncWith(stripe, routes);
  assert.equal(r.identity, null);
  assert.deepEqual(lines(r), [['2026-12-05', 'income', 'USD', '1']]);
  assert.deepEqual(await checkWith(stripe, routes), { identity: null, warnings: [] });
});

test('an account without payments has nothing to show and no gaps', async () => {
  const r = await syncWith(stripe, [ACCOUNT, [LIST, page([])]]);
  assert.deepEqual([r.revenue, r.entries, r.gaps, r.rejected], [[], [], [], []]);
  assert.equal(r.covered.length, 1);
});

test('a key that may not read the balance fails the check and the sync', async () => {
  const routes = [ACCOUNT, [LIST, forbidden]];
  for (const run of [checkWith, syncWith]) {
    await assert.rejects(run(stripe, routes), (err) => {
      assert.equal(err.kind, 'permission');
      assert.match(stripe.explain(err), /Balance: Read/);
      return true;
    });
  }
  await assert.rejects(checkWith(stripe, [[LIST, reply(401, { error: { type: 'invalid_request_error', message: 'Invalid API Key provided' } })]]), (err) => {
    assert.equal(err.kind, 'auth');
    assert.match(stripe.explain(err), /does not accept this key/);
    return true;
  });
  await assert.rejects(syncWith(stripe, [ACCOUNT, [LIST, {}]]), { kind: 'bad_response' });
  assert.equal(stripe.explain(new Error('something else')), null);
});

test('takes only keys with limited permissions, and says when one is for a sandbox', async () => {
  const { looksLike, problem } = stripe.credential;
  const key = (start) => start + 'x'.repeat(24);
  assert.equal(looksLike(key('rk_live_')), true);
  assert.equal(looksLike(key('sk_live_')), false); // other companies use this one too
  assert.equal(problem({ key: key('rk_live_') }), null);
  assert.match(problem({ key: key('sk_live_') }), /can do anything in your Stripe account/);
  assert.match(problem({ key: key('sk_org_live_') }), /whole Stripe organization/);
  assert.match(problem({ key: key('pk_live_') }), /publishable key/);
  const checked = await checkWith(stripe, [ACCOUNT, [LIST, page([])]], { credentials: { key: key('rk_test_') } });
  assert.deepEqual(checked.identity, { id: 'acct_harbor1', label: 'Harbor' });
  assert.match(checked.warnings[0], /sandbox/);
});
