// Read-only data layer of PrintLog's MCP connector (app/mcp/server.js).
// It reads only two things:
//   1. <userData>/mcp.json, written by the app when the user turns the connector on: { enabled, library }
//   2. files under <library>/.shelf/ (the print history printer-sync.json and the timelapse folder)
// Never config.json (that is where the Bambu sign-in lives), never a write, never the network.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const HISTORY = 'printer-sync.json'; // same name as OUT_NAME in app/bambu-cloud.js
const VIDEO = /\.(mp4|avi)$/i;
const OFF_MSG = 'The PrintLog connector is off. Enable the connector in PrintLog settings (Settings > Claude connector), then try again.';

class ConnectorError extends Error {}

/* ---------------------------------------------------------------- where the app keeps mcp.json */
// Electron's userData folder of PrintLog. Its internal app name is "Model Shelf" (app/main.js keeps it for old settings).
function userDataDirs(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.PRINTLOG_USERDATA) return [env.PRINTLOG_USERDATA];
  const base = platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : platform === 'win32' ? (env.APPDATA || path.join(home, 'AppData', 'Roaming'))
      : (env.XDG_CONFIG_HOME || path.join(home, '.config'));
  return ['Model Shelf', 'PrintLog', 'printlog'].map((n) => path.join(base, n));
}

// { library } when the user turned the connector on, else a ConnectorError with a clear next step
function readConnector(env = process.env) {
  const file = env.PRINTLOG_MCP_CONFIG || userDataDirs(env).map((d) => path.join(d, 'mcp.json')).find((f) => fs.existsSync(f));
  let c = null;
  try { c = file && JSON.parse(fs.readFileSync(file, 'utf8')); } catch { c = null; }
  if (!c || c.enabled !== true) throw new ConnectorError(OFF_MSG);
  if (typeof c.library !== 'string' || !c.library) throw new ConnectorError('PrintLog has no models folder or cloud library yet. Open PrintLog, finish the setup, then turn the connector off and on again.');
  // the app's decrypted copy of the history (the library's history file is encrypted at rest)
  const history = typeof c.history === 'string' && c.history ? path.resolve(c.history) : '';
  return { library: path.resolve(c.library), history };
}

/* ---------------------------------------------------------------- the one place that reads the history */
// The app's decrypted copy (mcp.json "history", in userData) when there is one; else the library's file, which is
// only readable when it is plain (older versions, or no keychain). Nothing else in the connector touches history.
function readHistory(library, copy) {
  const file = copy || path.join(library, '.shelf', HISTORY);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { prints: [], printers: {}, timelapseUnmatched: [] };
    throw new ConnectorError(`PrintLog's print history could not be read (${e.code || e.message}).`);
  }
  let d;
  try { d = JSON.parse(raw); } catch { d = null; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new ConnectorError("PrintLog's print history is encrypted and PrintLog hasn't written the connector's copy yet. Open PrintLog once (or turn the connector off and on in its settings).");
  return {
    prints: Array.isArray(d.prints) ? d.prints.filter((p) => p && typeof p === 'object') : [],
    printers: d.printers && typeof d.printers === 'object' ? d.printers : {},
    // written by the timelapse matcher when a video fits no print (or several); absent in older versions
    timelapseUnmatched: Array.isArray(d.timelapseUnmatched) ? d.timelapseUnmatched : [],
  };
}

/* ---------------------------------------------------------------- never let a secret out */
// Keys that are, or may carry, a credential. Dropped at any depth, whatever the value.
const SECRET_KEY = /(token|secret|passw|pwd|access_?code|accesscode|credential|auth|cookie|session|api_?key|private|signature|bearer|dev_?id_?key|refresh)/i;
// Values that look like a credential even under an innocent key (JWT, long hex/base64 blobs)
const SECRET_VAL = /^(eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*|(bearer|basic)\s+\S+|[A-Za-z0-9+/_-]{120,}={0,2})$/i;
function clean(v, depth = 0) {
  if (depth > 12) return undefined;
  if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1)).filter((x) => x !== undefined);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (SECRET_KEY.test(k)) continue;
      const c = clean(x, depth + 1);
      if (c !== undefined) o[k] = c;
    }
    return o;
  }
  if (typeof v === 'string') {
    if (SECRET_VAL.test(v.trim())) return undefined;
    // signed download links carry their key in the query string: keep the address, drop the query
    if (/^https?:\/\/\S+\?/i.test(v)) return v.replace(/\?.*$/, '');
    return v;
  }
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
  return undefined;
}

