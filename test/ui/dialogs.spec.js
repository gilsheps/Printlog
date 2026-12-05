// Checks 3 and 6: the settings dialog and the printer screen fit the screen and keep their controls usable.
'use strict';
const { test, expect, rect, viewport, inside, runSweep, shot, unnamedButtons, openPrinterScreen } = require('./support/fixtures');

async function openSettings(page) {
  await page.locator('#settings').click();
  const box = page.locator('.box.settings');
  await expect(box).toBeVisible();
  await expect(box.locator('.pr-head').first()).toBeVisible();
  await expect(box.locator('#olang')).toBeVisible();
  return box;
}

// the element really is on top at its centre (not covered by the dialog's own scrolled content)
const onTop = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === e || e.contains(h)); });

test.describe('settings dialog', () => {
  test('fits the screen, top and bottom', async ({ app }, testInfo) => {
    const box = await openSettings(app);
    await shot(app, testInfo, 'settings-top');
    expect(await runSweep(app, { root: '.dialog' }), 'layout problems in settings (top)').toEqual([]);
    await box.evaluate((b) => { b.scrollTop = b.scrollHeight; });
    await expect.poll(() => box.evaluate((b) => b.scrollTop + b.clientHeight >= b.scrollHeight - 1)).toBe(true);
    await shot(app, testInfo, 'settings-bottom');
    expect(await runSweep(app, { root: '.dialog' }), 'layout problems in settings (bottom)').toEqual([]);
    const v = await viewport(app);
    expect(inside(await rect(box), v), 'settings box inside the viewport').toBe(true);
  });

  test('close X stays visible after scrolling to the bottom', async ({ app }) => {
    const box = await openSettings(app);
    await box.evaluate((b) => { b.scrollTop = b.scrollHeight; });
    await expect.poll(() => box.evaluate((b) => b.scrollTop + b.clientHeight >= b.scrollHeight - 1)).toBe(true);
    const x = box.locator('.dhead [data-close]');
    await expect(x).toBeVisible();
    const r = await rect(x);
    const v = await viewport(app);
    expect(inside(r, v), `close X inside the viewport ${JSON.stringify(r)}`).toBe(true);
    expect(r.width >= 24 && r.height >= 24, `close X big enough to tap (${r.width}x${r.height})`).toBe(true);
    expect(await onTop(x), 'close X is not covered').toBe(true);
    await x.click();
    await expect(app.locator('.box.settings')).toHaveCount(0);
  });

  test('printer rows keep the "Remove" and "Printer screen" buttons whole', async ({ app }) => {
    const box = await openSettings(app);
    const v = await viewport(app);
    const rows = box.locator('.pr-head');
    expect(await rows.count()).toBe(2);
    for (let i = 0; i < 2; i++) {
      const row = rows.nth(i);
      await row.scrollIntoViewIfNeeded();
      const rr = await rect(row);
      for (const sel of ['[data-rmp]', '[data-openps]']) {
        const b = row.locator(sel);
        await expect(b, `${sel} in row ${i + 1}`).toBeVisible();
        const br = await rect(b);
        const whole = br.left >= rr.left - 1 && br.right <= rr.right + 1 && br.left >= -1 && br.right <= v.w + 1;
        expect(whole, `${sel} in row ${i + 1} is cut: button ${JSON.stringify(br)} row ${JSON.stringify(rr)}`).toBe(true);
        const cut = await b.evaluate((e) => e.scrollWidth > e.clientWidth + 1);
        expect(cut, `${sel} text is cut inside the button`).toBe(false);
      }
    }
  });

  test('auto-models checkbox keeps its label text and size hint together', async ({ app }) => {
    const box = await openSettings(app);
    const label = box.locator('label.chk:has(#oautomodels)');
    await label.scrollIntoViewIfNeeded();
    await expect(label).toBeVisible();
    await expect(label.locator('[data-amtext]')).not.toBeEmpty();
    const [lr, cb, tr, sr, br] = await Promise.all([label, label.locator('#oautomodels'), label.locator('[data-amtext]'), label.locator('[data-msize]'), box].map(rect));
    expect(cb.width >= 12 && cb.height >= 12, `checkbox squeezed to ${cb.width}x${cb.height}`).toBe(true);
    // the text starts right next to the checkbox and on its row
    const cy = (cb.top + cb.bottom) / 2;
    expect(cy >= tr.top - 2 && cy <= tr.bottom + 2, `checkbox (y ${cy}) is not beside its text (${tr.top}..${tr.bottom})`).toBe(true);
    const gap = Math.min(Math.abs(tr.left - cb.right), Math.abs(cb.left - tr.right));
    expect(gap, 'gap between checkbox and text').toBeLessThan(20);
    // the size hint ("(1 KB saved)") stays inside the label and the dialog
    if (sr.width > 0) {
      const inLabel = sr.left >= lr.left - 1 && sr.right <= lr.right + 1 && sr.left >= br.left - 1 && sr.right <= br.right + 1;
      expect(inLabel, `size hint sticks out: hint ${JSON.stringify(sr)} label ${JSON.stringify(lr)}`).toBe(true);
    }
  });

  test('a11y: buttons in settings have accessible names', async ({ app }) => {
    await openSettings(app);
    expect(await unnamedButtons(app, '.box.settings')).toEqual([]);
  });
});

test.describe('printer screen', () => {
  async function check(page, testInfo, name) {
    const box = page.locator('.box.printer-screen');
    await expect(box).toBeVisible();
    await expect(box.locator('.pr-body .spin')).toHaveCount(0);
    await expect(box.locator('[data-pname]')).not.toBeEmpty();
    await expect(box.locator('.pr-tabs [data-ptab]')).toHaveCount(2);
    await shot(page, testInfo, name);
    const v = await viewport(page);
    expect(inside(await rect(box), v), 'printer screen inside the viewport').toBe(true);
    const tabs = await rect(box.locator('.pr-tabs'));
    const br = await rect(box);
    expect(tabs.left >= br.left - 1 && tabs.right <= br.right + 1, `tabs wider than the dialog: tabs ${JSON.stringify(tabs)} box ${JSON.stringify(br)}`).toBe(true);
    for (const t of await box.locator('.pr-tabs [data-ptab]').all()) await expect(t).toBeVisible();
    expect(await runSweep(page, { root: '.dialog', scrollX: ['.pr-tabs'] }), 'layout problems in the printer screen').toEqual([]);
    // the other printer's tab works and still fits
    await box.locator('.pr-tabs [data-ptab]:not(.on)').click();
    await expect(box.locator('.pr-tabs [data-ptab].on')).toHaveCount(1);
    expect(await runSweep(page, { root: '.dialog', scrollX: ['.pr-tabs'] }), 'layout problems in the printer screen (second printer)').toEqual([]);
  }

  test('from the printer pill (phone: the drawer): fits the screen, tabs inside', async ({ app }, testInfo) => {
    await openPrinterScreen(app);
    await check(app, testInfo, 'printer-screen');
  });

  test('a11y: buttons in the printer screen have accessible names', async ({ app }) => {
    await openPrinterScreen(app);
    await expect(app.locator('.box.printer-screen .pr-tabs [data-ptab]')).toHaveCount(2);
    expect(await unnamedButtons(app, '.box.printer-screen')).toEqual([]);
  });

  test('from settings ("Printer screen"): fits the screen', async ({ app }, testInfo) => {
    const box = app.locator('.box.settings');
    await app.locator('#settings').click();
    await expect(box).toBeVisible();
    await box.locator('[data-openps]').first().click();
    await check(app, testInfo, 'printer-screen-from-settings');
  });
});
