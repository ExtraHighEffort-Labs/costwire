// Runs an adapter against prepared answers. Nothing here can reach the network: a request
// without a matching route fails the test.

import assert from 'node:assert/strict';
import { createHttp } from '../../src/sync/http.mjs';
import { readResult } from '../../src/providers/contract.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { SOURCE_NAMES } from '../../src/app/names.mjs';

/**
 * A fake `fetch`. Each route is [method and URL prefix, answer], tried in order. An answer is a
 * JSON value, a { status, json, text, headers } object made with reply(), or a function of the
 * request that returns either.
 *
 *   transport([
 *     ['GET https://api.example.com/v1/costs', ({ url }) => pages[url.searchParams.get('page') ?? 1]],
 *   ])
 *
 * `transport(...).calls` lists every request, for checking headers and parameters.
 */
export function transport(routes) {
  const calls = [];
  const send = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const call = { url, method, headers: Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])), body: init.body };
    calls.push(call);
    const line = `${method} ${url.origin}${url.pathname}`;
    // The most specific prefix wins, so '/v1/costs/export' is not swallowed by '/v1/costs'.
    const matches = routes.filter(([prefix]) => line === prefix || line.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`));
    const route = matches.sort((a, b) => b[0].length - a[0].length)[0];
    if (!route) assert.fail(`The adapter made a request nobody expected: ${line}${url.search}`);
    let answer = typeof route[1] === 'function' ? await untilStopped(route[1](call), init.signal) : route[1];
    if (!answer?.[REPLY]) answer = reply(200, answer);
    if (answer.error) throw answer.error;
    return new Response(answer.text ?? JSON.stringify(answer.json), {
      status: answer.status,
      headers: { 'content-type': 'application/json', ...answer.headers },
    });
  };
  send.calls = calls;
  return send;
}

// Like the real fetch: an answer that never comes still ends when the request is stopped.
function untilStopped(answer, signal) {
  if (!signal) return answer;
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    Promise.resolve(answer).then(resolve, reject);
  });
}

const REPLY = Symbol('reply');
export const reply = (status, json, { headers = {}, text } = {}) => ({ [REPLY]: true, status, json, text, headers });
export const broken = (error) => ({ [REPLY]: true, error });

export function context(provider, routes, { credentials, options = {}, range, older = null, now = new Date('2026-12-22T15:00:00Z'), ...http } = {}) {
  const send = typeof routes === 'function' ? routes : transport(routes);
  const today = now.toISOString().slice(0, 10);
  const creds = credentials ?? Object.fromEntries(provider.credential.fields.map((f) => [f.name, `test-${f.name}-not-a-real-credential`]));
  return {
    credentials: creds,
    options,
    now,
    range: range ?? { from: '2026-12-01', to: today },
    older,
    http: createHttp({ hosts: provider.hosts, secrets: Object.values(creds), transport: send, wait: async () => {}, ...http }),
    calls: send.calls,
  };
}

/** Sync against prepared answers and return checked records, with amounts as decimal text. */
export async function syncWith(provider, routes, options) {
  const ctx = context(provider, routes, options);
  const result = readResult(await provider.sync(ctx), { range: ctx.range, billing: provider.billing });
  for (const { kind } of result.sources) assert.ok(SOURCE_NAMES[kind], `"${kind}" needs a word in src/app/names.mjs`);
  return { ...plain(result), calls: ctx.calls };
}

/** Check a key against prepared answers. */
export async function checkWith(provider, routes, options) {
  const ctx = context(provider, routes, options);
  return provider.check(ctx);
}

/** BigInt amounts as decimal text, so expected values can be written by hand. */
export function plain(value) {
  if (typeof value === 'bigint') return toDecimal(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

/** Sum of decimal texts, worked out without the engine: for checking totals independently. */
export function addDecimals(list) {
  let total = 0n;
  for (const text of list) {
    const negative = text.startsWith('-');
    const [whole, fraction = ''] = text.replace('-', '').split('.');
    const units = BigInt(whole + fraction.padEnd(12, '0'));
    total += negative ? -units : units;
  }
  const digits = String(total < 0n ? -total : total).padStart(13, '0');
  const text = `${digits.slice(0, -12)}.${digits.slice(-12)}`.replace(/\.?0+$/, '');
  return total < 0n ? `-${text}` : text;
}
