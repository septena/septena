---
verified: 2026-12-16
owns:
  - .github/workflows/linux-release.yml
  - .github/workflows/linux-build.yml
  - desktop/packaging/linux
---

# Linux releases & distribution

The Linux app is a public beta download (mz, 2026-12-16, #1783). It ships on three channels from one build:

- **GitHub release `linux-v<version>`**, titled "Septena <version> for Linux". Prerelease (0.9.x is the public
  beta) and always `--latest=false`: the newest Latest release stays a Mac release (`docs/RELEASING-MAC.md`).
  Assets: `septena_<version>-1_amd64.deb`, `septena-<version>-1.x86_64.rpm`,
  `septena-<version>-linux-x86_64.tar.gz`, `Septena-<version>-x86_64.AppImage`, `SHA256SUMS`.
- **Rolling release `linux-latest`**. Prerelease, never Latest. Each Linux release moves its tag to the release
  commit and replaces its assets (`gh release upload --clobber`). The asset names are fixed and are a contract
  with the site: `septena.app/linux/download/{deb,rpm,tar.gz,appimage}` redirects to
  `releases/download/linux-latest/<name>`. Never rename them:
  `septena-linux-x86_64.deb`, `septena-linux-x86_64.rpm`, `septena-linux-x86_64.tar.gz`,
  `septena-linux-x86_64.AppImage` (plus `SHA256SUMS`).
- **AUR package `septena-bin`** (`yay -S septena-bin`). Septena maintains it. It installs the versioned tar.gz
  (SHA-256 pinned) to `/opt/septena`, a `/usr/bin/septena-desktop` launcher (not `septena`, which is the terminal command), `septena.desktop` and the icon under
  `/usr/share`. It depends on `libsecret` (Arch's package ships `secret-tool`), `xdg-utils`, and the X11 and font
  libraries the bundled Java runtime loads. x86_64 only; aarch64 is #1787.

## How a release runs

`scripts/cut-release.sh --ship` (`docs/RELEASING-MAC.md`) dispatches `linux-release.yml` on the tag `vX.Y.Z`
after the Mac release, like Android. `--ship --only linux` retries that step. A run on `main` by hand works too:
`gh workflow run linux-release.yml -R septena/septena --ref main`. The version is `VERSION`
(`node vendor/factory/version.mjs`); a version is released once, so a second run for the same `VERSION` stops
before the build.

The workflow has four jobs:

1. **Resolve the version.** Refuses a ref that is not `main` or the matching `vX.Y.Z` tag, and a `linux-v` release
   that exists.
2. **Build.** `linux-build.yml`, the same reusable workflow that the desktop pull-request check
   (`desktop.yml`) calls: tests, app image, `.deb`, `.rpm`, AppImage, and checks of each. The tar.gz also holds
   `septena.desktop` (from `desktop/packaging/linux/render-desktop-entry.sh`, the template the AppImage uses),
   `septena.png` and `LICENSE` for the AUR package.
3. **Publish.** Creates `linux-v<version>`, moves `linux-latest`, uploads the fixed names, then checks that
   `releases/latest` is still a Mac release. Last, `scripts/report-release.sh` writes `linux.json` to the release
   `release-status` for the version line on septena.app/download (`docs/VERSIONING.md`).
4. **AUR.** `desktop/packaging/linux/aur/render.sh` fills `PKGBUILD.in` with the version and the tar.gz SHA-256.
   `makepkg` in an `archlinux:base-devel` container downloads the tar.gz from the release, checks it, builds the
   package, checks its files and writes `.SRCINFO`. Then the job pushes `PKGBUILD` and `.SRCINFO` to
   `ssh://aur@aur.archlinux.org/septena-bin.git`. It trusts only the AUR host key whose fingerprint is pinned in
   the workflow (the one the AUR home page publishes).

## The AUR key

The secret `AUR_SSH_KEY` holds the private half of an ed25519 key made for this job only. The private key exists
nowhere else. The public half must be on the AUR account that owns `septena-bin` (My Account, SSH Public Key).

- Without the secret, the AUR job skips with a notice. The GitHub releases are out either way.
- When the AUR refuses the key (the account does not have it yet), the job warns and stops. After the key is on the
  account, run `gh workflow run linux-release.yml -R septena/septena --ref main -f aur_only=true`: it pushes the
  package for the current `VERSION` from its existing release.
- To replace the key: make a new pair, `gh secret set AUR_SSH_KEY -R septena/septena < key`, delete the file, and
  put the new public key on the AUR account.

## Checks without a release

Edit the template in `desktop/packaging/linux/aur/PKGBUILD.in`, never the AUR repository. `bash -n` on the
template and `render.sh` is the local check; the makepkg run in the release is the real one. The tester checklist
is `docs/LINUX_TESTING.md`.
