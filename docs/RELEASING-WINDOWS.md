---
verified: 2026-12-16
owns:
  - .github/workflows/windows-release.yml
  - .github/workflows/windows-build.yml
---

# Windows releases & distribution

The Windows app is a public beta download (mz, 2026-12-16). It ships on two channels from one build:

- **GitHub release `windows-v<version>`**, titled "Septena <version> for Windows". Prerelease (0.9.x is the public
  beta) and always `--latest=false`: the newest Latest release stays a Mac release (`docs/RELEASING-MAC.md`).
  Assets: `Septena-<version>-windows-x64.msi`, `septena-<version>-windows-x64.zip`, `SHA256SUMS`.
- **Rolling release `windows-latest`**. Prerelease, never Latest. Each Windows release moves its tag to the release
  commit and replaces its assets (`gh release upload --clobber`). The asset names are fixed and are a contract
  with the site: `septena.app/windows/download/{msi,zip}` redirects to
  `releases/download/windows-latest/<name>`. Never rename them: `septena-windows-x64.msi`,
  `septena-windows-x64.zip` (plus `SHA256SUMS`).

The installer is per user: it installs to `%LOCALAPPDATA%` with no administrator prompt and adds a Start menu entry
and a desktop shortcut. The app claims `septena://` for the current user at start (`WindowsUrlScheme`). The MSI
`UpgradeCode` is `upgradeUuid` in `desktop/build.gradle.kts`: a newer version replaces the installed one. Never
change it. MSI versions are `MAJOR.MINOR.BUILD` from `VERSION`; an installer for the same version does not
replace an installed copy, which is why a version is released once.

**Not signed yet** (#808). Windows SmartScreen shows "Windows protected your PC" before the first start: More info,
then Run anyway. The release notes and the site say so. The next step is the Microsoft Store (MSIX, signed by
Microsoft), then signing the direct download. x64 only; ARM64 runs it under emulation.

## How a release runs

`scripts/cut-release.sh --ship` dispatches `windows-release.yml` on the tag `vX.Y.Z` after the Mac release, like
Linux. `--ship --only windows` retries that step. A run on `main` by hand works too:
`gh workflow run windows-release.yml -R septena/septena --ref main`. The version is `VERSION`
(`node vendor/factory/version.mjs`); a second run for the same `VERSION` stops before the build.

The workflow has three jobs:

1. **Resolve the version.** Refuses a ref that is not `main` or the matching `vX.Y.Z` tag, and a `windows-v`
   release that exists.
2. **Build.** `windows-build.yml`, the same reusable workflow that the desktop pull-request check (`desktop.yml`)
   calls, on `windows-2025`: tests, the app image (`createDistributable`) and the installer (`packageMsi`, WiX
   through Compose). It checks the launcher, the bundled runtime, the shared core DLL and the installer size. The
   `.ico` comes from the app icon PNG at build time (`makeWindowsIcon`).
3. **Publish.** Creates `windows-v<version>`, moves `windows-latest`, uploads the fixed names, then checks that
   `releases/latest` is still a Mac release. Last, `scripts/report-release.sh` writes `windows.json` to the release
   `release-status` for the version line on septena.app/download (`docs/VERSIONING.md`).

## Checks without a release

Every desktop pull request runs `windows-build.yml` through `desktop.yml` and uploads the same files as the
artifact `septena-windows-x64-live`. The tester checklist is in `docs/WINDOWS_IMPLEMENTATION_PLAN.md` (Win365).
