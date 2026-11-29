// app/history-store.js: the print history encrypted at rest (AES-256-GCM, key wrapped by safeStorage),
// the retention cut, and the plain export. A fake safeStorage stands in for the OS keychain; no real token anywhere.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hs = require('../../app/history-store.js');
const { Output } = require('../../app/engine.js');

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `printlog-hist-${n}-`));
// a fake safeStorage: "wraps" with a per-machine secret, like the OS keychain would
function fakeSafe(machine = 'mac-1', { available = true } = {}) {
  const calls = { enc: 0, dec: 0 };
  return {
    calls,
    isEncryptionAvailable: () => available,
    encryptString: (s) => { calls.enc++; return Buffer.from(`${machine}|${s}`); },
    decryptString: (b) => { calls.dec++; const t = b.toString(); if (!t.startsWith(machine + '|')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.'); return t.slice(machine.length + 1); },
  };
}
const sample = () => ({ schema: 1, helper: {}, printers: {}, prints: [
  { key: 'cloud-1', source: 'cloud', serial: 'S1', title: 'Benchy', design: 'Benchy', printer: 'X1C', result: 'ok', start: '2026-11-20T10:00:00Z', end: '2026-11-20T11:00:00Z', minutes: 60, grams: 12.5 },
] });
function setup(n, safe) {
  const ud = tmp(n + '-ud'), lib = tmp(n + '-lib');
  fs.mkdirSync(path.join(lib, '.shelf'));
  const logs = [];
  return { ud, lib, file: hs.historyFile(lib), logs, store: hs.createHistoryStore({ userData: ud, safeStorage: safe, log: (m) => logs.push(m) }) };
}

/* 1. encrypted round trip: not plain on disk, key outside the library, reads back the same */
{
  const t = setup('rt', fakeSafe());
  assert.strictEqual(t.store.write(t.file, sample()), 'encrypted');
  const raw = fs.readFileSync(t.file);
  assert(hs.isEncrypted(raw), 'file starts with the magic');
  assert(!raw.toString('utf8').includes('Benchy'), 'no plain text on disk');
  assert.throws(() => JSON.parse(raw.toString('utf8')));
  assert(fs.existsSync(path.join(t.ud, hs.KEY_FILE)), 'key in userData');
  assert(!fs.readdirSync(path.join(t.lib, '.shelf')).some((n) => /key/i.test(n)), 'no key in the library');
  const key = JSON.parse(fs.readFileSync(path.join(t.ud, hs.KEY_FILE), 'utf8'));
  assert(Buffer.from(key.wrapped, 'base64').toString().startsWith('mac-1|'), 'key stored wrapped by safeStorage');
  const r = t.store.read(t.file);
  assert.strictEqual(r.state, 'encrypted');
  assert.deepStrictEqual(r.data, sample());
  assert.deepStrictEqual(t.store.readLibrary(t.lib), sample());
  // a fresh store (app restart) opens it with the saved key
  const again = hs.createHistoryStore({ userData: t.ud, safeStorage: fakeSafe() });
  assert.deepStrictEqual(again.read(t.file).data, sample());
  // tampering is caught by the GCM tag
  const bad = Buffer.from(raw); bad[bad.length - 1] ^= 1;
  assert.throws(() => hs.decrypt(Buffer.alloc(32), bad));
}

/* 2. wrong key (another computer / reinstall): set aside, not overwritten, fresh start, told once */
{
  // the same library opened from another computer: its own userData, its own key
  const a = setup('wrong', fakeSafe('mac-1'));
  a.store.write(a.file, sample());
  const bytes = fs.readFileSync(a.file);
  const ud2 = tmp('wrong-ud2');
  const other = hs.createHistoryStore({ userData: ud2, safeStorage: fakeSafe('pc-2'), log: (m) => a.logs.push(m) });
  other.write(path.join(tmp('wrong-own'), 'x.json'), { prints: [] }); // pc-2 has a key of its own
  // it never replaces the file it can't open, even when asked to write before reading
  assert.throws(() => other.write(a.file, { prints: [] }), (e) => e.code === 'HISTORY_READONLY');
  assert(fs.readFileSync(a.file).equals(bytes), 'not replaced');
  const r = other.read(a.file);
  assert.strictEqual(r.state, 'unreadable');
  assert.strictEqual(r.data, null);
  assert(!fs.existsSync(a.file), 'unreadable file moved away');
  const aside = fs.readdirSync(path.join(a.lib, '.shelf')).filter((n) => n.startsWith('printer-sync.json.unreadable-'));
  assert.strictEqual(aside.length, 1);
  assert(/^printer-sync\.json\.unreadable-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ-[0-9a-f]{6}$/.test(aside[0]), aside[0]);
  assert(fs.readFileSync(path.join(a.lib, '.shelf', aside[0])).equals(bytes), 'kept byte for byte');
  const reset = other.takeReset();
  assert(reset && reset.kind === 'aside' && reset.name === aside[0]);
  assert.strictEqual(other.takeReset(), null, 'told once');
  assert.strictEqual(other.write(a.file, { prints: [] }), 'encrypted');
  assert.deepStrictEqual(other.read(a.file).data, { prints: [] });
  assert.strictEqual(fs.readdirSync(ud2).filter((n) => n.startsWith(hs.KEY_FILE + '.')).length, 0, 'the key was never replaced');

  // two set-asides in the same second get different names
  const c2 = setup('same-second', fakeSafe('mac-1'));
  for (let i = 0; i < 2; i++) {
    fs.writeFileSync(c2.file, '{"prints": [');
    assert.strictEqual(c2.store.read(c2.file).state, 'unreadable');
  }
  assert.strictEqual(fs.readdirSync(path.join(c2.lib, '.shelf')).filter((n) => n.includes('.unreadable-')).length, 2);

  // key file gone (userData wiped): set aside the same way
  const b = setup('nokey', fakeSafe());
  b.store.write(b.file, sample());
  fs.rmSync(path.join(b.ud, hs.KEY_FILE));
  const fresh = hs.createHistoryStore({ userData: b.ud, safeStorage: fakeSafe() });
  assert.strictEqual(fresh.read(b.file).state, 'unreadable');
  assert(fresh.takeReset());

  // damaged plain file: set aside too, never overwritten blindly
  const c = setup('damaged', fakeSafe());
  fs.writeFileSync(c.file, '{"prints": [');
  assert.throws(() => hs.createHistoryStore({ userData: c.ud, safeStorage: fakeSafe() }).write(c.file, { prints: [] }), /not replacing/);
  assert.strictEqual(c.store.read(c.file).state, 'unreadable');
  assert(!fs.existsSync(c.file));

  // the engine's Output starts fresh (no idsVer: the whole cloud history is fetched again)
  const d = setup('out', fakeSafe('mac-1'));
  d.store.write(d.file, { ...sample(), idsVer: 2 });
  const o = new Output(d.lib, 'cloud', null, { store: hs.createHistoryStore({ userData: tmp('out-ud2'), safeStorage: fakeSafe('pc-2') }) });
  assert.strictEqual(o.state, 'unreadable');
  assert.strictEqual(o.readOnly, false);
  assert.deepStrictEqual(o.data.prints, []);
  assert.strictEqual(o.data.idsVer, undefined);
}

/* 2b. a key that can't be unwrapped now (Deny on the Keychain prompt): read-only, nothing set aside, key kept */
{
  let deny = true;
  const safe = fakeSafe('mac-1');
  const t = setup('locked', safe);
  t.store.write(t.file, sample());
  const bytes = fs.readFileSync(t.file);
  const keyBytes = fs.readFileSync(path.join(t.ud, hs.KEY_FILE));
  const flaky = { ...safe, decryptString: (b) => { if (deny) throw new Error('User canceled the operation.'); return safe.decryptString(b); } };
  const logs = [];
  const s = hs.createHistoryStore({ userData: t.ud, safeStorage: flaky, log: (m) => logs.push(m) });
  const r = s.read(t.file);
  assert.strictEqual(r.state, 'locked');
  assert.strictEqual(r.data, null);
  assert(fs.readFileSync(t.file).equals(bytes), 'history untouched');
  assert.deepStrictEqual(fs.readdirSync(path.join(t.lib, '.shelf')).filter((n) => n.includes('unreadable')), [], 'nothing set aside');
  assert.deepStrictEqual(fs.readdirSync(t.ud).sort(), [hs.KEY_FILE], 'key file not renamed, no new key');
  assert(fs.readFileSync(path.join(t.ud, hs.KEY_FILE)).equals(keyBytes));
  assert.throws(() => s.write(t.file, { prints: [] }), (e) => e.code === 'HISTORY_READONLY');
  assert.strictEqual(s.takeReset().kind, 'locked');
  s.read(t.file);
  assert.strictEqual(s.takeReset(), null, 'told once');
  assert.strictEqual(s.keyState(), 'locked');
  // the engine's Output: read-only, writes nothing (not even setHelper / a print)
  const o = new Output(t.lib, 'cloud', null, { store: s });
  assert.strictEqual(o.readOnly, true);
  o.setHelper({ lastError: '' });
  o.addPrint({ key: 'cloud-9', source: 'cloud', serial: 'S1', start: '2026-11-28T10:00:00Z', end: '2026-11-28T11:00:00Z' });
  o.write();
  assert(fs.readFileSync(t.file).equals(bytes), 'Output never wrote');
  // retry (the next start, or "Try again"): the keychain says yes now, the history opens as it was
  deny = false;
  s.retry();
  assert.deepStrictEqual(s.read(t.file).data, sample());
  // a new process after the Deny: same
  assert.deepStrictEqual(hs.createHistoryStore({ userData: t.ud, safeStorage: fakeSafe('mac-1') }).read(t.file).data, sample());

  // OS encryption not available right now but a key exists: locked too (not plain, not set aside)
  const off = hs.createHistoryStore({ userData: t.ud, safeStorage: fakeSafe('mac-1', { available: false }) });
  assert.strictEqual(off.read(t.file).state, 'locked');
  assert.throws(() => off.write(t.file, sample()), (e) => e.code === 'HISTORY_READONLY');
  assert(fs.readFileSync(t.file).equals(bytes));

  // the user chose a new key: the old one is kept beside it, the history is set aside (kept) and starts fresh
  deny = true;
  const s2 = hs.createHistoryStore({ userData: t.ud, safeStorage: flaky });
  assert.strictEqual(s2.read(t.file).state, 'locked');
  s2.newKey();
  assert(fs.readdirSync(t.ud).some((n) => n.startsWith(hs.KEY_FILE + '.unreadable-')), 'old key kept');
  assert(!fs.existsSync(path.join(t.ud, hs.KEY_FILE)));
}

/* 2c. set aside again and again (two computers, one library): stop and tell once; failing rename: stuck */
{
  const t = setup('fight', fakeSafe('mac-1'));
  const pc = () => hs.createHistoryStore({ userData: tmp('fight-ud'), safeStorage: fakeSafe('pc-' + Math.random()) });
  for (let i = 0; i < 2; i++) { t.store.write(t.file, sample()); assert.strictEqual(pc().read(t.file).state, 'unreadable'); }
  hs.createHistoryStore({ userData: t.ud, safeStorage: fakeSafe('mac-1') }).write(t.file, sample());
  const bytes = fs.readFileSync(t.file);
  const third = pc();
  const r = third.read(t.file);
  assert.strictEqual(r.state, 'conflict');
  assert(fs.readFileSync(t.file).equals(bytes), 'not set aside a third time');
  assert.strictEqual(third.takeReset().kind, 'conflict');
  third.read(t.file);
  assert.strictEqual(third.takeReset(), null, 'told once');
  const o = new Output(t.lib, 'cloud', null, { store: third });
  assert.strictEqual(o.readOnly, true);
  o.setHelper({ x: 1 });
  assert(fs.readFileSync(t.file).equals(bytes));
  // the user chose to start a new history here anyway
  assert.strictEqual(third.startFresh(t.lib).state, 'unreadable');
  assert(!fs.existsSync(t.file));

  // renameSync fails: the file stays, Output is read-only and never writes over it
  const u = setup('stuck', fakeSafe('mac-1'));
  u.store.write(u.file, sample());
  const ub = fs.readFileSync(u.file);
  const s = hs.createHistoryStore({ userData: tmp('stuck-ud'), safeStorage: fakeSafe('pc-9') });
  const ren = fs.renameSync;
  fs.renameSync = (a, b) => { if (String(a) === u.file) { const e = new Error('EPERM: operation not permitted'); e.code = 'EPERM'; throw e; } return ren(a, b); };
  try {
    const o2 = new Output(u.lib, 'cloud', null, { store: s });
    assert.strictEqual(o2.state, 'stuck');
    assert.strictEqual(o2.readOnly, true);
    o2.setHelper({ lastError: '' });
    o2.write();
    assert.strictEqual(s.takeReset().kind, 'stuck');
  } finally { fs.renameSync = ren; }
  assert(fs.readFileSync(u.file).equals(ub), 'stuck file never overwritten');
  // and the store alone refuses too
  assert.throws(() => s.write(u.file, { prints: [] }), (e) => e.code === 'HISTORY_READONLY');
}

/* 2d. restore: a set-aside file that a kept old key opens (older versions replaced the key after a Deny) */
{
  const t = setup('restore', fakeSafe('mac-1'));
  t.store.write(t.file, { ...sample(), timelapseSeen: ['a'] });
  // what 1.1.4x did after a Deny: the key file renamed, a new key made, the history set aside
  fs.renameSync(path.join(t.ud, hs.KEY_FILE), path.join(t.ud, hs.KEY_FILE + '.unreadable-2026-11-01T10-00-00Z'));
  const s = hs.createHistoryStore({ userData: t.ud, safeStorage: fakeSafe('mac-1') });
  assert.strictEqual(s.read(t.file).state, 'unreadable');
  s.write(t.file, { schema: 1, prints: [{ key: 'cloud-2', start: '2026-11-25T10:00:00Z' }, { key: 'cloud-1', start: '2026-11-20T10:00:00Z' }], timelapseSeen: ['b'] });
  const list = s.restorable(t.lib);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].prints, 1);
  assert.throws(() => s.restore(t.lib, '../config.json'), /not a set-aside/);
  const r = s.restore(t.lib, list[0].name);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.prints, 2, 'cloud-1 once');
  assert.strictEqual(r.added, 0);
  const d = s.read(t.file).data;
  assert.deepStrictEqual(d.prints.map((p) => p.key).sort(), ['cloud-1', 'cloud-2']);
  assert.deepStrictEqual(d.timelapseSeen.sort(), ['a', 'b']);
  assert.strictEqual(d.idsVer, undefined);
  const names = fs.readdirSync(path.join(t.lib, '.shelf'));
  assert(names.some((n) => n.startsWith('printer-sync.json.restored-')), 'old file kept as .restored');
  assert(!names.some((n) => n.startsWith('printer-sync.json.unreadable-')));
  assert.deepStrictEqual(s.restorable(t.lib), [], 'not offered again');
  // a file no key here opens is not offered
  const u = setup('norestore', fakeSafe('mac-1'));
  u.store.write(u.file, sample());
  const s2 = hs.createHistoryStore({ userData: tmp('norestore-ud'), safeStorage: fakeSafe('pc-3') });
  assert.strictEqual(s2.read(u.file).state, 'unreadable');
  assert.deepStrictEqual(s2.restorable(u.lib), []);
  // merge: by key and alias
  const m = hs.mergeHistory({ prints: [{ key: 'cloud-1', aliasKeys: ['lan-1'] }] }, { prints: [{ key: 'lan-1' }, { key: 'cloud-3' }] });
  assert.deepStrictEqual(m.prints.map((p) => p.key), ['cloud-1', 'cloud-3']);
}

