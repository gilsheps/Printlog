// Sign-in on the Bambu website: only the site's own "token" cookie is taken, the window stays on Bambu and the
// sign-in providers, and the token goes through the same checks as a password sign-in.
const assert = require('assert');
const { tokenFrom, hostAllowed, webLogin, SITES } = require('../../app/weblogin');

const tok = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VybmFtZSI6InVfMSJ9.sig-part_1';
assert.strictEqual(tokenFrom({ name: 'token', value: tok, domain: '.bambulab.com' }, 'bambulab.com'), tok);
assert.strictEqual(tokenFrom({ name: 'token', value: tok, domain: 'api.bambulab.com' }, 'bambulab.com'), tok);
assert.strictEqual(tokenFrom({ name: 'token', value: tok, domain: '.evilbambulab.com' }, 'bambulab.com'), '', 'look-alike domain');
assert.strictEqual(tokenFrom({ name: 'token', value: tok, domain: '.google.com' }, 'bambulab.com'), '', 'another site');
assert.strictEqual(tokenFrom({ name: 'session', value: tok, domain: '.bambulab.com' }, 'bambulab.com'), '');
assert.strictEqual(tokenFrom({ name: 'token', value: 'short', domain: '.bambulab.com' }, 'bambulab.com'), '');
assert.strictEqual(tokenFrom({ name: 'token', value: tok, domain: '.bambulab.cn' }, 'bambulab.com'), '', 'the China site only for the China region');
assert.strictEqual(tokenFrom(null, 'bambulab.com'), '');

assert.ok(hostAllowed(SITES.global.url) && hostAllowed(SITES.china.url));
for (const u of ['https://accounts.google.com/o/oauth2/auth', 'https://appleid.apple.com/auth/authorize', 'https://www.facebook.com/dialog/oauth', 'https://challenges.cloudflare.com/x']) assert.ok(hostAllowed(u), u);
for (const u of ['http://bambulab.com/en/sign-in', 'https://bambulab.com.evil.example/', 'https://example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) assert.ok(!hostAllowed(u), u);

// the window: its own in-memory session, no Node; resolves with the token once the cookie appears, then closes
(async () => {
  const listeners = {};
  let closed = 0, opts = null, loaded = '', partition = '';
  const ses = {
    cookies: { on: (ev, f) => (listeners[ev] = f), removeListener: (ev) => delete listeners[ev], get: async () => [] },
    clearStorageData: async () => {},
  };
  class FakeWin {
    constructor(o) { opts = o; this.handlers = {}; this.webContents = { setWindowOpenHandler: (f) => (this.open = f), on: (ev, f) => (this.handlers[ev] = f) }; FakeWin.last = this; }
    on(ev, f) { this.handlers['win:' + ev] = f; }
    isDestroyed() { return false; }
    close() { closed++; }
    loadURL(u) { loaded = u; return Promise.resolve(); }
  }
  const session = { fromPartition: (p) => { partition = p; return ses; } };
  const p = webLogin({ BrowserWindow: FakeWin, session, region: 'global' });
  assert.ok(!partition.startsWith('persist:'), 'session kept in memory only');
  assert.strictEqual(opts.webPreferences.nodeIntegration, false);
  assert.strictEqual(opts.webPreferences.contextIsolation, true);
  assert.strictEqual(opts.webPreferences.sandbox, true);
  assert.strictEqual(loaded, SITES.global.url);
  const w = FakeWin.last;
  assert.strictEqual(w.open({ url: 'https://accounts.google.com/x' }).action, 'allow');
  assert.strictEqual(w.open({ url: 'https://example.com/' }).action, 'deny');
  let prevented = 0;
  w.handlers['will-navigate']({ preventDefault: () => prevented++ }, 'https://example.com/');
  w.handlers['will-navigate']({ preventDefault: () => prevented++ }, 'https://bambulab.com/en/');
  assert.strictEqual(prevented, 1, 'only the page outside Bambu / the providers is blocked');
  listeners.changed({}, { name: 'token', value: tok, domain: '.example.com' }, 'explicit', false);
  listeners.changed({}, { name: 'token', value: tok, domain: '.bambulab.com' }, 'explicit', false);
  assert.deepStrictEqual(await p, { token: tok });
  assert.strictEqual(closed, 1);

  // closing the window: cancelled, no error
  const p2 = webLogin({ BrowserWindow: FakeWin, session, region: 'china' });
  assert.strictEqual(loaded, SITES.china.url);
  FakeWin.last.handlers['win:closed']();
  assert.deepStrictEqual(await p2, { cancelled: true });

  // the engine: a token from the site goes through the same calls as a password sign-in
  const { Engine, BambuCloud } = require('../../app/engine');
  const cfg = {};
  const e = new Engine({ getConfig: () => cfg, saveConfig() {}, log: () => {} });
  e.start = () => {};
  const orig = { a: BambuCloud.prototype.accountName, u: BambuCloud.prototype.userId, d: BambuCloud.prototype.devices };
  BambuCloud.prototype.accountName = async () => 'a@example.com';
  BambuCloud.prototype.userId = async () => 'u_1';
  BambuCloud.prototype.devices = async () => [{ dev_id: 'SN1', name: 'P', dev_access_code: 'x' }];
  try {
    assert.deepStrictEqual(await e.loginWithToken('global', tok), { ok: true });
    assert.strictEqual(cfg.cloud.email, 'a@example.com');
    assert.strictEqual(cfg.cloud.user, 'u_1');
    assert.strictEqual(cfg.mode, 'cloud');
    assert.strictEqual(cfg.printers[0].serial, 'SN1');
    BambuCloud.prototype.devices = async () => { throw new Error('rejected'); };
    const bad = await e.loginWithToken('global', tok);
    assert.ok(bad.error, 'a token the cloud refuses is an error, not a sign-in');
  } finally { Object.assign(BambuCloud.prototype, { accountName: orig.a, userId: orig.u, devices: orig.d }); }
  console.log('web sign-in: token cookie of the Bambu site only, window limited to Bambu and the providers');
})().catch((err) => { console.error(err); process.exit(1); });
