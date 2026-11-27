// Check 4: the 3D model view. The mock serves a small 3MF for the "Phone stand" prints.
'use strict';
const { test, expect, rect, viewport, inside, overlap, runSweep, shot, unnamedButtons } = require('./support/fixtures');

async function openModel(page) {
  await page.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(page.locator('.stage')).toBeVisible();
  const dims = page.locator('#dims');
  await expect(dims).toBeVisible({ timeout: 15000 }); // downloaded from the mock and parsed
  await expect(dims).toContainText('30.0');
  return dims;
}

test('3D view: the size line does not cover the close / prev / next buttons and is on screen', async ({ app }, testInfo) => {
  const dims = await openModel(app);
  await shot(app, testInfo, 'model-3d');
  const d = await rect(dims);
  const v = await viewport(app);
  expect(inside(d, v), `#dims outside the viewport ${JSON.stringify(d)}`).toBe(true);
  const stage = await rect(app.locator('.stage'));
  expect(d.left >= stage.left - 1 && d.right <= stage.right + 1, '#dims inside the 3D stage').toBe(true);
  const btns = app.locator('.stage .nav .btn');
  expect(await btns.count()).toBeGreaterThanOrEqual(3);
  for (const b of await btns.all()) {
    const r = await rect(b);
    expect(overlap(d, r), `#dims ${JSON.stringify(d)} overlaps a nav button ${JSON.stringify(r)}`).toBe(false);
    expect(inside(r, v), 'nav button on screen').toBe(true);
  }
  // the size text is not cut
  expect(await dims.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
});

test('3D view: the print details panel fits the screen', async ({ app }, testInfo) => {
  await openModel(app);
  expect(await runSweep(app, { root: '#modal', ignore: ['canvas'] }), 'layout problems in the model view').toEqual([]);
  await app.locator('.info').evaluate((e) => { e.scrollTop = e.scrollHeight; }).catch(() => {});
  await shot(app, testInfo, 'model-details');
  expect(await runSweep(app, { root: '#modal' }), 'layout problems in the model view (scrolled)').toEqual([]);
});

test('a11y: buttons in the 3D view have accessible names', async ({ app }) => {
  await openModel(app);
  expect(await unnamedButtons(app, '#modal')).toEqual([]);
});
