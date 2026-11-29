// Slice data in the print details: a failed print from the cloud shows its slice data (from the Bambu record:
// the mock has no sliced files), folded per run, and the dialog still fits the screen when it is opened.
'use strict';
const { test, expect, goView, runSweep, shot, rect, viewport, inside } = require('./support/fixtures');

test('failed print details: slice data per run from the Bambu record', async ({ app, lang }, testInfo) => {
  await goView(app, 'fail');
  await app.locator('#grid .card', { hasText: 'Gridfinity' }).first().click();
  const box = app.locator('.item-box');
  await expect(box).toBeVisible();
  const d = box.locator('details.slice-d').first();
  await expect(d).toBeAttached();
  const summary = d.locator('summary').first();
  await expect(summary).toContainText(lang === 'en' ? 'from the Bambu print record' : 'מרשומת ההדפסה ב-Bambu');
  await summary.scrollIntoViewIfNeeded();
  await summary.click();
  await expect(d.locator('dl.kv').first()).toBeVisible();
  // estimated time and weight come from the cloud task (costTime, weight); filament per colour with a swatch
  await expect(d.locator('dl.kv').first()).toContainText(lang === 'en' ? /estimated/i : 'משוער');
  await expect(d.locator('.swatch').first()).toBeAttached();
  // no layer height / infill without the sliced file: said so, not guessed from a profile
  await expect(d.locator('.hint').first()).toContainText(lang === 'en' ? 'without the sliced file' : 'בלי הקובץ הפרוס');
  await shot(app, testInfo, 'item-slice');
  expect(await runSweep(app, { root: '.dialog' }), 'layout problems in the print details').toEqual([]);
});

// the slice data makes the print details long: the close X must stay reachable after scrolling to the bottom
// (the settings dialog does this with a sticky .dhead; on a phone there is no Esc key)
test('failed print details: close X stays visible after opening the slice data and scrolling down', async ({ app }, testInfo) => {
  await goView(app, 'fail');
  await app.locator('#grid .card', { hasText: 'Gridfinity' }).first().click();
  const box = app.locator('.item-box');
  await expect(box).toBeVisible();
  for (const s of await box.locator('details.slice-d > summary').all()) { await s.scrollIntoViewIfNeeded(); await s.click(); }
  const scroller = await box.evaluateHandle((b) => { for (let e = b; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e; return document.scrollingElement; });
  await scroller.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await shot(app, testInfo, 'item-slice-bottom');
  const x = box.locator('[data-close]').first();
  const r = await rect(x);
  const v = await viewport(app);
  const covered = await x.evaluate((e) => { const q = e.getBoundingClientRect(); const h = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !(h && (h === e || e.contains(h))); });
  expect(inside(r, v) && !covered, `close X of the print details not reachable after scrolling: ${JSON.stringify(r)} in ${v.w}x${v.h}${covered ? ', covered' : ''}`).toBe(true);
});
