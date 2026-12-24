import assert from 'node:assert/strict';
import test from 'node:test';
import { wayFor, waysIn } from '../../src/providers/contract.mjs';
import twilio from '../../src/providers/twilio.mjs';
import { connect, updateAccount } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { eachDay } from '../../src/engine/days.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { addDecimals, checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const API = 'GET https://api.twilio.com/2010-04-01';
// Shaped like Twilio's ids, but put together here so nobody takes them for real ones.
const id = (prefix, n) => `${prefix}${String(n).padStart(32, '0')}`;
const MAIN = id('AC', 1);
const HARBOR = id('AC', 2);
const PAPERCRANE = id('AC', 3);
const KEY = { accountSid: MAIN, keySid: id('SK', 9), keySecret: 'test-secret-not-a-real-credential' };
const TOKEN = { accountSid: MAIN, authToken: 'test-token-not-a-real-credential' };
const REFUSED = reply(401, { code: 20003, message: 'Authenticate', more_info: 'https://www.twilio.com/docs/errors/20003', status: 401 });

const record = (sid, category, from, to, price, unit) => {
  const used = price !== null && Number(price) === 0 ? '0' : '1';
  return { account_sid: sid, category, start_date: from, end_date: to, price, price_unit: unit, usage: used, count: used };
};

/**
 * Twilio with these bills: { account: { category: { day: price } } }. `whole` is the daily total
 * of the main account with its subaccounts. An account whose bill is a reply answers with that.
 */
function server(bills, { whole = bills[MAIN].totalprice, unit = 'usd' } = {}) {
  return ({ url }) => {
    const [, sid, report] = /^\/2010-04-01\/Accounts\/(\w+)\/Usage\/Records(?:\/(\w+))?\.json$/.exec(url.pathname) ?? assert.fail(`Unexpected request: ${url.pathname}`);
    const query = url.searchParams;
    const [from, to, wanted] = ['StartDate', 'EndDate', 'Category'].map((name) => query.get(name));
    const bill = query.get('IncludeSubaccounts') === 'true' ? { totalprice: whole } : bills[sid];
    if (bill.status) return bill;
    const asked = (days) => Object.entries(days).filter(([day]) => day >= from && day <= to);
    if (!report) {
      return { next_page_uri: null, usage_records: Object.entries(bill).filter(([, days]) => !days.status).map(([category, days]) => {
        const readable = asked(days).map(([, price]) => price).filter((p) => /^-?[\d.]+$/.test(p ?? ''));
        return record(sid, category, from, to, addDecimals(readable), unit);
      }) };
    }
    if (report === 'Today') return { next_page_uri: null, usage_records: [] }; // the check of a key
    assert.equal(report, 'Daily');
    if (bill[wanted]?.status) return bill[wanted];
    return { next_page_uri: null, usage_records: asked(bill[wanted] ?? {}).map(([day, price]) => record(sid, wanted, day, day, price, unit)) };
  };
}

const names = new Map([[MAIN, 'main'], [HARBOR, 'harbor'], [PAPERCRANE, 'papercrane'], ['', 'none']]);
const lines = (r) => r.entries.map((e) => [e.day.slice(8), names.get(e.source.ref), e.item, e.amount]).sort();
const accounts = (...list) => ({ next_page_uri: null, accounts: list.map(([sid, name]) => ({ sid, friendly_name: name, owner_account_sid: MAIN, status: 'active', auth_token: 'secret-token-of-a-subaccount' })) });

test('a day is split into what was bought and adds up to the total to the last digit', async () => {
  const r = await syncWith(twilio, [[API, server({
    [MAIN]: {
      totalprice: { '2026-12-01': '12.34567', '2026-12-02': '3.15' },
      sms: { '2026-12-01': '4.0079', '2026-12-02': '0' },
      'sms-outbound': { '2026-12-01': '4.0079' }, // part of "sms"
      mms: { '2026-12-01': '0.5' },
      'sms-messages-carrierfees': { '2026-12-01': '1.2' },
      calls: { '2026-12-01': '0.085' },
      'calls-sip': { '2026-12-01': '0.015' },
      phonenumbers: { '2026-12-01': '1.15', '2026-12-02': '1.15' },
      transcriptions: { '2026-12-01': '0' },
      lookups: { '2026-12-02': '2' },
    },
  })]], { credentials: KEY });
  assert.deepEqual(lines(r), [
    ['01', 'main', 'Calls · minutes', '0.1'],
    ['01', 'main', 'Other Twilio charges', '5.38777'],
    ['01', 'main', 'Phone numbers', '1.15'],
    ['01', 'main', 'Texting · carrier fees', '1.2'],
    ['01', 'main', 'Texting · messages', '4.5079'],
    ['02', 'main', 'Other Twilio charges', '2'],
    ['02', 'main', 'Phone numbers', '1.15'],
  ]);
  assert.equal(addDecimals(r.entries.map((e) => e.amount)), '15.49567');
  const other = r.entries.find((e) => e.day === '2026-12-01' && e.item === 'Other Twilio charges');
  assert.equal(other.class, 'allocated');
  assert.deepEqual(other.basis, { rule: 'remainder', total: '12.34567', part: '6.9579' });
  assert.ok(r.entries.filter((e) => !e.item.startsWith('Other')).every((e) => e.class === 'reported' && e.unit === 'USD' && e.kind === (e.item === 'Phone numbers' ? 'fee' : 'usage')));
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected, r.readings], [[], [], []]);
  assert.deepEqual(r.identity, { id: MAIN, label: null });
  // Categories that cost nothing, or are part of another one, are not asked for.
  assert.deepEqual(r.calls.map((c) => c.url.searchParams.get('Category')).slice(2).sort(), ['calls', 'calls-sip', 'mms', 'phonenumbers', 'sms', 'sms-messages-carrierfees', 'totalprice']);
});

