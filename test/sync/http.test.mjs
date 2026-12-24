import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttp, isRefusal, mapLimit, messageRedactor, optional, ProviderError, redactor, withQuery, isTrouble } from '../../src/sync/http.mjs';

const answer = (status, body = '{}', headers = {}) => () => new Response(body, { status, headers });
function client(script, options = {}) {
  const calls = [];
  const waits = [];
  const http = createHttp({
    hosts: ['api.example.com'],
    secrets: ['sk-very-secret-value'],
    transport: async (url, init) => {
      calls.push({ url: String(url), init });
      const next = script[Math.min(calls.length, script.length) - 1];
      if (next instanceof Error) throw next;
      return typeof next === 'function' ? next(url, init) : next;
    },
    wait: async (ms) => { waits.push(Math.round(ms)); },
    ...options,
  });
  return { http, calls, waits };
}
const URL_ = 'https://api.example.com/v1/costs';

test('a key is never sent to a host the adapter did not name', async () => {
  const { http, calls } = client([answer(200)]);
  await assert.rejects(http.json('https://evil.example.com/'), (err) => err.kind === 'blocked');
  await assert.rejects(http.json('http://api.example.com/'), (err) => err.kind === 'blocked');
  await assert.rejects(http.json('https://api.example.com:8443/'), (err) => err.kind === 'blocked');
  assert.equal(calls.length, 0);
});

test('a redirect to another host is refused before anything is sent there', async () => {
  const { http, calls } = client([answer(302, '', { location: 'https://evil.example.com/collect' })]);
  await assert.rejects(http.json(URL_, { headers: { 'x-api-key': 'sk-very-secret-value' } }), (err) => err.kind === 'blocked');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, 'manual');
  const same = client([answer(302, '', { location: '/v2/costs' }), answer(200, '{"ok":true}')]);
  assert.deepEqual(await same.http.json(URL_), { ok: true });
  const loop = client([answer(302, '', { location: '/v1/costs' })]);
  await assert.rejects(loop.http.json(URL_), /redirected too many times/);
});

test('brief trouble is retried with growing pauses, then given up', async () => {
  const good = client([answer(503), answer(502), answer(200, '{"n":1}')]);
  assert.deepEqual(await good.http.json(URL_), { n: 1 });
  assert.equal(good.waits.length, 2);
  assert.ok(good.waits[1] > good.waits[0] && good.waits[1] < 1500);
  const bad = client([answer(503, '{"message":"down"}')]);
  await assert.rejects(bad.http.json(URL_, { label: 'Costs' }), (err) => err instanceof ProviderError && err.kind === 'unavailable' && err.message === 'Costs: HTTP 503, down');
  assert.equal(bad.calls.length, 4);
});

test('a refusal is final', async () => {
  for (const [status, kind] of [[400, 'rejected'], [401, 'auth'], [403, 'permission'], [404, 'not_found']]) {
    const { http, calls } = client([answer(status)]);
    await assert.rejects(http.json(URL_), (err) => err.kind === kind && isRefusal(err));
    assert.equal(calls.length, 1);
  }
});

test('too many requests, said with a 403, is not a key that may not read', async () => {
  const soon = { 'retry-after': '20' };
  const good = client([answer(403, '{"message":"You have exceeded a secondary rate limit"}', soon), answer(200, '{"n":1}')]);
  assert.deepEqual([await good.http.json(URL_), good.waits], [{ n: 1 }, [20_000]]);
  const clock = () => Date.parse('2026-12-22T12:00:00Z');
  const reset = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(clock() / 1000 + 30) };
  const later = client([answer(403, '{}', reset), answer(200, '{"n":2}')], { clock });
  assert.deepEqual([await later.http.json(URL_), later.waits], [{ n: 2 }, [30_000]]);
  const far = client([answer(403, '{}', { ...reset, 'x-ratelimit-reset': String(clock() / 1000 + 1800) })], { clock });
  await assert.rejects(far.http.json(URL_), (err) => err.kind === 'rate_limit' && !isRefusal(err) && isTrouble(err) && err.retryAt === '2026-12-22T12:30:00.000Z');
  assert.equal(far.calls.length, 1);
  await assert.rejects(client([answer(403, '{}', { 'x-ratelimit-remaining': '12' })]).http.json(URL_), (err) => err.kind === 'permission');
});

test('a provider that says not to ask again is not asked again', async () => {
  const { http, calls } = client([answer(500, '{"message":"broken"}', { 'x-should-retry': 'false' })]);
  await assert.rejects(http.json(URL_), (err) => err.kind === 'unavailable');
  assert.equal(calls.length, 1);
  const yes = client([answer(500, '{}', { 'x-should-retry': 'true' }), answer(200)]);
  assert.deepEqual(await yes.http.json(URL_), {});
});

