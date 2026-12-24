import test from 'node:test';
import assert from 'node:assert/strict';
import { around, byDays, byPeriod, extras, isTooMuch, joined, readParts, singleDays, whoIs } from '../../src/sync/parts.mjs';
import { ProviderError } from '../../src/sync/http.mjs';
import { addDays, MONTHLY } from '../../src/engine/days.mjs';

const fail = (kind, message = 'Orbit costs: HTTP 500', more = {}) => new ProviderError(message, { kind, ...more });
const months = byPeriod();
const refused = 'Orbit refused these days.';
const YEAR = { from: '2026-01-15', to: '2026-12-22' };

/** Reads a year by months; `says` maps a month to an error, everything else is answered. */
const readYear = async (says = {}, ctx = {}, more = {}) => {
  const asked = [];
  const read = async ({ from, to }) => {
    asked.push(from.slice(0, 7));
    const said = says[from.slice(0, 7)];
    if (said) throw said;
    return `${from}/${to}`;
  };
  const result = await readParts({ range: YEAR, older: null, ...ctx }, { split: months, read, refused, ...more });
  return { ...result, asked, read: result.parts.map((p) => p.from.slice(5, 7)).join(' ') };
};

test('a range is read in parts, the newest first, and handed over oldest first', async () => {
  const { parts, asked, gaps, unread } = await readYear({}, {}, { atOnce: 1 });
  assert.deepEqual(asked, ['12', '11', '10', '09', '08', '07', '06', '05', '04', '03', '02', '01'].map((m) => `2026-${m}`));
  assert.equal(parts.length, 12);
  assert.deepEqual(parts[0], { from: '2026-01-15', to: '2026-01-31', answer: '2026-01-15/2026-01-31' });
  assert.deepEqual(parts.at(-1), { from: '2026-12-01', to: '2026-12-22', answer: '2026-12-01/2026-12-22' });
  assert.deepEqual([gaps, unread], [[], null]);
});

test('a range is cut at calendar periods, or into stretches of days that end with its last day', () => {
  assert.deepEqual(byDays(60)('2026-08-10', '2026-12-22'), [{ from: '2026-10-24', to: '2026-12-22' }, { from: '2026-08-25', to: '2026-10-23' }, { from: '2026-08-10', to: '2026-08-24' }]);
  assert.deepEqual(byDays(7)('2026-12-16', '2026-12-22'), [{ from: '2026-12-16', to: '2026-12-22' }]);
  assert.deepEqual(byDays(1)('2026-12-21', '2026-12-22'), [{ from: '2026-12-22', to: '2026-12-22' }, { from: '2026-12-21', to: '2026-12-21' }]);
  assert.deepEqual(byPeriod({ ...MONTHLY, every: 3 })('2026-02-10', '2026-07-02'), [{ from: '2026-02-10', to: '2026-03-31' }, { from: '2026-04-01', to: '2026-06-30' }, { from: '2026-07-01', to: '2026-07-02' }]);
});

test('ranges are joined to stretches of days, or into one that holds them all', () => {
  const ranges = [{ from: '2026-12-10', to: '2026-12-12' }, { from: '2026-12-01', to: '2026-12-05' }, { from: '2026-12-04', to: '2026-12-09' }, { from: '2026-12-14', to: '2026-12-14' }];
  assert.deepEqual(joined(ranges), [{ from: '2026-12-01', to: '2026-12-12' }, { from: '2026-12-14', to: '2026-12-14' }]);
  assert.deepEqual([around(ranges), around([])], [{ from: '2026-12-01', to: '2026-12-14' }, null]);
});

test('whose account it is: known, not said, or not known this time', async () => {
  const gaps = [];
  assert.deepEqual(await whoIs(gaps, async () => ({ id: 'org_1' })), { id: 'org_1' });
  assert.equal(await whoIs(gaps, async () => { throw fail('permission'); }), null);
  assert.deepEqual(gaps, []);
  assert.deepEqual(await whoIs(gaps, async () => { throw fail('unavailable'); }), { unread: true });
  assert.deepEqual(gaps, [{ what: 'whose account it is', why: 'Orbit costs: HTTP 500. CostWire asks again on the next sync.', minor: true }]);
  await assert.rejects(whoIs(gaps, async () => { throw new TypeError('a mistake of ours'); }), TypeError);
});

test('without the newest part nothing is known about today, so its error ends the read at once', async () => {
  for (const kind of ['permission', 'unavailable']) {
    const asked = [];
    await assert.rejects(readParts({ range: YEAR, older: null }, { split: months, read: async (p) => { asked.push(p.from); throw fail(kind); }, refused }), (err) => err.kind === kind);
    assert.deepEqual(asked, ['2026-12-01']);
  }
});

