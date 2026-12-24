import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCredits, historyStart, nextReset } from '../../src/engine/credits.mjs';
import { total } from '../../src/engine/figures.mjs';
import { parseAmount, toDecimal } from '../../src/engine/money.mjs';

const MONTHLY = { unit: 'month', every: 1, anchor: '2026-01-01' };
const cell = (day, provider, amount, more = {}) => ({ day, provider, account: provider, source: `${provider}/1`, project: null, unit: 'USD', kind: 'usage', class: 'reported', amount: parseAmount(amount), ...more });
const credit = (scope, target, amount, more = {}) => ({ id: 1, scope, target, unit: 'USD', cadence: MONTHLY, startsOn: null, endsOn: null, amounts: [{ from: '2026-01-01', amount: parseAmount(amount) }], ...more });
const net = (cells, filter = () => true) => toDecimal(total(cells.filter(filter)).unit('USD').net);
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

test('an unused credit for one provider never pays another', () => {
  // The bug: Claude $70 with an $80 credit, OpenAI $10, and a projected bill of $0.
  const cells = [cell('2026-12-05', 'anthropic', '70'), cell('2026-12-06', 'openai', '10')];
  const [use] = applyCredits(cells, [credit('provider', 'anthropic', '80')], DECEMBER);
  assert.equal(net(cells, (c) => c.provider === 'anthropic'), '0');
  assert.equal(net(cells, (c) => c.provider === 'openai'), '10');
  assert.equal(net(cells), '10');
  assert.deepEqual([toDecimal(use.used), toDecimal(use.left)], ['70', '10']);
});

test('a credit pays the first charges and stops', () => {
  const cells = [cell('2026-12-01', 'anthropic', '60'), cell('2026-12-02', 'anthropic', '30'), cell('2026-12-03', 'anthropic', '5')];
  applyCredits(cells, [credit('provider', 'anthropic', '80')], DECEMBER);
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['60', '20', '0']);
  assert.equal(net(cells), '15');
});

test('a refund of covered usage gives the credit back instead of cutting the bill twice', () => {
  // $50 used and covered, refunded, then $60 more: $60 of usage, $50 credit, $10 owed.
  const cells = [cell('2026-12-01', 'anthropic', '50'), cell('2026-12-02', 'anthropic', '-50', { kind: 'refund' }), cell('2026-12-03', 'anthropic', '60')];
  applyCredits(cells, [credit('provider', 'anthropic', '50')], DECEMBER);
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['50', '-50', '50']);
  assert.equal(net(cells), '10');
});

test('each month starts with a full credit, and nothing carries over', () => {
  const cells = [cell('2026-11-20', 'anthropic', '10'), cell('2026-12-02', 'anthropic', '100')];
  const use = applyCredits(cells, [credit('provider', 'anthropic', '80')], { from: '2026-11-01', to: '2026-12-31' });
  assert.deepEqual(use.map((u) => [u.start, toDecimal(u.used), toDecimal(u.left)]), [['2026-11-01', '10', '70'], ['2026-12-01', '80', '0']]);
  assert.equal(net(cells), '20');
});

test('a period that renews on the 18th is not a calendar month', () => {
  const cells = [cell('2026-12-17', 'anthropic', '50'), cell('2026-12-18', 'anthropic', '50')];
  applyCredits(cells, [credit('provider', 'anthropic', '30', { cadence: { unit: 'month', every: 1, anchor: '2026-01-18' } })], DECEMBER);
  assert.equal(net(cells), '40'); // 20 left in the period that ended, 20 in the new one
});

test('credits work at account, source and project level', () => {
  const cells = [
    cell('2026-12-01', 'openai', '10', { account: 'work', project: 'harbor' }),
    cell('2026-12-01', 'openai', '10', { account: 'home', project: 'harbor' }),
    cell('2026-12-01', 'openai', '10', { account: 'home', project: 'papercrane', source: 'key-2' }),
  ];
  applyCredits(cells, [credit('account', 'work', '100')], DECEMBER);
  assert.equal(net(cells), '20');
  applyCredits(cells, [credit('project', 'harbor', '15')], DECEMBER);
  assert.equal(net(cells), '15');
  applyCredits(cells, [credit('source', 'key-2', '4')], DECEMBER);
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['0', '0', '4']);
  applyCredits(cells, [credit('team', 'home', '100')], DECEMBER);
  assert.equal(net(cells), '30', 'a kind of credit nobody knows pays nothing');
});

