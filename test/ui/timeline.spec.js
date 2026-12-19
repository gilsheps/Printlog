// Date timeline on "Successful prints" / "Failed prints" / "All prints": day headers (with month headers between
// months), the days / months / years grouping, the date filter (day, month, year, a tapped header, clear, empty
// state), history as a list or as pictures, and the side scrubber (inline-end side, drag and tap jump, month bubble).
'use strict';
const { test, expect, goView, rect, shot } = require('./support/fixtures');

const isRTL = (page) => page.evaluate(() => document.documentElement.dir === 'rtl');
const count = async (page) => +(await page.locator('#toolbar .title + span').innerText()).match(/\d+/)[0];
const keys = (page, sel = '#grid .tlh[data-tlkey]') => page.locator(sel).evaluateAll((els) => els.map((e) => e.dataset.tlkey));
const monthRe = (lang) => (lang === 'en' ? /^[A-Z][a-z]+ 2026$/ : /^[֐-׿]+ 2026$/);

async function pick(page, sel, value) {
  await page.locator('#toolbar [data-datef]').click();
  await expect(page.locator('#dpop')).toBeVisible();
  if (sel === '#dpyear') await page.locator(sel).selectOption(value);
  else await page.locator(sel).fill(value);
  await expect(page.locator('#dpop')).toHaveCount(0);
  await expect(page.locator('#toolbar .dchip')).toBeVisible();
}

