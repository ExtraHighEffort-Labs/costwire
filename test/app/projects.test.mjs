import test from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../../src/sync/run.mjs';
import { total, groupBy } from '../../src/engine/figures.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import {
  answerSuggestion, assign, changes, createProject, deleteProject, exportMapping, importMapping, mapping, matchProjects, mergeProjects,
  previewAssign, readShare, separateProject, splitProject, suggestions, undoChange, updateProject,
} from '../../src/app/projects.mjs';
import { accountPage } from '../../src/app/accounts-view.mjs';
import { charge, daily, plainly, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

/** { project name: net spend } for December. */
const perProject = (app, range = DECEMBER) => {
  const book = app.book({ ...range, now: app.now() });
  return Object.fromEntries([...groupBy(book.cells, (c) => c.project)].map(([id, t]) => [id === null ? '—' : book.projects.get(id).name, toDecimal(t.unit('USD').net)]).sort());
};
const names = (app) => app.store.all('SELECT name FROM projects ORDER BY id').map((p) => p.name);

const shop = (options) => withOrbit({
  a: {
    name: 'Studio',
    sources: [project('p1', 'Harbor'), project('p2', 'Lantern'), project('p3', 'harbor-staging'), project('p4', 'Default project')],
    entries: [...daily('2026-12-01', '2026-12-09', 'p1', '2'), charge('2026-12-05', 'p2', '30'), charge('2026-12-06', 'p3', '4'), charge('2026-12-07', 'p4', '1')],
  },
}, options);

test('clear names get a project, unclear ones wait for a person', async () => {
  const app = await shop();
  matchProjects(app);
  assert.deepEqual(perProject(app), { Harbor: '18', Lantern: '30', 'harbor-staging': '4', '—': '1' });
  // The name of the staging project says what it is, but only a person joins them.
  const [s] = suggestions(app);
  assert.deepEqual([s.kind, s.source.name, s.project.name, s.environment], ['environment', 'harbor-staging', 'Harbor', 'staging']);
  answerSuggestion(app, s.id, true);
  assert.deepEqual(perProject(app), { Harbor: '22', Lantern: '30', '—': '1' });
  assert.deepEqual(suggestions(app), []);
  matchProjects(app);
  assert.deepEqual(perProject(app), { Harbor: '22', Lantern: '30', '—': '1' }, 'matching again leaves decisions alone');
});

test('東京 and 大阪, A+B and AB stay different projects', async () => {
  const app = await withOrbit({
    a: { name: 'One', sources: [project('p1', '東京'), project('p2', '大阪'), project('p3', 'A+B'), project('p4', 'AB'), project('p5', '🚀')], entries: ['1', '2', '4', '8', '16'].map((n, i) => charge('2026-12-05', `p${i + 1}`, n)) },
  });
  matchProjects(app);
  assert.deepEqual(perProject(app), { AB: '8', 'A+B': '4', 東京: '1', 大阪: '2', '🚀': '16' });
  assert.deepEqual(suggestions(app), []);
});

test('two sources with one name on the same provider are never joined on their own', async () => {
  const app = await withOrbit({
    a: { name: 'One', sources: [project('p1', 'Chat')], entries: [charge('2026-12-05', 'p1', '1')] },
    b: { name: 'Two', sources: [project('p1', 'chat')], entries: [charge('2026-12-05', 'p1', '2')] },
  });
  matchProjects(app);
  assert.deepEqual(perProject(app), { '—': '3' });
  createProject(app, { name: 'Chat' });
  assert.deepEqual(suggestions(app).map((s) => [s.kind, s.source.name]), [['duplicate_name', 'Chat'], ['duplicate_name', 'chat']]);
});

test('undoing a match means no: the next sync does not make it again', async () => {
  const app = await shop();
  matchProjects(app);
  const [last] = changes(app);
  assert.match(last.summary, /^Matched 3 sources/);
  undoChange(app, last.id);
  assert.deepEqual(perProject(app), { '—': '53' });
  assert.deepEqual(names(app), []);
  matchProjects(app);
  assert.deepEqual(perProject(app), { '—': '53' });
  undoChange(app, last.id, { redo: true });
  assert.deepEqual(perProject(app), { Harbor: '18', Lantern: '30', 'harbor-staging': '4', '—': '1' });
});

test('a preview says what a move would change, and changes nothing', async () => {
  const app = await shop();
  matchProjects(app);
  const change = { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: uidOf(app, 'Lantern') }], from: '2026-12-08' };
  const before = perProject(app);
  const p = plainly(previewAssign(app, change));
  assert.deepEqual(p.rows.map((r) => [r.project.name, r.before, r.after, r.monthBefore, r.monthAfter]), [['Lantern', '30', '34', '30', '34'], ['Harbor', '18', '14', '18', '14']]);
  assert.equal(p.days, 2);
  assert.deepEqual(perProject(app), before);
  const { change: id } = assign(app, change);
  assert.deepEqual(perProject(app), { Harbor: '14', Lantern: '34', 'harbor-staging': '4', '—': '1' });
  undoChange(app, id);
  assert.deepEqual(perProject(app), before);
});

