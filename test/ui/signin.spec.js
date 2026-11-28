// The first screen: the sign-in layout on every viewport, and the whole e-mail code sign-in on the small phone.
'use strict';
const { test, expect, runSweep, shot, unnamedButtons, waitReady } = require('./support/fixtures');
const { BASE } = require('./support/env');

test.beforeEach(async ({ context, lang }) => {
  // signed out: only the language is set
  await context.addInitScript((l) => { if (!sessionStorage.getItem('ui-seeded')) { sessionStorage.setItem('ui-seeded', '1'); localStorage.clear(); localStorage.setItem('printlog-cfg', JSON.stringify({ options: { lang: l } })); } }, lang);
});

test('sign-in screen fits the screen', async ({ page }, testInfo) => {
  await page.goto(BASE + '/');
  await expect(page.locator('#welcome #wemail')).toBeVisible();
  await shot(page, testInfo, 'signin');
  expect(await runSweep(page), 'layout problems on the sign-in screen').toEqual([]);
  expect(await unnamedButtons(page)).toEqual([]);
});

test('sign in with an e-mail code, then the history appears', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('phone-360') || testInfo.project.name.endsWith('dark'), 'the flow once per language');
  await page.goto(BASE + '/');
  await page.locator('#wemail').fill('tester@example.com');
  await page.locator('[data-wcode]').click();
  await expect(page.locator('#wcode')).toBeVisible();
  expect(await runSweep(page), 'layout problems on the code step').toEqual([]);
  await page.locator('#wcode').fill('123456');
  await page.locator('[data-wverify]').click();
  await waitReady(page);
  await expect(page.locator('#welcome')).toHaveCount(0);
});

test('demo mode: sample prints with no account and no request to a server', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('phone-360') || testInfo.project.name.endsWith('dark'), 'the flow once per language');
  const sent = [];
  page.on('request', (r) => { const u = r.url(); if (/demo\.printlog\.invalid|\/v1\/|\/mqtt/.test(u)) sent.push(u); });
  await page.goto(BASE + '/');
  await expect(page.locator('[data-wdemo]')).toBeVisible();
  await page.locator('[data-wdemo]').click();
  await waitReady(page);
  await expect(page.locator('#welcome')).toHaveCount(0);
  // the made-up live status arrives too (the first printer is printing)
  await expect(page.locator('#ppill')).toContainText('%', { timeout: 15000 });
  await shot(page, testInfo, 'demo');
  expect(await runSweep(page), 'layout problems in demo mode').toEqual([]);
  expect(sent, 'demo mode must not talk to any server').toEqual([]);
  // the state says it is a demo, and leaving it removes the sample prints
  expect(await page.evaluate(() => window.shelfNative.sync.getState().then((s) => s.cloud && s.cloud.demo))).toBe(true);
  await page.evaluate(() => window.shelfNative.sync.logout());
  await expect(page.locator('.nav-item[data-val="history"] .count')).toHaveText('0', { timeout: 15000 });
});
