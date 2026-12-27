// Optional desktop adapters. OS processes receive a minimal environment and a fixed program.
// Only CostWire-generated labels, figures the user chose to display and the local URL go across.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { dayOf, monthStart } from '../engine/days.mjs';
import { formatAmount } from '../engine/units.mjs';
import { acknowledge, notices, preferences } from '../app/desktop.mjs';
import { financials } from '../app/financials.mjs';
import { generateDue } from '../app/brief.mjs';

export const windows = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$icon = [Windows.Forms.NotifyIcon]::new()
$icon.Icon = [Drawing.SystemIcons]::Information
$menu = [Windows.Forms.ContextMenuStrip]::new()
$open = $menu.Items.Add('Open CostWire')
$float = $menu.Items.Add('Show or hide overview')
$icon.ContextMenuStrip = $menu
$panel = [Windows.Forms.Form]::new()
$panel.Text = 'CostWire'
$panel.Width = 330
$panel.Height = 116
$panel.TopMost = $true
$panel.ShowInTaskbar = $false
$label = [Windows.Forms.Label]::new()
$label.Dock = 'Fill'
$label.TextAlign = 'MiddleCenter'
$label.Font = [Drawing.Font]::new('Segoe UI',11)
$panel.Controls.Add($label)
$panel.add_FormClosing({ param($sender,$event) $event.Cancel = $true; $panel.Hide() })
$float.add_Click({ if ($panel.Visible) { $panel.Hide() } else { $panel.Show() } })
$launch = { [Diagnostics.Process]::Start($target) | Out-Null }
$open.add_Click($launch)
$icon.add_DoubleClick($launch)
$inputStream = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$lastFloat = $false
try {
  while ($true) {
    $read = $inputStream.ReadLineAsync()
    while (!$read.IsCompleted) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 60 }
    if (!$read.Result) { break }
    $data = ConvertFrom-Json $read.Result
    $target = $data.url
    $icon.Text = $data.summary.Substring(0,[Math]::Min(63,$data.summary.Length))
    $label.Text = $data.summary
    if ($lastFloat -ne $data.floating) { $panel.Visible = $data.floating; $lastFloat = $data.floating }
    $icon.Visible = $data.tray -or !!$data.message
    if ($data.message) { $icon.ShowBalloonTip(8000,'CostWire',$data.message,[Windows.Forms.ToolTipIcon]::Info) }
    [Console]::Out.WriteLine('ready')
  }
} finally { $icon.Dispose(); $panel.Dispose(); $menu.Dispose() }
`;

export const mac = `
ObjC.import('AppKit');
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
const item = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSVariableStatusItemLength);
const panel = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(60, 80, 320, 80), 3, 2, false);
panel.floatingPanel = true;
panel.hidesOnDeactivate = false;
panel.releasedWhenClosed = false;
panel.title = 'CostWire';
const label = $.NSTextField.labelWithString('');
label.frame = $.NSMakeRect(18, 10, 290, 55);
panel.contentView.addSubview(label);
let target = '', was = false;
ObjC.registerSubclass({ name:'CostWireOpen', methods:{ 'launch:': { types:['void',['id']], implementation:function() {
  $.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(target));
} } } });
const action = $.CostWireOpen.alloc.init;
item.button.target = action;
item.button.action = 'launch:';
const input = $.NSFileHandle.fileHandleWithStandardInput;
const center = $.NSNotificationCenter.defaultCenter;
let pending = '';
const observer = center.addObserverForNameObjectQueueUsingBlock($.NSFileHandleDataAvailableNotification, input, $.NSOperationQueue.mainQueue, function() {
  const bytes = input.availableData;
  if (!bytes.length) { app.terminate(null); return; }
  pending += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding));
  const lines = pending.split('\\n');
  pending = lines.pop();
  lines.forEach(function(line) {
    const d = JSON.parse(line);
    target = d.url;
    item.visible = d.tray;
    item.button.title = 'CW';
    item.button.toolTip = d.summary;
    label.stringValue = d.summary;
    if (d.floating !== was) { if (d.floating) panel.orderFrontRegardless; else panel.orderOut(null); was = d.floating; }
    if (d.message) { const host = Application.currentApplication(); host.includeStandardAdditions = true; host.displayNotification(d.message, { withTitle:'CostWire' }); }
    $.NSFileHandle.fileHandleWithStandardOutput.writeData($('ready\\n').dataUsingEncoding($.NSUTF8StringEncoding));
  });
  input.waitForDataInBackgroundAndNotify;
});
input.waitForDataInBackgroundAndNotify;
app.run;
`;

const allowed = ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
function nativeProcess(exe, args, log) {
  const env = Object.fromEntries(allowed.filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  const child = spawn(exe, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const failed = () => log(new Error('The desktop helper could not start. Check desktop notification support.'));
  child.on('error', failed);
  child.stdin.on('error', failed);
  child.on('exit', (code) => { if (code) failed(); });
  return child;
}

export function desktop(app, url, log, start = nativeProcess, platform = process.platform) {
  let child, awaiting, closed = false, lastDay = '', lastKey = '';
  const stop = () => { child?.stdin.end(); child = null; awaiting = null; };
  const received = (list) => {
    if (!closed && list?.length) {
      try { acknowledge(app, list); } catch (e) { log(e); }
    }
    awaiting = null;
  };
  function update() {
    if (closed || app.demo || app.readOnly) return;
    const p = preferences(app);
    const day = dayOf(app.now());
    if (p.reports && lastDay !== day) { generateDue(app); lastDay = day; }
    if (!p.tray && !p.floating && !p.categories.length) { stop(); return; }
    const key = `${app.store.revision}/${Math.floor(app.now().getTime() / 60000)}`;
    if (key === lastKey || awaiting) return;
    lastKey = key;
    const list = notices(app);
    const message = [...new Set(list.map((r) => r.text))].join(' · ');
    if (!p.tray && !p.floating && !message) { stop(); return; }
    const current = financials(app, { from: monthStart(day), to: day }).find((u) => u.unit === p.currency);
    const format = (n) => n == null ? 'Unknown' : formatAmount(n, p.currency);
    const summary = !p.tray && !p.floating ? 'CostWire' : `Month · ${format(current?.cost)} spent\nLeft · ${format(current?.profit)}`;
    if (platform === 'linux') {
      if (p.tray) {
        if (!child) {
          const icon = child = start('/usr/bin/zenity', ['--notification', '--listen', '--text=CostWire'], log);
          icon.once('close', () => { if (child === icon) child = null; });
        }
        child.stdin.write(`tooltip:CostWire · ${summary.replace('\n', ' · ')}\n`);
      } else stop();
      if (message) {
        awaiting = list;
        const n = start('/usr/bin/notify-send', ['CostWire', message], log);
        n.stdin.end();
        n.once('close', (code) => received(code === 0 ? list : []));
      }
      return;
    }
    if (!['win32', 'darwin'].includes(platform)) return;
    if (!child) {
      const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const proc = child = platform === 'win32' ? start(system, ['-NoProfile', '-NonInteractive', '-STA', '-Command', windows], log)
        : start('/usr/bin/osascript', ['-l', 'JavaScript', '-e', mac], log);
      proc.once('close', () => { if (child === proc) { child = null; awaiting = null; } });
      proc.stdout.on('data', (data) => { if (child === proc && String(data).includes('ready')) received(awaiting); });
    }
    awaiting = list;
    child.stdin.write(JSON.stringify({ url, summary, message, tray: p.tray, floating: p.floating }) + '\n');
  }
  return { update, close() { closed = true; stop(); } };
}
