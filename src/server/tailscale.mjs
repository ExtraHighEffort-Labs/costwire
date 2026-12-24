// This computer's own Tailscale name, so `tailscale serve` can share the dashboard with your
// other devices. Only the tailscale program of this computer is asked, and only once somebody
// asks for a *.ts.net name.

import path from 'node:path';
import { runTool } from '../secrets/index.mjs';

const TRUST_MS = 5 * 60_000;
const RETRY_MS = 10_000;

/**
 * Where the program is. On Windows only where its installer puts it: a name without a folder is
 * looked for in the current folder first, and a folder under C:\ can belong to anyone.
 */
export function placesOf(platform, env) {
  if (platform === 'win32') return [path.win32.join(env.ProgramW6432 ?? env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')];
  if (platform === 'darwin') return ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'];
  return ['tailscale'];
}

/** The name Tailscale gives this computer, or null. */
export async function ownName({ platform = process.platform, env = process.env, run = runTool } = {}) {
  for (const program of placesOf(platform, env)) {
    try {
      const { code, stdout } = await run(program, ['status', '--json']);
      const name = code === 0 && JSON.parse(stdout).Self.DNSName.replace(/\.$/, '').toLowerCase();
      if (name) return name;
    } catch {
      // It is not there, or it is not signed in.
    }
  }
  return null;
}

/** A function that says whether a name is this computer's. */
export function tailnet({ find = ownName, clock = Date.now } = {}) {
  let name = null;
  let asked = -Infinity;
  let asking = null;
  return async (wanted) => {
    if (!wanted.endsWith('.ts.net')) return false;
    // Tailscale can be slow or still starting, so an unknown name is worth asking again, but not
    // for every request.
    const age = clock() - asked;
    if (age > (wanted === name ? TRUST_MS : RETRY_MS)) {
      asked = clock();
      asking = find().then((found) => { name = found ?? name; }).finally(() => { asking = null; });
    }
    await asking;
    return wanted === name;
  };
}