test('a source shared by projects is split exactly, and what is not given stays unassigned', async () => {
  const app = await withOrbit({ a: { name: 'One', sources: [project('p1', 'default')], entries: [charge('2026-12-05', 'p1', '10'), charge('2026-12-06', 'p1', '0.000000001')] } });
  const [a, b, c] = ['A', 'B', 'C'].map((name) => createProject(app, { name }).project);
  const items = [`source:${sourceId(app, 'p1')}`];
  assign(app, { items, to: [{ project: a }, { project: b }, { project: c }] });
  const thirds = perProject(app);
  assert.equal(toDecimal(total(app.book({ ...DECEMBER, now: app.now() }).cells).unit('USD').net), '10.000000001');
  assert.deepEqual(thirds, { A: '3.333340001', B: '3.33333', C: '3.33333' });
  assign(app, { items, to: [{ project: a, share: '60' }, { project: b, share: 12.5 }] });
  assert.deepEqual(perProject(app), { A: '6.000000001', B: '1.25', '—': '2.75' });
  assert.throws(() => assign(app, { items, to: [{ project: a, share: '60' }, { project: b, share: '41' }] }), /more than 100%/);
  assert.throws(() => readShare('0'), /above 0/);
});

test('a whole account can belong to a project, and one of its sources to another', async () => {
  const app = await shop();
  const [client, own] = ['Client', 'Own'].map((name) => createProject(app, { name }).project);
  assign(app, { items: [`account:${app.uids.a}`], to: [{ project: client }] });
  assert.deepEqual(perProject(app), { Client: '53' });
  matchProjects(app); // sources of an account that belongs to a project are not matched by name
  assert.deepEqual(names(app), ['Client', 'Own']);
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: own }] });
  assert.deepEqual(perProject(app), { Client: '23', Own: '30' });
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [] });
  assert.deepEqual(perProject(app), { Client: '53' }, 'taking the exception away brings the account back');
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: null }] });
  assert.deepEqual(perProject(app), { Client: '23', '—': '30' }, 'unassigned is a decision too');
});

test('a source whose own assignment has ended goes with its account again, on every page', async () => {
  const app = await shop();
  const [client, own] = ['Client', 'Own'].map((name) => createProject(app, { name }).project);
  const item = `source:${sourceId(app, 'p1')}`;
  assign(app, { items: [`account:${app.uids.a}`], to: [{ project: client }] });
  assign(app, { items: [item], to: [{ project: own }] });
  assign(app, { items: [item], to: [], from: '2026-12-08' });
  // $2 a day: seven days of its own, and two that went with the account next to the $35 there.
  assert.deepEqual(perProject(app), { Client: '39', Own: '14' });
  const row = plainly(mapping(app)).sources.find((s) => s.ref === 'p1');
  assert.deepEqual([row.inherits, row.assigned.map((a) => [a.name, a.until])], [true, [['Own', '2026-12-08']]]);
  const goesTo = () => accountPage(app, app.uids.a).sources.find((s) => s.ref === 'p1').projects.map((p) => p.name);
  assert.deepEqual(goesTo(), ['Client']);
  // The day in `until` is the first one that goes with the account.
  app.at('2026-12-07T23:00:00Z');
  assert.deepEqual([goesTo(), mapping(app).sources.find((s) => s.ref === 'p1').inherits], [['Own'], false]);
  app.at('2026-12-08T00:00:00Z');
  assert.deepEqual([goesTo(), mapping(app).sources.find((s) => s.ref === 'p1').inherits], [['Client'], true]);
});

