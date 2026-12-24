// `node src/server.mjs` starts the dashboard, as it did in 0.1.0. The rest is in src/server/.

import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadEnv } from './app/paths.mjs';
import { demoBox } from './demo/demo.mjs';
import { closeOnSignal, PORT, portOf, serve, startProblem } from './server/main.mjs';

// Reached through a symlink, argv holds the link and import.meta.url the real path.
function isMain() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  }
}

// Importing this file must not start anything.
if (isMain()) {
  let port = PORT;
  try {
    const env = loadEnv();
    port = portOf(env);
    closeOnSignal(await serve({ env, demoBox }));
  } catch (err) {
    console.error((await startProblem(err, port)).text);
    process.exitCode = 1;
  }
}
