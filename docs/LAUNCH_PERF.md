---
verified: 2026-12-26
owns:
  - SeptenaCore/Logging.swift
  - Septena/App/SeptenaLaunch.swift
  - Septena/App/Assets.xcassets
  - SeptenaCore/TodaySnapshot.swift
---

# Launch performance (Septena task app, iOS)

Status: active. Issues #80 (measure), #81 (draw Today first), #82 (launch
screen, Today snapshot, skeleton rows).

**Target:** under **400 ms** from tap to a real Today list on iPhone Air,
cold launch, Release build.

## Signposts

All launch signposts are always on, in Release too (`LaunchTrace` in
`SeptenaCore/Logging.swift`). Subsystem `com.septena.cloud`, category
`Launch`. Each one also logs one info line with its time since the kernel
created the process.

| Name | Kind | Where | What it marks |
|---|---|---|---|
| `launch.localStoreOpen` | interval | `LocalStore.init` (`Persistence.swift`) | SwiftData `ModelContainer` open |
| `launch.appInit` | event | `SeptenaApp.init` | App struct created (after the store opened) |
| `launch.firstTodayBody` | event | `TaskListView.body` | First Today body evaluation |
| `launch.snapshotUsed` | event | `TodaySnapshotStore.launchRows` (`TodaySnapshot.swift`) | Today read its rows from the launch snapshot (absent: no usable snapshot) |
| `launch.todayLoadDone` | event | `TaskListView.performLoad` | First Today `load()` published its rows |
| `launch.firstFrameDrawn` | event | `LaunchPhase` (`SeptenaServices.swift`) | One frame after the first rows (or the 1.5 s timeout); deferred launch work starts here |
| `start.bindMutators` | interval | `SeptenaServices.bindWriteBoundary()` | Mutator binding, the write boundary; runs before the first frame |
| `launch.servicesStart` | interval | `SeptenaServices.start()` | The whole services start, first caller only |
| `start.backfillSectionOnboarding` | interval | `start()` | Legacy section backfill |
| `start.seedSyncedSettings` | interval | `start()` (Septena) | Synced settings seed |
| `start.taskSyncStart` | interval | `start()` | `TaskSyncEngine.start()` (store open, first sync scheduled) |
| `start.ckEngineStart` | interval | `start()` (Septena Life only) | CKEngine start |
| `launch.deferredWork` | interval | `SeptenaLaunch.run` | Capture import, legacy cleanup, diagnostics, badge |
| `sync.firstPull` | interval | `TaskSyncEngine.runSync` | The first backend pull of the process |

Real-use numbers come from MetricKit (`SeptenaLaunchMetrics` in
`Septena/App/SeptenaLaunch.swift`, iOS only). The system delivers at most one
payload a day. Each payload logs a line `MetricKit launch: …` (time to first
draw, optimized time to first draw, resume time: count, p50, p90) to the
`Launch` category, and the last summary stays on the device in
`UserDefaults` key `septena.launchMetrics.lastSummary`. It is not sent
anywhere.

## What runs when (iOS cold launch)

Before the first Today frame, only this runs:

1. `LocalStore` open (SwiftData).
2. `SeptenaServices` init (mutators created) and `bindWriteBoundary()`
   (mutators bound, so a tap during the deferred start is safe).
3. `TaskListView` reads its rows from the local store (`LocalCache`).

After `LaunchPhase` reports the first frame (`launch.firstFrameDrawn`):

- `SeptenaServices.start()`: settings seed, `TaskSyncEngine.start()`
  (outbox open, reconcile, push, pull, socket, poll).
- `SeptenaLaunch.activate()`: `TaskSyncEngine.activate()`, fixed-schedule
  catch-up.
- Shared-capture import, legacy Claude cleanup, diagnostics, badge.
- `absorbRemoteChanges()` (utility priority): awaited sync, project graph
  repair, migrators, catch-up, 30-day trash purge.
- The abandoned-draft sweep.
- The Reminders inbox mirror and the calendar agenda on Today.

Every `TaskListView.load()` has two passes: the rows publish first; filing
suggestions and the calendar agenda follow one frame later.

Nothing awaits the network before the first frame, so a signed-out or
offline launch draws as fast as a signed-in one. App Intents still await
`SeptenaServices.start()` before they mutate.

The wait for the first frame is iOS-only. The macOS AppKit shell draws its
list without `TaskListView`, so on macOS the launch work runs as before.
The two-pass `load()`, the deferred Reminders mirror and the deferred
draft sweep apply on both platforms.

