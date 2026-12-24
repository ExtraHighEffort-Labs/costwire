import assert from 'node:assert/strict';
import test from 'node:test';
import vast from '../../src/providers/vast.mjs';
import { addDecimals, checkWith, reply, syncWith } from '../helpers/provider.mjs';

const API = 'https://console.vast.ai/api';
const at = (text) => Date.parse(text.length === 10 ? `${text}T00:00:00Z` : `${text}:00Z`) / 1000;
const list = (results, next = null) => ({ success: true, count: results.length, total: results.length, next_token: next, results });
const machines = (instances, next = null) => ({ success: true, instances_found: instances.length, total_instances: instances.length, next_token: next, instances });
// Dates are written the way Vast.ai sends them: the first and the last day, both at midnight.
const charge = (source, [from, to = from], amount, items = {}, metadata = {}) => ({
  start: at(from), end: at(to), type: source.split('-')[0], source, description: `${source} charges`, amount, metadata,
  items: Object.entries(items).map(([type, cost]) => ({ start: at(from), end: at(to), type, source: null, description: `${type} used`, amount: cost, metadata: {}, items: [] })),
});
const refused = (status, msg = 'Not allowed') => reply(status, { success: false, error: 'auth_error', msg });

const routes = (over = {}) => Object.entries({
  '/v0/charges': list([]),
  '/v0/users/current': { id: 4210, email: 'sam@example.com', credit: 25.5, balance: 0, ssh_key: 'ssh-rsa AAAA' },
  '/v1/invoices': list([]),
  '/v1/instances': machines([]),
  ...over,
}).map(([path, value]) => [`GET ${API}${path}`, value]);

const asked = ({ url }) => {
  const { gte, lte } = JSON.parse(url.searchParams.get('select_filters')).day;
  const [from, to] = [gte, lte].map((s) => new Date(s * 1000).toISOString().slice(0, 10));
  return from === to ? from : `${from}..${to}`;
};
const questions = (r) => r.calls.filter((c) => c.url.pathname === '/api/v0/charges').map(asked);
const lines = (r) => r.entries.map((e) => [e.day, e.source.ref, e.item, e.amount]).sort();
const amounts = (r) => r.entries.map((e) => [e.day, e.amount]).sort();

test('reads what an instance cost on a day, by what it was for, to the last digit', async () => {
  const r = await syncWith(vast, routes({ '/v0/charges': list([
    charge('instance-101', ['2026-12-21'], 4.283, { gpu: 4.279, disk: 0.0021, bwd: 0.0015, bwu: 0.0004 }, { label: 'harbor-render', template_id: 7 }),
    charge('volume-55', ['2026-12-20'], 0.016, { disk: 0.016 }),
  ]) }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', '55', 'Storage', '0.016'],
    ['2026-12-21', '101', 'Download', '0.0015'],
    ['2026-12-21', '101', 'GPU', '4.279'],
    ['2026-12-21', '101', 'Storage', '0.0021'],
    ['2026-12-21', '101', 'Upload', '0.0004'],
  ]);
  assert.ok(r.entries.every((e) => e.unit === 'USD' && e.kind === 'usage' && e.class === 'reported' && e.basis === null));
  assert.deepEqual(r.sources.map((s) => [s.kind, s.ref, s.name]), [['instance', '101', 'harbor-render'], ['volume', '55', 'Volume 55']]);
  assert.deepEqual([r.covered.length, r.covered[0].from, r.covered.at(-1).to], [22, '2026-12-01', '2026-12-22']);
  assert.ok(r.covered.every((c) => c.state === 'complete'));
  assert.deepEqual(r.identity, { id: '4210', label: null });
  assert.equal(r.spendFromBalance, false);
  assert.deepEqual([r.gaps, r.rejected], [[], []]);
});

test('one request for each report is enough while nothing ran for longer than a day', async () => {
  const r = await syncWith(vast, routes());
  assert.deepEqual(r.calls.map((c) => [c.method, c.url.origin + c.url.pathname, Object.fromEntries(c.url.searchParams)]), [
    ['GET', `${API}/v0/users/current`, {}],
    ['GET', `${API}/v0/charges`, { select_filters: '{"day":{"gte":1795996800,"lte":1797983999}}', limit: '500' }], // from November 30: the day before belongs to the question
    ['GET', `${API}/v1/invoices`, { select_filters: '{"when":{"gte":1796083200,"lte":1797983999},"service":{"notin":["transfer","instance_prepay","paypal_manual","wise_manual"]}}', limit: '100' }],
    ['GET', `${API}/v1/instances`, { select_cols: '["id","label","actual_status","dph_total","storage_total_cost","credit_discount","instance"]', limit: '25' }],
  ]);
  assert.ok(r.calls.every((c) => c.headers.authorization === 'Bearer test-key-not-a-real-credential'));
});

