// The phone build's header (the logo is the menu button; the printer pill is hidden, the printer screens are in
// the drawer, the notifications bell takes its place: see notifications.spec.js) and the Android Back button (window.printlogBack, called by MainActivity).
// Runs on the phone-360 projects only (he/en, light/dark), at 390x844.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect, rect, viewport, inside, overlap, shot, openPrinterScreen, goView, openDrawer, EN } = require('./support/fixtures');

test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(async ({}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('phone-360-'), 'phone portrait only (one size, he/en, light/dark)');
});

// extra copies of the header shots for review, outside the repo (PRINTLOG_UI_HEADER_SHOTS=<dir>)
async function extraShot(page, testInfo, name, opts = {}) {
  const dir = process.env.PRINTLOG_UI_HEADER_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const p = testInfo.project.name.replace(/^phone-360-/, '');
  await page.screenshot({ path: path.join(dir, `${p}-${name}.png`), animations: 'disabled', ...opts });
}

async function openModel(page) {
  await page.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(page.locator('.stage')).toBeVisible();
  await expect(page.locator('#dims')).toBeVisible({ timeout: 15000 });
}

const back = (page) => page.evaluate(() => window.printlogBack());

test('phone header: the logo has no hamburger, is a named button, and opens / closes the drawer', async ({ app, lang }, testInfo) => {
  const logo = app.locator('header.top .logo');
  await expect(app.locator('#app.mobile')).toHaveCount(1);
  const after = await logo.evaluate((e) => { const s = getComputedStyle(e, '::after'); return { display: s.display, content: s.content, width: s.width }; });
  expect(after.display === 'none' || after.content === 'none' || after.content === 'normal', `hamburger ::after still drawn ${JSON.stringify(after)}`).toBe(true);
  await expect(logo).toHaveAttribute('role', 'button');
  await expect(logo).toHaveAttribute('aria-label', lang === 'en' ? 'Menu' : 'תפריט');
  const r = await rect(logo);
  expect(r.width >= 34 && r.height >= 34, `logo tap target ${Math.round(r.width)}x${Math.round(r.height)}`).toBe(true);

  await extraShot(app, testInfo, 'header', { clip: { x: 0, y: 0, width: 390, height: 120 } });
  await logo.click();
  await expect(app.locator('#app.side-open aside.side')).toBeVisible();
  await shot(app, testInfo, 'mobile-drawer-open');
  await extraShot(app, testInfo, 'drawer-open');
  // tapping outside the drawer (the dimmed page) closes it
  await app.mouse.click(370, 600);
  await expect(app.locator('#app.side-open')).toHaveCount(0);
});

test('phone drawer: a tap on a card beside the open menu only closes the menu', async ({ app }) => {
  await expect(app.locator('#grid .card').first()).toBeVisible();
  // by month: rows hold two cards (by day a row is often one card, all under the drawer)
  await app.locator('#toolbar [data-groupby="month"]').click();
  await app.locator('header.top .logo').click();
  await expect(app.locator('#app.side-open aside.side')).toBeVisible();
  // a point of a card that is not under the drawer (the drawer covers the start side: the right in Hebrew, the left in English)
  const side = await rect(app.locator('aside.side'));
  let x = null, y = null;
  for (const card of await app.locator('#grid .card').all()) {
    const c = await rect(card);
    const px = side.left > 10 ? Math.min(c.right - 8, side.left - 8) : Math.max(c.left + 8, side.right + 8);
    if (px > c.left && px < c.right && c.top > side.top && c.top + c.height / 2 < 800) { x = px; y = c.top + c.height / 2; break; }
  }
  expect(x, 'a card beside the drawer').not.toBeNull();
  await app.mouse.click(x, y);
  await expect(app.locator('#app.side-open')).toHaveCount(0);
  await expect(app.locator('.modal-wrap, .dialog')).toHaveCount(0);
  // the next tap on the card opens it as usual
  await app.mouse.click(x, y);
  await expect(app.locator('.modal-wrap .modal, .dialog .box').first()).toBeVisible(); // a model (3D view) or a print (details)
});

