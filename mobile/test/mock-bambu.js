// A fake Bambu Cloud for trying the phone app without a real account (emulator screenshots, manual checks).
// Made-up data only. Run: node mobile/test/mock-bambu.js [port] [model.3mf]   (default 8790)
// With a 3MF (e.g. from fixtures/make_fixtures.py) the "Phone stand" prints can be opened in 3D.
// Build the app against it:  PRINTLOG_BAMBU_TEST_BASE=http://localhost:8790 npm run apk   (in mobile/)
// and forward the port to the emulator: adb reverse tcp:8790 tcp:8790. Sign in with any email, code 123456.
// Live status: MQTT 3.1.1 over WebSocket at ws://localhost:<port>/mqtt (password = the token), like Bambu's wss://…:8084/mqtt.
'use strict';
const http = require('http');
const zlib = require('zlib');
const fs = require('fs');
const crypto = require('crypto');
const port = +process.argv[2] || 8790;
const model3mf = process.argv[3] ? fs.readFileSync(process.argv[3]) : null;

// a small solid-colour PNG as a print cover
function png(w, h, [r, g, b]) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3);
  const rows = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) { const d = Math.hypot(x - w / 2, y - h / 1.8) < w / 3.2; row[1 + x * 3] = d ? r : 238; row[2 + x * 3] = d ? g : 236; row[3 + x * 3] = d ? b : 232; }
    rows.push(Buffer.from(row));
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const printers = [{ dev_id: '01P00TEST000001', name: 'Workshop P2S', dev_product_name: 'P2S' }, { dev_id: '03A00TEST000002', name: 'Desk A1', dev_product_name: 'A1' }];
const designs = [['Benchy', [255, 106, 19]], ['Cable clip', [40, 120, 220]], ['Planter pot', [60, 160, 90]], ['Phone stand', [30, 30, 30]], ['Gridfinity bin 2x3', [200, 200, 205]], ['Keychain', [220, 40, 120]], ['Lamp shade', [250, 220, 90]], ['Headphone hook', [120, 80, 200]], ['Articulated_Dragon_Keychain_2Sided_plate-1', [210, 210, 210]]];
const fil = [['PLA', 'FF6A13FF'], ['PETG', '1F7AE0FF'], ['PLA', '2E9E5AFF'], ['PLA', '1E1E1EFF'], ['ABS', 'C8C8CDFF'], ['TPU', 'DC2878FF']];
const now = Date.UTC(2026, 10, 21, 9, 0, 0);
const tasks = [];
for (let i = 0; i < 46; i++) {
  const [title, col] = designs[i % designs.length];
  const p = printers[i % 3 === 0 ? 1 : 0];
  const start = now - (i * 2.6 + 0.4) * 864e5 - (i % 5) * 3.1e6;
  const mins = 25 + ((i * 37) % 300);
  const status = i % 9 === 4 ? 4 : i % 13 === 7 ? 3 : 2;
  const f = fil[i % fil.length], f2 = fil[(i + 2) % fil.length];
  const w = Math.round((8 + ((i * 53) % 160)) * 100) / 100;
  tasks.push({
    id: 900000 + i, designId: 0, designTitle: title, title: `${title}${i % 4 ? '' : ' v2'}`, status, deviceId: p.dev_id, deviceName: p.name, deviceModel: p.dev_product_name,
    startTime: new Date(start).toISOString().replace(/\.\d+Z$/, 'Z'), endTime: new Date(start + (status === 2 ? mins : mins / 3) * 60000).toISOString().replace(/\.\d+Z$/, 'Z'),
    costTime: mins * 60, weight: w, plateIndex: 1, bedType: 'textured_plate', mode: 'cloud_file',
    cover: `__BASE__/cover/${i % designs.length}.png`, modelId: '', profileId: '0', instanceId: '0', projectId: model3mf && title === 'Phone stand' ? '7001' : '',
    amsDetailMapping: i % 2 ? [{ filamentType: f[0], targetColor: f[1], weight: w * 0.7 }, { filamentType: f2[0], targetColor: f2[1], weight: w * 0.3 }] : [{ filamentType: f[0], targetColor: f[1], weight: w }],
  });
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'none' })}.${b64({ username: 'u_1000001' })}.test`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const base = `http://${req.headers.host}`;
  const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    console.log(req.method, u.pathname + u.search, req.headers['x-bbl-client-version'] || '');
    if (u.pathname === '/files/phone_stand.3mf' && model3mf) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(model3mf); }
    if (u.pathname.startsWith('/cover/')) { const d = designs[+u.pathname.match(/\d+/)[0]] || designs[0]; res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png(160, 120, d[1])); }
    if (u.pathname === '/v1/user-service/user/sendemail/code') return json(200, {});
    if (u.pathname === '/v1/user-service/user/login') {
      const b = JSON.parse(body || '{}');
      if (b.code) return b.code === '123456' ? json(200, { accessToken: token }) : json(400, { code: 2 });
      return json(200, { loginType: 'verifyCode' });
    }
    if ((req.headers.authorization || '') !== `Bearer ${token}`) return json(401, {});
    if (u.pathname === '/v1/iot-service/api/user/project/7001') return json(200, { project_id: '7001', name: 'Phone stand', profiles: [{ url: `${base}/files/phone_stand.3mf` }] });
    if (u.pathname === '/v1/iot-service/api/user/bind') return json(200, { devices: printers });
    if (u.pathname === '/v1/user-service/my/tasks') {
      const off = +u.searchParams.get('offset') || 0, lim = +u.searchParams.get('limit') || 20;
      return json(200, { total: tasks.length, hits: JSON.parse(JSON.stringify(tasks.slice(off, off + lim)).replace(/__BASE__/g, base)) });
    }
    json(404, {});
  });
});
/* ---------------- live status: MQTT 3.1.1 over WebSocket (no npm deps: handshake + frames by hand) */
const tray = (id, type, sub, color, remain) => ({ id: String(id), tray_type: type, tray_sub_brands: sub, tray_color: color, remain, tray_weight: '1000', nozzle_temp_min: '190', nozzle_temp_max: '240' });
function fullReport(sn) {
  const started = Math.floor(Date.now() / 1000) - 47 * 60;
  if (sn === printers[0].dev_id) return { print: { // P2S, printing
    command: 'push_status', sequence_id: '1', msg: 0, gcode_state: 'RUNNING', subtask_name: 'Benchy', gcode_file: '/data/Metadata/plate_1.gcode', task_id: '900100', subtask_id: '900100', gcode_start_time: String(started),
    mc_percent: 42, mc_remaining_time: 63, layer_num: 88, total_layer_num: 210, stg_cur: 0, spd_lvl: 2, print_error: 0,
    nozzle_temper: 219.8, nozzle_target_temper: 220, bed_temper: 54.9, bed_target_temper: 55, chamber_temper: 31,
    cooling_fan_speed: '15', big_fan1_speed: '10', big_fan2_speed: '6', heatbreak_fan_speed: '15',
    nozzle_diameter: '0.4', nozzle_type: 'hardened_steel', wifi_signal: '-52dBm', sdcard: true, ipcam: { timelapse: 'enable' },
    lights_report: [{ node: 'chamber_light', mode: 'on' }],
    hms: [{ attr: 0x07002000, code: 0x00020001 }],
    ams: { ams_exist_bits: '1', tray_now: '1', ams: [{ id: '0', humidity: '4', humidity_raw: '28', temp: '26.4', tray: [tray(0, 'PLA', 'PLA Basic', 'FF6A13FF', 76), tray(1, 'PLA', 'PLA Matte', '1E1E1EFF', 41), tray(2, 'PETG', 'PETG HF', '1F7AE0FF', 9), { id: '3' }] }] },
    vt_tray: { id: '254', tray_type: '' },
  } };
  return { print: { // A1, idle, AMS Lite
    command: 'push_status', sequence_id: '1', msg: 0, gcode_state: 'IDLE', subtask_name: '', gcode_file: '', mc_percent: 0, mc_remaining_time: 0, layer_num: 0, total_layer_num: 0, print_error: 0,
    nozzle_temper: 27, nozzle_target_temper: 0, bed_temper: 25, bed_target_temper: 0, cooling_fan_speed: '0', heatbreak_fan_speed: '0',
    nozzle_diameter: '0.4', nozzle_type: 'stainless_steel', wifi_signal: '-61dBm', sdcard: false, hms: [],
    ams: { ams_exist_bits: '1', tray_now: '255', ams: [{ id: '0', humidity: '5', temp: '0.0', tray: [tray(0, 'PLA', 'PLA Basic', 'FFFFFFFF', -1), tray(1, 'TPU', 'TPU 95A', 'DC2878FF', 63), { id: '2' }, { id: '3' }] }] },
  } };
}
const version = (sn) => ({ info: { command: 'get_version', sequence_id: '1', module: [
  { name: 'ota', sw_ver: sn === printers[0].dev_id ? '01.01.02.00' : '01.04.00.00', hw_ver: '', sn, product_name: printers.find((p) => p.dev_id === sn)?.dev_product_name || '' },
  { name: 'mc', sw_ver: '00.00.34.21', hw_ver: 'MC07', sn: 'MC' + sn.slice(-6) },
  { name: 'ams/0', sw_ver: '00.00.07.89', hw_ver: 'AMS08', sn: 'AMS' + sn.slice(-6) },
] } });
const wsFrame = (data, op = 2) => {
  const n = data.length;
  const h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([h, data]);
};
const mqLen = (n) => { const out = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 0x80; out.push(d); } while (n); return Buffer.from(out); };
const mqStr = (s) => { const b = Buffer.from(s); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
server.on('upgrade', (req, sock) => {
  const u = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (u.pathname !== '/mqtt' || !key) { sock.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
  const proto = String(req.headers['sec-websocket-protocol'] || '').split(',').map((x) => x.trim()).includes('mqtt');
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${proto ? 'Sec-WebSocket-Protocol: mqtt\r\n' : ''}\r\n`);
  console.log('MQTT/WS connection');
  let wbuf = Buffer.alloc(0), frag = [], mbuf = Buffer.alloc(0), authed = false;
  const subs = new Set();
  const tick = { n: 0 };
  const send = (type, body) => { if (!sock.destroyed) sock.write(wsFrame(Buffer.concat([Buffer.from([type]), mqLen(body.length), body]))); };
  const publish = (topic, o) => send(0x30, Buffer.concat([mqStr(topic), Buffer.from(JSON.stringify(o))]));
  // a small partial update every 2 s for the printing printer (progress, temperatures, one AMS tray)
  const timer = setInterval(() => {
    const sn = printers[0].dev_id;
    if (!authed || !subs.has(sn)) return;
    tick.n++;
    publish(`device/${sn}/report`, { print: { command: 'push_status', sequence_id: String(100 + tick.n), mc_percent: Math.min(99, 42 + tick.n), mc_remaining_time: Math.max(1, 63 - tick.n), layer_num: 88 + 2 * tick.n,
      nozzle_temper: 219 + (tick.n % 3) * 0.5, bed_temper: 55 - (tick.n % 2) * 0.2, ams: { ams: [{ id: '0', tray: [{ id: '1', remain: Math.max(0, 41 - tick.n) }] }] } } });
  }, 2000);
  const close = () => { clearInterval(timer); if (!sock.destroyed) { try { sock.end(wsFrame(Buffer.alloc(0), 8)); } catch { } } };
  const onPacket = (h, body) => {
    const type = h >> 4;
    if (type === 1) { // CONNECT
      let o = 2 + body.readUInt16BE(0); // protocol name
      const flags = body[o + 1]; o += 4; // level, flags, keepalive
      const rd = () => { const l = body.readUInt16BE(o); const s = body.subarray(o + 2, o + 2 + l).toString('utf8'); o += 2 + l; return s; };
      rd(); // client id
      if (flags & 0x04) { rd(); rd(); } // will
      const user = flags & 0x80 ? rd() : '', pass = flags & 0x40 ? rd() : '';
      authed = pass === token && /^u_\d+$/.test(user);
      console.log('MQTT CONNECT', user, authed ? 'ok' : 'refused');
      send(0x20, Buffer.from([0, authed ? 0 : 5]));
      if (!authed) setTimeout(close, 50);
    } else if (!authed) close();
    else if (type === 8) { // SUBSCRIBE
      const pid = body.subarray(0, 2);
      let o = 2; const rcs = [];
      while (o < body.length) { const l = body.readUInt16BE(o); const t = body.subarray(o + 2, o + 2 + l).toString('utf8'); o += 3 + l; const m = t.match(/^device\/([^/]+)\/report$/); if (m) subs.add(m[1]); rcs.push(0); }
      send(0x90, Buffer.concat([pid, Buffer.from(rcs)]));
    } else if (type === 3) { // PUBLISH (QoS 0 from the app)
      const l = body.readUInt16BE(0);
      const topic = body.subarray(2, 2 + l).toString('utf8');
      const m = topic.match(/^device\/([^/]+)\/request$/);
      let j = {}; try { j = JSON.parse(body.subarray(2 + l).toString('utf8')); } catch { }
      if (!m || !printers.some((p) => p.dev_id === m[1])) return;
      if (j.pushing && j.pushing.command === 'pushall') publish(`device/${m[1]}/report`, fullReport(m[1]));
      if (j.info && j.info.command === 'get_version') publish(`device/${m[1]}/report`, version(m[1]));
    } else if (type === 12) send(0xD0, Buffer.alloc(0)); // PINGREQ
    else if (type === 14) close(); // DISCONNECT
  };
  const onMessage = (data) => {
    mbuf = Buffer.concat([mbuf, data]);
    while (mbuf.length >= 2) {
      let mult = 1, len = 0, i = 1, d;
      do { if (i >= mbuf.length) return; d = mbuf[i++]; len += (d & 127) * mult; mult *= 128; } while (d & 128);
      if (mbuf.length < i + len) return;
      const h = mbuf[0], body = mbuf.subarray(i, i + len);
      mbuf = mbuf.subarray(i + len);
      onPacket(h, body);
    }
  };
  sock.on('data', (d) => {
    wbuf = Buffer.concat([wbuf, d]);
    while (wbuf.length >= 2) {
      const fin = wbuf[0] & 0x80, op = wbuf[0] & 15, masked = wbuf[1] & 0x80;
      let n = wbuf[1] & 127, o = 2;
      if (n === 126) { if (wbuf.length < 4) return; n = wbuf.readUInt16BE(2); o = 4; } else if (n === 127) { if (wbuf.length < 10) return; n = Number(wbuf.readBigUInt64BE(2)); o = 10; }
      const mask = masked ? wbuf.subarray(o, o + 4) : null;
      if (masked) o += 4;
      if (wbuf.length < o + n) return;
      const p = Buffer.from(wbuf.subarray(o, o + n));
      wbuf = wbuf.subarray(o + n);
      if (mask) for (let k = 0; k < p.length; k++) p[k] ^= mask[k & 3];
      if (op === 8) { close(); return; }
      if (op === 9) { sock.write(wsFrame(p, 10)); continue; }
      if (op === 10) continue;
      frag.push(p);
      if (fin) { const m = Buffer.concat(frag); frag = []; onMessage(m); }
    }
  });
  sock.on('close', () => clearInterval(timer));
  sock.on('error', () => clearInterval(timer));
});
server.listen(port, () => console.log(`mock Bambu Cloud on http://localhost:${port}`));
