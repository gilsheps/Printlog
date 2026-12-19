// Bambu Cloud HTTP client and print-record helpers, shared by the desktop engine (app/engine.js)
// and the phone app (mobile/src/native-mobile.js). No Node modules here: it runs in a WebView too.
'use strict';
const { _t } = require('./i18n');

// base64url → text, in Node and in a browser
const b64url = (s) => {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  if (typeof Buffer !== 'undefined') return Buffer.from(s, 'base64').toString();
  return new TextDecoder().decode(Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0)));
};

const API = {
  login: 'https://api.bambulab.com/v1/user-service/user/login',
  tfa: 'https://bambulab.com/api/sign-in/tfa',
  csrf: 'https://bambulab.com/api/csrf',
  emailCode: 'https://api.bambulab.com/v1/user-service/user/sendemail/code',
  bind: 'https://api.bambulab.com/v1/iot-service/api/user/bind',
  tasks: 'https://api.bambulab.com/v1/user-service/my/tasks',
  preference: 'https://api.bambulab.com/v1/design-user-service/my/preference',
  profile: 'https://api.bambulab.com/v1/user-service/my/profile',
  projects: 'https://api.bambulab.com/v1/iot-service/api/user/project',
  userProfile: 'https://api.bambulab.com/v1/iot-service/api/user/profile',
  instance: 'https://api.bambulab.com/v1/design-service/instance',
};
// find a downloadable 3MF link anywhere inside an API response
function find3mfUrl(obj) {
  let best = '';
  const walk = (v, k) => {
    if (best) return;
    if (typeof v === 'string') { if (/^https?:\/\//.test(v) && (/\.3mf(\?|$)/i.test(v) || /^(url|file_?url|download_?url|model_?url)$/i.test(k || ''))) best = v; return; }
    if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) walk(vv, kk);
  };
  walk(obj, '');
  return best;
}
// matches Bambu Studio's Print History: 2 = Success, 3 = Canceled
const TASK_STATUS = { 0: 'running', 1: 'running', 2: 'ok', 3: 'cancel', 4: 'fail' };
const OUT_NAME = 'printer-sync.json';

const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const parseT = (s) => { const t = Date.parse(s || ''); return isNaN(t) ? null : t; };
const isLive = (p) => p.source === 'lan-live' || p.source === 'cloud-live';
// Bambu task id of a print record: cloud-<id>, or live-<serial>-<id> (live keys fall back to the start time)
const taskOf = (p) => {
  if (p.task && p.task !== '0') return String(p.task);
  const k = String(p.key || '');
  if (k.startsWith('cloud-')) return k.slice(6);
  const m = /^live-.+-(\d+)$/.exec(k);
  return m ? m[1] : '';
};
const close = (a, b, ms) => { const x = parseT(a), y = parseT(b); return x != null && y != null && Math.abs(x - y) <= ms; };
const normT = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const colorHex = (c) => { c = String(c || '').replace('#', ''); return c.length >= 6 ? '#' + c.slice(0, 6).toUpperCase() : ''; };

class CloudError extends Error { constructor(msg, cf = false) { super(msg); this.cf = cf; } }
class AuthExpired extends CloudError {}

// Shared throttle + Cloudflare cool-down for every Bambu cloud call, so a burst
// (e.g. the background model prefetch) doesn't trip Cloudflare's rate limit.
const cloudGate = { nextAt: 0, blockedUntil: 0, backoff: 0 };
const REQ_GAP_MS = 350; // minimum spacing between Bambu requests
const nextBackoff = (prev) => Math.min((prev || 15000) * 2, 300000); // 30s, 60s, … capped at 5min

/* ---------------------------------------------------------------- cloud */
class BambuCloud {
  // `fetch` is the transport: the global one on the desktop, a native-HTTP shim in the phone app (no CORS there)
  constructor(region = 'global', token = '', opts = {}) { this.region = region; this.token = token; this.fetch = opts.fetch || ((...a) => fetch(...a)); this.testBase = opts.testBase || ''; }
  url(k) {
    const u = API[k];
    const test = this.testBase || (typeof process !== 'undefined' && process.env && process.env.PRINTLOG_BAMBU_TEST_BASE);
    if (test) return u.replace(/^https:\/\/[^/]+/, test); // tests only
    return this.region === 'china' ? u.replace('.com', '.cn') : u;
  }
  headers(auth = true) {
    const h = {
      'User-Agent': 'bambu_network_agent/02.06.00.51', 'X-BBL-Client-Name': 'BambuStudio', 'X-BBL-Client-Type': 'slicer',
      'X-BBL-Client-Version': '02.06.00.51', 'X-BBL-Language': 'en-US', 'X-BBL-OS-Type': 'linux', 'X-BBL-OS-Version': '6.2.0',
      'X-BBL-Agent-Version': '02.06.00.51', 'X-BBL-Executable-info': '{}', 'X-BBL-Agent-OS-Type': 'linux',
      Accept: 'application/json', 'Content-Type': 'application/json',
    };
    if (auth && this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }
  async req(method, url, body, headers, allow400 = false) {
    // Space out request STARTS so a burst doesn't trip Cloudflare — but never block
    // a request on an earlier one, and never fast-fail from a stale cool-down: a
    // Cloudflare block surfaces per-request, so a transient one clears on the next
    // success instead of sticking. (blockedUntil only paces the background queue.)
    const now = Date.now();
    const slot = Math.max(now, cloudGate.nextAt || 0);
    cloudGate.nextAt = slot + REQ_GAP_MS;
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
    return this._req(method, url, body, headers, allow400);
  }
  async _req(method, url, body, headers, allow400 = false) {
    let r, txt;
    try {
      r = await this.fetch(url, { method, headers: headers || this.headers(), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000) });
      txt = await r.text();
    } catch (e) { throw new CloudError(_t`אין חיבור לענן של Bambu (${e.cause?.code || e.message})`); }
    let j = {};
    try { j = txt ? JSON.parse(txt) : {}; } catch { }
    if (r.ok) { cloudGate.blockedUntil = 0; cloudGate.backoff = 0; return { status: r.status, json: j, res: r }; }
    const cf = /cloudflare/i.test(txt);
    if (r.status === 401 || (r.status === 403 && !cf && this.token)) throw new AuthExpired(_t('Bambu דחו את החיבור השמור. צריך להתחבר מחדש בהגדרות.'));
    if (r.status === 403 && cf) {
      cloudGate.backoff = nextBackoff(cloudGate.backoff);
      cloudGate.blockedUntil = Date.now() + cloudGate.backoff;
      throw new CloudError(_t('נחסם זמנית על ידי Cloudflare. ננסה שוב מאוחר יותר.'), true);
    }
    if (r.status === 400 && allow400) return { status: 400, json: j, res: r };
    throw new CloudError(_t`שגיאה מהענן (HTTP ${r.status})`);
  }
  async loginPassword(email, password) {
    const { status, json } = await this.req('POST', this.url('login'), { account: email, password, apiError: '' }, this.headers(false), true);
    if (status === 400) throw new CloudError(_t('מייל או סיסמה שגויים'));
    return json;
  }
  async sendEmailCode(email) { await this.req('POST', this.url('emailCode'), { email, type: 'codeLogin' }, this.headers(false)); }
  async loginCode(email, code) {
    const { status, json } = await this.req('POST', this.url('login'), { account: email, code }, this.headers(false), true);
    if (status === 400) {
      if (json.code === 1) { await this.sendEmailCode(email).catch(() => {}); throw new CloudError(_t('הקוד פג תוקף. שלחנו קוד חדש למייל.')); }
      throw new CloudError(_t('קוד שגוי'));
    }
    return json.accessToken || '';
  }
  async loginTfa(tfaKey, code) {
    const c = await this.fetch(this.url('csrf'), { headers: this.headers(false) });
    const cookies = c.headers.getSetCookie ? c.headers.getSetCookie() : [c.headers.get('set-cookie') || ''];
    let csrf = '';
    for (const ck of cookies) { const m = /bbl_csrf_token=([^;]+)/.exec(ck || ''); if (m) csrf = m[1]; }
    const h = this.headers(false);
    if (csrf) { h['x-bbl-csrf-token'] = csrf; h.Cookie = `bbl_csrf_token=${csrf}`; }
    const r = await this.fetch(this.url('tfa'), { method: 'POST', headers: h, body: JSON.stringify({ tfaKey, tfaCode: code }) });
    if (!r.ok) throw new CloudError(_t('קוד האימות לא התקבל'));
    const set = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || ''];
    for (const ck of set) { const m = /(?:^|\s)token=([^;]+)/.exec(ck || ''); if (m) return m[1]; }
    throw new CloudError(_t('ההתחברות הדו-שלבית נכשלה'));
  }
  // what "signed in as" shows after a sign-in on the website (no e-mail was typed): the account's e-mail, else its name
  async accountName() {
    const { json } = await this.req('GET', this.url('profile'));
    return String(json.account || json.email || json.name || '');
  }
  async userId() {
    const parts = this.token.split('.');
    if (parts.length === 3) {
      try { const u = JSON.parse(b64url(parts[1])).username; if (u) return u; } catch { }
    }
    const { json } = await this.req('GET', this.url('preference'));
    if (!json.uid) throw new CloudError(_t('לא הצלחנו לזהות את המשתמש'));
    return `u_${json.uid}`;
  }
  // the 3MF behind a print: the cloud project it was sent from, or the MakerWorld profile
  async modelUrl(e, log) {
    const tried = [];
    if (e.projectId || e.modelId) {
      try {
        let pid = e.projectId;
        if (!pid) {
          for (let page = 1; page <= 20 && !pid; page++) {
            const { json } = await this.req('GET', `${this.url('projects')}?page=${page}&limit=50`);
            const list = json.projects || json.hits || json.data || [];
            if (page === 1) log(`model: projects response keys ${Object.keys(json).join(',')} (${list.length})`);
            const hit = list.find((p) => [p.model_id, p.modelId, p.project_id, p.projectId].map(String).includes(e.modelId));
            if (hit) pid = String(hit.project_id || hit.projectId || '');
            if (list.length < 50) break;
          }
        }
        if (pid) {
          const { json } = await this.req('GET', `${this.url('projects')}/${pid}`);
          const url = find3mfUrl(json);
          log(`model: project ${pid} keys ${Object.keys(json).join(',')} -> ${url ? 'url' : 'no url'}`);
          if (url) return { url, via: 'project' };
        }
        tried.push('project');
      } catch (err) { tried.push('project:' + err.message); }
    }
    // a file sliced in Bambu Studio and sent over the cloud: no project id on the task, but its model + profile ids point at the 3MF
    if (e.modelId && e.profileId && e.profileId !== '0') {
      try {
        const { json } = await this.req('GET', `${this.url('userProfile')}/${e.profileId}?model_id=${encodeURIComponent(e.modelId)}`);
        const url = typeof json.url === 'string' && /^https?:\/\//.test(json.url) ? json.url : ''; // not find3mfUrl: context.configs[].url are single Metadata files
        log(`model: profile ${e.profileId} -> ${url ? 'url' : 'no url'} (${Object.keys(json).join(',')})`);
        if (url) return { url, via: 'profile', name: json.filename || json.name || '' };
        tried.push('profile');
      } catch (err) { tried.push('profile:' + err.message); }
    }
    for (const id of [e.instanceId, e.profileId].filter((x) => x && x !== '0')) {
      try {
        const { json } = await this.req('GET', `${this.url('instance')}/${id}/f3mf?type=download`);
        const url = json.url || find3mfUrl(json);
        log(`model: makerworld instance ${id} -> ${url ? 'url' : 'no url'} (${Object.keys(json).join(',')})`);
        if (url) return { url, via: 'makerworld', name: json.name || '' };
      } catch (err) { tried.push(`instance ${id}:` + err.message); }
    }
    throw new CloudError(_t`Bambu לא החזירו קובץ להדפסה הזו (${tried.join('; ') || _t('אין מזהה')})`);
  }
  async devices() { return (await this.req('GET', this.url('bind'))).json.devices || []; }
  async tasks(knownIds) {
    const out = [], seen = new Set();
    let offset = 0;
    const limit = 50;
    for (let page = 0; page < 200; page++) {
      const { json } = await this.req('GET', `${this.url('tasks')}?limit=${limit}&offset=${offset}`);
      const hits = json.hits || [];
      const fresh = hits.filter((h) => !seen.has(h.id));
      if (!fresh.length) break;
      fresh.forEach((h) => seen.add(h.id));
      out.push(...fresh);
      offset += hits.length;
      if (knownIds && knownIds.size && fresh.every((h) => knownIds.has(String(h.id)))) break;
      if (json.total && offset >= json.total) break;
      if (hits.length < limit && !json.total) break;
    }
    return out;
  }
}

