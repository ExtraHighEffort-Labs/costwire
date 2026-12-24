import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceEntries, lastReading, lastReadings, placeholderSource, saveResult } from '../../src/store/ledger.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { createAccount } from '../../src/app/accounts.mjs';
import { fromParts, partsSql, toDecimal } from '../../src/engine/money.mjs';
import { testApp } from '../helpers/app.mjs';

const range = { from: '2026-12-01', to: '2026-12-10' };
const income = (day, amount, more = {}) => ({ day, source: null, type: 'income', unit: 'USD', amount, ...more });
const charge = (day, item, amount, more = {}) => ({ day, source: null, item, unit: 'USD', amount, ...more });

function shop() {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const id = app.store.write(() => createAccount(app, { provider: 'orbit', name: 'Shop' }));
  const save = (result, to = id) => saveResult(app.store, { id: to, provider: 'orbit' }, readResult(result, { range }), { now: app.now() });
  const days = () => app.store.all(`SELECT day, type, ${partsSql('amount')} FROM revenue_days ORDER BY day, type`).map((r) => [r.day, r.type, toDecimal(fromParts(r.whole, r.part))]);
  const lines = (more = '') => app.store.all(`SELECT day, item, origin, raw, basis, ${partsSql('amount')} FROM entries ${more} ORDER BY day, item, id`).map((r) => ({ day: r.day, item: r.item, amount: toDecimal(fromParts(r.whole, r.part)), origin: r.origin, raw: r.raw, basis: r.basis }));
  const corrections = () => app.store.all(`SELECT day, ${partsSql('before')}, after / 1000000000 AS whole2, after % 1000000000 AS part2 FROM revisions ORDER BY id`).map((r) => [r.day, toDecimal(fromParts(r.whole, r.part)), toDecimal(fromParts(r.whole2, r.part2))]);
  const known = () => app.store.all('SELECT day, state, reason FROM coverage ORDER BY day').map((r) => [r.day.slice(8), r.state, r.reason]);
  return { app, id, save, days, lines, corrections, known };
}

test('what an answer added, changed and took away is counted, and later changes are kept', () => {
  const { save, corrections } = shop();
  const memo = (amount) => charge('2026-12-02', 'Before discounts', amount, { kind: 'memo' });
  const first = { covered: [range], entries: [charge('2026-12-02', 'a', '10'), charge('2026-12-02', 'b', '5'), charge('2026-12-03', 'a', '7'), memo('100')] };
  assert.deepEqual(save(first), { added: 4, changed: 0, removed: 0, revised: 0, partialDays: 0 });
  assert.deepEqual(save(first), { added: 0, changed: 0, removed: 0, revised: 0, partialDays: 0 });
  // b costs a dollar more, the 3rd is withdrawn, the 4th is new. The memo changes no total.
  const second = { covered: [range], entries: [charge('2026-12-02', 'a', '10'), charge('2026-12-02', 'b', '6'), charge('2026-12-04', 'c', '1'), memo('50')] };
  assert.deepEqual(save(second), { added: 1, changed: 2, removed: 1, revised: 3, partialDays: 0 });
  assert.deepEqual(corrections().sort(), [['2026-12-02', '15', '16'], ['2026-12-03', '7', '0'], ['2026-12-04', '0', '1']]);
  // The same amount under other names is no correction.
  assert.deepEqual(save({ ...second, entries: [charge('2026-12-02', 'a and b', '16'), charge('2026-12-04', 'c', '1'), memo('10')] }), { added: 1, changed: 1, removed: 2, revised: 0, partialDays: 0 });
  assert.equal(corrections().length, 3);
  assert.deepEqual(save({ covered: [{ from: '2026-12-09', to: '2026-12-10', state: 'partial', reason: 'truncated' }], entries: [] }).partialDays, 1, 'the 9th was read in full before, the 10th is not over');
});

