#!/usr/bin/env bash
# The macOS core tests need no host application or GUI login.
set -euo pipefail

derived=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/septena-tests.XXXXXXXX")
trap 'rm -rf "$derived"' EXIT
xcodebuild build-for-testing -scheme SeptenaCoreTests -configuration Debug \
  -destination 'platform=macOS' -derivedDataPath "$derived" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=
xcrun xctest "$derived/Build/Products/Debug/SeptenaCoreTests.xctest"
