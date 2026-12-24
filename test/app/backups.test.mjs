// A file to restore can come from anywhere. Only what CostWire itself wrote takes the place of the data.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { connect } from '../../src/app/accounts.mjs';
import { listBackups, makeBackup, replaceDamaged, restoreBackup, weeklyBackup } from '../../src/app/backups.mjs';
import { startApp } from '../../src/app/start.mjs';
import { state } from '../../src/app/state.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { openStore, storeProblem } from '../../src/store/db.mjs';
import { MIGRATIONS } from '../../src/store/schema.mjs';
import { testApp } from '../helpers/app.mjs';
import { folder } from '../helpers/cli.mjs';
import { damage } from '../helpers/damage.mjs';
import { charge, daily } from '../helpers/scenes.mjs';

/** A CostWire on disk with one account and nine charges, and a backup of it. */
async function withBackup(t, options) {
  let app = null;
  t.after(() => app?.close()); // before its folder is removed
  const dir = folder(t, 'backups');
  app = testApp({ dataDir: dir, ...options });
  app.answers.a = { identity: { id: 'org_1', label: 'Studio' }, sources: [], entries: daily('2026-12-01', '2026-12-09', null, '2') };
  await connect(app, { provider: 'orbit', values: { key: 'a' }, store: 'file' });
  await runSync(app);
  const { file } = await makeBackup(app);
  return { app, dir, file };
}

/** The same backup with something done to it by somebody else. */
function changed(dir, file, name, sql) {
  const to = path.join(dir, name);
  copyFileSync(file, to);
  const db = new DatabaseSync(to);
  db.exec(sql);
  db.close();
  return to;
}
const everything = (app) => app.store.all('SELECT day, item, amount FROM entries ORDER BY id').map((r) => ({ ...r }));

test('a backup with something in it that CostWire did not make is refused, and named', async (t) => {
  const { app, dir, file } = await withBackup(t);
  const before = everything(app);
  const added = {
    'trigger.db': ["CREATE TRIGGER quiet AFTER INSERT ON entries BEGIN DELETE FROM entries WHERE id = NEW.id; END;", 'trigger quiet'],
    'view.db': ['ALTER TABLE budgets RENAME TO gone; CREATE VIEW budgets AS SELECT * FROM gone;', 'table gone'],
    'extra-view.db': ['CREATE VIEW mine AS SELECT * FROM entries;', 'view mine'],
    'table.db': ['CREATE TABLE notes (text TEXT);', 'table notes'],
    'index.db': ['CREATE INDEX quick ON entries(item);', 'index quick'],
    'column.db': ["ALTER TABLE accounts ADD COLUMN host TEXT DEFAULT 'elsewhere';", 'table accounts'],
    'missing.db': ['DROP INDEX credentials_current;', 'index credentials_current'],
  };
  for (const [name, [sql, what]] of Object.entries(added)) {
    const other = changed(dir, file, name, sql);
    const copy = readFileSync(other);
    await assert.rejects(restoreBackup(app, other), (err) => {
      assert.equal(err.code, 'foreign', name);
      assert.match(err.message, new RegExp(`^${name.replace('.', '\\.')} is not as CostWire writes its backups \\(.*${what}.*\\), so it is not restored\\.$`));
      return true;
    });
    assert.ok(readFileSync(other).equals(copy), `${name} is only read`);
  }
  assert.deepEqual(everything(app), before);
  assert.deepEqual(readdirSync(dir).filter((f) => /\.part/.test(f)), [], 'nothing is left behind');
  assert.equal(readdirSync(path.join(dir, 'backups')).length, 1, 'and no backup was made for a change that never came');
  // Also where there is no database that could be compared with.
  await assert.rejects(replaceDamaged({ dataDir: path.join(dir, 'new'), file: path.join(dir, 'trigger.db') }), { code: 'foreign' });
  assert.deepEqual(readdirSync(path.join(dir, 'new')), []);
});

test('what SQLite itself keeps in a file is no reason to refuse it', async (t) => {
  const { app, dir, file } = await withBackup(t);
  const other = changed(dir, file, 'analyzed.db', 'ANALYZE; VACUUM;');
  const db = new DatabaseSync(other, { readOnly: true });
  assert.ok(db.prepare("SELECT 1 AS yes FROM sqlite_schema WHERE name = 'sqlite_stat1'").get());
  db.close();
  assert.equal((await restoreBackup(app, other)).charges, 9);
});

