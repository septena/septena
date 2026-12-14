---
verified: 2026-12-14
owns:
  - .github/workflows/testflight-macos.yml
  - Septena/App/SeptenaMacStore.entitlements
  - Septena/App/Info-MacStore.plist
  - scripts/ci-appstore-profiles.mjs
  - scripts/testflight-distribute.mjs
---

# Mac App Store build and Mac TestFlight

Status: **built** (phases 1 to 4 done. Mac TestFlight builds ship from
`testflight-macos.yml` since 2026-11-29; the newest run is 2026-12-08). Open:
the first App Store submission of macOS 1.0 (mz, see "App Store release") and
the site help for switching channels (septena/site, filed at launch). Issue
#266. Rests on ADR 0007 (one bundle id, universal purchase) and ADR 0026 (the
Mac moves to the Mac App Store; the Developer ID download stays as a second
channel, amended 2026-11-25).

**One App Store record, one subscription group (mz, 2026-12-09).** iPhone,
iPad and Mac are the platforms of one record, `com.septena.tasks` (Apple ID
`6836809027`), which holds an iOS and a macOS 1.0 version. The Mac App Store
build sells the same products as iOS (`registry/plans.json`, ADR 0091), in
the same subscription group, through the same `PlusStore` code: StoreKit 2
buys, the backend verifies the transaction (`POST /v1/entitlement/apple`),
and RevenueCat observes. A Plus bought on one Apple device is Plus on the
others with no second purchase.

## Why

TestFlight ships only the iOS build. On 2026-11-29 a tester on an Apple
Silicon Mac got the iPad build through TestFlight, and its sidebar took no
clicks on areas and projects. mz turned off "iPhone and iPad Apps on Apple
Silicon Macs" in App Store Connect the same day. Mac testers now have no
TestFlight build at all. They use the download.

Goal: a native Mac build on the same public TestFlight link as iOS. TestFlight
groups belong to the app record, and the record `6836809027` already has the
macOS platform, so one "Public beta" group carries both builds. A Mac tester
opens the link in TestFlight for Mac and gets the Mac app.

## Two channels, one source list

