// The print history file, <library>/.shelf/printer-sync.json, encrypted at rest.
// AES-256-GCM with a random key. The key is kept in userData, wrapped with Electron safeStorage
// (macOS Keychain / Windows DPAPI), never in the library folder. Only the main process uses this
// module: the window gets the history over IPC. Covers, models and timelapses stay plain files.
//   - a plain file (older versions) is read and rewritten encrypted
//   - safeStorage unavailable: the file stays plain (logged once)
//   - a file that can't be opened (another computer, reinstall, key gone): set aside as
//     printer-sync.json.unreadable-<date>, never overwritten; the history starts fresh and is
//     pulled from Bambu Cloud again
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
// userData: where the wrapped key lives; safeStorage: Electron's (or a fake in tests); null = always plain
function createHistoryStore({ userData, safeStorage, log = () => {} } = {}) {
  const keyFile = userData ? path.join(userData, KEY_FILE) : null;
  let key = null, warned = false, reset = null;
  const available = () => { try { return !!(safeStorage && keyFile && safeStorage.isEncryptionAvailable()); } catch { return false; } };
  // the history key: null when there is none (create=false) or no OS encryption
  function loadKey(create) {
    if (key) return key;
    if (!available()) {
      if (!warned && safeStorage !== null) { warned = true; log('history: OS encryption (safeStorage) is not available, the history file stays plain'); }
      return null;
    }
    if (fs.existsSync(keyFile)) {
      try {
        const j = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
        const k = Buffer.from(safeStorage.decryptString(Buffer.from(j.wrapped, 'base64')), 'base64');
        if (k.length !== 32) throw new Error('bad key length');
        return (key = k);
      } catch (e) {
        log(`history: the key in userData can't be opened (${e.message})`);
        if (!create) return null;
        // a new key replaces it; the old one is kept beside it, so a set-aside file could still be opened
        try { fs.renameSync(keyFile, `${keyFile}.unreadable-${stamp()}`); } catch { }
      }
    }
    if (!create) return null;
    try {
      const k = crypto.randomBytes(32);
      const wrapped = safeStorage.encryptString(k.toString('base64')).toString('base64');
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(keyFile, JSON.stringify({ v: 1, alg: 'aes-256-gcm', wrapped }), { mode: 0o600 });
      return (key = k);
    } catch (e) {
      // the keychain said no (or userData isn't writable): keep the history plain rather than lose it
      if (!warned) { warned = true; log(`history: no key could be made (${e.message}), the history file stays plain`); }
      return null;
    }
  }
  function setAside(file, why) {
    const dest = `${file}.unreadable-${stamp()}`;
    try { fs.renameSync(file, dest); } catch (e) { log(`history: could not set the unreadable file aside (${e.message})`); return { data: null, state: 'unreadable', stuck: true }; }
    reset = { name: path.basename(dest), at: new Date().toISOString(), why };
    log(`history: ${path.basename(file)} can't be opened (${why}); kept as ${path.basename(dest)}, starting fresh`);
    return { data: null, state: 'unreadable', setAside: dest };
  }
  // write the history (encrypted when possible), atomically
  function write(file, data) {
    const k = loadKey(true);
    const body = k ? encrypt(k, JSON.stringify(data)) : Buffer.from(JSON.stringify(data, null, 1));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, file);
    return k ? 'encrypted' : 'plain';
  }
  // → { data, state: 'missing' | 'encrypted' | 'plain' | 'unreadable' }
  function read(file, { migrate = true } = {}) {
    let buf;
    try { buf = fs.readFileSync(file); } catch { return { data: null, state: 'missing' }; }
    if (!buf.length) return { data: null, state: 'missing' };
    if (isEncrypted(buf)) {
      const k = loadKey(false);
      if (!k) return setAside(file, 'no key on this computer');
      try { return { data: JSON.parse(decrypt(k, buf)), state: 'encrypted' }; } catch { return setAside(file, 'wrong key or damaged'); }
    }
    let data;
    try { data = JSON.parse(buf.toString('utf8')); } catch { return setAside(file, 'damaged'); }
    if (!data || typeof data !== 'object') return setAside(file, 'damaged');
    // a plain file from an older version: rewrite it encrypted (and drop an old plain leftover of a write)
    if (migrate && loadKey(true)) {
      try { write(file, data); log('history: plain history file rewritten encrypted'); } catch (e) { log(`history: encrypting the history failed (${e.message})`); }
      try { fs.unlinkSync(file + '.tmp'); } catch { }
    }
    return { data, state: 'plain' };
  }
  return {
    read, write,
    // the decrypted history of a library (null when there is none): for the app and, later, the MCP connector's copy
    readLibrary: (library) => (library ? read(historyFile(library)).data : null),
    // a file was set aside since the last call (shown to the user once)
    takeReset: () => { const r = reset; reset = null; return r; },
  };
}

module.exports = { createHistoryStore, historyFile, isEncrypted, encrypt, decrypt, cutoffFor, recordTime, countOld, prune, removeCovers, exportJson, toCsv, RETENTION, FILE, KEY_FILE, MAGIC };
