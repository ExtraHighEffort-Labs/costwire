import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { copyStore, copyStoreNow, newId, openStore, prepareRestore, putBack, StoreError } from '../../src/store/db.mjs';
import { SCHEMA_VERSION } from '../../src/store/schema.mjs';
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
