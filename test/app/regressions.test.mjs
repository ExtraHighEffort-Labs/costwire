// What CostWire 0.1.0 got wrong, asked again at every place that says it: the page, the terminal, a
// file for a spreadsheet and the address other programs read. What is right was worked out by hand
// and stands next to each case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { accountPage } from '../../src/app/accounts-view.mjs';
import { connect, createAccount } from '../../src/app/accounts.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { parseCsv } from '../../src/app/csv.mjs';
import { overview } from '../../src/app/overview.mjs';
import { report } from '../../src/app/reports.mjs';
import { spend } from '../../src/app/spend.mjs';
import { openDemo } from '../../src/demo/demo.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { saveResult } from '../../src/store/ledger.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { dollars, orbit, spent, testApp } from '../helpers/app.mjs';
import { costwire, folder, keyring } from '../helpers/cli.mjs';
import { charge, daily, plainly } from '../helpers/scenes.mjs';
import { serveApp } from '../helpers/server.mjs';

PROVIDERS.set('comet', { ...orbit, id: 'comet', name: 'Comet' });
test.after(() => PROVIDERS.delete('comet'));

const NOON = '2026-12-31T12:00:00Z'; // half of the last day of the month is over
const dollarsOf = (list) => list.find((u) => u.unit === 'USD');

/** One folder, and as many programs with it open as are asked for. */
function programs(t, ...options) {
  const open = [];
  t.after(() => Promise.all(open.map((app) => app.close()))); // before the folder goes
  const dir = folder(t, 'regressions');
  const secrets = keyring(dir);
  open.push(...options.map((o) => testApp({ dataDir: dir, secrets, ...o })));
  return { dir, open };
}

/** What is due this month and what it will come to, as each place says it. */
async function everywhere(t, app, dir) {
  const server = await serveApp(app);
  t.after(() => server.close());
  const page = dollarsOf((await server.send('GET', '/api/v1/overview')).json.headline.month);
  const old = (await server.send('GET', '/api/overview')).json.headline;
  const ask = async (...args) => {
    const { code, out, err } = await costwire(['report', ...args], { dir, now: app.now().toISOString() });
    assert.equal(code, 0, err);
    return out;
  };
  const terminal = dollarsOf(JSON.parse(await ask('--json')).headline.month);
  const [, due, expected] = /^After credits .*\$([\d.,]+) +≈ \$([\d.,]+)$/m.exec(await ask()) ?? [];
  const [head, ...rows] = parseCsv(await ask('providers', '--month', '2026-12', '--csv'));
  const paid = rows.reduce((n, r) => n + parseAmount(r[head.indexOf('After credits')]), 0n);
  return {
    due: { page: page.total.net, old: String(old.monthPaid), json: terminal.total.net, text: due, file: toDecimal(paid) },
    expected: { page: page.forecast.net, old: String(old.projectedPaid), json: terminal.forecast.net, text: expected },
  };
}
const all = (what, amount) => Object.fromEntries(Object.keys(what).map((place) => [place, place === 'text' ? Number(amount).toFixed(2) : amount]));

/** Two accounts with a bill, read at noon on December 31, and a monthly credit for the first. */
async function two(t, { first, second, credit }) {
  const { dir, open: [app] } = programs(t, { now: NOON });
  const range = { from: '2026-12-01', to: '2026-12-31' };
  for (const [provider, name, entries] of [['orbit', 'First', first], ['comet', 'Second', second]]) {
    const id = createAccount(app, { provider, name });
    saveResult(app.store, { id, provider }, readResult({ entries, covered: [range] }, { range }), { now: app.now() });
  }
  createCredit(app, { name: 'Monthly credit', scope: 'provider', target: 'orbit', unit: 'USD', amount: credit, period: 'month', startsOn: '2026-12-01' });
  return everywhere(t, app, dir);
}

test('a credit that is left at one provider never pays the bill of another', async (t) => {
  // $70 used of an $80 credit, and $10 elsewhere on the last day: $10 are due. 0.1.0 expected $0.
  // At $10 a day the first uses $5 more until midnight, and the credit pays for it.
  const { due, expected } = await two(t, { first: daily('2026-12-24', '2026-12-30', null, '10'), second: [charge('2026-12-31', null, '10')], credit: '80' });
  assert.deepEqual(due, all(due, '10'));
  assert.deepEqual(expected, all(expected, '10'));
});

test('one expensive day at the end is never expected to cost less than it did', async (t) => {
  // $35 used of a $200 credit. Elsewhere $3 on each of seven days and $40 today: $61 are due.
  // 0.1.0 expected $56. At $3 a day the other half of today adds $1.50.
  const { due, expected } = await two(t, { first: daily('2026-12-24', '2026-12-30', null, '5'), second: [...daily('2026-12-24', '2026-12-30', null, '3'), charge('2026-12-31', null, '40')], credit: '200' });
  assert.deepEqual(due, all(due, '61'));
  assert.deepEqual(expected, all(expected, '62.5'));
});