test('how well a day of another account is known makes no difference', () => {
  for (const other of ['before', 'after']) {
    const { app, id, save, corrections } = shop();
    const more = () => app.store.write(() => createAccount(app, { provider: 'orbit', name: 'Other' }));
    const answer = (amount) => ({ covered: [range], entries: [charge('2026-12-02', 'a', amount)] });
    const cut = { covered: [{ ...range, state: 'partial', reason: 'truncated' }], entries: [] };
    if (other === 'before') save(cut, more());
    save(answer('10'), id);
    if (other === 'after') save(cut, more());
    save(answer('12'), id);
    assert.deepEqual(corrections(), [['2026-12-02', '10', '12']], other);
  }
});

test('a line the provider confirms is the provider\'s from then on, and there is one of it', () => {
  const { app, id, save, lines } = shop();
  const source = app.store.write(() => placeholderSource(app.store, id, app.now()));
  const old = (origin) => app.store.write(() => app.store.insert('entries', { account_id: id, source_id: source, day: '2026-12-02', item: 'a', unit: 'USD', amount: 10_000_000_000n, kind: 'usage', class: 'reported', origin }));
  old('legacy');
  old('legacy');
  const outcome = save({ covered: [range], entries: [charge('2026-12-02', 'a', '10')] });
  assert.deepEqual(lines(), [{ day: '2026-12-02', item: 'a', amount: '10', origin: 'api', raw: null, basis: null }]);
  assert.deepEqual([outcome.added, outcome.changed, outcome.removed], [0, 0, 1]);
});

test('what a charge was calculated from is brought up to date, although the amount stays the same', () => {
  const { save, lines } = shop();
  const answer = (amount, basis) => ({ covered: [range], entries: [charge('2026-12-02', 'a', amount, { basis })] });
  const now = () => lines().map((l) => [l.amount, l.raw, l.basis]);
  // CostWire keeps billionths. What the provider wrote beyond them is kept as text.
  save(answer('1.0000000001'));
  assert.deepEqual(now(), [['1', '1.0000000001', null]]);
  assert.equal(save(answer('1.0000000002')).changed, 0);
  assert.deepEqual(now(), [['1', '1.0000000002', null]]);
  save(answer('1', { quantity: 2, price: '0.50' }));
  assert.deepEqual(now(), [['1', null, '{"quantity":2,"price":"0.50"}']]);
  save(answer('1', { quantity: 4, price: '0.25' }));
  assert.deepEqual(now(), [['1', null, '{"quantity":4,"price":"0.25"}']]);
});

test('a day that was cut short in one part of an answer is not complete because of another part', () => {
  const cut = { from: '2026-12-01', to: '2026-12-03', state: 'partial', reason: 'truncated' };
  const full = { from: '2026-12-02', to: '2026-12-04' };
  for (const covered of [[cut, full], [full, cut]]) {
    const { save, known } = shop();
    save({ covered, entries: [] });
    assert.deepEqual(known(), [['01', 'partial', 'truncated'], ['02', 'partial', 'truncated'], ['03', 'partial', 'truncated'], ['04', 'complete', null]]);
  }
});

test('a line that cannot be read marks its own day', () => {
  const { save, known } = shop();
  const covered = [{ from: '2026-12-01', to: '2026-12-02' }];
  save({ covered, entries: [charge('2026-12-02', 'a', 'a lot'), charge('2026-11-30', 'c', 'free')] });
  assert.deepEqual(known(), [['01', 'complete', null], ['02', 'partial', 'unreadable']]);
});

test('a charge without a readable day can belong to any of them, so none is known in full and nothing is thrown away', () => {
  const { save, known, lines } = shop();
  const covered = [{ from: '2026-12-01', to: '2026-12-02' }];
  save({ covered, entries: [charge('2026-12-01', 'a', '4')] });
  // The provider writes its days in another way from now on.
  save({ covered: [{ from: '2026-12-01', to: '2026-12-03' }], entries: [charge('Dec 1, 2026', 'a', '4'), charge('2026-12-03', 'b', '1')] });
  assert.deepEqual(lines().map((l) => [l.day, l.amount]), [['2026-12-01', '4'], ['2026-12-03', '1']]);
  assert.deepEqual(known(), [['01', 'complete', null], ['02', 'complete', null], ['03', 'partial', 'unreadable']]);
});

