// A provider that repeats the key in everything it says. The key must not end up anywhere: not
// in the data, not in a copy of it, not in an answer, a report, a command or the log.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connect } from '../../src/app/accounts.mjs';
import { makeBackup } from '../../src/app/backups.mjs';
import { openLog } from '../../src/app/log.mjs';
import { matchProjects } from '../../src/app/projects.mjs';
import { ROUTE_LIST } from '../../src/server/api.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { withoutSecrets } from '../../src/sync/http.mjs';
import { testApp } from '../helpers/app.mjs';
import { costwire, keyring } from '../helpers/cli.mjs';
import { reply } from '../helpers/provider.mjs';
import { uidOf } from '../helpers/scenes.mjs';
import { serveApp } from '../helpers/server.mjs';

const KEY = 'orbit-planted-key-that-is-not-real';
// Most of a key is as bad as all of it.
const PART = 16;
const WRITTEN = [...Array.from({ length: KEY.length - PART + 1 }, (_, i) => KEY.slice(i, i + PART)), Buffer.from(KEY).toString('base64').slice(0, -4)];
const inside = (text) => WRITTEN.some((form) => text.includes(form));

const answer = {
  identity: { id: 'org_1', label: `Owner of ${KEY}` },
  sources: [{ kind: 'key', id: KEY, name: `Key ${KEY}`, environment: null }, { kind: 'project', id: 'p1', name: 'Harbor' }],
  entries: [
    { day: '2026-12-08', source: { kind: 'key', id: KEY }, item: `model for ${KEY}`, unit: 'USD', amount: '3', basis: { how: `from ${KEY}` } },
    { day: '2026-12-09', source: { kind: 'project', id: 'p1' }, item: 'model-x', unit: 'USD', amount: '4' },
    { day: 'someday', source: null, item: KEY, unit: 'USD', amount: '4' }, // rejected, and rejected lines are kept to look at
  ],
  gaps: [{ what: `Keys like ${KEY}`, why: `The server said ${Buffer.from(KEY).toString('base64')}` }],
  resources: [{ id: KEY, name: `box-${KEY}`, kind: 'GPU instance', state: 'stopped', perHour: '1', unit: 'USD' }],
  quotas: [{ id: 'q', label: `Limit of ${KEY}`, used: 9, limit: 10, unit: 'USD', period: 'month' }],
};

/** Every file in the data folder, by name, with what is in it. */
const filesIn = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((name) => statSync(path.join(dir, name)).isFile()).map((name) => [name, readFileSync(path.join(dir, name)).toString('latin1')]);

