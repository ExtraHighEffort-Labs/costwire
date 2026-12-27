// The costwire command: which commands there are, what they take, and what to say when one is
// typed wrong.

import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hasBackups } from '../app/context.mjs';
import { fileProblem, UserError } from '../app/errors.mjs';
import { hider, openLog } from '../app/log.mjs';
import { dataDir, isReadOnly, loadEnv } from '../app/paths.mjs';
import { REPORTS } from '../app/reports.mjs';
import { startApp } from '../app/start.mjs';
import { VERSION } from '../app/version.mjs';
import { openDemo } from '../demo/demo.mjs';
import { startupNotes } from '../server/main.mjs';
import { storeProblem } from '../store/db.mjs';
import { findLegacy } from '../store/legacy.mjs';
import { backup, bring, restore, sync } from './data.mjs';
import { doctor } from './doctor.mjs';
import { accounts, report, sources } from './look.mjs';
import { autostart, demo as showDemo, start, stop } from './run.mjs';
import { why } from './why.mjs';
import { plain, terminal } from './text.mjs';
import { finance } from './finance.mjs';
import { mcp } from '../mcp/stdio.mjs';

const ISSUES = 'https://github.com/ExtraHighEffort-Labs/costwire/issues';

const DATA = { data: { value: 'FOLDER', about: 'Use the data in this folder' } };
const PAGE = {
  port: { value: 'N', about: 'Answer on another port' },
  'no-open': { about: 'Do not open a browser' },
  window: { about: 'Open in a window of its own (Chrome, Edge, Brave or Chromium)' },
};
const PERIOD = {
  month: { value: '2026-12', about: 'One month; this month so far when nothing is chosen' },
  from: { value: 'DATE', about: 'From this day on' },
  to: { value: 'DATE', about: 'Up to and including this day' },
  days: { value: 'N', about: 'The last N days' },
  period: { value: 'NAME', about: 'today, yesterday, 7d, 30d, 90d, month, last_month, quarter, year, last_year or 12m' },
};
const DEMO = { demo: { about: 'Use the invented data of the demo' }, now: { value: 'TIME', about: 'The moment the demo shows, like 2026-12-18T15:30:00Z' } };
const JSON_OUT = { json: { about: 'Print it as JSON' } };