const sourcesOf = (app) => app.store.all("SELECT ref, name, detail FROM sources WHERE kind <> 'none' ORDER BY id").map((s) => [s.ref, s.name, JSON.parse(s.detail)]);

test('when the ids cannot be read, a name means the source that had it, and nothing changes hands', () => {
  const { app, save } = shop();
  const day = (date, id) => ({ covered: [{ from: date, to: date }], entries: [{ ...charge(date, 'a', '1'), source: { kind: 'project', id } }] });
  const withId = { kind: 'project', id: 'p-1', name: 'Harbor', environment: 'staging' };
  const byName = { kind: 'project', id: 'Harbor', name: 'Harbor', byName: true };
  save({ ...day('2026-12-01', 'p-1'), sources: [withId] });
  save({ ...day('2026-12-02', 'Harbor'), sources: [byName] });
  save({ ...day('2026-12-03', 'p-1'), sources: [withId] });
  assert.deepEqual(sourcesOf(app), [['p-1', 'Harbor', { environment: 'staging' }]]);
  assert.equal(app.store.get('SELECT COUNT(DISTINCT source_id) AS n FROM entries').n, 1);
  // Another kind of thing with the same name is another thing.
  save({ ...day('2026-12-04', 'p-1'), sources: [withId, { ...byName, kind: 'team' }] });
  assert.deepEqual(sourcesOf(app).at(-1), ['Harbor', 'Harbor', { byName: true }]);
});

test('a name from before a project was renamed still means that project', () => {
  const { app, save, lines } = shop();
  const by = (date, id, amount) => ({ ...charge(date, 'a', amount), source: { kind: 'project', id } });
  const byName = (name) => ({ kind: 'project', id: name, name, byName: true });
  save({ covered: [range], entries: [by('2026-12-01', 'p-1', '1')], sources: [{ kind: 'project', id: 'p-1', name: 'Harbor' }] });
  // The list has the new name, and the bill the old one for the days before. On the 2nd it has both.
  const both = { covered: [range], entries: [by('2026-12-01', 'Harbor', '1'), by('2026-12-02', 'Harbor', '2'), by('2026-12-02', 'p-1', '4')], sources: [{ kind: 'project', id: 'p-1', name: 'Marina' }, byName('Harbor')] };
  save(both);
  assert.deepEqual(sourcesOf(app), [['p-1', 'Marina', {}]]);
  assert.deepEqual(lines().map((l) => [l.day, l.amount]), [['2026-12-01', '1'], ['2026-12-02', '6']]);
  assert.deepEqual(save(both), { added: 0, changed: 0, removed: 0, revised: 0, partialDays: 0 });
  // Somebody else has the name now: it means them.
  save({ covered: [range], entries: [by('2026-12-03', 'p-2', '8')], sources: [{ kind: 'project', id: 'p-2', name: 'Harbor' }] });
  save({ covered: [range], entries: [by('2026-12-03', 'Harbor', '8')], sources: [byName('Harbor')] });
  assert.deepEqual(app.store.all('SELECT s.ref, COUNT(*) AS n FROM entries e JOIN sources s ON s.id = e.source_id GROUP BY s.ref').map((r) => [r.ref, r.n]), [['p-2', 1]]);
});

