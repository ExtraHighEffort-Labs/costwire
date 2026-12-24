// docs/api.md against the server: the same addresses, the same parameters, the same codes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ROUTE_LIST } from '../../src/server/api.mjs';

const doc = readFileSync('docs/api.md', 'utf8');
const between = (from, to) => doc.slice(doc.indexOf(from), to ? doc.indexOf(to) : undefined);
const rows = (text) => text.split('\n').filter((line) => /^\| `/.test(line)).map((line) => line.split(' | ').map((cell) => cell.replace(/^\| | \|$/g, '').trim()));

const GROUPS = {
  period: ['period', 'month', 'from', 'to'],
  filters: ['project', 'account', 'provider', 'source', 'expense', 'environment', 'class', 'kind', 'unit'],
  view: ['method', 'expenses', 'currency'],
};
/** The names a cell lists. What is in brackets explains the value of one. */
function namesIn(cell) {
  const plain = cell.replace(/\([^()]*\)/g, '');
  const groups = Object.keys(GROUPS).filter((name) => new RegExp(`(^|[ ,])${name}(,|$)`).test(plain));
  return [...groups.flatMap((g) => GROUPS[g]), ...[...plain.matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1])];
}

test('docs/api.md lists every address of the API, once, and no other', () => {
  const listed = rows(between('## Addresses', '### Outside the list')).map(([address]) => address.replaceAll('`', '').replace(' /', ' /api/v1/'));
  assert.deepEqual(listed.toSorted(), ROUTE_LIST.map((r) => `${r.method} ${r.path}`).toSorted());
});

test('docs/api.md names every parameter a question may have', () => {
  const said = new Map(rows(between('## Addresses', '### Outside the list')).map(([address, , takes = '']) => [address.replaceAll('`', '').replace(' /', ' /api/v1/'), takes]));
  for (const { method, path, query } of ROUTE_LIST) {
    if (method !== 'GET') continue;
    assert.deepEqual(namesIn(said.get(`GET ${path}`)).toSorted(), [...query].toSorted(), `GET ${path}`);
  }
  // And the groups mean what their own tables say.
  const parameters = (from, to) => rows(between(from, to)).flatMap(([name]) => name.split(', ').map((n) => n.replaceAll('`', '')));
  assert.deepEqual(parameters('**Period**', '**Filters**'), GROUPS.period);
  assert.deepEqual(parameters('**Filters**', '**View**'), GROUPS.filters);
  assert.deepEqual(parameters('**View**', 'A parameter CostWire does not know'), GROUPS.view);
});

test('docs/api.md explains every code an error can have, with its status', () => {
  const found = new Map();
  const add = (code, status) => found.set(code, (found.get(code) ?? new Set()).add(Number(status)));
  for (const folder of ['src/app', 'src/server']) {
    for (const name of readdirSync(folder)) {
      const text = readFileSync(`${folder}/${name}`, 'utf8');
      for (const [, code, status] of text.matchAll(/(?<!body: \{[^\n]*|sendJson\([^\n]*)\bcode: '([a-z_]+)'(?:, status: (\d+))?/g)) add(code, status ?? 400);
      for (const [, one, other, status] of text.matchAll(/\bcode: [^,}\n]+ \? '([a-z_]+)' : '([a-z_]+)', status: (\d+)/g)) add(one, status) && add(other, status);
      for (const [, status, code] of text.matchAll(/(?:sendJson\(req, res, |status: )(\d+), (?:body: )?\{ error: [^\n]*?code: '([a-z_]+)'/g)) add(code, status);
      for (const [, status, code] of text.matchAll(/(?:return|= |res,) ?\[(\d+), .*, '([a-z_]+)'\]/g)) add(code, status);
    }
  }
  found.set('storage', new Set([403, 503])); // the only one that depends on what happened
  const listed = rows(between('### When something is wrong', '### Asking about spend')).flatMap(([codes, status]) => codes.split(', ').map((c) => [c.replaceAll('`', ''), status.match(/\d+/g).map(Number)]));
  const sorted = (list) => list.map(([code, statuses]) => `${code} ${[...statuses].sort().join(' ')}`).sort();
  assert.deepEqual(sorted(listed), sorted([...found]));
});
