import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { openFiles } from '../../src/server/files.mjs';
import { checkToken, frameSites, localNames, openGuard } from '../../src/server/guard.mjs';
import { openSessions } from '../../src/server/sessions.mjs';
import { ownName, placesOf, tailnet } from '../../src/server/tailscale.mjs';
import { testApp } from '../helpers/app.mjs';
import { send, serveApp } from '../helpers/server.mjs';

async function serving(t, options, more) {
  const app = testApp(options);
  const server = await serveApp(app, more);
  t.after(async () => {
    await server.close();
    await app.close();
  });
  return { app, ...server, get: (target, headers) => server.send('GET', target, { headers }), post: (target, body, headers) => server.send('POST', target, { body, headers }) };
}

test('only its own names are answered', async (t) => {
  const s = await serving(t);
  for (const host of [`localhost:${s.port}`, `127.0.0.1:${s.port}`, `LOCALHOST:${s.port}`, `[::1]:${s.port}`]) assert.equal((await s.get('/api/v1/state', { host })).status, 200, host);
  const wrong = ['evil.example', `evil.example:${s.port}`, 'localhost', `localhost:${s.port + 1}`, `localhost.evil.example:${s.port}`, `127.0.0.1.nip.io:${s.port}`, `0.0.0.0:${s.port}`, 'desk.tail1234.ts.net'];
  for (const host of wrong) {
    for (const target of ['/api/v1/state', '/api/overview', '/']) {
      const res = await s.get(target, { host });
      assert.ok([400, 403].includes(res.status), `${host} ${target}: ${res.status}`);
      if (res.status === 403) assert.match(res.json.error, /only answers on localhost/);
    }
  }
  // Old programs may leave the name out altogether.
  const nameless = await new Promise((resolve) => {
    const socket = connect(s.port, '127.0.0.1', () => socket.write('GET /api/v1/state HTTP/1.0\r\n\r\n'));
    let text = '';
    socket.on('data', (c) => { text += c; }).on('close', () => resolve(text));
  });
  assert.match(nameless, /^HTTP\/1\.1 403 /);
  assert.deepEqual(localNames(80).includes('localhost'), true, 'browsers leave the port out when it is 80');
});

