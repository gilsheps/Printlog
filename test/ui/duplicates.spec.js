// The "Duplicates" view in the files section (src/app.js renderDups, src/dups.js): files with the same
// content under different names are listed as one group with path, size and date; a file with the same
// size but other bytes is not; nothing is offered that deletes or moves a file on the phone build
// (show-in-folder and move-to-trash are desktop only, checked in test/desktop/smoke.test.js).
// Files are added the way "Open with" / Share adds them: shelfNative.deviceFiles._testOpen().
'use strict';
const { test, expect, openDrawer, runSweep, shot } = require('./support/fixtures');

const T = {
  he: { nav: 'כפילויות', none: 'לא נמצאו כפילויות', copies: '2 עותקים', open: 'פתח' },
  en: { nav: 'Duplicates', none: 'No duplicates found', copies: '2 copies', open: 'Open' },
};

// an ASCII STL of a given label: same label = same bytes; labels of equal length = equal file size
const stl = (label) => [...Buffer.from(`solid ${label}\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid ${label}\n`)];

// the sidebar (or the drawer on a narrow screen); check(nav) looks at the nav item before it is clicked
async function openDups(page, check) {
  await openDrawer(page);
  if (check) await check(page.locator('.nav-item[data-val="dups"]'));
  await page.locator('.nav-item[data-val="dups"]').click();
  await expect(page.locator('.nav-item[data-val="dups"].active')).toBeAttached();
  await expect(page.locator('#app.side-open')).toHaveCount(0);
  await expect(page.locator('#grid .dups')).toBeVisible();
}

test('duplicates: empty at first, then one group for two same-content files; same size other bytes is not grouped', async ({ app, lang }, testInfo) => {
  await openDups(app, (nav) => expect(nav.locator('.lbl')).toHaveText(T[lang].nav));
  await expect(app.locator('#grid .dups .empty')).toContainText(T[lang].none);

  const r = await app.evaluate((f) => window.shelfNative.deviceFiles._testOpen(f), [
    { name: 'dup_bracket.stl', bytes: stl('aaaa') },
    { name: 'bracket copy.stl', bytes: stl('aaaa') }, // same bytes, other name
    { name: 'other_part.stl', bytes: stl('bbbb') }, // same size, other bytes
  ]);
  expect(r.files.map((f) => f.path).sort()).toEqual(['bracket copy.stl', 'dup_bracket.stl', 'other_part.stl']);
  // "open with" switches to the files view and opens the first file: close it and come back
  await expect(app.locator('.modal-wrap')).toBeVisible({ timeout: 15000 });
  await app.keyboard.press('Escape');
  await expect(app.locator('.modal-wrap')).toHaveCount(0);
  await openDups(app);

  const groups = app.locator('#grid .dgroup');
  await expect(groups).toHaveCount(1, { timeout: 15000 });
  const g = groups.first();
  await expect(g.locator('.dg-head')).toContainText(T[lang].copies);
  const rows = g.locator('.drow');
  await expect(rows).toHaveCount(2);
  expect((await rows.evaluateAll((els) => els.map((e) => e.dataset.dpath))).sort()).toEqual(['bracket copy.stl', 'dup_bracket.stl']);
  await expect(g).not.toContainText('other_part');
  for (const row of await rows.all()) {
    await expect(row.locator('.isub')).toContainText(/\d+ KB/); // size
    await expect(row.locator('.isub')).toContainText(/20\d\d/); // date
  }
  // the phone build has no folder to open and nothing that deletes
  await expect(app.locator('#grid [data-dupreveal], #grid [data-duptrash]')).toHaveCount(0);
  await expect(app.locator('#toolbar')).toContainText(T[lang].nav);
  await openDups(app, (nav) => expect(nav.locator('.count')).toHaveText('1'));

  await shot(app, testInfo, 'duplicates');
  expect(await runSweep(app, { root: '#grid' }), 'layout problems in the duplicates view').toEqual([]);

  // "Open" opens the model of that file
  await rows.first().locator('[data-dupopen]').click();
  await expect(app.locator('.modal-wrap')).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.locator('.modal-wrap')).toHaveCount(0);
  await expect(app.locator('#grid .dgroup')).toHaveCount(1);
});