test('the days of a longer rental are asked for one at a time, and nothing is counted twice', async () => {
  const answers = {
    '2026-11-30..2026-12-22': [
      charge('instance-101', ['2026-12-18', '2026-12-20'], 12.5, { gpu: 12.2, disk: 0.3 }, { label: 'harbor-render' }),
      charge('instance-102', ['2026-12-19'], 1.25, { gpu: 1.25 }),
      charge('instance-103', ['2026-12-10'], 0.7, { gpu: 0.7 }),
      charge('instance-104', ['2026-12-12', '2026-12-13'], 1, { gpu: 1 }),
    ],
    '2026-12-12': [charge('instance-104', ['2026-12-12'], 0.95, { gpu: 0.95 })],
    '2026-12-13': [charge('instance-104', ['2026-12-13'], 0.05, { gpu: 0.05 })],
    '2026-12-18': [charge('instance-101', ['2026-12-18'], 9.1, { gpu: 9, disk: 0.1 }, { label: 'harbor-render' })],
    '2026-12-19': [charge('instance-101', ['2026-12-19'], 0.1, { disk: 0.1 }, { label: 'harbor-render' }), charge('instance-102', ['2026-12-19'], 1.25, { gpu: 1.25 })],
    '2026-12-20': [charge('instance-101', ['2026-12-20'], 3.3, { gpu: 3.2, disk: 0.1 }, { label: 'harbor-render' })],
  };
  const r = await syncWith(vast, routes({ '/v0/charges': (call) => list(answers[asked(call)]) }));
  assert.deepEqual(questions(r), ['2026-11-30..2026-12-22', '2026-12-20', '2026-12-19', '2026-12-18', '2026-12-13', '2026-12-12']);
  assert.deepEqual(lines(r), [
    ['2026-12-10', '103', 'GPU', '0.7'],
    ['2026-12-12', '104', 'GPU', '0.95'],
    ['2026-12-13', '104', 'GPU', '0.05'],
    ['2026-12-18', '101', 'GPU', '9'],
    ['2026-12-18', '101', 'Storage', '0.1'],
    ['2026-12-19', '101', 'Storage', '0.1'],
    ['2026-12-19', '102', 'GPU', '1.25'],
    ['2026-12-20', '101', 'GPU', '3.2'],
    ['2026-12-20', '101', 'Storage', '0.1'],
  ]);
  assert.ok(r.entries.every((e) => e.class === 'reported'));
  assert.deepEqual([r.covered.length, new Set(r.covered.map((c) => c.from)).size], [22, 22]);
});

test('single days that do not add up to the total are not believed', async () => {
  const range = '2026-11-30..2026-12-22';
  const whole = charge('instance-101', ['2026-12-18', '2026-12-20'], 12, { gpu: 12 });
  const short = charge('instance-102', ['2026-12-10'], 0.7, { gpu: 0.7 });
  const reading = (day) => syncWith(vast, routes({ '/v0/charges': (call) => list(asked(call) === range ? [whole, short] : [day(asked(call))]) }));
  const expected = [['2026-12-10', '0.7'], ['2026-12-18', '4'], ['2026-12-19', '4'], ['2026-12-20', '4']];

  // The cost of the whole rental on every day, with the dates of one day or of the rental: it would be counted three times.
  const more = await reading((day) => charge('instance-101', [day], 12, { gpu: 12 }));
  const same = await reading(() => whole);
  const less = await reading((day) => charge('instance-101', [day], 1, { gpu: 1 }));
  for (const r of [more, same, less]) {
    assert.deepEqual(amounts(r), expected);
    assert.deepEqual(r.entries.map((e) => e.class).sort(), ['allocated', 'allocated', 'allocated', 'reported']);
    assert.deepEqual(r.gaps.map((g) => [g.what, /The total is right/.test(g.why)]), [['the cost of single days', true]]);
    assert.ok(r.covered.every((c) => c.state === 'complete') && r.covered.length === 22);
  }

  // One day's cost with the dates of the whole rental is that day's cost, and not a third of it.
  const dated = await reading(() => charge('instance-101', ['2026-12-18', '2026-12-20'], 4, { gpu: 4 }));
  assert.deepEqual([amounts(dated), dated.gaps], [expected, []]);
  assert.ok(dated.entries.every((e) => e.class === 'reported'));

  // Days that differ from each other are what the question is for.
  const uneven = { '2026-12-18': 11.2, '2026-12-19': 0.3, '2026-12-20': 0.5 };
  const right = await reading((day) => charge('instance-101', [day], uneven[day], { gpu: uneven[day] }));
  assert.deepEqual(amounts(right), [['2026-12-10', '0.7'], ['2026-12-18', '11.2'], ['2026-12-19', '0.3'], ['2026-12-20', '0.5']]);
  assert.deepEqual(right.gaps, []);
});

