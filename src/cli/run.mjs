// The commands that start and stop the dashboard.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSea } from 'node:sea';
import { UserError } from '../app/errors.mjs';
import { openLog } from '../app/log.mjs';
import { dataDir, ROOT } from '../app/paths.mjs';
import { VERSION } from '../app/version.mjs';
import { demoBox } from '../demo/demo.mjs';
import { closeOnSignal, portOf, serve, startProblem } from '../server/main.mjs';
import { findRunning, silent, stopRunning } from '../server/running.mjs';
import { openAutostart } from './autostart.mjs';
import { hasScreen, openPage } from './browser.mjs';

const LOG_BYTES = 1024 * 1024;

/** How to start this same CostWire again: the program, and the script when it is not one file. */
const itself = () => ({ command: process.execPath, args: isSea() ? [] : [path.join(ROOT, 'bin', 'costwire.mjs')] });

/** A log file for a CostWire without a window. It never grows past two files of a megabyte. */
export function fileLog(file) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return (line) => {
    if (existsSync(file) && statSync(file).size > LOG_BYTES) renameSync(file, `${file}.old`);
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
  };
}

function show(url, { io, env, values }) {
  if (values['no-open'] || !(values.window || hasScreen(io, env))) return;
  if (openPage(url, { window: values.window, env }) || !values.window) return;
  io.warn('A window of its own needs Chrome, Edge, Brave or Chromium, and none was found. It opens in your browser instead.');
  openPage(url, { env });
}

export async function start(ctx) {
  const { io, env, values } = ctx;
  const dir = dataDir(env);
  const running = await findRunning(dir);
  if (running) {
    io.print(running.version === VERSION ? `CostWire is already running at ${running.url}`
      : `CostWire ${running.version} is still running at ${running.url}\nTo use ${VERSION}, run "costwire stop" and start it again.`);
    show(running.url, ctx);
    return 0;
  }
  if (values.background) return startInBackground(ctx, dir);

  const write = values.log ? fileLog(path.resolve(values.log)) : null;
  const say = write ? (line) => write(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} ${line}`) : io.print;
  let server;
  try {
    server = await serve({ env, port: values.port, demoBox, say, ...(write ? { log: openLog({ env, write }) } : {}) });
  } catch (err) {
    const problem = await startProblem(err, portOf(env, values.port));
    // Not this data, or the search above would have found it.
    const text = problem.running ? `Another CostWire is running at http://localhost:${portOf(env, values.port)}. To start this one next to it, choose another port with --port.` : problem.text;
    (write ? say : io.warn)(text);
    return 1;
  }
  closeOnSignal(server, { say });
  if (io.interactive) io.print('Press Ctrl+C to stop.');
  show(server.url, ctx);
  return 0;
}

async function startInBackground(ctx, dir) {
  const { io, env, values } = ctx;
  const log = path.join(dir, 'costwire.log');
  const before = existsSync(log) ? statSync(log).size : 0;
  const { command, args } = itself();
  const child = spawn(command, [...args, 'start', '--no-open', '--data', dir, '--log', log, ...(values.port ? ['--port', values.port] : [])], { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.homedir() });
  let gone = false;
  child.once('exit', () => { gone = true; }).once('error', () => { gone = true; });
  child.unref();
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    const running = await findRunning(dir);
    if (running) {
      io.print(`CostWire runs in the background at ${running.url}\nStop it with "costwire stop".`);
      show(running.url, ctx);
      return 0;
    }
    if (gone) break;
    await new Promise((resolve) => { setTimeout(resolve, 150); });
  }
  const said = existsSync(log) ? readFileSync(log).subarray(before).toString('utf8').trim() : '';
  io.warn(`CostWire did not start.${said ? ` It said:\n${said}` : ''}`);
  return 1;
}

export async function stop({ io, env }) {
  const dir = dataDir(env);
  const { was, stopped } = await stopRunning(dir);
  if (!was) {
    const quiet = silent(dir);
    if (!quiet) {
      io.print('CostWire is not running.');
      return 0;
    }
    io.warn(`CostWire does not answer. It ran as process ${quiet.pid}, and there is still a process with this number. If that is CostWire, end it with the tools of your system.`);
    return 1;
  }
  if (!stopped) {
    io.warn(`CostWire at ${was.url} (process ${was.pid}) did not finish in time.`);
    return 1;
  }
  io.print('CostWire has stopped.');
  return 0;
}

export async function demo(ctx) {
  const { io, env, values } = ctx;
  let server;
  try {
    server = await serve({ env, demo: true, demoBox, moment: values.now, port: values.port, say: io.print });
  } catch (err) {
    const problem = await startProblem(err, Number(values.port ?? 4322));
    io.warn(problem.running ? `The demo or another CostWire already uses this port. Open http://localhost:${values.port ?? 4322}, or choose another port with --port.` : problem.text);
    return 1;
  }
  closeOnSignal(server, { say: io.print });
  io.print('Everything in it is invented and kept in memory. Your own data, keys and accounts are not touched.');
  if (io.interactive) io.print('Press Ctrl+C to leave. Nothing stays behind.');
  show(server.url, ctx);
  return 0;
}

export async function autostart({ io, env, values, positionals: [wanted = 'status'], system }) {
  const auto = openAutostart({ env, ...system });
  if (!auto) throw new UserError('CostWire cannot start by itself on this system.');
  const dir = dataDir(env);
  if (wanted === 'status') {
    io.print(auto.isOn() ? `CostWire starts when you sign in (${auto.file}).${await auto.stale() ? ' But the program it points at is gone: run "costwire autostart on" again.' : ''}` : 'CostWire does not start by itself. "costwire autostart on" changes that.');
    return 0;
  }
  if (wanted === 'off') {
    io.print(await auto.off() ? 'CostWire no longer starts by itself.' : 'CostWire did not start by itself.');
    return 0;
  }
  if (wanted !== 'on') throw new UserError('Choose on, off or status.');
  const { command, args } = itself();
  // npx keeps programs in a folder it empties by itself.
  if (args.some((a) => /[\\/]_npx[\\/]/.test(a))) throw new UserError('This CostWire was started by npx, which does not keep it. Install it first: the installation guide says how.');
  await auto.on({ command, args: [...args, 'start', '--data', dir, ...(values.port ? ['--port', values.port] : [])], log: path.join(dir, 'costwire.log') });
  io.print(`CostWire starts when you sign in, with the data in ${dir}\nKeys that are only set in this terminal are not known to it. Keep them in ${path.join(dir, '.env')} or connect them in the dashboard.`);
  return 0;
}