test('phone header: tapping the logo again closes the drawer', async ({ app }) => {
  const logo = app.locator('header.top .logo');
  const r = await rect(logo);
  await logo.click();
  await expect(app.locator('#app.side-open aside.side')).toBeVisible();
  // the drawer opens over the logo (top, start side), so the user's second tap lands where the logo was
  const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  const onTop = await app.evaluate(({ x, y }) => { const h = document.elementFromPoint(x, y); return h ? (h.closest('.logo') ? 'logo' : h.closest('aside.side') ? 'drawer: ' + h.outerHTML.slice(0, 80) : h.tagName + '.' + h.className) : null; }, c);
  await app.mouse.click(c.x, c.y);
  await expect(app.locator('#app.side-open'), `drawer still open after tapping the logo spot (on top there: ${onTop})`).toHaveCount(0);
});

test('phone header: the printer pill is hidden, each printer has a screen entry in the drawer', async ({ app }, testInfo) => {
  await expect(app.locator('#ppill')).toBeHidden();
  await expect(app.locator('#notif')).toBeVisible();
  await app.locator('header.top .logo').click();
  const items = app.locator('aside.side [data-pscreen]');
  await expect(items).toHaveCount(2); // the mock's two printers
  for (const it of await items.all()) {
    await expect(it).toBeVisible();
    await expect(it.locator('svg')).toBeVisible();
    await expect(it.locator('.pdot')).toBeAttached();
    const r = await rect(it);
    expect(r.height >= 32, `drawer printer item height ${Math.round(r.height)}`).toBe(true);
  }
  await shot(app, testInfo, 'mobile-drawer-printers');
});

test('Back: drawer open -> closes it', async ({ app }) => {
  await app.locator('header.top .logo').click();
  await expect(app.locator('#app.side-open')).toHaveCount(1);
  expect(await back(app)).toBe(true);
  await expect(app.locator('#app.side-open')).toHaveCount(0);
});

test('Back: search text -> clears it', async ({ app }) => {
  const q = app.locator('#q');
  await q.fill('Phone');
  await q.press('Enter').catch(() => {});
  await expect.poll(() => app.locator('#grid .card').count()).toBeGreaterThan(0);
  expect(await back(app)).toBe(true);
  await expect(q).toHaveValue('');
  expect(await q.evaluate((e) => document.activeElement === e), 'search still focused').toBe(false);
  await expect(app.locator('.nav-item[data-val="history"] .count')).toHaveText('46');
  // focused but empty: the first Back only blurs
  await q.focus();
  expect(await back(app)).toBe(true);
  expect(await q.evaluate((e) => document.activeElement === e)).toBe(false);
  expect(await back(app)).toBe(false);
});

test('Back: 3D view open -> closes it', async ({ app }) => {
  await openModel(app);
  expect(await back(app)).toBe(true);
  await expect(app.locator('.stage')).toHaveCount(0);
  await expect(app.locator('#grid .card').first()).toBeVisible();
});

test('Back: settings dialog -> closes it (and only it)', async ({ app }) => {
  await app.locator('#settings').click();
  await expect(app.locator('.box.settings')).toBeVisible();
  expect(await back(app)).toBe(true);
  await expect(app.locator('.dialog')).toHaveCount(0);
  expect(await back(app)).toBe(false);
});

test('Back: printer screen (from the drawer) -> closes it', async ({ app }) => {
  await openPrinterScreen(app);
  await expect(app.locator('.dialog').first()).toBeVisible();
  expect(await back(app)).toBe(true);
  await expect(app.locator('.dialog')).toHaveCount(0);
});

