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

// every test here draws 3D in the headless browser's software renderer: give them room
test.describe.configure({ timeout: 90000 });

// the export tests record a short, small clip through the same code (window.__asmVideoTest): the full 9 s
// 1280x720 one takes minutes in the headless browser's software renderer
const shortVideo = (page) => page.evaluate(() => { window.__asmVideoTest = { width: 320, height: 180, hold: 300, dur: 1500, end: 500 }; });

async function openAssembly(page) {
  await page.route('**/files/phone_stand.3mf', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILE }));
  await page.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(page.locator('#plates #asm-on')).toBeVisible({ timeout: 30000 }); // headless 3D is software-drawn: slow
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
  // play and the timeline (reduced motion in the tests: Play still animates, it was asked for)
  await app.locator('#asm-t').fill('300');
  await app.locator('#asm-play').click();
  await expect(app.locator('#asm-t')).not.toHaveValue('300'); // moving, not a jump
  await expect(app.locator('#asm-t')).toHaveValue('1000', { timeout: 20000 });
});

// Assemble only where the file shows how parts go together (slots); no guessing for glued or stacked parts
const openWith = async (page, file) => {
  await page.route('**/files/phone_stand.3mf', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: file }));
  await page.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(page.locator('#plates [data-plate="1"]')).toBeVisible({ timeout: 30000 });
};
test('assemble: no slots in the file (parts glued or stacked, like a figure and its patches) -> no Assemble button', async ({ app }) => {
  // three plates of plain parts, no slot cutters
  const body = { id: 1, plate: 1, at: [128, 128, 0], parts: [{ mesh: boxMesh(60, 40, 120, -30, -20, 0), name: 'body' }] };
  const patches = [2, 3].map((id, k) => ({ id, plate: 2, at: [400 + k * 40, 128, 0], parts: [{ mesh: boxMesh(20, 20, 2, -10, -10, 0), name: 'patch' }] }));
  const base = { id: 4, plate: 3, at: [128, -180, 0], parts: [{ mesh: boxMesh(120, 80, 30, -60, -40, 0), name: 'base' }] };
  await openWith(app, Buffer.from(make3MF([body, ...patches, base])));
  await expect(app.locator('#plates [data-plate="3"]')).toBeVisible();
  await expect(app.locator('#asm-on')).toHaveCount(0);
});
test('assemble: a plate of several separate objects is not put into a slot', async ({ app }) => {
  // plate 1 holds two plaques: it would move as one block, so it is left out; plate 2 (one plaque) goes in
  const two = [plaque(10, 1, 100), { ...plaque(12, 1, 160), id: 12 }];
  await openWith(app, Buffer.from(make3MF([...two, plaque(11, 2, 435), stand(1, -307 + 80), stand(2, -307 + 170)])));
  await app.locator('#plates #asm-on').click();
  await expect(app.locator('#plates.asm')).toBeVisible();
  await expect(app.locator('#asm-base')).toHaveValue('3');
  await expect(app.locator('[data-asm="1"]')).toHaveCount(0);
  await expect(app.locator('[data-asm="2"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(status(app)).toHaveText(/^\D*2\D+1\D*$/); // "plate 2 in slot 1" only
  await expect(app.locator('#asm-base option')).toHaveCount(1); // only the plate with slots is a base
});
test('assemble: more plates fit than there are slots -> all can be picked, one per slot', async ({ app }) => {
  // three plaques for a base with two slots (like a set of QR plaques and two stands)
  await openWith(app, Buffer.from(make3MF([plaque(10, 1, 128), plaque(11, 2, 435), plaque(12, 4, 742), stand(1, -307 + 80), stand(2, -307 + 170)])));
  await app.locator('#plates #asm-on').click();
  await expect(app.locator('#asm-base')).toHaveValue('3');
  for (const id of ['1', '2', '4']) await expect(app.locator(`[data-asm="${id}"]`)).toBeVisible(); // plate 4 is offered too
  await expect(app.locator('[data-asm="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('[data-asm="2"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('[data-asm="4"]')).toHaveAttribute('aria-pressed', 'false');
  await app.locator('[data-asm="4"]').click(); // both slots taken: plate 1 (picked first) makes room
  await expect(app.locator('[data-asm="4"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('[data-asm="1"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(status(app)).toHaveText(/2\D+\d\D+4\D+\d/); // plates 2 and 4 in the slots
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
  // on a phone the controls sit under the view (the next test); elsewhere they are inside it
  const narrow = await app.evaluate(() => window.matchMedia('(max-width: 760px)').matches);
  expect(row.left >= stage.left - 1 && row.right <= stage.right + 1, `controls ${JSON.stringify(row)} within the stage's width ${JSON.stringify(stage)}`).toBe(true);
  // each row is on screen (on phones a row scrolls sideways, so a button may be partly scrolled out)
  for (const el of await app.locator('#plates .prow').all()) expect(inside(await rect(el), v), 'controls row on screen').toBe(true);
  for (const sel of ['.stage .tools .btn', '.stage .nav .btn', '#close', '#dims']) {
    for (const b of await app.locator(sel).all()) {
      const r = await rect(b);
      expect(overlap(row, r), `controls ${JSON.stringify(row)} overlap ${sel} ${JSON.stringify(r)}`).toBe(false);
    }
  }
  // the model keeps most of the view
  if (narrow) expect(stage.bottom - stage.top, 'the model keeps most of the screen').toBeGreaterThanOrEqual(0.4 * v.h);
  else expect(row.bottom - row.top, 'controls height').toBeLessThanOrEqual(100); // two rows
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

test('assemble: Export makes a playable video of the assembly (MP4 or WebM)', async ({ app }, testInfo) => {
  test.setTimeout(180000);
  await openAssembly(app);
  const exp = app.locator('#asm-export');
  await expect(exp).toBeVisible();
  await expect(app.locator('#asm-t')).toHaveValue('1000', { timeout: 30000 }); // the opening animation is over
  await shortVideo(app);
  const dl = app.waitForEvent('download', { timeout: 90000 });
  await exp.click();
  await expect(exp).toBeDisabled({ timeout: 15000 }); // while it records, the controls wait
  const d = await dl;
  expect(d.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  const file = testInfo.outputPath(d.suggestedFilename());
  await d.saveAs(file);
  const head = require('fs').readFileSync(file).subarray(0, 12);
  // MP4 has "ftyp" at byte 4, WebM starts with the EBML magic 1A 45 DF A3
  expect(head.subarray(4, 8).toString('latin1') === 'ftyp' || head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), `a real video file (${head.toString('hex')})`).toBe(true);
  expect(require('fs').statSync(file).size, 'more than a header').toBeGreaterThan(2000); // a short 320x180 clip: small but whole
  await expect(exp).toBeEnabled({ timeout: 10000 });
  await expect(app.locator('#asm-t')).toHaveValue('1000'); // back to assembled
});

test('assemble on a phone: the controls sit under the 3D view, not over it', async ({ app }) => {
  await openAssembly(app);
  const narrow = await app.evaluate(() => window.matchMedia('(max-width: 760px)').matches);
  const stage = await rect(app.locator('.stage'));
  const row = await rect(app.locator('#plates'));
  if (narrow) {
    expect(row.top, 'controls below the view').toBeGreaterThanOrEqual(stage.bottom - 1);
    // a <select> sits in a 34px label: the label is the tap target
    for (const b of await app.locator('#plates .btn, #plates label, #plates input[type=range]').all()) {
      const r = await rect(b);
      expect(r.bottom - r.top, 'tap target height').toBeGreaterThanOrEqual(33.5);
    }
  } else {
    expect(row.bottom, 'controls inside the view').toBeLessThanOrEqual(stage.bottom + 1);
  }
});

test('assemble: closing the 3D view while it records stops the recording quietly', async ({ app }) => {
  test.setTimeout(180000);
  await openAssembly(app);
  await expect(app.locator('#asm-t')).toHaveValue('1000', { timeout: 30000 });
  // a video saved BEFORE the close is right (a starved page can finish the clock-driven recording before
  // the click lands); one saved after it is the bug. Both moments are stamped in the page, so the order is exact.
  await app.evaluate(() => {
    const c = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__savedAt ??= performance.now(); return c.call(this); };
    document.addEventListener('click', (e) => { if (e.target.closest('#close')) window.__closedAt ??= performance.now(); }, true);
  });
  await app.evaluate(() => { window.__asmVideoTest = { width: 320, height: 180 }; }); // small, full length: still recording at the close
  await app.locator('#asm-export').click();
  await expect(app.locator('#asm-export')).toBeDisabled({ timeout: 15000 });
  await app.locator('#close').click();
  await expect(app.locator('#modal')).toBeHidden();
  await app.waitForTimeout(12000); // longer than the whole recording (9 s)
  const { savedAt, closedAt } = await app.evaluate(() => ({ savedAt: window.__savedAt, closedAt: window.__closedAt }));
  expect(closedAt, 'the close was clicked').toBeTruthy();
  test.skip(savedAt != null && savedAt < closedAt, 'the recording finished before the close landed (machine overloaded)');
  expect(savedAt, 'no video saved after the view was closed').toBeUndefined();
  await expect(app.getByText(/לא הצלחנו לייצא את הסרטון|Couldn't export the video/)).toHaveCount(0);
});

// The file's own assembly (Bambu's Assembly view, kept after a cut, a split or a STEP import): a robot on
// 3 plates, 5 parts. No slots needed: every part goes where the file puts it.
const robotPart = (id, plate, at, asm, w, d, h) => ({ id, plate, at, asm, parts: [{ mesh: boxMesh(w, d, h, -w / 2, -d / 2, 0), name: 'p' + id }] });
const ROBOT = [
  robotPart(1, 1, [128, 128, 0], [0, 0, 0], 40, 30, 60), robotPart(2, 2, [435, 128, 0], [0, 0, 60], 30, 30, 30),
  robotPart(3, 3, [100, -180, 0], [-25, 0, 5], 10, 10, 50), robotPart(4, 3, [150, -180, 0], [25, 0, 5], 10, 10, 50),
  robotPart(5, 2, [480, 128, 0], [0, 0, 90], 6, 6, 10),
];
test('assemble: the file holds the assembly (a robot on 3 plates) -> all parts go into place', async ({ app }, testInfo) => {
  await openWith(app, Buffer.from(make3MF(ROBOT)));
  await app.locator('#plates #asm-on').click();
  await expect(app.locator('#plates.asm')).toBeVisible();
  await expect(status(app)).toHaveText(/5\D+3/); // 5 parts from 3 plates
  await expect(app.locator('#asm-base')).toHaveCount(0); // nothing to pick: the file says where each part goes
  await expect(app.locator('[data-asm]')).toHaveCount(0);
  await shot(app, testInfo, 'assemble-robot');
  await app.locator('#asm-t').fill('0');
  await app.locator('#asm-play').click();
  await expect(app.locator('#asm-t')).toHaveValue('1000', { timeout: 20000 }); // Play animates (4.2 s) even with reduced motion
  // back to the plates, and the button is there again
  await app.locator('#plates #asm-on').click();
  await expect(app.locator('#plates [data-plate="1"]')).toBeVisible();
});
test('assemble: Assembly-view data that is only where parts were laid out -> no Assemble button', async ({ app }) => {
  await openWith(app, Buffer.from(make3MF(ROBOT.map((o, k) => ({ ...o, asm: [k * 60, 0, 0] })))));
  await expect(app.locator('#plates [data-plate="3"]')).toBeVisible();
  await expect(app.locator('#asm-on')).toHaveCount(0);
});
