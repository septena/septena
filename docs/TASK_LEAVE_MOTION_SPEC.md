---
verified: 2026-12-05
owns:
  - registry/shell-conformance/leave-cause.json
  - SeptenaCore/TaskLeave.swift
  - android/core
  - web/src/lib/leave.ts
  - registry/tokens.json
---

# Task leave motion

**Status:** building (2026-11-30). Asked by mz on 2026-11-30: "when we move a
task forward there should be a purposeful animation for having the task leave
a list. Not just move, but any time a task disappears the leaving animation
needs to feel considered. Same way when we complete it from another app, it
completes with animation on ours."
**Rests on:** `docs/DesignSpec.md` §9 (a task list moves as whole rows, motion
is gated centrally), the completion settle (`tokens.json` `motion.completion`),
`docs/HAPTICS_SPEC.md` (no new haptics), ADR 0070 (the Someday horizon, §8).

## 1. The rule

**A task never vanishes. When a task leaves a list, the list shows where it
went.**

People attach feeling to their tasks. A task that blinks out reads as lost.
A task that says "Tomorrow" and then steps forward reads as handled. The
motion is the receipt for the decision.

The rule holds for every cause (§3), on every platform (iPhone, iPad, Mac,
Android, Windows, web), and for changes made on another device or by an agent
(§6).

## 2. What exists today (audit, 2026-11-30)

| Cause | iOS / iPad (SwiftUI) | Mac (AppKit) | Android | Windows | Web |
|---|---|---|---|---|---|
| Complete here | stamp, 3 s settle, fade | same | same, but the foldout and task page skip the settle | no settle: instant 140 ms fade | same as iOS |
| Complete on another device | stamp + settle (ghost-check) | same | 140 ms fade, no stamp | 140 ms fade | instant unmount |
| Defer, move, Anytime, delete, faded | **instant vanish** | native fade + slide up | 140 ms fade | 140 ms fade | **instant unmount** |
| Cause shown | completion only | completion only | completion only | none | completion only |

Every non-completion leave is the same generic exit, or no exit at all.

## 3. Causes

The shell classifies every row that leaves a visible list. The rule is one
pure function, `leaveCause(before, after, today)`, with golden vectors in
`registry/shell-conformance/leave-cause.json`. It is presentation state, not a
task rule, so it lives in the shells (Swift `SeptenaCore/TaskLeave.swift`,
Kotlin `android/core`, TypeScript `web/src/lib/leave.ts`) and not in the Rust
core. Each shell runs the vectors in its unit tests.

`before` is the row as the list drew it. `after` is the task in the store
after the change (`null` when the store no longer has it). The first match
wins:

| # | Condition | Cause | Destination |
|---|---|---|---|
| 0 | `before.proposal` (the list drew a dashed proposal box), and `after` is null, deleted, or cancelled with a `dropReason` other than `"faded"` | `dismissed` | none |
| 1 | `after` is null, or `after.deleted` | `deleted` | none |
| 2 | `after.status == done` | `done` | none |
| 3 | `after.status == cancelled` and `after.dropReason == "faded"` | `faded` | none |
| 4 | `after.status == cancelled` | `cancelled` | none |
| 5 | `after.fadedAt` set and `before.fadedAt` not set | `faded` | none |
| 6 | the day changed (below) and `after` is on Today | `today` | Today |
| 7 | the day changed and `after` has a date after today | `later` | that date |
| 8 | the day changed and `after` has no day | `anytime` | Anytime |
| 9 | the area or project changed, or `before.fadedAt` set and `after.fadedAt` not set (kept from Faded), or `before` was deleted or not open and `after` is open (Restore, §5.8) | `moved` | the project, else the area, else the Inbox |
| 10 | anything else (a tag filter, a star, a search) | `none` | none |

"The day" of a task is: `today` when the Today pin is set, `scheduled <=
today`, or an arrived deadline holds the task on Today; else the `scheduled`
date; else nothing. A deadline does not hold a task that the user planned past
it (`deferredDeadline`) or that another member has. So a clear that takes a
due task off Today (`TASK_DATES_SPEC.md` Q9) leaves as `anytime`. "The day changed" compares
the day of `before` and `after`. Dates compare as calendar days in the
device's time zone (`DayClock.today` on Apple).

