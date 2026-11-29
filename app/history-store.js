// The print history file, <library>/.shelf/printer-sync.json, encrypted at rest.
// AES-256-GCM with a random key. The key is kept in userData, wrapped with Electron safeStorage
// (macOS Keychain / Windows DPAPI), never in the library folder. Only the main process uses this
// module: the window gets the history over IPC. Covers, models and timelapses stay plain files.
//   - a plain file (older versions) is read and rewritten encrypted
//   - safeStorage unavailable and no key yet: the file stays plain (logged once)
//   - the key file exists but can't be unwrapped now (Deny on the Keychain prompt, a locked keyring):
//     'locked'. Nothing is set aside, the key is never replaced, the history is read-only and the next
//     start tries again. Only the user replaces the key (newKey)
//   - a file that can't be opened with this computer's key (another computer, reinstall, key gone):
//     set aside as printer-sync.json.unreadable-<date>-<random>, never overwritten; the history starts
//     fresh and is pulled from Bambu Cloud again. A kept old key that opens it later offers a restore
//   - set aside again and again (two computers with their own keys sharing one library): 'conflict',
//     read-only and told once, instead of a new set-aside on every start
//   - setting aside fails (rename refused): 'stuck', read-only
//   - write() never replaces an existing file it can't open with the current key
// Also: the retention cut (3 / 6 / 12 months / everything) and the plain JSON / CSV export.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'printer-sync.json';
const KEY_FILE = 'history-key.json';
const MAGIC = Buffer.from('PLHIST1\n'); // 8 bytes, then iv (12) + tag (16) + ciphertext
const IV = 12, TAG = 16;
const RETENTION = [3, 6, 12, 0]; // months; 0 = everything

const historyFile = (library) => path.join(library, '.shelf', FILE);
// 2026-11-29T10-05-00Z: safe in a file name on Windows too
const stamp = (d = new Date()) => d.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
const isEncrypted = (buf) => !!buf && buf.length >= MAGIC.length + IV + TAG && buf.subarray(0, MAGIC.length).equals(MAGIC);

function encrypt(key, text) {
  const iv = crypto.randomBytes(IV);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(MAGIC);
  const body = Buffer.concat([c.update(Buffer.from(text, 'utf8')), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}
function decrypt(key, buf) {
  const o = MAGIC.length;
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(o, o + IV));
  d.setAAD(MAGIC);
  d.setAuthTag(buf.subarray(o + IV, o + IV + TAG));
  return Buffer.concat([d.update(buf.subarray(o + IV + TAG)), d.final()]).toString('utf8');
}

/* ---------------- retention */
// the moment `months` calendar months before `now` (day clamped: 31 May - 3 months = 28/29 Feb)
function cutoffFor(months, now = Date.now()) {
  if (!months) return null;
  const d = new Date(now);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}
// a record's date: its start (what the history shows), else its end; null = undated, always kept
function recordTime(p) {
  for (const s of [p && p.start, p && p.end]) { const t = Date.parse(s || ''); if (!isNaN(t)) return t; }
  return null;
}
const isOld = (p, cut) => cut != null && recordTime(p) != null && recordTime(p) < cut;
const countOld = (prints, months, now) => { const cut = cutoffFor(months, now); return (prints || []).filter((p) => isOld(p, cut)).length; };
// remove records older than the period from data.prints (in place) → the removed records
function prune(data, months, now) {
  const cut = cutoffFor(months, now);
  if (cut == null || !data || !Array.isArray(data.prints)) return [];
  const removed = [], kept = [];
  for (const p of data.prints) (isOld(p, cut) ? removed : kept).push(p);
  if (removed.length) data.prints = kept;
  return removed;
}
// delete the cover images of removed records that no kept record still uses. Only files in .shelf/covers;
// model files (.shelf/models) and timelapses are never touched.
function removeCovers(library, removed, kept) {
  const used = new Set((kept || []).map((p) => p.coverFile).filter(Boolean));
  let n = 0;
  for (const f of new Set((removed || []).map((p) => p.coverFile).filter(Boolean))) {
    if (used.has(f) || !/^covers\/[^/\\]+$/.test(f) || f.includes('..')) continue;
    try { fs.unlinkSync(path.join(library, '.shelf', 'covers', f.slice(7))); n++; } catch { }
  }
  return n;
}

// options.historyMonthsAuto: the period was set by a new install (3 months), not chosen by the user. When the
// history already holds older prints it becomes "everything" (0), so nothing is cut that the user didn't choose to
// cut. Changes options in place → true when it changed them.
function settleHistoryMonths(options, prints, now) {
  if (!options || !options.historyMonthsAuto) return false;
  if (!+options.historyMonths || !countOld(prints, +options.historyMonths, now)) return false;
  options.historyMonths = 0;
  delete options.historyMonthsAuto;
  return true;
}
// a settings patch from the window: the period changes only through history:setRetention (after the user
// confirmed the number of prints it removes), so these never pass
function stripHistoryOptions(options) {
  if (!options || typeof options !== 'object') return options;
  const { historyMonths, historyMonthsAuto, ...rest } = options;
  return rest;
}

/* ---------------- export (plain copies the user asked for) */
const exportJson = (data, now = new Date()) => ({ app: 'PrintLog', exported: now.toISOString(), prints: (data && data.prints) || [] });
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // a spreadsheet must not run it as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function toCsv(prints) {
  const rows = [['date', 'model', 'printer', 'status', 'minutes', 'grams']];
  for (const p of prints || []) rows.push([p.start || p.end || '', p.design || p.title || '', p.printer || '', p.result || '', p.minutes ?? '', p.grams ?? '']);
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; // BOM: Excel reads the Hebrew right
}

