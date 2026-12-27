// Private stdio only. No HTTP listener, configuration discovery, startup adoption or sync.
import { once } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { openApp } from '../app/context.mjs';
import { UserError } from '../app/errors.mjs';
import { session } from './session.mjs';

export async function serveStdio(handle, input, output) {
  const limit = 128 * 1024;
  let line = '', tooLong = false;
  input.setEncoding('utf8');
  for await (const data of input) {
    let start = 0;
    while (start < data.length) {
      const end = data.indexOf('\n', start);
      if (!tooLong) {
        line += data.slice(start, end === -1 ? undefined : end);
        tooLong = line.length > limit;
      }
      if (end === -1) break;
      if (line.trim() || tooLong) {
        let response;
        try { response = handle(JSON.parse(tooLong ? '' : line)); }
        catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid or oversized message' } }; }
        if (response && !output.write(JSON.stringify(response) + '\n')) await once(output, 'drain');
      }
      start = end + 1;
      line = '';
      tooLong = false;
    }
  }
}

export async function mcp({ values }) {
  if (!values.data || !values.permissions) throw new UserError('Specify --data FOLDER and --permissions FILE explicitly.');
  const dataDir = path.resolve(values.data);
  if (!existsSync(path.join(dataDir, 'costwire.db'))) throw new UserError('Open the database in CostWire before starting MCP.');
  const app = openApp({ dataDir, readOnly: true, env: {}, secrets: Object.freeze({}), transport: () => { throw new Error('Offline'); } });
  try {
    let handle;
    try {
      const info = statSync(values.permissions);
      if (!info.isFile() || info.size > 65536) throw new Error();
      handle = session(app, JSON.parse(readFileSync(values.permissions, 'utf8')));
    } catch { throw new UserError('Supply a valid permissions file with explicit project IDs and allowed tools.'); }
    await serveStdio(handle, process.stdin, process.stdout);
    return 0;
  } finally { await app.close(); }
}