test('a saved fee stays when the answer cannot have it any more, and only then', () => {
  const by = (id, day, item, amount, more = {}) => ({ ...charge(day, item, amount, more), source: { kind: 'domain', id } });
  const fee = { kind: 'fee' };
  const first = [by('one', '2026-12-02', 'Pro', '25', fee), by('two', '2026-12-02', 'Pro', '25', fee), by('one', '2026-12-02', 'Requests', '3'), by('one', '2026-12-03', 'Support', '100', { kind: 'purchase' })];
  const start = () => {
    const one = shop();
    one.save({ covered: [range], entries: first });
    return one;
  };
  // The plan of "one" has ended. "two" has another plan, and that says all there is about its day.
  const later = { covered: [range], entries: [by('two', '2026-12-02', 'Business', '250', fee)] };
  const kept = start();
  kept.save({ ...later, keeps: ['fee'] });
  assert.deepEqual(kept.lines().map((l) => [l.item, l.amount]), [['Business', '250'], ['Pro', '25']]);
  assert.deepEqual(kept.corrections(), [['2026-12-02', '28', '250'], ['2026-12-03', '100', '0']], 'what stays is no correction');
  const all = start();
  all.save({ ...later, keeps: ['fee', 'purchase'] });
  assert.deepEqual(all.lines().map((l) => [l.item, l.amount]), [['Business', '250'], ['Pro', '25'], ['Support', '100']]);
  const none = start();
  none.save(later);
  assert.deepEqual(none.lines().map((l) => l.item), ['Business']);
  // A payment that failed after all: a charge of 0 says that there was none. It makes no line of its own.
  const failed = start();
  failed.save({ covered: [range], entries: [by('one', '2026-12-02', 'Pro', '0', fee), by('three', '2026-12-02', 'Pro', '0', fee)], keeps: ['fee', 'purchase'] });
  assert.deepEqual(failed.lines().map((l) => [l.item, l.amount]), [['Pro', '25'], ['Support', '100']]);
  assert.deepEqual(sourcesOf(failed.app).map(([ref]) => ref), ['one', 'two'], 'no source for what cost nothing');
  // What a file said gives way to the provider, as always.
  const file = start();
  file.app.store.write(() => file.app.store.run("UPDATE entries SET origin = 'import'"));
  file.save({ ...later, keeps: ['fee', 'purchase'] });
  assert.deepEqual(file.lines().map((l) => l.item), ['Business']);
  assert.throws(() => readResult({ keeps: ['rent'] }, { range }), /unknown kind: rent/);
});

test('a source that was known by name first gets its id when it is read, once', () => {
  const { app, save } = shop();
  const day = (date, id) => ({ covered: [{ from: date, to: date }], entries: [{ ...charge(date, 'a', '1'), source: { kind: 'project', id } }] });
  const byName = { kind: 'project', id: 'Harbor', name: 'Harbor', byName: true };
  save({ ...day('2026-12-01', 'Harbor'), sources: [byName] });
  save({ ...day('2026-12-02', 'Harbor'), sources: [byName] });
  assert.deepEqual(sourcesOf(app), [['Harbor', 'Harbor', { byName: true }]]);
  save({ ...day('2026-12-03', 'p-1'), sources: [{ kind: 'project', id: 'p-1', name: 'Harbor' }] });
  assert.deepEqual(sourcesOf(app), [['p-1', 'Harbor', {}]]);
  // The next one of the same name is somebody else.
  save({ ...day('2026-12-04', 'p-2'), sources: [{ kind: 'project', id: 'p-2', name: 'Harbor' }] });
  assert.deepEqual(sourcesOf(app).map(([ref]) => ref), ['p-1', 'p-2']);
});