test('an adapter can say which errors are not worth a second try', async () => {
  const unlessTooLong = { retry: (err) => err.status !== 408 };
  const slow = client([answer(503), answer(408), answer(200)]);
  await assert.rejects(slow.http.json(URL_, unlessTooLong), { status: 408 });
  assert.equal(slow.calls.length, 2);
  const never = client([answer(503), answer(200)]);
  await assert.rejects(never.http.json(URL_, { retry: false }), { status: 503 });
  assert.equal(never.calls.length, 1);
});

test('a request for another try can stand in the text of an answer', async () => {
  const again = (json) => json?.error?.reason === 'backendError' || json?.errors?.[0]?.code === 'INTERNAL';
  const once = client([answer(400, '{"error":{"reason":"backendError","message":"try again"}}'), answer(200, '{"errors":[{"code":"INTERNAL","message":"oops"}]}'), answer(200, '{"n":1}')]);
  assert.deepEqual(await once.http.json(URL_, { again }), { n: 1 });
  assert.equal(once.calls.length, 3);
  const never = client([answer(200, '{"errors":[{"code":"INTERNAL","message":"oops"}]}')]);
  await assert.rejects(never.http.json(URL_, { again, label: 'Usage' }), (err) => err.kind === 'unavailable' && err.message === 'Usage: oops');
  assert.equal(never.calls.length, 4);
  // Any other refusal is as final as without it, and an answer that is fine stays one.
  const no = client([answer(400, '{"error":{"reason":"invalid"}}')]);
  await assert.rejects(no.http.json(URL_, { again }), (err) => err.kind === 'rejected');
  assert.equal(no.calls.length, 1);
  assert.deepEqual(await client([answer(200, '{"errors":[]}')]).http.json(URL_, { again }), { errors: [] });
});

test('an answer says what time it is there', async () => {
  const now = Date.parse('2026-12-22T05:00:00Z');
  const off = async (headers) => {
    const { http } = client([answer(200, '{}', headers)], { clock: () => now });
    assert.equal(http.clockOff, null, 'nobody knows before the first answer');
    await http.json(URL_);
    return http.clockOff;
  };
  assert.equal(await off({}), null);
  assert.equal(await off({ date: 'yesterday' }), null);
  assert.equal(await off({ date: 'Tue, 22 Dec 2026 04:56:00 GMT' }), 0, 'a few minutes are nothing');
  assert.equal(await off({ date: 'Tue, 22 Dec 2026 00:00:00 GMT' }), -5 * 3_600_000);
  assert.equal(await off({ date: 'Wed, 23 Dec 2026 05:00:00 GMT' }), 24 * 3_600_000);
  assert.equal(await off({ date: 'Tue, 22 Dec 2026 02:00:00 GMT', age: '10800' }), 0, 'an answer from a store of answers has the time it was made, and its age');
});

test('a wait until a certain time is as long as the provider means it, whatever the clock here shows', async () => {
  for (const here of ['2026-12-22T00:00:00Z', '2026-12-22T05:00:00Z', '2026-12-21T19:00:00Z']) {
    const headers = { date: 'Tue, 22 Dec 2026 00:00:00 GMT', 'retry-after': 'Tue, 22 Dec 2026 00:00:20 GMT' };
    const { http, waits } = client([answer(429, '{}', headers), answer(200)], { clock: () => Date.parse(here) });
    await http.json(URL_);
    assert.deepEqual(waits, [20_000], here);
  }
});

test('a rate limit that only says when it starts again is honoured too', async () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  for (const [value, ms] of [['12', 12_000], [String(now / 1000 + 30), 30_000], [String(now + 5_000), 5_000]]) {
    const { http, waits } = client([answer(429, '{}', { 'x-ratelimit-reset': value }), answer(200)], { clock: () => now });
    await http.json(URL_);
    assert.deepEqual(waits, [ms], value);
  }
  // On any other answer that header is only information.
  const { http, waits } = client([answer(503, '{}', { 'x-ratelimit-reset': '3000' }), answer(200)], { clock: () => now });
  await http.json(URL_);
  assert.ok(waits[0] < 1000);
});

