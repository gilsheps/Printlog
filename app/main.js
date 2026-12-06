'use strict';
const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, Notification, nativeImage, safeStorage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { Engine, discover } = require('./engine');
const { GDrive } = require('./gdrive');
const { Cameras } = require('./camera');
const makerworld = require('./makerworld');
const studio = require('./studio');
const { webLogin } = require('./weblogin');
const { _t, setLang, getLang } = require('./i18n');
const historyStore = require('./history-store');
const paths = require('./paths');

// Internal name stays 'Model Shelf' on purpose: settings and the encrypted Bambu sign-in are
// stored under it, so renaming the app (now PrintLog) keeps them. Shown name comes from productName.
app.setName('Model Shelf');
if (process.env.PRINTLOG_TEST_USERDATA) app.setPath('userData', process.env.PRINTLOG_TEST_USERDATA); // tests: a throwaway profile
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const CFG_FILE = path.join(app.getPath('userData'), 'config.json');
const HAD_CFG = fs.existsSync(CFG_FILE); // existing users keep Hebrew; a new install follows the system language
let win = null, tray = null, quitting = false, engine = null, lastSync = null;
let cameras = null;
// the print history (.shelf/printer-sync.json), encrypted at rest with a key wrapped by safeStorage in userData
const history = historyStore.createHistoryStore({ userData: app.getPath('userData'), safeStorage, log: (m) => console.log(`[${new Date().toISOString()}] ${m}`) });

/* ---------------- config (token encrypted with the OS keychain when possible) */
function readCfg() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { }
  if (c.cloud && c.cloud.tokenEnc) {
    try { c.cloud.token = safeStorage.decryptString(Buffer.from(c.cloud.tokenEnc, 'base64')); } catch { c.cloud.token = ''; }
  }
  c.options = { notify: true, openAtLogin: false, intervalMin: 10, ...(c.options || {}) };
  c.mode = c.mode || 'off';
  // 1.0.5: the app no longer stays in the background unless the user turns it on again
  if ((c.cfgVer || 0) < 2) { c.options.closeToTray = false; c.options.openAtLogin = false; c.cfgVer = 2; try { writeCfg(c); } catch { } }
  c.printers = c.printers || [];
  return c;
}
function writeCfg(c) {
  const copy = JSON.parse(JSON.stringify(c));
  if (copy.cloud && copy.cloud.token) {
    if (safeStorage.isEncryptionAvailable()) { copy.cloud.tokenEnc = safeStorage.encryptString(copy.cloud.token).toString('base64'); delete copy.cloud.token; }
  }
  fs.mkdirSync(path.dirname(CFG_FILE), { recursive: true });
  fs.writeFileSync(CFG_FILE, JSON.stringify(copy, null, 2), { mode: 0o600 });
}
let CFG = null;
const cfg = () => CFG || (CFG = readCfg());
const saveCfg = (c) => { CFG = c; writeCfg(c); };

/* ---------------- file access, confined to the library folder */
function resolveRel(rel) {
  rel = String(rel || '');
  let root = cfg().library;
  // '@archive/…' = the cloud archive folder (e.g. inside Google Drive)
  if (rel === '@archive' || rel.startsWith('@archive/')) { root = cfg().options.archiveDir; rel = rel.slice(8); }
  // '@models/…' = models downloaded from Bambu for the 3D view, kept out of sight in the library's .shelf folder
  else if (rel === '@models' || rel.startsWith('@models/')) { root = path.join(cfg().library, '.shelf', 'models'); rel = rel.slice(7); try { fs.mkdirSync(root, { recursive: true }); } catch { } }
  if (!root) throw new Error('no library');
  const p = path.resolve(root, ...rel.split('/').filter(Boolean));
  if (p !== root && !p.startsWith(root + path.sep)) throw new Error('outside library');
  return p;
}
ipcMain.handle('fs:list', async (_e, rel) => {
  const ents = await fs.promises.readdir(resolveRel(rel), { withFileTypes: true });
  return ents.filter((d) => d.isDirectory() || d.isFile()).map((d) => ({ name: d.name, dir: d.isDirectory() }));
});
ipcMain.handle('fs:stat', async (_e, rel) => {
  try { const s = await fs.promises.stat(resolveRel(rel)); return { size: s.size, mtime: Math.round(s.mtimeMs), dir: s.isDirectory() }; } catch { return null; }
});
// the history file is encrypted: the window reads it through history:read, and never writes it
const isHistoryFile = (p) => paths.isHistoryFile(cfg().library, p);
ipcMain.handle('fs:read', async (_e, rel) => {
  if (String(rel).startsWith('@gdrive/')) return gdriveRead(rel);
  if (isHistoryFile(resolveRel(rel))) throw new Error('use history:read');
  const b = await fs.promises.readFile(resolveRel(rel));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
});
ipcMain.handle('fs:write', async (_e, rel, data) => {
  const p = resolveRel(rel);
  if (isHistoryFile(p)) throw new Error('the history file is written by the app only');
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  const tmp = p + '.shelf-tmp';
  await fs.promises.writeFile(tmp, Buffer.from(data));
  await fs.promises.rename(tmp, p);
});
ipcMain.handle('fs:mkdir', async (_e, rel) => { await fs.promises.mkdir(resolveRel(rel), { recursive: true }); });
const inside = (a, b) => a === b || a.startsWith(b + path.sep);
ipcMain.handle('archive:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: _t('בחר תיקיית ארכיון (מומלץ: בתוך Google Drive)'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = path.resolve(r.filePaths[0]);
  const c = cfg();
  if (c.library && (inside(dir, c.library) || inside(c.library, dir))) return { error: _t('תיקיית הארכיון לא יכולה להיות בתוך תיקיית המודלים (או להכיל אותה)') };
  c.options.archiveDir = dir;
  saveCfg(c);
  return { path: dir };
});
ipcMain.handle('archive:clear', () => { const c = cfg(); delete c.options.archiveDir; saveCfg(c); return true; });
// move a file from the models folder into the archive, keeping its sub-folder
ipcMain.handle('archive:move', async (_e, rel) => {
  if (!cfg().options.archiveDir) throw new Error(_t('לא נבחרה תיקיית ארכיון'));
  if (String(rel).startsWith('@archive')) return rel;
  const src = resolveRel(rel);
  if (isHistoryFile(src)) throw new Error('the history file is moved by the app only');
  const dst = resolveRel('@archive/' + rel);
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  let target = dst;
  for (let i = 2; fs.existsSync(target); i++) target = dst.replace(/(\.gcode\.3mf|\.[^.]+)$/i, ` (${i})$1`);
  try { await fs.promises.rename(src, target); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fs.promises.copyFile(src, target);
    const a = await fs.promises.stat(src), b = await fs.promises.stat(target);
    if (a.size !== b.size) throw new Error(_t('ההעתקה לארכיון לא הושלמה'));
    await fs.promises.unlink(src);
  }
  return '@archive/' + path.relative(cfg().options.archiveDir, target).split(path.sep).join('/');
});
ipcMain.handle('fs:remove', async (_e, rel) => {
  const p = resolveRel(rel);
  // only the app's own data folder may be deleted from - never the user's models
  if (isHistoryFile(p)) throw new Error('the history file is removed by the app only');
  if (!paths.isRemovable(cfg().library, p)) throw new Error('refusing to delete outside .shelf');
  await fs.promises.rm(p, { recursive: true, force: true });
});

