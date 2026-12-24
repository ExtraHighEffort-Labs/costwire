// The real program, started the way people start it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { send } from '../helpers/server.mjs';

const ROOT = path.resolve('.');

/** What a test has to put back, last thing first: a program stops before its folder goes. */
function undoing(t) {
  const steps = [];
  t.after(async () => {
    for (const step of steps.reverse()) await step();
  });
  return (step) => steps.push(step);
}

/** Start `node <entry>` and wait for the line that says where it listens. */
async function start(undo, entry, env) {
  const child = spawn(process.execPath, [entry], { cwd: tmpdir(), env: { ...process.env, COSTWIRE_ENV_FILE: 'none', SYNC_INTERVAL_MINUTES: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8').on('data', (text) => { out.stdout += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => { out.stderr += text; });
  const exited = new Promise((resolve) => { child.once('exit', (code, signal) => resolve({ code, signal })); });
  undo(async () => {
    if (child.exitCode === null) child.kill();
    await exited;
  });
  const port = await new Promise((resolve, reject) => {
    const look = () => {
      const found = /CostWire dashboard: http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(out.stdout);
      if (found) resolve(Number(found[1]));
    };
    child.stdout.on('data', look);
    exited.then(({ code }) => reject(new Error(`it stopped with ${code}\n${out.stdout}\n${out.stderr}`)));
  });
  return { child, out, exited, port, get: (target, headers) => send(port, 'GET', target, { headers }) };
}

const folder = (undo, name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `costwire-${name}-`));
  undo(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
};

test('starts through a linked folder on a free port, and a read-only one writes nothing', { timeout: 60_000 }, async (t) => {
  // Node resolves links for the main module, so a program reached through one could take itself
  // for an import and never start. A junction needs no special rights on Windows.
  const undo = undoing(t);
  const tmp = folder(undo, 'link');
  const link = path.join(tmp, 'src-link');
  symlinkSync(path.join(ROOT, 'src'), link, process.platform === 'win32' ? 'junction' : 'dir');
  undo(() => unlinkSync(link)); // the link, never what it points at
  const dataDir = path.join(tmp, 'data');
  mkdirSync(dataDir);

  const s = await start(undo, path.join(link, 'server.mjs'), { PORT: '0', COSTWIRE_READONLY: '1', COSTWIRE_DATA_DIR: dataDir });
  const { json } = await s.get('/api/overview');
  assert.equal(json.readOnly, true);
  assert.equal((await s.get('/api/v1/state')).json.demo, false);
  assert.equal((await s.get('/demo/api/v1/state')).json.demo, true);
  assert.equal((await send(s.port, 'POST', '/demo/api/v1/projects', { body: { name: 'Mine' } })).status, 403);
  assert.deepEqual(readdirSync(dataDir), []);

  // What the page is made of.
  const icon = await s.get('/icon.svg');
  assert.deepEqual([icon.status, icon.headers['content-type']], [200, 'image/svg+xml']);
  const png = await s.get('/apple-touch-icon.png');
  assert.deepEqual([png.status, png.headers['content-type'], png.raw.subarray(1, 4).toString()], [200, 'image/png', 'PNG']);
  for (const name of ['manrope-latin', 'manrope-latin-ext']) {
    const font = await s.get(`/fonts/${name}.woff2`);
    assert.deepEqual([font.status, font.headers['content-type'], font.raw.subarray(0, 4).toString()], [200, 'font/woff2', 'wOF2']);
    assert.match(font.headers['cache-control'], /immutable/);
  }
  const page = await s.get('/');
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.equal((await s.get('/projects')).text, page.text);
});

test('says so when it is running already, and when the port is not one', { timeout: 60_000 }, async (t) => {
  const undo = undoing(t);
  const dataDir = folder(undo, 'twice');
  const entry = path.join(ROOT, 'src', 'server.mjs');
  const first = await start(undo, entry, { PORT: '0', COSTWIRE_DATA_DIR: dataDir });
  assert.deepEqual(readdirSync(dataDir).filter((f) => f.endsWith('.db')), ['costwire.db']);
  await assert.rejects(start(undo, entry, { PORT: String(first.port), COSTWIRE_DATA_DIR: dataDir }), new RegExp(`it stopped with 1\\s+CostWire is already running at http://localhost:${first.port}`));
  await assert.rejects(start(undo, entry, { PORT: 'http', COSTWIRE_DATA_DIR: dataDir }), /"http" is not a port/);

  // Windows has no way to ask another program to finish. Elsewhere it closes its files and leaves.
  if (process.platform === 'win32') return;
  first.child.kill('SIGTERM');
  assert.deepEqual(await first.exited, { code: 0, signal: null });
  assert.deepEqual(readdirSync(dataDir).filter((f) => f.includes('costwire.db')), ['costwire.db'], 'no log files left behind');
});
