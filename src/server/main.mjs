// Starting and stopping the dashboard. `costwire start`, `costwire demo` and the old
// `node src/server.mjs` all come through here.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileProblem } from '../app/errors.mjs';
import { openLog } from '../app/log.mjs';
import { dataDir, isReadOnly, loadEnv, openNames, openTo, proxyNames, ROOT } from '../app/paths.mjs';
import { startApp } from '../app/start.mjs';
import { some, tryAgain } from '../app/state.mjs';
import { VERSION } from '../app/version.mjs';
import { storeProblem } from '../store/db.mjs';
import { openFiles } from './files.mjs';
import { checkToken, frameSites, openGuard } from './guard.mjs';
import { announce } from './running.mjs';
import { schedule } from './schedule.mjs';
import { desktop } from './native.mjs';
import { CONTAINER, createHandler, listen } from './server.mjs';
import { tailnet } from './tailscale.mjs';

export const PORT = 4321;
const DEMO_PORT = 4322;

/** A port from the command line or the environment. 0 asks the system for a free one. */
export function readPort(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`"${value}" is not a port. Choose a number from 1 to 65535.`);
  return port;
}

/** The port of the real dashboard. PORT is the name from 0.1.0; other programs set it too, so COSTWIRE_PORT wins. */
export const portOf = (env, port) => readPort(port ?? (env.COSTWIRE_PORT || env.PORT), PORT);

/** The Docker image says so. Nothing else should: CostWire then answers whoever can reach it, if they have the token. */
const inContainer = (env) => /^(1|yes|on|true)$/i.test(String(env.COSTWIRE_CONTAINER ?? '').trim());

/** Is it CostWire that answers on this port already? */
export async function isCostWire(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/session`, { signal: AbortSignal.timeout(1500) });
    return typeof (await res.json()).needsToken === 'boolean';
  } catch {
    return false;
  }
}

/**
 * Open CostWire and answer on localhost.
 *
 * @param {object} [options]
 * @param {Record<string, string>} [options.env]
 * @param {number|string} [options.port]
 * @param {boolean} [options.demo]      show the demo only: no real data, no keys, no network
 * @param {string} [options.moment]     the moment the demo shows, for screenshots
 * @param {typeof import('../demo/demo.mjs').demoBox} [options.demoBox]
 * @param {string[]} [options.addresses]  where to listen in a container, for the tests
 * @param {boolean} [options.live]      read the files of the page each time, for working on them
 * @param {(line: string) => void} [options.say]
 * @returns {Promise<{ url: string, port: number, app: object, close: () => Promise<void> }>}
 */
export async function serve({ env = loadEnv(), port, demo = false, moment, demoBox = null, say = console.log, log, addresses = CONTAINER, live = false, ...more } = {}) {
  const wanted = demo ? readPort(port, DEMO_PORT) : portOf(env, port);
  const token = checkToken(env.COSTWIRE_ACCESS_TOKEN);
  const frames = frameSites(env.COSTWIRE_FRAME_SITES);
  const contained = inContainer(env);
  if (contained && !demo && !token) throw new Error('In a container CostWire can be reached from outside it, so it needs an access token. Set COSTWIRE_ACCESS_TOKEN to at least 16 characters that nobody can guess.');
  const report = log ?? openLog({ env });
  const readOnly = isReadOnly(env);
  const app = demo ? null : startApp({ dataDir: dataDir(env), env, readOnly, log: report, ...more });
  const box = demoBox?.({ now: moment, readOnly, log: report }) ?? null;
  if (demo) box.app; // opened now, so that a mistake shows before anyone looks at it

  const local = new Set();
  const guard = openGuard({
    local, extra: new Set(proxyNames(env)), tailnet: tailnet(), token, contained, log: report,
    ...(app?.dataDir && !readOnly ? { keep: { read: () => app.store.setting('sessions', []), write: (list) => app.store.setSetting('sessions', list) } } : {}),
  });
  let note = null;
  const handler = createHandler({
    app, guard, files: openFiles(path.join(ROOT, 'public'), { live }), log: report, demo: box, frames,
    running: () => note && { ...note, stop: () => (server.stop ?? server.close)() },
  });

  let bound;
  try {
    bound = await listen(handler, { port: wanted, local, ...(contained ? { addresses } : {}) });
  } catch (err) {
    await app?.close();
    await box?.close();
    throw err;
  }
  const url = `http://${bound.host}:${bound.port}`;
  const companion = app && !contained && !readOnly ? desktop(app, url, report) : null;
  const timer = app && schedule(app, { log: report, companion });
  if (app?.dataDir && !readOnly) note = announce(app.dataDir, { port: bound.port, host: bound.host, version: VERSION });
  say(`CostWire dashboard: ${url}`);
  for (const line of app ? [...startupNotes(app), ...openNotes(app)] : []) say(line);

  let closing = null;
  const server = {
    url, port: bound.port, app: app ?? box.app, version: VERSION,
    stop: null, // set by closeOnSignal: what to do when `costwire stop` asks
    close() {
      closing ??= (async () => {
        timer?.stop();
        companion?.close();
        await bound.close();
        await app?.close();
        await box?.close();
        note?.forget();
      })();
      return closing;
    },
  };
  return server;
}

