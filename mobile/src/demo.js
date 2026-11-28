// Demo mode for the phone app: made-up printers and prints, no Bambu account and no network.
// For looking around without a printer, and for app-store review (Bambu's sign-in always asks for a
// code sent by e-mail, which a reviewer can't receive). The same shapes as Bambu Cloud's answers
// (see mobile/test/mock-bambu.js), served to BambuCloud through nativeFetch and to the live status
// through a WebSocket look-alike. Nothing here reaches a server.
import { zipSync, strToU8 } from 'fflate';

export const DEMO_BASE = 'https://demo.printlog.invalid';
const b64u = (o) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const DEMO_TOKEN = `${b64u({ alg: 'none' })}.${b64u({ username: 'u_demo' })}.demo`;
export const DEMO_EMAIL = 'Demo';
export const isDemoKey = (k) => String(k || '').startsWith('cloud-demo-');

const printers = [{ dev_id: 'DEMO0000000001', name: 'Workshop P2S', dev_product_name: 'P2S' }, { dev_id: 'DEMO0000000002', name: 'Desk A1', dev_product_name: 'A1' }];
const designs = [['Benchy', '#FF6A13'], ['Cable clip', '#2878DC'], ['Planter pot', '#3CA05A'], ['Phone stand', '#1E1E1E'], ['Gridfinity bin 2x3', '#C8C8CD'], ['Keychain', '#DC2878'], ['Lamp shade', '#FADC5A'], ['Headphone hook', '#7850C8']];
const fil = [['PLA', 'FF6A13FF'], ['PETG', '1F7AE0FF'], ['PLA', '2E9E5AFF'], ['PLA', '1E1E1EFF'], ['ABS', 'C8C8CDFF'], ['TPU', 'DC2878FF']];
const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');

// 46 prints over the last few months, ending yesterday (so the lists and the statistics have something to show)
let taskList = null;
function tasks() {
  if (taskList) return taskList;
  const now = Date.now();
  taskList = [];
  for (let i = 0; i < 46; i++) {
    const [title] = designs[i % designs.length];
    const p = printers[i % 3 === 0 ? 1 : 0];
    const start = now - (i * 2.6 + 0.9) * 864e5 - (i % 5) * 3.1e6;
    const mins = 25 + ((i * 37) % 300);
    const status = i % 9 === 4 ? 4 : i % 13 === 7 ? 3 : 2;
    const f = fil[i % fil.length], f2 = fil[(i + 2) % fil.length];
    const w = Math.round((8 + ((i * 53) % 160)) * 100) / 100;
    taskList.push({
      id: `demo-${i}`, designId: 0, designTitle: title, title: `${title}${i % 4 ? '' : ' v2'}`, status, deviceId: p.dev_id, deviceName: p.name, deviceModel: p.dev_product_name,
      startTime: iso(start), endTime: iso(start + (status === 2 ? mins : mins / 3) * 60000),
      costTime: mins * 60, weight: w, plateIndex: 1, bedType: 'textured_plate', mode: 'cloud_file',
      cover: `${DEMO_BASE}/cover/${i % designs.length}.png`, modelId: '', profileId: '0', instanceId: '0', projectId: `demo-${i % designs.length}`,
      amsDetailMapping: i % 2 ? [{ filamentType: f[0], targetColor: f[1], weight: w * 0.7 }, { filamentType: f2[0], targetColor: f2[1], weight: w * 0.3 }] : [{ filamentType: f[0], targetColor: f[1], weight: w }],
    });
  }
  return taskList;
}

