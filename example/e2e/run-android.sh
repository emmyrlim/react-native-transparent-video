#!/bin/bash
# Runs the end-to-end tests on the running Android emulator or the connected device.
# The app must have been built with `ENTRY_FILE=e2e/index.js ./gradlew :app:assembleRelease`.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p e2e-output

adb wait-for-device
adb reverse tcp:8099 tcp:8099
adb install -r android/app/build/outputs/apk/release/app-release.apk || exit 1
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