test('Back: dialog over the 3D view -> closes the dialog first, then the 3D view', async ({ app }) => {
  await openModel(app);
  await app.locator('#settings').click({ force: true }).catch(() => {});
  if (!(await app.locator('.dialog').count())) test.skip(true, 'settings not reachable while the 3D view is open');
  expect(await back(app)).toBe(true);
  await expect(app.locator('.dialog')).toHaveCount(0);
  await expect(app.locator('.stage')).toBeVisible();
  expect(await back(app)).toBe(true);
  await expect(app.locator('.stage')).toHaveCount(0);
});

test('Back: nothing open -> returns false (the app exits)', async ({ app }) => {
  expect(await back(app)).toBe(false);
  expect(await back(app)).toBe(false);
  await expect(app.locator('#grid .card').first()).toBeVisible();
});

// the shell (header) is translated as one string (app/lang-en.json); a change to the template must keep it English
test('phone header in English: search placeholder and button titles are English', async ({ app, lang }) => {
  test.skip(lang !== 'en', 'English only');
  const got = await app.evaluate(() => ({ q: document.querySelector('#q').placeholder, settings: document.querySelector('#settings').title }));
  expect(got.q, 'search placeholder').toBe('Search by name, tag, note, designer…');
  expect(got.settings, '#settings title').toBe('Settings');
});

// these walk several screens (and the 3D view): more time under a full parallel run
test.describe.configure({ timeout: 60000 });

// ---- Back remembers screens: the drawer (views, tags, folders, sources) and "go to inbox" push the screen
// that was showing; with nothing open, Back returns to it, then the one before, and at the start the app leaves.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
async function routeMakerWorld(page) { // "My MakerWorld models" answered locally (as in makerworld.spec.js)
  await page.route('https://api.bambulab.com/**', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const u = new URL(req.url());
    if (u.pathname === '/v1/design-user-service/my/preference') return route.fulfill({ status: 200, headers: CORS, json: { uid: 4242 } });
    if (/^\/v1\/design-service\/published\/\d+\/design$/.test(u.pathname)) return route.fulfill({ status: 200, headers: CORS, json: { total: 1, hits: +u.searchParams.get('offset') ? [] : [{ id: 901, title: 'QR Codes Base', slug: 'qr', coverUrl: '', likeCount: 1, downloadCount: 1, printCount: 1, publishTime: '2026-10-01T10:00:00Z' }] } });
    return route.fulfill({ status: 404, headers: CORS, json: {} });
  });
}
const activeView = (page) => page.evaluate(() => { const a = document.querySelector('aside.side .nav-item.active[data-nav="view"]'); return a ? a.dataset.val : null; });

test('Back: start view -> mine -> fail, Back returns through mine to the start view, then false', async ({ app, page }, testInfo) => {
  await routeMakerWorld(page);
  const start = await activeView(app);
  expect(start, 'a start view is active').toBeTruthy();
  test.skip(start === 'mine' || start === 'fail', 'start view is one of the steps');
  await goView(app, 'mine');
  await goView(app, 'fail');
  expect(await activeView(app)).toBe('fail');
  expect(await back(app)).toBe(true);
  await expect.poll(() => activeView(app)).toBe('mine');
  await expect(app.locator('#grid .card.mw').first()).toBeVisible();
  await shot(app, testInfo, 'back-screens-mine');
  expect(await back(app)).toBe(true);
  await expect.poll(() => activeView(app)).toBe(start);
  await expect(app.locator('#grid .card, #grid .it, #grid .row').first()).toBeVisible();
  expect(await back(app), 'at the start screen Back leaves the app').toBe(false);
  // the view Back landed on is the one saved for the next start ("last")
  expect(await app.evaluate(() => document.querySelector('aside.side .nav-item.active[data-nav="view"]').dataset.val)).toBe(start);
});

test('Back: the same screen chosen twice is one step back', async ({ app }) => {
  const start = await activeView(app);
  test.skip(start === 'fail', 'start view is fail');
  await goView(app, 'fail');
  await goView(app, 'fail');
  expect(await back(app)).toBe(true);
  await expect.poll(() => activeView(app)).toBe(start);
  expect(await back(app)).toBe(false);
});

