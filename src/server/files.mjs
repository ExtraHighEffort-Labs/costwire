// The files of the page. Only what is in its folder is served, and the few modules the page shares
// with the server: a request is looked up in a list of known files and never turned into a path.
//
// All of them are read when CostWire starts, and never again. An update puts a new page on the disk
// while the old CostWire may still be running, and the new page would not understand its answers.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
const SMALL = 1024;

// Amounts, dates and files are read by one piece of code, whether a program or a browser does it.
const SHARED = ['money.mjs', 'units.mjs', 'days.mjs', 'text.mjs', 'simulation.mjs'].map((name) => [`/engine/${name}`, fileURLToPath(new URL(`../engine/${name}`, import.meta.url))]);

/**
 * @param {string} root  the folder of the page
 * @param {object} [options]
 * @param {[string, string][]} [options.shared]  other files, as [address, file]
 * @param {boolean} [options.live]  read a file each time it is asked for: for working on the page
 */
export function openFiles(root, { shared = SHARED, live = false } = {}) {
  const list = () => {
    const own = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
      const file = path.join(f.parentPath, f.name);
      return [`/${path.relative(root, file).split(path.sep).join('/')}`, file];
    });
    return new Map([...shared, ...own].filter(([, file]) => TYPES[path.extname(file)]));
  };
  const read = (file) => {
    const body = readFileSync(file);
    return { type: TYPES[path.extname(file)], body, etag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`, packed: {} };
  };
  const known = live ? null : new Map([...list()].map(([url, file]) => [url, read(file)]));

  /** A file with its content. */
  function load(url) {
    if (known) return known.get(url) ?? null;
    const file = list().get(url);
    return file ? read(file) : null;
  }

  const pack = (entry, accepted) => {
    if (entry.body.length < SMALL || !/text|json|svg/.test(entry.type)) return [entry.body, null];
    const way = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null;
    if (!way) return [entry.body, null];
    entry.packed[way] ??= way === 'br' ? brotliCompressSync(entry.body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : gzipSync(entry.body);
    return [entry.packed[way], way];
  };

  return {
    has: (url) => load(url) !== null,
    /** Send a file. Returns false when there is none by that name. */
    send(req, res, url, headers) {
      const entry = load(url);
      if (!entry) return false;
      const [body, encoding] = pack(entry, String(req.headers['accept-encoding'] ?? ''));
      const shared = {
        ...headers, 'content-type': entry.type, etag: entry.etag, vary: 'accept-encoding',
        // Fonts never change under the same name. Everything else is asked for again and answered with "same as before".
        'cache-control': entry.type === 'font/woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
      };
      if (req.headers['if-none-match'] === entry.etag) {
        res.writeHead(304, shared).end();
        return true;
      }
      res.writeHead(200, { ...shared, 'content-length': body.length, ...(encoding ? { 'content-encoding': encoding } : {}) });
      res.end(body);
      return true;
    },
  };
}
