// Enough of a browser to draw the page and to use it: elements, events, forms, windows on top and
// addresses. It knows nothing about sizes and colors, so how things look is not checked with it.

const HTML = 'http://www.w3.org/1999/xhtml';
const TYPES = 'beforetoggle blur cancel change click close copy cut dragenter dragleave dragover drop error focus focusin focusout input keydown keyup load paste pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerup popstate scroll submit toggle visibilitychange'.split(' ');
const STAY = new Set(['blur', 'focus', 'close', 'cancel', 'beforetoggle', 'toggle', 'pointerenter', 'pointerleave', 'scroll']); // these do not bubble

export class Happening {
  constructor(type, more = {}) {
    Object.assign(this, { type, bubbles: !STAY.has(type), cancelable: true, defaultPrevented: false, button: 0, detail: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, clientX: 0, clientY: 0, pointerType: 'mouse' }, more);
  }

  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

class Target {
  listeners = [];

  addEventListener(type, run, options) {
    if (!TYPES.includes(type)) throw new Error(`"${type}" is not the name of an event`);
    const capture = typeof options === 'object' ? Boolean(options?.capture) : Boolean(options);
    if (!this.listeners.some((l) => l.type === type && l.run === run && l.capture === capture)) this.listeners.push({ type, run, capture });
  }

  removeEventListener(type, run, options) {
    const capture = typeof options === 'object' ? Boolean(options?.capture) : Boolean(options);
    this.listeners = this.listeners.filter((l) => l.type !== type || l.run !== run || l.capture !== capture);
  }

  /** From the window down to where it happened, and back up. */
  dispatchEvent(event) {
    event.target = this;
    const path = [];
    for (let node = this; node; node = node.parentNode ?? node.outside) path.push(node);
    const tell = (node, capture) => {
      event.currentTarget = node;
      for (const l of [...node.listeners]) if (l.type === event.type && l.capture === capture) l.run.call(node, event);
    };
    for (const node of [...path].reverse()) if (!event.stopped) tell(node, true);
    for (const node of event.bubbles ? path : [this]) if (!event.stopped) tell(node, false);
    return !event.defaultPrevented;
  }
}

class Node extends Target {
  parentNode = null;
  firstChild = null;
  lastChild = null;
  nextSibling = null;
  previousSibling = null;

  get childNodes() {
    const all = [];
    for (let node = this.firstChild; node; node = node.nextSibling) all.push(node);
    return all;
  }

  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { return this.ownerDocument.contains(this); }

  contains(other) {
    for (let node = other; node; node = node.parentNode) if (node === this) return true;
    return false;
  }

  insertBefore(node, before = null) {
    if (before && before.parentNode !== this) throw new Error('What it should go before is somewhere else');
    if (node.contains(this)) throw new Error('An element cannot be put into itself');
    if (node === before) return node;
    node.remove();
    const last = before ? before.previousSibling : this.lastChild;
    Object.assign(node, { parentNode: this, previousSibling: last, nextSibling: before });
    if (last) last.nextSibling = node; else this.firstChild = node;
    if (before) before.previousSibling = node; else this.lastChild = node;
    return node;
  }

  appendChild(node) { return this.insertBefore(node); }
  append(...nodes) { for (const node of nodes) this.insertBefore(typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node); }

  removeChild(node) {
    if (node.parentNode !== this) throw new Error('This is not one of its children');
    const { previousSibling: last, nextSibling: next } = node;
    if (last) last.nextSibling = next; else this.firstChild = next;
    if (next) next.previousSibling = last; else this.lastChild = last;
    Object.assign(node, { parentNode: null, previousSibling: null, nextSibling: null });
    const { ownerDocument: doc } = this;
    if (node.contains(doc.activeElement)) doc.activeElement = doc.body;
    return node;
  }

  remove() { this.parentNode?.removeChild(this); }

  get textContent() { return this.childNodes.map((node) => node.textContent).join(''); }
  set textContent(text) {
    for (const node of this.childNodes) node.remove();
    if (text) this.append(String(text));
  }

