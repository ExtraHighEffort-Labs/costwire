// The frame around the pages: finding things, settings, alerts, filters, reports, signing in, and
// what is said when the program behind the page is gone.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccount } from '../../src/app/accounts.mjs';
import { demoBox } from '../../src/demo/demo.mjs';
import { parseAmount } from '../../src/engine/money.mjs';
import { formatAmount } from '../../src/engine/units.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { saveResult } from '../../src/store/ledger.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { testApp } from '../helpers/app.mjs';
import { nameOf, openPage, squeeze } from '../helpers/browser.mjs';
import { folder } from '../helpers/cli.mjs';
import { lint } from '../helpers/lint.mjs';
import { charge, daily, withOrbit } from '../helpers/scenes.mjs';

const NOW = '2026-12-18T15:30:00Z';
const demo = (t, path = '/') => openPage(t, { demo: demoBox({ now: NOW }), path });
const sound = (page) => assert.deepEqual(lint(page), []);
const dollars = (amount) => formatAmount(parseAmount(amount), 'USD');

test('typing goes anywhere, and Escape goes back to where you were', async (t) => {
  const page = await demo(t);
  const options = () => page.all('[role="option"]').map((o) => squeeze(o.querySelector('.cut').textContent));
  const chosen = () => page.all('[role="option"]').find((o) => o.getAttribute('aria-selected') === 'true');

  await page.click(page.document.querySelector('.jump'));
  assert.equal(nameOf(page.dialog), 'Go to');
  assert.equal(page.document.activeElement, page.get('field', 'Go to'), 'one can type at once');
  assert.deepEqual(options().slice(0, 3), ['Overview', 'Spend', 'Projects']);
  sound(page);
  await page.press('Escape');
  assert.equal(page.dialog, null);

  await page.press('k', { ctrlKey: true });
  await page.fill('Go to', 'open');
  const found = options();
  assert.ok(found.includes('OpenRouter') && found.includes('OpenAI Studio'), found.join(', '));
  assert.equal(squeeze(chosen().querySelector('.cut').textContent), found[0]);
  await page.press('ArrowDown');
  assert.equal(squeeze(chosen().querySelector('.cut').textContent), found[1]);
  assert.equal(page.get('field', 'Go to').getAttribute('aria-activedescendant'), chosen().getAttribute('id'));
  await page.press('ArrowUp');
  await page.press('ArrowUp');
  assert.equal(squeeze(chosen().querySelector('.cut').textContent), found.at(-1), 'the list goes round');
  await page.fill('Go to', 'zzz');
  assert.match(page.text(page.dialog), /Nothing by that name\./);
  await page.press('Enter');
  assert.ok(page.dialog, 'there is nowhere to go');

  await page.fill('Go to', 'inkw');
  await page.press('Enter');
  assert.deepEqual([page.dialog, page.title], [null, 'Inkwren']);
  // A window that is open already is not covered by another one.
  await page.open('/costs?add=1');
  await page.press('k', { ctrlKey: true });
  assert.equal(nameOf(page.dialog), 'New cost');
});

test('a setting is saved when it is chosen, and a number that is refused stays to be corrected', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/settings' });
  const settings = async () => (await page.api('/state')).settings;

  await page.choose('Appearance', 'Dark');
  const scheme = () => page.document.querySelector('meta[name="color-scheme"]').content;
  assert.deepEqual([scheme(), page.window.localStorage.getItem('costwire:theme')], ['dark', 'dark']);
  await page.choose('Appearance', 'Like the system');
  assert.deepEqual([scheme(), page.window.localStorage.getItem('costwire:theme')], ['light dark', null]);

  await page.fill('Read accounts', 'Every 3 hours');
  assert.deepEqual([(await settings()).sync.minutes, page.said], [180, 'Saved']);
  await page.click('field', 'Create projects automatically');
  assert.equal((await settings()).autoProjects, false);
  assert.ok(!page.has('link', 'Revenue'));
  await page.choose('Show revenue', 'Always');
  assert.ok(page.has('link', 'Revenue'), 'it is in the menu at once');

  await page.open('/settings/counting');
  await page.choose('When fixed costs count', /^Evened out/);
  await page.choose('How the rest of the month is estimated', /^This month so far/);
  assert.deepEqual(await settings().then((s) => [s.view.expenses, s.view.method]), ['spread', 'month']);

  await page.open('/settings/alerts');
  await page.choose('How much to mention', 'A lot');
  const days = /how many days left$/;
  await page.fill(days, '400');
  const field = page.get('field', days);
  assert.deepEqual([field.value, field.getAttribute('aria-invalid')], ['400', 'true']);
  assert.match(page.text(page.document.getElementById(field.getAttribute('aria-errormessage'))), /1 to 90|between 1 and 90/);
  sound(page);
  await page.fill(days, '21');
  assert.deepEqual([page.get('field', days).value, page.get('field', days).hasAttribute('aria-invalid')], ['21', false]);
  await page.click('field', 'Unusually expensive days Follows the choice above');
  const { alerts } = await settings();
  assert.deepEqual([alerts.sensitivity, alerts.runwayDays, alerts.off], ['high', 21, ['spike']]);
  await page.click('field', 'Unusually expensive days Follows the choice above');
  assert.deepEqual((await settings()).alerts.off, []);
});

