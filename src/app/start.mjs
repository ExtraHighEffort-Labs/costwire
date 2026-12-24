// Opening CostWire for real use. The server and the command line both start here: data from 0.1.0
// is brought along the first time, keys in the environment get their accounts, and what follows
// every sync is hooked up.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { clearLeftovers } from '../secrets/index.mjs';
import { newId } from '../store/db.mjs';
import { findLegacy, importLegacy } from '../store/legacy.mjs';
import { PROVIDERS } from '../providers/index.mjs';
import { adoptEnvironment, hasRoomForOld, isHeldBack } from './accounts.mjs';
import { refreshAlerts } from './alerts.mjs';
import { openApp } from './context.mjs';
import { refreshRates } from './fx.mjs';
import { ROOT } from './paths.mjs';
import { matchProjects } from './projects.mjs';

/**
 * @param {object} options  what openApp() takes, plus:
 * @param {string} [options.projectsFile]  projects.json of 0.1.0, which was kept next to the app
 * @param {boolean} [options.adopt]  false: give keys in the environment no account yet, because old
 *   data is about to be brought in, and those keys may be for the accounts in it
 */
export function startApp({ projectsFile = path.join(ROOT, 'projects.json'), log = () => {}, adopt = true, ...options }) {
  const app = openApp({ log, ...options });
  try {
    app.startup = { legacy: null, environment: [], held: [] };
    if (app.dataDir && !app.readOnly) clearLeftovers(app.dataDir);
    if (!app.demo) app.startup.legacy = bringAlong(app, projectsFile);
    app.afterSync = () => settle(app);
    if (isHeldBack(app) && !app.readOnly) app.startup.held = [...PROVIDERS.values()].flatMap((p) => app.secrets.inEnvironment(p).flatMap((key) => key.names));
    if (adopt) app.startup.environment = adoptEnvironment(app);
    return app;
  } catch (err) {
    app.store.close();
    throw err;
  }
}

/** What follows from new data. One of these failing does not undo a sync that worked. */
async function settle(app) {
  for (const step of [matchProjects, refreshRates, refreshAlerts]) {
    try {
      await step(app);
    } catch (err) {
      app.log(err);
    }
  }
}

/**
 * Import what 0.1.0 left in a folder, once, into a CostWire that knows nothing yet. When its files
 * cannot be read, CostWire starts anyway and says so: they are never changed, so the import can
 * be tried again. Null: there is nothing to bring, or it came with another CostWire that started
 * at the same moment.
 */
function bringAlong(app, projectsFile, folder = app.dataDir) {
  const { store } = app;
  if (!folder || store.readOnly) return null;
  if (!hasRoomForOld(store)) return null;
  const legacy = findLegacy(folder, projectsFile && existsSync(projectsFile) ? projectsFile : undefined);
  if (!legacy) return null;
  if (legacy.damaged) return { state: 'damaged', problems: legacy.problems };
  try {
    const report = importLegacy(app, legacy);
    if (report.already) return null;
    // Sources with a clear name get their project now, as they had one in 0.1.0.
    matchProjects(app);
    report.projects = store.get('SELECT COUNT(*) AS n FROM projects').n;
    store.write(() => store.run("UPDATE imports SET detail = ? WHERE kind = 'legacy'", JSON.stringify(report)));
    return { state: 'imported', report };
  } catch (err) {
    app.log(err);
    return { state: 'failed', problems: [err.message] };
  }
}

/**
 * The same for a folder somebody names, for example of a source checkout that 0.1.0 ran from. Its
 * keys are copied, into the encrypted store where there is one: this CostWire reads keys from
 * its own data folder only. Without such a store they are written as plain text only when that
 * was agreed to. Otherwise they stay where they are, and their accounts wait to be connected.
 *
 * @param {{ plain?: boolean }} [options]
 * @returns {Promise<{ state: string, report?: object, problems?: string[], keys?: { copied: number, left: number, store: string } }|null>}
 */
export async function bringFolder(app, folder, { plain = false } = {}) {
  // 0.1.0 kept projects.json next to the program, one level above its data folder.
  const projects = [path.join(folder, 'projects.json'), path.join(folder, '..', 'projects.json')].find((f) => existsSync(f));
  const done = bringAlong(app, projects, folder);
  if (done?.state !== 'imported' || path.resolve(folder) === path.resolve(app.dataDir)) return done;
  const { default: best } = await app.secrets.describe();
  const store = best ?? 'file';
  const old = findLegacy(folder).keys;
  const keys = app.store.all("SELECT id, account_id, ref FROM credentials WHERE store = 'file' AND ref LIKE 'legacy:%'");
  if (!best && !plain) {
    app.store.write(() => {
      for (const key of keys) {
        app.store.run('DELETE FROM credentials WHERE id = ?', key.id);
        app.store.update('accounts', key.account_id, { status: 'disconnected' });
      }
    });
    return { ...done, keys: { copied: 0, left: keys.length, store } };
  }
  for (const key of keys) {
    const ref = newId('key');
    await app.secrets.set(store, ref, old[key.ref.slice('legacy:'.length)]);
    app.store.write(() => app.store.update('credentials', key.id, { store, ref }));
  }
  return { ...done, keys: { copied: keys.length, left: 0, store } };
}
