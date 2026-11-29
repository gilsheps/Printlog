// PrintLog's MCP connector (app/mcp): each tool on a fixture .shelf, no secret in any output,
// the switch off -> a clear error, and a stdio round trip with the bundled dist/mcp-server.js.
// Every token here is fake.
'use strict';
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const data = require('../../app/mcp/data.js');

const ROOT = path.join(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'printlog-mcp-'));
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { } });

// fake secrets that must never come out, whatever field they hide in
const SECRETS = ['FAKE-TOKEN-1111', 'FAKE-ACCESS-2222', 'FAKE-REFRESH-3333', 'FAKE-PASS-4444', 'FAKE-SIG-5555', 'FAKE-CODE-6666',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0dXNlciJ9.ZmFrZXNpZ25hdHVyZQ'];
const userData = path.join(TMP, 'userData');
const library = path.join(TMP, 'library');
const shelf = path.join(library, '.shelf');
fs.mkdirSync(path.join(shelf, 'timelapse'), { recursive: true });
fs.mkdirSync(userData, { recursive: true });
// config.json holds the real sign-in in the app: the connector must never read it
fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ cloud: { token: 'CONFIG-ONLY-TOKEN-9999' } }));
fs.writeFileSync(path.join(shelf, 'timelapse', 'SER1_video_2026-11-01_10-00-00.mp4'), 'x'.repeat(100));
fs.writeFileSync(path.join(shelf, 'timelapse', 'SER1_video_2026-11-03_08-00-00.mp4'), 'y'.repeat(50)); // linked to nothing
fs.writeFileSync(path.join(shelf, 'timelapse', 'SER2_video_2026-11-04_09-00-00.avi'), 'z'); // in the matcher's unmatched list
const hist = {
  schema: 1,
  helper: { version: 'app', token: SECRETS[0] },
  printers: { SER1: { name: 'Bench P2S', model: 'P2S', ip: '192.168.1.50', access_code: SECRETS[5], dev_access_code: SECRETS[5] } },
  prints: [
    { key: 'cloud-101', source: 'cloud', serial: 'SER1', printer: 'Bench P2S', printerModel: 'P2S', title: 'Benchy plate 1', design: 'Benchy', result: 'ok', start: '2026-11-01T08:00:00Z', end: '2026-11-01T09:30:00Z', minutes: 90, grams: 14.2,
      filaments: [{ type: 'PLA', color: '#FF0000', grams: 14.2 }], timelapse: 'timelapse/SER1_video_2026-11-01_10-00-00.mp4', aliasKeys: ['live-SER1-777'],
      cover: 'https://public-cdn.example/cover.png?Signature=' + SECRETS[4] + '&Expires=1', token: SECRETS[0], accessToken: SECRETS[1],
      cloud: { refresh_token: SECRETS[2], password: SECRETS[3] }, note: SECRETS[6] },
    { key: 'cloud-102', source: 'cloud', serial: 'SER1', printer: 'Bench P2S', printerModel: 'P2S', title: 'Gear box', design: '', result: 'fail', start: '2026-11-02T12:00:00Z', end: '2026-11-02T12:40:00Z', authToken: SECRETS[0] },
    { key: 'live-SER2-5', source: 'lan-live', serial: 'SER2', printer: 'Shop A1', printerModel: 'A1', title: 'Vase', result: 'cancel', start: '2026-11-04T08:55:00Z', end: '2026-11-04T09:20:00Z', timelapse: 'timelapse/../../../etc/passwd' },
  ],
  timelapseUnmatched: [{ serial: 'SER2', file: 'timelapse/SER2_video_2026-11-04_09-00-00.avi', reason: 'several prints', session: SECRETS[0] }, 'SER9_video_gone.mp4'],
};
fs.writeFileSync(path.join(shelf, 'printer-sync.json'), JSON.stringify(hist));
const env = { PRINTLOG_USERDATA: userData };
const noSecret = (o, where) => { const s = JSON.stringify(o); for (const x of [...SECRETS, 'CONFIG-ONLY-TOKEN-9999']) assert.ok(!s.includes(x), `${where} leaks ${x.slice(0, 12)}`); assert.ok(!/"[^"]*(token|passw|access_code|accessCode)[^"]*":/i.test(s), `${where} has a token-like key: ${s.slice(0, 200)}`); };

