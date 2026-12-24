import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../../src/app/accounts.mjs';
import github from '../../src/providers/github.mjs';
import { joined } from '../../src/sync/parts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { spent, testApp } from '../helpers/app.mjs';
import { checkWith, reply, syncWith, transport } from '../helpers/provider.mjs';

const API = 'GET https://api.github.com';
const ORG = [`${API}/orgs/harbor`, { login: 'harbor', id: 9001, name: 'Harbor Tools', type: 'Organization' }];
const ORG_USAGE = `${API}/organizations/harbor/settings/billing/usage`;
const USER = [`${API}/user`, { login: 'papercrane', id: 5150, type: 'User' }];
const USER_USAGE = `${API}/users/papercrane/settings/billing/usage`;
const forOrg = { options: { org: 'harbor' } };

const linux = (date, repositoryName, grossAmount, discountAmount, more = {}) => ({
  date, product: 'Actions', sku: 'Actions Linux', quantity: 100, unitType: 'minutes', pricePerUnit: 0.006,
  grossAmount, discountAmount, netAmount: 0, organizationName: 'harbor', repositoryName, ...more,
});
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.kind, e.amount]);

test('gives the cost and the discount per day, repository and product', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, {
    usageItems: [
      linux('2026-12-05', 'harbor/web', 0.6, 0.45),
      linux('2026-12-06', 'harbor/api', 1.234567891, 0),
      { ...linux('2026-12-06', 'harbor/api', 0.0336, 0.0336), product: 'Packages', sku: 'Packages storage', unitType: 'GigabyteHours' },
    ],
  }]], forOrg);
  assert.deepEqual(lines(r), [
    ['2026-12-05', 'web', 'Actions Linux', 'usage', '0.6'],
    ['2026-12-05', 'web', 'Actions Linux', 'discount', '-0.45'],
    ['2026-12-06', 'api', 'Actions Linux', 'usage', '1.234567891'],
    ['2026-12-06', 'api', 'Packages storage', 'usage', '0.0336'],
    ['2026-12-06', 'api', 'Packages storage', 'discount', '-0.0336'],
  ]);
  assert.deepEqual(new Set(r.entries.map((e) => `${e.unit} ${e.class}`)), new Set(['USD reported']));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['repository', 'web', 'web'], ['repository', 'api', 'api']]);
  assert.deepEqual(r.identity, { id: '9001', label: 'harbor' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual(r.gaps, []);
});

const used = (r) => r.entries.map((e) => [e.item, e.kind, e.amount, e.quantity, e.measure]);

test('says how much was used, for usage only', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, {
    usageItems: [
      linux('2026-12-05', 'harbor/web', 0.6, 0.45),
      { ...linux('2026-12-05', 'harbor/web', 0.0084, 0), sku: 'Actions storage', quantity: 25, unitType: 'GigabyteHours', pricePerUnit: 0.000336 },
      { ...linux('2026-12-05', undefined, 19, 0), product: 'Copilot', sku: 'copilot_for_business', quantity: 1, unitType: 'user-months' },
    ],
  }]], forOrg);
  assert.deepEqual(used(r), [
    ['Actions Linux', 'usage', '0.6', '100', 'minutes'],
    ['Actions Linux', 'discount', '-0.45', null, null],
    ['Actions storage', 'usage', '0.0084', '25', 'GigabyteHours'],
    ['copilot_for_business', 'fee', '19', null, null],
  ]);
});

test('two charges on one line add up what they used, unless one of them does not say it', async () => {
  const both = async (...more) => used(await syncWith(github, [ORG, [ORG_USAGE, {
    usageItems: more.map((m, i) => ({ ...linux('2026-12-05', ['harbor/web', 'web'][i], [0.6, 0.3][i], 0), ...m })),
  }]], forOrg));
  assert.deepEqual(await both({ quantity: 100 }, { quantity: 50 }), [['Actions Linux', 'usage', '0.9', '150', 'minutes']]);
  assert.deepEqual(await both({ quantity: 100 }, { quantity: undefined }), [['Actions Linux', 'usage', '0.9', null, null]]);
  assert.deepEqual(await both({ quantity: 100 }, { quantity: 50, unitType: 'hours' }), [['Actions Linux', 'usage', '0.9', null, null]]);
});

test('a quantity that was rounded does not fit its amount, and is not given', async () => {
  const storage = (day, quantity, grossAmount) => ({ ...linux(day, 'harbor/web', grossAmount, 0), sku: 'Actions storage', quantity, unitType: 'GigabyteHours', pricePerUnit: 0.000336 });
  // 1.4 and 1.6 GB-hours, written as 1 and 2: the price would seem to have halved.
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [storage('2026-12-05', 1, 0.0004704), storage('2026-12-06', 2, 0.0005376), storage('2026-12-07', 1000, 0.336), storage('2026-12-07', 1, 0.0004704)] }]], forOrg);
  assert.deepEqual(used(r).map((e) => e.slice(2)), [['0.0004704', null, null], ['0.0005376', null, null], ['0.3364704', null, null]], 'one that does not fit speaks for its whole line');
});

