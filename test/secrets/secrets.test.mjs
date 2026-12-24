import test from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearLeftovers, fingerprint, hintOf, openSecrets, runTool, writePrivate } from '../../src/secrets/index.mjs';
import { fakeTools } from '../helpers/tools.mjs';

const VALUES = { key: 'test-value-ä"$`\\ not a real key' };

function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-keys-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Windows encrypts keys for the signed-in user', { skip: process.platform !== 'win32' && 'needs Windows' }, async (t) => {
  const dataDir = folder(t);
  const secrets = openSecrets({ dataDir });
  assert.equal((await secrets.describe()).default, 'windows');
  await secrets.set('windows', 'key_a', VALUES);
  await secrets.set('windows', 'key_b', { key: 'x'.repeat(5000) }); // as long as a service account file
  const file = readFileSync(path.join(dataDir, 'secrets.dat'), 'utf8');
  assert.ok(!file.includes('not a real key') && !file.includes(Buffer.from('not a real key').toString('base64').slice(0, 12)));
  const { found: got } = await openSecrets({ dataDir }).getMany([{ id: 1, store: 'windows', ref: 'key_a' }, { id: 2, store: 'windows', ref: 'key_b' }, { id: 3, store: 'windows', ref: 'gone' }]);
  assert.deepEqual([...got.keys()], [1, 2]);
  assert.deepEqual(got.get(1), VALUES);
  assert.equal(got.get(2).key.length, 5000);
  await secrets.remove('windows', 'key_a');
  assert.equal((await secrets.getMany([{ id: 1, store: 'windows', ref: 'key_a' }])).found.size, 0);
});

test('a key someone else encrypted is treated as missing, not as an error', { skip: process.platform !== 'win32' && 'needs Windows' }, async (t) => {
  const dataDir = folder(t);
  writeFileSync(path.join(dataDir, 'secrets.dat'), JSON.stringify({ entries: { key_a: Buffer.from('from another computer').toString('base64') } }));
  assert.deepEqual(await openSecrets({ dataDir }).getMany([{ id: 1, store: 'windows', ref: 'key_a' }]), { found: new Map(), failed: new Map() });
});

test('a tool that is not installed keeps nothing waiting', async () => {
  const waiting = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;
  const before = waiting();
  await assert.rejects(runTool('costwire-has-no-such-tool', []), { code: 'ENOENT' });
  assert.equal(waiting(), before);
  assert.deepEqual(await runTool(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], 'through a pipe'), { code: 0, stdout: 'through a pipe', stderr: '' });
  assert.equal(waiting(), before);
});

for (const [platform, id] of [['darwin', 'keychain'], ['linux', 'secret-service']]) {
  test(`${id}: a key goes over the pipe, never on the command line`, async (t) => {
    const tool = fakeTools();
    const secrets = openSecrets({ dataDir: folder(t), platform, run: tool.run });
    await secrets.set(id, 'key_a', VALUES);
    assert.deepEqual((await secrets.getMany([{ id: 7, store: id, ref: 'key_a' }])).found.get(7), VALUES);
    const encoded = Buffer.from(JSON.stringify(VALUES)).toString('base64');
    for (const call of tool.calls) assert.ok(!call.args.join(' ').includes('not a real key') && !call.args.join(' ').includes(encoded));
    await secrets.remove(id, 'key_a');
    assert.equal(tool.kept.size, 0);
    await secrets.remove(id, 'key_a'); // it is gone already, and that is what was asked for
  });

  test(`${id}: a store that drops the key is noticed`, async (t) => {
    const secrets = openSecrets({ dataDir: folder(t), platform, run: async () => ({ code: 0, stdout: '', stderr: '' }) });
    await assert.rejects(secrets.set(id, 'key_a', VALUES), /did not keep the key/);
    // One that only keeps a part of it gives back something that is no key.
    const tool = fakeTools();
    const half = openSecrets({ dataDir: folder(t), platform, run: (command, args, input = '') => tool.run(command, args, input.replace(/.{9}(\n?)$/, '$1')) });
    await assert.rejects(half.set(id, 'key_a', VALUES), /did not keep the key/);
    assert.equal(tool.kept.size, 0);
  });

  test(`${id}: a key that is still there is never called deleted, and a locked place is not called empty`, async (t) => {
    const tool = fakeTools();
    const secrets = openSecrets({ dataDir: folder(t), platform, run: tool.run });
    const wanted = [{ id: 7, store: id, ref: 'key_a' }];
    await secrets.set(id, 'key_a', VALUES);
    tool.locked = true;
    await assert.rejects(secrets.remove(id, 'key_a'), { name: 'SecretError', message: /did not delete it\. It may be locked\./ });
    const { found, failed } = await secrets.getMany(wanted);
    assert.equal(found.size, 0);
    assert.match(failed.get(7).message, /did not open\. It may be locked\./);
    tool.locked = false;
    await secrets.remove(id, 'key_a');
    assert.deepEqual(await secrets.getMany(wanted), { found: new Map(), failed: new Map() });
  });

  test(`${id}: a key that is too long for it is refused, not cut`, async (t) => {
    const tool = fakeTools();
    const secrets = openSecrets({ dataDir: folder(t), platform, run: tool.run });
    await secrets.set(id, 'key_a', { key: 'x'.repeat(2400) }); // the key file of a Google service account
    await assert.rejects(secrets.set(id, 'key_b', { key: 'x'.repeat(9000) }), /too long for .*environment variable/);
    assert.deepEqual([...tool.kept.keys()], ['key_a']);
  });
}