/* ---------------- duplicates view: hash, show in folder, move to the system trash */
// a model file of the user's in the library folder (not PrintLog's own .shelf data, the archive or Drive)
const isUserModel = (rel) => paths.isUserModel(cfg().library, rel);
ipcMain.handle('fs:hash', (_e, rel) => new Promise((res, rej) => {
  if (!isUserModel(rel)) return rej(new Error('not a library model file'));
  const h = require('crypto').createHash('sha256');
  fs.createReadStream(resolveRel(rel)).on('error', rej).on('data', (c) => h.update(c)).on('end', () => res(h.digest('hex')));
}));
ipcMain.handle('fs:reveal', (_e, rel) => { if (!isUserModel(rel)) throw new Error('not a library model file'); shell.showItemInFolder(resolveRel(rel)); return true; });
// only after the window asked the user (a dialog naming the file); the file goes to the trash, never deleted
ipcMain.handle('fs:trash', async (_e, rel) => {
  if (!isUserModel(rel)) throw new Error('not a library model file');
  const p = resolveRel(rel);
  if (process.env.PRINTLOG_TRASH_TEST_DIR) { // desktop smoke test: a stand-in trash folder, the real one is left alone
    const d = path.join(process.env.PRINTLOG_TRASH_TEST_DIR, path.basename(p));
    await fs.promises.mkdir(path.dirname(d), { recursive: true });
    await fs.promises.rename(p, d);
    return true;
  }
  await shell.trashItem(p);
  return true;
});

