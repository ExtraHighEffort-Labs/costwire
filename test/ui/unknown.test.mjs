// What the pages say when something is not known: days nobody could read, a day that has only begun,
// accounts that are not read any more, amounts without an exchange rate. None of that is $0.00, and
// none of it is "nothing was spent". Every amount here can be worked out in the head.

import test from 'node:test';
import assert from 'node:assert/strict';
import { disconnect } from '../../src/app/accounts.mjs';
import { createBudget } from '../../src/app/budgets.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { addRate } from '../../src/app/fx.mjs';
import { importCharges } from '../../src/app/imports.mjs';
import { matchProjects, mergeProjects } from '../../src/app/projects.mjs';
import { createRevenue } from '../../src/app/revenue.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { demoBox } from '../../src/demo/demo.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { testApp } from '../helpers/app.mjs';
import { openPage, squeeze } from '../helpers/browser.mjs';
import { lint } from '../helpers/lint.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

const NOW = '2026-12-18T15:30:00Z';
const sound = (page) => assert.deepEqual(lint(page), []);
const main = (page) => squeeze(page.text(page.main));
const row = (page, name) => squeeze(page.text(page.get('row', name)));
const has = (text, ...parts) => { for (const part of parts) assert.ok(text.includes(part), `“${part}” is missing in: ${text}`); };
const lacks = (text, ...parts) => { for (const part of parts) assert.ok(!text.includes(part), `“${part}” is in: ${text}`); };

/**
 * Harbor pays $8 a day at Big, Lantern $2 a day at Small. Since November 25 Big refuses its key.
 * December so far: $36 are known (18 x 2). Expected: 31 x 8 = $248 for Harbor, and for Lantern the
 * $36 with $2 a day for the 13 days and 8.5 hours to come, $62.71.
 */
async function brokenKey() {
  const app = await withOrbit({
    big: { name: 'Big', sources: [project('b', 'Harbor')], entries: daily('2026-10-20', '2026-11-25', 'b', '8') },
    small: { name: 'Small', sources: [project('s', 'Lantern')], entries: daily('2026-10-20', '2026-11-25', 's', '2') },
  }, { now: '2026-11-25T15:30:00Z' });
  app.answers.big = reply(401, { error: 'gone' });
  app.answers.small.entries = daily('2026-10-20', '2026-12-18', 's', '2');
  await runSync(app.at(NOW));
  matchProjects(app);
  return app;
}

test('an account that could not be read all month: its costs are unknown wherever they are shown', async (t) => {
  const app = await brokenKey();
  const harbor = uidOf(app, 'Harbor');
  const page = await openPage(t, { app });

  has(main(page), '$36.00 this month Expected by Dec 31 ≈ $310.71', 'Last 7 days $14.00 Today so far $2.00', 'Big is not complete');
  assert.match(row(page, 'Harbor'), /unknown ≈ \$248\.00$/);
  // The month before is named by the day it is compared at: 18 days of $10 are not "November".
  has(main(page), 'Fri, Dec 18: $36.00 so far, $2.00 on that day. By Nov 18: $180.00. By Dec 31, about $310.71.');
  sound(page);

  await page.open('/projects');
  assert.match(row(page, 'Harbor'), /— unknown ≈ \$248\.00$/, 'and nothing it could be compared with');
  assert.match(row(page, 'Together'), /\$36\.00 ≈ \$310\.71/);
  await page.click('button', /Big is not complete/);
  assert.ok(page.has('link', /^Big ?Dec 1 to 17, 2026 not read$/), main(page));
  sound(page);

  await page.open(`/projects/${harbor}`);
  has(main(page), 'Unknown this month Expected by Dec 31 ≈ $248.00', 'Fri, Dec 18: unknown so far, nothing yet on that day. By Nov 18: $144.00. By Dec 31, about $248.00.');
  lacks(main(page), '$0.00');
  sound(page);

  await page.open('/accounts');
  assert.match(row(page, 'Big'), /Cannot be read unknown ≈ \$248\.00 23 days ago$/);
  assert.ok(page.has('button', /Big is not complete/));
  sound(page);
  await page.open(`/accounts/${app.uids.big}`);
  has(main(page), 'Unknown this month Expected by Dec 31 ≈ $248.00');
  lacks(main(page), '$0.00', 'Nothing was spent');
});