test('a place that belongs to another system is not looked for, and does not stand in the way', async (t) => {
  const started = [];
  const dataDir = folder(t);
  const secrets = openSecrets({ dataDir, platform: 'aix', run: async (command) => { started.push(command); throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } });
  await secrets.set('file', 'key_a', VALUES);
  const { found, failed } = await secrets.getMany([{ id: 1, store: 'keychain', ref: 'x' }, { id: 2, store: 'secret-service', ref: 'x' }, { id: 3, store: 'windows', ref: 'x' }, { id: 4, store: 'file', ref: 'key_a' }]);
  assert.deepEqual([[...found.keys()], failed.size, started], [[4], 0, []]);
  await secrets.remove('keychain', 'x');
  assert.deepEqual([secrets.isHere('keychain'), secrets.isHere('file'), secrets.isHere('env'), started.length], [false, true, true, 0]);
});

test('the trouble of one place is not that of the others', async (t) => {
  const run = async () => { throw Object.assign(new Error('spawn secret-tool ENOENT'), { code: 'ENOENT' }); };
  const secrets = openSecrets({ dataDir: folder(t), platform: 'linux', run });
  await secrets.set('file', 'key_a', VALUES);
  const { found, failed } = await secrets.getMany([{ id: 1, store: 'secret-service', ref: 'x' }, { id: 2, store: 'file', ref: 'key_a' }]);
  assert.deepEqual([[...found.keys()], [...failed.keys()]], [[2], [1]]);
  assert.equal(failed.get(1).message, 'secret-tool was not found on this computer.');
});

test('a file with keys is written as a whole, and leaves nothing behind when that fails', async (t) => {
  const dataDir = folder(t);
  const file = path.join(dataDir, 'credentials.json');
  const secrets = openSecrets({ dataDir });
  await secrets.set('file', 'key_a', VALUES);
  await secrets.set('file', 'key_c', VALUES);
  assert.deepEqual(readdirSync(dataDir), ['credentials.json']);
  if (process.platform === 'win32') {
    // Another program has it open for longer than anyone wants to wait.
    const handle = openSync(file, 'r');
    try {
      await assert.rejects(secrets.set('file', 'key_b', VALUES), /^SecretError: credentials\.json could not be changed: another program has it open/);
      await assert.rejects(secrets.remove('file', 'key_a'), { name: 'SecretError' });
    } finally {
      closeSync(handle);
    }
    assert.deepEqual(readdirSync(dataDir), ['credentials.json']);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['key_a', 'key_c']);
  }
  assert.throws(() => writePrivate(path.join(file, 'below'), 'x'));
  assert.deepEqual(readdirSync(dataDir), ['credentials.json']);

  // A crash between the two steps leaves one that the next start removes. One that is being
  // written right now is somebody else's.
  for (const name of ['credentials.json.4711.tmp', 'secrets.dat.0a1b2c3d4e5f.tmp', 'keys.json.ff.tmp', 'costs.json.1.tmp', 'credentials.json.now.tmp', 'credentials.json.aa.tmp']) writeFileSync(path.join(dataDir, name), 'sk-left-behind');
  const old = new Date(Date.now() - 120_000);
  for (const name of readdirSync(dataDir)) if (name !== 'credentials.json.aa.tmp') utimesSync(path.join(dataDir, name), old, old);
  clearLeftovers(dataDir);
  clearLeftovers(path.join(dataDir, 'not there'));
  assert.deepEqual(readdirSync(dataDir).sort(), ['costs.json.1.tmp', 'credentials.json', 'credentials.json.aa.tmp', 'credentials.json.now.tmp']);
});

test('without a keyring there is no encrypted default, and the file says it is plain text', async (t) => {
  const missing = async () => { throw Object.assign(new Error('not found'), { code: 'ENOENT' }); };
  const { stores, default: best } = await openSecrets({ dataDir: folder(t), platform: 'linux', run: missing }).describe();
  assert.equal(best, null);
  assert.deepEqual(stores.map((s) => [s.id, s.available, s.encrypted]), [['secret-service', false, true], ['file', true, false]]);
  assert.match(stores[1].note, /Not encrypted/);
});

