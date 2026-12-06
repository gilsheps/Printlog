// The phone build's notifications: no pop-up toasts; every message goes to a list behind the bell (#notif)
// in the header (localStorage 'shelf-notes'), a red dot (#notif.has-new .ndot) says there is something new.
// Every test:ui project runs the phone build (native.mobile), so the bell is checked at every size; the
// list / dialog flow runs on the phone-360 projects (he/en, light/dark) at 390x844.
// The desktop build (Electron, no #notif, toasts as before) is checked in test/desktop/smoke.test.js.
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect, rect, viewport, inside, overlap, shot, unnamedButtons, runSweep } = require('./support/fixtures');

const T = {
  he: { title: 'התראות', clear: 'נקה הכל', empty: 'אין התראות', saved: 'ההגדרות נשמרו', onlyOpen: 'אפשר לפתוח רק קבצי STL או 3MF', now: 'עכשיו' },
  en: { title: 'Notifications', clear: 'Clear all', empty: 'No notifications', saved: 'Settings saved', onlyOpen: 'Only STL or 3MF files can be opened', now: 'just now' },
};

const bell = (page) => page.locator('#notif');
const dialog = (page) => page.locator('.dialog[data-notes]');
const notes = (page) => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('shelf-notes') || 'null'); } catch { return null; } });

// every .toast ever added to the page, from the first paint
async function watchToasts(page) {
  await page.evaluate(() => {
    window.__toastsSeen = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toastsSeen.push(n.textContent.trim()); })
      .observe(document.body, { childList: true, subtree: true });
  });
}
const toastsSeen = (page) => page.evaluate(() => window.__toastsSeen || []);

// real messages from the app: an info one (settings saved) and an error one (a .txt opened with the app)
async function infoMessage(page) {
  await page.locator('#settings').click();
  await expect(page.locator('.box.settings')).toBeVisible();
  await page.locator('.box.settings [data-save]').click();
  await expect(page.locator('.box.settings')).toHaveCount(0);
}
// the language the way a user changes it: Settings > language > save (the app reloads)
async function switchLang(page, l) {
  await page.locator('#settings').click();
  await expect(page.locator('.box.settings')).toBeVisible();
  await page.locator('.box.settings #olang').selectOption(l);
  await page.locator('.box.settings [data-save]').click(); // reloads the page in the new language
  await expect(page.locator('html')).toHaveAttribute('lang', l, { timeout: 20000 });
  await expect(page.locator('#grid .card').first()).toBeVisible({ timeout: 15000 });
}
const errorMessage = (page) => page.evaluate(() => window.shelfNative.deviceFiles._testOpen([{ name: 'readme.txt', bytes: [104, 105] }]));

// extra copies for review, outside the repo (PRINTLOG_UI_NOTIF_SHOTS=<dir>)
async function extraShot(page, testInfo, name, opts = {}) {
  const dir = process.env.PRINTLOG_UI_NOTIF_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const p = testInfo.project.name.replace(/^phone-360-/, '');
  await page.screenshot({ path: path.join(dir, `${p}-${name}.png`), animations: 'disabled', ...opts });
}

