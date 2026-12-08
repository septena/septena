# 0083. Task lists use the system list on iPhone and iPad; task rows swipe

- Status: accepted (2026-12-05)
- Date: 2026-12-05
- Deciders: mz ("they look perfect. swipe is perfect", after a prototype on his iPhone)
- Reverses: the "No task-row swipe actions" invariant in AGENTS.md (2026-11-23, `f3861931`)
- Amends: [docs/MULTI_SELECT_SWIPE_AND_DRAG_SPEC.md](../MULTI_SELECT_SWIPE_AND_DRAG_SPEC.md),
  [docs/IOS_SWIPE_ACTIONS_SPEC.md](../IOS_SWIPE_ACTIONS_SPEC.md)

## Context

On 2026-11-23 every task-row swipe left the iPhone and iPad app. Those swipes
were hand-built pan gestures on the custom `SelectableScrollList` (a
`ScrollView` stack). They fought vertical scroll, long-press drag and the
back-swipe, because the stack has no system swipe to arbitrate with. The
container was the cause, not the gesture.

mz asked for swipe to select and swipe to delete, "deeply integrated, no hacks
no shortcuts", and for the app to keep its look. A prototype put one project
page into the system list (SwiftUI `List`, a `UICollectionView`) with the row
card chrome unchanged. mz tested it on his iPhone and approved both the look
and the swipe.

## Decision

1. **iPhone and iPad host task rows in the system `List`.**
   `SelectableScrollList` keeps its selection, keyboard and scroll logic, but
   on iOS its container is a plain `List` with no row insets, separators,
   row backgrounds or row spacing. The rows draw their own card
   (`TaskCardChrome`), so the app looks as before. macOS keeps the
   `ScrollView` stack (the inline `TextField` trap in AGENTS.md).
2. **Task rows carry the system swipe actions.** Swipe from the leading edge
   = Select (enters touch multi-select; on a selected row it reads Deselect).
   Swipe from the trailing edge = Delete, with the Undo toast. A full swipe
   runs the first action of the edge. iOS uses SwiftUI `.swipeActions`;
   Android uses Material 3 `SwipeToDismissBox`, which settles back after the
   action and never removes the row itself.
3. **The registry owns the slots.** `registry/actions.json` `swipeActions`
   lists the leading and trailing action ids; capability
   `edit.swipe-actions`. Titles, roles and icons come from the actions.
4. **No swipe where it does not apply:** an open inline editor, a leaving or
   dragged row, and Recently Deleted (where Select is not offered).
5. **No hand-built swipe gesture, ever.** A swipe on a task row is the
   platform's own component or nothing.

## Consequences

- Scroll, back-swipe, long-press drag and swipe are arbitrated by the system.
- The list's own insert and delete animations run on iOS; row exits may look
  plainer than the stack's custom transitions.
- A tap on the empty area below the rows no longer reaches the canvas behind
  the iOS list; the list footer is the tap target.
- Web and Windows have no swipe yet: `edit.swipe-actions` is `planned` there.
- **Mac ships, 2026-12-05.** The AppKit task list returns the registry slots
  from `NSTableViewDelegate.tableView(_:rowActionsForRow:edge:)` as
  `NSTableViewRowAction`s, so the trackpad swipe and the full swipe are
  `NSTableView`'s own. Select toggles the row in the table selection, as
  ⌘-click does (the Mac has no separate touch-select mode), and reads
  Deselect on a selected row. Delete runs the ⌘⌫ path (Undo toast) on that
  row only. The same gating applies, plus a row with an open title editor
  and a row in a drag.

## Links

- Prototype branch: `proto/native-list-swipe`
- `Septena/Shell/UI/SelectableScrollList.swift`, `Septena/Shell/Tasks/TaskListChrome.swift`
- `android/ui/src/commonMain/kotlin/app/septena/ui/TaskRowSwipe.kt`
- `Septena/App/SeptenaKitTaskList.swift` (`tableView(_:rowActionsForRow:edge:)`)
