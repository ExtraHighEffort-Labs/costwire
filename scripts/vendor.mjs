// Puts the few outside files the page needs into public/. The versions are fixed and every
// download is checked against its published hash, so running this again gives the same files.
//
//   node scripts/vendor.mjs
//
// CostWire itself never downloads anything of this: what is in the repository is what runs.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageFiles } from './registry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public');

const PACKAGES = {
  preact: ['11.3.0', 'sha512-wVrk8JgYg6prRFvdGssPI+ZDFNKc5sAlihtovQ/9ZiLYgqctQMGCzlXuPUeYuAO7WwjTPLhvsrD+xMrHZqdKfg=='],
  htm: ['3.1.1', 'sha512-983Vyg8NwUE7JkZ6NmOqpCZ+sh1bKv2iYTlUkzlWmA5JD2acKoxd4KVxbMmxX/85mtfdnDmTFoNKcg5DGAvxNQ=='],
  'lucide-static': ['1.96.0', 'sha512-xjj8LLed8VFbH0iG45D7SCUkA/kZbGWP0vCwsufIeZE2TaGMJ4b8yKMY6dguauvTaNpliK1ofjAfiIuHY0USzQ=='],
  '@fontsource-variable/manrope': ['5.3.0', 'sha512-6D5dgokHsWDDMtmXHznKa0hK229NN+1a4BLPmUCLqcO1Pw5EEhWY5RFt0AcXnVRAljFFPfRtLkJePQj6LSsV6g=='],
};

const write = (file, text) => {
  mkdirSync(path.dirname(path.join(OUT, file)), { recursive: true });
  writeFileSync(path.join(OUT, file), text);
  console.log(`${file}  ${Buffer.byteLength(text).toLocaleString('en-US')} bytes`);
};
const code = (text) => text.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '').trim();
const notice = (what, version, license) => `/* ${what} ${version}. ${license} See THIRD-PARTY-NOTICES.md. */\n`;

// Our name for an icon, and what Lucide calls it. The first group is what a project can wear.
const ICONS = {
  box: 'box', globe: 'globe', bot: 'bot', chat: 'message-circle', phone: 'phone', mail: 'mail', cart: 'shopping-cart', card: 'credit-card',
  code: 'code', terminal: 'terminal', database: 'database', server: 'server', cloud: 'cloud', chart: 'chart-column', book: 'book', pen: 'pen',
  camera: 'camera', video: 'video', music: 'music', game: 'gamepad-2', map: 'map', truck: 'truck', home: 'house', heart: 'heart',
  tool: 'wrench', shield: 'shield', key: 'key-round', bolt: 'zap', star: 'star', leaf: 'leaf', flask: 'flask-conical', user: 'user',

  overview: 'gauge', spend: 'chart-column', projects: 'layers', accounts: 'plug', costs: 'repeat', revenue: 'banknote', budgets: 'target', alerts: 'bell', reports: 'file-text', settings: 'settings',
  search: 'search', sync: 'refresh-cw', down: 'chevron-down', right: 'chevron-right', left: 'chevron-left', up: 'chevron-up', both: 'chevrons-up-down', close: 'x', plus: 'plus', check: 'check', more: 'ellipsis',
  out: 'external-link', go: 'arrow-right', back: 'arrow-left', rise: 'arrow-up-right', fall: 'arrow-down-right', ascending: 'arrow-up', descending: 'arrow-down',
  critical: 'circle-alert', warning: 'triangle-alert', info: 'info', done: 'circle-check', clock: 'clock', calendar: 'calendar', snooze: 'alarm-clock', mute: 'bell-off',
  download: 'download', upload: 'upload', print: 'printer', remove: 'trash-2', edit: 'pencil', archive: 'archive', restore: 'archive-restore', show: 'eye', hide: 'eye-off', lock: 'lock', copy: 'copy',
  undo: 'undo-2', redo: 'redo-2', merge: 'merge', split: 'split', filter: 'list-filter', table: 'table', file: 'file-spreadsheet', line: 'chart-line', sun: 'sun', moon: 'moon', screen: 'monitor', menu: 'menu', leave: 'log-out',
  help: 'circle-question-mark', pause: 'pause', play: 'play', credit: 'coins', history: 'history', sliders: 'sliders-horizontal', disk: 'hard-drive', receipt: 'receipt', unplug: 'unplug', safe: 'shield-check',
};