On macOS the first window frame already has its final layout: the shell
(`SeptenaKitWindowController.show`) shows the list before it orders the
window front, and `SeptenaKitTaskListController.reload` reads the agenda,
tags, checklist counts and `from` kinds synchronously with the rows. Rows
that come later (pending Reminders, the first pull, the Do line, notices)
go through the animated diff in `apply`: inserts and removals slide, and a
height change on a kept row animates. Reduce Motion makes each change
instant.

## Launch screen

The iOS launch screen (`UILaunchScreen` in `project.yml`, `Septena` target)
is blank: only the system background, `LaunchBackground` in
`Septena/App/Assets.xcassets` (white / black). It shows no glyph, so the first
frame replaces an empty screen, not a logo. Decided 2026-11-23; the glyph
launch screen and its render script were removed.

## Today snapshot

A cold launch draws its first Today frame without a SwiftData fetch
(`SeptenaCore/TodaySnapshot.swift`):

- **File:** `Application Support/TodaySnapshot.json`, excluded from
  backup. Versioned JSON (version 2): the day, the Today rows, the Inbox
  rows (full row DTOs, notes cut to 80 characters), the areas and projects
  in sidebar order, and the row and header decorations that `load()` reads
  after the rows: the rows' tags, checklist counts and `from` kinds, and
  the day's calendar agenda, ended events included (`CalendarAgendaItem`, only when the
  agenda is on and access is granted). At most 150 rows, a size guard only.
  Without the decorations the first frame had its rows but not its final
  layout: the Agenda card and the chips arrived a beat later and the list
  jumped.
- **Writer:** `TodaySnapshotWriter`, iOS task app only, started with the
  deferred launch work. It rewrites the file 2 s after a burst of
  `.septenaTasksChanged` / `.septenaStructureChanged`
  posts, `.EKEventStoreChanged` and at day rollover. A Today with no
  rows, no Inbox and no agenda removes the file. Signed out: no write.
- **Reader:** `TaskListView` on standalone Today, before its first
  `load()`, and only until `LaunchPhase` reports the first frame. The rows
  feed the same view, so the first `load()` swaps to the live rows with no
  layout change. The list ignores taps while it shows snapshot rows.
  `TaskListView.init` seeds the tag, checklist and `from` maps from the
  snapshot; the snapshot agenda stays until the first live calendar read
  (`refreshCalendarEvents`, in the decoration pass), and the reader drops
  events that ended since the write.
- **Invalidation:** sign-out, account switch and account delete remove the
  file (`TaskSyncEngine`). A snapshot from another day than
  `DayClock.today` is never used.
- **Still before the first frame:** the SwiftData store open
  (`launch.localStoreOpen`), Today's notices read, and the view itself.

## Skeleton rows

Today shows placeholder rows (`TaskSkeletonRows`) instead of an empty list
only while it has no rows and the account's first pull has not landed
(signed in, no pull yet, no sync error). Signed out, offline or an empty
account: the normal empty Today. Never a spinner on Today. The rows pulse
slowly; with Reduce Motion on they stay still.

## Android: Today keeps its size while it opens

Android reads Today in one pass (`TaskHomeViewModel.load`): the rows, the
Inbox band, tags, checklist counts and `from` marks arrive in the same
emission, so they need no snapshot. Two parts came later and moved the
list:

- **The calendar agenda** is a separate read in `TaskHomeScaffold`. The
  first rows wait for the first calendar read (`listReady`), at most
  `CALENDAR_FIRST_READ_WAIT_MS` (400 ms); after that the rows show and a
  late agenda fades in. Today's agenda rows carry `taskListMotion()`.
- **The header cards** (beta, plan notice, Do notice, Needs you, weekly
  sweep) read the network or other stores. The list header in
  `TaskHomeContent` animates its size (`animateContentSize`), keyed on the
  list, so a card grows in and the rows slide. A list switch does not
  animate the header.

The system "Remove animations" setting turns both motions off.

## Record a cold launch

1. Build the `Septena` scheme in **Release** for the device (Product ▸
   Profile, ⌘I, builds Release by default).
2. In Instruments pick the **App Launch** template.
3. Before each run, kill the app and wait about 10 s, so the launch is cold.
4. Record. Stop once the Today list shows rows.
5. Read the `os_signpost` track for subsystem `com.septena.cloud`, category
   `Launch`. Tap to first frame is the App Launch lane; the signposts above
   split it.
6. Do 5 runs, note the median.

Without Instruments: `log stream --predicate 'subsystem ==
"com.septena.cloud" AND category == "Launch"' --level info` on a Mac with
the device attached (or Console.app with the device selected) shows each
signpost with its time since process start.

## Results

