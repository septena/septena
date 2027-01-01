---
verified: 2026-12-15
owns:
  - backend/src/api/tasksRest.ts
  - Septena/App/WatchBridge.swift
  - SeptenaCore/TasksWatchWire.swift
  - SeptenaWidgets/TodayProgressRing.swift
---

# Septena for Apple Watch

The watch app (`SeptenaWatch` + `SeptenaWatchComplication`, ships as
"Septena") is a **thin client of the task backend**. It has no task store and
compiles no task model: it reads ready-made views and sends verbs.

## Architecture

```
iPhone (Septena)  ──WatchConnectivity──▶  Watch
   │  mints a watch session                │  GET  /v1/tasks?view=today|upcoming|anytime
   │  pushes Today as app context          │  POST /v1/tasks            (create)
   ▼                                       │  POST /v1/tasks/:id/:verb  (complete, today,
api.septena.app  ◀─────────────────────────┘        untoday, tomorrow, defer, cancel)
```

- **Views and verbs run the MCP tools' code** (`backend/src/api/tasksRest.ts`
  → `listTasks`, `runWriteTool`). Today on the wrist, in Claude and on the
  phone use the same rules (`tools/taskShared.ts`, mirrored from
  `SeptenaCore`). Writes are credited `app:septena-watch` (`app:septask-watch` before #1448), never the agent.
- **Own session.** Refresh tokens are single-use and rotate, so the watch
  can't share the phone's. The phone calls `POST /v1/auth/device` and hands
  the new session over with `transferUserInfo` (`Septena/App/WatchBridge.swift`).
  This happens when the watch asks (`requestSession`) and once per account
  when a watch app is installed. An unused handoff expires after 7 days, and
  the watch ends the session a new handoff replaces. Sign-out / account switch sends `signedOut`;
  the watch revokes its token and wipes its cache.
- **Instant first frame.** After every task change (2 s debounce) the phone
  pushes Today (`WatchTaskList`) as application context. The watch draws it
  until its own fetch returns.
- **Offline.** Every change applies on screen first, then waits in a
  persisted queue (`WatchStore.queue`, `Application Support/Watch/`).
  Removals wait out a 3.5 s Undo window before they're queued, so Undo
  needs no server call. The waiting removal is on disk too
  (`undoable.json`), and leaving the app queues and sends it at once, also
  inside the 350 ms the row's check takes to draw. A sent
  completion stays hidden until Today's fetch stops listing it (60 s at
  most). 404, 400, 402 and 422 drop a change and Today shows why.
- Wire types: `SeptenaCore/TasksWatchWire.swift` (Foundation only).

## UX / IA

- **Today (opens first).** Lists is the root of the navigation stack and
  Today opens on top of it, so the top-left control is always the system
  back chevron (to Lists); there is no custom Lists button. Inbox section, then the rest of Today, in the phone's
  order. When the phone groups Today by list (`todayGroupByList`), the watch
  does too: the Inbox takes the loose rows,
  then one section per area and project in sidebar order
  (`SeptenaWatch/TodayGroups.swift`). The circle completes (with haptic and an Undo toast); the row opens
  the detail. Swipe right = Complete; swipe left = Tomorrow / Remove from
  Today. Footer: last sync, offline, waiting changes.
- **From the registry.** The watch hand-codes no list name, icon, empty
  text, action title or swipe slot. Lists, their order and empty states come
  from `destinations.json`; action titles and icons from `actions.json`; the
  swipe slots from `swipeActions.watch` (`today` and `list`). The phone sends
  every setting whose `platforms` in `settings.json` lists `watchos`
  (`RegistrySettings.watchStorageKeys`) in the application context
  (`WatchLink.contextSettingsKey`), and republishes when one changes. To make
  a phone setting reach the watch, add `watchos` to its platforms and read it
  in `WatchStore`. Binding code: `SeptenaWatch/WatchRegistry.swift`.
- **Row.** Drawn from the registry `taskRow` (ADR 0068): the box (solid,
  dashed for an agent proposal with the wire's `proposal`, the Today sun on
  other lists with `onToday`), then the title and a mono meta line with the
  registry icons (deadline, When, time, checklist, repeat). The star on a
  starred task sits at the trailing edge, so the stars form one column. No
  list name. No unread dot (the wire has no read state) and no faded box
  (no Faded list).
- **Detail.** Title, due / scheduled / time / repeat / checklist, notes.
  Complete (big, double-tap gesture), Tomorrow, Remove from Today (or Today,
  from other lists), Cancel Task (confirmed).
