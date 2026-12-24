// A real server on a free port, and a client that can lie about where it comes from.

import { request } from 'node:http';
import path from 'node:path';
import { openFiles } from '../../src/server/files.mjs';
import { openGuard } from '../../src/server/guard.mjs';
import { createHandler, listen } from '../../src/server/server.mjs';

const PUBLIC = path.resolve('public');

/** @returns {Promise<{ url: string, port: number, errors: Error[], send: Function, close: () => Promise<void> }>} */
export async function serveApp(app, { token = null, extra, tailnet, demo = null, root = PUBLIC, keep, frames } = {}) {
  const local = new Set();
  const errors = [];
  const handler = createHandler({ app, guard: openGuard({ local, extra, tailnet, token, keep }), files: openFiles(root), demo, frames, log: (err) => errors.push(err) });
  const bound = await listen(handler, { port: 0, local });
  const url = `http://127.0.0.1:${bound.port}`;
  return { url, port: bound.port, errors, close: bound.close, send: (method, target, options) => send(bound.port, method, target, options) };
}

/**
 * A raw request: unlike fetch it can send any Host, Origin or Sec-Fetch-Site.
 * An object as body is sent as JSON.
 */
export function send(port, method, target, { headers = {}, body, host = '127.0.0.1' } = {}) {
  const json = body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body);
  const bytes = body === undefined ? null : json ? JSON.stringify(body) : body;
  return new Promise((resolve, reject) => {
    const req = request({ host, port, method, path: target, headers: { ...(json || method !== 'GET' ? { 'content-type': 'application/json' } : {}), ...(bytes ? { 'content-length': Buffer.byteLength(bytes) } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        let data = null;
        if (/json/.test(res.headers['content-type'] ?? '') && !res.headers['content-encoding'] && text) data = JSON.parse(text);
        resolve({ status: res.statusCode, headers: res.headers, raw, text, json: data });
      });
    });
    req.on('error', reject);
    if (bytes) req.write(bytes);
    req.end();
  });
}
