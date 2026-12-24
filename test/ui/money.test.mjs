// What people enter themselves, entered the way they do: costs, budgets, income and credits. After
// every form the server is asked what it now knows.

import test from 'node:test';
import assert from 'node:assert/strict';
import { testApp } from '../helpers/app.mjs';
import { nameOf, openPage } from '../helpers/browser.mjs';
import { lint } from '../helpers/lint.mjs';
import { createProject, matchProjects } from '../../src/app/projects.mjs';
import { daily, project, uidOf, withOrbit } from '../helpers/scenes.mjs';

const NOW = '2026-12-18T15:30:00Z';
/** Inkwren, which costs $10 a day at one provider. */
async function inkwren(from) {
  const app = await withOrbit({ key: { name: 'Orbit', sources: [project('p1', 'Inkwren')], entries: daily(from, '2026-12-18', 'p1', '10') } }, { now: NOW });
  matchProjects(app);
  return app;
}
/** What is said about a field, and which one has the focus. */
const wrongAt = (page, name) => {
  const field = page.get('field', name);
  const [id] = (field.getAttribute('aria-describedby') ?? '').split(' ').filter((x) => x.endsWith('-wrong'));
  return { said: id ? page.text(page.document.getElementById(id)) : null, focused: page.document.activeElement === field };
};
const sound = (page) => assert.deepEqual(lint(page), []);

test('a cost that may be on the bill of a connected provider already is not entered twice by accident', async (t) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: daily('2026-12-01', '2026-12-18', 'p1', '4') } }, { now: NOW });
  const page = await openPage(t, { app, path: '/costs?add=1' });
  const hint = /Orbit is connected, and what is on its bill counts already\./;
  await page.fill('What it is', 'Orbital station');
  assert.doesNotMatch(page.text(page.dialog), hint);
  await page.fill('What it is', 'Pro plan (Orbit)');
  assert.match(page.text(page.dialog), hint);
  sound(page);
});

