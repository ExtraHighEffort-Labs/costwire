import test from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../../src/sync/run.mjs';
import { connect, disconnect, updateAccount } from '../../src/app/accounts.mjs';
import { alertHistory, dismissAlert, listAlerts, openAlerts, reopenAlert, snoozeAlert } from '../../src/app/alerts.mjs';
import { createBudget, updateBudget } from '../../src/app/budgets.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { listAccounts } from '../../src/app/accounts-view.mjs';
import { overview } from '../../src/app/overview.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { assign, createProject, matchProjects } from '../../src/app/projects.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, project, sourceId, uidOf, withOrbit } from '../helpers/scenes.mjs';

const kinds = (app) => openAlerts(app).map((a) => a.kind);
const only = (app, kind) => openAlerts(app).filter((a) => a.kind === kind);
const TODAY = '2026-12-10';

const harbor = (entries, options) => withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries } }, options).then((app) => {
  matchProjects(app);
  return app;
});

test('a steady project raises nothing', async () => {
  const app = await harbor(daily('2026-10-20', TODAY, 'p1', '4'));
  assert.deepEqual(openAlerts(app), []);
});

test('a prepaid balance about to run out is one alert, not three', async () => {
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  const start = 40;
  app.answers.w = dollars(String(start));
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' }, name: 'Relay' });
  await runSync(app);
  for (let i = 1; i <= 8; i++) {
    app.answers.w = dollars(String(start - 4 * i));
    await runSync(app.at(`2026-12-0${i + 1}T00:00:00Z`));
  }
  // $8 left at $4 a day.
  let [a] = only(app, 'balance');
  assert.deepEqual([a.severity, a.title, a.scope.account], ['warning', 'Relay runs out in about 2 days', account]);
  assert.deepEqual(a.evidence.slice(0, 2), [{ label: 'Balance', amount: '8', unit: 'USD' }, { label: 'Usual day (last 7 full days)', amount: '4', unit: 'USD' }]);
  // Half a day later, still not read again: less than two days.
  app.at('2026-12-09T12:00:00Z');
  [a] = only(app, 'balance');
  assert.deepEqual([a.severity, a.title], ['critical', 'Relay runs out in about a day']);
  assert.equal(only(app, 'balance').length, 1);

  app.answers.w = dollars('0');
  await runSync(app.at('2026-12-11T00:00:00Z'));
  assert.equal(only(app, 'balance')[0].title, 'Relay is out of money');
  app.answers.w = dollars('100');
  await runSync(app.at('2026-12-12T00:00:00Z'));
  assert.deepEqual(only(app, 'balance'), []);
  assert.equal(listAlerts(app).past[0].kind, 'balance');
});

test('a low balance nobody uses is left alone, unless its owner set a level', async () => {
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  app.answers.w = dollars('2');
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' } });
  await runSync(app);
  await runSync(app.at('2026-12-03T00:00:00Z'));
  assert.deepEqual(kinds(app), []);
  updateAccount(app, account, { lowBalance: '10' });
  assert.deepEqual(only(app, 'balance').map((a) => a.title), ['Wallet is running low']);
});

test('allowances', async () => {
  const app = await harbor([charge('2026-12-05', 'p1', '1')]);
  app.answers.a.quotas = [{ id: 'month', label: 'Emails', used: 2450, limit: 3000, unit: 'emails', period: 'month', resetsAt: '2027-01-01T00:00:00Z' }];
  await runSync(app);
  assert.deepEqual(only(app, 'quota').map((a) => [a.severity, a.title, a.detail]), [['warning', 'Studio has used 81% of its allowance', 'Emails: 2,450 of 3,000 emails per month. It starts again on Jan 1, 2027.']]);
  assert.deepEqual(only(app.at('2027-01-02T00:00:00Z'), 'quota'), [], 'a new month has begun, whatever was read last');
});

