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

// #5: two stored videos that both fit one new print: the first takes it, the second is 'linked', not a second link
{
  const d2 = { prints: [A], timelapseUnmatched: [
    { serial: 'S1', ...vid(base + 4 * HOUR + 5 * MIN), reason: 'none' },
    { serial: 'S1', ...vid(base + 4 * HOUR + 40 * MIN), reason: 'none' },
  ] };
  rematch(d2);
  d2.prints.push(B);
  assert.strictEqual(rematch(d2), 2);
  assert.strictEqual(d2.timelapseUnmatched[0].link, 'b');
  assert.strictEqual(d2.timelapseUnmatched[1].link, undefined, 'one print, one video');
  assert.strictEqual(d2.timelapseUnmatched[1].reason, 'linked');
  assert.strictEqual(d2.timelapseUnmatched[1].hint, 'b');
  assert.strictEqual(rematch(d2), 0, 'stable: nothing changes on the next round');
  // the waiting video counts for a fresh match too
  const tk = new Map([['b', 'S1/' + d2.timelapseUnmatched[0].name]]);
  assert.strictEqual(matchVideo([B], 'S1', vid(base + 4 * HOUR + 20 * MIN), tk).reason, 'linked');
  assert.strictEqual(matchVideo([B], 'S1', d2.timelapseUnmatched[0], tk).print, B, 'its own waiting video still matches');
  // a hidden video holds nothing
  d2.timelapseUnmatched[0].ignored = true; delete d2.timelapseUnmatched[0].link;
  assert.strictEqual(rematch(d2), 1);
  assert.strictEqual(d2.timelapseUnmatched[1].link, 'b');
}

// #11: printer-made names: only a plain video file name
for (const ok of ['video_2026-01-01_10-00-00.mp4', 'Timelapse (2) a-b.AVI']) assert.ok(T.safeVideoName(ok), ok);
for (const bad of ['../video.mp4', '..\\video.mp4', 'a/b.mp4', 'a\\b.mp4', 'x\u0001.mp4', 'x\n.mp4', 'a..b.mp4', '.mp4x', 'video.mp4.exe', '', null, 'C:video.mp4'])
  assert.ok(!T.safeVideoName(bad), JSON.stringify(bad));
// a bad stored name is not used for the copy (the shelf file's own name is), a path out of the shelf is refused
{
  const pe = { serial: 'S1', design: 'Evil', timelapse: 'timelapse/S1_video_1.mp4', timelapseName: '../../evil.mp4' };
  assert.strictEqual(copyToModelFolder(lib, pe), 'Timelapses/Evil/video_1.mp4');
  assert.ok(!fs.existsSync(path.join(lib, 'evil.mp4')) && !fs.existsSync(path.join(lib, '..', 'evil.mp4')));
  const po = { serial: 'S1', design: 'Out', timelapse: '../../outside.mp4' };
  assert.strictEqual(copyToModelFolder(lib, po), '');
  assert.strictEqual(po.timelapseCopyError.reason, 'bad video path');
}

