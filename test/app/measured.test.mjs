// Spend that is worked out from a balance, and the top-ups people enter to make it right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { accountPage } from '../../src/app/accounts-view.mjs';
import { addBalanceEvent, connect, joinAccounts, removeBalanceEvent, updateBalanceEvent } from '../../src/app/accounts.mjs';
import { explainRecord, spend } from '../../src/app/spend.mjs';
import { dailySpend } from '../../src/engine/balance.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';
import { balancesSince } from '../../src/store/ledger.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { numbers } from '../helpers/numbers.mjs';
import { plainly } from '../helpers/scenes.mjs';

const HOUR = 3_600_000;

/** An account whose balance is read at the given times. `read(time, balance)` reads it once more. */
async function wallet(t, ...readings) {
  const app = testApp({ now: `2026-12-${readings[0][0]}:00Z` });
  t.after(() => app.close());
  let left = readings[0][1];
  app.answers.w = () => dollars(left);
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' } });
  const read = async (time, balance) => {
    left = balance;
    await runSync(app.at(`2026-12-${time}:00Z`));
  };
  for (const [time, balance] of readings) await read(time, balance);
  const spent = (from, to = from) => plainly(spend(app, { from: `2026-12-${from}`, to: `2026-12-${to}` })).units.find((u) => u.unit === 'USD')?.total.net ?? '0';
  const add = (day, amount, more = {}) => addBalanceEvent(app, account, { kind: 'top_up', amount, unit: 'USD', at: day.includes('T') ? `2026-12-${day}:00Z` : `2026-12-${day}`, ...more });
  const fates = () => Object.fromEntries(accountPage(app, account).events.map((e) => [e.id, e.fate]));
  return { app, account, read, spent, add, fates };
}

test('a balance that was read while the clock was wrong is spent once, not again with every reading', async (t) => {
  // $50 down to $25, read every six hours. The second time the clock of this computer is off.
  const times = ['09T00:00', '09T06:00', '09T12:00', '09T18:00', '10T00:00', '10T06:00'].map((time) => `2026-12-${time}:00Z`);
  const left = ['50', '44', '38', '31', '25', '25'];
  for (const wrong of ['2026-12-09T14:00:00Z', '2027-06-01T00:00:00Z', '2026-11-01T00:00:00Z']) {
    for (const said of [true, false]) {
      const app = testApp({ now: times[0] });
      let i = 0;
      const tells = () => said || i === 5;
      app.answers.w = () => (tells() ? reply(200, dollars(left[i]), { headers: { date: new Date(times[i]).toUTCString() } }) : dollars(left[i]));
      const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' } });
      const total = (from, to) => plainly(spend(app, { from, to })).units.find((u) => u.unit === 'USD')?.total.net ?? '0';
      for (; i < times.length; i++) {
        await runSync(app.at(i === 1 ? wrong : times[i]));
        if (i < 4) continue;
        const what = `${wrong} ${said ? 'with' : 'without'} the time of the provider, ${times[i]}`;
        assert.deepEqual(accountPage(app, account).balances.map((b) => plainly(b.amount)), ['25'], what);
        // As long as nobody says what time it is, some of it can still be missing. More than there was is never counted.
        if (tells()) assert.equal(total('2026-10-01', '2027-12-31'), '25', what);
        else assert.ok(Number(total('2026-10-01', '2027-12-31')) <= 25, what);
        if (said) assert.equal(total('2026-12-09', '2026-12-09'), '25', what);
      }
      await app.close();
    }
  }
});

test('a top-up entered with its day alone is not spend that never happened', async (t) => {
  // $34, $20 more early on the 9th, $45 left: $9 were spent, whichever calendar the day comes from.
  for (const day of ['08', '09', '10']) {
    const { spent, add, fates } = await wallet(t, ['08T08:00', '34'], ['09T08:00', '50'], ['09T14:00', '49'], ['10T08:00', '45'], ['12T08:00', '45']);
    assert.equal(spent('08', '12'), '5');
    const id = add(day, '20');
    assert.equal(spent('08', '12'), '9', day);
    assert.deepEqual(fates(), { [id]: 'counted' });
  }
});