test('an allowance that runs out before it starts again', async () => {
  const quota = (resetsAt) => [{ id: 'month', label: 'Credits', used: 900, limit: 1200, unit: 'credits', period: 'month', resetsAt }];
  const app = await harbor(daily('2026-12-01', TODAY, 'p1', '100', { unit: 'credits' }));
  app.answers.a.quotas = quota('2026-12-25T00:00:00Z');
  await runSync(app);
  const [a] = only(app, 'quota');
  assert.deepEqual([a.severity, a.title, a.detail], ['warning', 'Studio runs out of credits in about 3 days', 'Credits: 900 of 1,200 credits per month. It uses 100 credits a day. It starts again on Dec 25, 2026.']);
  const [{ quotas: [shown] }] = listAccounts(app);
  assert.deepEqual([toDecimal(shown.left), toDecimal(shown.perDay), shown.runway.days, shown.early], ['300', '100', 3, true]);

  app.answers.a.quotas = quota('2026-12-12T00:00:00Z');
  await runSync(app);
  assert.deepEqual(only(app, 'quota'), [], 'it lasts until it starts again');

  // Without a balance, the warning level of an account is for its allowance.
  updateAccount(app, app.uids.a, { lowBalance: '400' });
  assert.deepEqual(only(app, 'quota').map((x) => x.title), ['Studio has used 75% of its allowance']);
});

test('a limit on part of an account is not measured by what the whole account spends', async () => {
  const app = await harbor(daily('2026-12-01', TODAY, 'p1', '10'));
  const budget = (more) => ({ id: 'gateway', label: 'Gateway budget', used: 0.1, limit: 5, unit: 'USD', period: 'month', resetsAt: '2027-01-01T00:00:00Z', after: 'stops', ...more });
  app.answers.a.quotas = [budget({ covers: 'the gateway' })];
  await runSync(app);
  assert.deepEqual(only(app, 'quota'), []);
  const [{ quotas: [shown] }] = listAccounts(app);
  assert.deepEqual([shown.perDay, shown.runway, shown.early], [null, { reason: 'part' }, false]);

  app.answers.a.quotas = [budget({ covers: 'the gateway', used: 5 })];
  await runSync(app);
  assert.deepEqual(only(app, 'quota').map((a) => [a.severity, a.title, a.detail]), [
    ['critical', 'The gateway at Studio has reached its limit', 'Gateway budget: $5.00 of $5.00 per month. It starts again on Jan 1, 2027. Past this, Orbit stops the service.'],
  ]);

  // The same limit on everything does run out: $4.90 is half a day.
  app.answers.a.quotas = [budget({})];
  await runSync(app);
  assert.deepEqual(only(app, 'quota').map((a) => a.title), ['Studio reaches its limit in less than a day']);
});

test('a limit that stops nothing is only mentioned once it is passed', async () => {
  const app = await harbor([charge('2026-12-05', 'p1', '1')]);
  const say = async (quota) => {
    app.answers.a.quotas = [{ id: 'q', label: 'Traffic', limit: 100, unit: 'GB', period: 'month', resetsAt: '2027-01-01T00:00:00Z', ...quota }];
    await runSync(app);
    return only(app, 'quota').map((a) => [a.severity, a.title, a.detail]);
  };
  assert.deepEqual(await say({ used: 95, after: 'billed' }), []);
  assert.deepEqual(await say({ used: 104, after: 'billed' }), [['info', 'Studio has used what its plan includes', 'Traffic: 104 of 100 GB per month. It starts again on Jan 1, 2027. Orbit bills what goes beyond.']]);
  assert.deepEqual(await say({ used: 104, after: 'billed', unit: 'USD' }), [], 'money that is billed from there on already shows as spend');
  assert.deepEqual(await say({ used: 95, after: 'notice', unit: 'USD' }), []);
  assert.deepEqual(await say({ used: 104, after: 'notice', unit: 'USD' }), [['warning', 'Studio has passed the amount you set', 'Traffic: $104.00 of $100.00 per month. It uses $0.14 a day. It starts again on Jan 1, 2027. Orbit keeps going and bills it.']]);
  assert.deepEqual((await say({ used: 104 })).map((a) => a.slice(0, 2)), [['warning', 'Studio has used up its allowance']], 'nobody said what happens then');
});

