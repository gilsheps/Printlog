// Test fixtures: a signed-in app page (seeded settings, no UI sign-in), error collection, helpers.
'use strict';
const fs = require('fs');
const path = require('path');
const base = require('@playwright/test');
const { sweep } = require('./sweep');
const { BASE, TOKEN, PRINTERS, SHOTS } = require('./env');

const { expect } = base;

// Seeds what mobile/src/native-mobile.js reads at start in a browser build: the settings
// (localStorage 'printlog-cfg', language in options.lang), the token ('printlog-dev-token',
// the browser stand-in for the Android Keystore) and the theme ('shelf-theme', src/app.js).
function seedScript({ cfg, token, theme }) {
  try {
    if (!sessionStorage.getItem('ui-seeded')) { // once per page session: a reload keeps what the app saved
      sessionStorage.setItem('ui-seeded', '1');
      localStorage.setItem('printlog-cfg', JSON.stringify(cfg));
      if (token) localStorage.setItem('printlog-dev-token', token); else localStorage.removeItem('printlog-dev-token');
      if (theme) localStorage.setItem('shelf-theme', theme); else localStorage.removeItem('shelf-theme');
    }
  } catch { }
}

// console messages that are not app errors
const NOISE = [/GL Driver Message/i, /GPU stall/i, /WebGL/i];

const test = base.test.extend({
  lang: ['he', { option: true }],
  theme: ['light', { option: true }],
  device: ['phone', { option: true }], // phone | tablet | desktop
  loginWeb: [null, { option: true }], // options for installLoginWeb (a fake native.sync.loginWeb), null = none

  // every page error or console error fails the test that caused it
  errors: [async ({ page }, use, testInfo) => {
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !NOISE.some((r) => r.test(m.text()))) errs.push('console.error: ' + m.text()); });
    await use(errs);
    if (testInfo.status === testInfo.expectedStatus) expect(errs, 'page errors / console errors during the test').toEqual([]);
  }, { auto: true }],

  // a page with the app signed in to the fake Bambu Cloud, history synced, settled
  app: async ({ page, context, lang, theme, loginWeb, errors }, use) => {
    if (loginWeb) await installLoginWeb(context, loginWeb);
    const cfg = { library: true, mode: 'cloud', cloud: { email: 'tester@example.com', region: 'global', user: 'u_1000001' }, printers: PRINTERS, options: { lang, notify: false, intervalMin: 10 } };
    await context.addInitScript(seedScript, { cfg, token: TOKEN, theme });
    // domcontentloaded: the 'load' event waits for every font / cover request, and one stalled request hung the
    // fixture for the whole test timeout; waitReady below checks what the tests need
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitReady(page);
    await use(page);
  },
});

// the history is in (46 prints in the mock), the cards and the printer pill are drawn
async function waitReady(page) {
  await expect(page.locator('#grid .card').first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.nav-item[data-val="history"] .count')).toHaveText('46', { timeout: 15000 });
  await expect(page.locator('#ppill .pdot')).toBeAttached();
}

const isNarrow = (page) => page.viewportSize().width <= 760;

async function openDrawer(page) {
  if (!isNarrow(page)) return;
  await page.locator('header.top .logo').click();
  await expect(page.locator('#app.side-open aside.side')).toBeVisible();
}

// switch the main view the way a user does: the sidebar, or on a narrow screen the drawer
async function goView(page, view) {
  await openDrawer(page);
  await page.locator(`.nav-item[data-val="${view}"]`).click();
  await expect(page.locator(`.nav-item[data-val="${view}"].active`)).toBeAttached();
  await expect(page.locator('#app.side-open')).toHaveCount(0);
  if (view === 'stats') await expect(page.locator('.stats-view')).toBeVisible();
  else await expect(page.locator('#grid .card, #grid .it, #grid .row').first()).toBeVisible();
  await page.evaluate(() => { window.scrollTo(0, 0); const m = document.querySelector('#main'); if (m) m.scrollTop = 0; });
}

async function runSweep(page, opts) { return page.evaluate(sweep, opts || {}); }

async function shot(page, testInfo, name) {
  const dir = path.join(SHOTS, testInfo.project.name);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name.replace(/[^\w-]+/g, '_') + '.png'), animations: 'disabled' });
}