test('an older part that is refused is left out for good, one that fails is asked for again', async () => {
  const { read, gaps, unread } = await readYear({ '2026-01': fail('rejected'), '2026-02': fail('permission'), '2026-05': fail('unavailable'), '2026-06': fail('timeout'), '2026-09': fail('unavailable') });
  assert.equal(read, '03 04 07 08 10 11 12');
  assert.deepEqual(gaps, [
    { what: 'costs from 2026-05-01 to 2026-06-30 and from 2026-09-01 to 2026-09-30', why: 'Orbit costs: HTTP 500. CostWire tries again on the next sync.' },
    { what: 'costs from 2026-01-15 to 2026-02-28', why: 'Orbit refused these days.' },
  ]);
  assert.deepEqual(unread, { from: '2026-05-01', to: '2026-09-30' });
  // A key that runs out on the way says nothing about the days it was asked for.
  assert.deepEqual((await readYear({ '2026-02': fail('auth', 'Orbit costs: HTTP 401'), '2026-01': fail('auth', 'Orbit costs: HTTP 401') })).unread, { from: '2026-01-15', to: '2026-02-28' });
  // An adapter that has nothing to add leaves it to the provider's own words.
  const own = await readYear({ '2026-01': fail('rejected', 'Orbit costs: HTTP 400, too long ago') }, {}, { refused: undefined });
  assert.deepEqual([own.gaps, own.unread], [[{ what: 'costs from 2026-01-15 to 2026-01-31', why: 'Orbit costs: HTTP 400, too long ago' }], null]);
});

test('what an earlier sync left over is read after the range, and only that', async () => {
  const older = { from: '2026-05-01', to: '2026-06-30' };
  const range = { from: '2026-11-18', to: '2026-12-22' };
  const { asked, unread, read } = await readYear({}, { range, older }, { atOnce: 1 });
  assert.deepEqual([asked, read, unread], [['2026-12', '2026-11', '2026-06', '2026-05'], '05 06 11 12', null]);
  assert.deepEqual((await readYear({ '2026-05': fail('unavailable') }, { range, older })).unread, { from: '2026-05-01', to: '2026-05-31' });
});

test('an answer that is too large is asked for in halves, down to a single day', async () => {
  const sizes = [];
  const most = 9; // days that fit into an answer
  const read = async ({ from, to }) => {
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    sizes.push(days);
    if (days > most) throw fail('bad_response', 'Orbit costs: the answer is too large', { tooLarge: true });
    return days;
  };
  const { parts, unread } = await readParts({ range: { from: '2026-11-01', to: '2026-12-22' }, older: null }, { split: months, read, refused });
  assert.equal(parts.reduce((sum, p) => sum + p.answer, 0), 30 + 22);
  for (const [i, p] of parts.entries()) if (i) assert.equal(p.from, addDays(parts[i - 1].to, 1), 'no day twice and none left out');
  assert.ok(parts.every((p) => p.answer <= most));
  assert.equal(unread, null);
  assert.deepEqual(sizes.slice(0, 2), [22, 11]);
  // A single day that is too large cannot be split any further.
  const day = { from: '2026-12-22', to: '2026-12-22' };
  await assert.rejects(readParts({ range: day, older: null }, { split: months, read: async () => { throw fail('bad_response', 'too large', { tooLarge: true }); }, refused }), /too large/);
});

test('a part that is too much is cut up, and each piece counts by itself', async () => {
  const range = { from: '2026-11-01', to: '2026-12-05' };
  const readDays = async (broken, more = {}) => {
    const asked = [];
    const read = async (part) => {
      const name = part.from === part.to ? part.from : part.from.slice(0, 7);
      asked.push(name);
      if (broken.includes(name)) throw fail('unavailable', `Orbit costs: HTTP 500`);
      return name;
    };
    const result = await readParts({ range, older: null }, { split: months, read, cut: singleDays, tooMuch: isTooMuch, atOnce: 1, ...more });
    return { ...result, asked, read: result.parts.map((p) => p.answer) };
  };
  // November does not work as a whole, and neither does one of its days.
  const one = await readDays(['2026-11', '2026-11-20']);
  assert.deepEqual([one.asked.length, one.read.length, one.unread], [2 + 30, 1 + 29, { from: '2026-11-20', to: '2026-11-20' }]);
  assert.deepEqual(one.gaps, [{ what: 'costs on 2026-11-20', why: 'Orbit costs: HTTP 500. CostWire tries again on the next sync.' }]);
  // Two that fail in a row: it is not the size. One that works tells the opposite.
  const none = await readDays(['2026-11', '2026-11-30', '2026-11-29']);
  assert.deepEqual([none.asked.slice(1), none.read, none.unread], [['2026-11', '2026-11-30', '2026-11-29'], ['2026-12'], { from: '2026-11-01', to: '2026-11-30' }]);
  assert.equal((await readDays(['2026-11', '2026-11-30'])).read.length, 1 + 29);
  // Today has to work, whatever it is cut into.
  const today = readDays(['2026-12', '2026-12-05']);
  await assert.rejects(today, { kind: 'unavailable' });
  assert.deepEqual((await readDays(['2026-12', '2026-12-04'])).unread, { from: '2026-12-04', to: '2026-12-04' });
  // A provider that can only be asked for whole parts is not asked for less.
  assert.deepEqual((await readDays(['2026-11'], { cut: null })).asked, ['2026-12', '2026-11']);
});