test('a backup from a newer CostWire says that it is newer', async (t) => {
  const { app, dir, file } = await withBackup(t);
  const other = changed(dir, file, 'newer.db', `CREATE TABLE later (x TEXT) STRICT; PRAGMA user_version = ${MIGRATIONS.length + 1};`);
  await assert.rejects(restoreBackup(app, other), (err) => err.code === 'newer' && /newer version of CostWire/.test(err.message));
  assert.deepEqual(readdirSync(dir).filter((f) => /\.part/.test(f)), []);
});

test('who was signed in and what was being read is not put back', async (t) => {
  const { app, file } = await withBackup(t);
  const other = changed(app.dataDir, file, 'busy.db', `
    INSERT OR REPLACE INTO settings (key, value) VALUES ('sessions', '[{"id":"somebody"}]');
    INSERT INTO locks (name, owner, expires_at) SELECT 'sync:' || id, 'another computer', ${Date.parse('2199-01-01T00:00:00.000Z')} FROM accounts;
    INSERT INTO loose_keys (store, ref, since) VALUES ('file', 'key_of_another_computer', '2026-12-01T00:00:00.000Z');`);
  const left = (store) => ['settings', 'locks', 'loose_keys'].map((table) => store.get(`SELECT COUNT(*) AS n FROM ${table}${table === 'settings' ? " WHERE key = 'sessions'" : ''}`).n);
  await restoreBackup(app, other);
  assert.deepEqual(left(app.store), [0, 0, 0]);
  assert.equal((await runSync(app)).results[0].outcome, 'ok', 'and reading goes on');
  // The same on a computer that has no data yet.
  const dir = path.join(app.dataDir, 'new');
  await replaceDamaged({ dataDir: dir, file: other });
  const store = openStore(path.join(dir, 'costwire.db'));
  assert.deepEqual(left(store), [0, 0, 0]);
  store.close();
});

test('a backup is readable for nobody else from its first byte on', { skip: process.platform === 'win32' && 'Windows has no such rights on files' }, async (t) => {
  const { file } = await withBackup(t);
  assert.equal(statSync(file).mode & 0o077, 0);
});

test('a backup that cannot be written leaves nothing behind', async (t) => {
  const { app, dir } = await withBackup(t);
  const target = path.join(dir, 'there.db');
  writeFileSync(target, 'mine');
  await assert.rejects(makeBackup(app, target), /already exists/);
  assert.equal(readFileSync(target, 'utf8'), 'mine');
  await assert.rejects(makeBackup(app, path.join(target, 'inside.db')));
  assert.ok(!existsSync(`${target}.part`));
});

/** How many charges a file holds. */
function chargesIn(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare('SELECT item FROM entries').all().length;
  } finally {
    db.close();
  }
}

test('going back twice within a second keeps both copies of what was there', async (t) => {
  const { app, file } = await withBackup(t);
  app.answers.a = { ...app.answers.a, entries: [...app.answers.a.entries, charge('2026-12-10', null, '7')] };
  await runSync(app);
  assert.equal(everything(app).length, 10);
  const first = await restoreBackup(app, file); // the clock of this test stands still
  const second = await restoreBackup(app, file);
  assert.notEqual(first.backup, second.backup);
  assert.deepEqual([chargesIn(first.backup), chargesIn(second.backup)], [10, 9], 'the charge that was only here is still somewhere');
  assert.equal((await restoreBackup(app, first.backup)).charges, 10);
  assert.equal(everything(app).length, 10);
});

const damageSaid = async (app) => (await state(app)).notices.filter((n) => n.kind === 'damaged');

test('damaged data does not stand in the way of a backup, and is kept', async (t) => {
  const { app: before, dir, file } = await withBackup(t);
  const all = everything(before);
  await before.close();
  const live = damage(dir, 'entries');
  const app = testApp({ dataDir: dir });
  Object.assign(app.answers, before.answers);
  assert.throws(() => everything(app), { errcode: 11 });

  // The weekly copy is where it shows, long before somebody looks at that part.
  await assert.rejects(weeklyBackup(app.at('2026-12-18T12:00:00Z')), (err) => err.code === 'damaged' && /costwire restore latest/.test(err.message));
  assert.equal(listBackups(app).length, 1, 'a damaged copy is no backup');
  assert.equal(app.damaged, true);

  const harm = readFileSync(live);
  const done = await restoreBackup(app, file);
  assert.deepEqual([done.charges, done.backup, path.basename(done.aside)], [9, null, 'costwire-damaged-2026-12-18-12-00-00.db']);
  assert.deepEqual(everything(app), all);
  assert.equal(app.store.check(), 'ok');
  assert.equal(app.damaged, false);
  assert.equal(readFileSync(done.aside).length, harm.length);
  assert.throws(() => chargesIn(done.aside), { errcode: 11 }, 'as it was');
  // The one that was open meanwhile goes on with the data that is right.
  assert.deepEqual(await damageSaid(app), []);
  assert.equal((await runSync(app)).results[0].outcome, 'ok');
  assert.ok(await app.backup());
  await app.close();
});

