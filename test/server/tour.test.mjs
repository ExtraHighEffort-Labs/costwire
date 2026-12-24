import test from 'node:test';
import assert from 'node:assert/strict';
import { openDemo } from '../../src/demo/demo.mjs';
import { ROUTE_LIST } from '../../src/server/api.mjs';
import { bookShelf } from '../../src/store/book.mjs';
import { serveApp } from '../helpers/server.mjs';

const V = '/api/v1';

/** Every page of the demo, and spend asked for in many ways: about eighty questions. */
function questionsAbout({ store }) {
  const uid = (table, where = '1') => store.get(`SELECT uid FROM ${table} WHERE ${where} ORDER BY id LIMIT 1`).uid;
  const [inkwren, openai, gone] = [uid('projects', "name = 'Inkwren'"), uid('accounts', "provider = 'openai'"), uid('accounts', "status = 'disconnected'")];
  const ids = { '/projects/:id': inkwren, '/accounts/:id': openai, '/budgets/:id': uid('budgets'), '/alerts/:id/investigation': store.get("SELECT id FROM alerts WHERE kind = 'spike' AND state = 'open'")?.id, '/alerts/:id/history': store.get('SELECT id FROM alerts ORDER BY id LIMIT 1')?.id ?? 1, '/records/:id': store.get("SELECT id FROM entries WHERE day = '2026-12-15' ORDER BY id LIMIT 1").id };
  const pages = ROUTE_LIST.filter((r) => r.method === 'GET' && !/backups|reports\/:kind/.test(r.path)).map((r) => {
    const route = r.path.slice(V.length);
    assert.ok(!route.includes(':') || ids[route], `${route} needs an id here`);
    return route.replace(':id', ids[route]);
  });
  const periods = ['today', '7d', 'month', 'last_month', 'quarter', '12m', 'last_year'].map((p) => `period=${p}`);
  return [
    ...pages, `/accounts/${gone}`,
    ...periods.flatMap((p, i) => ['project', 'account', 'provider', 'item', 'source'].filter((_, n) => (n + i) % 2 === 0).map((group) => `/spend?${p}&group=${group}&stack=1`)),
    ...periods.flatMap((p) => [`/spend?${p}&currency=EUR&method=month`, `/spend?${p}&expenses=spread&project=${inkwren}&project=none`]),
    '/spend?from=2026-08-20&to=2026-09-20&group=account', '/records?period=12m&provider=fal', `/records?period=month&account=${openai}`,
    ...['summary', 'projects', 'credits', 'budgets', 'records'].map((kind) => `/reports/${kind}?period=quarter`),
  ].map((q) => V + q);
}

/** Everything in a book held still, so that whoever changes it fails. */
function held(book) {
  for (const list of [book.cells, book.forecast, book.recorded, book.lately, book.unconverted, book.creditUse, book.creditForecast, book.credits, book.expenses, [...book.projects.values()], [...book.accounts.values()]]) {
    for (const thing of list) Object.freeze(thing);
    Object.freeze(list);
  }
  const no = () => { throw new Error('Somebody changes what others read'); };
  for (const map of [book.accounts, book.projects, book.basis]) Object.assign(map, { set: no, delete: no, clear: no });
  // What is known about more days may still be added, by the next book that needs it.
  for (const { records } of book.accounts.values()) {
    Object.assign(records, { set(day, known) { return this.has(day) ? no() : Map.prototype.set.call(this, day, known); }, delete: no, clear: no });
    for (const known of records.values()) Object.freeze(known);
  }
  return Object.freeze(book);
}

test('no page changes what the others read, and none answers differently because of what was asked before', async (t) => {
  const app = openDemo({ now: '2026-12-18T15:30:00Z' });
  const server = await serveApp(app);
  t.after(async () => {
    await server.close();
    await app.close();
  });
  const questions = questionsAbout(app);
  const ask = async (question) => {
    const { status, text } = await server.send('GET', question);
    assert.equal(status, 200, `${question}: ${text.slice(0, 200)}`);
    return text;
  };
  await ask(`${V}/overview`); // what it notices is written down now, not during the comparison
  // Each question on its own, the first one anybody asks.
  const alone = new Map();
  for (const question of questions) {
    app.book = bookShelf(app.store);
    alone.set(question, await ask(question));
  }
  // The same ones after each other, in another order, from the same books.
  const shelf = bookShelf(app.store);
  app.book = (query) => held(shelf(query));
  const different = [];
  for (const question of questions.toReversed()) if (await ask(question) !== alone.get(question)) different.push(question);
  assert.deepEqual([different, server.errors], [[], []]);
});