test('other websites can neither write nor read', async (t) => {
  const s = await serving(t);
  const own = `http://localhost:${s.port}`;
  const body = { name: 'Harbor' };
  // The page itself, and programs that send no Origin at all.
  assert.equal((await s.post('/api/v1/projects', body, { host: `localhost:${s.port}`, origin: own, 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await s.post('/api/v1/projects', { name: 'Atlas' })).status, 200);
  for (const headers of [
    { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'nonsense' },
    { origin: `http://localhost:${s.port + 1}`, 'sec-fetch-site': 'same-site' }, { origin: `http://localhost:${s.port + 1}` }, { 'sec-fetch-site': 'cross-site' },
  ]) {
    const res = await s.post('/api/v1/projects', { name: 'Evil' }, headers);
    assert.equal(res.status, 403, JSON.stringify(headers));
    assert.match(res.json.error, /Other websites/);
  }
  assert.equal(s.app.store.get('SELECT COUNT(*) AS n FROM projects').n, 2);

  // Probing with a script or image tag, or a fetch without permission to read the answer.
  assert.equal((await s.get('/api/v1/state', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await s.get('/api/overview', { 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await s.get('/api/v1/state', { 'sec-fetch-site': 'none' })).status, 200, 'typed into the address bar');
  // A link from somewhere else may open the page: it holds no data.
  assert.equal((await s.get('/', { 'sec-fetch-site': 'cross-site' })).status, 200);
  // An old browser says only who is asking. It may not even read, and is never told that it may.
  for (const origin of ['https://evil.example', 'null', `http://localhost:${s.port + 1}`]) {
    const res = await s.get('/api/v1/state', { origin });
    assert.deepEqual([res.status, res.json.code, res.headers['access-control-allow-origin']], [403, 'origin', undefined], origin);
  }
  assert.equal((await s.get('/api/v1/state', { host: `localhost:${s.port}`, origin: own })).status, 200);
  assert.equal((await s.send('OPTIONS', '/api/v1/projects', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })).status, 403);
});

test('a write has to be JSON, which a form on another site cannot send', async (t) => {
  const s = await serving(t);
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
    const res = await s.send('POST', '/api/v1/projects', { body: '{"name":"Harbor"}', headers: { 'content-type': type } });
    assert.deepEqual([res.status, res.json], [415, { error: 'Expected application/json' }], type);
  }
  assert.equal(s.app.store.get('SELECT COUNT(*) AS n FROM projects').n, 0);
  for (const [body, pattern] of [['{not json', /valid JSON/], ['[1]', /JSON object/], ['"text"', /JSON object/], ['null', /JSON object/]]) {
    const res = await s.send('POST', '/api/v1/projects', { body });
    assert.equal(res.status, 400);
    assert.match(res.json.error, pattern);
  }
  const big = await s.send('POST', '/api/v1/projects', { body: JSON.stringify({ name: 'x'.repeat(70_000) }) });
  assert.deepEqual([big.status, big.json.code], [413, 'too_large']);
  assert.deepEqual(s.errors, []);
});

test('names a proxy answers on, and the computer’s own Tailscale name', async (t) => {
  const asked = [];
  let clock = 0;
  let found = 'desk.tail1234.ts.net';
  const own = tailnet({ find: async () => (asked.push(clock), found), clock: () => clock });
  const s = await serving(t, {}, { extra: new Set(['costs.example.com']), tailnet: own });
  const via = (host) => s.get('/api/v1/state', { host }).then((r) => r.status);

  assert.equal(await via('costs.example.com'), 200);
  assert.equal(await via('costs.example.com:443'), 200);
  assert.equal(await via('other.example.com'), 403);
  assert.deepEqual(asked, [], 'Tailscale is not asked about names that cannot be its own');

  assert.equal(await via('desk.tail1234.ts.net'), 200);
  assert.equal(await via('laptop.tail1234.ts.net'), 403);
  assert.deepEqual(asked, [0], 'an unknown name does not start the program every time');
  clock = 11_000;
  found = null; // Tailscale is restarting: the name it had still counts
  assert.equal(await via('laptop.tail1234.ts.net'), 403);
  assert.equal(await via('desk.tail1234.ts.net'), 200);
  assert.deepEqual(asked, [0, 11_000]);

  // Writes through either of them come from an https page.
  const write = (host, origin) => s.send('POST', '/api/v1/projects', { body: { name: host }, headers: { host, origin } }).then((r) => r.status);
  assert.equal(await write('desk.tail1234.ts.net', 'https://desk.tail1234.ts.net'), 200);
  assert.equal(await write(`127.0.0.1:${s.port}`, 'https://costs.example.com'), 200, 'a proxy that changes the host');
  assert.equal(await write('costs.example.com', 'https://evil.example'), 403);
});

test('Tailscale is only looked for where nobody else can put a program', async (t) => {
  // On Windows a name without a folder is looked for in the current folder first, and everybody
  // may make a folder like C:\\Applications.
  assert.deepEqual(placesOf('win32', { ProgramFiles: 'D:\\Programs' }), ['D:\\Programs\\Tailscale\\tailscale.exe']);
  assert.deepEqual(placesOf('win32', { ProgramFiles: 'C:\\Program Files (x86)', ProgramW6432: 'C:\\Program Files' }), ['C:\\Program Files\\Tailscale\\tailscale.exe']);
  assert.deepEqual(placesOf('win32', {}), ['C:\\Program Files\\Tailscale\\tailscale.exe']);
  assert.deepEqual(placesOf('linux', {}), ['tailscale']);
  assert.ok(placesOf('darwin', {}).every((place) => place === 'tailscale' || place.startsWith('/')));

  const ran = [];
  const answers = { tailscale: { code: 1, stdout: '' }, '/usr/local/bin/tailscale': { code: 0, stdout: JSON.stringify({ Self: { DNSName: 'Desk.tail1234.ts.net.' } }) } };
  const run = async (program, args) => {
    ran.push([program, ...args].join(' '));
    if (!answers[program]) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return answers[program];
  };
  assert.equal(await ownName({ platform: 'darwin', env: {}, run }), 'desk.tail1234.ts.net');
  assert.deepEqual(ran, ['tailscale status --json', '/Applications/Tailscale.app/Contents/MacOS/Tailscale status --json', '/usr/local/bin/tailscale status --json']);
  assert.equal(await ownName({ platform: 'win32', env: {}, run }), null);

  // A website whose name ends in .ts.net cannot have a program started.
  let started = 0;
  const s = await serving(t, {}, { tailnet: tailnet({ find: async () => { started++; return null; } }) });
  const from = { origin: 'https://shop.tail0000.ts.net', 'sec-fetch-site': 'cross-site' };
  for (const target of ['/', '/index.html', '/api/v1/projects']) assert.equal((await s.send('POST', target, { headers: { ...from, 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' })).status, 403, target);
  assert.equal((await s.get('/api/v1/state', from)).status, 403);
  assert.equal(started, 0);
});

test('with an access token nothing is shown without it', async (t) => {
  const token = 'a-long-enough-access-token';
  const s = await serving(t, {}, { token });
  assert.deepEqual((await s.get('/api/v1/session')).json, { needsToken: true, signedIn: false });
  for (const target of ['/api/v1/state', '/api/overview', '/api/data', '/api/v1/spend']) assert.equal((await s.get(target)).status, 401, target);
  assert.equal((await s.post('/api/v1/projects', { name: 'x' })).status, 401);
  assert.equal((await s.get('/')).status, 200, 'the page holds no data and asks for the token');

  for (const authorization of ['Bearer wrong', 'Basic abc', `Bearer ${token}x`, '']) assert.equal((await s.get('/api/v1/state', { authorization })).status, 401);
  assert.equal((await s.get('/api/overview', { authorization: `Bearer ${token}` })).status, 200);

  assert.deepEqual((await s.post('/api/v1/session', { token: 'wrong' })).json, { error: 'This is not the access token.', code: 'token' });
  const signed = await s.post('/api/v1/session', { token });
  const [cookie] = signed.headers['set-cookie'];
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  assert.doesNotMatch(cookie, new RegExp(token), 'the cookie does not give the token away');
  const pair = cookie.split(';')[0];
  assert.equal((await s.get('/api/v1/state', { cookie: pair })).status, 200);
  assert.equal((await s.get('/api/v1/state', { cookie: `other=1; ${pair}` })).status, 200);
  assert.equal((await s.get('/api/v1/state', { cookie: `${pair.slice(0, -1)}${pair.endsWith('0') ? '1' : '0'}` })).status, 401);
  // Every browser has a session of its own, and signing out ends this one for good.
  const other = (await s.post('/api/v1/session', { token })).headers['set-cookie'][0].split(';')[0];
  assert.notEqual(other, pair);
  assert.deepEqual((await s.get('/api/v1/session', { cookie: pair })).json, { needsToken: true, signedIn: true });
  assert.match((await s.send('DELETE', '/api/v1/session', { headers: { cookie: pair } })).headers['set-cookie'][0], /Max-Age=0/);
  assert.equal((await s.get('/api/v1/state', { cookie: pair })).status, 401);
  assert.equal((await s.get('/api/v1/state', { cookie: other })).status, 200);
  assert.match((await s.send('DELETE', '/api/v1/session')).headers['set-cookie'][0], /Max-Age=0/, 'nobody was signed in');
  assert.match((await s.post('/api/v1/session', { token }, { 'x-forwarded-proto': 'https' })).headers['set-cookie'][0], /; Secure$/);

  assert.throws(() => checkToken('short'), /too short/);
  for (const known of ['a-long-random-text', 'aaaaaaaaaaaaaaaaaaaa', '0000000000000001']) assert.throws(() => checkToken(known), /easy to guess/);
  assert.equal(checkToken('  '), null);
  assert.equal(openGuard({ local: new Set() }).closed({ headers: {} }), null);
  assert.ok(openGuard({ local: new Set() }).signIn('anything').refused, 'there is nothing to sign in to');
});

test('a session ends after 30 days, and with another token', () => {
  let now = Date.parse('2026-12-10T12:00:00Z');
  let kept = [];
  const keep = { read: () => kept, write: (list) => { kept = structuredClone(list); } };
  const open = (token) => openSessions({ token, keep, clock: () => now });
  const first = open('a-long-enough-access-token');
  const id = first.start();
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(kept).includes(id), 'what is kept lets nobody in');
  assert.equal(open('a-long-enough-access-token').has(id), true, 'after a restart');
  assert.equal(open('another-long-access-token').has(id), false);
  now += 30 * 86_400_000 - 1;
  assert.equal(first.has(id), true);
  now += 1;
  assert.equal(first.has(id), false);
  first.start();
  assert.equal(kept.length, 1, 'the old one is forgotten');
  for (let i = 0; i < 120; i++) first.start();
  assert.equal(kept.length, 100);
  kept = 'nonsense';
  assert.equal(open('a-long-enough-access-token').has(id), false);
});

test('guessing the token is slow, and a program with an old one keeps nobody out', async (t) => {
  let now = 0;
  const lines = [];
  const { isToken } = openSessions({ token: 'a-long-enough-access-token', clock: () => now, log: (line) => lines.push(line) });
  for (let i = 0; i < 500; i++) assert.equal(isToken('the-token-from-last-year'), false);
  assert.equal(isToken(' a-long-enough-access-token '), true);
  let looked = 0;
  for (let i = 0; i < 1000; i++) if (isToken(`guess-${i}`) !== null) looked++;
  assert.equal(looked, 9);
  assert.equal(isToken('a-long-enough-access-token'), null, 'not even the right one, or a guess would know');
  now += 3000;
  assert.equal(isToken('a-long-enough-access-token'), true);
  looked = 0;
  for (let i = 0; i < 3600; i++) {
    now += 1000;
    if (isToken(`more-${i}`) !== null) looked++;
  }
  assert.ok(looked > 1100 && looked < 1220, `${looked} guesses in an hour`);
  assert.equal(lines.length, 61);

  const s = await serving(t, {}, { token: 'a-long-enough-access-token' });
  const ways = [(i) => s.get('/api/v1/state', { authorization: `Bearer a-${i}` }), (i) => s.get('/api/v1/session', { authorization: `Bearer b-${i}` }), (i) => s.post('/api/v1/session', { token: `c-${i}` })];
  for (let i = 0; i < 12; i++) await ways[i % 3](i);
  for (const way of ways) {
    const { status, json, headers } = await way('last');
    assert.deepEqual([status, json.code, headers['retry-after']], [429, 'wait', '3']);
  }
});

test('every answer tells the browser to load nothing from elsewhere', async (t) => {
  const s = await serving(t);
  for (const target of ['/', '/api/v1/state', '/api/v1/nothing', '/nothing.js']) {
    const { headers } = await s.get(target);
    const policy = headers['content-security-policy'];
    assert.match(policy, /default-src 'none'/, target);
    assert.match(policy, /script-src 'self'(;|$)/);
    assert.doesNotMatch(policy, /unsafe|https?:|\*/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(headers['referrer-policy'], 'no-referrer');
  }
  assert.equal((await s.get('/api/v1/state')).headers['cache-control'], 'no-store');
});

test('only a site that was named may show the page inside its own, and never the data', async (t) => {
  const s = await serving(t, {}, { frames: frameSites('https://home.example.com, https://os.example.com/') });
  for (const target of ['/', '/spend']) {
    const { headers } = await s.get(target);
    assert.match(headers['content-security-policy'], /; frame-ancestors https:\/\/home\.example\.com https:\/\/os\.example\.com$/, target);
    assert.match(headers['content-security-policy'], /^default-src 'none'; script-src 'self';/);
    assert.equal(headers['x-frame-options'], undefined);
  }
  for (const target of ['/api/v1/state', '/api/overview']) {
    const { headers } = await s.get(target);
    assert.match(headers['content-security-policy'], /frame-ancestors 'none'/, target);
    assert.equal(headers['x-frame-options'], 'DENY');
  }
  assert.equal((await s.get('/api/v1/state', { 'sec-fetch-site': 'same-site' })).status, 403, 'that site still cannot ask for anything itself');
  assert.equal((await serving(t).then((other) => other.get('/'))).headers['x-frame-options'], 'DENY', 'nobody, as long as nothing is set');
  assert.deepEqual([frameSites(undefined), frameSites(' , ')], [[], []]);
  for (const wrong of ['*', 'https://*.example.com', 'example.com', 'http://home.example.com', 'https://home.example.com/costs', "https://a.example; script-src *", "'self'"]) assert.throws(() => frameSites(wrong), /is not the address of a site/, wrong);
});

test('only files of the page are served', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'costwire-page-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>Page</title>');
  writeFileSync(path.join(root, 'main.mjs'), `export const text = '${'long '.repeat(500)}';`);
  writeFileSync(path.join(root, 'notes.md'), 'not part of the page');
  writeFileSync(path.join(root, '.env'), 'SECRET=1');
  const s = await serving(t, {}, { root });

  const page = await s.get('/');
  assert.match(page.text, /<title>Page/);
  assert.equal((await s.get('/projects/prj_1')).text, page.text, 'a page of the dashboard is the same file');
  assert.equal((await s.get('/demo/projects')).text, page.text);
  for (const target of ['/notes.md', '/.env', '/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/..\\package.json', '//etc/passwd.txt', '/main.mjs%00.html']) {
    assert.equal((await s.get(target)).status, 404, target);
  }
  assert.equal((await s.send('POST', '/', { body: {} })).status, 405);

  const plain = await s.get('/main.mjs');
  assert.match(plain.headers['content-type'], /^text\/javascript/);
  assert.equal((await s.get('/main.mjs', { 'if-none-match': plain.headers.etag })).status, 304);
  const packed = await s.get('/main.mjs', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(packed.headers['content-encoding'], 'br');
  assert.ok(packed.raw.length < plain.raw.length / 10);
  const head = await s.send('HEAD', '/main.mjs');
  assert.deepEqual([head.status, head.text], [200, '']);
});

test('an update on the disk changes nothing for a CostWire that is running', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'costwire-page-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'index.html'), 'old page');
  writeFileSync(path.join(root, 'main.mjs'), 'old module');
  writeFileSync(path.join(root, 'gone.mjs'), 'not in the next version');
  const s = await serving(t, {}, { root });
  const live = openFiles(root, { live: true });

  // Before anyone has looked at a page: what npm, git or a new folder would do.
  writeFileSync(path.join(root, 'index.html'), 'new page');
  writeFileSync(path.join(root, 'main.mjs'), 'new module');
  writeFileSync(path.join(root, 'added.mjs'), 'only in the next version');
  rmSync(path.join(root, 'gone.mjs'));
  assert.equal((await s.get('/')).text, 'old page', 'the page fits the program that answers');
  assert.equal((await s.get('/main.mjs')).text, 'old module');
  assert.equal((await s.get('/gone.mjs')).text, 'not in the next version');
  assert.equal((await s.get('/added.mjs')).status, 404);

  const after = await serving(t, {}, { root });
  assert.equal((await after.get('/main.mjs')).text, 'new module', 'and the new one has the new page');
  assert.equal((await after.get('/added.mjs')).text, 'only in the next version');
  assert.deepEqual(['/added.mjs', '/gone.mjs'].map(live.has), [true, false], 'whoever works on the page sees each change');
});

test('it listens on this computer only, on both of its addresses', async (t) => {
  const s = await serving(t);
  assert.equal((await send(s.port, 'GET', '/api/v1/session', { host: '127.0.0.1' })).status, 200);
  // Some containers have no IPv6 at all. There the first address has to be enough.
  if (!Object.values(networkInterfaces()).flat().some((i) => i.address === '::1')) return;
  assert.equal((await send(s.port, 'GET', '/api/v1/session', { host: '::1' })).status, 200);
  // Another program that already answers on ::1 is noticed instead of being sent there.
  const other = createServer((req, res) => res.end('someone else'));
  await new Promise((resolve) => { other.listen(0, '::1', resolve); });
  t.after(() => new Promise((resolve) => { other.close(resolve); }));
  const { listen } = await import('../../src/server/server.mjs');
  const bound = await listen((req, res) => res.end('CostWire'), { port: other.address().port, local: new Set() });
  assert.equal(bound.host, '127.0.0.1');
  await bound.close();
});
