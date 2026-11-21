# PrintLog for Android (phase 1: cloud only)

A [Capacitor](https://capacitorjs.com) 8 wrapper around the desktop UI (`src/` → `dist/shelf.html`).
The plan is in [`docs/MOBILE_PLAN.md`](../docs/MOBILE_PLAN.md). This folder is phase 1.

| Works on the phone | Hidden on the phone (for now) |
|---|---|
| Bambu sign-in (email + code, password, two-step code) | Choosing a models folder, adding files |
| Print history from Bambu Cloud, covers, filters, success/failed | LAN mode, printer discovery, timelapses |
| Stats and cost (filament + electricity prices) | Camera, live status, the printer screen, alerts |
| 3D view: the model is downloaded from Bambu when a print is opened | Google Drive archive, MakerWorld "my models", auto-update |
| Hebrew / English, light / dark | Background model downloads (nothing runs in the background) |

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
  - **Sync**: on start, when the app comes back to the front (after 5+ minutes), every few minutes while it is
    open, and on "Refresh". Nothing runs while the app is in the background.
- `src/app.js` checks `native.mobile` and hides what the phone can't do. On narrow screens (the phone, or a
  small desktop window) the logo opens the sidebar as a drawer.

## Build

Needs Node 22, JDK 21 and the Android SDK (platform 36 is downloaded by Gradle).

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

### Signing (not done yet)

The CI APK is a **debug** build. It installs fine, but it is signed with a throwaway key, so every CI build has a different
key and Android won't update over it. For releases on GitHub or Google Play:

1. Create one upload key, once, and keep it safe (losing it means users must uninstall to update):
   `keytool -genkeypair -v -keystore printlog.jks -alias printlog -keyalg RSA -keysize 4096 -validity 10000`
2. Add repository secrets: `ANDROID_KEYSTORE_B64` (`base64 -i printlog.jks`), `ANDROID_KEYSTORE_PASSWORD`,
   `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
3. Add a `signingConfigs.release` to `android/app/build.gradle` that reads them from the environment. Switch the
   workflow to `assembleRelease` (or `bundleRelease` for Play), and attach the APK to the GitHub Release.
4. Google Play: a $25 one-time developer account; Play App Signing re-signs with Google's key.

## Trying it without a Bambu account

`test/mock-bambu.js` is a fake Bambu Cloud with made-up prints, two printers (P2S and A1) and covers:

```bash
python3 fixtures/make_fixtures.py /tmp/fx                 # optional: a 3MF for the "Phone stand" prints
node mobile/test/mock-bambu.js 8790 /tmp/fx/phone_stand.3mf
cd mobile && PRINTLOG_BAMBU_TEST_BASE=http://localhost:8790 npm run apk
adb reverse tcp:8790 tcp:8790
```

Sign in with any email, "email me a code", code `123456`. The test address is compiled in only when
`PRINTLOG_BAMBU_TEST_BASE` is set. Plain HTTP is allowed only in debug builds, only to `localhost`
(`android/app/src/debug/`).

Screenshots from the emulator (Pixel 7, Android 17), against the mock: [`docs/mobile/`](../docs/mobile/).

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
