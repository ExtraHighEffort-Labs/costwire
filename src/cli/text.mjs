// Text for a terminal: tables that fit, amounts that line up, color only where a person looks.

import { styleText } from 'node:util';
import { createInterface } from 'node:readline/promises';

const GAP = 3;
const NARROWEST = 10;

/**
 * Text that is safe to print. Names come from providers and from people, and a terminal acts on
 * control characters and on marks that turn text around, so neither gets through.
 */
export const plain = (value) => String(value ?? '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

const WIDE = /\p{Emoji_Presentation}|[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const sizeOf = (letter) => (WIDE.test(letter) ? 2 : 1);

/** How many columns a text takes up. Chinese characters and emoji take two. */
export function width(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  let n = 0;
  for (const { segment } of letters.segment(text)) n += sizeOf(segment);
  return n;
}

export function clip(text, max) {
  if (width(text) <= max) return text;
  let out = '';
  let n = 0;
  for (const { segment } of letters.segment(text)) {
    n += sizeOf(segment);
    if (n > max - 1) break;
    out += segment;
  }
  return `${out.trimEnd()}…`;
}

const pad = (text, size, right) => (right ? ' '.repeat(size - width(text)) + text : text + ' '.repeat(size - width(text)));

/**
 * A table as text. When it is wider than `limit`, names give way and amounts never do.
 *
 * @param {Array<{ name: string, right?: boolean }>} columns
 * @param {string[][]} rows
 * @param {{ totals?: string[][], limit?: number, paint?: (style: string, text: string) => string }} [options]
 */
export function table(columns, rows, { totals = [], limit = Infinity, paint = (style, text) => text } = {}) {
  const clean = (list) => list.map((row) => row.map(plain));
  const [head, body, foot] = [clean([columns.map((c) => c.name)]), clean(rows), clean(totals)];
  const sizes = columns.map((_, i) => Math.max(...[...head, ...body, ...foot].map((row) => width(row[i]))));
  let over = sizes.reduce((a, b) => a + b, GAP * (columns.length - 1)) - limit;
  while (over > 0) {
    const widest = columns.map((c, i) => i).filter((i) => !columns[i].right && sizes[i] > NARROWEST).sort((a, b) => sizes[b] - sizes[a])[0];
    if (widest === undefined) break;
    sizes[widest]--;
    over--;
  }
  const line = (row) => row.map((text, i) => pad(clip(text, sizes[i]), sizes[i], columns[i].right)).join(' '.repeat(GAP)).trimEnd();
  const rule = paint('dim', sizes.map((n) => '-'.repeat(n)).join(' '.repeat(GAP)));
  return [paint('bold', line(head[0])), rule, ...body.map(line), ...(foot.length ? [rule, ...foot.map(line)] : [])].join('\n');
}

/** Break a text into lines of at most `limit`, each after the first moved in by `indent`. */
export function wrap(text, limit, indent = 0) {
  const lines = [''];
  for (const word of plain(text).split(' ')) {
    const last = lines.at(-1);
    if (last && width(last) + 1 + width(word) + (lines.length > 1 ? indent : 0) > limit) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines.map((l, i) => (i ? ' '.repeat(indent) + l : l)).join('\n');
}

export const stamp = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : '—');

/** '3 minutes ago', by the clock of the data it belongs to. */
export function ago(iso, now) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  const [n, unit] = minutes < 90 ? [minutes, 'minute'] : minutes < 48 * 60 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
  return n === 0 ? 'just now' : `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

export const bytes = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/**
 * What a command prints to and asks through. Tests hand in their own.
 *
 * @returns {{ interactive: boolean, columns: number, print: (text?: string) => void, warn: (text: string) => void, paint: Function, ask: (question: string) => Promise<string> }}
 */
export function terminal({ out = process.stdout, err = process.stderr, input = process.stdin } = {}) {
  return {
    interactive: Boolean(out.isTTY && input.isTTY),
    columns: out.isTTY ? out.columns : Infinity,
    print: (text = '') => { out.write(`${text}\n`); },
    warn: (text) => { err.write(`${text}\n`); },
    paint: (style, text) => styleText(style, text, { stream: out }),
    async ask(question) {
      const line = createInterface({ input, output: out });
      try {
        return (await line.question(question)).trim();
      } finally {
        line.close();
      }
    },
  };
}
