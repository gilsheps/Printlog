// Desktop regression gate for PrintLog's Electron app (the renderer is shared with the phone app).
// Plain Node script: exit 0 = every check passed. Run with `npm run test:desktop`.
// Two launches, each with a throwaway profile + library in a temp folder:
//   1. LAN mode against a fake printer (TLS MQTT broker on 127.0.0.1:8883)
//   2. cloud mode against the fake Bambu Cloud (mobile/test/mock-bambu.js, via PRINTLOG_BAMBU_TEST_BASE)
'use strict';
const { _electron: electron } = require('@playwright/test');
const fs = require('fs'), path = require('path'), os = require('os'), tls = require('tls'), net = require('net'), cp = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SHOTS = path.join(__dirname, 'shots');
const T0 = Date.now();
const results = [];
const cleanups = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const elapsed = () => ((Date.now() - T0) / 1000).toFixed(1) + 's';

async function check(name, fn) {
  try { const note = await fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}${note ? ' (' + note + ')' : ''}`); }
  catch (e) { results.push({ name, ok: false, err: e }); console.log(`FAIL  ${name}\n      ${String((e && e.message) || e).split('\n').slice(0, 6).join('\n      ')}`); }
}
function skip(name, why) { results.push({ name, ok: true, skipped: true }); console.log(`SKIP  ${name} (${why})`); }
const assert = (c, msg) => { if (!c) throw new Error(msg); };

/* ---------------- temp folders, fixtures, certificate */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'printlog-desktop-'));
cleanups.push(() => { for (let i = 0; i < 5; i++) { try { fs.rmSync(TMP, { recursive: true, force: true }); return; } catch { cp.spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},400)']); } } });

function makeFixtures(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const py of process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']) {
    const r = cp.spawnSync(py, [path.join(ROOT, 'fixtures', 'make_fixtures.py'), dir], { encoding: 'utf8' });
    if (r.status === 0) return 'python';
  }
  // no Python: write the STL part of fixtures/make_fixtures.py (no 3MF files)
  const torus = (R, r, nu = 48, nv = 24, z0 = 7) => {
    const out = [];
    const p = (i, j) => { const a = 2 * Math.PI * i / nu, b = 2 * Math.PI * j / nv; return [(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), z0 + r * Math.sin(b)]; };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = p(i, j), b = p(i + 1, j), c = p(i + 1, j + 1), d = p(i, j + 1); out.push([a, b, c], [a, c, d]); }
    return out;
  };
  const stl = (file, t) => {
    const b = Buffer.alloc(84 + t.length * 50); b.writeUInt32LE(t.length, 80);
    t.forEach((f, k) => { let o = 84 + k * 50 + 12; for (const v of f) for (const x of v) { b.writeFloatLE(x, o); o += 4; } });
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, b);
  };
  stl(path.join(dir, 'Toys', 'donut.stl'), torus(20, 7));
  stl(path.join(dir, 'Toys', 'donut_v2.stl'), torus(22, 6));
  const box = (w, d, h) => { const v = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]]; return [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].map((f) => f.map((i) => v[i])); };
  stl(path.join(dir, 'כלים', 'קופסה.stl'), box(40, 20, 10));
  stl(path.join(dir, 'cube.stl'), box(30, 30, 30));
  return 'js (STL only)';
}

function findOpenssl() {
  const c = ['openssl'];
  if (process.platform === 'win32') c.push('C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe');
  return c.find((x) => cp.spawnSync(x, ['version'], { encoding: 'utf8' }).status === 0);
}
function certs() {
  const d = process.env.CERTDIR;
  if (d && fs.existsSync(path.join(d, 'k.pem'))) return { key: fs.readFileSync(path.join(d, 'k.pem')), cert: fs.readFileSync(path.join(d, 'c.pem')), how: 'CERTDIR' };
  const ossl = findOpenssl();
  if (!ossl) return null;
  const k = path.join(TMP, 'k.pem'), c = path.join(TMP, 'c.pem');
  const r = cp.spawnSync(ossl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '2', '-subj', '/CN=01S00TESTPRINTER'], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(c)) return null;
  return { key: fs.readFileSync(k), cert: fs.readFileSync(c), how: 'openssl' };
}

/* ---------------- fake LAN printer: minimal MQTT 3.1.1 broker over TLS */
const SERIAL = 'SER1';
// a fresh fake access code per run: another test run's app (other worktree) that reaches this broker is refused
// and cannot take the subscription that the reports go to
const ACCESS = String(10000000 + Math.floor(Math.random() * 89999999));
const enc = (n) => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; o.push(d); } while (n); return Buffer.from(o); };
const pkt = (t, b) => Buffer.concat([Buffer.from([t]), enc(b.length), b]);
const s16 = (s) => { const b = Buffer.from(s); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
function fakePrinter(cred) {
  const st = { connects: 0, goodPass: false, subs: 0, pushall: 0, sock: null, sockets: new Set() };
  const srv = tls.createServer({ key: cred.key, cert: cred.cert }, (s) => {
    st.sockets.add(s);
    let buf = Buffer.alloc(0);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        let mult = 1, len = 0, i = 1, b;
        do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mult; mult *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        const type = buf[0] >> 4, body = buf.subarray(i, i + len);
        buf = buf.subarray(i + len);
        if (type === 1) {
          const ok = body.includes(Buffer.from(ACCESS));
          if (ok) { st.connects++; st.goodPass = true; s.authed = true; } else st.refused = (st.refused || 0) + 1;
          s.write(pkt(0x20, Buffer.from([0, ok ? 0 : 4])));
          if (!ok) s.end();
        }
        else if (!s.authed) continue;
        else if (type === 8) { st.subs++; st.sock = s; s.write(pkt(0x90, Buffer.concat([body.subarray(0, 2), Buffer.from([0])]))); }
        else if (type === 3 && body.includes(Buffer.from('pushall'))) st.pushall++;
        else if (type === 12) s.write(pkt(0xd0, Buffer.alloc(0)));
      }
    });
    s.on('error', () => {});
    s.on('close', () => { st.sockets.delete(s); if (st.sock === s) st.sock = null; });
  });
  st.report = (print) => { if (!st.sock) throw new Error('printer not subscribed'); st.sock.write(pkt(0x30, Buffer.concat([s16(`device/${SERIAL}/report`), Buffer.from(JSON.stringify({ print }))]))); };
  st.listen = () => new Promise((res, rej) => { srv.once('error', rej); srv.listen(8883, '127.0.0.1', res); });
  st.close = () => { for (const s of st.sockets) s.destroy(); srv.close(); };
  return st;
}

// the history file on disk: not plain JSON after a sync (AES-256-GCM, app/history-store.js)
function assertEncrypted(f) {
  const raw = fs.readFileSync(f);
  let plain = true;
  try { JSON.parse(raw.toString('utf8')); } catch { plain = false; }
  assert(!plain, 'printer-sync.json is plain JSON on disk');
  assert(raw.subarray(0, 8).toString('latin1') === 'PLHIST1\n', 'printer-sync.json lacks the encrypted-history header');
  assert(!fs.readdirSync(path.dirname(f)).some((n) => /history-key/.test(n)), 'history key inside the library');
}

/* ---------------- app launch */
function profile(name, cfg) {
  const home = path.join(TMP, name + '-home');
  const userData = path.join(home, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  // cfgVer + lang set so the app does not rewrite the file on start; no token here touches the OS keychain
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ cfgVer: 2, ...cfg }));
  return { home, userData };
}
// Playwright's electronApplication.evaluate sometimes fails under machine load with
// "Resulting promise was garbage collected" (the main-process handle is collected before the
// result comes back). The calls here are idempotent, so retry them a few times on that error only.
async function mainEval(app, fn, arg) {
  for (let i = 0; ; i++) {
    try { return await app.evaluate(fn, arg); } catch (e) {
      if (i >= 3 || !/garbage collected|Execution context was destroyed/i.test(String(e && e.message))) throw e;
      await sleep(250 * (i + 1));
    }
  }
}
async function launch(name, prof, extraEnv = {}) {
  const env = { ...process.env, HOME: prof.home, XDG_CONFIG_HOME: path.join(prof.home, '.config'), PRINTLOG_TEST_USERDATA: prof.userData, PRINTLOG_STUDIO_DRYRUN: '1', ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [ROOT, '--no-sandbox'], env, timeout: 45000 });
  const proc = app.process();
  cleanups.unshift(() => { try { if (proc.exitCode == null) proc.kill('SIGKILL'); } catch { } });
  const h = { app, name, mainErrors: [], pageErrors: [], consoleErrors: [], log: [] };
  const onOut = (d) => {
    const s = String(d);
    h.log.push(s);
    if (/A JavaScript error occurred in the main process|Uncaught Exception|UnhandledPromiseRejection|unhandledRejection/i.test(s)) h.mainErrors.push(s.trim().slice(0, 500));
    if (process.env.DEBUG_DESKTOP) process.stdout.write(`[${name}] ` + s);
  };
  proc.stdout.on('data', onOut);
  proc.stderr.on('data', onOut);
  const win = await app.firstWindow({ timeout: 30000 });
  // catch main-process exceptions from here on (registered in the main process, once even on retry)
  await mainEval(app, () => {
    if (global.__testErrors) return;
    global.__testErrors = [];
    process.on('uncaughtException', (e) => global.__testErrors.push('uncaughtException: ' + (e && e.stack || e)));
    process.on('unhandledRejection', (e) => global.__testErrors.push('unhandledRejection: ' + (e && e.stack || e)));
  });
  h.win = win;
  win.on('pageerror', (e) => { h.pageErrors.push(e.message); console.log(`      [${name}] pageerror: ${e.message}`); });
  win.on('console', (m) => { if (m.type() === 'error') h.consoleErrors.push(m.text().slice(0, 300)); });
  h.size = async (w, hgt) => {
    await mainEval(app, ({ BrowserWindow }, [w, hgt]) => { const b = BrowserWindow.getAllWindows()[0]; if (b) b.setContentSize(w, hgt); return !!b; }, [w, hgt]);
    const ok = await win.waitForFunction(([w, hgt]) => window.innerWidth === w && window.innerHeight === hgt, [w, hgt], { timeout: 3000 }).then(() => true, () => false);
    if (!ok) {
      // the screen is smaller than the window (e.g. a 1440x900 laptop): emulate the viewport instead
      const got = await win.evaluate(() => `${innerWidth}x${innerHeight}`);
      await win.setViewportSize({ width: w, height: hgt });
      await win.waitForFunction(([w, hgt]) => window.innerWidth === w && window.innerHeight === hgt, [w, hgt], { timeout: 5000 });
      if (!h.sizeNote) { h.sizeNote = 1; console.log(`      note: window could only be ${got} on this screen, viewport emulated at ${w}x${hgt}`); }
    }
  };
  h.shot = (f) => win.screenshot({ path: path.join(SHOTS, f) }).catch((e) => console.log('      screenshot failed', f, e.message));
  // scroll a (dialog) element into view first: settings sections far down the dialog are not in the plain shot
  h.shotAt = async (sel, f) => { await win.locator(sel).first().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {}); await sleep(150); await h.shot(f); };
  h.mainExceptions = async () => [...h.mainErrors, ...(await mainEval(app, () => global.__testErrors || []).catch(() => []))];
  h.close = async () => {
    await Promise.race([app.close().catch(() => {}), sleep(8000)]);
    try { if (proc.exitCode == null) proc.kill('SIGKILL'); } catch { }
  };
  return h;
}

/* ---------------- shared UI helpers */
const visible = (win, sel) => win.locator(sel).first().isVisible();
async function mustBeVisible(win, sels) {
  const missing = [];
  for (const s of sels) if (!(await win.locator(s).first().isVisible().catch(() => false))) missing.push(s);
  assert(!missing.length, 'not visible: ' + missing.join(', '));
}
async function nav(win, val) {
  await win.click(`#side [data-nav="view"][data-val="${val}"]`);
  await win.waitForSelector(`#side [data-nav="view"][data-val="${val}"].active`, { timeout: 5000 });
  await sleep(300);
}
async function openSettings(win) {
  await win.click('#settings');
  await win.waitForSelector('.dialog .settings', { timeout: 5000 });
}
async function closeSettings(win) {
  await win.click('.dialog .settings .dhead [data-close]');
  await win.waitForSelector('.dialog .settings', { state: 'detached', timeout: 5000 });
}
async function waitLibrary(win) {
  await win.waitForSelector('#rescan', { timeout: 30000 });
  await win.waitForFunction(() => window.__shelf && window.__shelf.lib && !window.__shelf.S.scanning && Object.keys(window.__shelf.lib.data.models || {}).length > 0, null, { timeout: 30000 });
}

