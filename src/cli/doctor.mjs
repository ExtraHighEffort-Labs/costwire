// costwire doctor: is everything in order, and if not, what to do. What it prints can be pasted
// into a bug report as it is: no account names, no amounts, no keys, no name of the user.

import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listBackups } from '../app/backups.mjs';
import { openApp } from '../app/context.mjs';
import { fileProblem } from '../app/errors.mjs';
import { toJson } from '../app/json.mjs';
import { currentKey } from '../app/keys.mjs';
import { dataDir, envFiles, isInProgram, openNames, openTo, ROOT, userDataDir } from '../app/paths.mjs';
import { readSettings } from '../app/settings.mjs';
import { sizeOf } from '../app/state.mjs';
import { VERSION } from '../app/version.mjs';
import { PROVIDERS, providerName } from '../providers/index.mjs';
import { openSecrets } from '../secrets/index.mjs';
import { findRunning } from '../server/running.mjs';
import { isDamage, storeProblem } from '../store/db.mjs';
import { SCHEMA_VERSION } from '../store/schema.mjs';
import { openAutostart } from './autostart.mjs';
import { bytes, plain, stamp, wrap } from './text.mjs';

const AND = new Intl.ListFormat('en', { type: 'conjunction' });
const count = (n, one, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const tally = (list) => AND.format([...Map.groupBy(list, (x) => x)].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([name, all]) => (all.length > 1 ? `${name} (${all.length})` : name)));

/** A path as the system itself writes it: without links, short names or letters of the wrong case. Also of what is not there yet. */
function real(file) {
  try {
    return realpathSync.native(file);
  } catch {
    const above = path.dirname(file);
    return above === file ? file : path.join(real(above), path.basename(file));
  }
}

/**
 * How to write a path without the name of the user. The home folder becomes ~, and where the name
 * is in another path, the system's own variable stands in for it.
 *
 * @returns {(file: string) => string[]}  the parts of the path
 */
function namelessPaths({ home, env, platform }) {
  // These systems do not tell upper from lower case, and people type paths as they like.
  const same = ['win32', 'darwin'].includes(platform) ? (text) => text.toLowerCase() : (text) => text;
  const names = new Set([path.basename(home), env.USERNAME, env.USER].filter(Boolean).map(same));
  const split = (text) => text.split(path.sep).map((part) => (names.has(same(part)) ? (platform === 'win32' ? '%USERNAME%' : '$USER') : part));
  return (file) => {
    const full = path.resolve(file);
    for (const [at, from] of [[full, path.resolve(home)], [real(full), real(path.resolve(home))]]) {
      if (same(at) === same(from)) return ['~'];
      if (same(at).startsWith(same(from + path.sep))) return ['~', ...split(at.slice(from.length + 1))];
    }
    return split(full);
  };
}

