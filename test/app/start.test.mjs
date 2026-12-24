import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { backupFile, listBackups, makeBackup, replaceDamaged, restoreBackup } from '../../src/app/backups.mjs';
import { protectKeys } from '../../src/app/keys.mjs';
import { hider, openLog, secretsIn } from '../../src/app/log.mjs';
import { createProject } from '../../src/app/projects.mjs';
import { startApp } from '../../src/app/start.mjs';
import { dismissNotice, state } from '../../src/app/state.mjs';
import { startupNotes } from '../../src/server/main.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { openStore } from '../../src/store/db.mjs';
import { MIGRATIONS } from '../../src/store/schema.mjs';
import { testApp } from '../helpers/app.mjs';
import { keyring } from '../helpers/cli.mjs';
import { total } from '../../src/engine/figures.mjs';
import { toDecimal } from '../../src/engine/money.mjs';

const now = () => new Date('2026-12-10T12:00:00Z');
function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
const files = (dir) => Object.fromEntries(readdirSync(dir).filter((f) => /\.json$/.test(f)).map((f) => [f, readFileSync(path.join(dir, f), 'utf8')]));
const OLD = {
  rows: [
    { provider: 'openai', date: '2026-12-01', sourceId: 'proj_1', sourceName: 'Harbor', item: 'Usage', amount: 1.5, currency: 'USD' },
    { provider: 'openai', date: '2026-12-02', sourceId: 'proj_1', sourceName: 'Harbor', item: 'Usage', amount: 2.25, currency: 'USD' },
    { provider: 'openai', date: '2026-12-02', sourceId: 'proj_2', sourceName: 'Atlas', item: 'Usage', amount: 'a lot', currency: 'USD' },
  ],
  sources: [], usage: [], status: { openai: { lastGoodAt: '2026-12-10T08:00:00.000Z' } }, snapshots: {}, syncedAt: { openai: '2026-12-10T08:00:00.000Z' },
};
const old = (dir, costs = OLD) => writeFileSync(path.join(dir, 'costs.json'), typeof costs === 'string' ? costs : JSON.stringify(costs));
const spent = (app) => toDecimal(total(app.book({ from: '2026-12-01', to: '2026-12-10', now: now() }).cells).unit('USD').net);
const start = (dir, more) => startApp({ dataDir: dir, env: {}, now, projectsFile: path.join(dir, 'projects.json'), ...more });

test('data from 0.1.0 comes along on the first start, once, and is said once', async (t) => {
  const dir = folder(t);
  old(dir);
  const before = files(dir);
  let app = start(dir);
  assert.equal(app.startup.legacy.state, 'imported');
  assert.equal(spent(app), '3.75');
  assert.deepEqual(app.store.all('SELECT name FROM projects ORDER BY name').map((p) => p.name), ['Harbor'], 'its projects are there at once');
  const [notice] = (await state(app)).notices;
  assert.deepEqual([notice.kind, notice.tone], ['legacy', 'warning']);
  assert.match(notice.text, /^2 charges, 1 account, and 1 project were brought over\. The old files were not changed\. 1 line could not be read and was left out\.$/);
  dismissNotice(app, notice.id);
  assert.deepEqual((await state(app)).notices, []);
  await app.close();

  app = start(dir);
  assert.equal(app.startup.legacy, null);
  assert.equal(spent(app), '3.75');
  assert.deepEqual((await state(app)).notices, []);
  await app.close();
  assert.deepEqual(files(dir), before);
});

test('files of 0.1.0 that cannot be read do not stop CostWire, and are tried again', async (t) => {
  const dir = folder(t);
  old(dir, '{"rows": [');
  let app = start(dir);
  assert.equal(app.startup.legacy.state, 'damaged');
  const [notice] = (await state(app)).notices;
  assert.match(notice.text, /costs\.json cannot be read: .* tries again the next time it starts/);
  await app.close();
  old(dir);
  app = start(dir);
  assert.equal(app.startup.legacy.state, 'imported');
  assert.equal(spent(app), '3.75');
  await app.close();
});

