#!/usr/bin/env bash
#
# cut-release.sh — the one release cut (standards/versioning.md section 5).
# Gives the waiting changelog updates a version, checks the commit is green,
# builds and publishes it on every platform under one tag vX.Y.Z.
#
#     scripts/cut-release.sh                      # dry run: says what would ship, changes nothing
#     scripts/cut-release.sh --ship               # do it
#     scripts/cut-release.sh --ship --version 1.0.0   # mz names a higher version (the launch)
#     scripts/cut-release.sh --ship --allow-red   # emergency: ship a commit that is not green
#     scripts/cut-release.sh --ship --only android      # retry one step: mac | android | testflight | linux | windows
#
# Only mz runs this, on mz-mini (signing material). Never in CI, never an agent
# unless mz says so in that conversation (AGENTS.md, Release).
#
# Steps:
#   0. Assign the version. Waiting updates (no version) on origin/main get the
#      next odometer step: VERSION, `changelog.mjs --stamp`, one commit
#      `chore: release X.Y.Z` on a wt/release-X.Y.Z branch, a pull request
#      (main refuses pushes), wait for its checks, squash merge.
#   1. Check the release commit is green (release.json requiredChecks).
#   2. Mac: scripts/release-macos.sh --publish builds, signs, notarizes, tags
#      vX.Y.Z (only after the build passed) and publishes the GitHub release.
#   3. Android: dispatches android-release.yml on the tag; it adds the APK to
#      the release.
#   4. TestFlight: dispatches testflight-ios.yml and testflight-macos.yml for
#      the release commit.
#   5. Linux: dispatches linux-release.yml on the tag. It publishes linux-vX.Y.Z,
#      moves linux-latest and pushes the AUR package (docs/RELEASING-LINUX.md).
#   6. Windows: dispatches windows-release.yml on the tag. It publishes
#      windows-vX.Y.Z and moves windows-latest (docs/RELEASING-WINDOWS.md).
#
# Rerunnable. A release commit with no tag ships on the next run. A tag with a
# finished release and no waiting updates stops with exit 0. Exit 3: a
# credential or tool is missing; nothing was changed.
#
# It works in a throwaway worktree at origin/main, so this checkout can be dirty.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
REPO=septena/septena
# Test hook for a dry run before main has the tool: CUT_BASE=HEAD scripts/cut-release.sh
BASE="${CUT_BASE:-origin/main}"

die() { echo "error: $*" >&2; exit 1; }

[[ -z "${CI:-}${GITHUB_ACTIONS:-}" ]] || die "the release cut never runs in CI"

SHIP=0
ALLOW_RED=0
NAMED=""
ONLY=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ship) SHIP=1 ;;
    --dry-run) SHIP=0 ;;
    --allow-red) ALLOW_RED=1 ;;
    --version) NAMED="${2:-}"; [[ -n "$NAMED" ]] || die "--version needs X.Y.Z"; shift ;;
    --only) ONLY="${2:-}"; [[ "$ONLY" =~ ^(mac|android|testflight|linux|windows)$ ]] || die "--only takes mac, android, testflight, linux or windows"; shift ;;
    -h|--help) sed -n '2,35p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
  shift
done

for tool in git gh node xcodegen; do
  command -v "$tool" >/dev/null || { echo "error: $tool is required" >&2; exit 3; }
done
gh auth status >/dev/null 2>&1 || { echo "error: gh is not logged in" >&2; exit 3; }

git fetch --quiet --tags origin main
WT=""
cleanup() { [[ -z "$WT" ]] || git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true; }
trap cleanup EXIT
new_worktree() {
  cleanup
  WT="$(mktemp -d -t septena-release.XXXXXX)"
  git -C "$ROOT" worktree add --quiet --detach "$WT" "$1"
}

# Preflight: signing material and tools, before step 0 changes anything.
new_worktree "$BASE"
if [[ -x "$WT/scripts/release-macos.sh" ]] && "$WT/scripts/release-macos.sh" --help 2>&1 | grep -q -- '--preflight'; then
  (cd "$WT" && scripts/release-macos.sh --preflight) || { echo "error: this Mac cannot ship a release yet" >&2; exit 3; }
