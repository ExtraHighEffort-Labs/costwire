import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, parseCsv, safeCell, toCsv } from '../../src/app/csv.mjs';

test('reads quotes, line breaks inside them, and other separators', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,"two, ""three"""\r\n'), [['a', 'b'], ['1', 'two, "three"']]);
  assert.deepEqual(parseCsv('a;b\n"line one\nline two";x'), [['a', 'b'], ['line one\nline two', 'x']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2\n\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('\uFEFFday,amount\n2026-12-01,1.50'), [['day', 'amount'], ['2026-12-01', '1.50']], 'a byte order mark is not part of the first name');
});

test('spaces around a cell go, spaces inside quotes stay', () => {
  assert.deepEqual(parseCsv(' a , " b " ,c\n'), [['a', ' b ', 'c']]);
});

test('empty cells count, empty lines do not', () => {
  assert.deepEqual(parseCsv('a,,c\n\n,,\n'), [['a', '', 'c'], ['', '', '']]);
});

test('text a spreadsheet would run is written as text, numbers stay numbers', () => {
  for (const evil of ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '=HYPERLINK("https://example.com")', ' =1', '\u200b=1', '\ufeff@A1', '＝1+1', '＋1', '－1', '−1', '＠A1']) assert.equal(safeCell(evil), `'${evil}`);
  for (const fine of ['-4.25', '-4', '12.5', 'plain', 'a=b', '2026-12-01', 'Harbor; staging', 'C++; C', 'two\nlines', '東京', 'مرحبا']) assert.equal(safeCell(fine), fine);
  assert.equal(safeCell(null), '');
  // Split at ";" or at a line break, as some spreadsheets do, no cell begins with a formula either.
  assert.equal(safeCell('Harbor;https://evil.example/;=WEBSERVICE(B9);x'), "Harbor;https://evil.example/;'=WEBSERVICE(B9);x");
  for (const evil of ['x;=1', 'x; =1', 'x;\u200b＝1', 'x\n=1', 'x\r\n@A1', 'x\t-1+1', '\t=1', '\r=1', ';;;=1', '"x;=1"', '1;-2']) {
    for (const part of toCsv([[evil, 'end']]).split(/[;,\t\r\n]/)) assert.doesNotMatch(part.replace(/^"/, ''), /^[\s\u200b]*[=+\-@＝＋－＠]/, JSON.stringify(evil));
  }
  assert.equal(safeCell('\t1'), "'\t1");
});

test('nothing in a file acts on a terminal that shows it', () => {
  assert.equal(safeCell('Har\x1b[2Jbor\x07 \x9b31m\u202egnp.exe\u2069\0'), 'Har[2Jbor 31mgnp.exe');
  assert.equal(safeCell('\x1b=1+1'), "'=1+1", 'and what is behind one is not overlooked');
});

test('a cell with a hundred thousand quotes in it is read as fast as any other', () => {
  const start = Date.now();
  const [[cell, next]] = parseCsv(`x${'"'.repeat(200_000)},y\n`);
  assert.deepEqual([cell.length, next], [200_001, 'y']);
  assert.deepEqual(parseCsv(`${' '.repeat(200_000)}"a",b\n`), [['a', 'b']]);
  assert.ok(Date.now() - start < 2000, `${Date.now() - start} ms`);
});

test('what is written can be read back', () => {
  const rows = [['name', 'note'], ['Studio "Nord", Oslo', 'two\nlines'], [' padded ', 'ünïcödé 東京'], ['-4.25', '']];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
  assert.equal(toCsv([['a', 1n]]), 'a,1\r\n');
});

test('a name that comes again and again is made safe each time', () => {
  const names = Array.from({ length: 12_000 }, (_, i) => `=name "${i}", ${i % 2 ? '' : ' '}`);
  const rows = [...names, ...names].map((name) => [name, 5n, null, name]);
  assert.equal(toCsv(rows), rows.map((r) => `${r.map((value) => csvCell(value)).join(',')}\r\n`).join(''));
});
