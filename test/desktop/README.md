# Desktop smoke test

Release gate for the Electron app. The renderer (`src/app.js`, `src/template.html`) is shared with the
Android app, so this checks that phone-only changes did not break or hide anything on the desktop.

```
npm run test:desktop        # builds app/renderer, then runs test/desktop/smoke.test.js
DEBUG_DESKTOP=1 npm run test:desktop   # also print the app's main-process output
```

Exit code 0 = pass. Each check prints `PASS` / `FAIL` / `SKIP`; screenshots go to `test/desktop/shots/` (git-ignored).
Takes about 40 seconds. Every run uses a throwaway profile and library in a temp folder (deleted at the end); it never
touches your real PrintLog settings or a real Bambu account.

## What it checks

Run 1: LAN mode, a library made by `fixtures/make_fixtures.py` (JS fallback with STL files only if Python is missing),
and a fake printer (a TLS MQTT broker on `127.0.0.1:8883`):

- the app starts, `window.shelfNative` exists and `native.mobile` is falsy, the phone CSS (`max-width:600px`) is off
- the grid shows model cards; successful / failed / all prints, statistics and all files open without errors
- desktop-only controls are visible: refresh `#rescan`, theme `#theme`, settings, printer pill, folder chip, add files
- live status: the engine connects with the access code, a RUNNING report shows `37%` in the printer pill
  (`app/live.js` LiveWatcher in the desktop engine), the printer screen opens with its camera area, a FINISH report
  writes a `lan-live` print to `.shelf/printer-sync.json`
- settings: `.dhead` close X, mode buttons (`.seg.modes`), LAN printer fields, discovery, notification and alert options,
  open at login / keep running in the background, auto update, folder; `#otheme` sets `data-theme`; save writes
  `config.json`; language he -> en -> he reloads and re-renders
- opening a model shows `#stage` with a canvas and `#dims`; Esc closes it
- duplicates view: a copied fixture file is grouped with its original (only same-size files hashed, hash cached in
  `library.json`), show-in-folder / move-to-trash buttons; the main process refuses hash / show / trash outside the
  user's model files; "Move to trash" names the file, cancel keeps it, confirm moves it (to `PRINTLOG_TRASH_TEST_DIR`,
  a temp folder, never the real trash)
- a narrow 900x700 window keeps the desktop controls and settings
- no `pageerror` in the renderer and no uncaught exception / unhandled rejection in the main process

Run 2: cloud mode against the fake Bambu Cloud (`mobile/test/mock-bambu.js`, through `PRINTLOG_BAMBU_TEST_BASE`):
history import, views, the signed-in settings and the refresh button calling the cloud again.

The window is sized to 1360x860; if the screen is smaller the viewport is emulated at that size (a note is printed).

## Requirements

- Port 8883 free on 127.0.0.1 (otherwise the live-status checks are skipped).
- A certificate for the fake printer: `CERTDIR` with `k.pem` + `c.pem`, or `openssl` on the PATH
  (on Windows Git's `openssl.exe` is also tried). Without one the live-status checks are skipped.

## Not covered

- Live status through Bambu Cloud MQTT: the desktop engine always connects to `us.mqtt.bambulab.com`, so the cloud run
  leaves `cloud.user` out and no MQTT connection is made.
- The camera stream, Google Drive, updates, folder pickers (native dialogs), tray icon and notifications themselves.
