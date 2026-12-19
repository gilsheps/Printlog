// PrintLog on Android (Capacitor): the same `window.shelfNative` interface that app/preload.js
// gives the desktop window, implemented in the WebView. Phase 1 is cloud only: Bambu sign-in,
// print history, covers, stats/cost and on-demand 3D models. Everything else is left out of
// the object, and the UI hides what it can't find (no folders, LAN, camera, live status, Drive).
// It runs before the UI bundle (see mobile/build.mjs), so `native` is set when src/native.js loads.
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { FileTransfer } from '@capacitor/file-transfer';
import { Network } from '@capacitor/network';
import cloudLib from '../../app/bambu-cloud.js';
import makerworld from '../../app/makerworld.js';
import i18n from '../../app/i18n.js';
import liveMobile from './live-mobile.js';
import { DEMO_BASE, DEMO_TOKEN, DEMO_EMAIL, isDemoKey, demoFetch, DemoSocket } from './demo.js';

const { BambuCloud, taskToEntry, addPrint, foldLive, nowIso, parseT, AuthExpired, OUT_NAME } = cloudLib;
const { _t } = i18n;
const IS_NATIVE = Capacitor.isNativePlatform();
const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';
// tests only: a mock Bambu server (set PRINTLOG_BAMBU_TEST_BASE when building; empty in real builds)
const TEST_BASE = typeof __BAMBU_TEST_BASE__ !== 'undefined' ? __BAMBU_TEST_BASE__ : '';

/* ---------------- native HTTP (Bambu's API sends no CORS headers for a WebView) */
const toBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const jsonOr = (b) => { if (typeof b !== 'string') return b; try { return JSON.parse(b); } catch { return b; } };
// a fetch() look-alike over CapacitorHttp: enough of Response for BambuCloud and the downloads below
async function nativeFetch(url, o = {}) {
  if (String(url).startsWith(DEMO_BASE)) return demoFetch(url); // demo mode: made-up data, no network
  if (!IS_NATIVE) return fetch(url, o); // in a desktop browser (development / tests)
  const binary = o.binary;
  const r = await CapacitorHttp.request({
    url, method: o.method || 'GET', headers: o.headers || {},
    data: o.body == null ? undefined : jsonOr(o.body),
    responseType: binary ? 'blob' : 'text',
    connectTimeout: o.timeout || 12000, readTimeout: o.timeout || 12000,
  });
  const hdr = {};
  for (const [k, v] of Object.entries(r.headers || {})) hdr[k.toLowerCase()] = v;
  const raw = r.data;
  return {
    ok: r.status >= 200 && r.status < 300, status: r.status,
    headers: {
      get: (k) => { const v = hdr[String(k).toLowerCase()]; return v == null ? null : Array.isArray(v) ? v.join(', ') : String(v); },
      getSetCookie: () => { const v = hdr['set-cookie']; return v == null ? [] : Array.isArray(v) ? v : String(v).split(/,(?=\s*[\w-]+=)/); },
    },
    text: async () => (typeof raw === 'string' ? raw : JSON.stringify(raw == null ? '' : raw)),
    json: async () => (typeof raw === 'string' ? JSON.parse(raw) : raw),
    arrayBuffer: async () => (typeof raw === 'string' ? toBytes(raw).buffer : new ArrayBuffer(0)),
  };
}
const isDemo = (c) => !!(c && c.cloud && c.cloud.demo);
const cloudFor = (c) => new BambuCloud(c.cloud ? c.cloud.region : 'global', c.cloud ? c.cloud.token || '' : '', { fetch: (u, o = {}) => nativeFetch(u, { ...o, signal: undefined }), testBase: isDemo(c) ? DEMO_BASE : TEST_BASE });

