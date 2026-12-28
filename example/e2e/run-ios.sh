#!/bin/bash
# Runs the end-to-end tests on an iOS simulator. The app must have been built with build-ios.sh.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p e2e-output

if ! xcrun simctl list devices booted | grep -q Booted; then
  DEVICE=$(xcrun simctl list devices available | grep -E "iPhone" | head -1 | grep -oE "[0-9A-F-]{36}")
  xcrun simctl boot "$DEVICE"
  xcrun simctl bootstatus "$DEVICE" -b
fi
xcrun simctl list devices booted
xcrun simctl install booted ios/build/Build/Products/Release-iphonesimulator/TransparentVideoExample.app || exit 1
xcrun simctl spawn booted log stream --style compact \
  --predicate 'process == "TransparentVideoExample"' >e2e-output/device.log 2>&1 &
LOG=$!

node e2e/server.js ios e2e-output
STATUS=$?

kill $LOG
rm -f e2e-output/.screenshot.png
echo "--- Log of the app"
grep -E "TransparentVideo error|Video composition error|Terminating app|Fatal error|com.facebook.react.log" e2e-output/device.log | tail -${LOG_LINES:-60} | cut -c1-300
find ~/Library/Logs/DiagnosticReports -name 'TransparentVideoExample*' 2>/dev/null | while read -r report; do
  echo "--- $report"
  cp "$report" e2e-output/
  head -c 3000 "$report"
done
exit $STATUS