test('there is one forecast, whoever asks: at the start of a month, on its last evening and in between', async () => {
  // On December 23 version 0.1.0 expected $454.90 in the terminal and $459.89 on the page.
  for (const now of ['2026-12-01T00:20:00Z', '2026-12-23T09:00:00Z', '2026-12-31T22:00:00Z']) {
    const app = openDemo({ now });
    const says = (list) => Object.fromEntries(list.filter((u) => u.forecast).map((u) => [u.unit, toDecimal(u.forecast.net)]));
    const page = says(overview(app).headline.month);
    assert.ok(Number(page.USD) > 0, now);
    for (const group of ['project', 'provider', 'account', 'kind']) {
      const cut = spend(app, { period: 'month', group });
      assert.deepEqual(says(cut.units), page, `${now}, by ${group}`);
      const rows = cut.rows.flatMap((r) => r.units).filter((u) => u.unit === 'USD' && u.forecast);
      assert.equal(toDecimal(rows.reduce((n, u) => n + u.forecast.net, 0n)), page.USD, `${now}, every ${group} together`);
    }
    const terminal = JSON.parse((await costwire(['report', '--json', '--demo', '--now', now])).out).headline.month;
    assert.deepEqual(Object.fromEntries(terminal.filter((u) => u.forecast).map((u) => [u.unit, u.forecast.net])), page, `${now}, in the terminal`);
    for (const table of report(app, 'summary', { period: 'month' }).tables.filter((x) => x.totals.some((u) => 'net' in u))) {
      assert.equal(toDecimal(dollarsOf(table.totals).net), toDecimal(dollarsOf(overview(app).headline.month).total.net), `${now}, ${table.id} in the report`);
    }
    await app.close();
  }
});

test('a top-up in the middle of a day makes neither a full day nor a runway', async (t) => {
  // $17, then $10, then $14: at least $7 were used, and nobody knows how much more. 0.1.0 took the $7
  // for the whole day and gave the balance two more days.
  const { dir, open: [app] } = programs(t, { now: '2026-12-22T10:00:00Z' });
  let left = '17';
  app.answers.w = () => dollars(left);
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' } });
  for (const [hour, balance] of [['10', '17'], ['11', '10'], ['12', '14']]) {
    left = balance;
    await runSync(app.at(`2026-12-22T${hour}:00:00Z`));
  }
  app.at('2026-12-23T00:00:00Z');
  const [day] = plainly(spend(app, { from: '2026-12-22', to: '2026-12-22' })).units;
  assert.deepEqual([day.total.net, day.total.classes], ['7', { incomplete: '7' }]);
  const { balances: [balance] } = plainly(accountPage(app, account));
  assert.deepEqual([balance.amount, balance.perDay, balance.runway], ['14', null, { reason: 'no_full_day' }]);
  assert.equal(dollarsOf(plainly(overview(app)).headline.month).forecast, null, 'a day like that says nothing about the days to come');
  const { out } = await costwire(['report'], { dir, now: '2026-12-23T00:00:00Z' });
  assert.match(out, /Wallet .*\$14\.00/);
  assert.doesNotMatch(out, /days? left|≈ \d+ days?/);
});

test('a balance that changes its currency hides nothing and mixes nothing', async (t) => {
  // $50, then ¥300, then $49, then ¥295: $1 and ¥5 were used. 0.1.0 showed no spend at all.
  const app = testApp({ now: '2026-12-20T10:00:00Z' });
  t.after(() => app.close());
  let left = ['50', 'USD'];
  app.answers.w = () => [{ unit: left[1], amount: left[0], label: 'Balance' }];
  await connect(app, { provider: 'wallet', values: { key: 'w' } });
  for (const [day, ...balance] of [['20', '50', 'USD'], ['21', '300', 'CNY'], ['22', '49', 'USD'], ['23', '295', 'CNY']]) {
    left = balance;
    await runSync(app.at(`2026-12-${day}T10:00:00Z`));
  }
  const days = { from: '2026-12-20', to: '2026-12-23' };
  assert.deepEqual(plainly(spend(app, days)).units.map((u) => [u.unit, u.total.net]).sort(), [['CNY', '5'], ['USD', '1']]);
  // 48 hours each: 14 of them on the first day, 24 on the second and 10 on the third.
  const each = (unit) => plainly(spend(app, { ...days, unit })).series.points.map((p) => p.net);
  assert.deepEqual(each('USD'), ['0.291666667', '0.5', '0.208333333', '0']);
  assert.deepEqual(each('CNY'), ['0', '1.458333333', '2.5', '1.041666667']);
});

test('two readings at the same time both arrive, from one program or from two', async (t) => {
  // 0.1.0 wrote its file whole, so the one that finished last took out what the other had read.
  const month = { from: '2026-12-01', to: '2026-12-31' };
  const { open: [dashboard, terminal] } = programs(t, {}, {});
  const answer = (id, amount) => ({ identity: { id, label: id }, entries: [charge('2026-12-05', null, amount)] });
  let slowly = null;
  dashboard.answers.a = (call) => (slowly && call.url.pathname === '/costs' ? slowly.then(() => answer('org_a', '5')) : answer('org_a', '5'));
  dashboard.answers.b = terminal.answers.b = answer('org_b', '7');
  const { account: slow } = await connect(dashboard, { provider: 'orbit', values: { key: 'a' }, name: 'Slow' });
  const { account: fast } = await connect(dashboard, { provider: 'orbit', values: { key: 'b' }, name: 'Fast' });
  for (const other of [dashboard, terminal]) {
    dashboard.store.write(() => dashboard.store.run('DELETE FROM entries'));
    const { promise, resolve } = Promise.withResolvers();
    slowly = promise;
    const first = runSync(dashboard, { accounts: [slow] });
    const { results: [read] } = await runSync(other, { accounts: [fast] });
    assert.equal(read.outcome, 'ok', read.message);
    assert.equal(spent(dashboard, month), '7', 'the slow one is still waiting for its answer');
    resolve();
    const { results: [late] } = await first;
    assert.equal(late.outcome, 'ok', late.message);
    for (const app of [dashboard, terminal]) assert.equal(spent(app, month), '12');
  }
});
