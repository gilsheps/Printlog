// Playwright globalSetup: build the phone renderer against the fake Bambu Cloud, start the mock and a
// same-origin proxy, and return the teardown. Nothing outlives the run (the mock is a child process
// that is killed in teardown and on exit).
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const { zipSync, strToU8 } = require('fflate');
const { ROOT, OUT, PORT, MOCK_PORT, BASE } = require('./support/env');

// mobile/build.mjs, but writing to test/ui/.out instead of mobile/www: a test build (pointing at
// localhost) must never be left where `cap sync` would ship it in an APK
function buildPhone() {
  const src = fs.readFileSync(path.join(ROOT, 'mobile/build.mjs'), 'utf8');
  const hereLine = "const here = path.dirname(fileURLToPath(import.meta.url));";
  if (!src.includes(hereLine) || !src.includes("path.join(here, 'www/index.html')")) throw new Error('mobile/build.mjs changed: update test/ui/global-setup.js');
  const patched = src
    .replace(hereLine, `const here = ${JSON.stringify(path.join(ROOT, 'mobile'))};`)
    .replace("path.join(here, 'www/index.html')", JSON.stringify(path.join(OUT, 'index.html')))
    .replace("path.join(here, 'www')", JSON.stringify(OUT));
  fs.mkdirSync(OUT, { recursive: true });
  const script = path.join(OUT, 'build-mobile.mjs'); // inside the repo, so `esbuild` resolves from node_modules
  fs.writeFileSync(script, patched);
  execFileSync(process.execPath, [script], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PRINTLOG_BAMBU_TEST_BASE: BASE } });
}

// a small 3MF (a 30 x 20 x 12 mm box) so the mock's "Phone stand" prints can be opened in 3D
function make3mf() {
  const [w, d, h] = [30, 20, 12];
  const v = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const mesh = `<mesh><vertices>${v.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${f.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh>`;
  const xml = `<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model">${mesh}</object></resources><build><item objectid="1"/></build></model>`;
  const file = path.join(OUT, 'phone_stand.3mf');
  fs.writeFileSync(file, zipSync({ '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'), '3D/3dmodel.model': strToU8(xml) }));
  return file;
}

const portFree = (port) => new Promise((res) => { const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true))).listen(port); });

function waitFor(port, ms = 10000) {
  const t0 = Date.now();
  return new Promise((res, rej) => {
    const tryOnce = () => {
      const s = net.connect(port, 'localhost', () => { s.destroy(); res(); });
      s.on('error', () => { s.destroy(); if (Date.now() - t0 > ms) rej(new Error('mock did not start on ' + port)); else setTimeout(tryOnce, 100); });
    };
    tryOnce();
  });
}

// serves the built page on / and proxies everything else (HTTP + WebSocket upgrades) to the mock,
// so the browser build's plain fetch() stays same-origin (the mock sends no CORS headers)
function startProxy(file) {
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url.startsWith('/index.html') || req.url.startsWith('/?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(file));
    }
    if (req.url === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const p = http.request({ host: 'localhost', port: MOCK_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: 'localhost:' + PORT } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  const socks = new Set();
  server.on('connection', (s) => { socks.add(s); s.on('close', () => socks.delete(s)); });
  server.on('upgrade', (req, sock, head) => {
    socks.add(sock);
    const u = net.connect(MOCK_PORT, 'localhost', () => {
      u.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      u.write(head); sock.pipe(u); u.pipe(sock);
    });
    socks.add(u);
    u.on('close', () => socks.delete(u)); sock.on('close', () => socks.delete(sock));
    u.on('error', () => sock.destroy()); sock.on('error', () => u.destroy());
  });
  return new Promise((res) => server.listen(PORT, () => res({ close: () => new Promise((r) => { for (const s of socks) s.destroy(); server.close(() => r()); }) })));
}

module.exports = async () => {
  for (const p of [PORT, MOCK_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is busy: stop what uses it or set PRINTLOG_UI_PORT`);
  fs.rmSync(require('./support/env').SHOTS, { recursive: true, force: true });
  buildPhone();
  const model = make3mf();
  const log = fs.openSync(path.join(OUT, 'mock.log'), 'w');
  const mock = spawn(process.execPath, [path.join(ROOT, 'mobile/test/mock-bambu.js'), String(MOCK_PORT), model], { stdio: ['ignore', log, log] });
  const kill = () => { try { mock.kill('SIGKILL'); } catch { } };
  process.on('exit', kill);
  await waitFor(MOCK_PORT);
  const proxy = await startProxy(path.join(OUT, 'index.html'));
  return async () => { await proxy.close(); kill(); fs.closeSync(log); };
};
