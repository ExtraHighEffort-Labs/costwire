// The page as someone uses it, without a browser: its real modules, drawn into a stand-in for the
// document (see dom.mjs) and asking a real server. Things are found the way a person or a screen
// reader finds them, by what they are called.

import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { Happening, Window } from './dom.mjs';
import { serveApp } from './server.mjs';

const PAGE = pathToFileURL(`${path.resolve('public')}${path.sep}`).href;
const SHARED = pathToFileURL(`${path.resolve('src')}${path.sep}`).href;

// Addresses mean files here, as they do on the server. "?page=2" goes on to everything a page
// imports, so every page that is opened starts with modules of its own, as after loading it.
registerHooks({
  resolve(specifier, context, next) {
    const page = /\?page=\d+$/.exec(context.parentURL ?? '')?.[0] ?? '';
    if (specifier.startsWith('/engine/')) return { url: new URL(specifier.slice(1), SHARED).href, format: 'module', shortCircuit: true };
    if (specifier.startsWith('/')) return { url: `${new URL(specifier.slice(1), PAGE).href}${page}`, format: 'module', shortCircuit: true };
    const found = next(specifier, context);
    return page && found.url.startsWith(PAGE) && !found.url.includes('?') ? { ...found, url: `${found.url}${page}` } : found;
  },
});

/** One of the page's modules by itself: `use('lib/format.js')`. */
export const use = (name) => import(`/app/${name}`);

const BOOT = readFileSync('public/boot.js', 'utf8');
const SOON = 1000; // a page that waits this long or less is waited for
let opened = 0;

export const squeeze = (text) => text.replace(/\s+/g, ' ').trim();

/** What a screen reader calls something. */
export function nameOf(node) {
  const doc = node.ownerDocument;
  const by = node.getAttribute('aria-labelledby');
  if (by) return squeeze(by.split(/\s+/).map((id) => { const other = doc.getElementById(id); return other ? read(other) : ''; }).join(' '));
  if (node.hasAttribute('aria-label')) return squeeze(node.getAttribute('aria-label'));
  if (/^(input|select|textarea)$/.test(node.localName)) {
    const label = (node.getAttribute('id') && doc.querySelector(`label[for="${node.getAttribute('id')}"]`)) || node.closest('label');
    return label ? squeeze(read(label, node)) : squeeze(node.getAttribute('title') ?? '');
  }
  if (node.localName === 'fieldset') return squeeze(node.children[0]?.localName === 'legend' ? read(node.children[0]) : '');
  if (node.localName === 'dialog' || node.localName === 'nav' || node.localName === 'table' || node.hasAttribute('role')) return '';
  return squeeze(read(node)) || squeeze(node.getAttribute('title') ?? '');
}

/** The text of an element as it is read out: with the names of pictures, without what is only decoration. */
export function read(node, except = null) {
  if (node.nodeType === 3) return node.data;
  if (node === except || node.getAttribute('aria-hidden') === 'true' || !shown(node)) return '';
  if (node.getAttribute('role') === 'img') return ` ${node.getAttribute('aria-label') ?? ''} `;
  const inside = node.childNodes.map((child) => read(child, except)).join('');
  return /^(span|strong|em|small|code|kbd|a|b|i|s|mark|time|abbr|svg|g|text|sup|sub)$/.test(node.localName) ? inside : ` ${inside} `;
}

/** Whether something is there to be seen or heard: not in a closed menu, window or fold. */
export function shown(node) {
  for (let e = node; e?.nodeType === 1; e = e.parentNode) {
    if (e.hasAttribute('hidden') || (e.hasAttribute('popover') && !e.ownerDocument.popovers.has(e)) || (e.localName === 'dialog' && !e.open)) return false;
    if (e.parentNode?.localName === 'details' && !e.parentNode.open && e.localName !== 'summary') return false;
  }
  return true;
}

const KINDS = { button: 'button, summary, input[type="submit"]', link: 'a[href]', field: 'input:not([type="hidden"]), select, textarea', group: 'fieldset', heading: 'h1, h2, h3, h4', window: 'dialog[open]', row: 'tr' };

