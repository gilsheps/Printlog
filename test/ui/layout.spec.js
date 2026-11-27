// Check 1: no horizontal page scroll, nothing pushed off-screen, no cut text, on every main view.
'use strict';
const { test, expect, goView, openDrawer, runSweep, shot } = require('./support/fixtures');

const VIEWS = [
  ['ok', 'successful prints'],
  ['history', 'all prints (history)'],
  ['stats', 'statistics and cost'],
];

for (const [view, label] of VIEWS) {
  test(`layout: ${label} fits the screen`, async ({ app }, testInfo) => {
    if (view !== 'ok') await goView(app, view);
    await shot(app, testInfo, `view-${view}`);
    expect(await runSweep(app), `layout problems on "${label}"`).toEqual([]);
    // scrolled to the end too: lazily drawn rows / charts must not widen the page
    await app.evaluate(() => { const m = document.querySelector('#main'); if (m) m.scrollTop = m.scrollHeight; window.scrollTo(0, document.body.scrollHeight); });
    expect(await runSweep(app), `layout problems on "${label}" (scrolled down)`).toEqual([]);
  });
}

test('layout: sidebar / drawer fits the screen', async ({ app }, testInfo) => {
  await openDrawer(app);
  await shot(app, testInfo, 'drawer');
  expect(await runSweep(app, { root: 'aside.side' }), 'layout problems in the sidebar').toEqual([]);
  expect(await runSweep(app), 'layout problems with the sidebar open').toEqual([]);
  const side = await app.locator('aside.side').boundingBox();
  const vw = app.viewportSize().width;
  expect(side.x).toBeGreaterThanOrEqual(-1);
  expect(side.x + side.width).toBeLessThanOrEqual(vw + 1);
});

test('theme and language are applied', async ({ app, lang, theme }) => {
  await expect(app.locator('html')).toHaveAttribute('data-theme', theme);
  const dir = await app.evaluate(() => getComputedStyle(document.querySelector('#app')).direction);
  expect(dir).toBe(lang === 'he' ? 'rtl' : 'ltr');
  // dark theme really is dark (and light is light): body background luminance
  const lum = await app.evaluate(() => {
    const m = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).map(Number);
    return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
  });
  if (theme === 'dark') expect(lum).toBeLessThan(0.3); else expect(lum).toBeGreaterThan(0.7);
});
