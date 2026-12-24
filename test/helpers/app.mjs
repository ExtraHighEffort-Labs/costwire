// A CostWire in memory, with a clock you set and providers that answer from a script.

import { openApp } from '../../src/app/context.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { defineProvider } from '../../src/providers/contract.mjs';
import { total } from '../../src/engine/figures.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { transport } from './provider.mjs';

/**
 * Two invented providers. "orbit" says which account a key belongs to and lists charges;
 * "wallet" only has a balance and cannot say whose it is.
 */
const credential = (env) => ({
  type: 'API key', fields: [{ name: 'key', label: 'API key', env }], create: 'https://example.com/keys', revoke: 'https://example.com/keys',
  steps: ['Create a key.'], needs: [{ permission: 'read', why: 'to read costs' }], reads: ['costs'], power: 'read-only', warning: 'It can only read.',
});
const shared = { category: 'ai', limits: [], docs: ['https://example.com/docs'], checkedOn: '2026-12-22' };
const auth = (ctx) => ({ headers: { authorization: `Bearer ${ctx.credentials.key}` } });

export const orbit = defineProvider({
  ...shared, id: 'orbit', name: 'Orbit', billing: 'postpaid', hosts: ['api.orbit.example'], credential: credential('ORBIT_KEY'),
  can: { spend: 'reported', splitBy: ['project'], balance: false, quota: false, historyDays: 365, identity: true },
  timing: { settleHours: 6, firstDays: 60, refreshDays: 10 },
  check: async (ctx) => ({ identity: (await ctx.http.json('https://api.orbit.example/me', { ...auth(ctx), label: 'Orbit account' })) }),
  sync: async (ctx) => {
    const { from, to } = ctx.range;
    const json = await ctx.http.json('https://api.orbit.example/costs', { ...auth(ctx), query: { from, to }, label: 'Orbit costs' });
    return { covered: [{ from, to }], ...json, entries: (json.entries ?? []).filter((e) => e.day >= from && e.day <= to) };
  },
});
export const wallet = defineProvider({
  ...shared, id: 'wallet', name: 'Wallet', billing: 'prepaid', hosts: ['api.wallet.example'], credential: credential('WALLET_KEY'),
  can: { spend: 'estimated', splitBy: [], balance: true, quota: false, historyDays: 0, identity: false },
  check: async (ctx) => {
    await ctx.http.json('https://api.wallet.example/balance', { ...auth(ctx), label: 'Wallet balance' });
    return { identity: null };
  },
  sync: async (ctx) => ({ readings: await ctx.http.json('https://api.wallet.example/balance', { ...auth(ctx), label: 'Wallet balance' }), spendFromBalance: true }),
});
PROVIDERS.set('orbit', orbit);
PROVIDERS.set('wallet', wallet);

/**
 * @param {{ now?: string, env?: object, dataDir?: string|null }} [options]
 * @returns app plus: `at(time)` moves the clock, `answers` maps a key to what its provider says
 */
export function testApp({ now = '2026-12-10T12:00:00Z', env = {}, dataDir = null, ...more } = {}) {
  const clock = { now: new Date(now) };
  const answers = {};
  const keyOf = (call) => call.headers.authorization.replace('Bearer ', '');
  const answer = (part) => (call) => {
    const said = answers[keyOf(call)];
    if (said === undefined) throw new Error(`No answer is prepared for the key ${keyOf(call)}`);
    const value = typeof said === 'function' ? said(call) : said;
    return part && value && !value.status ? (value[part] ?? value) : value;
  };
  const send = transport([
    ['GET https://api.orbit.example/me', answer('identity')],
    ['GET https://api.orbit.example/costs', answer(null)],
    ['GET https://api.wallet.example/balance', answer(null)],
  ]);
  const app = openApp({ dataDir, env, now: () => new Date(clock.now), transport: send, wait: async () => {}, ...more });
  return Object.assign(app, {
    answers,
    calls: send.calls,
    at(time) { clock.now = new Date(time); return app; },
  });
}

export const dollars = (amount) => [{ unit: 'USD', amount, label: 'Balance' }];

/** Recorded spend in a range, as text, straight from the book. */
export function spent(app, { from, to, unit = 'USD', filter = () => true, forecast = false } = {}) {
  const book = app.book({ from, to, now: app.now() });
  return toDecimal(total((forecast ? book.forecast : book.cells).filter(filter)).unit(unit).net);
}