/* 3. migration: a plain file from an older version is read and rewritten encrypted */
{
  const t = setup('migrate', fakeSafe());
  fs.writeFileSync(t.file, JSON.stringify(sample(), null, 1));
  fs.writeFileSync(t.file + '.tmp', JSON.stringify(sample())); // plain leftover of an old interrupted write
  const r = t.store.read(t.file);
  assert.strictEqual(r.state, 'plain');
  assert.deepStrictEqual(r.data, sample());
  assert(hs.isEncrypted(fs.readFileSync(t.file)), 'rewritten encrypted');
  assert(!fs.existsSync(t.file + '.tmp'), 'plain leftover removed');
  assert.strictEqual(t.store.read(t.file).state, 'encrypted');
  // through the engine: Output reads the plain file and writes it back encrypted
  const u = setup('migrate-out', fakeSafe());
  fs.writeFileSync(u.file, JSON.stringify(sample()));
  const o = new Output(u.lib, 'cloud', null, { store: u.store });
  assert.strictEqual(o.data.prints.length, 1);
  o.write();
  assert(hs.isEncrypted(fs.readFileSync(u.file)));
}

/* 4. safeStorage unavailable: stays plain, logged once, nothing lost */
{
  const t = setup('nosafe', fakeSafe('mac-1', { available: false }));
  assert.strictEqual(t.store.write(t.file, sample()), 'plain');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')), sample());
  assert.strictEqual(t.store.read(t.file).state, 'plain');
  t.store.write(t.file, sample());
  assert.strictEqual(t.logs.filter((m) => /not available/.test(m)).length, 1, 'logged once');
  assert(!fs.existsSync(path.join(t.ud, hs.KEY_FILE)), 'no key made');
  // the keychain refuses to wrap a key: plain too, not a failed write
  const refuse = { isEncryptionAvailable: () => true, encryptString: () => { throw new Error('denied'); }, decryptString: () => { throw new Error('denied'); } };
  const r = setup('refuse', refuse);
  assert.strictEqual(r.store.write(r.file, sample()), 'plain');
  assert.deepStrictEqual(r.store.read(r.file).data, sample());
  // no store at all (callers without Electron, e.g. older tests): plain JSON, silent
  const p = hs.createHistoryStore({ safeStorage: null, log: () => { throw new Error('should not log'); } });
  assert.strictEqual(p.write(t.file, sample()), 'plain');
}

