// Ready-made situations with amounts small enough to check by hand.

import { connect } from '../../src/app/accounts.mjs';
import { runSync } from '../../src/sync/run.mjs';
import { eachDay } from '../../src/engine/days.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { testApp } from './app.mjs';

export const project = (id, name, more = {}) => ({ kind: 'project', id, name, ...more });
export const charge = (day, id, amount, more = {}) => ({ day, source: id === null ? null : { kind: 'project', id }, item: 'model-x', unit: 'USD', amount, ...more });
export const daily = (from, to, id, amount, more = {}) => eachDay(from, to).map((day) => charge(day, id, amount, more));

/** An app with one Orbit account per key, each already read once. */
export async function withOrbit(accounts, options) {
  const app = testApp(options);
  app.uids = {};
  for (const [key, { name, sources, entries, ...more }] of Object.entries(accounts)) {
    app.answers[key] = { identity: { id: `org_${key}`, label: name }, sources, entries, ...more };
    app.uids[key] = (await connect(app, { provider: 'orbit', values: { key }, name })).account;
  }
  await runSync(app);
  return app;
}

export const sourceId = (app, ref) => app.store.get('SELECT id FROM sources WHERE ref = ?', ref).id;
export const uidOf = (app, name) => app.store.get('SELECT uid FROM projects WHERE name = ?', name).uid;

/** BigInt amounts as text all the way down, so results can be compared with what a person would write. */
export function plainly(value) {
  if (typeof value === 'bigint') return toDecimal(value);
  if (Array.isArray(value)) return value.map(plainly);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainly(v)]));
  return value;
}
