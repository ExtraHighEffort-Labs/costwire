import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, eraseAccount, updateAccount } from '../../src/app/accounts.mjs';
import { listAccounts } from '../../src/app/accounts-view.mjs';
import { makeBackup, restoreBackup } from '../../src/app/backups.mjs';
import { state } from '../../src/app/state.mjs';
import { rangeFor, runSync } from '../../src/sync/run.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { orbit, dollars, spent, testApp } from '../helpers/app.mjs';
import { folder } from '../helpers/cli.mjs';
import { broken, reply } from '../helpers/provider.mjs';
import { toDecimal } from '../../src/engine/money.mjs';

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const charge = (day, amount, more = {}) => ({ day, source: { kind: 'project', id: 'p1' }, item: 'model-x', unit: 'USD', amount, ...more });
const says = (entries, more = {}) => ({ identity: { id: 'org_1' }, sources: [{ kind: 'project', id: 'p1', name: 'Harbor' }], entries, ...more });
const start = async (entries, options) => {
  const app = testApp(options);
  app.answers.a = says(entries);
  const { account } = await connect(app, { provider: 'orbit', values: { key: 'a' } });
  return Object.assign(app, { uid: account });
};
const day = (app, date) => ({ ...app.store.get('SELECT state, reason FROM coverage WHERE day = ?', date) });

test('reading the same days again changes nothing', async () => {
  const app = await start([charge('2026-12-08', '5.123456789'), charge('2026-12-08', '1', { item: 'model-y' })]);
  await runSync(app);
  const rows = app.store.all('SELECT * FROM entries ORDER BY id').map((r) => ({ ...r }));
  for (let i = 0; i < 3; i++) await runSync(app);
  assert.deepEqual(app.store.all('SELECT * FROM entries ORDER BY id').map((r) => ({ ...r })), rows);
  assert.equal(spent(app, DECEMBER), '6.123456789');
});

test('late charges, corrections and withdrawn charges replace what was there, and leave a trace', async () => {
  const app = await start([charge('2026-12-05', '5'), charge('2026-12-06', '3')]);
  await runSync(app);
  app.answers.a = says([charge('2026-12-05', '4.5'), charge('2026-12-05', '2', { item: 'model-y' })]);
  const { results } = await runSync(app.at('2026-12-11T12:00:00Z'));
  assert.equal(results[0].outcome, 'ok');
  assert.equal(spent(app, DECEMBER), '6.5');
  const changes = app.store.all('SELECT day, unit, before, after FROM revisions ORDER BY day').map((r) => [r.day, toDecimal(BigInt(r.before)), toDecimal(BigInt(r.after))]);
  assert.deepEqual(changes, [['2026-12-05', '5', '6.5'], ['2026-12-06', '3', '0']]);
});

test('today growing is not a correction', async () => {
  const app = await start([charge('2026-12-10', '1')]);
  await runSync(app);
  app.answers.a = says([charge('2026-12-10', '4')]);
  await runSync(app.at('2026-12-10T18:00:00Z'));
  app.answers.a = says([charge('2026-12-10', '6')]);
  await runSync(app.at('2026-12-11T01:00:00Z')); // the day settles six hours after it ends
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM revisions').n, 0);
  assert.equal(spent(app, DECEMBER), '6');
});

test('an answer that was cut short never replaces days that were read in full', async () => {
  const app = await start([charge('2026-12-05', '5'), charge('2026-12-09', '9')]);
  await runSync(app);
  app.answers.a = says([charge('2026-12-05', '1'), charge('2026-12-11', '2')], { covered: [{ from: '2026-12-01', to: '2026-12-11', state: 'partial', reason: 'truncated' }], gaps: [{ what: 'costs', why: 'Orbit stopped after the first page.' }] });
  const { results } = await runSync(app.at('2026-12-11T12:00:00Z'));
  assert.deepEqual([results[0].outcome, results[0].message], ['partial', 'Orbit stopped after the first page.']);
  assert.equal(spent(app, DECEMBER), '16');
  assert.equal(day(app, '2026-12-05').state, 'complete');
  assert.deepEqual(day(app, '2026-12-11'), { state: 'partial', reason: 'truncated' });
});