test('a rental that began long before counts with what it cost on each day, whatever dates it has', async () => {
  // "Contract start time" and "Contract end time": every answer may have the dates of the whole contract.
  const contract = { start: at('2026-11-23'), end: at('2026-12-23') - 1 };
  const range = { from: '2026-12-16', to: '2026-12-22' };
  const costs = (costOf) => ({ url }) => {
    const { gte, lte } = JSON.parse(url.searchParams.get('select_filters')).day;
    let amount = 0;
    for (let day = gte; day < lte; day += 86_400) amount += costOf(new Date(day * 1000).toISOString().slice(0, 10));
    return list([{ ...charge('instance-101', ['2026-12-01'], amount), ...contract }]);
  };
  const steady = await syncWith(vast, routes({ '/v0/charges': costs(() => 10) }), { range });
  assert.deepEqual(amounts(steady), ['16', '17', '18', '19', '20', '21', '22'].map((day) => [`2026-12-${day}`, '10']));
  assert.deepEqual([steady.gaps, steady.covered.length], [[], 7]);

  // It ended on the first of these days. The day before shows that a question about one day is answered with that day.
  const ended = await syncWith(vast, routes({ '/v0/charges': ({ url }) => {
    const answer = costs((day) => ({ '2026-12-15': 3, '2026-12-16': 5 })[day] ?? 0)({ url });
    return { ...answer, results: answer.results.map((c) => ({ ...c, end: at('2026-12-17') - 1 })) };
  } }), { range });
  assert.deepEqual([questions(ended), amounts(ended), ended.gaps], [['2026-12-15..2026-12-22', '2026-12-16', '2026-12-15'], [['2026-12-16', '5']], []]);

  // The cost of the whole contract in every answer: divided by time, and what was before these days is a guess.
  const always = await syncWith(vast, routes({ '/v0/charges': list([{ ...charge('instance-101', ['2026-12-01'], 300), ...contract }]) }), { range, now: new Date('2026-12-23T00:00:00Z') });
  assert.equal(Number(addDecimals(always.entries.map((e) => e.amount))).toFixed(3), '70.000');
  assert.match(always.gaps[0].why, /So the total can be off as well/);
});

test('a day that cannot be read is asked for again, and the others stay', async () => {
  const cost = { '2026-12-18': 4, '2026-12-19': 5, '2026-12-20': 3 };
  const answer = (broken) => (call) => {
    const asking = asked(call);
    if (asking === broken) return reply(500, { success: false });
    if (cost[asking]) return list([charge('instance-101', [asking], cost[asking])]);
    return list(asking.includes('..') && asking.endsWith('2026-12-22') ? [charge('instance-101', ['2026-12-18', '2026-12-20'], 12)] : []);
  };
  const r = await syncWith(vast, routes({ '/v0/charges': answer('2026-12-19') }));
  assert.deepEqual([amounts(r), r.unread], [[['2026-12-18', '4'], ['2026-12-20', '3']], { from: '2026-12-19', to: '2026-12-19' }]);
  assert.deepEqual([r.covered.length, r.covered.some((c) => c.from === '2026-12-19')], [21, false]);
  assert.deepEqual(r.gaps.map((g) => g.what), ['costs on 2026-12-19']);
  await assert.rejects(syncWith(vast, routes({ '/v0/charges': answer('2026-12-20') })), { kind: 'unavailable' }); // the newest one

  // The next sync gets it back, and reads nothing in between.
  const later = await syncWith(vast, routes({ '/v0/charges': (call) => (asked(call) === '2026-12-18..2026-12-19'
    ? list([charge('instance-101', ['2026-12-18', '2026-12-19'], 9)]) : answer(null)(call)) }), { range: { from: '2026-12-22', to: '2026-12-22' }, older: { from: '2026-12-19', to: '2026-12-19' } });
  assert.deepEqual(questions(later), ['2026-12-21..2026-12-22', '2026-12-18..2026-12-19', '2026-12-19', '2026-12-18']);
  assert.deepEqual([amounts(later), later.covered.map((c) => c.from).sort(), later.gaps], [[['2026-12-19', '5']], ['2026-12-19', '2026-12-22'], []]);
});

