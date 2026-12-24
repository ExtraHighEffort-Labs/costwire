// What the guides tell people to type, and what they say CostWire answers.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { planImport } from '../../src/app/imports.mjs';
import { COMMANDS } from '../../src/cli/main.mjs';
import { toDecimal } from '../../src/engine/money.mjs';
import { testApp } from '../helpers/app.mjs';

const read = (file) => readFileSync(file, 'utf8');
const filesIn = (folder) => readdirSync(folder, { recursive: true }).map((name) => `${folder}/${String(name).replaceAll('\\', '/')}`);
const pages = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', ...filesIn('docs').filter((name) => name.endsWith('.md'))].filter(existsSync);

/** Every `costwire …` in a page: in the middle of a sentence, or on a line of its own in a block. */
function commandsIn(text) {
  const blocks = [...text.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap(([, block]) => block.split('\n').map((line) => line.replace(/\s+#.*$/, '').trim()));
  const spans = [...text.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`]+)`/g)].map(([, span]) => span);
  return [...blocks, ...spans].map((line) => /^(?:npx costwire|costwire|node bin\/costwire\.mjs|docker compose exec costwire node bin\/costwire\.mjs)(?: (.*))?$/.exec(line)).filter(Boolean).map(([line, rest = '']) => ({ line, words: rest.match(/"[^"]*"|\S+/g) ?? [] }));
}

test('every command in the guides exists, with its options', () => {
  let count = 0;
  for (const page of pages) {
    for (const { line, words: [name = 'start', ...rest] } of commandsIn(read(page))) {
      if (name === 'help') continue;
      const command = COMMANDS[name];
      assert.ok(command, `${page}: ${line}`);
      for (const word of rest.filter((w) => w.startsWith('--'))) assert.ok(command.options[word.slice(2)], `${page}: ${line} has no ${word}`);
      count++;
    }
  }
  assert.ok(count > 30, `only ${count} commands were found`);
});

test('what the troubleshooting page quotes is what CostWire says', () => {
  const said = [...filesIn('src').filter((name) => name.endsWith('.mjs')), 'bin/costwire.mjs'].map(read).join('\n').replaceAll('\\', '');
  const quotes = [...read('docs/troubleshooting.md').matchAll(/\*\*((?:"[^"]+"\s*)+)\*\*/g)].flatMap(([, list]) => [...list.matchAll(/"([^"]+)"/g)].map(([, quote]) => quote));
  assert.ok(quotes.length >= 8);
  for (const quote of quotes) assert.ok(said.includes(quote), `CostWire never says “${quote}”`);
});

test('the example file is read the way the guide shows it', () => {
  const page = read('docs/importing.md');
  const [, example] = /```csv\n([\s\S]*?)```/.exec(page);
  const plan = planImport(testApp(), { text: example, service: 'Hostline' });
  assert.deepEqual([plan.ask, plan.problem, plan.count, plan.rejectedCount, plan.sources.names], [[], null, 3, 0, ['Harbor', 'Atlas']]);
  assert.deepEqual(plan.totals.map((t) => [t.unit, toDecimal(t.amount)]), [['EUR', '0.5976']]);
  assert.deepEqual([plan.use.item, plan.use.source, plan.sample[0].item], [1, 2, 'Small server']);
});

test('the guide lists every option of import', () => {
  const [, table] = /\| Option \| What it says \|\n([\s\S]*?)\n\n/.exec(read('docs/importing.md'));
  const listed = [...table.matchAll(/--([a-z][a-z-]*)/g)].map(([, name]) => name);
  assert.deepEqual([...new Set(listed)].toSorted(), Object.keys(COMMANDS.import.options).filter((name) => !['check', 'yes', 'data'].includes(name)).toSorted());
});
