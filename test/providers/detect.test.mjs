import test from 'node:test';
import assert from 'node:assert/strict';
import { detectProvider, PROVIDERS, recognize } from '../../src/providers/index.mjs';
import { waysIn } from '../../src/providers/contract.mjs';

const hex = (n) => '0123456789abcdef'.repeat(8).slice(0, n);
const word = (n) => 'aB3dE5fG7hJ9kL1m'.repeat(8).slice(0, n);

// Made-up keys in the shape each service gives out.
const KEYS = {
  openai: [`sk-admin-${word(40)}`, `sk-proj-${word(40)}`, `sk-svcacct-${word(40)}`],
  anthropic: [`sk-ant-admin01-${word(40)}`, `sk-ant-api03-${word(40)}`],
  deepseek: [`sk-${hex(32)}`],
  openrouter: [`sk-or-v1-${hex(64)}`],
  minimax: [`sk-api-${word(40)}`, `sk-cp-${word(40)}`],
  together: [`tgp_v1_${word(40)}`],
  replicate: [`r8_${word(37)}`],
  fal: [`01234567-89ab-cdef-0123-456789abcdef:${hex(32)}`],
  aws: ['AKIAIOSFODNN7EXAMPLE'],
  cloudflare: [`cfut_${word(48)}`, `cfat_${word(48)}`],
  digitalocean: [`dop_v1_${hex(64)}`],
  vercel: [`vcp_${word(48)}`],
  supabase: [`sbp_${hex(40)}`],
  mongodb: [`mdb_sa_id_${hex(24)}`, `mdb_sa_sk_${word(40)}`],
  twilio: [`AC${hex(32)}`, `SK${hex(32)}`],
  resend: [`re_${word(8)}_${word(24)}`],
  stripe: [`rk_live_${word(40)}`, `rk_test_${word(40)}`],
  github: [`github_pat_${word(60)}`, `ghp_${word(36)}`],
};

test('a pasted key is recognized by its shape, also with space around it', () => {
  for (const [id, keys] of Object.entries(KEYS)) {
    for (const key of keys) {
      assert.equal(detectProvider(key), id, key);
      assert.equal(detectProvider(`\n  ${key}\t\n`), id, `${id}, with space around it`);
    }
  }
});

test('what fits no service, or could fit several, is not guessed', () => {
  for (const text of ['', null, undefined, 'hello world', hex(64), hex(32), word(40), `sk-${word(48)}`, `sk_${hex(48)}`, 'sk-', 'https://example.com/?key=1']) {
    assert.equal(detectProvider(text), null, String(text));
  }
});

test('a long key that happens to contain "AC" is not taken for Twilio', () => {
  for (const key of [`dop_v1_ac${hex(62)}`, `r8_AC${word(35)}`]) assert.notEqual(detectProvider(key), 'twilio');
  assert.equal(detectProvider(`ac${hex(62)}`), null);
});

test('a key that is recognized but cannot read costs says so', () => {
  const problem = (id, values) => waysIn(PROVIDERS.get(id))[0].problem(values);
  assert.match(problem('openai', { key: KEYS.openai[1] }), /admin/i);
  assert.match(problem('anthropic', { key: KEYS.anthropic[1] }), /./);
});

/** What was found, with the values cut out of the text the way the page does it. */
const read = (text) => {
  const { found, unknown } = recognize(text);
  return { unknown, found: found.map(({ parts, ...f }) => ({ ...f, values: Object.fromEntries(parts.map((p) => [p.field ?? `option ${p.option}`, text.slice(p.from, p.to)])) })) };
};

test('one pasted key goes to its field, whatever stands around it', () => {
  for (const text of [KEYS.openai[0], `  ${KEYS.openai[0]}\n`, `"${KEYS.openai[0]}",`]) {
    const { found, unknown } = read(text);
    assert.deepEqual(found, [{ provider: 'openai', name: 'OpenAI', type: 'Admin key', ref: '', older: false, missing: [], problem: null, values: { key: KEYS.openai[0] } }], text);
    assert.equal(unknown, 0);
  }
});

test('the other kind of Claude key goes to the other way in', () => {
  const analytics = `sk-ant-api01-${word(40)}`;
  assert.deepEqual(read(analytics).found.map((f) => [f.type, f.values, f.problem]), [['Analytics API key (Claude Enterprise)', { analyticsKey: analytics }, null]]);
  assert.match(read(KEYS.anthropic[1]).found[0].problem, /./, 'a key for running models says why it will not do');
});

