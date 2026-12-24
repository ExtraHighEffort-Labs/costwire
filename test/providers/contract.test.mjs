// What every provider has to get right, whoever wrote it. A new adapter is covered as soon as it
// is listed in src/providers/index.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { PROVIDERS, RETIRED } from '../../src/providers/index.mjs';
import { defineProvider, readResult, wayFor, waysIn } from '../../src/providers/contract.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { context } from '../helpers/provider.mjs';

const here = new URL('../../', import.meta.url);
const ALL = [...PROVIDERS.values()];
const SECRET = 'not-a-real-credential';

// Google signs its requests, so its key has to be a real one. This one belongs to nobody.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const SETUP = {
  google: { credentials: { key: JSON.stringify({ type: 'service_account', project_id: 'harbor-billing', private_key_id: 'kid_1', private_key: privateKey, client_email: 'costs@harbor-billing.iam.gserviceaccount.com' }) }, options: { table: 'harbor-billing.costs.gcp_billing_export_v1_010101_F0FFF0_61C528' } },
};
const answering = (make) => async (input, init = {}) => make(new URL(input), init);
const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** Every way to connect a provider, with made-up values in its fields. */
const setups = (p) => waysIn(p).map((way) => ({ way: way.type, credentials: Object.fromEntries(way.fields.map((f) => [f.name, `${f.name}-${SECRET}`])), options: Object.fromEntries(p.options.filter((o) => o.required).map((o) => [o.name, o.choices?.[0].value ?? 'acme'])), ...SETUP[p.id] }));
const attempt = async (p, setup, send, what) => {
  const ctx = context(p, answering(send), { ...setup, attempts: 2 });
  try {
    return { ctx, value: await p[what](ctx) };
  } catch (err) {
    return { ctx, err };
  }
};

test('every adapter is listed, under the name of its file', () => {
  const files = readdirSync(new URL('src/providers/', here)).filter((f) => !['contract.mjs', 'index.mjs'].includes(f)).map((f) => f.replace('.mjs', '')).filter((id) => !RETIRED.has(id));
  assert.deepEqual([...PROVIDERS.keys()].filter((id) => !['orbit', 'wallet'].includes(id)).sort(), files.sort());
});

