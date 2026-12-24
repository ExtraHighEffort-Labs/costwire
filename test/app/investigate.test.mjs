// What is behind an unusual day or a higher level. Amounts are small enough to check on paper.

import test from 'node:test';
import assert from 'node:assert/strict';
import { disconnect } from '../../src/app/accounts.mjs';
import { createBudget, updateBudget } from '../../src/app/budgets.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { dismissAlert, openAlerts } from '../../src/app/alerts.mjs';
import { investigate } from '../../src/app/investigate.mjs';
import { assign, createProject, matchProjects } from '../../src/app/projects.mjs';
import { spend } from '../../src/app/spend.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { charge, daily, plainly, project, sourceId, withOrbit } from '../helpers/scenes.mjs';

const TODAY = '2026-12-10';
const DAY = '2026-12-08';
const alertOf = (app, kind = 'spike') => openAlerts(app).find((a) => a.kind === kind);
const look = (app, kind) => plainly(investigate(app, alertOf(app, kind).id));
const cut = (change, by) => change.cuts.find((c) => c.by === by);
const rows = (change, by) => cut(change, by).rows.map((r) => [r.name, r.now, r.usual, r.extra]);
const without = (entries, ...days) => entries.filter((e) => !days.includes(e.day));
const unread = (app, name, ...days) => app.store.write(() => { for (const day of days) app.store.run('DELETE FROM coverage WHERE day = ? AND account_id = (SELECT id FROM accounts WHERE name = ?)', day, name); });
const text = (day, amount, id = 'p1') => charge(day, id, amount, { item: 'text' });
const image = (day, amount, id = 'p1') => charge(day, id, amount, { item: 'image' });

/** $3 of text and $1 of images a day, and one day with $23 of images. */
const steady = [...daily('2026-10-20', TODAY, 'p1', '3', { item: 'text' }), ...daily('2026-10-20', TODAY, 'p1', '1', { item: 'image' })];
const odd = [...without(steady, DAY), text(DAY, '3'), image(DAY, '23')];
const harbor = async (entries, options) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries } }, options);
  matchProjects(app);
  return app;
};
/** Two accounts that belong to one project. */
const shared = async (a, b, options) => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'live')], entries: a }, b: { name: 'Storage', sources: [project('p2', 'files')], entries: b } }, options);
  const { project: uid } = createProject(app, { name: 'Harbor' });
  assign(app, { items: Object.values(app.uids).map((id) => `account:${id}`), to: [{ project: uid }] });
  return Object.assign(app, { harbor: uid });
};

test('an unusual day: what went up, by how much, and that it is over', async () => {
  const found = look(await harbor(odd));
  const [c] = found.changes;
  assert.deepEqual([found.changes.length, c.unit, c.now, c.usual, c.extra], [1, 'USD', '26', '4', '22']);
  assert.deepEqual(rows(c, 'item'), [['image', '23', '1', '22'], ['text', '3', '3', '0']]);
  assert.deepEqual(c.cuts.map((x) => x.by), ['item'], 'one key and one account are no split');
  assert.deepEqual([c.state, c.since, c.perMonth], ['over', DAY, null]);
  assert.deepEqual(c.summary, ['All of the $22.00 came from Harbor at Studio.', 'What went up most is image: $23.00, up from $1.00.', 'It did not go on: on Dec 9, 2026, the last full day, it came to $4.00.']);
  assert.deepEqual(found.labels, { now: 'Dec 8, 2026', usual: 'A usual day' });
  assert.deepEqual(found.certainty, ['The provider reported every amount, and the days that are compared were read in full.', 'Studio does not say how much was used, or did not on all of these days. Whether more was used there or the price changed cannot be told.']);
  assert.deepEqual([c.days.length, c.days[0].day, c.days.at(-1).day, c.days.find((d) => d.day === DAY).amount], [36, '2026-11-05', TODAY, '26']);
});

