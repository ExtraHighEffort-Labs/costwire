// Starting, stopping, starting by itself, and opening a browser. The real program is started in
// the first test; the rest only looks at what would be run.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hasScreen, openCommand } from '../../src/cli/browser.mjs';
import { openAutostart } from '../../src/cli/autostart.mjs';
import { VERSION } from '../../src/app/version.mjs';
import { fileLog } from '../../src/cli/run.mjs';
import { announce, findRunning, silent } from '../../src/server/running.mjs';
import { costwire, folder } from '../helpers/cli.mjs';
import { send } from '../helpers/server.mjs';

const ENTRY = path.resolve('bin', 'costwire.mjs');
const clean = (more) => ({ ...process.env, COSTWIRE_ENV_FILE: 'none', SYNC_INTERVAL_MINUTES: '0', NO_COLOR: '1', ...more });
/** Run the real program to its end. */
const real = (args, env = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, args, { env: clean(env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const got = { out: '', err: '' };
  child.stdout.on('data', (text) => { got.out += text; });
  child.stderr.on('data', (text) => { got.err += text; });
  child.on('close', (code) => resolve({ code, ...got }));
});

test('the real program: start in the background, find it, stop it', { timeout: 60_000 }, async (t) => {
  const dir = folder(t, 'run');
  const data = ['--data', dir];
  t.after(() => real([ENTRY, 'stop', ...data]));
  const started = await real([ENTRY, 'start', '--background', '--port', '0', ...data]);
  assert.equal(started.code, 0, started.err);
  const [, port] = /runs in the background at http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(started.out);
  assert.equal((await send(port, 'GET', '/api/v1/state')).json.demo, false);

  const note = await findRunning(dir);
  assert.equal(note.port, Number(port));
  assert.equal(note.url, `http://${note.host}:${port}`);
  // Only who can read the data folder may stop it.
  for (const headers of [{}, { 'x-costwire-key': 'x'.repeat(note.key.length) }, { 'x-costwire-key': 'short' }, { 'x-costwire-question': 'short' }]) {
    for (const method of ['GET', 'DELETE', 'POST']) assert.equal((await send(port, method, '/api/v1/running', { headers })).status, 404);
  }
  assert.equal((await send(port, 'DELETE', '/api/v1/running', { headers: { 'x-costwire-key': note.key, origin: 'https://evil.example' } })).status, 403);

  const [again, doctor] = await Promise.all([real([ENTRY, 'start', ...data]), real([ENTRY, 'doctor', ...data])]);
  assert.deepEqual([again.code, again.out], [0, `CostWire is already running at ${note.url}\n`]);
  assert.match(doctor.out, new RegExp(`Dashboard +running at ${note.url} since`));

  // After an update the old one goes on until it is stopped, and says which one it is.
  const file = path.join(dir, 'running.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version: '0.1.104' }));
  const older = await real([ENTRY, 'start', ...data]);
  assert.deepEqual([older.code, older.out], [0, `CostWire 0.1.104 is still running at ${note.url}\nTo use ${VERSION}, run "costwire stop" and start it again.\n`]);

  const stopped = await real([ENTRY, 'stop', ...data]);
  assert.deepEqual([stopped.code, stopped.out], [0, 'CostWire has stopped.\n']);
  assert.equal(existsSync(path.join(dir, 'running.json')), false);
  assert.equal(existsSync(path.join(dir, 'costwire.db-wal')), false, 'the data was put away');
  assert.match(readFileSync(path.join(dir, 'costwire.log'), 'utf8'), /CostWire dashboard: http.*\n.*Stopping/);
  assert.equal((await real([ENTRY, 'stop', ...data])).out, 'CostWire is not running.\n');
});

test('the real program: the commands of 0.1.0, and the demo without anything around it', { timeout: 60_000 }, async (t) => {
  const dir = folder(t, 'run');
  const [usage, report, bare] = await Promise.all([real(['src/cli.mjs']), real(['src/cli.mjs', 'report'], { COSTWIRE_DATA_DIR: path.join(dir, 'none') }), real([ENTRY, 'report', '--demo'])]);
  assert.match(usage.out, /^Usage: costwire \[command\]/m);
  assert.match(report.out, /^There is no data yet\./);
  assert.match(bare.out, /demo: every name and amount is invented/);
  assert.equal(bare.err, '', 'no warnings from Node either');
  assert.equal(existsSync(path.join(dir, 'none')), false);
});

test('a start that fails says why, also from the background', { timeout: 60_000 }, async (t) => {
  const dir = folder(t, 'run');
  const { createServer } = await import('node:http');
  const other = createServer((req, res) => res.end('hello'));
  await new Promise((resolve) => { other.listen(0, '127.0.0.1', resolve); });
  t.after(() => other.close());
  const { port } = other.address();
  const [front, back] = await Promise.all([real([ENTRY, '--port', String(port), '--data', path.join(dir, 'a')]), real([ENTRY, 'start', '--background', '--port', String(port), '--data', path.join(dir, 'b')])]);
  assert.deepEqual([front.code, back.code], [1, 1]);
  assert.match(front.err, new RegExp(`^Port ${port} is used by another program`));
  assert.match(back.err, new RegExp(`^CostWire did not start\\. It said:\\n.* Port ${port} is used by another program`));
  assert.match((await costwire(['start', '--port', 'http'], { dir })).err, /"http" is not a port/);
});

test('a note left behind by a crash is not believed', async (t) => {
  const dir = folder(t, 'run');
  const { forget } = announce(dir, { port: 9, host: 'localhost', version: '0' });
  if (process.platform !== 'win32') assert.equal(statSync(path.join(dir, 'running.json')).mode & 0o077, 0);
  assert.equal(await findRunning(dir), null);
  // Another one started since: its note is not taken away with ours.
  const later = announce(dir, { port: 10, host: 'localhost', version: '0' });
  forget();
  assert.equal(existsSync(path.join(dir, 'running.json')), true);
  later.forget();
  assert.equal(existsSync(path.join(dir, 'running.json')), false);
  writeFileSync(path.join(dir, 'running.json'), '{"port":"x"');
  assert.equal(await findRunning(dir), null);
  assert.equal(silent(dir), null);
});

test('another program on the port of a CostWire that crashed is not taken for it, and is told nothing', { timeout: 60_000 }, async (t) => {
  const { createServer } = await import('node:http');
  const dir = folder(t, 'run');
  const heard = [];
  // It agrees with everything, and says what a CostWire would say as far as it can know.
  const other = createServer((req, res) => {
    heard.push(JSON.stringify([req.method, req.url, req.headers]));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, needsToken: true, answer: req.headers['x-costwire-question'] ?? '' }));
  });
  await new Promise((resolve) => { other.listen(0, '127.0.0.1', resolve); });
  t.after(() => other.close());
  const { port } = other.address();
  announce(dir, { port, host: 'localhost', version: '0' });
  const { key, ...note } = JSON.parse(readFileSync(path.join(dir, 'running.json'), 'utf8'));
  assert.equal(await findRunning(dir), null);
  writeFileSync(path.join(dir, 'running.json'), JSON.stringify({ ...note, key, pid: 2 ** 30, url: 'file:///C:/Windows/System32/calc.exe' }));
  assert.equal((await costwire(['stop'], { dir })).out, 'CostWire is not running.\n');
  assert.match((await costwire(['doctor'], { dir })).out, /Dashboard +not running/);
  assert.ok(heard.length >= 3 && !heard.some((line) => line.includes(key)), 'the key stays here');

  // One that is still there and does not answer is not called "not running".
  writeFileSync(path.join(dir, 'running.json'), JSON.stringify({ ...note, key, pid: process.pid }));
  const stop = await costwire(['stop'], { dir });
  assert.deepEqual([stop.code, stop.out], [1, '']);
  assert.match(stop.err, new RegExp(`does not answer. It ran as process ${process.pid}`));
});