test('a provider that forgets who spent something does not undo what was known', () => {
  const by = (id, amount, day = '2026-12-02', more = {}) => ({ ...charge(day, 'a', amount), source: id ? { kind: 'project', id } : null, ...more });
  const who = (app) => app.store.all(`SELECT e.day, s.ref, e.item, ${partsSql('e.amount')} FROM entries e JOIN sources s ON s.id = e.source_id ORDER BY e.day, s.ref, e.item`).map((r) => [r.day.slice(8), r.ref, toDecimal(fromParts(r.whole, r.part))]);
  const said = (entries, save) => save({ covered: [range], entries });

  const first = shop();
  said([by('p1', '3'), by('p2', '4'), by('p2', '1', '2026-12-03'), by('p2', '6', '2026-12-10')], first.save);
  // p2 was deleted. The bill of the 2nd is the same, that of the 3rd is not, and the 10th is not over.
  said([by('p1', '3'), by(null, '4'), by(null, '2', '2026-12-03'), by(null, '6', '2026-12-10')], first.save);
  assert.deepEqual(who(first.app), [['02', 'p1', '3'], ['02', 'p2', '4'], ['03', '', '2'], ['10', '', '6']]);
  assert.deepEqual(first.corrections(), [['2026-12-03', '1', '2']]);

  // The other way round, and between sources that are named, the provider has the last word.
  const second = shop();
  said([by(null, '4'), by('p1', '5', '2026-12-03')], second.save);
  said([by('p2', '4'), by('p2', '5', '2026-12-03')], second.save);
  assert.deepEqual(who(second.app), [['02', 'p2', '4'], ['03', 'p2', '5']]);

  // Two currencies on a day: what one gained does not excuse the other.
  const third = shop();
  const euro = { unit: 'EUR' };
  said([by('p1', '4'), by(null, '7', '2026-12-02', euro)], third.save);
  said([by(null, '4'), by('p1', '7', '2026-12-02', euro)], third.save);
  assert.deepEqual(who(third.app), [['02', '', '4'], ['02', 'p1', '7']]);
});

test('revenue is replaced for the days that were read, and only for those', () => {
  const { save, days } = shop();
  save({ covered: [range], revenue: [income('2026-12-01', '10'), income('2026-12-03', '20'), income('2026-12-05', '30')] });
  // The second answer leaves December 2 to 4 out. What is known about them stays.
  save({ covered: [{ from: '2026-12-01', to: '2026-12-01' }, { from: '2026-12-05', to: '2026-12-10' }], revenue: [income('2026-12-05', '31')] });
  assert.deepEqual(days(), [['2026-12-03', 'income', '20'], ['2026-12-05', 'income', '31']]);
});

test('revenue the provider takes back is gone, and that of another account is not', () => {
  const { app, save, days } = shop();
  const other = app.store.write(() => createAccount(app, { provider: 'orbit', name: 'Other shop' }));
  save({ covered: [range], revenue: [income('2026-12-02', '7')] }, other);
  save({ covered: [range], revenue: [income('2026-12-03', '10')] });
  save({ covered: [range] });
  assert.deepEqual(days(), [['2026-12-02', 'income', '7']]);
});

test('an answer that was cut short does not replace revenue that was read in full', () => {
  const { save, days } = shop();
  save({ covered: [range], revenue: [income('2026-12-02', '10'), income('2026-12-02', '1', { type: 'fee' })] });
  save({ covered: [{ ...range, state: 'partial', reason: 'truncated' }], revenue: [income('2026-12-02', '4')] });
  assert.deepEqual(days(), [['2026-12-02', 'fee', '1'], ['2026-12-02', 'income', '10']]);
});

test('an adapter that returns revenue for a day it did not read is stopped', () => {
  const { save } = shop();
  assert.throws(() => save({ covered: [{ from: '2026-12-01', to: '2026-12-02' }], revenue: [income('2026-12-05', '1')] }), /outside the days/);
});