/* =============================================================== run 1: LAN + library */
async function runLan(cred) {
  const lib = path.join(TMP, 'lan-lib');
  const how = makeFixtures(lib);
  // a duplicate: the same bytes as כלים/קופסה.stl under another name in another folder (duplicates view)
  fs.mkdirSync(path.join(lib, 'Copies'), { recursive: true });
  fs.copyFileSync(path.join(lib, 'כלים', 'קופסה.stl'), path.join(lib, 'Copies', 'box copy.stl'));
  const trashDir = path.join(TMP, 'lan-trash'); // fs:trash moves here instead of the real system trash
  const nFiles = (function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(stl|3mf)$/i.test(e.name) ? 1 : 0), 0); })(lib);
  console.log(`      fixtures: ${nFiles} model files (${how})`);
  const prof = profile('lan', { library: lib, mode: 'lan', printers: [{ serial: SERIAL, name: 'P2S', model: 'P2S', ip: '127.0.0.1', access_code: ACCESS }], options: { lang: 'he', notify: false, autoUpdate: false, openAtLogin: false, closeToTray: false } });
  let printer = null;
  if (cred) {
    printer = fakePrinter(cred);
    try { await printer.listen(); cleanups.unshift(() => printer.close()); }
    catch (e) { console.log(`      fake printer could not listen on 127.0.0.1:8883 (${e.code || e.message})`); printer = null; }
  }
  const h = await launch('lan', prof, { PRINTLOG_TRASH_TEST_DIR: trashDir });
  const { win } = h;
  try {
    await check('launch: first window loads (1360x860)', async () => {
      await win.waitForLoadState('domcontentloaded');
      await h.size(1360, 860);
      await waitLibrary(win);
      return elapsed();
    });
    await check('launch: window.shelfNative exists, native.mobile is falsy', async () => {
      const r = await win.evaluate(() => ({ has: !!window.shelfNative, mobile: !!(window.shelfNative && window.shelfNative.mobile), keys: Object.keys(window.shelfNative || {}).length }));
      assert(r.has, 'window.shelfNative missing');
      assert(!r.mobile, 'shelfNative.mobile is truthy on the desktop');
    });
    await check('layout: phone media query (max-width:600px) is off, sidebar shown', async () => {
      assert(!(await win.evaluate(() => matchMedia('(max-width:600px)').matches)), 'phone CSS active at 1360px');
      await mustBeVisible(win, ['#side', '#side .nav-item']);
    });

    await check('library: grid renders model cards', async () => {
      await nav(win, 'all');
      await win.waitForSelector('#grid .card[data-id]', { timeout: 10000 });
      const n = await win.locator('#grid .card[data-id]').count();
      const models = await win.evaluate(() => Object.keys(window.__shelf.lib.data.models).length);
      assert(n >= 3, `only ${n} cards`);
      return `${n} cards, ${models} models`;
    });
    await h.shot('01_all_files.png');
    for (const [val, label, shot] of [['ok', 'successful prints', '02_ok.png'], ['history', 'all prints (history)', '03_history.png'], ['stats', 'statistics', '04_stats.png'], ['fail', 'failed prints', null], ['all', 'all files', null]]) {
      await check(`views: "${label}" opens without errors`, async () => {
        const before = h.pageErrors.length;
        await nav(win, val);
        await win.waitForFunction(() => document.querySelector('#grid') && document.querySelector('#grid').innerHTML.trim().length > 0, null, { timeout: 5000 });
        assert(h.pageErrors.length === before, 'pageerror: ' + h.pageErrors.slice(before).join(' | '));
      });
      if (shot) await h.shot(shot);
    }

    await check('desktop UI: header controls are visible (not hidden by phone code)', async () => {
      await mustBeVisible(win, ['#rescan', '#theme', '#settings', '#ppill', '.folder-chip', 'header.top label:has(#addfiles)', '#q']);
    });
    // the phone puts messages behind a bell (#notif) instead of toasts; the desktop keeps the pill and toasts
    await check('desktop UI: no phone notifications bell; printer pill shown; messages are toasts, not stored notes', async () => {
      assert((await win.locator('#notif').count()) === 0, 'phone-only notifications bell #notif on the desktop');
      assert((await win.locator('.dialog[data-notes]').count()) === 0, 'notifications dialog on the desktop');
      const r = await win.locator('#ppill').evaluate((e) => { const b = e.getBoundingClientRect(); return { w: b.width, h: b.height, next: e.nextElementSibling && e.nextElementSibling.id }; });
      assert(r.w > 20 && r.h > 20, 'printer pill squeezed / hidden: ' + JSON.stringify(r));
      assert(r.next !== 'notif', 'bell inserted after the pill');
      return JSON.stringify(r);
    });
    await check('desktop UI: no phone-only "Add files from the device"; local source reads "on this computer"', async () => {
      assert(!(await win.evaluate(() => !!(window.shelfNative && window.shelfNative.deviceFiles))), 'shelfNative.deviceFiles exists on the desktop');
      assert((await win.locator('[data-devfiles], #devicefiles-input').count()) === 0, 'phone-only device files button / input on the desktop');
      const local = win.locator('#side [data-nav="src"][data-val="local"] .lbl');
      if (!(await local.count())) return 'no local source row';
      const t = (await local.first().textContent()).trim();
      assert(!/במכשיר|On this device/i.test(t), 'desktop local source shows the phone label: ' + t);
      return t;
    });
    await check('desktop UI: theme toggle button flips data-theme', async () => {
      const a = await win.evaluate(() => document.documentElement.dataset.theme || '');
      await win.click('#theme');
      const b = await win.evaluate(() => document.documentElement.dataset.theme || '');
      await win.click('#theme');
      const c = await win.evaluate(() => document.documentElement.dataset.theme || '');
      assert(b && b !== a && c !== b, `theme did not toggle (${a} -> ${b} -> ${c})`);
    });
    await check('desktop UI: refresh button rescans', async () => {
      await win.click('#rescan');
      await win.waitForFunction(() => !window.__shelf.S.scanning && !window.__shelf.S.refreshing, null, { timeout: 15000 });
      await win.waitForSelector('#grid .card[data-id]', { timeout: 5000 });
    });

    // ---- live status from the fake printer (app/live.js LiveWatcher inside the desktop engine)
    if (!printer) skip('LAN: live status from the fake printer', cred ? 'port 8883 busy' : 'no certificate: set CERTDIR or install openssl');
    else {
      await check('LAN: engine connects to the printer with the access code and subscribes', async () => {
        const t = Date.now();
        while (!(printer.sock && printer.pushall) && Date.now() - t < 20000) await sleep(200);
        assert(printer.connects > 0, `no MQTT CONNECT with this run's access code reached the fake printer${printer.refused ? ` (${printer.refused} refused: another test run on this machine?)` : ''}`);
        assert(printer.goodPass, 'access code missing in CONNECT');
        assert(printer.sock, 'no SUBSCRIBE');
        assert(printer.pushall, 'no pushall request');
        return `${((Date.now() - t) / 1000).toFixed(1)}s`;
      });
      await check('LAN: RUNNING report reaches the printer pill (state + 37%)', async () => {
        printer.report({ gcode_state: 'PREPARE', subtask_name: 'donut', mc_percent: 0 });
        await sleep(300);
        printer.report({ gcode_state: 'RUNNING', subtask_name: 'donut', mc_percent: 37, mc_remaining_time: 42, layer_num: 5, total_layer_num: 80, nozzle_temper: 220, bed_temper: 55 });
        await win.waitForFunction(() => { const p = document.querySelector('#ppill'); return p && /37%/.test(p.textContent) && p.querySelector('.pdot.run'); }, null, { timeout: 20000 });
        return (await win.textContent('#ppill')).trim();
      });
      await h.shot('05_lan_running.png');
      await check('LAN: printer screen opens from the pill, camera area present (desktop)', async () => {
        await win.click('#ppill');
        await win.waitForSelector('.dialog .printer-screen', { timeout: 5000 });
        await win.waitForFunction(() => { const b = document.querySelector('.printer-screen .pr-body'); return b && !b.querySelector('.spin'); }, null, { timeout: 8000 });
        assert(await win.locator('.printer-screen [data-cam]').count(), 'camera area [data-cam] removed on the desktop');
        await mustBeVisible(win, ['.printer-screen [data-psettings]', '.printer-screen [data-close]']);
        await h.shot('06_printer_screen.png');
        await win.click('.printer-screen [data-close]');
        await win.waitForSelector('.dialog .printer-screen', { state: 'detached', timeout: 5000 });
      });
      await check('LAN: FINISH report records a live print in the sync file', async () => {
        printer.report({ gcode_state: 'FINISH', subtask_name: 'donut', mc_percent: 100 });
        const f = path.join(lib, '.shelf', 'printer-sync.json');
        const t = Date.now();
        let sync = null;
        // the file is encrypted at rest: read it the way the window does, through the app (history:read)
        while (Date.now() - t < 10000) {
          try { sync = (await win.evaluate(() => window.shelfNative.history.read(null))).data; if (sync.prints.some((p) => p.source === 'lan-live' && p.result === 'ok')) break; } catch { }
          await sleep(300);
        }
        assert(sync && sync.prints.some((p) => p.source === 'lan-live' && p.result === 'ok'), 'no lan-live print in printer-sync.json');
        assertEncrypted(f);
        await win.waitForFunction(() => !/37%/.test(document.querySelector('#ppill').textContent), null, { timeout: 10000 });
        return `printer state ${sync.printers[SERIAL] && sync.printers[SERIAL].state}`;
      });
    }

    // ---- settings dialog
    await check('settings: opens, sticky header .dhead with a visible close X', async () => {
      await openSettings(win);
      await mustBeVisible(win, ['.settings .dhead', '.settings .dhead [data-close]']);
      const pos = await win.evaluate(() => getComputedStyle(document.querySelector('.settings .dhead')).position);
      return `.dhead position: ${pos}`;
    });
    await h.shot('07_settings.png');
    await check('settings: desktop sections visible (modes, LAN printer, alerts, login/tray, folder)', async () => {
      const modes = await win.locator('.settings .seg.modes [data-mode]').count();
      assert(modes === 4, `${modes} mode buttons`);
      await mustBeVisible(win, [
        '.settings .seg.modes', '.settings [data-mode="cloud"]', '.settings [data-mode="lan"]', '.settings [data-mode="both"]', '.settings [data-mode="off"]',
        '.settings [data-mode="lan"].on', '.settings [data-pf="ip"]', '.settings [data-pf="access_code"]', '.settings [data-discover]', '.settings [data-addp]',
        '.settings #onotify', '.settings .alert-opts', '.settings #oapause', '.settings #oafirst', '.settings #oaten', '.settings #oaams',
        '.settings #ologin', '.settings #otray', '.settings #oautoupd', '.settings [data-checkupd]', '.settings #otimelapse',
        '.settings [data-changelib]', '.settings #otheme', '.settings #olang', '.settings #ostart',
      ]);
      if (printer) await mustBeVisible(win, ['.settings [data-openps]']);
    });
    await check('settings: "both" mode shows LAN fields and the Bambu sign-in', async () => {
      await win.click('.settings [data-mode="both"]');
      await mustBeVisible(win, ['.settings [data-mode="both"].on', '.settings [data-pf="ip"]', '.settings #lemail', '.settings #oautomodels', '.settings [data-logincode]']);
      // "Sign in through the Bambu website" (native.sync.loginWeb, app/weblogin.js): on the desktop too
      assert(await win.evaluate(() => typeof window.shelfNative.sync.loginWeb === 'function'), 'native.sync.loginWeb missing on the desktop');
      await mustBeVisible(win, ['.settings [data-loginweb]']);
      await win.click('.settings [data-mode="lan"]');
      await mustBeVisible(win, ['.settings [data-mode="lan"].on']);
    });
    await check('settings: theme select #otheme sets document data-theme', async () => {
      const th = () => win.evaluate(() => document.documentElement.dataset.theme);
      await win.selectOption('.settings #otheme', 'dark');
      assert((await th()) === 'dark', 'dark not applied: ' + (await th()));
      await win.selectOption('.settings #otheme', 'light');
      assert((await th()) === 'light', 'light not applied: ' + (await th()));
      await win.selectOption('.settings #otheme', '');
      assert((await th()) === undefined, 'system theme still sets data-theme: ' + (await th()));
    });
    await check('settings: Claude connector switch exists, is off by default, no mcp.json', async () => {
      await mustBeVisible(win, ['.settings .mcp-sec #omcp']);
      assert(!(await win.isChecked('.settings #omcp')), 'connector switch is on by default');
      assert(!(await win.locator('.settings [data-mcpcopy]').count()), 'copy setup shown while off');
      assert(!fs.existsSync(path.join(prof.userData, 'mcp.json')), 'mcp.json exists before the user turned it on');
    });
    await check('settings: connector on writes mcp.json (library only) and shows "Copy setup"; off removes it', async () => {
      const f = path.join(prof.userData, 'mcp.json');
      await win.check('.settings #omcp');
      await win.waitForSelector('.settings [data-mcpcopy]', { timeout: 5000 });
      await h.shotAt('.settings [data-mcpcopy]', '07b_settings_claude_on.png');
      await win.selectOption('.settings #otheme', 'dark');
      await h.shotAt('.settings #ohistkeep', '07c_settings_history_dark.png');
      await h.shotAt('.settings [data-mcpcopy]', '07d_settings_claude_on_dark.png');
      await win.selectOption('.settings #otheme', '');
      const m = JSON.parse(fs.readFileSync(f, 'utf8'));
      assert(m.enabled === true && path.resolve(m.library) === path.resolve(lib), JSON.stringify(m));
      assert(Object.keys(m).sort().join() === 'enabled,history,library', 'mcp.json holds more than the library and the copy path: ' + Object.keys(m));
      // the history in the library is encrypted: the connector reads the app's owner-only decrypted copy in userData
      assert(path.dirname(path.resolve(m.history)) === path.resolve(prof.userData) && fs.existsSync(m.history), 'no history copy in userData: ' + m.history);
      const hc = JSON.parse(fs.readFileSync(m.history, 'utf8'));
      assert(Array.isArray(hc.prints) && !/"token"|access_code/.test(JSON.stringify(hc)), 'history copy is wrong or carries a secret');
      if (process.platform !== 'win32') assert((fs.statSync(m.history).mode & 0o077) === 0, 'history copy is readable by others');
      await mainEval(h.app, ({ clipboard }) => clipboard.writeText(''));
      await win.click('.settings [data-mcpcopy]');
      await win.waitForSelector('.toast', { timeout: 5000 });
      const txt = await mainEval(h.app, ({ clipboard }) => clipboard.readText());
      const s = JSON.parse(txt).mcpServers.printlog;
      assert(s.env.ELECTRON_RUN_AS_NODE === '1' && /mcp-server\.js$/.test(s.args[0]) && fs.existsSync(s.args[0]), txt);
      assert(!/token|access_code/i.test(txt) && !txt.includes(ACCESS), 'setup text carries a secret');
      await win.uncheck('.settings #omcp');
      await win.waitForSelector('.settings [data-mcpcopy]', { state: 'detached', timeout: 5000 });
      assert(!fs.existsSync(f), 'mcp.json still there after turning it off');
      assert(!fs.existsSync(m.history), 'decrypted history copy still there after turning the connector off');
    });
    await check('settings: close X closes the dialog', async () => { await closeSettings(win); });
    await check('settings: save writes the options to config.json', async () => {
      await openSettings(win);
      await win.uncheck('.settings #oafirst');
      await win.click('.settings [data-save]');
      await win.waitForSelector('.dialog .settings', { state: 'detached', timeout: 5000 });
      await win.waitForSelector('.toast', { timeout: 5000 });
      // the desktop shows the toast and does not store it as a phone notification
      assert(await win.evaluate(() => !!document.querySelector('#toasts .toast')), 'toast not inside #toasts');
      assert(!(await win.evaluate(() => localStorage.getItem('shelf-notes'))), 'desktop stored a phone notification (shelf-notes)');
      assert((await win.locator('#notif').count()) === 0, '#notif appeared after a message');
      const c = JSON.parse(fs.readFileSync(path.join(prof.userData, 'config.json'), 'utf8'));
      assert(c.options.alertFirstLayer === false, 'alertFirstLayer not saved');
      assert(c.mode === 'lan' && c.printers[0] && c.printers[0].ip === '127.0.0.1', 'mode/printers changed by save');
      assert(c.options.openAtLogin === false, 'openAtLogin flipped by save');
    });
    for (const [to, word] of [['en', 'Refresh'], ['he', 'רענן']]) {
      await check(`settings: language switch to ${to} re-renders without errors`, async () => {
        const before = h.pageErrors.length;
        await openSettings(win);
        await win.selectOption('.settings #olang', to);
        await Promise.all([win.waitForEvent('load', { timeout: 15000 }), win.click('.settings [data-save]')]);
        await waitLibrary(win);
        await win.waitForFunction((w) => document.querySelector('#rescan').textContent.includes(w), word, { timeout: 10000 });
        const r = await win.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }));
        assert(r.lang === to && r.dir === (to === 'en' ? 'ltr' : 'rtl'), `html lang/dir ${r.lang}/${r.dir}`);
        await win.waitForSelector('#grid > *', { timeout: 10000 });
        assert(h.pageErrors.length === before, 'pageerror: ' + h.pageErrors.slice(before).join(' | '));
        if (to === 'en') { await openSettings(win); await h.shot('08_settings_en.png'); await h.shotAt('.settings #ohistkeep', '08b_settings_en_history.png'); await h.shotAt('.settings .mcp-sec', '08c_settings_en_claude.png'); await closeSettings(win); }
      });
    }

    // ---- 3D view
    await check('model: opening a card shows #stage and #dims, Esc closes', async () => {
      await nav(win, 'all');
      const card = win.locator('#grid .card[data-id]', { hasText: /donut/i }).first();
      await ((await card.count()) ? card : win.locator('#grid .card[data-id]').first()).click();
      await win.waitForSelector('#modal #stage', { timeout: 5000 });
      await win.waitForSelector('#stage canvas', { timeout: 10000 });
      await win.waitForSelector('#dims:not(.hidden)', { timeout: 20000 });
      const dims = (await win.textContent('#dims')).trim();
      assert(/\d+(\.\d)? × \d+(\.\d)? × \d+(\.\d)? mm/.test(dims), 'unexpected dims: ' + dims);
      await h.shot('09_model.png');
      await win.keyboard.press('Escape');
      await win.waitForSelector('#modal #stage', { state: 'detached', timeout: 5000 });
      return dims.split('·')[0].trim();
    });

    // ---- Open in Bambu Studio (PRINTLOG_STUDIO_DRYRUN: the main process picks the file but starts nothing)
    await check('model: "Open in Bambu Studio" on the prints tab picks the library project file', async () => {
      await nav(win, 'all');
      const id = await win.evaluate(() => { const L = window.__shelf.lib; return (Object.values(L.data.models).find((m) => m.versions.some((v) => /^phone_stand\.3mf$/.test(v.path))) || {}).id; });
      if (!id) return 'no 3MF fixture (Python missing): skipped';
      await win.click(`#grid .card[data-id="${id}"]`);
      await win.waitForSelector('#modal #info [data-tab="prints"]', { timeout: 5000 });
      await win.click('#modal #info [data-tab="prints"]');
      await h.shotAt('#modal #info [data-studio]', '09b_model_prints_studio.png');
      await win.click('#modal #info [data-studio]');
      await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Bambu Studio/.test(t.textContent) && /\.3mf/.test(t.textContent)), null, { timeout: 5000 });
      const t = await win.evaluate(() => [...document.querySelectorAll('.toast')].map((x) => x.textContent).find((x) => /Bambu Studio/.test(x)));
      assert(/phone_stand.*\.3mf/.test(t), 'unexpected file: ' + t);
      assert(/קובץ הפרויקט מהספרייה|project file from the library/.test(t), 'not the library project: ' + t);
      await win.keyboard.press('Escape');
      await win.waitForSelector('#modal #stage', { state: 'detached', timeout: 5000 }).catch(() => {});
      return t.trim();
    });

    // ---- duplicates: found by content, shown with folder buttons, "move to trash" only after a confirmation
    await check('duplicates: same-content files grouped, hash cached, show-in-folder + trash buttons', async () => {
      await nav(win, 'dups');
      await win.waitForSelector('#grid .dgroup', { timeout: 15000 });
      const rows = await win.evaluate(() => [...document.querySelectorAll('#grid .dgroup')].map((g) => [...g.querySelectorAll('[data-dpath]')].map((r) => r.dataset.dpath).sort()));
      assert(JSON.stringify(rows) === JSON.stringify([['Copies/box copy.stl', 'כלים/קופסה.stl']]), 'groups: ' + JSON.stringify(rows));
      await mustBeVisible(win, ['#grid .dgroup [data-dupreveal]', '#grid .dgroup [data-duptrash]', '#grid .dgroup [data-dupopen]']);
      const want = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(lib, 'כלים', 'קופסה.stl'))).digest('hex');
      const rec = await win.evaluate(() => window.__shelf.lib.data.files['כלים/קופסה.stl']);
      assert(rec.hash === want && rec.hashKey === `${rec.size}-${rec.mtime}`, 'hash not cached: ' + JSON.stringify(rec));
      // only files that share their size with another file are read (the two donuts: same size, other bytes)
      const r = await win.evaluate(() => { const F = window.__shelf.lib.data.files; const sizes = {}; for (const x of Object.values(F)) sizes[x.size] = (sizes[x.size] || 0) + 1; return Object.entries(F).filter(([, x]) => x.hash).map(([p, x]) => [p, sizes[x.size]]); });
      const hashed = r.map(([p]) => p);
      assert(!r.some(([, n]) => n < 2), 'a file of a unique size was hashed: ' + hashed.join(', '));
      await h.shot('13_duplicates.png');
      return hashed.length + ' files hashed';
    });
    await check('duplicates: main process refuses hash / show / trash outside the user\'s model files', async () => {
      const r = await win.evaluate(async () => {
        const f = window.shelfNative.fs;
        const out = [];
        for (const [fn, rel] of [['hash', '.shelf/library.json'], ['reveal', '.shelf/library.json'], ['trash', '.shelf/library.json'], ['trash', '../x.stl'], ['trash', '@models/a.3mf']]) {
          try { await f[fn](rel); out.push(`${fn} ${rel}: allowed`); } catch { }
        }
        return out;
      });
      assert(!r.length, r.join(', '));
      assert(fs.existsSync(path.join(lib, '.shelf', 'library.json')), 'library.json gone');
    });
    await check('duplicates: "Move to trash" asks first naming the file; cancel keeps it, confirm moves it to the trash', async () => {
      const copy = path.join(lib, 'Copies', 'box copy.stl');
      const row = win.locator('#grid [data-dpath="Copies/box copy.stl"]');
      await row.locator('[data-duptrash]').click();
      await win.waitForSelector('.dialog .box', { timeout: 5000 });
      const txt = await win.textContent('.dialog .box');
      assert(txt.includes('Copies/box copy.stl'), 'dialog does not name the file: ' + txt);
      await win.locator('.dialog .box .btn:not(.danger)').click();
      await sleep(300);
      assert(fs.existsSync(copy), 'file gone after cancel');
      await row.locator('[data-duptrash]').click();
      await win.waitForSelector('.dialog .box', { timeout: 5000 });
      await win.locator('.dialog .box .btn.danger').click();
      await win.waitForFunction(() => !document.querySelector('#grid .dgroup') && !window.__shelf.S.scanning, null, { timeout: 15000 });
      assert(!fs.existsSync(copy), 'file still in the library');
      assert(fs.existsSync(path.join(trashDir, 'box copy.stl')), 'file not in the (test) trash');
      assert(fs.existsSync(path.join(lib, 'כלים', 'קופסה.stl')), 'the other copy was touched');
      await nav(win, 'all');
    });

    // ---- a narrow desktop window
    await check('narrow window 900x700: desktop controls still visible, phone CSS off', async () => {
      await h.size(900, 700);
      await sleep(300);
      assert(!(await win.evaluate(() => matchMedia('(max-width:600px)').matches)), 'phone media query matches at 900px');
      await mustBeVisible(win, ['#rescan', '#theme', '#settings', '#ppill', '#side', '#grid .card[data-id]']);
      await h.shot('10_narrow.png');
      await openSettings(win);
      await mustBeVisible(win, ['.settings .dhead [data-close]', '.settings .seg.modes', '.settings #ologin', '.settings #otray', '.settings .alert-opts', '.settings [data-changelib]']);
      await h.shot('11_narrow_settings.png');
      await h.shotAt('.settings #ohistkeep', '11b_narrow_settings_history.png');
      await h.shotAt('.settings .mcp-sec', '11c_narrow_settings_claude.png');
      await closeSettings(win);
      await nav(win, 'stats');
      await h.shot('12_narrow_stats.png');
      await h.size(1360, 860);
    });
    // below 760px the desktop keeps its menu icon (the hamburger ::after on the logo); the phone-only
    // header (#app.mobile: no hamburger, printer icon in the pill) must not leak in
    await check('narrow window 700x700: logo shows the hamburger and opens the drawer, no phone header', async () => {
      await h.size(700, 700);
      await sleep(300);
      assert(await win.evaluate(() => matchMedia('(max-width:760px)').matches), 'max-width:760px does not match at 700px');
      assert(!(await win.evaluate(() => !!document.querySelector('#app.mobile'))), '#app has the phone-only "mobile" class');
      const after = await win.evaluate(() => { const s = getComputedStyle(document.querySelector('header.top .logo'), '::after'); return { display: s.display, content: s.content, w: s.width }; });
      assert(after.display !== 'none' && after.content !== 'none' && after.content !== 'normal' && parseFloat(after.w) > 0, `no hamburger on the logo: ${JSON.stringify(after)}`);
      assert(!(await win.evaluate(() => !!document.querySelector('#ppill .pico'))), 'phone printer icon in the desktop pill');
      assert((await win.locator('#notif').count()) === 0, 'phone notifications bell in the narrow desktop header');
      await win.click('header.top .logo');
      await win.waitForSelector('#app.side-open aside.side', { state: 'visible', timeout: 3000 });
      await h.shot('13_narrow700_drawer.png');
      await win.evaluate(() => document.querySelector('#app').classList.remove('side-open'));
      await h.size(1360, 860);
      return JSON.stringify(after);
    });
    if (printer) await check('LAN: engine reconnected after each settings save', async () => { assert(printer.connects >= 2, `${printer.connects} connect(s)`); return `${printer.connects} connects`; });

    await check('run 1 (LAN): no pageerror in the renderer', async () => { assert(!h.pageErrors.length, h.pageErrors.join(' | ')); });
    await check('run 1 (LAN): no uncaught exception in the main process', async () => { const m = await h.mainExceptions(); assert(!m.length, m.join('\n')); });
    if (h.consoleErrors.length) console.log(`      note: ${h.consoleErrors.length} console.error line(s) in run 1, e.g. ${h.consoleErrors.slice(0, 3).join(' | ')}`);
  } finally {
    await h.close();
    if (printer) printer.close();
  }
}