test('the page about data says where it is, and what to do when that is inside the program', async (t) => {
  let app = null;
  let page = null;
  t.after(async () => { await page?.close(); await app?.close(); }); // before the folder is removed
  const dir = folder(t, 'page');
  app = testApp({ now: NOW, dataDir: dir });
  let moveTo = null;
  page = await openPage(t, { app, path: '/settings/data', before(server) {
    const { send } = server;
    server.send = async (method, target, options) => {
      const answer = await send(method, target, options);
      if (!target.endsWith('/state')) return answer;
      assert.deepEqual([answer.json.data.folder, answer.json.data.moveTo], [dir, null]);
      const json = { ...answer.json, data: { ...answer.json.data, moveTo } };
      return { ...answer, json, text: JSON.stringify(json) };
    };
  } });
  assert.ok(page.text().includes(`Where everything is ${dir}`), page.text());
  assert.match(page.text(), /It stays when you update or remove CostWire\. To remove your data as well, stop CostWire and delete this folder\./);
  sound(page);

  moveTo = '/home/me/.local/share/costwire';
  page.document.dispatchEvent({ type: 'visibilitychange', bubbles: true });
  await page.settle();
  assert.match(page.text(), /This is inside the folder of the program CostWire 0\.1\.0 kept its data here\. Before you delete or replace that folder, stop CostWire and move everything in here to: \/home\/me\/\.local\/share\/costwire/);
  assert.doesNotMatch(page.text(), /It stays when you update/);
  sound(page);
  await page.click('button', 'Copy the path to move to');
  assert.deepEqual(page.copied, [moveTo]);
});

test('one currency for everything, with rates of your own', async (t) => {
  const app = testApp({ now: NOW });
  const page = await openPage(t, { app, path: '/settings/currency' });
  const rates = async () => (await page.api('/rates')).manual;
  await page.fill('Show everything in', 'EUR');
  await page.choose('Where the rates come from', /^Your own/);
  assert.deepEqual(page.asked.filter((a) => a.includes('refresh')), [], 'choosing asks nobody');
  assert.match(page.text(), /There are none yet\./);

  await page.click('button', 'Add a rate');
  await page.fill('One', 'USD');
  await page.fill('Is worth', '0');
  await page.click('button', 'Add', page.dialog);
  assert.ok(page.dialog && page.has('field', 'Is worth'), 'nothing is worth nothing');
  await page.fill('Is worth', '0.92');
  await page.click('button', 'Add', page.dialog);
  assert.deepEqual([page.dialog, page.said], [null, 'Rate added']);
  assert.deepEqual((await rates()).map((r) => [r.base, r.quote, r.rate, r.day]), [['USD', 'EUR', '0.92', '2026-12-01']]);
  sound(page);

  await page.click('button', 'Remove the rate of USD and EUR from Dec 1, 2026');
  assert.deepEqual(await rates(), []);
  await page.click('button', 'Undo');
  assert.equal((await rates()).length, 1);
});

test('a page left open over midnight does not call the old month the new one', async (t) => {
  const app = await withOrbit({ a: { name: 'Orbit', sources: [{ kind: 'key', ref: 'k', name: 'k' }], entries: daily('2026-12-01', '2026-12-31', 'k', '10') } }, { now: '2026-12-31T23:30:00Z' });
  const page = await openPage(t, { app });
  assert.match(squeeze(page.text(page.main)), /\$310\.00 this month/);
  app.at('2027-01-01T09:00:00Z');
  await page.look();
  assert.doesNotMatch(squeeze(page.text(page.main)), /\$310\.00 this month|Today so far \$10\.00/);
  await page.open('/spend');
  await page.open('/');
  assert.doesNotMatch(squeeze(page.text(page.main)), /\$310\.00 this month/);
});

