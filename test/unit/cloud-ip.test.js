// Cloud-only setups: the printer's home-network address from its report (net.info[].ip) opens its storage
// (print files, timelapses) without an IP in Settings. And signing in with a password asks Bambu for no second code.
const assert = require('assert');
const { reportedIp, LiveWatcher } = require('../../app/live');
const { Engine } = require('../../app/engine');

const ipNum = (s) => s.split('.').map(Number).reduceRight((n, b) => n * 256 + b, 0); // first byte lowest

// decoding
assert.strictEqual(reportedIp({ net: { info: [{ ip: ipNum('192.168.1.50'), mask: ipNum('255.255.255.0') }, { ip: 0, mask: 0 }] } }), '192.168.1.50');
assert.strictEqual(reportedIp({ net: { info: [{ ip: 0 }, { ip: ipNum('10.0.0.7') }] } }), '10.0.0.7', 'second interface');
assert.strictEqual(reportedIp({ net: { info: [{ ip: ipNum('172.20.3.4') }] } }), '172.20.3.4');
assert.strictEqual(reportedIp({ net: { info: [{ ip: ipNum('8.8.8.8') }] } }), '', 'public address ignored');
assert.strictEqual(reportedIp({ net: { info: [{ ip: ipNum('192.168.1.255') }] } }), '', 'broadcast ignored');
assert.strictEqual(reportedIp({}), '');
assert.strictEqual(reportedIp(null), '');

// LiveWatcher tells the engine once per new address
{
  const got = [];
  const out = { setPrinter() {}, addPrint: () => true, write() {} };
  const w = new LiveWatcher(out, 'SN1', 'P', 'cloud');
  w.onIp = (ip) => got.push(ip);
  w.onReport({ print: { gcode_state: 'IDLE', net: { info: [{ ip: ipNum('192.168.1.50') }] } } });
  w.onReport({ print: { mc_percent: 1 } });
  w.onReport({ print: { net: { info: [{ ip: ipNum('192.168.1.50') }] } } });
  assert.deepStrictEqual(got, ['192.168.1.50'], 'same address reported once');
  w.onReport({ print: { net: { info: [{ ip: ipNum('192.168.1.51') }] } } });
  assert.deepStrictEqual(got, ['192.168.1.50', '192.168.1.51'], 'a new address (DHCP) is reported');
}

// Engine: learned as lanIp, used for storage, never over an IP from Settings
{
  const cfg = { mode: 'cloud', printers: [{ serial: 'SN1', name: 'P', access_code: 'x' }], options: {} };
  let saved = 0;
  const writes = [];
  const e = new Engine({ getConfig: () => cfg, saveConfig: () => saved++, log: () => {} });
  e.loopTimelapse = () => {};
  e.out = { data: { prints: [{ key: 'cloud-1', serial: 'SN1', modelGone: true }, { key: 'cloud-2', serial: 'SN1', modelGone: true, storageMiss: 'x' }, { key: 'cloud-3', serial: 'SN2', modelGone: true }] }, write: (t) => writes.push(t) };
  assert.strictEqual(Engine.lanPrinter(cfg, { serial: 'SN1' }), null, 'no address yet');

  e.learnIp('SN1', '192.168.1.50');
  assert.strictEqual(cfg.printers[0].lanIp, '192.168.1.50');
  assert.strictEqual(cfg.printers[0].ip, undefined, 'the Settings IP stays empty');
  assert.strictEqual(saved, 1);
  assert.strictEqual(Engine.lanPrinter(cfg, { serial: 'SN1' }).ip, '192.168.1.50', 'storage search uses the learned address');
  assert.strictEqual(e.out.data.prints[0].modelGone, undefined, 'a print given up on gets another chance');
  assert.strictEqual(e.out.data.prints[1].modelGone, true, 'not one already searched for on the printer');
  assert.strictEqual(e.out.data.prints[2].modelGone, true, 'not another printer\'s');
  e.learnIp('SN1', '192.168.1.50');
  assert.strictEqual(saved, 1, 'the same address is not saved again');

  // timelapses / storage: only while the printer is online (a fresh report), not after a failed connect
  const p = cfg.printers[0];
  assert.strictEqual(e.storagePrinter(p), null, 'no live link to the printer');
  e.watchers.SN1 = { lanUp: false, fullAt: Date.now() };
  assert.strictEqual(e.storagePrinter(p).ip, '192.168.1.50');
  e.watchers.SN1.fullAt = Date.now() - 20 * 60000;
  assert.strictEqual(e.storagePrinter(p), null, 'old report: the printer may be off or the address stale');
  e.watchers.SN1.fullAt = Date.now();
  e.storageDown = new Map([['SN1', Date.now()]]);
  assert.strictEqual(e.storagePrinter(p), null, 'just failed to connect: waits');
  e.storageDown.clear();

  // an IP set in Settings wins and is not replaced
  cfg.printers[0] = { ...p, ip: '192.168.1.9' };
  e.learnIp('SN1', '192.168.1.77');
  assert.strictEqual(cfg.printers[0].lanIp, '192.168.1.50');
  assert.strictEqual(Engine.lanPrinter(cfg, { serial: 'SN1' }).ip, '192.168.1.9');
  e.watchers.SN1 = { lanUp: true, fullAt: Date.now() };
  assert.strictEqual(e.storagePrinter(cfg.printers[0]).ip, '192.168.1.9');
}

// login with e-mail + password: Bambu e-mails the code with its "verifyCode" answer; the app must not ask for another
(async () => {
  const e = new Engine({ getConfig: () => ({}), saveConfig() {}, log: () => {} });
  const { BambuCloud } = require('../../app/engine');
  const orig = { lp: BambuCloud.prototype.loginPassword, sc: BambuCloud.prototype.sendEmailCode };
  let sent = 0;
  BambuCloud.prototype.loginPassword = async () => ({ loginType: 'verifyCode' });
  BambuCloud.prototype.sendEmailCode = async () => { sent++; };
  try {
    const r = await e.login({ email: 'a@example.com', password: 'p' });
    assert.deepStrictEqual(r, { need: 'code' });
    assert.strictEqual(sent, 0, 'a second code e-mail was requested');
    const r2 = await e.login({ email: 'a@example.com', codeOnly: true });
    assert.deepStrictEqual(r2, { need: 'code' });
    assert.strictEqual(sent, 1, 'code-only sign-in (Google / Apple accounts) still asks for the code');
  } finally { BambuCloud.prototype.loginPassword = orig.lp; BambuCloud.prototype.sendEmailCode = orig.sc; }
  console.log('cloud-only: printer address from its report; one code e-mail per sign-in');
})().catch((err) => { console.error(err); process.exit(1); });
