// The demo on the website is this program, with small files in place of what Node does. Node is
// here to compare them with.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { program } from '../../scripts/demo-site/program.mjs';

const FOLDER = path.resolve(import.meta.dirname, '..', '..', 'scripts', 'demo-site');
const NodeBuffer = Buffer;
const node = { Buffer, process };
await import('../../scripts/demo-site/globals.js');
const browser = { Buffer: globalThis.Buffer, process: globalThis.process };
Object.assign(globalThis, node);
/** Runs something with what a browser would have. */
const inBrowser = (run) => {
  Object.assign(globalThis, browser);
  try {
    return run();
  } finally {
    Object.assign(globalThis, node);
  }
};
const standIn = await import('../../scripts/demo-site/node/crypto.js');
const { default: slashes } = await import('../../scripts/demo-site/node/path.js');

test('everything the program takes from Node has a file in its place', () => {
  const { files, standIns } = program('server/server.mjs', 'demo/demo.mjs');
  assert.ok(files.size > 80 && files.has('providers/index.mjs') && !files.has('server.mjs') && !files.has('cli.mjs'), `${files.size} files`);
  const offered = new Map([...standIns].map((name) => {
    const text = readFileSync(path.join(FOLDER, name), 'utf8');
    const names = [...text.matchAll(/^export (?:const|function|class) (\w+)/gm)].map(([, one]) => one);
    for (const [, list] of text.matchAll(/^export \{ (.+) \}/gm)) names.push(...list.split(', ').map((one) => one.split(' as ').at(-1)));
    return [name, new Set(/^export default /m.test(text) ? [...names, 'default'] : names)];
  }));
  let asked = 0;
  for (const [name, text] of files) {
    assert.doesNotMatch(text, /(?:from|import) '(?:node:|\w)|import\('(?:node:|\w)/, `${name} still asks Node`);
    for (const [, what, where] of text.matchAll(/^import (.+?) from '[./]*(node\/[\w-]+\.js)'/gm)) {
      const own = /^\w+/.exec(what) ? ['default'] : [];
      const names = /\{ (.+) \}/.exec(what)?.[1].split(', ').map((one) => one.split(' as ')[0]) ?? [];
      for (const one of [...own, ...names]) {
        assert.ok(offered.get(where).has(one), `${name} asks for ${one}, which ${where} does not have`);
        asked++;
      }
    }
  }
  assert.ok(asked > 20, `${asked} names`);
});

test('what the program asks of a database, the one in its place can do', () => {
  const { files } = program('server/server.mjs', 'demo/demo.mjs');
  const text = [...files.values()].join('\n');
  const standIn = readFileSync(path.join(FOLDER, 'node/sqlite.js'), 'utf8');
  const asked = [DatabaseSync, StatementSync].flatMap((made) => Object.getOwnPropertyNames(made.prototype))
    .filter((name) => new RegExp(`\\b(?:db|statement|prepare\\(.*\\))\\.${name}\\(`).test(text));
  assert.ok(asked.length >= 6 && asked.includes('setReturnArrays'), asked.join(' '));
  for (const name of asked) assert.match(standIn, new RegExp(`^  (?:\\* )?${name}\\(`, 'm'), `node/sqlite.js has no ${name}`);
});

test('the guard of the demo answers everything the server asks a guard', () => {
  const { files } = program('server/server.mjs', 'demo/demo.mjs');
  const asked = new Set([...files.get('server/server.mjs').matchAll(/(?<![\w/])guard\.(\w+)/g)].map(([, name]) => name));
  assert.ok(asked.has('refusal') && asked.has('closed'), [...asked].join(' '));
  const [, given] = /guard: \{ (.+) \},\n/.exec(readFileSync(path.join(FOLDER, 'server.js'), 'utf8'));
  for (const name of asked) assert.match(given, new RegExp(`(?:^|, )${name}: `), `server.js gives the server a guard without ${name}`);
});

test('codes and random names are what Node makes them', () => {
  for (const length of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 1000, 70_000]) {
    const bytes = crypto.randomBytes(length);
    const wanted = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(inBrowser(() => standIn.createHash('sha256').update(new Uint8Array(bytes)).digest('hex')), wanted, `${length} bytes`);
    for (const key of ['', 'key', 'k'.repeat(64), 'k'.repeat(200)]) {
      assert.equal(
        inBrowser(() => standIn.createHmac('sha256', key).update(new Uint8Array(bytes)).digest('hex')),
        crypto.createHmac('sha256', key).update(bytes).digest('hex'), `${length} bytes with a key of ${key.length}`);
    }
  }
  assert.equal(inBrowser(() => standIn.createHash('sha256').update('Zürich ').update('✓').digest('base64url')), crypto.createHash('sha256').update('Zürich ✓').digest('base64url'));
  const ids = inBrowser(() => Array.from({ length: 200 }, () => standIn.randomUUID()));
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(new Set(ids).size, ids.length);
  assert.throws(() => standIn.createHash('md5'), /no md5/);
});

test('text and bytes turn into each other as in Node', () => {
  const words = ['', 'a', 'ab', 'abc', 'Zürich ✓ 日本 🙂', 'x'.repeat(70_000)];
  for (const text of words) {
    for (const encoding of ['utf8', 'hex', 'base64', 'base64url']) {
      const written = NodeBuffer.from(text).toString(encoding);
      assert.equal(inBrowser(() => globalThis.Buffer.from(text).toString(encoding)), written, encoding);
      assert.equal(inBrowser(() => globalThis.Buffer.from(written, encoding).toString()), text, encoding);
    }
    assert.equal(inBrowser(() => globalThis.Buffer.byteLength(text)), NodeBuffer.byteLength(text));
  }
  assert.equal(inBrowser(() => globalThis.Buffer.concat(words.map((text) => globalThis.Buffer.from(text))).toString()), words.join(''));
});

test('paths are those of Node on a system with slashes', () => {
  for (const parts of [['/a', 'b'], ['/a/b', '..', 'c.mjs'], ['/a/', './b//c'], ['/'], ['/a', '../../..']]) assert.equal(slashes.join(...parts), path.posix.join(...parts));
  for (const file of ['/a/b.mjs', '/a', '/']) assert.deepEqual([slashes.dirname(file), slashes.basename(file)], [path.posix.dirname(file), path.posix.basename(file)]);
});
