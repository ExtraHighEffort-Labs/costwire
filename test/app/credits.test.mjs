import test from 'node:test';
import assert from 'node:assert/strict';
import { createCredit, deleteCredit, listCredits, removeAmount, updateCredit } from '../../src/app/credits.mjs';
import { createProject, matchProjects } from '../../src/app/projects.mjs';
import { spend } from '../../src/app/spend.mjs';
import { charge, daily, plainly, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

/** December 10th: Harbor cost $18 in usage, Lantern $6. */
const setup = async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: [...daily('2026-12-01', '2026-12-09', 'p1', '2'), charge('2026-12-02', 'p2', '6')] } });
  matchProjects(app);
  return app;
};
const refused = (field, message) => ({ name: 'UserError', field, ...(message ? { message } : {}) });
const only = (app, uid) => plainly(listCredits(app)).find((c) => c.uid === uid);

test('credits say what is used, what is left and when they renew', async () => {
  const app = await setup();
  const { credit } = createCredit(app, { scope: 'provider', target: 'orbit', amount: '30', unit: 'USD', startsOn: '2026-12-01' });
  let [c] = plainly(listCredits(app));
  assert.deepEqual([c.name, c.used, c.left, c.expectedUse, c.resetsOn, c.window, c.listedByProvider], ['Orbit credit', '24', '6', '30', '2027-01-01', { from: '2026-12-01', to: '2026-12-31' }, false]);
  updateCredit(app, credit, { amount: '40', from: '2027-01-01' });
  assert.equal(plainly(listCredits(app))[0].amount, '30', 'the new amount starts with the next period');
  assert.equal(plainly(listCredits(app.at('2027-01-02T00:00:00Z')))[0].amount, '40');
  app.at('2026-12-10T12:00:00Z');
  updateCredit(app, credit, { period: 'once', endsOn: '2026-12-20' });
  [c] = plainly(listCredits(app));
  assert.deepEqual([c.period, c.resetsOn, c.lastDay, c.used], [null, null, '2026-12-20', '24']);
  deleteCredit(app, credit);
  assert.deepEqual(listCredits(app), []);
  assert.throws(() => createCredit(app, { scope: 'provider', target: 'nobody', amount: '1' }), { field: 'target' });
});

test('a provider that lists credits itself is pointed out', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-12-02', 'p1', '6'), charge('2026-12-02', 'p1', '-2', { kind: 'credit', item: 'Promotion' })] } });
  createCredit(app, { scope: 'account', target: app.uids.a, amount: '30', unit: 'USD' });
  assert.equal(listCredits(app)[0].listedByProvider, true);
});