test('as long as files of 0.1.0 cannot be read, keys in the environment wait, so that the old data still fits in', async (t) => {
  const dir = folder(t);
  const env = { OPENAI_ADMIN_KEY: 'not-a-real-key-000' };
  old(dir, '{"rows": [');
  let app = start(dir, { env });
  const [notice] = (await state(app)).notices;
  const advice = 'CostWire tries again the next time it starts. Until then OPENAI_ADMIN_KEY is not used. Do not connect an account before that: once there is one, the old data stays out. To go on without it, move costs.json somewhere else and start CostWire again.';
  assert.ok(notice.text.endsWith(` ${advice}`), notice.text);
  assert.ok(startupNotes(app).join().endsWith(` ${advice}`));
  await runSync(app);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 0, 'not when something is read either');
  await app.close();

  old(dir);
  app = start(dir, { env });
  assert.equal(app.startup.legacy.state, 'imported');
  assert.equal(spent(app), '3.75');
  assert.deepEqual(app.store.all('SELECT a.name, a.status, c.store FROM accounts a JOIN credentials c ON c.account_id = a.id').map((a) => Object.values(a)), [['OpenAI', 'active', 'env']]);
  await app.close();

  // Somebody who does not want the old data moves it away.
  const other = folder(t);
  old(other, '{"rows": [');
  await start(other, { env }).close();
  rmSync(path.join(other, 'costs.json'));
  app = start(other, { env });
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 1);
  assert.deepEqual((await state(app)).notices, []);
  await app.close();
});

test('settings and keys of 0.1.0 that cannot be read are named, with what is missing now', async (t) => {
  const dir = folder(t);
  old(dir, { ...OLD, rows: OLD.rows.slice(0, 2) });
  writeFileSync(path.join(dir, 'settings.json'), '{"credits":{"openai":2');
  writeFileSync(path.join(dir, 'keys.json'), '{"openai":');
  const app = start(dir);
  const said = 'settings.json cannot be read: it is not the JSON that CostWire 0.1.0 wrote. It was left as it is. The monthly credits and warning levels in it are missing now. Enter them again. '
    + 'keys.json cannot be read: it is not the JSON that CostWire 0.1.0 wrote. It was left as it is. The keys in it are missing now. Connect those accounts again.';
  const [notice] = (await state(app)).notices;
  assert.equal(notice.tone, 'warning');
  assert.equal(notice.text, `2 charges, 1 account, and 1 project were brought over. The old files were not changed. ${said}`);
  assert.deepEqual(startupNotes(app), ['Brought over from CostWire 0.1.0: 2 charges, 1 account. The old files were not changed.', ...said.split(/(?<=again\.) /)]);
  assert.equal(spent(app), '3.75');
  await app.close();
});

test('encrypting the keys of 0.1.0 says that they are deleted from its file', async (t) => {
  const dir = folder(t);
  old(dir);
  writeFileSync(path.join(dir, 'keys.json'), JSON.stringify({ openai: { key: 'sk-admin-from-the-old-one-0000' } }));
  const app = start(dir, { secrets: keyring(dir) });
  const plain = async () => (await state(app)).notices.find((n) => n.kind === 'plain_keys');
  const { text, action } = await plain();
  assert.match(text, /^Anyone who can read your files can read it\. .* can keep it encrypted instead\. It is deleted from keys\.json then, so CostWire 0\.1\.0 could not use it any more\.$/);
  assert.equal(action.text, 'Encrypt it');
  await protectKeys(app);
  assert.equal(await plain(), undefined);
  assert.equal(existsSync(path.join(dir, 'keys.json')), false);
  await app.close();
});

test('read-only shows data of 0.1.0 without writing a single file', async (t) => {
  const dir = folder(t);
  old(dir);
  const before = readdirSync(dir);
  const app = start(dir, { readOnly: true });
  assert.equal(spent(app), '3.75');
  assert.equal((await state(app)).data, null);
  await app.close();
  assert.deepEqual(readdirSync(dir), before);

  start(dir).close();
  const again = start(dir, { readOnly: true });
  assert.equal(spent(again), '3.75');
  assert.throws(() => createProject(again, { name: 'x' }), /read-only/);
  await again.close();
});