test('an alert about an unusual day says what went up', async (t) => {
  const page = await demo(t, '/alerts');
  const alert = (await page.api('/alerts')).open.find((a) => a.kind === 'spike');
  await page.click('link', alert.title, page.main);
  const table = () => page.dialog.querySelector('table');
  const line = (name) => page.text([...table().querySelectorAll('tbody tr')].find((r) => page.text(r).startsWith(name)));
  assert.match(page.text(page.dialog), /What went up Clayframe at OpenAI Studio went up by \$59\.24\. Using more added \$59\.24 and for \$0\.88 less not everything could be read\. Prices were about the same\. What went up most is gpt-image-2, output_tokens: \$57\.80, up from \$3\.34\./);
  assert.match(page.text(page.dialog), /How sure this is AWS could not be read in full for this day\./);
  assert.match(line('gpt-image-2, output_tokens'), /OpenAI \$3\.34 ?111,249 tokens \$57\.80 ?1\.93 million tokens \+\$54\.46$/);
  assert.match(line('Amazon CloudFront'), /\$0\.36 unknown unknown$/, 'what could not be read is not nothing');
  sound(page);
  await page.choose('Split by', 'Account', page.dialog);
  assert.match(line('OpenAI Studio'), /\$3\.96 \$63\.20 \+\$59\.24$/);
  sound(page);
  assert.ok(!page.has('link', /^Set a budget/, page.dialog), 'Clayframe has one');
  await page.click('link', 'OpenAI Studio', table());
  assert.deepEqual([page.dialog, page.title], [null, 'Spend']);
  assert.match(page.text(), /\$63\.20/);
  sound(page);

  // Other kinds are as they were, and ask for nothing more.
  const other = (await page.api('/alerts')).open.find((a) => a.kind === 'balance');
  page.asked.length = 0;
  await page.open(`/alerts/${other.id}`);
  assert.ok(!page.text(page.dialog).includes('What went up') && !page.asked.some((a) => a.includes('investigation')));
});

test('two periods are compared, and others can be chosen', async (t) => {
  const page = await demo(t, '/spend?month=2026-11');
  await page.click('link', 'What changed', page.main);
  assert.deepEqual([page.title, page.address], ['What changed', '/spend/changes?month=2026-11']);
  const text = () => page.text();
  assert.match(text(), /November 2026, next to October 2026\. Only days that are over\./);
  // The same numbers as the API and the page about spend, before credits.
  const said = await page.api('/spend/changes?month=2026-11');
  const usd = said.changes[0];
  assert.deepEqual(usd.without, ['DeepSeek']);
  assert.ok(text().includes(`Without DeepSeek, it came to ${dollars(usd.now)}, ${dollars(usd.usual === usd.now ? '0' : String(Math.abs(Number(usd.extra)).toFixed(6)))} ${Number(usd.extra) < 0 ? 'less' : 'more'} than ${dollars(usd.usual)}.`), text().slice(0, 400));
  assert.match(text(), /DeepSeek is left out on both sides/);
  sound(page);

  await page.click('button', 'The time before');
  await page.fill('Compare with a month', 'September 2026');
  assert.equal(page.address, '/spend/changes?month=2026-11&against=2026-09');
  assert.match(text(), /November 2026, next to September 2026/);
  await page.click('button', 'September 2026');
  await page.fill('From', '2026-10-05');
  await page.fill('To', '2026-10-09');
  await page.click('button', 'Compare');
  assert.match(text(), /next to Oct 5 to 9\b/);
  assert.match(text(), /not equally long: 30 days and 5 days/);
  sound(page);
  // Days that cannot be compared are explained, and the choice stays there.
  await page.open('/spend/changes?month=2026-11&against=2026-11-20..2026-12-02');
  assert.match(text(), /These two cannot be compared.*share some days/);
  assert.ok(page.has('button', 'Filter'));
  sound(page);
  await page.open('/spend/changes?month=2026-11&provider=openai');
  await page.choose('Split by', 'Key', page.main);
  assert.ok(page.has('link', 'Inkwren', page.main));
  // Fixed costs are no account, and still have a name where one is chosen.
  await page.open('/spend/changes?month=2026-11&account=fixed');
  assert.ok(page.has('button', /Fixed costs/) && !text().includes('…'), text().slice(0, 300));
  // With nothing to say about how sure it is, there is no empty heading.
  const nothing = '/spend/changes?from=2026-11-01&to=2026-11-07&account=fixed&kind=tax';
  assert.deepEqual((await page.api(nothing)).certainty, []);
  await page.open(nothing);
  assert.match(text(), /Nothing to compare/);
  assert.ok(!text().includes('How sure this is'));
  sound(page);
});