test('a large rental next to it does not hide a wrong split', async () => {
  // Four days for $20, and $80 for one day of something bigger. The big one is the same on both sides.
  const range = '2026-11-30..2026-12-22';
  const long = charge('instance-101', ['2026-12-10', '2026-12-13'], 20, { gpu: 20 });
  const big = charge('instance-102', ['2026-12-12'], 80, { gpu: 80 });
  const reading = (day) => syncWith(vast, routes({ '/v0/charges': (call) => {
    const asking = asked(call);
    if (asking === range) return list([long, big]);
    return list([day(asking), ...(asking === '2026-12-12' ? [big] : [])]);
  } }));
  for (const answer of [
    (day) => charge('instance-101', [day], 2, { gpu: 2 }), // far too little
    (day) => charge('instance-101', [day], 20, { gpu: 20 }), // the whole cost on every day
  ]) {
    const r = await reading(answer);
    assert.equal(addDecimals(r.entries.map((e) => e.amount)), '100');
    assert.deepEqual(r.gaps.map((g) => g.what), ['the cost of single days']);
  }
  const right = await reading((day) => charge('instance-101', [day], 5, { gpu: 5 }));
  assert.equal(addDecimals(right.entries.map((e) => e.amount)), '100');
  assert.deepEqual(right.gaps, []);
});

test('a charge that stays whole is divided by time, and the last day named is included', async () => {
  // The example in the documentation of show charges: 96 hours at $0.389, November 1 to 4.
  const example = {
    start: 1730419200, end: 1730678400, type: 'instance', source: 'instance-12345678', description: 'Instance 12345678 Charges - 4 days', amount: 37.344, metadata: { label: 'my-training-job' },
    items: [{ start: 1730419200, end: 1730678400, type: 'gpu', source: null, description: '96.000 hours at $0.389/hour', amount: 37.344, metadata: {}, items: [] }],
  };
  const r = await syncWith(vast, routes({ '/v0/charges': list([example]) }), { range: { from: '2024-10-31', to: '2024-11-05' }, now: new Date('2024-11-05T12:00:00Z') });
  assert.deepEqual(amounts(r), [['2024-11-01', '9.336'], ['2024-11-02', '9.336'], ['2024-11-03', '9.336'], ['2024-11-04', '9.336']]);
  assert.ok(r.entries.every((e) => e.class === 'allocated'));
  assert.deepEqual(r.entries[0].basis, { rule: 'time_share', total: '37.344', measure: 'seconds', part: 86400, whole: 345600, line: '96.000 hours at $0.389/hour' });
});

test('dividing follows the clock and never loses a billionth', async () => {
  const split = async (from, to, amount) => {
    const r = await syncWith(vast, routes({ '/v0/charges': list([charge('instance-101', [from, to], amount, { gpu: amount })]) }));
    return { days: amounts(r), kept: addDecimals(r.entries.map((e) => e.amount)) };
  };
  // Six hours on one day and eighteen on the next.
  assert.deepEqual((await split('2026-12-19T18:00', '2026-12-20T18:00', 4)).days, [['2026-12-19', '1'], ['2026-12-20', '3']]);
  // It is 15:00 now, so today has had 15 of the 39 hours.
  assert.deepEqual((await split('2026-12-21', '2026-12-22', 3.9)).days, [['2026-12-21', '2.4'], ['2026-12-22', '1.5']]);
  // Two of these four days are before the range. Their part is not moved into it.
  assert.deepEqual((await split('2026-11-29', '2026-12-02', 8)).days, [['2026-12-01', '2'], ['2026-12-02', '2']]);
  assert.equal((await split('2026-12-01', '2026-12-07', 10)).kept, '10');
});

test('reads every page and passes the token on', async () => {
  const pages = {
    first: list([charge('instance-101', ['2026-12-21'], 1.5, { gpu: 1.5 })], 'eyJhIjoxfQ=='),
    'eyJhIjoxfQ==': list([charge('instance-102', ['2026-12-20'], 2, { gpu: 2 })]),
  };
  const fleet = { first: machines([{ id: 101, label: null, actual_status: 'running', dph_total: 0.5, storage_total_cost: 0.1 }], 't2'), t2: machines([{ id: 102, label: 'bot', actual_status: 'exited', dph_total: 0.5, storage_total_cost: 0.1 }]) };
  const page = (all) => ({ url }) => all[url.searchParams.get('after_token') ?? 'first'];
  const r = await syncWith(vast, routes({ '/v0/charges': page(pages), '/v1/instances': page(fleet) }));
  assert.deepEqual(amounts(r), [['2026-12-20', '2'], ['2026-12-21', '1.5']]);
  assert.deepEqual(r.resources.map((x) => x.id), ['101', '102']);
  assert.deepEqual(r.calls.slice(1, 3).map((c) => c.url.searchParams.get('select_filters')), Array(2).fill('{"day":{"gte":1795996800,"lte":1797983999}}'));
  assert.deepEqual(r.gaps, []);
});