test('rent, plans, registration and storage are fees: they come once a month', async () => {
  const day = '2026-12-03';
  const monthly = {
    'a2p-registration-fees': 'Texting · registration fees', recordingstorage: 'Calls · storage of recordings', phonenumbers: 'Phone numbers', shortcodes: 'Short codes',
    'authy-monthly-fees': 'Authy · monthly fees', 'engagement-suite-packaged-plans': 'Engagement Suite · plan', premiumsupport: 'Support plan',
  };
  const bill = Object.fromEntries(Object.keys(monthly).map((category, i) => [category, { [day]: `${i + 1}` }]));
  const r = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { [day]: '30', '2026-12-04': '-1' }, ...bill, recordings: { [day]: '2' }, phonenumbers: { [day]: '3', '2026-12-04': '-1' } } })]], { credentials: KEY });
  assert.deepEqual(r.entries.filter((e) => e.kind === 'fee').map((e) => [e.item, e.amount]).sort(), Object.values(monthly).map((item, i) => [item, `${i + 1}`]).sort());
  // Money back for a phone number is a correction, and none of these is part of another one.
  assert.deepEqual(r.entries.filter((e) => e.kind !== 'fee').map((e) => [e.day, e.item, e.kind, e.amount]), [[day, 'Calls · recordings', 'usage', '2'], ['2026-12-04', 'Phone numbers', 'adjustment', '-1']]);
});

test('sends the documented headers and parameters', async () => {
  const r = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } } })]], { credentials: KEY });
  const [whole, summary, total, sms] = r.calls;
  assert.equal(Buffer.from(whole.headers.authorization.replace(/^Basic /, ''), 'base64').toString(), `${KEY.keySid}:test-secret-not-a-real-credential`);
  const asked = ({ url }) => [url.pathname, Object.fromEntries(url.searchParams)];
  const dates = { StartDate: '2026-12-01', EndDate: '2026-12-22', PageSize: '1000' };
  assert.deepEqual(asked(whole), [`/2010-04-01/Accounts/${MAIN}/Usage/Records/Daily.json`, { Category: 'totalprice', IncludeSubaccounts: 'true', ...dates }]);
  assert.deepEqual(asked(summary), [`/2010-04-01/Accounts/${MAIN}/Usage/Records.json`, { IncludeSubaccounts: 'false', ...dates }]);
  assert.deepEqual(asked(total), [`/2010-04-01/Accounts/${MAIN}/Usage/Records/Daily.json`, { Category: 'totalprice', IncludeSubaccounts: 'false', ...dates }]);
  assert.deepEqual(asked(sms), [`/2010-04-01/Accounts/${MAIN}/Usage/Records/Daily.json`, { Category: 'sms', IncludeSubaccounts: 'false', ...dates }]);
  assert.equal(r.calls.length, 4);
});

test('follows the next page as Twilio links it', async () => {
  const usual = server({ [MAIN]: { totalprice: { '2026-12-01': '1.5' }, sms: { '2026-12-01': '1' } } }, { whole: { '2026-12-01': '1.5', '2026-12-02': '0.25' } });
  const next = `/2010-04-01/Accounts/${MAIN}/Usage/Records/Daily.json?Category=totalprice&IncludeSubaccounts=false&PageSize=1000&Page=1&PageToken=PA%3D%3D`;
  const r = await syncWith(twilio, [[API, (call) => {
    const { searchParams: q } = call.url;
    if (q.get('Category') !== 'totalprice' || q.get('IncludeSubaccounts') === 'true') return usual(call);
    if (q.get('PageToken')) {
      assert.equal(call.url.pathname + call.url.search, next);
      return { next_page_uri: null, usage_records: [record(MAIN, 'totalprice', '2026-12-02', '2026-12-02', '0.25', 'usd')] };
    }
    return { ...usual(call), next_page_uri: next };
  }]], { credentials: KEY });
  assert.deepEqual(lines(r), [['01', 'main', 'Other Twilio charges', '0.5'], ['01', 'main', 'Texting · messages', '1'], ['02', 'main', 'Other Twilio charges', '0.25']]);
  assert.deepEqual(r.gaps, []);
});