/* =============================================================== run 2: cloud (fake Bambu Cloud) */
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function runCloud() {
  const port = await freePort();
  const mock = cp.spawn(process.execPath, [path.join(ROOT, 'mobile', 'test', 'mock-bambu.js'), String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  cleanups.unshift(() => { try { mock.kill(); } catch { } });
  let mockOut = '';
  mock.stdout.on('data', (d) => { mockOut += d; });
  mock.stderr.on('data', (d) => { mockOut += d; });
  const t = Date.now();
  while (!/mock Bambu Cloud on/.test(mockOut) && Date.now() - t < 10000 && mock.exitCode == null) await sleep(100);
  if (!/mock Bambu Cloud on/.test(mockOut)) { await check('cloud: fake Bambu Cloud starts', async () => { throw new Error(mockOut || 'no output'); }); return; }
  // the mock's fixed test token (same recipe as mobile/test/mock-bambu.js); no cloud.user, so no MQTT to the real Bambu host
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b64({ alg: 'none' })}.${b64({ username: 'u_1000001' })}.test`;
  const lib = path.join(TMP, 'cloud-lib');
  makeFixtures(lib);
  const t20 = new Date(2020, 4, 3, 10, 0, 0).getTime();
  fs.mkdirSync(path.join(lib, '.shelf'), { recursive: true });
  fs.writeFileSync(path.join(lib, '.shelf', 'printer-sync.json'), JSON.stringify({ schema: 1, prints: [], timelapseUnmatched: [
    { serial: '01P00TEST000001', printer: 'Workshop P2S', name: 'video_2020-05-03_10-00-00.mp4', dir: '/timelapse', size: 10, t: t20, reason: 'none' },
    { serial: '01P00TEST000001', printer: 'Workshop P2S', name: 'video_2020-05-03_12-00-00.mp4', dir: '/usb/timelapse', size: 10, t: t20 + 2 * 3600000, reason: 'several' },
  ] }));
  const prof = profile('cloud', {
    library: lib, mode: 'cloud', cloud: { email: 'tester@example.com', region: 'global', token },
    printers: [{ serial: '01P00TEST000001', name: 'Workshop P2S', model: 'P2S' }, { serial: '03A00TEST000002', name: 'Desk A1', model: 'A1' }],
    options: { lang: 'he', notify: false, autoUpdate: false, autoModels: false, openAtLogin: false, closeToTray: false },
  });
  const h = await launch('cloud', prof, { PRINTLOG_BAMBU_TEST_BASE: `http://127.0.0.1:${port}` });
  const { win } = h;
  try {
    await check('cloud: app loads in cloud mode', async () => { await win.waitForLoadState('domcontentloaded'); await h.size(1360, 860); await waitLibrary(win); });
    await check('cloud: print history imported from the fake Bambu Cloud', async () => {
      await win.waitForFunction(() => window.__shelf.S.sync && (window.__shelf.S.sync.prints || []).filter((p) => p.source === 'cloud').length >= 40, null, { timeout: 30000 });
      await nav(win, 'history');
      await win.waitForFunction(() => { const c = document.querySelector('#side [data-nav="view"][data-val="history"] .count'); return c && +c.textContent > 0; }, null, { timeout: 10000 });
      return `${await win.evaluate(() => window.__shelf.S.sync.prints.length)} prints, history count ${(await win.textContent('#side [data-nav="view"][data-val="history"] .count')).trim()}`;
    });
    await check('cloud: history file on disk is encrypted, not plain JSON', async () => {
      const f = path.join(lib, '.shelf', 'printer-sync.json');
      assertEncrypted(f);
      assert(fs.existsSync(path.join(prof.userData, 'history-key.json')), 'no wrapped key in userData');
      // the window never opens the file itself
      const direct = await win.evaluate(() => window.shelfNative.fs.read('.shelf/printer-sync.json').then(() => 'read', () => 'refused'));
      assert(direct === 'refused', 'renderer can read the history file directly');
      return `${fs.statSync(f).size} bytes`;
    });
    await check('cloud: settings have the history period and Export history (existing install keeps everything)', async () => {
      await openSettings(win);
      await mustBeVisible(win, ['.settings #ohistkeep', '.settings [data-histexport]']);
      const v = await win.inputValue('.settings #ohistkeep');
      assert(v === '0', `existing install should start at "everything", got ${v}`);
      await h.shotAt('.settings #ohistkeep', '13b_cloud_settings_history.png');
      await closeSettings(win);
    });
    await h.shot('13_cloud_history.png');
    await check('timelapses: unmatched videos listed with printer, time and reason; manual link and hide', async () => {
      try { return await unmatchedFlow(); } finally { await win.evaluate(() => document.querySelectorAll('.dialog').forEach((d) => d.remove())); }
    });
    async function unmatchedFlow() {
      await nav(win, 'history');
      await win.waitForSelector('#grid .tlnote [data-tlunmatched]', { timeout: 10000 });
      await win.click('#grid [data-tlunmatched]');
      await win.waitForSelector('.dialog .tl-box .tlrow', { timeout: 5000 });
      assert((await win.locator('.dialog .tl-box .tlrow').count()) === 2, 'two rows expected');
      const txt = await win.textContent('.dialog .tl-box');
      assert(/Workshop P2S/.test(txt) && /video_2020-05-03_12-00-00\.mp4/.test(txt), 'printer / file name missing');
      // the history sync matched them again: no print of the mock fits 2020, so both read "no print at that time"
      assert(/אין הדפסה של המדפסת|No print of this printer/.test(txt), 'reason missing: ' + txt.slice(0, 300));
      assert(/רשת הביתית|home network/.test(txt), 'the home-network limit is not stated');
      await h.shot('16_timelapse_unmatched.png');
      // link the newest one by hand: the picker lists this printer's prints
      await win.click('.dialog .tl-box [data-tlpick="0"]');
      await win.waitForSelector('.dialog .tl-box [data-tllink]', { timeout: 5000 });
      const key = await win.getAttribute('.dialog .tl-box [data-tllink]', 'data-tllink');
      const serials = await win.evaluate(() => [...document.querySelectorAll('.dialog [data-tllink]')].map((b) => (window.__shelf.S.sync.prints.find((p) => p.key === b.dataset.tllink) || {}).serial));
      assert(serials.length && serials.every((x) => x === '01P00TEST000001'), 'picker shows prints of other printers: ' + serials.join(','));
      await h.shot('17_timelapse_picker.png');
      await win.click('.dialog .tl-box [data-tllink]');
      await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /רשת הביתית|home network/.test(t.textContent)), null, { timeout: 5000 });
      let u = []; // the history file is encrypted: read it through the app
      for (let i = 0; i < 20; i++) { u = ((await win.evaluate(() => window.shelfNative.history.read())) || {}).data?.timelapseUnmatched || []; if (u.some((x) => x.link)) break; await sleep(200); }
      const linked = u.find((x) => x.name === 'video_2020-05-03_12-00-00.mp4');
      assert(linked && linked.link === key && linked.manual, 'manual link not saved: ' + JSON.stringify(linked));
      // hide the other one
      await win.waitForSelector('.dialog .tl-box [data-tlhide="1"]', { timeout: 5000 });
      await win.click('.dialog .tl-box [data-tlhide="1"]');
      for (let i = 0; i < 20; i++) { u = ((await win.evaluate(() => window.shelfNative.history.read())) || {}).data?.timelapseUnmatched || []; if (u.some((x) => x.ignored)) break; await sleep(200); }
      assert(u.find((x) => x.name === 'video_2020-05-03_10-00-00.mp4').ignored, 'hide not saved');
      await win.click('.dialog .tl-box [data-close]');
      await win.waitForFunction(() => !document.querySelector('#grid .tlnote'), null, { timeout: 5000 });
      return `linked to ${key}`;
    }
    await check('print dialog: "Open in Bambu Studio" is disabled and says why when there is no file', async () => {
      await nav(win, 'ok');
      const key = await win.evaluate(() => { const S = window.__shelf.S; return [...document.querySelectorAll('#grid .card[data-item]')].map((r) => r.dataset.item).find((k) => S.items.get(k) && !S.items.get(k).model); });
      if (!key) return 'every print has a file: skipped';
      await win.click(`#grid .card[data-item="${key}"] .body`);
      await win.waitForSelector('.dialog .item-box [data-studio]', { timeout: 5000 });
      await h.shot('18_print_dialog.png');
      // no file: the button is disabled and says why (no red error on click)
      const b = await win.evaluate(() => { const e = document.querySelector('.dialog .item-box [data-studio]'); return { disabled: e.disabled, title: e.title }; });
      try { assert(b.disabled && /Bambu Studio/.test(b.title), 'unexpected: ' + JSON.stringify(b)); } finally { await win.evaluate(() => document.querySelectorAll('.dialog').forEach((d) => d.remove())); }
    });
    for (const v of ['ok', 'stats']) await check(`cloud: "${v}" view renders`, async () => { const b = h.pageErrors.length; await nav(win, v); assert(h.pageErrors.length === b, h.pageErrors.slice(b).join(' | ')); });
    await h.shot('14_cloud_stats.png');
    await check('cloud: settings show the signed-in account and sync button', async () => {
      await openSettings(win);
      await mustBeVisible(win, ['.settings [data-mode="cloud"].on', '.settings [data-syncnow]', '.settings [data-logout]', '.settings .seg.modes', '.settings #oautomodels', '.settings .alert-opts']);
      assert((await win.textContent('.settings .acct')).includes('tester@example.com'), 'account email not shown');
      await h.shot('15_cloud_settings.png');
      await closeSettings(win);
    });
    await check('cloud: refresh button pulls history again (sync:now)', async () => {
      const before = (mockOut.match(/my\/tasks/g) || []).length;
      await win.click('#rescan');
      await win.waitForFunction(() => !window.__shelf.S.refreshing, null, { timeout: 20000 });
      const after = (mockOut.match(/my\/tasks/g) || []).length;
      assert(after > before, 'no request to /my/tasks after refresh');
    });
    // the phone dropped this note (the pull is the answer); the desktop keeps the toast
    await check('cloud: refresh with nothing new shows the "no new prints" toast (desktop only)', async () => {
      await win.evaluate(() => { window.__seen = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__seen.push(n.textContent.trim()); }).observe(document.body, { childList: true, subtree: true }); });
      await win.click('#rescan');
      await win.waitForFunction(() => window.__seen.some((t) => t.includes('אין הדפסות חדשות ב-Bambu')), null, { timeout: 20000 });
      return (await win.evaluate(() => window.__seen)).join(' | ');
    });
    await check('cloud: no phone-only "Add files from the device" on the desktop', async () => {
      assert((await win.locator('[data-devfiles], #devicefiles-input').count()) === 0, 'phone-only device files button / input on the desktop');
    });
    await check('cloud: MakerWorld refusing (403) offers the profile page, not an internet error', async () => {
      // the real API is not called in tests: answer mw:mine the way makerworld.mine does when Cloudflare says 403
      await mainEval(h.app, ({ ipcMain }) => {
        ipcMain.removeHandler('mw:mine');
        ipcMain.handle('mw:mine', () => ({ ok: false, code: 'http', status: 403, profileUrl: 'https://makerworld.com/en/u/1000001' }));
      });
      await win.click('#side [data-nav="view"][data-val="mine"]');
      const btn = win.locator('#grid [data-mwurl="https://makerworld.com/en/u/1000001"]');
      await btn.waitFor({ timeout: 10000 });
      assert((await win.locator('#grid [data-mwrefresh]').count()) === 1, 'no retry button');
      assert((await win.locator('#grid #mwprof').count()) === 1, 'no field for the profile link (the @user_ link is a 404 for users with a handle)');
      const txt = await win.textContent('#grid');
      assert(!/החיבור לאינטרנט/.test(txt), 'still blames the internet connection: ' + txt.trim().slice(0, 120));
      await win.click('#side [data-nav="view"][data-val="ok"]');
    });
    await check('run 2 (cloud): no pageerror in the renderer', async () => { assert(!h.pageErrors.length, h.pageErrors.join(' | ')); });
    await check('run 2 (cloud): no uncaught exception in the main process', async () => { const m = await h.mainExceptions(); assert(!m.length, m.join('\n')); });
    if (h.consoleErrors.length) console.log(`      note: ${h.consoleErrors.length} console.error line(s) in run 2, e.g. ${h.consoleErrors.slice(0, 3).join(' | ')}`);
  } finally {
    await h.close();
    try { mock.kill(); } catch { }
  }
}