test('Back: what is open closes before the screen goes back (drawer, search, dialog)', async ({ app }) => {
  const start = await activeView(app);
  test.skip(start === 'all', 'start view is all');
  // "All files": has the "Phone stand" model for the 3D view step (its first listing can be slow under load)
  await openDrawer(app);
  await app.locator('.nav-item[data-val="all"]').click();
  await expect(app.locator('#app.side-open')).toHaveCount(0);
  await expect(app.locator('#grid .card', { hasText: 'Phone stand' }).first()).toBeVisible({ timeout: 20000 });
  // drawer open on top of a remembered screen: Back closes the drawer only
  await app.locator('header.top .logo').click();
  await expect(app.locator('#app.side-open')).toHaveCount(1);
  expect(await back(app)).toBe(true);
  await expect(app.locator('#app.side-open')).toHaveCount(0);
  expect(await activeView(app)).toBe('all');
  // search text: cleared first, the screen stays
  await app.locator('#q').fill('Phone');
  expect(await back(app)).toBe(true);
  await expect(app.locator('#q')).toHaveValue('');
  expect(await activeView(app)).toBe('all');
  // a dialog: closed first, the screen stays
  await app.locator('#settings').click();
  await expect(app.locator('.box.settings')).toBeVisible();
  expect(await back(app)).toBe(true);
  await expect(app.locator('.dialog')).toHaveCount(0);
  expect(await activeView(app)).toBe('all');
  // the 3D view: closed first, the screen stays
  await openModel(app);
  expect(await back(app)).toBe(true);
  await expect(app.locator('.stage')).toHaveCount(0);
  expect(await activeView(app)).toBe('all');
  // now nothing is open: the screen goes back
  expect(await back(app)).toBe(true);
  await expect.poll(() => activeView(app)).toBe(start);
  expect(await back(app)).toBe(false);
});

test('Back: a source or tag from the drawer, then Back returns to the screen before it', async ({ app }, testInfo) => {
  await openDrawer(app);
  const item = app.locator('aside.side .nav-item[data-nav="src"], aside.side .nav-item[data-nav="tag"], aside.side .nav-item[data-nav="folder"]').first();
  if (!(await item.count())) { test.skip(true, 'no source / tag / folder entries in the drawer with the mock data'); }
  const kind = await item.getAttribute('data-nav'), val = await item.getAttribute('data-val');
  const startV = await activeView(app);
  const before = await app.evaluate(() => ({ title: document.querySelector('#toolbar') && document.querySelector('#toolbar').textContent }));
  await item.click();
  await expect(app.locator(`aside.side .nav-item.active[data-nav="${kind}"][data-val="${val}"]`)).toBeAttached();
  await shot(app, testInfo, `back-from-${kind}`);
  expect(await back(app)).toBe(true);
  await expect(app.locator(`aside.side .nav-item.active[data-nav="${kind}"]`)).toHaveCount(0);
  await expect.poll(() => activeView(app)).toBe(startV);
  expect(await app.evaluate(() => document.querySelector('#toolbar').textContent)).toBe(before.title);
  expect(await back(app)).toBe(false);
});

test('Back: "go to inbox" from Settings, then Back returns to the screen before it', async ({ app, lang }) => {
  const start = await activeView(app);
  await app.locator('#settings').click();
  await expect(app.locator('.box.settings')).toBeVisible();
  const link = app.locator('.box.settings [data-goinbox]');
  if (!(await link.count())) { test.skip(true, 'no unmatched prints with the mock data, so Settings shows no inbox link'); }
  await link.click();
  await expect(app.locator('.dialog')).toHaveCount(0);
  await expect.poll(() => app.evaluate(() => document.querySelector('#toolbar').textContent)).toContain(lang === 'he' ? 'הדפסות לא משויכות' : EN['הדפסות לא משויכות']);
  expect(await back(app)).toBe(true);
  await expect.poll(() => activeView(app)).toBe(start);
  expect(await back(app)).toBe(false);
});