test('a credit belongs to a provider, an account, a project or a source, and says which', async () => {
  const app = await setup();
  const [harbor, source] = [uidOf(app, 'Harbor'), String(sourceId(app, 'p2'))];
  const add = (scope, target, more) => only(app, createCredit(app, { scope, target, amount: '1', unit: 'USD', startsOn: '2026-12-01', ...more }).credit);
  const about = (c) => [c.scope, c.target, c.targetName, c.provider, c.name];
  assert.deepEqual(about(add('provider', 'orbit')), ['provider', 'orbit', 'Orbit', 'orbit', 'Orbit credit']);
  assert.deepEqual(about(add('account', app.uids.a)), ['account', app.uids.a, 'Studio', 'orbit', 'Studio credit']);
  assert.deepEqual(about(add('project', harbor)), ['project', harbor, 'Harbor', null, 'Harbor credit']);
  assert.deepEqual(about(add('source', source, { name: 'Lantern only' })), ['source', source, 'Lantern', 'orbit', 'Lantern only']);
  assert.equal(add('project', harbor, { name: 'x'.repeat(120) }).name.length, 120);
  assert.deepEqual(plainly(listCredits(app)).slice(0, 4).map((c) => [c.used, c.left]), [['1', '0'], ['1', '0'], ['1', '0'], ['1', '0']], 'each of them pays for something of its own');
  // Without a scope it is for one account.
  assert.equal(only(app, createCredit(app, { target: app.uids.a, amount: '1' }).credit).scope, 'account');

  const bad = (input, field, message) => assert.throws(() => createCredit(app, { scope: 'account', target: app.uids.a, amount: '1', ...input }), refused(field, message), JSON.stringify(input));
  bad({ scope: 'provider', target: 'nobody' }, 'target', 'Choose the provider this credit applies to.');
  bad({ scope: 'account', target: 'acc_none' }, 'target', 'Choose the account this credit applies to.');
  bad({ target: undefined }, 'target', 'Choose the account this credit applies to.');
  bad({ scope: 'project', target: app.uids.a }, 'target', 'Choose the project this credit applies to.');
  bad({ scope: 'source', target: '999' }, 'target', 'Choose the source this credit applies to.');
  bad({ scope: 'source', target: 'Lantern' }, 'target', 'Choose the source this credit applies to.');
  bad({ scope: 'planet' }, 'scope');
  bad({ amount: '-1' }, 'amount');
  bad({ period: 'fortnight' }, 'period');
  bad({ startsOn: '2026-12-02', endsOn: '2026-12-01' }, 'endsOn', 'It ends before it starts.');
  assert.equal(add('account', app.uids.a, { startsOn: '2026-12-02', endsOn: '2026-12-02' }).used, '1', 'one day is long enough');
  assert.throws(() => updateCredit(app, 'crd_none', { name: 'x' }), { message: /This credit/ });

  // What a credit was for can be gone.
  const lost = createProject(app, { name: 'Lost' }).project;
  const { credit } = createCredit(app, { scope: 'project', target: lost, amount: '1' });
  app.store.write(() => app.store.run('DELETE FROM projects WHERE uid = ?', lost));
  assert.deepEqual(about(only(app, credit)).slice(1, 4), [null, 'Something that was deleted', null]);
});

test('a source without a name is called by its id', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [{ kind: 'project', id: 'p9' }], entries: [charge('2026-12-02', 'p9', '6')] } });
  const { credit } = createCredit(app, { scope: 'source', target: String(sourceId(app, 'p9')), amount: '2' });
  assert.deepEqual([only(app, credit).name, only(app, credit).targetName], ['p9 credit', 'p9']);
});

test('a change to a credit is that change and nothing else', async () => {
  const app = await setup();
  const { credit } = createCredit(app, { scope: 'account', target: app.uids.a, name: 'Partner', amount: '30', unit: 'USD', period: 'month', every: 2, startsOn: '2026-11-18', endsOn: '2027-06-30', note: 'From the program' });
  const other = createCredit(app, { scope: 'provider', target: 'orbit', name: 'Other', amount: '5', unit: 'USD', startsOn: '2026-12-01' }).credit;
  const fields = (uid) => { const c = only(app, uid); return { scope: c.scope, target: c.target, name: c.name, unit: c.unit, period: c.period, every: c.every, startsOn: c.startsOn, endsOn: c.endsOn, note: c.note, amounts: c.amounts, window: c.window }; };
  let now = fields(credit);
  const rest = fields(other);
  // Every two months from the 18th of November.
  assert.deepEqual(now, { scope: 'account', target: app.uids.a, name: 'Partner', unit: 'USD', period: 'month', every: 2, startsOn: '2026-11-18', endsOn: '2027-06-30', note: 'From the program', amounts: [{ from: '2026-11-18', amount: '30' }], window: { from: '2026-11-18', to: '2027-01-17' } });
  const harbor = uidOf(app, 'Harbor');
  for (const [change, result] of [
    [{ name: 'Startup' }, { name: 'Startup' }],
    [{ name: '' }, { name: 'Startup credit' }],
    [{ note: '' }, { note: '' }],
    [{ unit: 'EUR' }, { unit: 'EUR' }],
    [{ unit: 'credits' }, { unit: 'credits' }],
    [{ every: 1 }, { every: 1, window: { from: '2026-11-18', to: '2026-12-17' } }],
    [{ period: 'year' }, { period: 'year', window: { from: '2026-11-18', to: '2027-06-30' } }],
    [{ endsOn: null }, { endsOn: null, window: { from: '2026-11-18', to: '2027-11-17' } }],
    [{ endsOn: '2027-03-31' }, { endsOn: '2027-03-31', window: { from: '2026-11-18', to: '2027-03-31' } }],
    // It renews on the day it began.
    [{ period: 'month' }, { period: 'month', window: { from: '2026-11-18', to: '2026-12-17' } }],
    [{ startsOn: '2026-11-05' }, { startsOn: '2026-11-05', amounts: [{ from: '2026-11-05', amount: '30' }], window: { from: '2026-12-05', to: '2027-01-04' } }],
    // Always there: a calendar month, and the first amount from the beginning on.
    [{ startsOn: null }, { startsOn: null, amounts: [{ from: '2000-01-01', amount: '30' }], window: { from: '2026-12-01', to: '2026-12-31' } }],
    [{ target: harbor, scope: 'project' }, { target: harbor, scope: 'project' }],
    [{ amount: '31' }, { amounts: [{ from: '2000-01-01', amount: '31' }] }],
    [{ period: null }, { period: null, every: null, window: { from: null, to: '2027-03-31' } }],
    [{ endsOn: null }, { endsOn: null, window: { from: null, to: null } }],
  ]) {
    updateCredit(app, credit, change);
    now = { ...now, ...result };
    assert.deepEqual(fields(credit), now, JSON.stringify(change));
  }
  assert.deepEqual(fields(other), rest, 'and the other credit has nothing to do with it');
  assert.throws(() => updateCredit(app, credit, { startsOn: '2026-12-02', endsOn: '2026-12-01' }), refused('endsOn'));
});

