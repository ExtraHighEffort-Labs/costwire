// Connecting, reading files and keeping accounts, from the page. A key goes to the server and to
// nowhere else: not into the address, not into what the browser remembers, not back onto the page.

import test from 'node:test';
import assert from 'node:assert/strict';
import { adoptEnvironment, connect } from '../../src/app/accounts.mjs';
import { listAccounts } from '../../src/app/accounts-view.mjs';
import { makeBackup, restoreBackup } from '../../src/app/backups.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { testApp, dollars } from '../helpers/app.mjs';
import { openPage, squeeze } from '../helpers/browser.mjs';
import { folder, keyring } from '../helpers/cli.mjs';
import { damage } from '../helpers/damage.mjs';
import { lint } from '../helpers/lint.mjs';
import { reply } from '../helpers/provider.mjs';
import { daily, project, withOrbit } from '../helpers/scenes.mjs';

const NOW = '2026-12-18T15:30:00Z';
const sound = (page) => assert.deepEqual(lint(page), []);
/** Everywhere a key could have been left behind. */
const traces = (page) => [page.document.body.textContent, ...page.document.querySelectorAll('input, textarea').map((f) => f.value), ...page.window.entries.map((e) => `${e.url} ${JSON.stringify(e.state)}`), ...page.asked,
  ...['theme', 'key', 'paste'].map((k) => page.window.localStorage.getItem(`costwire:${k}`))].join('\n');

test('connecting: what the key can do is said first, a refused key is explained, an accepted one is gone', async (t) => {
  const app = testApp({ now: NOW });
  app.answers['orbit-wrong'] = reply(401, { error: 'bad key orbit-wrong' });
  app.answers['orbit-right'] = { identity: { id: 'org_1', label: 'Studio' }, sources: [project('p1', 'Inkwren')], entries: daily('2026-12-01', '2026-12-18', 'p1', '10') };
  const page = await openPage(t, { app, path: '/accounts' });
  await page.click('link', 'Connect an account', page.main);
  await page.fill('Find a provider', 'orb');
  await page.click('link', /^Orbit/);
  assert.equal(page.address, '/accounts/connect/orbit');
  sound(page);
  for (const words of ['It can only read.', 'Where it is kept', 'To take it back', 'to read costs', 'Nobody has tried it with a live account yet']) assert.ok(page.text().includes(words), words);

  await page.click('button', 'Connect Orbit');
  assert.equal(page.document.activeElement, page.get('field', 'API key'), 'the empty field gets the focus');
  sound(page);
  await page.fill('API key', 'orbit-wrong');
  await page.click('button', 'Connect Orbit');
  assert.match(page.text(), /Orbit account: HTTP 401, bad key \[hidden\]/, 'what the provider said, without the key it repeated');
  sound(page);

  await page.fill('API key', 'orbit-right');
  await page.click('button', 'More settings');
  await page.fill('Name optional', 'Studio');
  await page.click('button', 'Connect Orbit');
  assert.match(page.text(), /Studio is connected/);
  assert.ok(!traces(page).includes('orbit-right'), 'the key is nowhere on the page');
  await page.look();
  assert.match(page.text(), /This month so far: \$180\.00/);
  sound(page);
  await page.click('link', 'Open it');
  assert.equal(page.title, 'Studio');
  sound(page);
  const [account] = await page.api('/accounts');
  assert.deepEqual([account.name, account.credential.power, account.month[0].total.net], ['Studio', 'read-only', '180']);

  // The same account again, with another key: nobody guesses what that means.
  app.answers['orbit-second'] = app.answers['orbit-right'];
  await page.open('/accounts/connect/orbit');
  await page.fill('API key', 'orbit-second');
  await page.click('button', 'Connect Orbit');
  assert.match(page.text(), /already|Studio/);
  sound(page);
  await page.click('button', 'Use it for Studio');
  assert.deepEqual([(await page.api('/accounts')).length, /Studio (is connected|uses the new key)/.test(page.text())], [1, true]);
  assert.ok(!traces(page).includes('orbit-second'));
});