/* =============================================================== run 3: no account, no printer: "Open a 3D file" on the start screen */
// a binary STL: a tetrahedron with 20 mm legs
function tetraSTL() {
  const v = [[0, 0, 0], [20, 0, 0], [0, 20, 0], [0, 0, 20]];
  const f = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  const b = Buffer.alloc(84 + f.length * 50);
  b.writeUInt32LE(f.length, 80);
  f.forEach((tri, i) => { const o = 84 + i * 50 + 12; tri.forEach((vi, k) => v[vi].forEach((c, a) => b.writeFloatLE(c, o + k * 12 + a * 4))); });
  return b;
}
const FRESH_OPTS = { lang: 'he', notify: false, autoUpdate: false, openAtLogin: false, closeToTray: false };
// fresh profile (no library, no account) -> the start screen with its "Open a 3D file" button
async function filesOnlyLaunch(name) {
  const prof = profile(name, { options: FRESH_OPTS });
  const h = await launch(name, prof);
  await h.win.waitForLoadState('domcontentloaded');
  await h.size(1360, 860);
  await h.win.waitForSelector('#welcome [data-wfile]', { state: 'visible', timeout: 30000 });
  return { h, prof };
}
async function expectFilesOnly3D(h, prof, re) {
  const { win } = h;
  await win.waitForSelector('#welcome', { state: 'detached', timeout: 15000 });
  await win.waitForSelector('#modal #stage canvas', { timeout: 15000 });
  await win.waitForSelector('#dims:not(.hidden)', { timeout: 20000 });
  const dims = (await win.textContent('#dims')).trim();
  assert(/20\.0/.test(dims), 'unexpected dims: ' + dims);
  const info = (await win.textContent('#info')).trim();
  assert(re.test(info), 'the 3D view shows another file: ' + info.slice(0, 80));
  const c = JSON.parse(fs.readFileSync(path.join(prof.userData, 'config.json'), 'utf8'));
  assert(!c.mode || c.mode === 'off', `config mode is "${c.mode}" after a files-only start (sync must stay off)`);
  assert(c.library && c.libraryInternal, 'no internal library in config.json: ' + JSON.stringify({ library: c.library, libraryInternal: c.libraryInternal }));
  assert(!(c.cloud && c.cloud.token), 'a cloud token after a files-only start');
  return `${dims.split('·')[0].trim()} · mode ${c.mode || '(none)'}`;
}
async function runFilesOnly() {
  const stl = path.join(TMP, 'desk_tetra.stl');
  fs.writeFileSync(stl, tetraSTL());
  let { h, prof } = await filesOnlyLaunch('files');
  try {
    await check('files only: the start screen has "Open a 3D file" next to the folder button', async () => {
      await mustBeVisible(h.win, ['#welcome [data-wlogin]', '#welcome .w2-or', '#welcome [data-wfile]', '#welcome #pick']);
      const t = (await h.win.textContent('#welcome [data-wfile]')).trim();
      assert(/STL \/ 3MF/.test(t), 'button text: ' + t);
      assert(!(await h.win.evaluate(() => !!(window.shelfNative && window.shelfNative.deviceFiles))), 'shelfNative.deviceFiles exists on the desktop');
      await h.shot('16_files_only_welcome.png');
      return t;
    });
    await check('files only: choosing an STL opens it in 3D, config mode stays off', async () => {
      const [chooser] = await Promise.all([h.win.waitForEvent('filechooser', { timeout: 10000 }), h.win.click('#welcome [data-wfile]')]);
      assert(chooser.isMultiple(), 'file chooser is not multiple');
      await chooser.setFiles(stl);
      const r = await expectFilesOnly3D(h, prof, /desk.tetra/i);
      await h.shot('17_files_only_3d.png');
      // the desktop header (refresh, theme, folder chip) is all there in the files-only library
      await h.win.keyboard.press('Escape');
      await h.win.waitForSelector('#modal #stage', { state: 'detached', timeout: 5000 });
      await mustBeVisible(h.win, ['#rescan', '#theme', '#settings', '#side', '#grid .card[data-id]']);
      return r;
    });
    await check('files only (choose): no pageerror, no main-process exception', async () => {
      assert(!h.pageErrors.length, h.pageErrors.join(' | '));
      const m = await h.mainExceptions(); assert(!m.length, m.join('\n'));
    });
  } finally { await h.close(); }

  ({ h, prof } = await filesOnlyLaunch('files-drop'));
  try {
    await check('files only: dropping an STL on the start screen opens it in 3D, config mode stays off', async () => {
      await h.win.evaluate((bytes) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], 'dropped_tetra.stl', { type: 'model/stl' }));
        const root = document.querySelector('#root');
        root.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
        root.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      }, [...tetraSTL()]);
      const r = await expectFilesOnly3D(h, prof, /dropped.tetra/i);
      await h.shot('18_files_only_drop.png');
      return r;
    });
    await check('files only (drop): no pageerror, no main-process exception', async () => {
      assert(!h.pageErrors.length, h.pageErrors.join(' | '));
      const m = await h.mainExceptions(); assert(!m.length, m.join('\n'));
    });
  } finally { await h.close(); }
}

