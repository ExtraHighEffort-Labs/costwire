import test from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../../src/sync/run.mjs';
import { connect, updateAccount } from '../../src/app/accounts.mjs';
import { listAccounts } from '../../src/app/accounts-view.mjs';
import { createCredit } from '../../src/app/credits.mjs';
import { createExpense } from '../../src/app/expenses.mjs';
import { matchProjects } from '../../src/app/projects.mjs';
import { updateSettings } from '../../src/app/settings.mjs';
import { dataV0, overviewV0, syncV0 } from '../../src/app/v0.mjs';
import { eachDay } from '../../src/engine/days.mjs';
import { importLegacy } from '../../src/store/legacy.mjs';
import { dollars, testApp } from '../helpers/app.mjs';
import { reply } from '../helpers/provider.mjs';
import { charge, daily, project, withOrbit } from '../helpers/scenes.mjs';

const card = (o, id) => o.cards.find((c) => c.id === id);
const TEN = ['openai', 'anthropic', 'twilio', 'deepseek', 'openrouter', 'elevenlabs', 'minimax', 'inception', 'resend', 'vast'];

/** Two wallets, read every midnight from December 1 to 9: one uses $2 a day, the other $1. */
async function wallets() {
  const app = testApp({ now: '2026-12-01T00:00:00Z' });
  app.answers.a = dollars('30');
  app.answers.b = dollars('100');
  const [one, two] = [await connect(app, { provider: 'wallet', values: { key: 'a' }, name: 'One' }), await connect(app, { provider: 'wallet', values: { key: 'b' }, name: 'Two' })];
  await runSync(app);
  for (let i = 1; i <= 8; i++) {
    app.answers.a = dollars(String(30 - 2 * i));
    app.answers.b = dollars(String(100 - i));
    await runSync(app.at(`2026-12-0${i + 1}T00:00:00Z`));
  }
  return Object.assign(app, { one: one.account, two: two.account });
}

test('the shape of 0.1.0, field by field', async () => {
  const empty = overviewV0(testApp());
  assert.deepEqual(Object.keys(empty), ['generatedAt', 'today', 'syncIntervalMinutes', 'staleAfterHours', 'headline', 'alerts', 'cards', 'projects', 'providers', 'connections', 'credits']);
  assert.deepEqual(Object.keys(empty.headline), ['currency', 'today', 'd7', 'month', 'burnPerDay', 'projectedMonth', 'monthPaid', 'projectedPaid', 'credits', 'excluded', 'stale']);
  assert.deepEqual(empty.cards.map((c) => c.id).sort(), [...TEN].sort());
  assert.deepEqual(new Set(Object.keys(empty.cards[0])), new Set(['id', 'name', 'kind', 'color', 'connected', 'quota', 'quotas', 'extras', 'notes', 'unavailable', 'threshold', 'burn', 'runway', 'runwayNote', 'coverageFrom', 'status', 'hero', 'balance', 'spendUnit', 'spend', 'series', 'projects']));
  assert.deepEqual(Object.keys(empty.cards[0].status), ['state', 'lastGoodAt', 'lastAttemptAt', 'error', 'message']);
  assert.equal(card(empty, 'openai').series.length, 90);
  assert.equal(card(empty, 'inception').status.state, 'unsupported');
  assert.equal(card(empty, 'openai').status.state, 'not_connected');
  assert.deepEqual([empty.headline.today, empty.headline.month, empty.headline.burnPerDay, empty.headline.monthPaid], [0, 0, 0, null]);
  assert.deepEqual(empty.connections.inception, { connected: false, unsupported: true });

  // Plain numbers all the way down: a reader of 0.1.0 never saw text or BigInt.
  const app = await wallets();
  const full = overviewV0(app);
  JSON.stringify(full, (key, value) => (assert.notEqual(typeof value, 'bigint', key), value));
  const { headline } = full;
  const wallet = card(full, 'wallet');
  const numbers = [headline.today, headline.d7, headline.month, headline.burnPerDay, headline.projectedMonth, wallet.balance.amount, wallet.threshold.amount, wallet.spend.today, wallet.spend.d7, wallet.spend.d30, wallet.burn.perDay, wallet.burn.days, wallet.runway.days, wallet.hero.value, wallet.series.at(-1).value];
  assert.deepEqual(new Set(numbers.map((n) => typeof n)), new Set(['number']));
});

