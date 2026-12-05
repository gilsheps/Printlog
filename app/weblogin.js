// Sign in through Bambu's own website, in a window of the app: the user signs in there (password, code, or the
// Google / Apple / Facebook buttons of that page) and the site's "token" cookie is the cloud token.
// The window has its own empty, in-memory session (nothing is shared with the app or kept afterwards), no Node and
// no preload, and it only goes to Bambu and the sign-in providers its buttons use.
'use strict';

const SITES = {
  global: { url: 'https://bambulab.com/en/sign-in', domain: 'bambulab.com' },
  china: { url: 'https://bambulab.cn/zh/sign-in', domain: 'bambulab.cn' },
};
const ALLOWED = ['bambulab.com', 'bambulab.cn', 'google.com', 'gstatic.com', 'googleusercontent.com', 'apple.com', 'cdn-apple.com', 'facebook.com', 'facebook.net', 'fbcdn.net', 'recaptcha.net', 'cloudflare.com', 'hcaptcha.com'];

function hostAllowed(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  return ALLOWED.some((d) => h === d || h.endsWith('.' + d));
}
// the sign-in cookie of that site: "token", set on bambulab.com (or .cn) or one of its subdomains
function tokenFrom(cookie, domain) {
  if (!cookie || cookie.name !== 'token' || typeof cookie.value !== 'string') return '';
  const d = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
  if (d !== domain && !d.endsWith('.' + domain)) return '';
  const v = cookie.value.trim();
  return v.length >= 20 && /^[\w.\-~+/=]+$/.test(v) ? v : '';
}

// → { token } | { cancelled: true } | { error }
function webLogin({ BrowserWindow, session, parent, region, title, log = () => {} }) {
  const site = SITES[region] || SITES.global;
  const ses = session.fromPartition(`bambu-web-login-${Date.now()}`); // no "persist:": in memory only
  return new Promise((resolve) => {
    let done = false;
    const win = new BrowserWindow({
      parent, modal: !!parent, width: 520, height: 760, title: title || 'Bambu Lab', autoHideMenuBar: true,
      webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    });
    const finish = (r) => {
      if (done) return;
      done = true;
      clearInterval(poll); clearTimeout(timer);
      ses.cookies.removeListener('changed', onCookie);
      if (!win.isDestroyed()) win.close();
      ses.clearStorageData().catch(() => {});
      resolve(r);
    };
    const onCookie = (_e, cookie, _cause, removed) => { if (!removed) { const t = tokenFrom(cookie, site.domain); if (t) { log('web login: signed in on the Bambu site'); finish({ token: t }); } } };
    ses.cookies.on('changed', onCookie);
    // the cookie event can be missed while a page swaps: also look now and then
    const poll = setInterval(() => {
      ses.cookies.get({ name: 'token' }).then((list) => { for (const c of list) { const t = tokenFrom(c, site.domain); if (t) return finish({ token: t }); } }).catch(() => {});
    }, 1500);
    const timer = setTimeout(() => finish({ error: 'timeout' }), 20 * 60000);
    // stay on Bambu and the sign-in providers; their pop-ups open as child windows of the same session
    win.webContents.setWindowOpenHandler(({ url }) => (hostAllowed(url)
      ? { action: 'allow', overrideBrowserWindowOptions: { parent: win, autoHideMenuBar: true, webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true } } }
      : { action: 'deny' }));
    const guard = (e, url) => { if (!hostAllowed(url)) { e.preventDefault(); log(`web login: blocked a page outside Bambu / the sign-in providers (${(() => { try { return new URL(url).hostname; } catch { return '?'; } })()})`); } };
    win.webContents.on('will-navigate', guard);
    win.webContents.on('will-redirect', guard);
    win.webContents.on('did-create-window', (child) => { child.webContents.on('will-navigate', guard); child.webContents.on('will-redirect', guard); });
    win.on('closed', () => finish({ cancelled: true }));
    win.loadURL(site.url).catch((e) => finish({ error: e.message }));
  });
}

module.exports = { webLogin, tokenFrom, hostAllowed, SITES };