// ---- switch off: missing mcp.json, then enabled:false
assert.throws(() => data.readConnector(env), (e) => e instanceof data.ConnectorError && /Enable the connector in PrintLog settings/.test(e.message));
fs.writeFileSync(path.join(userData, 'mcp.json'), JSON.stringify({ enabled: false, library }));
assert.throws(() => data.readConnector(env), /Enable the connector in PrintLog settings/);
fs.writeFileSync(path.join(userData, 'mcp.json'), JSON.stringify({ enabled: true, library }));
assert.strictEqual(data.readConnector(env).library, path.resolve(library));
// default locations: PrintLog's Electron userData ("Model Shelf") per OS
assert.ok(data.userDataDirs({}, 'darwin', '/Users/u')[0].endsWith(path.join('Library', 'Application Support', 'Model Shelf')));
assert.ok(data.userDataDirs({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')[0].includes('Model Shelf'));

const h = data.readHistory(library);
// ---- list_prints
let r = data.listPrints(h, library, {});
noSecret(r, 'list_prints');
assert.strictEqual(r.total, 3);
assert.deepStrictEqual(r.prints.map((p) => p.id), ['live-SER2-5', 'cloud-102', 'cloud-101'], 'newest first');
const benchy = r.prints.find((p) => p.id === 'cloud-101');
assert.strictEqual(benchy.model, 'Benchy');
assert.strictEqual(benchy.printer, 'Bench P2S');
assert.strictEqual(benchy.status, 'succeeded');
assert.strictEqual(benchy.end, '2026-11-01T09:30:00Z');
assert.deepStrictEqual(benchy.filaments, [{ type: 'PLA', color: '#FF0000', grams: 14.2 }]);
assert.strictEqual(r.prints.find((p) => p.id === 'cloud-102').model, 'Gear box', 'no design: title is the model name');
assert.deepStrictEqual(data.listPrints(h, library, { status: 'failed' }).prints.map((p) => p.id), ['cloud-102']);
assert.deepStrictEqual(data.listPrints(h, library, { status: 'canceled' }).prints.map((p) => p.id), ['live-SER2-5']);
assert.deepStrictEqual(data.listPrints(h, library, { model: 'bENCH' }).prints.map((p) => p.id), ['cloud-101']);
assert.deepStrictEqual(data.listPrints(h, library, { from: '2026-11-02', to: '2026-11-02' }).prints.map((p) => p.id), ['cloud-102'], 'a bare "to" date covers the whole day');
assert.strictEqual(data.listPrints(h, library, { limit: 1 }).prints.length, 1);
assert.throws(() => data.listPrints(h, library, { from: 'yesterday-ish' }), /Not a date/);

// ---- get_print (by key or by an alias key)
r = data.getPrint(h, library, 'live-SER1-777');
noSecret(r, 'get_print');
assert.strictEqual(r.id, 'cloud-101');
assert.strictEqual(r.timelapsePath, path.join(shelf, 'timelapse', 'SER1_video_2026-11-01_10-00-00.mp4'));
assert.strictEqual(r.details.cover, 'https://public-cdn.example/cover.png', 'signed query string dropped');
assert.strictEqual(r.printerInfo.model, 'P2S');
assert.ok(!('note' in r.details), 'a JWT-looking value is dropped even under an innocent key');
assert.strictEqual(data.getPrint(h, library, 'live-SER2-5').timelapsePath, null, 'a path outside .shelf/timelapse is never returned');
assert.throws(() => data.getPrint(h, library, 'nope'), /No print with id/);

// ---- list_timelapses: linked, the matcher's unmatched list, and loose files
r = data.listTimelapses(h, library);
noSecret(r, 'list_timelapses');
assert.deepStrictEqual(r.linked.map((x) => [x.name, x.print.id]), [['SER1_video_2026-11-01_10-00-00.mp4', 'cloud-101']]);
const um = Object.fromEntries(r.unmatched.map((x) => [x.name || path.basename(x.file || ''), x]));
assert.strictEqual(um['SER2_video_2026-11-04_09-00-00.avi'].reason, 'several prints');
assert.strictEqual(um['SER2_video_2026-11-04_09-00-00.avi'].onDisk, true);
assert.strictEqual(um['SER9_video_gone.mp4'].onDisk, false);
assert.strictEqual(um['SER1_video_2026-11-03_08-00-00.mp4'].reason, 'not linked to any print');
assert.strictEqual(r.unmatched.length, 3);
// without a timelapseUnmatched list (older matcher) the loose files still show
assert.strictEqual(data.listTimelapses({ ...h, timelapseUnmatched: [] }, library).unmatched.length, 2);

// ---- get_timelapse
r = data.getTimelapse(h, library, 'cloud-101');
assert.strictEqual(r.path, path.join(shelf, 'timelapse', 'SER1_video_2026-11-01_10-00-00.mp4'));
assert.strictEqual(r.bytes, 100);
assert.strictEqual(data.getTimelapse(h, library, 'cloud-102').path, null);
assert.strictEqual(data.getTimelapse(h, library, 'live-SER2-5').path, null);

// ---- a symlink in .shelf/timelapse that points outside is never followed (file or folder)
const lib3 = path.join(TMP, 'lib3'), tl3 = path.join(lib3, '.shelf', 'timelapse'), outside = path.join(TMP, 'outside');
fs.mkdirSync(tl3, { recursive: true }); fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(outside, 'secret.mp4'), 'secret');
let canLink = true;
try { fs.symlinkSync(path.join(outside, 'secret.mp4'), path.join(tl3, 'link.mp4')); fs.symlinkSync(outside, path.join(tl3, 'sub'), 'dir'); } catch { canLink = false; } // Windows without the symlink right
if (canLink) {
  const h3 = { prints: [{ key: 'a', timelapse: 'timelapse/link.mp4' }, { key: 'b', timelapse: 'timelapse/sub/secret.mp4' }], printers: {}, timelapseUnmatched: [] };
  assert.strictEqual(data.getTimelapse(h3, lib3, 'a').path, null, 'symlinked file followed');
  assert.strictEqual(data.getTimelapse(h3, lib3, 'b').path, null, 'symlinked folder followed');
  assert.strictEqual(data.getPrint(h3, lib3, 'a').timelapsePath, null);
  const t3 = data.listTimelapses(h3, lib3);
  assert.deepStrictEqual(t3.linked, []);
  assert.ok(!JSON.stringify(t3).includes('secret.mp4') && !JSON.stringify(t3).includes('link.mp4'), 'a symlink is listed');
}

// ---- an encrypted (not plain JSON) history: a clear error, no crash
const lib2 = path.join(TMP, 'lib2');
fs.mkdirSync(path.join(lib2, '.shelf'), { recursive: true });
fs.writeFileSync(path.join(lib2, '.shelf', 'printer-sync.json'), Buffer.from([0x50, 0x4c, 0x45, 0x01, 0x9a, 0x00, 0xff]));
assert.throws(() => data.readHistory(lib2), /encrypted/);
// the app's decrypted copy (mcp.json "history") is read instead of the encrypted library file
const copyFile = path.join(TMP, 'mcp-history.json');
fs.writeFileSync(copyFile, JSON.stringify({ prints: [{ key: 'cloud-9', title: 'From the copy', token: 'tok-copy-SECRET' }] }));
assert.strictEqual(data.readHistory(lib2, copyFile).prints[0].title, 'From the copy');
assert.ok(!JSON.stringify(data.clean(data.readHistory(lib2, copyFile))).includes('tok-copy-SECRET'), 'secret from the copy leaked');
fs.writeFileSync(path.join(TMP, 'mcp-conf.json'), JSON.stringify({ enabled: true, library: lib2, history: copyFile }));
assert.strictEqual(data.readConnector({ PRINTLOG_MCP_CONFIG: path.join(TMP, 'mcp-conf.json') }).history, path.resolve(copyFile));
assert.deepStrictEqual(data.readHistory(path.join(TMP, 'empty')).prints, [], 'no history yet = no prints');

// ---- the connector never writes: nothing new appeared in the fixture
const files = (d) => fs.readdirSync(d, { recursive: true }).sort();
const before = files(TMP);

// ---- stdio round trip with the bundled server (copied away from node_modules: it must be self-contained)
const bundle = path.join(ROOT, 'dist', 'mcp-server.js');
assert.ok(fs.existsSync(bundle), 'dist/mcp-server.js missing: run `node build.mjs` first (npm run check does)');
const alone = path.join(TMP, 'srv');
fs.mkdirSync(alone);
fs.copyFileSync(bundle, path.join(alone, 'mcp-server.js'));
const beforeSrv = files(TMP);

function rpc(proc) {
  let buf = '';
  const waiting = new Map();
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    }
  });
  let n = 0;
  return {
    call: (method, params) => new Promise((res, rej) => { const id = ++n; waiting.set(id, res); proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); setTimeout(() => rej(new Error(`${method}: no answer`)), 10000); }),
    notify: (method, params) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'),
  };
}