test('two accounts of one provider are told apart by whose they are, and are never named after it', async (t) => {
  const app = testApp({ now: NOW });
  const says = (id, label) => ({ identity: { id, label }, sources: [], entries: daily('2026-12-01', '2026-12-18', null, '1') });
  Object.assign(app.answers, { 'orbit-one': says('org_1', 'jane@home.example'), 'orbit-two': says('org_2', 'Paper Crane') });
  const page = await openPage(t, { app, path: '/accounts/connect/orbit' });
  assert.ok(!page.has('field', 'Name optional'), 'the first one needs no name');
  await page.click('button', 'More settings');
  assert.equal(page.get('field', 'Name optional').getAttribute('placeholder'), 'Orbit');
  await page.fill('API key', 'orbit-one');
  await page.click('button', 'Connect Orbit');
  assert.match(page.text(), /Orbit is connected/);
  await page.open('/accounts');
  assert.doesNotMatch(page.text(), /jane@home/, 'there is nothing to tell apart');

  await page.open('/accounts/connect/orbit');
  assert.equal(page.get('field', 'Name optional').getAttribute('placeholder'), 'Orbit 2');
  assert.match(page.text(), /You have an account of Orbit already\. A name tells them apart\./);
  sound(page);
  await page.fill('API key', 'orbit-two');
  await page.click('button', 'Connect Orbit');
  assert.match(page.text(), /Orbit 2 is connected/);
  await page.open('/accounts');
  const rows = () => page.all('row').map((r) => squeeze(r.textContent)).filter((r) => r.includes('Orbit'));
  assert.equal(rows().length, 2);
  assert.match(rows().join('\n'), /Orbit jane@home\.example.*\n.*Orbit 2 Paper Crane|Orbit 2 Paper Crane.*\n.*Orbit jane@home\.example/);
  sound(page);

  // A key for the first one, pasted again: the question says which of the two is meant.
  app.answers['orbit-three'] = app.answers['orbit-one'];
  await page.open('/accounts/connect/orbit');
  await page.fill('API key', 'orbit-three');
  await page.click('button', 'Connect Orbit');
  assert.match(page.text(), /“Orbit” \(jane@home\.example\) is already connected\. Use this key for it from now on\?/);
});

test('a pasted key finds its provider, and is handed over once', async (t) => {
  const key = `sk-or-v1-${'0a1b2c3d'.repeat(8)}`; // the shape of one, and nobody's
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/accounts/connect' });
  await page.fill('Paste a key, or the lines of a .env file', 'hello there');
  assert.match(page.text(), /This does not look like a key CostWire knows\./);
  await page.fill('Paste a key, or the lines of a .env file', `OPENROUTER_MANAGEMENT_KEY=${key}`);
  assert.match(page.text(), /OpenRouter .*Ready to connect/);
  sound(page);
  await page.click('button', 'Continue');
  assert.equal(page.address, '/accounts/connect/openrouter');
  const field = () => page.all('field').find((f) => (f.getAttribute('class') ?? '').includes('key'));
  assert.equal(field().value, key);
  assert.ok(!page.window.entries.some((e) => `${e.url}${JSON.stringify(e.state)}`.includes(key)) && !page.asked.join().includes(key), 'not in any address');
  await page.open('/accounts/connect');
  await page.open('/accounts/connect/openrouter');
  assert.equal(field().value, '', 'it is not kept for later');
});

test('several pasted keys: what each could do is said before any of them is connected', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/accounts/connect' });
  await page.fill('Paste a key, or the lines of a .env file', `RESEND_API_KEY=re_${'a1b2c3d4'}_${'a1b2c3d4'.repeat(3)}\nDEEPSEEK_API_KEY=sk-${'0a1b2c3d'.repeat(4)}\nOPENROUTER_MANAGEMENT_KEY=sk-or-v1-${'0a1b2c3d'.repeat(8)}`);
  assert.ok(page.has('button', 'Connect all 3'));
  const providers = (await page.api('/providers')).providers;
  for (const [id, power, words] of [['resend', 'full', 'Can do much more than read'], ['deepseek', 'full', 'Can do much more than read'], ['openrouter', 'read-only', 'Can only read']]) {
    const [way] = providers.find((p) => p.id === id).ways;
    assert.equal(way.power, power);
    assert.ok(squeeze(page.text()).includes(squeeze(`${words}. ${way.warning}`)), id);
  }
  assert.deepEqual(await page.api('/accounts'), []);
  sound(page);
});

