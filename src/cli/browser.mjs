// Opening the dashboard in a browser, as a tab or as a window of its own.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** Browsers that can show one page in a window without tabs and address bar, by system. */
function windowBrowsers({ env, platform }) {
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
    return ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe']
      .flatMap((name) => roots.map((root) => path.join(root, name)));
  }
  if (platform === 'darwin') {
    return ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`);
  }
  return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
}

/** The program and arguments that open a page, or null when this computer has no way to. */
export function openCommand(url, { window = false, env = process.env, platform = process.platform, exists = existsSync, inPath = (name) => spawnSync('which', [name]).status === 0 } = {}) {
  if (window) {
    const found = windowBrowsers({ env, platform }).find((file) => (platform === 'win32' || platform === 'darwin' ? exists(file) : inPath(file)));
    return found ? { command: found, args: [`--app=${url}`] } : null;
  }
  if (platform === 'win32') return { command: path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), args: ['url.dll,FileProtocolHandler', url] };
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return env.DISPLAY || env.WAYLAND_DISPLAY ? { command: 'xdg-open', args: [url] } : null;
}

/** Is there a person with a screen in front of this terminal? Over SSH the browser would open on the wrong side. */
export const hasScreen = (io, env) => io.interactive && !env.SSH_CONNECTION && !env.CI;

/** Open a page. False when it could not be tried. */
export function openPage(url, options = {}) {
  const found = openCommand(url, options);
  if (!found) return false;
  // Its own process: closing CostWire does not close the browser, and the other way around.
  const child = spawn(found.command, found.args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => {}); // the address is printed as well
  child.unref();
  return true;
}