/* ---------------- library + settings */
// "cloud only": no folder of the user's; PrintLog keeps its data (and downloaded models) in its own app folder
const INTERNAL_LIB = () => path.join(app.getPath('userData'), 'library');
const libInfo = (c) => (c.libraryInternal ? { path: c.library, name: 'Bambu Cloud', internal: true } : { path: c.library, name: path.basename(c.library) });
ipcMain.handle('lib:get', () => { const c = cfg(); return c.library && fs.existsSync(c.library) ? libInfo(c) : null; });
// files: just open 3D files, no account: the same internal library, sync stays off (no request to Bambu) until signing in
ipcMain.handle('lib:useCloud', (_e, o) => {
  const c = cfg();
  c.library = INTERNAL_LIB();
  c.libraryInternal = true;
  fs.mkdirSync(c.library, { recursive: true });
  if (!(o && o.files) && (c.mode === 'off' || !c.mode)) c.mode = 'cloud';
  saveCfg(c);
  if (mcpEnabled()) setMcp(true); // the connector follows the library
  engine.start();
  return libInfo(c);
});
ipcMain.handle('lib:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: _t('בחר את תיקיית המודלים'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const c = cfg();
  const dest = path.resolve(r.filePaths[0]);
  // moving from "cloud only" to a real folder: bring the notes, tags and downloaded models along
  if (c.libraryInternal && c.library && fs.existsSync(path.join(c.library, '.shelf')) && !fs.existsSync(path.join(dest, '.shelf'))) {
    try { fs.cpSync(c.library, dest, { recursive: true, force: false, errorOnExist: false }); } catch (e) { console.warn('copy library', e); }
  }
  c.library = dest;
  c.libraryInternal = false;
  saveCfg(c);
  if (mcpEnabled()) setMcp(true); // the connector follows the library
  engine.start();
  return { path: c.library, name: path.basename(c.library) };
});
/* ---------------- Google Drive archive ---------------- */
const gdrive = new GDrive({
  appDir: __dirname,
  getAuth: () => {
    const g = cfg().gdrive;
    if (!g) return null;
    let refresh = g.refresh || '';
    if (!refresh && g.refreshEnc) { try { refresh = safeStorage.decryptString(Buffer.from(g.refreshEnc, 'base64')); } catch { } }
    return { ...g, refresh };
  },
  setAuth: (a) => {
    const c = cfg();
    if (!a) delete c.gdrive;
    else {
      const g = { email: a.email || c.gdrive?.email || '', folderId: a.folderId || '' };
      if (a.refresh) { if (safeStorage.isEncryptionAvailable()) g.refreshEnc = safeStorage.encryptString(a.refresh).toString('base64'); else g.refresh = a.refresh; }
      c.gdrive = g;
    }
    saveCfg(c);
  },
  openExternal: (u) => (process.env.PRINTLOG_GOOGLE_TEST_BASE ? fetch(u).catch(() => {}) : shell.openExternal(u)),
  log: (m) => console.log(m),
});
const gcache = path.join(app.getPath('userData'), 'gdrive-cache');
// '@gdrive/<fileId>/<name>' -> file bytes (kept in a small local cache)
async function gdriveRead(rel) {
  const id = String(rel).split('/')[1];
  const f = path.join(gcache, id);
  let b;
  if (fs.existsSync(f)) b = await fs.promises.readFile(f);
  else {
    b = await gdrive.download(id, f);
    try { // keep the cache under ~2 GB
      const files = fs.readdirSync(gcache).map((n) => ({ n, s: fs.statSync(path.join(gcache, n)) })).sort((x, y) => x.s.atimeMs - y.s.atimeMs);
      let total = files.reduce((a, x) => a + x.s.size, 0);
      for (const x of files) { if (total < 2e9) break; fs.unlinkSync(path.join(gcache, x.n)); total -= x.s.size; }
    } catch { }
  }
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}
ipcMain.handle('gdrive:status', () => ({ available: gdrive.available(), connected: gdrive.connected(), email: cfg().gdrive?.email || '' }));
ipcMain.handle('gdrive:connect', async () => {
  try { const r = await gdrive.connect(); win && win.focus(); return { ok: true, email: r.email }; }
  catch (e) { return { ok: false, error: e.message === 'missing-client' ? _t('בגרסה הזו חסר מפתח Google (OAuth client).') : e.message }; }
});
ipcMain.handle('gdrive:disconnect', () => { gdrive.disconnect(); return true; });
// upload to Drive, verify, then remove the local file
ipcMain.handle('gdrive:archive', async (_e, rel) => {
  const src = resolveRel(rel);
  const r = await gdrive.upload(src, rel);
  try { fs.mkdirSync(gcache, { recursive: true }); fs.copyFileSync(src, path.join(gcache, r.id)); } catch { }
  await fs.promises.unlink(src);
  return { path: `@gdrive/${r.id}/${path.basename(src)}`, size: r.size, mtime: r.mtime };
});
// bring a file back from Drive into the models folder (and remove it from Drive)
ipcMain.handle('gdrive:restore', async (_e, gpath, destRel) => {
  const id = String(gpath).split('/')[1];
  let dst = resolveRel(destRel);
  for (let i = 2; fs.existsSync(dst); i++) dst = resolveRel(destRel).replace(/(\.gcode\.3mf|\.[^.]+)$/i, ` (${i})$1`);
  const buf = Buffer.from(await gdriveRead(gpath));
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  await fs.promises.writeFile(dst, buf);
  await gdrive.remove(id).catch(() => {});
  try { fs.unlinkSync(path.join(gcache, id)); } catch { }
  const st = fs.statSync(dst);
  return { path: path.relative(cfg().library, dst).split(path.sep).join('/'), size: st.size, mtime: Math.round(st.mtimeMs) };
});