test('a sync answers with one result per provider, its worst', async () => {
  const app = await wallets();
  assert.deepEqual(syncV0(await runSync(app)), { wallet: { status: 'ok' } });
  delete app.answers.b;
  const { wallet } = syncV0(await runSync(app));
  assert.equal(wallet.status, 'error');
  assert.ok(wallet.message.length > 5);
});

test('dollars before credits, without fixed costs and without other currencies', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor'), project('p2', 'Atlas')], entries: [...daily('2026-11-20', '2026-12-10', 'p1', '4'), charge('2026-12-05', 'p2', '6'), charge('2026-12-05', 'p2', '50', { unit: 'EUR' })] } });
  matchProjects(app);
  createExpense(app, { name: 'Office', category: 'other', currency: 'USD', amount: '100', period: 'month', startsOn: '2026-12-01' });
  let { headline, projects } = overviewV0(app);
  assert.deepEqual([headline.today, headline.d7, headline.month, headline.monthPaid], [4, 34, 46, null]);
  // Seven full days before today hold 7 × $4 and the $6.
  assert.equal(headline.burnPerDay, 4.857143);
  assert.deepEqual(projects.rows, [{ project: 'Harbor', total: 40, byProvider: { orbit: 40 } }, { project: 'Atlas', total: 6, byProvider: { orbit: 6 } }]);

  createCredit(app, { name: 'Monthly', scope: 'provider', target: 'orbit', amount: '10', currency: 'USD', period: 'month' });
  ({ headline } = overviewV0(app));
  assert.deepEqual([headline.month, headline.monthPaid, headline.credits], [46, 36, [{ provider: 'orbit', credit: 10, used: 10 }]]);
  assert.ok(Math.abs(headline.projectedMonth - headline.projectedPaid - 10) < 1e-6);

  // How the dashboard is set up does not change what the numbers mean.
  updateSettings(app, { view: { currency: 'EUR', expenses: 'spread' } });
  assert.deepEqual(overviewV0(app).headline, headline);
});

test('several accounts of a provider are one card', async () => {
  const app = await wallets();
  const wallet = card(overviewV0(app), 'wallet');
  assert.deepEqual(wallet.balance, { amount: 106, unit: 'USD', label: 'Balance', at: '2026-12-09T00:00:00.000Z' });
  assert.deepEqual(wallet.spend, { today: 0, d7: 18, d30: 24 });
  assert.deepEqual(wallet.burn, { perDay: 3, days: 7 });
  assert.equal(wallet.runway.days, 7, 'the account that runs out first: $14 at $2 a day');
  assert.deepEqual(wallet.threshold, { amount: 10, unit: 'USD', isDefault: true });
  assert.deepEqual([wallet.kind, wallet.spendUnit, wallet.status.state, wallet.coverageFrom], ['prepaid', 'USD', 'ok', '2026-12-01']);
  assert.equal(wallet.series.at(-2).value, 3);
  assert.equal(wallet.series[0].value, null, 'before the first reading nothing is known');

  // One of the two can no longer be read: the card says so and keeps the older time.
  app.answers.b = () => reply(401, { error: 'no' });
  app.answers.a = dollars('13');
  await runSync(app.at('2026-12-09T12:00:00Z'));
  const { cards, alerts, headline } = overviewV0(app);
  const after = cards.find((c) => c.id === 'wallet');
  assert.deepEqual([after.status.state, after.status.lastGoodAt], ['stale', '2026-12-09T00:00:00.000Z']);
  assert.ok(after.status.message);
  assert.deepEqual(headline.stale, [{ provider: 'wallet', lastGoodAt: '2026-12-09T00:00:00.000Z' }]);
  assert.deepEqual(alerts.filter((a) => a.id === 'stale:wallet').map((a) => [a.kind, a.severity]), [['stale', 'warn']]);
});

