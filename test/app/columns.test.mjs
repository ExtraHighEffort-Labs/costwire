// Reading tables nobody described. Every file here is made up, in the shape real exports have.

import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyOfName, guessColumns, guessDayFirst, guessDecimal, kindOfColumn, readAmount, readDay, readTable } from '../../src/app/columns.mjs';
import { toDecimal } from '../../src/engine/money.mjs';

const amount = (text, decimal) => {
  const read = readAmount(text, decimal);
  return read && [toDecimal(read.amount), read.unit];
};
const picked = (text) => {
  const { columns } = readTable(text);
  return Object.fromEntries(Object.entries(guessColumns(columns)).map(([role, at]) => [role, at === null ? null : columns[at].name]));
};

test('days are understood however they are written', () => {
  for (const text of ['2026-12-03', '2026/12/3', '2026.12.03', '20261203', '3.12.2026', '03.12.26', '3 Dec 2026', '3-Dec-2026', '03 December 2026', 'Dec 3, 2026', 'December 3rd, 2026', 'Thu, Dec 3 2026', '2026-12-03T23:59:59', '2026-12-03 10:00:00']) assert.equal(readDay(text), '2026-12-03', text);
  assert.equal(readDay('12/03/2026'), '2026-12-03');
  assert.equal(readDay('12/03/2026', { dayFirst: true }), '2026-03-12');
  assert.equal(readDay('03-12-26', { dayFirst: true }), '2026-12-03');
  // Days here are days in UTC.
  assert.equal(readDay('2026-12-03T23:30:00-05:00'), '2026-12-04');
  assert.equal(readDay('2026-12-04 00:30:00 +0200'), '2026-12-03');
  assert.equal(readDay('2026-12-03T00:00:00.000Z'), '2026-12-03');
  for (const text of ['', 'Total', '2026-13-01', '2026-02-30', '31/31/2026', '12.50', '3 Foo 2026', 'version 2026']) assert.equal(readDay(text), null, text);
});

test('whether the day or the month comes first is read from the dates, or left open', () => {
  assert.equal(guessDayFirst(['01/02/2026', '13/02/2026']), true);
  assert.equal(guessDayFirst(['01/02/2026', '02/13/2026']), false);
  assert.equal(guessDayFirst(['01/02/2026', '03/04/2026']), null);
  assert.equal(guessDayFirst(['2026-12-01', '3.12.2026']), false, 'nothing to decide');
  assert.equal(guessDayFirst(['05/05/2026', '06/06/2026']), false, 'the same day either way');
  assert.equal(guessDayFirst(['05/05/2026', '06/07/2026']), null);
});

test('amounts keep every digit, their sign and their currency', () => {
  assert.deepEqual(amount('1,234.56'), ['1234.56', null]);
  assert.deepEqual(amount('1.234,56', ','), ['1234.56', null]);
  assert.deepEqual(amount('1 234,56 €', ','), ['1234.56', 'EUR']);
  assert.deepEqual(amount("1'234.50 CHF"), ['1234.5', 'CHF']);
  assert.deepEqual(amount('$0.000012'), ['0.000012', 'USD']);
  assert.deepEqual(amount('-$4.20'), ['-4.2', 'USD']);
  assert.deepEqual(amount('$-4.20'), ['-4.2', 'USD']);
  assert.deepEqual(amount('($4.20)'), ['-4.2', 'USD']);
  assert.deepEqual(amount('4.20-'), ['-4.2', null]);
  assert.deepEqual(amount('USD 12'), ['12', 'USD']);
  assert.deepEqual(amount('US$12.00'), ['12', 'USD']);
  assert.deepEqual(amount('CA$12.00'), ['12', 'CAD']);
  assert.deepEqual(amount('¥500'), ['500', null], 'yen or yuan: not said');
  assert.deepEqual(amount('1.2E-7'), ['0.00000012', null]);
  assert.deepEqual(amount('₹1,23,456.00'), ['123456', 'INR'], 'grouped the Indian way');
  for (const text of ['', 'n/a', '-', 'free', '12 tokens', '1.2.3', '1,2', '$', '(4.20', '1/2']) assert.equal(amount(text), null, text);
});

test('what stands before the cents is read from the amounts, or left open', () => {
  assert.equal(guessDecimal(['12.50', '1,234.56']), '.');
  assert.equal(guessDecimal(['12,50', '1.234,56']), ',');
  assert.equal(guessDecimal(['1.234', '2.500']), null);
  assert.equal(guessDecimal(['1.234', '0.250']), '.');
  assert.equal(guessDecimal(['1.234.567']), ',');
  assert.equal(guessDecimal(['12', '7']), '.', 'nothing to decide');
});

test('a plain export: the names say what is what', () => {
  assert.deepEqual(picked('Date,Description,Project,Cost (USD)\n2026-11-01,Requests,inkwren,1.25\n2026-11-02,Requests,kitebook,0.75\n'),
    { day: 'Date', currency: null, amount: 'Cost (USD)', source: 'Project', item: 'Description' });
  assert.equal(currencyOfName('Cost (USD)'), 'USD');
  assert.equal(currencyOfName('amount_eur'), 'EUR');
  assert.equal(currencyOfName('Betrag €'), 'EUR');
  assert.equal(currencyOfName('Total cost'), null);
});

