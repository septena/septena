#!/usr/bin/env bash
#
# report-release.sh — record what one release lane shipped, for the version
# line on septena.app/download.
#
#     scripts/report-release.sh <channel> <platform>...
#     scripts/report-release.sh --version 0.9.6 --build 4189 --date 2026-12-15 TestFlight ios ipados
#
# For each platform it writes <platform>.json:
#     { "platform": "macos", "version": "0.9.6", "build": 4189,
#       "date": "2026-12-15", "channel": "Developer ID" }
# and uploads it to the rolling GitHub release `release-status` (prerelease,
# never Latest; the script makes it when it is missing). One file per
# platform, so lanes that run at the same time never overwrite each other.
# A platform id is a capability ledger platform (registry/capabilities.json).
#
# Without --version and --build, both come from vendor/factory/version.mjs at
# HEAD: run the script from the commit the lane built. --date defaults to
# today (UTC). A platform whose file already holds the same version, build and
# channel is left alone, so a scheduled check can call this on every run.
# After an upload the script starts site-rebuild.yml, which asks septena.app
# to build again (the site's registry watch also picks the change up).
#
# Needs gh with write access to septena/septena. In a workflow: GH_TOKEN set to
# github.token, and the job permissions `contents: write` and `actions: write`.
# A lane calls it after its release succeeded, and a failure here must not
# fail the lane: `scripts/report-release.sh ... || echo "::warning::..."`.
set -euo pipefail

cd "$(dirname "$0")/.."
REPO="${REPORT_RELEASE_REPO:-septena/septena}"
TAG=release-status

die() { echo "report-release: $*" >&2; exit 1; }

VERSION=""
BUILD=""
DATE="$(date -u +%F)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) VERSION="${2:-}"; shift 2 ;;
    --build) BUILD="${2:-}"; shift 2 ;;
    --date) DATE="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    --*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[[ $# -ge 2 ]] || die "usage: report-release.sh [--version X.Y.Z --build N] [--date YYYY-MM-DD] <channel> <platform>..."
CHANNEL="$1"; shift

if [[ -z "$VERSION" && -z "$BUILD" ]]; then
  eval "$(node vendor/factory/version.mjs --env)" || die "vendor/factory/version.mjs failed (shallow clone?)"
  BUILD="$BUILD_NUMBER"
fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]\.[0-9]$ ]] || die "version \"$VERSION\" is not X.Y.Z"
[[ "$BUILD" =~ ^[1-9][0-9]*$ ]] || die "build \"$BUILD\" is not a number"
[[ "$DATE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "date \"$DATE\" is not YYYY-MM-DD"
[[ -n "$CHANNEL" ]] || die "the channel is empty"

PLATFORMS="$(node -p 'require("./registry/capabilities.json").platforms.join(" ")')"
for p in "$@"; do
  [[ " $PLATFORMS " == *" $p "* ]] || die "\"$p\" is not a ledger platform ($PLATFORMS)"
done

if ! gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  # Two lanes can try at once: the second create fails, then the release exists.
  gh release create "$TAG" --repo "$REPO" --target main --prerelease --latest=false \
    --title "Release status" \
    --notes "What each platform shipped last: one JSON file per platform, written by scripts/report-release.sh after each release lane. septena.app/download reads it. Not a release; never mark it Latest." \
    >/dev/null 2>&1 || gh release view "$TAG" --repo "$REPO" >/dev/null || die "cannot make the release $TAG"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
CHANGED=0
for p in "$@"; do
  file="$WORK/$p.json"
  VERSION="$VERSION" BUILD="$BUILD" DATE="$DATE" CHANNEL="$CHANNEL" PLATFORM="$p" node -e '
    const e = process.env;
    process.stdout.write(JSON.stringify({ platform: e.PLATFORM, version: e.VERSION, build: Number(e.BUILD), date: e.DATE, channel: e.CHANNEL }, null, 2) + "\n");
  ' > "$file"
  old="$(gh release download "$TAG" --repo "$REPO" --pattern "$p.json" --output - 2>/dev/null || true)"
  if [[ -n "$old" ]] && OLD="$old" NEW="$(cat "$file")" node -e '
    const a = JSON.parse(process.env.OLD), b = JSON.parse(process.env.NEW);
    process.exit(a.version === b.version && a.build === b.build && a.channel === b.channel ? 0 : 1);
  ' 2>/dev/null; then
    echo "report-release: $p is already $VERSION ($BUILD), $CHANNEL"
    continue
  fi
  gh release upload "$TAG" "$file" --repo "$REPO" --clobber
  echo "report-release: $p $VERSION ($BUILD) $DATE, $CHANNEL"
  CHANGED=1
done

if [[ "$CHANGED" -eq 1 ]]; then
  gh workflow run site-rebuild.yml --repo "$REPO" --ref main >/dev/null 2>&1 \
    && echo "report-release: asked the site to rebuild" \
    || echo "report-release: could not start site-rebuild.yml; the site's registry watch picks the change up" >&2
fi