/* ---------------- the store */
const rand = () => crypto.randomBytes(3).toString('hex');
// a name for a file kept aside: two set-asides in the same second don't collide
const asideName = (file, what = 'unreadable') => `${file}.${what}-${stamp()}-${rand()}`;
const ASIDE_RE = /\.unreadable-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z/;
const CONFLICT_DAYS = 14, CONFLICT_COUNT = 2; // this many set-asides this recently: two computers, not bad luck
// write a file that only its owner can read: a leftover tmp (maybe with a wider mode) is removed first
function writePrivate(file, body) {
  const tmp = file + '.tmp';
  try { fs.unlinkSync(tmp); } catch { }
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try { fs.writeSync(fd, body); } finally { fs.closeSync(fd); }
  try { fs.chmodSync(tmp, 0o600); } catch { }
  fs.renameSync(tmp, file);
}
class ReadOnlyError extends Error { constructor(m) { super(m); this.code = 'HISTORY_READONLY'; } }

// userData: where the wrapped key lives; safeStorage: Electron's (or a fake in tests); null = always plain
function createHistoryStore({ userData, safeStorage, log = () => {} } = {}) {
  const keyFile = userData ? path.join(userData, KEY_FILE) : null;
  // keyState: null (not tried yet), 'ok', 'locked' (key file there, can't be unwrapped now), 'plain'
  let key = null, keyState = null, lockWhy = '', warned = false, reset = null;
  const told = new Set(); // problems already shown to the user by this store (once each)
  const known = new Map(); // file -> "mtime:size" when this store last read or wrote it with the current key
  const restoreCache = new Map(); // library -> restorable set-asides
  const available = () => { try { return !!(safeStorage && keyFile && safeStorage.isEncryptionAvailable()); } catch { return false; } };
  const unwrap = (f) => {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const k = Buffer.from(safeStorage.decryptString(Buffer.from(j.wrapped, 'base64')), 'base64');
    if (k.length !== 32) throw new Error('bad key length');
    return k;
  };
  const tell = (kind, extra = {}) => { if (told.has(kind)) return; told.add(kind); reset = { kind, at: new Date().toISOString(), ...extra }; };
  function lock(why) {
    keyState = 'locked'; lockWhy = why;
    log(`history: the key in userData can't be opened now (${why}); the history is read-only until the next start. The key is kept as it is`);
    tell('locked', { why });
  }
  // the history key: null when there is none (create=false), no OS encryption, or it's locked
  function loadKey(create) {
    if (key) return key;
    if (keyState === 'locked' || !safeStorage || !keyFile) return null;
    const exists = fs.existsSync(keyFile);
    if (!available()) {
      if (exists) { lock('OS encryption is not available right now'); return null; }
      if (!warned) { warned = true; log('history: OS encryption (safeStorage) is not available, the history file stays plain'); }
      keyState = 'plain';
      return null;
    }
    if (exists) {
      // a failure here may be passing (Deny on the Keychain prompt): never replace the key for it
      try { key = unwrap(keyFile); keyState = 'ok'; return key; } catch (e) { lock(e.message); return null; }
    }
    if (!create) return null;
    try {
      const k = crypto.randomBytes(32);
      const wrapped = safeStorage.encryptString(k.toString('base64')).toString('base64');
      fs.mkdirSync(userData, { recursive: true });
      writePrivate(keyFile, JSON.stringify({ v: 1, alg: 'aes-256-gcm', wrapped }));
      keyState = 'ok';
      return (key = k);
    } catch (e) {
      // the keychain said no (or userData isn't writable): keep the history plain rather than lose it
      if (!warned) { warned = true; log(`history: no key could be made (${e.message}), the history file stays plain`); }
      keyState = 'plain';
      return null;
    }
  }
  const statKey = (f) => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return null; } };
  const remember = (f) => { const k = statKey(f); if (k) known.set(f, k); };
  // recent set-asides in this .shelf folder (by the time in their names)
  function recentAsides(file, now = Date.now()) {
    let names = [];
    try { names = fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith(path.basename(file) + '.unreadable-')); } catch { }
    return names.filter((n) => {
      const m = ASIDE_RE.exec(n);
      const t = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : NaN;
      return !isNaN(t) && now - t < CONFLICT_DAYS * 864e5;
    }).length;
  }
  function setAside(file, why, { keyIssue = false, force = false } = {}) {
    if (keyIssue && !force && recentAsides(file) >= CONFLICT_COUNT) {
      log(`history: ${path.basename(file)} can't be opened with this computer's key again (${why}). It was set aside ${CONFLICT_COUNT}+ times lately, so another computer with its own key probably uses this library. Not setting it aside again; the history is read-only`);
      tell('conflict');
      return { data: null, state: 'conflict' };
    }
    const dest = asideName(file);
    try { fs.renameSync(file, dest); } catch (e) {
      log(`history: could not set the unreadable file aside (${e.message}); it is left as it is and the history is read-only`);
      tell('stuck', { error: e.message });
      return { data: null, state: 'stuck' };
    }
    known.delete(file);
    restoreCache.clear();
    reset = { kind: 'aside', name: path.basename(dest), at: new Date().toISOString(), why };
    log(`history: ${path.basename(file)} can't be opened (${why}); kept as ${path.basename(dest)}, starting fresh`);
    return { data: null, state: 'unreadable', setAside: dest };
  }
  // never replace a file this store can't open with the current key (it may be the only copy of the history)
  function guard(file, k) {
    let buf;
    try { buf = fs.readFileSync(file); } catch { return; } // nothing there
    if (!buf.length || known.get(file) === statKey(file)) return;
    if (isEncrypted(buf)) {
      if (!k) throw new ReadOnlyError(`${path.basename(file)} is encrypted and there is no key to open it here: not replacing it`);
      try { decrypt(k, buf); } catch { throw new ReadOnlyError(`${path.basename(file)} was encrypted with another key: not replacing it`); }
      return;
    }
    try { JSON.parse(buf.toString('utf8')); } catch { throw new ReadOnlyError(`${path.basename(file)} can't be read: not replacing it`); }
  }
  // write the history (encrypted when possible), atomically
  function write(file, data) {
    const k = loadKey(true);
    if (keyState === 'locked') throw new ReadOnlyError(`the history key can't be opened now (${lockWhy}): the history is read-only`);
    guard(file, k);
    const body = k ? encrypt(k, JSON.stringify(data)) : Buffer.from(JSON.stringify(data, null, 1));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writePrivate(file, body);
    remember(file);
    return k ? 'encrypted' : 'plain';
  }
  // → { data, state: 'missing' | 'encrypted' | 'plain' | 'unreadable' | 'locked' | 'conflict' | 'stuck' }
  function read(file, { migrate = true } = {}) {
    let buf;
    try { buf = fs.readFileSync(file); } catch { return { data: null, state: 'missing' }; }
    if (!buf.length) return { data: null, state: 'missing' };
    if (isEncrypted(buf)) {
      const k = loadKey(false);
      if (keyState === 'locked') return { data: null, state: 'locked' };
      if (!k) return setAside(file, 'no key on this computer', { keyIssue: true });
      let data;
      try { data = JSON.parse(decrypt(k, buf)); } catch { return setAside(file, 'wrong key or damaged', { keyIssue: true }); }
      remember(file);
      return { data, state: 'encrypted' };
    }
    let data;
    try { data = JSON.parse(buf.toString('utf8')); } catch { return setAside(file, 'damaged'); }
    if (!data || typeof data !== 'object') return setAside(file, 'damaged');
    remember(file);
    // a plain file from an older version: rewrite it encrypted (and drop an old plain leftover of a write)
    if (migrate && loadKey(true)) {
      try { write(file, data); log('history: plain history file rewritten encrypted'); } catch (e) { log(`history: encrypting the history failed (${e.message})`); }
      try { fs.unlinkSync(file + '.tmp'); } catch { }
    }
    return { data, state: 'plain' };
  }

  /* restore: a set-aside file that a key on this computer opens (the current one, or an old one kept
     as history-key.json.unreadable-* by older versions or by newKey) */
  function keptKeys() {
    const out = [];
    const k = loadKey(false);
    if (k) out.push(k);
    if (keyState === 'locked' || !available()) return out; // don't ask the keychain again after a Deny
    let names = [];
    try { names = fs.readdirSync(userData).filter((n) => n.startsWith(KEY_FILE + '.')); } catch { }
    for (const n of names.sort().reverse()) { try { out.push(unwrap(path.join(userData, n))); } catch { } }
    return out;
  }
  function openAside(file, keys) {
    const buf = fs.readFileSync(file);
    if (!isEncrypted(buf)) return null; // set aside as damaged: nothing to restore
    for (const k of keys) { try { const d = JSON.parse(decrypt(k, buf)); if (d && Array.isArray(d.prints)) return d; } catch { } }
    return null;
  }
  // → [{ name, prints }] newest first; cached until something is set aside or restored
  function restorable(library) {
    if (!library) return [];
    if (restoreCache.has(library)) return restoreCache.get(library);
    const dir = path.join(library, '.shelf');
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => n.startsWith(FILE + '.unreadable-')).sort().reverse(); } catch { }
    const keys = names.length ? keptKeys() : [];
    const list = [];
    for (const n of names) { try { const d = openAside(path.join(dir, n), keys); if (d) list.push({ name: n, prints: d.prints.length }); } catch { } }
    if (keyState !== 'locked') restoreCache.set(library, list);
    return list;
  }
  // bring a set-aside history back: merged with the current one (nothing in either is dropped), written with
  // the current key; the set-aside file is renamed .restored-* (kept). The caller asked the user first.
  function restore(library, name) {
    if (!/^printer-sync\.json\.unreadable-[\w-]+$/.test(String(name || ''))) throw new Error('not a set-aside history file');
    const file = historyFile(library);
    const src = path.join(path.dirname(file), name);
    const old = openAside(src, keptKeys());
    if (!old) throw new Error('this file does not open with a key on this computer');
    const cur = read(file, { migrate: false });
    if (['locked', 'conflict', 'stuck'].includes(cur.state)) throw new ReadOnlyError('the current history can\'t be opened: not replacing it');
    const merged = mergeHistory(old, cur.data);
    write(file, merged);
    try { fs.renameSync(src, asideName(file, 'restored')); } catch { }
    restoreCache.clear();
    log(`history: restored ${name} (${old.prints.length} record(s)), ${merged.prints.length} in the history now`);
    return { ok: true, prints: merged.prints.length, added: merged.prints.length - ((cur.data && cur.data.prints) || []).length };
  }
  return {
    read, write, restorable, restore,
    // the decrypted history of a library (null when there is none): for the app and the MCP connector's copy
    readLibrary: (library) => (library ? read(historyFile(library)).data : null),
    // a problem since the last call, shown to the user once: { kind: 'aside' | 'locked' | 'conflict' | 'stuck', ... }
    takeReset: () => { const r = reset; reset = null; return r; },
    keyState: () => keyState,
    // the user asked to try the keychain again
    retry: () => { if (keyState === 'locked') { keyState = null; lockWhy = ''; told.delete('locked'); } restoreCache.clear(); },
    // the user chose to replace a key that can't be opened: the old one is kept beside it (a restore may still use it)
    newKey: () => {
      if (keyFile && fs.existsSync(keyFile)) fs.renameSync(keyFile, asideName(keyFile));
      key = null; keyState = null; lockWhy = ''; told.clear(); known.clear(); restoreCache.clear();
      log('history: the user replaced the history key; the old one is kept beside it');
    },
    // the user chose to start a new history although the file was set aside lately (conflict)
    startFresh: (library) => { told.delete('conflict'); return setAside(historyFile(library), 'the user started a new history', { keyIssue: true, force: true }); },
  };
}
// a restored history merged with the current one: every record of both (the same print once, by key or alias)
function mergeHistory(old, cur) {
  const out = { ...(old || {}), ...(cur || {}) };
  const prints = ((old && old.prints) || []).slice();
  const keys = new Set();
  for (const p of prints) { keys.add(p.key); for (const a of p.aliasKeys || []) keys.add(a); }
  for (const p of (cur && cur.prints) || []) {
    if (keys.has(p.key) || (p.aliasKeys || []).some((a) => keys.has(a))) continue;
    prints.push(p); keys.add(p.key);
  }
  out.prints = prints;
  out.printers = { ...((old && old.printers) || {}), ...((cur && cur.printers) || {}) };
  const seen = [...((old && old.timelapseSeen) || []), ...((cur && cur.timelapseSeen) || [])];
  if (seen.length) out.timelapseSeen = [...new Set(seen)];
  delete out.idsVer; // re-read the cloud list once: the merged history may miss model ids
  return out;
}
// the export's two files: the .json the save dialog confirmed and a .csv beside it. A file the dialog did not
// confirm (the .csv, or the .json when the extension was added here) is never overwritten: " (2)", " (3)"...
function exportPaths(picked, exists = fs.existsSync) {
  const confirmed = /\.json$/i.test(picked);
  const base = picked.replace(/\.json$/i, '');
  const at = (n) => (n > 1 ? `${base} (${n})` : base);
  let n = 1;
  if (confirmed) {
    while (exists(at(n) + '.csv')) n++;
    return { json: picked, csv: at(n) + '.csv' };
  }
  while (exists(at(n) + '.json') || exists(at(n) + '.csv')) n++;
  return { json: at(n) + '.json', csv: at(n) + '.csv' };
}

module.exports = { createHistoryStore, settleHistoryMonths, stripHistoryOptions, mergeHistory, exportPaths, writePrivate, ReadOnlyError, historyFile, isEncrypted, encrypt, decrypt, cutoffFor, recordTime, countOld, prune, removeCovers, exportJson, toCsv, RETENTION, FILE, KEY_FILE, MAGIC };