test('what once took too long is not asked for a second time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T12:00:00Z') });
  const asked = [];
  const read = async ({ from, to }) => {
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    asked.push(days);
    t.mock.timers.tick(days > 10 ? 30_000 : 1000);
    if (days > 10) throw fail('timeout', 'Orbit costs: no answer within 30 seconds');
    return days;
  };
  const { parts, unread } = await readParts({ range: { from: '2026-10-01', to: '2026-12-22' }, older: null }, { split: months, read, tooMuch: isTooMuch, atOnce: 1 });
  assert.deepEqual([asked[0], asked[1], Math.max(...asked.slice(2)) <= 10, unread], [22, 11, true, null]);
  assert.equal(parts.reduce((sum, p) => sum + p.answer, 0), 22 + 30 + 31);

  // Even after a long wait for the whole of it, the newest days are still asked for.
  const slow = await readParts({ range: { from: '2026-12-01', to: '2026-12-22' }, older: null }, { split: months, tooMuch: isTooMuch, read: async ({ from, to }) => {
    if (from !== to) { t.mock.timers.tick(120_000); throw fail('timeout'); }
    return to;
  } });
  assert.deepEqual([slow.parts.map((p) => p.to), slow.unread], [['2026-12-22'], { from: '2026-12-01', to: '2026-12-21' }]);
});

test('when time runs out, what was read is kept and the rest is left for the next sync', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T12:00:00Z') });
  const { read, gaps, unread } = await (async () => {
    const result = await readParts({ range: YEAR, older: null }, { split: months, refused, atOnce: 1, read: async (p) => { t.mock.timers.tick(30_000); return p.from; } });
    return { ...result, read: result.parts.map((p) => p.from.slice(5, 7)).join(' ') };
  })();
  assert.equal(read, '09 10 11 12');
  assert.deepEqual(gaps, [{ what: 'costs from 2026-01-15 to 2026-08-31', why: 'There is a lot to read, so CostWire gets the older days on the next syncs.' }]);
  assert.deepEqual(unread, { from: '2026-01-15', to: '2026-08-31' });
});

test('a provider that asks for a long wait is left alone until the next sync', async () => {
  const busy = (seconds) => fail('rate_limit', 'Orbit costs: HTTP 429', { retryAt: new Date(Date.now() + seconds * 1000).toISOString() });
  const { asked, read, unread, gaps } = await readYear({ '2026-09': busy(120) }, {}, { atOnce: 1 });
  assert.deepEqual([asked.at(-1), read, unread], ['2026-09', '10 11 12', { from: '2026-01-15', to: '2026-09-30' }]);
  assert.deepEqual(gaps, [{ what: 'costs from 2026-01-15 to 2026-09-30', why: 'Orbit costs: HTTP 429. CostWire tries again on the next sync.' }]);
  // A short wait was followed when the days were asked for. The others may work.
  assert.equal((await readYear({ '2026-09': busy(30) }, {}, { atOnce: 1 })).read, '01 02 03 04 05 06 07 08 10 11 12');
});

test('stopping, and a mistake in an adapter, are not a part that failed', async () => {
  await assert.rejects(readYear({ '2026-05': fail('cancelled', 'Orbit costs: was canceled') }), (err) => err.kind === 'cancelled');
  await assert.rejects(readYear({ '2026-05': new TypeError('x is not a function') }), TypeError);
});

test('names and limits never cost the charges that were read, and a gap says what is missing', async () => {
  const gaps = [];
  const extra = extras(gaps, (err) => (err.status === 403 ? 'This key has no names:read.' : null));
  assert.equal(await extra('names', async () => 'Harbor'), 'Harbor');
  assert.deepEqual(gaps, []);
  const said = async (what, err) => extra(what, async () => { throw err; });
  assert.equal(await said('project names', fail('permission', 'Orbit names: HTTP 403', { status: 403 })), null);
  assert.equal(await said('key names', fail('permission', 'Orbit keys: HTTP 403', { status: 403 })), null);
  assert.equal(await said('limits', fail('not_found', 'Orbit limits: HTTP 404', { status: 404 })), null);
  assert.equal(await said('balance', fail('unavailable', 'Orbit balance: HTTP 500')), null);
  assert.deepEqual(gaps, [
    { what: 'project names, key names', why: 'This key has no names:read.', minor: true },
    { what: 'limits', why: 'Orbit limits: HTTP 404', minor: true },
    { what: 'balance', why: 'Orbit balance: HTTP 500', minor: true },
  ]);
  await assert.rejects(said('names', fail('cancelled', 'was canceled')), (err) => err.kind === 'cancelled');
  await assert.rejects(said('names', new TypeError('bug')), TypeError);
});