A row that changes but stays in the list (a date change inside Upcoming, a
move between headings) does not leave. It moves with the list's existing
reorder motion.

## 4. The motions

Three beats: **mark** (the row names its destination), **hold** (long enough
to read two words), **exit** (the row goes the way its destination lies).
The rows below slide up on the same curve as the exit, as they do today
(DesignSpec §9).

| Cause | Mark | Hold | Exit |
|---|---|---|---|
| `done` | the completion stamp, struck title (unchanged) | `completion.settleDelayMs` | fade in place, `completion.fadeOutMs` (unchanged) |
| `cancelled` | struck title (unchanged) | `completion.settleDelayMs` | fade in place (unchanged) |
| `later` | destination chip: Upcoming icon + relative day ("Tomorrow", "Thursday", "12 Dec") | `leave.holdMs` | **forward**: slide `leave.slideDistance` toward the trailing edge, fade, collapse, `leave.exitMs` |
| `anytime` | chip: Anytime icon + "Anytime" | `leave.holdMs` | forward, as `later` |
| `today` | chip: Today icon + "Today" | `leave.holdMs` | **back**: slide toward the leading edge, fade, collapse, `leave.exitMs` |
| `moved` | chip: the project or area glyph in its colour + its name ("Inbox" with the Inbox icon) | `leave.holdMs` | **lift**: scale to `leave.liftScale`, fade, collapse, `leave.exitMs` |
| `deleted` | none | none | fade and collapse, `leave.deleteExitMs` |
| `faded` | none | none | **dissolve**: fade over `leave.dissolveMs` with no movement, then collapse over `leave.exitMs` |
| `dismissed` | none | none | **dissolve**, as `faded` |
| `none` | none | none | fade and collapse, `leave.exitMs` |

Why these shapes:

- **Time runs toward the trailing edge.** Later moves forward, Today comes
  back. In a right-to-left language the edges mirror with the layout.
- **A move between places has no time direction.** The row lifts off the
  page, as if picked up and carried elsewhere.
- **Deleting is not an event.** No mark, no hold: the undo toast already
  says what happened. The exit is short and quiet.
- **Fading is the task letting go on its own.** It dissolves where it sits,
  slowly, and nothing pushes it.
- **A turned-down proposal was never a task.** Dropping or deleting a dashed
  proposal box dissolves it like a faded task: no struck-through settle, no
  chip (added 2026-12-01, `docs/TASK_ROW_LANGUAGE_SPEC.md` §3.1.1). A gesture
  that tags its rows as `deleted` reads as `dismissed` for a proposal
  (`TaskLeaveRule.tagged`).
- **Completion keeps its stamp and its 3 s settle.** It is the one leave that
  earns a celebration (DesignSpec §9, "One completion motion").

### 4.1 The destination chip

- The chip takes the place of the row's trailing cluster (date, deadline,
  counts) for the hold and the exit. The title and the checkbox do not move
  or change. The cluster keeps its width in layout (hidden) and the chip draws
  over its trailing edge, so the title column never changes width and the
  title never rewraps while the chip comes in.
- It comes in over `leave.markInMs`: it fades in and travels the last 6 pt
  from the side the row will exit toward (forward chips come from the
  leading side and travel trailing; Today chips the reverse; lift chips have
  no travel).
- Icon: the destination's registry icon (`destinations.json` `list.upcoming`,
  `list.anytime`, `list.today`, `list.inbox`), or the project or area glyph
  and colour as the sidebar draws it. Label: each platform's existing short
  relative-day formatter, the destination list's title, or the project or area
  name, truncated to one line.
- Colour: the destination's tint as the sidebar draws it. No new colours
  (fruit accents only).
- VoiceOver, TalkBack and the web's live region announce the same words as
  the chip once ("Moved to Tomorrow", "Moved to Work"). The deferred and moved
  toasts already announce on a local gesture; the announcement replaces
  nothing there and is added for remote leaves (§6) only.

