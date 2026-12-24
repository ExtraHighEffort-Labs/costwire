// The names of variables, in the code and in the two places that explain them.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { waysIn } from '../../src/providers/contract.mjs';
import { PROVIDERS } from '../../src/providers/index.mjs';
import { DEFAULTS } from '../../src/app/settings.mjs';
import { METHODS } from '../../src/engine/forecast.mjs';

const example = readFileSync('.env.example', 'utf8');
const doc = readFileSync('docs/configuration.md', 'utf8');

const keys = [...PROVIDERS.values()].flatMap((p) => [...waysIn(p).flatMap((w) => w.fields), ...p.options].flatMap((f) => [f.env]).filter(Boolean));
const older = [...PROVIDERS.values()].flatMap((p) => waysIn(p).flatMap((w) => w.fields)).map((f) => f.older).filter(Boolean);
// What the code reads itself. The rest are the system's own.
const SYSTEM = new Set(['APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'DISPLAY', 'WAYLAND_DISPLAY', 'SSH_CONNECTION', 'SSH_TTY', 'NODE_ENV', 'PATH', 'ProgramFiles', 'USER', 'USERNAME']);
const read = new Set(readdirSync('src', { recursive: true }).map(String).filter((name) => name.endsWith('.mjs')).flatMap((name) => [...readFileSync(`src/${name}`, 'utf8').matchAll(/\benv\.([A-Z][A-Z_]{3,})\b/g)].map((m) => m[1])).filter((name) => !SYSTEM.has(name)));

test('every variable CostWire reads is explained', () => {
  for (const name of [...keys, ...older, ...read]) assert.ok(doc.includes(`\`${name}`), `docs/configuration.md does not mention ${name}`);
});

test('.env.example has every variable once, and nothing that no longer exists', () => {
  const names = [...example.matchAll(/^# ([A-Z][A-Z0-9_]+)=(.*)$/gm)].map(([, name]) => name);
  assert.equal(new Set(names).size, names.length);
  // Not in a file: the first is the old name, the second says which file, and the third belongs to the Docker image.
  const wanted = new Set([...keys, ...read].filter((name) => !['PORT', 'COSTWIRE_ENV_FILE', 'COSTWIRE_CONTAINER'].includes(name) && !name.startsWith('WHATSMYCOST')));
  assert.deepEqual(names.toSorted(), [...wanted].toSorted());
  assert.deepEqual(Object.keys(parseEnv(example)), [], 'as it is, it changes nothing');
});

test('the defaults it names are the real ones', () => {
  assert.match(doc, new RegExp(`\`SYNC_INTERVAL_MINUTES\` \\| \`${DEFAULTS.syncMinutes}\``));
  assert.match(example, new RegExp(`# SYNC_INTERVAL_MINUTES=${DEFAULTS.syncMinutes}$`, 'm'));
  assert.deepEqual([DEFAULTS.view.method, DEFAULTS.view.expenses, DEFAULTS.view.currency, DEFAULTS.autoProjects, DEFAULTS.revenue, DEFAULTS.alerts.sensitivity], ['recent', 'charged', null, true, 'auto', 'normal']);
});

test('the settings are called what the page calls them, and begin with what it says', () => {
  const page = readFileSync('public/app/pages/settings.js', 'utf8') + JSON.stringify(METHODS);
  const rows = [...doc.matchAll(/^\| (General|Counting|Currency|Alerts) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)].map(([, part, ...rest]) => [part, ...rest.map((cell) => cell.trim())]);
  assert.equal(rows.length, 9);
  for (const [part, name, first] of rows) {
    for (const words of [part, name, first]) assert.ok(['On', 'Everything'].includes(words) || page.includes(words), `${part}: ${words}`);
  }
});

test('every link between the documents leads somewhere', () => {
  const pages = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'ROADMAP.md', 'CODE_OF_CONDUCT.md', 'THIRD-PARTY-NOTICES.md', ...readdirSync('docs', { recursive: true }).map((name) => `docs/${String(name).replaceAll('\\', '/')}`).filter((name) => name.endsWith('.md'))].filter((name) => existsSync(name));
  const anchor = (heading) => heading.toLowerCase().replace(/`|\*/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
  const headings = (file) => new Set([...readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchor(m[1])));
  const broken = [];
  for (const page of pages) {
    for (const [, target] of readFileSync(page, 'utf8').replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/.test(target)) continue;
      const [file, part] = target.split('#');
      const path = file ? new URL(file, `file:///x/${page}`).pathname.slice(3) : page;
      if (!existsSync(decodeURIComponent(path))) broken.push(`${page} → ${target}`);
      else if (part && path.endsWith('.md') && !headings(path).has(part)) broken.push(`${page} → ${target} (no such heading)`);
    }
  }
  assert.deepEqual(broken, []);
});