test('a list without an end is cut off, and its days are marked partial', async () => {
  const r = await syncWith(vast, routes({ '/v0/charges': list([charge('instance-101', ['2026-12-21'], 1, { gpu: 1 })], 'more') }));
  assert.equal(questions(r).length, 20);
  assert.deepEqual([...new Set(r.covered.map((c) => `${c.state} ${c.reason}`))], ['partial truncated']);
  assert.deepEqual(r.gaps, [{ what: 'some charges', why: 'You have more charges than CostWire reads in one go.' }]);
});

test('what does not fit in one sync is read on the next ones, the newest days first', async (t) => {
  // One rental runs all 92 days, every day has two pages, and Vast.ai answers slowly.
  const now = new Date('2026-12-22T15:00:00Z');
  const range = { from: '2026-09-22', to: '2026-12-22' };
  const run = async (options, whole) => {
    t.mock.timers.enable({ apis: ['Date'], now });
    const r = await syncWith(vast, routes({ '/v0/charges': (call) => {
      t.mock.timers.tick(1250);
      return asked(call).includes('..')
        ? list([charge('instance-101', whole(asked(call)), 92, { gpu: 92 })])
        : list([charge('instance-101', [asked(call)], 0.5, { gpu: 0.5 })], call.url.searchParams.has('after_token') ? null : 'more');
    } }), options);
    t.mock.timers.reset();
    return r;
  };
  const first = await run({ range }, () => [range.from, range.to]);
  const days = first.covered.map((c) => c.from).sort();
  assert.ok(days.length > 35 && days.length < 50 && days.at(-1) === '2026-12-22', String(days.length));
  assert.ok(first.covered.every((c) => c.state === 'complete') && first.entries.length === days.length);
  assert.deepEqual([first.unread.from, first.unread.to < days[0]], ['2026-09-22', true]);
  assert.match(first.gaps[0].why, /gets the older days on the next syncs/);
});

test('a day with more charges than CostWire reads is marked partial', async () => {
  const r = await syncWith(vast, routes({ '/v0/charges': (call) => (asked(call).includes('..') ? list([charge('instance-101', ['2026-12-20', '2026-12-21'], 100)])
    : list([charge('instance-101', [asked(call)], 2)], asked(call) === '2026-12-20' ? 'more' : null)) }));
  assert.deepEqual(r.covered.filter((c) => c.state === 'partial').map((c) => c.from), ['2026-12-20']);
  assert.deepEqual([amounts(r), r.gaps.map((g) => g.what)], [[['2026-12-20', '40'], ['2026-12-21', '2']], ['some charges']]);
});

test('an amount that is missing or malformed is rejected, never read as zero', async () => {
  const r = await syncWith(vast, routes({ '/v0/charges': list([
    charge('instance-101', ['2026-12-21'], 3, { gpu: undefined, disk: 0.25 }),
    charge('instance-102', ['2026-12-20'], undefined),
    charge('instance-103', ['2026-12-18', '2026-12-19'], 'n/a', { gpu: 'n/a' }),
    { ...charge('instance-104', ['2026-12-17'], 5, {}), start: null },
    charge('instance-105', ['2026-12-16'], 7, { gpu: 7 }),
  ]) }), { range: { from: '2026-12-16', to: '2026-12-22' } });
  assert.deepEqual(amounts(r), [['2026-12-16', '7'], ['2026-12-21', '0.25']]);
  const seen = [...new Set(r.rejected.map((x) => `${x.day} ${x.item}: ${x.why}`))].sort();
  assert.deepEqual(seen, [
    '2026-12-18 GPU: amount is not a number',
    '2026-12-19 GPU: amount is not a number',
    '2026-12-20 Instance: amount is missing',
    '2026-12-21 GPU: amount is missing',
    'null Instance: has no readable date',
  ]);
});

test('the total decides when the parts do not add up to it', async () => {
  const r = await syncWith(vast, routes({ '/v0/charges': list([
    charge('instance-101', ['2026-12-21'], 5, { gpu: 4, disk: 0.5 }), // half a dollar has no name
    charge('instance-102', ['2026-12-20'], 1.235, { gpu: 1.2341, disk: 0.0004 }), // only rounded
    charge('instance-103', ['2026-12-19'], 0, { gpu: 0 }), // rented, never started
  ]) }));
  assert.deepEqual(lines(r), [
    ['2026-12-20', '102', 'GPU', '1.2341'],
    ['2026-12-20', '102', 'Storage', '0.0004'],
    ['2026-12-21', '101', 'Instance', '5'],
  ]);
  assert.deepEqual(r.sources.map((s) => s.ref), ['101', '102']);
});

