import test from 'node:test';
import assert from 'node:assert/strict';
import { addRate, currenciesInUse, ratesState, refreshRates, removeRate } from '../../src/app/fx.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { formatRate, rateTable } from '../../src/engine/fx.mjs';
import { spend } from '../../src/app/spend.mjs';
import { reply, transport } from '../helpers/provider.mjs';
import { charge, plainly, project, withOrbit } from '../helpers/scenes.mjs';
import { testApp } from '../helpers/app.mjs';

const BANK = 'GET https://data-api.ecb.europa.eu/service/data/EXR';
const HEAD = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE';
const table = (rows) => reply(200, null, { text: [HEAD, ...rows.map(([currency, day, value]) => `EXR.D.${currency}.EUR.SP00.A,D,${currency},EUR,SP00,A,${day},${value}`)].join('\r\n'), headers: { 'content-type': 'text/csv' } });

/** €10 a month and $20 a month, seen from December 10. */
function withFixedCosts(answer, now = '2026-12-10T12:00:00Z') {
  const send = transport([[BANK, answer]]);
  const app = testApp({ now, transport: send });
  createExpense(app, { name: 'Mail', category: 'software', currency: 'EUR', amount: '10', period: 'month', startsOn: '2026-12-05' });
  createExpense(app, { name: 'Design', category: 'software', currency: 'USD', amount: '20', period: 'month', startsOn: '2026-12-07' });
  return Object.assign(app, { asked: send.calls });
}
const totals = (app, params = {}) => spend(app, { period: 'month', group: 'expense', ...params }).units.map((u) => [u.unit, plainly(u.total.net)]);

test('nothing is downloaded and nothing is converted until someone picks a currency', async () => {
  const app = withFixedCosts(() => assert.fail('must not ask'));
  assert.deepEqual(await refreshRates(app, { force: true }), { state: 'off' });
  assert.deepEqual(totals(app), [['USD', '20'], ['EUR', '10']]);
  assert.deepEqual(currenciesInUse(app.store), ['EUR', 'USD']);
});

test('asks the central bank for the currencies in use, and converts at the rate of the day', async () => {
  const app = withFixedCosts(({ url }) => {
    assert.equal(url.pathname, '/service/data/EXR/D.USD.EUR.SP00.A');
    // From a week before the first cost, so the first day has a rate even after a holiday.
    assert.equal(url.searchParams.get('startPeriod'), '2026-11-28');
    return table([['USD', '2026-12-03', '1.10'], ['USD', '2026-12-04', '1.20'], ['USD', '2026-12-07', '1.25'], ['USD', '2026-12-08', 'NaN']]);
  });
  updateSettings(app, { view: { currency: 'USD' } });
  assert.deepEqual(await refreshRates(app), { state: 'updated', added: 3 });
  // December 5 is a Saturday: Friday's rate counts. €10 × 1.20 = $12.
  assert.deepEqual(totals(app), [['USD', '32']]);
  assert.deepEqual(ratesState(app).latest, [{ source: 'ecb', base: 'EUR', quote: 'USD', day: '2026-12-07', rate: '1.25' }]);
  assert.deepEqual(ratesState(app).missing, []);

  // The other way round: $20 ÷ 1.25 = €16.
  updateSettings(app, { view: { currency: 'EUR' } });
  assert.deepEqual(totals(app), [['EUR', '26']]);

  // Asked a moment ago, so not again. Later only the last days are fetched.
  assert.deepEqual(await refreshRates(app), { state: 'fresh' });
  assert.equal(app.asked.length, 1);
});

test('of your own rates the newest counts, whichever way round it is written, and two of them can be put together', () => {
  const app = withFixedCosts(() => assert.fail('must not ask'));
  updateSettings(app, { view: { rates: 'manual' } });
  const add = (base, quote, day, rate) => addRate(app, { base, quote, day, rate });
  add('EUR', 'USD', '2026-12-01', '2');
  assert.deepEqual(totals(app, { currency: 'USD' }), [['USD', '40']]);
  // One dollar is €0.40 from December 3 on: €10 are $25, whatever was written before that.
  add('USD', 'EUR', '2026-12-03', '0.4');
  assert.deepEqual([totals(app, { currency: 'USD' }), totals(app, { currency: 'EUR' })], [[['USD', '45']], [['EUR', '18']]]);
  // The other way round again on the day of the cost itself.
  add('EUR', 'USD', '2026-12-05', '3');
  assert.deepEqual(totals(app, { currency: 'USD' }), [['USD', '50']]);
  // Pounds were only ever compared with euros, on another day: £8 to €10, $3 to €1. So £8 are $30, and $20 are £5.33.
  add('EUR', 'GBP', '2026-12-02', '0.8');
  assert.deepEqual(totals(app, { currency: 'GBP' }), [['GBP', '13.333333333']]);
  // The bank's rates are for their own day. Two of different days are never put together.
  const bank = rateTable([{ base: 'EUR', quote: 'USD', day: '2026-12-04', rate: '1.2' }, { base: 'EUR', quote: 'GBP', day: '2026-12-03', rate: '0.8' }]);
  assert.equal(bank.find('USD', 'GBP', '2026-12-05'), null);
  assert.equal(formatRate(rateTable([{ base: 'EUR', quote: 'USD', day: '2026-12-04', rate: '1.2' }, { base: 'EUR', quote: 'GBP', day: '2026-12-04', rate: '0.6' }]).find('USD', 'GBP', '2026-12-05').rate), '0.5');
});