test('a key in the environment that lacks a setting is mentioned instead of skipped', async (t) => {
  const app = start(folder(t), { env: { GOOGLE_BILLING_KEY: '{"client_email":"a@b.iam.gserviceaccount.com","private_key":"x"}', DEEPSEEK_API_KEY: 'sk-not-a-real-key-000' } });
  const { notices, counts } = await state(app);
  assert.equal(counts.accounts, 1, 'the other key works');
  assert.deepEqual(notices.map((n) => n.kind), ['environment']);
  assert.match(notices[0].text, /^GOOGLE_BILLING_KEY is set, but GOOGLE_BILLING_TABLE is not\./);
  assert.equal(notices[0].action.go, 'accounts/connect/google');
  await app.close();
});

test('a key in a variable that other programs use works, with advice to make a safer one', async (t) => {
  const dir = folder(t);
  let app = start(dir, { env: { VAST_API_KEY: 'not-a-real-key-000' } });
  const [notice] = (await state(app)).notices;
  assert.deepEqual([notice.kind, notice.title, notice.action.go], ['older_name', 'Vast.ai is read with the key in VAST_API_KEY', 'accounts/connect/vast']);
  assert.match(notice.text, /set it as VAST_BILLING_KEY\.$/);
  await app.close();
  app = start(dir, { env: { VAST_API_KEY: 'not-a-real-key-000', VAST_BILLING_KEY: 'not-a-real-key-111' } });
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM accounts').n, 1, 'the new key is for the same account');
  assert.deepEqual((await state(app)).notices, []);
  await app.close();
});

test('a proxy without an access token is a warning on the first page, until it has one or somebody says it is fine', async (t) => {
  const dir = folder(t);
  let app = start(dir, { env: { DASHBOARD_HOSTS: 'costs.example.com' } });
  const [notice] = (await state(app)).notices;
  assert.deepEqual([notice.kind, notice.tone, notice.title], ['open', 'warning', 'There is no access token']);
  assert.match(notice.text, /^Whoever can open costs\.example\.com can see and change everything here\./);
  dismissNotice(app, notice.id);
  assert.deepEqual((await state(app)).notices, []);
  await app.close();
  app = start(dir, { env: { DASHBOARD_HOSTS: 'costs.example.com,more.example.com' } });
  assert.equal((await state(app)).notices.length, 1, 'another address is another question');
  await app.close();
  app = start(dir, { env: { DASHBOARD_HOSTS: 'costs.example.com,more.example.com', COSTWIRE_ACCESS_TOKEN: 'one-of-my-own-0815' } });
  assert.deepEqual((await state(app)).notices, []);
  await app.close();
});

