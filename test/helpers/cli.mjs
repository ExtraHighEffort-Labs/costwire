// Runs a costwire command inside the test, with a terminal made of strings.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { main } from '../../src/cli/main.mjs';
import { openDemo } from '../../src/demo/demo.mjs';
import { openSecrets } from '../../src/secrets/index.mjs';
import { reply, transport } from './provider.mjs';
import { fakeTools } from './tools.mjs';
import './app.mjs'; // knows the invented providers "orbit" and "wallet"

export function folder(t, name = 'cli') {
  const dir = mkdtempSync(path.join(tmpdir(), `costwire-${name}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** A keyring that lives in a Map, `kept`. `tools.locked = true` locks it. */
export function keyring(dataDir, env = {}) {
  const tools = fakeTools();
  return Object.assign(openSecrets({ dataDir, env, platform: 'linux', run: tools.run }), { tools, kept: tools.kept });
}

// Making up the demo takes most of the time of a command that shows it, so tests share one.
const demos = new Map();
function sharedDemo(options) {
  if (!demos.has(options.now)) demos.set(options.now, Object.assign(openDemo(options), { close: async () => {} }));
  return demos.get(options.now);
}

/**
 * @param {string[]} argv
 * @param {{ dir?: string, env?: object, now?: string, answers?: Record<string, object>, say?: string[], columns?: number, secrets?: object }} [options]
 *   answers: what the invented provider "orbit" says to each key. say: what is typed when asked
 * @returns {Promise<{ code: number, out: string, err: string, asked: string[] }>}
 */
export async function costwire(argv, { dir, env = {}, now = '2026-12-10T12:00:00Z', answers = {}, say = null, columns = Infinity, secrets, system } = {}) {
  const got = { out: '', err: '', asked: [] };
  const io = {
    interactive: say !== null,
    columns,
    print: (text = '') => { got.out += `${text}\n`; },
    warn: (text) => { got.err += `${text}\n`; },
    paint: (style, text) => text,
    ask: async (question) => { got.asked.push(question); return say.shift() ?? ''; },
  };
  const said = (call) => answers[call.headers.authorization.replace('Bearer ', '')] ?? reply(401, { error: 'no such key' });
  const send = transport([
    ['GET https://api.orbit.example/me', (call) => said(call).identity ?? said(call)],
    ['GET https://api.orbit.example/costs', (call) => { const { identity, ...rest } = said(call); return rest.status ? said(call) : rest; }],
  ]);
  const all = { COSTWIRE_ENV_FILE: 'none', ...(dir ? { COSTWIRE_DATA_DIR: dir } : {}), ...env };
  const code = await main(argv, { io, env: all, openDemo: sharedDemo, more: { now: () => new Date(now), transport: send, wait: async () => {}, projectsFile: path.join(dir ?? '', 'projects.json'), ...(secrets ? { secrets } : {}) }, system });
  return { code, ...got };
}
