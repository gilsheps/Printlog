// app/paths.js: the checks behind fs:read/write/remove/hash/reveal/trash and archive:move in main.js.
// Run for both POSIX and Windows paths: '.shelf' and the history file name are matched ignoring case
// (mac and Windows disks), a backslash in the window's path is refused, and the history file is never
// writable, removable or movable from the window.
const assert = require('assert');
const path = require('path');
const p = require('../../app/paths.js');
const { FILE } = require('../../app/history-store.js');

assert.strictEqual(p.HISTORY_FILE, FILE, 'history file name out of step with history-store');

for (const [P, lib] of [[path.posix, '/Users/me/Models'], [path.win32, 'C:\\Users\\me\\Models']]) {
  const j = (...a) => P.join(lib, ...a);
  const n = P === path.win32 ? 'win32' : 'posix';

  // the history file, in any case
  for (const f of [j('.shelf', 'printer-sync.json'), j('.SHELF', 'printer-sync.json'), j('.Shelf', 'Printer-Sync.JSON'), j('.shelf', 'printer-sync.json.shelf-tmp'), j('x', '..', '.shelf', 'printer-sync.json')]) {
    assert.ok(p.isHistoryFile(lib, f, P), `${n}: ${f} is the history file`);
    assert.ok(!p.isRemovable(lib, f, P), `${n}: ${f} must not be removable`);
  }
  assert.ok(!p.isHistoryFile(lib, j('.shelf', 'models', 'printer-sync.json'), P));
  assert.ok(!p.isHistoryFile(lib, j('printer-sync.json'), P));
  assert.ok(!p.isHistoryFile(lib, P.join(lib + 'x', '.shelf', 'printer-sync.json'), P), 'a sibling folder is not the library');
  assert.ok(!p.isHistoryFile(null, j('.shelf', 'printer-sync.json'), P), 'no library: nothing matches');

  // fs:remove: only inside .shelf
  assert.ok(p.isRemovable(lib, j('.shelf', 'models', 'a.3mf'), P));
  assert.ok(p.isRemovable(lib, j('.shelf', 'covers'), P));
  assert.ok(!p.isRemovable(lib, j('.shelf'), P), 'not the .shelf folder itself');
  assert.ok(!p.isRemovable(lib, j('Benchy', 'a.stl'), P));

  // user models: '/'-separated relative paths from the window
  assert.ok(p.isUserModel(lib, 'Benchy/benchy.stl', P));
  assert.ok(p.isUserModel(lib, 'top.3MF', P));
  for (const rel of ['.shelf/models/x.stl', '.SHELF/models/x.stl', 'a/.Shelf/x.3mf', '.shelf\\models\\x.stl', 'a\\b.stl',
    '@archive/x.stl', '@models/x.stl', '../outside.stl', 'a/../../outside.stl', 'a/../.shelf/x.stl', 'notes.txt', '', null]) {
    assert.ok(!p.isUserModel(lib, rel, P), `${n}: ${rel} must not count as a user model`);
  }
  assert.ok(!p.isUserModel(null, 'a.stl', P), 'no library: nothing');

  // segmentsUnder
  assert.deepStrictEqual(p.segmentsUnder(lib, j('a', 'b'), P), ['a', 'b']);
  assert.deepStrictEqual(p.segmentsUnder(lib, lib, P), []);
  assert.strictEqual(p.segmentsUnder(lib, P.resolve(lib, '..', 'x'), P), null);
}
// Windows paths compare ignoring case, as the disk does
assert.ok(p.isHistoryFile('C:\\Users\\me\\Models', 'c:\\users\\ME\\models\\.shelf\\PRINTER-SYNC.json', path.win32));

console.log('path checks: posix + win32');