test('credit at a provider that bills the rest is a heads-up, not an emergency', async () => {
  const app = await harbor(daily('2026-12-01', '2026-12-31', 'p1', '4'));
  const read = async (time, amount, more) => {
    app.answers.a.readings = [{ unit: 'USD', amount, label: 'Credit', ...more }];
    await runSync(app.at(time));
    return only(app, 'balance').map((a) => [a.severity, a.title, a.detail]);
  };
  assert.deepEqual(await read('2026-12-10T13:00:00Z', '0'), []);
  assert.deepEqual(listAccounts(app)[0].balances, [], 'most accounts there never had credit');
  assert.deepEqual(await read('2026-12-10T14:00:00Z', '12'), [['info', 'The credit of Studio runs out in about 3 days', '$12.00 is left, and it uses $4.00 a day. After that, Orbit bills what you use.']]);
  assert.deepEqual(await read('2026-12-13T14:00:00Z', '0'), []);
  assert.equal(toDecimal(listAccounts(app)[0].balances[0].amount), '0', 'credit that is used up is worth showing');

  // Money for one product says nothing about how long the account lasts.
  assert.deepEqual(await read('2026-12-14T14:00:00Z', '3', { pays: 'inference only' }), []);
  const [{ balances: [b] }] = listAccounts(app);
  assert.deepEqual([b.pays, b.after, b.runway], ['inference only', 'billed', { reason: 'part' }]);
  updateAccount(app, app.uids.a, { lowBalance: '5' });
  assert.deepEqual(only(app, 'balance').map((a) => [a.title, a.detail]), [['The credit of Studio is running low', '$3.00 is left. The warning level is $5.00. After that, Orbit bills what you use. It pays for inference only.']]);
});

test('a balance the provider no longer shows is unknown, not running out', async () => {
  const app = await harbor(daily('2026-12-01', TODAY, 'p1', '4'));
  app.answers.a.readings = dollars('10');
  await runSync(app);
  assert.deepEqual(only(app, 'balance').map((a) => a.title), ['The credit of Studio runs out in about 2 days']);
  assert.equal(overview(app).balances.length, 1);

  delete app.answers.a.readings; // the key was replaced by one that may not see it
  await runSync(app.at('2026-12-13T12:00:00Z'));
  assert.deepEqual(only(app, 'balance'), []);
  const [{ balances: [b] }] = listAccounts(app);
  assert.deepEqual([b.current, b.runway, b.readAt], [false, { reason: 'not_read' }, '2026-12-10T12:00:00.000Z']);
  assert.deepEqual(overview(app).balances, []);

  // While the account cannot be read at all, the money is still being used.
  app.answers.a = { identity: { id: 'org_a', label: 'Studio' }, entries: daily('2026-12-01', TODAY, 'p1', '4'), readings: dollars('20') };
  await runSync(app.at('2026-12-14T12:00:00Z'));
  app.answers.a = () => reply(500, {});
  await runSync(app.at('2026-12-16T12:00:00Z'));
  assert.equal(only(app, 'balance').length, 1);
});

test('budgets: used, on course to go over, over', async () => {
  const app = await harbor(daily('2026-11-01', TODAY, 'p1', '2'));
  const { budget } = createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '24', currency: 'USD', warnAt: [80] });
  assert.deepEqual(only(app, 'budget').map((a) => [a.severity, a.title]), [['warning', 'Harbor is on course to go over budget']]);
  updateBudget(app, budget, { amount: '19' });
  assert.deepEqual(only(app, 'budget').map((a) => [a.severity, a.title, a.detail]), [['critical', 'Harbor is over budget', '$20.00 spent of $19.00, with 21 days to go.']]);
  updateBudget(app, budget, { amount: '100' });
  assert.deepEqual(only(app, 'budget'), []);
});

