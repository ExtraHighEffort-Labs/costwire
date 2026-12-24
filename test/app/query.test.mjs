import test from 'node:test';
import assert from 'node:assert/strict';
import { daysText, longDay, periodTitle, PERIODS, readPeriod, readView } from '../../src/app/query.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { testApp } from '../helpers/app.mjs';

const range = (r) => r && `${r.from} ${r.to}`;

// Every date in this file was counted by hand, on a calendar.

test('every period has the days its name says, and is compared with the ones before it', () => {
  // period: [its days, the full ones among them, the days they are compared with, days that are left]
  const days = {
    // A Thursday in December.
    '2026-12-10': {
      today: ['2026-12-10 2026-12-10', null, null, 0],
      yesterday: ['2026-12-09 2026-12-09', '2026-12-09 2026-12-09', '2026-12-08 2026-12-08', 0],
      '7d': ['2026-12-04 2026-12-10', '2026-12-04 2026-12-09', '2026-11-28 2026-12-03', 0],
      '30d': ['2026-11-11 2026-12-10', '2026-11-11 2026-12-09', '2026-10-13 2026-11-10', 0],
      '90d': ['2026-09-12 2026-12-10', '2026-09-12 2026-12-09', '2026-06-15 2026-09-11', 0],
      month: ['2026-12-01 2026-12-31', '2026-12-01 2026-12-09', '2026-11-01 2026-11-09', 21],
      last_month: ['2026-11-01 2026-11-30', '2026-11-01 2026-11-30', '2026-10-01 2026-10-31', 0],
      quarter: ['2026-10-01 2026-12-31', '2026-10-01 2026-12-09', '2026-07-01 2026-09-08', 21],
      year: ['2026-01-01 2026-12-31', '2026-01-01 2026-12-09', '2025-01-01 2025-12-09', 21],
      last_year: ['2025-01-01 2025-12-31', '2025-01-01 2025-12-31', '2024-01-01 2024-12-31', 0],
      '12m': ['2026-01-01 2026-12-31', '2026-01-01 2026-12-09', '2025-01-01 2025-12-09', 21],
    },
    // Early in the next year, where most of them reach back into the last one.
    '2027-02-03': {
      '30d': ['2027-01-05 2027-02-03', '2027-01-05 2027-02-02', '2026-12-07 2027-01-04', 0],
      last_month: ['2027-01-01 2027-01-31', '2027-01-01 2027-01-31', '2026-12-01 2026-12-31', 0],
      quarter: ['2027-01-01 2027-03-31', '2027-01-01 2027-02-02', '2026-10-01 2026-11-02', 56],
      last_year: ['2026-01-01 2026-12-31', '2026-01-01 2026-12-31', '2025-01-01 2025-12-31', 0],
      '12m': ['2026-03-01 2027-02-28', '2026-03-01 2027-02-02', '2025-03-01 2026-02-02', 25],
    },
    // The first day of a year: nothing of it is over.
    '2028-01-01': {
      month: ['2028-01-01 2028-01-31', null, null, 30],
      year: ['2028-01-01 2028-12-31', null, null, 365],
      last_month: ['2027-12-01 2027-12-31', '2027-12-01 2027-12-31', '2027-11-01 2027-11-30', 0],
    },
    // A leap day, and a month that is longer than the one before.
    '2028-02-29': {
      month: ['2028-02-01 2028-02-29', '2028-02-01 2028-02-28', '2028-01-01 2028-01-28', 0],
      quarter: ['2028-01-01 2028-03-31', '2028-01-01 2028-02-28', '2027-10-01 2027-11-28', 31],
    },
    // Never more days on one side than on the other while the month is running.
    '2028-03-31': { month: ['2028-03-01 2028-03-31', '2028-03-01 2028-03-29', '2028-02-01 2028-02-29', 0] },
    '2027-03-30': { month: ['2027-03-01 2027-03-31', '2027-03-01 2027-03-28', '2027-02-01 2027-02-28', 1] },
    '2027-05-31': { month: ['2027-05-01 2027-05-31', '2027-05-01 2027-05-30', '2027-04-01 2027-04-30', 0], quarter: ['2027-04-01 2027-06-30', '2027-04-01 2027-05-30', '2027-01-01 2027-03-01', 30] },
  };
  for (const [today, periods] of Object.entries(days)) {
    for (const [period, expected] of Object.entries(periods)) {
      const p = readPeriod({ period }, today);
      assert.deepEqual([range(p), range(p.compare), range(p.before), p.daysLeft], expected, `${period} on ${today}`);
      assert.deepEqual([p.id, p.name, p.today, p.through], [period, PERIODS[period].name, today, p.to < today ? p.to : today]);
    }
  }
  assert.deepEqual(Object.keys(days['2026-12-10']), Object.keys(PERIODS), 'and none was left out');
});