test('an alert is put aside and taken back', async (t) => {
  const page = await demo(t, '/alerts');
  const lists = async () => { const a = await page.api('/alerts'); return Object.fromEntries(['open', 'snoozed', 'dismissed'].map((k) => [k, a[k].length])); };
  const before = await lists();
  assert.ok(before.open > 3 && before.dismissed === 0, JSON.stringify(before));
  const [first, second] = (await page.api('/alerts')).open;

  await page.click('button', `Dismiss: ${first.title}`);
  assert.deepEqual(await lists(), { ...before, open: before.open - 1, dismissed: 1 });
  assert.ok(!page.has('link', first.title, page.main));
  assert.match(page.said, /^Dismissed\./);
  await page.click('button', 'Undo');
  assert.deepEqual(await lists(), before);
  assert.ok(page.has('link', first.title, page.main));

  await page.click('link', second.title, page.main);
  assert.equal(nameOf(page.dialog), second.title);
  sound(page);
  await page.click('button', 'Snooze', page.dialog);
  await page.click('button', 'For a week');
  assert.deepEqual([page.dialog, page.address, await lists()], [null, '/alerts', { ...before, open: before.open - 1, snoozed: before.snoozed + 1 }]);
  await page.click('link', /^Snoozed/);
  assert.match(page.text(), /back in 7 days/);
  await page.click('button', `Open again: ${second.title}`);
  assert.deepEqual(await lists(), before);

  // A kind nobody wants to hear about, and how to hear about it again.
  await page.open(`/alerts/${first.id}`);
  await page.click('button', 'Do not look for these any more');
  assert.deepEqual((await page.api('/state')).settings.alerts.off, [first.kind]);
  assert.ok(!page.has('link', first.title, page.main));
  await page.click('button', 'Undo');
  assert.deepEqual((await page.api('/state')).settings.alerts.off, []);
});

test('a chart can be read as a table, and the parts of its bars add up', async (t) => {
  const page = await demo(t, '/spend?group=provider&from=2026-10-15&to=2026-11-30');
  await page.click('button', 'Show as table');
  const { series, rows } = await page.api('/spend?group=provider&from=2026-10-15&to=2026-11-30&stack=1');
  const [head, ...days] = page.all('row', page.document.querySelector('figure')).map((r) => [...r.children].map((cell) => page.text(cell)));
  const names = Object.fromEntries(rows.map((r) => [r.key, r.name]));
  assert.deepEqual(head, ['Day', 'Spent', ...series.parts.map((key) => names[key]), 'Everything else']);
  assert.equal(days.length, 47);
  const cents = (text) => Math.round(Number(text.replace(/[$,]/g, '')) * 100);
  for (const [day, spent, ...parts] of days) assert.ok(Math.abs(cents(spent) - parts.reduce((sum, p) => sum + cents(p), 0)) <= parts.length / 2, `${day}: ${parts.join(' + ')} is ${spent}`);
  assert.ok(days.some((d) => cents(d.at(-1)) > 0));
  sound(page);
});