// rect helpers (evaluated in the page)
const rect = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
const viewport = (page) => page.evaluate(() => ({ w: document.documentElement.clientWidth, h: window.innerHeight }));
const inside = (r, v, tol = 1) => r.left >= -tol && r.top >= -tol && r.right <= v.w + tol && r.bottom <= v.h + tol;
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// the phone build (#app.mobile) shows no pop-up toasts: every message goes to the notifications list behind
// the bell (localStorage 'shelf-notes'). Elsewhere (a non-mobile renderer) it is a toast as before.
const isMobile = (page) => page.locator('#app.mobile').count().then((n) => n > 0);
// The list keeps each message's Hebrew source (src/i18n.js heOf) and shows it in the language of the moment
// (tx(heOf(text))): noteShown does the same here, from app/lang-en.json, so the tests compare what the user sees.
const EN = require('../../../app/lang-en.json');
let HE = null;
function heOf(s) {
  if (typeof s !== 'string') return s;
  if (!HE) { HE = {}; for (const [k, v] of Object.entries(EN)) if (!(v in HE)) HE[v] = k; }
  return HE[s] || s;
}
const noteShown = (text, lang) => (lang === 'en' ? EN[heOf(text)] || heOf(text) : heOf(text));
const rawNotes = (page) => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('shelf-notes') || 'null') || { list: [] }; } catch { return { list: [] }; } });
// the texts as the list shows them now (in the page's current language)
async function noteTexts(page) {
  const [n, lang] = await Promise.all([rawNotes(page), page.evaluate(() => document.documentElement.lang)]);
  return (n.list || []).map((x) => noteShown(x.text, lang));
}
// waits until `text` (string: contained, or RegExp) was shown: in the notifications list on the phone, a toast elsewhere
async function expectMessage(page, text, opts = {}) {
  const timeout = opts.timeout || 10000;
  if (await isMobile(page)) {
    const has = (list) => list.some((t) => (text instanceof RegExp ? text.test(t) : t.includes(text)));
    await expect.poll(async () => has(await noteTexts(page)), { message: `"${text}" in the notifications list`, timeout }).toBe(true);
    await expect(page.locator('#notif')).toHaveClass(/has-new/);
    await expect(page.locator('#toasts .toast')).toHaveCount(0);
  } else {
    await expect(page.locator('#toasts .toast', { hasText: text })).toBeVisible({ timeout });
  }
}

// the printer screen the way a user reaches it: the header pill, or on the phone (pill hidden) a printer in the drawer / sidebar
async function openPrinterScreen(page) {
  if (await isMobile(page)) {
    await openDrawer(page);
    const item = page.locator('aside.side [data-pscreen]').first();
    await expect(item).toBeVisible();
    await item.click();
  } else {
    await page.locator('#ppill').click();
  }
  await expect(page.locator('.box.printer-screen')).toBeVisible();
}

module.exports = { test, expect, waitReady, isMobile, noteTexts, rawNotes, noteShown, heOf, EN,expectMessage, openPrinterScreen, goView, openDrawer, runSweep, shot, rect, viewport, inside, overlap, isNarrow };

// visible buttons / links / role=button inside `root` with no accessible name (text, aria-label, title, labelledby, img alt)
async function unnamedButtons(page, root = 'body') {
  return page.evaluate((sel) => {
    const out = [];
    const shown = (e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false; for (let x = e; x; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return true; };
    for (const e of document.querySelector(sel).querySelectorAll('button, [role="button"], a[href], label.btn')) {
      if (!shown(e)) continue;
      const lb = e.getAttribute('aria-labelledby');
      const name = (e.innerText || '').trim() || (e.getAttribute('aria-label') || '').trim() || (e.getAttribute('title') || '').trim()
        || (lb ? lb.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' ').trim() : '')
        || [...e.querySelectorAll('img[alt], svg title')].map((x) => x.getAttribute('alt') || x.textContent).join(' ').trim();
      if (!name) out.push(e.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').slice(0, 160));
    }
    return out;
  }, root);
}
module.exports.unnamedButtons = unnamedButtons;

// "Sign in through the Bambu website" (native.sync.loginWeb, Android only: the web build has none).
// Call before page.goto: wraps window.shelfNative when native-mobile.js sets it and adds a fake loginWeb.
// Control it in the page through window.__lw: { mode: 'ok' | 'error' | 'cancelled', error, hold, calls, release() }.
//   ok: signs in to the fake Bambu Cloud the same way finishLogin does (code sign-in, code 123456), so the app
//       really has an account; error: returns { error }; cancelled: { cancelled: true }.
//   hold: true keeps the call waiting until window.__lw.release() (to see the busy label).
async function installLoginWeb(context, opts = {}) {
  await context.addInitScript((o) => {
    const W = window.__lw = { mode: o.mode || 'ok', error: o.error || '', hold: !!o.hold, calls: [], release: null };
    let real;
    Object.defineProperty(window, 'shelfNative', {
      configurable: true,
      get: () => real,
      set: (v) => {
        real = v;
        if (!v || !v.sync) return;
        v.sync.loginWeb = async (a) => {
          W.calls.push(JSON.parse(JSON.stringify(a === undefined ? null : a)));
          if (W.hold) await new Promise((r) => { W.release = r; });
          if (W.mode === 'cancelled') return { cancelled: true };
          if (W.mode === 'error') return { error: W.error };
          const r = await v.sync.login({ email: 'tester@example.com', password: '', region: 'global', codeOnly: true });
          return r && r.need ? v.sync.verify({ step: r.need, code: '123456' }) : r;
        };
      },
    });
  }, opts);
}
module.exports.installLoginWeb = installLoginWeb;