test('serverless workers are added up under their endpoint', async () => {
  const worker = { endpoint_id: 19392, workergroup_id: 25355 };
  const r = await syncWith(vast, routes({ '/v0/charges': list([
    charge('instance-201', ['2026-12-21'], 1.1, { gpu: 1.1 }, worker),
    charge('instance-202', ['2026-12-21'], 2.2, { gpu: 2.2 }, worker),
    charge('instance-203', ['2026-12-21'], 4, { gpu: 4 }),
    { ...charge('instance-204', ['2026-12-21'], 8, { gpu: 8 }), source: null },
  ]) }));
  assert.deepEqual(r.entries.map((e) => [e.source.kind, e.source.ref, e.amount]), [['endpoint', '19392', '3.3'], ['instance', '203', '4'], ['none', '', '8']]);
  assert.deepEqual(r.sources.map((s) => s.name), ['Endpoint 19392', 'Instance 203']);
});

test('shows the credit that is left, or what is owed once it is used up', async () => {
  const reading = async (user) => {
    const r = await syncWith(vast, routes({ '/v0/users/current': { id: 4210, ...user } }));
    return r.readings[0] ? [r.readings[0].unit, r.readings[0].amount] : r.rejected.map((x) => `${x.what}: ${x.why}`);
  };
  assert.deepEqual(await reading({ credit: 25.5, balance: 0 }), ['USD', '25.5']);
  assert.deepEqual(await reading({ credit: 0, balance: -3.27 }), ['USD', '-3.27']);
  assert.deepEqual(await reading({ credit: 0, balance: 0 }), ['USD', '0']);
  assert.deepEqual(await reading({ balance: 12.75 }), ['USD', '12.75']);
  assert.deepEqual(await reading({}), ['balance: amount is missing']);
});

test('lists the top-ups that were paid, and keeps nothing private from the invoices', async () => {
  const invoice = (id, type, amount, more) => ({ start: 1797500000, end: 1797500301, type, source: 'stripe', description: 'Manual Billing from MASTERCARD ...7376', amount, metadata: { invoice_id: id, service: 'stripe_payments' }, items: [], ...more });
  const r = await syncWith(vast, routes({ '/v1/invoices': list([
    invoice(9001, 'credit', -25),
    invoice(9002, 'credit', -40, { end: null }), // not paid yet
    invoice(9003, 'transfer', 10, { source: 'lee@example.com' }),
    invoice(9004, 'refund', 5),
    invoice(9005, 'credit', undefined),
  ]) }));
  assert.deepEqual(r.events, [{ ref: '9001', at: '2026-12-17T09:38:21.000Z', kind: 'top_up', amount: '25', unit: 'USD' }]);
  assert.deepEqual(r.rejected.map((x) => [x.what, x.why]), [['top-up', 'amount is missing']]);
  const { calls, ...kept } = r;
  assert.doesNotMatch(JSON.stringify(kept), /7376|example\.com|ssh-rsa/);

  // Vast.ai refuses a second page within three seconds. The newest hundred are enough.
  const many = await syncWith(vast, routes({ '/v1/invoices': list([invoice(9001, 'credit', -25)], 'more') }));
  assert.equal(many.calls.filter((c) => c.url.pathname === '/api/v1/invoices').length, 1);
  assert.equal(many.events.length, 1);
  assert.deepEqual(many.gaps, [{ what: 'some top-ups', why: 'You have more top-ups than CostWire reads in one go.' }]);
});

test('lists what runs and what is stopped, with its price per hour', async () => {
  const machine = (id, status, more) => ({ id, label: null, actual_status: status, dph_total: 0.8021, storage_total_cost: 0.0021, ...more });
  const r = await syncWith(vast, routes({ '/v1/instances': machines([
    machine(101, 'running', { label: 'harbor-render' }), machine(102, 'exited'), machine(103, 'offline'), machine(104, null), machine(105, 'running', { dph_total: null }), machine(106, 'frozen'),
    machine(107, 'running', { credit_discount: 0.37, instance: { totalHour: 0.8021, discountedTotalPerHour: 0.5034 } }), machine(108, 'running', { credit_discount: null, instance: { totalHour: 0.8021, discountedTotalPerHour: 0.8021 } }),
  ]) }));
  assert.deepEqual(r.resources.map((x) => [x.id, x.name, x.state, x.perHour]), [
    ['101', 'harbor-render', 'running', '0.8021'],
    ['102', 'Instance 102', 'stopped', '0.0021'],
    ['103', 'Instance 103', 'stopped', '0'],
    ['104', 'Instance 104', 'running', '0.0021'], // still being set up
    ['105', 'Instance 105', 'running', null],
    ['106', 'Instance 106', 'running', '0.8021'], // paused, but it keeps the GPU
    ['107', 'Instance 107', 'running', '0.5034'], // reserved, so for less than the list price
    ['108', 'Instance 108', 'running', '0.8021'],
  ]);
  assert.deepEqual([r.resources[0].kind, r.resources[0].unit, r.resources[0].source], ['GPU instance', 'USD', { kind: 'instance', id: '101' }]);
});