test('what is left of what came in cannot be said while the costs are unknown', async (t) => {
  const app = await brokenKey();
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Sales', type: 'income', amount: '100', currency: 'USD', project: harbor, day: '2026-12-05' });
  const page = await openPage(t, { app, path: '/revenue' });
  // 100 - 36 for everything that is known. The whole month will cost $310.71, so that much has to come in.
  has(main(page), '$64.00 left after costs this month, 64% of sales', 'Break-even for the whole month $310.71 in sales, $210.71 to go', 'Costs by Dec 31 ≈ $310.71', 'Big is not complete');
  assert.match(row(page, 'Harbor'), /\$100\.00 unknown unknown —$/);
  has(squeeze(page.text(page.document.querySelector('figure'))), 'Not everything could be read');
  await page.click('button', 'Show as table');
  const months = page.all('row', page.document.querySelector('figure')).map((r) => [...r.children].map((cell) => page.text(cell)));
  assert.deepEqual(months.slice(-2).map(([month, came, cost]) => [month.replace(/ (incomplete|at least)$/, ''), came, cost]), [['November 2026', '$0.00', '$260.00'], ['December 2026', '$100.00', '$36.00']]);
  assert.match(months.at(-1)[0], /incomplete$/);
  sound(page);

  await page.open(`/revenue?project=${harbor}`);
  has(main(page), 'Unknown what is left this month, because the costs are not known yet', 'Came in, after fees $100.00', 'Break-even for the whole month $248.00 in sales, $148.00 to go', 'Income $100.00 Costs after credits unknown Left unknown');
  // The chart is still a table. November was read until the 25th, 25 x 8.
  assert.deepEqual(page.all('row', page.document.querySelector('figure')).slice(-2).map((r) => squeeze(page.text(r))), ['November 2026 incomplete $0.00 $200.00 −$200.00', 'December 2026 incomplete $100.00 unknown unknown']);
  sound(page);

  await page.open(`/projects/${harbor}`);
  has(main(page), 'Came in, after fees $100.00 Costs from above unknown What is left cannot be said before the costs are known. $148.00 more in sales would cover the whole period.');
  // On the days that are known there is nothing to doubt: 18 x 8 = $144 in the first 18 days of November.
  await page.open(`/projects/${harbor}?from=2026-11-01&to=2026-11-18`);
  has(main(page), '$144.00 Nov 1 to 18');
  lacks(main(page), 'unknown', 'not complete');
});

test('a budget nobody can check is neither used up nor empty', async (t) => {
  const app = await brokenKey();
  const harbor = uidOf(app, 'Harbor');
  createBudget(app, { scope: 'project', target: harbor, amount: '300', currency: 'USD' });
  const page = await openPage(t, { app, path: '/budgets' });
  has(main(page), 'As far as anybody can tell, it stays inside. Not every day is fully known.');
  // 300 less what 17 days and today so far have probably cost, 17.65 x 8, for the 13.35 days to come: 158.83 / 13.35.
  assert.match(row(page, 'Harbor'), /unknown of \$300 Not known how much is used, 82% expected 13 days left, 17 days not fully known ≈ \$248\.00 \$11\.89 \$8\.00$/);
  assert.equal(page.document.querySelector('.meter').getAttribute('aria-label'), 'Not known how much is used, 82% expected');
  await page.click('link', 'Harbor', page.main);
  has(squeeze(page.text(page.dialog)), 'Unknown of $300, December 2026, 13 days left', 'Fri, Dec 18: unknown so far', 'Expected ≈ $248.00 by Dec 31, 82%', '17 days are not fully known. The real amount can be higher.');
  sound(page);
  for (const path of ['/', '/projects', `/projects/${harbor}`]) {
    await page.open(path);
    has(main(page), 'unknown of $300');
    lacks(main(page), '0% used', '$0.00');
  }

  // The same in the report, which knows nothing about it either.
  await page.open('/reports/budgets');
  has(main(page), 'Every budget as it counts itself');
  assert.match(row(page, 'Harbor'), /After credits \$300\.00 unknown unknown unknown \$248\.00 Not fully known 17$/);
});