test('on the last day of a budget there are no days left to divide by', async () => {
  const app = await harbor(daily('2026-12-01', '2026-12-31', 'p1', '2'), { now: '2026-12-31T12:00:00Z' });
  // 31 × $2 so far, and $1 until midnight.
  const { budget } = createBudget(app, { scope: 'project', target: uidOf(app, 'Harbor'), amount: '62.50', currency: 'USD' });
  const [a] = only(app, 'budget');
  assert.equal(a.detail, '$63.00 expected by Dec 31, 2026, $0.50 more than the budget. Only $0.50 more would stay inside it.');
  assert.deepEqual([a.evidence.at(-1).label, a.evidence.at(-1).amount], ['Possible until it ends', '0.5']);
  updateBudget(app, budget, { amount: '60' });
  assert.equal(only(app, 'budget')[0].detail, '$62.00 spent of $60.00, on its last day.');
});

test('an account that cannot be read: a refused key at once, an outage only when it lasts', async () => {
  const app = await harbor([charge('2026-12-05', 'p1', '1')]);
  const good = app.answers.a;
  app.answers.a = reply(503, { error: 'down' });
  await runSync(app.at('2026-12-10T14:00:00Z'));
  assert.deepEqual(only(app, 'sync'), []);
  await runSync(app.at('2026-12-10T19:00:00Z'));
  assert.deepEqual(only(app, 'sync').map((a) => [a.severity, a.title]), [['info', 'Studio cannot be read']]);
  app.answers.a = reply(401, { error: 'bad key' });
  await runSync(app.at('2026-12-10T20:00:00Z'));
  assert.deepEqual(only(app, 'sync').map((a) => [a.severity, a.title]), [['warning', 'Studio refuses its key']]);
  app.answers.a = good;
  await runSync(app.at('2026-12-10T21:00:00Z'));
  assert.deepEqual(only(app, 'sync'), []);
});

test('an account that always had usage and suddenly has none', async () => {
  const app = await harbor(daily('2026-11-01', '2026-12-05', 'p1', '2'));
  assert.deepEqual(only(app, 'quiet').map((a) => [a.title, a.detail]), [['Studio went quiet', 'Nothing new for 4 days. Before that it had usage almost every day.']]);
  // Tax and money that comes back are no sign of life.
  const taxed = await harbor([...daily('2026-11-01', '2026-12-05', 'p1', '2'), charge('2026-12-08', 'p1', '1', { kind: 'tax' }), charge('2026-12-09', 'p1', '-1', { kind: 'refund' })]);
  assert.equal(only(taxed, 'quiet').length, 1);
  const now = await harbor([...daily('2026-11-01', '2026-12-05', 'p1', '2').filter((_, i) => i % 3 === 0)]);
  assert.deepEqual(only(now, 'quiet'), [], 'for an app used now and then, silence is normal');
  // Silence is worth a line after three days, seven at low sensitivity, two at high. The 9th was the last full day.
  for (const [sensitivity, last, notYet] of [['normal', '06', '07'], ['low', '02', '03'], ['high', '07', '08']]) {
    const silent = await Promise.all([last, notYet].map(async (day) => {
      const studio = await harbor(daily('2026-11-01', `2026-12-${day}`, 'p1', '2'));
      updateSettings(studio, { alerts: { sensitivity } });
      return only(studio, 'quiet').length;
    }));
    assert.deepEqual(silent, [1, 0], sensitivity);
  }
});

test('an expensive day says how much more it was and where it came from', async () => {
  const app = await harbor([...daily('2026-10-20', TODAY, 'p1', '4').filter((e) => e.day !== '2026-12-08'), charge('2026-12-08', 'p1', '26')]);
  const [a] = only(app, 'spike');
  assert.deepEqual([a.title, a.detail], ['Harbor used $26.00 on Dec 8, 2026', 'A usual day is $4.00. That is $22.00 more, mostly from Studio.']);
  assert.equal(only(app, 'spike').length, 1);
  assert.deepEqual(only(app, 'step'), [], 'one day is not a trend');
  // What is unusual shows in the usage, whoever pays for it.
  createCredit(app, { scope: 'provider', target: 'orbit', name: 'Grant', amount: '500', unit: 'USD', startsOn: '2026-12-01' });
  assert.equal(only(app, 'spike')[0].detail, 'A usual day is $4.00, before credits. That is $22.00 more, mostly from Studio.');
  assert.deepEqual(only(app.at('2026-12-20T12:00:00Z'), 'spike'), [], 'old news');
});

