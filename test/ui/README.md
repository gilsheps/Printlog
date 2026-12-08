# UI/UX tests (Playwright)

Layout and usability checks for PrintLog's renderer, run in Chromium against the **phone build**
(`mobile/build.mjs` + `mobile/src/native-mobile.js`) talking to the fake Bambu Cloud
(`mobile/test/mock-bambu.js`). No real account, no device, no Electron.

## Run

```sh
npm run test:ui                                   # everything
npm run test:ui -- --project 'phone-360-he-*'     # one viewport / language
npm run test:ui -- dialogs                        # one spec file
```

`global-setup.js` builds the page into `test/ui/.out/index.html` (with
`PRINTLOG_BAMBU_TEST_BASE` pointing at the local server, never into `mobile/www`), writes a small 3MF,
starts the mock and a same-origin proxy on ports 18791/18792 (`PRINTLOG_UI_PORT` to move them) and
stops both at the end. Screenshots of every view land in `test/ui/shots/<project>/` for a human look;
they are not baselines. Failure traces: `test/ui/.out/results/`.

## Projects

Viewports phone 360x780, 412x915, landscape 915x412, tablet 768x1024, desktop 1360x860; each in
Hebrew (RTL) and English; dark theme on the 360 phone and the desktop. Phones and the tablet use
touch emulation.

## What is checked

| File | Checks |
| --- | --- |
| `layout.spec.js` | no horizontal scroll, nothing off-screen, no cut text on successful prints, history, stats, drawer; theme + direction applied |
| `header.spec.js` | search, printer pill, settings visible and not squeezed; refresh/theme hidden; tap targets >= 32x32; button names |
| `dialogs.spec.js` | settings: fits, close X visible after scrolling, printer rows keep Remove / Printer screen, auto-models label; printer screen fits, tabs inside |
| `model.spec.js` | 3D view: `#dims` on screen and not over the close/prev/next buttons; details panel fits |
| `phone.spec.js` | no pop-up toasts (messages go to the notifications list), pull-to-refresh, no folder message at start (phones only) |
| `notifications.spec.js` | the phone's bell (`#notif`, the printer pill hidden): in the header at every size, order and dot position in RTL/LTR, tap target; on the 360 phone at 390x844: a message gives the red dot and no toast, the list (he/en) clears the dot, ×N for repeats (after the whole sentence, also in RTL), error rows red, newest first, 50 max, Clear all + empty state, Back / backdrop / bell close it, long list scrolls with close + Clear all reachable. Review shots: `PRINTLOG_UI_NOTIF_SHOTS=<dir>` |
| `devicefiles.spec.js` | "Open on MakerWorld" in the print dialog and the model's prints tab (design ids injected into the mock's task list via `page.route`); phone only: Files section + "Add files from the device", empty files view button, picking an STL + a .txt (toasts, listed under "On this device", 3D view), cancel, Open with / Share via `shelfNative.deviceFiles._testOpen` |
| `signin.spec.js` | sign-in screen layout; full e-mail code sign-in; demo mode: sample prints and live status with no request to a server, gone after sign-out (360 phone, he + en) |
| `duplicates.spec.js` | "Duplicates" view: empty at first; two same-content STLs under different names (added via `_testOpen`) form one group with size and date, a same-size file with other bytes does not; sidebar count; no show-in-folder / trash on the phone build; "Open" opens the model |
| `signin-web.spec.js` | "Sign in through the Bambu website" (`native.sync.loginWeb`, faked with `installLoginWeb` / the `loginWeb` fixture option): absent without it (every size) and in settings; on phones: right after Sign in, fits, tap target, no sweep problems, Enter still means Sign in; ok (busy label, region passed, history opens / "signed in as"), error text (he/en, generic fallback), cancelled (no error, button usable, second try works, settings form keeps region + e-mail) |
| `assemble.spec.js` | 3D view "Assemble" mode on a synthetic 3-plate 3MF (two plaques, two slotted stands; served via `page.route`): suggested base and plates, pairing in order, swap, stacking without slots (rotate, height), saved per file and reopened assembled, controls inside the view and off the other buttons, layout sweep, accessible names |
| `timeline.spec.js` | date timeline on successful / failed / all prints: day headers with month headers, days / months / years grouping, date filter (day, month, year, tapped header, chip ×, empty state) with search, history as list or pictures, side scrubber (inline-end side, drag + tap jump, month bubble, hidden after scrolling, gone in other views). Review shots: `PRINTLOG_UI_TIMELINE_SHOTS=<dir>` |
| `sweep-selftest.spec.js` | the layout checker still reports injected overflow |

Every test also fails on any `pageerror` or `console.error` (fixture `errors` in `support/fixtures.js`).

## Adding a check

1. Use the `app` fixture from `support/fixtures.js`: a signed-in page with the mock's 46 prints, in the
   project's language and theme. Helpers: `goView`, `openDrawer`, `runSweep(page, { root, scrollX, ignore })`,
   `rect`, `inside`, `overlap`, `unnamedButtons`, `shot`.
2. Wait on selectors (`expect(...).toBeVisible()`), not timeouts.
3. Limit to some projects with `test.skip(({ device }) => device !== 'phone')` or by `testInfo.project.name`.
4. When an element may legitimately scroll sideways, pass it in `scrollX` instead of loosening the sweep.
