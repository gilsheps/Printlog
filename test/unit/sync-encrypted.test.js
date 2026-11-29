// src/sync.js in the browser / phone build (no shelfNative.history): the desktop app's encrypted history file is
// recognised and reported (the window says so) instead of failing as bad JSON and showing nothing.
const assert = require('assert');
const esbuild = require('esbuild');
const path = require('path');
const hs = require('../../app/history-store.js');

global.window = {};
global.localStorage = { getItem: () => null, setItem: () => {} };
global.navigator = { language: 'he' };
global.document = { documentElement: {} };
const r = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'src', 'sync.js')], bundle: true, format: 'cjs', write: false, platform: 'node', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, require);
const { readSyncFile, HISTORY_MAGIC } = m.exports;
assert.strictEqual(HISTORY_MAGIC, hs.MAGIC.toString('latin1'), 'same magic as the desktop store');

const libWith = (buf, t = 1) => ({ meta: { getFileHandle: async () => ({ getFile: async () => ({ lastModified: t, text: async () => buf.toString('utf8') }) }) } });
(async () => {
  const enc = hs.encrypt(Buffer.alloc(32, 1), JSON.stringify({ prints: [{ key: 'cloud-1' }] }));
  const a = await readSyncFile(libWith(enc));
  assert.strictEqual(a.data, null);
  assert.strictEqual(a.encrypted, true);
  const b = await readSyncFile(libWith(Buffer.from(JSON.stringify({ prints: [{ key: 'cloud-1' }] }))));
  assert.strictEqual(b.data.prints.length, 1);
  assert(!b.encrypted);
  console.log('web build: an encrypted history is reported, a plain one read');
})().catch((e) => { console.error(e); process.exit(1); });
