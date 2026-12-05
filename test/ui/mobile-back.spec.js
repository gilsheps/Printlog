// The phone build's header (the logo is the menu button; the printer pill is hidden, the printer screens are in
// the drawer, the notifications bell takes its place: see notifications.spec.js) and the Android Back button (window.printlogBack, called by MainActivity).
// Runs on the phone-360 projects only (he/en, light/dark), at 390x844.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect, rect, viewport, inside, overlap, shot, openPrinterScreen } = require('./support/fixtures');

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
