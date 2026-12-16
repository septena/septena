---
verified: 2026-12-16
owns:
  - .github/workflows/android.yml
  - scripts/android-tester-keystore.sh
  - scripts/android-release-keystore.sh
  - .github/workflows/android-release.yml
  - scripts/check-android-16kb.sh
---

# Android releases & distribution

Septena Android (`app.septena.android`), published by **CENTAUR LABS OÜ**, ships
on two channels (mirroring [Mac releases](RELEASING-MAC.md)):

- **Google Play Store:** a signed Android App Bundle (`.aab`), uploaded from CI
  or manually to Play Console testing tracks and Production.
- **Direct APK download:** a signed release APK (`Septena.apk` /
  `Septena-X.Y.Z.apk` + `SHA256SUMS.txt` + `android-release.json`) published on
  GitHub Releases (`--latest=false`) for direct downloads (`septena.app/android/download`)
  and Obtainium.

Everyday CI ([`.github/workflows/android.yml`](../.github/workflows/android.yml))
keeps signing debug and release test APKs with the separate `septena-tester` key
(`scripts/android-tester-keystore.sh`) so existing developer phones continue
updating in place without colliding with public releases.

---

## One-time setup (Centaur Labs OÜ)

### 1. Google Play Console Organization account

1. Register a Google Play Developer account as an **Organization** (not
   Personal) at <https://play.google.com/console/signup>. Organization accounts
   skip the 12-tester / 14-day closed-test gate for Production.
2. Enter **CENTAUR LABS OÜ** and its existing **D-U-N-S number** (the same one
   registered for Apple Developer Team `992N457T8D`).
3. Verify the matching Google Payments profile ($25 one-time fee), website
   (`https://septena.app`), developer email, and phone.

### 2. Generate permanent Centaur Labs signing keys

Run once on mz's Mac:

```bash
scripts/android-release-keystore.sh
```

This creates two permanent 4096-bit PKCS12 keystores under
`~/.config/signing/centaur-labs/android/` (chmod `700`/`600`), backs them up in
the macOS login Keychain, syncs the four GitHub Actions secrets, and prints the
certificate fingerprints (never passwords):

| Keystore | Alias | GitHub secrets | Purpose |
|---|---|---|---|
| `septena-android-release.p12` | `septena-release` | `ANDROID_RELEASE_KEYSTORE_B64`, `ANDROID_RELEASE_KEYSTORE_PASSWORD` | Signs public direct-download APKs (and can be enrolled into Play App Signing via PEPK) |
| `septena-android-play-upload.p12` | `septena-play-upload` | `ANDROID_PLAY_UPLOAD_KEYSTORE_B64`, `ANDROID_PLAY_UPLOAD_KEYSTORE_PASSWORD` | Signs `.aab` bundles uploaded to Google Play Console |

**Back up both `.p12` files and their Keychain passwords into 1Password
immediately.** Losing `septena-android-release.p12` strands every direct-APK
install from future updates.

### 3. Choose Play App Signing mode (before the very first `.aab` upload)

In Google Play Console (**Create app** → **Test and release** → **Setup** →
**App signing**):

- **Option A (Recommended — unified certificate across Play & direct APK):**
  Choose *"Export and upload a key from Java keystore"*, download `pepk.jar` and
  Google's encryption public key, and run the `java -jar pepk.jar` command
  printed by `scripts/android-release-keystore.sh` against
  `septena-android-release.p12`. Then upload your first `.aab` signed with
  `septena-android-play-upload.p12` (the upload key). Result: direct APKs and
  Play Store builds share the exact same final certificate and update each other
  in place.
- **Option B (Separate keys):** Let Google manage and generate the Play app
  signing key, and upload your first `.aab` signed with
  `septena-android-play-upload.p12`. Direct APKs remain signed with
  `septena-android-release.p12` (users switching between channels must uninstall
  first).

### 4. First manual `.aab` upload & Play Developer API (optional CI uploads)

Google Play requires the **very first `.aab`** of a new app to be uploaded once
in the Play Console web UI (which permanently locks `app.septena.android`):

1. Trigger **Actions → Android Release → Run workflow** (`play_track: none`,
   `publish_github_release: false`).
2. Download the `septena-android-release-<version>` artifact and upload
   `Septena-<version>.aab` (plus `mapping-<version>.txt`) to Play Console's
   **Internal testing** track.
3. Fill in store listing copy, Data Safety, permissions, and graphics from
   `docs/PLAYSTORE.md` and `appstore/playstore/` in the private `michellzappa/studio` repo.
4. To enable automated CI uploads for every subsequent release:
   - Create a service account in Google Cloud Console with a JSON key.
   - Enable the **Google Play Android Developer API** in that Cloud project.
   - In Play Console (**Users and permissions → Invite new users**), grant the
     service account *Release to testing tracks* (and optionally *Release to
     production*) for `Septena`.
   - Save the JSON key as GitHub Actions secret
     `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`.

---

## Cutting a release

The `VERSION` file is the version across every platform
([VERSIONING.md](VERSIONING.md)); the Android `versionCode` is the git commit
count. Both come from `vendor/factory/version.mjs --gradle`. There is one tag per
release, `vX.Y.Z`. There is no `android-v*` tag.

### Direct APK + build bundle (the release cut)

`scripts/cut-release.sh --ship` ships the Mac first, then dispatches the
workflow on the release tag. To run only this step again:

```bash
scripts/cut-release.sh --ship --only android
```

[`.github/workflows/android-release.yml`](../.github/workflows/android-release.yml)
runs `:core:test`, `:store:test`, and `:app:testDebugUnitTest`, builds both the
signed direct APK (`Septena-0.9.0.apk` + `Septena.apk`) and the signed Play App
Bundle (`Septena-0.9.0.aab` + `mapping-0.9.0.txt`), verifies the APK signature
and 16 KB ELF page alignment (`scripts/check-android-16kb.sh`), uploads all
files as a 30-day workflow artifact, and adds the files to the tag's GitHub Release (the Mac release made it).
On a run with no release for the tag it creates one with **`--latest=false`**.
A run on a release tag always uploads to Play open testing (track `beta`,
status `completed`), whatever the inputs say, so every release reaches the
public Play listing. A branch run uses the inputs. A run that uploads to Play
open testing also writes `android.json` to the prerelease
`release-status`, for the version line on septena.app/download
(`docs/VERSIONING.md`). Other runs report nothing: the download page links the
Play listing, not the APK.

> **Why `--latest=false` is mandatory:** installed Mac copies read
> `https://septena.app/mac/appcast.xml`, which redirects to `/releases/latest`
> ([RELEASING-MAC.md](RELEASING-MAC.md)). The newest GitHub release must always
> remain a Mac release.

### Uploading to Google Play from CI

Once the first manual `.aab` is in Play Console and
`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` is set, run **Actions → Android Release →
Run workflow** and select:

- `play_track`: `internal` (or `alpha` / `beta`)
- `play_status`: `draft` while the app is still in Play Console draft state
  (Google Play rejects `completed` API uploads before the first review), or
  `completed` once the app is published.

### The Android beta (ADR 0064 amendment 4)

Beta testers on Android install from the Play **open testing** track (since
2026-12-13, #1670). Its opt-in page,
`https://play.google.com/apps/testing/app.septena.android`, is `PLAY_OPTIN_URL`
in `backend/wrangler.toml`: the beta mail sends it, and the tester taps
Become a tester, then installs from Play. Open testing needs no tester list.
The site's install buttons and septena.app/get link the store listing,
`https://play.google.com/store/apps/details?id=app.septena.android`.
In the Play API, open testing is the track `beta`: an Android Release run with
`play_track: beta` uploads there; `internal` stays the internal testing track.

Before open testing, testers installed from the **internal testing** track.
Play lists those testers only as a Google Group, so the track's tester list is
one group on the Centaur Labs Google account, and the beta join still adds each
email to it. The Worker needs `PLAY_GROUP_NAME`, `PLAY_GROUPS_SA_JSON` (a
service account that manages the group) and `PLAY_OPTIN_URL`. A tester opens
the opt-in link with the Google account of the phone.
The first `.aab` goes into Play Console by hand, signed with the upload key.

As set up on 2026-12-02:

- Google Cloud project `septena-release` (org `centaur-labs.io`) holds two
  service accounts: `play-publisher` (CI uploads, key in the GitHub secret
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`) and `beta-groups` (manager of the group
  `septena-android-beta` (on the Centaur Labs Google domain), key in the Worker secret
  `PLAY_GROUPS_SA_JSON`).
- The console could not save a downloaded key file, so each key was made
  locally (`openssl req -x509 -newkey rsa:2048`), its certificate was pasted
  under **Keys > Add key > Upload existing key**, and the JSON was built by
  hand with the key id the console showed.
- `PLAY_GROUP_NAME` and `PLAY_OPTIN_URL` are plain vars in
  `backend/wrangler.toml`.
- The Play email list `Septena Android beta` (Internal testing > Testers)
  holds the group address.
- Play App Signing enrolled the release key (PEPK), so Play expects the
  release key on uploads until the upload key reset becomes valid
  (2026-12-04 18:09). A CI bundle signed with the upload key is refused
  before that.

---

## Direct APK website redirect & Obtainium

- **Website download URL (`septena-site`):** point
  `https://septena.app/android/download` to the `Septena.apk` asset of the
  newest `v*` release that has one (or read `android-release.json`). The
  `android-v*` tags of earlier releases keep working for old links. Keep
  `https://septena.app/mac/appcast.xml` pinned to `/releases/latest`.
- **Obtainium:** users can track `https://github.com/septena/septena` with
  release filter `^v` and APK regex `^Septena-.*\.apk$`.

---

## 16 KB page alignment note (Android 15+ / Google Play)

Google Play enforces 16 KB ELF LOAD alignment on 64-bit native `.so` libraries
(`arm64-v8a`, `x86_64`) for `targetSdk >= 35`.

- `android/app/build.gradle.kts` sets `packaging.jniLibs.useLegacyPackaging = false`
  so `.so` files are stored uncompressed and 16 KB zip-aligned.
- `.github/workflows/core.yml` passes `-C link-arg=-Wl,-z,max-page-size=16384`
  for `aarch64-linux-android` and `x86_64-linux-android`.
- `scripts/check-android-16kb.sh` verifies every 64-bit `.so` in the built APK.
  If a pinned `core-v*` release predates the linker flag and triggers the
  warning in `android-release.yml`, cut and pin a new `core-v*` release
  (`core/release/README.md`) before uploading to Google Play.