test('an upgrade of the format makes a copy first, and a failed one changes nothing', async (t) => {
  const dir = folder(t);
  let app = testApp({ dataDir: dir });
  createProject(app, { name: 'Harbor' });
  await app.close();

  const broken = [...MIGRATIONS, { name: 'broken', sql: "CREATE TABLE later (x TEXT) STRICT; INSERT INTO nowhere VALUES (1);" }];
  assert.throws(() => testApp({ dataDir: dir, migrations: broken }), /format 4 failed and was undone/);
  app = testApp({ dataDir: dir });
  assert.equal(app.store.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'later'").n, 0);
  await app.close();

  app = testApp({ dataDir: dir, now: '2026-12-10T12:10:00Z', migrations: [...MIGRATIONS, { name: 'next', sql: 'CREATE TABLE later (x TEXT) STRICT; DELETE FROM projects;' }] });
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM projects').n, 0);
  const [latest] = listBackups(app);
  assert.deepEqual([latest.name, latest.why], ['costwire-2026-12-10-12-10-00-before-format-4.db', 'Before an update of CostWire']);
  await app.close();
  // The version before the update opens the copy.
  await replaceDamaged({ dataDir: dir, file: path.join(dir, 'backups', latest.name), now: now() });
  app = testApp({ dataDir: dir });
  assert.equal(app.store.get('SELECT name FROM projects').name, 'Harbor');
  await app.close();
  assert.throws(() => openStore(path.join(dir, 'costwire.db'), { migrations: [] }), (err) => err.code === 'newer');
});

test('a backup is one complete file, and only ever restored after it was checked', async (t) => {
  const dir = folder(t);
  const app = testApp({ dataDir: dir });
  createProject(app, { name: 'Harbor' });
  const { file, name } = await makeBackup(app);
  assert.deepEqual(readdirSync(path.join(dir, 'backups')), [name], 'no log or lock next to it');
  createProject(app, { name: 'Atlas' });

  const other = path.join(dir, 'other.db');
  writeFileSync(other, 'not a database at all, just text that goes on and on'.repeat(50));
  await assert.rejects(restoreBackup(app, other), /other\.db is not a CostWire backup/);
  const { DatabaseSync } = await import('node:sqlite');
  const foreign = new DatabaseSync(path.join(dir, 'foreign.db'));
  foreign.exec('CREATE TABLE accounts (id); PRAGMA user_version = 1;');
  foreign.close();
  await assert.rejects(restoreBackup(app, path.join(dir, 'foreign.db')), /not a CostWire backup/);
  await assert.rejects(restoreBackup(app, path.join(dir, 'missing.db')), /There is no file/);
  // A backup with a page in the middle destroyed.
  const broken = readFileSync(file);
  broken.fill(0xff, 4096 * 5, 4096 * 9);
  writeFileSync(path.join(dir, 'broken.db'), broken);
  await assert.rejects(restoreBackup(app, path.join(dir, 'broken.db')), /damaged|not a CostWire backup/);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM projects').n, 2, 'nothing changed');
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.part')), []);

  const done = await restoreBackup(app, file);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM projects').n, 1);
  assert.ok(existsSync(done.backup));
  assert.equal(app.store.check(), 'ok');
  assert.equal(listBackups(app).length, 2);
  assert.throws(() => backupFile(app, '../../etc/passwd'), /not found/);
  await assert.rejects(makeBackup(app, file), /already exists/);
  await app.close();
});

test('a damaged database is moved aside when a backup takes its place', async (t) => {
  const dir = folder(t);
  const app = testApp({ dataDir: dir });
  createProject(app, { name: 'Harbor' });
  const { file } = await makeBackup(app);
  await app.close();
  writeFileSync(path.join(dir, 'costwire.db'), 'something overwrote this'.repeat(300));
  assert.throws(() => testApp({ dataDir: dir }), /damaged.*costwire restore/);
  const { aside } = await replaceDamaged({ dataDir: dir, file, now: now() });
  assert.match(path.basename(aside), /^costwire-damaged-2026-12-10-12-00-00\.db$/);
  assert.match(readFileSync(aside, 'utf8'), /something overwrote this/);
  const again = testApp({ dataDir: dir });
  assert.equal(again.store.get('SELECT name FROM projects').name, 'Harbor');
  await again.close();
});

test('an empty data file next to backups is not taken for a new start', async (t) => {
  const dir = folder(t);
  let app = start(dir);
  createProject(app, { name: 'Harbor' });
  await makeBackup(app);
  await app.close();
  const file = path.join(dir, 'costwire.db');
  const empty = (minutes) => {
    writeFileSync(file, '');
    utimesSync(file, new Date(Date.now() - minutes * 60_000), new Date(Date.now() - minutes * 60_000));
  };
  empty(5); // as after a power cut
  for (let i = 0; i < 2; i++) {
    assert.throws(() => start(dir), (err) => err.code === 'damaged' && /is empty, although there are backups of it\. Restore a backup with "costwire restore latest"/.test(err.message));
    assert.equal(statSync(file).size, 0, 'so that the next start says the same');
  }
  const { name } = listBackups({ dataDir: dir, file })[0];
  await replaceDamaged({ dataDir: dir, file: path.join(dir, 'backups', name), now: now() });
  app = start(dir);
  assert.equal(app.store.get('SELECT name FROM projects').name, 'Harbor');
  await app.close();

  empty(0); // one that another CostWire is making right now
  await start(dir).close();
  rmSync(path.join(dir, 'backups'), { recursive: true });
  empty(5); // and without a backup there is nothing to go back to
  await start(dir).close();
  assert.ok(statSync(file).size > 0);
});

test('without its data file, but with backups, the first page says that there are some', async (t) => {
  const dir = folder(t);
  let app = start(dir);
  createProject(app, { name: 'Harbor' });
  const { name } = await makeBackup(app);
  assert.deepEqual((await state(app)).notices.map((n) => n.kind), []);
  await app.close();
  for (const end of ['', '-wal', '-shm']) rmSync(path.join(dir, `costwire.db${end}`), { force: true });
  app = start(dir);
  const [notice, ...more] = (await state(app)).notices;
  assert.deepEqual([notice.kind, notice.id, notice.action.go, more.length], ['backups', `backups:${name}`, 'settings/data', 0]);
  assert.match(notice.text, /^The newest one is from Dec 10, 2026\./);
  dismissNotice(app, notice.id);
  assert.deepEqual((await state(app)).notices, []);
  await app.close();
});

test('a database of another program is left alone', async (t) => {
  const dir = folder(t);
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(dir, 'costwire.db');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('mine');");
  db.close();
  assert.throws(() => start(dir), (err) => err.code === 'foreign' && /belongs to another program/.test(err.message));
  const again = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual(again.prepare('SELECT name FROM sqlite_schema').all().map((o) => o.name), ['notes']);
  again.close();
});

test('copies that were never finished are removed, unless somebody may be writing them', async (t) => {
  const dir = folder(t);
  await start(dir).close();
  const app = start(dir);
  await makeBackup(app);
  await app.close();
  const old2 = ['restore-812-r_0123456789.part', 'restore-812-r_0123456789.part-wal', 'backups/costwire-2026-12-01-03-00-00-weekly.db.part'];
  const young = ['restore-813-r_0123456789.part', 'backups/costwire-2026-12-10-11-59-00-manual.db.part'];
  const others = ['restore-notes.part', 'backups/mine.db.part'];
  for (const name of [...old2, ...young, ...others]) writeFileSync(path.join(dir, name), 'x');
  for (const name of [...old2, ...others]) utimesSync(path.join(dir, name), new Date(Date.now() - 2 * 3_600_000), new Date(Date.now() - 2 * 3_600_000));
  await start(dir).close();
  assert.deepEqual([...old2, ...young, ...others].filter((name) => existsSync(path.join(dir, name))), [...young, ...others]);
});

test('what is logged holds no key', () => {
  const env = { OPENAI_ADMIN_KEY: 'plain-looking-value-1', OPENAI_ADMIN_KEY__WORK: 'another-value-2', VAST_API_KEY: 'an-older-name-3', COSTWIRE_ACCESS_TOKEN: 'token-of-the-dashboard', PATH: '/usr/bin/something' };
  assert.deepEqual(secretsIn(env), ['plain-looking-value-1', 'another-value-2', 'an-older-name-3', 'token-of-the-dashboard']);
  const lines = [];
  const log = openLog({ env, write: (l) => lines.push(l), now });
  log(new Error('failed for plain-looking-value-1 and another-value-2 in /usr/bin/something'));
  log(`Authorization: Bearer abcdefghij123 and sk-ant-admin01-abcdefghijklmnop and AKIAIOSFODNN7EXAMPLE ${env.COSTWIRE_ACCESS_TOKEN}`);
  log('-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----');
  const text = lines.join('\n');
  assert.doesNotMatch(text, /plain-looking|another-value|abcdefghij|AKIA|MIIabc|token-of/);
  assert.match(text, /^2026-12-10 12:00:00 Error: failed for \[hidden\] and \[hidden\] in \/usr\/bin\/something/);
  assert.equal(hider()('The key is wrong. Ask for a new key.'), 'The key is wrong. Ask for a new key.', 'ordinary words stay');
});