test('it says the same as the alert and as the page it leads to', async () => {
  const app = await harbor(odd);
  const { evidence } = alertOf(app);
  const [c] = look(app).changes;
  assert.deepEqual(evidence.slice(0, 2).map((e) => e.amount), [c.now, c.usual]);
  const { view, ...question } = Object.fromEntries(new URLSearchParams(cut(c, 'item').rows[0].go.replace('spend?', '')));
  assert.deepEqual([view, question.item, question.from, question.to], ['lines', 'image', DAY, DAY]);
  delete question.item;
  assert.equal(plainly(spend(app, { ...question, group: 'item' })).rows.find((r) => r.name === 'image').units[0].total.gross, '23');
});

test('an odd day weeks ago does not make an unusual cost look usual', async () => {
  // $90 of images on November 20 are no part of a usual day. As an average they would be $4.18 of one.
  const [c] = look(await harbor([...without(odd, '2026-11-20'), text('2026-11-20', '3'), image('2026-11-20', '90')])).changes;
  assert.deepEqual(rows(c, 'item'), [['image', '23', '1', '22'], ['text', '3', '3', '0']]);
});

test('something new says so, and one part can go up by more than all of it', async () => {
  const [c] = look(await harbor([...without(steady, DAY), text(DAY, '1'), image(DAY, '1'), charge(DAY, 'p1', '24', { item: 'video' })])).changes;
  assert.deepEqual(rows(c, 'item'), [['video', '24', '0', '24'], ['image', '1', '1', '0'], ['text', '1', '3', '-2']]);
  assert.deepEqual(cut(c, 'item').rows.map((r) => r.isNew), [true, false, false]);
  assert.equal(c.summary[2], 'What went up most is video: $24.00. Nothing is recorded for it in the weeks before.');
});

test('several accounts: which one it was, and what the others did', async () => {
  const app = await shared(odd, [...without(daily('2026-10-20', TODAY, 'p2', '2'), DAY), charge(DAY, 'p2', '1')]);
  const [c] = look(app).changes;
  // $27 instead of $6: $22 more at one, $1 less at the other.
  assert.deepEqual([c.now, c.usual, c.extra], ['27', '6', '21']);
  assert.deepEqual(rows(c, 'account'), [['Studio', '26', '4', '22'], ['Storage', '1', '2', '-1']]);
  assert.deepEqual(rows(c, 'source'), [['live', '26', '4', '22'], ['files', '1', '2', '-1']]);
  assert.equal(c.summary[0], 'live at Studio went up by $22.00. Everything else together went down by $1.00.');
  for (const { rows: list } of c.cuts) assert.equal(list.reduce((sum, r) => sum + Number(r.extra), 0), 21);
});

test('an account that could not be read did not cost nothing, and did not go down', async () => {
  const app = await shared(odd, without(daily('2026-10-20', TODAY, 'p2', '1'), DAY));
  unread(app, 'Storage', DAY);
  const found = look(app);
  const [c] = found.changes;
  assert.deepEqual([c.now, c.usual, c.extra], ['26', '5', '21']);
  assert.deepEqual(rows(c, 'account'), [['Studio', '26', '4', '22'], ['Storage', null, '1', null]]);
  assert.equal(c.summary[0], 'live at Studio went up by $22.00.', 'nobody knows what the others did');
  assert.equal(found.certainty[0], 'Storage could not be read in full for this day. What is missing would come on top.');
  // It is about the account that went up whether it goes on. The other one is not needed for that.
  unread(app, 'Storage', '2026-12-09');
  assert.equal(look(app).changes[0].summary.at(-1), 'It did not go on: on Dec 9, 2026, the last full day, Studio came to $4.00.');
  assert.deepEqual(look(app).changes[0].days.filter((d) => d.gap).map((d) => d.day), [DAY, '2026-12-09']);
});

test('what was found on a day that was not read in full is a minimum', async () => {
  const app = await shared(odd, daily('2026-10-20', TODAY, 'p2', '1'));
  unread(app, 'Storage', DAY);
  const [c] = look(app).changes;
  assert.deepEqual(cut(c, 'account').rows.map((r) => [r.name, r.now, r.least]), [['Studio', '26', false], ['Storage', '1', true]]);
  assert.equal(c.summary[0], 'live at Studio went up by $22.00.', 'the other one may have as well');
});

