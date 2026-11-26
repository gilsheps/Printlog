// Live status: LiveWatcher merging partial reports, and the phone's MQTT-over-WebSocket client against the mock cloud.
const assert = require('assert');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { LiveWatcher, mergeDeep, hmsCode } = require('../../app/live');
const engine = require('../../app/engine');
const { startLive, brokerUrl } = require('../../mobile/src/live-mobile');

assert.strictEqual(engine.LiveWatcher, LiveWatcher, 'engine.js re-exports the shared LiveWatcher');
assert.strictEqual(hmsCode(0x07002000, 0x00020001), '0700_2000_0002_0001');
assert.deepStrictEqual(mergeDeep({ a: [{ id: '0', x: 1 }], b: 1 }, { a: [{ id: 0, y: 2 }, { id: '1', x: 3 }] }), { a: [{ id: 0, x: 1, y: 2 }, { id: '1', x: 3 }], b: 1 });

// LiveWatcher: a full report, then partial ones (AMS trays merged by id), then the print ends
{
  const calls = [], prints = [];
  const out = { setPrinter: (s, info, th) => calls.push({ s, info, th }), addPrint: (e) => (prints.push(e), true), write: () => {} };
  const w = new LiveWatcher(out, 'SN1', 'P', 'cloud');
  w.onReport({ print: { gcode_state: 'RUNNING', mc_percent: 10, subtask_name: 'Job', task_id: '77', ams: { tray_now: '0', ams: [{ id: '0', humidity: '3', tray: [{ id: '0', tray_type: 'PLA', remain: 50 }, { id: '1', tray_type: 'PETG', remain: 20 }] }] } } });
  w.onReport({ print: { mc_percent: 11, ams: { ams: [{ id: '0', tray: [{ id: '1', remain: 19 }] }] } } });
  const trays = w.full.ams.ams[0].tray;
  assert.strictEqual(trays.length, 2);
  assert.deepStrictEqual(trays[1], { id: '1', tray_type: 'PETG', remain: 19 });
  assert.strictEqual(trays[0].tray_type, 'PLA');
  assert.strictEqual(w.full.ams.ams[0].humidity, '3');
  assert.strictEqual(w.full.mc_percent, 11);
  assert.strictEqual(calls.at(-1).info.state, 'running');
  assert.strictEqual(calls.at(-1).info.progress, 11);
  assert.strictEqual(calls.at(-1).th, true, 'same state: throttled write');
  w.onReport({ print: { gcode_state: 'FINISH' } });
  assert.strictEqual(prints.length, 1);
  assert.strictEqual(prints[0].key, 'live-SN1-77');
  assert.strictEqual(prints[0].result, 'ok');
  assert.strictEqual(prints[0].source, 'cloud-live');
  w.onReport({ info: { module: [{ name: 'ota', sw_ver: '1.0' }] } });
  assert.strictEqual(w.modules[0].sw, '1.0');
}

assert.strictEqual(brokerUrl({ cloud: { region: 'global' } }), 'wss://us.mqtt.bambulab.com:8084/mqtt');
assert.strictEqual(brokerUrl({ cloud: { region: 'china' } }), 'wss://cn.mqtt.bambulab.com:8084/mqtt');
assert.strictEqual(brokerUrl({}, 'http://localhost:8791'), 'ws://localhost:8791/mqtt');

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (fn, ms, what) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timed out: ' + what); };

(async () => {
  if (typeof WebSocket === 'undefined') { console.log('skipped the WebSocket part (no global WebSocket in this Node)'); return; }
  const port = await freePort();
  const mock = spawn(process.execPath, [path.join(__dirname, '../../mobile/test/mock-bambu.js'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  const lives = [];
  try {
    await new Promise((res, rej) => { mock.stdout.on('data', (d) => { if (/mock Bambu Cloud/.test(d)) res(); }); mock.on('exit', rej); });
    const base = `http://localhost:${port}`;
    const { accessToken: token } = await (await fetch(base + '/v1/user-service/user/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '123456' }) })).json();
    const printers = [{ serial: '01P00TEST000001', name: 'Workshop P2S', model: 'P2S' }, { serial: '03A00TEST000002', name: 'Desk A1', model: 'A1' }];
    // the right token: reports arrive, printer() has the full state
    let writes = 0;
    const out = { printers: {}, prints: [] };
    const live = startLive({ cfg: { cloud: { region: 'global', token, user: 'u_1000001' }, printers }, out, onWrite: () => { writes++; }, testBase: base });
    lives.push(live);
    await until(() => live.printer('01P00TEST000001').report && live.printer('03A00TEST000002').report && live.printer('01P00TEST000001').modules.length, 5000, 'first reports');
    const d = live.printer('01P00TEST000001');
    assert.strictEqual(d.conn, 'cloud');
    assert.strictEqual(d.ip, '');
    assert.strictEqual(d.cam, false);
    assert.strictEqual(d.model, 'P2S');
    assert.strictEqual(d.report.gcode_state, 'RUNNING');
    assert.strictEqual(d.report.ams.ams[0].tray.length, 4);
    assert.strictEqual(d.status.state, 'running');
    assert.strictEqual(out.printers['01P00TEST000001'].conn, 'cloud');
    assert.strictEqual(live.printer('03A00TEST000002').report.gcode_state, 'IDLE');
    assert.ok(writes > 0, 'out written');
    const p0 = d.report.mc_percent;
    await until(() => live.printer('01P00TEST000001').report.mc_percent > p0, 5000, 'partial update');
    const t = live.printer('01P00TEST000001').report.ams.ams[0].tray;
    assert.strictEqual(t.length, 4);
    assert.strictEqual(t[1].tray_type, 'PLA', 'partial tray update keeps the rest of the tray');
    assert.ok(t[1].remain < 41);
    live.stop();
    assert.strictEqual(live.connected, false);
    live.restart();
    await until(() => live.connected, 5000, 'reconnect after restart');
    live.stop();

    // a wrong token: the broker refuses, and the printers say why
    const out2 = { printers: {}, prints: [] };
    const bad = startLive({ cfg: { cloud: { region: 'global', token: 'nope', user: 'u_1000001' }, printers }, out: out2, onWrite: () => {}, testBase: base });
    lives.push(bad);
    await until(() => (out2.printers['01P00TEST000001'] || {}).conn === 'error', 5000, 'refused');
    await new Promise((r) => setTimeout(r, 300)); // the close after the refusal must not hide the reason
    assert.strictEqual(out2.printers['01P00TEST000001'].conn, 'error');
    assert.ok(out2.printers['01P00TEST000001'].error);
    assert.strictEqual(bad.printer('01P00TEST000001').conn, 'error');
    assert.strictEqual(bad.printer('01P00TEST000001').report, null);
    bad.stop();

    // no token: nothing is started
    const none = startLive({ cfg: { cloud: { region: 'global' }, printers }, out: { printers: {}, prints: [] }, onWrite: () => {} });
    assert.strictEqual(none.connected, false);
    none.stop();
    console.log('live watcher + WebSocket MQTT ok');
  } finally {
    lives.forEach((l) => l.stop());
    mock.kill();
  }
})().catch((e) => { console.error(e); process.exit(1); });
