// "Sign in through the Bambu website (Google, Apple, Facebook)": shown only when native.sync.loginWeb exists
// (the Android app; not the web build, not the desktop). loginWeb is faked with installLoginWeb (support/fixtures.js):
// ok really signs in to the fake Bambu Cloud, error / cancelled return what the Android plugin would.
'use strict';
const { test, expect, runSweep, shot, rect, viewport, inside, overlap, unnamedButtons, waitReady, installLoginWeb } = require('./support/fixtures');
const { BASE } = require('./support/env');

const T = {
  he: { label: 'כניסה דרך האתר של Bambu (Google, Apple, Facebook)', wait: 'מחכה לאתר של Bambu…', signed: 'מחובר בתור',
    google: 'Google לא מאפשרים להתחבר מתוך אפליקציה. אפשר ללחוץ "שלח לי קוד למייל" עם המייל של חשבון ה-Bambu.' },
  en: { label: 'Sign in through the Bambu website (Google, Apple, Facebook)', wait: 'Waiting for the Bambu website…', signed: 'Signed in as',
    google: 'Google doesn\'t allow signing in from inside an app. Use "Email me a code" with your Bambu account email instead.' },
};
const flowOnce = (testInfo) => !testInfo.project.name.startsWith('phone-360') || testInfo.project.name.endsWith('dark');

// signed out: only the language is set (as in signin.spec.js)
async function signedOut(context, lang) {
  await context.addInitScript((l) => { if (!sessionStorage.getItem('ui-seeded')) { sessionStorage.setItem('ui-seeded', '1'); localStorage.clear(); localStorage.setItem('printlog-cfg', JSON.stringify({ options: { lang: l } })); } }, lang);
}
const lw = (page) => page.evaluate(() => window.__lw);