test('a day like that which goes on, and one nobody can say it about', async () => {
  const more = [...without(steady, DAY, '2026-12-09'), ...[DAY, '2026-12-09'].flatMap((day) => [text(day, '3'), image(day, '23')])];
  const app = await harbor(more);
  const first = openAlerts(app).find((a) => a.key.endsWith(DAY));
  const [c] = plainly(investigate(app, first.id)).changes;
  // $22 more a day is $660 in 30 days.
  assert.deepEqual([c.state, c.since, c.perMonth], ['going_on', DAY, '660']);
  assert.deepEqual(c.summary.slice(2), ['It goes on: on Dec 9, 2026, it came to $26.00.', 'If every day were like this one, that would be $660.00 more in 30 days.']);
  const second = openAlerts(app).find((a) => a.key.endsWith('2026-12-09'));
  const [d] = plainly(investigate(app, second.id)).changes;
  assert.equal(d.since, DAY, 'the day before was one of them');
  assert.equal(d.summary[2], 'The first of these days was Dec 8, 2026.');

  // Nothing is known since.
  const blind = await harbor(without(odd, '2026-12-09', TODAY));
  unread(blind, 'Studio', '2026-12-09');
  const [e] = look(blind).changes;
  assert.deepEqual([e.state, e.perMonth, e.summary[2]], ['unknown', '660', 'No day since then is final, so whether it goes on cannot be said yet.']);
  // Something is, and it looks calmer: no sum that would frighten anybody.
  const half = await harbor(odd);
  unread(half, 'Studio', '2026-12-09');
  const [f] = look(half).changes;
  assert.deepEqual([f.state, f.perMonth, f.summary.at(-1)], ['unknown', null, 'No day since then is final, so whether it goes on cannot be said yet. So far, it came to $4.00 on Dec 9, 2026.']);
});

test('today is not over', async () => {
  const found = look(await harbor([...without(steady, TODAY), text(TODAY, '1'), image(TODAY, '30')]));
  const [c] = found.changes;
  assert.deepEqual([c.state, c.now, c.extra, c.perMonth], ['today', '31', '27', '810']);
  assert.equal(found.certainty[0], 'Today is not over. This is what is known so far.');
  assert.deepEqual(cut(c, 'item').rows.map((r) => r.least), [true, true]);
  assert.equal(c.summary.at(-1), 'If every day were like today, that would be $810.00 more in 30 days.');
});

test('something used now and then is compared with the days it was used on', async () => {
  const used = ['2026-11-14', '2026-11-18', '2026-11-22', '2026-11-26'];
  const found = look(await harbor([...used.flatMap((day) => [text(day, '3'), image(day, '1')]), text(DAY, '3'), image(DAY, '37')]));
  const [c] = found.changes;
  assert.deepEqual(rows(c, 'item'), [['image', '37', '1', '36'], ['text', '3', '3', '0']]);
  assert.deepEqual([found.labels.usual, c.perMonth], ['A usual day of use', null], 'how many days a month it is used on nobody knows');
});

test('a higher level: both averages are divided, and it says since when', async () => {
  // $2 a day, then $6: $1 more for text and $3 more for images.
  const before = [...daily('2026-10-20', '2026-12-02', 'p1', '1', { item: 'text' }), ...daily('2026-10-20', '2026-12-02', 'p1', '1', { item: 'image' })];
  const after = [...daily('2026-12-03', TODAY, 'p1', '2', { item: 'text' }), ...daily('2026-12-03', TODAY, 'p1', '4', { item: 'image' })];
  const found = look(await harbor([...before, ...after]), 'step');
  const [c] = found.changes;
  assert.deepEqual([c.now, c.usual, c.extra, c.state, c.since, c.perMonth], ['6', '2', '4', 'going_on', '2026-12-03', '120']);
  assert.deepEqual(rows(c, 'item'), [['image', '4', '1', '3'], ['text', '2', '1', '1']]);
  assert.equal(c.summary.at(-1), 'Every full day since Dec 3, 2026 cost more than a day did before.');
  assert.deepEqual(found.labels, { now: 'Per day now', usual: 'Per day before' });
  assert.match(cut(c, 'item').rows[0].go, /from=2026-12-03&to=2026-12-09/);
});