### 4.2 Timing and curves

- Exit curve: ease-in (the row accelerates away). Siblings use the list's
  standard reorder curve over the same duration.
- All numbers live in `registry/tokens.json` `motion.leave`. A shell never
  types them (DesignSpec §9). Android's `taskListMotion()` exit fade for a
  `none` leave reads `leave.exitMs` too.

## 5. Rules

1. **One beat per change.** When one change makes more than `leave.batchCap`
   rows leave a list (a multi-select defer, a sync batch), no row is marked
   and no row holds: every row takes its cause's exit at once. The toast
   carries the count.
2. **Undo during the hold cancels the leave.** The chip goes back out the way
   it came and the row stays. The same holds for a re-tap during the
   completion settle (unchanged).
3. **The list must be on screen.** A leave plays only for a change that lands
   while the list is visible. A change made in a sheet or picker over the list
   (When, Move) plays when the sheet closes. A change made on the task page
   plays nothing when the user comes back: the row is already gone. Changes
   that arrive while the app is in the background do not replay on return.
4. **Switching lists ends every leave at once**, as it ends the settle today.
5. **A leaving row is pinned at the slot it held**, after its nearest
   surviving neighbour, the same way the settle pins a completed row
   (`RemoteTaskSync.preservingSettling` on Apple, the settle pin in `load()`
   on Android, the settle filter on web). It is not selectable and takes no
   drops during the hold.