| Date | Build | Device | Tap → first frame | `launch.todayLoadDone` | `launch.servicesStart` | `sync.firstPull` | Notes |
|---|---|---|---|---|---|---|---|
| | | iPhone Air | | | | | baseline before #81 |
| | | iPhone Air | | | | | after #81 |

## Interaction performance (after launch)

Target: a tap (complete, move, reschedule, reorder) draws its result in the
next frame, like Things. Each task change posts `.septenaTasksChanged`. Then
the open list, the sidebar, the area page and the Mac shell each read the
store again on the main actor. So the cost of one tap is the sum of those
reads. Before `77c565d2`, most of them built a row object (`SeptenaTask`) for
every live task, logbook included. Each row object decodes the task's
conversation and recurrence JSON. The cost grew with the user's history.

### Rules

- **Pick tasks by id with `LocalCache.liveTasks(ids:in:)`.** Never call
  `allTasks` / `liveTasks(in:)` and then filter by id. Undo snapshots
  (`TaskUndo`, `TaskRowActions`), the attribute bar, a Mac move and a sidebar
  drop run on every gesture. The `whole-store-id-lookup` lint rule enforces
  this.
- **Count from entities, not row objects.** Badges and roll-ups read
  `LocalCache.liveAggregateEntities(in:)` (the same rows as `liveTasks`). Read
  the raw column before a JSON getter: `conversationJSON != nil` before
  `conversation`, `recurrenceUnit != nil` before `recurrence`.
- **Project rings come from `LocalCache.projectCompletionRatios`.**
  `ProjectProgressCache` memoizes the result until the next task, structure
  or data notification. Its observer runs on the posting thread, so the cache
  is stale for no reader. The aggregate fetches three columns only
  (`propertiesToFetch`).
- **Today and its triage band come from `LocalCache.todayAndTriage(in:)`,**
  one fetch of the open rows. The Mac "done today" block reads
  `LocalCache.tasksCompleted(onDay:in:)`, which pages the logbook
  newest-first and stops at the previous day.
- **No store read inside a view `body` or a view `init`.** SwiftUI runs both
  on every parent render. Read in `load()` into `@State`, or through a
  process-wide memo (`StructureCache`, `ProjectProgressCache`,
  `SidebarSeed`).
- **No `DateFormatter()` or `ISO8601DateFormatter()` per call, and no computed `static var` `Regex` on hot paths.** Use locked static formatters (`OSAllocatedUnfairLock`) and `static let` regexes or ASCII checks (`TaskBackendMapping.isValidID`, `isValidDay`, `hasValidStampPrefix`).
- **Evaluate `TaskEntity.listMembership` at most once per open task, never on completed logbook tasks.** Each call crosses SwiftData accessors and the UniFFI boundary (`taskViewMembership`). Loops (`LocalCache.todayAndTriage`, `TasksWidgetBuilder.build`, `SidebarRootView`, `SeptenaKitSidebarController`, `TaskReads.dashboardStats`) precompute `nowInstant` and `StructureCache.projectShares(in:)` once outside the loop so shared-project tasks never trigger per-row `ProjectEntity` fetches.
- **Decoded conversations are cached by JSON text** (`TaskConvoDecodeCache`).
  An edit is a new key, so the cache never returns a stale decode.
- **Heavy housekeeping reads run on a detached background `ModelContext`.**
  `SuggestionEngine` training (with a 30s cooldown after task edits), `WatchBridge`
  snapshot building, `SeptenaSpotlightIndexer.Snapshot.read`,
  `TasksWidgetSnapshotPublisher`, and `SeptenaServices.reconcileProjectGraph`
  capture structure/policy inputs on `@MainActor`, fetch inside
  `Task.detached(priority: .utility)` with `autosaveEnabled = false`, and only
  publish `Sendable` results back to `@MainActor`.
- **Sync reconciliation diffs without string allocations**
  (`BackendJSON.isCanonicallyEqual(to:)`, targeted shadow lookups when `<= 64`
  rows change, and `Task.yield()` every 20 rows).
- **In-memory Keychain cache & scoped fade notifications.** `KeychainStore`
  caches process-private reads (`accessGroup == nil`), avoiding synchronous
  `SecItemCopyMatching` XPC on `@MainActor` during every `saveCounted`.
  `TasksBackend.pushFadeChanges` posts scoped `TaskChange.post(Set(ids))`
  instead of unscoped `.septenaTasksChanged`, and `TasksBackend.acknowledge`
  only captures stack symbols when actually acknowledging an unseen MCP row.
