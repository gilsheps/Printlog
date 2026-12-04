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
  const btns = app.locator('.stage .nav .btn, #close');
  expect(await btns.count()).toBeGreaterThanOrEqual(3);
  for (const b of await btns.all()) {
    const r = await rect(b);
    expect(overlap(d, r), `#dims ${JSON.stringify(d)} overlaps a nav button ${JSON.stringify(r)}`).toBe(false);
    expect(inside(r, v), 'nav button on screen').toBe(true);
  }
  // the size text is not cut
  expect(await dims.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
});

test('3D view: close sits in the dialog\'s left corner; Hebrew has prev/next in the right corner, English right after close', async ({ app }) => {
  await openModel(app);
  const modal = await rect(app.locator('#modal .modal'));
  const stage = await rect(app.locator('.stage'));
  const close = await rect(app.locator('#close'));
  const prev = await rect(app.locator('.stage [data-step="-1"]'));
  const next = await rect(app.locator('.stage [data-step="1"]'));
  const rtl = (await app.evaluate(() => document.documentElement.dir)) === 'rtl';
  expect(close.left - modal.left, 'close in the dialog\'s left corner').toBeLessThan(30);
  expect(close.top - modal.top, 'close at the top').toBeLessThan(30);
  for (const b of [prev, next]) expect(overlap(close, b), 'close does not cover prev/next').toBe(false);
  if (rtl) {
    expect(stage.right - prev.right, 'prev in the right corner of the view').toBeLessThan(30);
    expect(prev.left, 'prev is right of next').toBeGreaterThan(next.left);
  } else {
    expect(close.left, 'close first').toBeLessThan(prev.left);
    expect(prev.left, 'then prev').toBeLessThan(next.left);
    expect(next.right, 'all on the left').toBeLessThan((stage.left + stage.right) / 2);
  }
  // the name and star are not under the close button
  for (const sel of ['#mname', '#mfav']) expect(overlap(close, await rect(app.locator(sel))), `close covers ${sel}`).toBe(false);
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

// Many plates with long names (a real 3MF had 8, two named "Aorus.com" / "Aorus Israel instagram"):
// the plate buttons stay inside the 3D stage and don't cover Wireframe / Center or the close / prev / next buttons.
test('3D view: many plate buttons with long names stay inside the view', async ({ app }, testInfo) => {
  await openModel(app);
  await app.locator('#plates').evaluate((pe) => {
    const names = ['Aorus.com', 'Aorus Israel instagram with a much longer name than fits', '', '', '', '', '', ''];
    pe.innerHTML = names.map((n, i) => `<button class="btn small" title="${n}">Plate ${i + 1}${n ? ` · ${n}` : ''}</button>`).join('') + '<button class="btn small on">All</button>';
    pe.classList.remove('hidden');
  });
  await shot(app, testInfo, 'model-plates');
  const stage = await rect(app.locator('.stage'));
  const row = await rect(app.locator('#plates'));
  expect(row.left >= stage.left - 1 && row.right <= stage.right + 1, `plate row ${JSON.stringify(row)} inside the stage ${JSON.stringify(stage)}`).toBe(true);
  for (const b of await app.locator('#plates .btn').all()) {
    const r = await rect(b);
    expect(r.right - r.left <= stage.right - stage.left, 'a plate button is never wider than the view').toBe(true);
  }
  for (const sel of ['.stage .tools .btn', '.stage .nav .btn', '#close']) {
    for (const b of await app.locator(sel).all()) {
      const r = await rect(b);
      expect(overlap(row, r), `plate row ${JSON.stringify(row)} overlaps ${sel} ${JSON.stringify(r)}`).toBe(false);
    }
  }
  // the buttons take at most two rows of the view, not the whole model
  expect(row.bottom - row.top, 'plate buttons height').toBeLessThanOrEqual(80);
});