test('stops at a sane number of pages and says the days are incomplete', async () => {
  const r = await syncWith(twilio, [[API, ({ url }) => ({ usage_records: [], next_page_uri: `${url.pathname}?Page=1` })]], { credentials: KEY });
  assert.equal(r.calls.length, 100, '50 pages of each of two lists');
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'partial', reason: 'truncated' }]);
  assert.equal(r.gaps[0].what, 'some usage records');
});

test('a price that cannot be read is reported, never counted as zero', async () => {
  const bills = { totalprice: { '2026-12-01': '5', '2026-12-02': null, '2026-12-03': 'n/a' }, sms: { '2026-12-01': null, '2026-12-02': '1.25' }, calls: { '2026-12-01': '2' } };
  const r = await syncWith(twilio, [[API, server({ [MAIN]: bills })]], { credentials: KEY, options: { mainOnly: 'yes' } });
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-01', 'Texting · messages', 'amount is missing'],
    ['2026-12-02', 'Other Twilio charges', 'amount is missing'],
    ['2026-12-03', 'Other Twilio charges', 'amount is not a number'],
  ]);
  // The texting cost that could not be read is still part of the total.
  assert.deepEqual(lines(r), [['01', 'main', 'Calls · minutes', '2'], ['01', 'main', 'Other Twilio charges', '3'], ['02', 'main', 'Texting · messages', '1.25']]);

  const whole = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } } }, { whole: { '2026-12-01': null } })]], { credentials: KEY });
  assert.deepEqual(lines(whole), [['01', 'main', 'Texting · messages', '1']]);
  assert.deepEqual(whole.rejected.map((x) => [x.day, x.item, x.why]), [['2026-12-01', 'Subaccounts, not split', 'amount is missing']]);

  // The list of categories only says which ones to read by day. One it cannot price is read too.
  const usual = server({ [MAIN]: { totalprice: { '2026-12-01': '5' }, sms: { '2026-12-01': '5' } } });
  const list = await syncWith(twilio, [[API, (call) => {
    const answer = usual(call);
    if (call.url.pathname.endsWith('/Records.json')) for (const r of answer.usage_records) r.price = null;
    return answer;
  }]], { credentials: KEY });
  assert.deepEqual(lines(list), [['01', 'main', 'Texting · messages', '5']]);
});

test('a day with charges but no total is marked, not passed off as complete', async () => {
  const r = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { '2026-12-02': '1' }, sms: { '2026-12-01': '1', '2026-12-02': '1' } } }, { whole: { '2026-12-01': '1', '2026-12-02': '1' } })]], { credentials: KEY });
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item]), [['2026-12-01', 'Other Twilio charges']]);
  assert.equal(addDecimals(r.entries.map((e) => e.amount)), '2');
});

test('a total below its parts is a correction, except today, when charges are still arriving', async () => {
  const r = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { '2026-12-20': '9', '2026-12-22': '3' }, sms: { '2026-12-20': '10', '2026-12-21': '-0.5', '2026-12-22': '3.0079' }, calls: { '2026-12-22': '0.01' } } }, { whole: { '2026-12-20': '9', '2026-12-21': '-0.5', '2026-12-22': '3' } })]], { credentials: KEY });
  assert.deepEqual(r.entries.map((e) => [e.day, e.item, e.kind, e.amount]).sort(), [
    ['2026-12-20', 'Other Twilio charges', 'adjustment', '-1'],
    ['2026-12-20', 'Texting · messages', 'usage', '10'],
    ['2026-12-21', 'Texting · messages', 'adjustment', '-0.5'],
    ['2026-12-22', 'Calls · minutes', 'usage', '0.01'],
    ['2026-12-22', 'Texting · messages', 'usage', '3.0079'],
  ]);
});

test('amounts are in the currency Twilio bills in', async () => {
  const r = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { '2026-12-01': '2' }, sms: { '2026-12-01': '1.5' } } }, { unit: 'eur' })]], { credentials: KEY });
  assert.deepEqual(r.entries.map((e) => [e.unit, e.amount]), [['EUR', '1.5'], ['EUR', '0.5']]);
});

test('an account that cost nothing takes two requests and is complete', async () => {
  const r = await syncWith(twilio, [[API, server({ [MAIN]: { totalprice: { '2026-12-01': '0' }, sms: { '2026-12-01': '0' } } }, { unit: null })]], { credentials: KEY });
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.equal(r.calls.length, 2);
});

