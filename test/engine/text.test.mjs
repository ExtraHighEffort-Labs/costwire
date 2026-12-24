import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeText } from '../../src/engine/text.mjs';

test('a file reads the same however the program that saved it writes letters', () => {
  const line = 'Größe;4,51 €\n';
  assert.equal(decodeText(Buffer.from(line, 'utf8')), line);
  assert.equal(decodeText(Buffer.from(`\uFEFF${line}`, 'utf8')), line, 'the mark in front is not part of the first column');
  assert.equal(decodeText(Buffer.from(`\uFEFF${line}`, 'utf16le')), line);
  assert.equal(decodeText(Buffer.from(`\uFEFF${line}`, 'utf16le').swap16()), line);
  assert.equal(decodeText(Buffer.from('Gr\xf6\xdfe;4,51 \x80\n', 'latin1')), line);
});

test('the old Windows code page, sign by sign', () => {
  // From the table of the Unicode Consortium for code page 1252. Its five empty places stay as they are.
  const table = {
    0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d,
    0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
  };
  for (let byte = 0x80; byte <= 0xff; byte += 1) {
    assert.equal(decodeText(Uint8Array.of(byte, 0x3b)).codePointAt(0), table[byte] ?? byte, `0x${byte.toString(16)}`);
  }
});