test('a top-up made today can be entered at any hour', async (t) => {
  const { app, account, spent, add, read } = await wallet(t, ['09T05:00', '10'], ['09T06:00', '29']);
  add('09', '20');
  assert.equal(spent('09'), '1');
  await read('09T11:30', '28');
  add('10', '5'); // in Auckland it is half past midnight on the 10th
  assert.throws(() => add('11', '5'), /in the future/);
  assert.throws(() => addBalanceEvent(app, account, { amount: '5', unit: 'USD', at: '2026-12-09T11:31:00Z' }), /in the future/);
  for (const at of ['yesterday', '0001-01-01T00:00:00Z', '1999-12-31', undefined]) assert.throws(() => addBalanceEvent(app, account, { amount: '5', unit: 'USD', at }), /when this happened/);
  await read('09T12:00', '32.5');
  assert.equal(spent('09'), '2.5');
});

test('an entry the balance shows nothing of is left out, and counts once somebody is sure', async (t) => {
  const { app, account, spent, add, fates } = await wallet(t, ['07T08:00', '50'], ['08T08:00', '49'], ['09T08:00', '48'], ['10T08:00', '47'], ['12T08:00', '45']);
  const id = add('09', '20');
  assert.equal(spent('07', '12'), '5');
  assert.deepEqual(fates(), { [id]: 'unmatched' });
  updateBalanceEvent(app, account, id, { sure: true });
  assert.equal(spent('07', '12'), '25');
  assert.deepEqual(fates(), { [id]: 'counted' });
  updateBalanceEvent(app, account, id, { sure: false });
  assert.equal(spent('07', '12'), '5');
  assert.throws(() => updateBalanceEvent(app, account, id, {}), /Say whether/);
  assert.throws(() => updateBalanceEvent(app, account, 99, { sure: true }), /not found|does not exist|gone/i);
  assert.throws(() => updateBalanceEvent(app, account, id, { sure: 1 }), /Say whether/);
});

test('an entry made before the balance shows it waits for the next reading', async (t) => {
  const { spent, add, fates, read } = await wallet(t, ['07T08:00', '12'], ['09T08:00', '10']);
  const id = add('09', '20');
  assert.deepEqual([spent('07', '09'), fates()[id]], ['2', 'waiting']);
  await read('09T09:00', '29.5');
  assert.deepEqual([spent('07', '09'), fates()[id]], ['2.5', 'counted']);
});

test('a reading that explains an entry better takes it over, and the earlier day is right again', async (t) => {
  // Money came in on the 8th that nobody entered, and for a while the $20 seem to be it.
  const { spent, add, read } = await wallet(t, ['08T06:00', '10'], ['08T18:00', '21'], ['09T06:00', '20']);
  add('09', '20');
  assert.deepEqual([spent('08'), spent('09')], ['9.5', '0.5']);
  await read('09T12:00', '39');
  assert.deepEqual([spent('08'), spent('09')], ['0.5', '1.5']);
});

test('the page of a charge shows the change its top-up belongs to', async (t) => {
  const { app, account, add } = await wallet(t, ['08T08:00', '34'], ['09T08:00', '50'], ['09T14:00', '49'], ['10T08:00', '45'], ['12T08:00', '45']);
  const id = add('09', '20', { note: 'Card' });
  const entry = app.store.get("SELECT id FROM entries WHERE day = '2026-12-09'").id;
  const { balance, amount, readAt } = plainly(explainRecord(app, entry));
  assert.deepEqual(balance.intervals.map((i) => [i.from.slice(8, 16), i.to.slice(8, 16), i.before, i.after, i.added, i.spend]), [
    ['08T08:00', '09T08:00', '34', '50', '20', '4'],
    ['09T08:00', '09T14:00', '50', '49', '0', '1'],
    ['09T14:00', '10T08:00', '49', '45', '0', '4'],
  ]);
  assert.equal(toDecimal(balance.intervals.reduce((sum, i) => sum + parseAmount(i.share), 0n)), amount);
  assert.deepEqual(balance.events.map((e) => [e.id, e.at, e.note]), [[id, '2026-12-09', 'Card']]);
  assert.deepEqual(balance.readings.map((r) => r.amount), ['34', '50', '49', '45']);
  assert.equal(readAt, '2026-12-10T08:00:00.000Z', 'the reading that ended the day');
  assert.deepEqual(accountPage(app, account).events.map((e) => [e.at, e.fate]), [['2026-12-09', 'counted']]);
});