test('something that costs money again', async () => {
  const app = await harbor([charge('2026-10-20', 'p1', '1')], { now: '2026-10-25T12:00:00Z' });
  app.answers.a.entries.push(text(DAY, '7'), image('2026-12-09', '30'));
  await runSync(app.at('2026-12-10T12:00:00Z'));
  await runSync(app);
  const [c] = look(app, 'step').changes;
  assert.deepEqual([c.now, c.usual, c.extra, c.since, c.state, c.perMonth], ['37', '0', '37', DAY, null, null]);
  assert.deepEqual(rows(c, 'item'), [['image', '30', '0', '30'], ['text', '7', '0', '7']]);
  assert.deepEqual(c.summary, ['All of the $37.00 came from Harbor at Studio.', 'What cost most is image: $30.00.', 'The first of it was on Dec 8, 2026.']);
});

test('one key for two projects: each only explains its own part', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'both')], entries: odd } });
  const [one, two] = ['Harbor', 'Atlas'].map((name) => createProject(app, { name }).project);
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: one, share: '75' }, { project: two, share: '25' }] });
  const mine = openAlerts(app).find((a) => a.kind === 'spike' && a.scope.project === one);
  const [c] = plainly(investigate(app, mine.id)).changes;
  // Three quarters of $26 and of $4.
  assert.deepEqual([c.now, c.usual, c.extra], ['19.5', '3', '16.5']);
  assert.deepEqual(rows(c, 'item'), [['image', '17.25', '0.75', '16.5'], ['text', '2.25', '2.25', '0']]);
});

test('many projects on one day: what they have in common', async () => {
  const ids = ['p1', 'p2', 'p3', 'p4'];
  const names = ['Harbor', 'Atlas', 'Quill', 'Fern'];
  const entries = ids.flatMap((id, i) => [...without(daily('2026-10-20', TODAY, id, '1'), DAY), charge(DAY, id, String(21 + i))]);
  const app = await withOrbit({ a: { name: 'Studio', sources: ids.map((id, i) => project(id, names[i])), entries } });
  matchProjects(app);
  assert.match(alertOf(app).title, /^4 projects/);
  const found = look(app);
  const [c] = found.changes;
  // 21 + 22 + 23 + 24 = 90 instead of 4.
  assert.deepEqual([c.now, c.usual, c.extra, found.project, c.state], ['90', '4', '86', null, null]);
  assert.deepEqual(rows(c, 'project'), [['Fern', '24', '1', '23'], ['Quill', '23', '1', '22'], ['Atlas', '22', '1', '21'], ['Harbor', '21', '1', '20']]);
  assert.deepEqual(c.summary, ['$23.00 of the $86.00 came from Fern.', 'All of them use Studio.']);
});

test('what does not fit in the table is one row, and nothing is lost', async () => {
  const items = Array.from({ length: 11 }, (_, i) => `model-${String(i + 1).padStart(2, '0')}`);
  const entries = items.flatMap((item, i) => [...without(daily('2026-10-20', TODAY, 'p1', '1', { item }), DAY), charge(DAY, 'p1', String(2 + i), { item })]);
  const { rows: shown, rest } = cut(look(await harbor(entries)).changes[0], 'item');
  // 2 to 12 instead of 1 each: the three that moved least went up by 1, 2 and 3.
  assert.deepEqual([shown.length, shown[0].name, shown[0].extra, shown[7].extra], [8, 'model-11', '11', '4']);
  assert.deepEqual(rest, { count: 3, now: '9', usual: '3', extra: '6', least: false });
});

