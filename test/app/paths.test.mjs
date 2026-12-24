import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dataDir, envFiles, isInProgram, isReadOnly, loadEnv, openTo, userDataDir } from '../../src/app/paths.mjs';
import { openNotes, PORT, portOf } from '../../src/server/main.mjs';

function folders(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'costwire-paths-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'app');
  const data = path.join(base, 'data');
  mkdirSync(root);
  mkdirSync(data);
  return { root, data };
}

test('data lives where each system keeps it, or where it is told to', (t) => {
  const { root, data } = folders(t);
  assert.equal(userDataDir({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'win32', 'C:\\Users\\a'), path.join('C:\\Users\\a\\AppData\\Local', 'CostWire'));
  assert.equal(userDataDir({}, 'darwin', '/Users/a'), path.join('/Users/a', 'Library', 'Application Support', 'CostWire'));
  assert.equal(userDataDir({}, 'linux', '/home/a'), path.join('/home/a', '.local', 'share', 'costwire'));
  assert.equal(userDataDir({ XDG_DATA_HOME: '/data/a' }, 'linux', '/home/a'), path.join('/data/a', 'costwire'));

  assert.equal(dataDir({ COSTWIRE_DATA_DIR: data }, root), data);
  assert.equal(dataDir({ WHATSMYCOST_DATA_DIR: data }, root), data, 'its name before CostWire');
  const user = dataDir({}, root);
  assert.equal(user, userDataDir({}), 'an app folder without data is left alone');
  mkdirSync(path.join(root, 'data'));
  assert.equal(dataDir({}, root), user, 'also when its data folder is empty');
  writeFileSync(path.join(root, 'data', 'costs.json'), '{}');
  assert.equal(dataDir({}, root), path.join(root, 'data'), 'a source checkout of 0.1.0 keeps using its own');
});

test('a relative data folder is the same one wherever a command is typed, when CostWire runs from its source', (t) => {
  const { root } = folders(t);
  const env = { COSTWIRE_DATA_DIR: './mine' };
  assert.equal(dataDir(env, root), path.resolve('mine'), 'a package counts from where it is called, and keeps data out of its own folder');
  mkdirSync(path.join(root, 'test'));
  assert.equal(dataDir(env, root), path.join(root, 'mine'), 'as 0.1.0 did');
  assert.equal(dataDir({ COSTWIRE_DATA_DIR: path.join(root, 'elsewhere') }, root), path.join(root, 'elsewhere'));
  writeFileSync(path.join(root, '.env'), 'COSTWIRE_DATA_DIR=mine\n');
  assert.equal(dataDir(loadEnv({}, root), root), path.join(root, 'mine'), 'also when .env says it');
});

test('data inside the folder of the program is known as such', (t) => {
  const { root, data } = folders(t);
  assert.deepEqual([path.join(root, 'data'), path.join(root, 'data', 'more'), data, `${root}-data`, path.dirname(root)].map((folder) => isInProgram(folder, root)), [true, true, false, false, false]);
  if (process.platform === 'win32') assert.equal(isInProgram('Z:\\data', root), false, 'on another drive');
});

test('a folder in which others can change things is known, and said at the start', (t) => {
  const { data } = folders(t);
  const as = (owner, mode) => openTo(data, { uid: 1000, stat: () => ({ uid: owner, mode: 0o40000 | mode }) });
  assert.deepEqual([as(1000, 0o700), as(1000, 0o755), as(1000, 0o711), as(1000, 0o775), as(1000, 0o777), as(0, 0o700)], [null, 'read', 'read', 'write', 'write', 'owner']);
  if (process.platform === 'win32') assert.equal(openTo(data), null, 'Windows does not tell');
  else {
    chmodSync(data, 0o700);
    assert.equal(openTo(data), null);
    chmodSync(data, 0o777);
    assert.equal(openTo(data), 'write');
  }
  const app = { env: {}, dataDir: data, readOnly: false };
  const notes = (how, more) => openNotes({ ...app, ...more }, () => how);
  for (const how of ['owner', 'write']) assert.match(notes(how).join(), /^Other users of this computer can change what is in .*data: your numbers, and the settings/);
  assert.deepEqual([notes('read'), notes(null), notes('owner', { readOnly: true }), notes('owner', { dataDir: null })], [[], [], [], []]);
});

test('a dashboard behind a proxy without an access token is mentioned at every start', () => {
  const notes = (env, readOnly = false) => openNotes({ env, readOnly, dataDir: null });
  assert.match(notes({ DASHBOARD_HOSTS: 'Costs.example.com, b.example.com' }).join(), /^Whoever can open costs\.example\.com or b\.example\.com can see and change everything here, because there is no access token\./);
  assert.match(notes({ DASHBOARD_HOSTS: 'costs.example.com', COSTWIRE_ACCESS_TOKEN: ' ' }, true).join(), /can see everything here/);
  assert.deepEqual([notes({ DASHBOARD_HOSTS: 'costs.example.com', COSTWIRE_ACCESS_TOKEN: 'one-of-my-own-0815' }), notes({ DASHBOARD_HOSTS: ' , ' }), notes({})], [[], [], []]);
});

test('settings come from the environment, then .env of the app, then .env of the data folder', (t) => {
  const { root, data } = folders(t);
  writeFileSync(path.join(root, '.env'), `COSTWIRE_DATA_DIR=${data}\nONE=app\nTWO=app\n`);
  writeFileSync(path.join(data, '.env'), 'ONE=data\nTWO=data\nTHREE="with spaces"\n');
  assert.deepEqual(envFiles({}, root), [path.join(root, '.env'), path.join(data, '.env')], 'the data folder that the first file names');
  assert.deepEqual(loadEnv({ ONE: 'environment' }, root), { COSTWIRE_DATA_DIR: data, ONE: 'environment', TWO: 'app', THREE: 'with spaces' });
});

test('COSTWIRE_ENV_FILE is the only file when it is set', (t) => {
  const { root, data } = folders(t);
  writeFileSync(path.join(root, '.env'), 'ONE=app\n');
  writeFileSync(path.join(data, '.env'), 'ONE=data\n');
  const own = path.join(data, 'mine.env');
  writeFileSync(own, 'TWO=mine\n');
  assert.deepEqual(loadEnv({ COSTWIRE_DATA_DIR: data, COSTWIRE_ENV_FILE: own }, root), { COSTWIRE_DATA_DIR: data, COSTWIRE_ENV_FILE: own, TWO: 'mine' });
  assert.deepEqual(loadEnv({ COSTWIRE_ENV_FILE: 'none' }, root), { COSTWIRE_ENV_FILE: 'none' }, 'a file that does not exist sets nothing');
});

test('a settings file written on Windows is read, whatever its encoding', (t) => {
  const { root } = folders(t);
  const text = 'FIRST_KEY=abc\r\nSECOND_KEY=dé\r\n';
  for (const [name, bytes] of [
    ['UTF-8', Buffer.from(text)],
    ['UTF-8 with a mark (Notepad)', Buffer.from(`\uFEFF${text}`)],
    ['UTF-16 (Windows PowerShell)', Buffer.from(`\uFEFF${text}`, 'utf16le')],
  ]) {
    writeFileSync(path.join(root, '.env'), bytes);
    const env = loadEnv({ COSTWIRE_ENV_FILE: path.join(root, '.env') }, root);
    assert.deepEqual([env.FIRST_KEY, env.SECOND_KEY], ['abc', 'dé'], name);
  }
});

test('the port: --port, then COSTWIRE_PORT, then PORT', () => {
  assert.equal(portOf({}), PORT);
  assert.equal(portOf({ PORT: '5000' }), 5000);
  assert.equal(portOf({ PORT: '5000', COSTWIRE_PORT: '6000' }), 6000);
  assert.equal(portOf({ PORT: '5000', COSTWIRE_PORT: '6000' }, '7000'), 7000);
  assert.equal(portOf({ PORT: '5000', COSTWIRE_PORT: '' }), 5000, 'left empty is not set');
  for (const wrong of ['no', '70000', '-1', '80.5']) assert.throws(() => portOf({ COSTWIRE_PORT: wrong }), /port/i, wrong);
});

test('read-only is on unless someone clearly says no', () => {
  for (const value of ['1', 'true', 'YES', 'on', ' 1 ', 'please']) assert.equal(isReadOnly({ COSTWIRE_READONLY: value }), true, value);
  for (const value of ['', '0', 'false', 'No', 'off', undefined]) assert.equal(isReadOnly({ COSTWIRE_READONLY: value }), false, String(value));
  assert.equal(isReadOnly({ WHATSMYCOST_READONLY: '1' }), true, 'its name from before CostWire');
  assert.equal(isReadOnly({ COSTWIRE_READONLY: '0', WHATSMYCOST_READONLY: '1' }), false);
});
