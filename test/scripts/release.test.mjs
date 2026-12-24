// What a release says about itself, and when it refuses to be one.

import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseNotes } from '../../scripts/release-notes.mjs';

const about = { version: '0.6.0', repository: { url: 'git+https://github.com/ExtraHighEffort-Labs/costwire.git' } };
const changelog = `# Changelog

Before 1.0, a new minor version may change how things work.

## 0.6.0 (January 5, 2027)

### New

- **Azure.** [What it shows](docs/providers.md).

## 0.6.0-beta (January 2, 2027)

- Not this one

## 0.5.0 (December 28, 2026)

- Not this one either
`;
const installation = 'gh attestation verify costwire-0.6.0-linux-x64.tar.gz';
const files = { about, changelog, installation };

test('a release tells what its version changed, with links that work outside the repository', () => {
  assert.deepEqual(releaseNotes('v0.6.0', files), {
    problems: [],
    text: `### New

- **Azure.** [What it shows](https://github.com/ExtraHighEffort-Labs/costwire/blob/v0.6.0/docs/providers.md).

[How to install, update and check a download](https://github.com/ExtraHighEffort-Labs/costwire/blob/v0.6.0/docs/installation.md)
`,
  });
});

test('nothing is released that does not fit together', () => {
  const problem = (tag, change) => releaseNotes(tag, { ...files, ...change }).problems.join('\n');
  assert.match(problem('v0.5.0', {}), /The tag is v0\.5\.0, and package\.json says 0\.6\.0/);
  assert.match(problem('', {}), /The tag is missing/);
  assert.match(problem('v0.6.0', { about: { ...about, private: true } }), /npm would refuse it/);
  assert.match(problem('v0.6.0', { changelog: changelog.replace('## 0.6.0 (January 5, 2027)', '## 0.6.0 (not released yet)') }), /has no date/);
  assert.match(problem('v0.6.0', { changelog: '# Changelog\n' }), /does not mention 0\.6\.0/);
  assert.match(problem('v0.6.0', { installation: 'costwire-0.5.0-linux-x64.tar.gz' }), /another version/);
});
