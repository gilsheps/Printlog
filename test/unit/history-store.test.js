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
  const a = setup('wrong', fakeSafe('mac-1'));
  a.store.write(a.file, sample());
  const bytes = fs.readFileSync(a.file);
  const other = hs.createHistoryStore({ userData: a.ud, safeStorage: fakeSafe('pc-2'), log: (m) => a.logs.push(m) });
  const r = other.read(a.file);
  assert.strictEqual(r.state, 'unreadable');
  assert.strictEqual(r.data, null);
  assert(!fs.existsSync(a.file), 'unreadable file moved away');
  const aside = fs.readdirSync(path.join(a.lib, '.shelf')).filter((n) => n.startsWith('printer-sync.json.unreadable-'));
  assert.strictEqual(aside.length, 1);
  assert(/^printer-sync\.json\.unreadable-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ$/.test(aside[0]), aside[0]);
  assert(fs.readFileSync(path.join(a.lib, '.shelf', aside[0])).equals(bytes), 'kept byte for byte');
  const reset = other.takeReset();
  assert(reset && reset.name === aside[0]);
  assert.strictEqual(other.takeReset(), null, 'told once');
  // writing again makes a new key; the old key file is kept beside it (the set-aside file could still be opened)
  assert.strictEqual(other.write(a.file, { prints: [] }), 'encrypted');
  assert(fs.readdirSync(a.ud).some((n) => n.startsWith(hs.KEY_FILE + '.unreadable-')), 'old key kept');
  assert.deepStrictEqual(other.read(a.file).data, { prints: [] });

  // key file gone (userData wiped): same handling
  const b = setup('nokey', fakeSafe());
  b.store.write(b.file, sample());
  fs.rmSync(path.join(b.ud, hs.KEY_FILE));
  const fresh = hs.createHistoryStore({ userData: b.ud, safeStorage: fakeSafe() });
  assert.strictEqual(fresh.read(b.file).state, 'unreadable');
  assert(fresh.takeReset());

  // damaged plain file: set aside too, never overwritten blindly
  const c = setup('damaged', fakeSafe());
  fs.writeFileSync(c.file, '{"prints": [');
  assert.strictEqual(c.store.read(c.file).state, 'unreadable');
  assert(!fs.existsSync(c.file));

  // the engine's Output starts fresh (no idsVer: the whole cloud history is fetched again)
  const d = setup('out', fakeSafe('mac-1'));
  d.store.write(d.file, { ...sample(), idsVer: 2 });
  const o = new Output(d.lib, 'cloud', null, { store: hs.createHistoryStore({ userData: d.ud, safeStorage: fakeSafe('pc-2') }) });
  assert.strictEqual(o.state, 'unreadable');
  assert.deepStrictEqual(o.data.prints, []);
  assert.strictEqual(o.data.idsVer, undefined);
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

  // the engine's Output prunes on write, with the period it is given
  const t = setup('outprune', fakeSafe());
  let months = 0;
  t.store.write(t.file, { prints: prints.map((p) => ({ ...p })) });
  const o = new Output(t.lib, 'cloud', null, { store: t.store, months: () => months });
  o.write();
  assert.strictEqual(t.store.read(t.file).data.prints.length, 7, 'everything: nothing removed');
  months = 3;
  o.write();
  const left = t.store.read(t.file).data.prints.map((p) => p.key);
  assert(!left.includes('old') && left.includes('undated'), left.join());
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

console.log('history store: encryption, unreadable file, migration, no safeStorage, retention, export');
