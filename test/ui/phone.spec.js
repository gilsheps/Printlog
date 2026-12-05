// Checks 5 and 7 (phone only): messages (no toasts: the notifications list), pull-to-refresh, and what the
// phone shows at start.
'use strict';
const { test, expect, rect, viewport, inside, shot, expectMessage, noteTexts } = require('./support/fixtures');

test.skip(({ device }) => device !== 'phone', 'phone only');

test('no pop-up toasts on the phone: a message goes to the notifications list', async ({ app, lang }, testInfo) => {
  await app.evaluate(() => {
    window.__toastsSeen = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toastsSeen.push(n.textContent.trim()); })
      .observe(document.body, { childList: true, subtree: true });
  });
  await app.locator('#settings').click();
  await app.locator('.box.settings [data-save]').click();
  await expectMessage(app, lang === 'he' ? 'ההגדרות נשמרו' : 'Settings saved');
  await shot(app, testInfo, 'message-dot');
  expect(await app.evaluate(() => window.__toastsSeen), 'toasts shown on the phone').toEqual([]);
  await expect(app.locator('#toasts')).toBeEmpty();
});

test('pull-to-refresh: dragging down from the top shows the indicator and refreshes', async ({ app, lang }) => {
  await expect(app.locator('.ptr')).toBeAttached();
  // the start-up import may still run: a pull then joins it and gets its 46 new prints, so no "no new prints".
  // Let it finish first (syncNow returns the running sync, or runs one more that adds nothing).
  await app.evaluate(() => window.shelfNative.sync.syncNow());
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
  await expectMessage(app, lang === 'he' ? 'אין הדפסות חדשות' : /no new prints/i, { timeout: 20000 }); // rescan + sync + list, slow under a full parallel run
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
  // the phone puts messages in the notifications list instead of toasts: none there either
  expect((await noteTexts(page)).filter((t) => /STL|3MF/.test(t)), 'folder messages in the notifications list').toEqual([]);
});