/* =============================================================== main */
async function cleanup() { for (const f of cleanups.splice(0)) { try { await f(); } catch { } } }
let exiting = false;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { if (exiting) return; exiting = true; console.log('\ninterrupted, cleaning up'); await cleanup(); process.exit(130); });

// One desktop smoke run at a time on this machine (other worktrees / agents): the fake printer needs
// 127.0.0.1:8883 and two Electron apps under test slow each other down. Wait for the other run (stale lock = dead pid).
const LOCK = path.join(os.tmpdir(), 'printlog-desktop-smoke.lock');
async function takeLock() {
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  let told = false;
  for (const t = Date.now(); Date.now() - t < 15 * 60000;) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); cleanups.push(() => { try { if (fs.readFileSync(LOCK, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK); } catch { } }); return; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    const pid = +(() => { try { return fs.readFileSync(LOCK, 'utf8'); } catch { return 0; } })();
    if (pid && !alive(pid)) { try { fs.unlinkSync(LOCK); } catch { } continue; }
    if (!told) { told = true; console.log(`      waiting for another desktop smoke run (pid ${pid}) to finish…`); }
    await sleep(1000);
  }
  throw new Error('another desktop smoke run held ' + LOCK + ' for 15 minutes');
}

(async () => {
  await takeLock();
  fs.mkdirSync(SHOTS, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'app', 'renderer', 'index.html'))) throw new Error('app/renderer/index.html missing: run `npm run app:prepare` (or `npm run test:desktop`)');
  console.log(`PrintLog desktop smoke test · ${process.platform} · electron ${require('electron/package.json').version}`);
  const cred = certs();
  if (cred) console.log(`      fake printer certificate: ${cred.how}`);
  console.log('--- run 1: LAN mode + local library');
  await runLan(cred);
  console.log('--- run 2: cloud mode (fake Bambu Cloud)');
  await runCloud();
  console.log('--- run 3: no account, no printer (open a 3D file from the start screen)');
  await runFilesOnly();
})()
  .catch((e) => { results.push({ name: 'harness', ok: false, err: e }); console.log('FAIL  harness: ' + ((e && e.stack) || e)); })
  .finally(async () => {
    await cleanup();
    const fails = results.filter((r) => !r.ok), skips = results.filter((r) => r.skipped);
    console.log(`\n${fails.length ? 'FAILED' : 'PASSED'}: ${results.length - fails.length - skips.length} passed, ${fails.length} failed, ${skips.length} skipped · ${elapsed()} · screenshots in test/desktop/shots/`);
    for (const f of fails) console.log(`  - ${f.name}`);
    process.exit(fails.length ? 1 : 0);
  });