test.describe('welcome screen', () => {
  test.beforeEach(async ({ context, lang }) => { await signedOut(context, lang); });

  test('no "through the Bambu website" button when loginWeb is missing (web build, every size)', async ({ page }) => {
    await page.goto(BASE + '/');
    await expect(page.locator('#welcome [data-wlogin]')).toBeVisible();
    expect(await page.evaluate(() => typeof window.shelfNative.sync.loginWeb)).toBe('undefined');
    await expect(page.locator('[data-wweb]')).toHaveCount(0);
  });

  test('the button with loginWeb: right after "Sign in", fits the phone, tap target, no layout problems', async ({ page, context, lang, device }, testInfo) => {
    test.skip(device !== 'phone', 'the button is Android only');
    await installLoginWeb(context, { mode: 'ok' });
    await page.goto(BASE + '/');
    const btn = page.locator('#welcome .w2-form [data-wweb]');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveText(T[lang].label);
    await expect(btn.locator('svg')).toHaveCount(1);
    // order: Sign in, this button, then the error line; one of each
    await expect(page.locator('[data-wweb]')).toHaveCount(1);
    expect(await page.evaluate(() => { const b = document.querySelector('[data-wlogin]'); return b.nextElementSibling && b.nextElementSibling.matches('[data-wweb]') && b.nextElementSibling.nextElementSibling.id === 'werr'; })).toBe(true);
    await btn.scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'signin-web');
    const v = await viewport(page);
    const r = await rect(btn), go = await rect(page.locator('[data-wlogin]')), row = await rect(page.locator('#welcome .w2-row'));
    expect(r.height, 'tap target height').toBeGreaterThanOrEqual(34);
    expect(r.width, 'tap target width').toBeGreaterThanOrEqual(34);
    expect(r.left >= -1 && r.right <= v.w + 1, `button inside the screen width [${r.left}..${r.right} of ${v.w}]`).toBe(true);
    // same column as "Sign in", below it, not over it or the region / code row
    expect(Math.abs(r.width - go.width), 'as wide as the Sign in button').toBeLessThanOrEqual(2);
    expect(r.top, 'below Sign in').toBeGreaterThanOrEqual(go.bottom - 1);
    expect(overlap(r, go) || overlap(r, row), 'overlaps Sign in or the region row').toBe(false);
    // the whole label is shown (it may wrap, it must not be cut)
    expect(await btn.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'label cut inside the button').toBe(true);
    expect(await runSweep(page), 'layout problems on the sign-in screen with the website button').toEqual([]);
    expect(await unnamedButtons(page)).toEqual([]);
    // the form still works: Enter in the e-mail field still means "Sign in" (not the website button)
    await page.locator('#wemail').fill('tester@example.com');
    await page.locator('#wemail').press('Enter');
    await expect(page.locator('#werr')).not.toBeEmpty(); // "fill in the password": the normal sign-in ran
    expect(await lw(page).then((w) => w.calls.length)).toBe(0);
    await expect(btn).toHaveText(T[lang].label);
  });

  test('ok: busy label while waiting, the region is passed, then the history opens', async ({ page, context, lang }, testInfo) => {
    test.skip(flowOnce(testInfo), 'the flow once per language');
    await installLoginWeb(context, { mode: 'ok', hold: true });
    await page.goto(BASE + '/');
    await page.locator('#wregion').selectOption('china');
    const btn = page.locator('[data-wweb]');
    await btn.click();
    await expect(btn).toHaveText(T[lang].wait);
    await expect(btn).toBeDisabled();
    await shot(page, testInfo, 'signin-web-waiting');
    expect(await runSweep(page), 'layout problems while waiting').toEqual([]);
    expect((await lw(page)).calls).toEqual([{ region: 'china' }]);
    await page.evaluate(() => window.__lw.release());
    await waitReady(page);
    await expect(page.locator('#welcome')).toHaveCount(0);
    expect(await page.evaluate(() => window.shelfNative.sync.getState().then((s) => s.cloud && s.cloud.loggedIn))).toBe(true);
  });

  test('error: the message is shown under the form and the button is back', async ({ page, context, lang }, testInfo) => {
    test.skip(flowOnce(testInfo), 'the flow once per language');
    await installLoginWeb(context, { mode: 'error', error: T[lang].google });
    await page.goto(BASE + '/');
    const btn = page.locator('[data-wweb]');
    await btn.click();
    await expect(page.locator('#werr')).toHaveText(T[lang].google);
    await expect(btn).toBeEnabled();
    await expect(btn).toHaveText(T[lang].label);
    await expect(btn.locator('svg')).toHaveCount(1);
    await expect(page.locator('#welcome')).toBeVisible();
    expect((await lw(page)).calls).toEqual([{ region: 'global' }]);
    await page.locator('#werr').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'signin-web-error');
    expect(await runSweep(page), 'layout problems with the error shown').toEqual([]);
  });

  test('error with no text: the generic "sign-in failed"', async ({ page, context, lang }, testInfo) => {
    test.skip(flowOnce(testInfo), 'the flow once per language');
    await installLoginWeb(context, { mode: 'error', error: '' });
    await page.goto(BASE + '/');
    await page.locator('[data-wweb]').click();
    await expect(page.locator('#werr')).toHaveText(lang === 'he' ? 'ההתחברות נכשלה' : 'Sign-in failed');
  });

  test('cancelled: no error, the button works again, a second try can sign in', async ({ page, context, lang }, testInfo) => {
    test.skip(flowOnce(testInfo), 'the flow once per language');
    await installLoginWeb(context, { mode: 'cancelled' });
    await page.goto(BASE + '/');
    // an old error is cleared by the click
    await page.locator('[data-wlogin]').click();
    await expect(page.locator('#werr')).not.toBeEmpty();
    const btn = page.locator('[data-wweb]');
    await btn.click();
    await expect.poll(async () => (await lw(page)).calls.length).toBe(1);
    await expect(btn).toBeEnabled();
    await expect(btn).toHaveText(T[lang].label);
    await expect(page.locator('#werr')).toBeEmpty();
    await expect(page.locator('#welcome')).toBeVisible();
    await page.evaluate(() => { window.__lw.mode = 'ok'; });
    await btn.click();
    await waitReady(page);
    expect((await lw(page)).calls.length).toBe(2);
  });
});