test('a charge without a readable amount marks its day, and is not counted as zero', async () => {
  const app = await start([charge('2026-12-05', '5'), charge('2026-12-05', null, { item: 'model-z' }), charge('2026-12-06', 'n/a')]);
  const { results } = await runSync(app);
  assert.equal(results[0].outcome, 'partial');
  assert.deepEqual([day(app, '2026-12-05'), day(app, '2026-12-06'), day(app, '2026-12-07')].map((d) => d.state), ['partial', 'partial', 'complete']);
  assert.equal(spent(app, DECEMBER), '5');
  const detail = JSON.parse(app.store.get('SELECT detail FROM syncs').detail);
  assert.deepEqual(detail.rejected.map((r) => [r.day, r.item, r.why]), [['2026-12-05', 'model-z', 'amount is missing'], ['2026-12-06', 'model-x', 'amount is not a number']]);
});

test('a renamed project keeps its id, its charges and its old name', async () => {
  const app = await start([charge('2026-12-05', '5')]);
  await runSync(app);
  app.answers.a = says([charge('2026-12-05', '5')], { sources: [{ kind: 'project', id: 'p1', name: 'Harbor (new)' }] });
  await runSync(app);
  assert.deepEqual(app.store.all("SELECT name FROM sources WHERE kind = 'project'").map((r) => r.name), ['Harbor (new)']);
  assert.deepEqual(app.store.all('SELECT name FROM source_names ORDER BY first_seen, name').map((r) => r.name).sort(), ['Harbor', 'Harbor (new)']);
  // The project disappears from the provider: what it cost stays.
  app.answers.a = says([charge('2026-12-05', '5')], { sources: [] });
  await runSync(app);
  assert.deepEqual(app.store.all("SELECT name FROM sources WHERE kind = 'project'").map((r) => r.name), ['Harbor (new)']);
});