- **Capture (+).** `TextFieldLink`: dictation / Scribble opens at once. The task
  goes straight to the **Inbox** when the input closes, with a success haptic.
- **Lists.** Upcoming (grouped by day) and Anytime (undated backlog; swipe
  left = Today). **Sync** shows connection, last sync, queue, last error,
  Sync Now, and in DEBUG a *Sample data* toggle.
- **Complications.** Today Progress (circular, corner, rectangular,
  inline): one ring of done / (done + left), drawn by the shared
  `SeptenaWidgets/TodayProgressRing.swift` (same views as the iPhone Lock
  Screen widget). A small north glyph (`SeptenaNorthGlyph`) sits above the
  count. Only the arc and the glyph are accentable; the count stays
  white (primary) at the ring's center. Rectangular: "Today", "3 of 7 done", a bar; inline: one
  line. The done count is `doneToday` on the server's Today response (tasks
  completed on the user's day), plus completes still in the queue or the
  undo window. The phone's snapshot carries no done count, so the watch
  keeps the day's last server value. The Septena symbol complication opens
  the app. The count-and-titles "Today" complication was removed
  (2026-12-01).
- **Complication colors.** The watch app stores the `accent.id` of the
  server's Today answer in the complication data. The complications resolve
  it from `RegistryTokens.fruitAccents` (dark face) and draw the ring, the
  north glyph and the symbol's pointer in the Today glyph's color by the
  `multicolorGlyphs` rule: gold under Colorful, the fruit under any other.
  Under the `accented` rendering mode the face tints them.
- **Complications update on their own** (docs/WIDGETS_V2_SPEC.md §5, WV7).
  After a Today fetch, the watch app mints a separate session for its
  complication (`POST /v1/auth/device`, `{"kind":"widgets"}`, with its own
  session, client `septena-watch-widgets`; the complication renews it and
  the watch app signs it out under the same name) and stores it in the app-group Keychain item `WidgetSession`
  reads. It lists under the watch in Devices & Access and ends with it. The
  complication registers its WidgetKit push token (`watchos-widgets`,
  `kind: widget`) with that session, and on every reload it fetches
  `GET /v1/tasks/widget?lists=smart:today` itself, unless the watch app
  wrote the data in the last minute (that data counts changes still in its
  queue). Reloads come from a widget push (about 30 s after any change),
  every `push.fallbackRefreshMinutes`, and at midnight. The extension's push
  cannot tell a push reload from another one, so every reload fetches.
  The data keeps the app's write time (`appWrittenAt`) apart from the fetch
  time (`updatedAt`), so the complication's own fetch never skips the next
  one. The Smart Stack's relevance read fetches only when the data is older
  than `push.staleAfterMinutes`.
- **Smart Stack.** A `RelevanceConfiguration` widget (rectangular) shows
  Today Progress in the `evening` window and the next timed task from
  `timedTaskSoon`'s lead before its start to the lead after it
  (`registry/widgets.json` `relevance`). The watch app and the
  complication's fetch both write the next timed task into the data.
- **Controls** (watchOS 26): Quick Add and Today, titles and icons from
  `RegistryWidgets.controls`. They open the Quick Add and Today deep
  links (`TasksWidgetDeepLink`); the watch app registers the app's URL
  schemes and `TodayView` routes them. Quick Add shows a
  sheet with the + (the system text input opens only on a tap); the task goes
  to the Inbox and the sheet closes. No Do control: the watch has no Do
  yet.

Not on the watch, on purpose: areas / projects drill-down, editing titles,
reordering, notes editing, checklists.

## Testing

- Simulator without signing in: the not-connected screen offers *Use
  Sample Data* (DEBUG), also under Lists ▸ Sync. Changes stick locally and
  nothing leaves the watch.
- On device: sign in on the iPhone, open the watch app; it connects within
  a few seconds (Lists ▸ Sync shows "Connected").
- Backend: `cd backend && npm test` (`test/tasksRest.test.ts`). The REST
  surface needs a deploy before the watch can use it.

## Review

The Watch asks for the [decision inbox](DECISION_INBOX_SPEC.md) with
`GET /v1/tasks?view=review&decisions=1`. Its Lists count includes open
questions and finished work. Open a row to answer the whole set, accept a
handoff or send it back. The Watch sends the original sequence or handoff
time and refreshes the queue after the server responds.