test('a day that was not read in full can still stand out: it cost at least that much', async () => {
  const app = await withOrbit({
    a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [...daily('2026-10-20', TODAY, 'p1', '4').filter((e) => e.day !== '2026-12-08'), charge('2026-12-08', 'p1', '26')] },
    b: { name: 'Storage', sources: [project('p1', 'Harbor')], entries: daily('2026-10-20', TODAY, 'p1', '1') },
  });
  const harborKey = createProject(app, { name: 'Harbor' }).project;
  assign(app, { items: Object.values(app.uids).map((uid) => `account:${uid}`), to: [{ project: harborKey }] });
  app.store.write(() => app.store.run("DELETE FROM coverage WHERE day = '2026-12-08' AND account_id = (SELECT id FROM accounts WHERE name = 'Storage')"));
  assert.deepEqual(only(app, 'spike').map((a) => [a.title, a.detail]), [['Harbor used at least $27.00 on Dec 8, 2026', 'A usual day is $5.00. That is $22.00 more, mostly from Studio.']]);
});

test('spending that moved to a higher level', async () => {
  const app = await harbor([...daily('2026-10-20', '2026-12-02', 'p1', '2'), ...daily('2026-12-03', TODAY, 'p1', '6')]);
  const [a] = only(app, 'step');
  assert.deepEqual([a.severity, a.title, a.detail], ['warning', 'Harbor costs more than it did', '$6.00 a day this past week, up from $2.00. At this level it adds $120.00 a month.']);
});

test('a project that began last week is new, not dearer than before', async () => {
  const fresh = await harbor(daily('2026-12-02', TODAY, 'p1', '6'));
  assert.deepEqual(only(fresh, 'step'), []);
  // After three weeks there is something to compare with, and it is counted from its first day.
  const grown = await harbor([...daily('2026-11-14', '2026-12-02', 'p1', '2'), ...daily('2026-12-03', TODAY, 'p1', '6')]);
  const [a] = only(grown, 'step');
  assert.equal(a.detail, '$6.00 a day this past week, up from $2.00. At this level it adds $120.00 a month.');
  assert.deepEqual(a.evidence.map((e) => e.label), ['Per day, last 7 full days', 'Per day, the 19 days before']);
});

test('a project that cost nothing for weeks starts again', async () => {
  const app = await harbor([charge('2026-10-20', 'p1', '1')], { now: '2026-10-25T12:00:00Z' });
  app.answers.a.entries.push(charge('2026-12-08', 'p1', '7'), charge('2026-12-09', 'p1', '30'));
  await runSync(app.at('2026-12-10T12:00:00Z'));
  await runSync(app);
  assert.deepEqual(only(app, 'step').map((a) => [a.title, a.detail]), [['Harbor started costing money again', '$37.00 on 2 days, after four weeks without any.']]);
  // The same charges on something that was only just created are no surprise.
  const fresh = await harbor([charge('2026-12-08', 'p1', '7'), charge('2026-12-09', 'p1', '30')]);
  assert.deepEqual(only(fresh, 'step'), []);
});

test('development that costs more than production', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'default')], entries: [...daily('2026-12-01', TODAY, 'p1', '1'), ...daily('2026-12-01', TODAY, 'p2', '3')] } });
  const { project: uid } = createProject(app, { name: 'Harbor' });
  assign(app, { items: [`source:${sourceId(app, 'p1')}`], to: [{ project: uid, environment: 'production' }] });
  assert.deepEqual(only(app, 'development'), []);
  assign(app, { items: [`source:${sourceId(app, 'p2')}`], to: [{ project: uid, environment: 'staging' }] });
  assert.deepEqual(only(app, 'development').map((a) => a.detail), ['$30.00 for development and staging this month, $10.00 for production.']);
});

