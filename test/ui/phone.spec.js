// Checks 5 and 7 (phone only): toasts, pull-to-refresh, and what the phone shows at start.
'use strict';
const { test, expect, rect, viewport, inside, shot } = require('./support/fixtures');

test.skip(({ device }) => device !== 'phone', 'phone only');

test('toasts are inside the screen and centred', async ({ app }, testInfo) => {
  await app.evaluate(() => {
    for (const msg of ['Saved', 'A much longer message that has to wrap over more than one line on a narrow phone screen, without leaving it']) {
      const t = document.createElement('div'); t.className = 'toast'; t.dataset.test = '1'; t.textContent = msg;
      document.querySelector('#toasts').appendChild(t);
    }
  });
  const toasts = app.locator('#toasts .toast[data-test]');
  await expect(toasts).toHaveCount(2);
  await shot(app, testInfo, 'toasts');
  const v = await viewport(app);
  const portrait = v.w <= 600; // wider screens keep the desktop's corner position by design
  for (const t of await toasts.all()) {
    const r = await rect(t);
    expect(inside(r, v), `toast outside the viewport ${JSON.stringify(r)}`).toBe(true);
    if (portrait) expect(Math.abs((r.left + r.right) / 2 - v.w / 2), `toast not centred ${JSON.stringify(r)}`).toBeLessThanOrEqual(2);
    expect(await t.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'toast text cut').toBe(true);
  }
});

test('pull-to-refresh: dragging down from the top shows the indicator and refreshes', async ({ app, lang }) => {
  await expect(app.locator('.ptr')).toBeAttached();
  const m = await rect(app.locator('#main'));
  const x = Math.round((m.left + m.right) / 2), y0 = Math.round(m.top + 30);
  const cdp = await app.context().newCDPSession(app);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', y0);
  for (let dy = 20; dy <= 200; dy += 20) await touch('touchMove', y0 + dy);
  await expect(app.locator('.ptr.on')).toBeVisible();
  await expect(app.locator('.ptr.ready')).toBeAttached();
  const ind = await rect(app.locator('.ptr'));
  const v = await viewport(app);
  expect(inside(ind, v), 'indicator on screen while pulling').toBe(true);
  await touch('touchEnd', y0 + 200);
  await expect(app.locator('.ptr.on')).toHaveCount(0);
  // the refresh ran: the mock has nothing new
  const msg = lang === 'he' ? 'אין הדפסות חדשות' : /no new prints/i;
  await expect(app.locator('#toasts .toast', { hasText: msg })).toBeVisible({ timeout: 10000 });
});

test('start: the cloud library shows no "no STL / 3MF files in this folder" message', async ({ page, context, lang }) => {
  // collect every toast from the very first paint
  await context.addInitScript(() => {
    window.__toasts = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent.trim()); })
      .observe(document, { childList: true, subtree: true });
  });
  const { BASE, TOKEN, PRINTERS } = require('./support/env');
  await context.addInitScript(({ cfg, token }) => { localStorage.setItem('printlog-cfg', JSON.stringify(cfg)); localStorage.setItem('printlog-dev-token', token); },
    { cfg: { library: true, mode: 'cloud', cloud: { email: 'tester@example.com', region: 'global', user: 'u_1000001' }, printers: PRINTERS, options: { lang } }, token: TOKEN });
  await page.goto(BASE + '/');
  await expect(page.locator('.nav-item[data-val="history"] .count')).toHaveText('46', { timeout: 15000 });
  const toasts = await page.evaluate(() => window.__toasts);
  expect(toasts.filter((t) => /STL|3MF/.test(t)), 'folder messages on a phone that has no folder').toEqual([]);
});