test('where nothing was ever charged and nothing can be read, a budget expects something unknown', async (t) => {
  const app = await withOrbit({ a: { name: 'Big', sources: [project('p', 'Harbor')], entries: [] } }, { now: '2026-11-20T15:30:00Z' });
  app.answers.a = reply(401, { error: 'gone' });
  await runSync(app.at(NOW));
  const { budget } = createBudget(app, { scope: 'account', target: app.uids.a, amount: '300', currency: 'USD' });
  const page = await openPage(t, { app, path: `/budgets/${budget}` });
  has(squeeze(page.text(page.dialog)), 'Unknown of $300', 'Fri, Dec 18: unknown so far, nothing yet on that day. By Dec 31, unknown.', 'Expected unknown');
  lacks(squeeze(page.text(page.dialog)), '$0.00');
  sound(page);
});

test('what credits paid for was found, also next to a day nobody could read', async (t) => {
  // $2 a day, all of it paid by a credit. The 10th is missing.
  const entries = daily('2026-12-01', '2026-12-18', 'p', '2').filter((c) => c.day !== '2026-12-10');
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor')], entries, covered: [{ from: '2026-12-01', to: '2026-12-09' }, { from: '2026-12-11', to: '2026-12-18' }] } }, { now: NOW });
  createCredit(app, { scope: 'account', target: app.uids.a, name: 'Welcome', unit: 'USD', amount: '100', startsOn: '2026-12-01' });
  const page = await openPage(t, { app });
  has(main(page), '$0.00 this month, after credits', 'Studio is not complete', 'Fri, Dec 18: $0.00 so far, $0.00 on that day. By Dec 31, about $0.00.');
  await page.click('button', 'Show as table');
  assert.match(row(page, /^Thu, Dec 10/), /incomplete unknown \$0\.00$/, 'that day alone is unknown');
});

test('every account that is not complete is counted, also one that waits for a file', async (t) => {
  const app = await brokenKey();
  await importCharges(app, { text: 'Date,Item,Amount,Currency\n2026-12-01,Server,4.00,USD\n2026-12-02,Server,4.00,USD\n', file: 'december.csv', service: 'Hostline' });
  const page = await openPage(t, { app, path: '/spend' });
  await page.click('button', /2 accounts are not complete/);
  has(main(page), 'Dec 1 to 17, 2026 not read', 'Dec 3 to 17, 2026 not in a file yet');
});

test('the list of projects does not say what is left of one that also pays in another currency', async (t) => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p', 'Harbor'), project('q', 'Lantern')], entries: [...daily('2026-12-01', '2026-12-18', 'p', '2'), ...daily('2026-12-01', '2026-12-18', 'q', '2'), charge('2026-12-05', 'p', '148', { unit: 'EUR' })] },
  }, { now: NOW });
  matchProjects(app);
  for (const name of ['Harbor', 'Lantern']) createRevenue(app, { name: 'Sales', type: 'income', amount: '100', currency: 'USD', project: uidOf(app, name), day: '2026-12-05' });
  const page = await openPage(t, { app, path: '/projects' });
  assert.match(row(page, 'Lantern'), /\$100\.00 ?\$64\.00 left$/);
  assert.match(row(page, 'Harbor'), /€148\.00.* \$100\.00$/, '$64.00 is not what is left of it');
});