test('a German export: semicolons, a title above the table and a total below it', () => {
  const text = 'Rechnung 4711;;;\nKunde;Beispiel GmbH;;\n\nDatum;Beschreibung;Server;Betrag\n30.11.2026;Server CX22;web-1;1.234,56\n30.11.2026;Backup;web-1;0,99\nSumme;;;1.235,55\n';
  const { lines, columns, named } = readTable(text);
  assert.equal(named, true);
  assert.deepEqual(columns.map((c) => c.name), ['Datum', 'Beschreibung', 'Server', 'Betrag']);
  assert.deepEqual(lines.map((l) => l.line), [5, 6, 7], 'lines are counted as an editor counts them');
  assert.deepEqual(picked(text), { day: 'Datum', currency: null, amount: 'Betrag', source: 'Server', item: 'Beschreibung' });
  assert.equal(guessDecimal(lines.map((l) => l[3])), ',');
});

test('numbers that are not money are not taken for the amount', () => {
  assert.deepEqual(picked('usage_date,model,input_tokens,requests,unit_price,cost\n2026-11-01,small-1,120000,12,0.00001,1.20\n2026-11-02,small-1,90000,9,0.00001,0.90\n'),
    { day: 'usage_date', currency: null, amount: 'cost', source: null, item: 'model' });
  assert.deepEqual(picked('Start time,End time,Resource ID,Resource name,Quantity,Unit,Currency,Net amount,Balance\n2026-11-01T00:00:00Z,2026-11-02T00:00:00Z,i-0a1,web,24,Hours,EUR,0.50,99.50\n'),
    { day: 'Start time', currency: 'Currency', amount: 'Net amount', source: 'Resource name', item: null });
});

test('a cloud bill with a hundred columns finds its four', () => {
  const names = ['identity/LineItemId', 'bill/BillType', 'lineItem/UsageAccountId', 'lineItem/LineItemType', 'lineItem/UsageStartDate', 'lineItem/UsageEndDate', 'lineItem/UsageAmount', 'lineItem/CurrencyCode', 'lineItem/UnblendedRate', 'lineItem/UnblendedCost', 'lineItem/LineItemDescription', 'resourceTags/user:project'];
  const row = ['a1', 'Anniversary', '000000000000', 'Usage', '2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z', '1.0', 'USD', '0.0116', '0.0116', '$0.0116 per On Demand Linux t2.micro', 'inkwren'];
  assert.deepEqual(picked(`${names.join(',')}\n${row.join(',')}\n`), { day: 'lineItem/UsageStartDate', currency: 'lineItem/CurrencyCode', amount: 'lineItem/UnblendedCost', source: 'resourceTags/user:project', item: 'lineItem/LineItemDescription' });
});

test('a table without names is read by what is in it', () => {
  const { columns, named } = readTable('2026-11-01,Hosting,12.00\n2026-11-02,Hosting,12.50\n');
  assert.equal(named, false);
  assert.deepEqual(columns.map((c) => c.name), ['Column 1', 'Column 2', 'Column 3']);
  assert.deepEqual(guessColumns(columns), { day: 0, currency: null, amount: 2, source: null, item: 1 });
});

test('the kind of a split comes from the name of its column', () => {
  assert.deepEqual(['Project', 'Workspace name', 'api_key', 'Cluster', 'userEmail', 'cost center'].map(kindOfColumn), ['project', 'workspace', 'api_key', 'cluster', 'user', 'tag']);
});

test('a cell made to be hard to read takes no longer than any other', () => {
  const gap = ' '.repeat(200_000);
  const digits = '1'.repeat(200_000);
  const start = Date.now();
  for (const cell of [gap, `x${gap}y`, `3${gap}x`, `$${gap}1x`, digits, `${digits}x`, `(${digits}`, `2026-12-01${gap}x`, `1,${digits.slice(0, 100_000)}`, '1,1'.repeat(60_000)]) {
    readDay(cell);
    assert.equal(readAmount(cell, '.'), null, cell.slice(0, 20));
    readTable(`2026-12-01,5.00,${cell.replaceAll(',', ' ')}\n2026-12-02,6.00,x\n`);
  }
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
  assert.deepEqual(amount(`  1${' '.repeat(80)}234.50  `), amount('1 234.50'), 'long gaps are gaps');
  assert.throws(() => readTable(`2026-12-01,5.00${','.repeat(2100)}\n`), { message: 'This file has 2,102 columns. CostWire reads up to 2,000.' });
});

test('what is not a table is refused with a reason', () => {
  assert.throws(() => readTable('PK\u0003\u0004…'), { message: /Excel or zip file. Save the sheet as CSV/ });
  assert.throws(() => readTable('%PDF-1.7'), { message: /This is a PDF/ });
  assert.throws(() => readTable('abc\u0000def'), { message: /not a text file/ });
  assert.throws(() => readTable(''), { message: 'This file is empty.' });
  assert.throws(() => readTable('name,plan\nAda,free\n'), { message: 'No line of this file has both a day and an amount.' });
});
