// helper/shelf_sync.py (the old Python helper) must never write over the desktop app's encrypted history
// (PLHIST1 magic) or a file it can't read: it starts read-only and logs why. Needs python3; skipped without it.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hs = require('../../app/history-store.js');

const py = ['python3', 'python'].find((p) => { try { return spawnSync(p, ['--version']).status === 0; } catch { return false; } });
if (!py) { console.log('skipped: no python3'); process.exit(0); }

const helper = path.join(__dirname, '..', '..', 'helper', 'shelf_sync.py');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'printlog-helper-home-'));
// load the helper as a module (its main() doesn't run), make an Output, write through it, report
const script = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("shelf_sync", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
o = m.Output(sys.argv[2], {"mode": "cloud"})
o.set_helper(lastSync="x")
o.add_print({"key": "cloud-9", "source": "cloud", "serial": "S", "start": "2026-11-28T10:00:00Z", "end": "2026-11-28T11:00:00Z"})
o.write()
print(json.dumps({"readOnly": o.read_only, "prints": len(o.data["prints"])}))
`;
function run(lib) {
  const r = spawnSync(py, ['-I', '-c', script, helper, lib], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  return { out: JSON.parse(lines.pop()), log: lines.join('\n') };
}
function lib(content) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'printlog-helper-lib-'));
  fs.mkdirSync(path.join(d, '.shelf'));
  if (content != null) fs.writeFileSync(hs.historyFile(d), content);
  return d;
}

// 1. encrypted by the app: refused, file byte for byte the same, a clear log line
{
  const enc = hs.encrypt(Buffer.alloc(32, 7), JSON.stringify({ prints: [{ key: 'cloud-1' }] }));
  const d = lib(enc);
  const r = run(d);
  assert.strictEqual(r.out.readOnly, true);
  assert(/encrypted by the PrintLog desktop app/.test(r.log), r.log);
  assert(fs.readFileSync(hs.historyFile(d)).equals(enc), 'not overwritten');
  assert(!fs.existsSync(hs.historyFile(d) + '.tmp'));
}
// 2. a damaged file: not overwritten either
{
  const d = lib('{"prints": [');
  const r = run(d);
  assert.strictEqual(r.out.readOnly, true);
  assert.strictEqual(fs.readFileSync(hs.historyFile(d), 'utf8'), '{"prints": [');
}
// 3. a plain file (and none at all): written as before
{
  const d = lib(JSON.stringify({ prints: [{ key: 'cloud-1', source: 'cloud' }] }));
  const r = run(d);
  assert.strictEqual(r.out.readOnly, false);
  assert.strictEqual(JSON.parse(fs.readFileSync(hs.historyFile(d), 'utf8')).prints.length, 2);
  const e = lib(null);
  assert.strictEqual(run(e).out.readOnly, false);
  assert(fs.existsSync(hs.historyFile(e)));
}
console.log('python helper: refuses the encrypted / damaged history, writes a plain one');