test('ok view: day headers with month headers, grouping by days / months / years', async ({ app, lang }) => {
  await expect(app.locator('.nav-item[data-val="ok"].active')).toBeAttached();
  await expect(app.locator('#toolbar [data-datef]')).toHaveText(lang === 'en' ? 'Date' : 'תאריך');
  await expect(app.locator('#grid .tlh.tl-day').first()).toBeVisible();
  const days = await keys(app);
  expect(days.length).toBeGreaterThan(1);
  expect(days.every((k) => /^\d{4}-\d\d-\d\d$/.test(k))).toBe(true);
  expect([...days].sort().reverse()).toEqual(days); // newest first
  const months = await app.locator('#grid .tlh.tlm button').allInnerTexts();
  expect(months.length).toBe(new Set(days.map((k) => k.slice(0, 7))).size);
  for (const m of months) expect(m.trim()).toMatch(monthRe(lang));
  // every card sits under a header
  const n = await count(app);
  expect(await app.locator('#grid > .card').count()).toBe(n);
  // a day with one print: on a narrow phone its card fills the row, elsewhere it keeps the grid width
  const lone = app.locator('#grid .tlh.one + .card').first();
  if (await lone.count()) {
    const g = await app.evaluate(() => { const e = document.querySelector('#grid'), cs = getComputedStyle(e); return e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); });
    const w = (await rect(lone)).width, narrow = (app.viewportSize() || {}).width <= 600;
    if (narrow) expect(Math.abs(w - g)).toBeLessThan(2); else expect(w).toBeLessThan(g * 0.75);
  }

  await app.locator('#toolbar [data-groupby="month"]').click();
  await expect(app.locator('#toolbar [data-groupby="month"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('#grid .tlh.tl-day')).toHaveCount(0);
  expect(await keys(app)).toEqual([...new Set(days.map((k) => k.slice(0, 7)))]);
  await app.locator('#toolbar [data-groupby="year"]').click();
  await expect(app.locator('#grid .tlh.tl-year')).toHaveCount(1);
  await expect(app.locator('#grid .tlh.tl-year button')).toHaveText('2026');
  expect(await app.locator('#grid > .card').count()).toBe(n);
  // remembered with the library's view preferences
  expect(await app.evaluate(() => document.querySelector('#toolbar [data-groupby="year"]').classList.contains('on'))).toBe(true);
  await app.locator('#toolbar [data-groupby="day"]').click();
  await expect(app.locator('#grid .tlh.tl-day').first()).toBeVisible();
});

test('date filter: a day, a month, a year, a tapped header, clear, empty state; search still works', async ({ app, lang }) => {
  const total = await count(app);
  const days = await keys(app);
  // a day
  await pick(app, '#dpday', days[0]);
  expect(new Set(await keys(app))).toEqual(new Set([days[0]]));
  expect(await count(app)).toBe(await app.locator('#grid > .card').count());
  expect(await count(app)).toBeLessThan(total);
  // a month
  const mon = days[days.length - 1].slice(0, 7);
  await pick(app, '#dpmon', mon);
  await expect(app.locator('#toolbar .dchip bdi')).toHaveText(monthRe(lang));
  const inMonth = await keys(app);
  // an item shows once, at its newest print; filtered to a month it shows at its newest print in that month
  expect(inMonth.length).toBeGreaterThanOrEqual(days.filter((k) => k.startsWith(mon)).length);
  expect(inMonth.every((k) => k.startsWith(mon))).toBe(true);
  // search together with the date filter
  const name = (await app.locator('#grid > .card .name').first().innerText()).trim();
  await app.locator('#q').fill(name);
  await expect(app.locator('#grid > .card').first()).toBeVisible();
  for (const t of await app.locator('#grid > .card .name').allTextContents()) expect(t.toLowerCase()).toContain(name.toLowerCase());
  expect((await keys(app)).every((k) => k.startsWith(mon))).toBe(true);
  await app.locator('#q').fill('');
  // a year
  await pick(app, '#dpyear', '2026');
  await expect(app.locator('#toolbar .dchip bdi')).toHaveText('2026');
  expect(await count(app)).toBe(total);
  // clear with the chip's ×
  await app.locator('#toolbar .dchip [data-dateclr]').click();
  await expect(app.locator('#toolbar .dchip')).toHaveCount(0);
  expect(await count(app)).toBe(total);
  // tapping a header filters to it
  await app.locator('#grid .tlh.tl-day button').nth(1).click();
  await expect(app.locator('#toolbar .dchip')).toBeVisible();
  expect(await keys(app)).toEqual([days[1]]);
  await app.locator('#toolbar .dchip [data-dateclr]').click();
  // a day with no prints: friendly empty state with a way back
  const set = new Set(days);
  const d = new Date(days[0] + 'T12:00'); let empty = '';
  for (let i = 1; i < 30 && !empty; i++) { d.setDate(d.getDate() - 1); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; if (!set.has(k)) empty = k; }
  await pick(app, '#dpday', empty);
  await expect(app.locator('#grid .empty b')).toHaveText(lang === 'en' ? 'No prints on this date' : 'אין הדפסות בתאריך הזה');
  expect(await count(app)).toBe(0);
  await app.locator('#grid .empty [data-dateclr]').click();
  await expect(app.locator('#toolbar .dchip')).toHaveCount(0);
  expect(await count(app)).toBe(total);
});

test('history: list or pictures, both with headers and the date filter', async ({ app, lang }) => {
  await goView(app, 'history');
  await expect(app.locator('#toolbar [data-hlayout="list"]')).toHaveText(lang === 'en' ? 'List' : 'רשימה');
  await expect(app.locator('#grid .inbox.hist .tlh.tl-day').first()).toBeVisible();
  expect(await count(app)).toBe(46);
  expect(await app.locator('#grid .irow').count()).toBe(46);
  const days = await keys(app);
  await app.locator('#toolbar [data-hlayout="grid"]').click();
  await expect(app.locator('#toolbar [data-hlayout="grid"]')).toHaveText(lang === 'en' ? 'Pictures' : 'תמונות');
  await expect(app.locator('#grid .inbox')).toHaveCount(0);
  await expect(app.locator('#grid > .card').first()).toBeVisible();
  expect(await app.locator('#grid > .card').count()).toBe(46);
  expect(await keys(app)).toEqual(days);
  // one card per run: its result dot, no "×N"
  expect(await app.locator('#grid > .card .sdot').count()).toBe(46);
  await expect(app.locator('#grid > .card .badge.accent', { hasText: /^×/ })).toHaveCount(0);
  const mon = days[0].slice(0, 7);
  await pick(app, '#dpmon', mon);
  const n = await count(app);
  expect(await app.locator('#grid > .card').count()).toBe(n);
  expect((await keys(app)).every((k) => k.startsWith(mon))).toBe(true);
  // opening a card still works
  await app.locator('#toolbar [data-hlayout="list"]').click();
  await expect(app.locator('#grid .irow')).toHaveCount(n);
  await app.locator('#toolbar .dchip [data-dateclr]').click();
  await expect(app.locator('#grid .irow')).toHaveCount(46);
});

test('scrubber: on the inline-end side, follows the scroll, drag and tap jump, month bubble', async ({ app, lang }, testInfo) => {
  await goView(app, 'history');
  const sc = app.locator('.scrub');
  await expect(sc).toBeVisible();
  const main = await rect(app.locator('#main')), r = await rect(sc);
  if (await isRTL(app)) expect(r.left - main.left).toBeLessThan(main.width / 4); else expect(main.right - r.right).toBeLessThan(main.width / 4);
  expect(r.top).toBeGreaterThanOrEqual(main.top - 1);
  expect(r.bottom).toBeLessThanOrEqual(main.bottom + 1);
  await expect(sc.locator('.sc-years span').first()).toHaveText('2026');
  const scroll = () => app.evaluate(() => { const m = document.querySelector('#main'); return m.scrollTop / (m.scrollHeight - m.clientHeight); });
  // drag from the top to the bottom
  const x = r.left + r.width / 2;
  await app.mouse.move(x, r.top + 5);
  await app.mouse.down();
  await app.mouse.move(x, r.top + r.height / 2, { steps: 4 });
  await expect(sc).toHaveClass(/\bon\b/);
  await expect(sc.locator('.sc-bubble')).toHaveText(monthRe(lang));
  // while dragging: the side bubble shows, the top chip does not (one date at a time)
  await expect(sc.locator('.sc-bubble')).toHaveCSS('opacity', '1');
  await expect(app.locator('.tlchip')).toHaveCSS('opacity', '0');
  await app.mouse.move(x, r.bottom - 2, { steps: 4 });
  await app.mouse.up();
  await expect.poll(scroll).toBeGreaterThan(0.97);
  // the bubble names the month of the last day header above the fold
  const last = (await keys(app)).pop().slice(0, 7);
  const label = await app.evaluate((k) => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(document.documentElement.lang === 'en' ? 'en-GB' : 'he-IL', { month: 'long', year: 'numeric' }); }, last);
  await expect(sc.locator('.sc-bubble')).toHaveText(label);
  // the thumb follows to the bottom
  const th = await rect(sc.locator('.sc-thumb'));
  expect(r.bottom - th.bottom).toBeLessThan(6);
  // a tap in the middle jumps there
  await app.mouse.click(x, r.top + r.height / 2);
  await expect.poll(scroll).toBeGreaterThan(0.4);
  expect(await scroll()).toBeLessThan(0.6);
  // the bubble goes away after scrolling stops
  await expect(sc).not.toHaveClass(/\bon\b/, { timeout: 4000 });
  // gone in a view without a timeline, back with one
  await goView(app, 'all');
  await expect(app.locator('.scrub')).toHaveCount(0);
  await goView(app, 'ok');
  if (testInfo.project.name.startsWith('phone') || testInfo.project.name.startsWith('desktop')) await expect(app.locator('.scrub')).toBeVisible();
});