test('two credits on one charge: the narrower pays first, together never more than the charge', () => {
  const cells = [cell('2026-12-01', 'openai', '10', { project: 'harbor' })];
  const use = applyCredits(cells, [credit('provider', 'openai', '8', { id: 1 }), credit('project', 'harbor', '6', { id: 2 })], DECEMBER);
  assert.deepEqual(use.map((u) => [u.credit, toDecimal(u.used)]), [[2, '6'], [1, '4']]);
  assert.equal(net(cells), '0');
});

test('what one credit has paid is not there for the next one', () => {
  // $5 of the first $10 are paid by the project's credit. $9 more are shared by what is open: 5 and 10.
  const cells = [cell('2026-12-01', 'openai', '10', { project: 'harbor' }), cell('2026-12-01', 'openai', '10')];
  const both = [credit('project', 'harbor', '5', { id: 1 }), credit('provider', 'openai', '9', { id: 2 })];
  const paid = [];
  applyCredits(cells, both, { ...DECEMBER, onUse: ({ credit: c, cell: at, amount }) => paid.push([c.id, cells.indexOf(at), toDecimal(amount)]) });
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['8', '6']);
  assert.deepEqual(paid, [[1, 0, '5'], [2, 0, '3'], [2, 1, '6']], 'and who paid what is told once for each part');

  // The day after, everything is refunded: both credits are whole again, and the refunds pay nothing out.
  const back = [...cells, cell('2026-12-02', 'openai', '-10', { project: 'harbor', kind: 'refund' }), cell('2026-12-02', 'openai', '-10', { kind: 'refund' })];
  const use = applyCredits(back, both, DECEMBER);
  assert.deepEqual(back.map((c) => toDecimal(c.covered)), ['8', '6', '-8', '-6']);
  assert.deepEqual(use.map((u) => toDecimal(u.left)), ['5', '9']);
  assert.equal(net(back), '0');

  // A day on which a credit pays nothing is not told.
  const none = [];
  applyCredits([cell('2026-12-01', 'openai', '9'), cell('2026-12-02', 'openai', '1')], [both[1]], { ...DECEMBER, onUse: (part) => none.push(toDecimal(part.amount)) });
  assert.deepEqual(none, ['9']);
});

test('which of several credits is used first: the narrowest, then the one that ends soonest, then the oldest', () => {
  const once = { cadence: null };
  const provider = (id, more) => credit('provider', 'openai', '1', { id, ...once, ...more });
  const list = [
    provider(1), provider(2, { endsOn: '2027-06-30' }), provider(3, { endsOn: '2027-03-31' }), provider(10, { endsOn: '2027-03-31' }),
    credit('account', 'openai', '1', { id: 4, ...once }), credit('source', 'openai/1', '1', { id: 5, ...once }), credit('project', 'harbor', '1', { id: 6, ...once }),
    // What is left of December is gone on January 1, so December goes first, whenever the credit itself ends.
    provider(7, MONTHLY_CREDIT), provider(8, { ...MONTHLY_CREDIT, endsOn: '2027-01-31' }), provider(9, { ...MONTHLY_CREDIT, endsOn: '2026-12-20' }),
  ];
  // As many dollars are charged as are asked for: whose turn it is shows in who paid for them.
  const paying = (credits, dollars) => {
    const used = applyCredits([cell('2026-12-10', 'openai', String(dollars), { project: 'harbor' })], credits, DECEMBER);
    return used.filter((u) => u.used > 0n).map((u) => u.credit).sort((a, b) => a - b);
  };
  const right = [6, 5, 4, 9, 7, 8, 3, 10, 2, 1];
  for (const credits of [list, [...list].reverse()]) {
    for (let n = 1; n <= right.length; n++) assert.deepEqual(paying(credits, n), right.slice(0, n).sort((a, b) => a - b), `${n} of them`);
  }
  assert.equal(list[0].id, 1, 'the list itself stays as it was');
});
const MONTHLY_CREDIT = { cadence: { unit: 'month', every: 1, anchor: '2026-01-01' } };

