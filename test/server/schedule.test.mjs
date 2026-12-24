import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connect } from '../../src/app/accounts.mjs';
import { listBackups, makeBackup } from '../../src/app/backups.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { state } from '../../src/app/state.mjs';
import { copy, schedule, tick } from '../../src/server/schedule.mjs';
import { broken } from '../helpers/provider.mjs';
import { dollars, testApp } from '../helpers/app.mjs';

async function wallet(options) {
  const app = testApp({ now: '2026-12-10T12:00:00Z', ...options });
  app.answers.a = dollars('30');
  await connect(app, { provider: 'wallet', values: { key: 'a' }, name: 'One' });
  app.calls.length = 0;
  return app;
}
const at = (minute) => new Date(Date.parse('2026-12-10T12:00:00Z') + minute * 60_000).toISOString();

test('providers are read once per interval, however often the clock is looked at', async () => {
  const app = await wallet();
  await tick(app);
  assert.equal(app.calls.length, 1);
  for (const minute of [1, 30, 59]) await tick(app.at(at(minute)));
  assert.equal(app.calls.length, 1);
  assert.equal((await state(app)).sync.nextAt, '2026-12-10T13:00:00.000Z');
  await tick(app.at(at(60)));
  assert.equal(app.calls.length, 2);
  // A restart, or a second server on the same data, does not read again.
  await tick(app, { offline: 0 });
  assert.equal(app.calls.length, 2);
  // A clock that was put back a day does not stop syncing for a day.
  await tick(app.at('2026-12-09T12:00:00Z'));
  assert.equal(app.calls.length, 3);
});

test('looking at the clock writes nothing', async () => {
  const app = await wallet();
  await tick(app);
  const { revision } = app.store;
  for (const minute of [1, 2, 3]) await tick(app.at(at(minute)));
  assert.equal(app.store.revision, revision);
});

test('an interval of 0 means nothing is ever read by itself', async () => {
  for (const app of [await wallet({ env: { SYNC_INTERVAL_MINUTES: '0' } }), await wallet()]) {
    if (!app.env.SYNC_INTERVAL_MINUTES) updateSettings(app, { syncMinutes: 0 });
    for (const day of ['10', '11', '20']) await tick(app.at(`2026-12-${day}T12:00:00Z`));
    assert.deepEqual(app.calls, []);
    const { sync } = await state(app);
    assert.deepEqual([sync.automatic, sync.nextAt, sync.minutes], [false, null, 0]);
  }
});

test('a read-only copy and the demo never read', async () => {
  for (const mode of ['readOnly', 'demo']) {
    const app = await wallet();
    app[mode] = true;
    await tick(app);
    assert.deepEqual(app.calls, []);
  }
});

test('without a connection it tries again soon, less and less often', async () => {
  const app = await wallet();
  const memory = { offline: 0 };
  app.answers.a = broken(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }));
  const tries = [];
  for (let minute = 0; minute <= 130; minute++) {
    const before = app.calls.length;
    await tick(app.at(at(minute)), memory);
    if (app.calls.length > before) tries.push(minute);
  }
  assert.deepEqual(tries, [0, 2, 6, 14, 30, 62, 122]);
  app.answers.a = dollars('29');
  await tick(app.at(at(182)), memory);
  assert.equal(memory.offline, 0);
  const before = app.calls.length;
  await tick(app.at(at(190)), memory);
  assert.equal(app.calls.length, before, 'back to the normal interval');
});

test('a copy is made every week, and the weekly ones do not push out the others', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-weekly-'));
  const app = testApp({ now: '2026-01-01T08:00:00Z', dataDir: dir });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const made = () => listBackups(app).map((b) => `${b.at.slice(0, 10)} ${b.why}`);
  assert.equal(await copy(app), null, 'nothing is in it yet');
  createExpense(app, { name: 'Domain', amount: '12', currency: 'USD', period: 'year', startsOn: '2026-01-01' });
  await makeBackup(app);
  assert.equal(await copy(app), null, 'there is one from today');

  const memory = {};
  for (let hour = 0; hour < 24 * 7 * 6; hour += 1) await copy(app.at(new Date(Date.parse('2026-01-01T08:30:00Z') + hour * 3_600_000).toISOString()), memory);
  assert.deepEqual(made(), ['2026-02-05 Every week', '2026-01-29 Every week', '2026-01-22 Every week', '2026-01-15 Every week', '2026-01-01 Made by you']);
});

test('a copy that cannot be written is tried again the next day', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-weekly-'));
  const app = testApp({ now: '2026-01-01T08:00:00Z', dataDir: dir });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  createExpense(app, { name: 'Domain', amount: '12', currency: 'USD', period: 'year', startsOn: '2026-01-01' });
  writeFileSync(path.join(dir, 'backups'), 'a file where the folder should be');
  const memory = {};
  await assert.rejects(copy(app, memory));
  assert.equal(await copy(app.at('2026-01-02T07:59:00Z'), memory), null);
  rmSync(path.join(dir, 'backups'));
  assert.match(await copy(app.at('2026-01-02T08:00:00Z'), memory), /costwire-2026-01-02-08-00-00-weekly\.db$/);
  assert.deepEqual(readdirSync(path.join(dir, 'backups')), ['costwire-2026-01-02-08-00-00-weekly.db']);
});

test('the timer survives an error and stops when told to', async () => {
  const app = await wallet();
  const errors = [];
  const real = app.store.setting;
  app.store.setting = () => { throw new Error('disk trouble'); };
  const timer = schedule(app, { first: 1, every: 1, log: (err) => errors.push(err.message) });
  while (errors.length < 2) await new Promise((r) => { setTimeout(r, 2); });
  app.store.setting = real;
  while (!app.calls.length) await new Promise((r) => { setTimeout(r, 2); });
  timer.stop();
  assert.deepEqual([...new Set(errors)], ['disk trouble']);
});