const [preact, htm, lucide, manrope] = await Promise.all(Object.entries(PACKAGES).map(([name, which]) => packageFiles(name, which)));

write('vendor/preact.js', notice('Preact', preact.version, 'Copyright (c) 2015-present Jason Miller, MIT License.') + code(preact.get('dist/preact.mjs')) + '\n');
const hooks = code(preact.get('hooks/dist/hooks.mjs'));
if (!hooks.includes('from"preact"')) throw new Error('The hooks of Preact no longer import "preact" the way this script expects.');
write('vendor/hooks.js', notice('Preact hooks', preact.version, 'Copyright (c) 2015-present Jason Miller, MIT License. Changed: imports ./preact.js.') + hooks.replace('from"preact"', 'from"./preact.js"') + '\n');
write('vendor/htm.js', notice('HTM', htm.version, 'Copyright 2018 Google Inc., Apache License 2.0.') + code(htm.get('dist/htm.mjs')) + '\n');

/** The shapes inside an icon as [tag, attributes]. */
const shapes = (svg) => [...svg.replace(/<svg[\s\S]*?>/, '').matchAll(/<(\w+)([^>]*?)\/?>/g)].map(([, tag, rest]) => [tag, Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]))]);
const icons = Object.entries(ICONS).map(([ours, theirs]) => `  ${ours}: ${JSON.stringify(shapes(lucide.get(`icons/${theirs}.svg`)))},`);
write('app/ui/icon-shapes.js', `// Made by scripts/vendor.mjs. Icons of Lucide ${lucide.version}, ISC License, some of them from Feather, MIT License.\n// See THIRD-PARTY-NOTICES.md.\nexport default {\n${icons.join('\n')}\n};\n`);

// The font, byte for byte: every weight in one file per part of the alphabet.
for (const part of ['latin', 'latin-ext']) write(`fonts/manrope-${part}.woff2`, manrope.bytes(`files/manrope-${part}-wght-normal.woff2`));

// The licenses, word for word as they came with the packages.
if (!htm.get('LICENSE').includes('Copyright 2018 Google Inc.')) throw new Error('The license of HTM names someone else now.');
const quoted = (text) => `\`\`\`text\n${text.trim()}\n\`\`\``;
writeFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.md'), `# Third-party notices

CostWire itself is licensed under the [Apache License 2.0](LICENSE). It has no dependencies to install, but a few things made by others are part of it.

| What | Where | License |
|---|---|---|
| Preact ${preact.version} and its hooks | \`public/vendor/preact.js\`, and \`public/vendor/hooks.js\` with one import path changed | MIT |
| HTM ${htm.version} | \`public/vendor/htm.js\` | Apache 2.0 |
| ${Object.keys(ICONS).length} icons of Lucide ${lucide.version}, some of them from Feather | \`public/app/ui/icon-shapes.js\`, the shapes only | ISC and MIT |
| Manrope, two parts of it, as Fontsource ${manrope.version} has them | \`public/fonts/\` | SIL Open Font License 1.1, in \`public/fonts/OFL.txt\` |
| Node.js, only in the archives that bring it along | \`node/\` | MIT and others, in \`node/LICENSE\` |
| The logos of the services | \`public/app/ui/logos.js\` | Trademarks of their owners, see below |

This file is made by \`scripts/vendor.mjs\`.

## Names and logos of services

The names and logos of the services CostWire can read are trademarks of their owners. They only say which service is meant, and they are not under the license of CostWire: it gives nobody a right to use them. CostWire is not affiliated with these companies and is not endorsed by them. The logos were made from the files their owners publish, as flat shapes for small sizes.

If one of them is yours and you do not want it here, open an issue. It takes one line, and CostWire shows two letters instead.

Vercel, the Vercel design, Next.js and related marks, designs and logos are trademarks or registered trademarks of Vercel, Inc. or its affiliates in the US and other countries. MongoDB and the leaf logo are registered trademarks of MongoDB, Inc.

## Preact

${quoted(preact.get('LICENSE'))}

## HTM

Copyright 2018 Google Inc.

Licensed under the Apache License 2.0. Its text is the same as in [LICENSE](LICENSE).

## Lucide and Feather

${quoted(lucide.get('LICENSE'))}
`);
console.log('THIRD-PARTY-NOTICES.md');