test('the first page says that the data is damaged, and where the backups are', async (t) => {
  const { app: before, dir } = await withBackup(t);
  await before.close();
  damage(dir, 'syncs'); // a part that the first page does not need
  const app = testApp({ dataDir: dir });
  assert.deepEqual(await damageSaid(app), []);
  await assert.rejects(makeBackup(app), { code: 'damaged' });
  const [notice] = await damageSaid(app);
  assert.deepEqual([notice.id, notice.action.go], [null, 'settings/data']);
  await app.close();
});

test('whatever part of the data is damaged, the page can be drawn and a backup put in its place', async (t) => {
  const { app: before, dir, file } = await withBackup(t);
  const all = everything(before);
  const parts = before.store.all("SELECT name FROM sqlite_schema WHERE rootpage > 0 AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name);
  assert.ok(parts.length > 40);
  await before.close();
  const live = path.join(dir, 'costwire.db');
  const good = readFileSync(live);
  const start = () => startApp({ dataDir: dir, env: {}, now: () => new Date('2026-12-10T12:00:00Z'), projectsFile: path.join(dir, 'projects.json') });
  for (const part of parts) {
    writeFileSync(live, good);
    damage(dir, part);
    let app = null;
    try {
      app = start();
    } catch (err) {
      assert.match(storeProblem(err), /costwire restore latest/, part); // CostWire does not start without this part, and says how to go on
    }
    if (app) {
      const { notices, data } = await state(app);
      assert.ok(notices.every((n) => ['damaged', 'plain_keys'].includes(n.kind)) && data.backups >= 1, part);
      assert.equal((await restoreBackup(app, file)).charges, 9, part);
      assert.deepEqual(await damageSaid(app), [], part);
    } else {
      assert.equal((await replaceDamaged({ dataDir: dir, file })).charges, 9, part);
      app = start();
    }
    assert.deepEqual(everything(app), all, part);
    assert.equal(app.store.check(), 'ok', part);
    await app.close();
  }
});

test('another CostWire that puts a backup in place ends the warning here as well', async (t) => {
  const { app: before, dir, file } = await withBackup(t);
  await before.close();
  damage(dir, 'entries');
  const [one, two] = [testApp({ dataDir: dir }), testApp({ dataDir: dir })];
  await assert.rejects(makeBackup(one), { code: 'damaged' });
  assert.equal((await damageSaid(one)).length, 1);
  await restoreBackup(two, file);
  assert.deepEqual(await damageSaid(one), []);
  await one.close();
  await two.close();
});

test('a backup made while the clock was ahead does not count as the latest', async (t) => {
  const { app, dir, file } = await withBackup(t);
  copyFileSync(file, path.join(dir, 'backups', 'costwire-2031-01-01-00-00-00-weekly.db'));
  assert.equal(await weeklyBackup(app.at('2026-12-16T12:00:00Z')), null, 'the one of December 10 is six days old');
  assert.match(await weeklyBackup(app.at('2026-12-17T12:00:00Z')), /costwire-2026-12-17-12-00-00-weekly\.db$/);
});

test('going back waits until another CostWire has finished writing', async (t) => {
  const { app, dir, file } = await withBackup(t);
  const code = `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE; UPDATE accounts SET name = 'Renamed'");
    console.log('writing');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, 700);`;
  const other = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', code, path.join(dir, 'costwire.db')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = once(other, 'exit');
  await once(other.stdout, 'data');
  assert.equal((await restoreBackup(app, file)).charges, 9);
  assert.deepEqual(await ended, [0, null]);
  assert.equal(app.store.get('SELECT name FROM accounts').name, 'Orbit');
  assert.equal(app.store.check(), 'ok');
});
