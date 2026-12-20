// Back-to-top button: hidden near the top, shows once the list is scrolled down, sits at the bottom of the list on
// its inline-start side (clear of the scrubber, the date chip and the screen edge), and scrolls back to the top.
'use strict';
const { test, expect, goView, rect, shot } = require('./support/fixtures');

const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('back to top: appears after scrolling, clear of the scrubber and chip, returns to the top', async ({ app, lang }, info) => {
  await goView(app, 'history');
  const btn = app.locator('#totop');
  await expect(btn).toBeAttached();
  await expect(btn).toBeHidden(); // at the top
  // a small scroll is not enough
  await app.evaluate(() => { document.querySelector('#main').scrollTop = 30; });
  await expect(btn).toBeHidden();
  await app.evaluate(() => { const m = document.querySelector('#main'); m.scrollTop = m.scrollHeight; });
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute('aria-label', lang === 'en' ? 'Back to top' : 'חזרה לראש הרשימה');
  // inside the list area, on its inline-start side, a comfortable tap target
  const b = await rect(btn), main = await rect(app.locator('#main'));
  expect(b.width).toBeGreaterThanOrEqual(40);
  expect(b.left).toBeGreaterThanOrEqual(main.left); expect(b.right).toBeLessThanOrEqual(main.right);
  expect(b.bottom).toBeLessThanOrEqual(main.bottom); expect(b.top).toBeGreaterThan(main.top + main.height / 2);
  const rtl = await app.evaluate(() => document.documentElement.dir === 'rtl');
  if (rtl) expect(main.right - b.right).toBeLessThan(main.width / 2); else expect(b.left - main.left).toBeLessThan(main.width / 2);
  for (const sel of ['.scrub', '.tlchip']) {
    const el = app.locator(sel);
    if (await el.count() && await el.isVisible()) expect(overlap(b, await rect(el)), `over ${sel}`).toBe(false);
  }
  if (info.project.name.startsWith('phone')) await shot(app, info, 'totop');
  // tap: back to the top, and the button hides again
  await btn.click();
  await expect.poll(() => app.evaluate(() => document.querySelector('#main').scrollTop), { timeout: 4000 }).toBe(0);
  await expect(btn).toBeHidden();
});
