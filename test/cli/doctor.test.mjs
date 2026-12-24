import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { examine, show } from '../../src/cli/doctor.mjs';
import { VERSION } from '../../src/app/version.mjs';
import { connect, disconnect } from '../../src/app/accounts.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { costwire, folder, keyring } from '../helpers/cli.mjs';
import { damage } from '../helpers/damage.mjs';
import { daily } from '../helpers/scenes.mjs';
import { reply } from '../helpers/provider.mjs';

const KEY = 'orbit-key-of-work-not-real';
const env = { ORBIT_KEY__SECRETCLIENT: KEY };
const answers = { [KEY]: { identity: { id: 'org_1', label: 'jane@client.example' }, sources: [{ kind: 'project', id: 'p1', name: 'Harbor' }], entries: daily('2026-12-01', '2026-12-09', 'p1', '123.45') } };
const of = (lines) => Object.fromEntries(lines.map((l) => [l.name, l]));

test('says what is in order, with nothing in it that is private', async (t) => {
  const dir = folder(t, 'doctor');
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  // SQLite puts two files of its own next to a database that is open, even only to read it.
  const left = () => readdirSync(dir).filter((name) => !/-(shm|wal)$/.test(name));
  const before = left();
  const bytes = readFileSync(path.join(dir, 'costwire.db'));
  const { code, out } = await costwire(['doctor'], { dir, env, system: { platform: 'linux', home: dir } });
  assert.equal(code, 0, out);
  assert.match(out, new RegExp(`^ok +CostWire +${VERSION.replaceAll('.', '\\.')} on Node`, 'm'));
  assert.match(out, /9 charges\s+from\s+2026-12-01\s+to\s+2026-12-09/);
  assert.match(out, /^ok +Accounts +1 connected: Orbit$/m);
  assert.match(out, /^ok +Reading keys +every account has its key$/m);
  assert.match(out, /^ok +Backups +1, the latest from 2026-12-10 12:00 UTC$/m);
  for (const secret of [KEY, 'secretclient', 'jane', 'org_1', 'Harbor', '123', '1,111']) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), secret);
  assert.deepEqual(left(), before, 'looking changes nothing');
  assert.ok(bytes.equals(readFileSync(path.join(dir, 'costwire.db'))), 'not one byte of the data');
});

test('the name of the user is not in it, because the home folder is written as ~', async (t) => {
  const home = folder(t, 'home');
  const dir = path.join(home, 'costs');
  await costwire(['sync'], { dir, env, answers });
  const lines = of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: dir, ...env }, home }));
  assert.ok(lines.Data.text.startsWith(`~${path.sep}costs`), lines.Data.text);
  assert.ok(!JSON.stringify(lines).includes(JSON.stringify(home).slice(1, -1)));
});

test('nor is it when the path was typed in another way, or the name is in it somewhere else', async (t) => {
  const home = path.join(folder(t, 'users'), 'Jane.Doe');
  const dir = path.join(home, 'costs');
  await costwire(['sync'], { dir, env, answers });
  const look = async (typed, more) => of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: typed, ...env }, home, ...more }));
  const names = [dir];
  if (process.platform === 'win32') names.push(dir.toUpperCase(), dir.toLowerCase(), dir[0].toLowerCase() + dir.slice(1));
  for (const typed of names) assert.match((await look(typed)).Data.text, /^~[\\/]costs[\\/]costwire\.db,/i, typed);
  assert.match((await look(home)).Data.text, /It will be in ~$/);
  // On a Mac the system does not correct the letters, so the comparison has to forgive them.
  const nobody = path.join(path.parse(home).root, 'Nobody', 'Is.Here');
  for (const [platform, text] of [['darwin', `~${path.sep}costs`], ['linux', path.join(nobody.toLowerCase(), 'costs')]]) {
    const { Data: line } = of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: path.join(nobody.toLowerCase(), 'costs') }, system: { platform, home: nobody } }));
    assert.ok(line.text.endsWith(text), `${platform}: ${line.text}`);
  }
  // A disk somebody plugged in is under their name on Linux: /media/jane.doe/…
  const elsewhere = path.join(path.dirname(home), 'media', 'Jane.Doe', 'costs');
  for (const [platform, stand] of [['linux', '$USER'], ['win32', '%USERNAME%']]) {
    const { text } = (await look(elsewhere, { system: { platform, home: path.join(path.parse(home).root, 'home', 'Jane.Doe') }, home: path.join(path.parse(home).root, 'home', 'Jane.Doe') })).Data;
    assert.ok(text.endsWith(`${path.sep}media${path.sep}${stand}${path.sep}costs`), text);
    assert.doesNotMatch(text, /jane/i);
  }
});

test('says when others can get at the data, with a command that works as it is', async (t) => {
  const home = folder(t, 'home');
  const dir = path.join(home, 'Library', 'Application Support', 'Cost`s $5');
  await costwire(['sync'], { dir, env, answers });
  const look = (how, columns = 80) => {
    const said = { out: '' };
    const io = { columns, paint: (style, text) => text, print: (text) => { said.out += `${text}\n`; } };
    return examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: dir, ...env }, home, system: { platform: 'darwin', home }, access: (file) => how[file.endsWith('.db') ? 1 : 0] })
      .then((lines) => ({ line: of(lines).Permissions, print: () => { show(io, lines); return said.out; } }));
  };
  const read = await look(['read', null]);
  assert.deepEqual([read.line.state, read.line.text], ['problem', `Other users of this computer can read ~${path.sep}${path.relative(home, dir)}. This closes it:`]);
  const command = `chmod -R go= "$HOME${path.sep}Library${path.sep}Application Support${path.sep}Cost\\\`s \\$5"`;
  assert.equal(read.line.command, command);
  assert.ok(read.print().split('\n').some((line) => line.trim() === command), 'on a line of its own, in a narrow window too');
  assert.match((await look(['write', 'read'])).line.text, /can read and change ~.* and ~.*costwire\.db\./);
  assert.match((await look(['owner', 'read'])).line.text, /belong to another user of this computer/);
  assert.equal((await look([null, null])).line, undefined);
});

