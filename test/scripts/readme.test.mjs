// What a package on its own, without the repository, shows and links to.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { withFullAddresses } from '../../scripts/readme.mjs';

const about = JSON.parse(readFileSync('package.json', 'utf8'));
const PLACE = `/ExtraHighEffort-Labs/costwire`;

test('links and pictures get the address of their version, others stay as they are', () => {
  const given = '[a](docs/a.md#b) [c](https://nodejs.org) [d](#below)\n<source srcset="docs/x.png"><img src="public/i.svg" alt="[no](link)"><img src="https://example.com/y.png">';
  assert.equal(withFullAddresses(given, { repository: { url: `git+https://github.com${PLACE}.git` }, version: '1.2.3' }), [
    `[a](https://github.com${PLACE}/blob/v1.2.3/docs/a.md#b) [c](https://nodejs.org) [d](#below)`,
    `<source srcset="https://raw.githubusercontent.com${PLACE}/v1.2.3/docs/x.png"><img src="https://raw.githubusercontent.com${PLACE}/v1.2.3/public/i.svg" alt="[no](https://github.com${PLACE}/blob/v1.2.3/link)"><img src="https://example.com/y.png">`,
  ].join('\n'));
});

test('the README of the package has no short address left, and every long one is a file of this repository', () => {
  const text = withFullAddresses(readFileSync('README.md', 'utf8'), about);
  const to = [...text.matchAll(/\]\(([^)]+)\)|\b(?:src|srcset)="([^"]+)"/g)].map(([, link, picture]) => link ?? picture);
  assert.ok(to.length > 20);
  for (const address of to) {
    assert.match(address, /^https:\/\/|^#/);
    const own = /^https:\/\/(?:github\.com\/ExtraHighEffort-Labs\/costwire\/blob|raw\.githubusercontent\.com\/ExtraHighEffort-Labs\/costwire)\/v([^/]+)\/([^#]+)/.exec(address);
    if (own) assert.deepEqual([own[1], existsSync(own[2])], [about.version, true], address);
  }
});