test('what is paid does not depend on the days somebody asks about', () => {
  // $30 every month, and $50 once. November uses its own $30 and $10 of the other, December $30 and $40.
  const credits = [credit('provider', 'openai', '30', { id: 1 }), credit('provider', 'openai', '50', { id: 2, cadence: null, startsOn: '2026-11-01' })];
  const charges = () => [cell('2026-11-10', 'openai', '40'), cell('2026-12-05', 'openai', '40'), cell('2026-12-20', 'openai', '60')];
  const paid = (from, to) => {
    const start = historyStart(credits, from);
    const cells = charges().filter((c) => c.day >= start && c.day <= to);
    const use = applyCredits(cells, credits, { from, to });
    return [cells.filter((c) => c.day >= from).map((c) => [c.day, toDecimal(c.covered)]), use.map((u) => [u.credit, u.start, toDecimal(u.left)])];
  };
  const all = paid('2026-11-01', '2026-12-31');
  assert.deepEqual(all, [[['2026-11-10', '40'], ['2026-12-05', '40'], ['2026-12-20', '30']], [[1, '2026-11-01', '0'], [1, '2026-12-01', '0'], [2, '2026-11-01', '0']]]);
  for (const from of ['2026-11-11', '2026-12-01', '2026-12-05', '2026-12-06', '2026-12-20']) {
    const [cells, use] = paid(from, '2026-12-31');
    assert.deepEqual(cells, all[0].filter(([day]) => day >= from), `from ${from}`);
    assert.deepEqual(use, all[1].filter(([id, start]) => id === 2 || start === '2026-12-01' || from < '2026-12-01'), `from ${from}`);
  }
});

test('charges still to come get what is left of a credit, and what was paid stays paid', () => {
  const credits = [credit('provider', 'openai', '30', { id: 1 }), credit('project', 'harbor', '5', { id: 2 })];
  // $20 on the 5th and $8 on the 10th are on the books. The 7th could not be read, and $10 are expected for it.
  const known = [cell('2026-12-05', 'openai', '20', { project: 'harbor' }), cell('2026-12-10', 'openai', '8')];
  const paid = applyCredits(known, credits, DECEMBER);
  assert.deepEqual([known.map((c) => toDecimal(c.covered)), paid.map((u) => [u.credit, toDecimal(u.used)])], [['20', '8'], [[2, '5'], [1, '23']]]);
  const ahead = [cell('2026-12-07', 'openai', '10'), cell('2026-12-20', 'openai', '4', { project: 'harbor' })];
  const all = applyCredits(ahead, credits, { ...DECEMBER, after: paid });
  assert.deepEqual([ahead.map((c) => toDecimal(c.covered)), all.map((u) => [u.credit, toDecimal(u.used), toDecimal(u.left)])], [['7', '0'], [[2, '5', '0'], [1, '30', '0']]]);
  assert.deepEqual(known.map((c) => toDecimal(c.covered)), ['20', '8']);
  // More was given back than charged: the first $15 of what comes only make up for that.
  const back = applyCredits([cell('2026-12-05', 'openai', '-15')], credits, DECEMBER);
  const later = [cell('2026-12-20', 'openai', '20')];
  assert.equal(toDecimal(applyCredits(later, credits, { ...DECEMBER, after: back }).find((u) => u.credit === 1).used), '5');
  // One call for everything uses as much of a credit as two, one after the other.
  const once = applyCredits([cell('2026-12-05', 'openai', '-15'), cell('2026-12-20', 'openai', '20')], credits, DECEMBER);
  assert.equal(toDecimal(once.find((u) => u.credit === 1).used), '5');
});

test('any credits, asked about any days: the same is paid', () => {
  // A small generator with a fixed seed, so a failure can be repeated.
  let seed = 20261223;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const one = (list) => list[random(list.length)];
  const days = Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10));
  const places = [['provider', 'openai'], ['provider', 'xai'], ['account', 'openai'], ['source', 'openai/1'], ['project', 'harbor'], ['project', 'lantern']];
  for (let round = 0; round < 150; round++) {
    const credits = Array.from({ length: 2 + random(3) }, (_, i) => {
      const [scope, target] = one(places);
      const first = one(days);
      const period = one([null, { unit: 'month', every: 1, anchor: '2026-01-01' }, { unit: 'month', every: 1, anchor: '2026-01-17' }, { unit: 'week', every: 2, anchor: '2026-01-05' }]);
      return credit(scope, target, String(1 + random(60)), { id: i + 1, cadence: period, startsOn: random(3) ? first : null, endsOn: random(3) ? null : one(days.filter((d) => d >= first)) });
    });
    const charges = Array.from({ length: 5 + random(25) }, () => [one(days), one(['openai', 'xai']), String(one([5, 12, 30, -7, 3])), { project: one(['harbor', 'lantern', null]) }]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const asked = (from, to) => {
      const start = historyStart(credits, from);
      const cells = charges.filter(([day]) => day >= start && day <= to).map((c) => cell(...c));
      const use = applyCredits(cells, credits, { from, to });
      return { cells: cells.filter((c) => c.day >= from).map((c) => [c.day, c.provider, c.project, c.amount, c.covered]), use: new Map(use.map((u) => [`${u.credit} ${u.start}`, u.used])) };
    };
    const whole = asked(days[0], days.at(-1));
    const from = one(days);
    const part = asked(from, days.at(-1));
    assert.deepEqual(part.cells, whole.cells.filter(([day]) => day >= from), `round ${round}, from ${from}`);
    for (const [window, used] of part.use) assert.equal(used, whole.use.get(window), `round ${round}, ${window}`);
  }
});

