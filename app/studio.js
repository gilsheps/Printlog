// "Open in Bambu Studio" for a print: pick its file and hand it to the Bambu Studio installed on this computer.
// A UI action only (main process IPC), not offered to any connector. Nothing here talks to a printer.
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

// which file, in this order: the library's own project file → the .gcode.3mf downloaded from the printer
// (the real slice; Studio shows it as a preview) → the 3MF from MakerWorld (the original profile, not the
// user's slice) → a 3MF from a Bambu Cloud project (that route is not tested on real data yet)
const KINDS = ['project', 'slice', 'mw', 'cloud'];
function pick(cands, exists) {
  const list = (Array.isArray(cands) ? cands : []).slice(0, 30).filter((c) => c && KINDS.includes(c.kind) && /\.3mf$/i.test(String(c.rel || '')));
  list.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  for (const c of list) { const file = exists(c.rel); if (file) return { ...c, file }; }
  return null;
}

const MAC_BUNDLE = 'com.bambulab.bambu-studio';
const MAC_NAMES = ['BambuStudio', 'Bambu Studio'];
const WIN_EXE = 'bambu-studio.exe';

const run = (cmd, args) => new Promise((res) => cp.execFile(cmd, args, { timeout: 15000, windowsHide: true }, (err, stdout) => res({ ok: !err, out: String(stdout || '') })));

// Windows: the usual install folders, then the "App Paths" entry the installer registers
async function findWindows({ env = process.env, exists = fs.existsSync, exec = run } = {}) {
  const roots = [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  for (const r of roots) { const f = path.win32.join(r, 'Bambu Studio', WIN_EXE); if (exists(f)) return f; }
  for (const hive of ['HKCU', 'HKLM']) {
    const r = await exec('reg', ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${WIN_EXE}`, '/ve']);
    const m = r.ok && r.out.match(/REG_(?:EXPAND_)?SZ\s+(.+\.exe)/i);
    if (m) { const f = m[1].trim().replace(/^"|"$/g, ''); if (exists(f)) return f; }
  }
  return '';
}

/**
 * Open `file` with Bambu Studio. → { how: 'studio' | 'default' | 'dry-run' }
 * 'default': Studio wasn't found, the file went to the system's default app for .3mf (shell.openPath).
 */
async function openWithStudio(file, { platform = process.platform, exec = run, spawn = cp.spawn, openPath, env = process.env, exists = fs.existsSync } = {}) {
  if (env.PRINTLOG_STUDIO_DRYRUN) return { how: 'dry-run' }; // tests: never start a real app
  if (platform === 'darwin') {
    if ((await exec('open', ['-b', MAC_BUNDLE, file])).ok) return { how: 'studio' };
    for (const n of MAC_NAMES) if ((await exec('open', ['-a', n, file])).ok) return { how: 'studio' };
  } else if (platform === 'win32') {
    const exe = await findWindows({ env, exists, exec });
    if (exe) {
      try { spawn(exe, [file], { detached: true, stdio: 'ignore', windowsHide: false }).unref(); return { how: 'studio' }; } catch { }
    }
  }
  const err = openPath ? await openPath(file) : 'no opener';
  return err ? { how: 'none', error: String(err) } : { how: 'default' };
}

module.exports = { KINDS, pick, openWithStudio, findWindows, MAC_BUNDLE };
