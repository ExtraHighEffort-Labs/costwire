// Files of a package on npm, checked against the hash that is written down here in the project.

import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

/**
 * @param {string} name
 * @param {[string, string]} which  its version, and what npm calls its integrity
 * @returns {Promise<{ version: string, bytes: (file: string) => Buffer, get: (file: string) => string }>}
 */
export async function packageFiles(name, [version, integrity]) {
  const res = await fetch(`https://registry.npmjs.org/${name}/-/${name.replace(/^.*\//, '')}-${version}.tgz`);
  if (!res.ok) throw new Error(`${name} ${version}: the registry answered ${res.status}`);
  const packed = Buffer.from(await res.arrayBuffer());
  const hash = `sha512-${createHash('sha512').update(packed).digest('base64')}`;
  if (hash !== integrity) throw new Error(`${name} ${version} is not the file it should be: ${hash}`);
  const tar = gunzipSync(packed);
  const out = new Map();
  const text = (at, length) => tar.toString('utf8', at, at + length).replace(/\0.*$/s, '');
  for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
    const size = parseInt(text(at + 124, 12), 8);
    const prefix = text(at + 345, 155);
    out.set(`${prefix ? `${prefix}/` : ''}${text(at, 100)}`.replace(/^package\//, ''), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const bytes = (file) => {
    if (!out.has(file)) throw new Error(`${name} has no ${file}`);
    return out.get(file);
  };
  return { version, bytes, get: (file) => bytes(file).toString('utf8') };
}
