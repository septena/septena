# Versioning & changelog

How Septena numbers its releases and where its release notes come from. The
short version lives in `AGENTS.md`; this is the full reference.

## The two numbers

Apple builds carry two independent version strings, and we give each a single
clear owner:

| Number | Info.plist key | Lives in | Who sets it | When |
| --- | --- | --- | --- | --- |
| **Marketing version** | `CFBundleShortVersionString` | `project.yml` (`MARKETING_VERSION`) | a human, by hand | only when cutting a release |
| **Build number** | `CFBundleVersion` | `Config/Base.xcconfig` (`CURRENT_PROJECT_VERSION`) | `scripts/stamp-built-plist.sh` (every build) and `scripts/stamp-version.sh` (archive) | live, every time work lands |

**Why the build number is in the xcconfig, not project.yml:** with 3–5 parallel
sessions and an hourly commit-cron, a hand-edited build number in the
`project.yml` hotspot would conflict constantly. Deriving it from
`git rev-list --count HEAD` makes it monotonic and conflict-free — nobody edits
it, it just counts commits. An xcconfig is the base build-settings layer, so a
project-level `CURRENT_PROJECT_VERSION` would *override* it — that's why it must
**not** appear in `project.yml`. Every embedded target (the two apps, the watch
app, the widgets, the complication, and the live-activity extension) reads
`$(CURRENT_PROJECT_VERSION)` for its `CFBundleVersion`, so stamping the one
xcconfig keeps the whole bundle's build numbers identical — App Store validation
rejects archives whose extensions disagree with the parent.

This only works because each target's hand-maintained `Info.plist` sets its two
version keys to the build-setting *references*, not literals:
`CFBundleShortVersionString` → `$(MARKETING_VERSION)` and `CFBundleVersion` →
`$(CURRENT_PROJECT_VERSION)`. A plist that hardcodes a literal (the old `1.0` /
`1`) silently ships the wrong version no matter what the config says — Settings ▸
About reads these keys at runtime. `scripts/check-version-wiring.sh` enforces the
wiring across all six plists; `scripts/stamp-version.sh` runs it before stamping
so a mis-wired archive can't ship. **Add a new bundle target's plist to that
script's `PLISTS` list.**

**Every build stamps the built bundle (2026-11-22).** Each bundle target runs
`scripts/stamp-built-plist.sh` as its last build phase (project.yml
`postBuildScripts`). It writes `git rev-list --count HEAD` into the BUILT
`Info.plist`'s `CFBundleVersion`, before code signing. It never edits a tracked
file. So device and simulator builds show the real commit count, and the app
and its extensions always match. The xcconfig value below is only the fallback
for a build without git, and the number on an archive. **A new bundle target
must get the same `postBuildScripts` entry.**

### Marketing version (SemVer, pre-1.0)

We use [SemVer](https://semver.org). One version covers every platform: Apple
targets read `MARKETING_VERSION`, and Android's `versionName` reads it from
`project.yml`. mz set **0.9.0** on 2026-11-25: 0.9.x is the public beta. Until
the public App Store launch we stay on `0.MINOR.PATCH`:

- **MINOR** (`0.1.0` → `0.2.0`) — a batch of user-facing features / a TestFlight
  drop worth announcing.
- **PATCH** (`0.1.0` → `0.1.1`) — fixes and polish only, nothing new to learn.
- **`1.0.0`** — the public App Store launch. After that, MAJOR for breaking
  changes, MINOR for features, PATCH for fixes, as usual.

## Cutting a release

- **iPhone and iPad:** every push to `main` ships to TestFlight with the same
  marketing version and a higher build number (`testflight-ios.yml`).
- **Mac:** `scripts/release-macos.sh` (`docs/RELEASING-MAC.md`) tags `vX.Y.Z`.
- **Android:** a tag `android-vX.Y.Z` runs `android-release.yml`
  (`docs/RELEASING-ANDROID.md`).

Pick the marketing version (SemVer) by hand in `project.yml`. Everything else
follows from the commit count.

## Release notes

Release notes come from `changelog/updates/`, one file per visible change,
under the house changelog standard (`changelog/README.md`). An update has no
version field: the Mac and Android releases take the updates for their
platform since their previous tag (`tools/changelog.mjs --notes-since`), and
a release with none stops. The Play "What's new" text is written from the
same updates at upload time. septena.app/changelog shows every update, and
Settings ▸ About ▸ Version history shows it (web in the app, from
septena.app/changelog.json; the other platforms open the page).