/* ---------------- Claude connector (local MCP server, read-only) ---------------- */
// Off by default. On = a small userData/mcp.json with the library path only; the server
// (dist/mcp-server.js, started by Claude over stdio) reads it and the .shelf data, never config.json.
const MCP_FILE = () => path.join(app.getPath('userData'), 'mcp.json');
const mcpServerPath = () => (app.isPackaged ? path.join(process.resourcesPath, 'mcp-server.js') : path.join(__dirname, '..', 'dist', 'mcp-server.js'));
const mcpEnabled = () => { try { return JSON.parse(fs.readFileSync(MCP_FILE(), 'utf8')).enabled === true; } catch { return false; } };
// The history file in the library is encrypted and the server can't reach the keychain, so while the connector is
// on the app keeps a decrypted copy of the history in userData (owner-only), and removes it when it is turned off.
const MCP_HISTORY = () => path.join(app.getPath('userData'), 'mcp-history.json');
function writeMcpHistory() {
  if (!mcpEnabled()) return;
  try {
    const d = currentHistory() || {};
    const copy = { prints: d.prints || [], printers: d.printers || {}, timelapseUnmatched: d.timelapseUnmatched || [] };
    historyStore.writePrivate(MCP_HISTORY(), JSON.stringify(copy)); // owner-only (0600) even over a leftover tmp
  } catch (e) { console.error('mcp history copy failed', e.message); }
}
function setMcp(on) {
  const c = cfg();
  if (!on || !c.library) { for (const f of [MCP_FILE(), MCP_HISTORY()]) { try { fs.rmSync(f, { force: true }); } catch { } } return; }
  fs.mkdirSync(path.dirname(MCP_FILE()), { recursive: true });
  fs.writeFileSync(MCP_FILE(), JSON.stringify({ enabled: true, library: c.library, history: MCP_HISTORY() }, null, 1), { mode: 0o600 });
  writeMcpHistory();
}
const mcpSetup = () => JSON.stringify({ mcpServers: { printlog: { command: process.execPath, args: [mcpServerPath()], env: { ELECTRON_RUN_AS_NODE: '1', PRINTLOG_USERDATA: app.getPath('userData') } } } }, null, 2);
ipcMain.handle('mcp:get', () => ({ enabled: mcpEnabled(), available: fs.existsSync(mcpServerPath()), hasLibrary: !!cfg().library }));
ipcMain.handle('mcp:set', (_e, on) => { setMcp(!!on); return { enabled: mcpEnabled() }; });
ipcMain.handle('mcp:copySetup', () => { const s = mcpSetup(); require('electron').clipboard.writeText(s); return s; });