/**
 * Open the dashboard at an address.
 *
 * @param {import('node:test').TestContext} t  closes the page, and the server, when the test is over
 * @param {{ app?: object|null, demo?: object|null, path?: string, stored?: Record<string, string>, before?: (server: object) => void }} what
 *   before: something to do to the server before the page asks it anything
 */
export async function openPage(t, { app = null, demo = null, path: at = '/', stored = {}, before: prepare = null, ...options } = {}) {
  const server = await serveApp(app, { demo, ...options });
  prepare?.(server);
  const window = new Window(`${server.url}${at}`);
  const { document } = window;
  const wrong = []; // what the page complained about itself
  const asked = [];
  const waiting = new Set();
  const printed = [];
  const copied = [];
  const cookies = new Map();
  for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value);

  const meta = document.createElement('meta');
  meta.setAttribute('name', 'color-scheme');
  const root = document.createElement('div');
  root.setAttribute('id', 'app');
  document.head.append(meta);
  document.body.append(root);

  // ---------- What a browser puts around a page ----------

  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, error: console.error };
  const soon = (run) => {
    const mark = { cancel: null };
    waiting.add(mark);
    const timer = setImmediate(() => { waiting.delete(mark); run(); });
    mark.cancel = () => { waiting.delete(mark); clearImmediate(timer); };
    return mark;
  };
  const around = {
    document, location: window.location, history: window.history, localStorage: window.localStorage,
    navigator: { platform: 'Win32', clipboard: { writeText: async (text) => { copied.push(text); } } },
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
    innerWidth: 1280, innerHeight: 900, scrollY: 0, scrollTo: () => {}, getSelection: () => '', print: () => printed.push(window.location.href),
    CSS: { escape: (text) => String(text).replace(/[^\w-]/g, '\\$&'), supports: () => true },
    requestAnimationFrame: (run) => soon(() => run(performance.now())),
    cancelAnimationFrame: (mark) => mark?.cancel?.(),
    // Short waits are only there for people: here they are over at once. Long ones never come.
    setTimeout: (run, ms = 0, ...more) => {
      if (ms <= SOON) return soon(() => run(...more));
      const timer = real.setTimeout(run, ms, ...more);
      timer.unref?.();
      return timer;
    },
    clearTimeout: (timer) => (timer?.cancel ? timer.cancel() : real.clearTimeout(timer)),
    fetch: async (address, options) => {
      const mark = {};
      waiting.add(mark);
      asked.push(`${options?.method ?? 'GET'} ${address}`);
      try {
        const kept = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
        const { status, text, headers } = await server.send(options?.method ?? 'GET', address, { headers: { 'sec-fetch-site': 'same-origin', ...(kept && { cookie: kept }), ...options?.headers }, body: options?.body });
        for (const line of headers['set-cookie'] ?? []) { const [name, ...value] = line.split(';')[0].split('='); cookies.set(name, value.join('=')); }
        return { ok: status < 400, status, json: async () => JSON.parse(text) };
      } finally {
        waiting.delete(mark);
      }
    },
  };
  const before = Object.fromEntries(Object.keys(around).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(around)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  console.error = (...args) => wrong.push(args.map((a) => a?.stack ?? String(a)).join(' '));

  /** Wait until nothing is on its way any more. */
  async function settle() {
    const start = Date.now();
    for (let quiet = 0; quiet < 3; quiet += 1) {
      await new Promise((resolve) => { setImmediate(resolve); });
      if (waiting.size) quiet = -1;
      if (Date.now() - start > 10_000) throw new Error(`The page is still busy after 10 seconds: ${asked.slice(-3).join(', ')}`);
    }
  }

  opened += 1;
  const id = opened;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await settle();
    const { render } = await import(`/vendor/preact.js?page=${id}`);
    render(null, root);
    await settle();
    for (const [name, was] of Object.entries(before)) if (was) Object.defineProperty(globalThis, name, was); else delete globalThis[name];
    console.error = real.error;
    await server.close();
  }
  t.after(close);

  vm.runInThisContext(BOOT);
  await import(`/app/main.js?page=${id}`);
  await settle();

  // ---------- Finding and using things ----------

  const top = () => document.windows.at(-1) ?? null;
  const all = (kind, within = null) => {
    // Under a window nothing can be reached. Short messages and hints are above it.
    const places = within ? [within] : top() ? [top(), ...[...document.popovers].filter((p) => !top().contains(p))] : [document.body];
    return places.flatMap((place) => [...(place.matches(KINDS[kind] ?? kind) ? [place] : []), ...place.querySelectorAll(KINDS[kind] ?? kind)]).filter(shown);
  };
  const called = (node, name) => (name instanceof RegExp ? name.test(nameOf(node)) : nameOf(node) === name);
  function get(kind, name, within = null) {
    const found = all(kind, within).filter((node) => (kind === 'row' ? (name instanceof RegExp ? name.test(squeeze(read(node))) : squeeze(read(node)).includes(name)) : called(node, name)));
    if (found.length === 1) return found[0];
    throw new Error(`${found.length} of kind ${kind} are called ${name}. There are: ${all(kind, within).map((node) => JSON.stringify(nameOf(node))).join(', ')}`);
  }

  const page = {
    server, window, document, settle, close, asked, printed, copied, wrong, get, all,
    get address() { return `${window.location.pathname}${window.location.search}`; },
    get main() { return document.getElementById('main'); },
    /** The page as it is read out, or one part of it. */
    text: (node = page.main ?? root) => squeeze(read(node)),
    get title() { return page.text(page.main.querySelector('h1')); },
    /** The window on top, if one is open. */
    get dialog() { return top(); },
    /** What the server says at an address of the API. */
    api: async (address) => (await server.send('GET', `/api/v1${address}`)).json,
    /** The short message at the bottom. */
    get said() { return squeeze(document.querySelector('.hear[role="status"]')?.textContent ?? ''); },
    has: (kind, name, within = null) => all(kind, within).some((node) => called(node, name)),

    /** Go to an address, as with the buttons of the browser. */
    async open(address) {
      window.history.pushState({}, '', address);
      window.dispatchEvent(new Happening('popstate', { state: {} }));
      await settle();
      return page;
    },
    async back() { window.history.back(); await settle(); },
    /** Come back to the window: the page asks where things stand. */
    async look() { document.dispatchEvent({ type: 'visibilitychange', bubbles: true }); await settle(); },
    async click(kind, name, within) {
      const node = typeof kind === 'string' ? get(kind, name, within) : kind;
      document.closePopovers(node);
      node.focus();
      node.click();
      await settle();
      return node;
    },
    /** Write into a field, or choose from a list by what the choice is called. */
    async fill(name, value, within) {
      const node = typeof name === 'object' && name.nodeType ? name : get('field', name, within);
      if (node.hasAttribute('disabled')) throw new Error(`"${nameOf(node)}" cannot be changed`);
      node.focus();
      if (node.localName === 'select') {
        const option = node.options.find((o) => squeeze(o.textContent) === value) ?? node.options.find((o) => o.value === value);
        if (!option) throw new Error(`"${nameOf(node)}" has no choice "${value}". There are: ${node.options.map((o) => squeeze(o.textContent)).join(', ')}`);
        node.value = option.value;
      } else node.value = value;
      node.dispatchEvent(new Happening('input'));
      node.dispatchEvent(new Happening('change'));
      await settle();
      return node;
    },
    /** One of several answers next to each other. */
    async choose(question, answer, within) {
      const node = get('field', answer, get('group', question, within));
      node.closest('label').click();
      await settle();
      return node;
    },
    /** A key, for whatever has the focus. */
    async press(key, more = {}) {
      const node = document.activeElement;
      if (node.dispatchEvent(new Happening('keydown', { key, ...more })) && key === 'Escape') {
        const pop = [...document.popovers].findLast((p) => p.getAttribute('popover') !== 'manual');
        if (pop) pop.hidePopover();
        else if (top()?.dispatchEvent(new Happening('cancel'))) top().close();
      }
      await settle();
    },
    /** Choose a file, as from the window of the computer. */
    async pick(name, file) {
      const node = get('field', name);
      node.files = [file];
      node.dispatchEvent(new Happening('change'));
      await settle();
    },
  };
  return page;
}
