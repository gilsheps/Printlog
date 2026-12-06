// Files from the device (phone) and the "Open on MakerWorld" button.
//  - MakerWorld: the mock's tasks all have designId 0, so this spec rewrites the task list on its way to
//    the page (page.route) to give the "Benchy" and "Phone stand" prints a design id. No mock change.
//  - Device files: the browser build's native.deviceFiles.pick() opens a hidden <input type=file
//    id="devicefiles-input">; "Open with" / Share is simulated with shelfNative.deviceFiles._testOpen().
'use strict';
const { test: base, expect, goView, openDrawer, runSweep, shot, rect, viewport, inside, unnamedButtons, expectMessage, isMobile, noteShown } = require('./support/fixtures');

const DESIGN = { Benchy: 424242, 'Phone stand': 515151 };
const MW = (id) => `https://makerworld.com/en/models/${id}`;
const T = {
  he: { mw: 'פתח ב-MakerWorld', add: 'הוסף קבצים מהמכשיר', files: 'קבצים', local: 'במכשיר', added1: 'קובץ אחד נוסף', skipped1: 'קובץ אחד דולג', onlyOpen: 'אפשר לפתוח רק קבצי STL או 3MF' },
  en: { mw: 'Open on MakerWorld', add: 'Add files from the device', files: 'Files', local: 'On this device', added1: '1 file added', skipped1: '1 file skipped', onlyOpen: 'Only STL or 3MF files can be opened' },
};

// the page, with the cloud task list carrying design ids and makerworld.com answered locally
const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('**/v1/user-service/my/tasks**', async (route) => {
      const r = await route.fetch();
      const j = await r.json();
      for (const t of j.hits || []) if (DESIGN[t.designTitle]) t.designId = DESIGN[t.designTitle];
      await route.fulfill({ response: r, json: j });
    });
    await page.route('https://makerworld.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>mw</title>' }));
    await use(page);
  },
});

// a binary STL: a tetrahedron with 20 mm legs
function tetraSTL() {
  const v = [[0, 0, 0], [20, 0, 0], [0, 20, 0], [0, 0, 20]];
  const f = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  const b = Buffer.alloc(84 + f.length * 50);
  b.write('printlog ui test tetrahedron', 0);
  b.writeUInt32LE(f.length, 80);
  f.forEach((tri, i) => {
    const o = 84 + i * 50 + 12; // normal left 0: readers compute it
    tri.forEach((vi, k) => v[vi].forEach((c, a) => b.writeFloatLE(c, o + k * 12 + a * 4)));
  });
  return b;
}


async function expectNoLayoutProblems(page, root, what) {
  expect(await runSweep(page, root ? { root } : {}), `layout problems: ${what}`).toEqual([]);
}

/* ---------------- MakerWorld */