/* ---------------- files: a small file system in IndexedDB (the library's .shelf data, covers, models) */
// paths are the desktop's relative paths; '@models/…' lives in .shelf/models like on the desktop
const mapRel = (rel) => {
  rel = String(rel || '').replace(/^\/+|\/+$/g, '');
  if (rel === '@models' || rel.startsWith('@models/')) return ('.shelf/models/' + rel.slice(8)).replace(/\/$/, '');
  if (rel.startsWith('@')) throw new Error('not available on the phone');
  if (rel.split('/').includes('..')) throw new Error('outside library');
  return rel;
};
let dbp = null;
const db = () => dbp || (dbp = new Promise((res, rej) => {
  const q = indexedDB.open('printlog-fs', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('files');
  q.onsuccess = () => res(q.result);
  q.onerror = () => rej(q.error);
}));
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('files', mode);
    const st = t.objectStore('files');
    let out;
    Promise.resolve(fn(st)).then((v) => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
};
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const under = (p) => (p ? IDBKeyRange.bound(p + '/', p + '/￿') : null);
// downloaded 3D models are real files in the app's storage (they can be tens of MB: streamed to disk
// natively and read back through the WebView's file URL, never passed through the JS bridge as base64).
// The user's own STL/3MF files (library paths outside .shelf) live there too, in files/library/.
const NM = '.shelf/models';
const NL = 'library';
const isModels = (p) => IS_NATIVE && (p === NM || p.startsWith(NM + '/'));
const isLib = (p) => IS_NATIVE && !!p && p !== '.shelf' && !p.startsWith('.shelf/');
// the native download plugin asks for storage permission below Android 11: those phones use the old in-memory download
const ANDROID = +((navigator.userAgent.match(/Android (\d+)/) || [])[1] || 0);
const STREAM = IS_NATIVE && ANDROID >= 11;
const npath = (p) => 'models' + p.slice(NM.length);
// native path of a library path, or null when it lives in IndexedDB
const nat = (p) => (isModels(p) ? npath(p) : isLib(p) ? NL + '/' + p : null);
const FSD = Directory.Data;
async function nstat(np) {
  try { const s = await Filesystem.stat({ path: np, directory: FSD }); return { size: s.size, mtime: s.mtime, dir: s.type === 'directory', uri: s.uri }; } catch { return null; }
}
async function nlist(np) {
  try { return (await Filesystem.readdir({ path: np, directory: FSD })).files.filter((f) => !f.name.startsWith('.part-')).map((f) => ({ name: f.name, dir: f.type === 'directory', size: f.size || 0 })); } catch { return []; }
}
async function nread(uri) {
  const r = await fetch(Capacitor.convertFileSrc(uri));
  if (!r.ok) throw new DOMException('not found', 'NotFoundError');
  return r.arrayBuffer();
}
// writes from JS are small (the big files come in natively): base64 in 3 MB pieces
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
async function nwrite(np, u) {
  const C = 3 << 20;
  await Filesystem.writeFile({ path: np, directory: FSD, data: b64(u.subarray(0, C)), recursive: true });
  for (let i = C; i < u.length; i += C) await Filesystem.appendFile({ path: np, directory: FSD, data: b64(u.subarray(i, i + C)) });
}
let lastMtime = 0;
const mtimeNow = () => (lastMtime = Math.max(Date.now(), lastMtime + 1)); // readers detect a change by mtime
const vfs = {
  async list(rel) {
    const p = mapRel(rel);
    if (isLib(p)) return (await nlist(nat(p))).map((f) => ({ name: f.name, dir: f.dir }));
    const keys = await tx('readonly', (st) => req(p ? st.getAllKeys(under(p)) : st.getAllKeys()));
    const out = new Map();
    for (const k of keys) {
      const rest = p ? k.slice(p.length + 1) : k;
      const i = rest.indexOf('/');
      const name = i < 0 ? rest : rest.slice(0, i);
      if (!name) continue;
      out.set(name, out.get(name) || i >= 0);
    }
    // a directory marker ("dir" entry) is a directory too
    const vals = await tx('readonly', (st) => Promise.all([...out.keys()].filter((n) => !out.get(n)).map((n) => req(st.get(p ? p + '/' + n : n)).then((v) => [n, v]))));
    for (const [n, v] of vals) if (v && v.dir) out.set(n, true);
    if (isModels(p)) for (const f of await nlist(npath(p))) out.set(f.name, f.dir);
    if (IS_NATIVE && p === '.shelf' && !out.has('models') && (await nstat('models'))) out.set('models', true);
    if (IS_NATIVE && !p) for (const f of await nlist(NL)) if (!out.has(f.name)) out.set(f.name, f.dir); // the user's files
    return [...out].map(([name, dir]) => ({ name, dir }));
  },
  async stat(rel) {
    const p = mapRel(rel);
    if (!p) return { size: 0, mtime: 0, dir: true };
    const np = nat(p);
    if (np) { const n = await nstat(np); if (n) return { size: n.size, mtime: n.mtime, dir: n.dir }; if (isLib(p)) return null; }
    const v = await tx('readonly', (st) => req(st.get(p)));
    if (v) return { size: v.dir ? 0 : v.size, mtime: v.mtime, dir: !!v.dir };
    const n = await tx('readonly', (st) => req(st.count(under(p))));
    return n ? { size: 0, mtime: 0, dir: true } : null;
  },
  async read(rel) {
    const p = mapRel(rel);
    const np = nat(p);
    if (np) { const n = await nstat(np); if (n && !n.dir) return nread(n.uri); if (isLib(p)) throw new DOMException('not found', 'NotFoundError'); }
    const v = await tx('readonly', (st) => req(st.get(p)));
    if (!v || v.dir) throw new DOMException('not found', 'NotFoundError');
    return v.data.slice(0);
  },
  async write(rel, data) {
    const p = mapRel(rel);
    const u = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (isLib(p)) return nwrite(nat(p), u);
    const buf = u.slice().buffer;
    await tx('readwrite', (st) => req(st.put({ data: buf, size: buf.byteLength, mtime: mtimeNow() }, p)));
  },
  async mkdir(rel) {
    const p = mapRel(rel);
    if (!p) return;
    if (isLib(p)) { if (!(await nstat(nat(p)))) await Filesystem.mkdir({ path: nat(p), directory: FSD, recursive: true }); return; }
    const parts = p.split('/');
    await tx('readwrite', async (st) => {
      for (let i = 1; i <= parts.length; i++) {
        const k = parts.slice(0, i).join('/');
        if (!(await req(st.get(k)))) st.put({ dir: true, mtime: mtimeNow() }, k);
      }
    });
  },
  async remove(rel) {
    const p = mapRel(rel);
    // like the desktop, only the app's own data (.shelf), plus the STL / 3MF files it copied into its library
    const shelf = p === '.shelf' || p.startsWith('.shelf/');
    if (!p || (!shelf && !isLib(p) && !isModelName(p))) throw new Error('refusing to delete outside .shelf');
    if (isLib(p)) {
      const n = await nstat(nat(p));
      if (n) await (n.dir ? Filesystem.rmdir({ path: nat(p), directory: FSD, recursive: true }) : Filesystem.deleteFile({ path: nat(p), directory: FSD }));
      return;
    }
    await tx('readwrite', (st) => { st.delete(p); st.delete(under(p)); });
    if (IS_NATIVE && (p === '.shelf' || isModels(p))) {
      const np = p === '.shelf' ? 'models' : npath(p);
      const n = await nstat(np);
      if (n) await (n.dir ? Filesystem.rmdir({ path: np, directory: FSD, recursive: true }) : Filesystem.deleteFile({ path: np, directory: FSD })).catch(() => {});
    }
  },
};
const readJson = async (rel) => { try { return JSON.parse(new TextDecoder().decode(await vfs.read(rel))); } catch { return null; } };
const writeJson = (rel, o) => vfs.write(rel, new TextEncoder().encode(JSON.stringify(o, null, 1)));

/* ---------------- settings; the Bambu token goes to the phone's secure storage (Android Keystore) */
const SecureStore = registerPlugin('SecureStore');
const CFG_KEY = 'printlog-cfg';
const secret = {
  async get() {
    if (!IS_NATIVE) return localStorage.getItem('printlog-dev-token') || ''; // browser development only
    try { return (await SecureStore.get({ key: 'bambuToken' })).value || ''; } catch { return ''; }
  },
  async set(v) {
    if (!IS_NATIVE) { if (v) localStorage.setItem('printlog-dev-token', v); else localStorage.removeItem('printlog-dev-token'); return; }
    if (v) await SecureStore.set({ key: 'bambuToken', value: v }); else await SecureStore.remove({ key: 'bambuToken' }).catch(() => {});
  },
};
let CFG = null;
function loadCfg() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch { }
  c.options = { notify: false, intervalMin: 10, ...(c.options || {}) };
  if (!c.options.lang) c.options.lang = /^(he|iw)\b/i.test(navigator.language || '') ? 'he' : 'en';
  c.mode = c.mode === 'cloud' ? 'cloud' : 'off'; // phase 1: cloud or nothing
  c.printers = c.printers || [];
  return c;
}
const cfg = () => CFG || (CFG = loadCfg());
async function saveCfg(c) {
  CFG = c;
  const copy = JSON.parse(JSON.stringify(c));
  if (copy.cloud) delete copy.cloud.token; // never in localStorage
  localStorage.setItem(CFG_KEY, JSON.stringify(copy));
  if (c.cloud) await secret.set(c.cloud.token || '');
}
const tokenReady = (async () => { const c = cfg(); if (c.cloud) c.cloud.token = await secret.get(); })();
i18n.setLang(cfg().options.lang); // texts made here (errors) come out in the UI's language

