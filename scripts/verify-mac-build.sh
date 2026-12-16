#!/usr/bin/env bash
# The local Mac build of the gate (scripts/verify, area apple). The committed
# Septena.xcodeproj lags behind new Swift files, so this generates it first, as
# CI does, builds without signing, then restores the tracked project file so the
# working tree stays clean. Runs on the mini directly or through remote-build.
set -u
cd "$(dirname "$0")/.."
rc=0
if xcodegen generate >/dev/null \
  && node vendor/factory/version.mjs --xcconfig Config/Version.xcconfig \
  && SEPTENA_NO_SIGNING=1 scripts/build.sh SeptenaMac platform=macOS Debug; then
  rc=0
else
  rc=$?
fi
git checkout -- Septena.xcodeproj 2>/dev/null || true
exit "$rc"
