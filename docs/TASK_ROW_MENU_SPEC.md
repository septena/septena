---
verified: 2026-12-24
owns:
  - registry/actions.json
  - Septena/Shell/Tasks/TaskListContextMenu.swift
  - Septena/App/SeptenaKitTaskList.swift
  - web/src/components/SeptenaApp.tsx
  - SeptenaCore/Models.swift
---

# Task row menu

Status: building (#300). Decided with mz on 2026-11-23.

> **Changed 2026-12-04.** Corollary 1 (one flat menu) and the menu table
> below are replaced by `docs/TASK_DISCLOSURE_SPEC.md` §4: `task.row` has
> Set ▸ and More ▸ submenus on every platform (#1286). The rest of this spec
> stands.

This spec sets which actions the task row context menu shows, in which
order, and where every other task action lives. The registry menu
`task.row` in `registry/actions.json` is the source of truth. The shells
render it: SwiftUI (`Septena/Shell/Tasks/TaskListContextMenu.swift`),
AppKit (`Septena/App/SeptenaKitTaskList.swift`) and the web
(`web/src/components/SeptenaApp.tsx`, the same Move submenu in the same
order; the web's Move… opens its type-to-filter picker).

> **Changed 2026-12-15 (#1672, #1773).** The Inbox filing suggestion lives in
> this menu only (slot `filingSuggestion`); the row draws no pill. The slot
> `reviewActions` lists what a Review row shows as buttons and the registry
> actions do not cover: Submit ▸ with the options of a single-select question
> and Other… (a plain Submit when the question needs the page), and Resume on a
> Stopped row. The options are a submenu since 2026-12-23 (#1858): in the first
> level they read like actions on the task.
> Accept, Send Back and Got It Back are registry actions. Apple and web fill
> the slot. Android draws no option buttons or Resume on its Review row, so it
> has no entry to add.

## The rule

The row menu holds triage and actions on several tasks. An attribute you
set once per task lives on the task page or inside a picker, not in the
menu.

Corollaries:

1. One flat menu on every platform. Move is the only submenu, because it
   lists destinations.
2. A single task completes from its checkbox. Complete shows in the menu
   only when two or more tasks are selected.
3. Destructive actions sit last, alone, below a divider.
4. An action that leaves the menu keeps its keyboard shortcut and its menu
   bar item.
5. A key the browser keeps gets a web-only alternate in
   `registry/actions.json` (`alternates[].excludePlatforms`). Tags… is ⇧⌘T
   everywhere and also ⌥⌘T / Ctrl+Alt+T on the web, because the browser
   keeps ⇧⌘T to reopen a tab (#654).

## The menu

Conditional top group. Each row shows only where it applies:

| Row | Shows when |
|---|---|
| Accept | one task, and it waits for review (`needs_verify`) |
| Send Back… | same as Accept |
| Move to &lt;list&gt; | one Inbox task that carries a filing suggestion (the row chip's pick) |

Then, for every open task:

| Group | Rows |
|---|---|
| Triage | When…, Move ▸, Tags…, Deadline…, Star / Remove Star |
| Edit | Open, Add Reference… (one task), Duplicate, Share…, Select (iPhone and iPad only) |
| Close | Complete (two or more tasks only) |
| Destructive | Delete |

Move ▸ lists, in order: Move… for the full picker (first, so it stays one tap
away however long the list is; #1665), then the sections of the current project (project pages
only), the filing suggestion ("Suggested: <list>", only when the top group does not already show
it; an Inbox task or an area's own task, as on every platform), Inbox, areas and top-level projects.
A place that holds every selected task already is left out (#1860): Inbox for tasks with no area
and no project, also when they are on Today. The full picker leaves out Inbox by the same rule.
On iOS the submenu keeps this order when it opens upward (`menuOrder(.fixed)`).
No Move list offers the place every selected task is already in (#1860): Inbox for an unfiled
task (on Today too), the task's own area (no project) or project. One rule, `TaskMovePlaces`
(Apple core, Android core, `web/src/lib/taskMovePlaces.ts`, the desktop Move dialog). The
pickers still check-mark the current area or project; they only leave Inbox out.
The Move… picker draws rows `movePicker.rowHeight` tall with no gap
(`registry/tokens.json`), keeps a touch target of `movePicker.touchTarget` on touch
screens, shows the tapped row selected for `movePicker.selectedHoldMs`, then closes.
The "Moved to <list>" toast with Undo follows (`toasts.templates.movedBulk`: "Moved N tasks to
<list>" for several). It replaces the two old submenus, Move and Move to Section.

Assign To ▸ is the one exception to rule 1 *(default)*: it shows only for tasks
in a shared project, and lists its members (docs/PROJECT_SHARING_SPEC.md §8).

Open opens the task page (ADR 0029, `docs/TASK_PAGE_SPEC.md`), never the
inline editor: a row tap is inline, Open is the page. On the Mac it shows
the inspector pane. On iPhone it pushes the page; on iPad it shows the
docked inspector.

Share… sends the task title, then its notes after a blank line, through the
system share sheet. Several tasks share one title per line, the shape ⌘C
copies. The text comes from `TaskShareText` in `SeptenaCore/Models.swift`.

## The menu on a selection

The menu acts on the selection when the pressed row is in a selection of
two or more tasks. Otherwise it acts on the pressed row only
(`SelectionActionTarget.resolve` in `TaskListView.actionTarget`). The shell
reads the registry with the target size as `selectedCount`, so every action
with `availability.selection: single` drops out: Accept, Send Back, Do,
Open, Add Reference, Select, Waiting On and the filing suggestion. Assign
To drops out too. The rows that stay are When…, Move…, Tags…, Deadline…,
Star / Unstar, Duplicate, Share…, Complete, Delete and Got It Back (when
one selected task waits). Star shows Unstar only when every selected task
is starred. Duplicate and Delete use the plural titles. Each action is one
undo step; in the tag picker each tap is one undo step.

A touch screen opens the menu in select mode with a long-press; a tap
still adds or removes the row. The Mac and web open it with a right-click.
On Android (#1120), Move… on a selection opens the list picker with no
current list, not the Move ▸ submenu. When… and Deadline… open the date
board with no day marked. Tags… opens a tag picker for several tasks, as
iOS `TagPickerSheet(taskIDs:)`: a tag on every task shows checked, a tag
on some tasks shows mixed, a tap on a checked tag removes it from every
task, and a tap on any other tag adds it to every task. On Android an
action on a selection ends the selection, as its selection bar does.

## Where the removed rows went

| Removed row | Now |
|---|---|
| Edit Details / Rename | Open (the task page). ⌘R still renames the title inline. |
| Show Info (Mac) | View menu and ⌥⌘I. It toggles a pane; it is not a task action. |
| Move to Today / Remove from Today | When picker (Today is its first cell) and ⌘T |
| Clear When | When picker (Clear row) and ⌘⇧. |
| Reminder… | Task page and ⌥⌘R |
| Repeat…, Pause Repeat, Create Next Copy | When picker → Repeat row; menu bar |
| Copy | ⌘C |
| Cancel | Menu bar and ⌥⌘↩. On iPhone: Select, then the selection bar's More menu. The task page has no Cancel. |
| Complete (one task) | Checkbox, ⌘↩, menu bar |
| Move to Section ▸ | Move ▸, first group |

## The When picker

The When picker answers "when, and how often". It has three groups, with
one divider between two groups (decided 2026-11-26):

1. **Pick:** the seven-day strip with Today first, then Pick another date.
   When a list command (⌘S, the row menu, a selection, Do Later) opens the
   When board for tasks that are all already in Today, Today is no move: the
   strip starts at Tomorrow and shows the next seven days (mz 2026-12-06).
   The task page and the composer mark the current value, so they keep Today.
   On the Mac, the typed-date line ("Type a date: …") opens this group.
2. **Refine:** Add time, then Repeat.
3. **Remove:** Clear, last.

Every row has the same shape on a platform. The rows, their groups, their
order and their words are in `registry/surfaces.json` `taskDateBoard`; the
generator refuses a row out of group order. A group with no rows draws no
divider (the Deadline picker shows Pick and Remove only). Tomorrow is a
strip cell only: the Tomorrow row duplicated it and was removed on
2026-11-26. Its word for date labels is `taskDateBoard.tomorrow`.
iPhone, iPad, Mac, Android and web all render them. The watch stays reduced
(decided 2026-11-25): it offers Tomorrow and no board.
Android has no Repeat row (Repeat is the next row of its task page).

A When or Deadline picker opened from a list marks no day (When decided
2026-11-30, Deadline 2026-12-01). This covers the row menu, a selection,
the keyboard shortcut, the menu bar and Later on a Do, on every platform.
The row already shows the date, and marking it gave different results for
tasks that reached Today in different ways. The When and Deadline fields
inside an open task (the Mac inspector and composer pill included) still
mark the date the task has. On Android, When and Deadline in the row menu open the
board on the list, as on the other platforms, not the task page.

The Repeat row reads "Repeat…", or "Repeat: &lt;rule&gt;" when the task
already repeats. It closes the When picker and opens the Repeat editor,
which also holds Pause.

On iPhone, iPad and web the Repeat row shows for one task only, because
their Repeat editor edits one task. The Mac Repeat editor edits a selection, so
the Mac shows the row for several tasks too. The Deadline picker has no
Repeat row.

## The menu bar Task menu

The menu bar Task menu uses the same groups in the same order. It also
keeps every action that has a keyboard shortcut (Today, Clear, Repeat,
Reminder, Rename, Add Checklist Item, Complete, Cancel), because a menu
bar item is how a Mac user finds a shortcut.

## Not in scope

- Swipe actions: dropped on 2026-11-23 (`IOS_SWIPE_ACTIONS_SPEC.md`).

## Open questions

| Question | Default |
|---|---|
| Typed repeat ("walk the dog every friday") in quick add and the When field. `SeptenaDateParser.parseRepeatRule` exists with tests, but no screen calls it. | *(default)* Not built. mz chose the When picker only. |
| Create Next Copy has no place on iPhone and iPad after it left the row menu. | *(default)* Menu bar only (iPad keyboard, Mac). Add it to the Repeat sheet if it is missed. |
| Cancel has no place on the task page, and on iPhone it is two steps away (Select → More). | *(default)* Leave it there. Add Cancel to the task page if it is missed. |