test('a cost: added on the first day, with a new price later, paused, ended and deleted', async (t) => {
  const app = testApp({ now: NOW });
  const { project: inkwren } = createProject(app, { name: 'Inkwren' });
  const page = await openPage(t, { app });
  await page.click('link', 'Add one');
  assert.deepEqual([page.address, nameOf(page.dialog)], ['/costs?add=1', 'New cost']);
  sound(page);

  // The server says what is missing, and the field it is about gets the focus.
  await page.click('button', 'Add cost');
  assert.deepEqual(wrongAt(page, 'What it is'), { said: 'The name is missing.', focused: true });
  await page.fill('What it is', 'Server in Falkenstein');
  await page.fill('Price', 'twelve');
  await page.click('button', 'Add cost');
  const { said, focused } = wrongAt(page, 'Price');
  assert.ok(focused && /number|amount/i.test(said), said);
  sound(page);

  await page.fill('Kind', 'Dedicated servers');
  await page.fill('Price', '12.50');
  await page.fill('Currency', 'EUR');
  await page.fill('First charged on', '2026-10-05');
  assert.match(page.text(page.dialog), /Charged again on the 5th of every month\./);
  await page.fill('Project 1', 'Inkwren');
  await page.click('button', 'Add cost');
  assert.deepEqual([page.dialog, page.address, page.said], [null, '/costs', 'Server in Falkenstein was added']);
  assert.match(page.text(), /€12\.50.*charged in December/);
  const only = async () => (await page.api('/expenses')).expenses[0];
  const added = await only();
  assert.deepEqual([added.name, added.amount, added.unit, added.period, added.startsOn, added.shares.map((s) => s.project), added.paid], ['Server in Falkenstein', '12.5', 'EUR', 'month', '2026-10-05', [inkwren], '37.5']);

  // A new price counts from its day on: what was paid before stays.
  await page.click('link', 'Server in Falkenstein');
  assert.equal(page.address, `/costs/${added.uid}`);
  sound(page);
  await page.click('button', 'Edit');
  assert.equal(page.has('field', 'New price from optional'), false, 'only asked once the price is another one');
  await page.fill('Price', '15');
  await page.fill('New price from optional', '2026-12-01');
  await page.click('button', 'Save');
  assert.deepEqual((await only()).prices.map((p) => [p.from, p.amount]), [['2026-10-05', '12.5'], ['2026-12-01', '15']]);
  assert.match(page.text(page.dialog), /Prices Since Dec 1, 2026 €15\.00/, 'back at the cost, which knows the new price');

  // One that is still to come stays when the price of today is corrected, and the form says which one that is.
  await page.click('button', 'Edit');
  await page.fill('Price', '18');
  await page.fill('New price from optional', '2027-03-01');
  await page.click('button', 'Save');
  await page.click('button', 'Edit');
  assert.equal(page.get('field', 'Price').value, '15');
  assert.doesNotMatch(page.text(page.dialog), /charged before as well/);
  await page.fill('Price', '16');
  assert.match(page.text(page.dialog), /Leave it empty to correct the price since Dec 1, 2026\./);
  await page.fill('How often', 'Every year');
  assert.match(page.text(page.dialog), /This changes what was charged before as well\. If it is only from now on, end this cost and add a new one\./);
  await page.fill('How often', 'Every month');
  await page.click('button', 'Save');
  assert.deepEqual((await only()).prices.map((p) => [p.from, p.amount]), [['2026-10-05', '12.5'], ['2026-12-01', '16'], ['2027-03-01', '18']]);

  await page.click('button', 'Pause…');
  await page.click('button', 'Pause');
  assert.equal((await only()).state, 'paused');
  await page.click('button', 'Resume');
  assert.deepEqual([(await only()).state, page.said], ['active', 'Server in Falkenstein runs again']);
  // One that was planned by mistake can be taken back before it begins.
  await page.click('button', 'Pause…');
  await page.fill('From', '2027-02-01');
  await page.click('button', 'Pause');
  assert.match(page.text(page.dialog), /Pauses\s+Feb 1, 2027 until you resume it/);
  assert.deepEqual([(await only()).state, (await only()).pauses.length], ['active', 1]);
  await page.click('button', 'Remove the pause from Feb 1, 2027');
  assert.deepEqual([(await only()).pauses, page.said], [[], 'The pause was removed']);
  await page.click('button', 'End it…');
  await page.fill('Last day', '2026-12-31');
  await page.click('button', 'End it');
  assert.equal((await only()).endsOn, '2026-12-31');

  // The safe answer has the focus, and saying no changes nothing.
  await page.click('button', 'Delete…');
  assert.equal(nameOf(page.document.activeElement), 'Cancel');
  await page.click('button', 'Cancel');
  assert.equal((await page.api('/expenses')).expenses.length, 1);
  await page.click('button', 'Delete…');
  await page.click('button', 'Delete');
  assert.deepEqual([(await page.api('/expenses')).expenses, page.dialog, page.address], [[], null, '/costs']);
  assert.match(page.text(), /No fixed costs yet/);
});

test('a cost for several projects, with the parts divided', async (t) => {
  const app = testApp({ now: NOW });
  const [a, b] = ['Alpha', 'Beta'].map((name) => createProject(app, { name }).project);
  const page = await openPage(t, { app, path: '/costs?add=1' });
  await page.fill('What it is', 'Design tool');
  await page.fill('Price', '30');
  await page.fill('Project 1', 'Alpha');
  await page.click('button', 'Share it with another project');
  await page.fill('Part of project 1 in percent', '80');
  assert.equal(page.get('field', 'Part of project 2 in percent').getAttribute('placeholder'), '20', 'what is left is shown before it is entered');
  await page.fill('Part of project 2 in percent', '30');
  await page.click('button', 'Add cost');
  assert.match(page.text(page.dialog), /110|100/, 'more than everything cannot be divided');
  await page.fill('Part of project 2 in percent', '');
  await page.click('button', 'Add cost');
  assert.deepEqual((await page.api('/expenses')).expenses[0].shares.map((s) => [s.project, s.share]), [[a, 800_000], [b, 200_000]]);
});

