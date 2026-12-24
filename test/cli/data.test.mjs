// sync, import, backup and restore.

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openStore } from '../../src/store/db.mjs';
import { MIGRATIONS } from '../../src/store/schema.mjs';
import { openSecrets } from '../../src/secrets/index.mjs';
import { costwire, folder, keyring } from '../helpers/cli.mjs';
import { damage } from '../helpers/damage.mjs';
import { daily } from '../helpers/scenes.mjs';
import { reply } from '../helpers/provider.mjs';

const WORK = 'orbit-key-of-work-not-real';
const HOME = 'orbit-key-of-home-not-real';
const env = { ORBIT_KEY__WORK: WORK, ORBIT_KEY__HOME: HOME };
const studio = { identity: { id: 'org_1', label: 'Studio' }, sources: [{ kind: 'project', id: 'p1', name: 'Harbor' }], entries: daily('2026-12-01', '2026-12-09', 'p1', '2') };
const home = { identity: { id: 'org_2', label: 'Home' }, sources: [], entries: daily('2026-12-01', '2026-12-09', null, '0.5') };
const answers = { [WORK]: studio, [HOME]: home };
const read = (dir, sql) => {
  const store = openStore(path.join(dir, 'costwire.db'), { readOnly: true });
  try {
    return store.all(sql).map((r) => ({ ...r }));
  } finally {
    store.close();
  }
};

// ---- sync ------------------------------------------------------------------------------------

test('sync reads every account and says how each went', async (t) => {
  const dir = folder(t);
  const { code, out, err } = await costwire(['sync'], { dir, env, answers });
  assert.deepEqual([code, err], [0, '']);
  assert.deepEqual(out.trim().split('\n').sort(), ['Orbit home   read', 'Orbit work   read']);
  assert.match((await costwire(['report'], { dir, env })).out, /^Harbor +\$18\.00 +\$18\.00$/m);
});

test('one that fails is said, gives an exit code, and does not stop the others', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  const { code, out, err } = await costwire(['sync'], { dir, env, answers: { [WORK]: studio, [HOME]: reply(401, { error: `bad key ${HOME}` }) }, now: '2026-12-10T14:00:00Z' });
  assert.equal(code, 1);
  assert.match(out, /^Orbit work +read$/m);
  assert.match(out, /^Orbit home +failed +\S/m);
  assert.match(err, /^1 account could not be read\. What was read before is still there\.$/m);
  assert.ok(![out, err].some((text) => text.includes(HOME)), 'the key is not in what is printed');
  assert.match((await costwire(['accounts'], { dir, env })).out, /Orbit home +environment +failing/);
});

test('sync takes the names of accounts and providers', async (t) => {
  const dir = folder(t);
  await costwire(['sync', 'orbit work'], { dir, env, answers: { [WORK]: studio } }).then(({ code, out }) => assert.deepEqual([code, out], [0, 'Orbit work   read\n']));
  assert.equal((await costwire(['sync', 'Orbit'], { dir, env, answers })).out.trim().split('\n').length, 2);
  const wrong = await costwire(['sync', 'Vercel'], { dir, env, answers });
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /^No connected account is called “Vercel”\. There is: Orbit \w+, Orbit \w+\.$/m);
});

test('sync with nothing to read, and with the option of 0.1.0', async (t) => {
  const dir = folder(t);
  assert.match((await costwire(['sync'], { dir })).out, /^No accounts yet\./);
  const { code, err } = await costwire(['sync', '--days', '60'], { dir, env, answers });
  assert.equal(code, 0);
  assert.match(err, /--days does nothing any more/);
  assert.match((await costwire(['sync'], { dir, env: { ...env, COSTWIRE_READONLY: '1' }, answers })).err, /read-only/);
});

// ---- import ----------------------------------------------------------------------------------

