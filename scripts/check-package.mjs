// Tries a packed CostWire the way somebody who downloaded it would: unpacks it in an empty folder,
// starts it, opens every file its page is made of, enters something, makes a backup, stops it, and
// starts it again to see that everything is still there.
//
//   node scripts/check-package.mjs windows-x64     what package.mjs made for this system
//   node scripts/check-package.mjs npm             the package for npm, installed with it
//   node scripts/check-package.mjs FILE            one that you downloaded
//
// It has to be a package for this system. Nothing outside the temporary folder is written, no
// browser is opened and no provider is contacted.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const WINDOWS = process.platform === 'win32';
const SYSTEM = WINDOWS ? path.join(process.env.SystemRoot, 'System32') : null;
const PATIENCE = 30_000;

const target = process.argv[2] ?? '';
const made = path.join(ROOT, 'dist', `costwire-${version}${target === 'npm' ? '.tgz' : `-${target}.${target.startsWith('windows') ? 'zip' : 'tar.gz'}`}`);
const file = existsSync(made) ? made : path.resolve(target);
if (!target || !existsSync(file)) {
  console.error(`There is no ${target ? made : 'package to try'}. "node scripts/package.mjs" makes them.`);
  process.exit(1);
}
const byNpm = file.endsWith('.tgz');

// A space and a letter outside ASCII: people have such folders.
const folder = mkdtempSync(path.join(os.tmpdir(), 'costwire try ü '));
const home = path.join(folder, 'home');
const app = path.join(folder, 'app');
for (const dir of [home, app]) mkdirSync(dir);

// Nothing of this computer's own: not its data folder, and no Node in the way of the one inside.
const env = {
  PATH: byNpm ? process.env.PATH : WINDOWS ? SYSTEM : '/usr/bin:/bin',
  HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, 'Local'), APPDATA: path.join(home, 'Roaming'), XDG_DATA_HOME: path.join(home, 'share'), XDG_CONFIG_HOME: path.join(home, 'config'),
  SYNC_INTERVAL_MINUTES: '0',
  ...Object.fromEntries(['SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG'].filter((name) => process.env[name]).map((name) => [name, process.env[name]])),
};

const ok = (text) => console.log(`ok   ${text}`);
function must(good, text, detail = '') {
  if (!good) throw new Error(`${text}${detail ? `\n${String(detail).slice(0, 2000)}` : ''}`);
  ok(text);
}
const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort();

/** How a command line starts a program here. Windows starts scripts through its command prompt. */
const how = (program, args) => (WINDOWS
  ? [env.ComSpec, ['/d', '/s', '/c', `"${[program, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}"`], { windowsVerbatimArguments: true, windowsHide: true }]
  : [program, args, {}]);

/** Put it where it belongs, and say how it is started. */
function unpack() {
  if (byNpm) {
    const [program, args, options] = how('npm', ['install', '--global', '--prefix', app, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', file]);
    const done = spawnSync(program, args, { ...options, env, encoding: 'utf8', timeout: 60_000 });
    must(done.status === 0, 'npm installs it', done.stderr);
    return WINDOWS ? path.join(app, 'costwire.cmd') : path.join(app, 'bin', 'costwire');
  }
  if (file.endsWith('.zip') && !WINDOWS) execFileSync('unzip', ['-q', file, '-d', app]);
  else execFileSync(WINDOWS ? path.join(SYSTEM, 'tar.exe') : 'tar', ['-xf', file, '-C', app]);
  ok('it unpacks');
  const [top, ...others] = readdirSync(app);
  must(!others.length, 'everything is in one folder', others.join(', '));
  return path.join(app, top, WINDOWS ? 'CostWire.cmd' : 'costwire');
}

let running = null;
async function main() {
  const program = unpack();
  const before = filesIn(app);
  const strange = before.filter((name) => /(^|\/)(\.env.*|\.git.*|test|dev|data|dist|scripts|docs)(\/|$)/.test(name) || /\.(db|log|key|pem)$/.test(name));
  must(!strange.length, `it holds ${before.length} files, and nothing that is not needed`, strange.join('\n'));

  const run = (...args) => {
    const [command, rest, options] = how(program, args);
    return spawnSync(command, rest, { ...options, env, cwd: home, encoding: 'utf8', timeout: PATIENCE });
  };
  const says = run('version');
  must(says.status === 0 && says.stdout.includes(version), `it is version ${version}`, says.stdout + says.stderr);
  const wrong = run('nonsense');
  must(wrong.status !== 0 && wrong.stderr, 'a mistake ends with an error code', `${wrong.stdout}${wrong.stderr}it ended with ${wrong.status}`);
  const examined = run('doctor', '--json');
  must(examined.status === 0, 'doctor finds nothing wrong', examined.stdout + examined.stderr);
  const lines = Object.fromEntries(JSON.parse(examined.stdout).map((l) => [l.name, l.text]));
  if (!byNpm) {
    const { version: node } = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'node.json'), 'utf8'));
    must(lines.CostWire.includes(`Node ${node},`), `it runs on its own Node ${node}`, lines.CostWire);
  }
  const report = run('report', '--demo');
  must(report.status === 0 && /This month/i.test(report.stdout) && !report.stderr, 'the demo has a report', report.stdout + report.stderr);

  let page = await start(program);
  must((await page.json('/api/v1/state')).version === version, `it answers at ${page.address}`);
  const seen = await crawl(page);
  must(seen > 40, `its page and the ${seen} files it is made of are there`);
  must((await page.json('/demo/api/v1/overview')).projects.length > 3, 'the demo works next to it');
  await page.json('/api/v1/expenses', { name: 'Domain', amount: '12.50', currency: 'USD', period: 'month', startsOn: '2026-01-05' });
  const copied = run('backup');
  must(copied.status === 0 && /Saved .*costwire-.*-manual\.db/.test(copied.stdout), 'a backup can be made', copied.stdout + copied.stderr);
  await stop(run);

  page = await start(program);
  const { expenses } = await page.json('/api/v1/expenses');
  must(expenses.length === 1 && expenses[0].name === 'Domain', 'what was entered is there after a restart', JSON.stringify(expenses));
  await stop(run);

  must(filesIn(app).join() === before.join(), 'it wrote nothing into its own folder');
  must(filesIn(home).some((name) => name.endsWith('costwire.db')), `the data is in the user's folder: ${filesIn(home).find((name) => name.endsWith('costwire.db'))}`);
}