/** An account with a balance, read at moments in December. A balance is [currency, amount, more]. */
function purse() {
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  const add = (name) => app.store.write(() => createAccount(app, { provider: 'wallet', name }));
  const id = add('Purse');
  const read = (when, balances, { account = id, entries = [], events = [], measured = true } = {}) => {
    app.at(`2026-12-${when}Z`);
    const range = { from: '2026-12-01', to: `2026-12-${when.slice(0, 2)}` };
    const readings = balances.map(([unit, amount, more]) => ({ unit, amount, ...more }));
    return saveResult(app.store, { id: account, provider: 'wallet' }, readResult({ readings, events, entries, covered: entries.length ? [range] : [], spendFromBalance: measured }, { range }), { now: app.now() });
  };
  const spent = () => app.store.all(`SELECT day, origin, class, ${partsSql('amount')} FROM entries WHERE account_id = ? ORDER BY day, origin`, id).map((r) => [r.day.slice(8), r.origin, r.class, toDecimal(fromParts(r.whole, r.part))]);
  const left = (account = id) => lastReadings(app.store, account).map((r) => [r.unit, toDecimal(r.balance)]);
  return { app, id, add, read, spent, left };
}
const usd = (amount, more) => [['USD', amount, more]];

test('a balance next to a bill is never counted on top of it', () => {
  const { read, spent, left } = purse();
  read('02T00:00', usd('20'), { measured: false });
  read('03T00:00', usd('15'), { measured: false, entries: [charge('2026-12-02', 'a', '5')] });
  assert.deepEqual(spent(), [['02', 'api', 'reported', '5']]);
  assert.deepEqual(left(), [['USD', '15']]);
});

test('what a balance says about spend is counted like any other change', () => {
  const { read, spent } = purse();
  const outcome = (...args) => { const { added, changed, removed, partialDays } = read(...args); return { added, changed, removed, partialDays }; };
  assert.deepEqual(outcome('01T00:00', usd('20')), { added: 0, changed: 0, removed: 0, partialDays: 0 });
  assert.deepEqual(outcome('02T00:00', usd('15')), { added: 1, changed: 0, removed: 0, partialDays: 0 });
  assert.deepEqual(outcome('02T12:00', usd('25')), { added: 0, changed: 0, removed: 0, partialDays: 1 }, '$10 more, and nobody said why');
  assert.deepEqual(outcome('02T18:00', usd('20')), { added: 1, changed: 0, removed: 0, partialDays: 1 });
  assert.deepEqual(outcome('02T20:00', usd('18')), { added: 0, changed: 1, removed: 0, partialDays: 1 });
  assert.deepEqual(spent(), [['01', 'balance', 'estimated', '5'], ['02', 'balance', 'incomplete', '7']]);
  // The provider lists the top-up: $12. So $2 were spent before noon, and the day is known.
  const events = [{ id: 't1', at: '2026-12-02T06:00:00Z', kind: 'top_up', amount: '12', unit: 'USD' }];
  assert.deepEqual(outcome('02T21:00', usd('18'), { events }), { added: 1, changed: 0, removed: 1, partialDays: 0 });
  assert.deepEqual(spent(), [['01', 'balance', 'estimated', '5'], ['02', 'balance', 'estimated', '9']]);
  assert.deepEqual(outcome('02T22:00', usd('18'), { events }), { added: 0, changed: 0, removed: 0, partialDays: 0 }, 'listed again, it is the same top-up');
});

test('a top-up the provider lists a week later settles the day it was made on', () => {
  const { read, spent } = purse();
  [['01T00:00', '10'], ['02T00:00', '8'], ['03T00:00', '25'], ['04T00:00', '24'], ['09T00:00', '19']].forEach(([when, amount]) => read(when, usd(amount)));
  assert.deepEqual(spent().slice(0, 2), [['01', 'balance', 'estimated', '2'], ['03', 'balance', 'estimated', '1']], 'on the 2nd it went up, and nobody said why');
  read('10T00:00', usd('18'), { events: [{ id: 't1', at: '2026-12-02T10:00:00Z', kind: 'top_up', amount: '20', unit: 'USD' }] });
  assert.deepEqual(spent().slice(0, 3), [['01', 'balance', 'estimated', '2'], ['02', 'balance', 'estimated', '3'], ['03', 'balance', 'estimated', '1']]);
});

