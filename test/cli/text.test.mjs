import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, bytes, clip, plain, stamp, table, width, wrap } from '../../src/cli/text.mjs';

test('a name cannot act on the terminal it is printed in', () => {
  assert.equal(plain('Harbor\u001b[2J\u001b]0;owned\u0007'), 'Harbor [2J ]0;owned');
  assert.equal(plain('two\r\nlines\ttab\u009b31m'), 'two lines tab 31m');
  assert.equal(plain('abc\u202Edcba\u2066x'), 'abcdcbax', 'marks that turn text around are taken out');
  assert.equal(plain('Größe 数据 🚀'), 'Größe 数据 🚀');
  assert.equal(plain(null), '');
  assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(table([{ name: 'A\u001b[31m' }], [['x\u001b[0m']]).replaceAll('\n', '')));
});

test('width counts what is seen: wide letters as two, combined ones once', () => {
  assert.deepEqual(['abc', 'é', 'e\u0301', '数据', '🚀', '👩‍💻', 'ｗ', ''].map(width), [3, 1, 1, 4, 2, 2, 2, 0]);
  assert.equal(clip('Harbor project', 8), 'Harbor…');
  assert.equal(clip('数据分析平台', 7), '数据分…');
  assert.equal(clip('exact', 5), 'exact');
});

test('columns line up, whatever is in them', () => {
  const text = table([{ name: 'Project' }, { name: 'Cost', right: true }], [['数据', '$1.00'], ['Harbor', '$1,234.50']], { totals: [['Total', '$1,235.50']] });
  assert.deepEqual(text.split('\n'), [
    'Project        Cost',
    '-------   ---------',
    '数据          $1.00',
    'Harbor    $1,234.50',
    '-------   ---------',
    'Total     $1,235.50',
  ]);
});

test('a table that is too wide shortens names and never an amount', () => {
  const rows = [['A very long project name that goes on', 'an equally long note about it', '$1,234,567.89']];
  const text = table([{ name: 'Project' }, { name: 'Note' }, { name: 'Cost', right: true }], rows, { limit: 50 });
  assert.ok(text.split('\n').every((l) => width(l) <= 50), text);
  assert.match(text, /\$1,234,567\.89$/m);
  assert.match(text, /A very.*…/);
  // Nothing left to take away: it stays wide rather than losing a number.
  assert.match(table([{ name: 'P' }, { name: 'Cost', right: true }], [['x', '$1,234,567.89']], { limit: 5 }), /\$1,234,567\.89/);
});

test('text is broken between words and moved in', () => {
  assert.equal(wrap('one two three four five', 13, 2), 'one two three\n  four five');
  assert.equal(wrap('averylongwordthatdoesnotfit x', 10), 'averylongwordthatdoesnotfit\nx');
  assert.equal(wrap('', 10), '');
});

test('times and sizes in words', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const cases = [['2026-12-10T12:00:00Z', 'just now'], ['2026-12-10T11:59:00Z', '1 minute ago'], ['2026-12-10T10:31:00Z', '89 minutes ago'], ['2026-12-10T10:00:00Z', '2 hours ago'], ['2026-12-07T12:00:00Z', '3 days ago'], ['2026-12-10T12:05:00Z', 'just now']];
  for (const [iso, text] of cases) assert.equal(ago(iso, now), text);
  assert.equal(stamp('2026-12-10T03:40:00.000Z'), '2026-12-10 03:40');
  assert.equal(stamp(null), '—');
  assert.deepEqual([100, 245_760, 5_500_000].map(bytes), ['1 KB', '240 KB', '5.2 MB']);
});