test('spend is narrowed down step by step, and the address says how', async (t) => {
  const page = await demo(t, '/spend');
  const spend = (question) => page.api(`/spend?${question}`);
  const inkwren = (await page.api('/projects')).projects.find((p) => p.name === 'Inkwren');

  await page.click('button', 'Filter');
  await page.fill('Search filters', 'ink');
  await page.click('field', 'Inkwren');
  assert.equal(page.address, `/spend?project=${inkwren.key}`);
  await page.fill('Search filters', 'openai');
  await page.click('field', 'OpenAI', page.get('group', 'Service'));
  assert.equal(page.address, `/spend?project=${inkwren.key}&provider=openai`);
  const { units } = await spend(`project=${inkwren.key}&provider=openai`);
  assert.ok(page.text().includes(`$${units[0].total.net.split('.')[0]}.`), `${units[0].total.net} is on the page`);
  sound(page);

  await page.click('button', 'Without the filter Inkwren');
  assert.equal(page.address, '/spend?provider=openai');
  await page.click('button', 'The month before');
  assert.equal(page.address, '/spend?provider=openai&month=2026-11');
  assert.ok(page.has('button', 'November 2026'));
  await page.click('button', 'The month after');
  assert.equal(page.address, '/spend?provider=openai', 'this month needs no address');

  // Any days, from the menu with the calendar.
  await page.click('button', 'This month');
  await page.fill('From', '2026-12-05');
  await page.fill('To', '2026-12-11');
  await page.click('button', 'Show');
  assert.equal(page.address, '/spend?provider=openai&from=2026-12-05&to=2026-12-11');
  assert.ok(page.has('button', 'Dec 5 to 11'));

  await page.click('link', 'Projects', page.document.querySelector('.sidebar'));
  await page.back();
  assert.equal(page.address, '/spend?provider=openai&from=2026-12-05&to=2026-12-11');
});

test('days that nobody could read are unknown on every page, never $0.00', async (t) => {
  // AWS refuses its key since December 14. Claude was read, and its credit paid for all of it.
  const days = 'from=2026-12-15&to=2026-12-17';
  const page = await demo(t, `/spend?${days}&group=provider`);
  const row = (name) => squeeze(page.get('row', name).textContent);
  assert.match(row('AWS'), /unknown$/);
  assert.doesNotMatch(row('AWS'), /\$/);
  assert.match(row('Claude'), /\$0\.00$/, 'this one is known');

  await page.click('link', 'AWS');
  const big = () => squeeze(page.main.querySelector('.big')?.textContent ?? '');
  assert.equal(big(), 'Unknown');
  assert.ok(page.has('button', /AWS is not complete/));
  await page.click('link', 'Lines');
  assert.match(page.text(), /Nothing is recorded here Something may have been spent all the same\. AWS is not complete Show this month/);
  assert.doesNotMatch(page.text(), /Nothing was spent/);
  await page.click('button', /AWS is not complete/);
  assert.ok(page.has('link', /Dec 15 to 17, 2026 not read$/));
  sound(page);

  const aws = (await page.api('/accounts')).find((a) => a.provider === 'aws').uid;
  await page.open(`/accounts/${aws}?${days}`);
  assert.equal(big(), 'Unknown');
  sound(page);
  // Where every account was read, nothing means nothing.
  await page.open('/spend?provider=openai&project=none&environment=staging&view=lines');
  assert.match(page.text(), /Nothing was spent here No charge in this period fits what you asked for\./);
});

test('a day the provider has yet to report is unknown, and the page says why', async (t) => {
  // AWS needs a day to say what one cost. It was read at noon, and has not said anything about yesterday.
  const app = testApp({ now: '2026-12-18T12:00:00Z' });
  const id = createAccount(app, { provider: 'aws', name: 'AWS' });
  const range = { from: '2026-12-01', to: '2026-12-17' };
  saveResult(app.store, { id, provider: 'aws' }, readResult({ entries: daily('2026-12-01', '2026-12-16', null, '1'), covered: [range] }, { range }), { now: app.now() });
  const page = await openPage(t, { app, path: '/spend?period=yesterday' });
  assert.match(page.text(), /Unknown Dec 17, 2026 Nothing has arrived for this time yet\. Some providers need a day or two\./);
  sound(page);
  await page.open('/spend');
  assert.match(page.text(), /\$16\.00/);
  assert.doesNotMatch(page.text(), /Nothing has arrived/);
});

test('a comparison says which days it sets against each other, and which accounts are not in it', async (t) => {
  const page = await demo(t, '/spend?period=7d');
  const { now, before } = (await page.api('/spend?period=7d')).units[0].compare;
  await page.click('button', 'Dec 6 to 11');
  const text = page.text();
  assert.ok(text.includes(`Dec 12 to 17 ${dollars(now)} Dec 6 to 11 ${dollars(before)}`), text);
  assert.match(text, /AWS is left out too: a day is not fully known, or an amount has no exchange rate\. DigitalOcean reports a day or two late, so the last days there are left out on both sides\./);
  sound(page);
});