test('a correction of a credit is about the amount in force', async () => {
  const app = await setup();
  const { credit } = createCredit(app, { scope: 'provider', target: 'orbit', amount: '10', unit: 'USD', startsOn: '2026-10-01' });
  const { credit: other } = createCredit(app, { scope: 'provider', target: 'orbit', amount: '3', unit: 'EUR', startsOn: '2026-10-01' });
  const now = () => { const c = only(app, credit); return [c.amount, c.amountFrom, c.amounts.map((a) => [a.from, a.amount])]; };
  updateCredit(app, credit, { amount: '20', from: '2026-12-01' });
  updateCredit(app, credit, { amount: '40', from: '2027-01-01' });
  assert.deepEqual(now(), ['20', '2026-12-01', [['2026-10-01', '10'], ['2026-12-01', '20'], ['2027-01-01', '40']]]);
  updateCredit(app, credit, { amount: '15' });
  assert.deepEqual(now(), ['15', '2026-12-01', [['2026-10-01', '10'], ['2026-12-01', '15'], ['2027-01-01', '40']]], 'neither what it was before nor what it will be');
  assert.deepEqual([only(app, credit).used, only(app, credit).left], ['15', '0']);
  // A change in the middle of a period waits for the next one.
  updateCredit(app, credit, { amount: '18', from: '2026-12-10' });
  assert.deepEqual(now().slice(0, 2), ['15', '2026-12-01']);
  removeAmount(app, credit, '2026-12-10');

  // Not begun yet: the amount it begins with. Over: the last one it had.
  const states = (day) => { app.at(`${day}T12:00:00Z`); const c = only(app, credit); app.at('2026-12-10T12:00:00Z'); return [c.state, c.amount, c.used, c.left, c.window]; };
  assert.deepEqual(states('2026-09-30'), ['upcoming', '10', '0', null, null]);
  assert.deepEqual(states('2026-10-01').slice(0, 2), ['active', '10']);
  updateCredit(app, credit, { endsOn: '2026-12-15' });
  assert.deepEqual(states('2026-12-15').slice(0, 2), ['active', '15']);
  assert.deepEqual(states('2026-12-16'), ['ended', '15', '15', null, null], 'what it paid in its last period, and nothing is left of it');
  updateCredit(app, credit, { endsOn: null });

  // Taking a change back brings back the amount before it.
  removeAmount(app, credit, '2026-12-01');
  assert.deepEqual(now(), ['10', '2026-10-01', [['2026-10-01', '10'], ['2027-01-01', '40']]]);
  assert.throws(() => removeAmount(app, credit, '2026-12-01'), { message: /This amount/ });
  removeAmount(app, credit, '2027-01-01');
  assert.throws(() => removeAmount(app, credit, '2026-10-01'), refused(null, 'A credit needs at least one amount.'));
  assert.deepEqual(only(app, other).amounts, [{ from: '2026-10-01', amount: '3' }]);

  // Another beginning and another amount from there on, in one go.
  updateCredit(app, credit, { startsOn: '2026-09-01', amount: '12', from: '2026-09-01' });
  assert.deepEqual(now(), ['12', '2026-09-01', [['2026-09-01', '12']]]);
  updateCredit(app, credit, { startsOn: '2026-08-01', amount: '13' });
  assert.deepEqual(now(), ['13', '2026-08-01', [['2026-08-01', '13']]]);
  assert.throws(() => updateCredit(app, credit, { amount: '1', from: '2026-07-31' }), refused('from', 'Choose a day after it started.'));
  assert.throws(() => updateCredit(app, credit, { amount: '1', from: '2026-12-01', period: null }), refused('from', 'Only a repeating credit can change from a day on.'));
});