test('a budget on its last day says what the rest of it may cost', async (t) => {
  // $6 on each of 31 days, today's included, are $186 of $200. A quarter of the day is left, for another $1.50.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor')], entries: daily('2026-11-01', '2026-12-31', 'p', '6') } }, { now: '2026-12-31T18:00:00Z' });
  createBudget(app, { scope: 'all', amount: '200', currency: 'USD', warnAt: [95] });
  const page = await openPage(t, { app, path: '/budgets' });
  has(main(page), 'On course to stay inside it.');
  assert.match(row(page, 'All spend'), /\$186\.00 of \$200 93% 93% used, 93% expected ends today ≈ \$187\.50 \$14\.00 ?the rest of today \$6\.00$/);
  await page.click('link', 'All spend');
  has(squeeze(page.text(page.dialog)).replace(/\.(\d\d)a whole/, '.$1 a whole'), 'The rest of today may cost $14.00 a whole day costs $6.00 now');
  sound(page);
});

test('a day that has only begun is unknown until something is read of it', async (t) => {
  // Read at 23:00 yesterday, and not since.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor')], entries: daily('2026-10-20', '2026-12-17', 'p', '2') } }, { now: '2026-12-17T23:00:00Z' });
  const page = await openPage(t, { app: app.at(NOW) });
  has(main(page), '$34.00 this month', 'Last 7 days $12.00 Today so far unknown', 'Studio is not complete');
  sound(page);
  // Read again, with nothing today: that is known.
  app.answers.a.entries = daily('2026-10-20', '2026-12-17', 'p', '2');
  await runSync(app);
  await page.look();
  has(main(page), 'Last 7 days $12.00 Today so far $0.00', 'Fri, Dec 18: $34.00 so far, nothing yet on that day.');
  lacks(main(page), 'unknown', 'not complete');
});

test('an account that is not read any more may still cost something', async (t) => {
  const app = await withOrbit({ a: { name: 'Big', sources: [project('p', 'Harbor')], entries: daily('2026-10-20', '2026-11-20', 'p', '8') } }, { now: '2026-11-20T15:30:00Z' });
  await disconnect(app, app.uids.a);
  // Its last answer may have come later than the last day it said anything about.
  app.store.run("UPDATE account_sync SET last_good_at = '2026-12-18T00:30:00.000Z'");
  const page = await openPage(t, { app: app.at(NOW), path: `/accounts/${app.uids.a}` });
  has(main(page), 'Nothing is recorded this month It is not read any more, so CostWire does not know whether it still costs something.');
  for (const view of ['', '&view=lines']) {
    await page.open(`/spend?account=${app.uids.a}${view}`);
    has(main(page), 'Nothing is recorded here Big is not read any more, so CostWire does not know whether it still costs something.');
    lacks(main(page), 'Nothing was spent');
    sound(page);
  }
  await page.open(`/accounts/${app.uids.a}?period=last_month`);
  has(main(page), '$160.00'); // 20 x 8, and the last of these days was read in the afternoon
  assert.ok(page.has('button', /Big is not complete/));
});