const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
// a print cover: the design's colour as a soft-cornered block on a light plate
function cover(i) {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const g = c.getContext('2d');
  g.fillStyle = '#EEECE8'; g.fillRect(0, 0, 320, 240);
  g.fillStyle = 'rgba(0,0,0,.10)'; g.beginPath(); g.ellipse(160, 188, 92, 14, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = (designs[i] || designs[0])[1];
  const x = 84, y = 52, w = 152, h = 132, r = 26;
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(x + 18, y + 16, w - 36, 10);
  return fromB64(c.toDataURL('image/png').split(',')[1]);
}
// a small 3MF per design (a few boxes each), so every demo print opens in 3D
const SHAPES = [
  [[0, 0, 0, 60, 30, 14], [8, 4, 14, 44, 26, 30], [28, 10, 30, 38, 20, 46]], // Benchy: hull, cabin, funnel
  [[0, 0, 0, 30, 12, 4], [0, 0, 4, 4, 12, 16], [26, 0, 4, 30, 12, 16], [0, 0, 16, 12, 12, 20]], // Cable clip
  [[0, 0, 0, 60, 60, 4], [0, 0, 4, 60, 4, 50], [0, 56, 4, 60, 60, 50], [0, 4, 4, 4, 56, 50], [56, 4, 4, 60, 56, 50]], // Planter pot
  [[0, 0, 0, 70, 80, 6], [0, 68, 6, 70, 80, 90], [0, 0, 6, 70, 8, 18]], // Phone stand
  [[0, 0, 0, 84, 126, 3], [0, 0, 3, 84, 3, 40], [0, 123, 3, 84, 126, 40], [0, 3, 3, 3, 123, 40], [81, 3, 3, 84, 123, 40]], // Gridfinity bin
  [[0, 0, 0, 50, 20, 3], [50, 4, 0, 62, 16, 3]], // Keychain
  [[0, 0, 0, 80, 80, 3], [10, 10, 3, 70, 70, 60], [20, 20, 60, 60, 60, 110]], // Lamp shade
  [[0, 0, 0, 40, 6, 60], [0, 6, 0, 40, 60, 6], [0, 54, 6, 40, 60, 22]], // Headphone hook
];
const models = [];
function model3mf(i) {
  if (models[i]) return models[i];
  const v = [], f = [];
  for (const [x0, y0, z0, x1, y1, z1] of SHAPES[i] || SHAPES[0]) {
    const o = v.length;
    v.push([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    for (const t of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) f.push(t.map((n) => n + o));
  }
  const mesh = `<mesh><vertices>${v.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${f.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh>`;
  const xml = `<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model">${mesh}</object></resources><build><item objectid="1"/></build></model>`;
  return (models[i] = zipSync({ '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'), '3D/3dmodel.model': strToU8(xml) }));
}

// the answer to one request, shaped like the Response that nativeFetch gives BambuCloud
export async function demoFetch(url) {
  const u = new URL(url);
  const res = (status, body, type) => {
    const bytes = body instanceof Uint8Array ? body : new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
    return {
      ok: status >= 200 && status < 300, status,
      headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? type || 'application/json' : null), getSetCookie: () => [] },
      text: async () => new TextDecoder().decode(bytes),
      arrayBuffer: async () => bytes.slice().buffer,
    };
  };
  const p = u.pathname;
  if (p.startsWith('/cover/')) return res(200, cover(+(p.match(/\d+/) || [0])[0]), 'image/png');
  const mf = p.match(/^\/files\/(\d+)\/[^/]+\.3mf$/);
  if (mf) return res(200, model3mf(+mf[1]), 'application/octet-stream');
  if (p === '/v1/iot-service/api/user/bind') return res(200, { devices: printers });
  const pr = p.match(/^\/v1\/iot-service\/api\/user\/project\/demo-(\d+)$/);
  if (pr && designs[+pr[1]]) return res(200, { project_id: `demo-${pr[1]}`, name: designs[+pr[1]][0], profiles: [{ url: `${DEMO_BASE}/files/${pr[1]}/${encodeURIComponent(designs[+pr[1]][0])}.3mf` }] });
  if (p === '/v1/user-service/my/tasks') {
    const off = +u.searchParams.get('offset') || 0, lim = +u.searchParams.get('limit') || 20;
    const all = tasks();
    return res(200, { total: all.length, hits: all.slice(off, off + lim) });
  }
  return res(404, {});
}