test('a budget is offered where there is none, credits are mentioned, and what is over is no longer explained', async () => {
  const app = await harbor(odd);
  const { id } = alertOf(app);
  const { key, budget } = look(app).project;
  assert.equal(budget, null);
  const { budget: uid } = createBudget(app, { scope: 'project', target: key, amount: '100', currency: 'USD' });
  assert.equal(look(app).project.budget, uid);
  createCredit(app, { scope: 'provider', target: 'orbit', name: 'Grant', amount: '500', unit: 'USD', startsOn: '2026-12-01' });
  assert.ok(look(app).certainty.includes('All amounts are before credits.'));
  assert.equal(look(app).changes[0].now, '26', 'whoever pays for it');
  dismissAlert(app, id);
  assert.equal(plainly(investigate(app, id)).changes[0].extra, '22', 'also while it is put aside');
  app.at('2026-12-20T12:00:00Z');
  assert.throws(() => investigate(app, id), (err) => err.code === 'conflict' && err.status === 409);
  assert.throws(() => investigate(app, 999), (err) => err.code === 'not_found');
});

test('other alerts have nothing to look into', async () => {
  const app = await harbor(daily('2026-11-01', '2026-12-05', 'p1', '2'));
  assert.throws(() => investigate(app, alertOf(app, 'quiet').id), /only looks into unusual days/);
});

test('it says what the amounts rest on: a balance, a short history, a bill that names no key', async () => {
  const usual = without(daily('2026-11-28', TODAY, null, '4'), DAY);
  const app = await withOrbit({ a: { name: 'Studio', sources: [], covered: [{ from: '2026-11-28', to: TODAY }], entries: [...usual, charge(DAY, null, '26', { class: 'estimated' })] } });
  const found = look(app);
  assert.deepEqual([found.project, found.changes[0].summary[0]], [null, 'All of the $22.00 came from Studio.']);
  // November 28 to December 7 are ten days.
  assert.deepEqual(found.certainty.slice(0, -1), ['Only 10 full days could be compared.', 'All of it is estimated, for example from a balance that fell.', 'Studio does not say which key or project it was.']);
  const mixed = await harbor([...without(steady, DAY), text(DAY, '3'), { ...image(DAY, '23'), class: 'estimated' }]);
  assert.equal(look(mixed).certainty[0], 'Part of it is estimated, for example from a balance that fell.');
});

test('two currencies on one day stay apart, and so do the accounts', async () => {
  const euro = { unit: 'EUR' };
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Atlas')], entries: ['p1', 'p2'].flatMap((id) => [...without(daily('2026-10-20', TODAY, id, '1'), DAY), charge(DAY, id, '21')]) },
    b: { name: 'Storage', sources: [project('p3', 'Quill'), project('p4', 'Fern')], entries: [...without(daily('2026-10-20', TODAY, 'p3', '1'), DAY), charge(DAY, 'p3', '31'), ...without(daily('2026-10-20', TODAY, 'p4', '2', euro), DAY), charge(DAY, 'p4', '42', euro)] },
  });
  matchProjects(app);
  const [usd, eur] = look(app).changes;
  // $20, $20 and $30 more, and €40.
  assert.deepEqual([usd.unit, usd.now, usd.usual, usd.extra], ['USD', '73', '3', '70']);
  assert.deepEqual([eur.unit, eur.now, eur.usual, eur.extra], ['EUR', '42', '2', '40']);
  assert.deepEqual(rows(usd, 'account'), [['Studio', '42', '2', '40'], ['Storage', '31', '1', '30']]);
  assert.equal(rows(eur, 'project')[0][0], 'Fern', 'one project is named as well');
  assert.match(eur.summary[0], /came from Fern\.$/);
  assert.deepEqual(usd.summary, ['$30.00 of the $70.00 came from Quill.', 'By account, $40.00 came from Studio.']);
  assert.equal(usd.days.find((d) => d.day === DAY).amount, '73', 'euros are not in it');
});

test('a budget that was put away does not count as one', async () => {
  const app = await harbor(odd);
  const { budget } = createBudget(app, { scope: 'project', target: look(app).project.key, amount: '100', currency: 'USD' });
  updateBudget(app, budget, { archived: true });
  assert.equal(look(app).project.budget, null);
  createBudget(app, { scope: 'provider', target: 'orbit', amount: '100', currency: 'USD' });
  assert.equal(look(app).project.budget, null, 'one for something else is not one for this');
});