test('without an exchange rate the pages say what was spent, and never that nothing was', async (t) => {
  // $10 a day, and everything is to be shown in euros.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor')], entries: daily('2026-12-01', '2026-12-18', 'p', '10') } }, { now: NOW });
  matchProjects(app);
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Sales', type: 'income', amount: '100', currency: 'USD', project: harbor, day: '2026-12-05' });
  updateSettings(app, { view: { currency: 'EUR', rates: 'manual' } });
  const page = await openPage(t, { app });
  for (const path of ['/', '/spend', `/accounts/${app.uids.a}`, `/projects/${harbor}`]) {
    await page.open(path);
    has(main(page), 'No exchange rate to EUR $180.00 was spent and cannot be shown in EUR.');
    lacks(main(page), 'Nothing was spent', 'No spend', '€0.00');
    assert.equal(page.get('link', 'Add a rate').getAttribute('href').split('/').at(-1), 'currency');
    sound(page);
  }
  for (const path of ['/spend?view=lines', '/accounts', '/projects']) {
    await page.open(path);
    // Half of today and 13 days more, $10 each. The lines are only what was charged.
    has(main(page), path === '/projects' ? '$180.00 is not in these totals, and ≈ $133.54 still to come is not in the forecast: there is no exchange rate to EUR. Add one' : '$180.00 is not in these totals: there is no exchange rate to EUR. Add one');
    lacks(main(page), '€0.00');
    sound(page);
  }
  await page.open('/revenue');
  has(main(page), 'Nothing this month is in EUR. $100.00 in revenue and $180.00 in costs are not in these totals, and ≈ $133.54 still to come is not in the forecast: there is no exchange rate to EUR.');
  sound(page);

  const { budget } = createBudget(app, { scope: 'all', amount: '500', currency: 'EUR' });
  await page.open('/budgets');
  has(main(page), 'As far as anybody can tell, it stays inside. Not everything has an exchange rate.', 'unknown of €500', '13 days left, $180.00 and $133.54 still to come without an exchange rate');
  lacks(main(page), '€0.00', '0% used');
  await page.open(`/budgets/${budget}`);
  has(squeeze(page.text(page.dialog)), 'Unknown', '$180.00 is not in these totals, and ≈ $133.54 still to come is not in the forecast: there is no exchange rate to EUR.');
  sound(page);

  // €1 is $1.25 from December 10 on: nine days of €8, and nine days nobody can turn into euros.
  addRate(app, { base: 'EUR', quote: 'USD', day: '2026-12-10', rate: '1.25' });
  await page.look();
  for (const path of ['/', '/spend', '/projects', '/accounts', `/accounts/${app.uids.a}`]) {
    await page.open(path);
    has(main(page), '€72.00', '$90.00 is not in these totals: there is no exchange rate to EUR.');
  }
  await page.open('/accounts');
  assert.match(row(page, 'Studio'), /€72\.00 ?without \$90\.00/);
});

test('two currencies: nothing is taken off that is in another one', async (t) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor')], entries: daily('2026-12-01', '2026-12-18', 'p', '3') } }, { now: NOW });
  matchProjects(app);
  const harbor = uidOf(app, 'Harbor');
  createRevenue(app, { name: 'Shop', type: 'income', amount: '650', currency: 'EUR', project: harbor, day: '2026-12-02' });
  const page = await openPage(t, { app, path: '/revenue' });
  assert.match(row(page, 'Harbor'), /€650\.00 \$54\.00 two currencies —$/);
  has(main(page), 'Harbor earns in one currency and pays in another. Choose one currency to see what is left.');
  await page.open(`/projects/${harbor}`);
  has(main(page), 'It earns in one currency and pays in another. Choose one currency to see what is left.');
  lacks(main(page), 'Left €650.00');
  sound(page);
});

test('a comparison says in a table as well whom it leaves out', async (t) => {
  const page = await openPage(t, { demo: demoBox({ now: NOW }), path: '/projects' });
  const { projects } = await page.api('/projects');
  const left = (name) => { const { without, late } = projects.find((p) => p.name === name).units[0].compare; return [without, late]; };
  assert.deepEqual([left('Clayframe'), left('Kitebook'), left('Inkwren')], [[['AWS'], []], [[], ['DigitalOcean']], [[], []]]);
  assert.match(row(page, 'Clayframe'), /up ?\d+%\*?\. Without AWS/);
  assert.match(row(page, 'Kitebook'), /DigitalOcean without the last days/);
  assert.doesNotMatch(row(page, 'Inkwren'), /[Ww]ithout/);
  await page.open('/');
  assert.match(row(page, 'Clayframe'), /Without AWS/);
});