test.describe('Open on MakerWorld', () => {
  test('print dialog: shown for a print with a design id, opens the design page', async ({ app, lang }, testInfo) => {
    await app.locator('#grid .card', { hasText: 'Benchy' }).first().click();
    const box = app.locator('.dialog .item-box');
    await expect(box).toBeVisible();
    const b = box.locator('[data-mwurl]');
    await expect(b).toBeVisible();
    await expect(b).toHaveAttribute('data-mwurl', MW(DESIGN.Benchy));
    await expect(b).toContainText(T[lang].mw);
    await b.scrollIntoViewIfNeeded();
    await shot(app, testInfo, 'mw-item-dialog');
    expect(inside(await rect(b), await viewport(app)), 'MakerWorld button on screen').toBe(true);
    expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'MakerWorld button text cut').toBe(true);
    await expectNoLayoutProblems(app, '.dialog', 'print dialog with the MakerWorld button');
    expect(await unnamedButtons(app, '.dialog')).toEqual([]);
    const nav = app.waitForURL(MW(DESIGN.Benchy));
    await b.click();
    await nav;
  });

  test('print dialog: no button for a print without a design id', async ({ app }) => {
    await app.locator('#grid .card', { hasText: 'Cable clip' }).first().click();
    const box = app.locator('.dialog .item-box');
    await expect(box).toBeVisible();
    await expect(box.locator('[data-mwurl]')).toHaveCount(0);
  });

  test('model window, prints tab: shown and opens the design page', async ({ app, lang }, testInfo) => {
    await app.locator('#grid .card', { hasText: 'Phone stand' }).first().click();
    await expect(app.locator('.stage')).toBeVisible();
    await expect(app.locator('#dims')).toBeVisible({ timeout: 15000 });
    await app.locator('#info [data-tab="prints"]').click();
    await expect(app.locator('#info [data-tab="prints"].active')).toBeAttached();
    const b = app.locator('#info [data-mwurl]');
    await expect(b).toBeVisible();
    await expect(b).toHaveAttribute('data-mwurl', MW(DESIGN['Phone stand']));
    await expect(b).toContainText(T[lang].mw);
    await b.scrollIntoViewIfNeeded();
    await shot(app, testInfo, 'mw-model-prints');
    // beside "Log a print", both whole and on screen
    const v = await viewport(app);
    for (const sel of ['#newprint', '[data-mwurl]']) {
      const r = await rect(app.locator('#info ' + sel));
      expect(inside(r, v), `${sel} on screen ${JSON.stringify(r)}`).toBe(true);
      expect(await app.locator('#info ' + sel).evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${sel} text cut`).toBe(true);
    }
    await expectNoLayoutProblems(app, '#modal', 'model prints tab with the MakerWorld button');
    const nav = app.waitForURL(MW(DESIGN['Phone stand']));
    await b.click();
    await nav;
  });
});

/* ---------------- files from the device (phone only) */

test.describe('files from the device', () => {
  test.skip(({ device }) => device !== 'phone', 'phone only');

  test('the Files section is there with "Add files from the device"', async ({ app, lang }, testInfo) => {
    await openDrawer(app);
    const side = app.locator('aside.side');
    await expect(side.locator('h4', { hasText: new RegExp(`^${T[lang].files}$`) })).toBeVisible();
    const add = side.locator('[data-devfiles]');
    await expect(add).toBeVisible();
    await expect(add).toContainText(T[lang].add);
    await add.scrollIntoViewIfNeeded();
    await shot(app, testInfo, 'devfiles-drawer');
    const r = await rect(add);
    expect(inside(r, await viewport(app)), `add button on screen ${JSON.stringify(r)}`).toBe(true);
    expect(r.height, 'add button tap height').toBeGreaterThanOrEqual(32);
    await expectNoLayoutProblems(app, 'aside.side', 'drawer with the device files button');
  });

  test('the empty files view offers the same button', async ({ app, lang }, testInfo) => {
    await openDrawer(app);
    await app.locator('.nav-item[data-val="all"]').click();
    await expect(app.locator('#app.side-open')).toHaveCount(0);
    const b = app.locator('#grid .empty [data-devfiles]');
    await expect(b).toBeVisible();
    await expect(b).toContainText(T[lang].add);
    await shot(app, testInfo, 'devfiles-empty');
    expect(inside(await rect(b), await viewport(app)), 'empty-view add button on screen').toBe(true);
    await expectNoLayoutProblems(app, null, 'empty files view');
    // the button opens the picker too
    const [chooser] = await Promise.all([app.waitForEvent('filechooser'), b.click()]);
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([]);
  });

  test('picking files: the STL is added, the .txt skipped, the 3D view opens', async ({ app, lang }, testInfo) => {
    await openDrawer(app);
    const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('aside.side [data-devfiles]').click()]);
    expect(await app.locator('#devicefiles-input').getAttribute('type')).toBe('file');
    await expect(app.locator('#devicefiles-input')).toBeHidden();
    await chooser.setFiles([
      { name: 'ui_tetra.stl', mimeType: 'model/stl', buffer: tetraSTL() },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a model') },
    ]);
    await expectMessage(app, T[lang].skipped1);
    await expectMessage(app, T[lang].added1);
    // one file added: straight to its 3D view
    await expect(app.locator('.stage')).toBeVisible();
    const dims = app.locator('#dims');
    await expect(dims).toBeVisible({ timeout: 15000 });
    await expect(dims).toContainText('20.0');
    await shot(app, testInfo, 'devfiles-picked-3d');
    // toasts (non-phone) expire: measure all of them in one go
    const v = await viewport(app);
    const trs = await app.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: e.textContent }; }));
    for (const r of trs) expect(inside(r, v), `toast outside the screen ${JSON.stringify(r)}`).toBe(true);
    await expectNoLayoutProblems(app, '#modal', 'model view of a picked file');
    // listed in the files view, under "On this device"
    await app.locator('#close').click();
    await expect(app.locator('.modal-wrap')).toHaveCount(0);
    await expect(app.locator('#grid .card', { hasText: /tetra/i })).toBeVisible();
    await expect(app.locator('#grid .card', { hasText: /notes/i })).toHaveCount(0);
    await openDrawer(app);
    const local = app.locator('aside.side .nav-item[data-nav="src"][data-val="local"]');
    await expect(local).toContainText(T[lang].local);
    await expect(local.locator('.count')).toHaveText('1');
    await shot(app, testInfo, 'devfiles-drawer-after');
    await expectNoLayoutProblems(app, 'aside.side', 'drawer after adding a file');
    await local.click();
    await expect(app.locator('#app.side-open')).toHaveCount(0);
    await expect(app.locator('#grid .card', { hasText: /tetra/i })).toBeVisible();
    await shot(app, testInfo, 'devfiles-listed');
    await expectNoLayoutProblems(app, null, 'files view with a device file');
  });

  test('cancelling the picker adds nothing and shows no toast / no notification', async ({ app }) => {
    const notes = () => app.evaluate(() => (JSON.parse(localStorage.getItem('shelf-notes') || 'null') || { list: [] }).list.map((x) => x.text));
    await openDrawer(app);
    const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('aside.side [data-devfiles]').click()]);
    const before = await notes(); // the start-up sync leaves its own messages: only new ones count
    await chooser.setFiles([]);
    await app.waitForTimeout(500); // nothing should happen: give it the chance to
    await expect(app.locator('#toasts .toast')).toHaveCount(0);
    if (await isMobile(app)) {
      expect(await notes(), 'notifications after a cancelled pick').toEqual(before);
    }
    await expect(app.locator('.modal-wrap')).toHaveCount(0);
  });

  test('open with / share: an STL opens in the 3D viewer', async ({ app, lang }, testInfo) => {
    await goView(app, 'history'); // anywhere but the files view: the app switches to it
    const r = await app.evaluate((bytes) => window.shelfNative.deviceFiles._testOpen([{ name: 'shared_tetra.stl', bytes }]), [...tetraSTL()]);
    expect(r.files.map((f) => f.name)).toEqual(['shared_tetra.stl']);
    await expectMessage(app, T[lang].added1);
    await expect(app.locator('.stage')).toBeVisible();
    await expect(app.locator('#dims')).toBeVisible({ timeout: 15000 });
    await expect(app.locator('#dims')).toContainText('20.0');
    await expect(app.locator('#info')).toContainText(/shared.tetra/i);
    await shot(app, testInfo, 'devfiles-open-with');
    await expectNoLayoutProblems(app, '#modal', 'model view of a shared file');
  });

  test('open with / share: a .txt alone gives the "only STL or 3MF" message (phone: an error notification)', async ({ app, lang }, testInfo) => {
    const r = await app.evaluate(() => window.shelfNative.deviceFiles._testOpen([{ name: 'readme.txt', bytes: [104, 105] }]));
    expect(r.skipped).toEqual(['readme.txt']);
    await expectMessage(app, T[lang].onlyOpen);
    await shot(app, testInfo, 'devfiles-open-txt');
    if (await isMobile(app)) {
      const n = JSON.parse(await app.evaluate(() => localStorage.getItem('shelf-notes')));
      expect(n.list[0]).toMatchObject({ text: T.he.onlyOpen, err: true }); // kept in Hebrew (the source), shown in the language of the moment
      expect(noteShown(n.list[0].text, lang)).toBe(T[lang].onlyOpen);
    } else {
      const t = app.locator('#toasts .toast', { hasText: T[lang].onlyOpen });
      expect(inside(await rect(t), await viewport(app)), 'toast inside the screen').toBe(true);
    }
    await expect(app.locator('.modal-wrap')).toHaveCount(0);
  });
});
