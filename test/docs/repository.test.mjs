// The files GitHub reads: what runs there, and the forms people fill in.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { PROVIDERS } from '../../src/providers/index.mjs';

const read = (file) => readFileSync(file, 'utf8');
const { version, engines } = JSON.parse(read('package.json'));

test('checks use fixed versions of what others made, and may only read unless they say why', () => {
  for (const file of ['checks.yml', 'release.yml']) {
    const text = read(`.github/workflows/${file}`);
    const used = [...text.matchAll(/uses: (\S+)(.*)/g)].filter(([, what]) => !what.startsWith('./'));
    assert.ok(used.length > 3, file);
    for (const [, what, comment] of used) {
      assert.match(what, /^actions\/[a-z-]+@[0-9a-f]{40}$/, `${file}: ${what}`);
      assert.match(comment, /^ # v\d+\.\d+\.\d+$/, `${file}: ${what} without its version`);
    }
    assert.match(text, /^permissions:\n {2}contents: read$/m, file);
    for (const [line] of text.matchAll(/^.*: write.*$/gm)) assert.match(line, / # to /, `${file}: ${line.trim()} without a reason`);
    assert.doesNotMatch(text, /pull_request_target|secrets\.|runs-on: \[?self-hosted/, file);
  }
  assert.doesNotMatch(read('.github/workflows/checks.yml'), /: write/);
});

test('the checks cover the oldest Node that is allowed', () => {
  const oldest = engines.node.replace('>=', '');
  assert.match(read('.github/workflows/checks.yml'), new RegExp(`node: \\["${oldest.replaceAll('.', '\\.')}\\.0"`));
});

test('the form for numbers knows every provider', () => {
  const [, list] = /label: Provider\n\s+options:\n((?:\s+- .+\n)+)/.exec(read('.github/ISSUE_TEMPLATE/number.yml'));
  const names = list.trim().split('\n').map((line) => line.trim().slice(2));
  assert.deepEqual(names.slice(0, -2), [...PROVIDERS.values()].map((p) => p.name).toSorted((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
});

test('links from the forms to files of this repository lead somewhere', () => {
  for (const file of readdirSync('.github/ISSUE_TEMPLATE')) {
    for (const [, target] of read(`.github/ISSUE_TEMPLATE/${file}`).matchAll(/costwire\/blob\/prod\/([^)\s#]+)/g)) assert.ok(existsSync(target), `${file}: ${target}`);
    for (const [, target] of read(`.github/ISSUE_TEMPLATE/${file}`).matchAll(/issues\/new\?template=([^)\s]+)/g)) assert.ok(existsSync(`.github/ISSUE_TEMPLATE/${target}`), `${file}: ${target}`);
  }
});

test('every place that names the version names the same one', () => {
  for (const file of ['docs/installation.md', 'docs/architecture.md', 'docs/api.md', 'README.md']) {
    for (const [found, other] of read(file).matchAll(/costwire[-@](\d+\.\d+\.\d+)/g)) assert.equal(other, version, `${file}: ${found}`);
  }
});
