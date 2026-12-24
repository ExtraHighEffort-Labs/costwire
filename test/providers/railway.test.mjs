import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays } from '../../src/engine/days.mjs';
import railway from '../../src/providers/railway.mjs';
import { checkWith, reply, syncWith } from '../helpers/provider.mjs';

const URL_ = 'https://backboard.railway.com/graphql/v2';
const ACME = { id: 'ws_1', name: 'Acme' };
const line = (measurement, value, projectId = 'proj_1', environmentId = 'env_1') => ({ measurement, value, tags: { projectId, environmentId } });
const failed = (message, code = 'INTERNAL_SERVER_ERROR') => ({ errors: [{ message, extensions: { code, traceId: '1' } }], data: null });
const projects = (nodes, pageInfo = { hasNextPage: false, endCursor: null }) => ({ data: { projects: { edges: nodes.map(([id, name, ...environments]) => ({ node: { id, name, environments: { edges: environments.map(([key, label]) => ({ node: { id: key, name: label } })) } } })), pageInfo } } });

/** Usage per day, answered under the names the question gives to each day. */
const usage = (days) => ({ query }) => ({
  data: Object.fromEntries([...query.matchAll(/(d\d+): usage\(.*startDate: "([\d-]+)T/g)].map(([, name, day]) => [name, days[day] ?? []])),
});

const ANSWERS = {
  Workspaces: { data: { apiToken: { workspaces: [ACME] } } },
  Usage: usage({}),
  Projects: projects([['proj_1', 'Harbor', ['env_1', 'production'], ['env_2', 'Staging'], ['env_3', 'harbor-pr-12']], ['proj_2', 'Papercrane', ['env_4', 'production']]]),
  Limits: { data: { workspace: { plan: 'HOBBY', customer: { isTrialing: false, isPrepaying: false, currentUsage: 3.42, billingPeriod: { end: '2027-01-14T00:00:00.000Z' }, usageLimit: null } } } },
  Agent: { data: { agentUsage: { totalUsedCents: 0, hardLimitCents: 500, billingPeriodEnd: '2027-01-14T00:00:00.000Z' } } }, // Hobby starts with a limit of $5
};
const routes = (over = {}) => {
  const answers = { ...ANSWERS, ...over };
  return [[`POST ${URL_}`, ({ body }) => {
    const { query, variables } = JSON.parse(body);
    const answer = answers[/^query (\w+)/.exec(query)[1]];
    return typeof answer === 'function' ? answer({ query, variables }) : answer;
  }]];
};
const asked = (r, name) => r.calls.map((c) => JSON.parse(c.body)).filter((b) => b.query.startsWith(`query ${name}`));
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount]);

test('prices usage per project and day to the last digit', async () => {
  const r = await syncWith(railway, routes({
    Usage: usage({
      '2026-12-20': [line('CPU_USAGE', 1234.5), line('MEMORY_USAGE_GB', 2048), line('DISK_USAGE_GB', 14400), line('BACKUP_USAGE_GB', 2880), line('NETWORK_TX_GB', 3.2)],
      '2026-12-21': [line('CPU_USAGE', 4320, 'proj_2', 'env_4')],
    }),
  }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', 'proj_1:production', 'CPU', '0.571527778'], // 1234.5 × $20 ÷ 43,200
    ['2026-12-20', 'proj_1:production', 'Memory', '0.474074074'], // 2048 × $10 ÷ 43,200
    ['2026-12-20', 'proj_1:production', 'Volume storage', '0.05'], // 14,400 × $0.15 ÷ 43,200
    ['2026-12-20', 'proj_1:production', 'Volume backups', '0.01'],
    ['2026-12-20', 'proj_1:production', 'Network egress', '0.16'], // 3.2 × $0.05
    ['2026-12-21', 'proj_2:production', 'CPU', '2'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.kind === 'usage' && e.class === 'estimated'));
  assert.deepEqual(r.identity, { id: 'ws_1', label: 'Acme' });
  assert.deepEqual(r.covered, [{ from: '2026-12-01', to: '2026-12-22', state: 'complete', reason: null }]);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('asks for every UTC day on its own, seven to a request', async () => {
  const r = await syncWith(railway, routes(), { range: { from: '2026-12-13', to: '2026-12-22' } });
  const questions = asked(r, 'Usage');
  assert.deepEqual(questions.map((q) => [...q.query.matchAll(/startDate: "(.+?)", endDate: "(.+?)"/g)].map((m) => [m[1], m[2]]).filter((_, i, all) => i === 0 || i === all.length - 1)), [
    [['2026-12-16T00:00:00Z', '2026-12-17T00:00:00Z'], ['2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z']],
    [['2026-12-13T00:00:00Z', '2026-12-14T00:00:00Z'], ['2026-12-15T00:00:00Z', '2026-12-16T00:00:00Z']],
  ]);
  assert.match(questions[0].query, /d0: usage\(workspaceId: \$workspace, measurements: \[CPU_USAGE, MEMORY_USAGE_GB, DISK_USAGE_GB, BACKUP_USAGE_GB, NETWORK_TX_GB\], groupBy: \[PROJECT_ID, ENVIRONMENT_ID\], .*includeDeleted: true\)/);
  assert.deepEqual(questions[0].variables, { workspace: 'ws_1' });
  assert.ok(r.calls.every((c) => c.method === 'POST' && c.headers.authorization === 'Bearer test-token-not-a-real-credential' && c.headers['content-type'] === 'application/json'));
});

test('never asks for more than the 90 days Railway keeps', async () => {
  const r = await syncWith(railway, routes(), { range: { from: '2026-09-01', to: '2026-12-22' } });
  assert.equal(asked(r, 'Usage').length, 13);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-09-24', '2026-12-22']]);
  assert.equal(r.gaps[0].what, 'usage before 2026-09-24');
});

test('keeps staging apart, and counts other environments with their project', async () => {
  const r = await syncWith(railway, routes({
    Usage: usage({ '2026-12-21': [line('NETWORK_TX_GB', 10), line('NETWORK_TX_GB', 20, 'proj_1', 'env_2'), line('NETWORK_TX_GB', 1, 'proj_1', 'env_3'), line('NETWORK_TX_GB', 2, 'proj_1', 'env_closed'), line('NETWORK_TX_GB', 4, null, null)] }),
  }));
  assert.deepEqual(lines(r).map(([, ref, , amount]) => [ref, amount]), [['proj_1:production', '0.5'], ['proj_1:staging', '1'], ['proj_1', '0.15'], ['', '0.2']]);
  assert.deepEqual(r.sources, [
    { kind: 'project', ref: 'proj_1:production', name: 'Harbor', environment: 'production' },
    { kind: 'project', ref: 'proj_1:staging', name: 'Harbor', environment: 'staging' },
    { kind: 'project', ref: 'proj_1', name: 'Harbor', environment: null },
  ]);
});

test('usage that is missing or malformed is rejected, never read as zero', async () => {
  const r = await syncWith(railway, routes({
    Usage: usage({ '2026-12-20': [line('CPU_USAGE', null), line('NETWORK_TX_GB', 2)], '2026-12-21': [line('MEMORY_USAGE_GB', 'NaN'), { measurement: 'DISK_USAGE_GB', tags: { projectId: 'proj_1', environmentId: 'env_1' } }] }),
  }));
  assert.deepEqual(lines(r), [['2026-12-20', 'proj_1:production', 'Network egress', '0.1']]);
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item, x.why]), [
    ['2026-12-20', 'CPU', 'amount is missing'],
    ['2026-12-21', 'Memory', 'amount is not a number'],
    ['2026-12-21', 'Volume storage', 'amount is missing'],
  ]);
});

test('a refusal inside a 200 answer fails like any other refusal', async () => {
  const refused = routes({ Usage: failed('Not Authorized') });
  await assert.rejects(syncWith(railway, refused), (err) => err.kind === 'permission' && /project token cannot read usage/.test(railway.explain(err)));
  await assert.rejects(checkWith(railway, refused), { kind: 'permission' });
  for (const [status, kind] of [[401, 'auth'], [403, 'permission']]) {
    await assert.rejects(syncWith(railway, routes({ Workspaces: reply(status, { message: 'Unauthorized' }) })), (err) => err.kind === kind && railway.explain(err) !== null);
  }
  await assert.rejects(syncWith(railway, routes({ Usage: failed('Problem with test-token-not-a-real-credential', 'GRAPHQL_VALIDATION_FAILED') })), (err) => err.kind === 'rejected' && err.message === 'Railway usage: Problem with [hidden]' && railway.explain(err) === null);
  await assert.rejects(syncWith(railway, routes({ Usage: { data: {} } })), /2026-12-16 is missing from the answer/);
  await assert.rejects(syncWith(railway, routes({ Usage: {} })), /no data/);
});

test('trouble at Railway comes with status 200 as well, and is asked again', async () => {
  let failures = 1;
  const trouble = failed('Problem processing request');
  const once = await syncWith(railway, routes({ Usage: (question) => (failures-- > 0 ? trouble : usage({ '2026-12-21': [line('NETWORK_TX_GB', 20)] })(question)) }));
  assert.deepEqual([lines(once), once.gaps], [[['2026-12-21', 'proj_1:production', 'Network egress', '1']], []]);
  await assert.rejects(syncWith(railway, routes({ Usage: trouble })), (err) => err.kind === 'unavailable' && err.message === 'Railway usage: Problem processing request');
});

test('one day that Railway cannot answer for does not cost you the others', async () => {
  const days = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [addDays('2026-12-01', i), [line('NETWORK_TX_GB', 20)]]));
  const r = await syncWith(railway, routes({ Usage: ({ query }) => (query.includes('"2026-12-10T') && /startDate: "2026-12-10T/.test(query) ? failed('Problem processing request') : usage(days)({ query })) }));
  assert.equal(r.entries.reduce((sum, e) => sum + Number(e.amount), 0), 21);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to]), [['2026-12-01', '2026-12-09'], ['2026-12-11', '2026-12-22']]);
  assert.deepEqual([r.gaps.map((g) => g.what), r.unread], [['costs on 2026-12-10'], { from: '2026-12-10', to: '2026-12-10' }]);
});

test('without the names a cost would move to another project, so trouble with them waits for the next sync', async () => {
  const over = { Usage: usage({ '2026-12-21': [line('NETWORK_TX_GB', 20)] }) };
  await assert.rejects(syncWith(railway, routes({ ...over, Projects: failed('Problem processing request') })), { kind: 'unavailable' });
});

test('a token for several workspaces needs to be told which one', async () => {
  const several = (workspaces) => ({ Workspaces: { data: { apiToken: { workspaces } } } });
  const two = routes(several([ACME, { id: 'ws_2', name: 'Harbor Labs' }]));
  await assert.rejects(syncWith(railway, two), /several workspaces: Acme, Harbor Labs\. Enter the one you want/);
  await assert.rejects(syncWith(railway, two, { options: { workspace: 'Other' } }), /cannot see a workspace called "Other"\. It can see: Acme, Harbor Labs/);
  await assert.rejects(syncWith(railway, routes(several([]))), /cannot see any workspace/);
  await assert.rejects(syncWith(railway, routes(several([ACME, { id: 'ws_2', name: 'Acme' }])), { options: { workspace: 'Acme' } }), /Enter the id/);
  for (const workspace of ['ws_2', 'Harbor Labs']) {
    const r = await syncWith(railway, two, { options: { workspace } });
    assert.deepEqual(r.identity, { id: 'ws_2', label: 'Harbor Labs' });
    assert.ok(r.calls.slice(1).every((c) => JSON.parse(c.body).variables.workspace === 'ws_2'));
  }
});

test('the check reads one day of the workspace', async () => {
  const calls = [];
  const answers = routes({ Usage: ({ query, variables }) => { calls.push([variables.workspace, /startDate: "(.+?)T/.exec(query)[1]]); return usage({})({ query }); } });
  const checked = await checkWith(railway, answers, { range: { from: '2026-12-22', to: '2026-12-22' } });
  assert.deepEqual(checked, { identity: { id: 'ws_1', label: 'Acme' } });
  assert.deepEqual(calls, [['ws_1', '2026-12-22']]);
});

test('names and limits are extras: without them the usage is still there', async () => {
  const r = await syncWith(railway, routes({
    Usage: usage({ '2026-12-21': [line('NETWORK_TX_GB', 10)] }),
    Projects: failed('Not Authorized'),
    Limits: failed('Not Authorized'),
    Agent: failed('Problem processing request'),
  }));
  assert.deepEqual(lines(r), [['2026-12-21', 'proj_1', 'Network egress', '0.5']]);
  assert.deepEqual(r.sources, [{ kind: 'project', ref: 'proj_1', name: 'proj_1', environment: null }]);
  assert.deepEqual(r.gaps, [
    { what: 'project names, usage limits', why: 'Railway does not let this token read them.', minor: true },
    { what: 'usage of the Railway Agent', why: 'Railway agent limit: Problem processing request', minor: true }, // trouble, and it is only an extra
  ]);
  assert.deepEqual(r.quotas, []);
});

test('project names are read page by page', async () => {
  const r = await syncWith(railway, routes({
    Usage: usage({ '2026-12-21': [line('NETWORK_TX_GB', 10), line('NETWORK_TX_GB', 10, 'proj_9', 'env_9')] }),
    Projects: ({ variables }) => (variables.after === 'cursor_1' ? projects([['proj_9', 'Lantern', ['env_9', 'dev']]]) : projects([['proj_1', 'Harbor', ['env_1', 'production']]], { hasNextPage: true, endCursor: 'cursor_1' })),
  }));
  assert.deepEqual(r.sources.map((s) => [s.name, s.environment]), [['Harbor', 'production'], ['Lantern', 'development']]);
  assert.deepEqual(asked(r, 'Projects').map((q) => q.variables), [{ workspace: 'ws_1', after: null }, { workspace: 'ws_1', after: 'cursor_1' }]);
  assert.match(asked(r, 'Projects')[0].query, /projects\(workspaceId: \$workspace, includeDeleted: true, first: 500, after: \$after\)[^]*environments\(isEphemeral: false\)/);
});

test('shows included usage, the hard limit in dollars and the agent limit in cents', async () => {
  const small = await syncWith(railway, routes()); // its agent limit was never touched
  assert.deepEqual(small.quotas, [{ id: 'included_usage', label: 'Usage included in the plan', used: 3.42, limit: 5, unit: 'USD', period: 'billing period', resetsAt: '2027-01-14T00:00:00.000Z', after: 'billed' }]);
  const r = await syncWith(railway, routes({
    Limits: { data: { workspace: { plan: 'PRO', customer: { currentUsage: 61.5, billingPeriod: { end: '2027-01-14T00:00:00.000Z' }, usageLimit: { hardLimit: 125 } } } } },
    Agent: { data: { agentUsage: { totalUsedCents: 750, hardLimitCents: 2000, billingPeriodEnd: '2027-01-14T00:00:00.000Z' } } },
  }));
  assert.deepEqual(r.quotas.map((q) => [q.id, q.used, q.limit, q.spend, q.after, q.covers]), [
    ['included_usage', 61.5, 20, undefined, 'billed', undefined], ['usage_limit', 61.5, 125, true, 'stops', undefined], ['agent_limit', 7.5, 20, true, 'stops', 'the Railway Agent'],
  ]);
  // On the Free plan nothing is billed: services stop until the next billing period.
  const free = await syncWith(railway, routes({ Limits: { data: { workspace: { plan: 'FREE', customer: { currentUsage: 5, billingPeriod: { end: '2027-01-14T00:00:00.000Z' }, usageLimit: null } } } } }));
  assert.deepEqual(free.quotas.map((q) => [q.id, q.limit, q.after]), [['included_usage', 5, 'stops']]);
});

test('committed spend covers more than the plan, and an agent without a limit is said', async () => {
  const pro = { plan: 'PRO', customer: { currentUsage: 400, billingPeriod: { end: '2027-01-14T00:00:00.000Z' }, usageLimit: null, spendCommitment: { minSpendAmountCents: 100_000 } } };
  const r = await syncWith(railway, routes({ Limits: { data: { workspace: pro } } }));
  assert.deepEqual(r.quotas.map((q) => [q.label, q.used, q.limit, q.after]), [['Committed spend', 400, 1000, 'billed']]);
  for (const hardLimitCents of [0, null]) {
    const agent = await syncWith(railway, routes({ Agent: { data: { agentUsage: { totalUsedCents: 345, hardLimitCents, billingPeriodEnd: '2027-01-14T00:00:00.000Z' } } } }));
    assert.deepEqual([agent.quotas.map((q) => q.id), agent.gaps], [['included_usage'], [{ what: 'the Railway Agent', why: 'It cost $3.45 this billing period, which is not in the amounts here.' }]]);
  }
});

test('the trial has $5 once, and prepaid Hobby can end without a bill', async () => {
  const customer = (more) => ({ Limits: { data: { workspace: { plan: 'HOBBY', customer: { isTrialing: false, isPrepaying: false, currentUsage: 4.1, billingPeriod: { end: '2027-01-14T00:00:00.000Z' }, usageLimit: null, ...more } } } } });
  const trial = await syncWith(railway, routes(customer({ isTrialing: true })));
  assert.deepEqual(trial.quotas, [{ id: 'trial_credit', label: 'Trial credit', used: 4.1, limit: 5, unit: 'USD', resetsAt: null, after: 'stops' }]);
  const prepaid = await syncWith(railway, routes(customer({ isPrepaying: true })));
  assert.deepEqual(prepaid.quotas.map((q) => [q.id, q.limit, q.after]), [['included_usage', 5, undefined]]);
});

test('a workspace without usage is covered, with nothing in it', async () => {
  const r = await syncWith(railway, routes({ Usage: usage({ '2026-12-21': [line('CPU_USAGE', 0)] }), Projects: projects([]) }));
  assert.deepEqual([r.entries, r.sources, r.gaps, r.rejected], [[], [], [], []]);
  assert.deepEqual(r.covered.map((c) => [c.from, c.to, c.state]), [['2026-12-01', '2026-12-22', 'complete']]);
});

test('every estimate has the usage it was worked out from', async () => {
  const r = await syncWith(railway, routes({
    Usage: usage({
      '2026-12-20': [line('CPU_USAGE', 1234.5), line('MEMORY_USAGE_GB', 2048), line('DISK_USAGE_GB', 14400), line('BACKUP_USAGE_GB', 2880), line('NETWORK_TX_GB', 3.2)],
      '2026-12-21': [line('NETWORK_TX_GB', 1, 'proj_1', 'env_3'), line('NETWORK_TX_GB', 2.5, 'proj_1', 'env_closed'), line('CPU_USAGE', 0)], // two environments that count with the project
      '2026-12-22': [line('NETWORK_TX_GB', 'much'), line('NETWORK_TX_GB', null)],
    }),
  }));
  assert.deepEqual(r.entries.map((e) => [e.day.slice(8), e.item, e.amount, e.quantity, e.measure]), [
    ['20', 'CPU', '0.571527778', '1234.5', 'vCPU minutes'],
    ['20', 'Memory', '0.474074074', '2048', 'GB minutes'],
    ['20', 'Volume storage', '0.05', '14400', 'GB minutes'],
    ['20', 'Volume backups', '0.01', '2880', 'GB minutes'],
    ['20', 'Network egress', '0.16', '3.2', 'GB'],
    ['21', 'Network egress', '0.175', '3.5', 'GB'], // 3.5 × $0.05
  ]);
  // Here the usage is the amount, so what cannot be read is missing from both.
  assert.deepEqual(r.rejected.map((x) => [x.day, x.item]), [['2026-12-22', 'Network egress'], ['2026-12-22', 'Network egress']]);
});