test('lines that could not be read are counted and named on the page of the account', async (t) => {
  const app = testApp({ now: NOW, env: { ORBIT_KEY: 'orbit-from-outside' } });
  const odd = Array.from({ length: 22 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, source: null, item: 'model-z', amount: 'n/a', unit: 'USD' }));
  app.answers['orbit-from-outside'] = { identity: { id: 'org_1', label: 'Studio' }, sources: [{ kind: 'project', id: '', name: 'Harbor' }], entries: [...daily('2026-12-01', '2026-12-18', null, '1'), ...odd] };
  adoptEnvironment(app);
  await runSync(app);
  const [{ uid }] = listAccounts(app);
  const page = await openPage(t, { app, path: `/accounts/${uid}` });
  assert.match(page.text(), /23 lines that could not be read/);
  const list = [...page.document.querySelectorAll('details')].find((d) => d.querySelector('summary').textContent.startsWith('23 lines'));
  const lines = [...list.querySelectorAll('li')].map((li) => li.textContent);
  assert.deepEqual([lines.length, lines[0], lines[1], lines.at(-1)], [21, 'A project or a key: has no id', 'Nov 1, model-z: amount is not a number', '3 more']);
  sound(page);
});

test('erasing an account whose key is in the environment says that it would come back', async (t) => {
  const app = testApp({ now: NOW, env: { ORBIT_KEY__SHOP: 'orbit-from-outside' } });
  app.answers['orbit-from-outside'] = { identity: { id: 'org_1', label: 'Studio' }, sources: [], entries: daily('2026-12-01', '2026-12-18', null, '1') };
  adoptEnvironment(app);
  const [{ uid }] = listAccounts(app);
  const page = await openPage(t, { app, path: `/accounts/${uid}` });
  const says = async () => {
    await page.click('button', 'More');
    await page.click('button', 'Erase with its history…');
    const text = squeeze(page.dialog.textContent);
    await page.click('button', 'Cancel');
    return /Its key is in the environment, as ORBIT_KEY__SHOP\. Remove it there first\. Otherwise the account comes back with the next reading\./.test(text);
  };
  assert.equal(await says(), true);
  sound(page);
  await page.click('button', 'More');
  await page.click('button', 'Disconnect…');
  await page.click('button', 'Disconnect', page.dialog);
  assert.equal(await says(), true, 'also when it is not read any more');
  delete app.env.ORBIT_KEY__SHOP;
  assert.equal((await page.api(`/accounts/${uid}`)).inEnvironment, null, 'nothing to say once it is gone');
});

const HOSTLINE = ['Hostline GmbH,Invoice 2026-11-0042', '', 'Date,Description,Project,Amount (EUR)', '03/11/2026,CX22 server,Inkwren,"1,50"', '04/11/2026,CX22 server,Inkwren,"1,50"', '04/11/2026,CPX41 server,Kitebook,"10,00"', 'Total,,,"13,00"'].join('\n');
const file = (text, name) => new File([text], name, { type: 'text/csv' });

test('a file: only what it leaves open is asked, and it can be taken out and put back', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/accounts/import' });
  sound(page);
  await page.pick('Choose a file', file('PK\u0003\u0004 not a table', 'charges.xlsx'));
  assert.match(page.text(), /Excel|CSV/, 'a file of another kind is named, not guessed at');
  sound(page);
  await page.pick(page.has('field', 'Another file') ? 'Another file' : 'Choose a file', file(HOSTLINE, 'hostline-november.csv'));
  assert.match(page.text(), /What does 03\/11\/2026 mean\?/);
  assert.match(page.text(), /€13\.00/);
  sound(page);
  // Too early: every open question says so.
  await page.click('button', /^Add/);
  assert.ok(page.document.querySelectorAll('[aria-invalid="true"]').length >= 2);
  assert.deepEqual(await page.api('/imports'), []);

  await page.choose('What does 03/11/2026 mean?', 'Nov 3, 2026');
  await page.fill('Service', 'Hostline');
  await page.click('button', 'Yes, it is all of November');
  sound(page);
  await page.click('button', /^Add €13\.00 to Hostline/);
  sound(page);
  const [read] = await page.api('/imports');
  assert.deepEqual([read.file, read.from, read.to, read.totals], ['hostline-november.csv', '2026-11-01', '2026-11-30', [{ unit: 'EUR', amount: '13', lines: 3 }]]);
  const total = async () => (await page.api('/spend?month=2026-11')).units.map((u) => [u.unit, u.total.net]);
  assert.deepEqual(await total(), [['EUR', '13']]);

  await page.click('button', 'Read another file');
  await page.click('button', /^Take it out: hostline-november\.csv/);
  assert.deepEqual([page.said, await total()], ['hostline-november.csv does not count any more', []]);
  // Without a file that counts there is nothing to bring its account back for.
  const [{ uid }] = await page.api('/accounts?archived=1');
  await page.open(`/accounts/${uid}`);
  assert.match(page.text(), /Archived\. None of its files counts right now\. Put one back, or read another\./);
  await page.click('button', 'More');
  assert.deepEqual([page.has('button', 'Take out of the archive'), page.has('button', 'Edit…')], [false, true]);
  sound(page);
  await page.open('/accounts/import');
  await page.click('button', /^Put it back: hostline-november\.csv/);
  assert.deepEqual([page.said, await total()], ['hostline-november.csv counts again', [['EUR', '13']]]);
});