/* 5. retention cut, boundaries included */
{
  const now = new Date(2026, 10, 29, 12, 0, 0).getTime(); // 29 Nov 2026 12:00 local
  assert.strictEqual(hs.cutoffFor(0, now), null, 'everything: no cut');
  assert.strictEqual(new Date(hs.cutoffFor(3, now)).getTime(), new Date(2026, 7, 29, 12, 0, 0).getTime());
  assert.strictEqual(new Date(hs.cutoffFor(6, now)).getTime(), new Date(2026, 4, 29, 12, 0, 0).getTime());
  assert.strictEqual(new Date(hs.cutoffFor(12, now)).getTime(), new Date(2025, 10, 29, 12, 0, 0).getTime());
  // month-end clamp: 31 May minus 3 months = 28 Feb (not 3 March)
  assert.strictEqual(new Date(hs.cutoffFor(3, new Date(2026, 4, 31, 8).getTime())).getTime(), new Date(2026, 1, 28, 8).getTime());
  assert.strictEqual(new Date(hs.cutoffFor(1, new Date(2028, 2, 31, 8).getTime())).getTime(), new Date(2028, 1, 29, 8).getTime(), 'leap year');
  // year wrap
  assert.strictEqual(new Date(hs.cutoffFor(3, new Date(2027, 0, 15).getTime())).getTime(), new Date(2026, 9, 15).getTime());
  const cut = hs.cutoffFor(3, now);
  const iso = (t) => new Date(t).toISOString();
  const prints = [
    { key: 'new', start: iso(now - 864e5), coverFile: 'covers/new.png' },
    { key: 'edge', start: iso(cut), coverFile: 'covers/shared.png' }, // exactly at the cut: kept
    { key: 'justOld', start: iso(cut - 1000), coverFile: 'covers/justOld.png' }, // a second older: removed
    { key: 'old', start: '2025-01-01T00:00:00Z', coverFile: 'covers/shared.png' }, // removed, but its cover is shared
    { key: 'endOnly', end: '2025-01-01T00:00:00Z', coverFile: '../../evil.png' }, // dated by its end; odd cover path ignored
    { key: 'undated', title: 'no time' }, // can't be dated: kept
    { key: 'modelRef', start: '2024-05-05T00:00:00Z', modelFile: '@models/x.3mf', timelapse: 'timelapse/S1_v.mp4', coverFile: 'covers/model.webp' },
  ];
  assert.strictEqual(hs.countOld(prints, 3, now), 4);
  assert.strictEqual(hs.countOld(prints, 0, now), 0);
  assert.strictEqual(hs.countOld(prints, 12, now), 4 - 1, 'justOld is within a year');
  const data = { prints: prints.map((p) => ({ ...p })) };
  assert.deepStrictEqual(hs.prune({ prints: data.prints.slice() }, 0, now), [], 'everything keeps all');
  const removed = hs.prune(data, 3, now);
  assert.deepStrictEqual(removed.map((p) => p.key), ['justOld', 'old', 'endOnly', 'modelRef']);
  assert.deepStrictEqual(data.prints.map((p) => p.key), ['new', 'edge', 'undated']);

  // covers: only unreferenced ones in .shelf/covers; models and timelapses untouched
  const lib = tmp('covers');
  for (const d of ['covers', 'models', 'timelapse']) fs.mkdirSync(path.join(lib, '.shelf', d), { recursive: true });
  for (const f of ['new.png', 'shared.png', 'justOld.png', 'model.webp']) fs.writeFileSync(path.join(lib, '.shelf', 'covers', f), 'img');
  fs.writeFileSync(path.join(lib, '.shelf', 'models', 'x.3mf'), 'PK');
  fs.writeFileSync(path.join(lib, '.shelf', 'timelapse', 'S1_v.mp4'), 'mp4');
  fs.writeFileSync(path.join(lib, 'evil.png'), 'keep');
  assert.strictEqual(hs.removeCovers(lib, removed, data.prints), 2);
  assert.deepStrictEqual(fs.readdirSync(path.join(lib, '.shelf', 'covers')).sort(), ['new.png', 'shared.png']);
  assert(fs.existsSync(path.join(lib, '.shelf', 'models', 'x.3mf')), 'model file kept');
  assert(fs.existsSync(path.join(lib, '.shelf', 'timelapse', 'S1_v.mp4')), 'timelapse kept');
  assert(fs.existsSync(path.join(lib, 'evil.png')), 'nothing outside covers');

  // the engine's Output never prunes on a write: only setRetention (after the user confirmed) calls prune()
  const t = setup('outprune', fakeSafe());
  let months = 3;
  t.store.write(t.file, { prints: prints.map((p) => ({ ...p })) });
  const o = new Output(t.lib, 'cloud', null, { store: t.store, months: () => months });
  o.write();
  o.setHelper({ lastSync: 'x' });
  assert.strictEqual(t.store.read(t.file).data.prints.length, 7, 'a write removes nothing');
  assert.strictEqual(o.prune(now), 4);
  o.write();
  const left = t.store.read(t.file).data.prints.map((p) => p.key);
  assert(!left.includes('old') && left.includes('undated'), left.join());

  // the new-install default (3 months) becomes "everything" when the history already has older prints
  const opt = { historyMonths: 3, historyMonthsAuto: true };
  assert.strictEqual(hs.settleHistoryMonths(opt, [{ start: iso(now - 864e5) }], now), false, 'recent only: stays 3');
  assert.deepStrictEqual(opt, { historyMonths: 3, historyMonthsAuto: true });
  assert.strictEqual(hs.settleHistoryMonths(opt, prints, now), true);
  assert.deepStrictEqual(opt, { historyMonths: 0 });
  const chosen = { historyMonths: 3 }; // the user chose 3: never changed
  assert.strictEqual(hs.settleHistoryMonths(chosen, prints, now), false);
  assert.strictEqual(chosen.historyMonths, 3);
  // the window can't set the period through sync:setConfig (it skips the confirmation)
  assert.deepStrictEqual(hs.stripHistoryOptions({ notify: false, historyMonths: 3, historyMonthsAuto: false }), { notify: false });
  assert.strictEqual(hs.stripHistoryOptions(undefined), undefined);
}