test('a credit that pays for one key or one project is found where its account is', async (t) => {
  // $6 a day for nine days, of which the credit of Harbor pays $10.
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor'), project('q', 'Lantern')], entries: daily('2026-12-01', '2026-12-09', 'p', '6') } }, { now: '2026-12-10T12:00:00Z' });
  matchProjects(app);
  createCredit(app, { scope: 'project', target: uidOf(app, 'Harbor'), name: 'Launch credit', amount: '10', unit: 'USD', period: 'month' });
  createCredit(app, { scope: 'source', target: sourceId(app, 'q'), name: 'Trial', amount: '5', unit: 'USD', period: 'month' });
  const page = await openPage(t, { app, path: `/accounts/${app.uids.a}` });
  has(main(page), '$44.00 this month, after credits');
  assert.match(main(page), /Launch credit ?\$0\.00 left ?only for Harbor/i);
  assert.match(main(page), /Trial ?\$5\.00 left ?only for Lantern/i);
  lacks(main(page), 'Credits None');
  sound(page);
});

test('lines that are only for information are offered where there are lines, and are in no total', async (t) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor')], entries: [...daily('2026-12-01', '2026-12-05', 'p', '4'), charge('2026-12-05', 'p', '3', { kind: 'memo', item: 'included requests' })] } }, { now: NOW });
  const page = await openPage(t, { app, path: '/spend?view=lines' });
  has(main(page), '5 lines, together $20.00');
  await page.click('button', 'Filter');
  await page.click('field', 'For information');
  assert.equal(page.address, '/spend?view=lines&kind=memo');
  has(main(page), '1 line', 'included requests', '$3.00');
  lacks(main(page), 'together');
  await page.click('link', 'included requests');
  has(squeeze(page.text(page.dialog)), 'For information only. This line is in no total.');
  sound(page);
  // Where amounts are added up, asking for them would only find nothing.
  await page.open('/spend');
  await page.click('button', 'Filter');
  assert.deepEqual([page.has('field', 'Usage'), page.has('field', 'For information')], [true, false]);
});

test('the page of a project that was joined with another one answers what was asked', async (t) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p', 'Harbor'), project('q', 'Lantern')], entries: [...daily('2026-11-01', '2026-12-18', 'p', '1'), ...daily('2026-11-01', '2026-12-18', 'q', '2')] } }, { now: NOW });
  matchProjects(app);
  const [from, into] = [uidOf(app, 'Harbor'), uidOf(app, 'Lantern')];
  mergeProjects(app, { from, into });
  const page = await openPage(t, { app, path: `/projects/${from}?period=last_month` });
  assert.equal(page.address, `/projects/${into}?period=last_month`);
  has(main(page), '$90.00 November 2026'); // 30 days of $3
});

test('before anything is known there is no forecast, and no usual day', async (t) => {
  // Connected this morning: not a single full day.
  const app = testApp({ now: '2026-12-18T09:00:00Z' });
  app.answers.w = [{ unit: 'USD', amount: '50', label: 'Balance' }];
  const page = await openPage(t, { app, path: '/accounts/connect/wallet' });
  await page.fill('API key', 'w');
  await page.click('button', 'Connect Wallet');
  await runSync(app);
  await page.open('/accounts');
  assert.match(row(page, 'Wallet'), /\$50\.00 too new to say how long/);
  lacks(row(page, 'Wallet'), '≈', 'lasts');
  app.answers.w = [{ unit: 'USD', amount: '47', label: 'Balance' }];
  await runSync(app.at(NOW));
  await page.look();
  assert.match(row(page, 'Wallet'), /\$47\.00 too new to say how long .*\$3\.00 — /, 'spent since then, and nobody can say what a day costs');
  await page.open(`/accounts/${(await page.api('/accounts'))[0].uid}`);
  has(main(page), '$47.00 left', 'This month $3.00 Expected by Dec 31 —');
  sound(page);
});
