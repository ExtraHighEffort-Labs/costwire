// The commands that work on the data: sync, import, backup and restore.

import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { adoptEnvironment, hasRoomForOld } from '../app/accounts.mjs';
import { backupFile, latestOf, listBackups, makeBackup, replaceDamaged, restoreBackup } from '../app/backups.mjs';
import { notFound, UserError } from '../app/errors.mjs';
import { importCharges, planImport } from '../app/imports.mjs';
import { dataDir, isReadOnly } from '../app/paths.mjs';
import { importMapping } from '../app/projects.mjs';
import { bringFolder } from '../app/start.mjs';
import { syncState, wrongClock } from '../app/state.mjs';
import { providerName } from '../providers/index.mjs';
import { startupNotes } from '../server/main.mjs';
import { findRunning } from '../server/running.mjs';
import { isDamage, prepareRestore, storeProblem } from '../store/db.mjs';
import { findLegacy } from '../store/legacy.mjs';
import { runSync } from '../sync/run.mjs';
import { decodeText } from '../engine/text.mjs';
import { formatAmount } from '../engine/units.mjs';
import { bytes, plain, stamp, table } from './text.mjs';

const count = (n, one, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

// ---- sync ------------------------------------------------------------------------------------

export async function sync({ app, io, values, positionals }) {
  if (app.readOnly) throw new UserError('This CostWire is read-only, so nothing is read.');
  if (values.days !== undefined) io.warn('CostWire now works out by itself how far back to read, so --days does nothing any more.');
  const { store } = app;
  const all = store.all("SELECT uid, name, provider FROM accounts WHERE status IN ('active', 'paused') ORDER BY id");
  if (!all.length) {
    io.print('No accounts yet. Start the dashboard with "costwire" to connect one, or set its key in the environment.');
    return 0;
  }
  const is = (text, name) => plain(name).toLowerCase() === plain(text).toLowerCase();
  const chosen = positionals.flatMap((text) => {
    const found = all.filter((a) => a.uid === text || a.provider === text.toLowerCase() || is(text, a.name) || is(text, providerName(a.provider)));
    if (!found.length) throw new UserError(`No connected account is called “${plain(text)}”. There is: ${all.map((a) => plain(a.name)).join(', ')}.`);
    return found.map((a) => a.uid);
  });

  const stop = new AbortController();
  const leave = () => stop.abort(new DOMException('Stopped', 'AbortError'));
  process.once('SIGINT', leave);
  // Every account is told about as soon as it is done, not all of them at the end.
  const told = new Set();
  const longest = Math.max(...all.map((a) => plain(a.name).length));
  const tell = ({ account, name, state, message }, more = '') => {
    if (told.has(account) || ['waiting', 'reading'].includes(state)) return;
    told.add(account);
    const [text, style] = { ok: ['read', 'green'], partial: ['read, with gaps', 'yellow'], error: ['failed', 'red'], cancelled: ['stopped', 'dim'], busy: ['skipped', 'dim'] }[state] ?? [state, 'dim'];
    io.print(`${plain(name).padEnd(longest)}   ${io.paint(style, text.padEnd(15))}   ${plain(message ?? more)}`.trimEnd());
  };
  const watch = setInterval(() => syncState(app).runs.flatMap((r) => r.accounts).forEach((a) => tell(a)), 200);
  try {
    const { results } = await runSync(app, { accounts: chosen.length ? [...new Set(chosen)] : null, trigger: 'cli', signal: stop.signal });
    for (const r of results) tell({ ...r, state: r.outcome });
    if (!results.length) io.print('Every account is paused.');
    const failed = results.filter((r) => r.outcome === 'error').length;
    if (failed) io.warn(`${count(failed, 'account')} could not be read. What was read before is still there.`);
    if (app.clockOff) io.warn(wrongClock(app));
    return failed || stop.signal.aborted ? 1 : 0;
  } finally {
    clearInterval(watch);
    process.off('SIGINT', leave);
  }
}

// ---- backup and restore ----------------------------------------------------------------------

export async function backup({ app, io, values, positionals: [target] }) {
  if (values.list) {
    printBackups(app, io);
    return 0;
  }
  const made = await makeBackup(app, target ? path.resolve(target) : null);
  io.print(`Saved ${made.file} (${bytes(made.bytes)}). Your keys are not in it.`);
  return 0;
}

function printBackups(app, io) {
  const list = listBackups(app);
  if (!list.length) io.print('There are no backups yet. "costwire backup" makes one.');
  else io.print(table([{ name: 'Backup' }, { name: 'Made (UTC)' }, { name: 'Why' }, { name: 'Size', right: true }], list.map((b) => [b.name, stamp(b.at), b.why, bytes(b.bytes)]), { limit: io.columns, paint: io.paint }));
  return list;
}

/**
 * Needs no open data: going back to a backup has to work when the data cannot be opened any more,
 * and on a new computer where there is none yet.
 */
export async function restore({ env, io, open, values, positionals: [wanted] }) {
  let app = null;
  let trouble = null;
  let empty = null;
  try {
    app = open();
  } catch (err) {
    if (err.code === 'nothing') empty = err;
    else if (isDamage(err) || err.code === 'newer') trouble = err;
    else throw err;
  }
  try {
    if (trouble) io.warn(wanted ? storeProblem(trouble).replace(/ Restore a backup with .*$/, '') : storeProblem(trouble));
    const dir = dataDir(env);
    const shelf = app ?? { file: path.join(dir, 'costwire.db'), dataDir: dir, readOnly: isReadOnly(env) };
    if (!wanted) {
      if (empty && !listBackups(shelf).length) throw empty;
      if (printBackups(shelf, io)?.length) io.print('\nGo back to one with "costwire restore NAME", or to the latest with "costwire restore latest".');
      return 0;
    }
    if (shelf.readOnly) throw new UserError('This CostWire is read-only.');
    // These files are moved out of the way, and nobody can do that under a CostWire that has them open.
    if (trouble && await findRunning(dir)) throw new UserError('CostWire is running on this data. Stop it with "costwire stop", then restore the backup.');
    const file = wanted === 'latest' ? newest(shelf) : existsSync(wanted) && statSync(wanted).isFile() ? path.resolve(wanted) : backupFile(shelf, wanted);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const { about, drop } = prepareRestore(file, dir);
    drop();
    io.print(`${path.basename(file)} holds ${describe(about)}.`);
    if (!values.yes && !empty) { // where there is nothing yet, nothing can be lost
      if (!io.interactive) throw new UserError('Add --yes to restore it without being asked.');
      const answer = await io.ask(`Put it in the place of what is there now? ${trouble ? 'The files that cannot be opened are kept.' : 'A backup is made first.'} [y/N] `);
      if (!/^y(es)?$/i.test(answer)) {
        io.print('Nothing was changed.');
        return 1;
      }
    }
    if (app) {
      const done = await restoreBackup(app, file);
      io.print(done.aside ? `Restored. What was there before was damaged. It is kept, as it was, in ${done.aside}` : `Restored. What was there before is in ${done.backup}`);
    } else {
      const done = await replaceDamaged({ dataDir: dir, file });
      io.print(`Restored.${done.aside ? ` The files that could not be opened were moved to ${done.aside}` : ''}`);
    }
    io.print(app ? 'Keys are not in a backup. An account whose key changed since then asks for it again.' : 'Keys are not in a backup. An account whose key is not on this computer asks for it on its page in the dashboard.');
    return 0;
  } finally {
    await app?.close();
  }
}

const describe = ({ accounts, charges, first, last }) => `${count(accounts, 'account')} and ${count(charges, 'charge')}${first ? `, ${first} to ${last}` : ''}`;
const newest = (shelf) => {
  const latest = latestOf(shelf, Date.now()) ?? listBackups(shelf)[0];
  if (!latest) throw notFound('A backup');
  return backupFile(shelf, latest.name);
};

// ---- import ----------------------------------------------------------------------------------

export async function bring({ app, io, values, positionals: [target] }) {
  if (app.readOnly) throw new UserError('This CostWire is read-only.');
  const from = path.resolve(target);
  if (!existsSync(from)) throw new UserError(`There is nothing at ${from}.`);
  if (statSync(from).isDirectory()) return bringOldData(app, io, values, from);
  const kind = path.extname(from).toLowerCase();
  if (kind === '.db') throw new UserError('This looks like a CostWire backup. Go back to it with "costwire restore FILE".');
  if (kind === '.json') return bringMapping(app, io, values, from);
  return bringCharges(app, io, values, from);
}

const OPEN = {
  day: 'No column of this file looks like a date.',
  amount: 'No column of this file looks like an amount.',
  dayFirst: 'The dates can be read in two ways. Add --day-first when 03/04 is April 3, or --month-first when it is March 4.',
  decimal: 'The amounts can be read in two ways. Add --decimal point when 1.234 is a bit more than one, or --decimal comma when it is over a thousand.',
  currency: 'The file does not say which currency it is in. Add it, like --currency EUR.',
  service: 'Say which service this file is from, like --as "Hetzner".',
};

/** The bill of a service CostWire cannot read by itself, saved as CSV. */
async function bringCharges(app, io, values, file) {
  if (values['day-first'] && values['month-first']) throw new UserError('Choose one of --day-first and --month-first.');
  if (values.decimal && !['point', 'comma'].includes(values.decimal)) throw new UserError('--decimal is point or comma.');
  const size = statSync(file).size;
  if (size > 64 * 1024 * 1024) throw new UserError(`This file is ${bytes(size)}. CostWire takes up to 64 MB at once.`);
  const text = decodeText(readFileSync(file));
  const input = {
    text, file: path.basename(file), service: values.as, currency: values.currency, from: values.from, to: values.to, mode: values.add ? 'add' : 'replace', apart: values.apart,
    dayFirst: values['day-first'] ? true : values['month-first'] ? false : undefined, decimal: { point: '.', comma: ',' }[values.decimal],
  };
  const plan = planImport(app, input);
  const list = (names, more) => `${names.map(plain).join(', ')}${more > names.length ? `, and ${more - names.length} more` : ''}`;
  const used = [['date', plan.use.day], ['amount', plan.use.amount], ['what for', plan.use.item], ['split by', plan.use.source]].filter(([, at]) => at !== null);
  if (used.length) io.print(`Columns: ${used.map(([role, at]) => `${role} “${plain(plan.columns[at].name)}”`).join(', ')}`);
  if (plan.ask.length) throw new UserError(plan.ask.map((a) => OPEN[a]).join(' '));
  if (plan.problem) throw new UserError(plan.problem);

  const sum = (totals) => totals.map((t) => formatAmount(t.amount, t.unit)).join(' and ') || 'nothing';
  io.print();
  const split = plan.use.source !== null;
  io.print(table([{ name: 'Date' }, { name: 'What for' }, ...(split ? [{ name: 'Split by' }] : []), { name: 'Amount', right: true }],
    plan.sample.map((l) => [l.day, plain(l.item), ...(split ? [plain(l.source)] : []), formatAmount(l.amount, l.unit)]), { limit: io.columns, paint: io.paint }));
  if (plan.count > plan.sample.length) io.print(`… and ${(plan.count - plan.sample.length).toLocaleString('en-US')} more`);
  io.print(`\n${plain(plan.account?.name ?? plan.service)}, ${plan.from} to ${plan.to}: ${sum(plan.totals)} in ${count(plan.count, 'charge')}. Compare that with your invoice.`);
  if (plan.sources.count) io.print(`Split by: ${list(plan.sources.names.slice(0, 12), plan.sources.count)}`);
  const bought = plan.settings.purchases === 'leave' ? plan.memo.buying : 0;
  if (bought) io.print(`${count(bought, 'line')} about credit that was bought will not count, because what it was used for is in the file too.`);
  if (plan.memo.lines > bought) io.print(`${count(plan.memo.lines - bought, 'line')} about payments will not count. The charges they paid for do.`);
  if (plan.left.stated) io.print(`${count(plan.left.stated, 'line')} will not count: ${plain(plan.account.name)} is read from the provider on those days.`);
  if (plan.left.outside) io.print(`${count(plan.left.outside, 'line')} on other days will not count.`);
  if (plan.earlier.length && !values.add) io.print(`This takes the place of ${list(plan.earlier.slice(0, 3).map((f) => f.file), plan.earlier.length)} for these days. Add --add to count both.`);
  if (plan.rejectedCount) io.warn(`${count(plan.rejectedCount, 'line')} could not be read and will not count:\n${plan.rejected.slice(0, 10).map((r) => `  line ${r.line}: ${plain(r.why)}`).join('\n')}`);
  if (values.check) {
    io.print('Nothing was saved, because of --check.');
    return 0;
  }
  if (!values.yes) {
    if (!io.interactive) throw new UserError('This is what would happen. Add --yes to do it.');
    if (!/^y(es)?$/i.test(await io.ask('Count these charges? You can take the file out again on the page of the account. [y/N] '))) {
      io.print('Nothing was changed.');
      return 1;
    }
  }
  const done = await importCharges(app, input);
  io.print(`Done. ${count(done.lines, 'charge')} from ${done.from} to ${done.to} ${done.lines === 1 ? 'counts' : 'count'} now.`);
  return 0;
}

async function bringOldData(app, io, values, folder) {
  const { legacy } = app.startup;
  if (legacy && path.resolve(folder) === path.resolve(app.dataDir)) { // it was tried when this data was opened, and said
    adoptEnvironment(app);
    return legacy.state === 'imported' ? 0 : 1;
  }
  if (!hasRoomForOld(app.store)) {
    const here = app.store.all('SELECT name FROM accounts ORDER BY id').map((a) => a.name);
    throw new UserError(`Data from CostWire 0.1.0 can only be brought into a CostWire without accounts, so that nothing is counted twice. This one has ${here.slice(0, 5).map(plain).join(', ')}${here.length > 5 ? ` and ${here.length - 5} more` : ''} already. To start again with the old data, choose a new folder with --data, or set COSTWIRE_DATA_DIR.`);
  }
  // Asked before anything is brought in: afterwards there are accounts, and this works only once.
  const keys = Object.keys(findLegacy(folder)?.keys ?? {}).length;
  let plainText = false;
  if (keys && !(await app.secrets.describe()).default) {
    plainText = values.yes || (io.interactive && /^y(es)?$/i.test(await io.ask(`This computer has no encrypted place for keys. Write ${keys === 1 ? 'the key' : `the ${keys} keys`} from there to a plain text file? Anyone who can read your files could read ${keys === 1 ? 'it' : 'them'}. [y/N] `)));
  }
  const done = await bringFolder(app, folder, { plain: plainText });
  if (!done) throw new UserError(findLegacy(folder) ? 'Data of CostWire 0.1.0 was brought in here before. That works only once.' : `${folder} holds no data of CostWire 0.1.0.`);
  if (done.state !== 'imported') throw new UserError(done.problems.join(' '));
  const { report } = done;
  io.print(`Brought over ${count(report.lines, 'charge')}, ${count(report.accounts.length, 'account')} and ${count(report.projects, 'project')}. The old files were not changed.`);
  for (const problem of report.problems) io.warn(problem);
  if (report.waiting.length) io.print(`In projects.json, but without a charge so far, so assigned when they turn up: ${report.waiting.slice(0, 12).map((w) => plain(w.name)).join(', ')}${report.waiting.length > 12 ? `, and ${report.waiting.length - 12} more` : ''}`);
  if (report.rejectedCount) io.warn(`${count(report.rejectedCount, 'line')} could not be read and ${report.rejectedCount === 1 ? 'was' : 'were'} left out. The first: ${plain(report.rejected[0].where)}: ${plain(report.rejected[0].why)}`);
  const { copied = 0, left = 0, store } = done.keys ?? {};
  if (copied) io.print(`${count(copied, 'key')} copied to ${app.secrets.name(store)}${app.secrets.encrypted(store) ? '' : ', which is not encrypted'}. ${path.join(folder, 'keys.json')} still holds ${copied === 1 ? 'it' : 'them'} in plain text: delete that file when you no longer need 0.1.0.`);
  if (left) io.print(`${count(left, 'key was', 'keys were')} not copied, because this computer has no encrypted place for ${left === 1 ? 'it' : 'them'}. Connect the accounts again on the Accounts page, or set their keys in the environment.`);
  app.startup.environment = adoptEnvironment(app);
  for (const note of startupNotes({ startup: { ...app.startup, legacy: null } })) io.warn(note);
  return 0;
}

async function bringMapping(app, io, values, file) {
  let json;
  try {
    json = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new UserError(`${path.basename(file)} is not valid JSON.`);
  }
  const plan = importMapping(app, json);
  const list = (names) => `${names.slice(0, 12).map(plain).join(', ')}${names.length > 12 ? `, and ${names.length - 12} more` : ''}`;
  if (plan.created.length) io.print(`New projects: ${list(plan.created)}`);
  if (plan.reused.length) io.print(`Projects that are here already: ${list(plan.reused)}`);
  if (plan.moved.length) io.print(`${count(plan.moved.length, 'source')} will move to them.`);
  if (plan.waiting.length) io.print(`Not here yet, so assigned when they turn up: ${list(plan.waiting.map((w) => w.name))}`);
  for (const problem of plan.problems) io.warn(problem);
  if (!values.yes) {
    if (!io.interactive) throw new UserError('This is what would happen. Add --yes to do it.');
    if (!/^y(es)?$/i.test(await io.ask('Import it? You can undo this on the Projects page. [y/N] '))) {
      io.print('Nothing was changed.');
      return 1;
    }
  }
  importMapping(app, json, { apply: true });
  io.print('Imported.');
  return 0;
}