function taskToEntry(t, printers) {
  const status = TASK_STATUS[t.status] || 'unknown';
  if (status === 'running') return null;
  const serial = t.deviceId || '';
  const ts = parseT(t.startTime), te = parseT(t.endTime);
  return {
    key: `cloud-${t.id}`, source: 'cloud', serial,
    printer: t.deviceName || (printers[serial] || {}).name || '', printerModel: t.deviceModel || '',
    title: t.title || '', design: t.designTitle || '', designId: t.designId || 0,
    plate: t.plateIndex || 0, plateName: t.plateName || '', result: status, rawStatus: t.status,
    start: t.startTime, end: t.endTime,
    minutes: ts && te && te > ts ? Math.round((te - ts) / 60000) : Math.round((t.costTime || 0) / 60),
    estMinutes: Math.round((t.costTime || 0) / 60), grams: Math.round((+t.weight || 0) * 100) / 100,
    filaments: (t.amsDetailMapping || []).map((a) => ({ type: a.filamentType || a.targetFilamentType || '', color: colorHex(a.targetColor || a.sourceColor), grams: Math.round((+a.weight || 0) * 100) / 100 })),
    bed: t.bedType || '', cover: t.cover || '', mode: t.mode || '',
    // ids that point at the file that was printed (cloud project / MakerWorld profile)
    modelId: String(t.modelId || ''), profileId: String(t.profileId || ''), instanceId: String(t.instanceId || ''), projectId: String(t.projectId || ''),
  };
}