test('a stopped machine that still costs money', async () => {
  const app = await harbor([charge('2026-12-05', 'p1', '1')]);
  app.answers.a.resources = [
    { id: '7', name: 'gpu-box', kind: 'GPU instance', state: 'stopped', perHour: '0.02', unit: 'USD' },
    { id: '8', name: 'busy', kind: 'GPU instance', state: 'running', perHour: '2', unit: 'USD' },
    { id: '9', name: 'crumbs', kind: 'volume', state: 'stopped', perHour: '0.0001', unit: 'USD' },
  ];
  await runSync(app);
  assert.deepEqual(only(app, 'idle').map((a) => [a.severity, a.title, a.detail]), [['warning', 'gpu-box is stopped but still costs money', 'This GPU instance at Studio costs $14.60 a month while it is not running.']]);
});

test('renewals, trials and credits that end', async () => {
  const app = await harbor([charge('2026-12-05', 'p1', '20')]);
  createExpense(app, { name: 'Domain', amount: '18', currency: 'USD', period: 'year', startsOn: '2025-12-18' });
  createExpense(app, { name: 'Server', amount: '40', currency: 'USD', period: 'month', startsOn: '2026-01-12' });
  createExpense(app, { name: 'Editor', amount: '9', currency: 'USD', period: 'month', startsOn: '2026-12-01', trialUntil: '2026-12-11' });
  createCredit(app, { scope: 'provider', target: 'orbit', name: 'Start-up grant', amount: '300', unit: 'USD', period: 'once', startsOn: '2026-12-01', endsOn: '2026-12-20' });
  assert.deepEqual(openAlerts(app).map((a) => [a.kind, a.severity, a.title]), [
    ['renewal', 'warning', 'The Editor trial ends tomorrow'], ['credit', 'warning', 'Start-up grant ends on Dec 20, 2026'], ['renewal', 'info', 'Domain renews in 8 days'],
  ]);
  // $20 were used on one day, and by the usual pace $30 more will be until then.
  assert.equal(only(app, 'credit')[0].detail, '$280.00 of $300.00 is left. If nothing changes, about $250.00 will still be there and is lost.');
});

test('a credit that ends is only said to be lost as far as the forecast leaves it over', async () => {
  // A credit of $150 until December 17. Today is half over, and seven days follow: 7.5 days of what a day costs.
  const ending = async (perDay, today, amount = '150') => {
    const app = await harbor([...daily('2026-12-01', '2026-12-09', 'p1', perDay), charge(TODAY, 'p1', today)]);
    createCredit(app, { scope: 'provider', target: 'orbit', name: 'Grant', amount, unit: 'USD', period: 'once', startsOn: '2026-12-01', endsOn: '2026-12-17' });
    const [a] = only(app, 'credit');
    return [a.severity, a.detail, a.evidence.map((e) => [e.label, e.amount])];
  };
  const by = 'Expected by Dec 17, 2026';
  // 9 × 10 + 5 = 95 used, and 75 to come is more than the 55 that are left.
  assert.deepEqual(await ending('10', '5'), ['info', '$55.00 of $150.00 is left. If nothing changes, it is used up by then.', [['Credit', '150'], ['Used', '95'], [by, '150']]]);
  // 9 × 2 + 1 = 19 used, 15 to come.
  assert.deepEqual(await ending('2', '1'), ['warning', '$131.00 of $150.00 is left. If nothing changes, about $116.00 will still be there and is lost.', [['Credit', '150'], ['Used', '19'], [by, '34']]]);
  // Of $200 a tenth is left over: worth knowing, no warning.
  assert.deepEqual((await ending('11', '5.5', '205')).slice(0, 2), ['info', '$100.50 of $205.00 is left. If nothing changes, about $18.00 will still be there and is lost.']);
});

