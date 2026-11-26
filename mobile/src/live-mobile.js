// Live printer status on the phone: Bambu Cloud MQTT over WebSocket (a WebView can't open raw TCP/TLS).
// wss://us.mqtt.bambulab.com:8084/mqtt (China: cn.mqtt.bambulab.com), MQTT 3.1.1, subprotocol "mqtt",
// user u_<uid>, password = the access token. Same reports and LiveWatcher as the desktop engine (app/engine.js).
// Runs only while the app is in front: the caller stops it when the app goes to the background.
// CommonJS like app/*.js, so Node tests can require it and esbuild bundles it into native-mobile.js.
'use strict';
const { LiveWatcher } = require('../../app/live.js');
const { nowIso, addPrint } = require('../../app/bambu-cloud.js');
const { _t } = require('../../app/i18n.js');

/* ---------------- minimal MQTT 3.1.1 over WebSocket (subscribe + QoS0 publish), port of MiniMQTT */
const enc = new TextEncoder(), dec = new TextDecoder();
const bytes = (x) => (x instanceof Uint8Array ? x : Uint8Array.from(x));
function cat(...parts) {
  const bs = parts.map(bytes);
  const out = new Uint8Array(bs.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const b of bs) { out.set(b, o); o += b.length; }
  return out;
}
const u16 = (n) => [(n >> 8) & 255, n & 255];
const str = (s) => { const b = enc.encode(s); return cat(u16(b.length), b); };
const len = (n) => { const out = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 0x80; out.push(d); } while (n); return out; };

class WsMQTT {
  constructor(o) { Object.assign(this, o); this.running = true; this.delay = 5000; this.connect(); }
  send(type, body = new Uint8Array(0)) { if (this.ws && this.ws.readyState === 1) this.ws.send(cat([type], len(body.length), body)); }
  subscribe(topic, pid) { this.send(0x82, cat(u16(pid), str(topic), [0])); }
  publish(topic, payload) { this.send(0x30, cat(str(topic), enc.encode(payload))); }
  connect() {
    if (!this.running) return;
    this.connected = false; this.refused = false; this.lastErr = null;
    this.buf = new Uint8Array(0);
    let ws;
    try { ws = new (this.WebSocket || globalThis.WebSocket)(this.url, 'mqtt'); } catch (e) { this.lastErr = e; this.ws = null; return this.down(); }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    // no CONNACK in 20 s: give up on this try (like the TLS socket timeout on the desktop)
    this.connT = setTimeout(() => { this.lastErr = new Error('timeout'); try { ws.close(); } catch { } }, 20000);
    ws.onopen = () => {
      const cid = 'printlog-m-' + Math.random().toString(16).slice(2, 12);
      this.send(0x10, cat(str('MQTT'), [4, 0xC2], u16(60), str(cid), str(this.user), str(this.password)));
    };
    ws.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return; // the broker sends binary frames only
      this.rx = Date.now();
      this.buf = cat(this.buf, new Uint8Array(ev.data));
      this.parse();
    };
    ws.onerror = () => { if (!this.lastErr) this.lastErr = new Error('WebSocket error'); };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      if (!this.lastErr && ev && ev.code && ev.code !== 1000) this.lastErr = new Error(`closed (${ev.code}${ev.reason ? ' ' + ev.reason : ''})`);
      this.ws = null;
      this.down();
    };
  }
  down() {
    clearTimeout(this.connT); clearInterval(this.ping);
    this.connected = false;
    if (!this.running) return;
    this.onDown && this.onDown(this.lastErr || new Error('closed'), this.refused);
    const wait = this.refused ? 600000 : this.delay;
    this.delay = Math.min(this.delay * 2, 600000);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), wait);
  }
  parse() {
    while (this.buf.length >= 2) {
      let mult = 1, n = 0, i = 1, d;
      do { if (i >= this.buf.length) return; d = this.buf[i++]; n += (d & 127) * mult; mult *= 128; } while (d & 128);
      if (this.buf.length < i + n) return;
      const h = this.buf[0], body = this.buf.subarray(i, i + n);
      this.buf = this.buf.subarray(i + n);
      const type = h >> 4;
      if (type === 2) {
        const rc = body[1];
        clearTimeout(this.connT);
        this.refused = rc !== 0;
        try { this.onConnect(this, rc); } catch (e) { console.error(e); }
        if (rc === 0) {
          this.connected = true; this.delay = 5000;
          // keepalive; a link that went quiet (phone network change) is closed and dialled again
          this.ping = setInterval(() => {
            if (Date.now() - (this.rx || 0) > 100000) { this.lastErr = new Error('no answer'); try { this.ws && this.ws.close(); } catch { } return; }
            this.send(0xC0);
          }, 45000);
        } else { try { this.ws.close(); } catch { } }
      } else if (type === 3) {
        const qos = (h >> 1) & 3;
        const tl = (body[0] << 8) | body[1];
        const topic = dec.decode(body.subarray(2, 2 + tl));
        let o = 2 + tl;
        if (qos) { this.send(0x40, body.slice(o, o + 2)); o += 2; }
        try { this.onMessage(topic, body.subarray(o)); } catch (e) { console.error(e); }
      }
    }
  }
  stop() {
    this.running = false;
    clearTimeout(this.timer); clearTimeout(this.connT); clearInterval(this.ping);
    const ws = this.ws; this.ws = null; this.connected = false;
    if (ws) { try { if (ws.readyState === 1) ws.send(new Uint8Array([0xE0, 0])); ws.close(); } catch { } }
  }
}

