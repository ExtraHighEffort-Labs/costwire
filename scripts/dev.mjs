// The demo, for working on the page: npm run dev [-- --port 4323 --now 2026-12-18T15:30:00Z]
//
// CostWire reads the files of the page once, when it starts. Here they are read each time the
// browser asks, so a change in public/ is there when you load the page again. After a change in
// src/, stop this and start it again.

import { parseArgs } from 'node:util';
import { demoBox } from '../src/demo/demo.mjs';
import { closeOnSignal, serve } from '../src/server/main.mjs';

const { values } = parseArgs({ options: { port: { type: 'string' }, now: { type: 'string' } } });
closeOnSignal(await serve({ demo: true, demoBox, moment: values.now, port: values.port, live: true }));
