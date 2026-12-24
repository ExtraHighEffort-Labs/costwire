import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, readSettings, updateSettings } from '../../src/app/settings.mjs';
import { testApp } from '../helpers/app.mjs';

test('starts with sensible choices and changes only what is asked', () => {
  const app = testApp();
  const before = readSettings(app);
  assert.deepEqual(before.view, DEFAULTS.view);
  assert.deepEqual(before.sync, { minutes: 60, fixedByEnvironment: false });
  assert.equal(before.staleAfterHours, 6);

  updateSettings(app, { view: { currency: 'eur' }, alerts: { runwayDays: 14 } });
  const after = readSettings(app);
  assert.deepEqual(after.view, { ...DEFAULTS.view, currency: 'EUR' });
  assert.deepEqual(after.alerts, { ...DEFAULTS.alerts, runwayDays: 14 });
  assert.equal(updateSettings(app, { view: { currency: null } }).view.currency, null, 'back to every currency on its own');
});

test('refuses what it does not understand, and then changes nothing', () => {
  const app = testApp();
  for (const patch of [
    { view: { method: 'guess' } }, { view: { currency: 'DOLLARS' } }, { view: { rates: 'somewhere' } }, { alerts: { sensitivity: 'paranoid' } },
    { alerts: { runwayDays: 0 } }, { alerts: { quotaPercent: 101 } }, { alerts: { off: ['nonsense'] } }, { syncMinutes: 2 }, { syncMinutes: -1 }, { syncMinutes: 1.5 }, { revenue: 'maybe' },
    { view: { method: 'month' }, alerts: { sensitivity: 'paranoid' } },
  ]) {
    assert.throws(() => updateSettings(app, patch), { name: 'UserError' }, JSON.stringify(patch));
  }
  assert.deepEqual(readSettings(app).view, DEFAULTS.view);
});

test('the environment decides over the settings page, 0 included', () => {
  const app = testApp({ env: { SYNC_INTERVAL_MINUTES: '0', STALE_AFTER_HOURS: '12' } });
  assert.deepEqual(readSettings(app).sync, { minutes: 0, fixedByEnvironment: true });
  assert.equal(readSettings(app).staleAfterHours, 12);
  assert.throws(() => updateSettings(app, { syncMinutes: 30 }), /SYNC_INTERVAL_MINUTES/);

  // Something that is not a number is not "off".
  for (const wrong of ['', 'soon', '-5']) assert.equal(readSettings(testApp({ env: { SYNC_INTERVAL_MINUTES: wrong } })).sync.minutes, 60, wrong);
  const chosen = testApp();
  updateSettings(chosen, { syncMinutes: 0 });
  assert.deepEqual(readSettings(chosen).sync, { minutes: 0, fixedByEnvironment: false });
});