/* 5b. owner-only writes: a leftover tmp with a wider mode never decides the file's mode */
if (process.platform !== 'win32') {
  const d = tmp('mode');
  const f = path.join(d, 'mcp-history.json');
  fs.writeFileSync(f + '.tmp', 'old', { mode: 0o644 });
  fs.chmodSync(f + '.tmp', 0o644);
  hs.writePrivate(f, '{}');
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  assert(!fs.existsSync(f + '.tmp'));
  const t = setup('mode-hist', fakeSafe());
  fs.writeFileSync(t.file + '.tmp', 'x', { mode: 0o666 });
  fs.chmodSync(t.file + '.tmp', 0o666);
  t.store.write(t.file, sample());
  assert.strictEqual(fs.statSync(t.file).mode & 0o777, 0o600);
  assert.strictEqual(fs.statSync(path.join(t.ud, hs.KEY_FILE)).mode & 0o777, 0o600);
}

/* 5c. export names: the dialog confirmed the .json only; nothing else is overwritten */
{
  const have = (...names) => (p) => names.includes(p);
  assert.deepStrictEqual(hs.exportPaths('/x/h.json', have()), { json: '/x/h.json', csv: '/x/h.csv' });
  assert.deepStrictEqual(hs.exportPaths('/x/h.json', have('/x/h.json')), { json: '/x/h.json', csv: '/x/h.csv' }, 'the confirmed json is replaced');
  assert.deepStrictEqual(hs.exportPaths('/x/h.json', have('/x/h.csv', '/x/h (2).csv')), { json: '/x/h.json', csv: '/x/h (3).csv' });
  assert.deepStrictEqual(hs.exportPaths('/x/h', have('/x/h.json')), { json: '/x/h (2).json', csv: '/x/h (2).csv' }, 'json not confirmed either');
  assert.deepStrictEqual(hs.exportPaths('/x/h', have('/x/h.csv')), { json: '/x/h (2).json', csv: '/x/h (2).csv' });
}

