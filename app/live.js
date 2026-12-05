// Live status of a printer from its MQTT reports, shared by the desktop engine (Node) and the phone (bundled by esbuild).
// No Node-only modules here.
'use strict';
const { _t } = require('./i18n');
const { nowIso, parseT } = require('./bambu-cloud');

const RUNNING = ['PREPARE', 'RUNNING', 'PAUSE', 'SLICING'];
// Bambu sends partial updates: merge objects, and lists of {id} items by id (AMS units, trays)
function mergeDeep(a, b) {
  if (Array.isArray(b)) {
    if (Array.isArray(a) && b.every((x) => x && typeof x === 'object' && 'id' in x)) {
      const out = a.map((x) => ({ ...x }));
      for (const x of b) { const i = out.findIndex((y) => y && String(y.id) === String(x.id)); if (i >= 0) out[i] = mergeDeep(out[i], x); else out.push(x); }
      return out;
    }
    return b;
  }
  if (b && typeof b === 'object') {
    const out = a && typeof a === 'object' && !Array.isArray(a) ? { ...a } : {};
    for (const [k, v] of Object.entries(b)) out[k] = mergeDeep(out[k], v);
    return out;
  }
  return b;
}
// HMS = Bambu's health-management error codes: attr + code -> "0700_2000_0002_0001"
function hmsCode(attr, code) {
  const h = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const s = h(attr) + h(code);
  return s.match(/.{4}/g).join('_');
}
// translated when used: the language can change while the app runs
const HMS_MODULE = { '03': 'תקלה במערכת התנועה', '05': 'תקלה בלוח הראשי', '07': 'תקלה ב-AMS', '08': 'תקלה בראש ההדפסה', '0C': 'תקלה במצלמה או בחיישנים', '12': 'תקלה ב-AMS Lite', '18': 'תקלה ב-AMS HT' };
const hmsText = (codeStr) => _t(HMS_MODULE[codeStr.slice(0, 2)] || 'תקלה במדפסת');
const hmsUrl = (codeStr) => `https://e.bambulab.com/index.php?e=${codeStr.replace(/_/g, '')}&s=device_hms&lang=en`;
function printErrorText(err) {
  const n = +err || 0;
  if (!n) return '';
  if ((n & 0xffff) === 0x8011) return _t('הפילמנט נגמר');
  return _t('שגיאה ') + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

// the printer's own address on the home network, from the "net" part of its report (sent through Bambu Cloud
// too): info[].ip is an IPv4 number with the first byte lowest. Only private addresses (the home network).
function reportedIp(full) {
  const info = full && full.net && Array.isArray(full.net.info) ? full.net.info : [];
  for (const x of info) {
    const n = +(x && x.ip) >>> 0;
    if (!n) continue;
    const b = [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
    const priv = b[0] === 10 || (b[0] === 172 && b[1] >= 16 && b[1] <= 31) || (b[0] === 192 && b[1] === 168);
    if (priv && b[3] && b[3] !== 255) return b.join('.');
  }
  return '';
}

class LiveWatcher {
  constructor(out, serial, name, source, onPrint) { Object.assign(this, { out, serial, name, source, onPrint }); this.state = {}; this.active = null; this.prev = null; }
  // notifications during a print: paused / HMS error, first layer done, 10 minutes left, AMS low / humid
  checkAlerts() {
    if (!this.onAlert) return;
    const f = this.full || {};
    const st = String(f.gcode_state || '').toUpperCase();
    const job = f.subtask_name || f.gcode_file || _t('הדפסה');
    const first = !this.seeded; // the first report only records what is already true, so starting the app mid-print is quiet
    this.seeded = true;
    const jobId = `${f.task_id || f.subtask_id || job}|${f.gcode_start_time || ''}`;
    if (this.jobId !== jobId) { this.jobId = jobId; this.jobFlags = {}; this.maxRemain = 0; }
    const J = this.jobFlags;
    const fire = (kind, title, body, url) => { if (!first) this.onAlert({ kind, title, body, url, printer: this.name }); };
    const running = st === 'RUNNING';
    const remain = +f.mc_remaining_time || 0;
    if (running) this.maxRemain = Math.max(this.maxRemain || 0, remain);
    // 1. paused, with the reason when the printer gives one
    const hms = (Array.isArray(f.hms) ? f.hms : []).map((x) => hmsCode(x.attr, x.code));
    this.hmsSeen = this.hmsSeen || new Set();
    const fresh = hms.filter((c) => !this.hmsSeen.has(c));
    if (st === 'PAUSE' && this.lastSt && this.lastSt !== 'PAUSE') {
      const why = fresh[0] ? _t`${hmsText(fresh[0])} (קוד ${fresh[0]})` : printErrorText(f.print_error) || _t('נעצרה במדפסת');
      fire('pause', _t('ההדפסה הושהתה'), `${job} · ${why}`, fresh[0] ? hmsUrl(fresh[0]) : '');
      fresh.splice(0, 1).forEach((c) => this.hmsSeen.add(c)); // the first code is already in this message
    }
    for (const c of fresh) { this.hmsSeen.add(c); fire('pause', hmsText(c), _t`קוד ${c} · ${job}`, hmsUrl(c)); }
    if (!hms.length) this.hmsSeen.clear();
    // 2. first layer done
    if (running && +f.layer_num >= 2 && !J.firstLayer) { J.firstLayer = 1; fire('firstLayer', _t('השכבה הראשונה הסתיימה'), _t`כדאי לבדוק שההדפסה נדבקה · ${job}`); }
    // 3. ten minutes left (only for prints longer than 20 minutes)
    if (running && remain > 0 && remain <= 10 && (this.maxRemain || 0) >= 20 && !J.tenMin) { J.tenMin = 1; fire('tenMin', _t('נשארו 10 דקות להדפסה'), job); }
    // 4. AMS: a spool about to run out, or humid air
    this.amsFlags = this.amsFlags || {};
    const A = this.amsFlags;
    for (const u of (f.ams && Array.isArray(f.ams.ams) ? f.ams.ams : [])) {
      for (const t of (Array.isArray(u.tray) ? u.tray : [])) {
        const k = `low:${u.id}:${t.id}`, r = t.remain == null ? -1 : +t.remain;
        if (t.tray_type && r >= 0 && r <= 10) { if (!A[k]) { A[k] = 1; this.onAlert({ kind: 'ams', title: _t('הפילמנט ב-AMS עומד להיגמר'), body: _t`AMS ${+u.id + 1} · חריץ ${+t.id + 1}: ${t.tray_type}${t.tray_sub_brands ? ' ' + t.tray_sub_brands : ''} · נשארו ${r}%`, printer: this.name }); } }
        else if (r > 20) delete A[k];
      }
      const raw = u.humidity_raw != null ? +u.humidity_raw : null;
      const hk = `hum:${u.id}`;
      if (raw != null && raw >= 45) { if (!A[hk]) { A[hk] = 1; this.onAlert({ kind: 'ams', title: _t('לחות גבוהה ב-AMS'), body: _t`AMS ${+u.id + 1}: לחות ${raw}% · כדאי לייבש או להחליף חומר סופח`, printer: this.name }); } }
      else if (raw != null && raw < 38) delete A[hk];
    }
    this.lastSt = st;
  }
  onReport(payload) {
    // everything the printer reports (temperatures, AMS, fans, errors…) for the printer screen
    if (payload && payload.info && Array.isArray(payload.info.module)) this.modules = payload.info.module.map((m) => ({ name: m.name, sw: m.sw_ver || '', hw: m.hw_ver || '', sn: m.sn || '', product: m.product_name || '', project: m.project_name || '' }));
    const p = payload && payload.print;
    if (!p || typeof p !== 'object') return;
    this.full = mergeDeep(this.full || {}, p);
    this.fullAt = Date.now();
    if (p.net && this.onIp) { const ip = reportedIp(this.full); if (ip && ip !== this.netIp) { this.netIp = ip; this.onIp(ip); } }
    try { this.checkAlerts(); } catch (e) { console.error('alerts', e); }
    for (const [k, v] of Object.entries(p)) if (v === null || typeof v !== 'object') this.state[k] = v;
    const st = String(this.state.gcode_state || '').toUpperCase();
    const job = this.state.subtask_name || this.state.gcode_file || '';
    this.out.setPrinter(this.serial, { name: this.name, conn: this.source, state: st.toLowerCase() || 'unknown', progress: this.state.mc_percent, remainingMin: this.state.mc_remaining_time, job, layer: this.state.layer_num, layers: this.state.total_layer_num }, st === this.prev);
    const running = RUNNING.includes(st);
    if (running && !this.active) {
      let start = nowIso();
      const g = parseInt(this.state.gcode_start_time || 0, 10);
      if (g > 1.6e9 && g * 1000 <= Date.now() + 60000) start = new Date(g * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
      this.active = { start, job, file: this.state.gcode_file || '', task: String(this.state.task_id || ''), seen: this.prev };
    } else if (running && this.active && job && !this.active.job) this.active.job = job;
    if ((st === 'FINISH' || st === 'FAILED') && this.active && RUNNING.includes(this.prev)) {
      const a = this.active;
      const e = {
        key: `live-${this.serial}-${a.task && a.task !== '0' ? a.task : a.start}`, source: this.source === 'lan' ? 'lan-live' : 'cloud-live',
        serial: this.serial, printer: this.name, title: a.job || job, design: '', file: a.file, plate: 0, task: a.task && a.task !== '0' ? a.task : '',
        result: st === 'FINISH' ? 'ok' : 'fail', start: a.start, end: nowIso(),
        minutes: Math.round((Date.now() - (parseT(a.start) || Date.now())) / 60000), grams: 0, filaments: [], cover: '',
        error: this.state.print_error || 0, partialObservation: a.seen == null,
      };
      if (this.out.addPrint(e)) this.onPrint && this.onPrint(e);
      this.out.write();
      this.active = null;
    }
    if (['IDLE', 'FINISH', 'FAILED'].includes(st) && this.active && !RUNNING.includes(this.prev)) this.active = null;
    this.prev = st;
  }
}

module.exports = { RUNNING, mergeDeep, reportedIp, hmsCode, HMS_MODULE, hmsText, hmsUrl, printErrorText, LiveWatcher };