test('a quantity that cannot be read is unknown, and the amount still counts', async () => {
  for (const wrong of [{ quantity: undefined }, { quantity: null }, { quantity: 'many' }, { quantity: -5 }, { unitType: undefined }]) {
    const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [linux('2026-12-05', 'harbor/web', 0.6, 0, wrong)] }]], forOrg);
    assert.deepEqual([used(r), r.rejected], [[['Actions Linux', 'usage', '0.6', null, null]], []], JSON.stringify(wrong));
  }
  // A line that only names the product can be about several things with different prices.
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [linux('2026-12-05', 'harbor/web', 0.6, 0, { sku: undefined })] }]], forOrg);
  assert.deepEqual(used(r), [['Actions', 'usage', '0.6', null, null]]);
});

test('asks with the documented headers and parameters', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [] }]], forOrg);
  assert.deepEqual(r.calls.map((c) => c.url.href), [
    'https://api.github.com/orgs/harbor',
    'https://api.github.com/organizations/harbor/settings/billing/usage?year=2026&month=12',
  ]);
  for (const { headers } of r.calls) {
    assert.equal(headers.authorization, 'Bearer test-token-not-a-real-credential');
    assert.equal(headers.accept, 'application/vnd.github+json');
    assert.equal(headers['x-github-api-version'], '2026-03-10');
  }
});

test('without an organization it reads the personal account', async () => {
  const r = await syncWith(github, [USER, [USER_USAGE, { usageItems: [linux('2026-12-01', 'papercrane/site', 0.12, 0)] }]]);
  assert.deepEqual(r.identity, { id: '5150', label: 'papercrane' });
  assert.deepEqual(lines(r), [['2026-12-01', 'site', 'Actions Linux', 'usage', '0.12']]);
});

test('reads one month per request and keeps only the days asked for', async () => {
  const months = {
    '2026-10': [linux('2026-10-14', 'harbor/web', 9, 0), linux('2026-10-15', 'harbor/web', 1.5, 0)],
    '2026-11': [linux('2026-11-30', 'harbor/web', 2.25, 0)],
    '2026-12': [linux('2026-12-03', 'harbor/web', 4, 0), linux('2026-12-04', 'harbor/web', 9, 0)],
  };
  const r = await syncWith(github, [ORG, [ORG_USAGE, ({ url }) => ({
    usageItems: months[`${url.searchParams.get('year')}-${url.searchParams.get('month')}`],
  })]], { ...forOrg, range: { from: '2026-10-15', to: '2026-12-03' } });
  assert.deepEqual(r.entries.map((e) => [e.day, e.amount]), [['2026-10-15', '1.5'], ['2026-11-30', '2.25'], ['2026-12-03', '4']]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-10-15', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-03']]);
  assert.equal(r.calls.length, 4);
});

test('months are sent as plain numbers', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [] }]], { ...forOrg, range: { from: '2026-07-10', to: '2026-07-11' } });
  assert.equal(r.calls[1].url.search, '?year=2026&month=7');
});

test('days GitHub no longer has are left out, not read as zero', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [] }]], { ...forOrg, range: { from: '2024-12-01', to: '2026-12-22' } });
  assert.equal(r.covered[0].from, '2024-12-22');
  assert.deepEqual(r.gaps, [{ what: 'days before 2024-12-22', why: 'GitHub returns the last 24 months only.' }]);
});

test('a repository is one source, with or without its owner in the name', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, {
    usageItems: [linux('2026-12-05', 'harbor/web', 0.1, 0), linux('2026-12-05', 'web', 0.2, 0), linux('2026-12-05', 'Harbor/web', 0.3, 0), linux('2026-12-05', 'acme/web', 5, 0)],
  }]], forOrg);
  assert.deepEqual(lines(r), [
    ['2026-12-05', 'web', 'Actions Linux', 'usage', '0.6'],
    ['2026-12-05', 'acme/web', 'Actions Linux', 'usage', '5'],
  ]);
});

test('seats belong to no repository, and a bare name gets its product', async () => {
  const seat = { ...linux('2026-12-01', '', 19, 0), product: 'copilot', sku: 'Copilot for Business' };
  const license = { ...linux('2026-12-01', undefined, 30, 0), product: 'ghas', sku: 'Code Security' };
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [seat, license] }]], forOrg);
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.item, e.kind, e.amount]), [['none', 'Copilot for Business', 'fee', '19'], ['none', 'ghas, Code Security', 'fee', '30']]);
});