test('with an API key, what subaccounts cost is counted but not split', async () => {
  const bills = { [MAIN]: { totalprice: { '2026-12-01': '10' }, sms: { '2026-12-01': '10' } } };
  const r = await syncWith(twilio, [[API, server(bills, { whole: { '2026-12-01': '17.5', '2026-12-02': '0.3' } })]], { credentials: KEY });
  assert.deepEqual(lines(r), [['01', 'main', 'Texting · messages', '10'], ['01', 'none', 'Subaccounts, not split', '7.5'], ['02', 'none', 'Subaccounts, not split', '0.3']]);
  assert.deepEqual(r.entries.find((e) => e.amount === '7.5').basis, { rule: 'remainder', total: '17.5', part: '10' });
  assert.equal(r.gaps.length, 1);
  assert.match(r.gaps[0].why, /Connect every subaccount with its own key/);

  const rounding = await syncWith(twilio, [[API, server(bills, { whole: { '2026-12-01': '10.00001' } })]], { credentials: KEY });
  assert.equal(addDecimals(rounding.entries.map((e) => e.amount)), '10.00001');
  assert.deepEqual(rounding.gaps, [], 'a rounding difference is no reason to worry anyone');
});

test('subaccounts can be left out, for when each has its own key', async () => {
  const bills = { [MAIN]: { totalprice: { '2026-12-01': '10' }, sms: { '2026-12-01': '10' } } };
  const r = await syncWith(twilio, [[API, server(bills, { whole: { '2026-12-01': '17.5' } })]], { credentials: KEY, options: { mainOnly: 'yes' } });
  assert.deepEqual(lines(r), [['01', 'main', 'Texting · messages', '10']]);
  assert.deepEqual(r.gaps, []);
  assert.ok(r.calls.every((c) => c.url.searchParams.get('IncludeSubaccounts') === 'false'));

  const token = await syncWith(twilio, [
    [API, server({ ...bills, [HARBOR]: { totalprice: { '2026-12-01': '7.5' }, sms: { '2026-12-01': '7.5' } } })],
    [`${API}/Accounts.json`, accounts([MAIN, 'Acme'], [HARBOR, 'Harbor'])],
    [`${API}/Accounts/${MAIN}/Balance.json`, { balance: '1', currency: 'USD' }],
  ], { credentials: TOKEN, options: { mainOnly: 'yes' } });
  assert.deepEqual(lines(token), [['01', 'main', 'Texting · messages', '10']]);
});

test('with the Auth Token, every subaccount is a source and the balance is read', async () => {
  const r = await syncWith(twilio, [
    [API, server({
      [MAIN]: { totalprice: { '2026-12-01': '1.15' }, phonenumbers: { '2026-12-01': '1.15' } },
      [HARBOR]: { totalprice: { '2026-12-01': '4.2', '2026-12-02': '0.1' }, sms: { '2026-12-01': '4.2', '2026-12-02': '0.1' } },
      [PAPERCRANE]: { totalprice: { '2026-12-01': '0' } },
    }, { whole: { '2026-12-01': '5.35', '2026-12-02': '0.1' } })],
    [`${API}/Accounts.json`, accounts([MAIN, 'Acme'], [HARBOR, 'Harbor'], [PAPERCRANE, 'Papercrane'])],
    [`${API}/Accounts/${MAIN}/Balance.json`, { account_sid: MAIN, balance: '23.05', currency: 'USD' }],
  ], { credentials: TOKEN });
  assert.deepEqual(lines(r), [['01', 'harbor', 'Texting · messages', '4.2'], ['01', 'main', 'Phone numbers', '1.15'], ['02', 'harbor', 'Texting · messages', '0.1']]);
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['subaccount', MAIN, 'Acme'], ['subaccount', HARBOR, 'Harbor']]);
  assert.deepEqual(r.readings, [{ unit: 'USD', amount: '23.05', label: 'Balance', parts: null, pays: null, after: 'stops' }]);
  assert.deepEqual(r.gaps, []);
  assert.equal(r.calls.filter((c) => c.url.pathname.includes(PAPERCRANE)).length, 1, 'an idle subaccount takes one request');
  assert.doesNotMatch(JSON.stringify({ ...r, calls: null }), /secret-token/, 'the tokens Twilio sends along are not kept');
});

test('a customer Twilio sends an invoice to can say so', async () => {
  const routes = [
    [API, server({ [MAIN]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } } })],
    [`${API}/Accounts.json`, accounts([MAIN, 'Acme'])],
    [`${API}/Accounts/${MAIN}/Balance.json`, { balance: '-4', currency: 'USD' }],
  ];
  const { readings } = await syncWith(twilio, routes, { credentials: TOKEN, options: { invoiced: 'yes' } });
  assert.deepEqual(readings.map((x) => [x.amount, x.after]), [['-4', 'billed']]);
});

test('the Auth Token logs in with the Account SID, as CostWire 0.1.0 did', async () => {
  const r = await syncWith(twilio, [
    [API, server({ [MAIN]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } } })],
    [`${API}/Accounts.json`, accounts([MAIN, 'Acme'])],
    [`${API}/Accounts/${MAIN}/Balance.json`, { balance: '4', currency: 'USD' }],
  ], { credentials: TOKEN });
  for (const { headers } of r.calls) assert.equal(Buffer.from(headers.authorization.replace(/^Basic /, ''), 'base64').toString(), `${MAIN}:test-token-not-a-real-credential`);
  assert.deepEqual([r.gaps, r.readings.map((x) => x.amount)], [[], ['4']]);

  const [key, token] = waysIn(twilio);
  assert.deepEqual([wayFor(twilio, KEY), wayFor(twilio, TOKEN)], [key, token]);
  assert.deepEqual([key.power, token.power], ['read-only', 'full']);
  assert.deepEqual(token.fields.map((f) => f.env), ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']);
});

