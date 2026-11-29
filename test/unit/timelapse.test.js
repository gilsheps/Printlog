// Timelapse matching (app/timelapse.js): the whole print window, exactly one hit links, never a guess.
// Runs in a fixed time zone with daylight saving so the DST case means the same on every machine.
process.env.TZ = 'Europe/Berlin';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ftp = require('basic-ftp');
const T = require('../../app/timelapse.js');
const { fileTime, matchVideo, matchPrint, hits, rematch, setLink, copyToModelFolder, syncPrinter, listVideos, DIRS } = T;

const MIN = 60000, HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const name = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return `video_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.mp4`; };
const vid = (ms) => ({ name: name(ms), t: fileTime(name(ms)) });
const cloud = (key, s, minutes, extra = {}) => ({ key, source: 'cloud', serial: 'S1', title: key, start: iso(s), end: iso(s + minutes * MIN), result: 'ok', ...extra });

// file names: local time of this computer
const t0 = fileTime('video_2026-10-31_13-59-12.mp4');
assert.strictEqual(t0, new Date(2026, 9, 31, 13, 59, 12).getTime());
assert.strictEqual(fileTime('random.mp4'), null);
assert.ok(DIRS.includes('/usb/timelapse') && DIRS.includes('/timelapse') && DIRS.includes('/sdcard/timelapse'), 'H2 USB folder listed');

const base = Date.UTC(2026, 10, 10, 8, 0, 0); // 10 Nov 2026 08:00 UTC
const A = cloud('a', base, 120); // 08:00 - 10:00
const B = cloud('b', base + 4 * HOUR, 60); // 12:00 - 13:00
const C = cloud('c', base, 120, { serial: 'S2' }); // other printer, same time
const prints = [A, B, C];

// inside the window (start .. end): the print, also the middle and the end of a long print
assert.strictEqual(matchVideo(prints, 'S1', vid(base + 30 * MIN)).print, A);
assert.strictEqual(matchVideo(prints, 'S1', vid(base + 119 * MIN)).print, A);
assert.strictEqual(matchPrint(prints, 'S1', vid(base + 30 * MIN)), A, 'old helper still answers');
// window edges: 10 minutes before the start / after the end are in, one more minute is out
assert.strictEqual(matchVideo(prints, 'S1', vid(base - 10 * MIN)).print, A, 'start - 10 min');
assert.strictEqual(matchVideo(prints, 'S1', vid(base + 130 * MIN)).print, A, 'end + 10 min');
// (just outside: not linked; a one-hour clock error would explain it, so that is what gets reported)
assert.deepStrictEqual(matchVideo([A], 'S1', vid(base - 11 * MIN)), { reason: 'clock', offset: -1, hint: 'a' }, 'start - 11 min');
assert.deepStrictEqual(matchVideo([A], 'S1', vid(base + 131 * MIN)), { reason: 'clock', offset: 2, hint: 'a' }, 'end + 11 min (+1 h and +2 h both fit the 2 h print: the one nearest its start)');
assert.strictEqual(matchVideo(prints, 'S1', vid(base - 11 * MIN)).reason, 'none', 'shifts that fit two different prints: no suggestion');
// other printer: never
assert.strictEqual(matchVideo(prints, 'S3', vid(base + 30 * MIN)).reason, 'none');
assert.strictEqual(matchVideo([C], 'S1', vid(base + 30 * MIN)).reason, 'none', 'same time on another printer is no hit');
// none: between the two prints, and no whole-hour shift fits exactly one print
assert.deepStrictEqual(matchVideo(prints, 'S1', vid(base + 3 * HOUR)), { reason: 'none' }, 'never the nearest print');
assert.strictEqual(matchVideo(prints, 'S1', { name: 'x.mp4', t: null }).reason, 'none');

