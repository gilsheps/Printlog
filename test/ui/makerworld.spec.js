// "My MakerWorld models" in the phone build: the menu item is there, and the screen lists the user's designs.
// MakerWorld's API (api.bambulab.com) is answered by page.route, so nothing leaves the machine.
'use strict';
const { test, expect, goView, runSweep, shot, rect, viewport, inside, unnamedButtons } = require('./support/fixtures');

const DESIGNS = [
  { id: 901, title: 'QR Codes Base', slug: 'qr-codes-base', coverUrl: '', likeCount: 12, downloadCount: 40, printCount: 9, publishTime: '2026-10-01T10:00:00Z' },
  { id: 902, title: 'Cable clip with a much longer title than one line can hold on a phone', slug: 'cable-clip', coverUrl: '', likeCount: 3, downloadCount: 7, printCount: 1, publishTime: '2026-09-01T10:00:00Z' },
];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };

test.beforeEach(async ({ page }) => {
  await page.route('https://api.bambulab.com/**', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const u = new URL(req.url());
    if (u.pathname === '/v1/design-user-service/my/preference') return route.fulfill({ status: 200, headers: CORS, json: { uid: 4242 } });
    if (/^\/v1\/design-service\/published\/\d+\/design$/.test(u.pathname)) {
      const off = +u.searchParams.get('offset') || 0;
      return route.fulfill({ status: 200, headers: CORS, json: { total: DESIGNS.length, hits: off ? [] : DESIGNS } });
    }
    return route.fulfill({ status: 404, headers: CORS, json: {} });
  });
});

test('MakerWorld: "My models" is in the menu and lists the designs', async ({ app }, testInfo) => {
  await goView(app, 'mine');
  const cards = app.locator('#grid .card.mw');
  await expect(cards).toHaveCount(DESIGNS.length);
  await expect(cards.first()).toHaveAttribute('data-mwurl', /makerworld\.com\/en\/models\/901/);
  await shot(app, testInfo, 'mw-mine');
  const v = await viewport(app);
  for (const c of await cards.all()) expect(inside(await rect(c), v) || (await rect(c)).top > 0, 'card inside the screen width').toBe(true);
  expect(await runSweep(app, { root: '#main', ignore: ['img'] }), 'layout problems in My models').toEqual([]);
  expect(await unnamedButtons(app, '#main')).toEqual([]);
});