test('later only the newest rates are fetched, and a corrected one replaces the old', async () => {
  let round = 0;
  const app = withFixedCosts(({ url }) => {
    round += 1;
    if (round === 1) return table([['USD', '2026-12-04', '1.20'], ['USD', '2026-12-07', '1.25']]);
    assert.equal(url.searchParams.get('startPeriod'), '2026-12-04');
    return table([['USD', '2026-12-04', '1.20'], ['USD', '2026-12-07', '1.26'], ['USD', '2026-12-11', '1.30']]);
  });
  updateSettings(app, { view: { currency: 'EUR' } });
  await refreshRates(app);
  assert.deepEqual(await refreshRates(app.at('2026-12-11T18:00:00Z')), { state: 'updated', added: 2 });
  assert.equal(app.store.get("SELECT rate FROM fx_rates WHERE day = '2026-12-07'").rate, '1.26');
});

test('the bank is asked again after eight hours, and at once for a currency it was never asked for', async () => {
  const from = [];
  const app = withFixedCosts(({ url }) => {
    from.push([url.pathname.split('/').at(-1), url.searchParams.get('startPeriod')]);
    return table([['USD', '2026-12-04', '1.20'], ['USD', '2026-12-09', '1.25'], ['GBP', '2026-12-09', '0.9'], ['GBP', '2026-12-05', '0.8']].filter(([c]) => url.pathname.includes(c)));
  });
  updateSettings(app, { view: { currency: 'EUR' } });
  await refreshRates(app);
  assert.deepEqual(await refreshRates(app.at('2026-12-10T19:59:59.999Z')), { state: 'fresh' });
  assert.deepEqual(await refreshRates(app.at('2026-12-10T20:00:00Z')), { state: 'updated', added: 0 });
  assert.deepEqual(await refreshRates(app, { force: true }), { state: 'updated', added: 0 });
  // A week before the first cost at first, then the last days that are known and three before them.
  assert.deepEqual(from.splice(0), [['D.USD.EUR.SP00.A', '2026-11-28'], ['D.USD.EUR.SP00.A', '2026-12-06'], ['D.USD.EUR.SP00.A', '2026-12-06']]);
  // Pounds are new, so the whole time is asked for again, for both.
  createExpense(app, { name: 'London', currency: 'GBP', amount: '9', period: 'month', startsOn: '2026-12-08' });
  assert.deepEqual(await refreshRates(app), { state: 'updated', added: 2 });
  assert.deepEqual(from.splice(0), [['D.GBP+USD.EUR.SP00.A', '2026-11-28']]);
  assert.deepEqual(await refreshRates(app), { state: 'fresh' });
  // A cost from longer ago: the days before the first rate are missing now.
  createExpense(app, { name: 'Old', currency: 'USD', amount: '9', startsOn: '2026-03-02' });
  await refreshRates(app);
  assert.deepEqual(from.splice(0), [['D.GBP+USD.EUR.SP00.A', '2026-02-23']]);
});

test('a first rate up to a week after the first day is all there is', async () => {
  let asked = 0;
  const app = withFixedCosts(() => { asked += 1; return table([['USD', '2026-12-05', '1.20'], ['USD', '2026-12-09', '1.25']]); });
  updateSettings(app, { view: { currency: 'EUR' } });
  await refreshRates(app);
  assert.deepEqual([await refreshRates(app), asked], [{ state: 'fresh' }, 1], 'holidays, or the bank had no earlier one');
});

