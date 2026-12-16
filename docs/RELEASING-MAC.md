---
verified: 2026-12-16
owns:
  - scripts/cut-release.sh
  - scripts/release-macos.sh
---

# Mac releases

The Mac app ships on two channels (ADR 0026):

- **The download:** a Developer ID signed and Apple-notarized app on GitHub
  Releases. It updates itself with Sparkle. This page is about this channel.
- **The Mac App Store and Mac TestFlight:** the `SeptenaMacStore` target
  (`docs/MAC_APP_STORE_SPEC.md`, #266). It is the macOS platform of the one
  App Store record `com.septena.tasks` and sells Plus through Apple, in the
  same subscription group as iPhone and iPad (mz, 2026-12-09). The download
  sells through web checkout once checkout opens, and honors a Plus bought
  anywhere else.

**Mac TestFlight** gets the Mac App Store build (`SeptenaMacStore`,
sandboxed, no Sparkle) from `testflight-macos.yml`, in the same `Public beta`
group and public link as iOS (`docs/TESTFLIGHT_RELEASES.md`). Keep "iPhone
and iPad Apps on Apple Silicon Macs" off in App Store Connect: nobody tests
the iPad build on a Mac, and its sidebar does not take clicks on areas and
projects (2026-11-29).

## The Mac App Store release

The cut (below) dispatches `testflight-macos.yml` for the release commit. It
archives `SeptenaMacStore`, signs it with Apple Distribution and the Mac
Installer Distribution identity, uploads the installer package, and adds the
build to `Public beta`. The App Store version uses that same build: in App
Store Connect, pick it on the macOS version of the record and submit. The
steps and what a first submission needs are in `docs/MAC_APP_STORE_SPEC.md`
("App Store release"). Submitting is mz's.

## Release

MZ decides when a release goes out. Then, on mz-mini, from any checkout:

1. Every user-visible change has its file in `changelog/updates/`: the release
   notes come from there. Nobody edits `VERSION`.
2. `scripts/cut-release.sh` says what would ship and changes nothing. `scripts/cut-release.sh --ship` does the whole
   cut (`docs/VERSIONING.md`): the release commit and its PR, the green check,
   this Mac release, the Android APK, TestFlight, Linux
   (`docs/RELEASING-LINUX.md`) and Windows (`docs/RELEASING-WINDOWS.md`). Add `--version X.Y.Z` to
   name a higher version (the `1.0.0` launch).
   `--ship --only mac|android|testflight|linux|windows` retries one step of a cut whose tag
   exists. Without `--ship`, `--only` is a dry run too.

Over SSH the login keychain is locked, and signing fails with
`errSecInternalComponent`. An unlock in one SSH session does not reach
another. Unlock and release in the same session:
`ssh -t mz-mini 'security unlock-keychain ~/Library/Keychains/login.keychain-db && zsh -lc "cd <checkout> && scripts/cut-release.sh --ship"'`.

The cut calls `scripts/release-macos.sh --publish` on the release commit in a
throwaway worktree. The script builds, signs, notarizes and checks, then pushes
the tag `vX.Y.Z` and publishes the GitHub release. It refuses a commit that is
not `chore: release X.Y.Z`, a commit that is not green, and a tag that exists.
Run alone, `scripts/release-macos.sh` (no flag) builds, signs, notarizes and
checks the current commit and publishes nothing; the files are in `dist/`.
After a publish, `scripts/report-release.sh` writes `macos.json` to the
prerelease `release-status`, for the version line on septena.app/download
(`docs/VERSIONING.md`).

The version is the `VERSION` file. The build number is the git commit count.
A tag is used once: a bad release is fixed by the next version.

A release has three files:

| File | For |
| --- | --- |
| `Septena.dmg` | People. `https://septena.app/mac/download` always gives the newest. |
| `Septena-X.Y.Z.zip` | Sparkle. |
| `appcast.xml` | The update feed. |

## The update feed

Installed copies read `https://septena.app/mac/appcast.xml`. The site redirects
it (`septena-site/public/_redirects`) to `appcast.xml` on the newest GitHub
release. So **the newest release must be a Mac release**: anything else
published in this repo uses `gh release create --latest=false`
(`core-release.yml`, `android-release.yml`, `linux-release.yml`, `windows-release.yml` and
`scripts/report-release.sh` for `release-status` do).

Two values are permanent, because every installed copy holds them: the feed
address, and the public update key in `scripts/release-macos.sh`.

## Signing material

Signing runs on the Mac mini. GitHub holds no Developer ID key and no update
key. `~/.config/signing/README.md` lists the files:

| What | Where |
| --- | --- |
| Developer ID Application (team 992N457T8D) | login keychain |
| Provisioning profile `Septena Mac Developer ID` | `centaur-labs/profiles/` |
| Sparkle private key | `centaur-labs/septena-sparkle-ed25519.key` |
| App Store Connect key, for notarization | `centaur-labs/asc-centaur.env` |

The Developer ID certificate expires on 2027-02-01. Only the account holder
can make the next one (#495). Published apps keep running after that date; a new
release needs the new certificate and a profile that names it.

## What the download does not have

- **Sign in with Apple.** Apple never grants that entitlement to Developer ID.
  The app sees that it is missing (`SeptenaSignIn.appleAvailable`) and signs in
  with a code that a signed-in Septena approves (ADR 0016). A person with no
  signed-in device cannot make an account in the download until email codes
  exist (#169).
- **Buying Plus through Apple.** StoreKit cannot buy outside the Mac App
  Store. The download opens web checkout in the browser once checkout opens
  (#683), and honors a Plus bought anywhere.