test('a wallet that was never used says nothing, and one that ran empty does', () => {
  const { add, read, left } = purse();
  // Another account uses yuan. That makes no difference here.
  const other = add('Other');
  read('01T00:00', [['USD', '0'], ['CNY', '5']], { account: other });
  assert.deepEqual(left(other), [['CNY', '5']]);
  read('01T00:00', [['USD', '5'], ['CNY', '0']]);
  assert.deepEqual(left(), [['USD', '5']]);
  read('02T00:00', [['USD', '0'], ['CNY', '0']]);
  assert.deepEqual(left(), [['USD', '0']]);
  read('03T00:00', [['USD', '0'], ['CNY', '7']]);
  assert.deepEqual(left(), [['CNY', '7'], ['USD', '0']]);
  read('04T00:00', [['USD', '0'], ['CNY', '0']]);
  assert.deepEqual(left(), [['CNY', '0'], ['USD', '0']]);
  // Nothing in any of them: the first one says so. Where the rest is billed, an empty one is the usual thing.
  const empty = add('Empty');
  read('04T00:00', [['USD', '0'], ['CNY', '0']], { account: empty });
  assert.deepEqual(left(empty), [['USD', '0']]);
  const billed = add('Billed');
  read('04T00:00', usd('0', { after: 'billed' }), { account: billed });
  assert.deepEqual(left(billed), []);
  read('05T00:00', usd('3', { after: 'billed' }), { account: billed });
  read('06T00:00', usd('0', { after: 'billed' }), { account: billed });
  assert.deepEqual(left(billed), [['USD', '0']]);
});

test('what is left is what was read last', () => {
  const { app, id, read } = purse();
  for (const [when, amount] of [['01T00:00', '30'], ['02T00:00', '10'], ['03T00:00', '20'], ['03T00:00', '19']]) read(when, usd(amount));
  const last = lastReading(app.store, id, 'USD');
  assert.deepEqual([last.at, toDecimal(last.balance)], ['2026-12-03T00:00:00.000Z', '19'], 'also when two were read at the same moment');
  assert.equal(lastReading(app.store, id, 'EUR'), null);
});

test('a balance that did not move is one reading that lasts, unless something else changed', () => {
  const { app, id, read } = purse();
  const rows = () => app.store.all(`SELECT at, until, legacy, ${partsSql('balance')} FROM readings WHERE account_id = ? ORDER BY id`, id).map((r) => [r.at.slice(8, 13), r.until.slice(8, 13), toDecimal(fromParts(r.whole, r.part))]);
  const days = () => app.store.all('SELECT day, state FROM coverage WHERE account_id = ? ORDER BY day', id).map((r) => [r.day.slice(8), r.state]);
  for (const when of ['01T00:00', '01T12:00', '03T00:00']) read(when, usd('10'));
  assert.deepEqual(rows(), [['01T00', '03T00', '10']], 'noon to midnight are 36 hours, and that is close enough');
  assert.deepEqual(days(), [['01', 'complete'], ['02', 'complete'], ['03', 'complete']]);
  // An hour more, and it could have moved in between: nothing was spent, as far as anybody knows.
  read('04T13:00', usd('10'));
  assert.deepEqual(rows(), [['01T00', '03T00', '10'], ['04T13', '04T13', '10']]);
  assert.deepEqual(days().slice(2), [['03', 'spread'], ['04', 'spread']]);
  // The same amount, but $2 of it are a gift now.
  read('04T14:00', usd('10', { parts: { toppedUp: '8', granted: '2' } }));
  read('04T15:00', usd('10', { parts: { toppedUp: '8', granted: '2' } }));
  assert.deepEqual(rows().slice(1), [['04T13', '04T13', '10'], ['04T14', '04T15', '10']]);
  // What 0.1.0 read stays what 0.1.0 read.
  app.store.write(() => app.store.run('UPDATE readings SET legacy = 1'));
  read('04T16:00', usd('10', { parts: { toppedUp: '8', granted: '2' } }));
  assert.deepEqual(rows().slice(2), [['04T14', '04T15', '10'], ['04T16', '04T16', '10']]);
});

