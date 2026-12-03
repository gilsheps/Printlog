# PrintLog for Android (phase 1: cloud only)

A [Capacitor](https://capacitorjs.com) 8 wrapper around the desktop UI (`src/` → `dist/shelf.html`).
The plan is in [`docs/MOBILE_PLAN.md`](../docs/MOBILE_PLAN.md). This folder is phase 1.

| Works on the phone | Hidden on the phone (for now) |
|---|---|
| Bambu sign-in (email + code, password, two-step code) | Choosing a models folder (files are copied into the app instead) |
| Print history from Bambu Cloud, covers, filters, success/failed | LAN mode, printer discovery, timelapses |
| Stats and cost (filament + electricity prices) | Camera, alerts |
| 3D view: the model is downloaded from Bambu when a print is opened | Google Drive archive, auto-update |
| MakerWorld "my models" (same code as the desktop, requests over native HTTP) | |
| Live status and the printer screen (Bambu Cloud MQTT over WebSocket, while the app is open) | Background model downloads (nothing runs in the background) |
| Hebrew / English, light / dark | |
| STL / 3MF from the phone: the system file picker, and "Open with" / Share → PrintLog from other apps | |

## How it works

- `build.mjs` builds the desktop renderer (`../build.mjs`) and writes `www/index.html`. It puts the phone's
  `shelfNative` layer (`src/native-mobile.js`) in `<head>`, so it runs before the UI, plus a little CSS that keeps
  the app clear of the status and navigation bars.
- `src/native-mobile.js` implements the `native.*` interface of `app/preload.js`:
  - **HTTP**: Bambu's API sends no CORS headers, so a WebView `fetch` fails. Requests go through `CapacitorHttp`
    (Android's own HTTP stack). The client itself is `app/bambu-cloud.js`, shared with the desktop engine:
    the same Bambu Studio 02.06.00.51 headers, the 350 ms request spacing and the Cloudflare backoff.
  - **Token**: kept by a small native plugin (`android/.../SecureStorePlugin.java`). It is encrypted with an AES key
    that stays in the Android Keystore. The rest of the settings live in `localStorage`, never the token.
  - **Files**: the library's `.shelf` data (`printer-sync.json`, covers, downloaded 3MF models) is a small file
    system in IndexedDB. The paths and the JSON format are the same as on the desktop, so `src/` didn't change.
  - **Models**: from Android 11 a 3MF is streamed by `@capacitor/file-transfer` straight into the app's storage
  (`files/models/`, via `@capacitor/filesystem`) and read back through the WebView's file URL, so large models
  never cross the JS bridge as base64. Android 7–10 (the plugin wants storage permission there) still use the
  in-memory download. On the desktop too, models come only from Bambu for MakerWorld prints; a P2S doesn't
  let its own storage be downloaded.
- **Device files**: the user's STL / 3MF files (every library path outside `.shelf`, e.g. `part.stl`) are real files in
  the app's storage, `files/library/` (Directory.Data), read back through the WebView's file URL like the models.
  `fs.list('')` merges them with the `.shelf` entries from IndexedDB, so the library scan finds them. They come in
  through the native `DeviceFiles` plugin (`android/.../DeviceFilesPlugin.java`): `deviceFiles.pick()` opens the system
  picker (ACTION_OPEN_DOCUMENT, several files), and `deviceFiles.onOpen(cb)` gets files opened or shared from other
  apps (ACTION_VIEW, SEND, SEND_MULTIPLE; STL / 3MF MIME types and `application/octet-stream`, which many file managers
  send for an .stl; the picker shows every type). Only `.stl` / `.3mf` names are kept (`.gcode.3mf` too); each file is copied once on a background
  thread, as `name (2).stl` when the name is taken (a byte-identical file is kept once and comes back as `existed`).
  Results: `{ files, skipped (not STL / 3MF), failed (could not be read) }`. **No storage
  permission**: the picker and the share grant give access to each file. A file that starts the app is kept by the
  plugin until the UI's listener is there, and handed over exactly once. In a desktop browser (development / tests)
  the picker is a hidden `<input type=file id=devicefiles-input>` and the files go to IndexedDB.
- **Demo mode**: "No Bambu account? Look around with demo data" on the sign-in screen (`src/demo.js`). Made-up printers,
  46 prints with covers and small 3D models, and a live status, served inside the app: `nativeFetch` answers every
  `https://demo.printlog.invalid` address itself and the live status gets a WebSocket look-alike, so nothing reaches a
  server. It is there for people without a printer and for app-store review (Bambu's sign-in always e-mails a code, which
  a reviewer can't receive). Signing out in Settings, or signing in to a real account, removes the demo's prints.
- **Live status**: `src/live-mobile.js`, MQTT 3.1.1 over `wss://us.mqtt.bambulab.com:8084/mqtt` (`cn.` for China),
  user `u_<uid>` + the token, with `LiveWatcher` from `app/live.js` (shared with the desktop engine). It runs only
  while the app is in front and stops in the background. The mock (`test/mock-bambu.js`) also serves it at `/mqtt`.
  Headless emulator on the build PC: start it with `-gpu swiftshader_indirect` (without it the emulator quits when the WebView starts).
- **Auto models**: `sync.prefetch` queues model downloads like the desktop, but only while the app is in front and on
  Wi-Fi (`@capacitor/network`; the WebView's `navigator.connection.type` is always "unknown"), Android 11+ only;
  a Cloudflare block pauses it until the next refresh.
- **Phone header**: search, printer pill and settings. Refresh is a pull-down on the list, the theme is in the settings.
- **Sync**: on start, when the app comes back to the front (after 5+ minutes), every few minutes while it is
    open, and on "Refresh". Nothing runs while the app is in the background.
- `src/app.js` checks `native.mobile` and hides what the phone can't do. On narrow screens (the phone, or a
  small desktop window) the logo opens the sidebar as a drawer.

## Build

Android builds run on the Windows build PC (`ssh buildpc`), not on the Mac:

```bash
mobile/pcbuild-android.sh      # → release-android/PrintLog-<version>-android-debug.apk (not in git)
```

It sends the working tree (uncommitted changes too) to `C:\build\Printlog-android`, runs `npm.cmd ci` when a lockfile
changed, the quick tests, the web build, `cap sync` and Gradle, then copies the APK back. If `buildpc` doesn't answer,
it stops with an error and doesn't build locally. The PC has the Android SDK (`%ANDROID_HOME%`, from Android Studio)
and a Temurin JDK 21 in `C:\build\tools\jdk-21`; Android Studio's own JDK 25 is too new for Gradle 8.14.
Emulator on the PC: AVD `Medium_Phone_API_37.0`, headless (`emulator -avd Medium_Phone_API_37.0 -no-window`),
on the Windows Hypervisor Platform; screenshots with `adb exec-out screencap -p`.

By hand (any machine with Node 22, JDK 21 and the Android SDK; platform 36 is downloaded by Gradle):

```bash
npm install                    # in the repo root (esbuild, three…)
npm install --prefix mobile    # Capacitor
cd mobile
npm run apk                    # web build + cap sync + ./gradlew assembleDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Or open `mobile/android` in Android Studio after `npm run sync`.

CI: `.github/workflows/android.yml` runs the same steps on every `v*` tag (and by hand). It keeps the APK as a workflow
artifact, `PrintLog-<version>-android-debug.apk`. It is separate from `build.yml`, so it never blocks a desktop release.
The version comes from the root `package.json` (versionCode `1.1.32` → `10132`).

### Signing (Google Play upload key)

Release builds are signed with the **upload key** (alias `upload`, RSA 2048, valid until 2054, `CN=Gil Sheps`):

- On the build PC: `C:\build\keys\printlog-upload.jks`, with its password in `printlog-upload.txt` next to it
  (folder readable only by the PC's admin account). Backup on the Mac: `~/Keys/printlog/` (mode 600).
  Neither is in git. Losing this key means asking Google for an upload-key reset.
- Certificate SHA-256: `A9:4B:12:65:8D:FD:73:F5:24:4A:7B:CE:A4:E8:32:46:5E:F8:E5:63:4D:2F:0E:11:50:63:E9:69:56:09:18:91`
- `mobile/pcbuild-android.sh --release` builds the signed AAB on the PC (`bundleRelease`) and copies it to
  `release-android/PrintLog-<version>.aab`. Gradle reads the password from the file; it never leaves the PC
  except for the backup. The script refuses an unsigned bundle and a build that points at the mock.
- `android/app/build.gradle` takes the key from environment variables (`ANDROID_KEYSTORE_FILE`,
  `ANDROID_KEYSTORE_PASSWORD` or `ANDROID_KEYSTORE_PASSWORD_FILE`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD[_FILE]`)
  or from `android/keystore.properties` (gitignored: `keystoreFile`, `keystorePassword`/`keystorePasswordFile`,
  `keyAlias`, `keyPassword`). Without them a release build is unsigned; debug builds don't change.
- Google Play re-signs for users with its own app-signing key (Play App Signing).
- CI still builds only the debug APK. Signing in CI would need the key as repository secrets; for now releases are
  built on the PC.

Launcher icons, splash screens and the Play listing graphics come from `build/icon.png`:
`python3 mobile/tools/make_android_assets.py release-android` (needs Pillow).

## Trying it without a Bambu account

`test/mock-bambu.js` is a fake Bambu Cloud with made-up prints, two printers (P2S and A1) and covers:

```bash
PRINTLOG_BAMBU_TEST_BASE=http://localhost:8790 mobile/pcbuild-android.sh   # → release-android/…-MOCK.apk
# then on the PC (C:\build\Printlog-android): the mock, and the emulator's port forward
node mobile\test\mock-bambu.js 8790 phone_stand.3mf     # the 3MF is optional: fixtures/make_fixtures.py
adb reverse tcp:8790 tcp:8790
```

Sign in with any email, "email me a code", code `123456`. The test address is compiled in only when
`PRINTLOG_BAMBU_TEST_BASE` is set. Plain HTTP is allowed only in debug builds, only to `localhost`
(`android/app/src/debug/`).

Screenshots against the mock: [`docs/mobile/`](../docs/mobile/) (first round, Mac emulator) and
[`docs/mobile/buildpc/`](../docs/mobile/buildpc/) (the APK built on the PC, in the PC's headless emulator).

## Tests

- `npm run test:ui` (repo root): Playwright on this phone build against the mock, phone/tablet/desktop sizes, he/en, light/dark ([`test/ui/`](../test/ui/)).
- `npm run test:desktop`: the Electron desktop app ([`test/desktop/`](../test/desktop/)). Required before every release, Android too: `src/` is shared.

## Early checks (from the plan)

- **Bambu API from a phone**: from the emulator, `api.bambulab.com` answers native HTTP with the Bambu Studio headers
  (an unauthenticated request got Bambu's own 401, not a Cloudflare page). A plain WebView `fetch` fails on CORS,
  so native HTTP is required. Real sign-in and history still need a check with a real account on a phone.
- **Cloud MQTT (live status)**: `us.mqtt.bambulab.com:8883` (TLS) is reachable, but a WebView can't open raw TCP.
  The same broker also accepts **MQTT over WebSocket at `wss://us.mqtt.bambulab.com:8084/mqtt`**. A CONNECT with
  fake credentials gets a proper CONNACK "not authorized" (code 5), from the Mac and from inside the app's WebView
  (origin `https://localhost`). So live status in phase 1 probably needs **no native plugin**: the same login as on
  8883 (`u_<uid>` + token) over a WebSocket. Not built yet. First check it with a real token, then decide. The LAN
  (phase 2) still needs a native TLS socket, because the printer only speaks MQTT/TLS on 8883.
- **App size**: debug APK ≈ 4.6 MB. The web bundle (UI + Three.js + 3MF parser) is 1.38 MB, of which the phone's
  native layer is 175 KB (mostly the shared English dictionary). The rest is Capacitor/AndroidX code; a minified
  release build will be smaller. Three.js is not a size problem.
- **H.265 for RTSP cameras**: not checked (phase 2).

## Known gaps / next steps

- The Android **Back** button closes the app instead of closing a dialog or the 3D view (needs `@capacitor/app`'s
  `backButton` event).
- The splash screen and launcher icon are still Capacitor's defaults (`@capacitor/assets` can generate them from
  `build/icon.png`).
- The drawer still shows the "Files" section (all 0 on the phone), and the welcome text mentions "live alerts".
- Not yet tried on a real phone or with a real Bambu account (only the emulator + mock, plus the 401 check above).