test('a one-time credit runs across months until it is gone', () => {
  const once = credit('provider', 'anthropic', '100', { cadence: null, startsOn: '2026-11-15', endsOn: '2027-01-31' });
  const cells = [cell('2026-11-10', 'anthropic', '30'), cell('2026-11-20', 'anthropic', '70'), cell('2026-12-02', 'anthropic', '50')];
  assert.equal(historyStart([once], '2026-12-01'), '2026-11-15');
  const [use] = applyCredits(cells, [once], DECEMBER);
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['0', '70', '30']);
  assert.equal(toDecimal(use.left), '0');
});

test('a credit pays on its first day and on its last, and on no day around them', () => {
  const days = ['2026-12-09', '2026-12-10', '2026-12-20', '2026-12-21'];
  const paid = (more, range = DECEMBER) => {
    const cells = days.map((day) => cell(day, 'openai', '1'));
    const use = applyCredits(cells, [credit('provider', 'openai', '10', { startsOn: '2026-12-10', endsOn: '2026-12-20', ...more })], range);
    return [cells.map((c) => toDecimal(c.covered)).join(' '), use.map((u) => [u.start, u.end, toDecimal(u.left)])];
  };
  // $2 of $10 are used, whether the credit is there once or comes back every month.
  for (const cadence of [null, MONTHLY]) assert.deepEqual(paid({ cadence }), ['0 1 1 0', [['2026-12-10', '2026-12-20', '8']]]);
  // Asked about days it does not reach, it has nothing to say; about its first or last day, it has.
  for (const cadence of [null, MONTHLY]) {
    assert.deepEqual(paid({ cadence }, { from: '2026-12-01', to: '2026-12-09' })[1], []);
    assert.deepEqual(paid({ cadence }, { from: '2026-12-21', to: '2026-12-31' })[1], []);
    assert.equal(paid({ cadence }, { from: '2026-12-01', to: '2026-12-10' })[1].length, 1);
    assert.equal(paid({ cadence }, { from: '2026-12-20', to: '2026-12-31' })[1].length, 1);
  }
  // One day can be all there is of it.
  for (const cadence of [null, MONTHLY]) assert.equal(paid({ cadence, startsOn: '2026-12-10', endsOn: '2026-12-10' })[0], '0 1 0 0');
  // Without a first or last day it is always there.
  assert.deepEqual(paid({ cadence: null, startsOn: null, endsOn: null })[0], '1 1 1 1');
  assert.deepEqual(paid({ cadence: null, startsOn: null, endsOn: null }, { from: '2027-01-01', to: '2026-12-31' }), ['0 0 0 0', []], 'no days, no credit');
});

test('a changed amount applies from the next period, not back in time', () => {
  const raised = credit('provider', 'anthropic', '0', { amounts: [{ from: '2026-01-01', amount: parseAmount('20') }, { from: '2026-12-10', amount: parseAmount('50') }] });
  const cells = [cell('2026-12-20', 'anthropic', '60'), cell('2027-01-05', 'anthropic', '60')];
  applyCredits(cells, [raised], { from: '2026-12-01', to: '2027-01-31' });
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['20', '50']);
  // The order they were written down in does not matter, nor does a period before the first of them.
  applyCredits(cells, [{ ...raised, amounts: [...raised.amounts].reverse() }], { from: '2026-12-01', to: '2027-01-31' });
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['20', '50']);
  const late = [cell('2025-12-20', 'anthropic', '60')];
  applyCredits(late, [raised], { from: '2025-12-01', to: '2025-12-31' });
  assert.equal(toDecimal(late[0].covered), '20');
  // It began in the middle of a period. A change on a day before that is for the next period all the same.
  const inside = credit('provider', 'anthropic', '0', { startsOn: '2026-12-10', amounts: [{ from: '2026-01-01', amount: parseAmount('20') }, { from: '2026-12-05', amount: parseAmount('50') }] });
  applyCredits(cells, [inside], { from: '2026-12-01', to: '2027-01-31' });
  assert.deepEqual(cells.map((c) => toDecimal(c.covered)), ['20', '50']);
  applyCredits(late, [credit('provider', 'anthropic', '0', { amounts: [] })], { from: '2025-12-01', to: '2025-12-31' });
  assert.equal(toDecimal(late[0].covered), '0', 'no amount, nothing paid');
});

