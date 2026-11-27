// Guards the checker itself: the sweep must report injected overflow, so a green run means something.
'use strict';
const { test, expect, runSweep } = require('./support/fixtures');

test('sweep self-test: injected layout bugs are reported', async ({ app }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360-he-light', 'one project is enough');
  await app.evaluate(() => {
    const g = document.querySelector('#grid');
    const add = (css, html) => { const d = document.createElement('div'); d.style.cssText = css; d.innerHTML = html; g.appendChild(d); };
    add('width:2000px;height:10px', 'wide');
    add('width:50px;overflow:hidden;white-space:nowrap', '<span>long text cut by its box</span>');
    add('width:50px;overflow:hidden;white-space:nowrap', 'long text cut by itself');
    add('width:50px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis', 'long text with an ellipsis is fine');
  });
  const found = (await runSweep(app)).join('\n');
  expect(found).toMatch(/^SCROLLX .*main#main/m);
  expect(found).toMatch(/^CUT .*long text cut by its box/m);
  expect(found).toMatch(/^CLIP .*long text cut by itself/m);
  expect(found).not.toMatch(/ellipsis is fine/);
});