// the same print seen twice (cloud record + live record): merging rules shared with the phone app
function samePrint(a, b) {
  if (a.serial !== b.serial) return false;
  // Bambu's task id is shared by the cloud record and the live one. It is the
  // only reliable link when the app joined mid-print or saw FINISH hours late
  // (Mac asleep): then the live start/end times are far off.
  const ta = taskOf(a), tb = taskOf(b);
  if (ta && ta === tb) return true;
  if (close(a.start, b.start, 20 * 60000)) return true;
  return !!normT(a.title) && normT(a.title) === normT(b.title) && close(a.end, b.end, 20 * 60000);
}
// merge every live record of this cloud print into it (keeps their keys as aliases)
function foldLive(P, c) {
  if (!c || c.source !== 'cloud') return 0;
  let n = 0;
  for (let j = P.length - 1; j >= 0; j--) {
    const p = P[j];
    if (p === c || !isLive(p) || !samePrint(p, c)) continue;
    c.aliasKeys = [...new Set([...(c.aliasKeys || []), ...(p.aliasKeys || []), p.key])];
    if (p.timelapse && !c.timelapse) { c.timelapse = p.timelapse; for (const k of ['timelapseName', 'timelapseCopy']) if (p[k]) c[k] = p[k]; }
    P.splice(j, 1); n++;
  }
  return n;
}
// add a print record to the list (newest first); false when it was already there (merged instead)
function addPrint(P, e) {
  const i = P.findIndex((p) => p.key === e.key);
  if (i >= 0) { P[i] = { ...P[i], ...e }; foldLive(P, P[i]); return false; }
  if (e.source === 'cloud') {
    const j = P.findIndex((p) => isLive(p) && samePrint(p, e));
    if (j >= 0) { e.aliasKeys = [...new Set([...(P[j].aliasKeys || []), P[j].key])]; for (const k of ['timelapse', 'timelapseName', 'timelapseCopy']) if (P[j][k]) e[k] = P[j][k]; P[j] = e; foldLive(P, e); return false; }
  } else if (P.some((p) => p.source === 'cloud' && samePrint(p, e))) return false;
  P.push(e);
  P.sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  P.length = Math.min(P.length, 8000);
  return true;
}

module.exports = { API, find3mfUrl, TASK_STATUS, OUT_NAME, nowIso, parseT, isLive, taskOf, close, normT, colorHex, CloudError, AuthExpired, cloudGate, REQ_GAP_MS, nextBackoff, BambuCloud, taskToEntry, samePrint, foldLive, addPrint };