test('a key that may only read billing still gives the spend', async () => {
  const r = await syncWith(vast, routes({
    '/v0/charges': list([charge('instance-101', ['2026-12-21'], 3, { gpu: 3 })]),
    '/v0/users/current': refused(403), '/v1/invoices': refused(401), '/v1/instances': refused(403),
  }));
  assert.deepEqual(amounts(r), [['2026-12-21', '3']]);
  assert.deepEqual([r.identity, r.readings, r.events, r.resources], [null, [], [], []]);
  assert.deepEqual(r.gaps, [
    { what: 'credit', why: 'This key has no user_read permission.', minor: true },
    { what: 'top-ups', why: 'This key has no billing_read permission.', minor: true },
    { what: 'instances', why: 'This key has no instance_read permission.', minor: true },
  ]);

  const odd = await syncWith(vast, routes({
    '/v1/invoices': { success: false, error: 'Invalid date range', count: 0, results: [], next_token: null },
    '/v1/instances': reply(400, { error: 'invalid_request', msg: 'Error in query parameters' }),
  }));
  assert.deepEqual(odd.gaps, [
    { what: 'top-ups', why: 'Vast.ai invoices: the answer is not in the documented form', minor: true },
    { what: 'instances', why: 'Vast.ai instances: HTTP 400, Error in query parameters', minor: true },
  ]);

  // Trouble with any of them costs only that. Without the account the charges count if the key is the same.
  const down = await syncWith(vast, routes({ '/v0/charges': list([charge('instance-101', ['2026-12-21'], 3)]), '/v0/users/current': reply(503, null), '/v1/invoices': reply(503, null), '/v1/instances': reply(503, null) }));
  assert.deepEqual([amounts(down), down.identity, down.gaps.map((g) => [g.what, g.minor])], [[['2026-12-21', '3']], { unread: true }, [['whose account it is', true], ['credit', true], ['top-ups', true], ['instances', true]]]);
});

test('a key Vast.ai refuses fails the sync, with the reason in plain words', async () => {
  const why = async (answer) => {
    const err = await syncWith(vast, routes({ '/v0/charges': answer })).then(() => null, (e) => e);
    return [err.kind, vast.explain(err)];
  };
  assert.deepEqual(await why(refused(404, 'Invalid user key')), ['auth', 'Vast.ai does not know this key. It may have been deleted or reset. Create a new one and paste it here.']);
  assert.match((await why(refused(401)))[1], /no billing_read permission/);
  assert.match((await why(refused(401, 'This action requires you to have logged in using Two Factor Authentication.')))[1], /The key is fine, and a new one will not help/);
  assert.deepEqual((await why(refused(403, 'This action requires login.')))[0], 'permission');
  assert.deepEqual(await why(reply(500, { success: false })), ['unavailable', null]);
});

test('an error that looks like an empty list is not taken for no spend', async () => {
  for (const answer of [{ success: false, error: 'Invalid date range', count: 0, results: [] }, { success: true }, null]) {
    await assert.rejects(syncWith(vast, routes({ '/v0/charges': answer })), { kind: 'bad_response' });
  }
});

test('tries again when Vast.ai says it was asked too soon', async () => {
  let tries = 0;
  const r = await syncWith(vast, routes({ '/v0/charges': () => (++tries < 3 ? reply(429, null, { text: 'API requests too frequent: endpoint threshold=1.0' }) : list([charge('instance-101', ['2026-12-21'], 3, { gpu: 3 })])) }));
  assert.deepEqual([tries, amounts(r)], [3, [['2026-12-21', '3']]]);
  assert.equal(vast.timing.perSecond, 0.8);
});

test('an account with nothing on it covers its days with nothing', async () => {
  const r = await syncWith(vast, routes());
  assert.deepEqual([r.entries, r.sources, r.events, r.resources, r.gaps, r.rejected], [[], [], [], [], [], []]);
  assert.equal(r.covered.length, 22);
});

test('the check reads the charges of today and says whose key it is', async () => {
  const seen = [];
  const today = { range: { from: '2026-12-22', to: '2026-12-22' } };
  const charges = (call) => {
    seen.push(asked(call));
    return list([]);
  };
  assert.deepEqual(await checkWith(vast, routes({ '/v0/charges': charges }), today), { identity: { id: '4210' }, warnings: [] });
  assert.deepEqual(seen, ['2026-12-22']);

  const narrow = await checkWith(vast, routes({ '/v0/users/current': refused(403) }), today);
  assert.equal(narrow.identity, null);
  assert.match(narrow.warnings[0], /no user_read permission/);
  await assert.rejects(checkWith(vast, routes({ '/v0/charges': refused(403) }), today), { kind: 'permission' });
});