// several: one print ends at 10:00, the next starts at 10:05; a video at 10:03 fits both
const D = cloud('d', base + 125 * MIN, 30);
assert.strictEqual(matchVideo([A, D], 'S1', vid(base + 123 * MIN)).reason, 'several');
// already-linked neighbour stays a candidate: still "several", not the other one
const A2 = { ...A, timelapse: 'timelapse/S1_other.mp4' };
assert.strictEqual(matchVideo([A2, D], 'S1', vid(base + 123 * MIN)).reason, 'several', 'a print with a video still counts');
// the only fitting print already has a different video: not overwritten
const lk = matchVideo([A2], 'S1', vid(base + 30 * MIN));
assert.strictEqual(lk.reason, 'linked'); assert.strictEqual(lk.hint, 'a');
// its own video (seen again) is fine
const own = vid(base + 30 * MIN);
assert.strictEqual(matchVideo([{ ...A, timelapse: 'timelapse/S1_' + own.name }], 'S1', own).print.key, 'a');

// a cloud record and a live record of the same print (not merged): the cloud's times win, no "several"
const L = { key: 'live-S1-1', source: 'lan-live', serial: 'S1', title: 'a', start: iso(base + 2 * MIN), end: iso(base + 6 * HOUR), result: 'ok' };
assert.strictEqual(matchVideo([A, L], 'S1', vid(base + 30 * MIN)).print, A);
// a live record whose end came late (computer asleep): bounded by the next print's start
const L2 = { key: 'live-S1-2', source: 'lan-live', serial: 'S1', title: 'x', start: iso(base), end: iso(base + 10 * HOUR), result: 'ok' };
const N = cloud('n', base + 3 * HOUR, 30);
assert.strictEqual(matchVideo([L2, N], 'S1', vid(base + 3 * HOUR + 5 * MIN)).print, N, 'late live end does not swallow the next print');
assert.strictEqual(hits([L2, N], 'S1', base + 3 * HOUR + 5 * MIN).length, 1);
// … and by its estimate when it has one
const L3 = { ...L2, key: 'live-S1-3', estMinutes: 60 };
assert.strictEqual(matchVideo([L3], 'S1', vid(base + 65 * MIN)).print.key, 'live-S1-3');
assert.strictEqual(matchVideo([L3], 'S1', vid(base + 80 * MIN)).print, undefined, 'past its estimate');

// DST: the night clocks go forward in Berlin (29 Mar 2026, 02:00 -> 03:00). A print 00:30-01:30 UTC
// (01:30 CET - 03:30 CEST); the printer names its video 03:20 local (= 01:20 UTC)
const dS = Date.UTC(2026, 2, 29, 0, 30);
const P = cloud('dst', dS, 60);
const dv = { name: 'video_2026-03-29_03-20-00.mp4', t: fileTime('video_2026-03-29_03-20-00.mp4') };
assert.strictEqual(dv.t, Date.UTC(2026, 2, 29, 1, 20), 'local summer time read right');
assert.strictEqual(matchVideo([P], 'S1', dv).print, P, 'DST night');
// and the night they go back (25 Oct 2026, 03:00 -> 02:00): 01:30 CEST = 23:30 UTC the day before
const fS = Date.UTC(2026, 9, 24, 23, 0);
const F = cloud('fall', fS, 50);
assert.strictEqual(matchVideo([F], 'S1', { name: 'v', t: fileTime('video_2026-10-25_01-30-00.mp4') }).print, F);

