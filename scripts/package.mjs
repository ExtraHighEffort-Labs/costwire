// Packs what a release consists of: the package for npm, and for people who do not have Node, one
// archive per system with the Node it runs on.
//
//   node scripts/package.mjs                     all of them
//   node scripts/package.mjs npm windows-x64     only the ones you name
//
// They land in dist/, next to a list of their checksums. Node is fetched from nodejs.org once, has
// to match its checksum in node.json, and goes in unchanged, with the signature it has. Nothing
// CostWire adds is signed.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTarGz, readZip, writeTarGz, writeZip } from './archive.mjs';
import { withFullAddresses } from './readme.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const about = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const { name: NAME, version, files } = about;
const NODE = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'node.json'), 'utf8'));
const DIST = path.join(ROOT, 'dist');

const SYSTEMS = {
  'windows-x64': 'win-x64.zip', 'windows-arm64': 'win-arm64.zip',
  'macos-arm64': 'darwin-arm64.tar.gz', 'macos-x64': 'darwin-x64.tar.gz',
  'linux-x64': 'linux-x64.tar.gz', 'linux-arm64': 'linux-arm64.tar.gz',
};

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** What npm would publish: the files package.json names, and those npm always adds. */
function appFiles() {
  const found = [];
  const walk = (rel) => {
    const full = path.join(ROOT, rel);
    if (statSync(full).isDirectory()) for (const entry of readdirSync(full).sort()) walk(`${rel}/${entry}`);
    else found.push(rel);
  };
  for (const entry of ['package.json', 'README.md', 'LICENSE', ...files]) walk(entry.replace(/\/$/, ''));
  const read = (rel) => {
    const data = readFileSync(path.join(ROOT, rel));
    return rel === 'README.md' ? Buffer.from(withFullAddresses(data.toString(), about)) : data;
  };
  return found.map((rel) => ({ name: rel, data: read(rel), mode: rel.startsWith('bin/') ? 0o755 : 0o644 }));
}

const inside = (folder, list) => list.map((f) => ({ ...f, name: `${folder}/${f.name}` }));

// The folder is looked up in a subroutine: called as "CostWire" by way of PATH, Windows would
// otherwise take the current folder for it.
const WINDOWS = `@echo off
rem Starts CostWire with the Node next to it. It takes commands too: CostWire.cmd report
setlocal
call :find
if not "%~1"=="" goto command
"%here%node\\node.exe" "%here%app\\bin\\costwire.mjs" start --window
if errorlevel 1 pause
exit /b %errorlevel%
:command
"%here%node\\node.exe" "%here%app\\bin\\costwire.mjs" %*
exit /b %errorlevel%
:find
set "here=%~dp0"
exit /b
`;

const UNIX = `#!/bin/sh
# Starts CostWire with the Node next to it. It takes commands too: ./costwire report
file=$0
while [ -L "$file" ]; do
  link=$(readlink "$file")
  case $link in
    /*) file=$link ;;
    *) file=$(dirname -- "$file")/$link ;;
  esac
done
here=$(CDPATH= cd -- "$(dirname -- "$file")" && pwd)
exec "$here/node/bin/node" "$here/app/bin/costwire.mjs" "$@"
`;

const readme = (windows) => `CostWire ${version}
What your AI and cloud services cost, per project, on your own computer.

Start      ${windows ? 'Double-click CostWire.cmd. Close its black window to stop' : './costwire. Press Ctrl+C to stop'}
Look first ${windows ? 'CostWire.cmd demo' : './costwire demo'}
Help       ${windows ? 'CostWire.cmd help' : './costwire help'}
Update     Stop CostWire, then put the new folder in the place of this one
Remove     ${windows ? 'CostWire.cmd' : './costwire'} autostart off, then delete this folder

Your data is not in this folder. It is in ${windows ? '%LOCALAPPDATA%\\CostWire' : 'your own data folder; "./costwire doctor" says which'}.

Guide      https://github.com/ExtraHighEffort-Labs/costwire
Licenses   app/LICENSE, app/THIRD-PARTY-NOTICES.md and node/LICENSE
`;

