---
verified: 2026-12-09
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
  needs no server call. 404 drops a change; 422 drops it and shows the reason.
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
  registry icons (deadline, When, time, checklist, repeat). No list name. No
  unread dot (the wire has no read state) and no faded box (no Faded list).
- **Detail.** Title, due / scheduled / time / repeat / checklist, notes.
  Complete (big, double-tap gesture), Tomorrow, Remove from Today (or Today,
  from other lists), Cancel Task (confirmed).
- **Capture (+).** `TextFieldLink`: dictation / Scribble opens at once, then
  one tap picks **Inbox** (default, double-tap) · Today · Tomorrow.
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