// printer clock +8 h (China time zone): no print at the file's time; one whole-hour shift fits one print.
// Reported as "clock" with the offset, never linked by itself.
const ck = matchVideo([B], 'S1', vid(base + 4 * HOUR + 8 * HOUR + 5 * MIN));
assert.deepStrictEqual(ck, { reason: 'clock', offset: 8, hint: 'b' });
const ck2 = matchVideo([B], 'S1', vid(base + 4 * HOUR - 3 * HOUR + 5 * MIN));
assert.strictEqual(ck2.offset, -3);
// a long print fits several neighbouring offsets: still one print, the offset nearest its start
const long = cloud('long', base, 300); // 08:00 - 13:00
const ck3 = matchVideo([long], 'S1', vid(base + 8 * HOUR + 20 * MIN));
assert.strictEqual(ck3.reason, 'clock'); assert.strictEqual(ck3.offset, 8); assert.strictEqual(ck3.hint, 'long');
// two prints that each fit a different shift: no suggestion
assert.strictEqual(matchVideo([A, B], 'S1', vid(base + 2 * HOUR + 30 * MIN + 6 * HOUR)).reason, 'none');

// stored unmatched videos are matched again when the history changes, and the user's choice is kept
const data = { prints: [A], timelapseUnmatched: [
  { serial: 'S1', ...vid(base + 4 * HOUR + 10 * MIN), reason: 'none' },
  { serial: 'S1', ...vid(base + 30 * MIN + 8 * HOUR), reason: 'none' },
] };
assert.strictEqual(rematch(data), 2, 'reasons brought up to date');
assert.strictEqual(data.timelapseUnmatched[1].reason, 'clock');
assert.strictEqual(data.timelapseUnmatched[0].link, undefined);
data.prints.push(B);
assert.ok(rematch(data) >= 1);
assert.strictEqual(data.timelapseUnmatched[0].link, 'b', 'the new print takes it');
assert.strictEqual(setLink(data, 'S1', data.timelapseUnmatched[1].name, 'a').ok, true);
assert.strictEqual(data.timelapseUnmatched[1].link, 'a');
assert.strictEqual(setLink(data, 'S1', data.timelapseUnmatched[1].name, 'c').ok, false, 'another printer\'s print');
assert.strictEqual(setLink(data, 'S1', 'nope.mp4', 'a').ok, false);
setLink(data, 'S1', data.timelapseUnmatched[1].name, '');
assert.strictEqual(data.timelapseUnmatched[1].ignored, true);
assert.strictEqual(rematch(data), 0, 'hidden and linked ones are left alone');

// D5: a copy under <library>/Timelapses/<model name>/ with the original name
const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-tl-'));
fs.mkdirSync(path.join(lib, '.shelf', 'timelapse'), { recursive: true });
fs.writeFileSync(path.join(lib, '.shelf', 'timelapse', 'S1_video_1.mp4'), 'abc');
const pc = { serial: 'S1', title: '0.2mm layer, 2 walls', design: 'Cable: clip / v2', timelapse: 'timelapse/S1_video_1.mp4', timelapseName: 'video_1.mp4' };
assert.strictEqual(copyToModelFolder(lib, pc), 'Timelapses/Cable clip v2/video_1.mp4');
assert.strictEqual(fs.readFileSync(path.join(lib, 'Timelapses', 'Cable clip v2', 'video_1.mp4'), 'utf8'), 'abc');
const pc2 = { serial: 'S2', title: 'Box.gcode.3mf', timelapse: 'timelapse/S1_video_1.mp4' };
assert.strictEqual(copyToModelFolder(lib, pc2), 'Timelapses/Box/S1_video_1.mp4', 'no design: the title, without the extension');