test.describe('settings dialog (signed out)', () => {
  test.skip(({ device }) => device !== 'phone', 'the button is Android only');

  async function openSignedOutSettings(app) {
    await app.locator('#settings').click();
    const box = app.locator('.box.settings');
    await expect(box).toBeVisible();
    await box.locator('[data-logout]').click();
    await expect(box.locator('[data-logincode]')).toBeVisible();
    return box;
  }

  test.describe('without loginWeb', () => {
    test('no website button next to "Email me a code"', async ({ app }) => {
      const box = await openSignedOutSettings(app);
      await expect(box.locator('[data-loginweb]')).toHaveCount(0);
    });
  });

  test.describe('with loginWeb', () => {
    test.use({ loginWeb: { mode: 'ok', hold: true } });

    test('the button: below the code hint, fits, tap target, no layout problems', async ({ app, lang }, testInfo) => {
      const box = await openSignedOutSettings(app);
      const btn = box.locator('[data-loginweb]');
      await expect(btn).toHaveCount(1);
      await btn.scrollIntoViewIfNeeded();
      await expect(btn).toBeVisible();
      await expect(btn).toHaveText(T[lang].label);
      expect(await btn.evaluate((b) => { const hint = document.querySelector('.settings [data-logincode]').parentElement; return hint.nextElementSibling === b.parentElement && b.parentElement.classList.contains('full'); })).toBe(true);
      await shot(app, testInfo, 'settings-signin-web');
      const v = await viewport(app);
      const r = await rect(btn), b = await rect(box);
      expect(r.height, 'tap target height').toBeGreaterThanOrEqual(34);
      expect(r.left >= b.left - 1 && r.right <= b.right + 1 && inside({ ...r, top: 0, bottom: 0 }, v), `button inside the dialog [${r.left}..${r.right}], box [${b.left}..${b.right}]`).toBe(true);
      expect(await btn.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'label cut inside the button').toBe(true);
      expect(await runSweep(app, { root: '.dialog' }), 'layout problems in settings with the website button').toEqual([]);
      expect(await unnamedButtons(app, '.dialog')).toEqual([]);
    });

    test('ok: waiting label, the region is passed, then "signed in as"', async ({ app, lang }, testInfo) => {
      test.skip(flowOnce(testInfo), 'the flow once per language');
      const box = await openSignedOutSettings(app);
      await box.locator('#lregion').selectOption('china');
      const btn = box.locator('[data-loginweb]');
      await btn.click();
      await expect(btn).toHaveText(T[lang].wait);
      await expect(btn).toBeDisabled();
      expect((await lw(app)).calls).toEqual([{ region: 'china' }]);
      await app.evaluate(() => window.__lw.release());
      await expect(box.locator('.acct', { hasText: T[lang].signed })).toBeVisible({ timeout: 15000 });
      await expect(box.locator('[data-loginweb]')).toHaveCount(0);
      await expect(box.locator('.notice')).toHaveCount(0);
    });

    test('error: the message in a notice, the button back', async ({ app, lang }, testInfo) => {
      test.skip(flowOnce(testInfo), 'the flow once per language');
      await app.evaluate((e) => { window.__lw.mode = 'error'; window.__lw.error = e; window.__lw.hold = false; }, T[lang].google);
      const box = await openSignedOutSettings(app);
      await box.locator('[data-loginweb]').click();
      await expect(box.locator('.notice', { hasText: T[lang].google })).toBeVisible();
      const btn = box.locator('[data-loginweb]');
      await expect(btn).toBeEnabled();
      await expect(btn).toHaveText(T[lang].label);
      await box.locator('.notice').scrollIntoViewIfNeeded();
      await shot(app, testInfo, 'settings-signin-web-error');
      expect(await runSweep(app, { root: '.dialog' }), 'layout problems with the error notice').toEqual([]);
    });

    test('cancelled: no notice, the button usable again, the chosen region kept', async ({ app, lang }, testInfo) => {
      test.skip(flowOnce(testInfo), 'the flow once per language');
      await app.evaluate(() => { window.__lw.mode = 'cancelled'; window.__lw.hold = false; });
      const box = await openSignedOutSettings(app);
      await box.locator('#lemail').fill('other@example.com');
      await box.locator('#lregion').selectOption('china');
      await box.locator('[data-loginweb]').click();
      await expect.poll(async () => (await lw(app)).calls.length).toBe(1);
      const btn = box.locator('[data-loginweb]');
      await expect(btn).toBeEnabled();
      await expect(btn).toHaveText(T[lang].label);
      await expect(box.locator('.notice')).toHaveCount(0);
      await expect(box.locator('.acct', { hasText: T[lang].signed })).toHaveCount(0);
      // Cancel should leave the form as it was (app bug when this fails: draw() rebuilds it from the saved state)
      await expect.soft(box.locator('#lregion'), 'the region the user picked is still selected after Cancel').toHaveValue('china');
      await expect.soft(box.locator('#lemail'), 'the e-mail the user typed is still there after Cancel').toHaveValue('other@example.com');
    });
  });
});