test('seats and licenses cost something once a month, AI credits are usage', async () => {
  const row = (sku, grossAmount = 10, discountAmount = 0) => ({ ...linux('2026-12-01', undefined, grossAmount, discountAmount), product: '', sku });
  const fees = ['copilot_for_business', 'copilot_enterprise', 'copilot_standalone', 'copilot_access_pay_as_you_go', 'ghec_licenses', 'ghas_licenses', 'ghas_code_security_licenses', 'code_quality_licenses', 'Copilot Business (legacy SKU)', 'Secret Protection', 'GitHub Enterprise Cloud licenses'];
  const usage = ['copilot_ai_credit', 'code_review_premium_request', 'secret_protection_ai_unit', 'Code Security AI credits', 'Actions Linux', 'git_lfs_storage'];
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [...fees, ...usage].map((sku) => row(sku)) }]], forOrg);
  assert.deepEqual(r.entries.filter((e) => e.kind === 'fee').map((e) => e.item), fees);
  assert.deepEqual(r.entries.filter((e) => e.kind === 'usage').map((e) => e.item), usage);
  // A discount on a license belongs to it. As one of its own it would be expected every day.
  const less = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [row('copilot_for_business', 190, 38)] }]], forOrg);
  assert.deepEqual(less.entries.map((e) => [e.kind, e.amount]), [['fee', '152']]);
});

test('ten seats are expected once more next month, not every day', async (t) => {
  const seats = (date) => ({ ...linux(date, undefined, 190, 0), product: 'copilot', sku: 'copilot_for_business' });
  const routes = [ORG, [ORG_USAGE, ({ url }) => ({ usageItems: { 11: [seats('2026-11-01')], 12: [seats('2026-12-01')] }[url.searchParams.get('month')] ?? [] })]];
  const app = testApp({ now: '2026-12-03T15:00:00Z', transport: transport(routes) });
  await connect(app, { provider: 'github', values: { token: 'github_pat_not_a_real_credential_0000' }, options: { org: 'harbor' }, name: 'Harbor' });
  await runSync(app);
  assert.deepEqual([
    spent(app, { from: '2026-12-01', to: '2026-12-31', forecast: true }), spent(app, { from: '2027-01-01', to: '2027-01-31', forecast: true }),
  ], ['190', '190']);
});

test('a month GitHub cannot put together is read one day at a time, and only what fails is missing', async () => {
  const answer = (broken) => ({ url }) => {
    const [month, day] = ['month', 'day'].map((name) => url.searchParams.get(name));
    if (month === '9') return broken(day);
    return { usageItems: [linux(`2026-${month}-05`, 'harbor/web', { 10: 2, 11: 4, 12: 8 }[month], 0)] };
  };
  const range = { from: '2026-09-01', to: '2026-12-22' };
  const down = reply(502, { message: 'Server Error' });
  const one = await syncWith(github, [ORG, [ORG_USAGE, answer((day) => (!day || day === '7' ? down : { usageItems: [linux(`2026-09-${day.padStart(2, '0')}`, 'harbor/web', 1, 0)] }))]], { ...forOrg, range });
  assert.equal(one.entries.reduce((sum, e) => sum + Number(e.amount), 0), 14 + 29);
  assert.deepEqual([one.unread, one.gaps.map((g) => g.what)], [{ from: '2026-09-07', to: '2026-09-07' }, ['costs on 2026-09-07']]);
  // When the days fail as well, two of them are enough to see it.
  const all = await syncWith(github, [ORG, [ORG_USAGE, answer(() => down)]], { ...forOrg, range });
  assert.deepEqual([all.entries.map((e) => e.amount), all.covered[0].from, all.unread], [['2', '4', '8'], '2026-10-01', { from: '2026-09-01', to: '2026-09-30' }]);
  assert.deepEqual(new Set(all.calls.map((c) => c.url.searchParams.get('day')).filter(Boolean)), new Set(['30', '29']));
});

test('a month with too much for one answer is read one day at a time', async () => {
  const large = () => reply(200, {}, { headers: { 'content-length': '17000000' } });
  const r = await syncWith(github, [ORG, [ORG_USAGE, ({ url }) => (url.searchParams.has('day') ? { usageItems: url.searchParams.get('day') === '5' ? [linux('2026-12-05', 'harbor/web', 8, 0)] : [] } : large())]], forOrg);
  assert.deepEqual([r.entries.map((e) => [e.day, e.amount]), joined(r.covered), r.gaps], [[['2026-12-05', '8']], [{ from: '2026-12-01', to: '2026-12-22' }], []]);
});

test('a date with a time counts on its UTC day', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, { usageItems: [linux('2026-12-05T23:14:38Z', 'harbor/web', 0.5, 0)] }]], forOrg);
  assert.equal(r.entries[0].day, '2026-12-05');
});

