// Which files of src/ the demo in a browser needs, with everything they import from Node pointed
// at the files in node/ instead.

import { readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(import.meta.dirname, '..', '..', 'src');
const IMPORT = /^((?:import|export)\b.*? from |import |.*\bawait import\()'([^']+)'/gm;

/** These files and all they lead to: each with its new text, and the files of node/ they ask for. */
export function program(...starts) {
  const files = new Map();
  const standIns = new Set();
  const take = (name) => {
    if (files.has(name)) return;
    const here = path.posix.dirname(name);
    const next = [];
    files.set(name, readFileSync(path.join(SRC, name), 'utf8').replace(IMPORT, (line, start, from) => {
      if (from.startsWith('.')) {
        next.push(path.posix.join(here, from));
        return line;
      }
      const standIn = `node/${from.replace(/^node:/, '').replaceAll('/', '-')}.js`;
      standIns.add(standIn);
      return `${start}'${path.posix.relative(path.posix.join('program', here), standIn)}'`;
    }));
    next.forEach(take);
  };
  starts.forEach(take);
  return { files, standIns };
}