test('a rate limit that says it only in words is honoured too', async () => {
  const said = client([answer(429, '{"detail":"Request was throttled. Your rate limit resets in ~30s."}'), answer(200)]);
  await said.http.json(URL_);
  assert.deepEqual(said.waits, [30_000]);
  const other = client([answer(503, '{"detail":"The window resets in 30s."}'), answer(200)]);
  await other.http.json(URL_);
  assert.ok(other.waits[0] < 1000, 'only a rate limit is waited for like this');
});

test('Retry-After is honoured up to a minute, beyond that the caller is told when', async () => {
  const short = client([answer(429, '{}', { 'retry-after': '7' }), answer(200)]);
  await short.http.json(URL_);
  assert.deepEqual(short.waits, [7000]);
  const long = client([answer(429, '{}', { 'retry-after': '3600' })], { clock: () => Date.parse('2026-12-22T00:00:00Z') });
  await assert.rejects(long.http.json(URL_), (err) => err.kind === 'rate_limit' && err.retryAt === '2026-12-22T01:00:00.000Z');
  assert.equal(long.calls.length, 1);
});

test('no answer is a timeout, and stopping is not', async () => {
  // Like an open connection, it keeps the program running.
  const hang = (url, init) => new Promise((resolve, reject) => {
    const open = setInterval(() => {}, 1000);
    init.signal.addEventListener('abort', () => { clearInterval(open); reject(init.signal.reason); });
  });
  const slow = client([hang], { timeoutMs: 20, attempts: 2 });
  await assert.rejects(slow.http.json(URL_), (err) => err.kind === 'timeout');
  assert.equal(slow.calls.length, 2);
  const stop = new AbortController();
  const stopped = client([hang], { signal: stop.signal });
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(stopped.http.json(URL_), (err) => err.kind === 'cancelled');
  assert.equal(stopped.calls.length, 1);
});

test('no connection is told apart from a refusal', async () => {
  const { http } = client([Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })]);
  await assert.rejects(http.json(URL_), (err) => err.kind === 'network' && /ENOTFOUND/.test(err.message) && !isRefusal(err));
});

test('secrets never show up in an error, however they are written', async () => {
  const secret = 'sk-very-secret-value';
  const { http } = client([answer(401, JSON.stringify({ error: { message: `bad key ${secret} / ${Buffer.from(secret).toString('base64')}` } }))]);
  await assert.rejects(http.json(URL_), (err) => !JSON.stringify([err.message, err.detail]).includes(secret) && !err.message.includes(Buffer.from(secret).toString('base64')) && err.message.includes('[hidden]'));
  assert.equal(redactor(['ab c+d/é='])('x ab c+d/é= y ab%20c%2Bd%2F%C3%A9%3D'), 'x [hidden] y [hidden]');
  assert.equal(redactor(['abc'])('abcdef'), 'abcdef', 'too short to hide without hiding words');
});

/** How much of a secret can be read in a text: the longest piece of it that is there. */
function shown(text, secret) {
  let most = 0;
  for (let from = 0; from < secret.length; from++) while (from + most < secret.length && text.includes(secret.slice(from, from + most + 1))) most++;
  return most;
}

test('a long message is shortened after the key in it is hidden, wherever the key is', async () => {
  const secret = 'sk-proj-Zq8Lr2Vt6Yw1Nc4Bx9Hd3Kf7Jm5Gp0SaQe_RuTn';
  assert.deepEqual([shown(`x${secret.slice(3, 20)}`, secret), shown('nothing', secret)], [17, 1]);
  const said = async (message, secrets = [secret]) => {
    const err = await client([answer(400, JSON.stringify({ error: { message } }))], { secrets }).http.json(URL_).catch((e) => e);
    assert.equal(err.kind, 'rejected');
    assert.ok(err.detail.length <= 300 && err.message.length < 330);
    return `${err.message} ${err.detail}`;
  };
  for (let before = 0; before < 330; before++) assert.ok(shown(await said(`${'words '.repeat(60).slice(0, before)}${secret} and more after it`), secret) < 6, `the key starts after ${before} characters`);
  // Whoever sent the message may have cut the key as well. The start that all keys share may be said.
  for (let kept = 0; kept <= secret.length; kept++) assert.ok(shown(await said(`Incorrect key: ${secret.slice(0, kept)}`), secret) < 16, `${kept} characters of the key`);
  assert.match(await said('A key of a project starts with sk-proj-'), /starts with sk-proj-/);
  // Gaps are closed when a message becomes one line, and a pasted value may have gaps.
  for (const gap of ['\t', '  ', '\r\n', ' \u00a0']) assert.equal((await said(`Incorrect key: CostWire${gap}${secret}`, [`CostWire${gap}${secret}`])).includes(secret.slice(0, 16)), false, JSON.stringify(gap));
  assert.match(await said(`Incorrect key: CostWire ${secret}`, [`CostWire\t${secret}`]), /Incorrect key: \[hidden\]/);
});