(async () => {
  const proc = cp.spawn(process.execPath, [path.join(alone, 'mcp-server.js')], { cwd: alone, env: { PATH: process.env.PATH, PRINTLOG_USERDATA: userData }, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  proc.stderr.on('data', (d) => { err += d; });
  const c = rpc(proc);
  try {
    const init = await c.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'printlog-test', version: '0' } });
    assert.strictEqual(init.result.serverInfo.name, 'printlog', JSON.stringify(init));
    assert.strictEqual(init.result.serverInfo.version, require('../../package.json').version);
    c.notify('notifications/initialized', {});
    const tl = await c.call('tools/list', {});
    const tools = tl.result.tools;
    assert.deepStrictEqual(tools.map((t) => t.name).sort(), ['get_print', 'get_timelapse', 'list_prints', 'list_timelapses']);
    for (const t of tools) {
      const a = t.annotations || {};
      assert.ok(a.readOnlyHint === true && a.destructiveHint === false && a.idempotentHint === true && a.openWorldHint === false, `${t.name} annotations ${JSON.stringify(a)}`);
    }
    const lp = await c.call('tools/call', { name: 'list_prints', arguments: { status: 'succeeded' } });
    assert.ok(!lp.result.isError, JSON.stringify(lp));
    const out = JSON.parse(lp.result.content[0].text);
    assert.deepStrictEqual(out.prints.map((p) => p.id), ['cloud-101']);
    noSecret(lp, 'stdio list_prints');
    const gp = await c.call('tools/call', { name: 'get_print', arguments: { id: 'cloud-101' } });
    noSecret(gp, 'stdio get_print');
    // switch turned off while Claude runs: the next call refuses
    fs.writeFileSync(path.join(userData, 'mcp.json'), JSON.stringify({ enabled: false, library }));
    const off = await c.call('tools/call', { name: 'list_timelapses', arguments: {} });
    assert.strictEqual(off.result.isError, true);
    assert.ok(/Enable the connector in PrintLog settings/.test(off.result.content[0].text));
    fs.writeFileSync(path.join(userData, 'mcp.json'), JSON.stringify({ enabled: true, library }));
    // Claude closes the pipe: the server exits by itself
    const code = await new Promise((res) => { proc.once('exit', (c2) => res(c2)); proc.stdin.end(); setTimeout(() => res('still running'), 5000); });
    assert.strictEqual(code, 0, `server did not exit after stdin closed (${code}) ${err}`);
    assert.deepStrictEqual(files(TMP), beforeSrv, 'the server wrote a file');
    assert.ok(before.every((f) => beforeSrv.includes(f)));
    console.log('mcp ok: 4 tools, no secrets, off = error, stdio round trip');
  } catch (e) {
    try { proc.kill(); } catch { }
    console.error(e && e.stack, err);
    process.exit(1);
  }
})();