const publicState = () => {
  const c = cfg();
  return {
    version: app.getVersion(), platform: process.platform, lang: getLang(), library: c.library || '', libraryInternal: !!c.libraryInternal, mode: c.mode, archiveDir: c.options.archiveDir || '',
    cloud: c.cloud ? { email: c.cloud.email, region: c.cloud.region, loggedIn: !!c.cloud.token } : null,
    printers: c.printers.map((p) => ({ serial: p.serial, name: p.name, model: p.model, ip: p.ip || '', access_code: p.access_code || '' })),
    options: { ...c.options, closeToTray: !!c.options.closeToTray },
  };
};
ipcMain.handle('sync:state', () => publicState());
// the window needs the language before its first line of script runs (sync on purpose)
ipcMain.on('app:lang', (e) => { e.returnValue = getLang(); });
ipcMain.handle('sync:setConfig', (_e, patch) => {
  const c = cfg();
  if (patch.mode) c.mode = patch.mode;
  if (Array.isArray(patch.printers)) {
    const old = Object.fromEntries(c.printers.map((p) => [p.serial, p]));
    c.printers = patch.printers.filter((p) => p.serial).map((p) => ({ ...(old[p.serial] || {}), ...p }));
  }
  if (patch.options) {
    // the history period changes only through history:setRetention (which asks the user first)
    c.options = { ...c.options, ...historyStore.stripHistoryOptions(patch.options) };
  }
  saveCfg(c);
  if (patch.options && patch.options.lang && patch.options.lang !== getLang()) { setLang(patch.options.lang); setAppMenu(); }
  applyLogin();
  engine.start();
  syncTray();
  return publicState();
});
ipcMain.handle('sync:login', (_e, a) => engine.login(a));
ipcMain.handle('sync:verify', (_e, a) => engine.verify(a));
// sign in on Bambu's own website in a window of the app; the site's sign-in cookie becomes the cloud token
ipcMain.handle('sync:loginWeb', async (_e, a) => {
  const region = a && a.region === 'china' ? 'china' : 'global';
  const r = await webLogin({ BrowserWindow, session: require('electron').session, parent: win, region, title: _t('התחברות ל-Bambu'), log: (m) => engine && engine.log(m) });
  if (r.cancelled) return { cancelled: true };
  if (!r.token) return { error: r.error === 'timeout' ? _t('ההתחברות לא הושלמה בזמן. נסה שוב.') : _t('ההתחברות נכשלה') };
  return engine.loginWithToken(region, r.token);
});
ipcMain.handle('sync:logout', () => { const c = cfg(); if (c.cloud) { delete c.cloud.token; delete c.cloud.tokenEnc; } saveCfg(c); engine.start(); return publicState(); });
ipcMain.handle('sync:discover', () => discover(8000, (m) => engine && engine.log(m)));
// play a timelapse the window can't (the .avi of P1 printers) in the system player
ipcMain.handle('sync:openTimelapse', (_e, rel) => {
  if (!/^timelapse\/[^/\\]+\.(mp4|avi)$/i.test(rel || '')) return false;
  shell.openPath(path.join(cfg().library, '.shelf', rel));
  return true;
});
// an unmatched timelapse: the user links it to a print (key) or hides it (key '')
ipcMain.handle('sync:linkTimelapse', (_e, serial, name, key) => {
  try { if (!engine.out) engine.start(); return engine.linkTimelapse(String(serial || ''), String(name || ''), String(key || '')); }
  catch (e) { return { ok: false, error: e.message }; }
});
// "Open in Bambu Studio" (UI only): the first candidate file that exists, in the order of studio.KINDS
ipcMain.handle('studio:open', async (_e, cands) => {
  try {
    const c = studio.pick(cands, (rel) => { if (String(rel).startsWith('@gdrive/')) return ''; try { const f = resolveRel(rel); return fs.statSync(f).isFile() ? f : ''; } catch { return ''; } });
    if (!c) return { ok: false, code: 'none' };
    const r = await studio.openWithStudio(c.file, { openPath: (f) => shell.openPath(f) });
    if (r.how === 'none') return { ok: false, code: 'open', error: r.error, kind: c.kind, name: path.basename(c.file) };
    return { ok: true, how: r.how, kind: c.kind, name: path.basename(c.file) };
  } catch (e) { return { ok: false, code: 'open', error: e.message }; }
});
ipcMain.handle('sync:printer', (_e, serial) => { try { return engine.printerDetail(serial); } catch { return null; } });
ipcMain.handle('camera:available', () => !!(cameras && cameras.available()));
ipcMain.handle('camera:start', async (_e, serial) => {
  try {
    if (!cameras || !cameras.available()) return { ok: false, error: _t('רכיב המצלמה חסר בגרסה הזו') };
    const d = engine.printerDetail(serial);
    const p = (cfg().printers || []).find((x) => x.serial === serial) || {};
    return { ok: true, ...(await cameras.start({ ...d, accessCode: p.access_code })) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('camera:stop', (_e, serial) => { try { cameras && cameras.stop(serial); } catch {} return true; });
ipcMain.handle('sync:prefetch', (_e, keys) => { try { if (!engine.out) engine.start(); return engine.prefetch(Array.isArray(keys) ? keys.slice(0, 5000) : []); } catch { return 0; } });
ipcMain.handle('sync:modelsSize', () => {
  try { const d = path.join(cfg().library, '.shelf', 'models'); return fs.readdirSync(d).reduce((a, n) => a + (n.startsWith('.') ? 0 : fs.statSync(path.join(d, n)).size), 0); } catch { return 0; }
});
ipcMain.handle('sync:fetchModel', async (_e, key) => {
  try { if (!engine.out) engine.start(); return { ok: true, ...(await engine.fetchModel(key)) }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('sync:now', async () => {
  const c = cfg();
  if (!c.cloud?.token || !(c.mode === 'cloud' || c.mode === 'both')) return { ok: false, skipped: true };
  if (!engine.out) engine.start();
  return engine.loopHistory(false);
});

/* ---------------- updates: compare with the latest GitHub Release ---------------- */
const RELEASES = 'https://api.github.com/repos/gilsheps/Printlog/releases/latest'; // public copy of the releases
const { newer } = require('./version'); // handles pre-release builds (1.1.44-beta.1)
// "delete all PrintLog data": sign out everywhere, remove settings/caches, optionally the .shelf data in the models folder, then quit
ipcMain.handle('app:wipe', async (_e, { withLibraryData } = {}) => {
  const c = cfg();
  try { gdrive.disconnect(); } catch { }
  try { engine.stop && engine.stop(); } catch { }
  if (withLibraryData && c.library && !c.libraryInternal) {
    try { fs.rmSync(path.join(c.library, '.shelf'), { recursive: true, force: true }); } catch { }
  }
  try { await require('electron').session.defaultSession.clearStorageData(); } catch { }
  const ud = app.getPath('userData');
  // remove what we can now; the rest (files Chromium still holds open) right after the app exits
  for (const n of ['config.json', 'mcp.json', 'mcp-history.json', 'mcp-history.json.tmp', 'library', 'gdrive-cache']) { try { fs.rmSync(path.join(ud, n), { recursive: true, force: true }); } catch { } }
  const { spawn } = require('child_process');
  if (process.platform === 'win32') spawn('cmd.exe', ['/c', `ping -n 3 127.0.0.1 >nul & rmdir /s /q "${ud}"`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  else spawn('/bin/sh', ['-c', `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; rm -rf "${ud}"`], { detached: true, stdio: 'ignore' }).unref();
  CFG = null;
  quitting = true;
  setTimeout(() => app.exit(0), 300);
  return { ok: true };
});
ipcMain.handle('app:checkUpdate', async () => {
  try {
    const r = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PrintLog' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { current: app.getVersion(), error: r.status === 404 ? 'private' : `HTTP ${r.status}` };
    const j = await r.json();
    const latest = String(j.tag_name || '').replace(/^v/, '');
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const find = (re) => (j.assets || []).find((a) => re.test(a.name));
    const asset = process.platform === 'darwin' ? find(new RegExp(`mac-${arch}\\.dmg$`)) : process.platform === 'win32' ? find(/\.exe$/) : null;
    // what the app can install by itself: the mac .dmg (swap the .app) or the Windows installer (silent)
    const auto = asset;
    return { current: app.getVersion(), latest, update: !!latest && newer(latest, app.getVersion()), url: (asset && asset.browser_download_url) || j.html_url, page: j.html_url, notes: (j.body || '').slice(0, 1500), canInstall: !!(auto && app.isPackaged), installUrl: auto ? auto.browser_download_url : '', size: auto ? auto.size : 0 };
  } catch (e) { return { current: app.getVersion(), error: e.message }; }
});
// download the new version from the GitHub release and install it
ipcMain.handle('app:installUpdate', async (_e, url) => {
  try {
    if (!/^https:\/\/github\.com\/gilsheps\/(Printlog|printlog|gilsheps-printlog-releases|model-shelf)\/releases\/download\//.test(url)) throw new Error(_t('כתובת עדכון לא מוכרת'));
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'printlog-update-'));
    const file = path.join(dir, decodeURIComponent(url.split('/').pop()));
    const r = await fetch(url, { headers: { 'User-Agent': 'PrintLog' }, signal: AbortSignal.timeout(15 * 60 * 1000) });
    if (!r.ok || !r.body) throw new Error(_t`ההורדה נכשלה (HTTP ${r.status})`);
    const total = +r.headers.get('content-length') || 0;
    const out = fs.createWriteStream(file);
    let got = 0, last = 0;
    for await (const chunk of r.body) {
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
      if (Date.now() - last > 250) { last = Date.now(); win && win.webContents.send('update-progress', total ? got / total : null); }
    }
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
    if (total && got !== total) throw new Error(_t('ההורדה לא הושלמה'));
    const { spawn, execFileSync } = require('child_process');
    if (process.platform === 'win32') {
      // NSIS installer: silent, same folder as now, start the app again when done
      spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      const appPath = path.resolve(app.getPath('exe'), '../../..'); // …/PrintLog.app
      if (!appPath.endsWith('.app')) throw new Error(_t('לא מצאנו את מיקום האפליקציה'));
      // copy the .app out of the mounted dmg, then detach it
      const ex = path.join(dir, 'x'), mnt = path.join(dir, 'mnt');
      execFileSync('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, file]);
      let name;
      try {
        name = fs.readdirSync(mnt).find((n) => n.endsWith('.app'));
        if (name) execFileSync('/usr/bin/ditto', [path.join(mnt, name), path.join(ex, name)]);
      } finally { try { execFileSync('/usr/bin/hdiutil', ['detach', mnt, '-force']); } catch { } }
      if (!name) throw new Error(_t('קובץ העדכון לא תקין'));
      const next = path.join(ex, name);
      try { execFileSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', next]); } catch { }
      fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
      const sh = path.join(dir, 'swap.sh');
      fs.writeFileSync(sh, `#!/bin/sh
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done
rm -rf "$1.old" && mv "$1" "$1.old" && /usr/bin/ditto "$2" "$1" && rm -rf "$1.old" || { rm -rf "$1"; mv "$1.old" "$1"; }
open "$1"
`, { mode: 0o755 });
      spawn('/bin/sh', [sh, appPath, next], { detached: true, stdio: 'ignore' }).unref();
    } else throw new Error(_t('עדכון אוטומטי לא נתמך במערכת הזו'));
    quitting = true;
    setTimeout(() => app.quit(), 300);
    return { ok: true };
  } catch (e) { return { ok: false, error: e.code === 'EACCES' ? _t('אין הרשאה להחליף את האפליקציה בתיקייה הזו') : e.message }; }
});
ipcMain.handle('app:open', (_e, url) => { if (/^https:\/\/(github\.com|e\.bambulab\.com|makerworld\.com|makerworld\.com\.cn)\//.test(url)) shell.openExternal(url); });
/* ---------------- print history: read (decrypted here), retention period, export */
const libHistoryFile = () => (cfg().library ? historyStore.historyFile(cfg().library) : '');
// the decrypted history: the running engine's copy when there is one, else the file. Also the MCP connector's copy.
function currentHistory() {
  if (engine && engine.out) return engine.out.data;
  return cfg().library ? history.readLibrary(cfg().library) : null;
}
const histMtime = (f) => { try { return Math.round(fs.statSync(f).mtimeMs); } catch { return 0; } };
ipcMain.handle('history:read', (_e, since) => {
  const f = libHistoryFile();
  if (!f) return null;
  let mtime = histMtime(f);
  if (since != null && mtime && mtime === since) return { unchanged: true, mtime, reset: history.takeReset(), ...histStatus() };
  const r = history.read(f);
  mtime = histMtime(f); // a plain file was just rewritten encrypted
  return { data: r.data, mtime, reset: history.takeReset(), ...histStatus(r.state) };
});
// what the window shows about the history file: read-only (and why), and set-aside files a key here can open
function histStatus(state) {
  const st = (engine && engine.out && engine.out.state) || state || '';
  const readOnly = !!(engine && engine.out ? engine.out.readOnly : ['locked', 'stuck', 'conflict', 'refused'].includes(st));
  let restorable = [];
  try { restorable = readOnly ? [] : history.restorable(cfg().library); } catch { }
  return { state: st, readOnly, restorable };
}
ipcMain.handle('history:status', () => histStatus());
// the keychain said no (or was locked): ask it again
ipcMain.handle('history:retry', () => { history.retry(); engine.start(); writeMcpHistory(); return histStatus(); });
// the key can't be opened at all: the user chose to make a new one (the old one is kept beside it)
ipcMain.handle('history:newKey', () => { try { history.newKey(); } catch (e) { return { ok: false, error: e.message }; } engine.start(); writeMcpHistory(); return { ok: true, ...histStatus() }; });
// set aside lately again and again (another computer): the user chose to start a new history here anyway
ipcMain.handle('history:startFresh', () => {
  const c = cfg();
  if (!c.library) return { ok: false };
  engine.stop();
  const r = history.startFresh(c.library);
  engine.start(); writeMcpHistory();
  return { ok: r.state === 'unreadable', name: r.setAside ? path.basename(r.setAside) : '', ...histStatus() };
});
// bring back a set-aside history that a key on this computer opens (merged with the current one; the UI asked)
ipcMain.handle('history:restore', (_e, name) => {
  const c = cfg();
  if (!c.library) return { ok: false };
  const running = !!(engine && engine.out);
  if (running) engine.stop();
  let r;
  try { r = history.restore(c.library, String(name || '')); } catch (e) { r = { ok: false, error: e.message }; }
  if (running || r.ok) engine.start();
  writeMcpHistory();
  return r;
});
const validMonths = (m) => (historyStore.RETENTION.includes(+m) ? +m : null);
ipcMain.handle('history:retentionPreview', (_e, months) => {
  const m = validMonths(months);
  const d = currentHistory();
  return { current: +cfg().options.historyMonths || 0, remove: m == null ? 0 : historyStore.countOld((d && d.prints) || [], m) };
});
ipcMain.handle('history:setRetention', (_e, months) => {
  const m = validMonths(months);
  if (m == null) return { ok: false };
  const c = cfg();
  c.options.historyMonths = m;
  delete c.options.historyMonthsAuto; // the user chose it
  saveCfg(c);
  let removed = 0;
  if (engine && engine.out) { removed = engine.out.prune(); if (removed) engine.out.write(); }
  else if (c.library) {
    const f = historyStore.historyFile(c.library);
    const r = history.read(f);
    if (r.data) {
      const gone = historyStore.prune(r.data, m);
      if (gone.length) {
        try { history.write(f, r.data); } catch (e) { return { ok: false, error: e.message }; }
        historyStore.removeCovers(c.library, gone, r.data.prints);
      }
      removed = gone.length;
    }
  }
  writeMcpHistory();
  if (removed) console.log(`[${new Date().toISOString()}] history: period ${m || 'all'} months, ${removed} old record(s) removed`);
  return { ok: true, removed };
});
// a plain copy for backups or moving to another computer: JSON + CSV, where the user picks
ipcMain.handle('history:export', async () => {
  const d = currentHistory();
  const prints = (d && d.prints) || [];
  const r = await dialog.showSaveDialog(win, { title: _t('ייצוא היסטוריית ההדפסות'), defaultPath: `printlog-history-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return null;
  try {
    // the dialog confirmed only the .json: an existing .csv beside it (or a .json named here) gets " (2)"
    const { json, csv } = historyStore.exportPaths(r.filePath);
    fs.writeFileSync(json, JSON.stringify(historyStore.exportJson(d), null, 1));
    fs.writeFileSync(csv, historyStore.toCsv(prints));
    return { ok: true, path: json, csv, count: prints.length };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('video:save', async (_e, name, bytes, ext) => {
  const kind = ext === 'mp4' ? 'mp4' : 'webm';
  const base = String(name || 'assembly').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 100) || 'assembly';
  const r = await dialog.showSaveDialog(win, { title: _t('שמירת סרטון ההרכבה'), defaultPath: path.join(app.getPath('videos'), `${base}.${kind}`), filters: [{ name: kind.toUpperCase(), extensions: [kind] }] });
  if (r.canceled || !r.filePath) return { canceled: true };
  await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
  return { ok: true, path: r.filePath };
});
ipcMain.handle('mw:mine', (_e, o) => makerworld.mine(cfg(), { refresh: !!(o && o.refresh) }));

/* ---------------- window, tray, notifications */
function iconPath(name) { return path.join(__dirname, 'assets', name); }
function createWindow(show = true) {
  win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 720, minHeight: 520, show: false, title: 'PrintLog',
    backgroundColor: '#141413', icon: iconPath('icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu?.();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (show) win.show(); });
  win.on('close', (e) => {
    if (quitting) return;
    const c = cfg();
    const background = !!c.options.closeToTray; // default: closing the window quits
    if (!background) { quitting = true; app.quit(); return; }
    e.preventDefault();
    win.hide();
    if (process.platform === 'darwin') app.dock?.hide();
    if (!c.options.closeHintShown && Notification.isSupported()) {
      new Notification({ title: _t('PrintLog ממשיך לרוץ ברקע'), body: process.platform === 'darwin' ? _t('כדי לרשום הדפסות גם כשהחלון סגור. ליציאה: ⌘Q, או מהאייקון בשורת התפריטים ← יציאה.') : _t('כדי לרשום הדפסות גם כשהחלון סגור. ליציאה: האייקון במגש ← יציאה.') }).show();
      c.options.closeHintShown = true;
      saveCfg(c);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } });
}
function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  if (process.platform === 'darwin') app.dock?.show();
  win.show();
  win.focus();
}
function printerSummary() {
  try {
    const d = currentHistory();
    const p = Object.values((d && d.printers) || {})[0];
    if (!p) return '';
    const st = { running: _t('מדפיס'), prepare: _t('מתכונן'), pause: _t('מושהה'), finish: _t('סיים'), failed: _t('נכשל'), idle: _t('פנוי'), offline: _t('לא מחובר') }[p.state] || p.state || '';
    return `${p.name}: ${st}${p.state === 'running' && p.progress != null ? ` ${p.progress}%` : ''}${p.job && ['running', 'pause', 'prepare'].includes(p.state) ? ` · ${p.job}` : ''}`;
  } catch { return ''; }
}
// The tray icon exists only when PrintLog may run without its window: "keep running in the
// background" after closing it, or "start with the computer" (which starts hidden). Otherwise
// closing the window quits, and an icon would suggest it keeps running.
function syncTray() {
  const o = cfg().options;
  const want = !!(o.closeToTray || o.openAtLogin);
  if (want && !tray) {
    const img = nativeImage.createFromPath(iconPath(process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png'));
    if (process.platform === 'darwin') img.setTemplateImage(true);
    tray = new Tray(img);
    tray.on('click', () => { if (process.platform !== 'darwin') showWindow(); });
  } else if (!want && tray) { tray.destroy(); tray = null; }
  updateTray();
}
function updateTray() {
  if (!tray) return;
  const s = printerSummary();
  tray.setToolTip(s ? `PrintLog · ${s}` : 'PrintLog');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: _t('פתח את PrintLog'), click: showWindow },
    ...(s ? [{ label: s, enabled: false }] : []),
    { type: 'separator' },
    { label: _t('סנכרן עכשיו'), enabled: cfg().mode === 'cloud' || cfg().mode === 'both', click: () => engine.loopHistory(false) },
    { label: _t('יציאה'), click: () => { quitting = true; app.quit(); } },
  ]));
}
function notify(e) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: e.result === 'ok' ? _t('ההדפסה הסתיימה') : e.result === 'cancel' ? _t('ההדפסה בוטלה') : _t('ההדפסה נכשלה'), body: `${e.title || _t('הדפסה')}${e.printer ? ' · ' + e.printer : ''}`, silent: false });
  n.on('click', showWindow);
  n.show();
}
// alerts during a print (pause / HMS, first layer, 10 minutes left, AMS)
function notifyAlert(a) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: a.title, body: `${a.body}${a.printer ? ' · ' + a.printer : ''}`, silent: false });
  n.on('click', () => { if (a.url && /^https:\/\/e\.bambulab\.com\//.test(a.url)) shell.openExternal(a.url); else showWindow(); });
  n.show();
}
function applyLogin() {
  if (process.platform === 'linux') return;
  app.setLoginItemSettings({ openAtLogin: !!cfg().options.openAtLogin, openAsHidden: true, args: ['--hidden'] });
}

app.on('second-instance', showWindow);
app.on('activate', showWindow);
app.on('before-quit', () => { quitting = true; engine && engine.stop(); cameras && cameras.stopAll(); });
app.on('window-all-closed', () => { /* closing quits unless background mode (see the window's close handler) */ });

function setAppMenu() {
  if (process.platform !== 'darwin') return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'PrintLog', submenu: [{ role: 'about', label: _t('אודות PrintLog') }, { type: 'separator' }, { label: _t('הגדרות…'), accelerator: 'CmdOrCtrl+,', click: () => { showWindow(); win.webContents.send('open-settings'); } }, { type: 'separator' }, { role: 'hide', label: _t('הסתר את PrintLog') }, { role: 'hideOthers' }, { type: 'separator' }, { role: 'quit', label: _t('צא מ-PrintLog') }] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
}

app.whenReady().then(() => {
  const c0 = cfg();
  if (!c0.options.lang) { c0.options.lang = HAD_CFG || /^(he|iw)\b/i.test(app.getLocale()) ? 'he' : 'en'; saveCfg(c0); }
  // history period: 3 months on a new install; an existing user keeps everything until they choose otherwise
  // (the engine turns the new-install 3 months into "everything" when the history already holds older prints)
  if (c0.options.historyMonths == null) { c0.options.historyMonths = HAD_CFG ? 0 : 3; if (!HAD_CFG) c0.options.historyMonthsAuto = true; saveCfg(c0); }
  setLang(c0.options.lang);
  setAppMenu();
  if (process.platform === 'darwin') app.setAboutPanelOptions({ applicationName: 'PrintLog', applicationVersion: app.getVersion() });
  engine = new Engine({
    getConfig: () => cfg(),
    saveConfig: saveCfg,
    notify,
    onWrite: () => {
      if (Date.now() - (lastSync || 0) > 500) { lastSync = Date.now(); win && !win.isDestroyed() && win.webContents.send('sync:updated'); }
      updateTray();
      writeMcpHistory();
    },
    alert: notifyAlert,
    onModel: (ev) => { if (win && !win.isDestroyed()) win.webContents.send('model-progress', ev); },
    log: (m) => console.log(`[${new Date().toISOString()}] ${m}`),
    history,
  });
  cameras = new Cameras({ appDir: __dirname, isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, log: (m) => console.log(`[${new Date().toISOString()}] ${m}`) });
  cameras.onFrame = (serial, dataUrl) => { if (win && !win.isDestroyed()) win.webContents.send('camera-frame', { serial, dataUrl }); };
  const hidden = process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAsHidden;
  createWindow(!hidden);
  if (hidden && process.platform === 'darwin') app.dock?.hide();
  syncTray();
  applyLogin();
  engine.start();
});