test('alerts keep their ids and severities', async () => {
  const app = await wallets();
  updateAccount(app, app.one, { lowBalance: '20' });
  const raised = () => overviewV0(app).alerts.map((a) => [a.id, a.kind, a.severity, a.provider]);
  assert.deepEqual(raised(), [['low_balance:wallet', 'low_balance', 'critical', 'wallet']], 'seven days is not less than seven');
  app.answers.a = dollars('12');
  await runSync(app.at('2026-12-10T00:00:00Z'));
  assert.deepEqual(raised(), [['low_balance:wallet', 'low_balance', 'critical', 'wallet'], ['runway:wallet', 'runway', 'warn', 'wallet']]);
  updateSettings(app, { alerts: { off: ['balance'] } });
  assert.deepEqual(overviewV0(app).alerts, [], 'what is switched off on the dashboard is not raised here either');
});

test('credits left in an ElevenLabs plan are its balance, as in 0.1.0', () => {
  const app = testApp({ now: '2026-12-10T12:00:00Z' });
  const at = '2026-12-10T11:00:00.000Z';
  importLegacy(app, {
    dir: 'old', sha: 'x', settings: {}, projects: {}, problems: [], damaged: false, keys: { elevenlabs: { key: 'test-key-not-a-real-credential' } },
    costs: {
      rows: [], syncedAt: { elevenlabs: at }, status: { elevenlabs: { lastGoodAt: at, lastAttemptAt: at, coverageFrom: '2026-12-01', partialDays: [] } },
      usage: eachDay('2026-12-01', '2026-12-10').map((date) => ({ provider: 'elevenlabs', date, metric: 'credits', amount: 1000, sourceId: 'Harbor', sourceName: 'Harbor' })),
      snapshots: { elevenlabs: [{ at, balance: { amount: 5000, unit: 'credits', label: 'Credits left' }, quota: { used: 70_000, limit: 75_000, unit: 'credits', period: 'billing period', resetsAt: '2027-01-02T00:00:00.000Z' } }] },
    },
  });
  const o = overviewV0(app);
  const c = card(o, 'elevenlabs');
  assert.deepEqual([c.kind, c.spendUnit, c.balance, c.burn, c.runway.days], ['prepaid', 'credits', { amount: 5000, unit: 'credits', label: 'Credits left', at }, { perDay: 1000, days: 7 }, 5]);
  assert.deepEqual(c.threshold, { amount: 7500, unit: 'credits', isDefault: true });
  assert.deepEqual(o.alerts.map((a) => [a.id, a.severity]), [['low_balance:elevenlabs', 'critical'], ['runway:elevenlabs', 'warn']]);
  const [account] = listAccounts(app);
  assert.deepEqual([account.balances, account.quotas.length, account.quotas[0].early], [[], 1, true], 'everywhere else it is an allowance');
});

test('/api/data lists every charge with its project', async () => {
  const app = await withOrbit({ a: { name: 'Studio', sources: [project('p1', 'Harbor')], entries: [charge('2026-12-05', 'p1', '1.25'), charge('2026-12-06', null, '2')] } });
  matchProjects(app);
  createExpense(app, { name: 'Office', category: 'other', currency: 'USD', amount: '100', period: 'month', startsOn: '2026-12-01' });
  const data = dataV0(app);
  assert.deepEqual(Object.keys(data), ['providers', 'connections', 'credits', 'syncedAt', 'rows']);
  assert.deepEqual(data.rows, [
    { project: 'Unassigned', provider: 'orbit', date: '2026-12-06', item: 'model-x', amount: 2, currency: 'USD' },
    { project: 'Harbor', provider: 'orbit', date: '2026-12-05', item: 'model-x', amount: 1.25, currency: 'USD' },
  ]);
  assert.equal(data.syncedAt.orbit, '2026-12-10T12:00:00.000Z');
});