// ---- Assemble mode in the 3D view: Back turns it off first, the next Back closes the view.
// The "Phone stand" 3MF is swapped for the 3-plate assembly file used by assemble.spec.js.
test('Back: Assemble on -> turns it off (plates again), the next Back closes the 3D view', async ({ app }, testInfo) => {
  const { make3MF, boxMesh } = require('../unit/synth3mf.js');
  const a = (16 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const stand = (id, y) => ({ id, plate: 3, at: [128, y, 0], parts: [
    { mesh: boxMesh(100, 20, 20, -50, -10, 0), subtype: 'normal_part', name: 'bar' },
    { mesh: boxMesh(1, 1, 1, -0.5, -0.5, -0.5), subtype: 'negative_part', name: 'Generic-Cube', transform: [120, 0, 0, 0, 4 * c, -4 * s, 0, 20 * s, 20 * c, 0, 0, 15] },
  ] });
  const plaque = (id, plate, x) => ({ id, plate, at: [x, 128, 0], parts: [{ mesh: boxMesh(80, 60, 3, -40, -30, 0), name: 'backing' }] });
  const FILE = Buffer.from(make3MF([plaque(10, 1, 128), plaque(11, 2, 435), stand(1, -307 + 80), stand(2, -307 + 170)]));
  await app.route('**/files/phone_stand.3mf', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILE }));
  await app.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(app.locator('#plates #asm-on')).toBeVisible({ timeout: 15000 });
  await app.locator('#plates #asm-on').click();
  await expect(app.locator('#plates.asm')).toBeVisible();
  await expect(app.locator('#asm-on')).toHaveAttribute('aria-pressed', 'true');
  expect(await back(app)).toBe(true);
  await expect(app.locator('.stage')).toBeVisible();
  await expect(app.locator('#plates.asm')).toHaveCount(0);
  await expect(app.locator('#plates #asm-on')).toHaveAttribute('aria-pressed', 'false');
  await expect(app.locator('#plates [data-plate="1"]')).toBeVisible();
  await shot(app, testInfo, 'back-assemble-off');
  expect(await back(app)).toBe(true);
  await expect(app.locator('.stage')).toHaveCount(0);
  expect(await back(app)).toBe(false);
});

// ---- the welcome screen's sign-in code step: Back returns to e-mail + password (signed out)
test.describe('signed out', () => {
  test.beforeEach(async ({ context, lang }) => {
    await context.addInitScript((l) => { if (!sessionStorage.getItem('ui-seeded')) { sessionStorage.setItem('ui-seeded', '1'); localStorage.clear(); localStorage.setItem('printlog-cfg', JSON.stringify({ options: { lang: l } })); } }, lang);
  });
  test('Back: welcome code step -> back to e-mail + password, then false', async ({ page }, testInfo) => {
    const { BASE } = require('./support/env');
    await page.goto(BASE + '/');
    await page.locator('#wemail').fill('tester@example.com');
    await page.locator('[data-wcode]').click();
    await expect(page.locator('#wcode')).toBeVisible();
    await expect(page.locator('#welcome [data-wback]')).toBeVisible();
    // MainActivity calls window.printlogBack(); missing = Back leaves the app from the code step
    expect(await page.evaluate(() => typeof window.printlogBack), 'window.printlogBack is not set on the welcome screen (src/app.js sets it in renderShell only)').toBe('function');
    expect(await back(page)).toBe(true);
    await expect(page.locator('#wcode')).toHaveCount(0);
    await expect(page.locator('#wemail')).toBeVisible();
    await expect(page.locator('#wpass')).toBeVisible();
    await expect(page.locator('#wemail')).toHaveValue('tester@example.com');
    await shot(page, testInfo, 'back-welcome-login');
    expect(await back(page), 'the e-mail step: Back leaves the app').toBe(false);
  });
});
