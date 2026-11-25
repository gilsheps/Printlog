// A fake Bambu Cloud for trying the phone app without a real account (emulator screenshots, manual checks).
// Made-up data only. Run: node mobile/test/mock-bambu.js [port] [model.3mf]   (default 8790)
// With a 3MF (e.g. from fixtures/make_fixtures.py) the "Phone stand" prints can be opened in 3D.
// Build the app against it:  PRINTLOG_BAMBU_TEST_BASE=http://localhost:8790 npm run apk   (in mobile/)
// and forward the port to the emulator: adb reverse tcp:8790 tcp:8790. Sign in with any email, code 123456.
'use strict';
const http = require('http');
const zlib = require('zlib');
const fs = require('fs');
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

http.createServer((req, res) => {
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
}).listen(port, () => console.log(`mock Bambu Cloud on http://localhost:${port}`));
