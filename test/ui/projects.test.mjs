// Who pays for what, changed from the page: assigning, dividing, merging, splitting, and taking
// every one of these back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { assign, createProject, matchProjects } from '../../src/app/projects.mjs';
import { testApp } from '../helpers/app.mjs';
import { nameOf, openPage } from '../helpers/browser.mjs';
import { lint } from '../helpers/lint.mjs';
import { charge, daily, project, uidOf, withOrbit } from '../helpers/scenes.mjs';

const NOW = '2026-12-18T15:30:00Z';
const sound = (page) => assert.deepEqual(lint(page), []);

/** Two workspaces, $10 and $2 a day this month, and nobody has said yet whose they are. */
const twoKeys = () => withOrbit({ key: { name: 'Orbit', sources: [project('p1', 'Default'), project('p2', 'Test')], entries: [...daily('2026-12-01', '2026-12-18', 'p1', '10'), ...daily('2026-12-01', '2026-12-18', 'p2', '2')] } }, { now: NOW });
/** 'Inkwren 180, Mossgrid 36' */
const spent = async (page) => {
  const { projects, unassigned } = await page.api('/projects');
  const line = (p) => `${p.name} ${p.units[0]?.total.net ?? 0}`;
  return [...projects.filter((p) => p.status === 'active').map(line).sort(), ...(unassigned ? [line({ ...unassigned, name: 'nobody' })] : [])].join(', ');
};

test('a project is made, gets a look of its own, and is assigned a source from the list', async (t) => {
  const page = await openPage(t, { app: await twoKeys(), path: '/projects' });
  await page.click('link', 'Add a project');
  sound(page);
  await page.click('button', 'Add project');
  assert.equal(nameOf(page.document.activeElement), 'Name');
  await page.fill('Name', 'Inkwren');
  await page.choose('Color', 'teal');
  await page.choose('Picture', 'book');
  await page.click('button', 'Add project');
  assert.equal(page.title, 'Inkwren');
  const inkwren = page.address.split('/').at(-1);
  const made = (await page.api(`/projects/${inkwren}`)).project;
  assert.deepEqual([made.color, made.icon], ['teal', 'book']);
  sound(page);

  // The same name again is not made twice.
  await page.open('/projects?add=1');
  await page.fill('Name', 'inkwren');
  await page.click('button', 'Add project');
  assert.match(page.text(page.dialog), /already|there is/i);
  await page.press('Escape');
  await page.click('button', 'Close without saving');

  await page.open('/projects/assign');
  sound(page);
  assert.equal(await spent(page), 'Inkwren 0, nobody 216');
  const row = page.get('row', /^Default/);
  await page.click('button', /No project/, row);
  await page.click('button', 'Inkwren');
  assert.deepEqual([page.said, await spent(page)], ['Default belongs to Inkwren now', 'Inkwren 180, nobody 36']);

  // The message offers the way back, and so does the list of changes.
  await page.click('button', 'Undo');
  assert.equal(await spent(page), 'Inkwren 0, nobody 216');
  await page.click('button', 'Do it again');
  assert.equal(await spent(page), 'Inkwren 180, nobody 36');
  await page.click('link', 'Changes');
  sound(page);
  await page.click('button', /^Undo: .*Default/);
  assert.equal(await spent(page), 'Inkwren 0, nobody 216');
});

test('several sources at once, divided between projects from a day on, with a look at the result first', async (t) => {
  const app = await twoKeys();
  for (const name of ['Alpha', 'Beta']) createProject(app, { name });
  const page = await openPage(t, { app, path: '/projects/assign' });
  await page.click('field', 'Choose Default');
  await page.click('field', 'Choose Test');
  assert.match(page.text(page.get('div[role="region"]', 'Chosen')), /2 sources chosen \$216\.00 in 30 days/);
  sound(page);
  await page.click('button', 'Assign to');
  await page.click('button', 'Several projects, or from a day on…');
  await page.fill('Project 1', 'Alpha');
  await page.click('button', 'Share it with another project');
  await page.fill('Part of project 1 in percent', '75');
  await page.fill('From optional', '2026-12-10');
  sound(page);
  const preview = page.text(page.get('section', 'What this changes'));
  assert.match(preview, /Alpha \$0\.00 → \$81\.00/, 'nine days at $12, three quarters of it');
  assert.match(preview, /9 days are counted differently/);
  await page.click('button', 'Assign');
  assert.equal(await spent(page), 'Alpha 81, Beta 27, nobody 108');
  assert.equal(page.dialog, null);
});

test('projects are merged, looked up under the old address, and separated again', async (t) => {
  const app = await twoKeys();
  const [a, b] = ['Alpha', 'Beta'].map((name) => createProject(app, { name }).project);
  const page = await openPage(t, { app, path: '/projects' });
  await page.click('button', 'More');
  await page.click('button', 'Merge projects…');
  assert.ok(page.get('button', 'Merge').hasAttribute('disabled'));
  await page.click('field', 'Beta');
  await page.fill('Into', 'Alpha');
  sound(page);
  await page.click('button', 'Merge');
  assert.deepEqual([page.said, page.address], ['Beta counts as Alpha now', `/projects/${a}`]);
  await page.open(`/projects/${b}`);
  assert.equal(page.address, `/projects/${a}`, 'an old address leads to where it went');
  await page.open('/projects/changes');
  await page.click('button', /^Undo: .*[Mm]erge/);
  assert.deepEqual((await page.api('/projects')).projects.map((p) => p.name).sort(), ['Alpha', 'Beta']);
});