test('merged projects count as one and can be separated again', async () => {
  const app = await shop();
  matchProjects(app);
  const before = perProject(app);
  mergeProjects(app, { from: [uidOf(app, 'harbor-staging'), uidOf(app, 'Lantern')], into: uidOf(app, 'Harbor') });
  assert.deepEqual(perProject(app), { Harbor: '52', '—': '1' });
  assert.throws(() => mergeProjects(app, { from: [uidOf(app, 'Harbor')], into: uidOf(app, 'Lantern') }), /already/);
  assert.throws(() => mergeProjects(app, { from: [uidOf(app, 'Harbor')], into: uidOf(app, 'Harbor') }), /into itself/);
  // A new source with the name of a merged project goes where the merged project went.
  app.answers.a.sources.push(project('p9', 'something else'));
  separateProject(app, uidOf(app, 'Lantern'));
  assert.deepEqual(perProject(app), { Harbor: '22', Lantern: '30', '—': '1' });
  for (const c of changes(app).filter((x) => !x.undone).slice(0, 2)) undoChange(app, c.id);
  assert.deepEqual(perProject(app), before);
});

test('a project can be split, for all of its history or from a day on', async () => {
  const app = await shop();
  matchProjects(app);
  const harbor = uidOf(app, 'Harbor');
  splitProject(app, harbor, { name: 'Harbor API', items: [`source:${sourceId(app, 'p1')}`], from: '2026-12-06' });
  assert.deepEqual(perProject(app), { Harbor: '10', 'Harbor API': '8', Lantern: '30', 'harbor-staging': '4', '—': '1' });
  undoChange(app, changes(app)[0].id);
  assert.equal(perProject(app).Harbor, '18');
  assert.ok(!names(app).includes('Harbor API'));
});

test('a change cannot be undone past a later one', async () => {
  const app = await shop();
  matchProjects(app);
  const items = [`source:${sourceId(app, 'p1')}`];
  const { change: first } = assign(app, { items, to: [{ project: uidOf(app, 'Lantern') }] });
  const { change: second } = assign(app, { items, to: [{ project: null }] });
  assert.throws(() => undoChange(app, first), /Undo the later change first/);
  undoChange(app, second);
  undoChange(app, first);
  assert.equal(perProject(app).Harbor, '18');
  assert.throws(() => undoChange(app, first), /already undone/);
});

test('names are kept apart, and only unused projects can be deleted', async () => {
  const app = await shop();
  matchProjects(app);
  assert.throws(() => createProject(app, { name: '  ' }), /name/);
  assert.throws(() => createProject(app, { name: 'HARBOR' }), /already a project/);
  updateProject(app, uidOf(app, 'Lantern'), { archived: true });
  assert.throws(() => createProject(app, { name: 'lantern' }), /archived/);
  assert.equal(perProject(app).Lantern, '30', 'archiving keeps the history');
  assert.throws(() => deleteProject(app, uidOf(app, 'Harbor')), /1 source/);
  const { project: uid } = createProject(app, { name: 'Oops', color: 'red', icon: 'bolt' });
  assert.throws(() => updateProject(app, uid, { color: 'url(x)' }), /color/);
  deleteProject(app, uid);
  undoChange(app, changes(app)[0].id);
  assert.ok(names(app).includes('Oops'));
});

test('a map can be exported, changed elsewhere and brought back in one undoable step', async () => {
  const app = await shop();
  matchProjects(app);
  updateProject(app, uidOf(app, 'Harbor'), { description: 'The app', color: 'teal', icon: 'bot' });
  assign(app, { items: [`source:${sourceId(app, 'p4')}`], to: [{ project: uidOf(app, 'Harbor'), share: '25', environment: 'development' }], from: '2026-12-02' });
  const file = JSON.parse(JSON.stringify(exportMapping(app)));

  const other = await shop();
  const report = importMapping(other, file);
  assert.deepEqual([report.created, report.reused, report.problems, report.waiting], [['Harbor', 'Lantern', 'harbor-staging'], [], [], []]);
  assert.deepEqual(names(other), [], 'looking at a file changes nothing');
  importMapping(other, file, { apply: true });
  assert.deepEqual(perProject(other), perProject(app));
  assert.deepEqual(JSON.parse(JSON.stringify(exportMapping(other).projects)), file.projects);
  undoChange(other, changes(other)[0].id);
  assert.deepEqual(perProject(other), { '—': '53' });
  assert.throws(() => importMapping(app, [1]), /cannot|can read/);
});