test.describe('bell in the header (every size of the phone build)', () => {
  test('the printer pill is hidden, the bell is right after it, inside the header, named, no overlap', async ({ app, lang, device }, testInfo) => {
    await expect(app.locator('#app.mobile')).toHaveCount(1);
    await expect(app.locator('#ppill')).toBeHidden();
    await expect(bell(app)).toBeVisible();
    await expect(bell(app)).toHaveCount(1);
    expect(await app.evaluate(() => document.querySelector('#ppill').nextElementSibling === document.querySelector('#notif')), '#notif right after #ppill').toBe(true);
    await expect(bell(app).locator('svg')).toBeVisible();
    // (the start-up sync already leaves a message with the mock, so the dot may be on here: checked below)
    await expect(bell(app)).toHaveAttribute('title', new RegExp('^' + T[lang].title)); // "· something new" while the dot is on
    const b = await rect(bell(app));
    const h = await rect(app.locator('header.top'));
    const v = await viewport(app);
    expect(b.width >= 34 && b.height >= 34, `bell tap target ${Math.round(b.width)}x${Math.round(b.height)}`).toBe(true);
    expect(b.top >= h.top - 1 && b.bottom <= h.bottom + 1, `bell inside the header ${JSON.stringify(b)} ${JSON.stringify(h)}`).toBe(true);
    expect(inside(b, v), 'bell inside the screen').toBe(true);
    for (const sel of ['header.top .logo', 'header.top .search', '#settings']) {
      const o = await rect(app.locator(sel));
      expect(overlap(b, o), `bell overlaps ${sel}`).toBe(false);
    }
    // reading order: search, bell, settings; RTL runs right to left
    const s = await rect(app.locator('header.top .search'));
    const g = await rect(app.locator('#settings'));
    if (lang === 'he') expect(s.left >= b.right - 1 && b.left >= g.right - 1, `RTL order search > bell > settings: ${s.left},${b.left},${g.left}`).toBe(true);
    else expect(s.right <= b.left + 1 && b.right <= g.left + 1, `LTR order search < bell < settings: ${s.left},${b.left},${g.left}`).toBe(true);
    expect(await unnamedButtons(app, 'header.top'), 'header buttons without a name').toEqual([]);
    await shot(app, testInfo, 'notif-header');
    // opening and closing the list turns the dot off
    await bell(app).click();
    await expect(dialog(app)).toBeVisible();
    await dialog(app).locator('[data-close]').click();
    await expect(dialog(app)).toHaveCount(0);
    await expect(bell(app).locator('.ndot')).toBeHidden();
    await expect(bell(app)).toHaveAttribute('title', T[lang].title);
  });
});