| | Download (Developer ID) | Mac App Store and TestFlight |
|---|---|---|
| Target | `SeptenaMac` (as today) | `SeptenaMacStore` (new) |
| Signing | Developer ID, notarized | Apple Distribution + Mac Installer Distribution |
| Updates | Sparkle, from GitHub Releases | The App Store and TestFlight |
| Sandbox | No | Yes (required by the store) |
| Sells Plus | Web checkout in the browser once checkout opens (#683); honors a Plus bought anywhere | Yes, StoreKit, the same products as iOS |
| Sign-in | Code (ADR 0016) | Sign in with Apple and code |

**Sparkle stays in the download.** It is the right updater for GitHub
distribution, and the download is a permanent channel (ADR 0026 amendment).
Only the store build leaves it out, for two reasons:

1. App Review rejects a Mac App Store app that updates itself outside the
   store (App Review Guideline 2.4.5).
2. Sparkle's installer replaces the app bundle. A sandboxed, store-installed
   bundle is owned by root and is read-only to the app.

Sparkle is a per-target package link in XcodeGen, not a per-configuration one.
So the store build is a second target, not a second configuration. A build
setting cannot remove a package link, and two configurations of one target
would share one product and one scheme, so a Release archive could carry
Sparkle by accident. CI builds both schemes on every PR
(`scripts/verify --only apple`), and the TestFlight job fails an archive that
is not sandboxed or carries Sparkle or its feed key.

**No drift between the targets.** Both targets come from one XcodeGen target
template (`templates:` in `project.yml`) that holds the source list, the
Info.plist keys and the dependencies. Each target adds only its differences:
the entitlements file, the Sparkle package and the `SU*` Info.plist keys, and
the compilation condition. The source list is written once, so the lockstep
rule in `AGENTS.md` keeps one list, not three.

**Compilation condition:** `MAC_APP_STORE` is set on `SeptenaMacStore` and
`SeptenaMacStoreWidgets` only. `SeptenaUpdater.swift`, its menu and Settings
callers and the launch-time updater start compile inside
`#if os(macOS) && !MAC_APP_STORE`. The store build shows no "Check for
Updates" item. `PlusStore.isDirectDownload` already reads `SUFeedURL`, which
the store build does not carry, so it sells through StoreKit with no change.
The same flag picks the shared defaults suite (`SeptenaAppGroup`). Neither
channel writes the icon into the bundle (`AppIconCatalog`, #598).

## Sandbox audit

The store build sets `com.apple.security.app-sandbox`. Each feature and what it
needs:

| Feature | In the sandbox | Change |
|---|---|---|
| Sync with `api.septena.app` | `network.client` | Entitlement |
| Calendar band, Reminders import | `personal-information.calendars` covers both. App Store validation refuses `.reminders` on macOS (2026-11-29) | The store entitlements carry calendars only |
| Sign-in code scanner | `device.camera` | Already in the entitlements |
| Sign in with Apple | `com.apple.developer.applesignin` | Works in the store build (not in Developer ID) |
| Quick Entry hotkey ⌃⌥Space | Carbon `RegisterEventHotKey` works sandboxed | None |
| Attachments, import, export | `files.user-selected.read-write`; the 10 `NSOpenPanel` / `NSSavePanel` / file importer call sites already go through the system panel | Entitlement. Check each call site keeps no path past the panel without a security-scoped bookmark |
| Local store `~/Library/Septena/` | `FileManager` `.libraryDirectory` resolves to the container, so `TaskStoreLocation` and `TaskSyncStore` land in `~/Library/Containers/com.septena.tasks/Data/Library/Septena/` with no code change | None. See "Data" |
| Shared defaults `com.septena.shared` (`SeptenaAppGroup`) | The temporary shared-preference exception would draw App Review questions | Store build uses the real app group `group.com.septena.cloud`: the App Data prompt that drove the Mac off the group applies only to unsandboxed apps |
| Desktop widgets `SeptenaMacWidgets` | Already sandboxed, with the temporary exception | Store variant of the widget (same template pattern) with the app group in place of the exception |
| Widget check-off writes through (WV3, `docs/WIDGETS_V2_SPEC.md` §4) | The store widget has the app group, so the app and the widget share the widget session Keychain item (access group `group.com.septena.cloud`) and `network.client` | Store build writes through. **Gap:** the Developer ID widget (`SeptenaMacWidgets`) has no app group, so it cannot share the item. It compiles the queue-only path (`WidgetSession.canShareKeychain` is false) and the queue stays in the `com.septena.shared` preference domain. A build gap, not a product rule: it ends when that profile carries a Keychain access group both targets share |
| Custom app icon on the bundle (`AppIconCatalog.applyMacIcon`) | `NSWorkspace.setIcon(_:forFile:)` on a read-only bundle fails | No Mac build writes the bundle (#598). The Dock icon still changes while the app runs |
| Support diagnostics (`SupportDiagnostics`, `NSHomeDirectory()`) | Returns the container | Check that the report still reads the right files |
| The in-app MCP server | Removed on 2026-11-21 | None |

The phase-1 build answers the rest: anything the sandbox blocks shows in the
console as a sandbox denial on mz's test run.

## Data

The store build starts with an empty local store, signs in, and pulls the
account from the backend. It does not read the download's store in
`~/Library/Septena/`: the sandbox blocks it.

*(default)* No migration. Apple's `container-migration.plist` could move the
download's files into the container on first launch, but it MOVES them, so a
download still installed loses its store. The backend holds the account, so a
fresh pull loses nothing that has synced.

The one risk is the download's outbox: edits made offline that have not reached
the backend. The download pushes them within seconds while it is online. Help
text for switching channels says: open the download once while online, then
install from the App Store. Device-local settings (appearance, window layout)
start at their defaults.

**One app on one Mac.** Both builds have the same bundle id. Two copies confuse
LaunchServices (the `septask://` scheme, the widgets, which copy opens). The
store build replaces `/Applications/Septena.app`. Not checked: whether the App
Store installer replaces a Developer ID copy at the same path or refuses. The
phase-3 test answers it.

## TestFlight lane

`.github/workflows/testflight-macos.yml`, a sibling of `testflight-ios.yml`.
It is dispatched by hand from `main` in the same release window as iOS
(`docs/TESTFLIGHT_RELEASES.md`), and builds the newest `main` commit with
green CI. There are no Mac device builds.

1. Install the profiles (step 2) first, then archive `SeptenaMacStore` with
   MANUAL signing (Apple Distribution and the two profiles, named through
   `SEPTENA_MAS_PROFILE_APP` / `SEPTENA_MAS_PROFILE_WIDGETS`, empty
   elsewhere). Automatic signing would register every new runner as a
   development Mac. A check fails the job if the archive is not sandboxed or
   carries Sparkle.
2. `scripts/ci-appstore-profiles.mjs` gains a platform argument and makes or
   reuses a `MAC_APP_STORE` profile for `com.septena.tasks` and
   `com.septena.tasks.widgets`. No profile lives in a secret. A profile
   with the same name that is INVALID or bound to another certificate is
   deleted first, because App Store Connect refuses a second profile with
   one name.
3. Export with method `app-store-connect`, manual signing: Apple Distribution
   from `IOS_SIGNING_P12`, Mac Installer Distribution from `MAC_INSTALLER_P12`
   (set 2026-11-29). The output is a `.pkg`.
4. Upload the `.pkg`. `scripts/testflight-distribute.mjs` gains the platform
   (`filter[preReleaseVersion.platform]=MAC_OS`) and adds the build to
   "Public beta", then sends it to beta review.

The build number is the git commit count, as on iOS. Each platform has its own
build train in App Store Connect, so the iOS and Mac numbers do not collide.

## App Store release

The App Store and TestFlight get the same binary: `testflight-macos.yml`
archives `SeptenaMacStore`, exports the installer package and uploads it to
the record. There is no second archive for the store.

1. **Archive and upload.** `scripts/cut-release.sh --ship` dispatches
   `testflight-macos.yml` with the release commit, next to the iOS workflow.
   Outside a cut, run **Septena Mac TestFlight** from `main` by hand.
2. **Metadata.** The macOS screenshots and text come from the deliver run in
   `septena/studio` (`docs/APPSTORE-SEPTENA.md`). Uploading is mz's call.
3. **Submit.** In App Store Connect, on the macOS version of the record, pick
   the build, check that the subscriptions and the one-time pass are listed
   for review with the version (a product not yet approved for the record
   must go with the first version that sells it), and submit. Submitting is
   outward-facing: mz does it, or an agent when mz says so.
4. **After approval.** Release the version. The download keeps its own lane
   (`docs/RELEASING-MAC.md`) and its Sparkle feed; nothing changes for
   people who stay on it.

## Phases

1. **Target split.** The XcodeGen template, `SeptenaMacStore`, the store
   entitlements, `MAC_APP_STORE`, the store widget variant, the app group
   switch and the icon guard. Gate: both Mac
   schemes compile in CI. The download build is unchanged byte for byte in
   behavior.
2. **Sandbox fixes.** The changes in the audit table (done in phase 1; the
   support report needs no change). mz tested a locally signed store build on
   2026-11-29, all fine: sign-in, sync, calendar, Reminders import, camera scan, an
   attachment, export, the hotkey, the widgets.
3. **TestFlight lane.** The workflow and the two script changes. First build to
   the internal group, then "Public beta" after beta review.
4. **Docs.** `docs/RELEASING-MAC.md` gets the store channel and the App
   Store release (done). The site help gets the channel-switch steps when
   the Mac App Store version is live: help describes the app as it is, and
   until then no person can switch.

Done when a Mac tester on the public TestFlight link gets the native Mac app.

## Open questions

| Question | Default |
|---|---|
| Migrate the download's local store into the container? | No. Start empty and pull from the backend |
| Keep Sparkle in the download? | Yes (mz, 2026-11-29) |
| Second target or second configuration? | Second target from one XcodeGen template |
| Store build shares defaults with Septena Life on the Mac? | No. Septena Life is a separate download; the store build uses the app group only |