test('days somebody chooses are compared with as many before, a calendar month, quarter or year with the whole one', () => {
  const today = '2026-12-10';
  for (const [from, to, name, compare, before] of [
    ['2026-07-01', '2026-09-30', 'Q3 2026', '2026-07-01 2026-09-30', '2026-04-01 2026-06-30'],
    ['2026-01-01', '2026-03-31', 'Q1 2026', '2026-01-01 2026-03-31', '2025-10-01 2025-12-31'],
    ['2025-01-01', '2025-12-31', '2025', '2025-01-01 2025-12-31', '2024-01-01 2024-12-31'],
    ['2026-02-01', '2026-02-28', 'February 2026', '2026-02-01 2026-02-28', '2026-01-01 2026-01-31'],
    ['2026-10-01', '2026-12-31', 'Q4 2026', '2026-10-01 2026-12-09', '2026-07-01 2026-09-08'], // still running
    // Two months, and three that are no quarter: 62 and 89 days.
    ['2026-07-01', '2026-08-31', 'Jul 1 to Aug 31, 2026', '2026-07-01 2026-08-31', '2026-04-30 2026-06-30'],
    ['2026-02-01', '2026-04-30', 'Feb 1 to Apr 30, 2026', '2026-02-01 2026-04-30', '2025-11-04 2026-01-31'],
    // A year that begins in July, and a month without its last day.
    ['2025-07-01', '2026-06-30', 'Jul 1, 2025 to Jun 30, 2026', '2025-07-01 2026-06-30', '2024-07-01 2025-06-30'],
    ['2026-11-01', '2026-11-29', 'Nov 1 to Nov 29, 2026', '2026-11-01 2026-11-29', '2026-10-03 2026-10-31'],
    ['2026-11-05', '2026-11-05', 'Nov 5, 2026', '2026-11-05 2026-11-05', '2026-11-04 2026-11-04'],
  ]) {
    const p = readPeriod({ from, to }, today);
    assert.deepEqual([p.id, p.name, periodTitle(p), range(p.compare), range(p.before)], ['custom', name, name, compare, before]);
  }
  assert.deepEqual([readPeriod({ month: '2026-12' }, today).id, readPeriod({ month: '2026-11' }, today).id], ['month', 'custom']);
  assert.equal(range(readPeriod({ from: '2026-12-08' }, today)), '2026-12-08 2026-12-10', 'without an end it goes up to today');
  assert.deepEqual([longDay('2026-01-02'), daysText('2025-12-31', '2026-01-01'), daysText('2026-12-03', '2026-12-05')], ['Jan 2, 2026', 'Dec 31, 2025 to Jan 1, 2026', 'Dec 3 to Dec 5, 2026']);
});

test('a period is running from its first to its last day', () => {
  const today = '2026-12-10';
  const of = (from, to) => { const p = readPeriod({ from, to }, today); return [p.current, p.daysLeft, range(p.compare)]; };
  assert.deepEqual(of('2026-12-01', '2026-12-09'), [false, 0, '2026-12-01 2026-12-09']);
  assert.deepEqual(of('2026-12-01', '2026-12-10'), [true, 0, '2026-12-01 2026-12-09']);
  assert.deepEqual(of('2026-12-10', '2026-12-20'), [true, 10, null]);
  assert.deepEqual(of('2026-12-09', '2026-12-20'), [true, 10, '2026-12-09 2026-12-09']);
  assert.deepEqual(of('2026-12-11', '2026-12-20'), [false, 10, null]);
});

test('a question covers at most ten years, and what cannot be read is said', () => {
  const today = '2026-12-10';
  // Ten years and eight days are 3,660.
  assert.equal(readPeriod({ from: '2016-12-02', to: today }, today).from, '2016-12-02');
  assert.throws(() => readPeriod({ from: '2016-12-01', to: today }, today), { name: 'UserError', field: 'from', message: 'Choose ten years or less.' });
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  for (const [params, field] of [[{ method: 'median' }, 'method'], [{ method: 'constructor' }, 'method'], [{ expenses: 'later' }, 'expenses'], [{ currency: 'dollars' }, 'currency'], [{ currency: 'credits' }, 'currency']]) {
    assert.throws(() => readView(app, params), { name: 'UserError', field }, JSON.stringify(params));
  }
  // The settings count until a question says something else.
  assert.deepEqual(readView(app, {}), { method: 'recent', expenses: 'charged', currency: null, rates: 'ecb' });
  updateSettings(app, { view: { method: 'month', expenses: 'spread', currency: 'EUR', rates: 'manual' } });
  assert.deepEqual(readView(app, {}), { method: 'month', expenses: 'spread', currency: 'EUR', rates: 'manual' });
  assert.deepEqual(readView(app, { method: 'recent', expenses: 'charged', currency: 'none' }), { method: 'recent', expenses: 'charged', currency: null, rates: 'manual' });
  assert.equal(readView(app, { currency: 'usd' }).currency, 'USD');
});
