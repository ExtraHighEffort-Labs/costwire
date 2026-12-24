// What becomes of a key that no account needs any more, and of the keys after a backup was put back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { connect, disconnect, eraseAccount, joinAccounts, updateAccount } from '../../src/app/accounts.mjs';
import { makeBackup, restoreBackup } from '../../src/app/backups.mjs';
import { dropKeys, protectKeys } from '../../src/app/keys.mjs';
import { dismissNotice, state } from '../../src/app/state.mjs';
import { SecretError } from '../../src/secrets/index.mjs';
import { tidy } from '../../src/server/schedule.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { folder, keyring } from '../helpers/cli.mjs';

const LOCKED = 'The keyring did not delete it. It may be locked.';

/** A CostWire on disk with a keyring that can be locked, and with the keys a and b of two wallets. */
async function withKeyring(t, options = {}) {
  let app = null;
  t.after(() => app?.close()); // before its folder is removed
  const dir = folder(t, 'keys');
  const secrets = keyring(dir, options.env);
  app = testApp({ dataDir: dir, secrets, ...options });
  app.answers.a = dollars('50');
  app.answers.b = dollars('20');
  return Object.assign(app, { tools: secrets.tools, add: async (key, more) => (await connect(app, { provider: 'wallet', values: { key }, name: `Wallet ${key}`, ...more })).account });
}
const loose = (app) => app.store.all('SELECT store, spare FROM loose_keys').map((r) => ({ ...r }));
const notice = async (app, kind) => (await state(app)).notices.find((n) => n.kind === kind);
const status = (app, uid) => app.store.get('SELECT status FROM accounts WHERE uid = ?', uid).status;

test('a key that the keyring does not delete is said, and tried again until it is gone', async (t) => {
  const app = await withKeyring(t);
  const uid = await app.add('a');
  assert.equal(app.tools.kept.size, 1);
  app.tools.locked = true;
  assert.deepEqual(await disconnect(app, uid), { account: uid, kept: LOCKED });
  assert.equal(status(app, uid), 'disconnected', 'the account lets go of it all the same');

  const said = await notice(app, 'loose_keys');
  assert.deepEqual([said.tone, said.title, said.action], ['warning', '1 key could not be deleted', { text: 'Try again now', do: 'delete_keys' }]);
  assert.equal(said.text, 'No account needs it any more, but it is still in your desktop keyring. CostWire tries again by itself.');
  assert.equal(said.id, null, 'it cannot be waved away');
  assert.equal(await dropKeys(app), LOCKED);
  assert.deepEqual(loose(app), [{ store: 'secret-service', spare: 0 }]);

  app.tools.locked = false;
  assert.equal(await dropKeys(app), null);
  assert.deepEqual([app.tools.kept.size, loose(app).length, await notice(app, 'loose_keys')], [0, 0, undefined]);
});

test('every way to stop needing a key gets rid of it, or says that it is still there', async (t) => {
  const app = await withKeyring(t);
  const { tools } = app;
  const locked = async (task) => {
    tools.locked = true;
    try {
      return await task();
    } finally {
      tools.locked = false;
    }
  };
  const gone = async (left) => {
    assert.deepEqual(loose(app), [{ store: 'secret-service', spare: 0 }]);
    assert.equal(await dropKeys(app), null);
    assert.equal(tools.kept.size, left);
  };

  // Replaced by another key, which goes to a plain text file because the keyring does not open.
  const uid = await app.add('a');
  const replaced = await locked(() => connect(app, { provider: 'wallet', values: { key: 'b' }, account: uid, store: 'file', answer: 'same' }));
  assert.deepEqual([replaced.account, replaced.kept], [uid, LOCKED]);
  await gone(0);

  // Moved out of the plain text file, which cannot be changed.
  const remove = app.secrets.remove;
  app.secrets.remove = async (store, ref) => { if (store === 'file') throw new SecretError('credentials.json could not be changed: another program has it open.', 'unavailable'); return remove(store, ref); };
  const moved = await protectKeys(app);
  assert.deepEqual([moved.moved, moved.store, moved.kept], [1, 'secret-service', 'credentials.json could not be changed: another program has it open.']);
  assert.deepEqual(loose(app), [{ store: 'file', spare: 0 }]);
  assert.match((await notice(app, 'loose_keys')).text, /still in a plain text file in the data folder\./);
  app.secrets.remove = remove;
  assert.equal(await dropKeys(app), null);
  assert.throws(() => readFileSync(path.join(app.dataDir, 'credentials.json')), { code: 'ENOENT' });
  assert.equal((await runSync(app)).results[0].outcome, 'partial', 'and it is read with the key in its new place');

  // Two accounts that turn out to be one keep the newer key.
  app.answers.c = dollars('19');
  const other = await app.add('c', { answer: 'different' });
  const joined = await locked(() => joinAccounts(app, { from: other, into: uid }));
  assert.deepEqual([joined.account, joined.kept], [uid, LOCKED]);
  await gone(1);

  // Erased with its history.
  const erased = await locked(() => eraseAccount(app, uid, { confirm: 'Wallet a' }));
  assert.equal(erased.kept, LOCKED);
  await gone(0);
});