/** args: how many words may follow. opens: 'look' never creates anything, 'write' does. */
export const COMMANDS = {
  __proto__: null,
  mcp: { about: 'Serve permitted financial tools on local stdin and stdout', run: mcp,
    options: { ...DATA, permissions: { value: 'FILE', about: 'Project and tool grants as JSON' } } },
  finance: {
    usage: '[VIEW]', about: 'Show local planning data or simulate a JSON file', args: 1, run: finance,
    options: { input: { value: 'FILE', about: 'Scenario JSON file' }, project: { value: 'ID', about: 'Project ID' },
      cycle: { value: 'PERIOD', about: 'Closed week, month, quarter or year' },
      currency: { value: 'CODE', about: 'Native currency' }, month: { value: 'YYYY-MM', about: 'Report month' }, ...DEMO, ...DATA },
  },
  start: { about: 'Open the dashboard. "costwire" alone does the same', options: { ...PAGE, background: { about: 'Run without this terminal; stop it with "costwire stop"' }, log: { value: 'FILE', about: 'Write messages to this file' }, ...DATA }, run: start },
  stop: { about: 'Stop the one that is running', options: DATA, run: stop },
  demo: { about: 'Look around with invented data. Touches nothing of yours', options: { ...PAGE, now: DEMO.now }, run: showDemo },
  sync: { usage: '[ACCOUNT...]', about: 'Read providers now: all of them, or the ones you name', args: 99, options: { days: { value: 'N', hidden: true }, ...DATA }, opens: 'write', run: sync },
  report: {
    usage: '[NAME]', about: 'Where things stand, or one of the reports', args: 1, opens: 'look', run: report,
    more: `Reports:\n${Object.entries(REPORTS).map(([id, r]) => `  ${id.padEnd(12)}${r.about}`).join('\n')}`,
    options: {
      ...PERIOD,
      project: { value: 'NAME', multiple: true, about: 'Only this project; can be repeated' },
      provider: { value: 'NAME', multiple: true, about: 'Only this provider; can be repeated' },
      account: { value: 'NAME', multiple: true, about: 'Only this account; can be repeated' },
      currency: { value: 'CODE', about: 'Convert to this currency; "none" keeps each its own' },
      gross: { about: 'Amounts before credits' },
      'no-estimates': { about: 'Leave out estimated amounts' },
      'no-incomplete': { about: 'Leave out amounts that are only a minimum' },
      csv: { about: 'Print one table as CSV. Without NAME: dollars before credits, no fixed costs' },
      ...JSON_OUT,
      table: { value: 'ID', about: 'Which table of the report' },
      out: { value: 'FILE', about: 'Write to a .csv or .json file' },
      force: { about: 'Replace that file when it exists' },
      ...DEMO, ...DATA,
    },
  },
  why: {
    usage: '[ALERT]', about: 'Why spending changed: unusual days, or any two periods', args: 1, opens: 'look', run: why,
    more: 'Without a period, it explains the open alerts about unusual spend, or only the one with this number.\nWith a period, it compares that with the one before it, or with the days of --against.',
    options: {
      ...PERIOD,
      month: { value: '2026-12', about: 'One month' },
      against: { value: 'DAYS', about: 'What to compare with: 2026-11, 2025, a day, or 2026-10-01..2026-10-15' },
      project: { value: 'NAME', multiple: true, about: 'Only this project; can be repeated' },
      provider: { value: 'NAME', multiple: true, about: 'Only this provider; can be repeated' },
      account: { value: 'NAME', multiple: true, about: 'Only this account; can be repeated' },
      currency: { value: 'CODE', about: 'Convert to this currency; "none" keeps each its own' },
      ...JSON_OUT, ...DEMO, ...DATA,
    },
  },
  accounts: { about: 'Every account: when it was read, and what went wrong', options: { ...JSON_OUT, ...DEMO, ...DATA }, opens: 'look', run: accounts },
  sources: { about: 'What each bill is split by, and the project it counts toward', options: { ...JSON_OUT, ...DEMO, ...DATA }, opens: 'look', run: sources },
  import: {
    usage: 'PATH', about: 'Count the charges in a CSV file, or bring in data of CostWire 0.1.0', args: 1, needs: 1, opens: 'write', run: bring,
    more: 'PATH is one of:\n  a CSV file     the bill or usage export of any service, like --as "Hetzner"\n  a folder       the data folder of CostWire 0.1.0\n  a .json file   a project map saved from the Projects page',
    options: {
      as: { value: 'NAME', about: 'The service or account the file is from' },
      currency: { value: 'CODE', about: 'Its currency, when the file does not say' },
      'day-first': { about: '03/04 is April 3' },
      'month-first': { about: '03/04 is March 4' },
      decimal: { value: 'MARK', about: 'What stands before the cents: point or comma' },
      from: { value: 'DATE', about: 'The first day the file is about' },
      to: { value: 'DATE', about: 'The last day the file is about' },
      add: { about: 'Count it next to an earlier file about the same days' },
      apart: { about: 'Keep it apart from a connected account with that name' },
      check: { about: 'Only show what would happen' },
      yes: { about: 'Do not ask first' }, ...DATA,
    },
  },
  backup: { usage: '[FILE]', about: 'Copy everything CostWire knows into one file. Keys stay out', args: 1, options: { list: { about: 'List the backups there are' }, ...DATA }, opens: 'look', run: backup },
  restore: { usage: '[NAME]', about: 'Go back to a backup; without a name, list them', args: 1, options: { yes: { about: 'Do not ask first' }, ...DATA }, run: restore },
  autostart: { usage: 'on|off|status', about: 'Start CostWire when you sign in', args: 1, options: { port: PAGE.port, ...DATA }, run: autostart },
  doctor: { about: 'Check the data, the keys and the setup', options: { ...JSON_OUT, ...DATA }, run: doctor },
};
const GROUPS = [['Dashboard', ['start', 'stop', 'demo', 'autostart']], ['Look', ['report', 'finance', 'mcp', 'why', 'accounts', 'sources']], ['Data', ['sync', 'import', 'backup', 'restore', 'doctor']]];

// ---- Help ------------------------------------------------------------------------------------

function help(io) {
  io.print(`CostWire ${VERSION}: what your APIs and servers cost, per project, on your own computer.\n\nUsage: costwire [command] [options]`);
  for (const [title, names] of GROUPS) {
    io.print(`\n${io.paint('bold', title)}`);
    for (const name of names) io.print(`  ${name.padEnd(11)}${COMMANDS[name].about}`);
  }
  io.print('\n"costwire help COMMAND" lists the options of one. Settings and keys can also be set in the environment: see the documentation.');
  return 0;
}

function helpFor(name, io) {
  const c = COMMANDS[name];
  io.print(`Usage: costwire ${name}${c.usage ? ` ${c.usage}` : ''} [options]\n\n${c.about}.`);
  if (c.more) io.print(`\n${c.more}`);
  io.print('\nOptions:');
  for (const [option, o] of Object.entries(c.options)) if (!o.hidden) io.print(`  ${`--${option}${o.value ? ` ${o.value}` : ''}`.padEnd(20)}  ${o.about}`);
  return 0;
}

// ---- Reading the command line ----------------------------------------------------------------

/** How many letters have to change to get from one word to the other. */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
const closest = (word, list) => list.map((name) => [distance(word, name), name]).filter(([n, name]) => n <= Math.max(1, Math.floor(name.length / 3))).sort((a, b) => a[0] - b[0])[0]?.[1];