test('a price Twilio leaves out is zero only where it says that nothing was used', async () => {
  const usual = server({ [MAIN]: { totalprice: { '2026-12-01': '1', '2026-12-02': null, '2026-12-03': null }, sms: { '2026-12-01': '1' } } });
  const r = await syncWith(twilio, [[API, (call) => {
    const answer = usual(call);
    for (const x of answer.usage_records) if (x.start_date === '2026-12-02') Object.assign(x, { usage: '0', count: '0' });
    return answer;
  }]], { credentials: KEY, options: { mainOnly: 'yes' } });
  assert.deepEqual(lines(r), [['01', 'main', 'Texting · messages', '1']]);
  assert.deepEqual(r.rejected.map((x) => x.day), ['2026-12-03']);
});

test('a refused subaccount does not lose the rest, and its cost is still counted', async () => {
  const routes = (whole) => [
    [API, server({ [MAIN]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } }, [HARBOR]: REFUSED }, { whole: { '2026-12-01': whole } })],
    [`${API}/Accounts.json`, accounts([MAIN, 'Acme'], [HARBOR, 'Harbor'])],
    [`${API}/Accounts/${MAIN}/Balance.json`, { balance: '1', currency: 'USD' }],
  ];
  const r = await syncWith(twilio, routes('3.5'), { credentials: TOKEN });
  assert.deepEqual(lines(r), [['01', 'main', 'Texting · messages', '1'], ['01', 'none', 'Subaccounts, not split', '2.5']]);
  assert.match(r.gaps[0].why, /did not show Harbor/);
  assert.deepEqual((await syncWith(twilio, routes('1'), { credentials: TOKEN })).gaps, [], 'one that cost nothing is not missed');
});

test('a charge and its refund that add up to nothing are on their days all the same', async () => {
  const days = { '2026-12-05': '5', '2026-12-10': '-5' };
  const usual = server({ [MAIN]: { totalprice: days, sms: days } });
  for (const [options, usage] of [[{}, '100'], [{ mainOnly: 'yes' }, '100'], [{}, '-3']]) {
    const used = (call) => {
      const answer = usual(call);
      if (call.url.pathname.endsWith('/Records.json')) for (const r of answer.usage_records) if (r.category === 'sms') Object.assign(r, { usage, count: usage });
      return answer;
    };
    const r = await syncWith(twilio, [[API, used]], { credentials: KEY, options });
    assert.deepEqual(r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]), [['2026-12-05', MAIN, 'Texting · messages', 'usage', '5'], ['2026-12-10', MAIN, 'Texting · messages', 'adjustment', '-5']]);
  }
});

test('what Twilio has trouble with does not lose the rest of the bill', async () => {
  const down = reply(500, { code: 20500, message: 'Internal Server Error', status: 500 });
  const main = { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } };
  const harbor = { totalprice: { '2026-12-01': '6' }, sms: { '2026-12-01': '4' }, calls: { '2026-12-01': '2' } };
  const whole = { whole: { '2026-12-01': '7' } };
  const sync = (bills, more = {}) => syncWith(twilio, Object.entries({
    [API]: server(bills, whole), [`${API}/Accounts.json`]: accounts([MAIN, 'Acme'], [HARBOR, 'Harbor']), [`${API}/Accounts/${MAIN}/Balance.json`]: { balance: '1', currency: 'USD' }, ...more,
  }), { credentials: TOKEN });
  const said = (r) => r.gaps.map((g) => [g.what, g.why, g.minor]);

  const all = await sync({ [MAIN]: main, [HARBOR]: harbor });
  assert.deepEqual([lines(all), all.gaps], [[['01', 'harbor', 'Calls · minutes', '2'], ['01', 'harbor', 'Texting · messages', '4'], ['01', 'main', 'Texting · messages', '1']], []]);
  // A whole subaccount, or its total: then its lines would have nothing to add up to.
  for (const bill of [down, { ...harbor, totalprice: down }]) {
    const r = await sync({ [MAIN]: main, [HARBOR]: bill });
    if (bill === down) assert.deepEqual(lines(r), [['01', 'main', 'Texting · messages', '1'], ['01', 'none', 'Subaccounts, not split', '6']]);
    assert.equal(addDecimals(r.entries.map((e) => e.amount)), '7');
    assert.deepEqual(r.rejected, []);
  }
  // One balance or one list of names.
  const balance = await sync({ [MAIN]: main, [HARBOR]: harbor }, { [`${API}/Accounts/${MAIN}/Balance.json`]: down });
  assert.deepEqual([lines(balance), balance.readings, said(balance)], [lines(all), [], [['balance', 'Twilio balance: HTTP 500, Internal Server Error', true]]]);
  const list = await sync({ [MAIN]: main, [HARBOR]: harbor }, { [`${API}/Accounts.json`]: down });
  assert.deepEqual(lines(list), [['01', 'main', 'Texting · messages', '1'], ['01', 'none', 'Subaccounts, not split', '6']]);
  assert.deepEqual(list.gaps.map((g) => [g.what, g.minor]), [['subaccounts', true], ['which subaccount spent it', true]]);
  // The main account's own usage has to be there.
  await assert.rejects(sync({ [MAIN]: down, [HARBOR]: harbor }), { kind: 'unavailable' });
});

