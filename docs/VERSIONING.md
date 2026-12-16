---
verified: 2026-12-05
owns:
  - Config/Base.xcconfig
  - scripts/build.sh
  - scripts/stamp-built-plist.sh
  - scripts/check-version-wiring.sh
  - android/app/build.gradle.kts
---

# Versioning & changelog

How Septena numbers its releases and where its release notes come from. The
short version lives in `AGENTS.md`; this is the full reference. The rules are
the house standard,
[factory `standards/versioning.md`](https://github.com/michellzappa/factory/blob/main/standards/versioning.md).
Septena's differences are in the factory's `targets/septena.md`.

## The two numbers

| Number | Info.plist key / Android | Source | Who sets it |
| --- | --- | --- | --- |
| **Version** | `CFBundleShortVersionString`, `versionName` | the `VERSION` file at the repo root | only the release cut, in `chore: release X.Y.Z` |
| **Build number** | `CFBundleVersion`, `versionCode` | `git rev-list --count HEAD` | nobody; it counts commits |

One tool reads both: `node vendor/factory/version.mjs` (vendored from the
factory with `node ~/Dev/factory/tools/sync.mjs .`; never edit it). It prints
`X.Y.Z+N`, refuses a shallow clone and a malformed `VERSION`. Nothing else
reads `VERSION` or counts commits. Flags used here: `--env` (the stamp phase,
the release script, workflows), `--xcconfig` (Xcode), `--gradle` (Android),
`--check` and `--next` (the cut and the hook), `--green <sha>` (the cut).

**Format.** `MAJOR.MINOR.PATCH`, one digit each for minor and patch. A release
is one step of the odometer: `0.9.8` to `0.9.9` to `0.10.0` is not allowed, it
is `0.9.9` to `1.0.0`. The version counts releases; it does not judge the size
of a change. mz names a higher version for one release with
`scripts/cut-release.sh --version 1.0.0` (the public App Store launch).
Between releases `VERSION` holds the last released version.

## How each platform reads it

- **Apple.** Every target's `Info.plist` holds `$(MARKETING_VERSION)` and
  `$(CURRENT_PROJECT_VERSION)`. `project.yml` sets neither, and the tracked
  `Config/Base.xcconfig` holds no number. `Config/Base.xcconfig` includes the
  gitignored `Config/Version.xcconfig`, which `scripts/build.sh` writes
  (`version.mjs --xcconfig Config/Version.xcconfig`). Every bundle target also
  runs `scripts/stamp-built-plist.sh` as its last build phase (project.yml
  `postBuildScripts`): it writes the version and the build number into the BUILT
  `Info.plist` before code signing, so a build with no generated xcconfig is
  still right, and the app and its extensions always match (App Store validation
  refuses an archive where they differ). It edits no tracked file. A build that
  passes `MARKETING_VERSION` on the command line (the device build's `0.999.N`)
  keeps it. **A new bundle target needs the same `postBuildScripts` entry and
  its plist in `scripts/check-version-wiring.sh`.**
- **Android.** `android/app/build.gradle.kts` runs `version.mjs --gradle` for
  `versionName` and `versionCode`. It needs `node` and a full clone.
- **CI.** Every checkout that builds a number uses `fetch-depth: 0`.
- **Web.** `X-Septena-Version` still counts commits in `web/next.config.ts`
  (not migrated to the tool yet).

`scripts/check-version-wiring.sh` fails when a plist hardcodes a version,
when `project.yml` or the tracked xcconfig holds a number, or when `VERSION`
is malformed. `scripts/release-macos.sh` runs it before an archive.

## Who changes the version

Sessions and factory runs never change `VERSION` and never write `version:`
in an update. `.githooks/pre-commit` refuses a staged `VERSION` unless
`SEPTENA_RELEASE=1` (only `scripts/cut-release.sh` sets it). Turn the hook on
once per clone: `git config core.hooksPath .githooks`. Agents never tag and
never run the cut unless mz says so in that conversation.

## The release cut

`scripts/cut-release.sh` is the one release script (it dry-runs by default;
`--ship` does it). It runs on mz-mini and never in CI:

1. Gives the waiting updates (no `version`) the next odometer step:
   `VERSION`, `vendor/factory/changelog.mjs --stamp`, one commit
   `chore: release X.Y.Z` on `wt/release-X.Y.Z`, a PR (main refuses pushes),
   checks, squash merge.
2. Checks the release commit is green: `version.mjs --green <sha>` reads
   `release.json` `requiredChecks`.
3. Mac: `scripts/release-macos.sh --publish` builds, signs, notarizes, tags
   `vX.Y.Z` and publishes the GitHub release (`docs/RELEASING-MAC.md`).
4. Android: dispatches `android-release.yml` on the tag
   (`docs/RELEASING-ANDROID.md`).
5. TestFlight: dispatches `testflight-ios.yml` and `testflight-macos.yml` with
   `release_sha` set to the release commit.

One tag per release: `vX.Y.Z`. There is no `android-v*` tag. The Rust core
keeps its own line, `core-vX.Y.Z` (`core/release/README.md`). A tester build
between releases (every push to `main` through TestFlight, a device build)
carries the last released version and a higher build number.

## What each platform shipped

A lane can fail on its own, so the tag does not prove that every platform
has the version. Each lane reports what it shipped with
`scripts/report-release.sh <channel> <platform>...`. The script uploads
`<platform>.json` (`platform`, `version`, `build`, `date`, `channel`) to the
rolling GitHub release `release-status`: a prerelease, never Latest, so the
Mac update feed and `releases/latest` stay on the Mac release. The site reads
it for the version line on septena.app/download.

- Mac download: `scripts/release-macos.sh --publish`, after the feed is live.
- Linux: `linux-release.yml`, after `linux-latest` moved.
- Windows: `windows-release.yml`, after `windows-latest` moved.
- Android: `android-release.yml`, only for Play open testing (track `beta`,
  status `completed`). The APK on the tag and the internal track report
  nothing: the download page links the Play listing.
- iPhone and iPad: `release-status.yml` every 3 hours. It reads the newest
  build in "Public beta" that passed beta review
  (`scripts/testflight-live.mjs`), because the upload is not live until then.
- Web: the deploy job of `web.yml`.

The Mac App Store TestFlight build reports nothing: no download card links it.

## Release notes

Release notes come from `changelog/updates/`, one file per visible change,
under the house changelog standard (`changelog/README.md`).
`changelog/config.json` has `"version": "stamped"`: an update without a
`version` is waiting for the next release, and the cut writes the version into
it. The release notes are `node vendor/factory/changelog.mjs --notes X.Y.Z`.
The cut refuses a release with no waiting update. The Play "What's new" text
is the Android updates since the previous `v*` tag
(`tools/changelog.mjs --notes-since`). septena.app/changelog shows every update,
and Settings > About > Version history shows it inside the app, from
septena.app/changelog.json.
