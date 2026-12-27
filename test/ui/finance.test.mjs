import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../helpers/browser.mjs';
import { testApp } from '../helpers/app.mjs';
import { createExpense } from '../../src/app/expenses.mjs';

test('an invoice needs a separate check before it is kept', async (t) => {
  const app = testApp();
  createExpense(app, { name: 'Domain', amount: '12', currency: 'USD', startsOn: '2026-11-17' });
  const page = await openPage(t, { app, path: '/invoices' });
  await page.fill('Invoice reference', 'Nov');
  await page.fill('Statement total', '12');
  await page.fill('Invoice lines', 'day,item,kind,amount,currency\n2026-11-17,Domain,fixed,12,USD');
  await page.click('button', 'Check invoice');
  assert.match(page.text(), /matched/);
  await page.click('button', 'Save comparison');
  assert.match(page.text(), /Reconciliation history/);
  assert.deepEqual(page.wrong, []);
});

test('a new user can plan, save and allocate without a provider', async (t) => {
  const page = await openPage(t, { app: testApp(), path: '/simulate' });
  assert.deepEqual(page.wrong, [], page.text());
  assert.equal(page.title, 'Profitability simulator');
  assert.match(page.text(), /Year one/);
  await page.fill('Monthly growth %', '0');
  await page.click('button', '+ Capacity step');
  await page.fill('Above this many users', '800');
  await page.fill('Extra per month', '250');
  await page.click('button', 'Save scenario');
  assert.match(page.text(), /Compare saved years/);
  assert.equal((await page.api('/planning')).scenarios[0].input.steps[0].upgrade, '250');
  await page.open('/customers');
  await page.click('button', 'Try invented data');
  await page.click('button', 'Save allocation');
  assert.match(page.text(), /Harbor/);
  assert.match(page.text(), /Loss/);
  await page.open('/savings');
  assert.match(page.text(), /No open suggestions/);
});

test('calendar reminders, report controls and notification settings', async (t) => {
  const page = await openPage(t, { app: testApp(), path: '/calendar' });
  await page.fill('Name', 'Domain cutoff');
  await page.click('button', 'Save event');
  assert.match(page.text(), /Domain cutoff/);
  await page.click('button', 'Next month');
  assert.match(page.text(), /January 2027/);
  await page.open('/brief');
  await page.fill('Export privacy', 'Hide names & amounts');
  assert.match(page.get('link', 'PDF').getAttribute('href'), /privacy=ratios/);
  await page.open('/desktop');
  await page.click('button', 'Save preferences');
  assert.match(page.text(), /Saved on this computer/);
  assert.deepEqual(page.wrong, []);
});