function oldFolder(t) {
  const root = folder(t, 'old');
  const data = path.join(root, 'data');
  mkdirSync(data);
  writeFileSync(path.join(data, 'costs.json'), JSON.stringify({
    rows: [
      { provider: 'openai', date: '2026-12-01', sourceId: 'proj_1', sourceName: 'Harbor api', item: 'Usage', amount: 1.5, currency: 'USD' },
      { provider: 'openai', date: '2026-12-02', sourceId: 'proj_1', sourceName: 'Harbor api', item: 'Usage', amount: 'a lot', currency: 'USD' },
    ],
    sources: [], usage: [], status: {}, snapshots: {}, syncedAt: { openai: '2026-12-10T08:00:00.000Z' },
  }));
  writeFileSync(path.join(data, 'keys.json'), JSON.stringify({ openai: { key: 'sk-admin-from-the-old-one-0000' } }));
  writeFileSync(path.join(root, 'projects.json'), JSON.stringify({ projects: { Harbor: { openai: ['proj_1'] } } }));
  return { root, data, all: () => Object.fromEntries(['data/costs.json', 'data/keys.json', 'projects.json'].map((f) => [f, readFileSync(path.join(root, f), 'utf8')])) };
}

test('a data folder of 0.1.0 is brought in from somewhere else: charges, projects, and keys into the encrypted store', async (t) => {
  const dir = folder(t);
  const from = oldFolder(t);
  const before = from.all();
  const secrets = keyring(dir);
  const { code, out, err } = await costwire(['import', from.data], { dir, secrets });
  assert.equal(code, 0, err);
  assert.match(out, /^Brought over 1 charge, 1 account and 1 project\. The old files were not changed\.$/m);
  assert.match(out, /^1 key copied to System keyring\. .*keys\.json still holds it in plain text/m);
  assert.match(err, /^1 line could not be read and was left out\. The first: \S/m);
  assert.deepEqual(from.all(), before);
  assert.equal(secrets.kept.size, 1);
  assert.deepEqual(read(dir, 'SELECT store FROM credentials'), [{ store: 'secret-service' }]);
  assert.ok(!existsSync(path.join(dir, 'keys.json')) && !existsSync(path.join(dir, 'credentials.json')), 'no plain text copy is made');
  assert.match((await costwire(['report'], { dir, secrets })).out, /^Harbor +\$1\.50 +\$1\.50$/m);

  const again = await costwire(['import', from.data], { dir, secrets });
  assert.equal(again.code, 1);
  assert.match(again.err, /so that nothing is counted twice/);
  assert.equal(read(dir, 'SELECT * FROM imports').length, 1);
});

test('old data comes before the keys in the environment, also when those have made accounts already', async (t) => {
  const from = oldFolder(t);
  const real = { OPENAI_ADMIN_KEY: 'sk-admin-from-the-environment-1111', ORBIT_KEY: 'good' };
  const inside = (dir) => read(dir, 'SELECT a.name, a.status, c.store FROM accounts a LEFT JOIN credentials c ON c.account_id = a.id AND c.retired_at IS NULL ORDER BY a.name').map((a) => Object.values(a));
  for (const first of [null, ['accounts']]) { // 'accounts' opens the data without reading any provider
    const dir = folder(t, 'env');
    rmSync(path.join(from.data, 'keys.json'), { force: true });
    if (first) assert.equal((await costwire(['sync', 'nobody'], { dir, env: real, answers })).code, 1); // makes the accounts, and reads none
    const { code, out, err } = await costwire(['import', from.data], { dir, env: real, answers });
    assert.equal(code, 0, err);
    assert.match(out, /^Brought over 1 charge, 1 account and 1 project\./m);
    assert.deepEqual(inside(dir), [['OpenAI', 'active', 'env'], ['Orbit', 'active', 'env']], first ? 'after accounts were made' : 'in one go');
    const again = await costwire(['import', from.data], { dir, env: real, answers });
    assert.equal(again.code, 1);
    assert.match(again.err, /This one has OpenAI, Orbit already\. To start again with the old data, choose a new folder with --data/);
  }

  // Naming the folder that is in use is fine: its old data came along when it was opened.
  const own = await costwire(['import', from.data], { dir: from.data });
  assert.equal(own.code, 0);
  assert.match(own.err, /^Brought over from CostWire 0\.1\.0: 1 charge, 1 account\./);
});