test('a report prints, and its files answer the same question', async (t) => {
  const page = await demo(t, '/reports/projects?month=2026-11');
  await page.click('button', 'Options');
  await page.choose('Amounts', 'Before credits');
  assert.equal(page.address, '/reports/projects?month=2026-11&basis=gross');
  assert.ok(page.has('button', 'Undo: Before credits'));
  sound(page);

  await page.click('button', 'Save or print');
  await page.click('button', 'Print, or save as PDF');
  assert.equal(page.printed.length, 1);

  await page.click('button', 'Save or print');
  const files = page.all('a[download]');
  const csv = files.filter((a) => a.getAttribute('href').includes('format=csv'));
  const json = files.find((a) => a.getAttribute('href').includes('format=json'));
  assert.ok(csv.length && json);
  const doc = JSON.parse((await page.server.send('GET', json.getAttribute('href'))).text);
  assert.deepEqual([doc.period.from, doc.options.basis], ['2026-11-01', 'gross']);
  for (const link of csv) {
    const { status, headers, text } = await page.server.send('GET', link.getAttribute('href'));
    assert.deepEqual([status, /^text\/csv/.test(headers['content-type']), /^attachment; filename="/.test(headers['content-disposition'])], [200, true, true]);
    const [, rows] = /([\d,]+) rows?$/.exec(nameOf(link));
    assert.ok(text.trim().split('\r\n').length > Number(rows.replace(',', '')), `${nameOf(link)}: every row and a head`);
  }
});

test('a page opened on old numbers reads no provider by itself, only when somebody asks for it', async (t) => {
  // 0.1.0 read every provider as soon as its page was opened, even where that was switched off.
  const app = await withOrbit({ a: { name: 'Studio', entries: [charge('2026-12-08', null, '5')] } }, { now: '2026-12-10T12:00:00Z', env: { SYNC_INTERVAL_MINUTES: '0' } });
  app.at('2026-12-14T12:00:00Z');
  const before = app.calls.length;
  const page = await openPage(t, { app });
  for (const at of ['/accounts', `/accounts/${app.uids.a}`, '/']) await page.open(at);
  assert.match(page.text(page.document.querySelector('.sidebar')), /Read 4 days ago/);
  assert.deepEqual([page.asked.filter((a) => !a.startsWith('GET ')), app.calls.length - before], [[], 0]);

  let answer;
  app.answers.a = new Promise((resolve) => { answer = () => resolve({ entries: [charge('2026-12-08', null, '5'), charge('2026-12-13', null, '2')] }); });
  const side = page.document.querySelector('.sidebar');
  await page.click('button', 'Read all accounts now', side);
  assert.match(page.text(side), /Reading Studio…/);
  answer();
  await runSync(app); // joins the one that is going on
  page.document.dispatchEvent({ type: 'visibilitychange', bubbles: true });
  await page.settle();
  assert.match(page.text(side), /Read just now/);
  assert.match(page.text(page.main), /\$7\.00/);
  assert.deepEqual(page.wrong, []);
});

test('when the program is gone the page says so, keeps what it had, and comes back by itself', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/costs' });
  const look = async () => { page.document.dispatchEvent({ type: 'visibilitychange', bubbles: true }); await page.settle(); };
  const { send } = page.server;
  page.server.send = async () => { throw new TypeError('fetch failed'); };
  await look();
  assert.equal(page.title, 'Fixed costs');
  const warnings = () => page.all('[role="alert"]').map((node) => page.text(node));
  assert.deepEqual(warnings(), ['CostWire does not answer. Is it still running? What you see is from before.']);
  // Something that is sent meanwhile says so where it was sent, and what was typed is still there.
  await page.open('/costs?add=1');
  await page.fill('What it is', 'Mail server');
  await page.fill('Price', '4');
  await page.click('button', 'Add cost');
  assert.match(page.text(page.dialog), /CostWire does not answer/);
  assert.equal(page.get('field', 'What it is').value, 'Mail server');

  page.server.send = send;
  await page.click('button', 'Add cost');
  assert.equal(page.said, 'Mail server was added');
  await look();
  assert.deepEqual(warnings(), []);
});

test('a page nobody saw before waits for the program, and is there when it is back', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/costs' });
  const { send } = page.server;
  page.server.send = async () => { throw new TypeError('fetch failed'); };
  await page.open('/budgets');
  // The page asks how things stand at once, not at its next turn, and says it once.
  assert.deepEqual(page.all('[role="alert"]').map((node) => page.text(node)), ['CostWire does not answer. Is it still running? What you see is from before.']);
  assert.match(page.text(page.main), /Waiting for CostWire/);
  page.server.send = send;
  page.document.dispatchEvent({ type: 'visibilitychange', bubbles: true });
  await page.settle();
  assert.match(page.text(page.main), /Decide what things may cost/);
  assert.deepEqual(page.all('[role="alert"]').length, 0);
});

