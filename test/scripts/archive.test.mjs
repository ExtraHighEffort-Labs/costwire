// The archives CostWire is handed out in, written and read without any program but Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readTarGz, readZip, writeTarGz, writeZip } from '../../scripts/archive.mjs';

const TIME = new Date('2026-12-23T10:20:31Z');
const FILES = [
  { name: 'CostWire/start', data: Buffer.from('#!/bin/sh\necho hello\n'), mode: 0o755 },
  { name: 'CostWire/app/long.txt', data: Buffer.from('the same words again and again '.repeat(400)), mode: 0o644 },
  { name: 'CostWire/app/empty', data: Buffer.alloc(0), mode: 0o644 },
  { name: 'CostWire/app/bytes', data: Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 167) & 255)), mode: 0o644 },
];
const plain = (entries) => [...entries].map((e) => [e.name, e.mode.toString(8), e.read().toString('latin1')]);
const wanted = FILES.map((f) => [f.name, f.mode.toString(8), f.data.toString('latin1')]);

for (const [kind, write, read] of [['zip', writeZip, readZip], ['tar.gz', writeTarGz, readTarGz]]) {
  test(`${kind}: what goes in comes out, and packing twice gives the same bytes`, () => {
    const packed = write(FILES, TIME);
    assert.deepEqual(plain(read(packed)), wanted);
    assert.ok(packed.equals(write(FILES, TIME)));
    assert.ok(packed.length < FILES[1].data.length, 'and it is smaller');
  });

  test(`${kind}: the tar of this system reads it too`, (t) => {
    // The one of Windows reads both. GNU tar, which Git brings to Windows, knows no zip.
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const dir = mkdtempSync(path.join(tmpdir(), 'costwire-archive-'));
    t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const file = path.join(dir, `a.${kind}`);
    writeFileSync(file, write(FILES, TIME));
    const program = kind === 'zip' && process.platform !== 'win32' ? ['unzip', ['-q', file, '-d', dir]] : [tar, ['-xf', file, '-C', dir]];
    const done = spawnSync(...program, { encoding: 'utf8', timeout: 20_000 });
    if (done.error?.code === 'ENOENT') return t.skip(`there is no ${program[0]} here`);
    assert.equal(done.status, 0, done.stderr);
    for (const f of FILES) {
      const out = path.join(dir, f.name);
      assert.ok(readFileSync(out).equals(f.data), f.name);
      if (process.platform !== 'win32') assert.equal(statSync(out).mode & 0o777, f.mode, f.name);
    }
    return undefined;
  });
}

test('zip: a damaged file is noticed, and so is something else', () => {
  const packed = writeZip([{ name: 'a', data: Buffer.from([1, 2, 3, 4]), mode: 0o644 }], TIME);
  packed[4 + 26 + 1] ^= 1; // its first byte: too short to be packed, it is stored as it is
  assert.throws(() => plain(readZip(packed)), /a is damaged/);
  assert.throws(() => plain(readZip(Buffer.from('hello'))), /not a zip/);
});

test('tar: a name that does not fit stops the packing instead of being cut', () => {
  assert.throws(() => writeTarGz([{ name: 'x'.repeat(101), data: Buffer.alloc(0), mode: 0o644 }], TIME), /too long/);
  // Its times are those it was given, not of now.
  const head = gunzipSync(writeTarGz(FILES, TIME)).toString('latin1', 136, 147);
  assert.equal(Number.parseInt(head, 8), TIME.getTime() / 1000);
});