function readArguments(name, args) {
  const command = COMMANDS[name];
  const options = Object.fromEntries(Object.entries(command.options).map(([id, o]) => [id, { type: o.value ? 'string' : 'boolean', ...(o.multiple ? { multiple: true } : {}) }]));
  const mistake = (text) => new UserError(`${text} "costwire help ${name}" lists the options.`, { code: 'usage' });
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true });
  } catch (err) {
    if (err.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      const [, option] = /Unknown option '([^']+)'/.exec(err.message) ?? [];
      const near = closest(String(option).replace(/^-+/, ''), Object.keys(options));
      throw mistake(`"costwire ${name}" has no option ${plain(option)}.${near ? ` Did you mean --${near}?` : ''}`);
    }
    if (err.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw mistake(plain(err.message.split('. ')[0].replace(/\n[\s\S]*/, '')).replace(/\.?$/, '.'));
    throw err;
  }
  const most = command.args ?? 0;
  if (parsed.positionals.length > most) throw mistake(`"costwire ${name}" does not know what to do with “${plain(parsed.positionals[most])}”.`);
  if (parsed.positionals.length < (command.needs ?? 0)) throw new UserError(`Usage: costwire ${name} ${command.usage}`, { code: 'usage' });
  return parsed;
}

// ---- Running one -----------------------------------------------------------------------------

class Nothing extends Error {
  code = 'nothing';
  constructor(dir) {
    super(hasBackups(dir) ? `There is no data in ${dir}, but there are backups. Go back to the latest with "costwire restore latest".`
      : 'There is no data yet. Start the dashboard with "costwire" and connect a provider, or look around with "costwire demo".');
  }
}

/** Open the data a command works on. Looking at data that does not exist creates none. */
function openData({ env, io, values, more, openDemo, adopt }, creates) {
  if (values.demo) return openDemo({ now: values.now, readOnly: true });
  if (values.now) throw new UserError('--now only works together with --demo.');
  const dir = dataDir(env);
  if (!creates && !existsSync(path.join(dir, 'costwire.db')) && !findLegacy(dir)) throw new Nothing(dir);
  const app = startApp({ dataDir: dir, env, readOnly: isReadOnly(env), log: openLog({ env, write: io.warn }), adopt, ...more });
  for (const note of startupNotes(app)) io.warn(note);
  return app;
}

/** What to tell someone about an error. Null when it is a mistake of ours. */
const explain = (err) => (err instanceof UserError || err.name === 'SecretError' ? err.message : storeProblem(err) ?? fileProblem(err));

/**
 * Run a command.
 *
 * @param {string[]} argv  what was typed after "costwire"
 * @param {{ io?: ReturnType<typeof terminal>, env?: Record<string, string>, more?: object, system?: object, openDemo?: Function }} [options]
 *   more: extra options for opening the data, system: another operating system to act for (tests)
 * @returns {Promise<number>} the exit code. A dashboard that was started keeps running
 */
export async function main(argv, { io = terminal(), env: given = process.env, more = {}, system, openDemo: demo = openDemo } = {}) {
  const [first, ...rest] = argv;
  if (first === 'help' || first === '--help' || first === '-h') {
    const [about] = rest;
    if (about === undefined) return help(io);
    if (COMMANDS[about]) return helpFor(about, io);
    return main([about], { io });
  }
  if (first === 'version' || first === '--version' || first === '-v') {
    io.print(VERSION);
    return 0;
  }
  const bare = first === undefined || first.startsWith('-');
  const name = bare ? 'start' : first;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) {
    const near = closest(name, Object.keys(COMMANDS));
    io.warn(`There is no command “${plain(name)}”.${near ? ` Did you mean "costwire ${near}"?` : ''} "costwire help" lists them.`);
    return 2;
  }
  const args = bare ? argv : rest;
  if (args.includes('--help') || args.includes('-h')) return helpFor(name, io);

  let app = null;
  let env = given;
  try {
    const { values, positionals } = readArguments(name, args);
    // The MCP process must never discover account configuration or run ordinary startup.
    if (name === 'mcp') return await mcp({ values });
    // Read after --data, because the folder can hold a settings file of its own.
    env = loadEnv(values.data ? { ...given, COSTWIRE_DATA_DIR: path.resolve(values.data) } : given);
    // Data of 0.1.0 comes first: the keys in the environment may be for the accounts in it.
    const adopt = !(name === 'import' && statSync(path.resolve(positionals[0]), { throwIfNoEntry: false })?.isDirectory());
    const ctx = { env, io, values, positionals, more, system, openDemo: demo, adopt };
    if (command.opens) app = openData(ctx, command.opens === 'write');
    return await command.run({ ...ctx, app, open: () => openData(ctx, false) });
  } catch (err) {
    if (err instanceof Nothing) {
      io.print(err.message);
      return 0;
    }
    const text = explain(err);
    io.warn(text ?? `Something went wrong inside CostWire. Please report it at ${ISSUES}:\n${hider(env)(err.stack ?? err.message)}`);
    return err.code === 'usage' ? 2 : 1;
  } finally {
    await app?.close();
  }
}

