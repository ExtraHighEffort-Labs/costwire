import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { desktop } from '../../src/server/native.mjs';
import { testApp } from '../helpers/app.mjs';
import { plainly } from '../helpers/scenes.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { calendar, saveEvent } from '../../src/app/calendar.mjs';
import { brief, generateDue, exportBrief, previous } from '../../src/app/brief.mjs';
import { quiet, notices, configureDesktop } from '../../src/app/desktop.mjs';

test('seven cash days include today and omit next Thursday and accrual', () => {
  const app = testApp();
  createExpense(app, { name: 'Domain', category: 'domain', currency: 'USD', amount: '365', period: 'year', startsOn: '2026-12-10' });
  createRevenue(app, { name: 'Renewal', amount: '400', currency: 'USD', day: '2026-12-16' });
  saveEvent(app, { name: 'Capacity', day: '2026-12-17', type: 'commitment', amount: '50', currency: 'USD' });
  saveEvent(app, { name: 'Cancel trial', day: '2026-12-12', type: 'deadline' });
  const cal = plainly(calendar(app));
  assert.deepEqual(cal.windows[0].units[0], { unit: 'USD', out: '365', income: '400' });
  assert.equal(cal.windows[1].units[0].out, '415');
  assert.equal(cal.accrual[0].amount, '22');
  assert.equal(cal.events.find((e) => e.type === 'deadline').amount, null);
  assert.throws(() => saveEvent(app, { type: 'commitment', name: 'Missing', day: '2026-12-15', currency: 'USD' }));
  app.close();
});

test('report periods cross leap years and weeks start Monday', () => {
  assert.deepEqual(previous('month', '2024-03-01'), { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(previous('quarter', '2026-01-02'), { from: '2025-10-01', to: '2025-12-31' });
  assert.deepEqual(previous('week', '2026-12-10'), { from: '2026-11-30', to: '2026-12-06' });
});

test('closed brief, private exports, missing sales and deduplicated generation', () => {
  const app = testApp();
  createExpense(app, { name: 'Private Name', amount: '40', currency: 'USD', startsOn: '2026-11-02' });
  assert.equal(brief(app).units[0].profit, null);
  createRevenue(app, { name: 'Private Customer', amount: '100', currency: 'USD', day: '2026-11-10' });
  const r = brief(app);
  assert.equal(plainly(r.units[0]).profit, '60');
  for (const format of ['pdf', 'csv', 'svg']) {
    const file = exportBrief(r, { format, privacy: 'masked' });
    assert.doesNotMatch(String(file.body), /Private Name|Private Customer/);
    if (format === 'pdf') assert.match(String(file.body), /^%PDF-1\.4/);
  }
  assert.equal(generateDue(app).length, 4);
  assert.equal(generateDue(app).length, 0);
  app.close();
});

test('overnight quiet hours and per-category notification choices', () => {
  assert.equal(quiet('23:00', '22:00', '07:00'), true);
  assert.equal(quiet('07:00', '22:00', '07:00'), false);
  const app = testApp();
  createRevenue(app, { name: 'Plan', amount: '150', currency: 'USD', day: '2026-12-02' });
  assert.deepEqual(notices(app), []);
  configureDesktop(app, { categories: ['milestone'], start: '00:00', end: '00:00', milestone: '100', currency: 'USD' });
  assert.deepEqual(notices(app).map((r) => r.kind), ['milestone']);
  app.close();
});

test('only selected labels are sent, acknowledgment deduplicates, stopping closes the helper', async () => {
  const app = testApp();
  const writes = [];
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = { write: (s) => writes.push(JSON.parse(s)), end: () => writes.push('end') };
  const native = desktop(app, 'http://localhost:4567', assert.fail, () => child, 'win32');
  native.update();
  assert.equal(writes.length, 0);
  createRevenue(app, { name: 'Secret customer', amount: '199', currency: 'USD', day: '2026-12-02' });
  createExpense(app, { name: 'Private', amount: '20', currency: 'USD' });
  configureDesktop(app, { categories: ['milestone'], start: '00:00', end: '00:00', milestone: '150', currency: 'USD' });
  native.update();
  assert.equal(writes[0].message, 'Revenue milestone');
  assert.doesNotMatch(JSON.stringify(writes), /Secret customer|199|179\.00|20\.00/);
  child.stdout.emit('data', 'ready');
  assert.deepEqual(notices(app), []);
  native.close();
  assert.equal(writes.at(-1), 'end');
  await app.close();
});

test('PDF xref is byte-accurate across pages, ratios omit all invoice amounts', () => {
  const app = testApp();
  createExpense(app, { name: 'Visible (full) only', amount: '987.657', currency: 'USD', startsOn: '2026-11-01', period: 'day' });
  const report = brief(app);
  const text = exportBrief(report, { format: 'pdf' }).body.toString();
  assert.match(text, /\/Count [3-9]/);
  const cross = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.equal(text.slice(cross, cross + 4), 'xref');
  const refs = [...text.matchAll(/^(\d{10}) 00000 n /gm)];
  for (const [i, [, offset]] of refs.entries()) assert.ok(text.slice(Number(offset)).startsWith(`${i + 1} 0 obj`));
  for (const format of ['pdf', 'svg', 'csv']) {
    const out = String(exportBrief(report, { format, privacy: 'ratios' }).body);
    assert.doesNotMatch(out, /Visible|987\.657|29629\.71/);
  }
  app.close();
});