const said = (source, days, [amount, text], metadata) => {
  const c = charge(source, days, amount, { gpu: amount }, metadata);
  if (text !== undefined) c.items[0].description = text;
  return c;
};
const used = (r) => r.entries.map((e) => [e.day, e.item, e.amount, e.quantity, e.measure]).sort();

test('a GPU comes with the hours Vast.ai writes into the charge, and nothing else does', async () => {
  const c = charge('instance-101', ['2026-12-20'], 38.421, { gpu: 37.344, disk: 1.056, bwd: 0.021 });
  c.items[0].description = '96.000 hours at $0.389/hour'; // the example of the documentation
  c.items[1].description = '96.000 hours at $0.011/hour'; // not documented for storage, whose size can change
  const r = await syncWith(vast, routes({ '/v0/charges': list([c]) }));
  assert.deepEqual(used(r), [
    ['2026-12-20', 'Download', '0.021', null, null],
    ['2026-12-20', 'GPU', '37.344', '96', 'hours'],
    ['2026-12-20', 'Storage', '1.056', null, null],
  ]);
});

test('hours are left out when rounding can be more than half a percent of the amount', async () => {
  const r = await syncWith(vast, routes({ '/v0/charges': list([
    said('instance-101', ['2026-12-19'], [0.22, '1.000 hours at $0.220/hour']), // 0.00111 of 0.22 is more than 0.0011
    said('instance-102', ['2026-12-20'], [0.23, '1.000 hours at $0.230/hour']), // 0.001115 of 0.23 is less than 0.00115
    said('instance-103', ['2026-12-21'], [0.069, '0.167 hours at $0.412/hour']), // 0.00079 of 0.069
  ]) }));
  assert.deepEqual(used(r), [
    ['2026-12-19', 'GPU', '0.22', null, null],
    ['2026-12-20', 'GPU', '0.23', '1', 'hours'],
    ['2026-12-21', 'GPU', '0.069', null, null],
  ]);
});

test('hours that are missing, malformed or do not come to the amount are left out, and the amount counts', async () => {
  const texts = [undefined, null, '', 'some hours at $0.500/hour', '24.000 hours', '24.000 hours at $0.500/day', '1.2.3 hours at $0.500/hour', '72.000 hours at $0.500/hour', '24.000 hours at $0.600/hour', '24.000 hours at $0.501/hour'];
  const r = await syncWith(vast, routes({ '/v0/charges': list(texts.map((text, i) => said(`instance-20${i}`, [`2026-12-1${i}`], [12, text]))) }));
  assert.deepEqual(used(r), texts.map((_, i) => [`2026-12-1${i}`, 'GPU', '12', null, null]));
  assert.deepEqual(r.rejected, []);
});

test('an endpoint has no hours, because its workers have different prices', async () => {
  const worker = (id, ...rest) => said(`instance-${id}`, ['2026-12-20'], rest, { endpoint_id: 19392 });
  const r = await syncWith(vast, routes({ '/v0/charges': list([worker(901, 9.336, '24.000 hours at $0.389/hour'), worker(902, 3, '6.000 hours at $0.500/hour')]) }));
  assert.deepEqual(used(r), [['2026-12-20', 'GPU', '12.336', null, null]]);
});

test('a day of a longer rental has the hours of that day, and one divided by time has none', async () => {
  const whole = said('instance-101', ['2026-12-18', '2026-12-20'], [28.8, '72.000 hours at $0.400/hour']);
  const reading = (days) => syncWith(vast, routes({ '/v0/charges': (call) => list([days[asked(call)] ?? whole]) }));
  const day = (d, ...rest) => said('instance-101', [d], rest);

  const single = await reading({
    '2026-12-18': day('2026-12-18', 9.6, '24.000 hours at $0.400/hour'),
    '2026-12-19': day('2026-12-19', 9.6, '72.000 hours at $0.400/hour'), // about all of it, next to the cost of one day
    '2026-12-20': said('instance-101', ['2026-12-18', '2026-12-20'], [9.6, '24.000 hours at $0.400/hour']),
  });
  assert.deepEqual(used(single), [
    ['2026-12-18', 'GPU', '9.6', '24', 'hours'],
    ['2026-12-19', 'GPU', '9.6', null, null],
    ['2026-12-20', 'GPU', '9.6', '24', 'hours'],
  ]);

  const divided = await reading({});
  assert.ok(divided.entries.every((e) => e.class === 'allocated'));
  assert.deepEqual(used(divided), ['2026-12-18', '2026-12-19', '2026-12-20'].map((d) => [d, 'GPU', '9.6', null, null]));
});