test('the log stops growing', (t) => {
  const file = path.join(folder(t, 'run'), 'logs', 'costwire.log');
  const write = fileLog(file);
  for (let i = 0; i < 30; i++) write('x'.repeat(100_000));
  assert.ok(statSync(file).size < 1_300_000 && statSync(`${file}.old`).size < 1_300_000);
});

// ---- Starting by itself ----------------------------------------------------------------------

const how = { command: '/opt/node 24/bin/node', args: ['/home/x/100% "costs"/bin/costwire.mjs', 'start', '--data', '/home/x/$data'], log: '/home/x/costwire.log' };

test('macOS gets a launch agent and Linux a service of the user', async (t) => {
  const home = folder(t, 'auto');
  const ran = [];
  const run = async (command, args) => { ran.push([command, ...args].join(' ')); return { code: 0, stdout: '', stderr: '' }; };
  const mac = openAutostart({ env: {}, platform: 'darwin', home, run, uid: 501 });
  assert.equal(mac.isOn(), false);
  await mac.on(how);
  const plist = readFileSync(mac.file, 'utf8');
  assert.match(plist, /<string>\/opt\/node 24\/bin\/node<\/string>\n *<string>\/home\/x\/100% "costs"\/bin\/costwire\.mjs<\/string>\n *<string>start<\/string>/);
  assert.match(plist, /<string>--no-open<\/string>/);
  assert.equal(await mac.stale(), true, 'there is no such program here');
  assert.equal(ran.at(-1), `launchctl bootstrap gui/501 ${mac.file}`);
  assert.equal(await mac.off(), true);
  assert.equal(mac.isOn(), false);

  ran.length = 0;
  const linux = openAutostart({ env: {}, platform: 'linux', home, run });
  await linux.on({ ...how, command: process.execPath.replaceAll('\\', '/') });
  const unit = readFileSync(linux.file, 'utf8');
  assert.match(unit, /^ExecStart=".*" "\/home\/x\/100%% \\"costs\\"\/bin\/costwire\.mjs" "start" "--data" "\/home\/x\/\$\$data" "--no-open"$/m);
  assert.equal(await linux.stale(), true, 'the program is here, but not the script');
  assert.deepEqual(ran, ['systemctl --user daemon-reload', 'systemctl --user enable --now costwire.service']);
  assert.equal(await linux.off(), true);
  assert.equal(await linux.off(), false);
});