test('a key that a provider repeats in its answers is saved nowhere and shown nowhere', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-planted-'));
  const opened = [];
  t.after(async () => {
    for (const thing of opened.reverse()) await thing.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const logged = [];
  const secrets = keyring(dir);
  const app = testApp({ dataDir: dir, secrets });
  opened.push(app);
  app.log = openLog({ write: (line) => logged.push(line) });
  app.answers[KEY] = answer;
  const { account } = await connect(app, { provider: 'orbit', values: { key: KEY }, name: 'Work' });
  const { results } = await runSync(app);
  assert.equal(results[0].outcome, 'partial', JSON.stringify(results));
  assert.ok(!inside(JSON.stringify(results)));

  // It did arrive: the lines are there, only with the key taken out.
  assert.deepEqual(app.store.all('SELECT name FROM sources ORDER BY name').map((s) => s.name), ['Harbor', 'Key [hidden]']);
  assert.equal(app.store.get('SELECT identity_label AS label FROM accounts').label, 'Owner of [hidden]');

  const server = await serveApp(app);
  opened.push(server);
  const read = async (address) => {
    const { status, text, headers } = await server.send('GET', address);
    assert.equal(status, 200, `${address}: ${text.slice(0, 200)}`);
    assert.ok(!inside(text) && !inside(JSON.stringify(headers)), address);
    return text;
  };
  matchProjects(app);
  const line = app.store.get('SELECT id FROM entries ORDER BY id LIMIT 1').id;
  const ids = { '/projects/:id': uidOf(app, 'Harbor'), '/accounts/:id': account, '/records/:id': String(line) };
  const everything = async () => {
    for (const { method, path: address } of ROUTE_LIST) {
      if (method !== 'GET' || /:(kind|name)|budgets\/:id|alerts\/:id/.test(address)) continue;
      const short = address.replace('/api/v1', '');
      if (short.includes(':') && !ids[short]) assert.fail(`${address} is new: say how to read it here`);
      await read(short.includes(':') ? address.replace(':id', ids[short]) : address);
    }
    for (const { id } of JSON.parse(await read('/api/v1/reports'))) for (const format of ['csv', 'json']) await read(`/api/v1/reports/${id}/file?format=${format}`);
    await read('/api/overview');
    await read('/api/data');
  };
  await everything();

  // The same when it is refused, with the key in the refusal.
  app.answers[KEY] = reply(401, { error: { message: `Incorrect API key provided: ${KEY}` } });
  await runSync(app.at('2026-12-10T13:00:00Z'));
  assert.match(app.store.get('SELECT error FROM account_sync').error, /Incorrect API key provided: \[hidden\]/);
  await everything();

  // A message so long that it is cut short, in the middle of the key.
  for (const [hour, before] of [['15', 260], ['16', 275], ['17', 290]]) {
    app.answers[KEY] = reply(400, { error: { message: `${'Something is wrong with this request. '.repeat(9).slice(0, before)}${KEY} is not the key of an administrator` } });
    await runSync(app.at(`2026-12-10T${hour}:00:00Z`));
    assert.match(app.store.get('SELECT error FROM account_sync').error, /Something is wrong with this request/);
    await everything();
  }

  // And when CostWire itself trips over it.
  app.answers[KEY] = { ...answer, entries: [{ day: '2026-12-09', item: 'x', unit: 'USD', amount: '1', kind: `odd ${KEY}` }] };
  await runSync(app.at('2026-12-10T18:00:00Z'));
  assert.match(app.store.get('SELECT error FROM account_sync').error, /could not read the answer from Orbit: .*odd \[hidden\]/);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /odd \[hidden\]/);
  await everything();

  await makeBackup(app);
  app.store.run('PRAGMA wal_checkpoint(TRUNCATE)');
  const files = filesIn(dir);
  assert.ok(files.some(([name]) => name.startsWith('backups')) && files.some(([name]) => name === 'costwire.db'), files.map(([name]) => name).join());
  for (const [name, bytes] of files) assert.ok(!inside(bytes), name);

  for (const command of [['report'], ['accounts'], ['sources'], ['doctor'], ['report', '--json'], ['accounts', '--json']]) {
    const { out, err } = await costwire(command, { dir, secrets, system: { platform: 'linux', home: dir } });
    assert.ok(out.length > 40, command.join(' '));
    assert.ok(!inside(out + err), command.join(' '));
  }
});

test('the parts of a credential that only name an account may be saved', async () => {
  const app = testApp({});
  const { openHttp } = await import('../../src/app/accounts.mjs');
  const { PROVIDERS } = await import('../../src/providers/index.mjs');
  const values = { accountSid: 'AC00000000000000000000000000000001', authToken: 'planted-token-not-real' };
  const http = openHttp(app, PROVIDERS.get('twilio'), values);
  assert.deepEqual(http.clean({ sources: [{ id: values.accountSid, name: values.authToken }] }), { sources: [{ id: values.accountSid, name: '[hidden]' }] });
  assert.equal(http.say(`${values.accountSid} ${values.authToken}`), '[hidden] [hidden]', 'an error shows neither');
});

test('taking secrets out leaves everything else as it was', () => {
  const at = new Date();
  const given = { a: 1n, b: [null, undefined, true, 1.5, 'plain'], at, nested: { text: `x ${KEY} y` } };
  assert.deepEqual(withoutSecrets(given, [KEY]), { ...given, nested: { text: 'x [hidden] y' } });
  assert.equal(withoutSecrets(given, [KEY]).at, at);
});