test('without a data folder keys are only in memory, and nobody calls that encrypted', async () => {
  const secrets = openSecrets({ dataDir: null });
  const { stores, default: best } = await secrets.describe();
  assert.deepEqual([best, stores.length, stores[0].encrypted, secrets.encrypted('demo')], ['demo', 1, false, false]);
  assert.match(secrets.note('demo'), /Forgotten/);
  assert.match(secrets.note('env'), /never writes/);
});

test('the plain text file is private to the user and disappears with its last key', async (t) => {
  const dataDir = folder(t);
  const secrets = openSecrets({ dataDir });
  await secrets.set('file', 'key_a', VALUES);
  const file = path.join(dataDir, 'credentials.json');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  await secrets.remove('file', 'key_a');
  assert.equal(existsSync(file), false);
});

test('keys from CostWire 0.1.0 are read where they are, and removed only when asked', async (t) => {
  const dataDir = folder(t);
  const file = path.join(dataDir, 'keys.json');
  const text = JSON.stringify({ openai: { key: 'old-openai' }, twilio: { accountSid: 'AC1', authToken: 'tok' } });
  writeFileSync(file, text);
  const secrets = openSecrets({ dataDir });
  const { found: got } = await secrets.getMany([{ id: 1, store: 'file', ref: 'legacy:openai' }, { id: 2, store: 'file', ref: 'legacy:twilio' }]);
  assert.deepEqual(got.get(2), { accountSid: 'AC1', authToken: 'tok' });
  assert.equal(readFileSync(file, 'utf8'), text);
  await secrets.remove('file', 'legacy:openai');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { twilio: { accountSid: 'AC1', authToken: 'tok' } });
});

test('several accounts can come from the environment', async (t) => {
  const provider = { credential: { fields: [{ name: 'sid', env: 'TWILIO_ACCOUNT_SID' }, { name: 'token', env: 'TWILIO_AUTH_TOKEN' }] } };
  const env = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't1', TWILIO_ACCOUNT_SID__WORK: 'AC2', TWILIO_AUTH_TOKEN__WORK: ' t2 ', TWILIO_ACCOUNT_SID__HALF: 'AC3' };
  const secrets = openSecrets({ dataDir: folder(t), env });
  assert.deepEqual(secrets.inEnvironment(provider).map((c) => [c.ref, c.values]), [['', { sid: 'AC1', token: 't1' }], ['WORK', { sid: 'AC2', token: 't2' }]]);
  assert.deepEqual((await secrets.getMany([{ id: 5, store: 'env', ref: 'WORK', provider }])).found.get(5), { sid: 'AC2', token: 't2' });
});

test('a provider with two ways in is found by either, the recommended one first', () => {
  const sid = { name: 'sid', env: 'TWILIO_ACCOUNT_SID' };
  const provider = { credential: { fields: [sid, { name: 'key', env: 'TWILIO_API_KEY' }], alternative: { fields: [sid, { name: 'token', env: 'TWILIO_AUTH_TOKEN' }] } } };
  const env = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't1', TWILIO_ACCOUNT_SID__WORK: 'AC2', TWILIO_AUTH_TOKEN__WORK: 't2', TWILIO_API_KEY__WORK: 'k2' };
  const found = openSecrets({ dataDir: null, env }).inEnvironment(provider);
  assert.deepEqual(found.map((c) => [c.ref, c.values, c.names]), [
    ['', { sid: 'AC1', token: 't1' }, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']],
    ['WORK', { sid: 'AC2', key: 'k2' }, ['TWILIO_ACCOUNT_SID__WORK', 'TWILIO_API_KEY__WORK']],
  ]);
});

test('the variable CostWire 0.1.0 read still works, until the safer one is set', () => {
  const provider = { credential: { fields: [{ name: 'key', env: 'VAST_BILLING_KEY', older: 'VAST_API_KEY' }] } };
  const found = (env) => openSecrets({ dataDir: null, env }).inEnvironment(provider).map((c) => [c.values.key, c.names, c.older]);
  assert.deepEqual(found({ VAST_API_KEY: 'full' }), [['full', ['VAST_API_KEY'], true]]);
  assert.deepEqual(found({ VAST_API_KEY: 'full', VAST_BILLING_KEY: 'narrow' }), [['narrow', ['VAST_BILLING_KEY'], false]]);
  assert.deepEqual(found({}), []);
});

test('a fingerprint recognizes a key only within one install', () => {
  const a = fingerprint('00'.repeat(32), 'openai', { key: 'abc' });
  assert.equal(a, fingerprint('00'.repeat(32), 'openai', { key: 'abc' }));
  assert.notEqual(a, fingerprint('11'.repeat(32), 'openai', { key: 'abc' }));
  assert.notEqual(a, fingerprint('00'.repeat(32), 'anthropic', { key: 'abc' }));
  assert.equal(a.includes('abc'), false);
  assert.equal(hintOf([{ name: 'key' }], { key: 'sk-test-1234567890abcd' }), 'abcd');
  assert.equal(hintOf([{ name: 'key' }], { key: 'short' }), '');
});
