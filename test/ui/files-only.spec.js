// "Open a 3D file (STL / 3MF)" on the start screen: look at a model with no Bambu account and no printer.
// The web build is the phone build at every size (shelfNative.mobile), so the button shows here when
// native.deviceFiles exists; its pick() opens the hidden <input id="devicefiles-input"> (a file chooser).
// "Open with" / Share before setup is simulated with shelfNative.deviceFiles._testOpen().
// The files-only start must send nothing to Bambu: every request to the test server (the fake Bambu Cloud
// behind the page's origin) other than the page itself is recorded and must stay empty.
// The desktop (Electron) path of the same button (a plain file input + drop) is in test/desktop/smoke.test.js.
'use strict';
const { test, expect, runSweep, shot, rect, viewport, inside, overlap, unnamedButtons } = require('./support/fixtures');
const { BASE } = require('./support/env');
const { make3MF, boxMesh } = require('../unit/synth3mf.js');

test.describe.configure({ timeout: 60000 });

const T = {
  he: { label: 'פתח קובץ תלת-ממד (STL / 3MF)', only: 'אפשר לפתוח רק קבצי STL או 3MF' },
  en: { label: 'Open a 3D file (STL / 3MF)', only: 'Only STL or 3MF files can be opened' },
};

// a binary STL: a tetrahedron with 20 mm legs (as in devicefiles.spec.js)
function tetraSTL() {
  const v = [[0, 0, 0], [20, 0, 0], [0, 20, 0], [0, 0, 20]];
  const f = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  const b = Buffer.alloc(84 + f.length * 50);
  b.write('printlog ui test tetrahedron', 0);
  b.writeUInt32LE(f.length, 80);
  f.forEach((tri, i) => {
    const o = 84 + i * 50 + 12;
    tri.forEach((vi, k) => v[vi].forEach((c, a) => b.writeFloatLE(c, o + k * 12 + a * 4)));
  });
  return b;
}
// the 3-plate file of assemble.spec.js: two plaques (plates 1, 2), two stands with slot cutters (plate 3)
const a = (16 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
const stand = (id, y) => ({ id, plate: 3, at: [128, y, 0], parts: [
  { mesh: boxMesh(100, 20, 20, -50, -10, 0), subtype: 'normal_part', name: 'bar' },
  { mesh: boxMesh(1, 1, 1, -0.5, -0.5, -0.5), subtype: 'negative_part', name: 'Generic-Cube', transform: [120, 0, 0, 0, 4 * c, -4 * s, 0, 20 * s, 20 * c, 0, 0, 15] },
] });
const plaque = (id, plate, x) => ({ id, plate, at: [x, 128, 0], parts: [{ mesh: boxMesh(80, 60, 3, -40, -30, 0), name: 'backing' }] });
const PLATES = Buffer.from(make3MF([plaque(10, 1, 128), plaque(11, 2, 435), stand(1, -307 + 80), stand(2, -307 + 170)]));

// signed out: only the language is set (as in signin-web.spec.js)
async function signedOut(context, lang) {
  await context.addInitScript((l) => { if (!sessionStorage.getItem('ui-seeded')) { sessionStorage.setItem('ui-seeded', '1'); localStorage.clear(); localStorage.setItem('printlog-cfg', JSON.stringify({ options: { lang: l } })); } }, lang);
}
// every request / WebSocket to the test server other than the page: in this build that is the fake Bambu Cloud
function recordBambu(page) {
  const seen = [];
  const page0 = (u) => u.pathname === '/' || u.pathname === '/index.html' || u.pathname === '/favicon.ico';
  page.on('request', (r) => {
    let u; try { u = new URL(r.url()); } catch { return; }
    if (!/^https?:$/.test(u.protocol)) return; // blob: / data: (the model bytes in the page)
    // the fake Bambu Cloud (behind the page's origin, or on its own port) or the real one; fonts etc. don't count
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if ((local && !(u.origin === BASE && page0(u))) || /(^|\.)bambulab\.(com|cn)$/.test(u.hostname)) seen.push(r.method() + ' ' + u.href);
  });
  page.on('websocket', (w) => seen.push('WS ' + w.url()));
  return seen;
}
const state = (page) => page.evaluate(() => window.shelfNative.sync.getState());
const wbtn = (page) => page.locator('#welcome [data-wfile]');

async function startScreen(page) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#welcome [data-wlogin]')).toBeVisible({ timeout: 15000 });
  await expect(wbtn(page)).toBeVisible();
}
// the 3D view of a model is up and drawn
async function expect3D(page, name) {
  await expect(page.locator('#welcome')).toHaveCount(0);
  await expect(page.locator('.stage')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#dims')).toBeVisible({ timeout: 20000 });
  if (name) await expect(page.locator('#info')).toContainText(name);
}
async function noBambuAfter(page, seen, what) {
  await page.waitForTimeout(1500); // a sync loop would have asked by now
  expect(seen, `requests to Bambu ${what}`).toEqual([]);
  const st = await state(page);
  expect(st.mode, 'sync mode after the files-only start').not.toBe('cloud');
  expect(st.cloud && st.cloud.loggedIn, 'signed in after the files-only start').toBeFalsy();
}

test.describe('start screen: open a 3D file, no account', () => {
  test.beforeEach(async ({ context, lang }) => { await signedOut(context, lang); });

  test('the button: after "or", fits, tap target, named, no layout problems', async ({ page, lang }, testInfo) => {
    const seen = recordBambu(page);
    await startScreen(page);
    const b = wbtn(page);
    await expect(b).toHaveText(T[lang].label);
    await expect(b.locator('svg')).toHaveCount(1);
    await expect(page.locator('[data-wfile]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: T[lang].label })).toHaveCount(1);
    // order: the "or" line, then this button; the folder button (#pick) is hidden on the phone build
    expect(await page.evaluate(() => { const o = document.querySelector('#welcome .w2-or'); return !!o && !!o.nextElementSibling && o.nextElementSibling.matches('[data-wfile]'); })).toBe(true);
    await expect(page.locator('#welcome .w2-or')).toBeVisible();
    await expect(page.locator('#pick')).toBeHidden();
    await b.scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'files-only-welcome');
    const v = await viewport(page);
    const r = await rect(b);
    expect(r.height, 'tap target height').toBeGreaterThanOrEqual(34);
    expect(r.width, 'tap target width').toBeGreaterThanOrEqual(34);
    expect(inside(r, v), `button on screen ${JSON.stringify(r)} of ${JSON.stringify(v)}`).toBe(true);
    expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'label cut inside the button').toBe(true);
    for (const sel of ['[data-wlogin]', '#welcome .w2-or', '#welcome .w2-foot']) {
      expect(overlap(r, await rect(page.locator(sel).first())), `button overlaps ${sel}`).toBe(false);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'horizontal scroll').toBe(true);
    expect(await runSweep(page), 'layout problems on the start screen').toEqual([]);
    expect(await unnamedButtons(page)).toEqual([]);
    expect(seen, 'requests to Bambu on the start screen').toEqual([]);
  });

  test('pick an STL: the library opens and the 3D view shows it; nothing goes to Bambu', async ({ page }, testInfo) => {
    const seen = recordBambu(page);
    await startScreen(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), wbtn(page).click()]);
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([{ name: 'solo_tetra.stl', mimeType: 'model/stl', buffer: tetraSTL() }]);
    await expect3D(page, /solo.tetra/i);
    await expect(page.locator('#dims')).toContainText('20.0');
    await shot(page, testInfo, 'files-only-stl-3d');
    expect(await runSweep(page, { root: '#modal' }), 'layout problems in the 3D view').toEqual([]);
    await noBambuAfter(page, seen, 'during the files-only start');
    // closed: the library, with the file in it, no start screen
    await page.locator('#close').click();
    await expect(page.locator('.modal-wrap')).toHaveCount(0);
    await expect(page.locator('#grid .card', { hasText: /tetra/i })).toBeVisible();
    await shot(page, testInfo, 'files-only-library');
    expect(await runSweep(page), 'layout problems in the files-only library').toEqual([]);
    // a reload keeps the library (no start screen again) and still asks Bambu nothing
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#grid .card', { hasText: /tetra/i })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#welcome')).toHaveCount(0);
    await noBambuAfter(page, seen, 'after a reload of the files-only library');
  });

  test('pick a multi-plate 3MF: 3D view with plates, Assemble turns on', async ({ page }, testInfo) => {
    const seen = recordBambu(page);
    await startScreen(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), wbtn(page).click()]);
    await chooser.setFiles([{ name: 'plates_demo.3mf', mimeType: 'application/octet-stream', buffer: PLATES }]);
    await expect3D(page, /plates.demo/i);
    await expect(page.locator('#plates [data-plate="1"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#plates [data-plate="3"]')).toBeAttached();
    const asm = page.locator('#plates #asm-on');
    await expect(asm).toBeVisible({ timeout: 15000 });
    await asm.click();
    await expect(page.locator('#plates.asm')).toBeVisible();
    await expect(asm).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#asm-base')).toHaveValue('3');
    await shot(page, testInfo, 'files-only-3mf-assemble');
    expect(await runSweep(page, { root: '#modal', ignore: ['canvas'], scrollX: ['#plates .prow'] }), 'layout problems in Assemble').toEqual([]);
    await noBambuAfter(page, seen, 'with a 3MF opened');
  });

  test('cancel the picker: still on the start screen, no error, nothing set up', async ({ page }) => {
    const seen = recordBambu(page);
    await startScreen(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), wbtn(page).click()]);
    await chooser.setFiles([]);
    await page.waitForTimeout(700);
    await expect(page.locator('#welcome')).toBeVisible();
    await expect(page.locator('#werr')).toHaveText('');
    await expect(wbtn(page)).toBeEnabled();
    expect(await page.evaluate(() => !!window.__shelf.S.libOk), 'library opened by a cancelled pick').toBe(false);
    // and the button still works afterwards
    const [again] = await Promise.all([page.waitForEvent('filechooser'), wbtn(page).click()]);
    await again.setFiles([]);
    await expect(page.locator('#welcome')).toBeVisible();
    expect(seen).toEqual([]);
  });

  test('only a .txt: the error under the form, still on the start screen', async ({ page, lang }, testInfo) => {
    const seen = recordBambu(page);
    await startScreen(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), wbtn(page).click()]);
    await chooser.setFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a model') }]);
    await expect(page.locator('#werr')).toHaveText(T[lang].only);
    await expect(page.locator('#welcome')).toBeVisible();
    await expect(page.locator('.stage')).toHaveCount(0);
    expect(await page.evaluate(() => !!window.__shelf.S.libOk), 'library opened for a .txt').toBe(false);
    await page.locator('#werr').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'files-only-txt-error');
    expect(inside(await rect(page.locator('#werr')), await viewport(page)), 'error line on screen').toBe(true);
    expect(await runSweep(page), 'layout problems with the error shown').toEqual([]);
    expect(seen).toEqual([]);
  });

  test('Open with / Share before setup: the file opens in 3D right away, no sign-in', async ({ page }, testInfo) => {
    const seen = recordBambu(page);
    await startScreen(page);
    const r = await page.evaluate((bytes) => window.shelfNative.deviceFiles._testOpen([{ name: 'shared_tetra.stl', bytes }]), [...tetraSTL()]);
    expect(r.files.map((f) => f.name)).toEqual(['shared_tetra.stl']);
    await expect3D(page, /shared.tetra/i);
    await expect(page.locator('#dims')).toContainText('20.0');
    await shot(page, testInfo, 'files-only-open-with');
    await noBambuAfter(page, seen, 'after Open with before setup');
    await page.locator('#close').click();
    await expect(page.locator('#grid .card', { hasText: /tetra/i })).toBeVisible();
  });

  test('demo mode is unchanged: it signs in to the demo and opens the history', async ({ page }) => {
    await startScreen(page);
    const d = page.locator('#welcome [data-wdemo]');
    test.skip(!(await d.count()), 'no demo button in this build');
    await d.click();
    await expect(page.locator('#welcome')).toHaveCount(0, { timeout: 20000 });
    await expect(page.locator('#grid .card').first()).toBeVisible({ timeout: 20000 });
    const st = await state(page);
    expect(st.mode).toBe('cloud');
    expect(st.cloud && st.cloud.demo).toBe(true);
  });
});