/* ---------------- live status: what Bambu's MQTT broker would send, behind a WebSocket look-alike */
const tray = (id, type, sub, color, remain) => ({ id: String(id), tray_type: type, tray_sub_brands: sub, tray_color: color, remain, tray_weight: '1000', nozzle_temp_min: '190', nozzle_temp_max: '240' });
function fullReport(sn) {
  const started = Math.floor(Date.now() / 1000) - 47 * 60;
  if (sn === printers[0].dev_id) return { print: { // printing
    command: 'push_status', sequence_id: '1', msg: 0, gcode_state: 'RUNNING', subtask_name: 'Benchy', gcode_file: '/data/Metadata/plate_1.gcode', task_id: 'demo-live', subtask_id: 'demo-live', gcode_start_time: String(started),
    mc_percent: 42, mc_remaining_time: 63, layer_num: 88, total_layer_num: 210, stg_cur: 0, spd_lvl: 2, print_error: 0,
    nozzle_temper: 219.8, nozzle_target_temper: 220, bed_temper: 54.9, bed_target_temper: 55, chamber_temper: 31,
    cooling_fan_speed: '15', big_fan1_speed: '10', big_fan2_speed: '6', heatbreak_fan_speed: '15',
    nozzle_diameter: '0.4', nozzle_type: 'hardened_steel', wifi_signal: '-52dBm', sdcard: true, ipcam: { timelapse: 'enable' },
    lights_report: [{ node: 'chamber_light', mode: 'on' }], hms: [],
    ams: { ams_exist_bits: '1', tray_now: '1', ams: [{ id: '0', humidity: '4', humidity_raw: '28', temp: '26.4', tray: [tray(0, 'PLA', 'PLA Basic', 'FF6A13FF', 76), tray(1, 'PLA', 'PLA Matte', '1E1E1EFF', 41), tray(2, 'PETG', 'PETG HF', '1F7AE0FF', 58), { id: '3' }] }] },
    vt_tray: { id: '254', tray_type: '' },
  } };
  return { print: { // idle
    command: 'push_status', sequence_id: '1', msg: 0, gcode_state: 'IDLE', subtask_name: '', gcode_file: '', mc_percent: 0, mc_remaining_time: 0, layer_num: 0, total_layer_num: 0, print_error: 0,
    nozzle_temper: 27, nozzle_target_temper: 0, bed_temper: 25, bed_target_temper: 0, cooling_fan_speed: '0', heatbreak_fan_speed: '0',
    nozzle_diameter: '0.4', nozzle_type: 'stainless_steel', wifi_signal: '-61dBm', sdcard: false, hms: [],
    ams: { ams_exist_bits: '1', tray_now: '255', ams: [{ id: '0', humidity: '5', temp: '0.0', tray: [tray(0, 'PLA', 'PLA Basic', 'FFFFFFFF', -1), tray(1, 'TPU', 'TPU 95A', 'DC2878FF', 63), { id: '2' }, { id: '3' }] }] },
  } };
}
const version = (sn) => ({ info: { command: 'get_version', sequence_id: '1', module: [
  { name: 'ota', sw_ver: sn === printers[0].dev_id ? '01.01.02.00' : '01.04.00.00', hw_ver: '', sn, product_name: (printers.find((p) => p.dev_id === sn) || {}).dev_product_name || '' },
  { name: 'mc', sw_ver: '00.00.34.21', hw_ver: 'MC07', sn: 'MC' + sn.slice(-6) },
  { name: 'ams/0', sw_ver: '00.00.07.89', hw_ver: 'AMS08', sn: 'AMS' + sn.slice(-6) },
] } });
const enc = new TextEncoder(), dec = new TextDecoder();
const mqLen = (n) => { const out = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 0x80; out.push(d); } while (n); return out; };
const mqStr = (s) => { const b = enc.encode(s); return [(b.length >> 8) & 255, b.length & 255, ...b]; };
// stands in for `new WebSocket(url, 'mqtt')` in live-mobile.js: each send() is one whole MQTT packet from the app
export class DemoSocket {
  constructor() {
    this.readyState = 0; this.binaryType = 'arraybuffer'; this.subs = new Set(); this.n = 0;
    setTimeout(() => { if (this.readyState !== 0) return; this.readyState = 1; if (this.onopen) this.onopen({}); }, 0);
  }
  emit(type, body) {
    const data = Uint8Array.from([type, ...mqLen(body.length), ...body]).buffer;
    setTimeout(() => { if (this.readyState === 1 && this.onmessage) this.onmessage({ data }); }, 0);
  }
  publish(topic, o) { this.emit(0x30, [...mqStr(topic), ...enc.encode(JSON.stringify(o))]); }
  send(packet) {
    if (this.readyState !== 1) return;
    const u = packet instanceof Uint8Array ? packet : new Uint8Array(packet);
    let i = 1; while (u[i++] & 128);
    const body = u.subarray(i), type = u[0] >> 4;
    if (type === 1) { // CONNECT
      this.emit(0x20, [0, 0]);
      // a small update every few seconds for the printing printer (progress, temperatures)
      this.timer = setInterval(() => {
        const sn = printers[0].dev_id;
        if (!this.subs.has(sn)) return;
        this.n++;
        this.publish(`device/${sn}/report`, { print: { command: 'push_status', sequence_id: String(100 + this.n), mc_percent: Math.min(99, 42 + Math.floor(this.n / 4)), mc_remaining_time: Math.max(1, 63 - Math.floor(this.n / 4)), layer_num: Math.min(209, 88 + this.n),
          nozzle_temper: 219 + (this.n % 3) * 0.5, bed_temper: 55 - (this.n % 2) * 0.2 } });
      }, 4000);
    } else if (type === 8) { // SUBSCRIBE
      let o = 2; const rcs = [];
      while (o < body.length) { const l = (body[o] << 8) | body[o + 1]; const m = dec.decode(body.subarray(o + 2, o + 2 + l)).match(/^device\/([^/]+)\/report$/); o += 3 + l; if (m) this.subs.add(m[1]); rcs.push(0); }
      this.emit(0x90, [body[0], body[1], ...rcs]);
    } else if (type === 3) { // PUBLISH from the app (QoS 0)
      const l = (body[0] << 8) | body[1];
      const m = dec.decode(body.subarray(2, 2 + l)).match(/^device\/([^/]+)\/request$/);
      let j = {}; try { j = JSON.parse(dec.decode(body.subarray(2 + l))); } catch { }
      if (!m || !printers.some((p) => p.dev_id === m[1])) return;
      if (j.pushing && j.pushing.command === 'pushall') this.publish(`device/${m[1]}/report`, fullReport(m[1]));
      if (j.info && j.info.command === 'get_version') this.publish(`device/${m[1]}/report`, version(m[1]));
    } else if (type === 12) this.emit(0xD0, []); // PINGREQ
    else if (type === 14) this.close(); // DISCONNECT
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3; clearInterval(this.timer);
    setTimeout(() => { if (this.onclose) this.onclose({ code: 1000 }); }, 0);
  }
}