- **Memoized `SeptenaTask.listMembership` & indexed SwiftData queries.**
  `SeptenaTask.listMembership` caches UniFFI results by exact input fields +
  `today`, `TaskEntity` indexes `[\.deletedAt, \.statusRaw]`, `position`,
  `createdAt`, `recurrenceMissed`, and `recurrenceUnit`, and child/sync tables
  index `taskID`, `seq`, and `[\.opEntity, \.rowID]`. Multi-page sync pulls
  post `.septenaTasksChanged` once per pull rather than once per page, and
  post-sync `catchUpFixedSchedules()` throttles to once per minute/day.
- **iOS 120 Hz scroll & cold-launch hygiene.** `MagicPlusRowDropModifier`,
  `MagicPlusSectionDropModifier`, and `MagicPlusListInsertModifier` only attach
  `.onGeometryChange(frame(in: .global))` while `drag.isDragging` is true;
  `TaskListView` loads Today's Calls band in `performLoad()` (never in `body`)
  and reads `clock.today` instead of `clock.now`; `TodaySnapshotWriter` runs
  its SwiftData reads and JSON encode on a detached utility `ModelContext`;
  iPhone starts `NavigationState.path` on `[.filter(.today)]` and defers
  `SidebarRootView`'s aggregate scan until after the first frame; and
  `SeptenaRootView` isolates keyboard/editor/toast overlays into leaf views.
- **macOS AppKit scroll & typing hygiene.** `KitCardRowView` batches card
  geometry updates, deduplicates `syncGlassBackdrop()` mask rebuilds, and uses
  rect hit-testing on `.mouseMoved`; `KitCheckboxView` batches cell state in
  `configureState`; `SeptenaKitTaskCell` caches `subtitleExtra` line height,
  guards `LeaveInertStackView.isInert` accessibility posts and cursor-rect
  invalidations, and reads prebuilt `projectTitlesByID`/`areaTitlesByID` maps;
  `KitComposerCell` caches `titleLineHeight`/`notesMinHeight` and measures only
  the edited text view on `textDidChange`; and `SeptenaKitInspectorController`
  skips `refresh()` while collapsed.
- **Cached EventKit reads, sidebar diffing, pooled chips & zero-alloc iPhone body.**
  `CalendarBridge` caches `events(on:)` and `upcomingEvents(days:)` in memory
  (invalidated on `.EKEventStoreChanged`, visibility changes, and a 30s TTL);
  `SeptenaKitSidebarController.rebuild()` skips `outlineView.reloadData()` when
  the full `Node` tree is unchanged; `KitSymbolCache` caches configured SF Symbol
  `NSImage`s across `KitCheckboxCueOverlay`, `KitChipView`, and
  `SeptenaKitTaskCell.titleEndGlyphs`; `SeptenaKitTaskCell` pools `KitTagChipView`s;
  iPhone skips iPad hidden keyboard-shortcut builders in `TaskListView.body`;
  `AppStorageStringSetCache` memoizes `@AppStorage` `Set<String>` decodes;
  `TaskBackendMapping.convo` uses `TaskConvoDecodeCache`; and
  `TaskSyncEngine.captureSimple` uses `isCanonicallyEqual`.
- **Batched multi-task moves, targeted delete snapshots, and O(1) structure lookups.**
  `TasksBackend.moveToList(ids:...)` commits a batch move in ONE `TaskOrder.topPosition`
  seek, ONE SQLite save, and ONE scoped `TaskChange.post(changedIDs)`;
  `TaskUndo.projectDeleteSnapshot` and `areaDeleteSnapshot` query only the deleted
  container's live rows instead of calling `LocalCache.allTasks`; `StructureCache`
  exposes O(1) `project(id:)` / `area(id:)` lookups for `TaskRow.subtitle` and
  `SeptenaKitTaskList.checklistMode`; `KitTagFilterBarCell` skips rebuilding glass
  pills when unchanged; and iPad `SidebarMagicPlusOverlay` isolates toast
  observation from `SidebarRootView`.
- **Batched container deletes, SQLite `tasksCompleted(onDay:)`, and Checklist pool reuse.**
  `TasksBackend.delete(ids:)` / `TaskMutator.delete(ids:)` batches project and
  area delete cascades into one SQLite save and one scoped notification;
  `LocalCache.tasksCompleted(onDay:in:)` pushes `completedAt?.starts(with: day)`
  into SQLite `#Predicate`; `ProjectEntity`/`AreaEntity.notesProposal` shares a
  locked `JSONDecoder`; `SeptenaKitTaskList.projectGrouped` reuses `pool` on
  Checklist projects; and `TaskListView.upcomingBuckets()` avoids reading
  `clock.now` in `body`.
