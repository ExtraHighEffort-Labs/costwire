// Reading providers by itself, every so many minutes. With an interval of 0 this never happens,
// and nothing else starts a sync on its own either: not the page, not a start. The copy of the
// week is made from here too, and keys that could not be deleted are tried again.
//
// The time of the last run is kept in the data, so a restart does not read everything again and
// two servers on the same data do not read it twice.

import { openAlerts } from '../app/alerts.mjs';
import { weeklyBackup } from '../app/backups.mjs';
import { dropKeys } from '../app/keys.mjs';
import { readSettings } from '../app/settings.mjs';
import { runSync } from '../sync/run.mjs';

const TICK_MS = 30_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Take the turn of this interval. False when it is too early, or another process took it. */
function takeTurn(app, minutes) {
  const now = app.now().getTime();
  const due = () => {
    const last = Date.parse(app.store.meta('auto_sync_at') ?? '') || 0;
    return now - last >= minutes * MINUTE || last > now; // or the clock was set back
  };
  return due() && app.store.write(() => {
    if (!due()) return false;
    app.store.setMeta('auto_sync_at', new Date(now).toISOString());
    return true;
  });
}

/**
 * One look at the clock: read what is due, and let alerts that depend on time come and go.
 * A computer that just woke up may not be online yet, so when nothing could be reached at all
 * the next try comes after 2, 4, 8, … minutes instead of a whole interval.
 */
export async function tick(app, memory = { offline: 0 }) {
  const { minutes } = readSettings(app).sync;
  if (minutes > 0 && !app.readOnly && !app.demo && !app.running) {
    const wait = memory.offline ? Math.min(minutes, 2 ** memory.offline) : minutes;
    if (takeTurn(app, wait)) {
      const { results } = await runSync(app, { trigger: 'auto' });
      const unreachable = results.length > 0 && results.every((r) => r.outcome === 'error' && ['network', 'timeout'].includes(r.kind));
      memory.offline = unreachable ? memory.offline + 1 : 0;
      return results;
    }
  }
  openAlerts(app);
  return null;
}

/** Is it time for the copy of the week? Asked once an hour, or a day later when it could not be written. */
export async function copy(app, memory = {}) {
  const now = app.now().getTime();
  if (now < (memory.copyAt ?? 0)) return null;
  memory.copyAt = now + 24 * HOUR;
  const file = await weeklyBackup(app);
  memory.copyAt = now + HOUR;
  return file;
}

/** Delete the keys that nobody needs any more and that would not go at first. Asked once an hour. */
export async function tidy(app, memory = {}) {
  const now = app.now().getTime();
  if (now < (memory.tidyAt ?? 0)) return;
  memory.tidyAt = now + HOUR;
  await dropKeys(app);
}

/** Look at the clock every half minute. The first look waits, so the dashboard opens at once. */
export function schedule(app, { first = TICK_MS, every = TICK_MS, log = () => {}, companion = null } = {}) {
  const memory = { offline: 0 };
  let stopped = false;
  let timer = setTimeout(look, first);
  timer.unref();
  async function look() {
    for (const step of [tick, copy, tidy, () => companion?.update()]) {
      try {
        if (!stopped) await step(app, memory);
      } catch (err) {
        if (!stopped) log(err);
      }
    }
    if (stopped) return;
    timer = setTimeout(look, every);
    timer.unref();
  }
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