/* ---------------------------------------------------------------- helpers */
const STATUS = { ok: 'succeeded', fail: 'failed', cancel: 'canceled' };
const statusOf = (p) => STATUS[p.result] || 'unknown';
const ids = (p) => [p.key, ...(Array.isArray(p.aliasKeys) ? p.aliasKeys : [])].filter(Boolean).map(String);
const findPrint = (h, id) => h.prints.find((p) => ids(p).includes(String(id || '').trim()));
const tlDir = (library) => path.join(library, '.shelf', 'timelapse');
// a regular file (not a symlink) whose real location, after any linked folders, is inside the timelapse folder
function realFileIn(dir, p) {
  try {
    if (!fs.lstatSync(p).isFile()) return false;
    return fs.realpathSync(p).startsWith(fs.realpathSync(dir) + path.sep);
  } catch { return false; }
}
// a print's linked timelapse -> absolute path, only when it is a file inside .shelf/timelapse that is on disk now
function timelapseFile(library, rel) {
  if (typeof rel !== 'string' || !rel) return null;
  const dir = tlDir(library);
  const p = path.resolve(library, '.shelf', ...rel.split('/').filter(Boolean));
  if (!p.startsWith(dir + path.sep) || !VIDEO.test(p)) return null;
  return realFileIn(dir, p) ? p : null;
}
function summary(p, library) {
  const s = {
    id: String(p.key || ''),
    model: p.design || p.title || '',
    title: p.title || '',
    printer: p.printer || '',
    printerModel: p.printerModel || '',
    start: p.start || null,
    end: p.end || null,
    status: statusOf(p),
  };
  if (p.plateName || p.plate) s.plate = p.plateName || p.plate;
  if (p.minutes) s.minutes = p.minutes;
  if (p.grams) s.grams = p.grams;
  if (Array.isArray(p.filaments) && p.filaments.length) s.filaments = p.filaments;
  if (p.timelapse) s.hasTimelapse = !!timelapseFile(library, p.timelapse);
  return clean(s);
}
// '2026-11-01' (a whole day) or an ISO time -> ms; end=true makes a bare date cover the whole day
function dayMs(s, end) {
  if (!s) return null;
  const t = Date.parse(s);
  if (isNaN(t)) throw new ConnectorError(`Not a date: ${String(s).slice(0, 40)} (use YYYY-MM-DD or an ISO time).`);
  return end && /^\d{4}-\d{2}-\d{2}$/.test(String(s).trim()) ? t + 86400000 - 1 : t;
}
const norm = (s) => String(s || '').toLowerCase();

/* ---------------------------------------------------------------- the four tools */
function listPrints(h, library, f = {}) {
  const from = dayMs(f.from, false), to = dayMs(f.to, true);
  const q = norm(f.model).trim();
  const want = f.status && f.status !== 'any' ? f.status : null;
  const hits = h.prints.filter((p) => {
    const t = Date.parse(p.start || '');
    if (from != null && !(t >= from)) return false;
    if (to != null && !(t <= to)) return false;
    if (want && statusOf(p) !== want) return false;
    if (q && ![p.title, p.design, p.plateName].some((x) => norm(x).includes(q))) return false;
    return true;
  }).sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')));
  const limit = Math.max(1, Math.min(1000, +f.limit || 100));
  return { total: hits.length, returned: Math.min(limit, hits.length), prints: hits.slice(0, limit).map((p) => summary(p, library)) };
}

function getPrint(h, library, id) {
  const p = findPrint(h, id);
  if (!p) throw new ConnectorError(`No print with id ${String(id).slice(0, 80)} in PrintLog's history. Use list_prints to find the id.`);
  const { key, aliasKeys, timelapse, result, ...rest } = p;
  const printer = h.printers[p.serial] || null;
  return clean({
    ...summary(p, library),
    otherIds: Array.isArray(aliasKeys) ? aliasKeys : undefined,
    timelapsePath: timelapseFile(library, timelapse),
    details: rest,
    printerInfo: printer ? { name: printer.name, model: printer.model } : undefined,
  });
}

function listTimelapses(h, library) {
  const linked = [], seen = new Set();
  for (const p of h.prints) {
    const f = timelapseFile(library, p.timelapse);
    if (!f || seen.has(f)) continue;
    seen.add(f);
    linked.push({ file: f, name: path.basename(f), print: { id: String(p.key || ''), model: p.design || p.title || '', printer: p.printer || '', start: p.start || null, end: p.end || null, status: statusOf(p) } });
  }
  // what the matcher recorded as unmatched (any shape it uses: strings or objects)
  const unmatched = [];
  for (const u of h.timelapseUnmatched) {
    const o = typeof u === 'string' ? { name: u } : u && typeof u === 'object' ? { ...u } : null;
    if (!o) continue;
    const rel = o.file || o.path || o.rel || o.timelapse || '';
    const local = timelapseFile(library, rel) || timelapseFile(library, 'timelapse/' + path.basename(String(rel || o.name || '')));
    if (local) seen.add(local);
    unmatched.push(clean({ ...o, file: local || undefined, onDisk: !!local }));
  }
  // videos in the timelapse folder that no print links to and the matcher didn't list
  let names = [];
  try { names = fs.readdirSync(tlDir(library)).filter((n) => VIDEO.test(n)); } catch { }
  for (const n of names.sort()) {
    const f = path.join(tlDir(library), n);
    if (seen.has(f)) continue;
    if (!realFileIn(tlDir(library), f)) continue;
    unmatched.push({ name: n, file: f, onDisk: true, reason: 'not linked to any print' });
  }
  return clean({ linked, unmatched, note: 'Timelapses exist only for printers PrintLog reaches on the home network (Bambu Cloud has none).' });
}

function getTimelapse(h, library, id) {
  const p = findPrint(h, id);
  if (!p) throw new ConnectorError(`No print with id ${String(id).slice(0, 80)} in PrintLog's history. Use list_prints to find the id.`);
  const f = timelapseFile(library, p.timelapse);
  if (!f) return { id: String(p.key), path: null, message: p.timelapse ? 'The linked timelapse is not on this computer any more.' : 'This print has no timelapse in PrintLog.' };
  const st = fs.statSync(f);
  return { id: String(p.key), path: f, bytes: st.size, modified: new Date(st.mtimeMs).toISOString() };
}

module.exports = { ConnectorError, OFF_MSG, userDataDirs, readConnector, readHistory, clean, listPrints, getPrint, listTimelapses, getTimelapse };