test('without an encrypted place, keys of 0.1.0 are written as plain text only when that was agreed to', async (t) => {
  const from = oldFolder(t);
  const nowhere = (dir) => openSecrets({ dataDir: dir, env: {}, platform: 'linux', run: async () => { throw Object.assign(new Error('no such program'), { code: 'ENOENT' }); } });
  const bring = async (args, say) => {
    const dir = folder(t, 'plain');
    const done = await costwire(['import', from.data, ...args], { dir, say, secrets: nowhere(dir) });
    assert.equal(done.code, 0, done.err);
    assert.match(done.out, /^Brought over 1 charge, 1 account and 1 project\./m, 'the charges come either way');
    const file = path.join(dir, 'credentials.json');
    return { ...done, dir, written: existsSync(file) ? readFileSync(file, 'utf8') : null };
  };
  const QUESTION = 'This computer has no encrypted place for keys. Write the key from there to a plain text file? Anyone who can read your files could read it. [y/N] ';

  for (const [args, say, asked] of [[[], null, []], [[], [''], [QUESTION]], [[], ['n'], [QUESTION]]]) {
    const no = await bring(args, say);
    assert.deepEqual([no.asked, no.written], [asked, null]);
    assert.match(no.out, /^1 key was not copied, because this computer has no encrypted place for it\. Connect the accounts again on the Accounts page, or set their keys in the environment\.$/m);
    assert.deepEqual(read(no.dir, 'SELECT status FROM accounts'), [{ status: 'disconnected' }]);
    assert.equal(read(no.dir, 'SELECT * FROM credentials').length, 0);
  }
  for (const [args, say, asked] of [[[], ['y'], [QUESTION]], [['--yes'], null, []]]) {
    const yes = await bring(args, say);
    assert.deepEqual(yes.asked, asked);
    assert.match(yes.written, /sk-admin-from-the-old-one-0000/);
    assert.match(yes.out, /^1 key copied to Plain text file, which is not encrypted\. .*keys\.json still holds it in plain text/m);
    assert.deepEqual(read(yes.dir, 'SELECT status FROM accounts'), [{ status: 'active' }]);
  }

  // Nothing is asked where it would change nothing.
  const dir = folder(t, 'used');
  await costwire(['sync'], { dir, env, answers });
  const late = await costwire(['import', from.data], { dir, say: ['y'], secrets: nowhere(dir) });
  assert.deepEqual([late.code, late.asked], [1, []]);
  assert.match(late.err, /can only be brought into a CostWire without accounts/);
});

test('import refuses what it cannot read', async (t) => {
  const dir = folder(t);
  const other = folder(t, 'other');
  writeFileSync(path.join(other, 'broken.json'), '{');
  writeFileSync(path.join(other, 'x.db'), '');
  const cases = [[path.join(other, 'nope'), /There is nothing at/], [other, /holds no data of CostWire 0\.1\.0/], [path.join(other, 'broken.json'), /not valid JSON/], [path.join(other, 'x.db'), /costwire restore FILE/]];
  for (const [file, text] of cases) {
    const { code, err } = await costwire(['import', file], { dir });
    assert.equal(code, 1);
    assert.match(err, text);
  }
});