test('a credit that is used up and ends says what comes after it, in its own rhythm', async () => {
  for (const [period, every, rhythm] of [['month', 1, 'every month'], ['month', 3, 'every 3 months'], ['year', 1, 'every year']]) {
    const app = await harbor([charge('2026-12-05', 'p1', '20')]);
    createCredit(app, { scope: 'provider', target: 'orbit', name: 'Grant', amount: '10', unit: 'USD', period, every, startsOn: '2026-12-01', endsOn: '2026-12-20' });
    assert.deepEqual(only(app, 'credit').map((a) => [a.severity, a.detail]), [['info', `From the next day on, Orbit costs up to $10.00 more ${rhythm}.`]]);
  }
});

test('a bill that changed after the fact, and one account connected twice', async () => {
  const app = await harbor([charge('2026-12-05', 'p1', '10')]);
  app.answers.a = { ...app.answers.a, entries: [charge('2026-12-05', 'p1', '15')] };
  await runSync(app.at('2026-12-11T12:00:00Z'));
  assert.deepEqual(only(app, 'revision').map((a) => a.detail), ['Studio: 1 finished day now costs $5.00 more than before.']);

  // A day that changes again and again within a week: what counts is the first amount and the last.
  const changed = async (...amounts) => {
    const steps = await harbor([charge('2026-12-05', 'p1', amounts[0])]);
    for (const [i, amount] of amounts.slice(1).entries()) {
      steps.answers.a = { ...steps.answers.a, entries: [charge('2026-12-05', 'p1', amount)] };
      await runSync(steps.at(`2026-12-${11 + i}T12:00:00Z`));
    }
    return only(steps, 'revision').map((a) => [a.detail, a.evidence.slice(0, 2).map((e) => e.amount)]);
  };
  assert.deepEqual(await changed('20', '26', '29'), [['Studio: 1 finished day now costs $9.00 more than before.', ['20', '29']]]);
  assert.deepEqual(await changed('100', '104', '108', '112'), [['Studio: 1 finished day now costs $12.00 more than before.', ['100', '112']]]);
  assert.deepEqual(await changed('100', '104', '108'), [], 'less than a tenth');
  assert.deepEqual(await changed('20', '26', '20'), [], 'and back again');

  const twins = testApp({ now: '2026-12-01T00:00:00Z' });
  for (const key of ['a', 'b']) {
    twins.answers[key] = dollars('30');
    await connect(twins, { provider: 'wallet', values: { key } });
  }
  for (let i = 0; i < 5; i++) {
    twins.answers.a = twins.answers.b = dollars(String(30 - i));
    await runSync(twins.at(`2026-12-0${i + 1}T00:00:00Z`));
  }
  assert.deepEqual(only(twins, 'duplicate').map((a) => a.title), ['Wallet and Wallet 2 look like one account']);
});

test('dismissed stays dismissed until it gets worse; snoozed comes back; over is over', async () => {
  const app = await harbor(daily('2026-11-01', TODAY, 'p1', '2'));
  const { budget } = createBudget(app, { scope: 'all', amount: '30', currency: 'USD' });
  const [a] = only(app, 'budget');
  assert.equal(openAlerts(app), openAlerts(app), 'asking again costs nothing');
  dismissAlert(app, a.id);
  await runSync(app.at('2026-12-10T18:00:00Z'));
  assert.deepEqual(only(app, 'budget'), []);
  updateBudget(app, budget, { amount: '15' });
  assert.deepEqual(only(app, 'budget').map((x) => [x.id, x.severity]), [[a.id, 'critical']], 'the same alert, now critical');

  snoozeAlert(app, a.id, 3);
  assert.deepEqual([only(app, 'budget').length, listAlerts(app).snoozed.length], [0, 1]);
  assert.equal(only(app.at('2026-12-13T19:00:00Z'), 'budget').length, 1);
  updateBudget(app, budget, { amount: '500' });
  assert.deepEqual([only(app, 'budget').length, listAlerts(app).past.length], [0, 1]);
  assert.throws(() => reopenAlert(app, a.id), /over already/);
  updateBudget(app, budget, { amount: '15' });
  assert.equal(only(app, 'budget')[0].times, 2);
  assert.deepEqual(alertHistory(app, a.id).map((h) => h.state), ['open', 'dismissed', 'open', 'snoozed', 'open', 'resolved', 'open']);
  assert.throws(() => snoozeAlert(app, a.id, 0), /1 to 90/);
});