test('credit in one currency does not pay for charges in another, or for units', () => {
  const cells = [cell('2026-12-01', 'deepseek', '10', { unit: 'CNY' }), cell('2026-12-01', 'deepseek', '10', { unit: 'credits' })];
  applyCredits(cells, [credit('provider', 'deepseek', '50')], DECEMBER);
  assert.ok(cells.every((c) => c.covered === 0n));
});

test('three equal charges share a credit down to the last billionth', () => {
  const cells = [cell('2026-12-01', 'openai', '1'), cell('2026-12-01', 'openai', '1'), cell('2026-12-01', 'openai', '1')];
  applyCredits(cells, [credit('provider', 'openai', '1')], DECEMBER);
  assert.deepEqual(cells.map((c) => c.covered), [333333334n, 333333333n, 333333333n]);
  assert.equal(net(cells), '2');
});

test('how far back charges matter for what is left of a credit', () => {
  const from = '2026-12-10';
  const start = (...list) => historyStart(list.map((more) => credit('provider', 'x', '1', more)), from);
  assert.equal(start(), from, 'no credit');
  assert.equal(start({}), '2026-12-01', 'monthly: since the period began');
  assert.equal(start({ cadence: { unit: 'month', every: 1, anchor: '2026-01-18' } }), '2026-11-18');
  assert.equal(start({ cadence: null, startsOn: '2026-10-05' }), '2026-10-05', 'once: since it was given');
  assert.equal(start({ cadence: null, startsOn: '2026-12-20' }), from, 'one that is still to come');
  assert.equal(start({ cadence: null }), '0001-01-01', 'nobody knows since when');
  assert.equal(start({ endsOn: '2026-12-09' }), from, 'over the day before');
  assert.equal(start({ endsOn: from }), '2026-12-01', 'its last day still counts');
  assert.equal(start({ endsOn: '2026-12-09', cadence: null }), from);
  // The monthly one paid in November too, and what it paid was not left for the other.
  assert.equal(start({}, { cadence: null, startsOn: '2026-11-20' }, { cadence: null, startsOn: '2026-12-05' }), '2026-11-01', 'as far as they go together');
  assert.equal(start({}, { cadence: null, startsOn: '2026-11-20', target: 'y' }), '2026-11-20', 'two that never meet: the earlier of them');
  assert.equal(start({}, { cadence: null, startsOn: '2026-11-20', unit: 'EUR' }), '2026-11-20', 'nor in two currencies');
  assert.equal(historyStart([credit('provider', 'x', '1'), credit('account', 7, '1', { cadence: null, startsOn: '2026-11-20', place: { provider: 'y', account: 7 } })], from), '2026-11-20', 'an account of another provider');
  assert.equal(historyStart([credit('provider', 'x', '1'), credit('account', 7, '1', { cadence: null, startsOn: '2026-11-20', place: { provider: 'x', account: 7 } })], from), '2026-11-01', 'an account of this one');
  const uneven = [credit('provider', 'x', '1'), credit('provider', 'x', '1', { cadence: { unit: 'month', every: 1, anchor: '2026-01-18' } })];
  assert.equal(historyStart(uneven, from), '0001-01-01', 'two that never begin on one day: all there is');
  assert.equal(historyStart(uneven, from, '2026-09-05'), '2026-09-05', 'which is since the first charge');
  const always = credit('provider', 'x', '1', { cadence: null, startsOn: null });
  assert.equal(historyStart([always, credit('provider', 'x', '1', { cadence: { unit: 'week', every: 1, anchor: '2026-01-05' }, startsOn: null })], from, '2026-09-05'), '2026-09-05', 'not since the year 1');
  assert.equal(historyStart([always], from, '2026-12-24'), from, 'and never later than what was asked for');
});

test('when a credit renews or ends', () => {
  assert.deepEqual(nextReset(credit('provider', 'x', '1', { endsOn: '2027-03-31' }), '2026-12-22'), { on: '2027-01-01', renews: true });
  assert.deepEqual(nextReset(credit('provider', 'x', '1', { cadence: null, endsOn: '2027-01-31' }), '2026-12-22'), { on: '2027-02-01', renews: false });
  assert.deepEqual(nextReset(credit('provider', 'x', '1'), '2026-12-22'), { on: '2027-01-01', renews: true });
  assert.deepEqual(nextReset(credit('provider', 'x', '1', { endsOn: '2026-12-31' }), '2026-12-22'), { on: '2027-01-01', renews: false });
  assert.deepEqual(nextReset(credit('provider', 'x', '1', { cadence: null }), '2026-12-22'), { on: null, renews: false });
});
