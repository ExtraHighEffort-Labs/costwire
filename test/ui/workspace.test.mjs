import test from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../helpers/browser.mjs';
import { demoBox } from '../../src/demo/demo.mjs';
import { lint } from '../helpers/lint.mjs';
import { testApp } from '../helpers/app.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { createProject } from '../../src/app/projects.mjs';

const demo = (t) => openPage(t, { demo: demoBox({ now: '2026-12-18T15:30:00Z' }) });
test('the financial flow has a keyboard-readable ledger and a reduced motion preference', async (t) => {
  const p = await demo(t);
  assert.match(p.text(), /Money flow/);
  const chart = p.get('[role="region"]', 'Money flow', p.main);
  assert.match(p.text(chart), /1,288\.29/);
  await p.click('button', 'Figures', chart);
  assert.match(p.text(chart), /71\.41%/);
  await p.click('button', 'Flow', chart);
  assert.match(p.text(chart), /Clayframe/);
  await p.click('button', 'Pause flow', chart);
  assert.ok(p.has('button', 'Animate flow', chart));
  assert.deepEqual(lint(p), []);
});

test('the price preview can be discarded or applied without altering recorded spend', async (t) => {
  const p = await demo(t);
  await p.open('/simulate');
  const original = (await p.api('/planning')).baseline.recorded;
  await p.fill('Preview price change', '25');
  assert.match(p.text(), /\$15\.00/);
  assert.equal(p.get('field', 'Price / mo, tier 1').value, '12');
  await p.click('button', 'Discard preview');
  assert.equal(p.get('field', 'Preview price change').value, '0');
  await p.fill('Preview price change', '25');
  await p.click('button', 'Apply price');
  assert.equal(p.get('field', 'Price / mo, tier 1').value, '15');
  assert.equal((await p.api('/planning')).baseline.recorded, original);
  assert.deepEqual(lint(p), []);
});
test('the workspace follows the project and month through pricing and billing', async (t) => {
  const p = await demo(t);
  const nav = p.document.querySelector('.sidebar');
  assert.match(p.text(), /Revenue & costs/);
  await p.fill('Switch project', 'Inkwren', nav);
  assert.equal(p.title, 'Inkwren');
  await p.click('button', 'The month before');
  const key = p.address.split('?')[0].split('/').at(-1);
  for (const label of ['Spend', 'Revenue', 'Customers', 'Simulator', 'Savings Center', 'Reports']) {
    await p.click('link', label, nav);
    const search = new URL(p.address, 'http://localhost').searchParams;
    assert.equal(search.get('project'), key, label);
    assert.equal(search.get('month'), '2026-11', label);
    assert.deepEqual(lint(p), []);
  }
  await p.fill('Switch project', 'All projects', nav);
  assert.doesNotMatch(p.address, /project=/);
});

test('opening spend from a chosen series uses the same currency for the chart and total', async (t) => {
  const app = testApp();
  createExpense(app, { name: 'Compute', currency: 'USD', amount: '100', startsOn: '2026-12-02' });
  createExpense(app, { name: 'Storage', currency: 'EUR', amount: '25', startsOn: '2026-12-02' });
  const p = await openPage(t, { app, path: '/?display=EUR' });
  const nav = p.document.querySelector('.sidebar');
  await p.click('link', 'Spend', nav);
  assert.equal(new URL(p.address, 'http://localhost').searchParams.get('unit'), 'EUR');
  assert.match(p.text(p.main), /25\.00/);
  assert.doesNotMatch(p.text(p.main), /100\.00/);
  await p.click('link', 'Overview', nav);
  assert.equal(new URL(p.address, 'http://localhost').searchParams.get('display'), 'EUR');
});

test('a cost-only project can inspect a second currency without implying a conversion', async (t) => {
  const app = testApp();
  const { project } = createProject(app, { name: 'Orbit', color: 'teal', icon: 'box' });
  for (const [currency, amount] of [['USD', '100'], ['EUR', '25']]) {
    createExpense(app, { name: currency, currency, amount, shares: [{ project }], startsOn: '2026-12-02' });
  }
  const p = await openPage(t, { app, path: '/projects/' + project });
  await p.fill('Display currency', 'EUR');
  assert.match(p.text(p.main), /Recorded expenses · EUR.*€25\.00.*Spending trend/);
  assert.match(p.text(p.main), /All currencies · USD chart/);
  assert.deepEqual(lint(p), []);
});

test('collapsing a navigation group persists and leaves shortcuts available', async (t) => {
  const p = await demo(t);
  const nav = p.document.querySelector('.sidebar');
  await p.click('button', 'Planning', nav);
  assert.equal(p.get('button', 'Planning', nav).getAttribute('aria-expanded'), 'false');
  assert.equal(p.has('link', 'Simulator', nav), false);
  await p.press('k', { ctrlKey: true });
  await p.fill('Go to', 'Simulator');
  await p.press('Enter');
  assert.equal(p.title, 'Profitability simulator');
  assert.match(p.text(), /Break-even/);
});

test('getting started can be tailored without signing up', async (t) => {
  const p = await openPage(t, { app: testApp() });
  await p.click('button', 'Plan pricing');
  assert.match(p.text(), /Start with a price/);
  await p.click('link', 'Simulate', p.main);
  assert.equal(p.title, 'Profitability simulator');
  assert.deepEqual(p.wrong, []);
});

test('a developer can inspect an earlier period without switching into a revenue dashboard', async (t) => {
  const p = await demo(t);
  await p.fill('Dashboard view', 'Developer');
  await p.click('button', 'The month before');
  assert.match(p.text(), /Spending trend/);
  assert.doesNotMatch(p.text(), /Revenue & costs|Project performance/);
  assert.deepEqual(lint(p), []);
  await p.fill('Dashboard view', 'Portfolio');
  assert.match(p.text(), /Project performance.*Revenue & costs/);
  await p.click('button', 'Show financial table');
  assert.match(p.text(), /Values by date/);
  assert.deepEqual(lint(p), []);
});

test('calendar filters affect the agenda and leave the scheduled cash totals intact', async (t) => {
  const p = await demo(t);
  await p.open('/calendar');
  const amounts = () => p.text(p.main.querySelector('.fin-metrics'));
  const initial = amounts();
  await p.choose('Calendar view', 'Agenda');
  await p.click('button', 'Reminders');
  assert.match(p.text(), /Decide on error tracking/);
  assert.doesNotMatch(p.text(), /Kitebook retainer/);
  assert.equal(amounts(), initial);
  assert.deepEqual(lint(p), []);
});