test('an account: renamed, topped up, paused, disconnected and erased', async (t) => {
  const app = testApp({ now: NOW });
  app.answers.w = dollars('40');
  const { connect } = await import('../../src/app/accounts.mjs');
  const { runSync } = await import('../../src/sync/run.mjs');
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' }, name: 'Wallet' });
  await runSync(app);
  const page = await openPage(t, { app, path: `/accounts/${account}` });
  const now = async () => page.api(`/accounts/${account}`);
  const menu = async (item) => { await page.click('button', 'More'); await page.click('button', item); };
  sound(page);

  await menu('Edit…');
  sound(page);
  await page.fill('Name', 'Main wallet');
  await page.fill(/^Warn when less than this is left/, '15');
  await page.click('button', 'Save');
  assert.deepEqual([(await now()).name, (await now()).lowBalance, page.title], ['Main wallet', '15', 'Main wallet']);

  await page.click('button', 'Add one');
  await page.fill('Amount', '25');
  await page.click('button', 'Add');
  assert.deepEqual((await now()).events.map((e) => [e.kind, e.amount]), [['top_up', '25']]);

  await menu('Pause reading');
  assert.deepEqual([(await now()).status, page.said], ['paused', 'Main wallet is paused']);
  await menu('Read it again');
  await menu('Disconnect…');
  await page.click('button', 'Disconnect');
  assert.deepEqual([(await now()).status, (await now()).credential, page.said], ['disconnected', null, 'Main wallet is disconnected']);

  await menu('Erase with its history…');
  sound(page);
  assert.ok(page.get('button', 'Erase it').hasAttribute('disabled'), 'only after its name was typed');
  await page.fill('Type Main wallet to erase it', 'main wallet');
  assert.ok(page.get('button', 'Erase it').hasAttribute('disabled'), 'exactly');
  await page.fill('Type Main wallet to erase it', 'Main wallet');
  await page.click('button', 'Erase it');
  assert.deepEqual([await page.api('/accounts'), page.address], [[], '/accounts']);
});

test('a key that could not be deleted is said where it happened, until it is gone', async (t) => {
  let app = null;
  let page = null;
  t.after(async () => { await page?.close(); await app?.close(); }); // before the folder is removed
  const dir = folder(t, 'page');
  const secrets = keyring(dir);
  app = testApp({ now: NOW, dataDir: dir, secrets });
  app.answers.a = dollars('50');
  app.answers.b = dollars('20');
  const { account: uid } = await connect(app, { provider: 'wallet', values: { key: 'a' }, name: 'Prepaid' });
  page = await openPage(t, { app, path: `/accounts/${uid}` });
  const LEFT = '1 key could not be deleted No account needs it any more, but it is still in your desktop keyring. CostWire tries again by itself.';
  const notice = () => { const [n] = page.document.querySelectorAll('.notices'); return n ? page.text(n) : null; };
  assert.equal(notice(), null);

  // Another key for it, while the keyring is locked.
  secrets.tools.locked = true;
  await page.open(`/accounts/connect/wallet?account=${uid}`);
  await page.fill('API key', 'b');
  await page.click('button', 'More settings');
  await page.click(page.get('field', /^Plain text file/));
  await page.click('button', 'Use this key');
  assert.match(page.text(), /Prepaid uses the new key/);
  assert.equal(notice(), `${LEFT} Try again now`);
  sound(page);
  await page.click('button', 'Try again now');
  assert.match(notice(), /The keyring did not delete it\. It may be locked\./, 'and still not');
  secrets.tools.locked = false;
  await page.click('button', 'Try again now');
  assert.deepEqual([notice(), page.said, secrets.kept.size], [null, 'Deleted from this computer', 0]);

  // Disconnected and erased.
  app.answers.c = dollars('30');
  const { account: other } = await connect(app, { provider: 'wallet', values: { key: 'c' }, name: 'Second', answer: 'different' });
  await page.open(`/accounts/${other}`);
  await page.look();
  secrets.tools.locked = true;
  await page.click('button', 'More');
  await page.click('button', 'Disconnect…');
  await page.click('button', 'Disconnect', page.dialog);
  assert.equal(page.said, 'Second is disconnected, but its key could not be deleted yet');
  assert.equal(notice(), `${LEFT} Try again now`);
  sound(page);
  await page.open('/accounts');
  assert.equal(notice(), `${LEFT} Try again now`, 'on the list too');
  await page.open('/');
  assert.ok(notice().endsWith(`${LEFT} Try again now`), 'and on the first page, next to what else there is to say');
  secrets.tools.locked = false;
  await page.click('button', 'Try again now');
  assert.ok(!notice().includes('could not be deleted'));
  assert.equal(secrets.kept.size, 0);
});