  *inside() {
    for (let node = this.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== 1) continue;
      yield node;
      yield* node.inside();
    }
  }

  querySelectorAll(selector) {
    const wanted = read(selector);
    return [...this.inside()].filter((node) => wanted.some((one) => fits(node, one)));
  }

  querySelector(selector) {
    const wanted = read(selector);
    for (const node of this.inside()) if (wanted.some((one) => fits(node, one))) return node;
    return null;
  }
}

class Text extends Node {
  nodeType = 3;
  constructor(doc, data) { super(); Object.assign(this, { ownerDocument: doc, data: String(data) }); }
  get textContent() { return this.data; }
}

class Element extends Node {
  nodeType = 1;
  attributes = new Map();
  style = { setProperty(name, value) { this[name] = value; } };

  constructor(doc, localName, namespaceURI) { super(); Object.assign(this, { ownerDocument: doc, localName, namespaceURI }); }

  key(name) { return this.namespaceURI === HTML ? name.toLowerCase() : name; }
  getAttribute(name) { return this.attributes.get(this.key(name)) ?? null; }
  hasAttribute(name) { return this.attributes.has(this.key(name)); }
  setAttribute(name, value) { this.attributes.set(this.key(name), String(value)); }
  removeAttribute(name) { this.attributes.delete(this.key(name)); }
  toggleAttribute(name, on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }

  get dataset() {
    const name = (key) => `data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {
      get: (_, key) => this.getAttribute(name(key)) ?? undefined,
      set: (_, key, value) => { this.setAttribute(name(key), value); return true; },
    });
  }

  matches(selector) { return read(selector).some((one) => fits(this, one)); }
  closest(selector) {
    const wanted = read(selector);
    for (let node = this; node?.nodeType === 1; node = node.parentNode) if (wanted.some((one) => fits(node, one))) return node;
    return null;
  }

  // Everything is the same size: enough for what only wants to know whether there is any room.
  getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 300, width: 800, height: 300 }; }
  getClientRects() { return this.isConnected ? [this.getBoundingClientRect()] : []; }
  get offsetParent() { return this.parentElement; }
  scrollIntoView() {}

  focus() {
    const { ownerDocument: doc } = this;
    if (doc.activeElement === this || this.hasAttribute('disabled') || !this.isConnected) return;
    doc.activeElement.blur?.();
    doc.activeElement = this;
    this.dispatchEvent(new Happening('focus'));
    this.dispatchEvent(new Happening('focusin'));
  }

  blur() {
    const { ownerDocument: doc } = this;
    if (doc.activeElement !== this) return;
    doc.activeElement = doc.body;
    this.dispatchEvent(new Happening('blur'));
    this.dispatchEvent(new Happening('focusout'));
  }

  // ---------- Popovers ----------

  #turn(newState, oldState) {
    this.dispatchEvent(new Happening('beforetoggle', { newState, oldState }));
    if (newState === 'open') this.ownerDocument.popovers.add(this); else this.ownerDocument.popovers.delete(this);
    setImmediate(() => this.dispatchEvent(new Happening('toggle', { newState, oldState })));
  }

  showPopover() {
    if (!this.hasAttribute('popover') || !this.isConnected) throw new Error('This cannot be shown as a popover');
    if (this.ownerDocument.popovers.has(this)) return;
    if (this.getAttribute('popover') !== 'manual') this.ownerDocument.closePopovers(this);
    this.#turn('open', 'closed');
  }

  hidePopover() { if (this.ownerDocument.popovers.has(this)) this.#turn('closed', 'open'); }

  /** What a click does by itself, after everybody was told about it. */
  act() {}

  click(more) {
    if (this.closest('button, input, select, textarea')?.hasAttribute('disabled')) return;
    if (this.dispatchEvent(new Happening('click', { detail: 1, ...more }))) for (let node = this; node?.nodeType === 1; node = node.parentNode) if (node.act() === true) break;
  }
}
for (const type of TYPES) Element.prototype[`on${type}`] = null; // Preact looks here for the names of events

class Button extends Element {
  act() {
    const pop = this.getAttribute('popovertarget') && this.ownerDocument.getElementById(this.getAttribute('popovertarget'));
    if (pop && this.ownerDocument.popovers.has(pop)) pop.hidePopover();
    else if (pop) pop.showPopover();
    else if ((this.getAttribute('type') ?? 'submit') === 'submit') (this.form ?? null)?.requestSubmit(this);
    return true;
  }

  get form() { return this.hasAttribute('form') ? this.ownerDocument.getElementById(this.getAttribute('form')) : this.closest('form'); }
}

class Input extends Element {
  #value = null;
  #checked = null;
  files = [];

  get form() { return this.closest('form'); }
  get type() { return this.getAttribute('type') ?? 'text'; }
  get value() { return this.#value ?? this.getAttribute('value') ?? (/^(checkbox|radio)$/.test(this.type) ? 'on' : ''); }
  set value(text) { if (/^(checkbox|radio|submit|button|hidden)$/.test(this.type)) this.setAttribute('value', text ?? ''); else this.#value = String(text ?? ''); }
  get checked() { return this.#checked ?? this.hasAttribute('checked'); }
  set checked(on) {
    this.#checked = Boolean(on);
    if (!on || this.type !== 'radio' || !this.hasAttribute('name')) return;
    for (const other of (this.form ?? this.ownerDocument).querySelectorAll('input[type="radio"]')) if (other !== this && other.getAttribute('name') === this.getAttribute('name') && other.form === this.form) other.checked = false;
  }

  act() {
    if (/^(submit|button)$/.test(this.type)) return Button.prototype.act.call(this);
    if (!/^(checkbox|radio)$/.test(this.type) || (this.type === 'radio' && this.checked)) return true;
    this.checked = this.type === 'radio' || !this.checked;
    this.dispatchEvent(new Happening('input'));
    this.dispatchEvent(new Happening('change'));
    return true;
  }

  select() {}
  setSelectionRange() {}
}

class Area extends Element {
  #value = null;
  get form() { return this.closest('form'); }
  get value() { return this.#value ?? this.textContent; }
  set value(text) { this.#value = String(text ?? ''); }
}

class Option extends Element {
  #selected = null;
  get value() { return this.getAttribute('value') ?? this.textContent.trim(); }
  set value(text) { this.setAttribute('value', text ?? ''); }
  get selected() { return this.#selected ?? this.hasAttribute('selected'); }
  set selected(on) {
    if (on) for (const other of this.closest('select')?.options ?? []) if (other !== this) other.selected = false;
    this.#selected = Boolean(on);
  }
}

class Select extends Element {
  get form() { return this.closest('form'); }
  get options() { return this.querySelectorAll('option'); }
  get value() { return (this.options.find((o) => o.selected) ?? this.options.find((o) => !o.hasAttribute('disabled')))?.value ?? ''; }
  set value(text) { for (const o of this.options) o.selected = o.value === String(text ?? ''); }
}

class Label extends Element {
  get control() { return this.hasAttribute('for') ? this.ownerDocument.getElementById(this.getAttribute('for')) : this.querySelector('input, select, textarea, button'); }
  act() { this.control?.click(); return true; }
}

class Form extends Element {
  requestSubmit(submitter = null) {
    const empty = this.hasAttribute('novalidate') ? null : this.querySelectorAll('input, select, textarea').find((field) => field.hasAttribute('required') && !(field.type === 'checkbox' ? field.checked : field.value));
    if (empty) empty.focus();
    else this.dispatchEvent(new Happening('submit', { submitter }));
  }
}

class Dialog extends Element {
  get open() { return this.hasAttribute('open'); }
  set open(on) { this.toggleAttribute('open', on); }

  showModal() {
    if (this.open || !this.isConnected) throw new Error('This window is open already, or not on the page');
    const { ownerDocument: doc } = this;
    this.before = doc.activeElement;
    this.open = true;
    doc.windows.push(this);
    (this.querySelector('[autofocus]') ?? this.querySelector('button:not(:disabled), input:not(:disabled), select, textarea, a[href]'))?.focus();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.ownerDocument.windows = this.ownerDocument.windows.filter((w) => w !== this);
    if (this.before?.isConnected) this.before.focus();
    setImmediate(() => this.dispatchEvent(new Happening('close')));
  }
}

class Details extends Element {
  get open() { return this.hasAttribute('open'); }
  set open(on) {
    if (this.open === Boolean(on)) return;
    this.toggleAttribute('open', on);
    setImmediate(() => this.dispatchEvent(new Happening('toggle', { newState: on ? 'open' : 'closed' })));
  }
}
class Summary extends Element {
  act() { const box = this.closest('details'); if (box) box.open = !box.open; return true; }
}

class Anchor extends Element {
  get href() { return this.hasAttribute('href') ? new URL(this.getAttribute('href'), this.ownerDocument.location.href).href : ''; }
  get origin() { return new URL(this.href).origin; }
  get pathname() { return new URL(this.href).pathname; }
  get search() { return new URL(this.href).search; }
  get target() { return this.getAttribute('target') ?? ''; }
  act() { if (this.hasAttribute('href')) this.ownerDocument.left.push(this.getAttribute('href')); return true; }
}

const KINDS = { button: Button, input: Input, textarea: Area, option: Option, select: Select, label: Label, form: Form, dialog: Dialog, details: Details, summary: Summary, a: Anchor };

export class Document extends Node {
  nodeType = 9;
  visibilityState = 'visible';
  title = '';
  /** Open windows from the lowest to the one on top, open popovers, and addresses that would load another page. */
  windows = [];
  popovers = new Set();
  left = [];

  constructor(outside) {
    super();
    this.outside = outside;
    this.ownerDocument = this;
    this.documentElement = this.appendChild(this.createElementNS(HTML, 'html'));
    this.head = this.documentElement.appendChild(this.createElementNS(HTML, 'head'));
    this.body = this.documentElement.appendChild(this.createElementNS(HTML, 'body'));
    this.activeElement = this.body;
  }

  createElementNS(space, name) { return new (space === HTML ? KINDS[name] ?? Element : Element)(this, name, space); }
  createElement(name) { return this.createElementNS(HTML, name); }
  createTextNode(data) { return new Text(this, data); }
  getElementById(id) { return [...this.inside()].find((node) => node.getAttribute('id') === id) ?? null; }
  /** Close what is open for a moment only, except for the ones around `keep`. */
  closePopovers(keep = null) { for (const pop of [...this.popovers]) if (pop.getAttribute('popover') !== 'manual' && !(keep && pop.contains(keep))) pop.hidePopover(); }
}

/** The things a page finds around its document. */
export class Window extends Target {
  constructor(address) {
    super();
    const url = () => new URL(this.entries[this.at].url);
    this.entries = [{ url: new URL(address).href, state: null }];
    this.at = 0;
    const store = new Map();
    this.location = Object.defineProperties({}, Object.fromEntries(['href', 'pathname', 'search', 'hash', 'origin', 'host'].map((name) => [name, { get: () => url()[name] }])));
    const put = (state, to) => ({ url: new URL(to ?? '', this.location.href).href, state: structuredClone(state) });
    const move = (by) => {
      if (!this.entries[this.at + by]) return;
      this.at += by;
      setImmediate(() => this.dispatchEvent(new Happening('popstate', { state: this.history.state })));
    };
    const self = this;
    this.history = {
      scrollRestoration: 'auto',
      get state() { return self.entries[self.at].state; },
      get length() { return self.entries.length; },
      pushState: (state, _, to) => { this.entries.splice(this.at + 1, Infinity, put(state, to)); this.at += 1; },
      replaceState: (state, _, to) => { this.entries[this.at] = put(state, to); },
      back: () => move(-1), forward: () => move(1),
    };
    this.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, text) => store.set(key, String(text)), removeItem: (key) => store.delete(key), clear: () => store.clear() };
    this.document = new Document(this);
    this.document.location = this.location;
  }
}

// ---------- Selectors ----------

const known = new Map();
/** 'a.b > c, d' → [[{ how: null, tests }, { how: '>', tests }], …] */
function read(selector) {
  if (!known.has(selector)) known.set(selector, split(selector, /^,/).map((one) => chain(one.trim())));
  return known.get(selector);
}

/** Cut a text where `at` fits, but not inside brackets or quotes. */
function split(text, at) {
  const out = [''];
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') { out[out.length - 1] += c + text[++i]; continue; }
    if (c === '"') quoted = !quoted;
    if (!quoted) depth += { '(': 1, '[': 1, ')': -1, ']': -1 }[c] ?? 0;
    if (!quoted && depth === 0 && at.test(text.slice(i))) out.push('');
    else out[out.length - 1] += c;
  }
  return out;
}

/** Where the bracket a text starts with is closed. */
function closing(text) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === '(') depth += 1;
    else if (!quoted && text[i] === ')') depth -= 1;
    if (depth === 0) return i;
  }
  throw new Error(`A bracket in "${text}" is never closed`);
}

function chain(text) {
  const parts = split(text.replace(/\s*>\s*/g, ' >'), /^\s/).filter(Boolean);
  return parts.map((part) => (part.startsWith('>') ? { how: '>', tests: compound(part.slice(1)) } : { how: null, tests: compound(part) }));
}

const PSEUDO = {
  not: (list) => (node) => !list.some((one) => fits(node, one)),
  is: (list) => (node) => list.some((one) => fits(node, one)),
  disabled: () => (node) => node.hasAttribute('disabled'),
  checked: () => (node) => Boolean(node.checked),
  'focus-visible': () => (node) => node.ownerDocument.activeElement === node,
  'popover-open': () => (node) => node.ownerDocument.popovers.has(node),
};

function compound(text) {
  const tests = [];
  let rest = text;
  const take = (pattern) => { const m = pattern.exec(rest); if (m) rest = rest.slice(m[0].length); return m; };
  while (rest) {
    let m;
    if ((m = take(/^\*/))) continue;
    if ((m = take(/^[a-z][\w-]*/i))) { const [name] = m; tests.push((node) => node.localName === name); continue; }
    if ((m = take(/^#([\w-]+)/))) { const [, id] = m; tests.push((node) => node.getAttribute('id') === id); continue; }
    if ((m = take(/^\.([\w-]+)/))) { const [, name] = m; tests.push((node) => (node.getAttribute('class') ?? '').split(/\s+/).includes(name)); continue; }
    if ((m = take(/^\[([\w-]+)(?:([\^$*]?)="((?:[^"\\]|\\.)*)")?\]/))) {
      const [, name, how, raw] = m;
      const wanted = raw?.replace(/\\(.)/g, '$1');
      tests.push((node) => {
        const value = node.getAttribute(name);
        if (value === null || wanted === undefined) return value !== null;
        return how === '^' ? value.startsWith(wanted) : how === '$' ? value.endsWith(wanted) : how === '*' ? value.includes(wanted) : value === wanted;
      });
      continue;
    }
    if ((m = take(/^:([\w-]+)/)) && PSEUDO[m[1]]) {
      let list = null;
      if (rest.startsWith('(')) {
        const end = closing(rest);
        list = read(rest.slice(1, end));
        rest = rest.slice(end + 1);
      }
      tests.push(PSEUDO[m[1]](list));
      continue;
    }
    throw new Error(`The selector "${text}" cannot be read from "${rest || m?.[0]}" on`);
  }
  return tests;
}

function fits(node, steps, at = steps.length - 1) {
  if (!steps[at].tests.every((test) => test(node))) return false;
  if (at === 0) return true;
  for (let up = node.parentElement; up; up = up.parentElement) {
    if (fits(up, steps, at - 1)) return true;
    if (steps[at].how === '>') return false;
  }
  return false;
}