test('an amount or date that cannot be read is listed, never counted as zero', async () => {
  const r = await syncWith(github, [ORG, [ORG_USAGE, {
    usageItems: [
      linux('2026-12-05', 'harbor/web', undefined, 0),
      linux('2026-12-06', 'harbor/web', 2, 'n/a'),
      linux('2026-12-07', 'harbor/web', 3, null),
      linux('soon', 'harbor/web', 4, 0),
    ],
  }]], forOrg);
  assert.deepEqual(lines(r), [['2026-12-06', 'web', 'Actions Linux', 'usage', '2'], ['2026-12-07', 'web', 'Actions Linux', 'usage', '3']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.why]), [
    ['2026-12-05', 'amount is missing'],
    ['2026-12-06', 'amount is not a number'],
    ['2026-12-07', 'amount is missing'],
    [null, 'has no readable date'],
    [null, 'has no readable date'],
  ]);
});

test('an account that used nothing has no lines and no gaps', async () => {
  const r = await syncWith(github, [USER, [USER_USAGE, { usageItems: [] }]]);
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.equal(r.covered[0].state, 'complete');
});

test('an answer in another form never passes for a month without usage', async () => {
  const other = { message: 'Try later' };
  await assert.rejects(syncWith(github, [USER, [USER_USAGE, other]]), { kind: 'bad_response' });
  // GitHub does not promise the list. Without anything else in the answer there was no usage.
  assert.deepEqual((await syncWith(github, [USER, [USER_USAGE, {}]])).gaps, []);
  const r = await syncWith(github, [USER, [USER_USAGE, ({ url }) => (url.searchParams.get('month') === '11' ? other : { usageItems: [] })]], { range: { from: '2026-11-01', to: '2026-12-22' } });
  assert.deepEqual(r.covered.map((c) => c.from), ['2026-12-01']);
  assert.deepEqual(r.gaps, [{ what: 'costs from 2026-11-01 to 2026-11-30', why: 'GitHub usage: the answer has no list of usage. CostWire tries again on the next sync.' }]);
});

test('checking a token proves it can read the bill, not only the public name', async () => {
  const routes = [ORG, [ORG_USAGE, ({ url }) => {
    assert.equal(url.search, '?year=2026&month=12&day=22');
    return { usageItems: [] };
  }]];
  assert.deepEqual(await checkWith(github, routes, forOrg), { identity: { id: '9001', label: 'harbor' }, warnings: [] });

  const refused = [ORG, [ORG_USAGE, reply(403, { message: 'Resource not accessible by personal access token' })]];
  await assert.rejects(checkWith(github, refused, forOrg), (err) => {
    assert.equal(err.kind, 'permission');
    assert.match(github.explain(err), /Administration \(read-only\)/);
    return true;
  });
});

test('a refused token fails the sync', async () => {
  await assert.rejects(syncWith(github, [[`${API}/user`, reply(401, { message: 'Bad credentials' })]]), (err) => {
    assert.equal(err.kind, 'auth');
    assert.match(github.explain(err), /expired or been deleted/);
    return true;
  });
  await assert.rejects(syncWith(github, [USER, [USER_USAGE, reply(403, { message: 'Resource not accessible by personal access token' })]]), { kind: 'permission' });
});

test('says what is wrong with an organization name and with too many requests', async () => {
  await assert.rejects(checkWith(github, [[`${API}/orgs/harbour`, reply(404, { message: 'Not Found' })]], { options: { org: 'harbour' } }), (err) => {
    assert.match(github.explain(err), /no organization with this name/);
    return true;
  });
  await assert.rejects(checkWith(github, [USER, [USER_USAGE, reply(403, { message: 'API rate limit exceeded for user ID 5150.' })]]), (err) => {
    assert.match(github.explain(err), /too many requests/);
    return true;
  });
  assert.equal(github.explain(new Error('something else')), null);
});

test('recognizes GitHub tokens, refuses app tokens and warns about classic ones', async () => {
  const { looksLike, problem } = github.credential;
  const classic = `ghp_${'x'.repeat(36)}`;
  assert.equal(looksLike(`github_pat_${'x'.repeat(82)}`), true);
  assert.equal(looksLike(classic), true);
  assert.equal(looksLike(`gho_${'x'.repeat(36)}`), false);
  assert.match(problem({ token: `ghs_${'x'.repeat(36)}` }), /personal access token/);
  assert.equal(problem({ token: `github_pat_${'x'.repeat(82)}` }), null);
  const checked = await checkWith(github, [USER, [USER_USAGE, { usageItems: [] }]], { credentials: { token: classic } });
  assert.match(checked.warnings[0], /classic token/);
});
