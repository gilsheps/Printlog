// The 3D view's "Assemble" mode: plates whose parts slot into another plate's object, animated into place.
// The mock's "Phone stand" 3MF is swapped (page.route) for a small 3-plate file: two plaques (plates 1, 2)
// and two stands with slot cutters (plate 3), built like test/unit/assemble.test.js.
'use strict';
const { test, expect, rect, viewport, inside, overlap, runSweep, shot, unnamedButtons } = require('./support/fixtures');
const { make3MF, boxMesh } = require('../unit/synth3mf.js');

const a = (16 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
// Bambu's plate grid for 3 plates on a 256 mm bed: plates 1, 2 side by side, plate 3 below plate 1
const stand = (id, y) => ({ id, plate: 3, at: [128, y, 0], parts: [
  { mesh: boxMesh(100, 20, 20, -50, -10, 0), subtype: 'normal_part', name: 'bar' },
  { mesh: boxMesh(1, 1, 1, -0.5, -0.5, -0.5), subtype: 'negative_part', name: 'Generic-Cube', transform: [120, 0, 0, 0, 4 * c, -4 * s, 0, 20 * s, 20 * c, 0, 0, 15] },
] });
const plaque = (id, plate, x) => ({ id, plate, at: [x, 128, 0], parts: [{ mesh: boxMesh(80, 60, 3, -40, -30, 0), name: 'backing' }] });
const FILE = Buffer.from(make3MF([plaque(10, 1, 128), plaque(11, 2, 435), stand(1, -307 + 80), stand(2, -307 + 170)]));

async function openAssembly(page) {
  await page.route('**/files/phone_stand.3mf', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILE }));
  await page.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(page.locator('#plates #asm-on')).toBeVisible({ timeout: 15000 });
  await page.locator('#plates #asm-on').click();
  await expect(page.locator('#plates.asm')).toBeVisible();
}
const status = (page) => page.locator('#dims [role=status]');

test('assemble: suggests the base with slots and the plates that fit, pairs them in order, swaps', async ({ app }, testInfo) => {
  await openAssembly(app);
  await expect(app.locator('#asm-base')).toHaveValue('3');
  await expect(app.locator('[data-asm="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('[data-asm="2"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(status(app)).toHaveText(/1\D+1\D+2\D+2/); // plate 1 in slot 1 · plate 2 in slot 2
  await shot(app, testInfo, 'assemble');
  await app.locator('#asm-swap').click();
  await expect(status(app)).toHaveText(/1\D+2\D+2\D+1/);
  // plate 2 out: only plate 1 is placed
  await app.locator('[data-asm="2"]').click();
  await expect(app.locator('[data-asm="2"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(status(app)).toHaveText(/^\D*1\D+2\D*$/); // only "plate 1 in slot 2" left
  // play and the timeline (reduced motion in the tests: play jumps)
  await app.locator('#asm-t').fill('300');
  await app.locator('#asm-play').click();
  await expect(app.locator('#asm-t')).toHaveValue('1000');
});

test('assemble: no slot on the base -> stacked, with height and rotate controls', async ({ app }) => {
  await openAssembly(app);
  await app.locator('#asm-base').selectOption('1');
  await expect(app.locator('[data-asm="2"]')).toHaveAttribute('aria-pressed', 'true'); // still chosen; plate 3 is not
  await expect(app.locator('#asm-rot')).toBeVisible();
  await expect(app.locator('#asm-z')).toBeVisible();
  await expect(app.locator('#asm-swap')).toHaveCount(0);
  await app.locator('#asm-rot').click();
  await expect(app.locator('#asm-rot')).toBeVisible();
});

test('assemble: saved per file, the model reopens assembled; leaving the mode shows the plates again', async ({ app }) => {
  await openAssembly(app);
  await app.locator('#asm-swap').click();
  await app.locator('#close').click();
  await app.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(app.locator('#plates.asm')).toBeVisible({ timeout: 15000 });
  await expect(status(app)).toHaveText(/1\D+2\D+2\D+1/);
  await app.locator('#plates #asm-on').click();
  await expect(app.locator('#plates [data-plate="1"]')).toBeVisible();
  await expect(app.locator('#plates #asm-on')).toHaveAttribute('aria-pressed', 'false');
});

test('assemble: controls stay inside the view and off the other buttons; no layout problems', async ({ app }, testInfo) => {
  await openAssembly(app);
  const v = await viewport(app);
  const stage = await rect(app.locator('.stage'));
  const row = await rect(app.locator('#plates'));
  expect(row.left >= stage.left - 1 && row.right <= stage.right + 1, `controls ${JSON.stringify(row)} inside the stage ${JSON.stringify(stage)}`).toBe(true);
  // each row is on screen (on phones a row scrolls sideways, so a button may be partly scrolled out)
  for (const el of await app.locator('#plates .prow').all()) expect(inside(await rect(el), v), 'controls row on screen').toBe(true);
  for (const sel of ['.stage .tools .btn', '.stage .nav .btn', '#close', '#dims']) {
    for (const b of await app.locator(sel).all()) {
      const r = await rect(b);
      expect(overlap(row, r), `controls ${JSON.stringify(row)} overlap ${sel} ${JSON.stringify(r)}`).toBe(false);
    }
  }
  // the model keeps most of the view
  expect(row.bottom - row.top, 'controls height').toBeLessThanOrEqual(100) // two rows;
  expect(await runSweep(app, { root: '#modal', ignore: ['canvas'], scrollX: ['#plates .prow'] }), 'layout problems in assembly mode').toEqual([]);
  await shot(app, testInfo, 'assemble-layout');
});

test('a11y: assembly controls have accessible names', async ({ app }) => {
  await openAssembly(app);
  expect(await unnamedButtons(app, '#modal')).toEqual([]);
  for (const sel of ['#asm-t', '#asm-base']) {
    const name = await app.locator(sel).evaluate((e) => e.getAttribute('aria-label') || '');
    expect(name.length, `${sel} has a name`).toBeGreaterThan(2);
  }
  await expect(app.locator('#asm-on')).toHaveAttribute('aria-pressed', 'true');
});
