#!/bin/bash
# Build the Android app on the Windows build PC (ssh host "buildpc"), not on the Mac:
# the debug APK, or with --release the signed AAB for Google Play.
# Sends the working tree as it is now (committed + uncommitted, no ignored files) to
# C:\build\Printlog-android, runs npm ci when a lockfile changed, npm run check (root build + quick tests), the
# mobile web build, cap sync and Gradle, then copies the result back to <repo>/release-android/.
# Usage: mobile/pcbuild-android.sh [--release] [repo dir]
#   --release: bundleRelease, signed with the upload key in C:\build\keys (printlog-upload.jks +
#   printlog-upload.txt, its password). The password stays on the PC: Gradle reads it from the file.
#   PRINTLOG_BAMBU_TEST_BASE=http://localhost:8790 mobile/pcbuild-android.sh   # build against the mock (mobile/README.md)
# PC needs: Node, the Android SDK (ANDROID_HOME) and a JDK 21 in C:\build\tools\jdk-21
# (Gradle 8.14 can't run on Android Studio's bundled JDK 25).
set -euo pipefail
RELEASE=; if [ "${1:-}" = "--release" ]; then RELEASE=1; shift; fi
REPO="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
HOST=buildpc; REMOTE='C:\build\Printlog-android'; JDK='C:\build\tools\jdk-21'
TEST_BASE="${PRINTLOG_BAMBU_TEST_BASE:-}"
KEYS='C:\build\keys'
[ -n "$RELEASE" ] && [ -n "$TEST_BASE" ] && { echo "✗ a release build can't point at the mock (unset PRINTLOG_BAMBU_TEST_BASE)" >&2; exit 2; }
cd "$REPO"
ssh -o ConnectTimeout=15 "$HOST" "exit 0" 2>/dev/null || { echo "✗ $HOST doesn't answer over ssh" >&2; exit 2; }
echo "→ sending $(git rev-parse --abbrev-ref HEAD)@$(git rev-parse --short HEAD) to $HOST:$REMOTE"
# clear old sources, keep installed packages and Gradle's build output (faster next time)
ssh "$HOST" "New-Item -ItemType Directory -Force '$REMOTE' | Out-Null
  Get-ChildItem -Force '$REMOTE' -Exclude node_modules,mobile,.lockhash -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
  Get-ChildItem -Force '$REMOTE\\mobile' -Exclude node_modules,android,.lockhash -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
  Get-ChildItem -Force '$REMOTE\\mobile\\android' -Exclude .gradle,app -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
  Get-ChildItem -Force '$REMOTE\\mobile\\android\\app' -Exclude build -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
  exit 0" # (a fresh folder has nothing to clear)
git ls-files -co --exclude-standard -z | COPYFILE_DISABLE=1 xargs -0 tar --no-xattrs -czf - | ssh "$HOST" "tar -xzf - -C '$REMOTE'"
ssh "$HOST" "cd '$REMOTE'; \$ErrorActionPreference='Stop'
  \$h=(Get-FileHash package-lock.json).Hash
  if (-not (Test-Path node_modules) -or (Get-Content .lockhash -ErrorAction SilentlyContinue) -ne \$h) { npm.cmd ci; if (\$LASTEXITCODE) { exit 1 }; Set-Content .lockhash \$h }
  \$m=(Get-FileHash mobile\\package-lock.json).Hash
  if (-not (Test-Path mobile\\node_modules) -or (Get-Content mobile\\.lockhash -ErrorAction SilentlyContinue) -ne \$m) { npm.cmd ci --prefix mobile; if (\$LASTEXITCODE) { exit 1 }; Set-Content mobile\\.lockhash \$m }
  # the root build first: some unit tests read its output (dist/mcp-server.js)
  npm.cmd run check; if (\$LASTEXITCODE) { exit 1 }
  cd mobile
  \$env:PRINTLOG_BAMBU_TEST_BASE='$TEST_BASE'
  node build.mjs; if (\$LASTEXITCODE) { exit 1 }
  npx.cmd cap sync android; if (\$LASTEXITCODE) { exit 1 }
  cd android
  \$env:JAVA_HOME='$JDK'
  if ('$RELEASE') {
    if (-not (Test-Path '$KEYS\\printlog-upload.jks')) { 'no upload key in $KEYS'; exit 1 }
    \$env:ANDROID_KEYSTORE_FILE='$KEYS\\printlog-upload.jks'; \$env:ANDROID_KEYSTORE_PASSWORD_FILE='$KEYS\\printlog-upload.txt'; \$env:ANDROID_KEY_ALIAS='upload'
    .\\gradlew.bat bundleRelease --console=plain; if (\$LASTEXITCODE) { exit 1 }
    # refuse an unsigned bundle (no signing config found)
    if (-not (cmd /c \"$JDK\\bin\\jarsigner.exe -verify app\\build\\outputs\\bundle\\release\\app-release.aab 2>&1\" | Select-String 'jar verified')) { 'the bundle is not signed'; exit 1 }
  } else {
    .\\gradlew.bat assembleDebug --console=plain; if (\$LASTEXITCODE) { exit 1 }
  }"
mkdir -p release-android
VER=$(node -p "require('./package.json').version")
if [ -n "$RELEASE" ]; then
  OUT="release-android/PrintLog-$VER.aab"
  scp -q "$HOST:C:/build/Printlog-android/mobile/android/app/build/outputs/bundle/release/app-release.aab" "$OUT"
else
  OUT="release-android/PrintLog-$VER-android-debug${TEST_BASE:+-MOCK}.apk"
  scp -q "$HOST:C:/build/Printlog-android/mobile/android/app/build/outputs/apk/debug/app-debug.apk" "$OUT"
fi
echo "✓ $OUT"; ls -lh "$OUT"