test('only the bank\'s own rates count as known, whatever was typed in', async () => {
  const app = withFixedCosts(({ url }) => { assert.equal(url.searchParams.get('startPeriod'), '2026-11-28'); return table([['USD', '2026-12-04', '1.20']]); });
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  addRate(app, { base: 'EUR', quote: 'USD', day: '2020-01-01', rate: '1.5' });
  assert.deepEqual(await refreshRates(app), { state: 'off' }, 'with rates of your own nobody is asked');
  updateSettings(app, { view: { currency: 'USD', rates: 'ecb' } });
  assert.deepEqual(await refreshRates(app), { state: 'updated', added: 1 });
  assert.deepEqual([ratesState(app).latest.length, ratesState(app).manual.map((r) => r.rate)], [2, ['1.5']]);
});

test('euros alone need no rates', async () => {
  const app = testApp({ transport: transport([[BANK, () => assert.fail('must not ask')]]) });
  createExpense(app, { name: 'Mail', currency: 'EUR', amount: '10', period: 'month', startsOn: '2026-12-05' });
  updateSettings(app, { view: { currency: 'EUR' } });
  assert.deepEqual([await refreshRates(app), await refreshRates(app, { force: true })], [{ state: 'fresh' }, { state: 'fresh' }]);
  assert.deepEqual(ratesState(app).missing, []);
  // A copy that others look at asks nobody.
  const copy = Object.assign(Object.create(app), { readOnly: true });
  updateSettings(app, { view: { currency: 'USD' } });
  assert.deepEqual(await refreshRates(copy, { force: true }), { state: 'off' });
});

test('the history is as long as anything that is counted', async () => {
  const since = async (fill) => {
    let from = null;
    const app = testApp({ transport: transport([[BANK, ({ url }) => { from = url.searchParams.get('startPeriod'); return table([['USD', '2026-12-04', '1.20']]); }]]) });
    updateSettings(app, { view: { currency: 'USD' } });
    fill(app);
    await refreshRates(app);
    return from;
  };
  const cost = (startsOn) => (app) => createExpense(app, { name: 'x', currency: 'USD', amount: '1', startsOn });
  const income = (day) => (app) => createRevenue(app, { name: 'x', currency: 'USD', amount: '1', day });
  const both = (...fills) => (app) => fills.forEach((fill) => fill(app));
  assert.equal(await since(() => {}), '2026-12-03', 'nothing yet: the last week');
  assert.deepEqual([await since(both(cost('2026-11-10'), income('2026-10-10'))), await since(both(cost('2026-09-10'), income('2026-10-10'))), await since(both(cost('2026-11-10'), cost('2026-08-10')))], ['2026-10-03', '2026-09-03', '2026-08-03']);
  const orbit = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-10-20', 'p1', '1'), charge('2026-11-20', 'p1', '1')] } });
  createExpense(orbit, { name: 'x', currency: 'USD', amount: '1', startsOn: '2026-11-01' });
  updateSettings(orbit, { view: { currency: 'EUR' } });
  const send = transport([[BANK, () => table([['USD', '2026-12-04', '1.20']])]]);
  await refreshRates(Object.assign(Object.create(orbit), { transport: send }));
  assert.equal(send.calls[0].url.searchParams.get('startPeriod'), '2026-10-13');
});

test('a currency the bank does not have stays in its own currency and is named', async () => {
  const app = withFixedCosts(() => table([['USD', '2026-12-04', '1.20'], ['USD', '2026-12-07', '1.25']]));
  createExpense(app, { name: 'Local host', category: 'hosting', currency: 'UZS', amount: '50000', period: 'month', startsOn: '2026-12-08' });
  updateSettings(app, { view: { currency: 'USD' } });
  await refreshRates(app);
  const s = spend(app, { period: 'month', group: 'expense' });
  assert.deepEqual(s.units.map((u) => [u.unit, plainly(u.total.net)]), [['USD', '32']]);
  assert.deepEqual(plainly(s.unconverted), [{ unit: 'UZS', net: '50000' }]);
  assert.deepEqual(ratesState(app).missing, ['UZS']);
  assert.equal(app.asked[0].url.pathname, '/service/data/EXR/D.USD+UZS.EUR.SP00.A');
  assert.deepEqual(await refreshRates(app), { state: 'fresh' }, 'it is not asked for again every time');
});

test('a bank that knows none of the currencies answers with nothing, and that is an answer', async () => {
  const app = withFixedCosts(() => reply(404, { error: 'none' }));
  updateSettings(app, { view: { currency: 'USD' } });
  assert.deepEqual(await refreshRates(app), { state: 'updated', added: 0 });
  assert.deepEqual([ratesState(app).error, ratesState(app).missing], [null, ['USD']], 'euros need no rate of their own');
});

