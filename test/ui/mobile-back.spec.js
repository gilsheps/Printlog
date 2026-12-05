// The phone build's header (the logo is the menu button, the printer pill is a printer icon with a status-dot
// badge) and the Android Back button (window.printlogBack, called by MainActivity).
// Runs on the phone-360 projects only (he/en, light/dark), at 390x844.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect, rect, viewport, inside, overlap, shot } = require('./support/fixtures');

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

test('phone header: printer pill is a printer icon with a status-dot badge, inside the header, not overlapping', async ({ app }, testInfo) => {
  const pill = app.locator('#ppill');
  const ico = pill.locator('.pico svg');
  const dot = pill.locator('.pdot');
  await expect(ico).toBeVisible();
  await expect(dot).toBeVisible();
  // one snapshot of all rects (the pill's innerHTML is re-drawn on every printer update, so separate reads
  // can hit a detached node)
  const { p, i, d, h } = await pill.evaluate((b) => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    return { p: R(b), i: R(b.querySelector('.pico svg')), d: R(b.querySelector('.pdot')), h: R(document.querySelector('header.top')) };
  });
  expect(p.width >= 34 && p.height >= 34, `pill tap target ${Math.round(p.width)}x${Math.round(p.height)}`).toBe(true);
  // the badge sits inside the pill, in its top corner, and does not hide the icon's centre
  expect(d.left >= p.left - 1 && d.right <= p.right + 1 && d.top >= p.top - 1 && d.bottom <= p.bottom + 1, `dot ${JSON.stringify(d)} outside the pill ${JSON.stringify(p)}`).toBe(true);
  expect(d.top < i.top + i.height / 2, 'dot in the top half (a badge)').toBe(true);
  const cx = i.left + i.width / 2, cy = i.top + i.height / 2;
  expect(cx >= d.left && cx <= d.right && cy >= d.top && cy <= d.bottom, 'dot covers the icon centre').toBe(false);
  // the pill text is hidden (icon only), nothing spills
  expect(await pill.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'pill content overflows').toBe(true);
  // inside the header and the screen
  const v = await viewport(app);
  expect(p.top >= h.top - 1 && p.bottom <= h.bottom + 1, 'pill inside the header').toBe(true);
  expect(inside(p, v), 'pill inside the screen').toBe(true);
  for (const sel of ['header.top .logo', 'header.top .search', '#settings']) {
    const o = await rect(app.locator(sel));
    expect(overlap(p, o), `pill overlaps ${sel}`).toBe(false);
  }
  // the badge's centre is actually on top (not under the svg / something else)
  const hit = await pill.evaluate((b) => { const e = b.querySelector('.pdot'); const r = e.getBoundingClientRect(); const x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!x && (x === e || e.contains(x)); });
  expect(hit, 'status dot hidden under another element').toBe(true);
  await shot(app, testInfo, 'mobile-header');
  // contrast info for the report: the dot colour vs the pill background (not asserted)
  // (the pill is re-drawn on every printer update, so read the dot through the pill, not a stale handle)
  const info = await pill.evaluate((b) => { const e = b.querySelector('.pdot'); return { dot: getComputedStyle(e).backgroundColor, cls: e.className, pill: getComputedStyle(b).backgroundColor, ring: getComputedStyle(e).boxShadow, size: getComputedStyle(e).width }; });
  testInfo.annotations.push({ type: 'dot', description: JSON.stringify(info) });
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

test('Back: printer screen (from the pill) -> closes it', async ({ app }) => {
  await app.locator('#ppill').click();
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
