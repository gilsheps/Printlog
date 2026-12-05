// Checks 2 and 8: the header on the phone, tap targets, and accessible names of buttons.
'use strict';
const { test, expect, rect, viewport, inside, unnamedButtons, shot, isMobile } = require('./support/fixtures');

// the phone build hides the printer pill (printer screens are in the drawer) and shows the notifications bell
const pillOrBell = async (page) => ((await isMobile(page)) ? '#notif' : '#ppill');

test('header: search, printer pill (phone: the bell) and settings are visible; refresh and theme are hidden', async ({ app }, testInfo) => {
  await shot(app, testInfo, 'header');
  const v = await viewport(app);
  const pb = await pillOrBell(app);
  if (pb === '#notif') await expect(app.locator('#ppill'), 'printer pill hidden on the phone').toBeHidden();
  for (const sel of ['header.top .search', '#q', pb, '#settings']) {
    const loc = app.locator(sel);
    await expect(loc, `${sel} visible`).toBeVisible();
    const r = await rect(loc);
    expect(r.width, `${sel} is not squeezed to nothing`).toBeGreaterThan(sel === '#q' ? 60 : 20);
    expect(inside(r, v), `${sel} inside the viewport ${JSON.stringify(r)}`).toBe(true);
  }
  // the phone build: refresh is a pull-down, the theme lives in the settings
  await expect(app.locator('#rescan')).toBeHidden();
  await expect(app.locator('#theme')).toBeHidden();
  // nothing in the header overlaps: search / pill / settings side by side
  const [s, p, g] = await Promise.all(['header.top .search', pb, '#settings'].map((x) => rect(app.locator(x))));
  const apart = (a, b) => a.right <= b.left + 1 || b.right <= a.left + 1;
  expect(apart(s, p) && apart(p, g) && apart(s, g), 'header items overlap').toBe(true);
});

test('header: tap targets are at least 32x32 on touch screens', async ({ app, device }) => {
  test.skip(device === 'desktop', 'touch screens only');
  const small = [];
  for (const sel of ['header.top .logo', await pillOrBell(app), '#settings', '#q']) {
    const r = await rect(app.locator(sel));
    if (r.width < 32 || r.height < 32) small.push(`${sel} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  expect(small, 'header tap targets smaller than 32x32').toEqual([]);
});

test('a11y: every visible button on the main screen has an accessible name', async ({ app }) => {
  expect(await unnamedButtons(app), 'buttons without text, aria-label or title').toEqual([]);
});

test('a11y: every visible button in the drawer / sidebar has an accessible name', async ({ app, device }) => {
  if (app.viewportSize().width <= 760) await app.locator('header.top .logo').click();
  await expect(app.locator('aside.side')).toBeVisible();
  expect(await unnamedButtons(app, 'aside.side')).toEqual([]);
});