test('a map with a value CostWire does not know is refused, also about a source that is not here yet', async () => {
  const app = await shop();
  const map = (more) => ({ format: 'costwire-projects', version: 1, projects: [{ name: 'Support bot', ...more }] });
  const later = { provider: 'orbit', kind: 'project', id: 'p77' };
  const here = { ...later, id: 'p1' };
  for (const [more, says] of [
    [{ rules: [{ match: 'p77', environment: 'prod' }] }, /^“p77” has an unknown environment\. It can be production, staging, development\.$/],
    [{ rules: [{ match: 'p1', environment: 'prod' }] }, /^“p1” has an unknown environment/],
    [{ rules: [{ match: 'p1', environment: { a: 1 } }] }, /unknown environment/],
    [{ rules: [{ match: 'p77', provider: ['orbit'] }] }, /^“p77” does not name a provider\.$/],
    [{ members: [{ ...later, environment: 'prod' }] }, /^“p77” has an unknown environment/],
    [{ members: [{ ...here, environment: 'prod' }] }, /^“p1” has an unknown environment/],
    [{ members: [{ ...later, from: 'last May' }] }, /^“p77” has a date CostWire cannot read\.$/],
    [{ members: [{ ...later, provider: { id: 'orbit' } }] }, /does not name a provider/],
  ]) {
    for (const apply of [false, true]) assert.throws(() => importMapping(app, map(more), { apply }), (err) => err.name === 'UserError' && says.test(err.message), JSON.stringify(more));
  }
  assert.deepEqual([names(app), app.store.all('SELECT * FROM project_rules')], [[], []]);
  assert.throws(() => app.store.run("INSERT INTO project_rules (project_id, value, environment) VALUES (1, 'p1', 'prod')"), /CHECK/);

  // One CostWire knows waits for its source, and everything else is matched as ever.
  importMapping(app, map({ rules: [{ match: 'p77', environment: 'production' }] }), { apply: true });
  app.answers.a.sources.push(project('p77', 'Something new'));
  app.answers.a.entries.push(charge('2026-12-09', 'p77', '7'));
  await runSync(app);
  matchProjects(app);
  assert.equal(perProject(app)['Support bot'], '7');
});

test('a map may not give away more than all of a source on any day', async () => {
  const app = await shop();
  const map = (...members) => ({
    format: 'costwire-projects', version: 1,
    projects: members.map((m, i) => ({ name: `App ${i + 1}`, members: [{ provider: 'orbit', kind: 'project', id: 'p1', ...m }] })),
  });
  const refused = (...members) => {
    for (const apply of [false, true]) assert.throws(() => importMapping(app, map(...members), { apply }), { name: 'UserError', message: 'The shares of “Harbor” add up to more than 100%.' });
  };
  refused({ percent: 60 }, { percent: 41 });
  refused({ percent: 60, from: '2026-11-01' }, { percent: 60, from: '2026-12-01' });
  refused({ percent: 60 }, { percent: 60, from: '2026-12-01', until: '2026-12-05' });
  refused({ until: '2026-12-02' }, { from: '2026-12-01' });
  assert.deepEqual(names(app), []);
  // One after the other is all of it, twice.
  importMapping(app, map({ until: '2026-12-02' }, { from: '2026-12-02', percent: 60 }, { from: '2026-12-02', percent: 40 }), { apply: true });
  assert.deepEqual(names(app), ['App 1', 'App 2', 'App 3']);
});

test('projects.json from 0.1.0 can be read, and names a source that does not exist yet', async () => {
  const app = await shop();
  const old = { projects: { 'Support bot': { orbit: ['p1', 'Lantern', 'p77'] } } };
  importMapping(app, old, { apply: true });
  assert.deepEqual(perProject(app), { 'Support bot': '48', '—': '5' });
  app.answers.a.sources.push(project('p77', 'Something new'));
  app.answers.a.entries.push(charge('2026-12-09', 'p77', '7'));
  await runSync(app);
  matchProjects(app);
  assert.equal(perProject(app)['Support bot'], '55');
});

test('the map lists everything a bill is split by, with whose it is', async () => {
  const app = await shop();
  matchProjects(app);
  const m = plainly(mapping(app));
  assert.deepEqual(m.accounts.map((a) => [a.name, a.providerName, a.assigned, a.spend]), [['Studio', 'Orbit', [], [{ unit: 'USD', net: '53' }]]]);
  const row = m.sources.find((s) => s.ref === 'p4');
  assert.deepEqual([row.name, row.generic, row.assigned, row.spend], ['Default project', true, [], [{ unit: 'USD', net: '1' }]]);
  assert.equal(m.sources.find((s) => s.ref === 'p1').assigned[0].origin, 'matched');
});
