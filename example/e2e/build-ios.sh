#!/bin/bash
# Builds the example app for the iOS simulator, with the end-to-end tests in place of the example.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p e2e-output

xcodebuild build \
  -workspace ios/TransparentVideoExample.xcworkspace \
  -scheme TransparentVideoExample \
  -configuration Release \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath ios/build \
  ARCHS="$(uname -m)" ONLY_ACTIVE_ARCH=NO \
  CODE_SIGNING_ALLOWED=NO \
  IPHONEOS_DEPLOYMENT_TARGET=12.0 \
  ENTRY_FILE=e2e/index.js \
  >e2e-output/build.log 2>&1
STATUS=$?

if [ $STATUS -ne 0 ]; then
  echo "The build failed:"
  grep -nE "error:|fatal error|Undefined symbol|not found for architecture|FAILED|failed with" -A 3 e2e-output/build.log | cut -c1-400 | head -150
  tail -30 e2e-output/build.log | cut -c1-400
fi
exit $STATUS
