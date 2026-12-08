#!/usr/bin/env bash
#
# check-version-wiring.sh — assert every target's Info.plist reads the version
# from the build settings, not a hardcoded literal.
#
# The two bundle keys the app surfaces (Settings ▸ About) MUST be wired to the
# build settings, which come from the one VERSION file and the commit count
# through vendor/factory/version.mjs (standards/versioning.md):
#
#   CFBundleShortVersionString → $(MARKETING_VERSION)
#   CFBundleVersion            → $(CURRENT_PROJECT_VERSION)
#
# It also asserts the version has one source: VERSION is well formed, and
# neither project.yml nor the tracked Config/Base.xcconfig holds a version or
# a build number of its own.
#
# When a plist hardcodes "1.0" / "1" instead, the whole bundle ships the wrong
# version no matter what the config says — and the embedded targets can drift
# out of sync, which fails App Store validation. This guard catches that.
#
# Run standalone, and from scripts/release-macos.sh before an archive:
#
#     scripts/check-version-wiring.sh
#
# Exits non-zero (listing every offending plist) if anything is mis-wired.
set -euo pipefail

cd "$(dirname "$0")/.."

# Every bundle target with a hand-maintained Info.plist. Keep in step with the
# `sources`/`configFiles` targets in project.yml when adding a new target.
PLISTS=(
  Septena/App/Info.plist
  Septena/App/Info-Mac.plist
  ShareExtension/SeptenaShare-Info.plist
  SeptenaWatch/Info.plist
  SeptenaWatchComplication/Info.plist
)

fail=0

node vendor/factory/version.mjs --check >/dev/null || { echo "✗ VERSION is missing or malformed (vendor/factory/version.mjs --check)" >&2; fail=1; }

if grep -qE '^[[:space:]]*(MARKETING_VERSION|CURRENT_PROJECT_VERSION):' project.yml; then
  echo "✗ project.yml sets MARKETING_VERSION or CURRENT_PROJECT_VERSION; they come from VERSION and the commit count" >&2
  fail=1
fi
if grep -qE '^[[:space:]]*(MARKETING_VERSION|CURRENT_PROJECT_VERSION)[[:space:]]*=' Config/Base.xcconfig; then
  echo "✗ Config/Base.xcconfig holds a tracked version or build number; the generated Config/Version.xcconfig holds them" >&2
  fail=1
fi
grep -q '^#include? "Version.xcconfig"' Config/Base.xcconfig \
  || { echo "✗ Config/Base.xcconfig does not include the generated Version.xcconfig" >&2; fail=1; }

for plist in "${PLISTS[@]}"; do
  if [[ ! -f "$plist" ]]; then
    echo "✗ $plist — missing (new target without a plist, or a rename?)" >&2
    fail=1
    continue
  fi

  short="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist" 2>/dev/null || true)"
  build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" 2>/dev/null || true)"

  if [[ "$short" != '$(MARKETING_VERSION)' ]]; then
    echo "✗ $plist — CFBundleShortVersionString is '$short', expected \$(MARKETING_VERSION)" >&2
    fail=1
  fi
  if [[ "$build" != '$(CURRENT_PROJECT_VERSION)' ]]; then
    echo "✗ $plist — CFBundleVersion is '$build', expected \$(CURRENT_PROJECT_VERSION)" >&2
    fail=1
  fi
done

if [[ "$fail" -ne 0 ]]; then
  echo "" >&2
  echo "Version wiring broken. Fix the lines above so the bundle reads" >&2
  echo "MARKETING_VERSION / CURRENT_PROJECT_VERSION from VERSION. See docs/VERSIONING.md." >&2
  exit 1
fi

echo "✓ version wiring OK — all ${#PLISTS[@]} plists read \$(MARKETING_VERSION) / \$(CURRENT_PROJECT_VERSION)"
