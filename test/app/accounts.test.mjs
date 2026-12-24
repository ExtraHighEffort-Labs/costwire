import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { addBalanceEvent, adoptEnvironment, answerIdentity, connect, createAccount, disconnect, eraseAccount, joinAccounts, openQuestions, readOptions, removeBalanceEvent, updateAccount } from '../../src/app/accounts.mjs';
import { accountPage, listAccounts } from '../../src/app/accounts-view.mjs';
import { openAlerts, refreshAlerts } from '../../src/app/alerts.mjs';
import { createBudget, listBudgets } from '../../src/app/budgets.mjs';
import { createCredit, listCredits } from '../../src/app/credits.mjs';
import { keyRecord, useKey } from '../../src/app/keys.mjs';
import { assign, createProject } from '../../src/app/projects.mjs';
import { spend } from '../../src/app/spend.mjs';
import { readResult, waysIn } from '../../src/providers/contract.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { paceDays, pace, runway } from '../../src/engine/forecast.mjs';
import { lastReading, saveResult } from '../../src/store/ledger.mjs';
import { importLegacy } from '../../src/store/legacy.mjs';
import { dollars, orbit, spent, testApp } from '../helpers/app.mjs';
import { folder, keyring } from '../helpers/cli.mjs';
import { reply } from '../helpers/provider.mjs';
import { daily, plainly, project, sourceId, withOrbit } from '../helpers/scenes.mjs';

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const account = (app, uid) => app.store.get('SELECT * FROM accounts WHERE uid = ?', uid);
const accounts = (app) => app.store.all('SELECT name, status, identity, identity_state FROM accounts ORDER BY id').map((a) => ({ ...a }));
const question = (kind) => (err) => err.code === 'question' && err.ask.kind === kind;
const orbitSays = (id, entries = [], more = {}) => ({ identity: { id, label: `Org ${id}` }, sources: [{ kind: 'project', id: 'p1', name: 'Harbor' }], entries, ...more });
const charge = (day, amount, more = {}) => ({ day, source: { kind: 'project', id: 'p1' }, item: 'model-x', unit: 'USD', amount, ...more });

test('settings of a connection are checked before they are used', () => {
  const provider = { options: [
    { name: 'only', label: 'Leave out subaccounts', env: 'X_ONLY', kind: 'switch' }, { name: 'region', label: 'Platform', env: 'X_REGION', choices: [{ value: 'global', label: 'Global' }, { value: 'cn', label: 'China' }] },
    { name: 'dataset', label: 'Dataset', env: 'X_DATASET', required: true },
  ] };
  assert.deepEqual(readOptions(provider, { only: true, region: 'cn', dataset: ' costs ' }), { only: 'yes', region: 'cn', dataset: 'costs' });
  assert.deepEqual(readOptions(provider, { only: false, dataset: 'costs' }), { dataset: 'costs' });
  assert.throws(() => readOptions(provider, { dataset: 'costs', region: 'eu' }), { message: 'Platform is one of: global, cn.', field: 'region' });
  assert.throws(() => readOptions(provider, {}), { message: 'Dataset is missing.', field: 'dataset' });
});

/** Orbit with two settings besides its key, and what it was given at every reading. */
function nimbus(t) {
  const seen = [];
  const { fields: [field] } = orbit.credential;
  PROVIDERS.set('nimbus', { ...orbit, id: 'nimbus', name: 'Nimbus', credential: { ...orbit.credential, fields: [{ ...field, env: 'NIMBUS_KEY' }] },
    options: [{ name: 'table', label: 'Table', env: 'NIMBUS_TABLE', required: true }, { name: 'elsewhere', label: 'On another bill', env: 'NIMBUS_ELSEWHERE', kind: 'switch' }],
    sync: (ctx) => { seen.push([ctx.credentials.key, ctx.options]); return orbit.sync(ctx); } });
  t.after(() => PROVIDERS.delete('nimbus'));
  return seen;
}