test('what two accounts share is a minimum when one of them could not be read', async () => {
  const mine = (id) => [...without(daily('2026-10-20', TODAY, id, '2', { item: 'image' }), DAY)];
  const app = await shared([...mine('p1'), image(DAY, '30')], mine('p2'));
  unread(app, 'Storage', DAY);
  const [c] = look(app).changes;
  assert.deepEqual(cut(c, 'item').rows.map((r) => [r.name, r.now, r.usual, r.extra, r.least]), [['image', '30', '4', '26', true]]);
  assert.deepEqual(rows(c, 'account'), [['Studio', '30', '2', '28'], ['Storage', null, '2', null]], 'and what is unknown comes last');
});

/** The charges of one key on some days, with $4 a day on all others. */
const days = (id, special) => [...without(daily('2026-10-20', TODAY, id, '4'), ...Object.keys(special)), ...Object.entries(special).map(([day, amount]) => charge(day, id, amount))];
const alertOn = (app, day) => openAlerts(app).find((a) => a.kind === 'spike' && a.key.endsWith(day));
const lookOn = (app, day) => plainly(investigate(app, alertOn(app, day).id));

test('it did go on when the days after were like it, and it can come back', async () => {
  const three = lookOn(await harbor(days('p1', { '2026-12-05': '26', '2026-12-06': '26', '2026-12-07': '26' })), '2026-12-05').changes[0];
  assert.deepEqual([three.state, three.perMonth, three.summary.at(-1)], ['over', null, 'There were more days like this, the last one known is Dec 7, 2026. On Dec 9, 2026, the last full day, it came to $4.00.']);
  const again = lookOn(await harbor(days('p1', { '2026-12-04': '26', [TODAY]: '26' })), '2026-12-04').changes[0];
  assert.deepEqual([again.state, again.perMonth, again.summary.at(-1)], ['back', null, 'It came back: today, it came to $26.00 so far.']);
  const app = await harbor(days('p1', { '2026-12-05': '26' }));
  unread(app, 'Studio', '2026-12-07');
  assert.equal(lookOn(app, '2026-12-05').changes[0].summary.at(-1), 'On Dec 9, 2026, the last full day, it came to $4.00. Not every day in between is known in full.');
});

test('it is not over while another account of the project is still high', async () => {
  const app = await shared(days('p1', { [DAY]: '26' }), days('p2', { [DAY]: '24', '2026-12-09': '24' }));
  const [c] = lookOn(app, DAY).changes;
  // $4 and $24 on the 9th.
  assert.deepEqual([c.state, c.summary[1]], ['going_on', 'It goes on: on Dec 9, 2026, it came to $28.00.']);
});

test('an account that is not read any more did not go down, and is named', async () => {
  const early = '2026-12-03T12:00:00Z';
  const until = (list, day) => list.filter((e) => e.day <= day);
  for (const [kind, special] of [['spike', { [DAY]: '40' }], ['step', Object.fromEntries(['03', '04', '05', '06', '07', '08', '09', '10'].map((d) => [`2026-12-${d}`, '20']))]]) {
    const app = await shared(until(days('p1', special), '2026-12-03'), until(daily('2026-10-20', TODAY, 'p2', '2'), '2026-12-03'), { now: early });
    await disconnect(app, app.uids.b);
    app.answers.a.entries = days('p1', special);
    await runSync(app.at('2026-12-10T12:00:00Z'));
    const found = look(app, kind);
    const storage = cut(found.changes[0], 'account').rows.find((r) => r.name === 'Storage');
    // $2 were read on December 3, one of the seven days a higher level is about.
    assert.deepEqual([storage.now, storage.extra, storage.least], kind === 'spike' ? [null, null, false] : ['0.285714286', null, true], kind);
    assert.doesNotMatch(found.changes[0].summary[0], /went down|All of/, kind);
    assert.equal(found.certainty[0], 'Storage is not read any more. What it cost since then is unknown.', kind);
    assert.ok(!found.certainty.some((text) => text.startsWith('The provider reported every')), kind);
  }
});