test('the bill of any service can be counted from a CSV file, after a look at it', async (t) => {
  const dir = folder(t);
  const file = path.join(dir, 'november.csv');
  // As an office program on an old Windows saves it: one byte for ä and €.
  writeFileSync(file, Buffer.from('Datum;Leistung;Projekt;Betrag\n01.11.2026;Server M\xfcnchen;harbor;4,51 \x80\n15.11.2026;Speicher;harbor;1.200,00 \x80\n;Summe;;1.204,51 \x80\n', 'latin1'));
  const count = () => (existsSync(path.join(dir, 'costwire.db')) ? read(dir, 'SELECT * FROM import_lines').length : 0);

  const unnamed = await costwire(['import', file], { dir });
  assert.equal(unnamed.code, 1);
  assert.match(unnamed.err, /Say which service this file is from, like --as "Hetzner"/);

  const look = await costwire(['import', file, '--as', 'Hetzner', '--check'], { dir });
  assert.equal(look.code, 0);
  assert.match(look.out, /Columns: date “Datum”, amount “Betrag”, what for “Leistung”, split by “Projekt”/);
  assert.match(look.out, /2026-11-01\s+Server München\s+harbor\s+€4\.51/);
  assert.match(look.out, /Hetzner, 2026-11-01 to 2026-11-15: €1,204\.51 in 2 charges\. Compare that with your invoice\./);
  assert.match(look.err, /1 line could not be read and will not count:\n {2}line 4: No date\. It may be a total\./);
  assert.match(look.out, /Nothing was saved, because of --check\./);

  assert.match((await costwire(['import', file, '--as', 'Hetzner'], { dir })).err, /Add --yes to do it/);
  assert.equal((await costwire(['import', file, '--as', 'Hetzner'], { dir, say: ['n'] })).code, 1);
  assert.equal(count(), 0);
  const done = await costwire(['import', file, '--as', 'Hetzner'], { dir, say: ['y'] });
  assert.equal(done.code, 0);
  assert.match(done.out, /Done\. 2 charges from 2026-11-01 to 2026-11-15 count now\./);
  assert.equal(count(), 2);
  assert.match((await costwire(['import', file, '--as', 'Hetzner', '--yes'], { dir })).err, /This file is counted already/);
  assert.match((await costwire(['accounts'], { dir })).out, /Hetzner\s+—\s+from files/);
  assert.match((await costwire(['report', 'providers', '--month', '2026-11'], { dir })).out, /Hetzner\s+.*€1,204\.51/);
});

test('import says which option settles what a file leaves open', async (t) => {
  const dir = folder(t);
  const file = path.join(dir, 'open.csv');
  writeFileSync(file, 'Date,Item,Amount\n03/04/2026,Server,"1,234"\n');
  const { err } = await costwire(['import', file, '--as', 'Hetzner'], { dir });
  assert.match(err, /Add --day-first when .* or --month-first/);
  assert.match(err, /--decimal point .* or --decimal comma/);
  assert.match(err, /--currency EUR/);
  const settled = await costwire(['import', file, '--as', 'Hetzner', '--day-first', '--decimal', 'comma', '--currency', 'eur', '--check'], { dir });
  assert.match(settled.out, /2026-04-03\s+Server\s+€1\.23/);
  assert.match((await costwire(['import', file, '--as', 'X', '--day-first', '--month-first'], { dir })).err, /Choose one of/);
  assert.match((await costwire(['import', file, '--as', 'X', '--decimal', 'x'], { dir })).err, /point or comma/);
});

test('money paid in is named and left out, and only columns that are there are shown', async (t) => {
  const dir = folder(t);
  const file = path.join(dir, 'mixed.csv');
  writeFileSync(file, 'Date,Type,Details,Amount\n2026-12-01,Usage,Function calls,$4.20\n2026-12-02,Top-up,Added funds,$50.00\n2026-12-05,Payment,Payment received,-$50.00\n');
  const { out } = await costwire(['import', file, '--as', 'Tidepool', '--check'], { dir });
  assert.match(out, /^Columns: date “Date”, amount “Amount”, what for “Details”$/m);
  assert.match(out, /^Date\s+What for\s+Amount$/m);
  assert.match(out, /^1 line about credit that was bought will not count, because what it was used for is in the file too\.$/m);
  assert.match(out, /^1 line about payments will not count\. The charges they paid for do\.$/m);
  assert.match(out, /: \$4\.20 in 1 charge\./);
});

