#!/bin/bash
#
# Type-checks the iOS sources of the library without building an app.
#
# The sources are checked with the compilers of Xcode against the iOS simulator SDK and the
# headers of the installed version of React Native, which is what they are compiled against
# when the library is installed with CocoaPods.
#
# Requires Xcode, and the dependencies to be installed (`yarn install`).

set -uo pipefail

cd "$(dirname "$0")/.."

REACT_NATIVE="${REACT_NATIVE_PATH:-node_modules/react-native}"
DEPLOYMENT_TARGET="${IOS_DEPLOYMENT_TARGET:-12.0}"

if [ ! -d "$REACT_NATIVE/React" ]; then
  echo "Could not find React Native in $REACT_NATIVE, run \`yarn install\` first" >&2
  exit 1
fi
REACT_NATIVE="$(cd "$REACT_NATIVE" && pwd)"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

# CocoaPods exposes the headers of React-Core flattened, as <React/Header.h>
mkdir -p "$WORK_DIR/include/React"
find "$REACT_NATIVE/React" -name '*.h' -exec ln -sf {} "$WORK_DIR/include/React/" \;

SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
TARGET="$(uname -m)-apple-ios${DEPLOYMENT_TARGET}-simulator"
INCLUDE_REACT="-I$WORK_DIR/include"
INCLUDE_YOGA="-I$REACT_NATIVE/ReactCommon/yoga"

# Runs a compiler, and reports its errors as annotations when running on GitHub Actions
check() {
  local log="$WORK_DIR/output.log"
  local status=0
  "$@" >"$log" 2>&1 || status=$?
  cat "$log"
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    sed -nE 's/^([^:]+):([0-9]+):([0-9]+): error: (.*)$/::error file=\1,line=\2,col=\3::\4/p' "$log" | sort -u
  fi
  return $status
}

failed=0

echo "Type-checking the Objective-C sources"
for file in ios/*.m; do
  check xcrun --sdk iphonesimulator clang -fsyntax-only -fobjc-arc -fmodules \
    -target "$TARGET" -isysroot "$SDK" "$INCLUDE_REACT" "$INCLUDE_YOGA" "$file" || failed=1
done

echo "Type-checking the Swift sources"
check xcrun --sdk iphonesimulator swiftc -typecheck -swift-version 5 \
  -sdk "$SDK" -target "$TARGET" -module-name TransparentVideo \
  -import-objc-header ios/TransparentVideo-Bridging-Header.h \
  -Xcc "$INCLUDE_REACT" -Xcc "$INCLUDE_YOGA" \
  ios/*.swift || failed=1

if [ "$failed" -ne 0 ]; then
  echo "The iOS sources do not compile" >&2
  exit 1
fi
echo "The iOS sources compile"