test('it knows its own program again, whatever the folder is called', async (t) => {
  const home = folder(t, 'auto');
  const run = async () => ({ code: 0, stdout: '', stderr: '' });
  for (const platform of ['linux', 'darwin']) {
    const auto = openAutostart({ env: {}, platform, home, run, uid: 501 });
    // Windows does not allow the last two as names.
    for (const name of ['100% & more', "$HOME, it's 50%% off", 'plain', ...(process.platform === 'win32' ? [] : ['<costs> &amp; more', 'a "quoted" \\ name'])]) {
      const place = process.platform === 'win32' ? path.join(home, name).replaceAll('\\', '/') : path.join(home, name);
      mkdirSync(place, { recursive: true });
      const [program, script] = ['node', 'costwire.mjs'].map((file) => `${place}/${file}`);
      for (const file of [program, script]) writeFileSync(file, '');
      await auto.on({ command: program, args: [script, 'start', '--data', place], log: `${place}/log` });
      assert.equal(await auto.stale(), false, `${platform}: ${name}`);
      rmSync(script);
      assert.equal(await auto.stale(), true, `${platform}: ${name} without its script`);
    }
  }
});

test('a folder name that would write a line of its own is refused', async (t) => {
  const home = folder(t, 'auto');
  for (const platform of ['linux', 'darwin', 'win32']) {
    const ran = [];
    const auto = openAutostart({ env: { APPDATA: home }, platform, home, run: async (...all) => { ran.push(all); return { code: 0, stdout: '', stderr: '' }; }, uid: 501 });
    await assert.rejects(auto.on({ ...how, args: ['/x/costwire.mjs', 'start', '--data', '/x/a"\nExecStartPre=/bin/other'] }), /line break/);
    assert.deepEqual([ran.length, auto.isOn()], [0, false], platform);
  }
});

