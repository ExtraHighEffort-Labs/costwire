// The list of providers says what the code does.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { waysIn } from '../../src/providers/contract.mjs';
import { PROVIDERS, RETIRED } from '../../src/providers/index.mjs';

const doc = readFileSync('docs/providers.md', 'utf8');
const rows = new Map([...doc.matchAll(/^\| \[[^\]]+\]\(providers\/([a-z]+)\.md\)(.*)$/gm)].map(([, id, rest]) => {
  const [more, costs, split, shows, back, key] = rest.split('|').map((cell) => cell.trim());
  return [id, { more, costs, split, shows, back, key }];
}));

test('every provider is in the list once, and has a page', () => {
  assert.deepEqual([...rows.keys()].toSorted(), [...PROVIDERS.keys()].toSorted());
  assert.equal([...doc.matchAll(/\]\(providers\//g)].length, PROVIDERS.size);
  assert.deepEqual(readdirSync('docs/providers').toSorted(), [...PROVIDERS.keys()].map((id) => `${id}.md`).toSorted());
  assert.ok(doc.includes(`CostWire can read ${PROVIDERS.size} services`) && doc.includes(`All ${PROVIDERS.size}`));
  for (const { name } of RETIRED.values()) assert.ok(doc.includes(`| ${name} |`), name);
});

test('it promises what the adapter can do', () => {
  const WORDS = { reported: /^Reported/, estimated: /^Estimated/, none: /^None/ };
  const POWER = { 'read-only': /can only read/i, limited: /can do a little more/i, full: /can do much more/i };
  for (const [id, row] of rows) {
    const p = PROVIDERS.get(id);
    assert.match(row.costs, WORDS[p.can.spend], id);
    assert.equal(row.split === '', p.can.splitBy.length === 0, `${id} is split by something`);
    if (p.can.balance) assert.match(row.shows, /balance|credit/i, id);
    for (const [power, words] of Object.entries(POWER)) assert.equal(words.test(row.key), waysIn(p).some((w) => w.power === power), `${id}: ${power}`);
    const said = /^(\d+) days/.exec(row.back)?.[1] ?? (row.back.startsWith('1 year') ? 365 : null);
    if (said) assert.equal(Number(said), p.timing.firstDays, `${id} looks back that far`);
  }
});

test('every page begins with the same facts, and says how far it was tried', () => {
  for (const [id, { verified }] of PROVIDERS) {
    const page = readFileSync(`docs/providers/${id}.md`, 'utf8');
    for (const fact of ['Shows', 'Spend', 'Split by', 'History', 'Key', 'Tested']) assert.match(page, new RegExp(`^\\| ${fact} \\| \\S`, 'm'), `${id}: ${fact}`);
    assert.ok(page.includes(verified === 'live' ? '\n| Tested | With a live account, and with made-up answers in the documented format |\n' : '\n| Tested | With made-up answers in the documented format. Not yet confirmed on a live account. |\n'), id);
    for (const heading of ['Connect it', 'What this key can do', 'When you change the key', 'Sources']) assert.match(page, new RegExp(`^## ${heading}$`, 'm'), `${id}: ${heading}`);
    assert.ok(existsSync(`test/providers/${id}.test.mjs`), `${id} has tests`);
  }
});