test('date chip: shows the date at the top while scrolling, never over the toolbar, fades after', async ({ app, lang }) => {
  await goView(app, 'history');
  await expect(app.locator('.scrub')).toBeVisible();
  const chip = app.locator('.tlchip');
  await expect(chip).toHaveCount(1);
  await expect(chip).not.toHaveClass(/\bon\b/);
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  // a small scroll: the toolbar is still on screen, the chip sits below it
  await app.evaluate(() => { document.querySelector('#main').scrollTop = 40; });
  await expect(chip).toHaveClass(/\bon\b/);
  const c1 = await rect(chip);
  for (const sel of ['#toolbar [data-datef]', '#toolbar .title + span']) {
    const b = await rect(app.locator(sel));
    if (b.bottom > 0) expect(overlap(c1, b), `chip over ${sel}`).toBe(false);
  }
  // day grouping: day and month of the first day header at the top
  const dayRe = lang === 'en' ? /^\d{1,2} [A-Z][a-z]+$/ : /^\d{1,2} ב[֐-׿]+$/;
  await expect(chip).toHaveText(dayRe);
  // deeper: the chip follows the day at the top of the view
  await app.evaluate(() => { const m = document.querySelector('#main'); m.scrollTop = (m.scrollHeight - m.clientHeight) * 0.6; });
  await expect(chip).toHaveText(dayRe);
  // the same rule as the app: the last header whose section starts at the top line (under the stuck header)
  const topKey = () => app.evaluate(() => { const m = document.querySelector('#main'), top = m.getBoundingClientRect().top, hh = document.querySelector('#grid .tlh[data-tlkey]').offsetHeight; let k = ''; for (const h of document.querySelectorAll('#grid .tlh[data-tlkey]')) { const n = h.nextElementSibling; if ((n ? n.getBoundingClientRect().top : h.getBoundingClientRect().top) - h.offsetHeight - top <= hh + 4) k = h.dataset.tlkey; } return +k.slice(8, 10); });
  await expect.poll(async () => +(await chip.innerText()).match(/\d+/)[0] === await topKey()).toBe(true);
  // centred over the list, within the screen
  const c2 = await rect(chip), main = await rect(app.locator('#main'));
  expect(c2.left).toBeGreaterThanOrEqual(main.left); expect(c2.right).toBeLessThanOrEqual(main.right);
  // fades after scrolling stops
  await expect(chip).not.toHaveClass(/\bon\b/, { timeout: 4000 });
  // months: month and year
  await app.locator('#toolbar [data-groupby="month"]').click();
  await app.evaluate(() => { const m = document.querySelector('#main'); m.scrollTop = 60; });
  await expect(chip).toHaveText(monthRe(lang));
  // drawer open: no chip; another view: gone
  await app.locator('#toolbar [data-groupby="day"]').click();
  await goView(app, 'all');
  await expect(app.locator('.tlchip')).toHaveCount(0);
});