test('what was typed is not thrown away by accident', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/costs' });
  await page.click('link', 'Add a cost');
  await page.press('Escape');
  assert.equal(page.dialog, null, 'nothing was typed');
  await page.click('link', 'Add a cost');
  await page.fill('What it is', 'Domain');
  await page.press('Escape');
  assert.match(page.text(page.dialog), /What you changed is not saved yet\./);
  assert.equal(nameOf(page.document.activeElement), 'Keep editing');
  sound(page);
  await page.click('button', 'Keep editing');
  assert.equal(page.get('field', 'What it is').value, 'Domain');
  await page.press('Escape');
  await page.click('button', 'Close without saving');
  assert.deepEqual([page.dialog, page.address, (await page.api('/expenses')).expenses], [null, '/costs', []]);
});

test('a budget for a project: compared with what it cost, changed, archived and deleted', async (t) => {
  const app = await inkwren('2026-11-01');
  const page = await openPage(t, { app, path: '/budgets' });
  await page.click('link', 'Add a budget');
  sound(page);
  await page.fill('What it is for', 'A project');
  await page.fill('May cost', '250');
  await page.click('button', 'Add budget');
  assert.match(wrongAt(page, 'Project').said, /\w/, 'which project is not said yet');
  await page.fill('Project', 'Inkwren');
  assert.equal(wrongAt(page, 'Project').said, null, 'now it is');
  assert.match(page.text(page.dialog), /For comparison: \$300\.00 in November, about \$313\.54 expected this month\./);
  await page.click('button', 'Add budget');
  const only = async () => (await page.api('/budgets'))[0];
  const added = await only();
  assert.deepEqual([added.name, added.target.key, added.amount, added.state], ['Inkwren', uidOf(app, 'Inkwren'), '250', 'projected']);
  assert.match(page.text(), /Inkwren.*\$180\.00 of \$250/);

  await page.click('link', 'Inkwren');
  sound(page);
  await page.click('button', 'Edit');
  await page.fill('May cost', '400');
  await page.fill('Warn at', '50 and 90');
  await page.click('button', 'Save');
  assert.match(wrongAt(page, 'Warn at').said ?? page.text(page.dialog), /percent|number|1 to/i);
  await page.fill('Warn at', '50, 90');
  await page.click('button', 'Save');
  assert.deepEqual([(await only()).amount, (await only()).warnAt, (await only()).state], ['400', [50, 90], 'ok']);

  await page.click('button', 'Archive');
  assert.deepEqual(await page.api('/budgets'), []);
  await page.click('button', 'Restore');
  assert.equal((await page.api('/budgets')).length, 1);
  await page.click('button', 'Delete…');
  await page.click('button', 'Delete');
  assert.deepEqual([await page.api('/budgets?archived=1'), page.address], [[], '/budgets']);
});

test('income: optional until there is some, raised from a day on, and set against the costs', async (t) => {
  const app = await inkwren('2026-12-01');
  const page = await openPage(t, { app });
  assert.equal(page.has('link', 'Revenue'), false, 'it stays out of the way');
  await page.open('/revenue');
  assert.match(page.text(), /This is optional\. If you only watch costs, you never need this page\./);
  await page.click('link', 'Add income');
  sound(page);
  await page.fill('What it is', 'Subscriptions');
  await page.fill('Amount', '600');
  await page.fill('How often', 'Every month');
  await page.fill('First on', '2026-11-01');
  await page.fill('For which project', 'Inkwren');
  await page.click('button', 'Add');
  assert.ok(page.has('link', 'Revenue'), 'now it has a place');
  const entries = async () => (await page.api('/revenue')).entries;
  const [added] = await entries();
  assert.deepEqual([added.amount, added.period, added.project.key], ['600', 'month', uidOf(app, 'Inkwren')]);
  assert.match(page.text(), /\$420\.00/, '600 came in, 180 went out');

  await page.click('link', 'Subscriptions');
  sound(page);
  await page.click('button', 'Edit');
  assert.equal(page.has('field', 'Applies from optional'), false, 'only asked once there is something to apply');
  await page.fill('How often', 'Every year');
  assert.ok(page.has('field', 'Applies from optional'), 'another rhythm can begin on a day as well');
  await page.fill('How often', 'Every month');
  await page.fill('Amount', '700');
  await page.fill('Applies from optional', '2027-01-01');
  await page.click('button', 'Save');
  const both = await entries();
  assert.deepEqual(both.map((e) => [e.amount, e.day, e.endsOn]).sort(), [['600', '2026-11-01', '2026-12-31'], ['700', '2027-01-01', null]]);
  assert.match(page.address, new RegExp(`^/revenue/${both.find((e) => e.amount === '700').uid}$`), 'the page shows what counts from now on');

  await page.click('button', 'Delete…');
  await page.click('button', 'Delete');
  assert.deepEqual((await entries()).map((e) => e.amount), ['600']);
});