// listVideos: every folder, the same name once
(async () => {
  const fake = { list: async (d) => { if (d === '/timelapse') return [{ name: 'video_2026-01-01_10-00-00.mp4', isFile: true, size: 5 }, { name: 'thumbnail', isFile: false }];
    if (d === '/sdcard/timelapse') return [{ name: 'video_2026-01-01_10-00-00.mp4', isFile: true, size: 5 }];
    if (d === '/usb/timelapse') return [{ name: 'video_2026-02-02_10-00-00.avi', isFile: true, size: 7 }];
    throw new Error('550'); } };
  const vs = await listVideos(fake);
  assert.deepStrictEqual(vs.map((v) => v.dir + '/' + v.name), ['/timelapse/video_2026-01-01_10-00-00.mp4', '/usb/timelapse/video_2026-02-02_10-00-00.avi']);

  // syncPrinter against a fake FTPS client: links the one that fits, stores the other, deletes nothing
  const orig = { access: ftp.Client.prototype.access, list: ftp.Client.prototype.list, downloadTo: ftp.Client.prototype.downloadTo, remove: ftp.Client.prototype.remove, close: ftp.Client.prototype.close };
  const removed = [];
  const okName = name(base + 20 * MIN), offName = name(base + 3 * HOUR);
  Object.assign(ftp.Client.prototype, {
    access: async () => ({}), close() {},
    list: async (d) => (d === '/usb/timelapse' ? [{ name: okName, isFile: true, size: 4 }, { name: offName, isFile: true, size: 4 }] : []),
    downloadTo: async (w) => new Promise((res, rej) => w.end(Buffer.from('data'), (e) => (e ? rej(e) : res()))),
    remove: async (r) => { removed.push(r); },
  });
  const lib2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-tl2-'));
  const out = { data: { prints: [{ ...A, design: 'Vase' }] }, writes: 0, write() { this.writes++; } };
  const logs = [];
  const n = await syncPrinter({ printer: { serial: 'S1', name: 'H2S', ip: '127.0.0.1', access_code: 'fake' }, library: lib2, out, del: false, log: (m) => logs.push(m) });
  assert.strictEqual(n, 1, logs.join('\n'));
  assert.strictEqual(out.data.prints[0].timelapse, 'timelapse/S1_' + okName);
  assert.strictEqual(out.data.prints[0].timelapseCopy, 'Timelapses/Vase/' + okName);
  assert.ok(fs.existsSync(path.join(lib2, 'Timelapses', 'Vase', okName)));
  assert.strictEqual(out.data.timelapseUnmatched.length, 1);
  assert.strictEqual(out.data.timelapseUnmatched[0].name, offName);
  assert.strictEqual(out.data.timelapseUnmatched[0].reason, 'clock', 'one print, 3 h off: reported, not linked');
  assert.strictEqual(out.data.timelapseUnmatched[0].dir, '/usb/timelapse');
  assert.deepStrictEqual(removed, [], 'nothing removed from the printer');
  // second run: the stored video isn't looked at again, nothing downloaded twice
  const w0 = out.writes;
  assert.strictEqual(await syncPrinter({ printer: { serial: 'S1', name: 'H2S', ip: '127.0.0.1', access_code: 'fake' }, library: lib2, out, del: false, log: () => {} }), 0);
  assert.strictEqual(out.writes, w0, 'no change, no write');
  // the user links it by hand: downloaded on the next run
  setLink(out.data, 'S1', offName, 'a');
  out.data.prints[0].timelapse = ''; out.data.prints[0].timelapseCopy = '';
  assert.strictEqual(await syncPrinter({ printer: { serial: 'S1', name: 'H2S', ip: '127.0.0.1', access_code: 'fake' }, library: lib2, out, del: false, log: () => {} }), 1);
  assert.strictEqual(out.data.prints[0].timelapse, 'timelapse/S1_' + offName);
  assert.strictEqual(out.data.timelapseUnmatched.length, 0);
  Object.assign(ftp.Client.prototype, orig);

  // unreachable printer: no throw, nothing downloaded, only a log line
  const logs2 = [];
  const n2 = await syncPrinter({ printer: { serial: 'S1', name: 'P', ip: '127.0.0.1', access_code: 'x' }, library: os.tmpdir(), out: { data: { prints: [] }, write() {} }, del: false, log: (m) => logs2.push(m) });
  assert.strictEqual(n2, 0);
  assert.ok(logs2[0].includes('skipped'), logs2[0]);
  for (const d of [lib, lib2]) fs.rmSync(d, { recursive: true, force: true });
  console.log('timelapse ok');
})().catch((e) => { console.error(e); process.exit(1); });
