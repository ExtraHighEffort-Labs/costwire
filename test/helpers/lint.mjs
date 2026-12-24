// What is wrong with a page, whatever it shows: things without a name, references that lead
// nowhere, tables with holes, and values that are not values.

import { nameOf, read, shown, squeeze } from './browser.mjs';

const list = (text) => new Set(text.split(' '));
const NAMED = 'button, a[href], input:not([type="hidden"]), select, textarea, dialog, nav, img, iframe, fieldset, summary, [role="slider"], [role="img"], [role="listbox"], [role="combobox"], [role="region"], [role="group"]';
const POINTS = ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant', 'for', 'form', 'popovertarget'];
const BLOCKS = list('div p ul ol dl table section article header footer form fieldset h1 h2 h3 h4 h5 h6 figure details dialog nav aside main hr pre');
const LINES = list('p span button strong small em code kbd h1 h2 h3 h4 h5 h6 a label'); // these hold words, not parts of a page
const ACTIVE = 'button, a[href], input, select, textarea, summary';
const INSIDE = { ul: list('li'), ol: list('li'), dl: list('dt dd div'), select: list('option optgroup'), table: list('caption colgroup thead tbody tfoot'), thead: list('tr'), tbody: list('tr'), tfoot: list('tr'), tr: list('th td') };
const JUNK = /\bundefined\b|\bNaN\b|\[object |\bInvalid Date\b|\bInfinity\b|\bnull\b/;

const where = (node) => {
  const words = squeeze(read(node)).slice(0, 60);
  return `<${node.localName}${node.getAttribute('class') ? ` class="${node.getAttribute('class')}"` : ''}>${words ? ` "${words}"` : ''}`;
};

/** @returns {string[]} what is wrong, in words */
export function lint(page) {
  const out = [...page.wrong.map((text) => `The page complained: ${text.slice(0, 600)}`)];
  const say = (text, node) => out.push(`${text}: ${where(node)}`);
  const body = page.document.body;
  const every = body.querySelectorAll('*');

  const ids = new Map();
  for (const node of every) {
    const id = node.getAttribute('id');
    if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
  }
  for (const [id, n] of ids) if (n > 1) out.push(`The id "${id}" is there ${n} times`);

  for (const node of every) {
    for (const [name, value] of node.attributes) {
      if (JUNK.test(value)) say(`${name}="${value}"`, node);
      if (POINTS.includes(name)) for (const id of value.split(/\s+/)) if (!ids.has(id)) say(`${name} points at "${id}", which is not there`, node);
      if (/^on/.test(name)) say(`An event written as an attribute (${name})`, node);
    }
    if (Number(node.getAttribute('tabindex')) > 0) say('A tab order of its own', node);
    const parent = node.parentNode;
    if (INSIDE[parent.localName] && !INSIDE[parent.localName].has(node.localName)) say(`<${node.localName}> directly in <${parent.localName}>`, node);
    if (BLOCKS.has(node.localName) && !node.hasAttribute('popover')) {
      let up = parent;
      while (up?.nodeType === 1 && !BLOCKS.has(up.localName) && !LINES.has(up.localName)) up = up.parentNode;
      if (LINES.has(up?.localName) && up.localName !== 'a') say(`<${node.localName}> inside <${up.localName}>`, node);
    }
    if (node.matches(ACTIVE) && parent.closest?.(ACTIVE) && !node.closest('[popover]')) say('Something to press inside something to press', node);
    if (node.localName === 'svg' && !node.closest('[aria-hidden="true"]') && node.getAttribute('role') !== 'img') say('A picture that is neither named nor hidden', node);
    if (node.localName === 'th' && !node.hasAttribute('scope')) say('A heading of a table without a scope', node);
    if (node.localName === 'button' && !node.hasAttribute('type') && !node.closest('form')) say('A button without a type', node);
  }

  for (const node of body.querySelectorAll(NAMED)) if (shown(node) && !nameOf(node)) say('Has no name', node);
  for (const node of body.querySelectorAll('[data-go]')) if (!node.querySelector('a[href], button')) say('Can be clicked, but not with a keyboard', node);
  for (const table of body.querySelectorAll('table')) {
    const wide = (row) => row.children.reduce((n, cell) => n + Number(cell.getAttribute('colspan') ?? 1), 0);
    const rows = table.querySelectorAll('tr');
    const widths = new Set(rows.map(wide));
    if (widths.size > 1) say(`Rows of ${[...widths].join(' and ')} cells in one table`, table);
    if (!table.querySelector('thead th')) say('A table without headings', table);
  }

  const main = page.main;
  if (main) {
    const heads = main.querySelectorAll('h1, h2, h3, h4').filter((h) => !h.closest('dialog') && !h.closest('[popover]'));
    const levels = heads.map((h) => Number(h.localName[1]));
    if (levels.filter((n) => n === 1).length !== 1) out.push(`There are ${levels.filter((n) => n === 1).length} main headings: ${heads.filter((h) => h.localName === 'h1').map(where).join(', ')}`);
    levels.forEach((n, i) => { if (i && n > levels[i - 1] + 1) say(`A heading of level ${n} after one of level ${levels[i - 1]}`, heads[i]); });
  }

  const texts = [];
  const walk = (node) => { if (node.nodeType === 3) texts.push(node); else for (const child of node.childNodes) walk(child); };
  walk(body);
  for (const node of texts) if (JUNK.test(node.data)) say(`The text "${squeeze(node.data).slice(0, 80)}"`, node.parentNode);
  for (const node of body.querySelectorAll('p, li, dd, td, h1, h2, h3, legend, label, button, a, figcaption')) {
    if (!shown(node)) continue;
    const text = read(node);
    const odd = /[^\s.…] [.,;:!?](?=\s|$)|\( | \)|,,|(?<!\.)\.\.(?!\.)|[a-z]\.[A-Z][a-z]/.exec(text);
    if (odd) say(`Odd spacing "${text.slice(Math.max(0, odd.index - 15), odd.index + 15)}"`, node);
  }
  if (!page.document.title.endsWith('CostWire')) out.push(`The window is called "${page.document.title}"`);
  return [...new Set(out)];
}