test('after going back to a backup, a key that belongs to no account can be deleted from the first page', async (t) => {
  let app = null;
  let page = null;
  t.after(async () => { await page?.close(); await app?.close(); });
  const dir = folder(t, 'page');
  const secrets = keyring(dir);
  app = testApp({ now: NOW, dataDir: dir, secrets });
  app.answers.a = dollars('50');
  app.answers.b = dollars('20');
  await connect(app, { provider: 'wallet', values: { key: 'a' }, name: 'Prepaid' });
  const { file } = await makeBackup(app);
  await connect(app, { provider: 'wallet', values: { key: 'b' }, name: 'Later', answer: 'different' });
  await restoreBackup(app.at('2026-12-18T15:31:00Z'), file);
  page = await openPage(t, { app });
  assert.match(page.text(), /1 key belongs to no account Its account was connected after the backup you went back to was made\. It is in your desktop keyring\. Keep it if you may want to undo that\. Delete it Not now/);
  sound(page);
  await page.click('button', 'Delete it');
  assert.deepEqual([page.said, secrets.kept.size, page.document.querySelectorAll('.notices').length], ['Deleted from this computer', 1, 0]);
});

test('with damaged data the page says so, shows where the backups are, and goes back to one', async (t) => {
  let app = null;
  let page = null;
  t.after(async () => { await page?.close(); await app?.close(); });
  const dir = folder(t, 'page');
  app = testApp({ now: NOW, dataDir: dir, secrets: keyring(dir) });
  app.answers.a = { identity: { id: 'org_1', label: 'Studio' }, sources: [], entries: daily('2026-12-01', '2026-12-17', null, '2') };
  await connect(app, { provider: 'orbit', values: { key: 'a' }, name: 'Studio' });
  await runSync(app);
  await makeBackup(app);
  await app.close();
  damage(dir, 'entries', 'entries_by_day');
  app = testApp({ now: NOW, dataDir: dir, secrets: keyring(dir) });
  page = await openPage(t, { app });
  const first = page.text(page.main);
  assert.match(first, /The data file is damaged Part of it cannot be read any more, so amounts and pages can be missing\. Go back to a backup\. What is there now is kept\. Show the backups/);
  assert.match(first, /The data file is damaged\. Restore a backup with "costwire restore latest", or in the dashboard under Settings, Data and keys\./, 'in the place of what cannot be shown');
  sound(page);
  await page.click('link', 'Show the backups');
  assert.match(page.address, /\/settings\/data$/);
  assert.match(page.text(page.main), /Backups/);
  sound(page);
  await page.click('button', 'Go back to it');
  await page.click('button', 'Go back', page.dialog);
  assert.match(page.said, /^Back to .*: 1 account, 17 charges\. The damaged data is kept in the data folder\.$/);
  assert.doesNotMatch(page.text(page.main), /damaged/);
  assert.match(page.text(page.main), /\$34\.00/);
  sound(page);
});

