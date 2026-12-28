#!/bin/bash
# Runs the end-to-end tests on the running Android emulator or the connected device.
# The app must have been built with `ENTRY_FILE=e2e/index.js ./gradlew :app:assembleRelease`.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p e2e-output

install_app() {
  timeout 60 adb wait-for-device &&
    timeout 30 adb reverse tcp:8099 tcp:8099 &&
    timeout 180 adb install -r android/app/build/outputs/apk/release/app-release.apk
}

# The connection to the emulator hangs at times
for attempt in 1 2 3; do
  install_app && break
  echo "Could not install the app, attempt $attempt"
  if [ "$attempt" -eq 3 ]; then
    exit 1
  fi
  timeout 30 adb kill-server
  sleep 5
done

adb logcat -c
adb logcat -v time >e2e-output/device.log &
LOGCAT=$!

node e2e/server.js android e2e-output
STATUS=$?

kill $LOGCAT
echo "--- Log of the app"
grep -E "AndroidRuntime|FATAL|F/DEBUG|ReactNativeJS|E2E|AlphaMovieView|VideoRender|E/MediaPlayer|OMX|ACodec|CCodec|MediaCodec" e2e-output/device.log |
  grep -v "MediaPlayerService" | tail -${LOG_LINES:-400} | cut -c1-240
exit $STATUS