test('a login of several parts is put together, also when one of them has no shape', () => {
  const [sid, key] = KEYS.twilio;
  const secret = word(32);
  assert.deepEqual(read(`${sid} ${key} ${secret}`).found[0].values, { accountSid: sid, keySid: key, keySecret: secret });
  const token = hex(32).split('').reverse().join('');
  const auth = read(`${sid}\n${token}`).found[0];
  assert.deepEqual([auth.type, auth.values, auth.missing], ['Auth Token', { accountSid: sid, authToken: token }, []]);
  const aws = read(`Access key ID: ${KEYS.aws[0]}\nSecret access key: ${word(40)}`);
  assert.deepEqual(aws.found[0].values, { accessKeyId: KEYS.aws[0], secretAccessKey: word(40) });
  assert.deepEqual(read(KEYS.mongodb[0]).found[0].missing, ['clientSecret']);
});

test('the lines of a .env file are read by name', () => {
  const env = [
    '# keys', `OPENAI_ADMIN_KEY=${KEYS.openai[0]}`, `export OPENAI_ADMIN_KEY__WORK="${KEYS.openai[0]}x"`, `DEEPSEEK_API_KEY='${word(20)}'`, `GITHUB_BILLING_TOKEN = ${KEYS.github[0]}`, 'GITHUB_BILLING_ORG=harbor-tools',
    'PORT=4321', 'EMPTY=', `SOME_OTHER_SECRET=${word(33)}`,
  ].join('\r\n');
  const { found, unknown } = read(env);
  assert.deepEqual(found.map((f) => [f.provider, f.ref, f.values]), [
    ['openai', '', { key: KEYS.openai[0] }], ['openai', 'WORK', { key: `${KEYS.openai[0]}x` }], ['deepseek', '', { key: word(20) }],
    ['github', '', { token: KEYS.github[0], 'option org': 'harbor-tools' }],
  ]);
  assert.equal(unknown, 1, 'only what looks like a key is counted');
});

test('values are read as they are written, and a line made to be hard takes no longer', () => {
  const value = (line) => read(line).found[0]?.values.key;
  const key = word(20);
  for (const line of [`DEEPSEEK_API_KEY="${key}";`, `$env:DEEPSEEK_API_KEY = '${key}' ;  `, `set DEEPSEEK_API_KEY=${key}`, `deepseek_api_key=${key}`]) assert.equal(value(line), key, line);
  const start = Date.now();
  for (const line of [`DEEPSEEK_API_KEY=x${' '.repeat(200_000)}y`, `DEEPSEEK_API_KEY="${'"'.repeat(200_000)}'`, `${' '.repeat(200_000)}=`, `A=${';'.repeat(200_000)}x`]) read(line);
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});

test('a variable CostWire 0.1.0 read is marked, and gives way to the better one', () => {
  const [older] = [...PROVIDERS.values()].flatMap((p) => p.credential.fields.filter((f) => f.older).map((f) => ({ id: p.id, f })));
  const first = read(`${older.f.older}=${word(24)}`).found;
  assert.deepEqual(first.map((f) => [f.provider, f.older]), [[older.id, true]]);
  const both = read(`${older.f.env}=${word(24)}b\n${older.f.older}=${word(24)}a`).found;
  assert.deepEqual(both.map((f) => [f.older, f.values[older.f.name]]), [[false, `${word(24)}b`]]);
});

test('a key file of Google is one key', () => {
  const file = JSON.stringify({ type: 'service_account', project_id: 'demo', private_key: '-----BEGIN PRIVATE KEY-----\nMII\n-----END PRIVATE KEY-----\n', client_email: 'a@demo.iam.gserviceaccount.com' }, null, 2);
  const { found } = read(`\n${file}\n`);
  assert.deepEqual(found.map((f) => [f.provider, f.values.key]), [['google', file]]);
});

test('nothing that was pasted comes back in the answer', () => {
  const text = `OPENAI_ADMIN_KEY=${KEYS.openai[0]}\n${KEYS.stripe[0]}\n${word(40)}`;
  const answer = JSON.stringify(recognize(text));
  for (const secret of [KEYS.openai[0], KEYS.stripe[0], word(40)]) assert.ok(!answer.includes(secret.slice(3)), answer);
  assert.deepEqual(recognize(''), { found: [], unknown: 0 });
  assert.deepEqual(recognize('hello there'), { found: [], unknown: 0 });
});