async function start(program) {
  const [command, rest, options] = how(program, ['start', '--no-open', '--port', '0']);
  const child = spawn(command, rest, { ...options, env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { out += text; });
  running = { child, ended: new Promise((resolve) => { child.once('exit', resolve); }) };
  const address = await new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error(`It did not start in time.\n${out}`)), PATIENCE);
    const look = () => {
      const found = /CostWire dashboard: (http:\/\/\S+)/.exec(out);
      if (!found) return;
      clearTimeout(late);
      resolve(found[1]);
    };
    child.stdout.on('data', look);
    child.once('exit', (code) => reject(new Error(`It stopped with ${code} instead of starting.\n${out}`)));
    child.once('error', reject);
  });
  const get = (target, body) => fetch(address + target, { signal: AbortSignal.timeout(PATIENCE), ...(body ? { method: 'POST', headers: { 'content-type': 'application/json', origin: address }, body: JSON.stringify(body) } : {}) });
  return {
    address,
    get,
    async json(target, body) {
      const res = await get(target, body);
      const text = await res.text();
      if (!res.ok) throw new Error(`${target} answered ${res.status}: ${text}`);
      return JSON.parse(text);
    },
  };
}

/** Follow every link to a file of its own, from the page through its scripts and styles. */
async function crawl(page) {
  const seen = new Set(['/']);
  for (const target of seen) {
    const res = await page.get(target);
    if (!res.ok) throw new Error(`${target} answered ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    const text = await res.text();
    if (target !== '/' && type.startsWith('text/html')) throw new Error(`${target} is missing: the page came back in its place`);
    const links = type.startsWith('text/html') ? /(?:href|src)="(\/[^"]*)"/g : type.includes('javascript') ? /(?:from|import)\s*\(?\s*'([./][^']+)'/g : type.startsWith('text/css') ? /url\(["']?([./][^"')]+)/g : type.includes('manifest') ? /"src":\s*"([^"]+)"/g : null;
    for (const [, link] of links ? text.matchAll(links) : []) seen.add(new URL(link, page.address + target).pathname);
  }
  return seen.size - 1;
}

async function stop(run) {
  const said = run('stop');
  const code = await Promise.race([running.ended, new Promise((resolve) => { setTimeout(resolve, PATIENCE, 'nothing yet').unref(); })]);
  must(said.status === 0 && code === 0, 'it stops when it is asked to, in good order', `${said.stdout}${said.stderr}it ended with ${code}`);
  running = null;
}

/** Whatever went wrong, nothing keeps running. */
function putAway() {
  if (!running) return;
  const notes = filesIn(home).filter((name) => name.endsWith('running.json'));
  for (const name of notes) {
    try {
      process.kill(JSON.parse(readFileSync(path.join(home, name), 'utf8')).pid);
    } catch { /* it is gone already */ }
  }
  running.child.kill();
}

try {
  await main();
  console.log(`\n${path.basename(file)} works on ${process.platform} (${process.arch}).`);
} catch (err) {
  console.error(`\nFAILED: ${err.message}`);
  process.exitCode = 1;
  putAway();
} finally {
  if (!WINDOWS) for (const dir of [app, home]) chmodSync(dir, 0o700);
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