test('a top-up is entered by its day, and the page says when the balance shows nothing of it', async (t) => {
  const { connect } = await import('../../src/app/accounts.mjs');
  const { runSync } = await import('../../src/sync/run.mjs');
  const app = testApp({ now: '2026-12-10T09:00:00Z' });
  let left = '50';
  app.answers.w = () => dollars(left);
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' }, name: 'Wallet' });
  const read = async (at, balance) => { left = balance; await runSync(app.at(at)); };
  await read('2026-12-10T09:00:00Z', '50');
  for (const day of [12, 14, 16, 18]) await read(`2026-12-${day}T09:00:00Z`, String(62 - day));
  const page = await openPage(t, { app, path: `/accounts/${account}` });
  const entries = async () => (await page.api(`/accounts/${account}`)).events.map((e) => [e.at, e.amount, e.fate]);
  const spent = async () => (await page.api(`/spend?period=month&account=${account}`)).units[0].total.net;
  const added = () => squeeze(page.text(page.get('heading', /^Money added/).closest('section')));
  const chart = () => page.get('heading', 'Balance').closest('figure');

  await page.click('button', 'Add one');
  assert.equal(page.get('field', 'On').value.length, 10, 'today, where they sit');
  await page.fill('Amount', '20');
  await page.fill('On', '2026-12-13');
  await page.click('button', 'Add');
  assert.deepEqual([await entries(), await spent()], [[['2026-12-13', '20', 'unmatched']], '6']);
  assert.match(added(), /Dec 13 ?Top-up ?\+\$20\.00 ?No rise in the balance fits this, so it is not counted\. Is the day right\? ?Count it anyway/);
  assert.doesNotMatch(page.text(chart()), /Money added/, 'the chart marks only what the balance shows');
  sound(page);
  await page.click('button', 'Count it anyway');
  assert.deepEqual([await entries(), await spent(), page.said], [[['2026-12-13', '20', 'counted']], '26', 'Counted']);
  assert.doesNotMatch(added(), /not counted/);
  assert.match(page.text(chart()), /Money added/);
  await page.click('button', 'Remove the top-up of Dec 13');
  assert.deepEqual([await entries(), await spent()], [[], '6']);

  await page.click('button', 'Add one');
  await page.fill('Amount', '30');
  await page.fill('On', '2026-12-18');
  await page.click('button', 'Add');
  assert.match(added(), /It counts as soon as the balance shows it\./);
  await read('2026-12-18T10:00:00Z', '73');
  await page.look();
  assert.deepEqual([await entries(), await spent()], [[['2026-12-18', '30', 'counted']], '7']);
  assert.doesNotMatch(added(), /It counts as soon as/);
});

test('an account that no longer lets anyone in says so where it is looked at', async (t) => {
  const app = await withOrbit({ key: { name: 'Orbit', sources: [project('p1', 'Inkwren')], entries: daily('2026-12-01', '2026-12-18', 'p1', '10') } }, { now: NOW });
  app.answers.key = reply(401, { error: 'revoked' });
  const page = await openPage(t, { app, path: `/accounts/${app.uids.key}` });
  await page.click('button', 'Read now');
  await page.look();
  assert.match(page.text(), /This account cannot be read since/);
  assert.match(page.text(), /\$180\.00/, 'what was read before is still there');
  sound(page);
  await page.click('link', 'Overview');
  assert.match(squeeze(page.text()), /Orbit/);
  sound(page);
});

test('a setting that comes from the environment is shown, and says where to change it', async (t) => {
  const env = { TWILIO_ACCOUNT_SID__SHOP: `AC${'0'.repeat(32)}`, TWILIO_API_KEY__SHOP: `SK${'0'.repeat(32)}`, TWILIO_API_SECRET__SHOP: 'not-a-real-secret-000', TWILIO_MAIN_ONLY__SHOP: '1' };
  const app = testApp({ env });
  adoptEnvironment(app);
  const [{ uid }] = listAccounts(app);
  const page = await openPage(t, { app, path: `/accounts/${uid}` });
  await page.click('button', 'More');
  await page.click('button', 'Edit…');
  sound(page);
  const [fixed, free] = [page.get('field', /^Leave out subaccounts/), page.get('field', /by invoice/)];
  const off = (box) => box.hasAttribute('disabled');
  assert.deepEqual([fixed.checked, off(fixed), free.checked, off(free)], [true, true, false, false]);
  assert.match(page.text(page.dialog), /Set by TWILIO_MAIN_ONLY__SHOP\. Change it there\./);
  await page.click('field', /by invoice/);
  await page.click('button', 'Save');
  assert.deepEqual(listAccounts(app)[0].options, { mainOnly: 'yes', invoiced: 'yes' });
});