test('a setting in the environment belongs to the key of the same name, for as long as it is there', async (t) => {
  const seen = nimbus(t);
  const env = { NIMBUS_KEY: 'a', NIMBUS_TABLE: 'costs', NIMBUS_ELSEWHERE: '1', NIMBUS_KEY__EU: 'b', NIMBUS_TABLE__EU: 'costs-eu' };
  const app = testApp({ now: '2026-12-10T12:00:00Z', env });
  app.answers.a = orbitSays('A');
  app.answers.b = orbitSays('B');
  await runSync(app);
  assert.deepEqual(seen.sort(), [['a', { table: 'costs', elsewhere: 'yes' }], ['b', { table: 'costs-eu' }]], 'the bill of the second account is not taken for one that is paid elsewhere');

  const [main, eu] = listAccounts(app, {}).toSorted((a, b) => a.name.length - b.name.length);
  assert.deepEqual([main.options, main.optionsFrom], [{ table: 'costs', elsewhere: 'yes' }, { table: 'NIMBUS_TABLE', elsewhere: 'NIMBUS_ELSEWHERE' }]);
  assert.deepEqual([eu.options, eu.optionsFrom], [{ table: 'costs-eu' }, { table: 'NIMBUS_TABLE__EU' }]);

  // The dashboard can set what the environment leaves open, and nothing else.
  updateAccount(app, eu.uid, { options: { elsewhere: 'yes' } });
  for (const options of [null, 'yes', ['yes'], 1]) assert.throws(() => updateAccount(app, eu.uid, { options }), { name: 'UserError', field: 'options' });
  assert.throws(() => updateAccount(app, eu.uid, { options: { table: 'other' } }), { message: 'This is set by NIMBUS_TABLE__EU. Change it there.', field: 'table' });

  // Changed or removed there, it is changed or gone here as well.
  seen.length = 0;
  env.NIMBUS_ELSEWHERE = '0';
  delete env.NIMBUS_TABLE__EU;
  const { results } = await runSync(app.at('2026-12-11T12:00:00Z'));
  assert.deepEqual(seen, [['a', { table: 'costs' }]]);
  assert.equal(results.find((r) => r.account === eu.uid).message, 'Table is missing. Enter it on the page of this account, under More, Edit, or set NIMBUS_TABLE__EU.');
  updateAccount(app, eu.uid, { options: { table: 'typed', elsewhere: 'yes' } });
  await runSync(app.at('2026-12-12T12:00:00Z'));
  assert.deepEqual(seen.at(-1), ['b', { table: 'typed', elsewhere: 'yes' }]);
});

test('a setting that is switched off while the key is replaced is off', async (t) => {
  const seen = nimbus(t);
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  for (const key of ['a', 'a2']) app.answers[key] = orbitSays('A');
  const { account: uid } = await connect(app, { provider: 'nimbus', values: { key: 'a' }, options: { table: 'costs', elsewhere: 'yes' } });
  await connect(app, { provider: 'nimbus', values: { key: 'a2' }, options: { table: 'costs', elsewhere: '' }, account: uid });
  await runSync(app);
  assert.deepEqual(seen, [['a2', { table: 'costs' }]]);
});