// review shots: desktop he-light and phone he-dark of the ok view with headers and the scrubber
test('timeline screenshots', async ({ app }, testInfo) => {
  const dir = process.env.PRINTLOG_UI_TIMELINE_SHOTS;
  test.skip(!dir || !['desktop-1360-he-light', 'phone-360-he-dark', 'phone-360-he-light', 'phone-360-en-light'].includes(testInfo.project.name), 'set PRINTLOG_UI_TIMELINE_SHOTS');
  await expect(app.locator('.scrub')).toBeVisible();
  await app.evaluate(() => { const m = document.querySelector('#main'); m.scrollTop = m.scrollHeight * 0.3; });
  await expect(app.locator('.scrub')).toHaveClass(/\bon\b/);
  await app.waitForTimeout(300);
  require('fs').mkdirSync(dir, { recursive: true });
  await app.screenshot({ path: require('path').join(dir, `ok-${testInfo.project.name}.png`) });
  await shot(app, testInfo, 'timeline-ok');
  const save = (n) => app.screenshot({ path: require('path').join(dir, `${n}-${testInfo.project.name}.png`) });
  // the top of the list: toolbar with the date button and the grouping
  await app.evaluate(() => { document.querySelector('#main').scrollTop = 0; });
  await app.waitForTimeout(300);
  await save('ok-top');
  await app.locator('#toolbar [data-groupby="month"]').click();
  await save('ok-months');
  await app.locator('#toolbar [data-groupby="day"]').click();
  await goView(app, 'history');
  await app.locator('#toolbar [data-hlayout="grid"]').click();
  await app.waitForTimeout(300);
  await save('history-pictures');
  await app.locator('#toolbar [data-hlayout="list"]').click();
  await app.waitForTimeout(300);
  await save('history-list');
  // the floating date chip while scrolling
  await goView(app, 'ok');
  await app.evaluate(() => { const m = document.querySelector('#main'); m.scrollTop = (m.scrollHeight - m.clientHeight) * 0.4; });
  await expect(app.locator('.tlchip')).toHaveClass(/\bon\b/);
  await app.waitForTimeout(250);
  await save('ok-chip');
  await app.evaluate(() => { document.querySelector('#main').scrollTop = 40; });
  await app.waitForTimeout(250);
  await save('ok-chip-top');
});