- **Incremental foreground reconcile, batched pull prefetch, zero-empty `AnyView`, and Mac typing/event polish.**
  `TaskSyncEngine.reconcile(store:)` runs `TaskSyncRepair` once per launch
  reusing the fetched `tasks` array and fast-skips already-synced rows
  (`!pendingSync` with live shadow) on subsequent >60s foregrounds;
  `TaskSyncApply.applyPulled` batch-prefetches page `TaskEntity` rows in one
  query; `TaskRow.trailingItem`/`dateItem` return `AnyView?` instead of
  allocating `AnyView(EmptyView())` for inactive slots; `SidebarBehaviorModifier`
  coalesces reloads with a `@State` `Task`; `KitComposerTextView.didChangeText()`
  only redraws on empty↔non-empty transitions; and `KitEventCell` skips 60s
  timers for all-day or already-ended events.
- **Single-save-per-tap fade touch & deduplicated Mac inspector refresh.**
  `TasksBackend` stamps `touchedAt`/`fadedAt`/`deferCount` inline during
  `update`, `complete`, `uncomplete`, `cancel`, and `moveToList`, and
  `touch(ids:deferredIDs:)` short-circuits when `fadedAt == nil`,
  `deferCount` is unchanged, and `touchedAt` is <60s old — eliminating the
  second SQLite save, sync capture, and notification on every tap.
  `SeptenaKitTaskList` also drops 7 duplicate `onStoreChanged?()` calls right
  after `reload()`.
- **Instant in-app navigation across Mac, iPhone, and iPad.**
  `StoreWriteGeneration` (bumped synchronously inside `StoreHealth.save` /
  `saveOrThrow`, `DeletedContainerLedger`, and task/structure/data change
  notifications) powers `RowDecorationsCache` (`checklistSummaryByTask`,
  `allTags`/`tagsByID`, `attachmentCountsByTask`) and `TaskListCache`
  (`LocalCache.tasks` and `todayAndTriage` on `mainContext`), so switching
  lists or transitioning from `preHydrationItems()` to `performLoad()` hits
  RAM instead of re-scanning SQLite. `ContentView.splitLayout` removes the
  outer `.id(route.id)` so iPad reuses `TaskListView` across filter swaps;
  `ProjectRouteDestination` and `AreaRouteDestination` resolve in O(1) from
  `StructureCache` instead of mounting a fresh `@Query` per push;
  `TaskListView.seedLaunchDecorations` pre-fills tags, checklists, and
  attachments from `RowDecorationsCache` for a complete first frame on push;
  and `SeptenaKitTaskList` defers non-visual `refreshFilingSuggestions` past
  the table paint (computing on demand for context menus and `⌥⌘M`).
- **Buttery inline task composer open, edit, and close.**
  `LocalCache.checklistItems(forTaskID:in:)`, `TaskAttachmentStore.attachments(taskID:)`,
  `LocalCache.taskRefRows(forTaskID:in:)`, and `LocalCache.hasTaskRefs(taskID:in:)`
  short-circuit in O(1) via `RowDecorationsCache` when a task has no checklist
  items, attachments, or references — eliminating 3–5 synchronous SQLite queries
  on every open across Mac and iOS. `KitComposerCell` passes the loaded `task`
  into `refreshConversation`, skips empty subview rebuilds, and uses O(1)
  `StructureCache.project(id:)`/`area(id:)`. `SeptenaKitTaskList.beginComposing`
  focuses immediately after the non-animated initial layout without restarting
  `animateComposerHeight` mid-expand, uses a crisp 0.18s fast-out deceleration
  curve (`KitMotion.composerTimingFunction`), and `collapseComposer` skips the
  end-of-fold full table `reload()` on no-op closes (peek + Esc) or manual-list
  title/notes edits already applied in place.
- **Instant Quick Find & write-gated Mac sidebar rebuilds.**
  `TaskRefLookup.searchTexts(in:)` is memoized on `mainContext` by
  `StoreWriteGeneration.current`; `SeptenaKitQuickFindController` builds a flat
  write-invalidated in-memory `SearchEntry` index once per write generation and
  materializes `SeptenaTask` only for the `<= 60` displayed hits via
  `LocalCache.liveTasks(ids:in:)`; iOS `QuickFindView` avoids per-task tag/ref
  string allocations when a task has neither; and `SeptenaKitSidebarController`
  short-circuits `rebuild()` when `(StoreWriteGeneration.current, day, heldTaskIDs)`
  is unchanged.

### Not done yet

- Interactive list loads (`TaskListView.performLoad` /
  `SeptenaKitTaskListController.reload`) still read on the main actor. Measure
  first with signposts before moving list-row builds off `@MainActor`.