test('a credit: for the only account there is, and taken off everywhere', async (t) => {
  const app = await inkwren('2026-12-01');
  const page = await openPage(t, { app, path: '/accounts?view=credits' });
  await page.click('link', 'Add a credit');
  sound(page);
  assert.equal(page.get('field', 'Taken off from').value, `account:${app.uids.key}`, 'there is nothing else to choose');
  await page.fill('Amount', '50');
  await page.click('button', 'Add credit');
  const [credit] = await page.api('/credits');
  assert.deepEqual([credit.amount, credit.period, credit.left], ['50', 'month', '0']);
  await page.click('link', 'Overview');
  assert.match(page.text(), /\$130\.00 this month, after credits/);
  await page.open(`/accounts?view=credits&credit=${credit.uid}`);

  // Another amount from January on. The one of today is what the form shows, and what a correction is about.
  assert.doesNotMatch(page.text(page.dialog), /Amounts/);
  await page.fill('Amount', '80');
  assert.match(page.text(page.dialog), /Leave it empty to correct the amount for the past as well\./);
  await page.fill('New amount from optional', '2027-01-01');
  await page.click('button', 'Save');
  await page.open(`/accounts?view=credits&credit=${credit.uid}`);
  sound(page);
  assert.equal(page.get('field', 'Amount').value, '50');
  assert.match(page.text(page.dialog), /Amounts From Jan 1, 2027 \$80\.00 .*Before \$50\.00/);
  await page.fill('Amount', '60');
  await page.click('button', 'Save');
  const amounts = async () => (await page.api('/credits'))[0].amounts.map((a) => [a.from, a.amount]);
  assert.deepEqual(await amounts(), [['2000-01-01', '60'], ['2027-01-01', '80']]);
  await page.open(`/accounts?view=credits&credit=${credit.uid}`);
  await page.click('button', 'Remove the amount from Jan 1, 2027');
  assert.deepEqual([await amounts(), page.said], [[['2000-01-01', '60']], 'The amount was removed']);
  assert.ok(page.dialog && !/Amounts/.test(page.text(page.dialog)), 'the form is still there');
  assert.equal(page.get('field', 'Amount').value, '60');
  // A credit that is given once has one amount.
  await page.fill('Amount', '70');
  await page.fill('How often', 'Once');
  assert.equal(page.has('field', 'New amount from optional'), false);
  await page.fill('How often', 'Every month');
  await page.fill('Amount', '60');

  // The change that is in force can be taken back as well: then the amount before it is the one shown.
  await page.fill('Amount', '90');
  await page.fill('New amount from optional', '2026-12-01');
  await page.click('button', 'Save');
  await page.open(`/accounts?view=credits&credit=${credit.uid}`);
  assert.equal(page.get('field', 'Amount').value, '90');
  await page.fill('Amount', '95');
  assert.match(page.text(page.dialog), /Leave it empty to correct the amount since Dec 1, 2026\./);
  await page.fill('Amount', '90');
  assert.match(page.text(page.dialog), /Since Dec 1, 2026 \$90\.00/);
  await page.click('button', 'Remove the amount from Dec 1, 2026');
  assert.deepEqual([await amounts(), page.get('field', 'Amount').value, page.has('field', 'New amount from optional')], [[['2000-01-01', '60']], '60', false]);

  await page.click('button', 'Delete…');
  await page.click('button', 'Delete');
  assert.deepEqual([await page.api('/credits'), page.dialog], [[], null]);
});