test('kinds can be turned off, and sensitivity changed', async () => {
  const entries = [...daily('2026-10-20', TODAY, 'p1', '4').filter((e) => e.day !== '2026-12-08'), charge('2026-12-08', 'p1', '11')];
  const app = await harbor(entries);
  assert.equal(only(app, 'spike').length, 1);
  updateSettings(app, { alerts: { sensitivity: 'low' } });
  assert.equal(only(app, 'spike').length, 0);
  updateSettings(app, { alerts: { sensitivity: 'normal', off: ['spike'] } });
  assert.equal(only(app, 'spike').length, 0);
  assert.throws(() => updateSettings(app, { alerts: { off: ['nonsense'] } }), { name: 'UserError' });
  assert.throws(() => updateSettings(app, { alerts: { runwayDays: 0 } }), { field: 'runwayDays' });
});

test('many projects at once become one alert', async () => {
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const entries = ids.flatMap((id) => [...daily('2026-10-20', TODAY, id, '4').filter((e) => e.day !== '2026-12-08'), charge('2026-12-08', id, '80')]);
  const app = await withOrbit({ a: { name: 'Studio', sources: ids.map((id) => project(id, `App ${id}`)), entries } });
  matchProjects(app);
  assert.deepEqual(only(app, 'spike').map((a) => a.title), ['5 projects used more than usual on Dec 8, 2026']);
});


test('a member of an organization that is connected on its own as well is pointed out', async () => {
  const app = await withOrbit({
    whole: { name: 'Organization', sources: [project('org_part', 'Member')], entries: daily('2026-12-01', TODAY, 'org_part', '3') },
    part: { name: 'Member', sources: [project('p9', 'Harbor')], entries: daily('2026-12-01', TODAY, 'p9', '3') },
    other: { name: 'Elsewhere', sources: [project('p7', 'Atlas')], entries: daily('2026-12-01', TODAY, 'p7', '3') },
  });
  const found = only(app, 'duplicate');
  assert.deepEqual(found.map((a) => [a.title, a.scope.account, a.evidence]), [['Member is counted twice', app.uids.part, [{ label: 'Listed in Organization as', text: 'Member' }]]]);
  await disconnect(app, app.uids.part);
  assert.deepEqual(only(app, 'duplicate'), [], 'its history up to then stays, and nothing is added twice from now on');
});

test('what is over says whether it was solved or is just not looked for', async () => {
  const app = await harbor(daily('2026-11-01', TODAY, 'p1', '2'));
  const { budget } = createBudget(app, { scope: 'all', amount: '15', currency: 'USD' });
  const [a] = only(app, 'budget');
  assert.equal(a.since, app.now().toISOString());
  app.at('2026-12-10T20:00:00Z');
  assert.equal(only(app, 'budget')[0].since, a.since, 'it began when it was first seen');
  updateSettings(app, { alerts: { off: ['budget'] } });
  const past = () => listAlerts(app).past.map((x) => [x.id, x.watched]);
  assert.deepEqual([only(app, 'budget').length, past()], [0, [[a.id, false]]]);
  updateBudget(app, budget, { amount: '500' });
  updateSettings(app, { alerts: { off: [] } });
  assert.deepEqual([only(app, 'budget').length, past()], [0, [[a.id, true]]]);
  // Over and open again: the time counts from the new beginning, and it is the same alert.
  app.at('2026-12-11T09:00:00Z');
  updateBudget(app, budget, { amount: '15' });
  assert.deepEqual(only(app, 'budget').map((x) => [x.id, x.since, x.times]), [[a.id, '2026-12-11T09:00:00.000Z', 2]]);
});