test('a credit without a first or a last day', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-10-20', 'p1', '7'), charge('2026-11-20', 'p1', '4'), charge('2026-12-02', 'p1', '6')] } });
  // Once: everything since the beginning is taken off, whatever month it was.
  const { credit } = createCredit(app, { scope: 'provider', target: 'orbit', amount: '15', unit: 'USD', period: null });
  let c = only(app, credit);
  assert.deepEqual([c.cadence, c.used, c.left, c.window, c.expectedUse, c.resetsOn, c.lastDay], ['Once', '15', '0', { from: null, to: null }, null, null, null]);
  assert.equal(plainly(spend(app, { period: 'month' })).units[0].total.net, '2', '$11 were gone before December, and 4 of its 6 are paid');
  // Every month: a full one each time.
  updateCredit(app, credit, { period: 'month' });
  c = only(app, credit);
  assert.deepEqual([c.cadence, c.used, c.left, c.window, c.expectedUse, c.resetsOn], ['Every month', '6', '9', { from: '2026-12-01', to: '2026-12-31' }, '6', '2027-01-01']);
  // Until a day: what is expected goes that far.
  updateCredit(app, credit, { period: null, endsOn: '2026-12-31' });
  assert.deepEqual([only(app, credit).expectedUse, only(app, credit).lastDay, only(app, credit).resetsOn], ['15', '2026-12-31', null]);
  // Over: $11 of it were used until then.
  updateCredit(app, credit, { endsOn: '2026-11-30' });
  c = only(app, credit);
  assert.deepEqual([c.state, c.used, c.left, c.expectedUse, c.window], ['ended', '11', null, null, null]);
});

test('credits on the bill are pointed out where they could be the same one', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Lantern')], entries: [charge('2026-12-02', 'p1', '6'), charge('2026-12-02', 'p2', '6'), charge('2026-12-02', 'p1', '-2', { kind: 'credit', item: 'Promotion' })] },
    b: { name: 'Lab', sources: [project('p3', 'Notes')], entries: [charge('2026-12-02', 'p3', '6'), charge('2026-12-03', 'p3', '-1', { kind: 'refund' })] },
  });
  matchProjects(app);
  const listed = (scope, target) => only(app, createCredit(app, { scope, target, amount: '1' }).credit).listedByProvider;
  assert.deepEqual([listed('provider', 'orbit'), listed('account', app.uids.a), listed('source', String(sourceId(app, 'p1')))], [true, true, true]);
  assert.deepEqual([listed('provider', 'wallet'), listed('account', app.uids.b), listed('source', String(sourceId(app, 'p2'))), listed('project', uidOf(app, 'Harbor'))], [false, false, false, false]);
  // One that came from a file says nothing about what the provider lists.
  app.store.write(() => app.store.run("UPDATE entries SET origin = 'import' WHERE kind = 'credit'"));
  assert.equal(listed('provider', 'orbit'), false);
});