test('a project with two sources is split, archived and brought back', async (t) => {
  const app = await withOrbit({ key: { name: 'Orbit', sources: [project('p1', 'Inkwren')], entries: daily('2026-12-01', '2026-12-18', 'p1', '10') }, other: { name: 'Second', sources: [project('p1', 'Inkwren')], entries: daily('2026-12-01', '2026-12-18', 'p1', '1') } }, { now: NOW });
  // One name twice at the same provider can be two apps, so nobody but a person puts them together.
  assign(app, { items: ['source:1', 'source:2'], to: [{ project: createProject(app, { name: 'Inkwren' }).project }] });
  const page = await openPage(t, { app, path: `/projects/${uidOf(app, 'Inkwren')}` });
  assert.equal(await spent(page), 'Inkwren 198');
  sound(page);
  await page.click('button', 'More');
  await page.click('button', 'Split…');
  sound(page);
  await page.fill('Name of the new project', 'Inkwren two');
  const [, second] = page.all('field', page.get('group', 'What moves to it'));
  await page.click(second.closest('label'));
  await page.click('button', /^Split/);
  assert.match(await spent(page), /^Inkwren (180|18), Inkwren two (18|180)$/);

  await page.open(`/projects/${uidOf(app, 'Inkwren two')}`);
  await page.click('button', 'More');
  await page.click('button', 'Archive');
  assert.match(page.text(), /Archived\./);
  await page.click('button', 'More');
  await page.click('button', 'Restore');
  assert.equal(page.said, 'Inkwren two is back');

  // Something still belongs to it: deleting is refused, in words.
  await page.click('button', 'More');
  await page.click('button', 'Delete…');
  await page.click('button', 'Delete');
  assert.match(page.text(page.dialog), /belong/);
  await page.click('button', 'Cancel');
  assert.match(await spent(page), /Inkwren two/);
});

test('a project says who put its costs there, which accounts they are from, and what belongs to nobody', async (t) => {
  const days = (id, amount) => daily('2026-12-01', '2026-12-18', id, amount);
  const app = await withOrbit({
    one: { name: 'Orbit', sources: [project('p1', 'Inkwren'), project('p2', 'Voice test'), project('p3', 'Something else')], entries: [...days('p1', '3'), ...days('p3', '2'), charge('2026-12-02', 'p3', '9', { unit: 'EUR' }), charge('2026-12-03', 'p3', '-9', { unit: 'EUR', kind: 'refund' }), charge('2026-12-04', 'p3', '500', { unit: 'credits' })] },
    two: { name: 'Second', sources: [project('p2', 'Voice test')], entries: days('p2', '1') },
  }, { now: NOW });
  const inkwren = createProject(app, { name: 'Inkwren' }).project;
  matchProjects(app, { leave: app.store.all("SELECT id FROM sources WHERE name <> 'Inkwren'").map((s) => s.id) });
  const page = await openPage(t, { app, path: `/projects/${inkwren}` });
  await page.click('button', '100% matched by name');
  assert.match(page.text(), /Why it belongs to Inkwren.*Matched by name.*\$54\.00/s);
  assert.match(page.text(), /Inkwren, matched by name/);

  assign(app, { items: [`source:${app.store.get("SELECT id FROM sources WHERE ref = 'p2' AND account_id <> 1").id}`], to: [{ project: inkwren }] });
  await page.press('Escape');
  await page.look();
  await page.click('button', '75% matched by name');
  sound(page);
  assert.match(page.text(), /Matched by name.*\$54\.00.*Assigned by you.*\$18\.00/s);
  await page.click('field', 'Accounts');
  assert.deepEqual(page.all('row').slice(-2).map((r) => page.text(r).match(/\$[\d.]+/g)), [['$54.00', '$94.06'], ['$18.00', '$31.35']], 'so far, and with the 13.35 days to come');
  assert.match(page.text(), /\$36\.00 this month belongs to no project\./);
  await page.click('link', '$36.00');
  assert.equal(page.address, '/spend?project=none&group=source');
  sound(page);
});

test('the map of projects of version 0.1.0 is read after a look at what it does', async (t) => {
  const app = await twoKeys();
  const page = await openPage(t, { app, path: '/projects' });
  await page.click('button', 'More');
  await page.click('button', 'Read a project map…');
  sound(page);
  await page.pick('File', new File(['not json'], 'projects.json'));
  assert.match(page.text(page.dialog), /This file is not JSON\./);
  await page.pick('File', new File([JSON.stringify({ aliases: { Inkwren: ['Default'] } })], 'projects.json'));
  assert.ok(page.text(page.dialog).length > 100, page.text(page.dialog));
  sound(page);
});

test('people who only look see who pays for what, without anything to press', async (t) => {
  const app = await twoKeys();
  createProject(app, { name: 'Alpha' });
  app.readOnly = app.store.readOnly = true;
  const page = await openPage(t, { app, path: '/projects/assign' });
  assert.deepEqual(page.all('field').filter((f) => f.getAttribute('type') === 'checkbox'), []);
  assert.match(page.text(), /Default.*No project/);
  sound(page);
  await page.open('/projects/assign?show=all');
  sound(page);
});

test('nothing to assign yet', async (t) => {
  const page = await openPage(t, { app: testApp({ now: NOW }), path: '/projects/assign?show=all' });
  assert.match(page.text(), /Nothing to assign yet.*Connect an account/);
});
