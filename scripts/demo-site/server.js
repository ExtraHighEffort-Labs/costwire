// The demo's server, in a worker of the browser: CostWire itself, asked the way the real one is.
// It has no network and no files. What someone changes in it is gone when the page is closed.
import './globals.js';
/* every file of the program */
import { NOW } from './package.js';
import { demoBox } from './program/demo/demo.mjs';
import { createHandler } from './program/server/server.mjs';

// Everything is loaded. From here on nothing in here could reach anyone, even if it tried.
for (const way of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts']) globalThis[way] = undefined;

const demo = demoBox({ now: NOW, log: (err) => console.error(err) });
const handle = createHandler({
  app: null, demo, files: { send: () => false }, log: (err) => console.error(err),
  // Only the page that started this worker can talk to it.
  guard: { needsToken: false, refusal: async () => null, closed: () => null, signIn: () => ({ cookie: '' }), signOut: () => '' },
});

/** One request, answered by the code that answers the real ones. */
const answer = ({ method, url, body }) => new Promise((resolve) => {
  const res = {
    headersSent: false,
    writeHead(status, headers) {
      Object.assign(res, { headersSent: true, status, headers });
      return res;
    },
    end(bytes) { resolve({ status: res.status, type: res.headers['content-type'], name: res.headers['content-disposition'], body: bytes }); },
    destroy() { resolve({ status: 500, type: 'text/plain', body: '' }); },
    once() {},
  };
  const req = { method, url, headers: { 'content-type': 'application/json' }, async * iterator() { if (body) yield Buffer.from(body); } };
  handle(req, res);
});

demo.app; // made now, not when the first question comes
addEventListener('message', async ({ data: { id, ...asked } }) => postMessage({ id, ...await answer(asked) }));
postMessage({ ready: true });
