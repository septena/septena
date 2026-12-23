# AGENTS.md

Operational guide for every coding agent in this repo (Claude Code, Gemini,
Antigravity, Codex). `CLAUDE.md` and `GEMINI.md` only import this file, so all
agents read the same rules: edit them here. For prose-level architecture see
`README.md`; this file is the agent cheat-sheet: commands, invariants, and the
non-obvious traps.

## Factory runs

The unattended factory run on this repo follows the house rules in
[michellzappa/factory](https://github.com/michellzappa/factory).
[RUN.md](https://github.com/michellzappa/factory/blob/main/RUN.md) is the
procedure, for any harness.
[targets/septena.md](https://github.com/michellzappa/factory/blob/main/targets/septena.md)
is the playbook for this repo. A rule that is wrong is a PR on the factory
repo, not an edit here.

## What this is

Septena: a private, local-first task app for Apple platforms (iOS / macOS /
watchOS) backed by its own sync & MCP backend (`backend/`, ADR 0002 / ADR 0007).
Code targets: `Septena` / `SeptenaMac` / `SeptenaWatch`. The life OS left this repo in ADR 0017
(`michellzappa/septena-life`, tag `septena-life-archive`) and no longer ships. SwiftUI
on iOS/iPadOS/watchOS, native AppKit shell on macOS; Swift 5.10; deployment
target 26.0.

## Build / generate

`project.yml` + XcodeGen is the **source of truth** for the Xcode project — never
hand-edit `Septena.xcodeproj` (it's regenerated). After any project change:

```bash
xcodegen generate
```

Build from CLI (the destination/scheme pattern that works here):

```bash
xcodebuild -scheme Septena      -destination 'generic/platform=iOS'     -configuration Debug build
xcodebuild -scheme SeptenaMac   -destination 'platform=macOS'           -configuration Debug build
xcodebuild -scheme SeptenaWatch -destination 'generic/platform=watchOS' -configuration Debug build
```

Schemes: `Septena` (iOS, embeds Watch + Share extension), `SeptenaMac` (the
Developer ID download, with Sparkle), `SeptenaMacStore` (the sandboxed Mac App
Store and TestFlight build, `MAC_APP_STORE`, no Sparkle;
`docs/MAC_APP_STORE_SPEC.md`), `SeptenaWatch`, and `SeptenaCoreTests`. `*.entitlements` files are
**hand-maintained** (XcodeGen references them but does not generate them) —
container / app-group / bundle-id strings live there and are edited by hand.

**Build once per logical unit, never concurrently.** Make a coherent change, then
run **one** verifying build before leaving the tree green — not after every file
touch. With 3–5 parallel sessions plus the hourly commit-cron, concurrent
`xcodebuild`/`xcodegen` against shared state corrupts incremental builds, so
**build through `scripts/build.sh`** (defaults to the iOS `Septena` scheme): it
takes a shared `mkdir` lock at `/tmp/auto-build.lock.d` so builds serialize
across every session and the cron. The compile is the only green gate before the
cron pushes — a tree that doesn't build must never be left behind.

**The iOS scheme cannot build when no watchOS simulator runtime matches the
SDK the active Xcode ships** (e.g. Xcode 26.6 ships watchOS 26.5; runtimes
installed are 26.2 + 27.0). `Septena` embeds `SeptenaWatch`, so xcodebuild
resolves a watch destination and dies — either at the scheme precondition
("watchOS 26.5 must be installed") or further down in `actool` on the
complication's asset catalog. Same mismatch, two different-looking errors,
neither self-explanatory.
**Nothing is wrong with the project** — Xcode.app builds fine because you pick a
concrete destination it can resolve. `scripts/build.sh` detects this before
taking the lock and exits 2 with guidance. When the change doesn't touch watch
code, gate it on the Mac scheme instead — it compiles the same shared sources:

```bash
scripts/build.sh SeptenaMac 'platform=macOS'
```

If the change *does* touch watch code, **stop and tell the user** — installing a
multi-GB runtime is their call, never the agent's.

**Building on mz-mini** (`remote-build`): the mini has no development
certificate, so `SeptenaMac` fails before compiling ("requires signing with a
development certificate"). Compile unsigned with `SEPTENA_NO_SIGNING=1`.
`remote-build` copies uncommitted edits too, so run it from a clean worktree
when you need to check exactly what is committed:

```bash
remote-build "xcodegen generate && SEPTENA_NO_SIGNING=1 ./scripts/build.sh SeptenaMac 'platform=macOS'"
```

**Android build and device artifact:** Android compiles through
`.github/workflows/android.yml` on `ubuntu-latest`, using Temurin JDK 17 and
the checked-in `android/gradlew` wrapper. The workflow uploads a short-lived
debug APK artifact for the user to install on a connected device with `adb`.
It does not run tests or launch the app. The mini has no Java on its default
path, but it has JDK 17 at `~/opt/jdk-17/Contents/Home` and an Android SDK at
`~/Library/Android/sdk`. An Android compile there:
`remote-build 'cd android && ANDROID_HOME=$HOME/Library/Android/sdk JAVA_HOME=$HOME/opt/jdk-17/Contents/Home ./gradlew -Porg.gradle.java.installations.paths=$HOME/opt/jdk-17/Contents/Home -Porg.gradle.java.installations.auto-download=false :core:compileTestKotlin :app:compileDebugKotlin --no-daemon'`.
The core conformance tests (`:core:test`) do not run on the mini: the core
release ships JVM natives for Linux and Windows only. Never install toolchains
unless the user explicitly asks for that download.

**The website rebuilds on a registry change.** septena.app copies
`registry/`, the changelog and the connector's tool list from `main`. When a
push to `main` touches `registry/**`, `changelog/**`, `tools/changelog.mjs`,
`vendor/factory/**` or `backend/src/**`, `.github/workflows/site-rebuild.yml` sends the
`app-registry-changed` repository_dispatch to `septena/site`. The
site's workflow then builds against this repo's `main` and deploys. The job
needs the secret `SITE_DISPATCH_TOKEN` (a fine-grained token with Contents
read and write on septena-site). Without it, the job skips with a notice.

**A branch on mz's phone, with no Mac:** push it to `device/<name>`. mz
approves the run, then TestFlight delivers it to the internal group only. See
`docs/DEVICE_BUILDS.md`. Never use it to ship: `main` ships.

**Shared Rust core (`core/`, ADR 0025):** task rules and sync decisions live
once, in `core/crates/septena-core`, with no I/O. No machine has a Rust
toolchain and agents **never install one** (no `rustup`, no `brew install
rust`, not on the laptop, not on mz-mini). `.github/workflows/core.yml` is the
build gate: push the branch and read the run. When `core/Cargo.lock` is
missing or stale, the `core-rust` job uploads the new lockfile as the
`core-lockfiles` artifact and fails: `gh run download <run> -n core-lockfiles`,
commit it, push again. `core/crates/septena-core/src/generated/registry.rs` is
generated by `node scripts/gen-registries.mjs` like the Swift, TS and Kotlin
constants. A rule that the core holds is never re-implemented in Swift,
Kotlin or TypeScript: call the core, or move the rule into it. Apps link a
**released** core (tag `core-vX.Y.Z`, then `scripts/core-pin.sh X.Y.Z`), never
a local build: `core/release/README.md`. Plan: `docs/SHARED_CORE_SPEC.md`.

**Do NOT drive the app — the user tests it.** An agent runs the compile, CI on
its PR, and cheap checks (typecheck, unit tests, lint, codegen). Never launch the app, boot a simulator, run UI tests, screenshot, or
otherwise "verify it works" — when the change is built, report it and **ask the
user to test**. And **NEVER download anything to unblock a build or test**
(SDKs, simulator runtimes, platform components, packages, tools — e.g.
`xcodebuild -downloadPlatform`) unless the user explicitly asked for that
download. If the toolchain is missing something, stop and tell the user; a
multi-GB platform download is their call, never the agent's.

Debug builds use `SWIFT_OPTIMIZATION_LEVEL: -Osize` on purpose: plain `-Onone`
makes SwiftUI/SwiftData/Observation 10–50× slower on-device. Trade-off:
step-debugging is imprecise (locals "optimized out"). For a true breakpoint
session, temporarily flip Debug back to `-Onone`.

There's no `.env`. Signing and update keys come from the optional
`Config/Secrets.xcconfig` (gitignored; template `Config/Secrets.example.xcconfig`).
The app builds fine without it.

## The gate: `scripts/verify`

One entry point for every check (factory `standards/gates.md`, #1144). Hooks,
agents and CI all call it. A workflow never repeats its steps.

- Turn the hooks on once per clone (a worktree shares the setting):
  `git config core.hooksPath .githooks`. `pre-commit` keeps the `VERSION` guard
  and runs `scripts/verify --staged`. `pre-push` runs `scripts/verify --changed`
  with `SEPTENA_VERIFY_HEAVY=0`, so a push never waits on the Apple or web
  build. A hook holds no check of its own.
- `scripts/verify --staged`: gitleaks, lint, changelog format and docs
  freshness on the staged files. No build.
- `scripts/verify --changed`: every cheap check; then, if pass 1 is green, the
  heavy areas that the changed paths reach (backend, web, Apple through
  `remote-build`). `--list` prints the plan and runs nothing.
- `scripts/verify`: every area. `scripts/verify --only <area>` runs one part:
  `lint`, `changelog`, `docs`, `secrets`, `backend`, `web`, `apple`, `android`,
  `core`. CI jobs call `--only`. On a machine without an Android SDK or Rust,
  `android` and `core` print "skipped, CI runs it". Never install them.
- Secrets: `.gitleaks.toml`, with a reason for every allowlist entry. A found
  secret is a rotation: file an issue for mz with the step.
- Docs freshness: a doc under `docs/` that describes code has front matter
  `verified: YYYY-MM-DD` and `owns: [paths]`. A doc is stale when an owned path
  has a commit after `verified`. Read the doc against the code, then change the
  doc or move the date. Never move the date without the read. A stale doc
  warns today. `SEPTENA_DOCS_STRICT=1` makes it fail. Plans, proposals and
  historical docs carry no front matter. `FEATURES.md` is generated:
  never add front matter to it.

## Versioning & changelog

Full guide: `docs/VERSIONING.md`. The rules that bite:

- **One `VERSION` file, one tool (factory `standards/versioning.md`).** The
  version lives only in `VERSION` at the repo root. The build number is
  `git rev-list --count HEAD`. `node vendor/factory/version.mjs` is the only
  code that reads them (never edit `vendor/factory/`). `project.yml` and the
  tracked `Config/Base.xcconfig` hold neither number. `scripts/build.sh` writes
  the gitignored `Config/Version.xcconfig`, and every bundle target stamps the
  built `Info.plist` (`scripts/stamp-built-plist.sh`, a `postBuildScripts`
  phase on every bundle target). Android reads `version.mjs --gradle`. Every
  embedded target reads `$(CURRENT_PROJECT_VERSION)`/`$(MARKETING_VERSION)` so
  the whole bundle stays version-consistent; mismatched extensions fail App
  Store validation. `scripts/check-version-wiring.sh` guards this.
- **Sessions never change the version.** Do not edit `VERSION`, do not write
  `version:` in an update, never tag. Only `scripts/cut-release.sh` changes
  `VERSION`, in the commit `chore: release X.Y.Z`. Turn on the hooks
  (see "The gate" above): `git config core.hooksPath .githooks` (once per clone).
- **Release.** `scripts/cut-release.sh` is the one cut: stamp, green check,
  Mac (`scripts/release-macos.sh`, `docs/RELEASING-MAC.md`), Android
  (`docs/RELEASING-ANDROID.md`), TestFlight, Linux (`docs/RELEASING-LINUX.md`), Windows (`docs/RELEASING-WINDOWS.md`),
  under one tag `vX.Y.Z`. It
  dry-runs by default. Only mz runs it (on mz-mini), or an agent when mz says
  so in that conversation. Never in CI. The newest GitHub release must be a Mac
  release: installed copies read their update feed from it.
- **0.9.x is the public beta on every platform (mz, 2026-11-25).** The version
  counts releases on the odometer (`0.9.8` to `0.9.9` to `1.0.0`; minor and
  patch are one digit). mz names `1.0.0` for the public App Store launch with
  `scripts/cut-release.sh --version 1.0.0`.
- **The changelog is one file per visible change** in `changelog/updates/`,
  under the house standard (michellzappa/factory `standards/changelog.md`;
  repo facts in `changelog/README.md`). Write the update in the same PR as
  the change. CI fails a PR that changes app code without one, unless the PR
  description says `Changelog: none`. Never edit `vendor/factory/`. The Mac
  and Android releases read their notes from it and stop when there is none.
  Settings ▸ About ▸ Version history shows the same list inside the app on every platform. Each reads
  septena.app/changelog.json, which the site builds from the same updates.

## Branch & integration discipline

**Commit your own work. The committer-cron is NOT running.** This file used to
say a scheduled job commits green work on `main`, so agents need not commit. That
stopped being true: the newest cron commit is 2026-09-14, and the host has no
crontab entry, no LaunchAgent and no `auto-git-commit.sh`. Two months of sessions
that trusted this paragraph left their work uncommitted. Until the cron is
restored, **commit logically-complete, build-verified units yourself** — see
"Don't leave work uncommitted across sessions" below, which is now your job, not
the cron's. No tracked file holds a build number any more
(`docs/VERSIONING.md`). (Never rewrite shared history.)

**A request goes to closure** (global `~/.claude/CLAUDE.md`, "A new request:
take it to closure", 2026-11-24): a `wt/<name>` branch in a worktree off fresh
`origin/main`, push, PR, green CI, merge, deploy, report. Deployment
is continuous (mz, 2026-11-24): CI deploys the Worker from `main`
(`backend.yml`), and the site is deployed after every push to its `main`. Do
not ask first; check the Deploy job. Store releases stay mz's. That short-lived PR branch is
sanctioned; the rules below forbid long-lived forks.

**Default to committing on `main`. Do NOT create branches unless the user
explicitly asks for one.** The user never asks for branches — every stray
branch in this repo's history was agent-created, and that is exactly what caused
the divergence: each session forked a new branch off a frozen `main`, so two big
features once edited sections, MCP, `Localizable.xcstrings`, and
`CloudKitSchema.md` independently and the *same* display-name commit landed
twice. Work on `main`; commit green units directly. Avoid recreating that:

- **Integrate early.** Land green, build-verified work on `main` as you go. If a
  branch ever does exist (user asked, or mid-consolidation), merge it back the
  same session — don't let it outlive the task or fork siblings off its base.
- **Don't leave work uncommitted across sessions.** Commit logically-complete,
  build-verified units. "BUILT uncommitted" is the anti-pattern that caused the
  divergence — uncommitted trees are also lost to crashes.
- **Rebase before you build on top.** If a feature depends on another branch's
  work, rebase onto it (or onto latest `main`) first, don't develop blind.
- **Hotspot files conflict constantly** because every feature appends to them:
  `Localizable.xcstrings` / `InfoPlist.xcstrings` (string catalogs),
  `CloudKitSchema.md` (the deploy changelog), `project.pbxproj`. Conflicts here
  are almost always **union merges** (keep both additions; renumber changelog
  rows). Frequent integration is the real fix — they drift in proportion to how
  long branches live.
- **When asked to consolidate branches**, first map each with
  `git rev-list --count main..<b>` / `<b>..main`, dry-run merges with
  `git merge-tree`, and confirm a deleted branch's content isn't unique before
  dropping it (a stale branch's work is often already redone on `main`).

**Running parallel sessions? Use git worktrees, not one shared tree.** The user
typically runs 3–5 agent sessions at once, Claude and Gemini/Antigravity both
(Gemini takes more of the work when the weekly Claude credits run out). In a
single working tree they silently clobber each other's files (no conflict, no
warning — just lost work).

**Before you edit or commit in `~/Dev/septena/septena` itself, check it is yours.** Run
`git status`: the branch must be `main` and no rebase, merge or cherry-pick may
be in progress. If another agent's operation is in progress, never touch it (no
`add`, `checkout`, `rebase --continue/--abort`, `stash`). Do your work in a
worktree instead: `scripts/wt-new <name>`, or for a small docs change
`git worktree add --detach <dir> origin/main`, commit, `git push origin
HEAD:main`, then `git worktree remove <dir>`. On 2026-11-21 a Claude session's
`git add` landed inside a Gemini rebase this way. One worktree
per session fixes it structurally: separate working dir (no file collisions) and
separate path-keyed DerivedData (no build contention). Use the helpers:

```bash
scripts/wt-new <name>     # creates ../worktrees/<name> on a short-lived wt/<name> branch
#  …work the session in that dir, build with scripts/build.sh, commit on the branch…
scripts/wt-done <name>    # green-gated merge back to main (build the MERGED tree,
                          # finalize + push only if green, else abort), then cleanup
```

The `wt/<name>` branch is the **sanctioned exception** to "no branches" precisely
because `wt-done` merges it back the *same session* and deletes it — that's the
opposite of the long-lived forks that caused the divergence. Hotspot files
(`*.xcstrings`, `project.pbxproj`, `CloudKitSchema.md`) still conflict at merge;
that's the *good* failure mode — a conflict you resolve (union merge) beats a
silent clobber. `wt-done` refuses to merge a dirty main or an uncommitted worktree;
commit on the branch first (or let the cron do it).

## Architecture invariants (do not violate)

- **Mutators are the write boundary.** Views and App Intents must not write
  SwiftData entities directly when a mutator exists (`TaskMutator`,
  `AreasMutator`, `ProjectsMutator`). The mutator does the optimistic local
  update, queues the change for the task backend, saves context, and posts the
  right notifications.
- **There are no sections.** The life OS (sections, plugins, dashboards,
  HealthKit and provider imports) left in ADR 0017. It lives in
  `michellzappa/septena-life` and under the tag `septena-life-archive`, and it
  no longer ships. Do not add section code, life-OS copy or a link to it.
- **Undo is ONE shared stack** (`SeptenaCore/TaskUndo.swift`), wrapping a single
  process-wide `UndoManager`. Every task surface points at it — the AppKit
  table, the SwiftUI lists, and iOS shake / three-finger undo (the app
  delegates override `UIResponder.undoManager`, the last stop in the responder
  chain, so a focused text field still wins for typing). **Record explicitly at
  the user gesture, never inside a mutator**: the mutators also run for
  backend applies, the 30-day purge, recurrence spawning, and the watch, so
  recording there would put sync traffic on the undo stack and let ⌘Z "undo" an
  edit another device made.
- **Read `DayClock.today` / `DayClock.now` in views**, never `Date()` directly —
  this is what makes day rollover work.
- **App Intents must `await SeptenaServices.shared.start()` before mutating**
  (they can run background-launched).
- **The app does not use iCloud.** It syncs with `api.septena.app` through
  `TaskSyncEngine` (ADR 0002). `CKEngine` never starts; it remains only because
  the mutators still take it as a parameter. Do not build on it.
- **Cross-platform parity — Every-Platform Standard (factory `standards/every-platform.md`).**
  - **Shared logic lives once** (`registry/`, `core/crates/septena-core`,
    `SeptenaCore/`, `android/core`, `android/ui/src/commonMain`, `backend/`);
    a surface only renders it. Multi-task rules and list-shaping logic belong
    in `core/crates/septena-core` with a golden fixture in
    `registry/conformance/`, never re-implemented per shell.
  - **One PR (or linked PRs merged source-first)** changes every surface a
    feature ships on. If a surface genuinely cannot follow in the same PR,
    mark it `partial` or `planned` in `registry/capabilities.json` with an
    open GitHub issue in `refs` (and a single explicit entry in
    `registry/readers-allowlist.json`, never a new `.*` wildcard, if a
    generated reader waits).
  - **PR parity gate:** a PR touching a surface path (`surfaces.*.paths` in
    `registry/capabilities.json`) must update `registry/capabilities.json`
    (and regenerate `features.json` via `node scripts/gen-registries.mjs` and
    `FEATURES.md` via `node vendor/factory/features.mjs --write`) or include
    `Parity: none` in the PR body when no feature changes.
  - **Screen parts:** a part of a screen is an entry in `registry/surfaces.json`
    `<surface>.anatomy.parts` first. The surface-anatomy lint
    (`scripts/lint-surface-anatomy.mjs`, run by `scripts/verify --only lint`)
    fails every platform that does not tag it or list it as a gap with an issue.
  - **Deliberate differences:** `no` (`not_applicable`) cells and intentional
    OS adaptations are documented in `docs/PLATFORM_DIFFERENCES.md`.
  - `.github/workflows/parity.yml` gates every PR on `scripts/verify --only lint`
    (`gen-registries.mjs --check`, `features.mjs --check`, `lint-design.sh`)
    and `vendor/factory/features.mjs --pr`.
    Its job "Registry parity & design lint" runs on every PR, so its status is
    stable. `backend.yml` also runs on every PR: its job "Contract checks"
    passes when the path-filtered backend check passed or did not need to run
    (OpenAPI route inventory, generated files), and fails when it failed. A
    ruleset requires these two contexts (mz decided on 2026-12-08, #829); the
    full build stays optional.
  - The generator is one module per registry in `scripts/registries/` (layout in
    `registry/README.md`); `scripts/gen-registries.mjs` is a shim. Change a
    registry in its module, and run `node --test scripts/registries/*.test.mjs`.
- **Task-row swipes are the platform's own component, or nothing (ADR 0083).**
  On iPhone and iPad the task rows live in the system `List` and carry SwiftUI
  `.swipeActions`; on Android they sit in Material 3 `SwipeToDismissBox`; the
  watch keeps `List` `.swipeActions`. The slots come from
  `registry/actions.json` `swipeActions` (leading = Select, trailing = Delete;
  the watch's own quick verbs in `swipeActions.watch`).
  Never build a swipe from a pan or drag gesture: the hand-built swipes of
  2026-11 (`f3861931`) fought scroll, drag-reorder and back-swipe because the
  container had no system swipe. The row context menu stays the full action
  list.

## The Septena targets

The code targets are `Septena` (iOS), `SeptenaMac` and `SeptenaWatch`
(`docs/SEPTENA.md`).

- **Shared folders own behavior; the root owns composition.** `SeptenaCore`,
  `Septena/Shell/Tasks`, `Shell/Sidebar` and `Shell/UI` hold task behavior for
  iOS and Mac. `Septena/App/` holds the app entry, launch, settings shell, root
  navigation and the AppKit shell, never task business logic.
- **Never copy a task file into `Septena/App/` to tweak it**: copies drift.
- **After touching shared code, build `Septena` and `SeptenaMac`.** The compiler
  catches type-level seams, but NOT the runtime one: a shared view reading a
  new `@Environment(X.self)` crashes at launch if a root forgot to inject it.
  Add it to `septenaSharedEnvironment` (`Septena/Shell/UI/SharedAppEnvironment.swift`).
- **Keep the `Septena` and `SeptenaMac` source lists in `project.yml` in
  lockstep.** The two Mac targets share one list: add Mac sources to the
  `SeptenaMacBase` template (and Mac widget sources to
  `SeptenaMacWidgetsBase`), never to `SeptenaMac` or `SeptenaMacStore` alone.
- The Septena icon is generated, not drawn: recipe in `docs/SEPTENA.md`
  ("Icon Notes").

## Known traps (from prior sessions)

- **macOS keyboard & focus in a `NavigationSplitView`** (a concrete case of the
  "use standard SwiftUI, never get creative" rule under Conventions): unmodified
  keys (Return, arrows) and `.onKeyPress` / unmodified `.keyboardShortcut` are
  **focus-scoped** — they only fire in the column that holds key focus, and the
  **sidebar holds it by default**, so a detail-pane `.onKeyPress(.return)` never
  fires until the detail claims focus (the "Return triggers the sidebar" trap).
  Only **modifier** menu commands (`⌘X`) are global (why `⌘T`/`⌘↩`/`⌘R` work).
  Worse, **Space** in a selected row activates the row's first button — the
  checkbox — so a bare Space *completes the task* (do not bind Space; keep the
  checkbox `.focusable(false)` so it can't be Space-activated). Standard fixes
  only: native `List(selection:)` for selection + arrow nav (never hand-rolled
  tap-gesture selection — it suppresses native keyboard nav and the List's
  click-to-focus); `@FocusState`+`.focused()` to claim detail focus; **modifier
  menu shortcuts** for every keyboard action on the selected row (rename = `⌘R`,
  complete = `⌘↩`, move = `⌘M` / `⌘⇧M`); double-click / right-click for mouse.
  Do NOT bind unmodified Space/Return. The shared shortcut map is
  the registry (`registry/actions.json`, `RegistryActions.shortcuts`): every
  context menu and menu-bar item on both shells renders from it through
  `RegistryMenuResolver` (`Septena/Shell/UI/RegistryMenu.swift`); a shell only
  binds action IDs to handlers. Bare `⌘M`
  is intentionally reclaimed by the focused task list; bare `⌘.` remains the
  system Cancel equivalent and carries a `⇧` here.
  **Two sanctioned exceptions on the task surfaces** (both deliberate,
  documented, and NOT to be "fixed" back to the naive form):
  1. The deep task lists do NOT use `List(selection:)` — they use
     `SelectableScrollList` (`Septena/Shell/UI/SelectableScrollList.swift`).
     On iOS its container is a plain system `List` (no insets, separators or
     row backgrounds; ADR 0083), on macOS a `ScrollView`/`VStack`. Either way
     it re-earns native selection + arrow-nav
     (reusing the canonical selection token, reclaiming focus on release, never
     binding Space) *because* it can host inline-editable content that a native
     `List` can't. Native-`List` surfaces (sidebar, Next) keep the pure-native
     path via `ListKeyboardNavigation`. So "never hand-rolled tap-gesture
     selection" holds for native `List`; `SelectableScrollList` is the vetted
     container when a surface needs both selection AND inline editing.
  2. On iPad, row-level shortcuts ARE published via **gated hidden zero-frame
     buttons** (`rowCommandShortcutsEnabled`), the one place the "no hidden
     shortcut buttons" rule is intentionally inverted — because publishing
     `.focusedSceneValue(\.taskActions)` from a split-view detail SIGKILLs iPad
     (so those publishers stay `#if os(macOS)`).
  Otherwise the ban stands: no `NSEvent` monitors, no ungated hidden buttons.
- **Never hang `.task` / `.onAppear` / `.onReceive` off a `Group`.** A modifier
  applied to a `Group` is applied to each of the group's **children
  individually** — so a `Group` whose branches all resolve to nothing has no
  child to attach to and the modifier simply never runs. This deadlocks any view
  whose loader lives there: Septena's Next feed rendered no rows cold (no
  suggestions yet, every trio block empty, the empty row gated behind
  `hasLoaded`), so `.task` never fired, so it never loaded, so it never rendered
  rows — permanently blank below the page header, with no "Nothing here yet"
  either, and `.onReceive`/`.onChange` equally dead so nothing could recover it.
  Hang lifecycle off a container that always exists (`VStack`, `List`); Septena's
  `NextView` was unaffected only because its `.task` sits on a `List`. Verified:
  identical content fires 0 times in a `Group`, 1 time in a `VStack`. Not
  greppable (the scanner can't see what a modifier attaches to) — this note is
  the guardrail.
- **`NSTableView` batch updates apply INCREMENTALLY — never feed them
  `inferringMoves()`.** Unlike `UITableView` (all indexes relative to the
  pre-batch state), each call inside `beginUpdates()`/`endUpdates()` is relative
  to what the preceding calls left behind. A `CollectionDifference` move's
  `associatedWith` offset is in the *original* array's coordinate space, so by
  the time `moveRow(at:to:)` runs, earlier removes/inserts have shifted it and
  it grabs whichever row slid into that slot. In Septena's AppKit Today list
  this moved the *group header* instead of the task — the task rendered under
  the wrong heading and read as a duplicate, with neighboring titles offset
  (surviving rows keep their cached cells and aren't re-fetched, so nothing
  self-corrects). Use a **plain** `difference(from:)` and apply
  remove+insert; that's exactly what the incremental batch is defined for, and
  a row changing groups should leave and arrive anyway. Enforced by the
  `appkit-inferring-moves` lint rule.
- **A `.plain` row Button is only tappable where it draws.** `.buttonStyle(.plain)`
  (and the plain-derived `PlainHoverRowButtonStyle` / `InertButtonStyle`) opts the
  row out of the list cell's tap target, so SwiftUI hit-tests the drawn label
  only: the `Spacer()` and every trailing gap are dead zones, and a tap near the
  right edge of the row silently misses. The row still *looks* full width, so it
  reads as "the app ignored my tap". Fix: `.contentShape(Rectangle())` on the
  label (`LogRow` carries one, which is why log rows in drawers are fine). Two
  cases need no shape — a label with its own opaque `.background(…)` fill (that
  shape is hit-testable), and a default-styled Button inside a `Form`/`List`
  (the cell supplies the target). Enforced by the `row-dead-zone` rule
  (`scripts/lint-row-tap-targets.py`, run from `scripts/lint-design.sh`).
- **No inline `TextField` swapped into a *selectable* native `List` row.**
  Replacing a row's `Text` with a focusable `TextField` (then removing it) on
  edit corrupts a native `List`'s focus/selection on macOS — after the edit ends,
  clicks stop selecting, ↑/↓ die, and the field's selected text lingers. Every
  focus workaround just moves the breakage (claim focus → dead clicks; don't →
  orphaned focus after edit). So on macOS, **task title editing happens in the
  composer** — expand-in-place inline (in `SelectableScrollList`, which tolerates
  the field) or the drawer inspector — never a raw `Text`→`TextField` swap in a
  row, and native-`List` surfaces (sidebar) rename via an alert/the composer.
  Inline-edit-in-row is fine on iOS (no split-view focus war) and fine for a
  *non-selectable* dedicated row (the quick-add line).
- **A folding Mac composer row lays out as the closed row.** The fold
  shrinks the row with the `KitComposerCell` still on screen and swaps in the
  task cell only at the end. `collapseComposer` calls `prepareToFold()` first:
  one tail-truncated title line, no re-measuring, height callbacks off.
  Without it a wrapped title kept its open frame in the one-line band (#848).
  `configure` restores wrapping, so a pooled cell opens at full height. The
  controller's height callbacks also check `composingTaskId == task.id`.
- **A rolled-back save looks exactly like "the user typed nothing" — never
  purge on that evidence alone.** `StoreHealth.save` rolls the context back
  when a save fails, so the write is discarded and the row keeps its old
  value. For an inline-create draft that old value is the empty title it was
  born with (`mutator.create(title: "", deferPush: true)` — the row exists,
  with an id, before the user types). The fold then read the store, saw no
  title, and called `mutator.purge` — a hard delete, no trash entry. The task
  the user had just typed was destroyed, and nothing said so. This is the
  "saving inbox items is flaky" report.
  **The rules, all four purge paths:**
  1. Mutator writes report their result. `TaskMutator.update`,
     `TasksBackend.update` and `commitAndPush` return `Bool`
     (`@discardableResult`, so plain field writes keep their shape). Any caller
     that DESTROYS a row on the strength of a write must check it.
     `complete`, `uncomplete` and `cancel` return `Bool` too (#826). A
     repeating task's close and its next occurrence commit in ONE save
     (`commitClosing`); Android does the same with
     `TaskStore.writeLocalAndEnqueueAll`, web with one IndexedDB transaction.
  2. Purge needs evidence the user typed nothing, not just an empty store.
     On macOS read `KitComposerCell.pendingTitle` — the field contents survive
     a rolled-back save. On iOS gate the host's `onVanish` on `draft.canSave`.
  3. A path that cannot ask the write (the iOS filter-change sweep runs a
     runloop later) consults `mutator.lastWriteFailed(id:)` and fails CLOSED.
  4. Register an undo entry only after the write lands. An undo for a
     rolled-back rename claims it can restore a title that was never replaced.
  A wrongly-kept blank row costs one ⌘⌫. A wrongly-purged task is gone. Bias
  every ambiguous case toward keeping the row.
  No `scan` rule: the defect is the ABSENCE of a guard near a `purge` call, and
  a line regex cannot see that. Most of the seven `.purge(id:)` call sites are
  a legitimate user-initiated Delete Permanently, so a rule that flagged them
  all would just collect `septena-lint:allow` comments. This note is the
  guardrail, same as the `Group` lifecycle trap above.
  **A rolled-back save now reports itself.** `StoreHealth.noteSaveFailure`
  mirrors into `StoreHealthState.shared` (`@Observable`), which drives two
  surfaces in `Septena/Shell/UI/StoreHealthNotice.swift`: `.storeHealthAlert()`
  at the moment of loss, and `StoreHealthSettingsSection` for the running count
  (Septena ▸ Advanced ▸ Data Tools; Septena ▸ Settings ▸ Account). Both render
  nothing while the count is zero. It is an alert, NOT the `SeptenaToastStore`
  snackbar — that is a one-line auto-dismissing confirmation with an Undo, and
  a lost write is neither confirmable nor undoable, so a notice the user can
  miss would just reproduce the original complaint. Septena's Mac shell is pure
  AppKit with no SwiftUI view to hang a modifier on, so it observes
  `StoreHealthState.failureNotification` and raises the same words as an
  `NSAlert` sheet, guarded against stacking (a wedged context fails every save
  the same way).
  A write the backend refuses raises the same alert
  (`StoreHealthState.noteRefusedWrite`, from `TaskSyncEngine.noteRejected`):
  the repair pull takes the edit back, so it is a lost write too (#617). The
  copy is the registry prompt `changeNotSaved`, which Android shows as well.
  A refusal past a ceiling (ADR 0092: `task_limit_exceeded` and the other
  `*_limit_exceeded` reasons) shows `taskLimit` or `ceilingReached` instead
  (`StoreHealthState.Prompt`). A rejected attachment with
  `attachments_not_in_plan` raises nothing: the file stays local.
  Related, still open: `deferPush` means a new row is local-only until the
  first title write, so a crash in that window leaves a titleless task.
- **A stored `@Model` property must not reuse an `NSManagedObject` method
  name.** SwiftData sits on Core Data, so the name collides at runtime with no
  compile error. `entity` broke fetch predicates (SQL generation threw), and
  `entityName` made reads trap after a save (Core Data's own method shadowed
  it). Before you add a stored name, check
  `NSManagedObject.instancesRespond(to: NSSelectorFromString("name"))` for the
  getter and the setter. Enforced by the `model-reserved-name` lint rule
  (entity, entityName, objectID, description, isDeleted,
  managedObjectContext, isFault, hasChanges).
- **Never build every task to read a few.** `LocalCache.allTasks` /
  `liveTasks(in:)` build a row object for each live task, logbook included,
  and each one decodes JSON. Every task change makes the open list, both
  sidebars and the area page read the store again on the main actor, so a
  whole-store read there runs on every tap and grows with the user's
  history. Pick by id with `liveTasks(ids:in:)`. Count from
  `liveAggregateEntities`. Read rings through `projectCompletionRatios`
  (memoized). Fetch Today and its band once with `todayAndTriage`. Never read
  the store in a view `body` or `init`. The full rules are in
  `docs/LAUNCH_PERF.md` ("Interaction performance"). The id-lookup form is
  enforced by the `whole-store-id-lookup` lint rule. The rest is not
  greppable, so this note is the guardrail.
- **AppKit does not load a collapsed split-view pane.** A view controller in a
  collapsed `NSSplitViewItem` has no view until the pane first opens, so its
  stack views are empty. `NSStackView.setCustomSpacing(_:after:)` raises for a
  view that is not in the stack. AppKit swallowed the exception inside event
  handling: the app stayed alive, with a menu bar and no window (2026-11-24:
  `SeptenaKitInspectorController.show` during the shell window's `init`).
  `SeptenaApp.init` now registers `NSApplicationCrashOnExceptions`, so an
  exception ends the Mac app with a crash report, as on iOS and Android.
  Guard every entry point that is called from outside the pane with
  `isViewLoaded`, hold the state, and apply it in `loadView`. Not greppable;
  this note is the guardrail.
- **SwiftUI owns the toolbar of an AppKit window it hosts.** When an
  `NSHostingController` is a window's content, SwiftUI swaps in its own
  toolbar while the page has toolbar items and sets `window.toolbar` to nil
  when it has none. The title bar height follows: Settings ▸ Agents (a +
  button) was 52 pt tall, General 32 pt, so the traffic lights jumped between
  panes. `.toolbar(removing: .sidebarToggle)` was not the cause: the sidebar
  toggle is not bridged at all. Build every such window with
  `KitHostingWindow(hosting:chrome:)` (`Septena/App/SeptenaKitHostingWindow.swift`),
  which never accepts a nil toolbar. Enforced by the `appkit-hosting-window`
  lint rule.
- **No launch or load state without an exit.** A gate or spinner must end on
  success, failure and timeout. Android's first-run gate waited on a sync with
  no limit; the watch lists kept their spinner after a failed fetch. Bound the
  wait, and show the failure with a Try Again.
- **A deep SwiftUI view type overflows the iOS main-thread stack at launch.**
  The crash is `EXC_BAD_ACCESS` in `swift_getTypeByMangledName`, before any
  view draws. `TaskListView.taskListRows` hit it: a large `@ViewBuilder`
  `switch` nests every branch into one generic type. The fix type-erases each
  branch with `AnyView`. Keep large `@ViewBuilder` switches shallow, or split
  the branches into their own views. macOS has a larger main stack, so a Mac
  build that runs does not prove iOS is safe. Not greppable; this note is the
  guardrail.
- **iOS aborts on a menu shortcut that UIKit already owns.** A SwiftUI command
  with ⌃⌘S collided with UIKit's own Show Sidebar and crashed at launch and on
  typing. A shortcut the platform reserves stays inside `#if os(macOS)`. Before
  you add a `.keyboardShortcut` to a command that iPad also compiles, check the
  system menu for the same keys. Not greppable (the collision depends on the
  platform's menus); this note is the guardrail.
- **Area, Project, and Tag `position == 0` means UNSET — never sort `0` first
  and never write 0-based reorders.** Canonical Apple ordering
  (`SeptenaCore/TaskStructureOrder.swift`) assigns **1-based** positions
  (`1..N`) on reorder and leaves new/never-reordered rows at `position = 0` (or
  `null`). Both `0` and `null` MUST sink to the bottom in case-insensitive
  alphabetical order, never ahead of `1, 2, 3…`. Sorting with
  `position ?? 0` or `position ?: Double.MAX_VALUE` (or SQL
  `ORDER BY position IS NULL, position`) breaks parity across devices — Web
  (#702), Android (#758), and `TaskStore.ts` all hit this exact bug.
  - **Reads:** use the shared helper on every surface (sidebars, pickers,
    grouped lists, MCP/REST): `TaskStructureOrder.orderedAreas/orderedProjects`
    (Apple), `StructureOrder.orderByPosition` (`android/core`),
    `orderByPosition` (`web/src/lib/listOrder.ts`), and
    `ORDER BY (position IS NULL OR position = 0), NULLIF(position, 0), lower(title), id`
    (`backend/src/store/TaskStore.ts`).
  - **Writes:** explicit reorders always write `1..N` (`idx + 1`). Appending a
    new Area or Project without an explicit index writes `max + 1` only when
    every existing sibling already has a positive position, and `0` otherwise
    (`StructureOrder.nextAppendPosition` / `nextStructurePosition`) so a new
    item never jumps ahead of existing `0` rows.
  - **List-grouped views:** Today (when `todayGroupByList` is on), Anytime, and
    Starred all group in exact sidebar order (unfiled → each area's direct
    tasks then its projects → standalone projects) via `TaskListOrder.byList`
    (Apple), `groupTasksByList` (Web), and `groupByAreaAndProject` (Android).

## Where truth lives (priority order)

1. **Code** — always wins.
2. `docs/DesignSpec.md` — the canonical design system (typography, color, the
   three-tier iconography rule, row anatomy, spacing, motion). When it conflicts
   with code, the code is wrong.
3. `docs/IDENTIFIERS.md` — stable id/title model and wire contracts across app,
   backend, and MCP.
4. `README.md` — architecture overview.
5. `docs/*_HANDOFF.md`, `docs/*_PLAN.md` — historical migration/feature notes. **Often stale; verify against code before acting.**

## Layout map

- **On disk (mz, 2026-11-27):** `~/Dev/septena/` is a plain folder, not a repo.
  It holds `septena/` (this repo, `septena/septena`), `site/`
  (`septena/site`), `orb/` (`septena/orb`, the desk-toy firmware),
  `worktrees/` (every worktree, made by `scripts/wt-new`) and `_archive/`.
  Never nest a repo inside this public repo.
- `SeptenaCore/` — models, SwiftData (`Persistence.swift`), task sync
  (`TaskBackend/`), import, mutators, `SeptenaServices.swift` (process-wide
  runtime singleton).
- `Septena/App/` — navigation state and the shared content view.
- `Septena/Shell/` — tasks, sidebar, settings, on-device AI, shared UI.
- `Septena/App/` — Septena's composition root only (app entry, welcome, settings
  shell, root navigation, assets, entitlements). Task behavior never lives here.
  iPhone has NO tab bar: the list is the root of one navigation stack
  (ADR 0024). Never add one back, in the app or in any mock.
- `SeptenaWatch/` + `SeptenaWatchComplication/` — watch app & complication
  (`docs/WATCH.md`). `SeptenaWidgets/`, `ShareExtension/` — extensions.
- `android/` — the Android app. `core/` — the shared Rust core. `backend/` — the
  task backend and MCP server. `registry/` — copy, actions and settings.
- **Marketing lives in `michellzappa/studio` (private, `~/Dev/septena/studio`,
  moved out 2026-11-27):** the App Store and Play Store panels, capture,
  metadata and upload (`appstore/`, `fastlane/`), the store copy docs
  (`docs/APPSTORE-SEPTENA.md`, `docs/APPSTORE.md`, `docs/PLAYSTORE.md`), the
  3D, bento and photo studios and the logo galleries. It reads this repo's
  `registry/` and runs the screenshot UI tests here, so those stay here, with
  the icon generator (`scripts/dial-svg.mjs`) and the Play Store release
  notes (`android/playstore/whatsnew/`). Uploading is outward-facing: run it
  only when mz asks; never a binary, never a review submission.
  The Mac is the macOS platform of the same App Store Connect record as
  iPhone and iPad (one bundle id, universal purchase, mz 2026-11-26), with its
  own deliver run (studio `docs/APPSTORE-SEPTENA.md`). studio `docs/APPSTORE.md` is the retired life-OS record.
  For generated Photo Studio lifestyle images and device variants, use
  studio `docs/photo-studio/SKILL.md`. A device screen in a photo is always a
  composed PNG, never a generated screen: studio `docs/photo-composite/SKILL.md`.

## Conventions

- **Use standard, default SwiftUI. Never get creative.** Reach for the
  first-party, idiomatic API every time — `List(selection:)` for selection and
  arrow-key nav, `@FocusState`/`.focused()` for focus, `.onSubmit` / a focused
  `TextField` for inline editing, `.commands` + a *modifier* `keyboardShortcut`
  for global keys, native `.contextMenu`, `NavigationSplitView`
  for sidebar+detail. If something "needs" an `NSEvent` monitor, a hidden
  zero-frame shortcut button, a hand-rolled tap-gesture selection, an AppKit
  bridge, or any clever workaround to behave, **stop** — that's the signal the
  approach is wrong, not that it needs more cleverness. Prefer the platform's
  default behavior over a bespoke one even when the default is slightly less than
  what you imagined; a standard pattern that works beats a creative one that
  fights the framework (and that we then chase across sessions). When the
  idiomatic API genuinely can't do it, say so plainly and pick the closest
  standard behavior — don't invent.
- **A power feature appears on the act that needs it.** Septena is a plain
  list for a beginner and a full planner for a power user, on the same
  screen. A new capability shows when the person does the thing that needs
  it (gives a task a time, drops it on the Agenda), and at most one switch
  turns on the rest. No new screen, tab, mode or onboarding step for it. A
  person who never does the act never sees the feature (ADR 0090, mz,
  2026-12-10).
- **Never write a list of instances into copy.** Importers, agents, platforms,
  lists and languages each have one canonical list (`registry/import-sources.json`,
  `capabilities.json`, `destinations.json`). Copy either says the general thing
  ("Import from other task apps") or is built from that list, with its status.
  A hand-written "Import from X and Y" goes stale when Z ships (mz, 2026-11-25).
- **Every color a person picks is a fruit accent.** Tags, avatars, accents
  and any new color choice read `registry/tokens.json` `fruitAccents` (ADR
  0019). Never add a second palette, never use system colors (`.blue`,
  `systemOrange`) for a user color. Before you add a color, search
  `tokens.json` for the list that exists (mz, 2026-11-28).
- **A task row draws only what the registry lists (ADR 0068 §5).** The
  checkbox forms, the unread dot, the box marks and every row item come from
  `registry/surfaces.json` `taskRow`. No platform adds a ring, dot, word,
  pill, tint or looping animation of its own: a new mark is a registry entry
  first and ships on every platform (iOS, iPad, Mac, watch, widgets,
  Android, Windows, web, the site's minis and the orb) in the same change.
  Tag each draw site `row-mark: <id>`. `scripts/lint-row-anatomy.mjs`
  checks the tags, the removed marks and raw colors; a platform that cannot
  draw a part yet gets a gap with an issue in `scripts/row-anatomy.json`.
- **Same behavior on every platform.** iPhone, iPad, Mac and Android do
  the same thing for the same feature. A platform-specific behavior needs a
  strong reason (a platform rule, a missing API, a different input device),
  written in a comment where the branch lives. "It was built that way first"
  is not a reason. When you find one platform drifting, fix it on all of them
  in the same change, or file an issue for the platform you cannot reach.
  A screen lists its parts in `registry/surfaces.json` (`<surface>.anatomy`,
  `doing` first), and each platform tags each draw site
  `surface-part: <surface>.<part>`. `scripts/lint-surface-anatomy.mjs` fails
  a platform with no tag and no gap in `scripts/surface-anatomy.json`, a tag
  for a part the registry does not list, and a gap whose tag is present.
- **No email address anywhere (mz, 2026-11-26, ADR 0054).** Support is the
  in-app Contact Support form and https://septena.app/support, which both go
  to the Septena workspace in Starlings (`docs/SUPPORT_SPEC.md`). Never write
  mz's address, a company address or a role address (`support@`,
  `contact@`) into copy, a page, a doc, a README, a registry string or code.
  Link to `/support` instead. The privacy policy is the one page with an
  address (`PRIVACY_EMAIL` on the site). A store or reviewer form that
  requires an address carries `septena-lint:allow contact-email` with the
  reason. Enforced by `scripts/lint-contact-email.sh` (run from
  `lint-design.sh`, so CI fails on a new address).
- **No new English literal or SF Symbol name in a component (#1225, #947).**
  Text people read in `web/src/components`, `desktop/src` and the Apple
  targets (app, watch, widgets, share extension, App Intents, notifications)
  comes from the registry: `registryText(...)`, `localized(...)` or a
  generated `Registry*` constant. `scripts/lint-english-copy.py` fails on a
  new capitalized literal in JSX text, `aria-label`, `placeholder`, `title`,
  toast and confirm calls, Kotlin `Text(...)`, and SwiftUI `Text`, `Label`,
  `Button`, `navigationTitle`, `String(localized:)` and `title:`-style
  arguments. Icons come from `registry/icons.json`:
  `scripts/lint-raw-symbols.py` fails on a new `systemName:` /
  `systemImage:` literal (baseline `scripts/raw-symbols-baseline.json`).
  Existing hits sit in `scripts/english-copy-baseline.json` and leave when
  moved to the registry (`--write-baseline` after a fix). A false hit goes in
  `scripts/english-copy-allowlist.json` with a reason. CI runs it in
  `parity.yml`.
- **Never name platforms in copy (mz, 2026-11-26).** Every platform
  (iPhone, iPad, Mac, Windows, web, Android, Watch) gets every feature: the
  paywall, MCP and agents, sharing, accounts. Copy, registry strings, skill
  briefs and docs say "every device" or "another device", never "iPhone, iPad
  and Mac". Per-platform detail appears in exactly two places: the
  comparison (build-state) table and the changelog.
  `scripts/lint-platform-copy.mjs` (run from `lint-design.sh`) enforces it.
  It scans every string in `registry/*.json` and `registry/cast/`,
  `backend/skill.md`, `backend/onboard.md` and `TasksSkill.swift`. It skips
  per-platform data: `capabilities.json`, `device-frames.json`, ids, keys,
  symbols and URLs. In Markdown and Swift, put
  `septena-lint:allow platform-copy` on the line. JSON holds no comments, so
  a JSON exception is an entry in the script's `ALLOW` list, with a category
  and a reason. An entry that no longer matches fails. The category
  `control-location` ("press ⌃⌥Space on your Mac") is an open question for
  mz.
- **A temporary gap is not a product fact (mz, 2026-11-26).** "Android
  cannot create an account yet", "checkout is closed", "limits only log" are
  states of the build. Every platform gets every feature, and a plan or
  platform that exists is shown as existing (Pro exists, Android exists).
  Never write copy, status lines, specs or audit findings that present a
  build gap as how Septena is, and never change copy to match a gap. A gap on
  one platform is a parity bug: fix it or file it. Say "not yet" only where a
  person acts on it today, and say it once for the whole product, never per
  plan or per platform: closed checkout is `checkout.notice` under every paid
  plan, never "You can't buy Pro yet". Copy never tells a reader to write in,
  email or contact mz to get a plan or a feature (ADR 0059). A `planned` cell in
  `registry/capabilities.json` means "not built yet", never "not in the
  product".
- **One selection/target language per surface — NEVER two.** There is exactly
  ONE visual treatment for "this row/item is selected, focused, hovered, pressed,
  or a drop target" on any given surface, and it is the app's canonical token
  (`Theme.listSelectionFill` via `SelectableListRowBackground`, with native
  rings suppressed by `.septenaSuppressListCellSelection()`). When a new
  interaction needs to emphasize a row (a drag drop-target, a hover, a keyboard
  focus), it **reuses that token** — it does NOT invent a second style (a
  different color, an accent fill vs. a neutral fill, an outline vs. a fill, a
  bespoke overlay, or the raw platform selection ring left un-suppressed). Two
  competing highlight systems visible on one surface at the same time (e.g. a
  blue outline on the selected row and an accent fill on the drop-hover row) is a
  **bug**, full stop — it reads as chaos. If you catch yourself adding a
  highlight, first find what the surface already uses for emphasis and reuse it.
  The three sanctioned shapes live in
  `Septena/Shell/UI/SelectionLanguage.swift` (see `docs/DesignSpec.md` §4.5):
  full-bleed `SelectableListRowBackground` for a list row, inset
  `InsetSelectionBackground` for a palette / source-list row, and
  `SelectableChip` for a chip / segment / filter. **An inset highlight on an
  ordinary list row is the "selection floating on top of the row" bug** — inset
  is only for palettes.
- **The app accent is the PLATFORM accent (decided 2026-11-19: "feel as native
  as possible").** No target sets `ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME`,
  so controls, toggles, menus and native selection use the system accent (the
  user's System Settings accent on macOS, blue on iOS). It used to be adaptive
  ink (black in light, white in dark); code written for that era may still
  assume ink. Selection fills are an accent WASH with normal
  ink text in the focused pane and gray elsewhere (decided 2026-11-19: the
  task app has no arbitrary section colors, so the accent can mean
  "selected") (`Theme.listSelectionFill`, `SeptenaKitTheme.listSelectionFill`),
  never a solid bar with white text. Selected chips use a **wash plus matching ink**
  (`SelectableChip` / `SelectableChipStyle`), contrast-safe for any tint in both
  appearances.
- **Motion is gated centrally — never bare `withAnimation` / `.animation(_:value:)`.**
  Use `a11yAnimate(_:) { … }` (drop-in for `withAnimation`, no environment
  needed), `A11yMotion.run` (when `@Environment(\.a11yMotion)` is already in
  scope), or `.a11yAnimation(_:value:)`. `LogCommit.swift` and
  `CommitMotion.swift` are the two documented exceptions — they gate once at the
  overlay.
- **Haptics: one vocabulary, chosen by meaning.** Call `Haptics.press /
  selection / commit / threshold / success / warning` (or `play` for a
  composed pattern) at the user gesture; never build a feedback generator at
  a call site (lint rule `haptics-direct-generator`). `.sensoryFeedback` is
  for local view state only, never task data: sync and undo change task data
  too. The one exception: a proposal dropping into the Inbox band, a
  ghost check, an agent reply (the corner dot pops) and an agent hand-back
  to Review play one soft pattern each (§3.1, mz 2026-12-01). The shared
  verbs are silent on the Mac; the AppKit shell calls `KitHaptics`
  (trackpad) only at a pointer gesture, such as a drag snap, a drop or a box
  click. Table and rules: `docs/HAPTICS_SPEC.md`.
- **`scripts/lint-design.sh` enforces the above and runs from `scripts/build.sh`
  before the build lock.** A violation fails the build. Genuinely sanctioned
  exceptions get `// septena-lint:allow <rule-id>` **on the offending line**,
  with the reasoning in a comment above. Typography rules are advisory notes
  (a drift budget being paid down), not blockers. When you rediscover a
  convention the hard way, add a `scan` rule there as well as documenting it.
- **All *app* documentation lives in `docs/`.** Any new `.md` — plan, handoff,
  spec, design note, feature write-up — goes in `docs/`, never the repo root. Root
  is reserved for the canonical set only: `README.md`, `AGENTS.md`, `CLAUDE.md`,
  `GEMINI.md`, `SECURITY.md`,
  `LICENSE`, `NOTICE`, `project.yml`. Reference docs by their `docs/…` path.
- **Planning: start at `docs/README.md`.** It indexes every doc with a status
  and sets the rules: decisions as ADRs in `docs/adr/`, features as specs,
  order in `docs/ROADMAP.md`, work as GitHub issues + milestones on
  `septena/septena`. Write an ADR before a spec that rests on a
  hard-to-reverse decision. Mark a superseded doc with a header; never delete
  or move it. **Septena is leaving iCloud** (ADR 0002): new specs design for
  the own backend only.
- **Connectors are allowed; agents stay one way in (ADR 0082, supersedes
  0038).** A connector (sync, capture feed, "send to Septena" action) is a
  feature like any other, filed as an issue. It writes through the same store
  rules as an agent: the source reference, the duplicate check, the memory of
  turned-down items, and the Inbox. Prefer an open protocol (CalDAV, IMAP,
  iCalendar) over a vendor API (ADR 0081). The agent source prompts stay.
- **This repo is PUBLIC — keep only app-relevant docs here. Strategy lives in the
  Septena Starlings workspace** (`septena.starlings.work`, Docs `/strategy` and
  `/brand`, connector "Starlings: Septena"). Competitive strategy, positioning,
  messaging, the supporter model, the feature catalog and the **book**
  (`/strategy/the-instrument-manifesto`) do NOT belong in this repo. When the
  work is strategy/positioning/book copy, edit it *there*, not here. The copies
  in `../site/docs/` are older; the workspace wins. App engineering docs
  (schema, design spec, plans, specs) stay public in this `docs/`;
  `docs/MAKER_IDENTITY.md` stays here too because it sources in-app maker copy.
- **Feature map of the task app:** Starlings Docs
  `/product/feature-map-septena-task-app` lists every user-facing feature of
  Septena (the Apple targets), with UI names vs code names, status per
  platform, and how features connect. Read it before you write copy, specs,
  issues or agent briefs. When you ship, remove or rename a user-facing feature,
  update its row in the same session. Code wins over the map. Status per
  platform lives only in `registry/capabilities.json`. The generator writes
  `features.json` from it, and `node vendor/factory/features.mjs --write`
  renders `FEATURES.md`. Never edit those two by hand. Edit the JSON, then run
  `node scripts/gen-registries.mjs`. **A PR that touches a surface path
  updates `registry/capabilities.json` (regenerating `features.json` and
  `FEATURES.md`) or includes `Parity: none` in the PR body when no feature
  changes** (factory `every-platform` standard). A `partial` or `planned` cell
  names an open issue in `refs`; deliberate `no` cells and OS adaptations live
  in `docs/PLATFORM_DIFFERENCES.md`. (`/strategy/feature-catalog` is the older
  catalog of the retired life OS.)
- **Help follows the feature (ADR 0065, mz 2026-11-28).** A PR that ships,
  changes, renames or removes something a user sees also updates its help.
  In `registry/capabilities.json` each shipping capability names its site
  guides in `docs` and its site scene in `mini` (a `SceneId` from the site's
  `lib/task-ui/model.ts`, or `"none"` when no task screen shows it). Either
  may be `{ "pending": "<septena/site issue URL>", "since": "YYYY-MM-DD" }`.
  **A feature is done when its guide, mini and updates entry are on
  septena/site `main` (septena#926).** The agent that ships a capability
  opens and merges the septena/site PR for its guide, mini and updates entry
  (a `changelog/updates/` file whose `feature` is the capability id) in the
  same session. `pending` names a site PR or issue that is open now, never
  "later". The site build fails on a `pending` entry older than 7 days, a
  `mini` scene that does not exist, and a shipping capability with no
  updates entry; only the entries in the site's
  `scripts/help-pending-grandfathered.json` pass, and that list only
  shrinks. A removed
  or renamed concept adds its old name to `registry/retired-terms.json`. A
  word a user must understand gets its one-sentence meaning in the registry,
  never only on the site. Help, docs and marketing describe the app as it is.
  `gen-registries.mjs --check` fails on a shipping capability without
  `docs` or `mini`; `scripts/lint-retired-terms.mjs` (run from `lint-design.sh`) fails
  on a retired term in registry copy, the agent briefs and `skills/`.
- **No new use of the old app name (#1452).** `scripts/lint-retired-name.mjs`
  (the `retired-name` step of `scripts/verify --only lint`, so CI runs it) runs
  `git grep -i` for the retired app name over tracked files. It fails on each
  file:line outside `scripts/septask-allowlist.txt`. The allowlist has one
  `<path or glob> # reason` entry per line: exact paths first, globs only for
  whole classes (ADRs, generated files, test fixtures). It holds the old URL
  scheme, old client names, stored-key migration and history docs. Rename a new
  hit to Septena. Add an entry only with a reason.
- Match surrounding code: comment density, naming, idiom.
- **Maker voice & identity** (the "made by mz" story across app, site, support,
  journal) is specified in `docs/MAKER_IDENTITY.md` — pull facts and copy blocks
  from there, never invent maker claims. Every claim must trace to its data row;
  the banned list (no "late nights" etc.) is binding.
- **One MCP server: the task backend connector.** It is
  `api.septena.app/mcp`, served from `backend/src/shadow/mcp.ts` (Cloudflare
  Worker / TS). The in-app macOS server (`SeptenaCore/MCP/`) was removed on
  2026-11-21 (commit `7b101882`), and the old CloudKit gateway
  (`mcp.septena.app`) was decommissioned on 2026-11-20. Docs that still
  describe "two servers, edited in lockstep" are history. An MCP tool change
  lands in `backend/` plus the docs and skill briefs in the same change. Keep
  `backend/skill.md` and `Septena/Shell/Tasks/TasksSkill.swift` (the brief in
  Settings ▸ MCP Skills) in sync with the backend's tools. The skills in `skills/<name>/SKILL.md`
  (ADR 0050 §6) are single procedures from that brief; the site serves them at
  `septena.app/skills/<name>/SKILL.md`. A rule change lands in the brief and in
  every skill that states it. Each capability in `registry/capabilities.json`
  names the tools that reach it in `agent` (or `"none"`): a new or renamed
  tool updates it. The agent loop (`tasks_claim`, `tasks_release`,
  `tasks_agent_events`, `tasks_activity`) lives in `src/shadow/agent.ts`: a
  claim needs the Durable Object's single writer, and its rules (leases, the
  human-only stop, pause, run budget) are enforced in `TaskStore`, not in tool
  code. See ADR 0008.
- **The agent contract is generated (ADR 0050).** `api.septena.app/openapi.json`
  comes from the /v1 Zod validators listed in `backend/src/api/openapi.ts`;
  `docs/agent-spec/spec.md` and `schema.json` come from
  `docs/agent-spec/spec.src.md`, `registry/entities.json` and the refusal
  table in `backend/src/errors.ts`. After a change to a /v1 route, a
  validator, an entity column, a refusal code or the spec source, run
  `pnpm run gen:contract` in `backend/` and commit the output. Backend CI
  runs it with `--check`, and a test fails when a new /v1 route is not in
  `ROUTES` or `INTERNAL_ROUTES`. The site copies the spec, the schema,
  `registry/conformance/*.json` and `docs/agent-spec/conformance/run.mjs`
  at build time. Never edit the generated files by hand.
- **The MCP server is DUAL-ERA and must stay that way.** MCP revision
  `2026-07-28` made the protocol stateless (no `initialize`, no
  `Mcp-Session-Id`, no GET stream; version + client identity ride in
  `params._meta` and mirrored HTTP headers). The server implements it —
  `server/discover`, `resultType`, `ttlMs`/`cacheScope`, header validation
  (`-32020`), honest version negotiation (`-32022`) — **while still answering
  the legacy `initialize` handshake**, because Claude's connector and every
  existing `claude mcp add` registration still speak the old shape. Deleting
  the legacy path takes the live connector offline. The era rules and
  constants live in `backend/src/protocol.ts`.