test('swapping the key of a $100 wallet for one with $20 records no spend', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  app.answers.a = dollars('100');
  app.answers.b = dollars('20');
  const first = await connect(app, { provider: 'wallet', values: { key: 'a' } });
  await runSync(app);

  // Nobody can tell whose key this is, so nothing is assumed.
  await assert.rejects(connect(app, { provider: 'wallet', values: { key: 'b' }, account: first.account }), question('same_account'));
  assert.equal(accounts(app).length, 1, 'asking changes nothing');

  const second = await connect(app, { provider: 'wallet', values: { key: 'b' }, account: first.account, answer: 'different' });
  await runSync(app.at('2026-12-10T18:00:00Z'));
  await runSync(app.at('2026-12-12T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '0');
  assert.deepEqual(accounts(app).map((a) => [a.name, a.status]), [['Wallet', 'disconnected'], ['Wallet 2', 'active']]);

  // And no runway is made up from it.
  const { id } = account(app, second.account);
  const book = app.book({ ...DECEMBER, now: app.now() });
  const days = paceDays(book.accounts.get(id).records, { today: '2026-12-12' });
  assert.deepEqual(runway(lastReading(app.store, id, 'USD').balance, pace(book.lately.filter((c) => c.account === id), days), app.now()), { reason: 'no_spend' });
});

test('a new key for the same wallet keeps the history going', async () => {
  const app = testApp({ now: '2026-12-10T00:00:00Z' });
  app.answers.a = dollars('100');
  const { account: uid } = await connect(app, { provider: 'wallet', values: { key: 'a' } });
  await runSync(app);
  app.answers.b = dollars('97');
  await connect(app, { provider: 'wallet', values: { key: 'b' }, account: uid, answer: 'same' });
  await runSync(app.at('2026-12-11T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '3');
  assert.deepEqual(accounts(app), [{ name: 'Wallet', status: 'active', identity: null, identity_state: 'confirmed' }]);
});

test('a key changed behind the scenes starts a new history until someone says it is the same', async () => {
  const env = { WALLET_KEY: 'a' };
  const app = testApp({ now: '2026-12-10T00:00:00Z', env });
  app.answers.a = dollars('100');
  app.answers.b = dollars('20');
  await runSync(app);
  env.WALLET_KEY = 'b';
  await runSync(app.at('2026-12-11T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '0');
  assert.deepEqual(accounts(app).map((a) => a.status), ['disconnected', 'active']);
  const [open] = openQuestions(app.store);
  assert.equal(open.old_name, 'Wallet');

  await answerIdentity(app, open.uid, 'different');
  assert.deepEqual(openQuestions(app.store), []);
  app.answers.b = dollars('18');
  await runSync(app.at('2026-12-12T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '2');
  assert.equal(accounts(app).length, 2, 'the same key does not open a third account');
});

test('saying it was the same wallet joins both histories and measures the gap', async () => {
  const env = { WALLET_KEY: 'a' };
  const app = testApp({ now: '2026-12-10T00:00:00Z', env });
  app.answers.a = dollars('100');
  await runSync(app);
  app.answers.a = dollars('96');
  await runSync(app.at('2026-12-11T00:00:00Z'));
  env.WALLET_KEY = 'b';
  app.answers.b = dollars('90');
  await runSync(app.at('2026-12-12T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '4');
  const [open] = openQuestions(app.store);
  await answerIdentity(app, open.uid, 'same');
  assert.equal(spent(app, DECEMBER), '10'); // 100 → 96 → 90
  assert.deepEqual(accounts(app), [{ name: 'Wallet', status: 'active', identity: null, identity_state: 'confirmed' }]);
  app.answers.b = dollars('89');
  await runSync(app.at('2026-12-13T00:00:00Z'));
  assert.equal(spent(app, DECEMBER), '11');
  assert.equal(accounts(app).length, 1);
  assert.equal(app.store.check(), 'ok');
});

test('a provider that names the account settles it without a question', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  app.answers.a = orbitSays('org_1', [charge('2026-12-08', '5')]);
  const one = await connect(app, { provider: 'orbit', values: { key: 'a' } });
  await runSync(app);
  assert.deepEqual(accounts(app), [{ name: 'Orbit', status: 'active', identity: 'org_1', identity_state: 'verified' }], 'named after its provider, and not after whose it is');

  // Same organization, new key: a rotation.
  app.answers.b = orbitSays('org_1', [charge('2026-12-08', '5'), charge('2026-12-09', '1')]);
  const rotated = await connect(app, { provider: 'orbit', values: { key: 'b' }, account: one.account });
  assert.equal(rotated.account, one.account);
  await runSync(app);
  assert.equal(spent(app, DECEMBER), '6');

  // A key for another organization is never attached to this one.
  app.answers.c = orbitSays('org_2', [charge('2026-12-09', '40')]);
  await assert.rejects(connect(app, { provider: 'orbit', values: { key: 'c' }, account: one.account }), question('new_account'));
  await connect(app, { provider: 'orbit', values: { key: 'c' } });
  await runSync(app);
  assert.equal(accounts(app).length, 2);
  assert.equal(spent(app, DECEMBER), '46');

  // Adding a key for something that is already connected asks before replacing.
  await assert.rejects(connect(app, { provider: 'orbit', values: { key: 'a' } }), question('replace_key'));
  await connect(app, { provider: 'orbit', values: { key: 'a' }, answer: 'replace' });
  assert.equal(accounts(app).length, 2);
});

test('an environment key that now opens another organization gets its own account', async () => {
  const env = { ORBIT_KEY: 'a' };
  const app = testApp({ now: '2026-12-10T12:00:00Z', env });
  app.answers.a = orbitSays('org_1', [charge('2026-12-08', '5')]);
  await runSync(app);
  env.ORBIT_KEY = 'b';
  app.answers.b = orbitSays('org_2', [charge('2026-12-08', '7')]);
  const { results } = await runSync(app);
  assert.ok(results[0].movedTo);
  assert.deepEqual(accounts(app).map((a) => [a.identity, a.status]), [['org_1', 'disconnected'], ['org_2', 'active']]);
  assert.equal(spent(app, DECEMBER), '12');
  assert.deepEqual(openQuestions(app.store), [], 'the provider has answered already');
  // Going back to the first key goes back to the first account.
  env.ORBIT_KEY = 'a';
  await runSync(app);
  assert.deepEqual(accounts(app).map((a) => [a.identity, a.status]), [['org_1', 'active'], ['org_2', 'disconnected']]);
  assert.equal(spent(app, DECEMBER), '12');
});

// Eighteen days of $6 in December, as 0.1.0 left them, without the key they were read with.
const OLD_DAYS = Array.from({ length: 18 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const eighteenDays = OLD_DAYS.map((day) => charge(day, '6'));
function fromOld(more = {}) {
  const app = testApp({ now: '2026-12-18T20:00:00Z', ...more });
  importLegacy(app, {
    dir: 'old', sha: 'x', settings: {}, keys: {}, projects: {}, problems: [], unread: [], damaged: false,
    costs: { rows: OLD_DAYS.map((date) => ({ provider: 'orbit', date, sourceId: null, sourceName: 'Orbit account', item: 'Usage', amount: 6, currency: 'USD' })), syncedAt: { orbit: '2026-12-18T19:00:00.000Z' } },
  });
  assert.deepEqual([spent(app, DECEMBER), accounts(app)[0].status], ['108', 'disconnected']);
  return app;
}

test('data of 0.1.0 that came without its key gets the key that is set for it later, and no day counts twice', async () => {
  const env = {};
  const app = fromOld({ env });
  env.ORBIT_KEY = 'a';
  app.answers.a = orbitSays('org_1', eighteenDays);
  await runSync(app);
  assert.equal(spent(app, DECEMBER), '108');
  assert.deepEqual(accounts(app), [{ name: 'Orbit', status: 'active', identity: 'org_1', identity_state: 'verified' }]);
  assert.deepEqual(openQuestions(app.store), []);
});

test('connecting a provider that 0.1.0 read asks whether it is the same account, although the provider says whose the key is', async () => {
  const same = fromOld();
  same.answers.a = orbitSays('org_1', eighteenDays);
  await assert.rejects(connect(same, { provider: 'orbit', values: { key: 'a' } }), (err) => question('same_account')(err) && err.message === 'Nobody wrote down whose account “Orbit” is. Is it the one this key opens (Org org_1)? Then its history goes on, and no day is counted twice.');
  assert.equal(accounts(same).length, 1, 'nothing changed by asking');
  const uid = same.store.get('SELECT uid FROM accounts').uid;
  assert.deepEqual(await connect(same, { provider: 'orbit', values: { key: 'a' }, answer: 'same' }).then((r) => [r.account, r.created]), [uid, false]);
  await runSync(same);
  assert.equal(spent(same, DECEMBER), '108');
  assert.deepEqual(accounts(same), [{ name: 'Orbit', status: 'active', identity: 'org_1', identity_state: 'verified' }]);

  // The page of the old account asks the same.
  const page = fromOld();
  page.answers.a = orbitSays('org_1', eighteenDays);
  const target = page.store.get('SELECT uid FROM accounts').uid;
  await assert.rejects(connect(page, { provider: 'orbit', values: { key: 'a' }, account: target }), (err) => question('same_account')(err) && /^Nobody wrote down whose/.test(err.message));

  // Another organization is another account, and it is not asked again.
  const other = fromOld();
  other.answers.b = orbitSays('org_2', [charge('2026-12-10', '4')]);
  await connect(other, { provider: 'orbit', values: { key: 'b' }, answer: 'different' });
  await runSync(other);
  assert.equal(spent(other, DECEMBER), '112');
  assert.deepEqual([accounts(other).length, openQuestions(other.store)], [2, []]);
});

test('a key under a name of its own, next to a history nobody knows the owner of, is a question until it is answered', async () => {
  const start = async () => {
    const env = { ORBIT_KEY__SHOP: 'a' };
    const app = fromOld();
    Object.assign(app.env, env);
    app.answers.a = orbitSays('org_1', eighteenDays);
    await runSync(app);
    return app;
  };
  const app = await start();
  assert.deepEqual(accounts(app).map((a) => [a.name, a.status]), [['Orbit', 'disconnected'], ['Orbit shop', 'active']]);
  assert.equal(spent(app, DECEMBER), '216', 'both know these days');
  const [open] = openQuestions(app.store);
  assert.deepEqual([open.old_name, open.files, open.told, open.twice], ['Orbit', false, true, true]);
  refreshAlerts(app);
  const alert = openAlerts(app).find((a) => a.kind === 'identity');
  assert.equal(`${alert.title} ${alert.detail}`, 'Is Orbit shop the same account as Orbit? Nobody wrote down whose account Orbit is, and Orbit shop is read with another key. Until you answer, days that both know are counted twice.');
  await answerIdentity(app, open.uid, 'same');
  assert.equal(spent(app, DECEMBER), '108');
  assert.deepEqual([accounts(app).length, openQuestions(app.store)], [1, []]);

  const apart = await start();
  await answerIdentity(apart, openQuestions(apart.store)[0].uid, 'different');
  assert.deepEqual([spent(apart, DECEMBER), openQuestions(apart.store)], ['216', []]);
  await runSync(apart.at('2026-12-19T20:00:00Z'));
  assert.deepEqual(openQuestions(apart.store), [], 'and the next reading does not ask again');
});

test('a key that was mistyped in the environment and corrected later leaves no empty account behind', async () => {
  const env = { ORBIT_KEY: 'typo' };
  const app = testApp({ now: '2026-12-10T12:00:00Z', env });
  app.answers.typo = reply(401, { error: 'no such key' });
  assert.equal((await runSync(app)).results[0].outcome, 'error');
  env.ORBIT_KEY = 'a';
  app.answers.a = orbitSays('org_1', [charge('2026-12-08', '5')]);
  const { results } = await runSync(app);
  assert.deepEqual([results[0].outcome, results[0].movedTo], ['ok', undefined]);
  assert.deepEqual(accounts(app), [{ name: 'Orbit', status: 'active', identity: 'org_1', identity_state: 'verified' }]);
  assert.equal(spent(app, DECEMBER), '5');
});

test('a history without an owner goes on under a changed key when the bill has the same projects, and is a question when it has not', async () => {
  const start = (env) => {
    const app = testApp({ now: '2026-12-10T12:00:00Z', env });
    const id = app.store.write(() => createAccount(app, { provider: 'orbit' }));
    app.store.write(() => useKey(app, id, keyRecord(app, orbit, { key: 'before' }, { store: 'env', ref: '' })));
    const range = { from: '2026-12-01', to: '2026-12-08' };
    saveResult(app.store, { id, provider: 'orbit' }, readResult(orbitSays('', [charge('2026-12-08', '5')], { covered: [range] }), { range }), { now: app.now() });
    return app;
  };
  const same = start({ ORBIT_KEY: 'a' });
  same.answers.a = orbitSays('org_1', [charge('2026-12-08', '5'), charge('2026-12-09', '1')]);
  await runSync(same);
  assert.deepEqual([spent(same, DECEMBER), accounts(same)], ['6', [{ name: 'Orbit', status: 'active', identity: 'org_1', identity_state: 'verified' }]]);

  const other = start({ ORBIT_KEY: 'b' });
  other.answers.b = orbitSays('org_2', [charge('2026-12-08', '7', { source: { kind: 'project', id: 'p2' } })]);
  await runSync(other);
  assert.deepEqual([spent(other, DECEMBER), accounts(other).map((a) => a.status)], ['12', ['disconnected', 'active']]);
  assert.deepEqual(openQuestions(other.store).map((q) => [q.old_name, q.told, q.twice]), [['Orbit', true, true]]);
});

test('two CostWires that start at the same moment give a key in the environment one account', async (t) => {
  const dir = folder(t, 'twice');
  const env = { ORBIT_KEY: 'a' };
  const [one, two] = [1, 2].map(() => testApp({ dataDir: dir, env, secrets: keyring(dir, env) }));
  // The second one is about to add it when the first one is done.
  const write = two.store.write;
  two.store.write = (fn) => {
    two.store.write = write;
    adoptEnvironment(one);
    return write.call(two.store, fn);
  };
  adoptEnvironment(two);
  const made = accounts(one).map((a) => a.name);
  await Promise.all([one.close(), two.close()]);
  assert.deepEqual(made, ['Orbit']);
});

test('an account that another CostWire connects at the same moment is not connected a second time', async (t) => {
  const open = [];
  t.after(() => Promise.all(open.map((app) => app.close()))); // before their folder is removed
  for (const [provider, said] of [['orbit', orbitSays('A')], ['wallet', dollars('50')]]) {
    const dir = folder(t, 'twice');
    const [one, two] = [testApp({ dataDir: dir }), testApp({ dataDir: dir })];
    open.push(one, two);
    for (const app of [one, two]) app.answers.a = said;
    const wanted = { provider, values: { key: 'a' }, store: 'file' };
    // The second one has asked the provider and is putting the key away, when the first one is done.
    const { set } = two.secrets;
    two.secrets.set = async (...args) => {
      two.secrets.set = set;
      await connect(one, wanted);
      return set(...args);
    };
    // The same answer as if the other one had been there all along.
    if (provider === 'orbit') await assert.rejects(connect(two, wanted), question('replace_key'));
    else assert.equal((await connect(two, wanted)).created, false);
    assert.equal(accounts(two).length, 1, provider);
    const kept = Object.keys(JSON.parse(readFileSync(path.join(dir, 'credentials.json'), 'utf8')));
    assert.deepEqual(kept, two.store.all('SELECT ref FROM credentials WHERE retired_at IS NULL').map((c) => c.ref), 'the other key is gone from the file');
    assert.notEqual((await runSync(two)).results[0].outcome, 'error');
  }
});

test('several accounts of one provider, from the environment', async () => {
  const app = testApp({ env: { ORBIT_KEY: 'a', ORBIT_KEY__CLIENT_WORK: 'b' } });
  app.answers.a = orbitSays('org_1', [charge('2026-12-08', '5')]);
  app.answers.b = orbitSays('org_2', [charge('2026-12-08', '7')]);
  await runSync(app);
  assert.deepEqual(accounts(app).map((a) => a.name), ['Orbit', 'Orbit client work']);
  assert.equal(spent(app, DECEMBER), '12');
});

test('the page of an account says what its key could do, and another kind of key says something else', () => {
  const app = testApp();
  const twilio = PROVIDERS.get('twilio');
  const id = createAccount(app, { provider: 'twilio', name: 'Phones', config: {}, state: 'confirmed' });
  const sid = `AC${'1'.repeat(32)}`;
  const [restricted, token] = waysIn(twilio);
  const valuesFor = (way, extra) => Object.fromEntries(way.fields.map((f) => [f.name, f.name === 'accountSid' ? sid : `${extra}${f.name}`.padEnd(32, '0')]));
  const shown = () => { const { credential: k } = accountPage(app, app.store.get('SELECT uid FROM accounts WHERE id = ?', id).uid); return k && [k.type, k.power, Boolean(k.warning), k.revoke.startsWith('https://'), k.storeName]; };
  useKey(app, id, keyRecord(app, twilio, valuesFor(restricted, 'a'), { store: 'demo', ref: 'key_1' }));
  assert.deepEqual(shown(), [restricted.type, 'read-only', true, true, 'Memory']);
  useKey(app, id, keyRecord(app, twilio, valuesFor(token, 'b'), { store: 'demo', ref: 'key_2' }));
  assert.deepEqual(shown(), [token.type, 'full', true, true, 'Memory']);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM credentials WHERE retired_at IS NOT NULL').n, 1);
});

test('disconnecting keeps the history, stops the forecast and forgets the key', async () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  app.answers.a = orbitSays('org_1', [charge('2026-12-08', '5'), charge('2026-12-09', '5')]);
  const { account: uid } = await connect(app, { provider: 'orbit', values: { key: 'a' } });
  await runSync(app);
  assert.notEqual(spent(app, { ...DECEMBER, forecast: true }), '10');
  await disconnect(app, uid);
  assert.equal(spent(app, DECEMBER), '10');
  assert.equal(spent(app, { ...DECEMBER, forecast: true }), '10');
  assert.equal((await runSync(app)).results.length, 0);
  assert.equal(app.store.get('SELECT COUNT(*) AS n FROM credentials WHERE retired_at IS NULL').n, 0);

  // The same key again brings the same account back.
  const again = await connect(app, { provider: 'orbit', values: { key: 'a' } });
  assert.deepEqual([again.account, again.created], [uid, false]);
  await runSync(app);
  assert.equal(spent(app, DECEMBER), '10');
});

test('reconnecting a wallet with a new key asks about the one that was disconnected', async () => {
  const app = testApp({ now: '2026-12-10T00:00:00Z' });
  app.answers.a = dollars('50');
  const { account: uid } = await connect(app, { provider: 'wallet', values: { key: 'a' } });
  await runSync(app);
  await disconnect(app, uid);
  app.answers.b = dollars('45');
  await assert.rejects(connect(app, { provider: 'wallet', values: { key: 'b' } }), (err) => question('same_account')(err) && err.ask.account === uid);
  const fresh = await connect(app, { provider: 'wallet', values: { key: 'b' }, answer: 'different' });
  assert.notEqual(fresh.account, uid);
  assert.equal(account(app, uid).status, 'disconnected');
});

test('pausing stops automatic reading and nothing else', async () => {
  const app = testApp();
  app.answers.a = dollars('50');
  const { account: uid } = await connect(app, { provider: 'wallet', values: { key: 'a' }, name: 'Côté client' });
  updateAccount(app, uid, { paused: true, environment: 'staging', lowBalance: '12.5' });
  assert.equal((await runSync(app)).results.length, 0);
  assert.equal((await runSync(app, { accounts: [uid] })).results[0].outcome, 'partial'); // asked for by hand
  updateAccount(app, uid, { paused: false });
  assert.equal(account(app, uid).name, 'Côté client');
  assert.throws(() => updateAccount(app, uid, { name: '  ' }), /needs a name/);
  assert.throws(() => updateAccount(app, uid, { environment: 'moon' }), /production, staging or development/);
  assert.throws(() => updateAccount(app, uid, { archived: true }), /Disconnect this account/);
});

test('erasing history is its own action and needs the name typed out', async () => {
  const app = testApp();
  app.answers.a = dollars('50');
  const { account: uid } = await connect(app, { provider: 'wallet', values: { key: 'a' } });
  await runSync(app);
  await assert.rejects(eraseAccount(app, uid, { confirm: 'yes' }), /Type the account's name/);
  await eraseAccount(app, uid, { confirm: 'Wallet' });
  for (const table of ['accounts', 'readings', 'coverage', 'entries', 'credentials', 'syncs']) assert.equal(app.store.get(`SELECT COUNT(*) AS n FROM ${table}`).n, 0, table);
});

test('what was entered for an account goes with it, and nothing else does', async () => {
  const app = await withOrbit({ a: { name: 'One', sources: [project('p1', 'Web')], entries: daily('2026-12-01', '2026-12-09', 'p1', '1') }, b: { name: 'Two', sources: [project('p2', 'Api')], entries: daily('2026-12-01', '2026-12-09', 'p2', '1') } });
  const { a, b } = app.uids;
  for (const [scope, target] of [['account', a], ['source', sourceId(app, 'p1')], ['account', b], ['source', sourceId(app, 'p2')], ['provider', 'orbit']]) createCredit(app, { scope, target, amount: '1', unit: 'USD' });
  for (const [scope, target] of [['account', a], ['account', b], ['provider', 'orbit'], ['all']]) createBudget(app, { scope, target, amount: '10', currency: 'USD' });
  await eraseAccount(app, a, { confirm: 'One' });
  assert.deepEqual(app.store.all('SELECT name FROM credits ORDER BY id').map((c) => c.name), ['Two credit', 'Api credit', 'Orbit credit']);
  assert.deepEqual(app.store.all('SELECT name FROM budgets ORDER BY id').map((x) => x.name), ['Two', 'Orbit', 'All spend']);
});

test('two accounts that become one have the credits, budgets and the project of both', async () => {
  const app = testApp();
  const read = (name, from, to, amount) => {
    const id = app.store.write(() => createAccount(app, { provider: 'aws', name }));
    const range = { from, to };
    saveResult(app.store, { id, provider: 'aws' }, readResult({ sources: [project('p1', 'Web')], entries: daily(from, to, 'p1', amount), covered: [range] }, { range }), { now: app.now() });
    return { uid: app.store.get('SELECT uid FROM accounts WHERE id = ?', id).uid, source: app.store.get('SELECT id FROM sources WHERE account_id = ?', id).id };
  };
  const one = read('One', '2026-12-01', '2026-12-05', '1');
  const two = read('Two', '2026-12-06', '2026-12-09', '2');
  const credit = (scope, target, name, amount, more = {}) => createCredit(app, { scope, target, name, amount, unit: 'USD', ...more });
  credit('account', one.uid, 'Voucher', '3', { period: 'once', startsOn: '2026-12-01' });
  credit('account', two.uid, 'Voucher again', '3', { period: 'once' });
  credit('account', two.uid, 'Startup', '4', { period: 'month' });
  credit('source', two.source, 'Web only', '1', { period: 'once' });
  // The same amount, but one ended before the other began.
  credit('account', one.uid, 'Autumn', '0.25', { period: 'week', startsOn: '2026-10-01', endsOn: '2026-10-31' });
  credit('account', two.uid, 'Winter', '0.25', { period: 'week', startsOn: '2026-12-07', endsOn: '2026-12-13' });
  createBudget(app, { scope: 'account', target: two.uid, name: 'Cloud', amount: '50', currency: 'USD', basis: 'gross' });
  const { project: harbor } = createProject(app, { name: 'Harbor' });
  assign(app, { items: [`account:${two.uid}`], to: [{ project: harbor }] });

  await joinAccounts(app, { from: two.uid, into: one.uid });
  assert.deepEqual(listCredits(app).map((c) => [c.name, c.targetName]).sort(), [['Autumn', 'One'], ['Startup', 'One'], ['Voucher', 'One'], ['Web only', 'Web'], ['Winter', 'One']]);
  const [budget] = plainly(listBudgets(app));
  assert.deepEqual([budget.name, budget.target.name, budget.spent], ['Cloud', 'One', '13']);
  // 5 × $1 and 4 × $2, less 1 + 3 + 4 + 0.25.
  assert.deepEqual(plainly(spend(app, { group: 'project' })).rows.map((r) => [r.name, r.units[0].total.gross, r.units[0].total.net]), [['Harbor', '13', '4.75']]);
});

test('an erased history cannot be read from the file either, from that moment on', async (t) => {
  let app;
  t.after(() => app?.close());
  const dir = folder(t, 'erased');
  app = testApp({ dataDir: dir, secrets: keyring(dir) });
  const names = ['Zebra Holdings', 'merger-with-okapi', 'Consulting for okapi'];
  app.answers.a = {
    identity: { id: 'org_zebra', label: names[0] },
    sources: Array.from({ length: 20 }, (_, i) => ({ kind: 'project', id: `p${i}`, name: `${names[1]} ${i}` })),
    entries: Array.from({ length: 900 }, (_, i) => charge(`2026-12-0${1 + (i % 9)}`, '7.50', { source: { kind: 'project', id: `p${i % 20}` }, item: `${names[2]} ${i}` })),
  };
  const { account: uid } = await connect(app, { provider: 'orbit', values: { key: 'a' } });
  await runSync(app);
  const found = () => names.filter((name) => ['', '-wal'].some((end) => existsSync(path.join(dir, `costwire.db${end}`)) && readFileSync(path.join(dir, `costwire.db${end}`)).includes(name)));
  assert.deepEqual(found(), names);
  await eraseAccount(app, uid, { confirm: 'Orbit' });
  assert.deepEqual(found(), [], 'while CostWire still runs');
});

test('entering a top-up turns "at least" into the real amount, and removing it turns it back', async () => {
  const app = testApp({ now: '2026-12-10T00:00:00Z' });
  app.answers.a = dollars('17');
  const { account: uid } = await connect(app, { provider: 'wallet', values: { key: 'a' } });
  await runSync(app);
  app.answers.a = dollars('10');
  await runSync(app.at('2026-12-10T12:00:00Z'));
  app.answers.a = dollars('14');
  await runSync(app.at('2026-12-11T00:00:00Z'));
  const day = () => app.store.get("SELECT state, reason FROM coverage WHERE day = '2026-12-10'");
  assert.equal(spent(app, DECEMBER), '7');
  assert.deepEqual({ ...day() }, { state: 'partial', reason: 'top_up' });
  const id = addBalanceEvent(app, uid, { kind: 'top_up', amount: '10', unit: 'USD', at: '2026-12-10T15:00:00Z' });
  assert.equal(spent(app, DECEMBER), '13');
  assert.deepEqual({ ...day() }, { state: 'complete', reason: null });
  removeBalanceEvent(app, uid, id);
  assert.equal(spent(app, DECEMBER), '7');
  assert.throws(() => addBalanceEvent(app, uid, { amount: '-5', unit: 'USD', at: '2026-12-10' }), /above zero/);
  assert.throws(() => addBalanceEvent(app, uid, { amount: '5', unit: 'USD', at: '2027-01-01' }), /future/);
});

test('a refused key is explained and nothing is saved', async () => {
  const app = testApp();
  app.answers.bad = reply(401, { error: { message: 'Key bad is wrong' } });
  await assert.rejects(connect(app, { provider: 'orbit', values: { key: 'bad' } }), (err) => err.code === 'refused' && /401/.test(err.message));
  await assert.rejects(connect(app, { provider: 'orbit', values: { key: ' ' } }), /API key is missing/);
  assert.equal(accounts(app).length, 0);
});