test('what is no rate is left out: holidays, zero, and days that do not exist', async () => {
  const app = withFixedCosts(() => table([['USD', '2026-12-03', '1.10'], ['USD', '2026-12-04', '0'], ['USD', '2026-12-05', '0.000'], ['USD', '2026-12-06', '-1.2'], ['USD', '2026-12-07', ''], ['USD', '2026-13-01', '1.2'], ['USD', '2026-12-08', '0.5']]));
  updateSettings(app, { view: { currency: 'USD' } });
  assert.deepEqual(await refreshRates(app), { state: 'updated', added: 2 });
  assert.deepEqual(app.store.all('SELECT day, rate FROM fx_rates ORDER BY day').map((r) => [r.day, r.rate]), [['2026-12-03', '1.10'], ['2026-12-08', '0.5']]);
});

test('when the bank cannot be reached, the last rates stay and the reason is kept', async () => {
  const app = withFixedCosts(() => reply(500, { error: 'down' }));
  updateSettings(app, { view: { currency: 'USD' } });
  const result = await refreshRates(app);
  assert.equal(result.state, 'error');
  assert.match(ratesState(app).error, /Exchange rates/);
  assert.deepEqual(plainly(spend(app, { period: 'month', group: 'expense' }).unconverted), [{ unit: 'EUR', net: '10' }], 'not converted at a guess');
});

test('an answer in another layout is refused instead of read wrongly', async () => {
  const app = withFixedCosts(() => reply(200, null, { text: 'a,b,c\n1,2,3', headers: { 'content-type': 'text/csv' } }));
  updateSettings(app, { view: { currency: 'USD' } });
  assert.deepEqual(await refreshRates(app), { state: 'error', message: 'Exchange rates: the answer has an unknown layout' });
});

test('the settings name what has no rate, and list your own rates with the newest first', () => {
  const app = withFixedCosts(() => assert.fail('must not ask'));
  createExpense(app, { name: 'London', currency: 'GBP', amount: '9', period: 'month', startsOn: '2026-12-08' });
  assert.deepEqual(ratesState(app).missing, [], 'nothing is converted, so nothing is missing');
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  assert.deepEqual(ratesState(app).missing, ['EUR', 'GBP']);
  addRate(app, { base: 'GBP', quote: 'USD', day: '2026-01-01', rate: '1.3' });
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-01-01', rate: '1.1' });
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-06-01', rate: '1.2' });
  assert.deepEqual(ratesState(app).missing, []);
  assert.deepEqual(ratesState(app).manual, [{ base: 'EUR', quote: 'USD', day: '2026-06-01', rate: '1.2' }, { base: 'EUR', quote: 'USD', day: '2026-01-01', rate: '1.1' }, { base: 'GBP', quote: 'USD', day: '2026-01-01', rate: '1.3' }]);
  assert.deepEqual(ratesState(app).latest.map((r) => [r.base, r.day, r.rate]), [['EUR', '2026-06-01', '1.2'], ['GBP', '2026-01-01', '1.3']]);
  // The bank has not been asked yet, so it is too early to say that something is missing there.
  updateSettings(app, { view: { currency: 'USD', rates: 'ecb' } });
  assert.deepEqual(ratesState(app).missing, []);
  // Everything is in one currency already.
  const same = testApp();
  createExpense(same, { name: 'Mail', currency: 'USD', amount: '10', startsOn: '2026-12-05' });
  updateSettings(same, { view: { currency: 'USD', rates: 'manual' } });
  assert.deepEqual(ratesState(same).missing, []);
});

test('rates of your own count until the next one, and are never mixed with the bank\'s', () => {
  const app = withFixedCosts(() => assert.fail('must not ask'));
  updateSettings(app, { view: { currency: 'USD', rates: 'manual' } });
  assert.deepEqual(ratesState(app).missing, ['EUR']);
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-01-01', rate: '1.05' });
  assert.deepEqual(totals(app), [['USD', '30.5']], 'eleven months old and still the rate you gave');
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-05', rate: '1.1' });
  assert.deepEqual(totals(app), [['USD', '31']]);
  removeRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-05' });
  assert.deepEqual(totals(app), [['USD', '30.5']]);
  for (const bad of [{ rate: '0' }, { rate: '-1' }, { rate: 'x' }, { quote: 'EUR' }, { base: 'EURO' }, { day: '2026-13-01' }]) {
    assert.throws(() => addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-05', rate: '1.1', ...bad }), { name: 'UserError' }, JSON.stringify(bad));
  }
});