test('a project map is shown first and only imported after a yes', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  const file = path.join(dir, 'map.json');
  writeFileSync(file, `\uFEFF${JSON.stringify({ projects: { 'Harbor app': { orbit: ['p1'] }, Later: { orbit: ['p9'] } } })}`);
  const projects = () => read(dir, "SELECT name FROM projects WHERE merged_into IS NULL ORDER BY name").map((p) => p.name);
  const before = projects();
  const plan = await costwire(['import', file], { dir, env });
  assert.equal(plan.code, 1);
  assert.match(plan.out, /^New projects: Harbor app, Later$/m);
  assert.match(plan.out, /^1 source will move to them\.$/m);
  assert.match(plan.err, /Add --yes to do it/);
  assert.equal((await costwire(['import', file], { dir, env, say: ['no'] })).code, 1);
  assert.deepEqual(projects(), before);
  assert.equal((await costwire(['import', file], { dir, env, say: ['y'] })).code, 0);
  assert.deepEqual(projects(), [...before, 'Harbor app', 'Later'].sort());
});

// ---- backup and restore ----------------------------------------------------------------------

test('a backup can be made, listed and gone back to, and that can be undone', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  const made = await costwire(['backup'], { dir, env });
  assert.match(made.out, /^Saved .*costwire-2026-12-10-12-00-00-manual\.db \(\d+ KB\)\. Your keys are not in it\.$/m);
  await costwire(['sync'], { dir, env, answers: { ...answers, [WORK]: { ...studio, entries: daily('2026-12-01', '2026-12-10', 'p1', '3') } }, now: '2026-12-10T13:00:00Z' });
  const total = async () => /^All projects .* (\S+)$/m.exec((await costwire(['report'], { dir, env, now: '2026-12-10T13:00:00Z' })).out)[1];
  assert.equal(await total(), '$34.50');

  const list = await costwire(['restore'], { dir, env });
  assert.match(list.out, /costwire-2026-12-10-12-00-00-manual\.db +2026-12-10 12:00 +Made by you/);
  const unasked = await costwire(['restore', 'latest'], { dir, env });
  assert.deepEqual([unasked.code, await total()], [1, '$34.50']);
  assert.match(unasked.out, /holds 2 accounts and 18 charges, 2026-12-01 to 2026-12-09/);
  const no = await costwire(['restore', 'latest'], { dir, env, say: [''] });
  assert.deepEqual([no.code, no.asked.length, await total()], [1, 1, '$34.50']);

  const yes = await costwire(['restore', 'latest'], { dir, env, say: ['yes'], now: '2026-12-10T13:30:00Z' });
  assert.equal(yes.code, 0, yes.err);
  assert.equal(await total(), '$22.50');
  const [, undo] = /What was there before is in (.*)$/m.exec(yes.out);
  assert.equal((await costwire(['restore', undo, '--yes'], { dir, env, now: '2026-12-10T13:40:00Z' })).code, 0);
  assert.equal(await total(), '$34.50');
});

test('restore works when the data cannot be opened any more', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  const file = path.join(dir, 'costwire.db');
  writeFileSync(file, 'this is no database');
  const broken = await costwire(['report'], { dir, env });
  assert.equal(broken.code, 1);
  assert.match(broken.err, /damaged .*costwire restore/);
  assert.match((await costwire(['restore'], { dir, env })).out, /manual\.db/);
  const done = await costwire(['restore', 'latest', '--yes'], { dir, env });
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /could not be opened were moved to .*costwire-damaged-/);
  assert.ok(readdirSync(dir).some((f) => f.startsWith('costwire-damaged-')));
  assert.match((await costwire(['report'], { dir, env })).out, /^All projects .*\$22\.50$/m);

  // Written by a newer version: going back to the copy from before the update.
  const store = openStore(file, { migrations: [...MIGRATIONS, { name: 'next', sql: 'CREATE TABLE later (x TEXT) STRICT;' }] });
  store.close();
  assert.match((await costwire(['report'], { dir, env })).err, /newer version of CostWire/);
  assert.equal((await costwire(['restore', 'latest', '--yes'], { dir, env })).code, 0);
  assert.match((await costwire(['report'], { dir, env })).out, /^All projects .*\$22\.50$/m);
});