/** The archive of Node for a system, from dist/node or from nodejs.org. */
async function nodeFor(system) {
  const file = SYSTEMS[system];
  const title = `node-v${NODE.version}-${file}`;
  const kept = path.join(DIST, 'node', title);
  if (!existsSync(kept)) {
    const res = await fetch(`https://nodejs.org/dist/v${NODE.version}/${title}`);
    if (!res.ok) throw new Error(`nodejs.org answered ${res.status} for ${title}`);
    mkdirSync(path.dirname(kept), { recursive: true });
    writeFileSync(kept, Buffer.from(await res.arrayBuffer()));
  }
  const data = readFileSync(kept);
  if (sha256(data) !== NODE.sha256[file]) throw new Error(`${kept} is not what node.json expects. Delete it and try again; if that does not help, do not use it.`);
  const wanted = { [`node-v${NODE.version}-${file.replace(/\.(zip|tar\.gz)$/, '')}/${system.startsWith('windows') ? 'node.exe' : 'bin/node'}`]: 0o755, [`node-v${NODE.version}-${file.replace(/\.(zip|tar\.gz)$/, '')}/LICENSE`]: 0o644 };
  const found = [];
  for (const entry of file.endsWith('.zip') ? readZip(data) : readTarGz(data)) {
    if (wanted[entry.name]) found.push({ name: `node/${entry.name.split('/').slice(1).join('/')}`, data: entry.read(), mode: wanted[entry.name] });
  }
  if (found.length !== 2) throw new Error(`${title} does not hold what was expected.`);
  return found;
}

/** The time of the commit, so that packing the same commit again gives the same archive. */
function commitTime() {
  if (process.env.SOURCE_DATE_EPOCH) return new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000);
  return new Date(Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: ROOT, encoding: 'utf8' })) * 1000);
}

function save(file, data, count) {
  writeFileSync(path.join(DIST, file), data);
  console.log(`${file}  ${(data.length / 1e6).toFixed(1)} MB, ${count} files`);
}

async function pack(system, app, time) {
  // In npm's own packages, everything is in a folder called "package".
  if (system === 'npm') return save(`${NAME}-${version}.tgz`, writeTarGz(inside('package', app), time), app.length);
  const windows = system.startsWith('windows');
  const crlf = (text) => (windows ? text.replaceAll('\n', '\r\n') : text);
  const all = inside(windows ? 'CostWire' : NAME, [
    windows ? { name: 'CostWire.cmd', data: Buffer.from(crlf(WINDOWS)), mode: 0o755 } : { name: 'costwire', data: Buffer.from(UNIX), mode: 0o755 },
    { name: 'README.txt', data: Buffer.from(crlf(readme(windows))), mode: 0o644 },
    ...inside('app', app), ...(await nodeFor(system)),
  ]);
  return save(`${NAME}-${version}-${system}.${windows ? 'zip' : 'tar.gz'}`, (windows ? writeZip : writeTarGz)(all, time), all.length);
}

const TARGETS = ['npm', ...Object.keys(SYSTEMS)];
const chosen = process.argv.slice(2);
const unknown = chosen.filter((target) => !TARGETS.includes(target));
if (unknown.length) {
  console.error(`There is no ${unknown.join(', ')}. Choose from ${TARGETS.join(', ')}.`);
  process.exit(1);
}
mkdirSync(DIST, { recursive: true });
const app = appFiles();
const time = commitTime();
for (const target of chosen.length ? chosen : TARGETS) await pack(target, app, time);
const archives = readdirSync(DIST).filter((name) => new RegExp(`^${NAME}-.*\\.(zip|gz|tgz)$`).test(name)).sort();
writeFileSync(path.join(DIST, 'SHA256SUMS'), archives.map((name) => `${sha256(readFileSync(path.join(DIST, name)))}  ${name}\n`).join(''));