test('when the program was updated behind an open page, the page offers to load the new one', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/costs' });
  assert.ok(!page.has('button', 'Load the new version'));
  const { send } = page.server;
  page.server.send = async (method, target, options) => {
    const answer = await send(method, target, options);
    if (!target.endsWith('/state')) return answer;
    const json = { ...answer.json, version: '9.9.9' };
    return { ...answer, json, text: JSON.stringify(json), raw: Buffer.from(JSON.stringify(json)) };
  };
  page.document.dispatchEvent({ type: 'visibilitychange', bubbles: true });
  await page.settle();
  assert.match(page.text(page.document.body), /CostWire was updated to 9\.9\.9\./);
  assert.ok(page.has('button', 'Load the new version'));
});

test('nothing answers from the start', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), before: (server) => { const { send } = server; server.gone = true; server.send = async (...args) => { if (server.gone) throw new TypeError('fetch failed'); return send(...args); }; } });
  assert.match(page.text(), /CostWire does not answer.*npm start.*This page comes back by itself\./);
  page.server.gone = false;
  page.document.dispatchEvent({ type: 'visibilitychange', bubbles: true });
  await page.settle();
  assert.equal(page.title, 'Welcome');
});

test('an access token is asked for, and only the right one opens the page', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), token: 'correct-horse-battery', path: '/budgets' });
  assert.match(page.text(), /This CostWire asks for its access token/);
  await page.fill('Access token', 'wrong');
  await page.click('button', 'Open');
  const field = page.get('field', 'Access token');
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.ok(page.text(page.document.getElementById('token-wrong')).length > 10);
  await page.fill('Access token', 'correct-horse-battery');
  await page.click('button', 'Open');
  assert.deepEqual([page.title, page.address], ['Budgets', '/budgets'], 'where one wanted to go');
  assert.ok(!page.window.localStorage.length, 'the token is not kept in the page');

  await page.click('link', 'Settings');
  await page.click('button', 'Sign out');
  assert.match(page.text(), /This CostWire asks for its access token/);
});

test('signing out is only offered where one signs in', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/settings' });
  assert.ok(page.has('heading', 'Show revenue'));
  assert.ok(!page.has('button', 'Sign out'));
});

test('the demo lives next to the real thing, and neither leads into the other by accident', async (t) => {
  const real = await openPage(t, { app: testApp({ now: NOW }), demo: demoBox({ now: NOW }) });
  await real.click('link', 'Open the demo');
  assert.deepEqual([real.document.left, real.title], [['/demo/'], 'Welcome'], 'a page of its own, not a view of this one');
  await real.close();

  const page = await openPage(t, { app: testApp({ now: NOW }), demo: demoBox({ now: NOW }), path: '/demo/' });
  assert.equal(page.title, 'Overview');
  assert.match(page.text(page.document.querySelector('.banner')), /Every name and amount here is invented\./);
  await page.click('link', 'Budgets', page.document.querySelector('.sidebar'));
  assert.deepEqual([page.title, page.address], ['Budgets', '/demo/budgets']);
  for (const link of page.all('a[href^="/"]')) assert.ok(/^\/demo(\/|$)/.test(link.getAttribute('href')) || nameOf(link) === 'Leave the demo', `${nameOf(link)} → ${link.getAttribute('href')}`);
  assert.ok(page.asked.every((a) => a.startsWith('GET /demo/api/v1/')), 'it asks the demo only');

  // Changes are for trying things out, and gone after starting over.
  const budgets = (await page.server.send('GET', '/demo/api/v1/budgets')).json;
  await page.server.send('PATCH', `/demo/api/v1/budgets/${budgets[0].uid}`, { headers: { 'sec-fetch-site': 'same-origin' }, body: { name: 'Something else' } });
  await page.click('button', 'Start over');
  assert.deepEqual([page.title, page.said], ['Overview', 'The demo starts over']);
  assert.ok((await page.server.send('GET', '/demo/api/v1/budgets')).json.every((b) => b.name !== 'Something else'));
  await page.click('link', 'Leave the demo');
  assert.deepEqual(page.document.left, ['/']);
});