test('a key in the environment is not CostWire\'s to delete', async (t) => {
  const app = await withKeyring(t, { env: { WALLET_KEY: 'a' } });
  await runSync(app);
  const { uid } = app.store.get('SELECT uid FROM accounts');
  app.tools.locked = true;
  assert.deepEqual(await disconnect(app, uid), { account: uid, kept: null });
  assert.deepEqual(loose(app), []);
});

test('a key that is in use again is never deleted', async (t) => {
  const app = await withKeyring(t);
  await app.add('a');
  const { store, ref } = app.store.get('SELECT store, ref FROM credentials');
  app.store.run('INSERT INTO loose_keys (store, ref, since) VALUES (?, ?, ?)', store, ref, '2026-12-10T12:00:00.000Z');
  assert.equal(await dropKeys(app, { spare: true }), null);
  assert.deepEqual([app.tools.kept.size, loose(app).length], [1, 0]);
});

test('it is tried again after every reading, and by the clock once an hour', async (t) => {
  const app = await withKeyring(t);
  const letGo = async (key) => {
    const uid = await app.add(key, { answer: 'different' });
    app.tools.locked = true;
    await disconnect(app, uid);
    app.tools.locked = false;
    assert.equal(loose(app).length, 1);
  };
  await letGo('a');
  await runSync(app);
  assert.equal(loose(app).length, 0);

  await letGo('b');
  const memory = {};
  app.tools.locked = true;
  await tidy(app, memory);
  assert.equal(loose(app).length, 1);
  app.tools.locked = false;
  await tidy(app.at('2026-12-10T12:59:00Z'), memory);
  assert.equal(loose(app).length, 1, 'not again within the hour');
  await tidy(app.at('2026-12-10T13:00:00Z'), memory);
  assert.equal(loose(app).length, 0);
});

test('going back to a backup leaves the keys of later accounts, says so, and deletes them only when asked', async (t) => {
  const app = await withKeyring(t);
  const first = await app.add('a');
  const { file } = await makeBackup(app);
  const later = await app.add('b', { answer: 'different' });
  const { backup: undo } = await restoreBackup(app.at('2026-12-10T12:10:00Z'), file);
  assert.deepEqual(app.store.all('SELECT uid FROM accounts').map((a) => a.uid), [first]);
  assert.deepEqual(loose(app), [{ store: 'secret-service', spare: 1 }]);

  const said = await notice(app, 'spare_keys');
  assert.deepEqual([said.tone, said.title, said.action], ['info', '1 key belongs to no account', { text: 'Delete it', do: 'delete_spare_keys' }]);
  assert.equal(said.text, 'Its account was connected after the backup you went back to was made. It is in your desktop keyring. Keep it if you may want to undo that.');
  assert.equal(await dropKeys(app), null);
  await runSync(app);
  assert.equal(app.tools.kept.size, 2, 'nothing deletes it by itself');

  // Forward again: the later account is back, and its key with it.
  await restoreBackup(app.at('2026-12-10T12:20:00Z'), undo);
  assert.deepEqual([loose(app), status(app, later)], [[], 'active']);
  assert.deepEqual((await runSync(app)).results.map((r) => r.outcome), ['partial', 'partial']);

  await restoreBackup(app.at('2026-12-10T12:30:00Z'), file);
  dismissNotice(app, (await notice(app, 'spare_keys')).id);
  assert.equal(await notice(app, 'spare_keys'), undefined);
  assert.equal(await dropKeys(app, { spare: true }), null);
  assert.deepEqual([app.tools.kept.size, loose(app)], [1, []]);
  assert.equal((await runSync(app)).results[0].outcome, 'partial', 'the key of the account that is there still works');
});

test('a key that had to go before a backup was put back still has to go', async (t) => {
  const app = await withKeyring(t);
  const uid = await app.add('a');
  const { file } = await makeBackup(app);
  const later = await app.add('b', { answer: 'different' });
  app.tools.locked = true;
  await disconnect(app, later);
  await disconnect(app, uid);
  await restoreBackup(app.at('2026-12-10T12:10:00Z'), file);
  // The first one opens an account again. The other was disconnected, whatever the backup knows.
  assert.deepEqual(loose(app), [{ store: 'secret-service', spare: 0 }]);
  app.tools.locked = false;
  await dropKeys(app);
  assert.equal(app.tools.kept.size, 1);
  assert.equal((await runSync(app)).results[0].outcome, 'partial');
});

