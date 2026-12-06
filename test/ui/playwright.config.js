// Playwright UI/UX suite for PrintLog's renderer (phone build, fake Bambu Cloud). See test/ui/README.md.
'use strict';
const { defineConfig } = require('@playwright/test');

const VIEWPORTS = {
  'phone-360': { device: 'phone', viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  'phone-412': { device: 'phone', viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  'phone-land': { device: 'phone', viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  'tablet-768': { device: 'tablet', viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  'desktop-1360': { device: 'desktop', viewport: { width: 1360, height: 860 }, hasTouch: false, isMobile: false },
};

// every viewport in Hebrew (RTL, default) and English, light theme; dark theme on the small phone and the desktop
const projects = [];
for (const [vp, use] of Object.entries(VIEWPORTS)) {
  for (const lang of ['he', 'en']) {
    projects.push({ name: `${vp}-${lang}-light`, use: { ...use, lang, theme: 'light', colorScheme: 'light' } });
    if (vp === 'phone-360' || vp === 'desktop-1360') projects.push({ name: `${vp}-${lang}-dark`, use: { ...use, lang, theme: 'dark', colorScheme: 'dark' } });
  }
}

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '*.spec.js',
  globalSetup: require.resolve('./global-setup.js'),
  outputDir: require('path').join(require('./support/env').OUT, 'results'),
  fullyParallel: true,
  workers: process.env.CI ? 2 : '50%',
  timeout: 30000,
  expect: { timeout: 7000 },
  retries: 0,
  reporter: [['list']],
  use: {
    browserName: 'chromium',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    reducedMotion: 'reduce',
    locale: 'en-US',
  },
  projects,
});
