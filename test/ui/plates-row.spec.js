// The plate buttons on a phone are one row that scrolls sideways. More plates out of sight must show:
// the side with hidden buttons fades out (class fl / fr), and the chosen plate is scrolled into view.
'use strict';
const { test, expect, rect } = require('./support/fixtures');
const { make3MF, boxMesh } = require('../unit/synth3mf.js');

// 8 plates, one small box on each (Bambu's plate grid: 3 per row, 307 mm apart)
const objs = Array.from({ length: 8 }, (_, i) => ({
  id: i + 1, plate: i + 1, at: [128 + (i % 3) * 307, 128 - Math.floor(i / 3) * 307, 0],
  parts: [{ mesh: boxMesh(20, 20, 10, -10, -10, 0), name: 'box' }],
}));
const FILE = Buffer.from(make3MF(objs));

async function open(page) {
  await page.route('**/files/phone_stand.3mf', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILE }));
  await page.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
  await expect(page.locator('#plates [data-plate="8"]')).toBeAttached({ timeout: 15000 });
}
const cls = (page) => page.locator('#plates').evaluate((e) => ({ fl: e.classList.contains('fl'), fr: e.classList.contains('fr'), over: e.scrollWidth > e.clientWidth + 1 }));

test('plates row: hidden plates fade the edge, and the chosen plate scrolls into view', async ({ app }) => {
  await open(app);
  const narrow = await app.evaluate(() => window.matchMedia('(max-width: 760px)').matches);
  test.skip(!narrow, 'the row only scrolls on a phone');
  const rtl = await app.evaluate(() => document.documentElement.dir === 'rtl');
  await expect.poll(async () => (await cls(app)).over).toBe(true);
  // at the start: plate 1 in view, the rest hidden at the row's end side (left in Hebrew, right in English)
  await expect.poll(() => cls(app)).toEqual({ fl: rtl, fr: !rtl, over: true });
  // pick plate 8: it comes into view, and now plates are hidden at the start side too
  await app.locator('#plates [data-plate="8"]').evaluate((b) => b.click());
  await expect(app.locator('#plates [data-plate="8"].on')).toBeVisible();
  await expect.poll(async () => {
    const row = await rect(app.locator('#plates')), b = await rect(app.locator('#plates [data-plate="8"]'));
    return b.left >= row.left - 1 && b.right <= row.right + 1;
  }).toBe(true);
  await expect.poll(async () => (rtl ? (await cls(app)).fr : (await cls(app)).fl)).toBe(true);
  // scrolled to the far end: nothing hidden there any more
  await app.locator('#plates').evaluate((e) => { e.scrollLeft = e.scrollWidth * (document.documentElement.dir === 'rtl' ? -1 : 1); });
  await expect.poll(async () => (rtl ? (await cls(app)).fl : (await cls(app)).fr)).toBe(false);
});