/** Who else can get at this dashboard in a way that may not be meant: through its folder, or through a proxy. */
export function openNotes({ dataDir: folder, env, readOnly }, access = openTo) {
  const theirs = folder && !readOnly && existsSync(folder) ? access(folder) : null;
  const names = openNames(env);
  return [
    ...(theirs === 'owner' || theirs === 'write' ? [`Other users of this computer can change what is in ${folder}: your numbers, and the settings CostWire reads there. "costwire doctor" says more.`] : []),
    ...(names.length ? [`Whoever can open ${names.join(' or ')} can see${readOnly ? '' : ' and change'} everything here, because there is no access token. Set COSTWIRE_ACCESS_TOKEN, unless your proxy already asks people to sign in.`] : []),
  ];
}

/** What there is to say after opening the data: what came along from 0.1.0, and keys that lack a setting. */
export function startupNotes({ startup }) {
  const { legacy, environment } = startup;
  return [
    ...(legacy?.state === 'imported' ? [`Brought over from CostWire 0.1.0: ${some(legacy.report.lines, 'charge')}, ${some(legacy.report.accounts.length, 'account')}. The old files were not changed.`, ...legacy.report.problems] : []),
    ...(legacy && legacy.state !== 'imported' ? [`The data from CostWire 0.1.0 could not be brought over: ${legacy.problems.join(' ')} ${tryAgain(startup)}`] : []),
    ...environment.map((w) => `${w.key} is set, but ${w.needs ?? 'a setting'} is not. ${w.message}`),
  ];
}

/** Stop in good order when the window is closed or someone asks for it: finish, then leave. */
export function closeOnSignal(server, { exit = process.exit, say = console.log } = {}) {
  let asked = false;
  const stop = async () => {
    if (asked) return exit(1); // asked twice: leave now
    asked = true;
    say('Stopping…');
    await server.close();
    return exit(0);
  };
  server.stop = stop;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, stop);
}

/** Why it did not start, in words. */
export async function startProblem(err, port) {
  if (err.code === 'EADDRINUSE') {
    if (await isCostWire(port)) return { running: true, text: `CostWire is already running at http://localhost:${port}` };
    return { running: false, text: `Port ${port} is used by another program. Choose another one with --port ${port + 1}, or set COSTWIRE_PORT=${port + 1}.` };
  }
  if (err.code === 'EACCES' && err.syscall === 'listen') return { running: false, text: `Port ${port} may not be used. Choose one above 1024.` };
  return { running: false, text: storeProblem(err) ?? fileProblem(err) ?? err.message };
}

export const hasPage = () => existsSync(path.join(ROOT, 'public', 'index.html'));