test('one top-up entered for both halves of a joined account counts once', async (t) => {
  const app = testApp({ now: '2026-12-08T08:00:00Z' });
  t.after(() => app.close());
  let left = '34';
  app.answers.a = () => dollars(left);
  app.answers.b = () => dollars(left);
  const { account: a } = await connect(app, { provider: 'wallet', name: 'One', values: { key: 'a' } });
  const { account: b } = await connect(app, { provider: 'wallet', name: 'Two', values: { key: 'b' } });
  for (const [time, balance] of [['08T08:00', '34'], ['09T08:00', '50'], ['10T08:00', '45'], ['12T08:00', '45']]) {
    left = balance;
    await runSync(app.at(`2026-12-${time}:00Z`));
  }
  for (const uid of [a, b]) addBalanceEvent(app, uid, { kind: 'top_up', amount: '20', unit: 'USD', at: '2026-12-09' });
  await joinAccounts(app, { into: a, from: b });
  assert.equal(plainly(spend(app, { from: '2026-12-08', to: '2026-12-12' })).units[0].total.net, '9');
  assert.deepEqual(accountPage(app, a).events.map((e) => e.fate).sort(), ['counted', 'unmatched']);
});

test('however entries and readings follow each other, the days are what a fresh calculation says', async (t) => {
  // Eight accounts, each with its own use, top-ups and calendar, read 70 times at odd hours.
  const random = numbers(20261209);
  const app = testApp({ now: '2026-11-25T00:00:00Z' });
  t.after(() => app.close());
  const people = Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, cents: 6000, zone: Math.floor(random() * 26) - 11, pace: [4, 30, 300][i % 3], known: [] }));
  for (const p of people) {
    app.answers[p.key] = () => dollars(toDecimal(BigInt(p.cents) * 10_000_000n));
    p.account = (await connect(app, { provider: 'wallet', name: p.key, values: { key: p.key } })).account;
  }
  let now = Date.parse('2026-11-25T00:00:00Z');
  for (let i = 0; i < 70; i++) {
    const hours = 1 + Math.floor(random() ** 3 * 30);
    now += hours * HOUR;
    for (const p of people) {
      p.cents -= Math.floor(random() * p.pace * hours * 0.1);
      if (random() < 0.12) {
        const amount = [500, 1000, 2000, 5000][Math.floor(random() * 4)];
        p.cents += amount;
        p.known.push({ day: new Date(now - random() * hours * HOUR + p.zone * HOUR).toISOString().slice(0, 10), amount });
      }
    }
    await runSync(app.at(new Date(now).toISOString()));
    for (const p of people) {
      const open = p.known.filter((k) => !k.id);
      if (open.length && random() < 0.5) {
        const k = open[Math.floor(random() * open.length)];
        k.id = addBalanceEvent(app, p.account, { amount: String(k.amount / 100), unit: 'USD', at: random() < 0.9 ? k.day : `${k.day}T00:00:00Z` });
      }
      const entered = p.known.filter((k) => k.id);
      if (entered.length && random() < 0.04) {
        const k = entered[Math.floor(random() * entered.length)];
        if (random() < 0.5) updateBalanceEvent(app, p.account, k.id, { sure: true });
        else {
          removeBalanceEvent(app, p.account, k.id);
          delete k.id;
        }
      }
    }
  }
  let entries = 0;
  for (const { id } of app.store.all('SELECT id FROM accounts')) {
    const events = app.store.all('SELECT at, kind, sure, amount / 10000000 AS cents FROM balance_events WHERE account_id = ? ORDER BY at, id', id).map((e) => ({ at: e.at, kind: e.kind, sure: Boolean(e.sure), amount: BigInt(e.cents) * 10_000_000n }));
    entries += events.length;
    const fresh = dailySpend(balancesSince(app.store, id, 'USD', '2026-01-01'), events).map((d) => [d.day, toDecimal(d.amount), d.state, d.reason]);
    const stored = new Map(app.store.all("SELECT day, CAST(amount AS TEXT) AS amount FROM entries WHERE account_id = ? AND kind = 'usage'", id).map((e) => [e.day, toDecimal(BigInt(e.amount))]));
    assert.deepEqual(app.store.all('SELECT day, state, reason FROM coverage WHERE account_id = ? ORDER BY day', id).map((c) => [c.day, stored.get(c.day) ?? '0', c.state, c.reason]), fresh);
  }
  assert.ok(entries > 30, `${entries} entries`);
});