/* ---------------- the phone's printer-sync data, with the write semantics of Output in app/engine.js */
class PhoneOutput {
  constructor(data, onWrite) { this.data = data; this.onWrite = onWrite; this.lastWrite = 0; this.pending = false; if (!data.printers) data.printers = {}; if (!Array.isArray(data.prints)) data.prints = []; }
  setPrinter(serial, info, throttle = true) {
    this.data.printers[serial] = { ...(this.data.printers[serial] || {}), ...info, updated: nowIso() };
    this.write(throttle);
  }
  addPrint(e) { return addPrint(this.data.prints, e); }
  write(throttle = false) {
    if (throttle && Date.now() - this.lastWrite < 15000) { this.pending = true; return; }
    this.lastWrite = Date.now(); this.pending = false;
    try { const r = this.onWrite && this.onWrite(); if (r && r.catch) r.catch((e) => console.error('write failed', e)); } catch (e) { console.error('write failed', e); }
  }
  flush() { if (this.pending) this.write(); }
}

const brokerUrl = (cfg, testBase) => {
  if (testBase) { const u = new URL(testBase); return `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/mqtt`; }
  return `wss://${cfg.cloud && cfg.cloud.region === 'china' ? 'cn' : 'us'}.mqtt.bambulab.com:8084/mqtt`;
};

// startLive({ cfg, out, onWrite, log, testBase, onPrint }) -> { printer(serial), stop(), restart(cfg, out), connected }
// cfg: the phone config (cfg.cloud.{region,token,user}, cfg.printers [{serial,name,model}]);
// out: the printer-sync data ({ printers, prints }), changed in place; onWrite(): save it (throttled to ~15 s while printing)
function startLive({ cfg, out, onWrite, log = () => {}, testBase = '', onPrint, WebSocket } = {}) {
  const watchers = {}; // serial -> LiveWatcher, kept across restarts (the printer screen keeps the last report)
  let client = null, flushT = null, conf = cfg, adapter = new PhoneOutput(out, onWrite);
  const label = 'Bambu Cloud';
  function stop() {
    clearInterval(flushT); flushT = null;
    if (client) { client.stop(); client = null; }
    // the app was in the background: don't record a print that may have ended long ago with "now" as its end
    for (const w of Object.values(watchers)) w.prev = null;
    adapter.flush();
  }
  function start() {
    const c = conf || {};
    const printers = (c.printers || []).filter((p) => p && p.serial);
    if (!printers.length) return;
    if (!(c.cloud && c.cloud.token && c.cloud.user)) { log('live: no cloud token - sign in again'); return; }
    for (const p of printers) {
      const w = watchers[p.serial] || (watchers[p.serial] = new LiveWatcher(adapter, p.serial, p.name || p.serial, 'cloud', onPrint));
      Object.assign(w, { out: adapter, name: p.name || p.serial, onPrint });
      adapter.setPrinter(p.serial, { name: p.name || p.serial, conn: 'connecting', error: '' }, false);
    }
    const serials = printers.map((p) => p.serial);
    let fails = 0, connectedOnce = false;
    const url = brokerUrl(c, testBase);
    log(`live: ${printers.map((p) => p.name || p.serial).join(', ')} via ${url}`);
    client = new WsMQTT({
      url, user: c.cloud.user, password: c.cloud.token, WebSocket,
      onConnect: (m, rc) => {
        if (rc === 0) {
          connectedOnce = true;
          log(`${label}: connected`);
          serials.forEach((s, i) => {
            m.subscribe(`device/${s}/report`, i + 1);
            m.publish(`device/${s}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }));
            m.publish(`device/${s}/request`, JSON.stringify({ info: { sequence_id: '1', command: 'get_version' } }));
          });
          for (const s of serials) adapter.setPrinter(s, { conn: 'cloud', error: '' }, false);
        } else {
          const reason = { 4: _t('Access Code / חיבור שגוי'), 5: _t('אין הרשאה') }[rc] || _t`קוד ${rc}`;
          log(`${label}: refused (${reason})`);
          serials.forEach((s) => adapter.setPrinter(s, { conn: 'error', error: reason }, false));
        }
      },
      onDown: (e, refused) => {
        log(`${label}: disconnected (${e.message})`);
        if (refused) return; // the refusal reason stays on screen
        // never got through, time after time: say so instead of a plain "offline"
        fails = connectedOnce ? 0 : fails + 1;
        const unreachable = !connectedOnce && fails >= 3;
        serials.forEach((s) => adapter.setPrinter(s, unreachable ? { conn: 'error', error: _t('אין גישה לשרת הסטטוס החי של Bambu מהרשת הזו') } : { conn: 'offline' }, false));
      },
      onMessage: (topic, payload) => {
        const w = watchers[topic.split('/')[1]];
        if (w) w.onReport(JSON.parse(dec.decode(payload)));
      },
    });
    flushT = setInterval(() => adapter.flush(), 5000);
  }
  start();
  return {
    get connected() { return !!(client && client.connected); },
    // the same shape as Engine.printerDetail on the desktop (no LAN on the phone: no IP, no camera)
    printer(serial) {
      const p = ((conf && conf.printers) || []).find((x) => x.serial === serial) || {};
      const w = watchers[serial];
      const st = adapter.data.printers[serial];
      const conn = client && client.connected ? 'cloud' : (st && st.conn) || '';
      return { serial, name: p.name || serial, model: p.model || '', ip: '', cam: false, conn, status: st || null, report: w ? w.full || null : null, reportAt: w ? w.fullAt || 0 : 0, modules: w ? w.modules || [] : [] };
    },
    stop,
    // new config (signed in again, printers changed) or a new out object (the list was opened again)
    restart(c, o) {
      stop();
      if (c) conf = c;
      if (o && o !== adapter.data) adapter = new PhoneOutput(o, onWrite);
      start();
    },
  };
}

module.exports = { startLive, WsMQTT, PhoneOutput, brokerUrl };