fi

CURRENT="$(git show "$BASE:VERSION" | tr -d '[:space:]')"
TAG="v$CURRENT"

# Step 0. The waiting updates are the ones with no version on origin/main.
WAITING=0
if (cd "$WT" && node vendor/factory/changelog.mjs --notes next >/dev/null 2>&1); then WAITING=1; fi

if [[ "$ONLY" != "" ]]; then
  git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || die "$TAG does not exist; run the whole cut first"
  NEXT="$CURRENT"
  REF="$TAG"
  if [[ "$SHIP" -eq 0 ]]; then
    echo "Dry run. Would run only the $ONLY step for $TAG. Nothing changed. Run with --ship to do it."
    exit 0
  fi
elif [[ "$WAITING" -eq 1 ]]; then
  if [[ -n "$NAMED" ]]; then
    NEXT="$NAMED"
    (cd "$WT" && node vendor/factory/version.mjs --check "$NEXT") || die "$NEXT is not a valid version higher than $CURRENT"
  else
    NEXT="$(cd "$WT" && node vendor/factory/version.mjs --next)"
  fi
  COUNT="$(cd "$WT" && node vendor/factory/changelog.mjs --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).filter(u=>!u.version).length))')"
  if [[ "$SHIP" -eq 0 ]]; then
    echo "Dry run. $COUNT waiting update(s). Would release $CURRENT -> $NEXT:"
    echo "  0. commit 'chore: release $NEXT' (VERSION, changelog/updates) on wt/release-$NEXT, open a PR, wait for checks, squash merge"
    echo "  1. check the release commit is green (release.json requiredChecks)"
    echo "  2. scripts/release-macos.sh --publish: build, sign, notarize, tag v$NEXT, GitHub release"
    echo "  3. android-release.yml on v$NEXT"
    echo "  4. testflight-ios.yml and testflight-macos.yml for the release commit"
    echo "  5. linux-release.yml on v$NEXT"
    echo "  6. windows-release.yml on v$NEXT"
    echo "Nothing changed. Run with --ship to do it."
    exit 0
  fi
  BRANCH="wt/release-$NEXT"
  git -C "$ROOT" show-ref --verify --quiet "refs/remotes/origin/$BRANCH" && die "$BRANCH already exists on origin"
  git -C "$WT" checkout --quiet -b "$BRANCH"
  printf '%s\n' "$NEXT" > "$WT/VERSION"
  (cd "$WT" && node vendor/factory/changelog.mjs --stamp "$NEXT" && node vendor/factory/changelog.mjs --check >/dev/null)
  git -C "$WT" add VERSION changelog/updates
  # SEPTENA_RELEASE lets .githooks/pre-commit accept a VERSION change: this is
  # the one commit allowed to make it.
  SEPTENA_RELEASE=1 git -C "$WT" commit --quiet -m "chore: release $NEXT"
  git -C "$WT" push --quiet origin "$BRANCH"
  PR="$(gh pr create --repo "$REPO" --head "$BRANCH" --base main --title "chore: release $NEXT" \
    --body "The release cut gives the waiting changelog updates the version $NEXT. Opened by scripts/cut-release.sh.")"
  echo "Opened $PR. Waiting for its checks."
  HEAD_SHA="$(git -C "$WT" rev-parse HEAD)"
  GREEN=0
  for _ in $(seq 1 120); do
    if (cd "$WT" && node vendor/factory/version.mjs --green "$HEAD_SHA" >/dev/null 2>&1); then GREEN=1; break; fi
    sleep 30
  done
  if [[ "$GREEN" -ne 1 && "$ALLOW_RED" -ne 1 ]]; then
    die "the release commit ${HEAD_SHA:0:8} did not go green in an hour. Fix it on $BRANCH, then run again: $PR"
  fi
  gh pr merge "$PR" --repo "$REPO" --squash --subject "chore: release $NEXT" --body "" || die "could not merge $PR"
  git -C "$ROOT" fetch --quiet --tags origin main
  CURRENT="$NEXT"
  TAG="v$CURRENT"
  REF="$(git -C "$ROOT" log -1 --format=%H origin/main -- VERSION)"
