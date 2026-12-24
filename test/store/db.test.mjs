import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { copyStore, copyStoreNow, newId, openStore, prepareRestore, putBack, StoreError } from '../../src/store/db.mjs';
import { MIGRATIONS, SCHEMA_VERSION } from '../../src/store/schema.mjs';
import { damage } from '../helpers/damage.mjs';

const DB = pathToFileURL(path.resolve('src/store/db.mjs')).href;

function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-db-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('a new file is created, opened again, and kept as it was', (t) => {
  const file = path.join(folder(t), 'deep', 'costwire.db');
  const a = openStore(file);
  assert.equal(a.get('PRAGMA user_version').user_version, SCHEMA_VERSION);
  a.write(() => a.setSetting('theme', { mode: 'dark' }));
  const { salt } = { salt: a.meta('salt') };
  assert.match(salt, /^[0-9a-f]{64}$/);
  a.close();
  const b = openStore(file);
  assert.deepEqual(b.setting('theme'), { mode: 'dark' });
  assert.equal(b.meta('salt'), salt);
  assert.equal(b.check(), 'ok');
  b.close();
  b.close(); // closing twice is harmless
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('data from a newer version is refused and left alone', (t) => {
  const file = path.join(folder(t), 'costwire.db');
  const store = openStore(file);
  store.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
  store.close();
  const before = readFileSync(file);
  assert.throws(() => openStore(file), (err) => err instanceof StoreError && err.code === 'newer');
  assert.deepEqual(readFileSync(file), before);
});

test('a damaged file says what to do', (t) => {
  const file = path.join(folder(t), 'costwire.db');
  writeFileSync(file, 'this is not a database, it only looks like a file'.repeat(100));
  assert.throws(() => openStore(file), (err) => err.code === 'damaged' && /costwire restore/.test(err.message));
});

test('read-only never creates or changes anything', (t) => {
  const file = path.join(folder(t), 'costwire.db');
  assert.throws(() => openStore(file, { readOnly: true }), (err) => err.code === 'missing');
  openStore(file).close();
  const store = openStore(file, { readOnly: true });
  assert.throws(() => store.write(() => {}), (err) => err.code === 'readonly');
  assert.throws(() => store.run("INSERT INTO settings VALUES ('a', '1')"), /readonly/i);
  store.close();
});

test('a change is saved whole or not at all', () => {
  const store = openStore(':memory:');
  const before = store.revision;
  assert.throws(() => store.write(() => {
    store.setSetting('a', 1);
    store.write(() => store.setSetting('b', 2)); // joins the outer change
    throw new Error('stop');
  }), /stop/);
  assert.equal(store.setting('a'), null);
  assert.equal(store.setting('b'), null);
  assert.equal(store.revision, before);
  store.write(() => store.setSetting('a', 1));
  assert.equal(Number(store.revision), Number(before) + 1);
  store.write(() => store.setSetting('a', null));
  assert.equal(store.setting('a', 'none'), 'none');
  assert.throws(() => store.write(async () => {}), TypeError);
  store.close();
});

test('the database itself refuses values that make no sense', () => {
  const store = openStore(':memory:');
  const now = '2026-12-22T00:00:00.000Z';
  const account = store.insert('accounts', { uid: 'a', provider: 'openai', name: 'Work', identity: 'org_1', created_at: now, updated_at: now });
  assert.throws(() => store.insert('accounts', { uid: 'b', provider: 'openai', name: 'Again', identity: 'org_1', created_at: now, updated_at: now }), /UNIQUE/);
  const source = store.insert('sources', { account_id: account, kind: 'project', ref: 'p', name: 'P', first_seen: now, last_seen: now });
  const entry = { account_id: account, source_id: source, day: '2026-12-01', item: 'x', unit: 'USD', amount: 5n, class: 'reported', origin: 'api' };
  store.insert('entries', entry);
  assert.throws(() => store.insert('entries', { ...entry, amount: 1.5 }), /INTEGER/i, 'a fraction of a billionth');
  assert.throws(() => store.insert('entries', { ...entry, class: 'guessed' }), /CHECK/);
  assert.throws(() => store.insert('entries', { ...entry, source_id: 999 }), /FOREIGN KEY/);
  store.run('DELETE FROM accounts WHERE id = ?', account);
  assert.equal(store.get('SELECT COUNT(*) AS n FROM entries').n, 0, 'erasing an account erases its charges');
  store.close();
});

test('a lock belongs to one owner until it is released or runs out', () => {
  const store = openStore(':memory:');
  const { revision } = store;
  assert.equal(store.lock('sync', 'a', 1000, 0), true);
  assert.equal(store.lock('sync', 'b', 1000, 500), false);
  assert.equal(store.lock('sync', 'a', 1000, 500), true, 'the owner may extend it');
  assert.equal(store.lock('sync', 'b', 1000, 1501), true, 'a crashed owner does not block for ever');
  store.unlock('sync', 'a'); // not its lock any more
  assert.equal(store.lock('sync', 'c', 1000, 1600), false);
  store.unlock('sync', 'b');
  assert.equal(store.lock('sync', 'c', 1000, 1600), true);
  assert.equal(store.revision, revision, 'no page shows a lock, so none has to be loaded again');
  store.close();
});

test('a lock from a time when the clock was far ahead holds nobody up', () => {
  const store = openStore(':memory:');
  const year = 365 * 86_400_000;
  assert.equal(store.lock('sync', 'a', 1000, year), true);
  assert.equal(store.lock('sync', 'b', 1000, 0), true, 'no lock lasts longer than it was asked for');
  assert.equal(store.lock('sync', 'c', 1000, 500), false);
  store.close();
});

test('a copy has its name only once it is complete, and takes the place of nothing', async (t) => {
  const dir = folder(t);
  const store = openStore(path.join(dir, 'costwire.db'));
  store.write(() => store.setSetting('saved', 'yes'));
  const [one, two] = [path.join(dir, 'one.db'), path.join(dir, 'two.db')];
  await copyStore(store.db, one);
  copyStoreNow(store.db, two);
  for (const file of [one, two]) {
    const copy = openStore(file, { readOnly: true });
    assert.equal(copy.setting('saved'), 'yes');
    copy.close();
    const before = readFileSync(file);
    await assert.rejects(copyStore(store.db, file), { code: 'EEXIST' });
    assert.throws(() => copyStoreNow(store.db, file), { code: 'EEXIST' });
    assert.ok(readFileSync(file).equals(before));
  }
  // Somebody else is making a copy of this name.
  writeFileSync(path.join(dir, 'three.db.part'), 'half');
  await assert.rejects(copyStore(store.db, path.join(dir, 'three.db')), { code: 'EEXIST' });
  assert.equal(readFileSync(path.join(dir, 'three.db.part'), 'utf8'), 'half');
  rmSync(path.join(dir, 'three.db.part'));
  store.close();

  damage(dir, 'settings');
  const harmed = openStore(path.join(dir, 'costwire.db'));
  const target = path.join(dir, 'never.db');
  await assert.rejects(copyStore(harmed.db, target), { code: 'damaged' });
  assert.throws(() => copyStoreNow(harmed.db, target));
  assert.deepEqual(readdirSync(dir).filter((f) => /never|part/.test(f)), [], 'nothing that looks like a copy is left');
  await copyStore(harmed.db, target, { check: false });
  assert.ok(existsSync(target), 'unless it was asked for as it is');
  harmed.close();
});

test('a folder with a very long name works, with its copies', async (t) => {
  const dir = path.join(folder(t), 'a'.repeat(120), 'b'.repeat(120));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'costwire.db');
  const store = openStore(file);
  store.write(() => store.setSetting('saved', 'yes'));
  await copyStore(store.db, path.join(dir, 'copy.db'));
  copyStoreNow(store.db, path.join(dir, 'before.db'));
  store.write(() => store.setSetting('saved', 'no'));
  const { file: ready, drop } = prepareRestore(path.join(dir, 'copy.db'), dir);
  await putBack(ready, file);
  drop();
  assert.equal(store.setting('saved'), 'yes');
  store.close();
  assert.deepEqual(readdirSync(dir).sort(), ['before.db', 'copy.db', 'costwire.db']);
});

test('two processes writing at once lose nothing', async (t) => {
  const file = path.join(folder(t), 'costwire.db');
  openStore(file).close();
  const code = `
    const { openStore } = await import(${JSON.stringify(DB)});
    const store = openStore(process.argv[1]);
    for (let i = 0; i < 150; i++) store.write(() => store.setSetting('n', (store.setting('n') ?? 0) + 1));
    store.close();`;
  const children = [1, 2, 3].map(() => spawn(process.execPath, ['--input-type=module', '-e', code, file], { stdio: 'inherit' }));
  for (const [exit] of await Promise.all(children.map((c) => once(c, 'exit')))) assert.equal(exit, 0);
  const store = openStore(file);
  assert.equal(store.setting('n'), 450);
  assert.equal(store.check(), 'ok');
  store.close();
});

test('a process killed halfway through a change leaves the last finished state', async (t) => {
  const file = path.join(folder(t), 'costwire.db');
  openStore(file).close();
  const code = `
    const { openStore } = await import(${JSON.stringify(DB)});
    const store = openStore(process.argv[1]);
    store.write(() => store.setSetting('saved', 'yes'));
    store.db.exec('BEGIN IMMEDIATE');
    store.setSetting('half', 'yes');
    process.stdout.write('ready');
    setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, file], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  child.kill('SIGKILL');
  await once(child, 'exit');
  const store = openStore(file);
  assert.equal(store.setting('saved'), 'yes');
  assert.equal(store.setting('half'), null);
  assert.equal(store.check(), 'ok');
  store.close();
});

test('ids are short, readable and never repeat', () => {
  const ids = new Set(Array.from({ length: 5000 }, () => newId('prj')));
  assert.equal(ids.size, 5000);
  for (const id of ids) assert.match(id, /^prj_[0-9a-z]{10}$/);
});

test('data from before quantities keeps every charge, and says of none how much was used', (t) => {
  const file = path.join(folder(t), 'costwire.db');
  const old = openStore(file, { migrations: MIGRATIONS.slice(0, 1) });
  const at = '2026-12-22T00:00:00.000Z';
  old.write(() => {
    const account = old.insert('accounts', { uid: 'a', provider: 'openai', name: 'Work', created_at: at, updated_at: at });
    const source = old.insert('sources', { account_id: account, kind: 'project', ref: 'p', name: 'P', first_seen: at, last_seen: at });
    old.insert('entries', { account_id: account, source_id: source, day: '2026-12-01', item: 'x', unit: 'USD', amount: 5n, class: 'reported', origin: 'api' });
  });
  old.close();
  const store = openStore(file);
  assert.deepEqual({ ...store.get('SELECT day, item, amount, quantity, measure FROM entries') }, { day: '2026-12-01', item: 'x', amount: 5, quantity: null, measure: null });
  assert.throws(() => store.run('UPDATE entries SET quantity = 0'), /CHECK/, 'nothing used is not known, never zero');
  assert.equal(store.check(), 'ok');
  store.close();
  assert.throws(() => openStore(file, { migrations: MIGRATIONS.slice(0, 1) }), (err) => err.code === 'newer');
});

test('data that came from 0.1.0 no longer calls days known that Resend had forgotten', (t) => {
  const file = path.join(folder(t), 'costwire.db');
  const old = openStore(file, { migrations: MIGRATIONS.slice(0, 2) });
  const read = '2026-12-10T09:00:00.000Z';
  const at = '2026-12-10T10:00:00.000Z';
  // Of 30 days up to December 10, the first is November 11.
  const days = ['2026-09-11', '2026-11-04', '2026-11-05', '2026-11-10', '2026-11-11', '2026-12-10'];
  old.write(() => {
    old.insert('imports', { at, kind: 'legacy', sha256: 'x' });
    const add = (name, provider, marks, since) => {
      const account = old.insert('accounts', { uid: name, provider, name, created_at: at, updated_at: at });
      old.run('INSERT INTO account_sync (account_id, last_good_at, history_from) VALUES (?, ?, ?)', account, read, since);
      for (const [day, reason, checked] of marks) old.insert('coverage', { account_id: account, day, state: 'complete', reason, checked_at: checked });
      return account;
    };
    const email = (account, day, origin) => old.insert('entries', { account_id: account, source_id: old.insert('sources', { account_id: account, kind: 'domain', ref: day, name: 'example.com', first_seen: at, last_seen: at }), day, item: 'Emails sent', unit: 'emails', amount: 2n, class: 'reported', origin });
    const imported = days.map((day) => [day, null, read]);
    // A file says something about October 1 on its own, and nothing about the days around it.
    const mail = add('mail', 'resend', [...imported, ['2026-10-01', 'file', read]], '2026-09-11');
    email(mail, '2026-10-01', 'import');
    email(mail, '2026-12-10', 'legacy');
    email(add('longer', 'resend', imported, '2026-09-11'), '2026-11-05', 'legacy');
    // 0.1.0 replaced the last 90 days, from September 11 on. An older email stayed from an earlier read.
    email(add('gap', 'resend', [['2026-09-01', null, read], ...imported], '2026-09-01'), '2026-09-01', 'legacy');
    add('openai', 'openai', imported, '2026-09-11');
    // Read by CostWire itself on December 10, and saved after midnight.
    add('later', 'resend', [['2026-11-11', null, '2026-12-11T00:00:05.000Z'], ['2026-12-10', null, '2026-12-11T00:00:05.000Z']], '2026-11-11');
  });
  const entries = () => store.all('SELECT * FROM entries ORDER BY id').map((e) => ({ ...e }));
  let store = old;
  const before = entries();
  old.close();
  store = openStore(file);
  const known = Object.fromEntries(['mail', 'longer', 'gap', 'openai', 'later'].map((uid) => [uid, [
    store.get('SELECT s.history_from AS day FROM account_sync s JOIN accounts a ON a.id = s.account_id WHERE a.uid = ?', uid).day,
    store.all('SELECT day FROM coverage c JOIN accounts a ON a.id = c.account_id WHERE a.uid = ? ORDER BY day', uid).map((c) => c.day),
  ]]));
  assert.deepEqual(known, {
    mail: ['2026-11-11', ['2026-10-01', '2026-11-11', '2026-12-10']],
    longer: ['2026-11-05', ['2026-11-05', '2026-11-10', '2026-11-11', '2026-12-10']],
    gap: ['2026-09-01', ['2026-09-01', '2026-11-11', '2026-12-10']],
    openai: ['2026-09-11', days],
    later: ['2026-11-11', ['2026-11-11', '2026-12-10']],
  });
  assert.deepEqual(entries(), before, 'no email and no charge is touched');
  assert.equal(store.check(), 'ok');
  store.close();
});