test('one category that fails is part of the other charges, so the day still adds up', async () => {
  const usual = server({ [MAIN]: { totalprice: { '2026-12-01': '10' }, sms: { '2026-12-01': '7' }, calls: { '2026-12-01': '2' } } });
  const r = await syncWith(twilio, [[API, (call) => (call.url.searchParams.get('Category') === 'sms' ? reply(503, { message: 'The Twilio service is temporarily unavailable' }) : usual(call))]], { credentials: KEY });
  assert.deepEqual(lines(r), [['01', 'main', 'Calls · minutes', '2'], ['01', 'main', 'Other Twilio charges', '8']]);
  assert.deepEqual(r.gaps, [{ what: 'Texting · messages', why: 'CostWire could not read all of them this time. What is missing there is part of “Other Twilio charges”.', minor: true }]);
});

test('with more subaccounts than there is time for, the bill is whole and part of it is not split', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T15:00:00Z') });
  const many = Array.from({ length: 60 }, (_, i) => id('AC', 100 + i));
  const bill = { totalprice: { '2026-12-01': '3' }, sms: { '2026-12-01': '1' }, calls: { '2026-12-01': '2' } };
  const slow = server({ [MAIN]: bill, ...Object.fromEntries(many.map((sid) => [sid, bill])) }, { whole: { '2026-12-01': '183' } });
  const r = await syncWith(twilio, [
    [API, (call) => { t.mock.timers.tick(1000); return slow(call); }],
    [`${API}/Accounts.json`, accounts([MAIN, 'Acme'], ...many.map((sid, i) => [sid, `Shop ${i}`]))],
    [`${API}/Accounts/${MAIN}/Balance.json`, { balance: '1', currency: 'USD' }],
  ], { credentials: TOKEN });
  assert.equal(addDecimals(r.entries.map((e) => e.amount)), '183');
  assert.deepEqual([r.rejected, r.covered.map((c) => c.state)], [[], ['complete']]);
  const split = r.sources.length - 1;
  assert.ok(split > 5 && split < 20, `${split} of 60 are split`);
  assert.equal(r.entries.find((e) => e.item === 'Subaccounts, not split').amount, String(3 * (60 - split)));
  assert.match(r.gaps[0].why, new RegExp(`^There was no time left to read ${60 - split} of your 60 subaccounts`));
  assert.ok(r.calls.length < 110);
});

/** A main account for $1 a day and a subaccount for $2 a day until it was closed, and an app that has read them. */
async function company(credentials, closed = '2026-12-31') {
  const every = (amount, from = '2025-11-20', to = '2026-12-31') => Object.fromEntries(eachDay(from, to).map((day) => [day, amount]));
  const bills = { [MAIN]: { totalprice: every('1'), sms: every('1') }, [HARBOR]: { totalprice: every('2', undefined, closed), sms: every('2', undefined, closed) } };
  const answers = { list: accounts([MAIN, 'Acme'], [HARBOR, 'Harbor']) };
  const app = testApp({ now: '2026-12-09T12:00:00Z', transport: transport([
    [API, server(bills, { whole: { ...every('1'), ...every('3', undefined, closed) } })],
    [`${API}/Accounts.json`, () => answers.list],
    [`${API}/Accounts/${MAIN}/Balance.json`, { balance: '100', currency: 'USD' }],
  ]) });
  const { account } = await connect(app, { provider: 'twilio', values: credentials, name: 'Acme' });
  await runSync(app);
  return { app, account, answers };
}

test('leaving out subaccounts later takes their cost off every day, not only the latest', async () => {
  const { app, account } = await company(KEY);
  const days = eachDay('2025-11-20', '2026-12-09').length;
  assert.equal(spent(app, { from: '2025-11-01', to: '2026-12-31' }), String(3 * days));
  updateAccount(app, account, { options: { mainOnly: 'yes' } });
  await runSync(app.at('2026-12-10T12:00:00Z'));
  assert.equal(spent(app, { from: '2025-11-01', to: '2026-12-31' }), String(days + 1));
  assert.deepEqual(app.store.all('SELECT DISTINCT item FROM entries').map((r) => r.item), ['Texting · messages']);
});

