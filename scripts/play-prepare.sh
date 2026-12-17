#!/usr/bin/env bash
# What Septena adds to the house Play release (.github/workflows/android-release.yml):
# the release notes. Play's "What's new" comes from changelog/updates/ (house
# changelog tool): the Android updates since the release before VERSION (a run
# from main after the cut still reaches back past its own tag), at most 500
# characters. A release without an Android update stops here.
set -euo pipefail
PREVIOUS="$(git describe --tags --match 'v*' --exclude "v$(tr -d '[:space:]' < VERSION)" --abbrev=0 HEAD^ 2>/dev/null || true)"
SINCE=""
[[ -z "$PREVIOUS" ]] || SINCE="$(git log -1 --format=%cs "$PREVIOUS")"
node tools/changelog.mjs --notes-since "$SINCE" --platform android --plain --max 500 \
  > "$PLAY_NOTES_DIR/en-US.txt"
cat "$PLAY_NOTES_DIR/en-US.txt"