test('a day is known as well as the balance that is known worst', () => {
  for (const [good, bad] of [['USD', 'CNY'], ['CNY', 'USD']]) {
    const { app, id, read } = purse();
    const days = () => app.store.all('SELECT day, state, reason, known_ms FROM coverage WHERE account_id = ? ORDER BY day', id).map((r) => [r.day.slice(8), r.state, r.reason, r.known_ms === null ? null : r.known_ms / 3_600_000]);
    read('01T00:00', [[good, '10'], [bad, '10']]);
    read('02T00:00', [[good, '8'], [bad, '9']]);
    read('02T06:00', [[good, '8'], [bad, '8']]);
    read('03T00:00', [[good, '7'], [bad, '30']]);
    // On the 2nd one of them went up after six in the morning, and nobody said why.
    assert.deepEqual(days(), [['01', 'complete', null, null], ['02', 'partial', 'top_up', 6], ['03', 'complete', null, null]], bad);
    // One is left out for a while. What it lost in 40 hours is divided over them, and the days say so.
    read('03T20:00', [[good, '7']]);
    read('04T16:00', [[good, '6'], [bad, '25']]);
    assert.deepEqual(days().slice(2), [['03', 'spread', null, null], ['04', 'spread', null, null]], bad);
  }
});

test('what a gift from the provider paid for is a credit, not spend', () => {
  const { app, id, read } = purse();
  const wallet = (toppedUp, granted) => [['USD', String(toppedUp + granted), { parts: { toppedUp: String(toppedUp), granted: String(granted) } }]];
  const lines = () => app.store.all(`SELECT day, kind, item, ${partsSql('amount')} FROM entries WHERE account_id = ? ORDER BY day, kind DESC`, id).map((r) => [r.day.slice(8), r.kind, toDecimal(fromParts(r.whole, r.part))]);
  // $3 used on the 1st, all of it from the gift. On the 2nd the last $2 of the gift and $1 of the owner's.
  read('01T00:00', wallet(10, 5));
  read('02T00:00', wallet(10, 2));
  read('03T00:00', wallet(9, 0));
  assert.deepEqual(lines(), [['01', 'usage', '3'], ['01', 'credit', '-3'], ['02', 'usage', '3'], ['02', 'credit', '-2']]);
  assert.equal(app.store.get("SELECT COUNT(*) AS n FROM entries WHERE item = 'Granted credit used'").n, 2);
});

test('every entry about a balance is listed with what became of it, the latest first', () => {
  const { app, id, read } = purse();
  const top = (ref, at, amount) => ({ id: ref, at: `2026-12-${at}Z`, kind: 'top_up', amount, unit: 'USD' });
  read('01T00:00', usd('10'));
  read('02T00:00', usd('9'));
  read('03T00:00', usd('28'), { events: [top('t1', '02T10:00:00', '20')] });
  for (const [when, left] of [['04', '27'], ['05', '26'], ['06', '25'], ['07', '24'], ['08', '23']]) read(`${when}T00:00`, usd(left));
  read('09T00:00', usd('27'), { events: [top('t2', '08T10:00:00', '5'), top('t3', '08T10:00:00', '0.50')] });
  const listed = () => balanceEntries(app.store, id).map((e) => [e.at.slice(8, 13), toDecimal(e.amount), e.fate]);
  assert.deepEqual(listed().map((e) => e[2]), [null, null, null], 'where the bill says what was spent, nothing becomes of them');
  app.store.write(() => app.store.run(`UPDATE account_sync SET state = '{"measured":true}' WHERE account_id = ?`, id));
  assert.deepEqual(listed(), [['08T10', '0.5', 'counted'], ['08T10', '5', 'counted'], ['02T10', '20', 'counted']]);
});