test('when the system refuses, nothing stays behind', async (t) => {
  const home = folder(t, 'auto');
  const missing = async () => { throw Object.assign(new Error('spawn systemctl ENOENT'), { code: 'ENOENT' }); };
  const { code, err } = await costwire(['autostart', 'on'], { dir: home, system: { platform: 'linux', home, run: missing } });
  assert.equal(code, 1);
  assert.equal(err, 'systemctl could not set it up: this computer does not have it.\n');
  assert.equal(openAutostart({ env: {}, platform: 'linux', home }).isOn(), false);
  const refused = async (command, args) => (args[0] === 'bootstrap' ? { code: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error\nTry again' } : { code: 0, stdout: '', stderr: '' });
  const mac = openAutostart({ env: {}, platform: 'darwin', home, run: refused, uid: 501 });
  await assert.rejects(mac.on(how), /^UserError: launchctl could not set it up: Bootstrap failed: 5: Input\/output error\.$/);
  assert.equal(mac.isOn(), false);
  assert.match((await costwire(['autostart', 'on'], { dir: home, system: { platform: 'aix' } })).err, /cannot start by itself on this system/);
  assert.match((await costwire(['autostart', 'maybe'], { dir: home, system: { platform: 'linux', home } })).err, /Choose on, off or status/);
});

test('Windows gets a shortcut that starts it minimized', { skip: process.platform !== 'win32' && 'only on Windows' }, async (t) => {
  // In a folder of the test, never in the real Startup folder.
  const APPDATA = folder(t, 'aüto');
  const env = { SystemRoot: process.env.SystemRoot, APPDATA };
  const auto = openAutostart({ env, platform: 'win32', home: APPDATA });
  assert.ok(auto.file.startsWith(APPDATA));
  await auto.on({ command: process.execPath, args: [ENTRY, 'start', '--data', 'C:\\My costs\\'], log: '' });
  const look = `$l = (New-Object -ComObject WScript.Shell).CreateShortcut([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(auto.file).toString('base64')}'))); $l.TargetPath; $l.Arguments; $l.WindowStyle`;
  const { stdout } = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(look, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  const quoted = /\s/.test(ENTRY) ? `"${ENTRY}"` : ENTRY;
  assert.deepEqual(stdout.trim().split(/\r?\n/), [process.execPath, `${quoted} start --data "C:\\My costs\\\\" --background`, '7']);
  assert.equal(await auto.off(), true);
  assert.equal(existsSync(auto.file), false);
});

test('Windows keeps every letter of a folder, and what it would change is refused', { skip: process.platform !== 'win32' && 'only on Windows' }, async (t) => {
  const APPDATA = path.join(folder(t, 'auto'), 'K\u0101ne \u6771\u4eac');
  const env = { SystemRoot: process.env.SystemRoot, APPDATA };
  const auto = openAutostart({ env, platform: 'win32', home: APPDATA });
  const script = path.join(APPDATA, '\u0141\u00f3d\u017a', 'costwire.mjs');
  mkdirSync(path.dirname(script), { recursive: true });
  writeFileSync(script, '');
  // Read back by the program that made it: with one letter changed it would refuse, or miss the script.
  await auto.on({ command: process.execPath, args: [script, 'start', '--data', path.dirname(script)], log: '' });
  assert.deepEqual([auto.isOn(), await auto.stale()], [true, false]);
  rmSync(script);
  assert.equal(await auto.stale(), true, 'the script is gone');
  await assert.rejects(auto.on({ command: process.execPath, args: [script, 'start', '--data', 'C:\\Costs of %NUMBER_OF_PROCESSORS% cores'], log: '' }), /in the place of %…%.*C:\\Costs of %NUMBER_OF_PROCESSORS% cores/);
  assert.equal(auto.isOn(), false);
});

// ---- The browser -------------------------------------------------------------------------------

test('the page opens in the default browser, or in a window of its own where one can do that', () => {
  const url = 'http://localhost:4321';
  const win = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
  assert.deepEqual(openCommand(url, { env: win, platform: 'win32' }).args, ['url.dll,FileProtocolHandler', url]);
  assert.deepEqual(openCommand(url, { env: {}, platform: 'darwin' }), { command: 'open', args: [url] });
  assert.deepEqual(openCommand(url, { env: { DISPLAY: ':0' }, platform: 'linux' }), { command: 'xdg-open', args: [url] });
  assert.equal(openCommand(url, { env: {}, platform: 'linux' }), null, 'a server without a screen');
  const edge = openCommand(url, { window: true, env: win, platform: 'win32', exists: (f) => f.includes('msedge') });
  assert.match(edge.command, /Edge.Application.msedge\.exe$/);
  assert.deepEqual(edge.args, [`--app=${url}`]);
  assert.equal(openCommand(url, { window: true, env: {}, platform: 'linux', inPath: (n) => n === 'chromium' }).command, 'chromium');
  assert.equal(openCommand(url, { window: true, env: win, platform: 'win32', exists: () => false }), null);
  // Over SSH it would open on the wrong computer.
  assert.deepEqual([{}, { SSH_CONNECTION: '1' }, { CI: 'true' }].map((env) => hasScreen({ interactive: true }, env)), [true, false, false]);
  assert.equal(hasScreen({ interactive: false }, {}), false);
});
