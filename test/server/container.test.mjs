// CostWire in a container. It listens on every address there, so these tests give it others: a
// program that opens itself to the network makes the firewall of the computer ask questions.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from '../../src/server/main.mjs';
import { CONTAINER } from '../../src/server/server.mjs';
import { demoBox } from '../../src/demo/demo.mjs';
import { send } from '../helpers/server.mjs';

const HERE = ['127.0.0.1', '::1'];
const TOKEN = 'a-long-enough-token';
const quiet = { say() {}, log() {}, addresses: HERE, port: 0 };

test('a container is not opened without an access token', async () => {
  const dir = path.join(tmpdir(), `costwire-container-${process.pid}`);
  await assert.rejects(serve({ ...quiet, env: { COSTWIRE_CONTAINER: '1', COSTWIRE_DATA_DIR: dir } }), /it needs an access token\. Set COSTWIRE_ACCESS_TOKEN/);
  await assert.rejects(serve({ ...quiet, env: { COSTWIRE_CONTAINER: '1', COSTWIRE_DATA_DIR: dir, COSTWIRE_ACCESS_TOKEN: 'short' } }), /too short/);
  assert.equal(existsSync(dir), false, 'and nothing was made before it refused');
  assert.deepEqual(CONTAINER, ['0.0.0.0', '::']);
});

test('in a container it answers localhost on whichever port it was published, and only with the token', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-container-'));
  const server = await serve({ ...quiet, env: { COSTWIRE_CONTAINER: '1', COSTWIRE_DATA_DIR: dir, COSTWIRE_ACCESS_TOKEN: TOKEN, SYNC_INTERVAL_MINUTES: '0' } });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const ask = async (method, target, headers, body) => (await send(server.port, method, target, { headers, body })).status;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  for (const host of ['localhost:8080', '127.0.0.1:9000', '[::1]:8080', 'localhost']) {
    assert.equal(await ask('GET', '/api/v1/state', { host }), 401, host);
    assert.equal(await ask('GET', '/api/v1/state', { host, ...bearer }), 200, host);
  }
  for (const host of ['evil.example:8080', '192.168.1.20:8080', 'localhost.evil.example', `0.0.0.0:${server.port}`]) assert.equal(await ask('GET', '/api/v1/state', { host, ...bearer }), 403, host);

  // Another program on the same computer has another port. That is all that tells it from us.
  const change = (origin) => ask('PATCH', '/api/v1/settings', { host: 'localhost:8080', origin, ...bearer }, { autoProjects: false });
  assert.equal(await change('http://localhost:3000'), 403);
  assert.equal(await change('http://localhost'), 403);
  assert.equal(await change('http://localhost:8080'), 200);
});

test('a browser stays signed in when CostWire starts again, but not with another token', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'costwire-session-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const during = async (token, work) => {
    const server = await serve({ ...quiet, env: { COSTWIRE_DATA_DIR: dir, COSTWIRE_ACCESS_TOKEN: token, SYNC_INTERVAL_MINUTES: '0' } });
    try {
      return await work((method, target, headers, body) => send(server.port, method, target, { headers, body }));
    } finally {
      await server.close();
    }
  };
  const cookie = await during(TOKEN, async (ask) => (await ask('POST', '/api/v1/session', {}, { token: TOKEN })).headers['set-cookie'][0].split(';')[0]);
  const look = async (ask) => (await ask('GET', '/api/v1/state', { cookie })).status;
  assert.equal(await during(TOKEN, look), 200);
  assert.equal(await during('another-long-enough-token', look), 401);
  assert.ok(!readFileSync(path.join(dir, 'costwire.db')).includes(cookie.split('=')[1]), 'the data does not hold what opens it');
  assert.equal(await during(TOKEN, async (ask) => { await ask('DELETE', '/api/v1/session', { cookie }); return look(ask); }), 401);
  assert.equal(await during(TOKEN, look), 401);
});

test('the demo needs no token there: it has nothing to hide', async (t) => {
  const server = await serve({ ...quiet, demo: true, demoBox, env: { COSTWIRE_CONTAINER: '1' } });
  t.after(() => server.close());
  assert.equal((await send(server.port, 'GET', '/api/v1/state', { headers: { host: 'localhost:8080' } })).status, 200);
});

test('outside a container nothing changes', async (t) => {
  for (const said of [undefined, '0', 'maybe']) {
    const server = await serve({ ...quiet, demo: true, demoBox, env: { COSTWIRE_CONTAINER: said } });
    t.after(() => server.close());
    assert.equal((await send(server.port, 'GET', '/api/v1/state', { headers: { host: 'localhost:8080' } })).status, 403, String(said));
  }
});

test('the image and the compose file ask for the same', { skip: !existsSync('Dockerfile') }, () => {
  const image = readFileSync('Dockerfile', 'utf8');
  assert.match(image, /^USER node$/m);
  assert.match(image, /COSTWIRE_CONTAINER=1/);
  const compose = readFileSync('compose.yaml', 'utf8');
  assert.match(compose, /"127\.0\.0\.1:4321:4321"/, 'published on this computer only');
  assert.match(compose, /COSTWIRE_ACCESS_TOKEN: \$\{COSTWIRE_ACCESS_TOKEN:\?/, 'and it does not start without a token');
});