test('a table that is asked with the words of a provider knows only its own', () => {
  // Without this, ITEMS['constructor'] is a function of JavaScript and not "unknown".
  for (const file of readdirSync(new URL('src/providers/', here))) {
    const code = readFileSync(new URL(`src/providers/${file}`, here), 'utf8');
    for (const [, name] of code.matchAll(/^const ([A-Z][A-Z_]+) = \{/gm)) {
      if (new RegExp(`\\b${name}\\[[a-z]`).test(code)) assert.ok(new RegExp(`^const ${name} = \\{\\s+__proto__: null,`, 'm').test(code), `${file}: ${name}`);
    }
  }
});

test('every provider has a guide that names its variables, and official pages behind it', () => {
  for (const p of ALL) {
    const guide = new URL(`docs/providers/${p.id}.md`, here);
    assert.ok(existsSync(guide), `docs/providers/${p.id}.md is missing`);
    const text = readFileSync(guide, 'utf8');
    for (const { env } of [...waysIn(p).flatMap((w) => w.fields), ...p.options.filter((o) => o.env)]) assert.ok(text.includes(env), `${p.id}: the guide does not mention ${env}`);
    for (const url of [...p.docs, ...waysIn(p).flatMap((w) => [w.create, w.revoke])]) assert.match(url, /^https:\/\//, p.id);
  }
});

test('no two providers read the same variable, and only those tried with a live account say so', () => {
  const seen = new Map();
  for (const p of ALL) {
    for (const env of new Set([...waysIn(p).flatMap((w) => w.fields.map((f) => f.env)), ...p.options.map((o) => o.env).filter(Boolean)])) {
      assert.ok(!seen.has(env), `${env} is used by ${seen.get(env)} and ${p.id}`);
      seen.set(env, p.id);
    }
  }
  // Read on December 23, 2026 with real accounts. Whoever adds one has done the same.
  assert.deepEqual(ALL.filter((p) => p.verified !== 'fixtures').map((p) => `${p.id} ${p.verified}`).toSorted(), ['anthropic', 'deepseek', 'elevenlabs', 'openai', 'openrouter', 'resend', 'twilio'].map((id) => `${id} live`));
});

test('a pasted key is recognized as one provider at most', () => {
  for (const p of ALL) {
    for (const other of ALL) {
      const sample = p.credential.fields[0].placeholder?.replace(/[….]+$/, '');
      if (other === p || !sample || !/^[\w-]+$/.test(sample)) continue;
      const key = `${sample}${'a1B2c3D4'.repeat(6)}`;
      if (p.credential.looksLike?.(key)) assert.ok(!other.credential.looksLike?.(key), `a ${p.id} key also looks like one for ${other.id}`);
    }
  }
});

for (const p of ALL) {
  test(`${p.id}: a refused key, a broken server and nonsense are errors, never "no spend"`, async () => {
    for (const setup of setups(p)) {
      for (const what of ['check', 'sync']) {
        const say = `${p.id}, ${setup.way}, ${what}`;
        const secrets = Object.values(setup.credentials);
        const echo = { error: { message: `Incorrect API key provided: ${secrets.join(' ')}` }, message: `bad key ${secrets[0]}` };

        const refused = await attempt(p, setup, json(401, echo), what);
        assert.ok(refused.err, `${say}: went on after 401`);
        assert.ok(['auth', 'permission', 'rejected'].includes(refused.err.kind), `${say}: 401 became "${refused.err.kind}": ${refused.err.message}`);
        const shown = [refused.err.message, refused.err.detail, p.explain?.(refused.err)].join('\n');
        for (const s of secrets) assert.ok(!shown.includes(s), `${say}: the message repeats the key`);

        const down = await attempt(p, setup, json(503, {}), what);
        assert.equal(down.err?.kind, 'unavailable', `${say}: 503 became ${down.err?.kind ?? 'an answer'}`);

        const page = await attempt(p, setup, () => new Response('<!doctype html><title>Sign in</title>', { status: 200, headers: { 'content-type': 'text/html' } }), what);
        assert.equal(page.err?.kind, 'bad_response', `${say}: a web page became ${page.err?.kind ?? 'an answer'}`);
      }
      // An answer without anything known in it must not turn into days that cost nothing.
      for (const body of [{}, [], null, { data: null }, { ok: true }]) {
        const odd = await attempt(p, setup, json(200, body), 'sync');
        if (odd.err) {
          assert.equal(odd.err.name, 'ProviderError', `${p.id}: ${JSON.stringify(body)} crashed with ${odd.err.stack}`);
          continue;
        }
        const r = readResult(odd.value, { range: odd.ctx.range, billing: p.billing });
        const empty = r.covered.filter((c) => c.state === 'complete');
        assert.ok(!empty.length, `${p.id}, ${setup.way}: ${JSON.stringify(body)} was read as "no spend" from ${empty[0]?.from} to ${empty[0]?.to}`);
        assert.ok(!r.readings.length, `${p.id}: ${JSON.stringify(body)} was read as a balance`);
      }
    }
  });

  test(`${p.id}: its key only goes to its own hosts`, async () => {
    for (const setup of setups(p)) {
      const hosts = new Set();
      await attempt(p, setup, (url) => {
        hosts.add(url.host);
        return new Response('{}', { status: 200 });
      }, 'sync');
      for (const host of hosts) assert.ok(p.hosts.includes(host), `${p.id} sent a request to ${host}`);
      const away = await attempt(p, setup, () => new Response('', { status: 302, headers: { location: 'https://elsewhere.example/steal' } }), 'sync');
      assert.ok(['blocked', 'bad_response'].includes(away.err?.kind), `${p.id}: followed a redirect to another host`);
    }
  });
}

// ---- The contract itself ---------------------------------------------------------------------

const base = ALL.find((p) => p.id === 'openai');
const define = (change) => () => defineProvider({ ...base, id: 'sample', credential: { ...base.credential }, ...change });

test('a description with something missing fails when it is loaded', () => {
  assert.equal(define({})().id, 'sample');
  for (const [change, why] of [
    [{ id: 'Sample' }, /id must be/], [{ category: 'misc' }, /category/], [{ billing: 'monthly' }, /billing/], [{ hosts: ['https://api.example.com'] }, /hosts/],
    [{ credential: { ...base.credential, fields: [{ name: 'key', label: 'Key' }] } }, /fields need name, label and env/], [{ credential: { ...base.credential, warning: '' } }, /create, limit and revoke/],
    [{ credential: { ...base.credential, power: 'some' } }, /power/], [{ can: {} }, /can.spend/], [{ checkedOn: 'today' }, /checkedOn/], [{ sync: null }, /check and sync/],
  ]) assert.throws(define(change), why);
});

test('two ways to connect: values decide which one they belong to', () => {
  const p = define({ credential: { ...base.credential, fields: [{ name: 'key', label: 'Key', env: 'A_KEY' }], alternative: { type: 'Login', fields: [{ name: 'user', label: 'User', env: 'A_USER' }, { name: 'pass', label: 'Password', env: 'A_PASS' }], power: 'full', warning: 'It can do everything.' } } })();
  assert.deepEqual(waysIn(p).map((w) => w.type), [base.credential.type, 'Login']);
  assert.equal(wayFor(p, { user: 'u', pass: 'p' }).type, 'Login');
  assert.equal(wayFor(p, { key: 'k' }).type, base.credential.type);
  assert.equal(waysIn(p)[1].create, base.credential.create, 'what the second way leaves out comes from the first');
});

const RANGE = { range: { from: '2026-12-01', to: '2026-12-22' } };
const read = (result, more) => readResult({ covered: [{ from: '2026-12-01', to: '2026-12-22' }], ...result }, { ...RANGE, ...more });
const line = (more) => ({ day: '2026-12-02', source: { kind: 'project', id: 7 }, item: 'gpt', unit: 'usd', amount: '1.5', ...more });

test('lines of the same thing on the same day become one, and nothing is lost', () => {
  const r = read({ entries: [line(), line({ amount: 2 }), line({ amount: '0.000000001' }), line({ item: 'embed' }), line({ kind: 'refund', amount: '-1' }), line({ amount: 0 })] });
  assert.deepEqual(r.entries.map((e) => [e.item, e.kind, e.unit, e.amount]), [['gpt', 'usage', 'USD', 3_500_000_001n], ['embed', 'usage', 'USD', 1_500_000_000n], ['gpt', 'refund', 'USD', -1_000_000_000n]]);
  assert.deepEqual(r.sources, [{ kind: 'project', ref: '7', name: '7', environment: null }], 'a source nobody described still gets a name');
});

test('what cannot be read is listed, not dropped and not zero', () => {
  const r = read({
    entries: [line({ amount: undefined }), line({ amount: 'n/a' }), line({ amount: NaN }), line({ day: '12/02/2026' }), line({ unit: '$$' })], sources: [{ kind: 'project', name: 'No id' }],
    readings: [{ unit: 'USD', amount: null }, { unit: '??', amount: 1 }], events: [{ id: 'e1', at: 'soon', kind: 'top_up', amount: 1, unit: 'USD' }], revenue: [{ day: '2026-12-02', source: null, type: 'income', amount: 'x', unit: 'USD' }],
  });
  assert.equal(r.entries.length + r.readings.length + r.events.length + r.revenue.length, 0);
  assert.deepEqual(r.rejected.map((x) => x.what), ['source', 'entry', 'entry', 'entry', 'entry', 'entry', 'balance', 'balance', 'top-up', 'revenue']);
});

test('a day that adds up to more than a record can hold is listed, and the others are kept', () => {
  const huge = { day: '2026-12-02', source: null, item: 'Payouts', unit: 'IDR', amount: '6000000000' };
  const back = { ...huge, day: '2026-12-03', amount: '-6000000000' };
  const range = { from: '2026-12-01', to: '2026-12-03' };
  const fine = { ...huge, day: '2026-12-01' };
  const result = readResult({ covered: [range], entries: [huge, huge, back, back, fine], revenue: [{ ...huge, type: 'income' }, { ...huge, type: 'income' }, { ...fine, type: 'income' }] }, { range });
  assert.deepEqual(result.entries.map((e) => [e.day, e.amount]), [['2026-12-01', 6_000_000_000_000_000_000n]]);
  assert.deepEqual(result.revenue.map((r) => r.day), ['2026-12-01']);
  assert.deepEqual(result.rejected.map((r) => [r.what, r.why, r.day]), [['entry', 'amount is too large', '2026-12-02'], ['entry', 'amount is too large', '2026-12-03'], ['revenue', 'amount is too large', '2026-12-02']]);
});

test('an allowance without a limit is none, and one that cannot be a number is listed', () => {
  const quota = (more) => ({ id: 'month', label: 'Emails', used: 10, limit: 3000, unit: 'emails', period: 'month', resetsAt: '2027-01-01', ...more });
  const r = read({ quotas: [quota(), quota({ limit: 0 }), quota({ limit: null }), quota({ limit: 1e40 }), quota({ used: 1e40, label: 'Texts' }), quota({ limit: 5e12 })] });
  assert.deepEqual(r.quotas.map((q) => q.limit), [3000, 5e12]);
  assert.deepEqual(r.rejected.map((x) => x.what), ['allowance', 'allowance']);
  const resets = (resetsAt) => read({ quotas: [quota({ resetsAt })] }).quotas[0].resetsAt;
  assert.deepEqual(['2027-01-01T00:00:00+01:00', '0001-01-01T00:00:00Z', '9999-12-31T23:59:59Z', '<b>soon</b>', undefined].map(resets), ['2026-12-31T23:00:00.000Z', null, null, null, null]);
});

test('a top-up at a moment that says "never" is listed instead of counted from', () => {
  const r = read({ events: ['0001-01-01T00:00:00Z', '9999-12-31T23:59:59Z'].map((at, i) => ({ id: `e${i}`, at, kind: 'top_up', amount: 1, unit: 'USD' })) });
  assert.deepEqual([r.events, r.rejected.map((x) => x.what)], [[], ['top-up', 'top-up']]);
});

test('mistakes of an adapter are errors for its author', () => {
  assert.throws(() => read({ entries: [line({ kind: 'misc' })] }), /unknown kind/);
  assert.throws(() => read({ entries: [line({ day: '2026-11-30' })] }), /outside the days it says it covers/);
  assert.throws(() => read({ covered: [{ from: '2026-12-05', to: '2026-12-01' }] }), /invalid range/);
});

test('what happens when a balance is used up follows from how the provider bills', () => {
  const after = (billing, reading) => read({ readings: [{ unit: 'USD', amount: 5, ...reading }] }, { billing }).readings[0].after;
  assert.deepEqual([after('prepaid'), after('postpaid'), after('postpaid', { after: 'stops' }), after('quota')], ['stops', 'billed', 'stops', 'stops']);
});

test('how much was used stands next to an amount, or nobody said it', () => {
  const day = '2026-12-01';
  const read = (...entries) => readResult({ entries: entries.map((e) => ({ day, source: null, item: 'model', unit: 'USD', amount: '1', ...e })), covered: [{ from: day, to: day }] }, { range: { from: day, to: day } });
  const used = (...entries) => read(...entries).entries.map((e) => [toDecimal(e.amount), e.quantity === null ? null : toDecimal(e.quantity), e.measure]);
  assert.deepEqual(used({ quantity: '1500.5', measure: ' tokens ' }), [['1', '1500.5', 'tokens']]);
  assert.deepEqual(used({ quantity: 3, measure: 'hours' }, { quantity: '4', measure: 'hours' }), [['2', '7', 'hours']]);
  // Of the two together nobody knows it, whichever comes first.
  assert.deepEqual(used({ quantity: 3, measure: 'hours' }, {}), [['2', null, null]]);
  assert.deepEqual(used({}, { quantity: 3, measure: 'hours' }), [['2', null, null]]);
  assert.deepEqual(used({ quantity: 3, measure: 'hours' }, { quantity: 3, measure: 'days' }, { quantity: 3, measure: 'hours' }), [['3', null, null]]);
  // What was free counts toward the rest of its line, in any order, and is no line by itself.
  assert.deepEqual(used({ amount: '0', quantity: 10, measure: 'hours' }, { quantity: 5, measure: 'hours' }), [['1', '15', 'hours']]);
  assert.deepEqual(used({ quantity: 5, measure: 'hours' }, { amount: '0', quantity: 10, measure: 'hours' }), [['1', '15', 'hours']]);
  assert.deepEqual(used({ quantity: 5, measure: 'hours' }, { amount: '0' }), [['1', '5', 'hours']]);
  assert.deepEqual(used({ amount: '0', quantity: 10, measure: 'hours' }), []);
  // One that makes no sense is unknown. The amount counts all the same, and its day is known in full.
  for (const quantity of ['many', '', null, undefined, -3, 0, NaN, '99999999999999999999']) {
    const r = read({ quantity, measure: 'tokens' });
    assert.deepEqual([r.entries[0].quantity, r.entries[0].measure, r.rejected], [null, null, []], String(quantity));
  }
  for (const measure of [undefined, '', 5]) assert.equal(read({ quantity: 5, measure }).entries[0].quantity, null);
});