6. **Reduce Motion** (system setting, and Android's animator scale 0): the
   chip still shows and holds, because it is information, not motion. The
   chip appears without travel and the row leaves with a plain fade over
   `leave.exitMs` with no slide, no scale and no animated collapse.
7. **No new haptics.** The gestures keep their `HAPTICS_SPEC` verbs (`commit`
   for When and Move, `warning` for delete). Remote leaves are silent.
8. **Logbook, Faded and Deleted lists** are archives: a row that leaves them
   (Restore, Keep, Let go) uses the same table. Keep is `moved` to the task's
   list; Let go is `faded`; Restore is `moved`; Delete permanently is
   `deleted`.

## 6. Changes from another device or an agent

The merge that applies a sync already diffs what was on screen against the
fresh read (`TaskListModel.merge` and `SeptenaKitTaskList.ghostCheckRemoteCompletions`
on Apple). It now classifies **every** row that left, not only completions:
read the store row for each vanished id and run `leaveCause`.

- `done` and `cancelled` replay the completion stamp and settle, silently.
  This is the ghost-check that iOS and Mac have, now on Android, Windows and
  web too. On web the checkbox effect already fires on any false-to-true
  change; the row must be pinned long enough to show it.
- Every other cause plays its §4 motion, silently, with the §4.1
  announcement.
- AppKit: a ghost-check no longer holds back the rest of the fresh read for
  the settle. Each row leaves on its own beat.
- Android and Windows: `dataVersion` carries no ids. The view model diffs the
  previous and the next loaded list, and reads the store for the vanished
  ids.
- Web: `applyPulledBatch` replaces the snapshot. The app keeps the previous
  visible rows and diffs them against the next render's rows.
- A row that a local gesture already marked (`locallyChanged`,
  `sessionDoneIds`) is never classified twice.

## 7. Tokens

`registry/tokens.json` `motion.leave`:

| Token | Value | Meaning |
|---|---|---|
| `markInMs` | 160 | chip fade-in and travel |
| `holdMs` | 700 | time the chip shows before the exit |
| `exitMs` | 360 | slide, lift and collapse duration |
| `slideDistance` | 32 | forward or back travel, points / dp / CSS px |
| `liftScale` | 0.96 | end scale of a lift |
| `collapseOverlap` | 0.6 | share of the exit that plays before the list closes the gap; the collapse then runs for the exit's length on a smooth curve (Apple, Android, Windows) |
| `deleteExitMs` | 220 | delete fade and collapse |
| `dissolveMs` | 700 | faded dissolve before the collapse |
| `batchCap` | 4 | more rows than this in one change: no marks, no hold |

Generated as `RegistryTokens.LeaveMotion` (Swift), `RegistryLeaveMotion`
(Kotlin) and `DESIGN_TOKENS.motion.leave` (TypeScript, also as
`--septena-leave-*` CSS custom properties).

## 8. Later: the Someday horizon

ADR 0070 adds a Someday horizon (a `horizon` field, not shipped). When it
ships, add a cause `someday` before rule 8: the chip shows the Someday icon
and "Someday", and the exit **settles down**: the row drops `slideDistance /
2` while it fades, as a thing put on a shelf, not thrown away. Add vectors to
`leave-cause.json` in the same change.

## 9. Per platform

| Platform | Where |
|---|---|
| iOS / iPad | Built (2026-11-30). `TaskListModel.merge` classifies every row that vanished from a re-read (`TaskLeaveRule`, `SeptenaCore/TaskLeave.swift`, store read `LocalCache.leaveFacts`). `LeaveStore` (`Accessibility.swift`) pins the row, holds, and runs the exit; it owns the Reduce Motion fade. A change is local when its `.septenaTasksChanged` names the id (`TaskLeaveLedger`); the gesture handlers also tag their ids, and Restore and delete name their cause. The exit plays in place on the pinned card slice (`TaskLeaveExitInPlace`, `Entry.leaving`); at `collapseOverlap` of the exit the row leaves the rows and the system list (ADR 0083) closes the gap with `.smooth`, so the system's own row removal never replaces the cause's exit. `TaskRow.leaveChip` draws `TaskLeaveChip` in place of the trailing cluster. A sidebar drop and the Do flow reach the list through the mutator's notification. |
| Mac (AppKit) | Built (2026-11-30). `reload` classifies vanished rows (`classifyVanished`); `move(to:)`, the date popover, `deleteSelection`, `toggleTodaySelection`, `clearScheduleSelection`, faded keep and let go and Restore tag ids. Leaving rows are pinned (`leavingRows`, `pinned`), the cell draws the chip (`SeptenaKitTaskCell.showLeaveChip`), the exit is a Core Animation transform and fade (`KitCardRowView.playLeaveExit`), then the batch removes the invisible row with `.slideUp` only, so the collapse follows the exit instead of running with it. A sidebar drop is local through the ids its mutator posts. |
| Android / Windows | `TaskLeaveStore` (`android/core`, replaces `CompletionSettleStore`) holds the settle and the leaves with cause and destination. The view models (`TaskHomeViewModel`, `AreasProjectsViewModel`) and the Windows shell do not tag a cause at each gesture: `TaskLeaveTracker` diffs the rows drawn last against the rows built now on every `load()`, reads the store for each vanished id and runs `TaskLeave.classify`, so local gestures and remote changes take one path. The gesture funnels (`captureTaskEdits`, `completeTasks`, purge, the Windows actions) call `TaskLeaveStore.noteLocal`, which tells a local leave from a remote one. `TaskRowChrome` draws the chip (`TaskLeaveTrailing`) and the exit (`taskLeaveExit`); Windows supplies `LocalCompletionMotion` and the store and gains the completion settle. The foldout and task page completions go through the settle (`completeTaskSettling`). |
| Web | `LeaveController` in `web/src/lib/leave.ts` sits beside the settle controller. Local and remote leaves go through one diff: a layout effect in `SeptenaApp` compares the rows drawn last with the next render, and pins each vanished row as it was drawn before the browser paints. Gesture sites tag ids (`noteGesture`, called from `noteInboxGesture` and from Keep, Let go, Restore and Delete permanently) only to mark the change as local and to carry its size for `batchCap`; the engine's `snapshotOrigin` tells a local write from a sync. `TaskRowItem` and `ReviewRow` draw the chip (`LeaveChip.tsx`); CSS keyframes read `--septena-leave-*`. The context-menu Cancel goes through the settle. The web task page is a drawer beside the list, so a change made there plays its leave in the list. |