/* ---------------- the print list (.shelf/printer-sync.json), same format as the desktop engine */
const OUT = '.shelf/' + OUT_NAME;
const syncListeners = [];
let out = null;
async function openOut() {
  const d = (await readJson(OUT)) || {};
  out = { schema: 1, helper: {}, printers: {}, prints: Array.isArray(d.prints) ? d.prints : [] };
  if (d.idsVer) out.idsVer = d.idsVer;
  // failures from before a download path existed are forgotten once, so those prints are offered again
  // (1: large models up to 1.1.33; 2: files sliced in Bambu Studio, before the profile lookup in 1.1.50)
  if (!(d.dlFix >= 2)) for (const p of out.prints) { delete p.modelGone; delete p.modelTries; delete p.modelError; }
  out.dlFix = 2;
  out.helper = { version: 'app', app: true, mode: cfg().mode, host: 'android', started: nowIso() };
  for (const c of out.prints.filter((p) => p.source === 'cloud')) foldLive(out.prints, c);
  return out;
}
async function writeOut(kw) {
  if (!out) return;
  if (kw) Object.assign(out.helper, kw);
  out.helper.written = nowIso();
  await writeJson(OUT, out);
  for (const cb of syncListeners) { try { cb(); } catch { } }
}

/* ---------------- history from Bambu Cloud: at start, when the app comes back, every few minutes while it is open */
let timer = null, busy = null, cfMisses = 0, lastRun = 0;
async function syncHistory() {
  const c = cfg();
  const cloud = cloudFor(c);
  const printers = Object.fromEntries((c.printers || []).map((p) => [p.serial, p]));
  const known = out.idsVer === 2 ? new Set(out.prints.filter((p) => (p.key || '').startsWith('cloud-')).map((p) => p.key.slice(6))) : new Set();
  const tasks = await cloud.tasks(known);
  out.idsVer = 2;
  let n = 0;
  for (const t of tasks) { const e = taskToEntry(t, printers); if (e && addPrint(out.prints, e)) n++; }
  await cacheCovers().catch(() => {}); // before the list is written, like the desktop, so the cards show them
  await writeOut({ lastSync: nowIso(), lastError: '', needsLogin: false, cloudTasks: tasks.length });
  return n;
}
function loopHistory() {
  if (busy) return busy;
  clearTimeout(timer);
  const c = cfg();
  if (!out || c.mode !== 'cloud' || !c.cloud || !c.cloud.token) return Promise.resolve({ ok: false, skipped: true });
  busy = (async () => {
    let next = Math.max(2, c.options.intervalMin || 10) * 60000;
    try {
      const n = await syncHistory();
      cfMisses = 0;
      return { ok: true, added: n };
    } catch (e) {
      if (e && e.cf) { if (++cfMisses >= 2) await writeOut({ lastError: e.message }); next = 60000; }
      else { cfMisses = 0; await writeOut({ lastError: e.message, needsLogin: e instanceof AuthExpired }); next = e instanceof AuthExpired ? 6 * 3600000 : 300000; }
      return { ok: false, error: e.message };
    } finally {
      busy = null;
      lastRun = Date.now();
      if (!document.hidden) timer = setTimeout(loopHistory, next);
    }
  })();
  return busy;
}
// nothing runs while the app is in the background; coming back after a while refreshes the history
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { clearTimeout(timer); timer = null; if (live) { live.stop(); liveKey = ''; } return; }
  ensureLive();
  if (Date.now() - lastRun > 5 * 60000) loopHistory(); else if (!timer && !busy) timer = setTimeout(loopHistory, 5 * 60000);
});

