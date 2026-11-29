// Timelapse videos from the printer's storage (FTPS on the LAN, user "bblp" + access code).
// Bambu Cloud doesn't serve them, so this only runs for printers we can reach at home.
// Read-only toward the printer: it lists and downloads (the optional "delete after import" is the user's own setting).
// Any failure is logged and skipped: the cards simply have no video.
//
// Matching rule: a video belongs to the print whose time window holds the video's time (same printer,
// start - 10 min <= t <= end + 10 min). Exactly one such print links it; none or several leave it
// "unmatched" with a reason, stored in the history file (never a guess, never retried over FTPS).
// The printer's clock is not corrected automatically: when one whole-hour shift explains the video,
// the reason is "clock" with that offset, and the user links it by hand.
const fs = require('fs');
const path = require('path');
const ftp = require('basic-ftp');
const { access, guardedFile } = require('./printerfiles');
const { isLive, samePrint } = require('./bambu-cloud');

// SD card (P1 / A1 / X1 / P2S: the FTPS root or /sdcard) and the USB drive H2-series printers record to.
// Every folder is listed: a printer may have videos in more than one.
const DIRS = ['/timelapse', '/sdcard/timelapse', '/usb/timelapse'];
const VIDEO = /\.(mp4|avi)$/i;
const TOL = 10 * 60000; // tolerance around a print's window
const HOUR = 3600000;
const MAX_OFFSET = 14; // whole hours a printer clock can be off by (time zones -12..+14)
const MAX_UNMATCHED = 500;