test('a closed subaccount that Twilio has deleted keeps what it cost', async () => {
  const { app, answers } = await company(TOKEN, '2026-11-10');
  const cost = () => app.store.all('SELECT s.name, SUM(e.amount) / 1000000000 AS dollars FROM entries e JOIN sources s ON s.id = e.source_id GROUP BY s.id ORDER BY s.name').map((r) => [r.name, r.dollars]);
  const [days, open] = [eachDay('2025-11-20', '2026-12-09').length, eachDay('2025-11-20', '2026-11-10').length];
  assert.deepEqual(cost(), [['Acme', days], ['Harbor', 2 * open]]);
  // Twilio deletes it 30 days after it was closed. It is gone from the list then, and its past is only in the total.
  answers.list = accounts([MAIN, 'Acme']);
  await runSync(app.at('2026-12-11T12:00:00Z'));
  assert.deepEqual(cost(), [['Acme', days + 2], ['Harbor', 2 * open]]);
});

test('a phone number does not make the month look dear', async () => {
  const bill = { '2026-11-03': '1.15', '2026-12-03': '1.15' };
  const app = testApp({ now: '2026-12-02T12:00:00Z', transport: transport([[API, server({ [MAIN]: { totalprice: bill, phonenumbers: bill } })]]) });
  await connect(app, { provider: 'twilio', values: KEY, name: 'Acme' });
  await runSync(app);
  const december = () => [spent(app, { from: '2026-12-01', to: '2026-12-31' }), spent(app, { from: '2026-12-01', to: '2026-12-31', forecast: true })];
  assert.deepEqual(december(), ['0', '1.15']); // still to come
  await runSync(app.at('2026-12-08T12:00:00Z'));
  assert.deepEqual(december(), ['1.15', '1.15']); // came, and is not spread over the week
});

test('a refused account list or balance keeps the costs', async () => {
  const bills = { [MAIN]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } } };
  const list = await syncWith(twilio, [[API, server(bills)], [`${API}/Accounts.json`, REFUSED]], { credentials: TOKEN });
  assert.deepEqual(lines(list), [['01', 'main', 'Texting · messages', '1']]);
  assert.deepEqual(list.readings, []);

  const balance = await syncWith(twilio, [[API, server(bills)], [`${API}/Accounts.json`, accounts([MAIN, 'Acme'])], [`${API}/Accounts/${MAIN}/Balance.json`, REFUSED]], { credentials: TOKEN });
  assert.deepEqual(lines(balance), [['01', 'main', 'Texting · messages', '1']]);
  assert.deepEqual(balance.gaps, [{ what: 'balance', why: 'Twilio refused to show the balance.', minor: true }]);

  const missing = await syncWith(twilio, [[API, server(bills)], [`${API}/Accounts.json`, accounts([MAIN, 'Acme'])], [`${API}/Accounts/${MAIN}/Balance.json`, { balance: null, currency: 'USD' }]], { credentials: TOKEN });
  assert.deepEqual([missing.readings, missing.rejected.map((x) => [x.what, x.why])], [[], [['balance', 'amount is missing']]]);
});

test('a subaccount connected on its own is not asked for a balance it does not have', async () => {
  const r = await syncWith(twilio, [
    [API, server({ [HARBOR]: { totalprice: { '2026-12-01': '1' }, sms: { '2026-12-01': '1' } } }, { whole: { '2026-12-01': '1' } })],
    [`${API}/Accounts.json`, accounts([HARBOR, 'Harbor'])],
  ], { credentials: { ...TOKEN, accountSid: HARBOR } });
  assert.deepEqual(lines(r), [['01', 'harbor', 'Texting · messages', '1']]);
  assert.deepEqual([r.readings, r.gaps], [[], []]);
});

test('checking a key takes one request and names the account', async () => {
  const today = `${API}/Accounts/${MAIN}/Usage/Records/Today.json`;
  const seen = ({ url }) => {
    assert.deepEqual(Object.fromEntries(url.searchParams), { Category: 'totalprice', PageSize: '1000' });
    return { next_page_uri: null, usage_records: [] };
  };
  assert.deepEqual(await checkWith(twilio, [[today, seen]], { credentials: KEY }), { identity: { id: MAIN }, warnings: [] });
  assert.deepEqual(await checkWith(twilio, [[today, seen]], { credentials: TOKEN }), { identity: { id: MAIN }, warnings: [] });
});