// keep a copy of Bambu's cover images (the links expire, and it works offline)
async function cacheCovers() {
  const todo = out.prints.filter((p) => p.cover && !p.coverFile && !(p.coverTries >= 3));
  if (!todo.length) return;
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async (p) => {
      try {
        const r = await nativeFetch(p.cover, { binary: true, timeout: 20000 });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const type = r.headers.get('content-type') || '';
        const ext = /webp/.test(type) ? 'webp' : /jpe?g/.test(type) ? 'jpg' : 'png';
        const name = `${p.key.replace(/[^\w-]/g, '_')}.${ext}`;
        await vfs.write('.shelf/covers/' + name, new Uint8Array(await r.arrayBuffer()));
        p.coverFile = 'covers/' + name;
      } catch { p.coverTries = (p.coverTries || 0) + 1; }
    }));
  }
}

/* ---------------- 3D model of a print, downloaded when it is opened (no background queue on the phone) */
const modelGroup = (e) => (e.instanceId && e.instanceId !== '0' ? 'i' + e.instanceId : e.profileId && e.profileId !== '0' && e.designId ? 'i' + e.profileId : e.modelId ? 'm' + e.modelId : '');
const inflight = new Map();
async function doFetchModel(key) {
  const c = cfg();
  if (!out) throw new Error(_t('הסנכרון לא פועל'));
  const e = out.prints.find((p) => p.key === key || (p.aliasKeys || []).includes(key));
  if (!e) throw new Error(_t('ההדפסה לא נמצאה'));
  const has = async (p) => p.modelFile && (await vfs.stat(p.modelFile));
  if (await has(e)) return { path: e.modelFile, reused: true };
  const g = modelGroup(e);
  for (const p of out.prints) if (p !== e && g && modelGroup(p) === g && (await has(p))) { e.modelFile = p.modelFile; await writeOut(); return { path: e.modelFile, reused: true }; }
  if (e.modelGone) throw new Error(e.modelError || _t('אין קובץ ב-Bambu'));
  if (!/^cloud-/.test(e.key)) throw new Error(_t('אין גישה לזיכרון של המדפסת הזו'));
  if (!c.cloud || !c.cloud.token) throw new Error(_t('צריך להתחבר ל-Bambu בהגדרות'));
  let url, name, bytes, part, size;
  try {
    ({ url, name } = await cloudFor(c).modelUrl(e, () => {}));
    if (STREAM && !url.startsWith(DEMO_BASE)) ({ part, size } = await downloadToFile(key, url));
    else {
      const r = await nativeFetch(url, { binary: true, timeout: 10 * 60000 });
      if (!r.ok) throw new Error(_t`ההורדה נכשלה (HTTP ${r.status})`);
      bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(_t('הקובץ שהתקבל הוא לא 3MF'));
      size = bytes.length;
    }
  } catch (err) {
    // like the desktop: two tries, then the card stops offering a file (a Cloudflare block doesn't count)
    if (!(err && err.cf)) { e.modelTries = (e.modelTries || 0) + 1; e.modelError = err.message; if (e.modelTries >= 2) e.modelGone = true; await writeOut(); }
    if (!(err && err.cf)) emitModel({ key, state: 'error', error: err.message, gone: !!e.modelGone });
    throw err;
  }
  const ext = /\.gcode\.3mf(\?|$)/i.test(url) ? '.gcode.3mf' : '.3mf';
  const base = String(name || e.design || e.title || `print-${e.key}`).replace(/\.(gcode\.)?3mf$/i, '').replace(/[\\/:*?"<>|#%\x00-\x1f]+/g, ' ').trim().slice(0, 100) || 'model';
  // one at a time: two prints of the same design name must not pick (and overwrite) the same file
  const file = await (nameLock = nameLock.catch(() => {}).then(async () => {
    let f = `@models/${base}${ext}`;
    for (let i = 2; ; i++) { const st = await vfs.stat(f); if (!st || st.size === size) break; f = `@models/${base} (${i})${ext}`; }
    if (part) {
      const to = npath(mapRel(f));
      await Filesystem.deleteFile({ path: to, directory: FSD }).catch(() => {}); // only ever a same-size copy
      await Filesystem.rename({ from: part, to, directory: FSD, toDirectory: FSD });
    } else await vfs.write(f, bytes);
    return f;
  }));
  e.modelFile = file;
  delete e.modelError;
  await writeOut();
  emitModel({ key, state: 'done', path: file });
  return { path: file, size };
}
let nameLock = Promise.resolve();

// automatic model downloads, like the desktop's queue, but only while the app is open and on Wi-Fi
// (nothing runs in the background; a phone on mobile data downloads only what is opened)
const queue = [];
let queueBusy = false, cfPauses = 0;
// the app asks Android (@capacitor/network): the WebView's navigator.connection.type is always "unknown" there.
// Until the first answer, and in a desktop browser without the API, it counts as Wi-Fi only outside the app.
let netType = '';
const onWifi = () => {
  if (IS_NATIVE) return netType === 'wifi';
  const t = navigator.connection && navigator.connection.type;
  return !t || t === 'wifi' || t === 'ethernet' || t === 'unknown';
};
// Android 7-10 download in memory: there only what is opened, not a whole queue
const canQueue = () => (STREAM || !IS_NATIVE) && !document.hidden && (onWifi() || isDemo(cfg())) && cfg().options.autoModels !== false && cfg().cloud && cfg().cloud.token && out;
async function runQueue() {
  if (queueBusy) return;
  queueBusy = true;
  try {
    while (queue.length && canQueue()) {
      const key = queue.shift();
      const e = out.prints.find((p) => p.key === key);
      if (!e || e.modelGone) { emitModel({ key, state: 'error', error: e ? e.modelError || '' : '', gone: true }); continue; }
      try {
        if (!inflight.has(key)) inflight.set(key, doFetchModel(key).finally(() => inflight.delete(key)));
        const r = await inflight.get(key);
        cfPauses = 0;
        if (!r.reused && !isDemo(cfg())) await new Promise((res) => setTimeout(res, 1200)); // be gentle with Bambu's servers
      } catch (err) {
        // Cloudflare throttle: wait it out a few times, then stop until the next refresh asks again
        if (err && err.cf) {
          queue.unshift(key);
          emitModel({ key, state: 'dl', p: null });
          if (++cfPauses > 6) break;
          await new Promise((res) => setTimeout(res, Math.max(30000, (cloudLib.cloudGate && cloudLib.cloudGate.blockedUntil || 0) - Date.now())));
        }
      }
    }
  } finally { queueBusy = false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && queue.length) runQueue(); });
if (IS_NATIVE) {
  const setNet = (st) => { netType = (st && st.connectionType) || ''; if (queue.length) runQueue(); };
  Network.getStatus().then(setNet).catch(() => {});
  Network.addListener('networkStatusChange', setNet).catch(() => {});
} else if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', () => { if (queue.length) runQueue(); });
// the file goes straight from Bambu's storage to the phone's disk, with progress on the card
const modelListeners = [];
const emitModel = (ev) => { for (const cb of modelListeners) { try { cb(ev); } catch { } } };
async function downloadToFile(key, url) {
  await Filesystem.mkdir({ path: 'models', directory: FSD, recursive: true }).catch(() => {});
  const part = `models/.part-${Date.now().toString(36)}`;
  const { uri } = await Filesystem.getUri({ path: part, directory: FSD });
  const h = await FileTransfer.addListener('progress', (s) => { if (s.url === url) emitModel({ key, state: 'dl', p: s.lengthComputable && s.contentLength ? s.bytes / s.contentLength : null }); });
  emitModel({ key, state: 'dl', p: null });
  try {
    // a signed storage link: its query must go out exactly as Bambu gave it
    await FileTransfer.downloadFile({ url, path: uri, progress: true, shouldEncodeUrlParams: false, connectTimeout: 20000, readTimeout: 10 * 60000 });
    const st = await Filesystem.stat({ path: part, directory: FSD });
    // a 3MF is a zip: anything else (an error page) is not kept
    const r = await fetch(Capacitor.convertFileSrc(st.uri));
    const rd = r.body.getReader();
    const { value } = await rd.read();
    rd.cancel().catch(() => {});
    if (st.size < 100 || !value || value[0] !== 0x50 || value[1] !== 0x4b) throw new Error(_t('הקובץ שהתקבל הוא לא 3MF'));
    return { part, size: st.size };
  } catch (err) {
    await Filesystem.deleteFile({ path: part, directory: FSD }).catch(() => {});
    const hs = err && (err.httpStatus || (err.data && err.data.httpStatus));
    throw new Error(hs ? _t`ההורדה נכשלה (HTTP ${hs})` : (err && err.message) || String(err));
  } finally { h.remove().catch(() => {}); }
}

/* ---------------- sign-in (same steps as Engine.login / verify / finishLogin on the desktop) */
let pending = null;
const devicesToPrinters = (c, list) => {
  const byS = Object.fromEntries((c.printers || []).map((p) => [p.serial, p]));
  for (const d of list) byS[d.dev_id] = { ...(byS[d.dev_id] || {}), serial: d.dev_id, name: d.name || d.dev_id, model: d.dev_product_name || d.dev_model_name || '' };
  return Object.values(byS);
};
async function finishLogin(cloud, email, token, demo = false) {
  cloud.token = token;
  const c = cfg();
  const wasDemo = isDemo(c);
  if (wasDemo && !demo) c.printers = []; // a real account after the demo: nothing of the demo stays
  c.cloud = { email, region: cloud.region, token, user: await cloud.userId(), saved: nowIso(), ...(demo ? { demo: true } : {}) };
  c.printers = devicesToPrinters(c, await cloud.devices());
  c.mode = 'cloud';
  pending = null;
  await saveCfg(c);
  if (!out) await openOut();
  if (wasDemo && !demo) await dropDemo();
  out.helper.mode = 'cloud';
  loopHistory();
  ensureLive();
  return { ok: true };
}
// the demo's prints, covers and printers leave with it
async function dropDemo() {
  if (!out) return;
  for (const p of out.prints.filter((x) => isDemoKey(x.key))) if (p.coverFile) await vfs.remove('.shelf/' + p.coverFile).catch(() => {});
  out.prints = out.prints.filter((x) => !isDemoKey(x.key));
  out.printers = {};
  await writeOut();
}
// look around with made-up data: no Bambu account, nothing leaves the phone
async function loginDemo() {
  try {
    const r = await finishLogin(cloudFor({ cloud: { region: 'global', demo: true } }), DEMO_EMAIL, DEMO_TOKEN, true);
    return { ...r, demo: true };
  } catch (e) { return { error: e.message }; }
}
async function login({ email, password, region, codeOnly }) {
  const cloud = cloudFor({ cloud: { region: region || 'global' } });
  try {
    if (codeOnly) {
      if (!email) return { error: _t('צריך למלא מייל') };
      await cloud.sendEmailCode(email); pending = { cloud, email }; return { need: 'code' };
    }
    const j = await cloud.loginPassword(email, password);
    if (j.accessToken) return finishLogin(cloud, email, j.accessToken);
    // Bambu already e-mailed the code with this answer: asking again sends a second e-mail (and may void the first code)
    if (j.loginType === 'verifyCode') { pending = { cloud, email }; return { need: 'code' }; }
    if (j.loginType === 'tfa') { pending = { cloud, email, tfaKey: j.tfaKey }; return { need: 'tfa' }; }
    return { error: _t('תגובה לא מוכרת מהענן') };
  } catch (e) { return { error: e.message }; }
}
// "Sign in through the Bambu website": for accounts made with Apple / Facebook / Google. The site's own sign-in page
// opens in a window inside the app (BambuWebPlugin); its token cookie finishes the sign-in like a password would.
const BambuWeb = registerPlugin('BambuWeb');
async function loginWeb({ region } = {}) {
  const cloud = cloudFor({ cloud: { region: region || 'global' } });
  try {
    const r = await BambuWeb.signIn({ region: cloud.region, title: _t('כניסה דרך האתר של Bambu'), close: _t('סגור') });
    if (r.cancelled) return { cancelled: true };
    if (r.error === 'google-blocked') return { error: _t('Google לא מאפשרים להתחבר מתוך אפליקציה. אפשר ללחוץ "שלח לי קוד למייל" עם המייל של חשבון ה-Bambu.') };
    if (!r.token) return { error: _t('ההתחברות נכשלה') };
    cloud.token = r.token;
    let email = '';
    try {
      const base = cloud.url('preference').replace(/\/v1\/.*/, '');
      const { json } = await cloud.req('GET', base + '/v1/user-service/my/profile');
      email = json.account || json.email || '';
    } catch { }
    return finishLogin(cloud, email, r.token);
  } catch (e) { return { error: e.message }; }
}
async function verify({ step, code }) {
  const p = pending;
  if (!p) return { error: _t('צריך להתחיל את ההתחברות מחדש') };
  try {
    const token = step === 'tfa' ? await p.cloud.loginTfa(p.tfaKey, code) : await p.cloud.loginCode(p.email, code);
    if (!token) return { error: _t('ההתחברות נכשלה') };
    return finishLogin(p.cloud, p.email, token);
  } catch (e) { return { error: e.message }; }
}

/* ---------------- the interface */
const publicState = () => {
  const c = cfg();
  return {
    version: VERSION, platform: 'android', lang: c.options.lang, library: 'PrintLog', libraryInternal: true, mode: c.mode, archiveDir: '',
    cloud: c.cloud ? { email: c.cloud.email, region: c.cloud.region, loggedIn: !!c.cloud.token, ...(c.cloud.demo ? { demo: true } : {}) } : null,
    printers: c.printers.map((p) => ({ serial: p.serial, name: p.name, model: p.model, ip: '', access_code: '' })),
    options: { ...c.options },
  };
};
const LIB = { path: 'PrintLog', name: 'Bambu Cloud', internal: true };
/* ---------------- live status + printer screen: Bambu Cloud MQTT over WebSocket, only while the app is open */
let live = null, liveKey = '', liveDemo = false;
function ensureLive() {
  const c = cfg();
  if (!out || c.mode !== 'cloud' || !c.cloud || !c.cloud.token || !c.cloud.user || document.hidden) return;
  // a settings save (language, interval…) keeps the running connection
  const key = [c.cloud.region, c.cloud.user, c.cloud.token, (c.printers || []).map((p) => p.serial + ':' + p.name).join(',')].join('|');
  if (live && liveKey === key) return;
  const demo = isDemo(c);
  if (live && liveDemo !== demo) { live.stop(); live = null; } // the demo has its own (made-up) broker
  liveKey = key; liveDemo = demo;
  out.helper.started = nowIso(); // the pill says "connecting" for the first moments
  if (live) live.restart(c, out); else live = liveMobile.startLive({ cfg: c, out, onWrite: () => writeOut(), testBase: demo ? '' : TEST_BASE, ...(demo ? { WebSocket: DemoSocket } : {}) });
}
// closed (app in the background, sync off, signed out): the printers no longer show a stale "printing 42%"
async function stopLive(forget) {
  if (live) live.stop();
  liveKey = '';
  if (forget) live = null;
  if (out) { for (const p of Object.values(out.printers || {})) p.conn = 'offline'; await writeOut(); }
}
// a download cut off by the app being closed leaves a partial file: removed at the next start
async function cleanParts() {
  if (!IS_NATIVE) return;
  for (const d of ['models', NL]) {
    try { for (const f of (await Filesystem.readdir({ path: d, directory: FSD })).files) if (f.name.startsWith('.part-')) await Filesystem.deleteFile({ path: d + '/' + f.name, directory: FSD }).catch(() => {}); } catch { }
  }
}
async function start() { await tokenReady; cleanParts(); if (cfg().library) { await openOut(); loopHistory(); ensureLive(); } }
const started = start();

/* ---------------- STL/3MF from the device: the system file picker, and "Open with" / Share from other apps */
// On the phone the native DeviceFiles plugin copies them into files/library/ (no storage permission: the
// picker and the share grant give access to each file). In a desktop browser (development / tests) they go
// to the IndexedDB library root, with the same naming.
const DeviceFiles = registerPlugin('DeviceFiles');
const VideoShare = registerPlugin('VideoShare'); // see VideoSharePlugin.java
const isModelName = (n) => /\.(stl|3mf)$/i.test(n);
const cleanName = (n) => String(n || '').split(/[\\/]/).pop().replace(/[\x00-\x1f:*?"<>|]+/g, ' ').replace(/^[.\s]+/, '').trim();
const okName = (n) => isModelName(cleanName(n));
// at most max UTF-8 bytes, never half a character
const utf8Cut = (s, max) => { const te = new TextEncoder(); let out = '', n = 0; for (const ch of s) { n += te.encode(ch).length; if (n > max) break; out += ch; } return out; };
const sameBytes = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
async function importBytes(name, u) {
  const clean = cleanName(name);
  const m = clean.match(/(\.gcode\.3mf|\.stl|\.3mf)$/i);
  const ext = m[0], base = utf8Cut(clean.slice(0, -ext.length).trim(), 200).trim() || 'model';
  // "name (2).stl" when the name is taken; only a byte-identical file is the same file, kept once
  let f = base + ext, existed = false;
  for (let i = 2; ; i++) {
    const st = await vfs.stat(f);
    if (!st) { await vfs.write(f, u); break; }
    if (!st.dir && st.size === u.length && sameBytes(new Uint8Array(await vfs.read(f)), u)) { existed = true; break; }
    f = `${base} (${i})${ext}`;
  }
  return { path: f, name: clean, size: u.length, ...(existed ? { existed: true } : {}) };
}
// { name, get: () => bytes } → { files, skipped: not STL / 3MF, failed: could not be read or saved }
async function importList(list) {
  const r = { files: [], skipped: [], failed: [] };
  for (const f of list) {
    if (!okName(f.name)) { r.skipped.push(f.name); continue; }
    try { r.files.push(await importBytes(f.name, await f.get())); } catch { r.failed.push(f.name); }
  }
  return r;
}
const norm = (r) => ({ files: (r && r.files) || [], skipped: (r && r.skipped) || [], failed: (r && r.failed) || [] });
const openCbs = [];
let openWaiting = [];
const emitOpen = (ev) => {
  ev = norm(ev);
  if (!(ev.files.length || ev.skipped.length || ev.failed.length)) return;
  if (!openCbs.length) { openWaiting.push(ev); return; }
  for (const cb of openCbs) { try { cb(ev); } catch { } }
};
// native: the listener first, then whatever came before it (the file that started the app); the plugin
// hands each file over once, either as an event or from takePending
if (IS_NATIVE) (async () => { try { await DeviceFiles.addListener('open', emitOpen); emitOpen(await DeviceFiles.takePending()); } catch { } })();
let pickInput = null;
function browserPick() {
  if (!pickInput) {
    pickInput = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: '.stl,.3mf', id: 'devicefiles-input' });
    pickInput.style.display = 'none';
    document.body.appendChild(pickInput);
  }
  const inp = pickInput;
  inp.value = '';
  return new Promise((res) => {
    const done = async () => {
      inp.onchange = inp.oncancel = null;
      res(await importList([...(inp.files || [])].map((f) => ({ name: f.name, get: async () => new Uint8Array(await f.arrayBuffer()) }))));
    };
    inp.onchange = done;
    inp.oncancel = () => { inp.onchange = inp.oncancel = null; res(norm()); };
    inp.click(); // still inside the click that called pick()
  });
}
const toU8 = (b) => (b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : typeof b === 'string' ? toBytes(b) : Uint8Array.from(b || []));
const deviceFiles = {
  pick: async () => {
    if (!IS_NATIVE) return browserPick();
    return norm(await DeviceFiles.pick());
  },
  onOpen: (cb) => {
    openCbs.push(cb);
    const w = openWaiting; openWaiting = [];
    for (const ev of w) { try { cb(ev); } catch { } }
  },
  // tests only: as if these files ({ name, bytes }: Uint8Array, ArrayBuffer, number array or base64) were shared to the app
  ...(TEST_BASE ? { _testOpen: async (list) => {
    const ev = await importList((list || []).map((f) => ({ name: f.name, get: async () => toU8(f.bytes) })));
    emitOpen(ev);
    return ev;
  } } : {}),
};

window.shelfNative = {
  mobile: true, // the UI hides folders, LAN, camera, Google Drive and desktop-only options
  lang: cfg().options.lang,
  fs: vfs,
  deviceFiles,
  gdrive: { status: async () => ({ available: false, connected: false, email: '' }) },
  getLibrary: async () => { await started; return cfg().library ? LIB : null; },
  // { files: true }: only open 3D files, no account; nothing goes to Bambu until signing in
  useCloud: async (o) => {
    await started;
    const c = cfg();
    c.library = true;
    if (!(o && o.files) && c.mode === 'off' && c.cloud && c.cloud.token) c.mode = 'cloud';
    await saveCfg(c);
    if (!out) await openOut();
    if (o && o.files) return LIB;
    loopHistory();
    ensureLive();
    return LIB;
  },
  sync: {
    getState: async () => { await started; return publicState(); },
    setConfig: async (patch) => {
      await started;
      const c = cfg();
      if (patch.mode) c.mode = patch.mode === 'off' ? 'off' : 'cloud';
      if (patch.options) {
        // keep only what the phone uses (the settings screen also sends desktop options it hides here)
        const { openAtLogin, closeToTray, timelapse, timelapseDelete, autoMatch, autoUpdate, ...o } = patch.options;
        c.options = { ...c.options, ...o };
        if (o.lang) i18n.setLang(o.lang);
      }
      await saveCfg(c);
      if (out) { out.helper.mode = c.mode; loopHistory(); }
      if (c.mode === 'off') await stopLive(); else ensureLive();
      if (c.options.autoModels === false) queue.length = 0;
      return publicState();
    },
    login: async (a) => { await started; return login(a); },
    ...(IS_NATIVE ? { loginWeb: async (a) => { await started; return loginWeb(a); } } : {}),
    demo: async () => { await started; return loginDemo(); },
    verify: (a) => verify(a),
    logout: async () => {
      const c = cfg();
      const demo = isDemo(c);
      if (demo) { delete c.cloud; c.printers = []; } else if (c.cloud) delete c.cloud.token;
      await secret.set('');
      await saveCfg(c);
      clearTimeout(timer);
      await stopLive(true);
      if (demo) await dropDemo(); else if (out) { out.printers = {}; await writeOut(); }
      return publicState();
    },
    syncNow: async () => { await started; return loopHistory(); },
    printer: async (serial) => (live ? live.printer(serial) : null),
    fetchModel: async (key) => {
      try {
        if (!inflight.has(key)) inflight.set(key, doFetchModel(key).finally(() => inflight.delete(key)));
        return { ok: true, ...(await inflight.get(key)) };
      } catch (e) { return { ok: false, error: e.message }; }
    },
    modelsSize: async () => (await tx('readonly', (st) => req(st.getAll(under('.shelf/models'))))).reduce((a, v) => a + (v.size || 0), 0) + (IS_NATIVE ? (await nlist('models')).reduce((a, f) => a + f.size, 0) : 0),
    onModel: (cb) => { modelListeners.push(cb); },
    ...(STREAM || !IS_NATIVE ? { prefetch: async (keys) => {
      await started;
      if (cfg().options.autoModels === false) return 0;
      for (const k of keys) if (!queue.includes(k)) queue.push(k);
      runQueue();
      return queue.length;
    } } : {}),
  },
  // links open in the phone's browser (Capacitor hands any outside address to Android)
  // "My MakerWorld models": the same code as the desktop (app/makerworld.js), its requests over native HTTP.
  // Demo mode never sends the made-up token: only a profile link pasted in settings is looked up.
  makerworld: {
    mine: async (o) => {
      await started;
      const c = cfg();
      const use = isDemo(c) ? { ...c, cloud: undefined } : c;
      return makerworld.mine(use, { refresh: !!(o && o.refresh), fetchImpl: (u, x = {}) => nativeFetch(u, { ...x, signal: undefined, timeout: 15000 }) });
    },
  },
  // the assembly animation: saved to the phone (Movies/PrintLog) and offered to the share sheet; in a desktop
  // browser (development / tests) it's downloaded. -> { ok, gallery } | { canceled: true }
  saveVideo: async (name, bytes, ext) => {
    const mime = ext === 'mp4' ? 'video/mp4' : 'video/webm';
    if (!IS_NATIVE) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
      a.download = `${name}.${ext}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      return { ok: true, downloaded: true };
    }
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    const r = await VideoShare.save({ name, mime, data: btoa(bin), share: true });
    return { ok: true, gallery: !!r.gallery };
  },
  openUrl: async (url) => { if (/^https:\/\/(github\.com|e\.bambulab\.com|makerworld\.com|makerworld\.com\.cn)\//.test(url)) window.location.href = url; },
  onSync: (cb) => { syncListeners.push(cb); },
};