// video_2026-10-31_13-59-12.mp4: written in the printer's own clock, read as this computer's local time
function fileTime(name) {
  const m = String(name || '').match(/(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
}

async function listVideos(client) {
  const out = [], names = new Set();
  for (const dir of DIRS) {
    let list;
    try { list = await client.list(dir); } catch { continue; } // the folder doesn't exist on this model
    for (const f of list) {
      if (!f.isFile || !VIDEO.test(f.name) || names.has(f.name)) continue; // the same card can show under two roots
      names.add(f.name);
      out.push({ dir, name: f.name, size: f.size, t: fileTime(f.name) });
    }
  }
  return out;
}

const startOf = (p) => Date.parse((p && p.start) || '') || 0;
const endOf = (p) => Date.parse((p && p.end) || '') || 0;

// [from, to] in ms for one print. Cloud records have reliable UTC start/end. A live (LAN) record's end can be
// late (the computer slept through the finish), so it is bounded by its estimate or the next print's start.
function windowOf(p, sameSerial) {
  const s = startOf(p);
  if (!s) return null;
  let e = endOf(p);
  if (isLive(p)) {
    const bounds = [e || Infinity];
    if (+p.estMinutes > 0) bounds.push(s + p.estMinutes * 60000);
    const next = sameSerial.map(startOf).filter((x) => x > s + 2 * TOL).sort((a, b) => a - b)[0];
    if (next) bounds.push(next);
    e = Math.min(...bounds);
    if (!isFinite(e)) e = s;
  }
  if (!e || e < s) e = s;
  return [s - TOL, e + TOL];
}

// the prints of this printer whose window holds time t (prints that already have a video included)
function hits(prints, serial, t) {
  const same = prints.filter((p) => p && p.serial === serial && p.result !== 'running');
  const h = same.filter((p) => { const w = windowOf(p, same); return w && t >= w[0] && t <= w[1]; });
  // the same print seen twice (a cloud record and a live record that weren't merged): the cloud's times win
  const cloud = h.filter((p) => !isLive(p));
  if (!cloud.length) return h;
  const overlaps = (c, p) => samePrint(c, p) || (startOf(p) <= (endOf(c) || startOf(c)) && (endOf(p) || startOf(p)) >= startOf(c));
  return [...cloud, ...h.filter((p) => isLive(p) && !cloud.some((c) => overlaps(c, p)))];
}

/**
 * Which print a video belongs to.
 * → { print } exactly one hit (and it has no other video yet)
 * → { reason: 'none' | 'several' | 'linked' | 'clock', offset?, hint? }
 *   'linked': the one print it fits already has another video; 'clock': no print fits, but shifting the
 *   printer's clock by `offset` whole hours (file time = real time + offset) fits exactly one print (`hint`).
 */
function matchVideo(prints, serial, v) {
  if (!v || v.t == null) return { reason: 'none' };
  const h = hits(prints, serial, v.t);
  if (h.length > 1) return { reason: 'several' };
  if (h.length === 1) {
    const p = h[0];
    if (p.timelapse && !String(p.timelapse).endsWith('/' + serial + '_' + v.name)) return { reason: 'linked', hint: p.key };
    return { print: p };
  }
  // no print at the printer's time: would a wrong clock (whole hours) explain it? Only report it, never apply it.
  const single = [];
  for (let k = -MAX_OFFSET; k <= MAX_OFFSET; k++) {
    if (!k) continue;
    const x = hits(prints, serial, v.t - k * HOUR);
    if (x.length === 1) single.push({ k, p: x[0] });
  }
  const keys = new Set(single.map((x) => x.p.key));
  // a long print fits several neighbouring offsets: still one print, so report the offset closest to its start
  if (keys.size !== 1) return { reason: 'none' };
  const best = single.reduce((a, b) => (Math.abs(v.t - b.k * HOUR - startOf(b.p)) < Math.abs(v.t - a.k * HOUR - startOf(a.p)) ? b : a));
  return { reason: 'clock', offset: best.k, hint: best.p.key };
}

// kept for older callers: the linked print or null
function matchPrint(prints, serial, v) { return matchVideo(prints, serial, v).print || null; }

const findPrint = (prints, key) => prints.find((p) => p && (p.key === key || (p.aliasKeys || []).includes(key)));

// check the stored unmatched videos again (the history changed): a video that now fits exactly one print is
// marked for import (downloaded the next time its printer is reachable). → number of entries that changed.
function rematch(data) {
  const um = data.timelapseUnmatched || [];
  let n = 0;
  for (const u of um) {
    if (u.link || u.ignored) continue;
    const m = matchVideo(data.prints || [], u.serial, u);
    if (m.print) { u.link = m.print.key; u.auto = true; n++; continue; }
    if (m.reason !== u.reason || m.offset !== u.offset || m.hint !== u.hint) {
      u.reason = m.reason;
      if (m.offset != null) u.offset = m.offset; else delete u.offset;
      if (m.hint) u.hint = m.hint; else delete u.hint;
      n++;
    }
  }
  return n;
}

// the user's choice for an unmatched video: link it to a print (key), or hide it (key '')
function setLink(data, serial, name, key) {
  const u = (data.timelapseUnmatched || []).find((x) => x.serial === serial && x.name === name);
  if (!u) return { ok: false, error: 'unknown' };
  if (!key) { u.ignored = true; delete u.link; return { ok: true }; }
  const p = findPrint(data.prints || [], key);
  if (!p || p.serial !== serial) return { ok: false, error: 'print' };
  u.link = p.key; u.manual = true; delete u.ignored;
  return { ok: true };
}

// a folder / file name that works on Mac and Windows
const safeName = (s) => String(s || '').replace(/\.(gcode\.)?3mf$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 100);
const folderName = (p) => safeName(p.design) || safeName(p.title) || 'Unknown';

// D5: a copy of a linked video in <library>/Timelapses/<model (design) name>/, under its original name.
// The app itself keeps playing the copy in .shelf/timelapse. → the copy's path (relative to the library) or ''
function copyToModelFolder(library, p, log = () => {}) {
  if (!p.timelapse || p.timelapseCopy) return p.timelapseCopy || '';
  const src = path.join(library, '.shelf', ...String(p.timelapse).split('/'));
  try {
    const size = fs.statSync(src).size;
    const orig = String(p.timelapseName || path.basename(src).replace(new RegExp('^' + String(p.serial || '').replace(/[^\w-]/g, '') + '_'), ''));
    const dir = path.join(library, 'Timelapses', folderName(p));
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(orig), base = orig.slice(0, orig.length - ext.length);
    let dst = path.join(dir, orig);
    for (let i = 2; fs.existsSync(dst) && fs.statSync(dst).size !== size; i++) dst = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
    p.timelapseCopy = path.relative(library, dst).split(path.sep).join('/');
    return p.timelapseCopy;
  } catch (e) { log(`timelapse: copy to the Timelapses folder failed (${e.message})`); return ''; }
}
// every linked video gets its copy (also the ones linked before the folders existed). → number copied
function copyAll(out, library, log) {
  let n = 0;
  for (const p of out.data.prints || []) if (p.timelapse && !p.timelapseCopy && copyToModelFolder(library, p, log)) n++;
  return n;
}

/**
 * Download new timelapses of one printer into <library>/.shelf/timelapse and link them to their prints.
 * opts: { printer: {serial, name, ip, access_code}, library, out, del, log }
 */
async function syncPrinter({ printer, library, out, del, log }) {
  const client = new ftp.Client(30000);
  let got = 0, blocked = false, changed = 0;
  const seen = new Set(out.data.timelapseSeen || []);
  const um = (out.data.timelapseUnmatched = out.data.timelapseUnmatched || []);
  changed += rematch(out.data);
  try {
    await client.access(access(printer)); // same FTPS options as the print files (incl. the data-channel fix)
    const vids = await listVideos(client);
    const dir = path.join(library, '.shelf', 'timelapse');
    for (const v of vids) {
      const id = `${printer.serial}/${v.name}`;
      if (seen.has(id)) continue;
      const ui = um.findIndex((x) => x.serial === printer.serial && x.name === v.name);
      let p = null;
      if (ui >= 0) {
        const u = um[ui];
        if (!u.link) continue; // unmatched: waits for the history or the user, not for another FTPS round
        p = findPrint(out.data.prints, u.link);
        if (!p) { delete u.link; changed++; continue; }
      } else {
        const m = matchVideo(out.data.prints, printer.serial, v);
        if (!m.print) {
          um.push({ serial: printer.serial, printer: printer.name || '', name: v.name, dir: v.dir, size: v.size || 0, t: v.t, reason: m.reason, ...(m.offset != null ? { offset: m.offset } : {}), ...(m.hint ? { hint: m.hint } : {}), at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') });
          changed++;
          log(`timelapse: ${printer.name} ${v.name} not linked (${m.reason}${m.offset != null ? ` ${m.offset > 0 ? '+' : ''}${m.offset} h` : ''})`);
          continue;
        }
        p = m.print;
      }
      fs.mkdirSync(dir, { recursive: true });
      const name = `${printer.serial}_${v.name}`;
      const dst = path.join(dir, name);
      const part = dst + '.part';
      // the printer may serve a blanked copy (stops at the first bytes): never link it, never delete the original for it
      try { await client.downloadTo(guardedFile(part), `${v.dir}/${v.name}`); } catch (err) {
        try { fs.unlinkSync(part); } catch { }
        if (err.blanked) {
          (out.data.storageBlocked = out.data.storageBlocked || {})[printer.serial] = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
          log(`timelapse: ${printer.name} serves blanked files (its firmware blocks LAN downloads), skipped`);
          blocked = true;
          break;
        }
        throw err;
      }
      if (v.size && fs.statSync(part).size !== v.size) { fs.unlinkSync(part); throw new Error(`${v.name}: incomplete download`); }
      fs.renameSync(part, dst);
      p.timelapse = 'timelapse/' + name;
      p.timelapseName = v.name;
      const at = um.findIndex((x) => x.serial === printer.serial && x.name === v.name);
      if (at >= 0) um.splice(at, 1);
      copyToModelFolder(library, p, log);
      seen.add(id);
      got++;
      log(`timelapse: ${printer.name} ${v.name} -> ${p.title || p.key}`);
      if (del) {
        try { await client.remove(`${v.dir}/${v.name}`); log(`timelapse: deleted ${v.name} from the printer`); } catch (e) { log(`timelapse: delete failed (${e.message})`); }
      }
    }
  } catch (e) {
    log(`timelapse: ${printer.name} skipped (${e.message})`);
  } finally {
    // what was linked (and maybe deleted on the printer) is saved even when a later video failed
    out.data.timelapseSeen = [...seen].slice(-2000);
    if (um.length > MAX_UNMATCHED) um.splice(0, um.length - MAX_UNMATCHED);
    if (got || blocked || changed) out.write();
    client.close();
  }
  return got;
}

module.exports = { DIRS, TOL, syncPrinter, listVideos, fileTime, windowOf, hits, matchVideo, matchPrint, rematch, setLink, copyToModelFolder, copyAll, folderName };