/* 6. export: plain JSON + CSV (date, model, printer, status, minutes, grams) */
{
  const d = { helper: { host: 'x' }, prints: [
    { start: '2026-11-20T10:00:00Z', design: 'Benchy, "v2"', title: 't', printer: 'P2S', result: 'ok', minutes: 60, grams: 12.5 },
    { start: '2026-11-21T10:00:00Z', title: '=HYPERLINK("x")', printer: 'A1 mini', result: 'fail', minutes: 0, grams: 0 },
    { end: '2026-11-22T10:00:00Z', title: 'קופסה\nשורה', result: 'cancel' },
  ] };
  const j = hs.exportJson(d, new Date('2026-11-29T00:00:00Z'));
  assert.deepStrictEqual(Object.keys(j), ['app', 'exported', 'prints']);
  assert.strictEqual(j.prints.length, 3);
  const csv = hs.toCsv(d.prints);
  const lines = csv.replace(/^﻿/, '').split('\r\n');
  assert.strictEqual(lines[0], 'date,model,printer,status,minutes,grams');
  assert.strictEqual(lines[1], '2026-11-20T10:00:00Z,"Benchy, ""v2""",P2S,ok,60,12.5');
  assert.strictEqual(lines[2], `2026-11-21T10:00:00Z,"'=HYPERLINK(""x"")",A1 mini,fail,0,0`, 'formula neutralised');
  assert(csv.includes('"קופסה\nשורה"'), 'newline quoted');
  assert.strictEqual(hs.toCsv([]).replace(/^﻿/, ''), 'date,model,printer,status,minutes,grams\r\n');
}

console.log('history store: encryption, unreadable file, locked key, conflict, stuck, restore, migration, no safeStorage, retention, export');