else
  # No waiting updates: a VERSION with no release yet ships as it is (a rerun).
  if git -C "$ROOT" rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
    echo "$TAG is already released and no update waits in changelog/updates, so there is nothing to ship."
    exit 0
  fi
  NEXT="$CURRENT"
  REF="$(git -C "$ROOT" log -1 --format=%H origin/main -- VERSION)"
  [[ "$(git -C "$ROOT" log -1 --format=%s "$REF")" == "chore: release $CURRENT"* ]] \
    || die "VERSION $CURRENT was not set by a release commit and no update waits. Nothing to cut."
  if [[ "$SHIP" -eq 0 ]]; then
    echo "Dry run. $TAG has no release yet. Would ship ${REF:0:8} (chore: release $CURRENT) on every platform. Nothing changed."
    exit 0
  fi
fi

SHA="$(git -C "$ROOT" rev-parse "$REF^{commit}")"

# Step 1. A red commit does not ship. A tag that exists was cut after it passed.
if [[ "$ONLY" == "" ]]; then
  git -C "$ROOT" rev-parse -q --verify "refs/tags/$TAG" >/dev/null || {
    if GREEN="$(cd "$ROOT" && node vendor/factory/version.mjs --green "$SHA")"; then
      echo "$GREEN"
    elif [[ "$ALLOW_RED" -eq 1 ]]; then
      echo "WARNING: $GREEN" >&2
      echo "WARNING: shipping ${SHA:0:8} anyway because of --allow-red." >&2
    else
      die "${SHA:0:8} is not shippable: $GREEN. Wait for main to go green, or pass --allow-red in an emergency."
    fi
  }
fi

echo "Will ship Septena $CURRENT from ${SHA:0:8}."
FAILED=()

# Step 2. The Mac. release-macos.sh tags only after the build passed.
if [[ "$ONLY" == "" || "$ONLY" == "mac" ]]; then
  if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
    echo "$TAG already has a GitHub release; skipping the Mac."
  else
    new_worktree "$SHA"
    RED=(); [[ "$ALLOW_RED" -eq 1 ]] && RED=(--allow-red)
    (cd "$WT" && scripts/release-macos.sh --publish ${RED[@]+"${RED[@]}"}) || die "the Mac did not ship. Nothing else ran. Fix what failed above and run again."
  fi
fi

# Step 3. Android: one workflow run on the tag adds the APK to the release.
if [[ "$ONLY" == "" || "$ONLY" == "android" ]]; then
  gh workflow run android-release.yml --repo "$REPO" --ref "$TAG" || FAILED+=(android)
fi

# Step 4. TestFlight, for this commit and not whatever main has become.
if [[ "$ONLY" == "" || "$ONLY" == "testflight" ]]; then
  gh workflow run testflight-ios.yml --repo "$REPO" --ref main -f release_sha="$SHA" || FAILED+=(testflight)
  gh workflow run testflight-macos.yml --repo "$REPO" --ref main -f release_sha="$SHA" || FAILED+=(testflight)
fi

# Step 5. Linux: one workflow run on the tag publishes linux-vX.Y.Z and the AUR package.
if [[ "$ONLY" == "" || "$ONLY" == "linux" ]]; then
  gh workflow run linux-release.yml --repo "$REPO" --ref "$TAG" || FAILED+=(linux)
fi

# Step 6. Windows: one workflow run on the tag publishes windows-vX.Y.Z and moves windows-latest.
if [[ "$ONLY" == "" || "$ONLY" == "windows" ]]; then
  gh workflow run windows-release.yml --repo "$REPO" --ref "$TAG" || FAILED+=(windows)
fi

if [[ "${#FAILED[@]}" -gt 0 ]]; then
  echo "Shipped the Mac. These did not start: ${FAILED[*]}. Retry one: scripts/cut-release.sh --ship --only <android|testflight|linux|windows>" >&2
  exit 1
fi
echo "Shipped Septena $CURRENT: https://github.com/$REPO/releases/tag/$TAG"
echo "Android, TestFlight, Linux and Windows run on GitHub now; check the Actions tab."
