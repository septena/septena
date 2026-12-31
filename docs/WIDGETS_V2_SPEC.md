---
verified: 2026-12-02
owns:
  - SeptenaCore/TasksWidgetWire.swift
  - backend/src/api/tasksRest.ts
  - backend/src/api/apns.ts
  - SeptenaCore/WidgetBackendClient.swift
  - SeptenaCore/WidgetWriteQueue.swift
---

# Widgets v2: live, configurable, in the design language — spec

**Status:** accepted (2026-12-01); close-out done 2026-12-06 for the phases on `main`. Open: WV5 (#1111), WV9 (#1114), WV10 (#1115); mark `shipped — historical` when they land. Supersedes `docs/TASK_WIDGETS_SPEC.md`.
**Decisions:** [ADR 0073](adr/0073-widgets-write-and-refresh-on-their-own.md) (own session, write through, server view, widget push),
[ADR 0034](adr/0034-companion-devices-get-a-limited-session.md), [ADR 0040](adr/0040-sessions-survive-lost-replies-and-end-on-reuse.md),
[ADR 0015](adr/0015-shared-registries-for-cross-platform-clients.md), [ADR 0028](adr/0028-registry-owns-vocabulary-platforms-own-interaction.md),
[ADR 0068](adr/0068-task-row-anatomy-is-a-registry.md), [ADR 0041](adr/0041-do-is-one-task-now-on-every-screen.md).
**Builds on:** `SeptenaCore/TasksWidgetWire.swift`, `TasksWidgetSnapshotStore.swift`, `TasksWidgetBuilder.swift`, `TasksWidgetIntents.swift`,
`SeptenaWidgets/*`, `SeptenaWatchComplication/*`, `android/app/src/main/kotlin/app/septena/android/widgets/*`,
`backend/src/api/tasksRest.ts`, `backend/src/api/apns.ts`, `docs/DO_SPEC.md`, `docs/DesignSpec.md`, `docs/HAPTICS_SPEC.md`.
**Owner of decisions:** mz. Defaults chosen by the author are marked *(default)* and collected in §11.

## 1. Goal

A widget is a small, live window on the list. It looks like the app, it
changes when the list changes, and a tap in it counts at once on every device.

| Today | v2 |
|---|---|
| A widget check-off waits in a queue until the app opens | The extension sends it to the server at once (§4) |
| A change from another device or an agent shows when the app next runs | The server pushes; the widget reloads (§5) |
| Hard-coded colors, a circle box, a folder glyph, only the light accent | Tokens, the task row anatomy, area emoji, light and dark accent (§6) |
| One option: the list. Inbox is a list of its own | List, tag, density, show completed, hide subtitle. Inbox is a band on Today (§7) |
| Tasks and Today Progress | Plus Quick Add, Do, and controls (§8) |
| No relevance, no iPad extra large | Smart Stack relevance; `systemExtraLarge` (§7.4, §8.3) |

Every platform gets every part (AGENTS.md "Same behavior on every platform").
Windows and Linux widgets stay `planned` and have their own issue (§10).

## 2. Words

| Word | Meaning |
|---|---|
| **Widget** | A Home Screen, Lock Screen, StandBy, Notification Center, desktop or Smart Stack view drawn by WidgetKit or an Android app widget |
| **Control** | A one-tap button in Control Center, on the Lock Screen or on the Action button (`ControlWidget`), or an Android Quick Settings tile |
| **Extension** | The WidgetKit extension process (`SeptenaWidgets`, `SeptenaMacWidgets`, `SeptenaMacStoreWidgets`, `SeptenaWatchComplication`) |
| **Snapshot** | The JSON the widgets draw (`TasksWidgetSnapshot`), in the app group |
| **Widget session** | The separate backend session the extension holds (ADR 0073 §1) |
| **Widget push** | A data-free "content changed" push to a widget token (ADR 0073 §4) |
| **Queue** | The app-group list of writes that did not reach the server yet |

## 3. Per-platform behavior

| Part | iPhone | iPad | Mac (both channels) | Watch | Android |
|---|---|---|---|---|---|
| Tasks widget | small, medium, large; Lock Screen rect, circular, inline | + `systemExtraLarge` | small, medium, large, extra large | — (watch app has the list) | one resizable widget, scrolls (#535) |
| Today Progress | ships; tokens fix | ships | ships | complication; tokens fix | ships; tokens fix |
| Quick Add widget | small; Lock Screen circular | small | small | complication (opens capture) | 1×1 |
| Do widget | small, medium; Live Activity stays | small, medium | small, medium | — (no Do on watch yet, DO_SPEC §7) | 2×1, 4×1 |
| Controls | Quick Add, Today, Do | same | same (Control Center, menu bar) | Quick Add, Today | Quick Settings tiles: Quick Add (ships), Today, Do |
| Check-off writes through | yes (§4) | yes | yes; Developer ID build: see §4.5 | n/a | yes: in-process sync, fixed (§4.6) |
| Widget push | WidgetKit push | same | same | WidgetKit push | FCM data message (§5.4) |
| Fallback refresh | 30 min *(default)* | same | same | same | `updatePeriodMillis` 30 min + sync on update |
| Relevance | `relevance()` (iOS 18 API) | same | — (no Smart Stack) | `RelevanceConfiguration` (watchOS 26) | — |
| Options (§7) | all | all | all | — | all, in a configure screen |

APIs, checked in the iOS/macOS/watchOS 26.2 SDK headers (Xcode 26.3; CI runs
26.6). The deployment target is 26.0, so none needs `#available` unless noted:
`WidgetPushHandler` and `.pushHandler` (iOS, macOS, watchOS 26),
`AppIntentControlConfiguration` / `StaticControlConfiguration` (iOS 18, macOS 26,
watchOS 26), `WidgetRelevance` and `relevance()` (iOS 18, macOS 15, watchOS 11),
`RelevanceConfiguration` (watchOS 26 only), `systemExtraLarge` (iPadOS, macOS),
SwiftUI `invalidatableContent()`. Nothing here needs Xcode 27.

## 4. Check-off writes through (programme item 1)

### 4.1 Widget session

- The app mints the widget session once per install with `POST /v1/auth/device`
  (`TaskBackendClient.mintDeviceSession`), after sign-in, and again when the
  stored one is missing or refused with `invalid_grant`.
- Client name (`X-Septena-Client`): `septena-ios-widgets`, `septena-mac-widgets`,
  `septena-watch-widgets` (`septask-*-widgets` before #1448).
- The mint sends `{"kind": "widgets"}`. The backend records the calling
  session as the parent (#1119, mz 2026-12-01). A session minted with an
  empty body (apps from before #1119) counts as widgets when its client name
  ends in `-widgets`.
- Devices & Access shows no row of its own for it. `GET /v1/access` lists it
  in the parent device's `widgets` list, and the device row shows "Widgets"
  as a part of that device, with its own Sign out
  (`DELETE /v1/access/devices/:sid` with the widget sid). Signing out the
  device (from another device, or `POST /v1/auth/signout`) also ends its
  widget sessions. A widget session whose parent is no longer listed keeps a
  row of its own, so it can still be signed out.
- The refresh token goes into a Keychain item, account
  `com.septena.widget.refreshToken`, access group = the app group
  (`group.com.septena.cloud`), device-only (`synchronizable: false`). Only the
  extension renews it. It follows ADR 0040 like the app: store the new token
  before use, sign out only on `invalid_grant`.
- Sign-out of the app deletes the item and calls `POST /v1/auth/signout` for the
  widget session.

### 4.2 Write path

`WidgetBackendClient` (new, `SeptenaCore/WidgetBackendClient.swift`, pure
Foundation, compiled into the app, the extensions and `SeptenaCoreTests`):

| Call | Route | Used by |
|---|---|---|
| `complete(taskID:key:)` | `POST /v1/tasks/:id/complete` | box tap |
| `reopen(taskID:key:)` | `POST /v1/tasks/:id/reopen` (new, WV1) | tap on a done row (show completed) |
| `stopDo(sessionID:key:)` | `POST /v1/tasks/do/:sessionId/stop` | Do widget |
| `fetchWidget(lists:tag:)` | `GET /v1/tasks/widget` (new, WV1) | reload (§5) |
| `registerPushToken(_:)` | `POST /v1/devices/push-token` | `WidgetPushHandler` (§5) |

Every write sends `Idempotency-Key` (a UUID made when the user taps).

`CompleteTaskWidgetIntent.perform` in the extension:

1. Update the snapshot at once (`removingTask`, as today), reload timelines.
2. Call `complete` with a time limit of 8 s *(default)*.
3. Success: post the Darwin notification `com.septena.widget.remoteWrite`. A
   running app answers with `TaskSyncEngine.scheduleSync(after: 0)`, never with
   `TaskMutator.complete`.
4. Failure: append `{op, taskID, key, at}` to the queue, post
   `com.septena.widget.pendingCompletion` (exists).

In the app process (`!WIDGET_EXTENSION`), the intent keeps today's path:
`TaskMutator.complete`, then publish.

### 4.3 Queue

`WidgetWriteQueue` (new, `SeptenaCore/WidgetWriteQueue.swift`) replaces the
`pendingCompletions` string array in `TasksWidgetSnapshotStore`.

- A JSON file in the app-group container, `widget-writes.v1.json`, read and
  written under `NSFileCoordinator` (or `flock`), so `take` is atomic across
  processes.
- `take()` removes and returns all entries. The taker owns them.
- The app takes on launch, on foreground and on the Darwin notification, and
  sends each entry through `TaskMutator` (skip a task already done locally).
- The extension takes on every timeline reload and sends each entry through
  `WidgetBackendClient`. An entry that fails again goes back with its key.
- Entries older than 7 days are dropped *(default)*.
- A legacy `septena.widget.pendingCompletions.v1` array is read once and moved
  into the file.

### 4.4 Rules

- One write, one path. Never send a write through the verb and the mutator.
  The reason: a repeating task completed twice spawns two next copies.
- A proposal (an unratified Inbox task) has no box action in a widget. Its tap
  opens the task in the app *(default)*. Accepting is a decision (ADR 0034 §6).
- App Lock on: rows are redacted, so there is no box to tap (as today).

### 4.5 Mac Developer ID build

`SeptenaMacWidgets` has no app group today (it uses the
`com.septena.shared` preference exception). If the Developer ID profile cannot
carry a Keychain access group the app and extension share, that build keeps
the queue-only path, and WV3 records the gap in `docs/MAC_APP_STORE_SPEC.md`
and in an issue. The Mac App Store build has the app group and writes through.

### 4.6 Android

The receiver already completes in the app process
(`SeptenaWidgetActionReceiver`), but it calls `requestSync()` and finishes
`goAsync` before the push runs, so the process can die first. WV8 waits for
`syncAndWait()` inside the `goAsync` window, with a limit of 8 s *(default)*.
A write that does not reach the server stays in the outbox, as every Android
write does.

## 5. Widgets refresh on their own (programme item 2)

### 5.1 Server view

`GET /v1/tasks/widget` (WV1). Query: `lists` (comma list of widget list ids,
§7.2, max 8), `tag` (optional tag id), `done=1` (include done-today items).
Answer: the snapshot wire v2 (§6.2), `source: "server"`. The server uses the
same view rules as `GET /v1/tasks` (`matchesView`, `inTriageBand`,
`doneTodayCount`, `accentFor`, `doingOut`). No task notes. Companion routes
list (CD2) gets the route.

### 5.2 Push registration (Apple)

- Each widget configuration (`AppIntentConfiguration`,
  `StaticConfiguration`) gets `.pushHandler(SeptenaWidgetPushHandler.self)`.
- `pushTokenDidChange` registers the token with the widget session:
  `platform` = `ios-widgets`, `macos-widgets` or `watchos-widgets`,
  `sandbox` from the build, `deviceId` = the widget session id.
- The extension needs `aps-environment` in its entitlements, and the App IDs
  need the Push Notifications capability (mz, §10).

### 5.3 Push send (backend, WV2)

- `push_tokens` gains `kind` (`alert` | `widget`, default `alert`) and accepts
  the new platforms. Agent pushes (`sendAgentPushes`) read `kind = alert` only.
- `TaskStore.broadcast()` (every committed change) sets `meta.widgetPushDue`
  and pulls the alarm to `now + push.coalesceSeconds` (30 s *(default)*). The
  alarm sends one push per widget token and clears the flag.
- APNs: header `apns-push-type: widgets`, topic
  `<app bundle id>.push-type.widgets` (`com.septena.tasks`,
  `com.septena.tasks.watchkitapp`), payload
  `{"aps":{"content-changed":true}}`. WV2 checks the header, topic and
  priority against Apple's "Updating widgets with WidgetKit push
  notifications" page before it ships. A 410 or `BadDeviceToken` prunes the
  token (as `sendAgentPushes` does).
- FCM: HTTP v1 `messages:send`, a data message `{"type":"changed","rev":"<n>"}`,
  normal priority, collapse key `widgets`. OAuth2 token from the service
  account (RS256 with Web Crypto, no npm package). Secret
  `FCM_SERVICE_ACCOUNT` (JSON). No secret: no send, one structured warning.
- No task data in any push.

### 5.4 Android receive (WV10)

`SeptenaMessagingService` (`FirebaseMessagingService`): on `changed`, run
`syncAndWait()` (limit 20 s), then `SeptenaWidgetUpdater.refreshAll`. On a new
token, register it with `platform = android`, `kind = widget`. The app's own
session registers it; Android widgets live in the app process and need no
widget session.

### 5.5 Reload in the extension (WV5)

On every `timeline(for:in:)`:

1. Take the queue and send it (§4.3).
2. If the snapshot is older than `push.staleAfterMinutes` (15 *(default)*), or a
   push started this reload, call `fetchWidget` for the lists the configured
   widgets show (`WidgetCenter.getCurrentConfigurations`). Merge: newer
   `updatedAt` wins per list.
3. Return the entry, policy `.after(now + push.fallbackRefreshMinutes)`
   (30 *(default)*), and never later than the next midnight.

No session (not signed in, or Mac Developer ID gap): skip step 2.

## 6. Design language (programme item 3)

### 6.1 Rules

- **Color comes from tokens.** No `Color(red:…)`, no hex in widget views.
  The header glyph follows `multicolorGlyphs`: with Colorful, `list.today` is
  `todayAccent` and every other list glyph is the accent; with a fruit, every
  glyph is the fruit. Upcoming red, Inbox blue and Starred amber go away. Red
  is only `overdueRed` / `overdueRedDark`, through `OverdueRed`.
- **The accent has two faces.** The snapshot carries `accentId`; the widget
  resolves `light`, `dark`, `checkLight`, `checkDark` from
  `RegistryTokens.fruitAccents` (generated, pure Foundation) and picks by
  `colorScheme`. `accentHex` is removed.
- **The row is the task row.** The widget draws `registry/surfaces.json`
  `taskRow` items, filtered by `widgets.json` `density.<id>.rowItems`: the
  rounded-square box, the Today sun mark (`taskRow.box.today`), the faded box,
  the dashed proposal box (`tokens.checkbox.proposalDash` /
  `proposalGap`), the deadline (mono, flag, `overdueRed` when due), the time
  (mono, clock), the star (`todayAccent`). This closes the widget half of #1090.
- **Places use their emoji.** The subtitle is `<area emoji> <area or project
  title>`. An area without emoji draws its filler dot, as the app does.
  Projects have no emoji column: a project subtitle keeps `place.project`.
  The folder glyph goes away.
- **Spacing from tokens.** Row spacing is `spacing.<widgets.density.rowSpacing>`;
  the box is the app's box size; the content margin is the system's
  (`contentMarginsDisabled` is not used), except that a small or medium Tasks
  widget on iPhone and iPad draws up to 10 pt from the top and bottom edge, so
  five rows fit. It closes the row gaps before it drops a row. Inner shapes use `radii.small`.
  The widget's own corner is the system's (`ContainerRelativeShape`).
- **Text size follows the app.** The snapshot carries `textSizeStep`
  (`registry/settings.json` `textSizeStep`). iOS: shift `dynamicTypeSize` by
  the step within the system size. Mac: scale base fonts by
  `tokens.textScale` factor.
- **Motion within widget limits.** The tapped row content takes
  `invalidatableContent()`; the box swaps to the check with
  `contentTransition(.symbolEffect(.replace))`; rows leave with
  `.transition(.push(from: .bottom))`. Under Reduce Motion, no transition.
  The system owns haptics in widgets; no custom haptics.
- **Inbox is not in the Today widget.** Inbox holds temporary decisions, not
  the day's work (mz, 2026-12-02). The Today widget shows no Inbox rows, no
  band header and no divider, and its count leaves them out, as the sidebar's
  Today count does. The wire fields `inInbox` and `inboxCount` stay for
  decoding old snapshots; builders write `false` and `0`. Inbox is never a
  widget list choice, in the picker, the fallback entities or a sample.
- **Fallback entities read the registry.** Titles and icons of the built-in
  list choices come from `RegistryDestinations` and `RegistryIcons`
  (`list.today` = `sun.max.fill`), never literals.
- Rendering modes: `accented` keeps `widgetAccentable()` on the header glyph,
  box and ring; `vibrant` (Lock Screen) uses ink tones only.

### 6.2 Snapshot wire v2

`TasksWidgetSnapshot.currentVersion = 2`. A v1 snapshot is ignored; the app
publishes a v2 one on its next run. Golden file:
`registry/shell-conformance/widget-snapshot.json` (WV0), decoded by the Swift tests
and validated by the backend tests.

| Field | Type | Note |
|---|---|---|
| `version` | int | 2 |
| `source` | `app` \| `server` | new |
| `day`, `updatedAt`, `isRedacted`, `doneToday` | as v1 | |
| `accentId` | fruit id | new; replaces `accentHex` |
| `textSizeStep` | int −2…2 | new |
| `doing` | `{sessionId, taskId, title, startedAt, plannedMinutes?}` or null | new; for the Do widget and control |
| `tags` | `[{id, title, color?}]` | new; for the tag option |
| `lists[]` | as v1 | `kind` loses `inbox`; gains `anytime` |
| `lists[].key` | string | new: `<listId>` or `<listId>#tag:<tagId>` |
| `lists[].inboxCount` | int | new; Today only |
| `lists[].items[]` | as v1 plus fields below | |
| `items[].box` | `open` \| `proposal` \| `done` | new |
| `items[].onToday`, `items[].faded`, `items[].repeats` | bool | new; row marks |
| `items[].inInbox` | bool | new; band membership on Today |
| `items[].placeKind` | `area` \| `project` \| null | new |
| `items[].placeEmoji` | string or null | new |
| `items[].tagIds` | `[string]` | new |
| `items[].deadline`, `items[].startTime` | `YYYY-MM-DD`, `HH:mm` | new; raw values, the view formats |
| `lists[].doneItems[]` | items with `box = done` | new; only when a widget shows completed |

The builder publishes one list per base list id, plus one per `(list, tag)`
pair that a placed widget asks for (`WidgetCenter.getCurrentConfigurations`).
`maxItemsPerList` becomes `widgets.json` `maxItemsPerList` (16 *(default)*,
for `systemExtraLarge`).

## 7. Configuration (programme item 6)

### 7.1 Options

From `registry/widgets.json` `options`; every platform renders this list.

| id | type | default | Meaning |
|---|---|---|---|
| `list` | list | `today` | §7.2 |
| `tag` | tag | none | Show only tasks with this tag. The count counts them too |
| `density` | enum `compact` / `roomy` | `roomy` | Rows per family and spacing from `density` |
| `showCompleted` | bool | false | Done-today items at the end, with a checked box; a tap reopens |
| `hideSubtitle` | bool | false | No area or project line |

Apple: `@Parameter`s on `SeptenaWidgetConfigurationIntent`; titles from the
registry (`RegistryWidgets.option(.tag).title`). The tag picker lists
`snapshot.tags`. Android: a configure activity (`android:configure` in the
widget info) with the same five rows, reached again by long press,
"Widget settings" (Android 12+ reconfigure).

### 7.2 List choices

`widgets.json` `lists.destinations`: `today`, `upcoming`, `anytime`, `starred`
*(default set)*; `lists.places`: every active project and every area. Not
offered: `inbox` (a band on Today), `review` and its groups, `logbook`
(history; `showCompleted` covers done today), `repeating`, `faded`,
`recentlyDeleted`. The widget list id is `smart:<destination id>`,
`project:<id>`, `area:<id>` (as v1).

### 7.3 Density

`widgets.json` `density`:

| id | rowSpacing | rows (small / medium / large / extraLarge) | rowItems |
|---|---|---|---|
| `compact` | `xs` | 5 / 6 / 12 / 16 | box marks, deadline, time, star |
| `roomy` | `sm` | 5 / 5 / 9 / 13 | + place subtitle (unless `hideSubtitle`) |

### 7.4 Relevance

`widgets.json` `relevance`, evaluated by each platform:

| Rule | Widget | Score |
|---|---|---|
| `doOpen` | Do widget, Do control | 1.0 while a Do is open |
| `timedTaskSoon` (lead 30 min, until end) | Tasks widget showing the task | 0.8 |
| `morning` 06:00–10:00 local | Tasks widget, list Today | 0.6 |
| `evening` 17:00–22:00 local | Today Progress | 0.5 |

iOS/iPadOS: `relevance()` on the providers returns `WidgetRelevanceAttribute`s
with date contexts from the snapshot. watchOS: `RelevanceConfiguration` with
the same windows (WV7). Android and Mac: no Smart Stack; nothing to do.

## 8. New kinds and controls (programme items 4, 5, 7)

### 8.1 Quick Add widget

One `+` and the label from the registry. A tap opens Quick Entry
(`septask://quick-add`; Android `EXTRA_QUICK_ADD_TODAY`). Widgets cannot take
text, so this opens the app *(default)*. Families: small, Lock Screen circular;
Android 1×1; watch complication opens the capture view.

### 8.2 Do widget

Shows `snapshot.doing`: the task title and the time since `startedAt`
(`Text(.currentDate, format: .offset(...))`, as `SeptenaDoActivity`). Buttons:
**Done** (`complete` verb, ends the Do by rule 5) and **Stop for now**
(`stopDo`). No Do open: "Nothing in Do" and a tap opens Today *(default)*.
Copy from `registry/surfaces.json` `doing` where it exists. The Live Activity
stays.

### 8.3 Controls

| Control | Icon (`icons.json`) | Action | Apple kind |
|---|---|---|---|
| Quick Add | `action.add` | Open Quick Entry | `StaticControlConfiguration` + `ControlWidgetButton`, intent opens the app |
| Today | `list.today` | Open Today | same |
| Do | `action.do` | A Do is open: open the Do screen (`septask://do`). None: open Today | same; label shows the Do title when open |

The intents that open the app live in `SeptenaCore/TasksWidgetControlIntents.swift`,
compiled into the app and the extensions. Android: Quick Settings tiles
`SeptenaTodayTileService`, `SeptenaDoTileService` beside the shipped Quick Add
tile. Watch: Quick Add and Today controls (watchOS 26).

### 8.4 Families added

`systemExtraLarge` on the Tasks widget (iPadOS, macOS). iPhone has no extra
large family.

## 9. Registry additions (exact keys)

### 9.1 New file `registry/widgets.json`

```json
{
  "version": 1,
  "description": "Widgets, controls and their options (docs/WIDGETS_V2_SPEC.md, ADR 0073). Every platform renders kinds, options, lists, density and relevance from this file.",
  "maxItemsPerList": 16,
  "push": { "coalesceSeconds": 30, "fallbackRefreshMinutes": 30, "staleAfterMinutes": 15 },
  "kinds": [
    { "id": "tasks", "featureId": "widgets.tasks", "appleKind": "SeptenaTasksWidget", "title": "Tasks", "description": "Check off tasks from any list.", "options": ["list", "tag", "density", "showCompleted", "hideSubtitle"] },
    { "id": "todayProgress", "featureId": "widgets.tasks", "appleKind": "SeptenaTodayProgressWidget", "title": "Today Progress", "description": "A ring that fills as you finish today's tasks.", "options": [] },
    { "id": "quickAdd", "featureId": "widgets.quickAdd", "appleKind": "SeptenaQuickAddWidget", "title": "Quick Add", "description": "Add a task in one tap.", "options": [] },
    { "id": "do", "featureId": "widgets.do", "appleKind": "SeptenaDoWidget", "title": "Do", "description": "The task you do now.", "options": [] }
  ],
  "options": [
    { "id": "list", "type": "list", "title": "List", "default": "smart:today" },
    { "id": "tag", "type": "tag", "title": "Tag", "detail": "Show only tasks with this tag.", "default": null },
    { "id": "density", "type": "enum", "title": "Density", "default": "roomy", "values": [ { "id": "compact", "title": "Compact" }, { "id": "roomy", "title": "Roomy" } ] },
    { "id": "showCompleted", "type": "bool", "title": "Show completed today", "default": false },
    { "id": "hideSubtitle", "type": "bool", "title": "Hide area and project", "default": false }
  ],
  "lists": { "destinations": ["today", "upcoming", "anytime", "starred"], "places": ["project", "area"], "default": "today" },
  "density": {
    "compact": { "rowSpacing": "xs", "rows": { "small": 5, "medium": 6, "large": 12, "extraLarge": 16 }, "rowItems": ["taskRow.box.today", "taskRow.box.faded", "taskRow.deadline", "taskRow.time", "taskRow.starred"] },
    "roomy":   { "rowSpacing": "sm", "rows": { "small": 5, "medium": 5, "large": 9,  "extraLarge": 13 }, "rowItems": ["taskRow.box.today", "taskRow.box.faded", "taskRow.deadline", "taskRow.time", "taskRow.starred", "place"] }
  },
  "controls": [
    { "id": "quickAdd", "featureId": "widgets.controls", "title": "Quick Add", "icon": "action.add", "action": "quickAdd" },
    { "id": "today", "featureId": "widgets.controls", "title": "Today", "icon": "list.today", "action": "openToday" },
    { "id": "do", "featureId": "widgets.controls", "title": "Do", "icon": "action.do", "action": "openDo" }
  ],
  "relevance": [
    { "id": "doOpen", "kinds": ["do"], "when": "doOpen", "score": 1.0 },
    { "id": "timedTaskSoon", "kinds": ["tasks"], "when": "timedTask", "leadMinutes": 30, "score": 0.8 },
    { "id": "morning", "kinds": ["tasks"], "list": "today", "from": "06:00", "to": "10:00", "score": 0.6 },
    { "id": "evening", "kinds": ["todayProgress"], "from": "17:00", "to": "22:00", "score": 0.5 }
  ],
  "copy": {
    "allDone": "All done",
    "nothingInDo": "Nothing in Do",
    "unlockToSee": "Unlock Septena to see your tasks",
    "more": { "one": "+1 more", "other": "+{count} more" },
    "redactedToday": { "one": "1 task today", "other": "{count} tasks today" },
    "signedOut": "Open Septena to sign in"
  }
}
```

Copy strings are English source, keyed for l10n (ADR 0020). The builder of WV0
runs every new string through the humanizer skill before it lands, and checks
icon ids exist in `icons.json` (add `action.add` / `action.do` only if missing,
with SF Symbol, Material and Lucide names; never a sparkles icon).

### 9.2 Changes to existing files

- `registry/capabilities.json`: new rows `widgets.controls`, `widgets.quickAdd`,
  `widgets.do` (`docs: { "pending": "https://github.com/septena/site/issues/218" }`,
  status `planned` until WV11 flips them); `widgets.tasks` title becomes
  "Widgets for any list".
- `registry/README.md`: a `registry/widgets.json` row.
- `scripts/gen-registries.mjs`: emits `RegistryWidgets` (Swift), `REGISTRY_WIDGETS`
  (TS), `RegistryWidgets` (Kotlin). Not into the Rust core. Referential checks:
  every `lists.destinations` id is in `destinations.json`; every `rowItems` id
  is a `taskRow` item or `place`; every icon is in `icons.json`; every
  `rowSpacing` is a `tokens.spacing` key; every `featureId` is in
  `capabilities.json`.
- `registry/readers-allowlist.json`: one entry per generated member that a
  later phase reads, each naming its issue.
- No new colors in `tokens.json`: the widget uses existing tokens.

## 10. Phases

`WVn` = issue. Phases in the same wave touch no common file and can run in
parallel. One exception: `registry/readers-allowlist.json`, where each phase
removes only its own entries (WV0 groups them by language and phase). Each
user-visible phase writes its `changelog/updates/` entry. WV11 flips the
`capabilities.json` cells at the end, so parallel phases never edit that file.

| Phase | Issue | Scope | Depends on | Wave |
|---|---|---|---|---|
| WV0 | #1105 | Registry `widgets.json`, generator, capabilities rows, wire v2 types, deep link `septask://do`, golden snapshot | — | 1 |
| WV2 | #1106 | Backend widget push: token kinds, APNs widgets, FCM sender, coalesced alarm | — | 1 |
| WV3 | #1107 | Apple write-through: widget session, `WidgetBackendClient`, queue, intent | — | 1 |
| WV1 | #1108 | Backend `GET /v1/tasks/widget`, `reopen` verb, contract | WV0 | 2 |
| WV4 | #1109 | Apple design language + configuration + relevance + extra large | WV0, WV3 | 2 |
| WV8 | #1110 | Android Tasks widget v2: scroll (#535), configure, tokens, check-off sync | WV0 | 2 |
| WV5 | #1111 | Apple widget push + server refresh + fallback | WV1, WV2, WV3, WV4 | 3 |
| WV6 | #1112 | Apple Quick Add and Do widgets, controls | WV0, WV3, WV4 | 3 |
| WV7 | #1113 | Watch complications: tokens, relevance, controls, push | WV0, WV1, WV2, WV3 | 3 |
| WV9 | #1114 | Android Quick Add and Do widgets, Today and Do tiles | WV8 | 3 |
| WV10 | #1115 | Android FCM receive + refresh on update | WV2, WV9 | 4 |
| WV11 | #1116 | Close-out: capability cells to `ships`, help links, spec status | WV4–WV10, site#218 | 5 |
| WS | septena/site#218 | Help guide `widgets-and-watch`, updates entries | each app phase | after each |
| — | #1117 | Windows and Linux widgets (not in this programme) | — | — |

### Verification an agent runs

`node scripts/gen-registries.mjs --check`, `scripts/lint-design.sh`,
`xcodegen generate`, `remote-build "xcodegen generate && SEPTENA_NO_SIGNING=1 ./scripts/build.sh SeptenaMac 'platform=macOS'"`,
`SeptenaCoreTests`, backend `pnpm test` and `pnpm run gen:contract --check`,
Android `:app:compileDebugKotlin` (CI or `remote-build`), and the PR's CI. No UI
driving. The iOS scheme needs a matching watchOS runtime (AGENTS.md): gate on
the Mac scheme and CI.

### What only mz does by hand

- Apple Developer: enable Push Notifications on the App IDs
  `com.septena.tasks.widgets` (iOS and Mac) and
  `com.septena.tasks.watchkitapp.today`; regenerate the profiles, the Mac App
  Store widget profile (`SEPTENA_MAS_PROFILE_WIDGETS`) included. Before WV5
  and WV7 ship.
- Firebase: create the project and the Android app `app.septena.android`,
  make a service account for FCM, then
  `wrangler secret put FCM_SERVICE_ACCOUNT` and the Android client config
  secrets named in WV10. Before WV10 ships.
- Hand tests listed in each issue.

## 11. Open questions and defaults

| Question | Default |
|---|---|
| Widget session in Devices & Access | No own row: "Widgets" inside the row of the device that minted it; ending the device ends its widgets (mz, 2026-12-01, #1119) |
| Write time limit in the extension | 8 s, then queue *(default)* |
| Queue entry lifetime | 7 days *(default)* |
| Push coalescing | 30 s per account *(default)* |
| Fallback refresh | every 30 min, stale after 15 min *(default)* |
| Proposal box in a widget | Opens the task; no accept from a widget *(default)* |
| Quick Add from a widget or control | Opens Quick Entry; no text in the widget *(default)* |
| Do control with no Do open | Opens Today *(default)* |
| Widget list choices | Today, Upcoming, Anytime, Starred, projects, areas; no Logbook *(default)* |
| Default density | Roomy *(default)* |
| Inbox in the Today widget | None; the widget shows Today only (2026-12-02) |
| Widget push on every plan | Yes, ADR 0036 *(default)* |
| Android push | FCM, new dependency `firebase-messaging` (ADR 0073) *(default)* |
| Watch Do widget/control | Waits for Do on the watch (DO_SPEC §7) *(default)* |
| Windows and Linux widgets | Own issue, outside this programme *(default)* |
