// "Open in Bambu Studio" (app/studio.js): which file, and how the app is found. Never starts a real app.
const assert = require('assert');
const path = require('path');
const { pick, openWithStudio, findWindows, MAC_BUNDLE } = require('../../app/studio.js');

// order: library project → printer's sliced file → MakerWorld profile; only files that exist
const have = new Set(['@models/x.gcode.3mf', '@models/x.3mf', 'Toys/x.3mf']);
const ex = (rel) => (have.has(rel) ? '/lib/' + rel : '');
const c = [{ rel: '@models/x.3mf', kind: 'mw' }, { rel: '@models/x.gcode.3mf', kind: 'slice' }, { rel: 'Toys/x.3mf', kind: 'project' }];
assert.strictEqual(pick(c, ex).kind, 'project');
have.delete('Toys/x.3mf');
assert.strictEqual(pick(c, ex).kind, 'slice');
have.delete('@models/x.gcode.3mf');
assert.strictEqual(pick(c, ex).kind, 'mw');
assert.strictEqual(pick([{ rel: 'a.stl', kind: 'project' }, { rel: 'b.3mf', kind: 'evil' }], () => '/x'), null, 'only 3MF files of known kinds');
assert.strictEqual(pick([], ex), null);
assert.strictEqual(pick(null, ex), null);

(async () => {
  const calls = [];
  const exec = (ok) => async (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { ok: ok(cmd, args), out: '' }; };
  // mac: by bundle id first
  let r = await openWithStudio('/f.3mf', { platform: 'darwin', env: {}, exec: exec(() => true) });
  assert.strictEqual(r.how, 'studio');
  assert.deepStrictEqual(calls, [`open -b ${MAC_BUNDLE} /f.3mf`]);
  // mac: by name when the bundle id is unknown
  calls.length = 0;
  r = await openWithStudio('/f.3mf', { platform: 'darwin', env: {}, exec: exec((_c, a) => a[1] === 'BambuStudio') });
  assert.strictEqual(r.how, 'studio');
  assert.strictEqual(calls[1], 'open -a BambuStudio /f.3mf');
  // not installed: the system's default app, said so
  let opened = '';
  r = await openWithStudio('/f.3mf', { platform: 'darwin', env: {}, exec: exec(() => false), openPath: async (f) => { opened = f; return ''; } });
  assert.strictEqual(r.how, 'default'); assert.strictEqual(opened, '/f.3mf');
  r = await openWithStudio('/f.3mf', { platform: 'darwin', env: {}, exec: exec(() => false), openPath: async () => 'no app' });
  assert.strictEqual(r.how, 'none');
  // tests never start an app
  assert.strictEqual((await openWithStudio('/f.3mf', { env: { PRINTLOG_STUDIO_DRYRUN: '1' }, exec: () => { throw new Error('ran'); } })).how, 'dry-run');

  // windows: the install folder, else the App Paths registry entry
  const pf = 'C:\\Program Files';
  const exe = path.win32.join(pf, 'Bambu Studio', 'bambu-studio.exe');
  assert.strictEqual(await findWindows({ env: { ProgramFiles: pf }, exists: (f) => f === exe, exec: async () => ({ ok: false }) }), exe);
  const other = 'D:\\Apps\\BS\\bambu-studio.exe';
  const reg = async (_c, a) => ({ ok: a[1].startsWith('HKLM'), out: `\r\n${a[1]}\r\n    (Default)    REG_SZ    ${other}\r\n` });
  assert.strictEqual(await findWindows({ env: { ProgramFiles: pf }, exists: (f) => f === other, exec: reg }), other);
  assert.strictEqual(await findWindows({ env: {}, exists: () => false, exec: async () => ({ ok: false }) }), '');
  let spawned = null;
  r = await openWithStudio('C:\\lib\\x.3mf', { platform: 'win32', env: { ProgramFiles: pf }, exists: (f) => f === exe, exec: async () => ({ ok: false }), spawn: (cmd, args) => { spawned = [cmd, ...args]; return { unref() {} }; } });
  assert.strictEqual(r.how, 'studio');
  assert.deepStrictEqual(spawned, [exe, 'C:\\lib\\x.3mf']);
  console.log('studio ok');
})().catch((e) => { console.error(e); process.exit(1); });