// #12: Windows names, and a failed copy is not retried every round
assert.strictEqual(T.folderName({ design: 'CON' }), 'CON_');
assert.strictEqual(T.folderName({ design: 'nul' }), 'nul_');
assert.strictEqual(T.folderName({ design: 'com1.stl' }), 'com1_.stl');
assert.strictEqual(T.folderName({ design: 'LPT9' }), 'LPT9_');
assert.strictEqual(T.folderName({ design: 'COM10' }), 'COM10', 'not reserved');
assert.strictEqual(T.folderName({ design: 'Console' }), 'Console');
assert.strictEqual(T.folderName({ design: 'Box. . .' }), 'Box', 'no trailing dots or spaces');
assert.strictEqual(T.folderName({ design: '...' , title: 'T' }), 'T');
assert.ok(!/[. ]$/.test(T.folderName({ design: 'a'.repeat(99) + ' .b' })), 'cut to length leaves no trailing space/dot');
fs.writeFileSync(path.join(lib, '.shelf', 'timelapse', 'S1_aux.mp4'), 'xy');
assert.strictEqual(copyToModelFolder(lib, { serial: 'S1', design: 'Aux', timelapse: 'timelapse/S1_aux.mp4', timelapseName: 'aux.mp4' }), 'Timelapses/Aux_/aux_.mp4', 'reserved folder and file name');
{
  const pm = { serial: 'S1', design: 'Gone', timelapse: 'timelapse/S1_missing.mp4' };
  const outc = { data: { prints: [pm] } };
  const lg = [];
  assert.strictEqual(T.copyAll(outc, lib, (m) => lg.push(m)), 1, 'a new failure is a change (saved)');
  assert.strictEqual(pm.timelapseCopyError.reason, 'ENOENT');
  assert.strictEqual(pm.timelapseCopyError.video, 'timelapse/S1_missing.mp4');
  assert.strictEqual(T.copyAll(outc, lib, (m) => lg.push(m)), 0, 'not tried again');
  assert.strictEqual(lg.length, 1);
  // the file appears and the model name changes: tried again, and the error goes
  fs.writeFileSync(path.join(lib, '.shelf', 'timelapse', 'S1_missing.mp4'), 'z');
  pm.design = 'Back';
  assert.strictEqual(T.copyAll(outc, lib, () => {}), 1);
  assert.strictEqual(pm.timelapseCopy, 'Timelapses/Back/missing.mp4');
  assert.strictEqual(pm.timelapseCopyError, undefined);
}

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
  let listing = null; // null: the two videos below
  const okName = name(base + 20 * MIN), offName = name(base + 3 * HOUR);
  Object.assign(ftp.Client.prototype, {
    access: async () => ({}), close() {},
    list: async (d) => (d === '/usb/timelapse' ? (listing || [{ name: okName, isFile: true, size: 4 }, { name: offName, isFile: true, size: 4 }]) : []),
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

  const P1 = { serial: 'S1', name: 'H2S', ip: '127.0.0.1', access_code: 'fake' };
  const f = (n) => ({ name: n, isFile: true, size: 4 });
  // #5: an automatic link to a print that meanwhile has another video: not downloaded, not overwritten, back to 'linked'
  {
    const lib3 = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-tl3-'));
    const v1 = name(base + 4 * HOUR + 5 * MIN), v2 = name(base + 4 * HOUR + 40 * MIN), v3 = name(base + 4 * HOUR + 20 * MIN);
    const pb = { ...B, design: 'Bowl', timelapse: 'timelapse/S1_' + v1, timelapseName: v1, timelapseCopy: 'Timelapses/Bowl/' + v1 };
    const o3 = { data: { prints: [pb], timelapseUnmatched: [{ serial: 'S1', name: v2, dir: '/usb/timelapse', t: fileTime(v2), reason: 'none', link: 'b', auto: true }] }, writes: 0, write() { this.writes++; } };
    listing = [f(v2)];
    assert.strictEqual(await syncPrinter({ printer: P1, library: lib3, out: o3, del: false, log: () => {} }), 0);
    assert.strictEqual(pb.timelapse, 'timelapse/S1_' + v1, 'the first video stays');
    assert.strictEqual(pb.timelapseCopy, 'Timelapses/Bowl/' + v1);
    const u2 = o3.data.timelapseUnmatched[0];
    assert.strictEqual(u2.link, undefined); assert.strictEqual(u2.reason, 'linked'); assert.strictEqual(u2.hint, 'b');
    assert.ok(!fs.existsSync(path.join(lib3, '.shelf', 'timelapse', 'S1_' + v2)), 'not downloaded');
    const w3 = o3.writes;
    assert.strictEqual(await syncPrinter({ printer: P1, library: lib3, out: o3, del: false, log: () => {} }), 0);
    assert.strictEqual(o3.writes, w3, 'stable, no write');
    // a new video in the same print while another stored one waits for it: stored as 'linked'
    const pc3 = { ...B, key: 'b3', design: 'Cup' };
    const o4 = { data: { prints: [pc3], timelapseUnmatched: [{ serial: 'S1', name: v2, dir: '/usb/timelapse', t: fileTime(v2), reason: 'none', link: 'b3', auto: true }] }, write() {} };
    listing = [f(v3)];
    assert.strictEqual(await syncPrinter({ printer: P1, library: lib3, out: o4, del: false, log: () => {} }), 0);
    const u3 = o4.data.timelapseUnmatched.find((x) => x.name === v3);
    assert.strictEqual(u3.reason, 'linked'); assert.strictEqual(pc3.timelapse, undefined);
    // the user's own link replaces the video on purpose, and the model-folder copy is made again for it
    setLink(o3.data, 'S1', v2, 'b');
    listing = [f(v2)];
    assert.strictEqual(await syncPrinter({ printer: P1, library: lib3, out: o3, del: false, log: () => {} }), 1);
    assert.strictEqual(pb.timelapse, 'timelapse/S1_' + v2);
    assert.strictEqual(pb.timelapseName, v2);
    assert.strictEqual(pb.timelapseCopy, 'Timelapses/Bowl/' + v2, 'copy redone, not the stale one');
    assert.ok(fs.existsSync(path.join(lib3, 'Timelapses', 'Bowl', v2)));
    fs.rmSync(lib3, { recursive: true, force: true });
  }

  // #11: a name that could leave the folder is never downloaded nor stored
  {
    const lib4 = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-tl4-'));
    const o5 = { data: { prints: [{ ...A }] }, write() {} };
    const evil = '../' + name(base + 20 * MIN);
    listing = [f(evil), f('a\\' + name(base + 20 * MIN)), f('x\u0007.mp4')];
    assert.strictEqual(await syncPrinter({ printer: P1, library: lib4, out: o5, del: false, log: () => {} }), 0);
    assert.strictEqual((o5.data.timelapseUnmatched || []).length, 0);
    assert.strictEqual(o5.data.prints[0].timelapse, undefined);
    assert.ok(!fs.existsSync(path.join(lib4, '.shelf', name(base + 20 * MIN))));
    fs.rmSync(lib4, { recursive: true, force: true });
  }

  // #6: a full unmatched list: hidden ones go first, what goes is remembered, a quiet round writes nothing
  {
    const lib5 = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-tl5-'));
    const M = T.MAX_UNMATCHED;
    const old = Array.from({ length: M }, (_, i) => ({ serial: 'S1', name: `video_2025-01-01_00-00-${String(i % 60).padStart(2, '0')}_${i}.mp4`, t: null, reason: 'none', ...(i >= M - 2 ? { ignored: true } : {}) }));
    const hidden = old.slice(-2).map((u) => u.name);
    const o6 = { data: { prints: [], timelapseUnmatched: old.slice() }, writes: 0, write() { this.writes++; } };
    const fresh = [1, 2, 3].map((i) => `video_2025-02-0${i}_00-00-00.mp4`);
    listing = [...old.map((u) => f(u.name)), ...fresh.map(f)];
    await syncPrinter({ printer: P1, library: lib5, out: o6, del: false, log: () => {} });
    const names6 = o6.data.timelapseUnmatched.map((u) => u.name);
    assert.strictEqual(names6.length, M);
    for (const h of hidden) assert.ok(!names6.includes(h), 'hidden ones dropped first');
    assert.ok(!names6.includes(old[0].name), 'then the oldest');
    for (const n6 of fresh) assert.ok(names6.includes(n6));
    for (const h of [...hidden, old[0].name]) assert.ok(o6.data.timelapseSeen.includes('S1/' + h), 'dropped: remembered');
    const w6 = o6.writes;
    assert.ok(w6 >= 1);
    await syncPrinter({ printer: P1, library: lib5, out: o6, del: false, log: () => {} });
    assert.strictEqual(o6.writes, w6, 'nothing new: no write');
    assert.ok(!o6.data.timelapseUnmatched.some((u) => hidden.includes(u.name)), 'a hidden video does not come back');
    fs.rmSync(lib5, { recursive: true, force: true });
  }
  listing = null;
  Object.assign(ftp.Client.prototype, orig);

  // unreachable printer: no throw, nothing downloaded, only a log line
  const logs2 = [];
  const n2 = await syncPrinter({ printer: { serial: 'S1', name: 'P', ip: '127.0.0.1', access_code: 'x' }, library: os.tmpdir(), out: { data: { prints: [] }, write() {} }, del: false, log: (m) => logs2.push(m) });
  assert.strictEqual(n2, 0);
  assert.ok(logs2[0].includes('skipped'), logs2[0]);
  for (const d of [lib, lib2]) fs.rmSync(d, { recursive: true, force: true });
  console.log('timelapse ok');
})().catch((e) => { console.error(e); process.exit(1); });