test('less than usual on a day that was read in part is no saving', async () => {
  const app = await shared(days('p1', { [DAY]: '26' }), days('p2', { [DAY]: '1' }));
  unread(app, 'Storage', DAY);
  const storage = cut(look(app).changes[0], 'account').rows.find((r) => r.name === 'Storage');
  assert.deepEqual([storage.now, storage.usual, storage.extra, storage.least], ['1', '4', null, true]);
});

test('a higher level that is back down, and days of it that could not be read', async () => {
  const high = (...list) => Object.fromEntries(list.map((d) => [`2026-12-${d}`, '20']));
  const down = look(await harbor(days('p1', high('03', '04', '05', '06', '07', '08'))), 'step').changes[0];
  assert.deepEqual([down.state, down.since, down.perMonth], ['unknown', null, null]);
  assert.equal(down.summary.at(-1), 'On Dec 9, 2026, the last full day, it came to $4.00, no more than a day did before.');
  const app = await harbor(days('p1', high('01', '02', '03', '04', '05', '06', '07', '08', '09', '10')));
  unread(app, 'Studio', DAY, '2026-12-09');
  assert.equal(look(app, 'step').certainty[0], 'Some of the last days are not known in full for Studio. They are left out.');
});

test('what costs money again today is not over', async () => {
  const app = await harbor([charge('2026-10-20', 'p1', '1')], { now: '2026-10-25T12:00:00Z' });
  app.answers.a.entries.push(charge('2026-12-09', 'p1', '7'), charge(TODAY, 'p1', '30'));
  await runSync(app.at('2026-12-10T12:00:00Z'));
  await runSync(app);
  assert.equal(look(app, 'step').certainty[0], 'Today is not over. This is what is known so far.');
});

test('the words fit when others moved as well', async () => {
  const say = async (b) => {
    const all = [...days('p1', { [DAY]: '26' }), ...b];
    const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'live'), project('p2', 'files'), project('p3', 'mail')], entries: all } });
    const { project: uid } = createProject(app, { name: 'Harbor' });
    assign(app, { items: [`account:${app.uids.a}`], to: [{ project: uid }] });
    return look(app).changes[0].summary[0];
  };
  // One up by $5 and one down by $5: $22 more, and not all of it from one.
  assert.equal(await say([...days('p2', { [DAY]: '9' }), ...without(daily('2026-10-20', TODAY, 'p3', '6'), DAY), charge(DAY, 'p3', '1')]), 'live at Studio went up by $22.00. Everything else together came to about the same.');
  assert.equal(await say([...without(daily('2026-10-20', TODAY, 'p2', '0.00004'), DAY), charge(DAY, 'p2', '0.00001')]), 'Nearly all of the $22.00 came from live at Studio.');
});

test('usual days that are estimates are no reported amounts', async () => {
  const usual = without(daily('2026-10-20', TODAY, 'p1', '4', { class: 'estimated' }), DAY);
  assert.equal(look(await harbor([...usual, charge(DAY, 'p1', '26')])).certainty[0], 'Part of what is usual is estimated, for example from a balance that fell.');
});

test('a row leads to its own currency', async () => {
  const euro = { unit: 'EUR' };
  const app = await harbor([...days('p1', { [DAY]: '30' }), ...without(daily('2026-10-20', TODAY, 'p1', '1', euro), DAY), charge(DAY, 'p1', '50', euro)]);
  const found = openAlerts(app).find((a) => a.kind === 'spike' && a.key.includes(':EUR:'));
  const [c] = plainly(investigate(app, found.id)).changes;
  const { view, item, ...question } = Object.fromEntries(new URLSearchParams(cut(c, 'item').rows[0].go.replace('spend?', '')));
  assert.deepEqual(plainly(spend(app, question)).units.map((u) => [u.unit, u.total.gross]), [['EUR', '50']]);
});
