// What a broken disk does: one page in the middle of the data is no page any more. The file still opens.

import { closeSync, openSync, writeSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

/**
 * Damage the page each of these tables or indexes begins with. Nobody may have the data open.
 * Totals are read from the index entries_by_day alone, single lines from the table.
 */
export function damage(dir, ...names) {
  const file = path.join(dir, 'costwire.db');
  const db = new DatabaseSync(file, { readOnly: true });
  const { page_size: size } = db.prepare('PRAGMA page_size').get();
  const pages = names.map((name) => db.prepare('SELECT rootpage FROM sqlite_schema WHERE name = ?').get(name).rootpage);
  db.close();
  const handle = openSync(file, 'r+');
  for (const page of pages) writeSync(handle, Buffer.alloc(size, 0xaa), 0, size, (page - 1) * size);
  closeSync(handle);
  return file;
}