test('one provider that fails or hangs does not hold up the others', async () => {
  const app = await start([charge('2026-12-05', '5')]);
  app.answers.w = dollars('50');
  await connect(app, { provider: 'wallet', values: { key: 'w' } });
  app.answers.a = () => new Promise(() => {}); // never answers
  const stop = new AbortController();
  const run = runSync(app, { signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(app.store.get("SELECT COUNT(*) AS n FROM readings").n, 1, 'the wallet was read while the other one hung');
  stop.abort();
  const { results } = await run;
  assert.deepEqual(results.map((r) => [r.provider, r.outcome]), [['orbit', 'cancelled'], ['wallet', 'partial']]);
  assert.equal(app.store.get("SELECT error FROM account_sync WHERE account_id = 1").error, null, 'stopping by hand is not an error');
});

test('a provider with many accounts that all hang holds up only its own, and is not asked for all of them at once', async () => {
  const app = testApp();
  const names = ['a', 'b', 'c', 'd', 'e'];
  for (const key of names) {
    app.answers[key] = says([charge('2026-12-05', '5')], { identity: { id: `org_${key}` } });
    await connect(app, { provider: 'orbit', values: { key } });
  }
  app.answers.w = dollars('50');
  await connect(app, { provider: 'wallet', values: { key: 'w' } });
  for (const key of names) app.answers[key] = () => new Promise(() => {});
  const before = app.calls.length;
  const stop = new AbortController();
  const run = runSync(app, { signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(app.calls.slice(before).map((c) => c.url.hostname.split('.')[1]).sort(), ['orbit', 'orbit', 'orbit', 'wallet']);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM readings').n, 1, 'the wallet was read');
  stop.abort();
  const { results } = await run;
  assert.deepEqual(results.map((r) => r.outcome), [...names.map(() => 'cancelled'), 'partial'], 'in the order of the accounts');
});

test('when a provider does not answer whose account it is, the charges count only with the same key', async () => {
  const app = testApp({ env: { ORBIT_KEY: 'a' } });
  app.answers.a = says([charge('2026-12-05', '5')]);
  await runSync(app);
  assert.equal(spent(app, DECEMBER), '5');
  app.answers.a = says([charge('2026-12-05', '6')], { identity: { unread: true } });
  assert.equal((await runSync(app.at('2026-12-10T13:00:00Z'))).results[0].outcome, 'ok');
  assert.deepEqual([spent(app, DECEMBER), app.store.all('SELECT identity FROM accounts').map((a) => a.identity)], ['6', ['org_1']]);

  // Another key, and nobody knows whether it opens the same account: neither mixed nor counted twice.
  app.env.ORBIT_KEY = 'b';
  app.answers.b = says([charge('2026-12-05', '6'), charge('2026-12-06', '1')], { identity: { unread: true } });
  const { results } = await runSync(app.at('2026-12-10T14:00:00Z'));
  assert.deepEqual([results[0].outcome, spent(app, DECEMBER)], ['error', '6']);
  assert.match(results[0].message, /The key has changed, and Orbit did not say whose account it opens/);
  app.answers.b = says([charge('2026-12-05', '6'), charge('2026-12-06', '1')]);
  await runSync(app.at('2026-12-10T15:00:00Z'));
  assert.deepEqual([spent(app, DECEMBER), app.store.get('SELECT COUNT(*) AS n FROM accounts').n], ['7', 1]);
});

test('a failure keeps the old numbers, says what is wrong, and hides the key', async () => {
  const app = await start([charge('2026-12-05', '5')]);
  await runSync(app);
  const key = 'sk-secret-in-the-error-text';
  app.answers[key] = says([charge('2026-12-05', '5')]);
  await connect(app, { provider: 'orbit', values: { key }, account: app.uid });
  app.answers[key] = reply(403, { error: { message: `Key ${key} may not read costs` } });
  const { results } = await runSync(app.at('2026-12-11T00:00:00Z'));
  assert.equal(results[0].outcome, 'error');
  assert.match(results[0].message, /may not read costs/);
  const everything = JSON.stringify(app.store.all('SELECT * FROM syncs')) + JSON.stringify(app.store.all('SELECT * FROM account_sync')) + JSON.stringify(app.store.all('SELECT * FROM credentials')) + JSON.stringify(results);
  assert.equal(everything.includes(key), false);
  assert.equal(spent(app, DECEMBER), '5');
  const sync = app.store.get('SELECT last_good_at, error_kind FROM account_sync');
  assert.deepEqual({ ...sync }, { last_good_at: '2026-12-10T12:00:00.000Z', error_kind: 'permission' });
});

test('automatic runs respect a provider that asks to wait; a click does not', async () => {
  const app = await start([]);
  app.answers.a = reply(429, { message: 'slow down' }, { headers: { 'retry-after': '3600' } });
  assert.equal((await runSync(app)).results[0].outcome, 'error');
  assert.equal((await runSync(app.at('2026-12-10T12:30:00Z'), { trigger: 'auto' })).results.length, 0);
  app.answers.a = says([]);
  assert.equal((await runSync(app, { trigger: 'manual' })).results.length, 1);
  assert.equal((await runSync(app.at('2026-12-10T13:30:00Z'), { trigger: 'auto' })).results.length, 1);
});

test('a provider that is only read once an hour is not kept waiting by a lost connection', async (t) => {
  PROVIDERS.set('orbit', { ...orbit, timing: { ...orbit.timing, minMinutes: 60 } });
  t.after(() => PROVIDERS.set('orbit', orbit));
  const app = await start([]);
  const read = async (time) => (await runSync(app.at(time), { trigger: 'auto' })).results.map((r) => r.outcome);
  assert.deepEqual(await read('2026-12-10T12:10:00Z'), ['ok']);
  assert.deepEqual(await read('2026-12-10T13:09:00Z'), []);
  // An answer counts as a try, even a refusal: a paid request was paid for all the same.
  app.answers.a = reply(500, { message: 'broken' });
  assert.deepEqual(await read('2026-12-10T13:10:00Z'), ['error']);
  assert.deepEqual(await read('2026-12-10T13:40:00Z'), []);
  // Without a connection nothing was sent, so there is nothing to wait for.
  app.answers.a = broken(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }));
  assert.deepEqual(await read('2026-12-10T14:10:00Z'), ['error']);
  assert.equal(app.store.get('SELECT error_kind FROM account_sync').error_kind, 'network');
  app.answers.a = says([]);
  assert.deepEqual(await read('2026-12-10T14:12:00Z'), ['ok']);
});

test('two runs at once: the second joins the first, and another process is kept out', async () => {
  const app = await start([charge('2026-12-05', '5')]);
  const before = app.calls.length;
  const [a, b] = await Promise.all([runSync(app), runSync(app)]);
  assert.equal(a, b);
  assert.equal(app.calls.length - before, 1);
  app.store.lock('sync:1', 'another process', 60_000);
  const { results } = await runSync(app);
  assert.equal(results[0].outcome, 'busy');
});

/** Two CostWires on the same data, such as a dashboard and "costwire sync", and an answer that comes when it is told to. */
async function twoAtOnce(t) {
  const open = [];
  t.after(() => Promise.all(open.map((app) => app.close()))); // before their folder is removed
  const dir = folder(t, 'two');
  const one = testApp({ dataDir: dir });
  const two = testApp({ dataDir: dir });
  open.push(one, two);
  let come;
  const later = (value) => {
    const answer = new Promise((resolve) => { come = () => resolve(value); });
    let asked;
    const waiting = new Promise((resolve) => { asked = resolve; });
    return { say: () => { asked(); return answer; }, waiting };
  };
  return { one, two, later, answer: () => come() };
}
const everything = (app) => app.store.all('SELECT a.name, e.day, e.amount FROM entries e JOIN accounts a ON a.id = e.account_id ORDER BY 1, 2').map((r) => [r.name, r.day, toDecimal(BigInt(r.amount))].join(' '));

test('a backup that is put back while a provider is being read gets none of its charges', async (t) => {
  const { one, two, later, answer } = await twoAtOnce(t);
  // The first account of the backup is another one than the first account of today.
  one.answers.a = says([charge('2026-12-05', '5')], { identity: { id: 'org_1', label: 'Harbor' } });
  await connect(one, { provider: 'orbit', values: { key: 'a' }, name: 'Harbor', store: 'file' });
  await runSync(one);
  const { file } = await makeBackup(one);
  await eraseAccount(one, one.store.get('SELECT uid FROM accounts').uid, { confirm: 'Harbor' });
  const old = everything(two);
  one.answers.b = says([], { identity: { id: 'org_2', label: 'Atlas' } });
  await connect(one, { provider: 'orbit', values: { key: 'b' }, name: 'Atlas', store: 'file' });
  assert.deepEqual(one.store.all('SELECT id, name FROM accounts').map((a) => ({ ...a })), [{ id: 1, name: 'Atlas' }], 'in the backup this number is that of Harbor');
  const { say, waiting } = later(says([charge('2026-12-06', '900')], { identity: { id: 'org_2', label: 'Atlas' } }));
  one.answers.b = say;
  const run = runSync(one);
  await waiting;
  await restoreBackup(two, file);
  const before = everything(two);
  answer();
  const { results } = await run;
  assert.deepEqual([results[0].outcome, results[0].message], ['cancelled', 'The data was changed while this account was being read, so nothing was saved.']);
  assert.deepEqual(everything(two), before);
  assert.deepEqual([old, before], [[], ['Harbor 2026-12-05 5']]);
  assert.equal(two.store.get("SELECT COUNT(*) AS n FROM syncs WHERE outcome = 'cancelled'").n, 0, 'nor is a word about it in the other data');
});

test('an account that is erased while it is being read stays erased, whatever the answer is', async (t) => {
  for (const answerOf of [says([charge('2026-12-06', '900')]), reply(500, { message: 'broken' })]) {
    const { one, two, later, answer } = await twoAtOnce(t);
    one.answers.a = says([charge('2026-12-05', '5')]);
    const { account } = await connect(one, { provider: 'orbit', values: { key: 'a' }, name: 'Harbor', store: 'file' });
    await runSync(one);
    const { say, waiting } = later(answerOf);
    one.answers.a = say;
    const run = runSync(one);
    await waiting;
    await eraseAccount(two, account, { confirm: 'Harbor' });
    answer();
    assert.equal((await run).results[0].outcome, 'cancelled');
    assert.deepEqual(everything(two), []);
    assert.equal(two.store.get('SELECT COUNT(*) AS n FROM accounts').n, 0);
  }
});

/** The answer of a provider that says what time it is there. */
const at = (time, json) => reply(200, json, { headers: { date: new Date(time).toUTCString() } });

test('while the clock is wrong, what is saved has the time of the provider', async () => {
  for (const [here, off] of [['2026-12-10T17:00:00Z', -5], ['2026-12-10T09:00:00Z', 3]]) {
    const app = await start([]);
    app.answers.a = () => at('2026-12-10T12:00:00Z', says([charge('2026-12-10', '1')]));
    assert.equal((await runSync(app.at(here))).results[0].outcome, 'ok');
    assert.equal(app.clockOff, off * 3_600_000);
    const read = { ...app.store.get('SELECT last_good_at, last_attempt_at FROM account_sync') };
    assert.deepEqual(read, { last_good_at: '2026-12-10T12:00:00.000Z', last_attempt_at: '2026-12-10T12:00:00.000Z' });
    assert.equal(app.store.get("SELECT checked_at FROM coverage WHERE day = '2026-12-10'").checked_at, '2026-12-10T12:00:00.000Z');
    const said = (await state(app)).notices.filter((n) => n.kind === 'clock');
    assert.equal(said.length, 1);
    assert.match(said[0].text, new RegExp(`^The clock of this computer is ${Math.abs(off)} hours ${off < 0 ? 'ahead' : 'behind'},`));
    // An account that was just read is up to date, although the clock here shows another time.
    assert.equal(listAccounts(app)[0].state, 'ok');
    // Once it is right, nothing is said any more.
    await runSync(app.at('2026-12-10T12:00:00Z'));
    assert.equal(app.clockOff, 0);
    assert.deepEqual((await state(app)).notices.filter((n) => n.kind === 'clock'), []);
  }
});

test('a clock that was a year ahead for a while does no lasting harm', async () => {
  for (const says_ of [(time, json) => at(time, json), (time, json) => json]) { // with and without a time in the answer
    const app = await start([charge('2026-12-05', '5')]);
    app.answers.a = () => says_('2026-12-10T12:00:00Z', says([charge('2026-12-05', '5')]));
    await runSync(app.at('2027-12-10T12:00:00Z'), { trigger: 'auto' });
    app.answers.a = () => says_('2026-12-10T13:00:00Z', says([charge('2026-12-05', '5'), charge('2026-12-10', '2')]));
    const { results } = await runSync(app.at('2026-12-10T13:00:00Z'), { trigger: 'auto' });
    assert.deepEqual(results.map((r) => r.outcome), ['ok'], 'nobody waits until next year');
    assert.equal(spent(app, DECEMBER), '7');
    assert.equal(day(app, '2026-12-05').state, 'complete');
    assert.equal(app.store.get('SELECT last_good_at FROM account_sync').last_good_at, '2026-12-10T13:00:00.000Z');
  }
});

test('a key that is gone is reported, not skipped', async () => {
  const env = { ORBIT_KEY: 'a' };
  const app = testApp({ env });
  app.answers.a = says([charge('2026-12-05', '5')]);
  await runSync(app);
  delete env.ORBIT_KEY;
  const { results } = await runSync(app);
  assert.deepEqual([results[0].outcome, results[0].message], ['error', 'The environment has no ORBIT_KEY any more.']);
  assert.equal(spent(app, DECEMBER), '5');
});

test('a mistake in an adapter is reported as ours and saves nothing', async () => {
  const app = await start([charge('2026-12-05', '5')]);
  app.answers.a = says([charge('2026-12-05', '5')], { covered: [{ from: '2026-12-08', to: '2026-12-10' }] });
  const { results } = await runSync(app);
  assert.match(results[0].message, /CostWire could not read the answer from Orbit: .*outside the days/);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM entries').n, 0);
});

test('days there was no time for are read by the next syncs', async () => {
  const app = await start([]);
  app.answers.a = says([charge('2026-12-05', '1')], { unread: { from: '2026-10-12', to: '2026-11-30' } });
  await runSync(app);
  const seen = [];
  const { sync } = orbit;
  const provider = { ...orbit, sync: (ctx) => (seen.push(ctx.older), sync(ctx)) };
  PROVIDERS.set('orbit', provider);
  try {
    await runSync(app.at('2026-12-10T13:00:00Z')); // the rest is still in the answer, so it stays open
    app.answers.a.unread = null;
    await runSync(app.at('2026-12-10T14:00:00Z'));
    await runSync(app.at('2026-12-10T15:00:00Z'));
  } finally {
    PROVIDERS.set('orbit', orbit);
  }
  assert.deepEqual(seen, [{ from: '2026-10-12', to: '2026-11-30' }, { from: '2026-10-12', to: '2026-11-30' }, null]);
});

test('a name that could not be read is not a missing charge', async () => {
  const app = await start([charge('2026-12-05', '1')]);
  const outcome = async (gaps) => {
    app.answers.a.gaps = gaps;
    return (await runSync(app)).results[0].outcome;
  };
  assert.equal(await outcome([{ what: 'project names', why: 'This key may not read them.', minor: true }]), 'ok');
  assert.equal(await outcome([{ what: 'project names', why: 'This key may not read them.', minor: true }, { what: 'costs in 2026-10', why: 'Orbit refused.' }]), 'partial');
});

test('after another setting all days are read again, because it can mean another part of the bill', async () => {
  const seen = [];
  const { sync } = orbit;
  const option = { name: 'mainOnly', label: 'Leave out the rest', kind: 'switch' };
  PROVIDERS.set('orbit', { ...orbit, options: [option], sync: (ctx) => (seen.push([ctx.range.from, ctx.options.mainOnly ?? '']), sync(ctx)) });
  try {
    const app = await start([charge('2026-12-05', '1')]);
    await runSync(app);
    await runSync(app.at('2026-12-10T13:00:00Z'));
    updateAccount(app, app.uid, { options: { mainOnly: 'yes' } });
    app.answers.a = reply(500, {});
    await runSync(app.at('2026-12-10T14:00:00Z')); // read again, but nothing came of it
    app.answers.a = says([charge('2026-12-05', '1')]);
    await runSync(app.at('2026-12-10T15:00:00Z'));
    await runSync(app.at('2026-12-10T16:00:00Z'));
    updateAccount(app, app.uid, { name: 'Shop' });
    await runSync(app.at('2026-12-10T17:00:00Z'));
  } finally {
    PROVIDERS.set('orbit', orbit);
  }
  assert.deepEqual(seen, [['2026-10-12', ''], ['2026-12-01', ''], ['2026-10-12', 'yes'], ['2026-10-12', 'yes'], ['2026-12-01', 'yes'], ['2026-12-01', 'yes']]);
});

test('which days are read', () => {
  const now = new Date('2026-12-22T09:00:00Z');
  const range = (sync) => rangeFor(orbit, { state: '{}', last_good_at: null, history_from: '2026-04-01', ...sync }, now);
  assert.deepEqual(range({}), { from: '2026-10-24', to: '2026-12-22' }, 'the first time: 60 days');
  const deepAt = '2026-12-20T00:00:00Z';
  assert.equal(range({ last_good_at: '2026-12-22T08:00:00Z', state: JSON.stringify({ deepAt }) }).from, '2026-12-01', 'all of this month');
  assert.equal(range({ last_good_at: '2026-12-22T08:00:00Z', history_from: null, state: JSON.stringify({ deepAt }) }).from, '2026-10-24', 'not one day was read so far, so it is still the first time');
  const year = (sync, options) => rangeFor({ ...orbit, can: { ...orbit.can, historyDays: 365 } }, { state: JSON.stringify({ deepAt }), history_from: '2026-04-01', ...sync }, now, options).from;
  assert.equal(year({ last_good_at: '2026-11-03T08:00:00Z' }), '2026-10-25', 'after weeks away: also what was not final at the last good read');
  assert.equal(year({ last_good_at: '2026-04-15T08:00:00Z' }), '2026-04-06', 'the same after months');
  assert.equal(year({ last_good_at: '2026-12-22T08:00:00Z' }, { again: true }), '2026-10-24', 'asked something else now: as far back as the first time');
  assert.equal(year({ last_good_at: '2026-04-15T08:00:00Z' }, { again: true }), '2026-04-06', 'and never less than without it');
  assert.equal(range({ last_good_at: '2026-12-22T08:00:00Z', state: JSON.stringify({ deepAt: '2026-12-10T00:00:00Z' }) }).from, '2026-10-24', 'once a week: far back, for corrections');
  const short = { ...orbit, can: { ...orbit.can, historyDays: 30 } };
  assert.equal(rangeFor(short, { state: '{}', last_good_at: null }, now).from, '2026-11-23', 'no further than the provider keeps');
});

test('provider spend replaces what was measured from the balance', async () => {
  const app = testApp({ now: '2026-12-10T00:00:00Z' });
  app.answers.w = dollars('50');
  await connect(app, { provider: 'wallet', values: { key: 'w' } });
  await runSync(app);
  app.answers.w = dollars('41');
  await runSync(app.at('2026-12-11T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '9');
  const { saveResult } = await import('../../src/store/ledger.mjs');
  const { readResult } = await import('../../src/providers/contract.mjs');
  const range = { from: '2026-12-10', to: '2026-12-11' };
  saveResult(app.store, { id: 1, provider: 'wallet' }, readResult({ covered: [range], entries: [charge('2026-12-10', '8.75')] }, { range }), { now: app.now() });
  assert.equal(spent(app, DECEMBER), '8.75');
});