/** @returns {Promise<Array<{ state: 'ok'|'note'|'problem', name: string, text: string, command?: string }>>} command: what to type about it */
export async function examine({ env, system = {}, home = system.home ?? os.homedir(), root = ROOT, secrets = openSecrets({ dataDir: dataDir(env), env }), access = openTo }) {
  const lines = [];
  const say = (state, name, text, command) => lines.push({ state, name, text, ...(command ? { command } : {}) });
  const parts = namelessPaths({ home, env, platform: system.platform ?? process.platform });
  const short = (file) => parts(file).join(path.sep);
  // For a shell, between quotes: there ~ is only a letter, and four others are not.
  const typed = (file) => `"${parts(file).map((part, i) => (i === 0 && part === '~' ? '$HOME' : part === '$USER' ? part : part.replace(/["$`\\]/g, '\\$&'))).join(path.sep)}"`;
  const dir = dataDir(env);
  const file = path.join(dir, 'costwire.db');

  say('ok', 'CostWire', `${VERSION} on Node ${process.versions.node}, ${process.platform} ${os.release()} (${process.arch})`);
  const settings = envFiles(env).filter((f) => existsSync(f));
  say('ok', 'Settings files', settings.length ? settings.map(short).join(', ') : 'none');

  const running = await findRunning(dir);
  say('ok', 'Dashboard', running ? `running at ${running.url} since ${stamp(running.startedAt)} UTC${running.version === VERSION ? '' : `, still version ${running.version}: stop and start it to use ${VERSION}`}` : 'not running');
  // The name itself stays out of this: it says whose dashboard it is.
  if (openNames(env).length) say('note', 'Access', 'DASHBOARD_HOSTS is set and COSTWIRE_ACCESS_TOKEN is not. Whoever reaches that address can see and change everything, unless your proxy asks people to sign in.');
  const auto = openAutostart({ env, ...system });
  if (auto?.isOn()) {
    const stale = await auto.stale();
    say(stale ? 'problem' : 'ok', 'Starts by itself', stale ? 'yes, but the program it points at is gone. Run "costwire autostart on" again.' : 'yes, when you sign in');
  }

  const { stores, default: best } = await secrets.describe();
  say(best ? 'ok' : 'note', 'Keys are kept in', best ? `${stores.find((s) => s.id === best).name} (encrypted)` : 'a plain text file: this computer has no encrypted store CostWire can use. Keys in the environment are the alternative.');

  if (!existsSync(file)) {
    say('ok', 'Data', `none yet. It will be in ${short(dir)}`);
    return lines;
  }
  let app;
  try {
    app = openApp({ dataDir: dir, env, readOnly: true, secrets });
  } catch (err) {
    const text = storeProblem(err) ?? fileProblem(err, 'The file') ?? err.message;
    say(err.code === 'upgrade' ? 'note' : 'problem', 'Data', `${short(file)}: ${text.replaceAll(file, 'the file')}`);
    return lines;
  }
  try {
    const { store } = app;
    const n = (sql) => store.get(sql).n;
    const problems = store.check();
    const size = `${short(file)}, ${bytes(sizeOf(file))}, format ${SCHEMA_VERSION}`;
    try {
      const { first, last } = store.get('SELECT MIN(day) AS first, MAX(day) AS last FROM entries');
      say('ok', 'Data', `${size}, ${count(n('SELECT COUNT(*) AS n FROM entries'), 'charge')}${first ? ` from ${first} to ${last}` : ''}`);
    } catch (err) {
      if (!isDamage(err)) throw err;
      say('problem', 'Data', `${size}. The charges cannot be read.`);
    }
    if (isInProgram(dir, root)) say('note', 'Data folder', `inside the folder of the program, where 0.1.0 kept it. Before you delete or replace that folder, stop CostWire and move everything in ${short(dir)} to ${short(userDataDir(env))}.`);
    say(problems === 'ok' ? 'ok' : 'problem', 'Data check', problems === 'ok' ? 'SQLite found nothing wrong' : `the file is damaged. Go back to a backup with "costwire restore latest". SQLite says: ${problems.slice(0, 3).join('; ').slice(0, 300)}`);
    const open = new Map([dir, file].map((f) => [f, access(f)]).filter(([, how]) => how));
    const how = [...open.values()];
    if (how.includes('owner')) say('problem', 'Permissions', `${[...open.keys()].map(short).join(' and ')} ${open.size === 1 ? 'belongs' : 'belong'} to another user of this computer, who can change what CostWire shows and the settings it reads. Move the data to a folder of your own.`);
    else if (open.size) say('problem', 'Permissions', `Other users of this computer can ${how.includes('write') ? 'read and change' : 'read'} ${[...open.keys()].map(short).join(' and ')}. This closes it:`, `chmod -R go= ${typed(dir)}`);
    else if (process.platform === 'win32' && parts(dir)[0] !== '~') say('note', 'Permissions', 'The data is outside your user folder. Windows usually lets every account on the computer read and change what is there.');
    const backups = listBackups(app);
    say(backups.length ? 'ok' : 'note', 'Backups', backups.length ? `${backups.length}, the latest from ${stamp(backups[0].at)} UTC` : 'none yet. "costwire backup" makes one.');

    const accounts = store.all("SELECT a.id, a.provider, s.last_good_at, s.last_attempt_at, s.error_kind, s.error FROM accounts a JOIN account_sync s ON s.account_id = a.id WHERE a.status = 'active' ORDER BY a.id");
    say('ok', 'Accounts', accounts.length ? `${accounts.length} connected: ${tally(accounts.map((a) => providerName(a.provider)))}` : 'none connected');
    const keys = new Map(accounts.map((a) => [a.id, currentKey(store, a.id)]));
    const plain = accounts.filter((a) => keys.get(a.id)?.store === 'file');
    if (plain.length) say(best ? 'problem' : 'note', 'Plain text keys', `${count(plain.length, 'key is', 'keys are')} not encrypted.${best ? ' The dashboard can encrypt them: see the message on its first page.' : ''}`);
    const { found, failed } = await app.secrets.getMany(accounts.filter((a) => keys.get(a.id) && PROVIDERS.has(a.provider)).map((a) => ({ id: a.id, store: keys.get(a.id).store, ref: keys.get(a.id).ref, provider: PROVIDERS.get(a.provider) })));
    const without = accounts.filter((a) => PROVIDERS.has(a.provider) && !found.has(a.id));
    const [trouble] = failed.values();
    if (accounts.length) say(without.length ? 'problem' : 'ok', 'Reading keys', without.length ? `The key of ${tally(without.map((a) => providerName(a.provider)))} cannot be read. ${trouble?.name === 'SecretError' ? trouble.message : 'Connect it again, or set its variable.'}` : 'every account has its key');
    const loose = n('SELECT COUNT(*) AS n FROM loose_keys');
    if (loose) say('note', 'Keys left over', `${count(loose, 'key that no account needs is', 'keys that no account needs are')} still kept. The dashboard says more on its first page.`);

    const failing = accounts.filter((a) => a.error);
    if (failing.length) say('problem', 'Failing', `${tally(failing.map((a) => `${providerName(a.provider)}: ${a.error_kind}`))}. "costwire accounts" says why.`);
    const never = accounts.filter((a) => !a.last_good_at && !a.error);
    if (never.length) say('note', 'Not read yet', tally(never.map((a) => providerName(a.provider))));
    const { minutes, fixedByEnvironment } = readSettings(app).sync;
    say('ok', 'Reads by itself', minutes ? `every ${count(minutes, 'minute')} while the dashboard runs${fixedByEnvironment ? ' (SYNC_INTERVAL_MINUTES)' : ''}` : `no${fixedByEnvironment ? ' (SYNC_INTERVAL_MINUTES=0)' : ''}. "costwire sync" reads now.`);
  } catch (err) {
    if (!isDamage(err)) throw err;
    say('problem', 'The rest', 'cannot be looked at, because that part of the file is damaged');
  } finally {
    await app.close();
  }
  return lines;
}

export function show(io, lines) {
  const mark = { ok: io.paint('green', 'ok'.padEnd(7)), note: io.paint('dim', 'note'.padEnd(7)), problem: io.paint('red', 'problem') };
  const longest = Math.max(...lines.map((l) => l.name.length));
  const from = 7 + 2 + longest + 2;
  const next = `\n${' '.repeat(from)}`;
  // A command stays on one line, however long it is, so that it can be copied.
  for (const l of lines) io.print(`${mark[l.state]}  ${l.name.padEnd(longest)}  ${wrap(l.text, Math.max(30, Math.min(io.columns, 120) - from)).replaceAll('\n', next)}${l.command ? `${next}${plain(l.command)}` : ''}`);
}

export async function doctor({ env, io, values, system }) {
  const lines = await examine({ env, system });
  if (values.json) io.print(toJson(lines, 2));
  else show(io, lines);
  return lines.some((l) => l.state === 'problem') ? 1 : 0;
}
