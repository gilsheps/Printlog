// Slice data in the print details: a failed print from the cloud shows its slice data (from the Bambu record:
// the mock has no sliced files), folded per run, and the dialog still fits the screen when it is opened.
'use strict';
const { test, expect, goView, runSweep, shot } = require('./support/fixtures');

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