test('a refusal says what to change and never repeats the secret', async () => {
  const today = `${API}/Accounts/${MAIN}/Usage/Records/Today.json`;
  await assert.rejects(checkWith(twilio, [[today, reply(401, { code: 20003, message: `Authenticate ${KEY.keySecret}`, status: 401 })]], { credentials: KEY }), (err) => {
    assert.equal(err.kind, 'auth');
    assert.doesNotMatch(`${err.message} ${err.detail}`, /not-a-real-credential/);
    assert.match(twilio.explain(err), /made in the same account as the Account SID/);
    return true;
  });
  const login = Buffer.from(`${KEY.keySid}:${KEY.keySecret}`).toString('base64');
  await assert.rejects(checkWith(twilio, [[today, reply(400, { message: `Bad header: Basic ${login}` })]], { credentials: KEY }), (err) => !`${err.message} ${err.detail}`.includes(login));
  await assert.rejects(checkWith(twilio, [[today, reply(403, { code: 70051, message: 'Authorization Failed', status: 403 })]], { credentials: KEY }), (err) => {
    assert.equal(err.kind, 'permission');
    assert.match(twilio.explain(err), /permission \/twilio\/billing\/usage\/read, and check that the key was made in the same account/);
    return true;
  });
  await assert.rejects(syncWith(twilio, [[API, REFUSED]], { credentials: KEY }), { kind: 'auth' });
  const onlyTotals = server({ [MAIN]: { totalprice: { '2026-12-01': '1' } } });
  await assert.rejects(syncWith(twilio, [[API, (call) => (call.url.searchParams.get('IncludeSubaccounts') === 'true' ? onlyTotals(call) : REFUSED)]], { credentials: KEY }), { kind: 'auth' });
  await assert.rejects(syncWith(twilio, [[API, { message: 'something else' }]], { credentials: KEY }), { kind: 'bad_response' });
  assert.equal(twilio.explain(new Error('Twilio usage: HTTP 503')), null);
});

test('recognizes Twilio ids and points out mixed-up fields', () => {
  const { looksLike, problem, alternative } = twilio.credential;
  assert.ok(looksLike(MAIN) && looksLike(KEY.keySid) && looksLike(`SK${'aB'.repeat(16)}`));
  for (const other of [`sk-${'a'.repeat(32)}`, `sk${'a'.repeat(32)}`, `SK${'g'.repeat(32)}`, `${MAIN}0`, 'a'.repeat(32), '']) assert.equal(looksLike(other), false, other);
  assert.equal(problem(KEY), null);
  assert.equal(alternative.problem(TOKEN), null);
  assert.match(alternative.problem({ ...TOKEN, accountSid: KEY.keySid }), /SID of an API key/);
  assert.match(problem({ ...KEY, accountSid: KEY.keySid }), /SID of an API key/);
  assert.match(problem({ ...KEY, accountSid: 'Acme' }), /AC followed by/);
  assert.match(problem({ ...KEY, keySid: MAIN }), /starts with SK/);
  assert.match(problem({ ...KEY, keySid: 'my key' }), /SK followed by/);
});

test('only recorded minutes have a quantity, because messages and calls have several prices', async () => {
  const day = '2026-12-01';
  // category: price, usage, usage_unit
  const bill = {
    totalprice: ['20', '20', 'usd'],
    sms: ['0.79', '100', 'messages'],
    mms: ['0.2', '10', 'messages'],
    calls: ['1.4', '100', 'minutes'],
    'calls-client': ['0.1', '25', 'minutes'],
    recordings: ['0.025', '10', 'minutes'],
    phonenumbers: ['1.15', '1', 'numbers'],
  };
  const read = async (over = {}) => {
    const rows = Object.entries({ ...bill, ...over }).map(([category, [price, usage, usage_unit]]) => ({ ...record(MAIN, category, day, day, price, 'usd'), count: '7', count_unit: 'calls', usage, usage_unit }));
    const r = await syncWith(twilio, [[API, ({ url }) => ({ next_page_uri: null, usage_records: rows.filter((x) => [null, x.category].includes(url.searchParams.get('Category'))) })]], { credentials: KEY });
    assert.deepEqual([r.gaps, r.rejected], [[], []]);
    return Object.fromEntries(r.entries.map((e) => [e.item, [e.amount, e.quantity, e.measure]]));
  };
  assert.deepEqual(await read(), {
    'Texting · messages': ['0.99', null, null],
    'Calls · minutes': ['1.5', null, null],
    'Calls · recordings': ['0.025', '10', 'minutes'],
    'Phone numbers': ['1.15', null, null],
    'Other Twilio charges': ['16.335', null, null],
  });
  assert.deepEqual(twilio.can.counts, ['minutes']);
  const recorded = async (over) => (await read(over))['Calls · recordings'];
  // The documentation calls them minutes. This is what a real account answers.
  assert.deepEqual(await recorded({ recordings: ['0.025', '10', 'recorded-minutes'] }), ['0.025', '10', 'minutes']);
  assert.deepEqual(await recorded({ transcriptions: ['0.5', '10', 'minutes'] }), ['0.525', null, null], 'transcribing has another price');
  assert.deepEqual(await recorded({ transcriptions: ['0', '10', 'minutes'] }), ['0.025', '10', 'minutes'], 'transcribing was free');
  assert.deepEqual(await recorded({ recordings: ['0.025', '600', 'seconds'] }), ['0.025', null, null], 'another unit than documented');
  assert.deepEqual(await recorded({ recordings: ['0.025', null, 'minutes'] }), ['0.025', null, null], 'not said');
  assert.deepEqual(await recorded({ recordings: ['-0.025', '10', 'minutes'] }), ['-0.025', null, null], 'money back');
});