test('on Windows, data outside the user folder is a note', { skip: process.platform !== 'win32' && 'only on Windows' }, async (t) => {
  const dir = folder(t, 'doctor');
  await costwire(['sync'], { dir, env, answers });
  const look = async (home) => of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: dir, ...env }, home })).Permissions;
  assert.equal((await look(path.dirname(dir))), undefined);
  const line = await look(folder(t, 'somebody'));
  assert.equal(line.state, 'note');
  assert.match(line.text, /outside your user folder/);
});

test('a dashboard that others can open without a token is a note, without its name', async (t) => {
  const dir = folder(t, 'doctor');
  const look = async (more) => of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: dir, DASHBOARD_HOSTS: 'costs.jane.example', ...more }, home: dir })).Access;
  assert.equal((await look()).state, 'note');
  assert.doesNotMatch((await look()).text, /jane/);
  assert.equal(await look({ COSTWIRE_ACCESS_TOKEN: 'one-of-my-own-0815' }), undefined);
});

test('data inside the folder of the program is a note, with the place to move it to', async (t) => {
  const root = folder(t, 'program');
  const dir = path.join(root, 'data');
  await costwire(['sync'], { dir, env, answers });
  const look = async (where) => of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: dir, LOCALAPPDATA: 'C:\\Local', XDG_DATA_HOME: '/share', ...env }, home: root, root: where }));
  const { 'Data folder': line } = await look(root);
  assert.equal(line.state, 'note');
  assert.match(line.text, /^inside the folder of the program, where 0\.1\.0 kept it\. Before you delete or replace that folder, stop CostWire and move everything in ~.data to .*costwire\.$/i);
  assert.equal((await look(folder(t, 'elsewhere')))['Data folder'], undefined);
});

test('says what is wrong, and gives an exit code', async (t) => {
  const dir = folder(t, 'doctor');
  await costwire(['sync'], { dir, env, answers });
  await costwire(['sync'], { dir, env, answers: { [KEY]: reply(403, { error: 'no' }) }, now: '2026-12-10T14:00:00Z' });
  const { code, out } = await costwire(['doctor', '--json'], { dir, system: { platform: 'linux', home: dir } }); // and the variable is gone
  assert.equal(code, 1);
  const lines = of(JSON.parse(out));
  assert.deepEqual([lines['Reading keys'].state, lines.Failing.state], ['problem', 'problem']);
  assert.match(lines['Reading keys'].text, /^The key of Orbit cannot be read\./);
  assert.match(lines.Failing.text, /^Orbit: permission\./);
  assert.equal(lines.Backups.state, 'note');
});

test('a key that could not be deleted is mentioned, and a keyring that does not open says why', async (t) => {
  const dir = folder(t, 'doctor');
  const secrets = keyring(dir);
  const app = testApp({ dataDir: dir, secrets });
  app.answers.a = dollars('50');
  app.answers.b = dollars('20');
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'a' } });
  await connect(app, { provider: 'wallet', values: { key: 'b' }, answer: 'different' });
  secrets.tools.locked = true;
  await disconnect(app, account);
  await app.close();
  const lines = of(await examine({ env: { COSTWIRE_ENV_FILE: 'none', COSTWIRE_DATA_DIR: dir }, home: dir, system: { platform: 'linux', home: dir }, secrets }));
  assert.deepEqual([lines['Keys left over'].state, lines['Keys left over'].text], ['note', '1 key that no account needs is still kept. The dashboard says more on its first page.']);
  assert.deepEqual([lines['Reading keys'].state, lines['Reading keys'].text], ['problem', 'The key of Wallet cannot be read. The keyring did not open. It may be locked.']);
});

test('damage in the middle of the data is found, and everything else is still said', async (t) => {
  const dir = folder(t, 'doctor');
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  damage(dir, 'entries', 'entries_by_day', 'entries_by_account', 'entries_by_source');
  const { code, out } = await costwire(['doctor', '--json'], { dir, env, system: { platform: 'linux', home: dir } });
  assert.equal(code, 1);
  const lines = of(JSON.parse(out));
  assert.deepEqual([lines.Data.state, lines['Data check'].state, lines.Accounts.state, lines.Backups.state], ['problem', 'problem', 'ok', 'ok']);
  assert.match(lines.Data.text, /\. The charges cannot be read\.$/);
  assert.match(lines['Data check'].text, /^the file is damaged\. Go back to a backup with "costwire restore latest"\. SQLite says: /);

  // Even where the accounts themselves cannot be read any more.
  damage(dir, 'accounts');
  const more = of(JSON.parse((await costwire(['doctor', '--json'], { dir, env, system: { platform: 'linux', home: dir } })).out));
  assert.equal(more['The rest'].state, 'problem');
  assert.equal(more['Data check'].state, 'problem');
});

test('data that cannot be opened is a problem, and data that is not there is none', async (t) => {
  const dir = folder(t, 'doctor');
  writeFileSync(path.join(dir, 'costwire.db'), 'this is no database');
  const broken = await costwire(['doctor'], { dir });
  assert.equal(broken.code, 1);
  assert.match(broken.out.replace(/\r?\n +/g, ' '), /^problem +Data +.*the file is damaged/m);
  const none = path.join(dir, 'other');
  assert.equal((await costwire(['doctor'], { dir: none })).code, 0);
  assert.equal(existsSync(none), false);
});
