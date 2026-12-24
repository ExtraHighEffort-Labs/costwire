// Starting CostWire when someone signs in. Every system has its own place for that. All of them
// belong to the user, so none needs administrator rights, and switching it off removes one file.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UserError } from '../app/errors.mjs';
import { runTool } from '../secrets/index.mjs';

const LABEL = 'io.github.extrahigheffort-labs.costwire';

// Makes a shortcut, or only says what is in one. This is the object the desktop itself uses. The
// one that scripts mostly take, WScript.Shell, puts other letters in the place of those the old
// code page of the computer does not have, and the folder would be another one.
const SHORTCUT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Open-Link { (New-Object -ComObject Shell.Application).NameSpace([IO.Path]::GetDirectoryName($s.file)).ParseName([IO.Path]::GetFileName($s.file)).GetLink }
try {
  $s = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))
  if ($s.command) {
    [IO.File]::WriteAllBytes($s.file, @())
    $link = Open-Link
    $link.Path = $s.command
    $link.Arguments = $s.args
    $link.WorkingDirectory = $s.folder
    $link.ShowCommand = 7
    $link.Description = 'Starts CostWire when you sign in'
    $link.Save($s.file)
  }
  $link = Open-Link
  $said = @{ command = $link.Path; args = $link.Arguments; folder = $link.WorkingDirectory }
} catch { $said = @{ error = $_.Exception.Message } }
[Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $said -Compress))))`;

// How Windows programs take a command line apart: quotes around what has spaces, \" for a quote.
const windowsQuote = (text) => (/[\s"]/.test(text) ? `"${text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"` : text);
// systemd reads % and $ as its own signs.
const systemdQuote = (text) => `"${text.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%').replaceAll('$', '$$$$')}"`;
const systemdWords = (line) => [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map(([, quoted, bare]) => (quoted ?? bare).replaceAll('%%', '%').replaceAll('$$', '$').replace(/\\(.)/g, '$1'));
const xml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const fromXml = (text) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** A shortcut in the Startup folder. Its window starts minimized and closes as soon as CostWire runs in the background. */
function windows({ env, home, run }) {
  const file = path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'CostWire.lnk');
  const exe = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const shortcut = async (wanted = {}) => {
    const out = await done(run, exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SHORTCUT, 'utf16le').toString('base64')], `${Buffer.from(JSON.stringify({ file, ...wanted })).toString('base64')}\n`);
    return JSON.parse(Buffer.from(out.trim(), 'base64').toString('utf8'));
  };
  return {
    file,
    async on({ command, args }) {
      const odd = [command, ...args, home].find((text) => /%[^%]+%/.test(text));
      if (odd) throw new UserError(`Windows puts something else in the place of %…% when it starts a shortcut, so CostWire cannot start by itself with ${odd}. Rename that folder, or choose another one with --data.`);
      const wanted = { command, args: [...args, '--background'].map(windowsQuote).join(' '), folder: home };
      const made = await shortcut(wanted);
      if (made.error) throw new UserError(`Windows did not make the shortcut: ${made.error}`);
      if (made.args !== wanted.args || made.folder !== wanted.folder || !existsSync(made.command)) throw new UserError('Windows changed a folder name in the shortcut, so CostWire would not start with your data. Rename the folder, or choose another one with --data.');
    },
    off: async () => rmSync(file, { force: true }),
    async starts() {
      const { command, args = '' } = await shortcut();
      const [, quoted, bare] = /^"([^"]*)"|^(\S+)/.exec(args) ?? [];
      return [command, quoted ?? bare];
    },
  };
}

/** A launch agent. macOS keeps it running and starts it again when it stops with an error. */
function mac({ home, run, uid }) {
  const file = path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
  const line = (text) => `    <string>${xml(text)}</string>`;
  return {
    file,
    async on({ command, args, log }) {
      await maybe(run, 'launchctl', ['bootout', `gui/${uid}/${LABEL}`]); // an earlier one, if there is one
      writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${[command, ...args, '--no-open', '--log', log].map(line).join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`);
      await done(run, 'launchctl', ['bootstrap', `gui/${uid}`, file]);
    },
    async off() {
      await maybe(run, 'launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
      rmSync(file, { force: true });
    },
    async starts() {
      const [, list = ''] = /<array>([\s\S]*?)<\/array>/.exec(readFileSync(file, 'utf8')) ?? [];
      return [...list.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(([, text]) => fromXml(text));
    },
  };
}

/** A systemd service of the user. Its messages are in the journal: journalctl --user -u costwire */
function linux({ env, home, run }) {
  const file = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user', 'costwire.service');
  return {
    file,
    async on({ command, args }) {
      writeFileSync(file, `[Unit]
Description=CostWire

[Service]
ExecStart=${[command, ...args, '--no-open'].map(systemdQuote).join(' ')}
Restart=on-failure

[Install]
WantedBy=default.target
`);
      await done(run, 'systemctl', ['--user', 'daemon-reload']);
      await done(run, 'systemctl', ['--user', 'enable', '--now', 'costwire.service']);
    },
    async off() {
      await maybe(run, 'systemctl', ['--user', 'disable', '--now', 'costwire.service']);
      rmSync(file, { force: true });
      await maybe(run, 'systemctl', ['--user', 'daemon-reload']);
    },
    starts: async () => systemdWords(/^ExecStart=(.*)$/m.exec(readFileSync(file, 'utf8'))?.[1] ?? ''),
  };
}

const maybe = (run, command, args) => run(command, args).catch(() => null);

async function done(run, command, args, input) {
  const { code, stdout, stderr } = await run(command, args, input).catch((err) => ({ code: null, stderr: err.code === 'ENOENT' ? 'this computer does not have it' : err.message }));
  if (code !== 0) throw new UserError(`${path.basename(command)} could not set it up${stderr?.trim() ? `: ${stderr.trim().split('\n')[0].slice(0, 200)}` : ''}.`);
  return stdout;
}

/**
 * @param {{ env?: object, platform?: string, home?: string, run?: typeof runTool, uid?: number }} [options]
 * @returns {{ file: string, isOn: () => boolean, stale: () => Promise<boolean>, on: (how: { command: string, args: string[], log: string }) => Promise<void>, off: () => Promise<boolean> }|null}
 *   null on a system CostWire has no way for
 */
export function openAutostart({ env = process.env, platform = process.platform, home = os.homedir(), run = runTool, uid = process.getuid?.() } = {}) {
  const make = { win32: windows, darwin: mac, linux }[platform];
  if (!make) return null;
  const system = make({ env, home, run, uid });
  return {
    file: system.file,
    isOn: () => existsSync(system.file),
    /** It points at a program or a script that is no longer there, for example after another version of Node was installed. */
    async stale() {
      if (!existsSync(system.file)) return false;
      const [program, script] = await system.starts().catch(() => []);
      return [program, script].some((file) => file && path.isAbsolute(file) && !existsSync(file));
    },
    async on(how) {
      // A line break would be the end of a line in the files the systems read.
      if ([how.command, ...how.args, how.log, home].some((text) => /\p{Cc}/u.test(text))) throw new UserError('CostWire cannot start by itself with a folder that has a line break or another invisible character in its name. Rename it, or choose another one with --data.');
      mkdirSync(path.dirname(system.file), { recursive: true });
      try {
        await system.on(how);
      } catch (err) {
        rmSync(system.file, { force: true });
        throw err;
      }
    },
    async off() {
      const was = existsSync(system.file);
      if (was) await system.off();
      return was;
    },
  };
}