test.describe('notifications list (phone 390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.beforeEach(async ({}, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('phone-360-'), 'phone portrait only (one size, he/en, light/dark)');
  });

  test('a message: no toast, the red dot, the list shows it, opening clears the dot', async ({ app, lang }, testInfo) => {
    await watchToasts(app);
    await infoMessage(app);
    await expect(bell(app)).toHaveClass(/has-new/);
    const dot = bell(app).locator('.ndot');
    await expect(dot).toBeVisible();
    expect(await toastsSeen(app), 'a toast popped up on the phone').toEqual([]);
    await expect(app.locator('#toasts .toast')).toHaveCount(0);
    const st = await notes(app);
    expect(st.unread).toBe(true);
    expect(st.list[0]).toMatchObject({ text: T.he.saved, err: false }); // kept in Hebrew (the source), shown in the language of the moment

    // the dot: a badge in the bell's top end corner, inside the bell, on top, not over the icon's centre
    const { d, b, i, hit, title } = await bell(app).evaluate((e) => {
      const R = (x) => { const r = x.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const n = e.querySelector('.ndot'); const dr = n.getBoundingClientRect();
      const x = document.elementFromPoint(dr.left + dr.width / 2, dr.top + dr.height / 2);
      return { d: R(n), b: R(e), i: R(e.querySelector('svg')), hit: !!x && (x === n || n.contains(x)), title: e.title };
    });
    expect(d.width >= 6 && d.height >= 6, `dot too small ${d.width}x${d.height}`).toBe(true);
    expect(d.left >= b.left - 1 && d.right <= b.right + 1 && d.top >= b.top - 1 && d.bottom <= b.bottom + 1, `dot outside the bell ${JSON.stringify(d)} ${JSON.stringify(b)}`).toBe(true);
    expect(d.top < i.top + i.height / 2, 'dot in the top half').toBe(true);
    const bc = (b.left + b.right) / 2, dc = (d.left + d.right) / 2;
    if (lang === 'he') expect(dc < bc, 'RTL: dot in the top-left (end) corner').toBe(true);
    else expect(dc > bc, 'LTR: dot in the top-right (end) corner').toBe(true);
    const cx = i.left + i.width / 2, cy = i.top + i.height / 2;
    expect(cx >= d.left && cx <= d.right && cy >= d.top && cy <= d.bottom, 'dot covers the icon centre').toBe(false);
    expect(hit, 'red dot hidden under another element').toBe(true);
    expect(title, 'bell title says there is something new').not.toBe(T[lang].title);
    await shot(app, testInfo, 'notif-dot');

    await bell(app).click();
    const d0 = dialog(app);
    await expect(d0).toBeVisible();
    await expect(d0.locator('h3')).toHaveText(T[lang].title);
    await expect(d0.locator('[data-nclear]')).toHaveText(T[lang].clear);
    const row = d0.locator('.note').first();
    await expect(row).toContainText(T[lang].saved);
    await expect(row.locator('.nwhen')).toHaveText(T[lang].now);
    await expect(row).not.toHaveClass(/\berr\b/);
    await expect(bell(app)).not.toHaveClass(/has-new/);
    await expect(dot).toBeHidden();
    expect((await notes(app)).unread).toBe(false);
    // the dialog follows the language's direction
    expect(await d0.evaluate((e) => getComputedStyle(e.querySelector('.note')).direction)).toBe(lang === 'he' ? 'rtl' : 'ltr');
    // closing and reloading: the list stays, the dot stays off
    await d0.locator('[data-close]').click();
    await expect(dialog(app)).toHaveCount(0);
    await app.reload();
    await expect(bell(app)).toBeVisible({ timeout: 15000 });
    await expect(bell(app)).not.toHaveClass(/has-new/);
    await bell(app).click();
    await expect(dialog(app).locator('.note').first()).toContainText(T[lang].saved);
  });

  test('the same message twice is one row with ×N; errors are styled; newest first', async ({ app, lang }, testInfo) => {
    await watchToasts(app);
    await infoMessage(app);
    await errorMessage(app);
    await errorMessage(app);
    await errorMessage(app);
    expect(await toastsSeen(app), 'a toast popped up on the phone').toEqual([]);
    // (the start-up sync may add its own messages around ours: look ours up by text)
    const st = await notes(app);
    const mine = st.list.filter((x) => x.text === T.he.onlyOpen || x.text === T.he.saved).map((x) => [x.text, !!x.err, x.n || 1]);
    expect(mine).toEqual([[T.he.onlyOpen, true, 3], [T.he.saved, false, 1]]);
    await expect(bell(app)).toHaveClass(/has-new/);
    await bell(app).click();
    const errRow = dialog(app).locator('.note', { hasText: T[lang].onlyOpen });
    const infoRow = dialog(app).locator('.note', { hasText: T[lang].saved });
    await expect(errRow).toHaveCount(1);
    await expect(infoRow).toHaveCount(1);
    await expect(errRow).toHaveClass(/\berr\b/);
    await expect(errRow.locator('.ncount')).toHaveText('×3');
    await expect(infoRow).not.toHaveClass(/\berr\b/);
    await expect(infoRow.locator('.ncount')).toHaveCount(0);
    // the count sits after the whole message in reading order: in RTL left of every glyph of the text, in LTR right
    // of it (a message ending in Latin / digits, e.g. "... STL או 3MF", must not pull "×3" into the middle)
    const pos = await errRow.locator('.ntext').evaluate((t) => {
      const c = t.querySelector('.ncount').getBoundingClientRect();
      const r = document.createRange(); r.selectNodeContents(t.firstChild);
      const rs = [...r.getClientRects()];
      return { c: { left: c.left, right: c.right, top: c.top }, minL: Math.min(...rs.map((x) => x.left)), maxR: Math.max(...rs.map((x) => x.right)), lastTop: Math.max(...rs.map((x) => x.top)) };
    });
    if (Math.abs(pos.c.top - pos.lastTop) < 4) { // on the text's last line
      if (lang === 'he') expect(pos.c.right <= pos.minL + 1, `RTL: ×N drawn inside the sentence, not after it ${JSON.stringify(pos)}`).toBe(true);
      else expect(pos.c.left >= pos.maxR - 1, `LTR: ×N not after the sentence ${JSON.stringify(pos)}`).toBe(true);
    }
    // newest first: the error row above the info row
    expect((await rect(errRow)).top < (await rect(infoRow)).top, 'newest first').toBe(true);
    // the error row's dot is red (the same colour as the bell's dot), the info row's is not
    const [eDot, iDot, bellDot] = await app.evaluate(() => [
      getComputedStyle(document.querySelector('.dialog[data-notes] .note.err .ndot')).backgroundColor,
      getComputedStyle(document.querySelector('.dialog[data-notes] .note:not(.err) .ndot')).backgroundColor,
      getComputedStyle(document.querySelector('#notif .ndot')).backgroundColor,
    ]);
    expect(eDot).toBe(bellDot);
    expect(iDot).not.toBe(eDot);
    // a new message while the list is open: drawn into it at once
    await errorMessage(app);
    await expect(errRow.locator('.ncount')).toHaveText('×4');
    await shot(app, testInfo, 'notif-list');
  });

  test('the list keeps the newest 50 messages', async ({ app, lang }) => {
    await app.evaluate(() => localStorage.setItem('shelf-notes', JSON.stringify({ unread: false, list: Array.from({ length: 50 }, (_, k) => ({ text: `old ${k}`, err: false, at: new Date(Date.now() - (k + 1) * 60e3).toISOString() })) })));
    await app.reload();
    await expect(bell(app)).toBeVisible({ timeout: 15000 });
    await errorMessage(app);
    const st = await notes(app);
    expect(st.list.length, 'list capped at 50').toBe(50);
    const texts = st.list.map((x) => x.text);
    expect(texts, 'the new message kept').toContain(T.he.onlyOpen);
    expect(texts, 'the oldest one dropped').not.toContain('old 49');
    expect(texts.indexOf(T.he.onlyOpen) < texts.indexOf('old 0'), 'newest first').toBe(true);
    await expect(bell(app)).toHaveClass(/has-new/);
  });

  test('Clear all empties the list and shows the empty state', async ({ app, lang }, testInfo) => {
    await infoMessage(app);
    await errorMessage(app);
    await bell(app).click();
    const d = dialog(app);
    await expect(d.locator('.note', { hasText: T[lang].saved })).toHaveCount(1);
    await expect(d.locator('.note', { hasText: T[lang].onlyOpen })).toHaveCount(1);
    await d.locator('[data-nclear]').click();
    await expect(d.locator('.note')).toHaveCount(0);
    await expect(d.locator('.nlist')).toHaveText(T[lang].empty);
    await expect(d.locator('[data-nclear]')).toBeDisabled();
    expect((await notes(app)).list).toEqual([]);
    await expect(bell(app)).not.toHaveClass(/has-new/);
    await shot(app, testInfo, 'notif-empty');
  });

  test('start-up messages (sync) go to the list, not to toasts', async ({ context, app }) => {
    // the fixture's page already went through the first sync; the toast watcher has to be there from the first paint
    await context.addInitScript(() => {
      window.__toastsSeen = [];
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__toastsSeen.push(n.textContent.trim()); })
        .observe(document, { childList: true, subtree: true });
    });
    await app.reload();
    await expect(app.locator('#grid .card').first()).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => ((await notes(app)) || { list: [] }).list.length, { timeout: 10000 }).toBeGreaterThan(0);
    await app.waitForTimeout(1500);
    expect(await toastsSeen(app), 'toasts at start on the phone').toEqual([]);
    await expect(app.locator('#toasts .toast')).toHaveCount(0);
  });

  test('Back closes the notifications dialog (and only it); the bell toggles it; the backdrop closes it', async ({ app }) => {
    await infoMessage(app);
    await bell(app).click();
    await expect(dialog(app)).toBeVisible();
    expect(await app.evaluate(() => window.printlogBack())).toBe(true);
    await expect(dialog(app)).toHaveCount(0);
    await expect(app.locator('.dialog')).toHaveCount(0);
    expect(await app.evaluate(() => window.printlogBack())).toBe(false);
    // backdrop
    await bell(app).click();
    await expect(dialog(app)).toBeVisible();
    await app.mouse.click(5, 840);
    await expect(dialog(app)).toHaveCount(0);
  });

  test('dialog layout: inside the screen, close and Clear all reachable after scrolling, rows not cut, names', async ({ app }, testInfo) => {
    // many long messages: the list must scroll inside the dialog, the header stays reachable
    await app.evaluate(() => {
      const long = 'A long message that has to wrap over several lines on a narrow phone screen without leaving it or hiding the time';
      localStorage.setItem('shelf-notes', JSON.stringify({ unread: true, list: Array.from({ length: 30 }, (_, k) => ({ text: `${k + 1}. ${long} ${'x'.repeat(k)}`, err: k % 4 === 0, at: new Date(Date.now() - k * 3600e3).toISOString(), n: k % 5 === 0 ? 2 : undefined })) }));
    });
    await app.reload();
    await expect(bell(app)).toHaveClass(/has-new/, { timeout: 15000 });
    await bell(app).click();
    const d = dialog(app);
    const box = d.locator('.box');
    await expect.poll(() => d.locator('.note').count()).toBeGreaterThanOrEqual(30); // + the start-up sync's own
    const v = await viewport(app);
    expect(inside(await rect(box), v), 'notifications dialog inside the screen').toBe(true);
    expect(await runSweep(app, { root: '.dialog[data-notes]' }), 'layout problems in the notifications dialog').toEqual([]);
    expect(await unnamedButtons(app, '.dialog[data-notes]'), 'dialog buttons without a name').toEqual([]);
    // every row: text, time and count inside the row, not cut
    const bad = await d.evaluate((dl) => [...dl.querySelectorAll('.note')].flatMap((n) => {
      const r = n.getBoundingClientRect();
      return [...n.querySelectorAll('.ntext, .nwhen, .ndot')].filter((c) => { const q = c.getBoundingClientRect(); return q.left < r.left - 1 || q.right > r.right + 1 || c.scrollWidth > c.clientWidth + 1; }).map((c) => c.className + ': ' + c.textContent.slice(0, 30));
    }));
    expect(bad, 'cut / spilling notification rows').toEqual([]);
    // scroll to the bottom: close and Clear all are still on screen and on top
    await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    for (const sel of ['[data-close]', '[data-nclear]']) {
      const b = d.locator(sel);
      await expect(b).toBeVisible();
      const r = await rect(b);
      expect(inside(r, v), `${sel} on screen after scrolling`).toBe(true);
      expect(r.width >= 32 && r.height >= 32, `${sel} tap target ${Math.round(r.width)}x${Math.round(r.height)}`).toBe(true);
      const onTop = await b.evaluate((e) => { const q = e.getBoundingClientRect(); const x = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!x && (x === e || e.contains(x)); });
      expect(onTop, `${sel} covered after scrolling`).toBe(true);
    }
    await shot(app, testInfo, 'notif-long-scrolled');
    await d.locator('[data-close]').click();
    await expect(dialog(app)).toHaveCount(0);
  });

  // the list keeps the Hebrew source of each message and shows it in the language of the moment
  test('language: a message made in one language shows in the other after switching; the same message again is ×2', async ({ app, lang }, testInfo) => {
    const other = lang === 'he' ? 'en' : 'he';
    await infoMessage(app);
    expect((await notes(app)).list.find((x) => x.text === T.he.saved), 'stored in Hebrew').toBeTruthy();
    await switchLang(app, other);
    await bell(app).click();
    const row = dialog(app).locator('.note', { hasText: T[other].saved });
    await expect(row).toHaveCount(1);
    await expect(dialog(app).locator('.note', { hasText: T[lang].saved })).toHaveCount(0);
    await shot(app, testInfo, 'notif-lang-switched');
    await dialog(app).locator('[data-close]').click();
    // the same message, now made in the other language: one row, ×2, still in Hebrew in storage
    await infoMessage(app);
    const st = await notes(app);
    const mine = st.list.filter((x) => [T.he.saved, T.en.saved].includes(x.text));
    expect(mine.map((x) => [x.text, x.n || 1]), 'one row for both languages').toEqual([[T.he.saved, 2]]);
    await bell(app).click();
    await expect(row).toHaveCount(1);
    await expect(row.locator('.ncount')).toHaveText('×2');
    // and back: the row follows again
    await dialog(app).locator('[data-close]').click();
    await switchLang(app, lang);
    await bell(app).click();
    await expect(dialog(app).locator('.note', { hasText: T[lang].saved }).locator('.ncount')).toHaveText('×2');
  });

  test('language: an old note stored in English shows in the app language, and dedupes with a new one', async ({ app, lang }, testInfo) => {
    const at = new Date(Date.now() - 3600e3).toISOString();
    await app.evaluate((a) => localStorage.setItem('shelf-notes', JSON.stringify({ unread: true, list: [
      { text: 'No new prints on Bambu', at: a, n: 2 },
      { text: 'Settings saved', at: a },
    ] })), at);
    await app.reload();
    await expect(bell(app)).toHaveClass(/has-new/, { timeout: 15000 });
    await bell(app).click();
    const noNew = lang === 'he' ? 'אין הדפסות חדשות ב-Bambu' : 'No new prints on Bambu';
    const r1 = dialog(app).locator('.note', { hasText: noNew });
    await expect(r1).toHaveCount(1);
    await expect(r1.locator('.ntext')).toHaveText(`${noNew} ×2`);
    if (lang === 'he') await expect(dialog(app).locator('.note', { hasText: 'No new prints on Bambu' })).toHaveCount(0);
    await shot(app, testInfo, 'notif-old-english');
    await dialog(app).locator('[data-close]').click();
    // a new "settings saved" (stored in Hebrew) joins the old English one
    await infoMessage(app);
    const mine = (await notes(app)).list.filter((x) => [T.he.saved, T.en.saved].includes(x.text));
    expect(mine.map((x) => [x.text, x.n || 1]), 'old English + new Hebrew = one row').toEqual([[T.he.saved, 2]]);
    await bell(app).click();
    await expect(dialog(app).locator('.note', { hasText: T[lang].saved }).locator('.ncount')).toHaveText('×2');
  });

  // the review shots: the header with the red dot and the open list with a few messages (one error)
  test('review shots: header with the dot, list with messages', async ({ app, lang }, testInfo) => {
    await infoMessage(app);
    await errorMessage(app);
    await errorMessage(app);
    await app.evaluate((text) => { // an older message, so the list shows more than one time
      const n = JSON.parse(localStorage.getItem('shelf-notes'));
      n.list.push({ text, err: false, at: new Date(Date.now() - 2 * 3600e3).toISOString() });
      localStorage.setItem('shelf-notes', JSON.stringify(n));
    }, lang === 'he' ? 'נרשמו 3 הדפסות מהמדפסת' : '3 prints recorded from the printer');
    await app.reload();
    await expect(bell(app)).toHaveClass(/has-new/, { timeout: 15000 });
    await expect(app.locator('#grid .card').first()).toBeVisible();
    await shot(app, testInfo, 'notif-review-header');
    await extraShot(app, testInfo, 'header-dot');
    await extraShot(app, testInfo, 'header-dot-crop', { clip: { x: 0, y: 0, width: 390, height: 90 } });
    await bell(app).click();
    await expect.poll(() => dialog(app).locator('.note').count()).toBeGreaterThanOrEqual(3); // + the start-up sync's own
    await shot(app, testInfo, 'notif-review-list');
    await extraShot(app, testInfo, 'list-open');
  });
});