test('a key is only sent for the account it was connected with', async (t) => {
  const app = await withKeyring(t);
  const uid = await app.add('a', { store: 'file' });
  const read = async () => {
    app.calls.length = 0;
    const [result] = (await runSync(app, { accounts: [uid] })).results;
    return [result.outcome, result.message, app.calls.length];
  };
  const REFUSED = ['error', 'The saved key is not the one this account was connected with, so it was not used. Connect it again.', 0];
  assert.equal((await read())[0], 'partial');

  // Data from somebody else that says the key is for another provider.
  app.store.run("UPDATE accounts SET provider = 'orbit'");
  assert.deepEqual(await read(), REFUSED);
  app.store.run("UPDATE accounts SET provider = 'wallet'");
  assert.equal((await read())[0], 'partial');

  // Another key written into the file by hand.
  const file = path.join(app.dataDir, 'credentials.json');
  const was = readFileSync(file, 'utf8');
  writeFileSync(file, was.replace('"a"', '"b"'));
  assert.deepEqual(await read(), REFUSED);
  writeFileSync(file, was);
  assert.equal((await read())[0], 'partial');

  // The key of another account.
  const other = await app.add('b', { store: 'file', answer: 'different' });
  const refs = app.store.all('SELECT account_id, ref FROM credentials WHERE retired_at IS NULL ORDER BY id');
  assert.equal(refs.length, 2);
  app.store.run('UPDATE credentials SET ref = ? WHERE account_id = ?', refs[1].ref, refs[0].account_id);
  assert.deepEqual(await read(), REFUSED);
  assert.equal((await runSync(app, { accounts: [other] })).results[0].outcome, 'partial');

  rmSync(file);
  assert.deepEqual(await read(), ['error', 'The key is gone from Plain text file. Connect it again.', 0]);
});

test('data from a computer with another system: its keys are not looked for, everything else goes on', async (t) => {
  const app = await withKeyring(t);
  const moved = await app.add('a');
  const here = await app.add('b', { answer: 'different' });
  app.store.run("UPDATE credentials SET store = 'keychain' WHERE account_id = (SELECT id FROM accounts WHERE uid = ?)", moved);
  app.tools.calls.length = 0;
  const { results } = await runSync(app);
  assert.deepEqual(results.map((r) => [r.account, r.outcome, r.message ?? null]), [
    [moved, 'error', 'The key stayed on the computer this data came from. Connect it again.'],
    [here, 'partial', null],
  ]);
  assert.ok(app.tools.calls.length > 0 && app.tools.calls.every((c) => c.command === 'secret-tool'), 'no program of another system is started');
  assert.deepEqual(await disconnect(app, moved), { account: moved, kept: null });
  assert.equal(await notice(app, 'loose_keys'), undefined, 'there is nothing to delete on this computer');
});

test('a locked keyring stops only the accounts whose key is in it', async (t) => {
  const app = await withKeyring(t);
  const inKeyring = await app.add('a');
  const inFile = await app.add('b', { answer: 'different', store: 'file' });
  app.tools.locked = true;
  const { results } = await runSync(app);
  assert.deepEqual(results.map((r) => [r.account, r.outcome, r.message ?? null]), [
    [inKeyring, 'error', 'The saved key could not be read: The keyring did not open. It may be locked.'],
    [inFile, 'partial', null],
  ]);
});

test('a paused account keeps its key when one in the environment comes to open the same account', async (t) => {
  const env = { ORBIT_KEY__MORE: 'other' };
  const app = testApp({ env });
  t.after(() => app.close());
  const says = (id, label) => ({ identity: { id, label }, sources: [], entries: [] });
  Object.assign(app.answers, { mine: says('org_1', 'Studio'), other: says('org_2', 'Elsewhere'), another: says('org_1', 'Studio') });
  const { account: uid } = await connect(app, { provider: 'orbit', values: { key: 'mine' } });
  updateAccount(app, uid, { paused: true });
  await runSync(app);
  const keys = () => app.store.all('SELECT a.uid, a.status, k.store, k.ref FROM accounts a JOIN credentials k ON k.account_id = a.id AND k.retired_at IS NULL ORDER BY a.id').map((r) => ({ ...r }));
  const before = keys();
  assert.equal(before.length, 2);

  env.ORBIT_KEY__MORE = 'another';
  const { results } = await runSync(app);
  assert.deepEqual(results.map((r) => r.message), ['The key now opens “Orbit”, which is already connected. Disconnect one of them.']);
  assert.deepEqual(keys(), before);
  assert.equal(status(app, uid), 'paused');
});