test('a key file is hidden as a whole, and the account it names can still be named', () => {
  const file = JSON.stringify({ type: 'service_account', client_email: 'costs@harbor-billing.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----\n' });
  const hide = messageRedactor([file, JSON.parse(file).private_key]);
  assert.equal(hide('Give costs@harbor-billing.iam.gserviceaccount.com this role'), 'Give costs@harbor-billing.iam.gserviceaccount.com this role');
  assert.equal(hide(`Cannot read ${file}`), 'Cannot read [hidden]');
  assert.equal(hide('Cannot read "MIIEvQIBADANBgkqhkiG9w0BAQE'), 'Cannot read "[hidden]');
  assert.equal(hide(JSON.stringify(file)).includes('MIIEvQIBADANBgkq'), false, 'a file in a text of its own');
});

test('a token made from a key is hidden too, once the adapter says so', async () => {
  const { http } = client([answer(401, JSON.stringify({ error: { message: 'Token tok-made-from-a-key is not valid' } }))]);
  await assert.rejects(http.json(URL_), /tok-made-from-a-key/);
  http.hide('tok-made-from-a-key');
  await assert.rejects(http.json(URL_), (err) => /Token \[hidden\] is not valid/.test(err.message) && !err.detail.includes('tok-made'));
});

test('the reason is found in every usual place of an answer', async () => {
  const said = (text) => client([answer(400, text)]).http.json(URL_).catch((err) => err.detail);
  for (const body of [{ error: { message: 'Why' } }, { message: 'Why' }, { error: 'Why' }, { detail: 'Why' }, { errors: [{ message: 'Why' }] }, { Message: 'Why' }, { base_resp: { status_msg: 'Why' } }]) assert.equal(await said(JSON.stringify(body)), 'Why', JSON.stringify(body));
  assert.equal(await said('<ErrorResponse><Error><Code>X</Code><Message>Why</Message></Error></ErrorResponse>'), 'Why');
  assert.equal(await said('<html><body>nginx</body></html>'), null);
});

test('an answer that is not JSON, or far too large, is an error', async () => {
  await assert.rejects(client([answer(200, '<html>')]).http.json(URL_), /not JSON/);
  await assert.rejects(client([answer(200, '{}', { 'content-length': String(17 * 1024 * 1024) })]).http.json(URL_), (err) => /too large/.test(err.message) && err.tooLarge);
  // One that does not say how long it is is stopped on the way.
  const endless = () => new Response(new ReadableStream({ pull: (stream) => stream.enqueue(new Uint8Array(4 * 1024 * 1024).fill(32)) }), { status: 200 });
  for (const read of ['json', 'text']) await assert.rejects(client([endless]).http[read](URL_), /too large/);
  assert.equal(await client([answer(200, '')]).http.json(URL_), null);
});

test('a published rate limit spaces the requests out', async () => {
  let now = 0;
  const waits = [];
  const http = createHttp({ hosts: ['api.example.com'], transport: async () => answer(200)(), perSecond: 4, clock: () => now, wait: async (ms) => { waits.push(ms); now += ms; } });
  for (let i = 0; i < 4; i++) await http.json(URL_);
  assert.deepEqual(waits, [250, 250, 250]);
  assert.equal(http.requests, 4);
});

test('query parameters: lists repeat, blanks are left out', () => {
  assert.equal(withQuery('https://api.example.com/a?x=1', { y: ['b c', 'd'], z: null, w: undefined, v: 0 }).href, 'https://api.example.com/a?x=1&y=b+c&y=d&v=0');
});

test('optional reads: a refusal gives nothing, trouble still counts', async () => {
  const fail = (kind) => async () => { throw new ProviderError('no', { kind }); };
  assert.equal(await optional(fail('permission')), null);
  await assert.rejects(optional(fail('unavailable')));
  await assert.rejects(optional(async () => { throw new TypeError('bug'); }), TypeError);
});

test('parallel reads keep their order and stop at the first failure', async () => {
  let running = 0;
  let most = 0;
  const out = await mapLimit([5, 1, 3, 2], 2, async (n) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, n));
    running--;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 30, 20]);
  assert.equal(most, 2);
  const seen = [];
  await assert.rejects(mapLimit([1, 2, 3, 4, 5], 1, async (n) => { seen.push(n); if (n === 2) throw new Error('stop'); }));
  assert.deepEqual(seen, [1, 2]);
});
