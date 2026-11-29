// Duplicate files in the library (src/dups.js + Library in src/store.js): SHA-256 hashing, grouping by
// content only (never by name), only same-size files read, and the hash cache in library.json reused until
// the file's size or mtime changes.
const assert = require('assert');
const path = require('path');
const crypto = require('crypto');
const esbuild = require('esbuild');

// src/ is ES modules: bundle the parts under test for Node
const out = esbuild.buildSync({
  stdin: { contents: "export * from './src/dups.js'; export { Library } from './src/store.js';", resolveDir: path.join(__dirname, '..', '..') },
  bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, require);
const { Library, candidates, pending, groups, hashPending, cachedHash, hashKey, sha256Hex, inScope } = mod.exports;

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const A = Buffer.from('solid a\nfacet normal 0 0 1\nendsolid a\n');
const B = Buffer.from('solid b\nfacet normal 0 1 0\nendsolid b\n'); // same length as A, other bytes
const C = Buffer.from('a longer and different file');
assert.strictEqual(A.length, B.length);

(async () => {
  // 1. sha256Hex = Node's SHA-256
  assert.strictEqual(await sha256Hex(new Uint8Array(A)), sha(A));
  assert.strictEqual(await sha256Hex(new Uint8Array(0)), sha(Buffer.alloc(0)));

  // 2. scope: the user's folder only
  assert.ok(inScope('Toys/benchy.stl'));
  for (const p of ['@models/x.3mf', '@archive/x.stl', '@gdrive/id/x.stl', '']) assert.ok(!inScope(p), p);

  // a library on fake handles: content per path, every read counted
  const content = {
    'benchy.stl': A, 'Copies/benchy copy.stl': A, 'Old/boat.stl': A, // same bytes, three names / folders
    'other.stl': B, // same size as A, different bytes
    'big.3mf': C, // a size nobody else has: never read
    'empty.stl': Buffer.alloc(0), 'empty2.stl': Buffer.alloc(0), // empty files are not duplicates
    'gone.stl': A, // missing on disk
    '@models/benchy.3mf': A, // downloaded from Bambu: out of scope
  };
  const reads = [];
  const lib = new Library(null);
  lib.save = () => { lib.saves = (lib.saves || 0) + 1; };
  lib.data = { models: {}, files: {} };
  let t = 1000;
  for (const [p, b] of Object.entries(content)) {
    lib.data.files[p] = { size: b.length, mtime: t++, ...(p === 'gone.stl' ? { missing: true } : {}) };
    lib.handles.set(p, { getFile: async () => ({ size: b.length, lastModified: lib.data.files[p].mtime, arrayBuffer: async () => { reads.push(p); return new Uint8Array(content[p]).buffer; } }) });
  }

  // 3. candidates: present, non-empty, in scope, sharing a size
  assert.deepStrictEqual(candidates(lib.data.files), ['Copies/benchy copy.stl', 'Old/boat.stl', 'benchy.stl', 'other.stl']);
  assert.deepStrictEqual(lib.dupPending().length, 4);
  assert.deepStrictEqual(lib.dupGroups(), [], 'nothing is grouped before hashing');

  // 4. hashing reads only the candidates, stores hash + key, groups by content
  const prog = [];
  const r = await lib.hashDuplicates({ progress: (i, n) => prog.push(`${i}/${n}`) });
  assert.deepStrictEqual(r, { hashed: 4, failed: 0, total: 4, cancelled: false });
  assert.deepStrictEqual(reads.sort(), ['Copies/benchy copy.stl', 'Old/boat.stl', 'benchy.stl', 'other.stl']);
  assert.deepStrictEqual(prog, ['1/4', '2/4', '3/4', '4/4']);
  assert.strictEqual(lib.saves, 1, 'the hashes are saved into library.json');
  assert.strictEqual(lib.data.files['benchy.stl'].hash, sha(A));
  assert.strictEqual(lib.data.files['benchy.stl'].hashKey, hashKey(lib.data.files['benchy.stl']));
  let gs = lib.dupGroups();
  assert.strictEqual(gs.length, 1);
  assert.strictEqual(gs[0].hash, sha(A));
  assert.strictEqual(gs[0].size, A.length);
  assert.deepStrictEqual(gs[0].files.map((f) => f.path), ['benchy.stl', 'Copies/benchy copy.stl', 'Old/boat.stl'], 'oldest first');
  assert.ok(gs[0].files.every((f) => f.size === A.length && f.mtime > 0));

  // 5. cache reuse: a second look reads nothing
  reads.length = 0;
  assert.deepStrictEqual(lib.dupPending(), []);
  assert.deepStrictEqual(await lib.hashDuplicates(), { hashed: 0, failed: 0, total: 0, cancelled: false });
  assert.deepStrictEqual(reads, []);

  // 6. a changed file (new mtime, same size) is read again, and only that one
  content['Old/boat.stl'] = B;
  lib.data.files['Old/boat.stl'].mtime = 9999;
  assert.strictEqual(cachedHash(lib.data.files['Old/boat.stl']), null, 'old hash no longer valid');
  assert.deepStrictEqual(lib.dupPending(), ['Old/boat.stl']);
  await lib.hashDuplicates();
  assert.deepStrictEqual(reads, ['Old/boat.stl']);
  gs = lib.dupGroups();
  assert.deepStrictEqual(gs.map((g) => g.files.map((f) => f.path)), [['benchy.stl', 'Copies/benchy copy.stl'], ['other.stl', 'Old/boat.stl']]);

  // 7. same name in two folders but different bytes is not a duplicate (never by name)
  const files = { 'a/part.stl': { size: 10, mtime: 1, hash: 'x', hashKey: '10-1' }, 'b/part.stl': { size: 10, mtime: 2, hash: 'y', hashKey: '10-2' } };
  assert.deepStrictEqual(groups(files), []);

  // 8. a file that can't be read is counted, not grouped, and tried again next time
  const f2 = { 'a.stl': { size: 5, mtime: 1 }, 'b.stl': { size: 5, mtime: 2 } };
  const r2 = await hashPending(f2, async (p) => { if (p === 'b.stl') throw new Error('locked'); return 'h'; });
  assert.deepStrictEqual(r2, { hashed: 1, failed: 1, total: 2, cancelled: false });
  assert.deepStrictEqual(pending(f2), ['b.stl']);
  assert.deepStrictEqual(groups(f2), []);

  // 9. cancelled (the view was closed): stops between files, keeps what is done
  const f3 = { 'a.stl': { size: 5, mtime: 1 }, 'b.stl': { size: 5, mtime: 2 }, 'c.stl': { size: 5, mtime: 3 } };
  let n = 0;
  const r3 = await hashPending(f3, async () => { n++; return 'h'; }, { cancelled: () => n >= 1 });
  assert.strictEqual(r3.cancelled, true);
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(pending(f3), ['b.stl', 'c.stl']);

  // 10. a file changed while it was read: that hash is dropped
  const f4 = { 'a.stl': { size: 5, mtime: 1 }, 'b.stl': { size: 5, mtime: 2 } };
  await hashPending(f4, async (p) => { if (p === 'a.stl') f4['a.stl'].mtime = 50; return 'h'; });
  assert.strictEqual(f4['a.stl'].hash, undefined);
  assert.strictEqual(f4['b.stl'].hash, 'h');

  // 11. a rescan that finds a changed file updates size/mtime (src/store.js reconcile): the hash is redone
  // (every file in the index belongs to a model, as after a real scan)
  lib.data.models = Object.fromEntries(Object.keys(lib.data.files).filter((p) => !p.startsWith('@')).map((p, i) => ['m' + i, { id: 'm' + i, versions: [{ path: p }], prints: [], current: p }]));
  const infos = Object.entries(lib.data.files).filter(([p, r]) => !r.missing && !p.startsWith('@')).map(([p, r]) => ({ path: p, handle: lib.handles.get(p), size: r.size, mtime: p === 'benchy.stl' ? r.mtime + 1 : r.mtime }));
  lib.reconcile(infos);
  assert.deepStrictEqual(lib.dupPending(), ['benchy.stl']);

  // 12. biggest waste first
  const f5 = {
    's1.stl': { size: 10, mtime: 1, hash: 's', hashKey: '10-1' }, 's2.stl': { size: 10, mtime: 2, hash: 's', hashKey: '10-2' },
    'b1.stl': { size: 99, mtime: 1, hash: 'b', hashKey: '99-1' }, 'b2.stl': { size: 99, mtime: 2, hash: 'b', hashKey: '99-2' },
  };
  assert.deepStrictEqual(groups(f5).map((g) => g.hash), ['b', 's']);

  console.log('duplicates ok: sha-256, same-size candidates only, cache by size+mtime, never by name');
})().catch((e) => { console.error(e); process.exit(1); });