test('restore works when the data still opens but a part of it is damaged, and keeps it', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  damage(dir, 'entries', 'entries_by_day');
  const broken = await costwire(['report'], { dir, env });
  assert.deepEqual([broken.code, broken.err], [1, 'The data file is damaged. Restore a backup with "costwire restore latest", or in the dashboard under Settings, Data and keys.\n']);
  // A copy of damaged data is no backup. It would push out one that is good some day.
  const copy = await costwire(['backup'], { dir, env, now: '2026-12-10T13:00:00Z' });
  assert.deepEqual([copy.code, copy.err], [1, broken.err]);
  assert.equal(readdirSync(path.join(dir, 'backups')).length, 1);
  const done = await costwire(['restore', 'latest', '--yes'], { dir, env });
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /^Restored\. What was there before was damaged\. It is kept, as it was, in .*costwire-damaged-2026-12-10-12-00-00\.db$/m);
  assert.ok(existsSync(path.join(dir, 'costwire-damaged-2026-12-10-12-00-00.db')));
  assert.match((await costwire(['report'], { dir, env })).out, /^All projects .*\$22\.50$/m);
  assert.equal((await costwire(['doctor'], { dir, env, answers })).code, 0);
});

test('where the data file is gone or empty, every command says that there are backups', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  const file = path.join(dir, 'costwire.db');
  for (const end of ['', '-wal', '-shm']) rmSync(`${file}${end}`, { force: true });
  assert.equal((await costwire(['report'], { dir, env })).out, `There is no data in ${dir}, but there are backups. Go back to the latest with "costwire restore latest".\n`);
  assert.ok(!existsSync(file), 'and nothing new is begun there');
  writeFileSync(file, '');
  utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  const empty = await costwire(['report'], { dir, env });
  assert.equal(empty.code, 1);
  assert.match(empty.err, /costwire\.db is empty, although there are backups of it\. Restore a backup with "costwire restore latest", or delete this file to start from nothing\.$/m);
  assert.equal((await costwire(['restore', 'latest', '--yes'], { dir, env })).code, 0);
  assert.match((await costwire(['report'], { dir, env })).out, /^All projects .*\$22\.50$/m);
});

test('the latest backup is not one from a time that is still to come', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  const [name] = readdirSync(path.join(dir, 'backups'));
  const ahead = 'costwire-2098-01-01-00-00-00-weekly.db'; // the clock was wrong for a day
  copyFileSync(path.join(dir, 'backups', name), path.join(dir, 'backups', ahead));
  assert.match((await costwire(['restore', 'latest'], { dir, env, say: ['no'] })).out, new RegExp(`^${name} holds 2 accounts`, 'm'));
  rmSync(path.join(dir, 'backups', name));
  assert.match((await costwire(['restore', 'latest'], { dir, env, say: ['no'] })).out, new RegExp(`^${ahead} holds 2 accounts`, 'm'), 'unless there is no other');
});

test('sync says that the clock of this computer is wrong', async (t) => {
  const dir = folder(t);
  const say = { [WORK]: reply(200, studio, { headers: { date: 'Thu, 10 Dec 2026 12:00:00 GMT' } }) };
  const { err } = await costwire(['sync'], { dir, env: { ORBIT_KEY__WORK: WORK }, answers: say, now: '2026-12-10T15:00:00Z' });
  assert.match(err, /^The clock of this computer is 3 hours ahead, compared with that of the last provider\. Set it right\./m);
});

