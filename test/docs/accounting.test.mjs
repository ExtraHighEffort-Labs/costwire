// The worked examples in docs/accounting.md, put through CostWire itself.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addBalanceEvent, connect, removeBalanceEvent } from '../../src/app/accounts.mjs';
import { createCredit, listCredits } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { spend } from '../../src/app/spend.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { charge, daily, plainly, project, withOrbit } from '../helpers/scenes.mjs';

const doc = readFileSync('docs/accounting.md', 'utf8');
/** The page still says what is checked here. */
const says = (...sentences) => { for (const s of sentences) assert.ok(doc.includes(s), `docs/accounting.md no longer says: ${s}`); };
const dollarsIn = (app, question) => plainly(spend(app, question)).units.find((u) => u.unit === 'USD') ?? null;

test('the forecast', async () => {
  says('It is noon on December 18. $170 was spent so far, and the last seven full days cost $10 each.', 'Half of today and 13 days are left, which is $135.', 'A plan for $20 comes round on December 28. The forecast is $170 + $135 + $20 = $325.');
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-11-28', 'p1', '20', { kind: 'fee', item: 'plan' }), ...daily('2026-12-01', '2026-12-17', 'p1', '10')] } }, { now: '2026-12-18T12:00:00Z' });
  const month = dollarsIn(app, { period: 'month' });
  assert.deepEqual([month.total.net, month.forecast.net], ['170', '325']);
});

test('a balance that falls, and one that rises', async () => {
  says('On Monday at 08:00 the balance is $40, on Tuesday at 08:00 it is $34.', 'Monday gets $4 and Tuesday $2.', 'On Wednesday at 08:00 the balance is $50.', 'Enter the top-up of $20, and the spend is $34 + $20 − $50 = $4.');
  const app = testApp({ now: '2026-12-07T08:00:00Z' }); // a Monday
  let left = '40';
  app.answers.w = () => dollars(left);
  const { account } = await connect(app, { provider: 'wallet', values: { key: 'w' } });
  await runSync(app);
  const on = (day) => dollarsIn(app, { from: day, to: day })?.total.net ?? '0';
  const gaps = () => plainly(spend(app, { from: '2026-12-08', to: '2026-12-09' })).coverage.flatMap((a) => a.gaps.map((g) => g.reason));

  left = '34';
  await runSync(app.at('2026-12-08T08:00:00Z'));
  assert.deepEqual([on('2026-12-07'), on('2026-12-08')], ['4', '2']);

  left = '50';
  await runSync(app.at('2026-12-09T08:00:00Z'));
  assert.deepEqual([on('2026-12-08'), on('2026-12-09')], ['2', '0']);
  assert.ok(gaps().includes('top_up'), 'the days it touches are a minimum');
  says('up to four days before or after', 'When the balance shows no such rise, the top-up is not counted');
  await runSync(app.at('2026-12-20T08:00:00Z'));
  for (const [day, total] of [['2026-12-08', '6'], ['2026-12-09', '6'], ['2026-12-13', '6'], ['2026-12-17', '2']]) {
    const entry = addBalanceEvent(app, account, { kind: 'top_up', amount: '20', unit: 'USD', at: day });
    assert.equal(dollarsIn(app, { from: '2026-12-08', to: '2026-12-20' }).total.net, total, `entered for ${day}: $2 from before, and $4 if it fits`);
    assert.equal(gaps().includes('top_up'), total === '2');
    removeBalanceEvent(app, account, entry);
  }
});

test('a credit for every month', async () => {
  says('With a credit of $200 a month, $150 of usage costs you nothing and leaves $50. At $260 you pay $60. If $30 of that is refunded, you pay $30');
  const standing = async (...entries) => {
    const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries } }, { now: '2026-12-18T12:00:00Z' });
    createCredit(app, { scope: 'account', target: app.uids.a, amount: '200', unit: 'USD', period: 'month' });
    return [dollarsIn(app, { period: 'month' }).total.net, plainly(listCredits(app))[0].left];
  };
  assert.deepEqual(await standing(charge('2026-12-02', 'p1', '150')), ['0', '50']);
  assert.deepEqual(await standing(charge('2026-12-02', 'p1', '150'), charge('2026-12-03', 'p1', '110')), ['60', '0']);
  assert.deepEqual(await standing(charge('2026-12-02', 'p1', '150'), charge('2026-12-03', 'p1', '110'), charge('2026-12-04', 'p1', '-30', { kind: 'refund' })), ['30', '0']);
});

test('a yearly cost, on its day or evened out', async () => {
  says('A domain for $120 a year is two facts: $120 leaves your account once, and the domain costs about $10 a month.', 'The month of the renewal has $120, the other months nothing.');
  const app = testApp({ now: '2026-12-18T12:00:00Z' });
  createExpense(app, { name: 'Domain', amount: '120', currency: 'USD', period: 'year', startsOn: '2026-03-01' });
  const year = (expenses) => ['2026-03', '2026-04', '2026-10'].map((month) => Number(dollarsIn(app, { month, expenses })?.total.net ?? 0));
  assert.deepEqual(year('charged'), [120, 0, 0]);
  const [march, april, october] = year('spread');
  for (const month of [march, april, october]) assert.ok(Math.abs(month - 10) < 0.25, `${month} a month`);
  const whole = (expenses) => dollarsIn(app, { from: '2026-03-01', to: '2027-02-28', expenses }).forecast.net;
  assert.deepEqual([whole('charged'), whole('spread')], ['120', '120'], 'the same over the year it pays for');
});
