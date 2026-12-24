// Checks that a tag fits what it is put on, and writes what the release says about itself.
//
//   node scripts/release-notes.mjs v0.1.107 > release-notes.md

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withFullAddresses } from './readme.mjs';

/**
 * @param {string} tag
 * @param {{ about: object, changelog: string, installation: string }} files  package.json, CHANGELOG.md and docs/installation.md
 * @returns {{ problems: string[], text: string }}
 */
export function releaseNotes(tag, { about, changelog, installation }) {
  const { version } = about;
  const problems = [];
  if (tag !== `v${version}`) problems.push(`The tag is ${tag || 'missing'}, and package.json says ${version}.`);
  if (about.private) problems.push('package.json says "private": true. npm would refuse it.');
  if (!installation.includes(`costwire-${version}-`)) problems.push(`docs/installation.md names the files of another version than ${version}.`);
  const part = changelog.split(/^## /m).find((p) => p.startsWith(`${version} `) || p.startsWith(`${version}\n`));
  const [title, ...rest] = (part ?? '').split('\n');
  if (!part) problems.push(`CHANGELOG.md does not mention ${version}.`);
  else if (!/ \(\w+ \d{1,2}, \d{4}\)$/.test(title)) problems.push(`CHANGELOG.md has no date behind ${version}, like "## ${version} (January 5, 2027)".`);
  const text = `${rest.join('\n').trim()}\n\n[How to install, update and check a download](docs/installation.md)\n`;
  return { problems, text: withFullAddresses(text, about) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const { problems, text } = releaseNotes(process.argv[2] ?? '', { about: JSON.parse(read('package.json')), changelog: read('CHANGELOG.md'), installation: read('docs/installation.md') });
  for (const problem of problems) console.error(problem);
  if (problems.length) process.exitCode = 1;
  else process.stdout.write(text);
}