test('on a computer without any data a backup is simply put in place', async (t) => {
  const old = folder(t);
  await costwire(['sync'], { dir: old, env, answers });
  await costwire(['backup'], { dir: old, env });
  const [name] = readdirSync(path.join(old, 'backups'));
  const file = path.join(old, 'backups', name);

  // Nothing there, not even the folder. There is nothing to lose, so nothing is asked.
  const dir = path.join(folder(t, 'new'), 'CostWire');
  assert.match((await costwire(['restore'], { dir })).out, /^There is no data yet\./);
  for (const [wanted, why] of [['latest', /A backup was not found/], [name, /This backup was not found/], [path.join(old, 'nope.db'), /This backup was not found/]]) {
    const { code, err } = await costwire(['restore', wanted], { dir });
    assert.equal(code, 1, wanted);
    assert.match(err, why);
  }
  assert.match((await costwire(['restore', file], { dir, env: { COSTWIRE_READONLY: '1' } })).err, /read-only/);
  assert.ok(!existsSync(dir), 'none of this made anything');

  const done = await costwire(['restore', file], { dir, say: [] });
  assert.deepEqual([done.code, done.asked, done.err], [0, [], '']);
  assert.match(done.out, /holds 2 accounts and 18 charges, 2026-12-01 to 2026-12-09\.\nRestored\.\nKeys are not in a backup\. An account whose key is not on this computer asks for it on its page in the dashboard\.\n$/);
  assert.match((await costwire(['report'], { dir })).out, /^All projects .*\$22\.50$/m);
  assert.deepEqual(readdirSync(dir).filter((f) => !/^costwire\.db/.test(f)), []);
  // From now on there is something to lose.
  assert.match((await costwire(['restore', file], { dir })).err, /Add --yes/);

  // Only the folder with the backups was copied over.
  const third = folder(t, 'third');
  mkdirSync(path.join(third, 'backups'));
  writeFileSync(path.join(third, 'backups', name), readFileSync(file));
  assert.match((await costwire(['restore'], { dir: third })).out, /manual\.db/);
  assert.equal((await costwire(['restore', 'latest'], { dir: third })).code, 0);
  assert.match((await costwire(['report'], { dir: third })).out, /^All projects .*\$22\.50$/m);
});

test('a read-only CostWire keeps no backups, and one can still be saved somewhere else', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  const from = path.join(dir, 'backups');
  const files = () => (existsSync(from) ? readdirSync(from).sort() : []);
  // As many as are kept. One more would push the oldest one out.
  for (let i = 0; i < 20; i++) assert.equal((await costwire(['backup'], { dir, env, now: `2026-12-10T12:00:${String(i + 10)}Z` })).code, 0);
  const before = files();
  const locked = { ...env, COSTWIRE_READONLY: '1' };
  const { code, out, err } = await costwire(['backup'], { dir, env: locked, now: '2026-12-10T13:00:00Z' });
  assert.deepEqual([code, out, err], [1, '', 'This CostWire is read-only, so it keeps no backups. Name a file to save one there.\n']);
  assert.deepEqual(files(), before);
  assert.match((await costwire(['backup', '--list'], { dir, env: locked })).out, /-manual\.db/);
  const own = path.join(folder(t, 'own'), 'mine.db');
  assert.equal((await costwire(['backup', own], { dir, env: locked })).code, 0);
  assert.deepEqual([existsSync(own), files()], [true, before]);
});

test('a read-only CostWire is not restored', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  await costwire(['backup'], { dir, env });
  const locked = { ...env, COSTWIRE_READONLY: '1' };
  assert.match((await costwire(['restore'], { dir, env: locked })).out, /manual\.db/, 'looking is allowed');
  const { code, err } = await costwire(['restore', 'latest', '--yes'], { dir, env: locked });
  assert.deepEqual([code, err], [1, 'This CostWire is read-only.\n']);
  assert.equal(readdirSync(path.join(dir, 'backups')).length, 1);
});

test('restore takes only backups', async (t) => {
  const dir = folder(t);
  await costwire(['sync'], { dir, env, answers });
  const other = path.join(folder(t, 'other'), 'note.txt');
  writeFileSync(other, 'hello');
  for (const [name, text] of [[other, /is not a CostWire backup/], ['costwire-2020-01-01-00-00-00-manual.db', /This backup was not found/], ['../costwire.db', /was not found/], ['latest', /A backup was not found/]]) {
    const { code, err } = await costwire(['restore', name, '--yes'], { dir, env });
    assert.equal(code, 1, name);
    assert.match(err, text);
  }
});
