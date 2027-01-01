#if os(macOS)
import AppKit
import EventKit
import SwiftData
import SwiftUI

extension NSPasteboard.PasteboardType {
  /// Dragged task rows carry their stable task id — the same identity every
  /// wire and mutator speaks (docs/IDENTIFIERS.md).
  static let septenaTask = NSPasteboard.PasteboardType("com.septena.task-id")
  /// Dragged SIDEBAR STRUCTURE rows (area/project reordering) — carries the
  /// node's `key` ("area:<id>" / "project:<id>"), distinct from
  /// `.septenaTask` so the sidebar's single drop handler can tell "reorder
  /// the sidebar itself" apart from "file a dragged task".
  static let septenaStructureItem = NSPasteboard.PasteboardType("com.septena.structure-item")
  /// Dragged special smart-list rows (sidebar smart-list reordering) — carries
  /// the canonical `RegistryDestination.id`, distinct from `.septenaStructureItem`
  /// so smart lists can only reorder within their own top cluster and never mix
  /// with areas or projects below.
  static let septenaSmartListItem = NSPasteboard.PasteboardType("com.septena.smart-list-item")
  /// Dragged Magic Plus button from the sidebar footer — drops a new Area (at
  /// area level) or a new Project (inside an area or loose projects zone).
  static let septenaMagicPlus = NSPasteboard.PasteboardType("com.septena.magic-plus")
}

/// Shared by the list (reorder/re-file drops) and the sidebar (file/schedule
/// drops).
@MainActor
enum KitDrag {
  static func ids(from info: NSDraggingInfo) -> [String] {
    (info.draggingPasteboard.pasteboardItems ?? [])
      .compactMap { $0.string(forType: .septenaTask) }
  }
}

// The spike's task list (see SeptenaKitWindow.swift for scope): a native
// NSTableView over LocalCache's ordered DTOs, writing through TaskMutator.
// Selection, arrow keys, type-select, and every shortcut below run on the
// synchronous responder chain — the feel being evaluated against SwiftUI.
//
// Structure matches the SwiftUI list: Today (setting-gated, default on) and
// Anytime group open tasks under area / project headers in sidebar order —
// loose tasks first, then each area (direct tasks, then its projects), then
// loose projects (`orderedFromGroupedOpen` in TaskListView is the reference).
// Flat Today sorts by due urgency instead, per the same setting's contract.
//
// Keyboard map — same bindings as the registry shortcuts (`RegistryActions`, registry/actions.json),
// so the two shells never teach conflicting muscle memory:
//   ↑/↓, ⇧-arrows, type-select, Home/End — native NSTableView
//   ⌘K — toggle complete          ⌘T — toggle Today
//   ⌘N — new task in this list    ⌘, — settings
//   ⌘R — bare rename via the field editor
//   Return, double-click — inline composer on the title
//   ⌥↩ — opens the composer straight into notes
//   ⌘↩ — commits and folds the open row from anywhere in it. ↓ on the
//        title's last line drops into notes, ↑ on the first notes line goes
//        back up to the title.
//   ONE edit contract for the composer AND the bare field editor: Esc,
//   Return, ⌘↩, click-away, a list change and window close all SAVE and
//   close. ⌘Z undoes the save (`TaskUndo`). Nothing discards typed text.
//   ⌘↑ / ⌘↓ — move the selected task(s) one slot (manual-order lists only)
//   ⌘J — Do the selected task (docs/DO_SPEC.md)
//   ⌘⌫ — delete (soft; lands in Recently Deleted)
//   ⌥⌘M — file into the suggested list (the "→ Suggested" capsule's pick)
//   Space — deliberately unbound (the "Space completes the task" trap);
//           the checkbox refuses first responder for the same reason.
@MainActor
final class SeptenaKitTaskListController: NSViewController {

  /// The glyph a group header wears — mirrors the sidebar's vocabulary.
  enum GroupIcon: Equatable {
    case emoji(String)
    case areaDot
    /// A project's glyph by the one rule (`ProjectGlyph`).
    case project(ProjectGlyph)
    case symbol(String)
    /// No glyph: the title alone (Review's group headers, docs/REVIEW_SPEC.md §2).
    case titleOnly
  }

  /// A foldable group header's state. `key` names the fold in
  /// `collapsedHeaderFolds`, so any group can fold: a group that wants it
  /// passes a key (scoped per project or list) and leaves out its rows while
  /// `collapsed`. Expanded by default, kept for the session, as on iOS.
  struct HeaderFold: Equatable {
    let key: String
    let collapsed: Bool
  }

  /// A calendar event flattened to a value — the row diff compares rows, and
  /// EKEvent is a live reference whose identity says nothing about content.
  struct Event: Equatable {
    let id: String
    let title: String
    let time: String
    /// The event as the agenda row reads it: start/end for the ended strike,
    /// the calendar-item id for opening it in Calendar.
    let item: CalendarAgendaItem
  }

  /// Sub-view inside Logbook (issue #202): Completed tasks vs. Recently Deleted.
  enum LogbookTab: Int, Equatable {
    case completed = 0
    case deleted = 1
  }

  /// One list line: a synthetic group header, a task row, a calendar event,
  /// the project/area page's own big title, or the "N logged items" footer.
  /// `key` is the stable identity the animated diff runs on.
  private enum Row: Equatable {
    /// `detail` is a subtitle under the title, in secondary ink (Review's
    /// group subtitles, docs/REVIEW_SPEC.md §2). Nil draws the title alone.
    /// `fold`: a header that folds its group (the Checklist's Checked group,
    /// #1061); nil for a fixed header.
    case header(id: String, title: String, icon: GroupIcon, count: Int, detail: String? = nil,
                fold: HeaderFold? = nil)
    case screenTitle(title: String, icon: GroupIcon, share: ProjectShare? = nil)
    case logbookBar(tab: LogbookTab, deletedCount: Int, showsSegmented: Bool, canEmptyTrash: Bool)
    case tagFilterBar(tags: [TaskTag], active: [String], share: ProjectShare? = nil, activeAssignee: TaskAssigneeFilter? = nil)
    case projectTarget(id: String, title: String, glyph: ProjectGlyph, count: Int)
    case task(SeptenaTask, suggestion: SuggestionEngine.Suggestion?)
    /// An offer to move an agent one level (ADR 0098, docs/REVIEW_SPEC.md
    /// §2.3). Not selectable: it carries no task, and only its buttons act.
    case levelOffer(LevelOffer)
    case event(Event)
    /// `detail`: Review's Faded subtitle. Faded has no header there, so its
    /// toggle carries it (docs/REVIEW_SPEC.md §2). Nil elsewhere.
    case fadedFooter(count: Int, expanded: Bool, detail: String? = nil)
    /// Review ▸ Tracked's fold link (ADR 0066). It starts closed, like Faded.
    case trackedFooter(count: Int, expanded: Bool)
    case loggedFooter(count: Int, expanded: Bool)
    /// Foot of an area page's project card: the clickable "New Project" line
    /// (#706), a clickable add-row line. It carries no task.
    case newProject(areaId: String)
    /// "Import all N from Reminders" — a quiet action LINE inside the Inbox,
    /// shown only when more than one is waiting. A line rather than a header
    /// button because the Inbox header's trailing slot belongs to the `+`, and
    /// a header answering to two actions is how cells grow bugs.
    case importAllReminders(count: Int, importing: Bool)
    /// One pending Apple Reminder, click to import. `importing` drives the
    /// in-flight dimming so a slow EventKit delete doesn't look like a no-op.
    case reminder(ImportedReminder, importing: Bool)
    /// A notice on top of Today (sign in, rolled in, an explainer). Which
    /// ones show, and in what order, is decided by `TaskNotices`.
    case notice(TaskNotice)
    /// One Get started step under its notice: a real, selectable row (↑/↓,
    /// Return, ⌘K, type-select, right-click) that is never a task. Every task
    /// command reads `task`, which is nil here, so it does nothing.
    case noticeStep(TaskNoticeStep)
    /// A Do line on top of every list: the notice, the stale question or the
    /// line after an exit (`KitDoNotice`). A press offers its actions.
    case doNotice(KitDoNotice)
    /// An agent's proposed brief update, rendered directly above the notes row
    /// (`KitNotesProposalCell`, ADR 0012, #123). Not selectable.
    case notesProposal(isArea: Bool, id: String, currentNotes: String, proposal: NotesProposal)
    /// The project's or area's notes, under the page title
    /// (`KitContainerNotesCell`, ADR 0012). Not selectable: it carries no
    /// task, and a click opens its editor popover.
    case containerNotes(isArea: Bool, id: String, text: String)
    /// "Sorted by …" under the page title while the list has a Sort By
    /// (docs/LIST_SORT_SPEC.md §6). Not selectable: it carries no task.
    case sortIndicator(String)
    /// This week's Done and Let go on top of the Logbook (#56,
    /// `KitWeeklyReflectionCell`). Not selectable: it carries no task. A
    /// click opens the Logbook Rhythm (`rhythm` non-nil while open, ST3 #818).
    case weeklyReflection(WeeklyReflection, rhythm: LogbookRhythm?, detailsOpen: Bool)

    var key: String {
      switch self {
      case .header(let id, _, _, _, _, _): return "h:" + id
      case .screenTitle: return "screen-title"
      case .logbookBar: return "logbook-bar"
      case .tagFilterBar: return "tag-filter-bar"
      case .projectTarget(let id, _, _, _): return "project-target:" + id
      case .task(let task, _): return task.id
      case .levelOffer(let offer): return "level-offer:" + offer.id
      case .event(let event): return "e:" + event.id
      case .fadedFooter: return "faded-footer"
      case .trackedFooter: return "tracked-footer"
      case .loggedFooter: return "logged-footer"
      case .newProject: return "new-project"
      case .reminder(let item, _): return "reminder:" + item.id
      case .notice(let notice): return "notice:" + notice.id.rawValue
      case .noticeStep(let step): return step.selectionID
      case .doNotice(let notice): return notice.key
      case .importAllReminders: return "import-all-reminders"
      case .notesProposal: return "notes-proposal"
      case .containerNotes: return "container-notes"
      case .sortIndicator: return "sort-indicator"
      case .weeklyReflection: return "weekly-reflection"
      }
    }

    var task: SeptenaTask? {
      if case .task(let task, _) = self { return task }
      return nil
    }

    var noticeStep: TaskNoticeStep? {
      if case .noticeStep(let step) = self { return step }
      return nil
    }

    /// A standalone notice (no steps under it). It is a selectable row: ↑/↓
    /// reach it, ⌘K dismisses it, Return does its action. A notice that heads
    /// Get started steps is not: its steps are the rows.
    var standaloneNotice: TaskNotice? {
      if case .notice(let notice) = self, notice.steps.isEmpty { return notice }
      return nil
    }

    var doNotice: KitDoNotice? {
      if case .doNotice(let notice) = self { return notice }
      return nil
    }

    /// Rows that draw on a card (tasks and events), vs. headers on the page.
    /// Project section headings sit BETWEEN cards (SwiftUI's `headingRow`),
    /// so they break the card run the same way a Today area/project header does.
    var isCardRow: Bool {
      switch self {
      case .header, .screenTitle, .logbookBar, .tagFilterBar, .fadedFooter, .trackedFooter, .loggedFooter, .notesProposal, .containerNotes,
           .doNotice, .sortIndicator, .weeklyReflection: return false
      // A standalone notice sits on the page with its own card fill. A notice
      // with checklist steps (`Get started`) heads its steps' card so the
      // header and rows share one seamless frosted surface (matching iOS).
      case .notice(let notice): return !notice.steps.isEmpty
      // Rides the Inbox card with the reminder rows it acts on.
      case .importAllReminders: return true
      case .projectTarget, .event, .levelOffer, .newProject, .reminder: return true
      // Get started steps read as tasks, so they ride a card like tasks.
      case .noticeStep: return true
      case .task(let task, _): return !task.isHeading
      }
    }
  }

  private let tableView = SeptenaKitTableView()
  private let scrollView = NSScrollView()
  private let headerWashView = KitHeaderWashView()
  private let emptyLabel = NSTextField(labelWithString: RegistryDestinations.GenericEmpty.title)
  private let emptyDetailLabel = NSTextField(wrappingLabelWithString: "")
  private let emptyStack = NSStackView()
  private var rows: [Row] = []
  private var filter: TaskFilter = .today
  private var logbookTab: LogbookTab = .completed
  private var observers: [NSObjectProtocol] = []

  /// True when the list is displaying soft-deleted tasks — either inside
  /// Logbook's Deleted sub-view or via a direct `.recentlyDeleted` filter.
  private var showingRecentlyDeleted: Bool {
    filter == .recentlyDeleted || (filter == .logbook && logbookTab == .deleted)
  }

  /// Effective filter backing the current rows and empty state.
  private var activeFilter: TaskFilter {
    showingRecentlyDeleted ? .recentlyDeleted : filter
  }
  /// A ⌘N row whose first title is still being typed — abandoned (empty on
  /// commit) it's purged, so escaping a fresh row leaves nothing behind.
  private var pendingNewTaskId: String?
  /// True while the rolled-back-save sheet is on screen, so a run of failures
  /// raises one report instead of one sheet per failed write.
  private var storeHealthSheetUp = false
  /// Pending Apple Reminders mirrored onto Today, newest read wins. Held as
  /// (reminder, view) pairs exactly like `RemindersInboxSection`: the
  /// `EKReminder` is what we delete after a successful import, the
  /// `ImportedReminder` is the value the row draws from.
  private var reminderPairs: [(reminder: EKReminder, view: ImportedReminder)] = []
  /// The reminder currently being imported, if any — dims its row.
  private var importingReminderID: String?
  /// True while Import All is in flight — disables every reminder row.
  private var bulkImportingReminders = false
  /// Tasks just pinned to Today, waiting for their promote cue. A one-shot
  /// set rather than a per-row flag: the cue plays against the row's CURRENT
  /// cell, which only exists after the reload the promote triggered, so the
  /// intent has to outlive the mutation by exactly one reload. Rows that
  /// arrive on Today from ANOTHER device queue here too
  /// (`queueTodayArrivalFlashes`), so a remote promote lands with the same
  /// cue a local one does.
  /// The AppKit counterpart of SwiftUI's `PromoteFlashStore`.
  private var pendingPromoteFlash: Set<String> = []
  /// Remote moments (docs/HAPTICS_SPEC.md §3.1) found by the last reload and
  /// played one turn later, like the promote cue: rows an agent replied on
  /// (the corner dot pops) and rows an agent handed back for review (the row
  /// slides into Finished work). The Mac plays no haptic for either.
  private var pendingDotPops: Set<String> = []
  private var pendingHandBacks: Set<String> = []
  /// How many remote arrivals per reload get the promote cue — a batch sync
  /// after a day away must not pulse the whole list. Same cap as
  /// `RemoteTaskSync.flashTodayPromotes`.
  private static let arrivalFlashCap = 3
  /// task id → top filing pick, the "→ Suggested" capsule's contents. Snapshot
  /// per reload (like `TaskListModel.filingSuggestions`) rather than read live
  /// off the engine, so a row and its capsule always agree.
  private var filingSuggestions: [String: SuggestionEngine.Suggestion] = [:]
  private var filingSuggestionsFilter: TaskFilter?
  private var filingSuggestionsPool: [SeptenaTask] = []
  private var filingSuggestionsInbox: [SeptenaTask]?
  private var filingSuggestionsDirty = false
  private var filingSuggestionsGeneration = 0
  /// Live notes-band height while the composer is open (`nil` = notes folded).
  /// The open composer row's live height (wrapping title + notes + rail),
  /// cached from `KitComposerCell.expandedHeight` so `heightOfRow` never has
  /// to reach into a cell. Nil while no row is composing.
  private var composerRowHeight: CGFloat?
  /// The row currently expanded into the inline composer, if any.
  private var composingTaskId: String?
  /// The row with a live bare title field editor (⌘N / ⌘R), if any — drives
  /// `KitCardRowView.isEditingTitle` so the selection wash drops while typing,
  /// the same way the composer already does.
  private var editingTaskId: String?
  /// Row the drag would insert ABOVE (`NSTableView` gap index; `rows.count`
  /// means after the last row). Drives the one insertion bar (`dropMark`).
  private var dropAboveRow: Int? {
    didSet { syncDropMark() }
  }
  /// Ticks the trackpad when a drag snaps to a new gap or file target.
  private let dropFeel = KitDropTargetFeel()
  /// The insertion bar of a task drag: one view in the table, above every
  /// row view, moved to the gap `dropAboveRow` names.
  private let dropMark = KitDropLineView()
  /// Completed rows are lingering on screen (see `beginSettle`). Reloads still
  /// run meanwhile; they keep `settlingIDs` pinned on screen (`pinned`).
  private var isSettling = false
  /// The rows lingering in the settle window — restyled done/cancelled, held
  /// on screen by `reload` until the settle ends.
  private var settlingIDs: Set<String> = []
  /// Rows leaving the list for any other reason than a completion
  /// (docs/TASK_LEAVE_MOTION_SPEC.md): pinned at their slot like the settle,
  /// drawing their destination chip, then exiting on the row view. `exiting`
  /// marks a row whose Core Animation exit runs.
  private struct LeavingRow {
    let leave: TaskLeave
    let chip: TaskLeaveChipContent?
    var work: DispatchWorkItem?
    var exiting = false
  }
  private var leavingRows: [String: LeavingRow] = [:]
  /// Leaves the last reload found, played once `apply` has laid the rows out.
  private var pendingLeaveStarts: [(id: String, announce: Bool)] = []
  /// Rows whose exit finished: the next batch removes them without a fade
  /// (they are already invisible) and only closes the gap.
  private var exitedLeaveIDs: Set<String> = []
  /// Group headers that leave with their last task, by the leaving task's
  /// id: they fade with the row's exit, so the group goes as one.
  private var leaveHeaderKeys: [String: Set<String>] = [:]
  /// Headers whose exit finished with their task's (see `exitedLeaveIDs`).
  private var exitedHeaderKeys: Set<String> = []
  /// Gestures that name a cause the store cannot show (Restore), and the ids
  /// this window changed (`TaskLeaveLedger`).
  private var leaveLedger = TaskLeaveLedger()
  /// A drag is over (or was started from) this table. Reloads wait for the
  /// drop, so the row indexes `validateDrop` showed are still the ones
  /// `acceptDrop` resolves — a sync batch landing mid-drag would otherwise
  /// shift them under the pointer.
  private var isDragActive = false
  /// A reload was held back by `isApplyingMove` / `isDragActive`; run it when
  /// the gate clears (`flushHeldReload`).
  private var heldReload = false
  private var settleWorkItem: DispatchWorkItem?
  /// Shared trigger, once-a-day budget, and interruption state for Inbox zero
  /// header motion (`docs/INBOX_ZERO_MOTION_SPEC.md`, #298).
  private var inboxZeroTracker = InboxZeroMotionTracker()
  private var inboxZeroHoldWorkItem: DispatchWorkItem?
  /// The once-a-day Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md): armed
  /// when the app opens (first show, app activation), played by `reload`.
  private var settleInGate = TodaySettleInGate()
  /// Notifications are synchronous, but a single user gesture can emit several
  /// of them (move-to-area, date changes, batch completion). Keep the payload
  /// and repaint once on the next run-loop turn instead of rebuilding the table
  /// once per field write.
  private var reloadWorkItem: DispatchWorkItem?
  private var pendingReloadIDs: Set<String> = []
  /// A move batch is mid-flight. `moveToList` is one write per task, but a
  /// batch is several, and each posts synchronously. Keep the table stable
  /// until the whole batch lands; otherwise an intermediate diff can remove a
  /// row before the rest of the batch has been written.
  private var isApplyingMove = false
  /// Composer rows still running their close animation. The commit that
  /// closed them posts a change notification, and its scheduled reload lands
  /// mid-fold: a new task's reload also brings back the row's filing
  /// capsule, so the diff re-rendered the row as a closed
  /// cell in the still-tall frame and the title jumped. Scheduled reloads
  /// wait for the fold, whose completion reloads anyway. Direct `reload()`
  /// calls (⌘N, a list switch) still run at once.
  private var foldingComposerIDs: Set<String> = []
  /// `StoreWriteGeneration.current` when the active composer opened, used to
  /// skip redundant end-of-fold table reloads when nothing (or only an in-place
  /// title/notes edit on a manual list) changed.
  private var composerOpenWriteGen = 0
  private var composerReloadSkippedWhileFolding = false
  private var checklistCounts: [String: (done: Int, total: Int)] = [:]
  private var attachmentCounts: [String: Int] = [:]
  /// Review ▸ Tracked: each tracked task's link (`LocalCache.trackedLinkRefs`).
  private var trackedLinks: [String: TaskRefRow] = [:]
  private var tagsByID: [String: TaskTag] = [:]
  private var projectTitlesByID: [String: String] = [:]
  private var areaTitlesByID: [String: String] = [:]
  private var lastReloadAt: Date = .distantPast
  private var activeTagFilterIDs: Set<String> = []
  private var activeAssigneeFilter: TaskAssigneeFilter? = nil

  /// The inspector follows the selection; the window owns the wiring.
  var onSelectionChange: ((SeptenaTask?) -> Void)?
  /// A refresh landed — anything showing this data should re-read.
  var onStoreChanged: (() -> Void)?
  var onToggleInspector: (() -> Void)?
  /// Open (`task.open`): show the inspector pane for the selection and never
  /// close it. On the Mac the task page is the inspector (ADR 0029).
  var onOpenInspector: (() -> Void)?
  /// Send back on a Review row: open the inspector for the selected row with
  /// its Send back field open and focused.
  var onOpenSendBack: (() -> Void)?
  var onQuickFind: (() -> Void)?
  /// Jump to another destination — a grouped Today/Anytime area or project
  /// header was clicked, or the title dropdown picked a list. Carries a
  /// `KitSidebarDestination` (not a bare `TaskFilter`) because Next is a
  /// sidebar destination without a filter of its own.
  var onNavigate: ((KitSidebarDestination) -> Void)?
  /// The area page's "New Project" row was clicked (#706). The window routes
  /// it to the sidebar, which creates, selects and renames in place.
  var onNewProjectInArea: ((String) -> Void)?
  /// Tab pressed while the list holds focus — the window owns moving focus
  /// to the sidebar (see `focusList()`'s sibling, `focusSidebar()`).
  var onFocusSidebar: (() -> Void)?
  /// True while the split view's sidebar is visible on screen. When true, the
  /// page title renders as plain static text without a navigation dropdown.
  private var isSidebarVisible = true

  private var context: ModelContext { LocalStore.shared.container.mainContext }

  /// Task ids captured when the Move picker opens. The picker is a separate
  /// surface and can outlive a list refresh; applying to the live row index
  /// after it closes can otherwise target a different similarly named task.
  private var pendingMoveIDs: [String] = []

  // MARK: - Undo

  /// Owned rather than borrowed from `NSWindow` — without an `NSDocument`,
  /// `NSWindow.undoManager` is nil by default (that machinery is document
  /// -architecture-only). `NSViewController` IS an `NSResponder`, and this
  /// controller sits properly in the chain (a real child of the split view
  /// controller), so overriding `undoManager` here is what makes the
  /// standard Edit ▸ Undo/Redo menu items — and ⌘Z/⌘⇧Z — find it.
  /// The SHARED stack (`TaskUndo`), not a controller-owned one. Undo used to
  /// live only here, which made ⌘Z a property of one of four task surfaces;
  /// it now belongs to the write boundary, so the same stack backs this table,
  /// the SwiftUI lists, and iOS shake / three-finger undo. Everything below is
  /// unchanged — the shell still registers its own inverses, it just registers
  /// them somewhere the other surfaces can see.
  private var kitUndoManager: UndoManager { TaskUndo.manager }
  override var undoManager: UndoManager? { kitUndoManager }

  /// Thin wrappers over the SHARED `TaskUndo` helpers. Every inverse below
  /// captures the mutator, never this controller: an undo closure that held
  /// the controller weakly went inert once the window closed, so ⌘Z from the
  /// SwiftUI window (or after reopening this one) silently did nothing. The
  /// list refreshes itself from the mutators' change notifications, so no
  /// closure needs to reach back here to reload.
  private func recordUndo(name: String,
                          undo undoAction: @escaping @MainActor () -> Void,
                          redo redoAction: @escaping @MainActor () -> Void) {
    TaskUndo.record(name: name, undo: undoAction, redo: redoAction)
  }

  private func scheduleSnapshot(_ task: SeptenaTask) -> TaskUndo.ScheduleSnapshot {
    TaskUndo.ScheduleSnapshot(task)
  }

  /// Register undo for a change to the scheduling fields. Call it AFTER the
  /// change, with `before` captured beforehand (`TaskUndo.recordScheduleChange`).
  private func recordScheduleUndo(name: String, before: [TaskUndo.ScheduleSnapshot]) {
    TaskUndo.recordScheduleChange(name: name, before: before,
                                  context: context, mutator: mutator)
  }

  /// Undo for freshly created tasks (`TaskUndo.recordCreate`). `rebuild` must
  /// not capture the controller — pass it values and the mutator.
  private func recordCreateUndo(name: String, ids: [String],
                                rebuild: @escaping @MainActor () -> [String]) {
    TaskUndo.recordCreate(name: name, ids: ids, mutator: mutator, rebuild: rebuild)
  }

  /// Undo for a ⌘N row that has just been given a real title. The undoable
  /// act is the CREATION, not a rename from the empty placeholder the row was
  /// born with — reading the row's own filing back out means redo re-creates
  /// it exactly where it was.
  private func recordNewTaskUndo(id: String) {
    guard let task = LocalCache.task(id: id, in: context)
    else { return }
    let title = task.title
    let notes = task.notes
    let area = task.area
    let project = task.project
    let scheduled = KitDayFormat.date(fromWire: task.scheduled)
    let today = task.today
    let mutator = self.mutator
    recordCreateUndo(name: RegistryActions.title(.appNewTask),
                     ids: [id],
                     rebuild: {
                       [mutator.create(title: title, area: area, project: project,
                                       scheduled: scheduled, today: today, notes: notes,
                                       atBottom: false).id]
                     })
  }

  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  /// An empty list is a lie while the first pull from the task backend is still
  /// running for a signed-in account — the list is empty because the data
  /// hasn't arrived yet. Signed out (free no-account mode) is a real empty
  /// local list, never a sign-in gate (docs/SYNC_SUBSCRIPTION_SPEC.md §3, §7).
  private func refreshEmptyLabel() {
    let sync = TaskSyncEngine.shared
    if sync.signedIn && sync.isSyncing && sync.lastPull == nil {
      emptyLabel.stringValue = RegistryDestinations.GenericEmpty.syncingTitle
      emptyDetailLabel.stringValue = ""
      emptyDetailLabel.isHidden = true
    } else {
      // Registry copy (`registry/destinations.json`), the same words the
      // SwiftUI list's empty state shows.
      emptyLabel.stringValue = activeFilter.emptyTitle
      emptyDetailLabel.stringValue = activeFilter.emptyDetail
      emptyDetailLabel.isHidden = false
    }
  }

  /// `TaskSyncEngine` is `@Observable`, which drives SwiftUI automatically but
  /// does nothing for an NSViewController. Re-arm a one-shot observation after
  /// each change: the empty label follows the sync state, and a sign-in or
  /// sign-out reloads the list (Today's sign-in notice comes and goes).
  private func observeBootstrapState() {
    let wasSignedIn = TaskSyncEngine.shared.signedIn
    let hadAccount = TaskSyncEngine.shared.hadAccount
    withObservationTracking {
      let sync = TaskSyncEngine.shared
      _ = sync.signedIn
      _ = sync.hadAccount
      _ = sync.isSyncing
      _ = sync.lastPull
    } onChange: { [weak self] in
      Task { @MainActor [weak self] in
        guard let self else { return }
        self.refreshEmptyLabel()
        if TaskSyncEngine.shared.signedIn != wasSignedIn
          || TaskSyncEngine.shared.hadAccount != hadAccount {
          self.reload()
        }
        self.observeBootstrapState()
      }
    }
  }

  /// One toast per window (`SeptenaKitToast.swift`). A new one replaces the
  /// current one; it never stacks.
  private let toastStore = SeptenaToastStore()
  /// The completed ids the project/area logged footer counts, captured on
  /// each reload. "Clear Logged…" (issue #208) clears exactly this set, so
  /// the prompt's count matches the footer and no other page is touched.
  private var loggedClearIDs: [String] = []
  private lazy var toastHost = KitToastHost(store: toastStore)

  override func loadView() {
    let column = NSTableColumn(identifier: .init("task"))
    tableView.addTableColumn(column)
    tableView.headerView = nil
    // Cards are drawn per row (KitCardRowView) on the page background, the
    // SwiftUI list's grouped-card look — so the table itself stays plain and
    // transparent rather than adding a second inset/background of its own.
    tableView.style = .plain
    // MUST be .custom: any other value makes AppKit impose its own row height
    // AND its own font on `NSTableCellView`s. That silently overrode the group
    // headers' larger font (the task rows escaped it only because they set an
    // `attributedStringValue`, which carries its own font attribute).
    tableView.rowSizeStyle = .custom
    tableView.backgroundColor = .clear
    tableView.intercellSpacing = NSSize(width: 0, height: 0)
    tableView.allowsMultipleSelection = true
    // The selection fill IS the focus indicator. A focus ring on top of it is
    // a second highlight language on one surface — and it draws in
    // `keyboardFocusIndicatorColor`, which follows the accent, so with this
    // app's ink accent it renders as a black box around the selected row.
    tableView.focusRingType = .none
    // Layer-backed NSTableView paints a full-row selection fill that never
    // reaches `KitCardRowView.drawSelection` — a second rectangle around the
    // inset card. `.none` turns that off; the row view paints the wash
    // inside the card in `drawBackground`.
    tableView.selectionHighlightStyle = .none
    // Default `.gap` punches a row-height hole at the drop, which splits a
    // per-row card into two and leaves a chrome-less duplicate in the gap.
    // `.none` keeps the card intact; we draw SwiftUI's `TaskInsertionMark` instead.
    tableView.draggingDestinationFeedbackStyle = .none
    tableView.dataSource = self
    tableView.delegate = self
    tableView.target = self
    tableView.doubleAction = #selector(beginEditFromDoubleClick)
    tableView.onToggleComplete = { [weak self] in self?.toggleCompleteSelection(fromKeyboard: true) }
    tableView.onCancel = { [weak self] in self?.cancelSelection() }
    tableView.onToggleToday = { [weak self] in self?.toggleTodaySelection() }
    tableView.onDo = { [weak self] in self?.startDo() }
    tableView.onBeginEdit = { [weak self] in self?.beginEditSelectedRow() }
    tableView.onCommitEditing = { [weak self] in self?.commitComposerEditing() }
    tableView.onOpenNotes = { [weak self] in self?.beginComposingSelectedRowInNotes() }
    tableView.onOpenComposer = { [weak self] in self?.beginComposingSelectedRow() }
    tableView.onDelete = { [weak self] in self?.deleteSelection() }
    tableView.onNewTask = { [weak self] in self?.createTaskFromCommand() }
    tableView.onToggleInspector = { [weak self] in self?.onToggleInspector?() }
    tableView.onQuickFind = { [weak self] in self?.onQuickFind?() }
    tableView.onWhen = { [weak self] in self?.presentDatePopover(kind: .when) }
    tableView.onDeadline = { [weak self] in self?.presentDatePopover(kind: .deadline) }
    tableView.onClearSchedule = { [weak self] in self?.clearScheduleSelection() }
    tableView.onDuplicate = { [weak self] in self?.duplicateSelection() }
    tableView.onMove = { [weak self] in self?.presentMoveMenu() }
    tableView.onFileSuggested = { [weak self] in self?.fileSuggestedSelection() }
    tableView.onReminder = { [weak self] in self?.presentReminderPopover() }
    tableView.onToggleStar = { [weak self] in self?.toggleStarSelection() }
    tableView.onEditTags = { [weak self] in self?.presentTagPopover() }
    tableView.onReviewChord = { [weak self] key in self?.handleReviewShortcut(key) ?? false }
    tableView.onAddChecklistItem = { [weak self] in self?.addChecklistItemToSelection() }
    tableView.onClearTagFilter = { [weak self] in self?.clearTagFilterIfActive() ?? false }
    tableView.onPasteAttachment = { [weak self] in self?.pasteAttachmentToSelection() ?? false }
    tableView.onFocusSidebar = { [weak self] in self?.onFocusSidebar?() }
    tableView.onMoveSelection = { [weak self] up in self?.moveSelectionOneSlot(up: up) }
    tableView.isComposing = { [weak self] in self?.composingTaskId != nil }
    // Edit ▸ Copy targets the first responder, so implementing `copy(_:)` on
    // the table is what makes the STANDARD menu item work — better than a
    // second ⌘C item in the Task menu fighting it for the binding.
    tableView.onCopy = { [weak self] in self?.copySelection() }
    tableView.onPaste = { [weak self] in self?.pasteTasks() }
    tableView.canPaste = { [weak self] in self?.canPasteTasks ?? false }
    tableView.canCopy = { [weak self] in self?.hasActionableSelection ?? false }
    // NOT `tableView.menu = ...`: AppKit's automatic path for a table's
    // `.menu` property paints its own native "row targeted by a context
    // menu" highlight UNDERNEATH our custom fill — a second, uncontrollable
    // selection language on top of `KitCardRowView`'s. Popping the menu up
    // manually from `rightMouseDown` bypasses that machinery entirely.
    // Every row menu is rendered from the registry (`registry/actions.json`)
    // fresh on each click, from the current selection.
    tableView.onRightClick = { [weak self, weak tableView] event in
      guard let self, let tableView else { return }
      let point = tableView.convert(event.locationInWindow, from: nil)
      let row = tableView.row(at: point)
      guard row >= 0 else {
        // Blank space below the list, on a project page: the entry point
        // for adding a section, matching the SwiftUI page's own affordance.
        if case .project = self.filter {
          self.buildBlankSpaceMenu().popUp(positioning: nil, at: point, in: tableView)
        }
        return
      }
      // A Get started step has its own short menu: no task command applies.
      if self.rows.indices.contains(row), self.rows[row].noticeStep != nil {
        if !tableView.selectedRowIndexes.contains(row) {
          tableView.selectRowIndexes([row], byExtendingSelection: false)
        }
        self.buildNoticeStepMenu().popUp(positioning: nil, at: point, in: tableView)
        return
      }
      // The project/area logged footer has its own one-item menu (registry
      // `scope.loggedFooter`). Today's footer has none: it is not a scope.
      if self.rows.indices.contains(row), case .loggedFooter = self.rows[row],
         self.scopeId != nil, !self.loggedClearIDs.isEmpty {
        self.buildLoggedFooterMenu().popUp(positioning: nil, at: point, in: tableView)
        return
      }
      // A pending reminder has its own menu: it is not a task yet.
      if self.rows.indices.contains(row), case .reminder(let item, _) = self.rows[row] {
        self.buildReminderMenu(item.id).popUp(positioning: nil, at: point, in: tableView)
        return
      }
      // Only a TASK row has a task menu. A header, an event or a
      // reminder used to get the full menu, with every command
      // aimed at whatever happened to be selected elsewhere. On a project
      // page, right-clicking the page title or project notes offers the same
      // "New Section" menu as blank space below the list.
      guard self.rows.indices.contains(row) else { return }
      guard self.rows[row].task != nil else {
        if case .project = self.filter {
          switch self.rows[row] {
          case .screenTitle, .containerNotes:
            self.buildBlankSpaceMenu().popUp(positioning: nil, at: point, in: tableView)
          default:
            break
          }
        }
        return
      }
      if !tableView.selectedRowIndexes.contains(row) {
        tableView.selectRowIndexes([row], byExtendingSelection: false)
      }
      let menu: NSMenu
      if let task = self.rows[row].task, task.isHeading {
        menu = self.buildHeadingContextMenu()
      } else if self.showingRecentlyDeleted {
        menu = self.buildRecentlyDeletedMenu()
      } else if let task = self.rows[row].task, self.isTrackedRow(task) {
        menu = self.buildTrackedMenu()
      } else if self.rows[row].task?.isFaded == true {
        menu = self.buildFadedMenu()
      } else {
        menu = self.buildContextMenu()
      }
      menu.popUp(positioning: nil, at: point, in: tableView)
    }
    tableView.registerForDraggedTypes([.septenaTask, .fileURL])
    tableView.setDraggingSourceOperationMask(.move, forLocal: true)
    tableView.onDragEnded = { [weak self] in self?.endDragHold() }

    scrollView.documentView = tableView
    scrollView.hasVerticalScroller = true
    scrollView.drawsBackground = false
    scrollView.contentView.drawsBackground = false
    // Breathing room above the first card and below the last — Things-style;
    // without it the list runs flush to the window's top and bottom edges.
    // `contentInsets` (not a spacer row) is the standard way to do this: it
    // pads the clip view rather than the document, so scroll/bounce and
    // "scroll to visible" all still measure from the real content edges.
    // Fixed vertical inset (not the width-dependent side margin) — matching
    // the sides made top/bottom swell on wide windows and read as broken.
    // The TOP is a placeholder: `viewDidLayout` grows it to clear the title
    // bar, whose height belongs to the toolbar and isn't knowable here.
    scrollView.automaticallyAdjustsContentInsets = false
    scrollView.contentInsets = NSEdgeInsets(top: SeptenaKitLayout.titleBarGap,
                                            left: 0,
                                            bottom: SeptenaKitLayout.verticalInset,
                                            right: 0)
    // The window title mirrors this page's big in-content title (`screenTitle`):
    // hidden while that title is on screen, revealed once it scrolls away — so
    // the top of the window always NAMES the destination instead of reading as
    // a bare strip of tasks. This is the standard NSWindow title reveal, driven
    // by the clip view's own bounds notification; no NSEvent monitor.
    scrollView.contentView.postsBoundsChangedNotifications = true

    // Backdrop hosts the solid page fill + top-bleed procedural Header Wash
    // behind the transparent scroll view so geometry extends all the way up
    // behind the unified title bar and breathes behind translucent top cards.
    let container = KitPageBackdropView()
    headerWashView.translatesAutoresizingMaskIntoConstraints = false
    scrollView.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(headerWashView)
    container.addSubview(scrollView)
    NSLayoutConstraint.activate([
      headerWashView.topAnchor.constraint(equalTo: container.topAnchor),
      headerWashView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      headerWashView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      headerWashView.heightAnchor.constraint(equalToConstant: 394),
      scrollView.topAnchor.constraint(equalTo: container.topAnchor),
      scrollView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      scrollView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      scrollView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
    view = container

    emptyLabel.font = SeptenaKitTheme.taskTitle
    emptyLabel.textColor = SeptenaKitTheme.iconMuted
    emptyLabel.alignment = .center
    emptyDetailLabel.font = SeptenaKitTheme.meta
    emptyDetailLabel.textColor = SeptenaKitTheme.inkSecondary
    emptyDetailLabel.alignment = .center
    emptyDetailLabel.maximumNumberOfLines = 3
    emptyDetailLabel.isHidden = true
    emptyStack.orientation = .vertical
    emptyStack.alignment = .centerX
    emptyStack.spacing = 6
    emptyStack.translatesAutoresizingMaskIntoConstraints = false
    emptyStack.addArrangedSubview(emptyLabel)
    emptyStack.addArrangedSubview(emptyDetailLabel)
    view.addSubview(emptyStack)
    NSLayoutConstraint.activate([
      emptyStack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      emptyStack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      emptyStack.widthAnchor.constraint(lessThanOrEqualToConstant: 320),
      emptyStack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
      emptyStack.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
    ])
    refreshEmptyLabel()
    // The bottom toast (move / defer / delete confirmations), on top of the
    // list like the SwiftUI shell's overlay. It sizes itself to the capsule.
    view.addSubview(toastHost)
    NSLayoutConstraint.activate([
      toastHost.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      toastHost.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      toastHost.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor),
    ])
    observeBootstrapState()

    // CloudKit batches post .septenaTasksChanged; mutations made in the
    // SwiftUI window don't post anything (its views refresh themselves), so
    // window-becomes-key covers the cross-window A/B case.
    for name in [Notification.Name.septenaTasksChanged, .septenaStructureChanged,
                 .septenaDataChanged, .septenaSettingsPulled] {
      observers.append(NotificationCenter.default.addObserver(
        forName: name, object: nil, queue: .main
      ) { [weak self] note in
        // A local mutation names its ids (`TaskChange.post`); a CloudKit
        // batch, a structure change and a migration don't. The ids keep this
        // process's own edits off the passive-sync cues (`classifyVanished` /
        // `queueTodayArrivalFlashes` in `reload`). Notifications are posted
        // synchronously, but the actual repaint is coalesced so a multi-field
        // gesture does not rebuild the whole page once per write.
        MainActor.assumeIsolated {
          guard let self else { return }
          let changedIDs = note.changedTaskIDs
          self.scheduleReload(locallyChanged: changedIDs ?? [])
          if let id = self.composingTaskId,
             changedIDs == nil || changedIDs!.contains(id),
             let cell = self.composerCell(for: id) {
            cell.refreshReferences()
            cell.refreshConversation()
          }
        }
      })
    }
    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaSuggestionsReady, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.filter == .today || self.filter == .triage else { return }
        self.scheduleReload(locallyChanged: [])
      }
    })
    // The app coming to the front is an app open: arm the Today settle-in.
    observers.append(NotificationCenter.default.addObserver(
      forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.hasShownOnce else { return }
        self.settleInGate.arm(at: Date())
        self.playTodaySettleInIfDue()
      }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: NSWindow.didBecomeKeyNotification, object: nil, queue: .main
    ) { [weak self] note in
      MainActor.assumeIsolated {
        guard let self, note.object as? NSWindow === self.view.window else { return }
        // Skip the redundant second full reload fired milliseconds after
        // `SeptenaKitWindowController.show()` already loaded the list.
        if Date().timeIntervalSince(self.lastReloadAt) < 0.25 { return }
        self.reload()
      }
    })
    // Midnight. Today / Upcoming / day headers are all computed against the
    // current day, so a window left open overnight must re-read when the day
    // flips — `NSCalendarDayChanged` is the same signal `DayClock` and
    // `SeptenaServices` (fixed-repeat catch-up) use; wake covers a Mac that
    // slept through it. Coalesced like every other refresh, so the catch-up's
    // own task notifications land in the same repaint.
    observers.append(NotificationCenter.default.addObserver(
      forName: .NSCalendarDayChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.reloadIfDayChanged(force: true) }
    })
    observers.append(NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.reloadIfDayChanged(force: false) }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaTextSizeDidChange, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshTextSize() }
    })
    // A rolled-back save. This shell is pure AppKit, so it cannot use the
    // SwiftUI `.storeHealthAlert()` the Septena surfaces carry — it listens for
    // the notification and raises the same report as a window sheet.
    observers.append(NotificationCenter.default.addObserver(
      forName: StoreHealthState.failureNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.reportStoreHealthFailure() }
    })
    // View ▸ Group Today by List. This table reads the setting straight from
    // UserDefaults, so it needs telling — and a full rebuild, not a diff
    // (see `refreshViewOptions`).
    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaTaskViewOptionsChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshViewOptions() }
    })
    // Sort By changed here, in a menu or on another device.
    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaListSortChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.scheduleReload(locallyChanged: []) }
    })
    // The current Do, and its minute (SeptenaKitDo.swift).
    observers.append(NotificationCenter.default.addObserver(
      forName: SeptenaKitDo.changed, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.scheduleReload(locallyChanged: []) }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: SeptenaKitDo.ticked, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshDoTime() }
    })
    // Pending Apple Reminders. `.EKEventStoreChanged` fires for every edit in
    // every list, so `refreshReminders` compares the resulting set and only
    // reloads when the mirrored list actually moved.
    observers.append(NotificationCenter.default.addObserver(
      forName: .EKEventStoreChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshReminders() }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: NSView.boundsDidChangeNotification, object: scrollView.contentView, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.syncWindowTitle() }
    })
    observers.append(NotificationCenter.default.addObserver(
      forName: .septenaAppearanceChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.refreshAppearance() }
    })
  }

  /// Repaint the Header Wash, frosted glass cards/notices, selection washes,
  /// and custom fruit checkboxes live when Appearance settings change.
  private func refreshAppearance() {
    view.needsDisplay = true
    headerWashView.reloadConfig()
    tableView.enumerateAvailableRowViews { rowView, _ in
      if let cardRow = rowView as? KitCardRowView {
        cardRow.refreshAppearance()
      } else {
        rowView.needsDisplay = true
      }
      for col in 0..<rowView.numberOfColumns {
        if let cell = rowView.view(atColumn: col) as? NSView {
          Self.refreshAppearanceSubviews(in: cell)
        }
      }
    }
  }

  private static func refreshAppearanceSubviews(in view: NSView) {
    if let checkbox = view as? KitCheckboxView {
      checkbox.refreshAppearance()
      return
    }
    if let noticeFill = view as? KitNoticeFill {
      noticeFill.refreshAppearance()
    }
    for sub in view.subviews {
      refreshAppearanceSubviews(in: sub)
    }
  }

  /// Keep the first card clear of the title bar. The bar's height is the
  /// toolbar's, which no constant here can know, so it is MEASURED:
  /// `contentLayoutRect` is the part of the content view the bar does not
  /// cover, so the difference is the bar. Re-read on every layout because
  /// the toolbar's height moves with the system's toolbar settings.
  ///
  /// `automaticallyAdjustsContentInsets` would do the clearing on its own,
  /// but it owns the WHOLE inset — it would drop the deliberate gap above the
  /// first card and the one below the last.
  override func viewDidLayout() {
    super.viewDidLayout()
    guard let window = view.window, let content = window.contentView else { return }
    let barHeight = max(0, content.bounds.height - window.contentLayoutRect.height)
    let top = barHeight + SeptenaKitLayout.titleBarGap
    // Guarded: an unconditional assignment during layout re-enters forever.
    if abs(scrollView.contentInsets.top - top) > 0.5 {
      scrollView.contentInsets.top = top
    }
    remeasureNotesRowIfWidthChanged()
  }

  /// The Logbook Rhythm under the Weekly Reflection is open (§6.2). Not
  /// stored: the Logbook always opens with it collapsed.
  private var rhythmOpen = false
  /// Its Details disclosure is open.
  private var rhythmDetailsOpen = false

  /// The areas and projects whose notes the user unfolded, in this window.
  private var unfoldedNotes = Set<String>()
  /// The table width the notes row was last measured at.
  private var notesRowMeasuredWidth: CGFloat = 0
  /// The width the notes cell reported it draws at, when that differs from
  /// the table's. Cleared when the table width moves.
  private var notesCellWidth: CGFloat?

  /// The notes cell found its row too short or too tall for its text (long
  /// notes ran under the task card, 2026-11-26). Measure again at the width
  /// the cell draws at.
  private func remeasureNotesRow(id: String, cellWidth: CGFloat) {
    guard let row = rows.firstIndex(where: {
      if case .containerNotes(_, id, _) = $0 { return true }
      return false
    }), row < tableView.numberOfRows else { return }
    notesCellWidth = cellWidth
    tableView.noteHeightOfRows(withIndexesChanged: [row])
  }

  /// The notes row wraps, so its height depends on the width: re-note it when
  /// the width moves. Guarded on a real change, for the same re-entry reason
  /// as the inset above.
  private func remeasureNotesRowIfWidthChanged() {
    let width = tableView.bounds.width
    guard abs(width - notesRowMeasuredWidth) > 0.5 else { return }
    notesRowMeasuredWidth = width
    notesCellWidth = nil
    let indexes = IndexSet(rows.indices.filter { idx in
      guard idx < tableView.numberOfRows else { return false }
      switch rows[idx] {
      case .containerNotes, .notesProposal, .levelOffer: return true
      default: return false
      }
    })
    guard !indexes.isEmpty else { return }
    tableView.noteHeightOfRows(withIndexesChanged: indexes)
  }

  override func viewWillDisappear() {
    super.viewWillDisappear()
    cancelInboxZeroMotion()
  }

  deinit {
    reloadWorkItem?.cancel()
    inboxZeroHoldWorkItem?.cancel()
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
      NSWorkspace.shared.notificationCenter.removeObserver(observer)
    }
  }

  /// The day the rows on screen were computed for (see `reloadIfDayChanged`).
  private var renderedDay = SeptenaDate.today

  /// Re-read when the calendar day has moved since the last paint.
  private func reloadIfDayChanged(force: Bool) {
    let today = SeptenaDate.today
    guard force || today != renderedDay else { return }
    renderedDay = today
    headerWashView.dayISO = today
    scheduleReload(locallyChanged: [])
  }

  /// True once `show` has run at least once — see the guard below.
  private var hasShownOnce = false

  /// THE actual fix for "linger doesn't linger": completing a task posts
  /// `.septenaTasksChanged` synchronously, which the SIDEBAR also observes to
  /// refresh its counts — and its rebuild reselects the (freshly rebuilt,
  /// so identity-different) currently-selected row, which re-fires `onSelect`
  /// → `show(sameFilter, ...)` on THIS list, synchronously, mid-settle.
  /// Reselecting the destination you're already on must be a no-op, or every
  /// settle gets cancelled the instant it starts by the very completion that
  /// triggered it. `hasShownOnce` keeps this from also swallowing the very
  /// first call at launch, when `filter` already equals the default `.today`
  /// before anything has actually loaded.
  func show(_ filter: TaskFilter) {
    if hasShownOnce, filter == self.filter { return }
    // The first show is the app opening; every later one is a list switch.
    if hasShownOnce {
      cancelTodaySettleIn()
    } else {
      settleInGate.arm(at: Date())
    }
    hasShownOnce = true
    // The window commits before it navigates; this is the backstop, so a
    // composer can never ride along (pinned) into a different list.
    commitOpenEdits()
    cancelSettle()
    cancelAllLeaves()
    resetInboxZeroMotionForFilterChange()
    activeTagFilterIDs.removeAll()
    activeAssigneeFilter = nil
    logbookTab = .completed
    self.filter = filter
    // View ▸ Sort By acts on the list in front (docs/LIST_SORT_SPEC.md §6).
    ListSortFocus.filter = filter
    if case .project(let id) = filter {
      headerWashView.projectID = id
    } else {
      headerWashView.projectID = nil
    }
    reload(animated: false)
    if tableView.numberOfRows > 0 {
      tableView.scrollRowToVisible(0)
    }
    syncWindowTitle()
    // Off-main-thread EventKit read; lands via its own `reload()`. Leaving
    // Today clears the block, so a stale mirror can't ride along to a project
    // page.
    refreshReminders()
  }

  /// Update the page-title cell when the split view's sidebar collapses or
  /// expands — showing the dropdown chevron/menu only when the sidebar is
  /// hidden, without reloading the table or disturbing open edits.
  func setSidebarVisible(_ visible: Bool) {
    guard isSidebarVisible != visible else { return }
    isSidebarVisible = visible
    guard let row = rows.firstIndex(where: {
      if case .screenTitle = $0 { return true }
      return false
    }),
    let cell = tableView.view(atColumn: 0, row: row, makeIfNecessary: false) as? KitScreenTitleCell
    else { return }
    cell.setShowsNavMenu(!isSidebarVisible)
  }

  /// Hide the window title while this page's own big title is on screen, show
  /// it once that title has scrolled out — the shell's only header. Pages with
  /// no `screenTitle` row (none today, but the row is optional) keep it shown.
  /// Called on every scroll, on every destination change, and by the shell
  /// when it swaps this pane back in ahead of the first scroll event.
  func syncWindowTitle() {
    guard let window = view.window else { return }
    var shown = true
    if let first = rows.first, case .screenTitle = first {
      // Table coordinates are flipped: the clip view's origin climbs as the
      // list scrolls, so the title row is gone once the origin has passed its
      // bottom edge.
      shown = scrollView.contentView.bounds.origin.y >= tableView.rect(ofRow: 0).maxY
    }
    let wanted: NSWindow.TitleVisibility = shown ? .visible : .hidden
    if window.titleVisibility != wanted { window.titleVisibility = wanted }
  }

  /// Give the task list keyboard focus. Called once the window is on screen
  /// so arrow keys drive TASKS from the start — AppKit would otherwise make
  /// the sidebar (the first view in the split) the initial first responder,
  /// which is the "arrows move the sidebar selection" trap the SwiftUI shell
  /// also had (see CLAUDE.md, "the sidebar holds focus by default").
  func focusList() {
    view.window?.makeFirstResponder(tableView)
    if tableView.selectedRow < 0, let first = rows.firstIndex(where: { $0.task != nil }) {
      tableView.selectRowIndexes([first], byExtendingSelection: false)
    }
  }

  /// True while any text view in this window holds the caret. The menu-bar
  /// fallback that routes Task-menu commands here should disable row
  /// commands then: the table already leaves those keys to the text, but a
  /// menu item with the same key equivalent would still fire.
  var isEditingText: Bool { view.window?.firstResponder is NSText }

  /// Save and close whatever edit is open in this list — the inline composer
  /// and the bare field editor (⌘R rename, a header "+"). Synchronous: when it returns, the typed text is in the
  /// store and the row is closed. Safe to call when nothing is open.
  ///
  /// The window calls it on sidebar navigation, the Next page, window close
  /// and app quit — the "list change and window close SAVE" half of the one
  /// edit contract. ⌘N, delete and `show(_:)` call it too.
  func commitOpenEdits() {
    commitFieldEditorNow()
    if composingTaskId != nil { collapseComposer(commit: true, animated: false) }
  }

  /// Commit a live field-editor edit synchronously. The cell's own end-edit
  /// path defers its commit one tick (first-responder reentrancy, see
  /// `viewFor:`'s `onRename`); a caller about to create a row or leave the
  /// list can't wait for that tick, so the text is taken out of the editor
  /// FIRST and committed outside any responder transition.
  private func commitFieldEditorNow() {
    guard let id = editingTaskId,
          let row = rows.firstIndex(where: { $0.task?.id == id }),
          let cell = tableView.view(atColumn: 0, row: row, makeIfNecessary: false)
            as? SeptenaKitTaskCell,
          let text = cell.takeEditForCommit()
    else {
      // An editor this list doesn't track by id: end it the standard way.
      // It still commits (Esc no longer reverts), one tick later.
      if isTitleEditorActive { view.window?.makeFirstResponder(tableView) }
      return
    }
    commitRename(id: id, title: text)
  }

  /// Native AppKit cells do not observe `FontScale` the way SwiftUI font
  /// tokens do. Reload the visible table cells and invalidate row heights so
  /// View ▸ Text Size takes effect immediately in the main shell.
  func refreshTextSize() {
    emptyLabel.font = SeptenaKitTheme.taskTitle
    emptyDetailLabel.font = SeptenaKitTheme.meta
    tableView.reloadData()
    if tableView.numberOfRows > 0 {
      tableView.noteHeightOfRows(withIndexesChanged: IndexSet(integersIn: 0..<tableView.numberOfRows))
    }
    tableView.needsLayout = true
  }

  /// View ▸ Group Today by List flipped. Not a `reload()`: the setting is read
  /// globally (`todayGroupsByList`, and `taskContext` through it), not
  /// carried in the `Row` value, so the animated diff can't see that a
  /// surviving row now wants a context subtitle and a taller slot — it kept
  /// its cached one-line height and clipped the second line. Rebuild hard
  /// (`animated: false` takes `apply`'s `reloadData()` path) and invalidate
  /// every height, the same treatment a text-size change needs.
  func refreshViewOptions() {
    reload(animated: false)
    if tableView.numberOfRows > 0 {
      tableView.noteHeightOfRows(withIndexesChanged: IndexSet(integersIn: 0..<tableView.numberOfRows))
    }
    tableView.needsLayout = true
  }

  /// Select and reveal a row by task id — how a jump (Quick Find) lands on
  /// the thing it was asked to find. No-op when the task isn't in this list.
  /// Returns false when the task isn't in this list, so the caller (Quick
  /// Find) can fall back.
  @discardableResult
  func select(taskId: String) -> Bool {
    guard let row = rows.firstIndex(where: { $0.task?.id == taskId }) else { return false }
    tableView.selectRowIndexes([row], byExtendingSelection: false)
    tableView.scrollRowToVisible(row)
    view.window?.makeFirstResponder(tableView)
    return true
  }

  // MARK: - Data

  /// True while a title field editor is live in this table — a mid-edit
  /// reloadData() would destroy the editing session (e.g. a CloudKit batch
  /// landing while the user types), so reloads defer until the edit commits.
  private var isTitleEditorActive: Bool {
    guard let editor = view.window?.firstResponder as? NSTextView,
          let field = editor.delegate as? NSTextField else { return false }
    return field.isDescendant(of: tableView)
  }

  /// Mirrors SettingsKey.todayGroupByList's contract: absent → on.
  private var todayGroupsByList: Bool {
    UserDefaults.standard.object(forKey: SettingsKey.todayGroupByList) == nil
      ? true
      : UserDefaults.standard.bool(forKey: SettingsKey.todayGroupByList)
  }

  /// Defer one repaint to the next main-run-loop turn and merge all task ids
  /// posted during the current gesture. Direct callers of `reload()` cancel
  /// this work and consume the same ids, so legacy explicit reloads remain
  /// immediate without causing a second pass.
  private func scheduleReload(locallyChanged ids: Set<String>) {
    pendingReloadIDs.formUnion(ids)
    guard reloadWorkItem == nil else { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.reloadWorkItem = nil
      // The fold's own completion reloads and takes the queued ids.
      guard self.foldingComposerIDs.isEmpty else {
        self.composerReloadSkippedWhileFolding = true
        return
      }
      self.reload()
    }
    reloadWorkItem = work
    DispatchQueue.main.async(execute: work)
  }

  /// Take pending notification metadata for an immediate reload. If a move
  /// batch or a drag holds reloads back, `reload()` returns before this is
  /// called, leaving the metadata queued for the next real repaint.
  private func takePendingReloadIDs() -> Set<String> {
    reloadWorkItem?.cancel()
    reloadWorkItem = nil
    let ids = pendingReloadIDs
    pendingReloadIDs.removeAll()
    return ids
  }

  /// `locallyChanged` is the id set a local mutation's notification carried
  /// (empty for a CloudKit batch or a direct call). Those rows are this
  /// process's own doing and are kept off the passive-sync cues below.
  private func reload(animated: Bool = true, locallyChanged: Set<String> = []) {
    // Only two states HOLD a reload back, and both end in one of their own:
    // a move batch (one write per task, see `move(to:taskIDs:)`) and a drag
    // (drop targets must not shift between validate and accept). Editing,
    // composing and the settle window no longer skip — they PIN their rows
    // (see `pinned`) and let everything else update, so a list never sits
    // stale behind an open editor or a lingering completion.
    if isApplyingMove || isDragActive {
      heldReload = true
      return
    }
    heldReload = false
    lastReloadAt = Date()
    let structureSnapshot = StructureCache.snapshot(in: context)
    projectTitlesByID = Dictionary(uniqueKeysWithValues: structureSnapshot.projects.map { ($0.id, $0.title) })
    areaTitlesByID = Dictionary(uniqueKeysWithValues: structureSnapshot.areas.map { ($0.id, $0.title) })
    checklistCounts = LocalCache.checklistSummaryByTask(in: context)
    attachmentCounts = SeptenaServices.shared.taskAttachmentStore.attachmentCountsByTask()
    trackedLinks = filter == .review ? LocalCache.trackedLinkRefs(in: context) : [:]
    tagsByID = LocalCache.tagsByID(in: context)

    let locallyChanged = locallyChanged.union(takePendingReloadIDs())
    renderedDay = SeptenaDate.today

    // What's on screen right now, for the passive-sync diff below.
    let priorTasks = rows.compactMap(\.task)

    let selected = Set(tableView.selectedRowIndexes.compactMap { row in
      rows.indices.contains(row) ? rows[row].task?.id : nil
    })
    // Where the selection sat, for the fallback below: when every selected
    // row leaves (complete, move, delete, a remote change), the selection
    // falls to the next task by id instead of to nothing.
    let lastSelectedIndex = tableView.selectedRowIndexes.last

    // Today and its triage band come from one fetch of the open rows; the
    // band feeds the suggestion snapshot, the tag bar and `triageBand(_:)`.
    let logbookDeletedCount = filter == .logbook ? LocalCache.recentlyDeletedCount(in: context) : 0
    let todayLists = filter == .today ? LocalCache.todayAndTriage(in: context) : nil
    let rawPool = todayLists?.today ?? LocalCache.tasks(in: context, filter: activeFilter)
    let rawTriage = todayLists?.triage ?? []
    // Progressive disclosure: discover ONLY tags actually present in this list;
    // when none exist, no tag filter bar appears (docs/TAGS_SPEC.md §3).
    let listTags: [TaskTag] = {
      // No tag chips where the registry gives the list no filter bar
      // (`showsFilterBar`; Review, where the groups are the filter). The
      // intersection below then clears a tag picked on another list.
      guard !showingRecentlyDeleted, filter.registryDestination?.showsFilterBar ?? true else { return [] }
      var ids = Set<String>()
      for t in rawPool { for tid in t.tags { ids.insert(tid) } }
      for t in rawTriage { for tid in t.tags { ids.insert(tid) } }
      guard !ids.isEmpty else { return [] }
      // A tag with no name would draw an empty pill under the title (#854).
      return ids
        .compactMap { tagsByID[$0] }
        .filter { !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        .sorted { lhs, rhs in
          let lp = lhs.position ?? Int.max
          let rp = rhs.position ?? Int.max
          if lp != rp { return lp < rp }
          let cmp = lhs.name.localizedCaseInsensitiveCompare(rhs.name)
          if cmp != .orderedSame { return cmp == .orderedAscending }
          return lhs.id < rhs.id
        }
    }()
    let activeProjectShare: ProjectShare? = {
      guard case .project(let pid) = filter else { return nil }
      return SharedProjects.share(ofProject: pid, in: context)
    }()
    if !activeTagFilterIDs.isEmpty {
      activeTagFilterIDs = activeTagFilterIDs.intersection(Set(listTags.map(\.id)))
    }
    if case .member(let memberID) = activeAssigneeFilter,
       activeProjectShare?.members.contains(where: { $0.id == memberID }) != true {
      activeAssigneeFilter = nil
    }
    if activeProjectShare == nil { activeAssigneeFilter = nil }
    // Sort By (docs/LIST_SORT_SPEC.md) orders the read once, here: every
    // group below is built from `pool` in order, so each comes out sorted.
    let pool = sortedForList(rawPool.filter { task in
      if task.isHeading { return true }
      if !activeTagFilterIDs.isEmpty && !activeTagFilterIDs.isSubset(of: Set(task.tags)) { return false }
      if let af = activeAssigneeFilter, !af.matches(task) { return false }
      return true
    })
    // Filing suggestions are never drawn on rows (#1672) — only read by the
    // context menu and ⌥⌘M. Defer priming + per-task scoring past the table
    // paint so sidebar clicks land in a single frame.
    scheduleDeferredFilingSuggestions(
      pool: pool + rawTriage,
      inbox: filter == .triage ? rawPool : (filter == .today ? rawTriage : nil)
    )
    // One standard title row, on every page — computed once here rather than
    // duplicated into each branch below, followed by Logbook's Deleted toggle
    // bar (issue #202) and the progressive-disclosure tag filter bar.
    let showsLogbookSegmented = filter == .logbook && (logbookDeletedCount > 0 || logbookTab == .deleted)
    let showsLogbookBar = showsLogbookSegmented || (showingRecentlyDeleted && !rawPool.isEmpty)
    let logbookBarRows: [Row] = showsLogbookBar
      ? [.logbookBar(tab: logbookTab,
                     deletedCount: logbookDeletedCount,
                     showsSegmented: showsLogbookSegmented,
                     canEmptyTrash: showingRecentlyDeleted && !rawPool.isEmpty)]
      : []
    let tagBarRows: [Row] = (listTags.isEmpty && activeProjectShare == nil)
      ? []
      : [.tagFilterBar(tags: listTags, active: Array(activeTagFilterIDs).sorted(),
                       share: activeProjectShare, activeAssignee: activeAssigneeFilter)]
    // No title-area row draws without content (#854): a notice with no
    // title would be an empty capsule under the page title.
    let doRows = KitDoNotice.current()
      .filter { !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
      .map(Row.doNotice)
    // "Sorted by …" right under the page title (docs/LIST_SORT_SPEC.md §6).
    let sortRows: [Row] = ListSort.indicator(listSort).map { [.sortIndicator($0)] } ?? []
    // The Weekly Reflection header on the Logbook's Completed view (#56),
    // under its bar, as on iPhone and iPad.
    // A click opens the Logbook Rhythm under it (§6.2, ST3 #818); leaving
    // the Logbook closes it, so it always opens collapsed.
    if filter != .logbook {
      rhythmOpen = false
      rhythmDetailsOpen = false
    }
    let reflectionRows: [Row] = filter == .logbook && !showingRecentlyDeleted
      ? WeeklyReflection.current(today: DayClock.appToday).map { reflection in
        [.weeklyReflection(reflection,
                           rhythm: rhythmOpen ? LogbookRhythm.current(today: DayClock.appToday) : nil,
                           detailsOpen: rhythmDetailsOpen)]
      } ?? []
      : []
    let titleRows: [Row] = (screenTitleRow().map { [$0] } ?? []) + sortRows + doRows + logbookBarRows
      + reflectionRows + tagBarRows
    var newRows: [Row]
    loggedClearIDs = []
    switch filter {
    case .today where todayGroupsByList:
      let agendaPart = agenda(withoutTriage(pool))
      newRows = titleRows + noticeRows(pool) + agendaPart.rows + triageBand(rawTriage)
        + groupedByList(withoutTriage(pool).filter { !agendaPart.taken.contains($0.id) })
        + todayLoggedRows()
    case .today:
      // Flat Today: due-first ordering, per the setting's documented contract
      // — but only for CLASSIFIED work. The Inbox run still leads the page:
      // the triage band, then the loose rows, exactly as `groupedByList`
      // orders them one case up. Sorting the loose rows in with the rest
      // scattered Inbox through the list.
      // SwiftUI's `ungroupedOpenItems` makes the same split — it renders only
      // tasks carrying a project or area, because Inbox is drawn above it.
      // A timed task sits in the Agenda instead of its group (`agenda(_:)`).
      let agendaPart = agenda(withoutTriage(pool))
      let rest = withoutTriage(pool).filter { !agendaPart.taken.contains($0.id) }
      let loose = rest.filter(\.isUnfiled)
      // Flat still follows the SIDEBAR's order — area by area, each area's
      // projects after its direct work — so removing the headers changes what
      // you SEE, not the sequence you already know. `TaskListOrder.byList` is
      // the same ordering `groupedByList` emits its headers in.
      // A sorted flat Today is one sorted list (docs/LIST_SORT_SPEC.md §4).
      let structure = StructureCache.snapshot(in: context)
      let filed = rest.filter { $0.project != nil || $0.area != nil }
      let classified = isSortedList
        ? filed
        : TaskListOrder.byList(filed, areas: structure.areas, projects: structure.projects)
      // One divider under the Inbox run, drawn as an ordinary group header so
      // it breaks the card exactly the way an area / project header does in
      // grouped mode — flat Today collapses the MANY list headers into this
      // single one, it doesn't drop the idea of a divider.
      let listsHeader: [Row] = classified.isEmpty ? [] : [
        .header(id: Self.flatListsHeaderId,
                title: String(localized: "Lists",
                              comment: "SeptenaKit: flat Today divider above tasks filed in an area or project"),
                icon: .symbol("list.bullet"), count: classified.count)
      ]
      newRows = titleRows + noticeRows(pool) + agendaPart.rows + triageBand(rawTriage)
        + loose.map(taskRow)
        + listsHeader
        + classified.map(taskRow)
        + todayLoggedRows()
    case .upcoming:
      newRows = titleRows + upcomingBuckets(pool)
    case .review:
      newRows = titleRows + [.header(id: "review-history", title: RegistryReviewRow.historyTitle,
                                     icon: .titleOnly, count: 0)] + reviewGroupRows(pool)
    case .unscheduled, .starred:
      newRows = titleRows + groupedByList(pool)
    case .project, .area:
      // Scoped reads return every live status; capture the done subset for
      // the logged footer BEFORE narrowing `pool` to open work — finished
      // rows don't live inline here, same as the SwiftUI page. Headings
      // never ride through `LocalCache.tasks` (see `convert`); the project
      // path fetches them via `LocalCache.headings(inProject:)` below.
      var completed = pool.filter { $0.status == .done }
      if case .area = filter {
        // Area pages show only area-DIRECT work in the open list — a task
        // filed under one of the area's projects appears on that project's
        // page, not doubled here. The logged footer honors the same split.
        completed = completed.filter { $0.project == nil }
      }
      completed.sort { ($0.completedAt ?? "") > ($1.completedAt ?? "") }
      loggedClearIDs = completed.map(\.id)

      let open = pool.filter { $0.status == .open }
      let faded = LocalCache.fadedTasks(in: context, scope: filter)
      let notesRows = containerNotesRows()
      if case .project(let projectId) = filter {
        newRows = titleRows + notesRows + projectGrouped(open: open, pool: pool, projectId: projectId)
          + checklistCheckedRows(pool: pool, projectId: projectId)
          + fadedFooterRows(faded: faded)
          + loggedFooterRows(completed: completed)
      } else {
        // Area: flat (headings only live inside a project), and only
        // area-direct open work — same `excludeProjectedTasks` split.
        let direct = open.filter { $0.project == nil }
        // …followed by the area's own projects as jump targets, so an area
        // page shows its structure and not just its loose tasks.
        var projectRows: [Row] = []
        if case .area(let areaID) = filter {
          let snapshot = StructureCache.snapshot(in: context)
          let areaProjects = snapshot.projects.filter {
            $0.area == areaID && $0.status == .active
          }
          // The block shows also when the area has no projects yet, so the
          // "New Project" row at its foot is always there (#706).
          let progress = areaProjects.isEmpty ? [:] : projectProgress()
          let openCounts = !areaProjects.isEmpty
            ? LocalCache.projectOpenCounts(in: context) : [:]
          projectRows = [.header(id: "area-projects-\(areaID)",
                                 title: String(localized: "Projects",
                                               comment: "SeptenaKit: area page section"),
                                 icon: .symbol("folder"),
                                 count: areaProjects.count)]
            + areaProjects.map {
              .projectTarget(id: $0.id,
                             title: $0.title,
                             glyph: ProjectGlyph($0, ratios: progress),
                             count: openCounts[$0.id] ?? 0)
            }
            + [.newProject(areaId: areaID)]
        }
        newRows = titleRows + notesRows + direct.map(taskRow)
          + projectRows
          + fadedFooterRows(faded: faded)
          + loggedFooterRows(completed: completed)
      }
    case .logbook:
      if logbookTab == .deleted {
        newRows = titleRows + pool.map(taskRow)
      } else {
        // Already most-recent-first from LocalCache; cap what one screen needs.
        newRows = titleRows + pool.prefix(200).map(taskRow)
      }
    default:
      newRows = titleRows + pool.map(taskRow)
    }

    // Passive-sync cues — the AppKit half of `TaskListModel.merge`. A change
    // another device made should look like a touch, not a blink: a row
    // completed elsewhere gets the same check-then-linger beat a local ⌘K
    // does (and holds this reload back for the settle window, exactly as a
    // local completion does), and a row that landed on Today from elsewhere
    // gets the promote cue on top of the diff's slide-in. Only on an animated
    // diff against a populated list — a filter swap (`show`) and the first
    // paint rebuild cold, where "arrived" would mean the whole page.
    var ghosted: Set<String> = []
    let freshIDs = Set(newRows.compactMap { $0.task?.id })
    // An undo during the hold brings a leaving row back (spec §5.2).
    cancelReturnedLeaves(freshIDs: freshIDs)
    if animated, !priorTasks.isEmpty {
      // Each vanished row leaves on its own beat; a ghost-check no longer
      // holds back the rest of the fresh read (spec §6).
      ghosted = classifyVanished(prior: priorTasks, freshIDs: freshIDs,
                                 locallyChanged: locallyChanged)
      let priorIDs = Set(priorTasks.map(\.id))
      queueTodayArrivalFlashes(newRows.compactMap { row in
        guard let task = row.task, !priorIDs.contains(task.id),
              !locallyChanged.contains(task.id) else { return nil }
        return task
      })
      queueRemoteMoments(prior: priorTasks,
                         fresh: newRows.compactMap(\.task).filter { !locallyChanged.contains($0.id) })
    }

    let priorRows = rows
    let live = liveEditorIDs
    var nextRows = pinned(newRows, liveEditors: live)
    // An empty Inbox draws no band (#708). A new-task draft opened into an
    // empty Inbox brings the band up with it, so the task lands where it stays
    // after save (mz 2026-11-29). The draft is not an item yet: it does not
    // count, and a blank draft that goes plays no inbox-zero motion.
    var currentInboxIDs = visibleInboxIDs(in: nextRows)
    let inboxDraftId = pendingNewTaskId.flatMap { currentInboxIDs.remove($0) }
    if filter == .today,
       let headerIndex = nextRows.firstIndex(where: {
         if case .header(let id, _, _, _, _, _) = $0 { return id == "inbox" }
         return false
       }) {
      let restingSymbol = currentInboxIDs.isEmpty
        ? InboxZeroMotion.emptyTraySymbol
        : InboxZeroMotion.filledTraySymbol
      nextRows[headerIndex] = .header(
        id: "inbox",
        title: TaskFilter.triage.title,
        icon: .symbol(restingSymbol),
        count: currentInboxIDs.count
      )
    }
    let inboxZeroOutcome = inboxZeroTracker.observe(
      isToday: filter == .today,
      inboxIDs: currentInboxIDs,
      tagFilterActive: !activeTagFilterIDs.isEmpty,
      isCollapsed: false,
      today: DayClock.appToday,
      reduceMotion: KitMotion.reduce
    )
    let preserveInboxHeader = inboxZeroOutcome.playVisualMotion
      || inboxZeroTracker.phase == .checkmark
    // The Inbox header goes with its last item. The inbox-zero checkmark keeps
    // it on screen until the motion ends; the hold's end reloads to drop it.
    if filter == .today, currentInboxIDs.isEmpty, inboxDraftId == nil, !preserveInboxHeader {
      nextRows.removeAll {
        if case .header(let id, _, _, _, _, _) = $0 { return id == "inbox" }
        return false
      }
    }
    apply(nextRows, animated: animated, preserving: live, preserveInboxHeader: preserveInboxHeader)
    finishGhostChecks(ghosted)
    startPendingLeaves()
    // A row whose exit ran but came back (an undo raced the exit) shows again.
    for id in exitedLeaveIDs {
      if let index = rows.firstIndex(where: { $0.task?.id == id }),
         let rowView = tableView.rowView(atRow: index, makeIfNecessary: false) as? KitCardRowView {
        rowView.resetLeaveExit()
      }
    }
    exitedLeaveIDs.removeAll()
    // A header that faded with its last task but stays (a new task joined
    // the group) shows again.
    for key in exitedHeaderKeys {
      if let index = rows.firstIndex(where: { $0.key == key }),
         let rowView = tableView.rowView(atRow: index, makeIfNecessary: false) as? KitCardRowView {
        rowView.resetLeaveExit()
      }
    }
    exitedHeaderKeys.removeAll()
    applyInboxZeroOutcome(inboxZeroOutcome, inboxCount: currentInboxIDs.count)
    let hasContent = rows.contains { row in
      switch row {
      case .screenTitle, .sortIndicator, .logbookBar, .doNotice, .weeklyReflection: return false
      default: return true
      }
    }
    emptyStack.isHidden = hasContent
    refreshEmptyLabel()
    onStoreChanged?()

    if !selected.isEmpty {
      let indexes = IndexSet(rows.indices.filter {
        guard let id = rows[$0].task?.id else { return false }
        return selected.contains(id)
      })
      if !indexes.isEmpty {
        tableView.selectRowIndexes(indexes, byExtendingSelection: false)
      } else if let successor = successorTaskId(in: priorRows, after: lastSelectedIndex,
                                                excluding: selected),
                let row = rows.firstIndex(where: { $0.task?.id == successor }) {
        tableView.selectRowIndexes([row], byExtendingSelection: false)
        tableView.scrollRowToVisible(row)
      } else {
        tableView.deselectAll(nil)
      }
    }
    playTodaySettleInIfDue()
  }

  // MARK: - Today settle-in (docs/TODAY_SETTLE_IN_SPEC.md)

  /// Play the settle-in on the task rows on screen when the gate allows it:
  /// armed, Today, task rows ready, Reduce Motion off, and not yet played
  /// today on this device. Headers and the page title stay in place.
  private func playTodaySettleInIfDue() {
    guard settleInGate.armedAt != nil, view.window != nil else { return }
    let taskRows = rows.indices.filter { rows[$0].task != nil }
    guard settleInGate.consume(now: Date(),
                               isToday: filter == .today,
                               rowCount: taskRows.count,
                               reduceMotion: KitMotion.reduce,
                               today: SeptenaDate.today) else { return }
    tableView.layoutSubtreeIfNeeded()
    let visible = tableView.rows(in: tableView.visibleRect)
    var order = 0
    for row in taskRows where row >= visible.location && row < visible.location + visible.length {
      guard let rowView = tableView.rowView(atRow: row, makeIfNecessary: false) as? KitCardRowView else { continue }
      rowView.playTodaySettleIn(delay: TodaySettleIn.delay(forIndex: order))
      order += 1
    }
  }

  /// A list switch drops the arm and puts any settling row in place at once.
  private func cancelTodaySettleIn() {
    settleInGate.disarm()
    tableView.enumerateAvailableRowViews { rowView, _ in
      (rowView as? KitCardRowView)?.resetTodaySettleIn()
    }
  }

  // MARK: Sort By (docs/LIST_SORT_SPEC.md)

  /// This list's sort. Manual for a list that takes none.
  private var listSort: String { ListSortPreferences.shared.sort(for: filter) }

  /// True when the rows do not follow the manual order: drag-to-reorder
  /// between rows and ⌥⌘↑/↓ are off (spec §6).
  private var isSortedList: Bool { listSort != ListSort.manual }

  /// `rows` in this list's sort, through the shared core (`ListSort`), the
  /// same rule as `TaskListView.sortedForList`. Only open tasks move; on
  /// Today the Inbox rows (unfiled) keep their place. A live editor (rename,
  /// a new draft, the composer) stays where it is on screen until it closes.
  ///
  /// Then the bands (ADR 0069), on the lists that band: Today first, Faded
  /// last, each group in its own order inside each band.
  private func sortedForList(_ rows: [SeptenaTask]) -> [SeptenaTask] {
    let sort = listSort
    guard sort != ListSort.manual || ListSort.takesBands(filter) else { return rows }
    var pinned = liveEditorIDs
    if let editingTaskId { pinned.insert(editingTaskId) }
    let onScreen = self.rows.compactMap { $0.task?.id }
    let sorted = ListSort.ordered(rows, in: filter, sort: sort, pinned: pinned, onScreen: onScreen)
    return ListSort.banded(sorted, in: filter, pinned: pinned, onScreen: onScreen)
  }

  /// A drop at gap `insertion` of `shown` (a group's open rows on screen,
  /// dragged rows removed) mapped to the manual order (ADR 0069): on a banded
  /// list it stays inside the dragged rows' band and the gap is read in the
  /// manual order, so the write never bakes the bands into positions. Nil:
  /// no order to write. Other lists get `shown` and `insertion` back. The
  /// same rule as `TaskListView.manualDrop`.
  private func manualDrop(ids: [String], shown: [SeptenaTask],
                          insertion: Int) -> (sequence: [SeptenaTask], insertion: Int)? {
    guard ListSort.takesBands(filter) else { return (shown, insertion) }
    let onScreen = rows.compactMap(\.task)
    let draggedBand = ids.lazy.compactMap { id in
      onScreen.first { $0.id == id } ?? LocalCache.task(id: id, in: self.context)
    }.first.map(ListSort.band) ?? 1
    return ListSort.manualInsertion(draggedBand: draggedBand, shown: shown,
                                    insertion: insertion, lane: orderLane)
  }

  /// Rows whose CELL holds live state a reload must not touch: the open
  /// composer and a live ⌘R / new-task field editor.
  private var liveEditorIDs: Set<String> {
    var ids: Set<String> = []
    if let composingTaskId { ids.insert(composingTaskId) }
    if isTitleEditorActive, let editingTaskId { ids.insert(editingTaskId) }
    return ids
  }

  /// Keep pinned rows on screen through a reload: the live editors, and the
  /// rows lingering in the settle window. A pinned row the fresh read still
  /// has keeps its ON-SCREEN value (the restyled-done copy, or the pre-edit
  /// copy under a live editor, whose cell must not be reconfigured); one the
  /// fresh read dropped is put back after the nearest surviving row that sat
  /// above it. The group headers above a pinned row are pinned with it: when
  /// the last open task of a project is completed, the fresh read drops the
  /// project header, and without its header the lingering row reads as part
  /// of the group above. Everything else takes the fresh read. The pins come
  /// off when their state ends — settle end, composer collapse and edit
  /// commit all reload, and then the rows go wherever the data says.
  private func pinned(_ fresh: [Row], liveEditors: Set<String>) -> [Row] {
    let pins = liveEditors.union(settlingIDs).union(leavingRows.keys)
    guard !pins.isEmpty else { return fresh }
    var result = fresh
    let oldByKey = Dictionary(rows.map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
    for index in result.indices {
      guard let id = result[index].task?.id, pins.contains(id),
            let old = oldByKey[result[index].key] else { continue }
      result[index] = old
    }
    let pinnedHeaderKeys = headerKeys(above: pins)
    var present = Set(result.map(\.key))
    for (oldIndex, old) in rows.enumerated() {
      let isPinnedTask = old.task.map { pins.contains($0.id) } ?? false
      guard isPinnedTask || pinnedHeaderKeys.contains(old.key),
            !present.contains(old.key) else { continue }
      var insertAt = 0
      for above in stride(from: oldIndex - 1, through: 0, by: -1) {
        if let anchor = result.firstIndex(where: { $0.key == rows[above].key }) {
          insertAt = anchor + 1
          break
        }
      }
      result.insert(old, at: insertAt)
      present.insert(old.key)
    }
    return result
  }

  /// Keys of the on-screen group headers that own the given task rows: the
  /// nearest header above each row, plus any header stacked directly above
  /// that one (an area header over its first project header).
  private func headerKeys(above taskIDs: Set<String>) -> Set<String> {
    var keys: Set<String> = []
    for (index, row) in rows.enumerated() {
      guard let id = row.task?.id, taskIDs.contains(id) else { continue }
      var above = index - 1
      while above >= 0, case .task = rows[above] { above -= 1 }
      while above >= 0, case .header = rows[above] {
        keys.insert(rows[above].key)
        above -= 1
      }
    }
    return keys
  }

  /// The task that should take the selection once every selected row has
  /// left: the first surviving task BELOW the old selection, else the nearest
  /// one above. Task rows only (never a header or an event),
  /// and never a section heading.
  private func successorTaskId(in prior: [Row], after index: Int?,
                               excluding gone: Set<String>) -> String? {
    guard let index, prior.indices.contains(index) else { return nil }
    let survivors = Set(rows.compactMap { row -> String? in
      guard let task = row.task, !task.isHeading else { return nil }
      return task.id
    })
    func candidate(_ row: Row) -> String? {
      guard let task = row.task, !task.isHeading, !gone.contains(task.id),
            survivors.contains(task.id) else { return nil }
      return task.id
    }
    for row in prior[(index + 1)...] {
      if let id = candidate(row) { return id }
    }
    for row in prior[..<index].reversed() {
      if let id = candidate(row) { return id }
    }
    return nil
  }

  /// Run a reload that `isApplyingMove` / `isDragActive` held back.
  private func flushHeldReload() {
    guard heldReload, !isApplyingMove, !isDragActive else { return }
    reload()
  }

  /// Gated on the setting AND on access already being granted — this shell
  /// never triggers the permission prompt itself; Settings ▸ Integrations
  /// owns that, same as `agenda()`/`upcomingBuckets()` below.
  private var showsCalendarEvents: Bool {
    let enabled = UserDefaults.standard.object(forKey: SettingsKey.tasksShowCalendarEvents) == nil
      ? RegistrySettings.Defaults.tasksShowCalendarEvents
      : UserDefaults.standard.bool(forKey: SettingsKey.tasksShowCalendarEvents)
    return enabled && CalendarBridge.shared.access == .granted
  }

  /// TODAY's Agenda, woven above the tasks the way the SwiftUI list weaves
  /// it: the day's calendar events (ended ones struck through) and the Today
  /// tasks with a start time today, in one time order
  /// (docs/AGENDA_SCHEDULING_SPEC.md §4, `AgendaOrder`). A timed task leaves
  /// its group for the Agenda; `taken` names them so the groups skip them.
  /// Upcoming uses `upcomingBuckets()` instead.
  private func agenda(_ candidates: [SeptenaTask]) -> (rows: [Row], taken: Set<String>) {
    let today = DayClock.appToday
    let timed: [(task: SeptenaTask, minute: Int)] = candidates.compactMap { task in
      guard !task.isHeading, let minute = AgendaOrder.minute(of: task, today: today) else { return nil }
      return (task, minute)
    }
    // The whole day: ended events stay, struck through (mz, 2026-12-10).
    let events = showsCalendarEvents ? CalendarBridge.shared.todayEvents() : []
    guard !events.isEmpty || !timed.isEmpty else { return ([], []) }

    var eventsByID: [String: EKEvent] = [:]
    let items = events.map { event -> CalendarAgendaItem in
      let item = CalendarAgendaItem(event)
      eventsByID[item.id] = event
      return item
    }
    let merged = AgendaOrder.merge(events: items, tasks: timed,
                                   dayStart: Calendar.current.startOfDay(for: Date()))
    let rows: [Row] = merged.compactMap { entry in
      switch entry {
      case .event(let item):
        guard let event = eventsByID[item.id] else { return nil }
        return Row.event(Event(id: event.eventIdentifier ?? UUID().uuidString,
                               title: event.title ?? "",
                               time: KitDayFormat.eventTime(event, on: filter),
                               item: item))
      case .task(let task):
        return taskRow(task)
      }
    }
    return ([.header(id: "agenda",
                     title: String(localized: "Agenda", comment: "SeptenaKit: Today calendar group"),
                     icon: .symbol("calendar"),
                     count: rows.count)] + rows,
            Set(timed.map(\.task.id)))
  }

  /// Upcoming grouped by day — matches `TaskListView.upcomingBuckets()`
  /// exactly: bucket key is the EARLIEST FUTURE of a task's scheduled/deadline
  /// date (so a past-scheduled, future-deadline task buckets on the deadline,
  /// never under a stale header), days are the UNION of task-days and
  /// event-days (an all-day-event-only day still gets a row), sorted
  /// ascending, with `SeptenaDate.scheduleHeaderLabel` giving each day's
  /// title ("Today"/"Tomorrow"/weekday/"EEE, MMM d" — the exact same
  /// function, not a reimplementation).
  private func upcomingBuckets(_ pool: [SeptenaTask]) -> [Row] {
    let today = SeptenaDate.today
    var tasksByDay: [String: [SeptenaTask]] = [:]
    for task in pool {
      let key = [task.scheduled, task.deadline]
        .compactMap { $0 }
        .filter { $0 > today }
        .min()
      guard let key else { continue }
      tasksByDay[key, default: []].append(task)
    }

    var eventsByDay: [String: [EKEvent]] = [:]
    if showsCalendarEvents {
      for event in CalendarBridge.shared.upcomingEvents(days: RegistryRules.upcomingCalendarDays) {
        for key in upcomingDayKeys(for: event) {
          eventsByDay[key, default: []].append(event)
        }
      }
    }

    let days = Set(tasksByDay.keys).union(eventsByDay.keys).sorted()
    var rows: [Row] = []
    for key in days {
      let label = SeptenaDate.parse(key).map(SeptenaDate.scheduleHeaderLabel) ?? key
      let dayTasks = tasksByDay[key] ?? []
      let dayEvents = eventsByDay[key] ?? []
      rows.append(.header(id: "day-\(key)", title: label, icon: .symbol("calendar"),
                         count: dayTasks.count))
      // The day's agenda first: its events and the tasks with a start time
      // that day, in time order (docs/AGENDA_SCHEDULING_SPEC.md §4), as on
      // Today. Then the day's other tasks.
      let timed = dayTasks.compactMap { task -> (task: SeptenaTask, minute: Int)? in
        AgendaOrder.minute(of: task, onDay: key).map { (task, $0) }
      }
      let timedIDs = Set(timed.map(\.task.id))
      let ekByID = Dictionary(dayEvents.map { (CalendarAgendaItem($0).id, $0) },
                              uniquingKeysWith: { first, _ in first })
      let dayStart = SeptenaDate.startOfDay(for: key) ?? Date()
      for entry in AgendaOrder.merge(events: dayEvents.map(CalendarAgendaItem.init),
                                     tasks: timed, dayStart: dayStart) {
        switch entry {
        case .event(let item):
          guard let event = ekByID[item.id] else { continue }
          rows.append(.event(Event(id: "\(key):\(item.id)",
                                   title: event.title ?? "",
                                   time: KitDayFormat.eventTime(event, on: filter),
                                   item: item)))
        case .task(let task):
          rows.append(taskRow(task))
        }
      }
      rows.append(contentsOf: dayTasks.filter { !timedIDs.contains($0.id) }.map(taskRow))
    }
    return rows
  }

  /// Every day an event covers within the 30-day window — a multi-day
  /// all-day event (e.g. a long weekend) shows on each day it spans, not
  /// just its start day. Mirrors `TaskListView.upcomingDayKeys(for:)`.
  private func upcomingDayKeys(for event: EKEvent) -> [String] {
    let cal = Calendar.current
    guard let today = SeptenaDate.startOfDay(for: SeptenaDate.today),
          let start = event.startDate,
          let windowEnd = cal.date(byAdding: .day, value: 30, to: today)
    else { return [] }
    var endRef = event.endDate ?? start
    if event.isAllDay, endRef == cal.startOfDay(for: endRef) {
      endRef = endRef.addingTimeInterval(-1)
    }
    var day = max(cal.startOfDay(for: start), today)
    let lastDay = min(cal.startOfDay(for: endRef), windowEnd)
    var keys: [String] = []
    while day <= lastDay {
      if let key = SeptenaDate.format(day) { keys.append(key) }
      guard let next = cal.date(byAdding: .day, value: 1, to: day) else { break }
      day = next
    }
    return keys
  }

  /// The unratified band that rides on top of Today — loose captures and
  /// agent proposals (docs/TRIAGE_BAND_SPEC.md). This is why the sidebar has
  /// no separate Inbox row: the band IS the inbox, and it lives here, exactly
  /// as the SwiftUI Today renders it.
  // MARK: - Notices
  //
  // Which notices sit on top of Today, their order and their dismissal live
  // in `TaskNotices` (Septena/Shell/Tasks), shared with the SwiftUI list. This
  // shell only draws them (`KitNoticeCell`) and wires each one's action.

  /// Today's notices, from the shared `TaskNotices` (the SwiftUI list reads
  /// the same function). Sign-in state changes reload through
  /// `observeBootstrapState`.
  private func noticeRows(_ pool: [SeptenaTask]) -> [Row] {
    let sync = TaskSyncEngine.shared
    return TaskNotices.today(pool: pool, requiresSignIn: !sync.signedIn && sync.hadAccount,
                             today: SeptenaDate.today, context: context)
      .flatMap { [Row.notice($0)] + $0.steps.map(Row.noticeStep) }
  }

  // MARK: - Inline notices (one component: `KitNoticeCell`)

  private func noticeCell(_ notice: KitNotice) -> KitNoticeCell {
    let identifier = NSUserInterfaceItemIdentifier("noticeCell")
    let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitNoticeCell
      ?? KitNoticeCell(identifier: identifier)
    cell.configure(notice)
    return cell
  }

  /// Does a checklist row: a beta item opens the septena.app page its title
  /// names; a Get started step opens the Settings page that sets it up, or
  /// opens Quick Entry for a first task.
  private func openNoticeStep(_ step: TaskNoticeStep) {
    guard let id = step.getStartedID else {
      if let link = step.link { NSWorkspace.shared.open(link) }
      return
    }
    switch id {
    case .addTask:
      SeptenaKitQuickEntry.show()
    case .connectAI, .importTasks:
      let pageID = id == .connectAI
        ? RegistrySettings.PageID.agents
        : RegistrySettings.PageID.dataImport
      SeptenaSettingsLink.request(pageID)
      SeptenaKitSettingsWindow.show()
    }
  }

  private func dismissNotice(_ id: TaskNotice.ID) {
    TaskNotices.dismiss(id, today: SeptenaDate.today, context: context)
    reload()
  }

  /// The beta card's toggle: shows or hides the checklist inside the card
  /// (ADR 0079 amendment 1), as rows under it.
  private func toggleBetaChecklist() {
    BetaCenter.shared.toggleChecklist()
    reload()
  }

  /// ⌘K on selected notices: dismisses each one, the same as its close
  /// button. Selection moves to the row that takes the first notice's place.
  private func dismissSelectedNotices() {
    let notices = selectedDismissibleNotices
    guard !notices.isEmpty else { return }
    let anchor = tableView.selectedRowIndexes.first ?? 0
    for notice in notices {
      TaskNotices.dismiss(notice.id, today: SeptenaDate.today, context: context)
    }
    reload()
    let next = (anchor..<rows.count).first { self.tableView(self.tableView, shouldSelectRow: $0) }
    if let next {
      tableView.selectRowIndexes([next], byExtendingSelection: false)
      tableView.scrollRowToVisible(next)
    }
  }

  /// The bordered button of a notice, if it has one. The cell's button and
  /// Return on the selected notice both run this.
  private func noticePrimaryAction(_ id: TaskNotice.ID) -> (() -> Void)? {
    switch id {
    case .signIn: return { SeptenaSignInWindow.present() }
    case .weeklySweep: return { [weak self] in self?.presentWeeklySweepSheet() }
    case .beta: return { [weak self] in self?.toggleBetaChecklist() }
    default: return nil
    }
  }

  // MARK: - Do (docs/DO_SPEC.md §4.1, §5)

  /// The one selected task a Do can start on.
  var startableTask: SeptenaTask? {
    let selection = actionableSelection
    // One rule for every Do surface (`DoFlow.canDo`): never a task that
    // waits on the person in Review (docs/AGENT_QUESTIONS_SPEC.md §2).
    guard selection.count == 1, let task = selection.first, DoFlow.canDo(task) else { return nil }
    return task
  }

  /// The window's snackbar, for a surface beside the list (the inspector's
  /// answer to an agent's question). One toast at a time, as everywhere.
  func showToast(_ message: String, undo: (() -> Void)?,
                 duration: Double = RegistryToasts.durationSeconds) {
    toastStore.show(message, undo: undo, duration: duration)
  }

  /// ⌘J, the row menu and Task ▸ Do. A Do that was open ends, with no dialog.
  func startDo() {
    commitComposerTextIfOpen()
    guard let task = startableTask else { NSSound.beep(); return }
    SeptenaKitDo.shared.begin(taskID: task.id)
  }

  /// Done on a Do: the checkbox's own path.
  func completeDoing(_ task: SeptenaTask) {
    apply(completing: [task], reopening: [])
  }

  /// Later on a Do: the When popover for its task. Only a saved date ends the
  /// Do. With no anchor it hangs off the notice, or off the top of the list.
  func presentDoLater(_ doing: DoState, anchor: KitSurfaceAnchor? = nil) {
    guard let task = LocalCache.task(id: doing.taskID, in: context) else { return }
    presentDatePopover(kind: .when, anchor: anchor ?? doNoticeAnchor, tasks: [task]) {
      DoStore.shared.endForLater(sessionID: doing.sessionID)
    }
  }

  private var doNoticeAnchor: KitSurfaceAnchor {
    guard let row = rows.firstIndex(where: { $0.doNotice?.state != nil }) else {
      return .rect(NSRect(x: view.bounds.midX, y: view.bounds.maxY - view.safeAreaInsets.top,
                          width: 1, height: 1), view)
    }
    tableView.scrollRowToVisible(row)
    return .rect(tableView.rect(ofRow: row), tableView)
  }

  private func pressDoNotice(_ key: String) {
    guard let row = rows.firstIndex(where: { $0.key == key }),
          let notice = rows[row].doNotice else { return }
    guard let doing = notice.state else {
      SeptenaKitDo.shared.clearRequests()
      onNavigate?(.filter(.review, title: TaskFilter.review.title))
      return
    }
    let rect = tableView.rect(ofRow: row)
    let inset = SeptenaKitLayout.inset(for: rect.width) + SeptenaKitLayout.rowLeadingPad
    SeptenaKitDo.shared.menu(for: doing)
      .popUp(positioning: nil, at: NSPoint(x: rect.minX + inset, y: rect.midY), in: tableView)
  }

  /// A new minute: only the notice row changes, so no reload.
  private func refreshDoTime() {
    guard let row = rows.firstIndex(where: { $0.doNotice?.state != nil }),
          let notice = KitDoNotice.current().first(where: { $0.state != nil }),
          rows[row] != .doNotice(notice) else { return }
    rows[row] = .doNotice(notice)
    tableView.reloadData(forRowIndexes: [row], columnIndexes: [0])
  }

  // MARK: - Reminders inbox
  //
  // The AppKit counterpart of `RemindersInboxSection`. Same placement as
  // SwiftUI's `remindersRow`: on Today only, ABOVE the Inbox, and ONLY when
  // something is actually pending — no setup CTAs here, so a user who has
  // never nominated a Reminders list sees nothing rather than a permanent
  // prompt (SwiftUI passes `showsSetupCTAs: false` for exactly this).
  // Setup lives in Settings, which is the hosted SwiftUI pane, so there is no
  // second copy of the grant-access flow.
  //
  // Import semantics are the SwiftUI ones, unchanged: create a task carrying
  // the reminder's title, due date (as a DEADLINE) and notes, then delete the
  // original so dedupe is automatic and re-import is impossible.

  /// Find the two remote moments of a live reload (docs/HAPTICS_SPEC.md
  /// §3.1): a row on screen before and after whose newest agent turn is new,
  /// and, on Review, a row that is newly in Finished work (it came from
  /// another group or was not on screen). Only while the list's window is on
  /// screen and the app is in front; the caller already skips a first read.
  private func queueRemoteMoments(prior: [SeptenaTask], fresh: [SeptenaTask]) {
    guard NSApp.isActive, let window = view.window,
          window.occlusionState.contains(.visible) else { return }
    // The rules are shared with SwiftUI (`RemoteTaskSync`): a reply needs a
    // new provider turn and a drawn corner dot.
    let tasks = fresh.filter { !$0.isHeading }
    pendingDotPops.formUnion(RemoteTaskSync.agentRepliedIDs(prior: prior, fresh: tasks))
    if filter == .review {
      pendingHandBacks.formUnion(RemoteTaskSync.handedBackIDs(prior: prior, fresh: tasks))
    }
    guard !pendingDotPops.isEmpty || !pendingHandBacks.isEmpty else { return }
    DispatchQueue.main.async { [weak self] in
      self?.playPendingRemoteMoments()
    }
  }

  /// Play the queued remote moments against the rows' current views. The
  /// checkbox pops its dot only when it shows one; Reduce Motion drops both.
  private func playPendingRemoteMoments() {
    defer {
      pendingDotPops.removeAll()
      pendingHandBacks.removeAll()
    }
    guard !KitMotion.reduce else { return }
    let sign: CGFloat = view.userInterfaceLayoutDirection == .rightToLeft ? -1 : 1
    for (index, row) in rows.enumerated() {
      guard let id = row.task?.id else { continue }
      if pendingHandBacks.contains(id) {
        (tableView.rowView(atRow: index, makeIfNecessary: false) as? KitCardRowView)?
          .playHandBackEntry(reduce: KitMotion.reduce, trailingSign: sign)
      }
      if pendingDotPops.contains(id) {
        (tableView.view(atColumn: 0, row: index, makeIfNecessary: false)
          as? SeptenaKitTaskCell)?.popCornerDot()
      }
    }
  }

  /// Play the promote wash on every row that was just pinned to Today. Rows that
  /// scrolled out of view simply have no cell; the set is cleared either way,
  /// so a cue can never fire late against an unrelated row.
  private func playPendingPromoteFlashes() {
    defer { pendingPromoteFlash.removeAll() }
    guard !pendingPromoteFlash.isEmpty, !KitMotion.reduce else { return }
    for (index, row) in rows.enumerated() {
      guard let id = row.task?.id, pendingPromoteFlash.contains(id) else { continue }
      (tableView.rowView(atRow: index, makeIfNecessary: false) as? KitCardRowView)?
        .playPromoteWash()
    }
  }

  /// The pending reminders, as Inbox rows.
  ///
  /// NOT a section of their own any more. A pending Apple Reminder is by
  /// definition an Inbox item — unratified inbound work that hasn't been
  /// placed — which is exactly what the Inbox already holds. It used to get
  /// its own "From Reminders" header, which asserted that it was a different
  /// KIND of thing when it is the same kind from a different source, and gave
  /// a transient staging queue the same visual rank as your permanent Inbox.
  ///
  /// The Inbox already merges two populations this way (agent proposals and
  /// loose captures), distinguished by ROW TREATMENT rather than by section.
  /// Reminders are the third, and they wear a `↓` where a checkbox would go —
  /// they are not tasks yet, so they must not offer a checkbox: it could only
  /// mean "import and complete" (two acts conflated) or "complete a thing that
  /// doesn't exist".
  ///
  /// They sort to the TOP of the Inbox: they are the only rows carrying an
  /// extra step before they are even real.
  private func reminderRows() -> [Row] {
    guard !reminderPairs.isEmpty else { return [] }
    var rows: [Row] = reminderPairs.map { pair in
      Row.reminder(pair.view,
                   importing: bulkImportingReminders
                     || importingReminderID == pair.view.id)
    }
    // Bulk import only earns a line when there is a bulk to import. With one
    // waiting, the row itself IS the one-click action.
    if reminderPairs.count > 1 {
      rows.append(.importAllReminders(count: reminderPairs.count,
                                      importing: bulkImportingReminders))
    }
    return rows
  }

  /// Re-read the nominated list. Clears the block when access was revoked or
  /// the list was un-nominated, so a change in Settings takes effect here
  /// without a relaunch.
  // MARK: - Passive-sync cues

  /// Classify every row that vanished from the fresh read
  /// (docs/TASK_LEAVE_MOTION_SPEC.md §3, §6), the AppKit half of
  /// `TaskListModel.merge`.
  ///
  /// Ghost-check: a row that was open on screen and is done or cancelled in
  /// the store was closed on ANOTHER device. It replays the local beat —
  /// checkbox pulse, restyled in place, then the settle window's own reload
  /// fades it out — silently: no sound, no celebration. It is pinned like a
  /// local completion (`settlingIDs`); the rest of the fresh read applies at
  /// once. Lists that keep finished rows (Logbook, Recently Deleted) never
  /// ghost: there a remote completion is present-but-flipped.
  ///
  /// Every other cause starts a leave: the row holds its slot (`leavingRows`
  /// pins it), shows where it went, then exits its own way. `locallyChanged`
  /// are this process's own ids: a local completion has already settled, and
  /// a local leave is silent because its toast speaks; a leave from another
  /// device is announced (spec §4.1).
  ///
  /// Returns the ghosted ids; `finishGhostChecks` restyles them once `apply`
  /// has laid the pinned rows out.
  private func classifyVanished(prior: [SeptenaTask], freshIDs: Set<String>,
                                locallyChanged: Set<String>) -> Set<String> {
    // A row whose leave exit just ran is still in `prior` (the exit's own
    // reload is what removes it). Classifying it again would start a second
    // leave, pin it back and reset its exit: the row came back and left
    // again in a loop.
    let vanished = prior.filter { task in
      !freshIDs.contains(task.id) && !task.isHeading
        && !settlingIDs.contains(task.id) && leavingRows[task.id] == nil
        && !exitedLeaveIDs.contains(task.id)
    }
    guard !vanished.isEmpty else { return [] }
    let keepsFinished: Bool = switch filter {
    case .logbook, .faded, .recentlyDeleted: true
    default: false
    }
    // Store read, not a fresh-list read: a completed row is absent from every
    // drop-done filter, so the list alone can't tell "done" from "deleted"
    // or "moved away".
    let facts = LocalCache.leaveFacts(ids: Set(vanished.map(\.id)), in: context)
    let today = DayClock.appToday
    var ghosted: Set<String> = []
    var leaving: [(id: String, leave: TaskLeave, announce: Bool)] = []
    for task in vanished {
      let tag = leaveLedger.take(task.id)
      let isLocal = tag.isLocal || locallyChanged.contains(task.id)
      let before = TaskLeaveFacts(task)
      let leave = tag.override.map { TaskLeaveRule.tagged($0, before: before) }
        ?? TaskLeaveRule.leaveCause(before: before, after: facts[task.id], today: today)
      switch leave.cause {
      case .done, .cancelled:
        if task.status == .open, !keepsFinished, !isLocal {
          ghosted.insert(task.id)
        } else {
          // An undo or redo of a completion, or an archive row: it just goes.
          leaving.append((task.id, TaskLeave(.none), !isLocal))
        }
      default:
        leaving.append((task.id, leave, !isLocal))
      }
    }
    if !ghosted.isEmpty {
      settlingIDs.formUnion(ghosted)
      beginSettle()
    }
    // One beat per change (spec §5.1): past the cap no row is marked and
    // none holds.
    let marked = leaving.count <= TaskLeaveTiming.batchCap
    if !leaving.isEmpty {
      let structure = StructureCache.snapshot(in: context)
      let progress = leaving.contains { $0.leave.cause == .moved }
        ? projectProgress() : [:]
      for entry in leaving {
        let chip = marked
          ? entry.leave.destination.map {
              TaskLeaveChipContent.make($0, areas: structure.areas, projects: structure.projects,
                                        progress: progress)
            }
          : nil
        leavingRows[entry.id] = LeavingRow(leave: entry.leave, chip: chip)
        pendingLeaveStarts.append((entry.id, entry.announce))
      }
    }
    return ghosted
  }

  /// The ghost-checked rows, now laid out at their pinned slots: the
  /// check-landing pulse and the done or cancelled restyle.
  private func finishGhostChecks(_ ghosted: Set<String>) {
    guard !ghosted.isEmpty else { return }
    var byStatus: [TaskStatus: [String]] = [:]
    let facts = LocalCache.leaveFacts(ids: ghosted, in: context)
    for id in ghosted {
      byStatus[facts[id]?.status == .cancelled ? .cancelled : .done, default: []].append(id)
    }
    for (index, row) in rows.enumerated() where ghosted.contains(row.task?.id ?? "") {
      (tableView.view(atColumn: 0, row: index, makeIfNecessary: false)
        as? SeptenaKitTaskCell)?.playGhostCheckPulse()
    }
    for (status, ids) in byStatus { restyle(ids: ids, to: status) }
  }

  // MARK: - Leave motion (docs/TASK_LEAVE_MOTION_SPEC.md)

  /// Play the leaves the last reload found: the chip comes in, the row
  /// holds, then exits. A leave from another device or an agent is announced
  /// once with the chip's words.
  private func startPendingLeaves() {
    let starts = pendingLeaveStarts
    pendingLeaveStarts = []
    for start in starts {
      guard var entry = leavingRows[start.id] else { continue }
      if let chip = entry.chip {
        if start.announce { A11y.announce(chip.announcement) }
        leaveCell(start.id)?.showLeaveChip(chip,
                                           travel: TaskLeaveChipContent.travel(for: entry.leave.exit),
                                           animated: true)
      }
      let id = start.id
      let work = DispatchWorkItem { [weak self] in self?.runLeaveExit(id) }
      entry.work = work
      leavingRows[id] = entry
      let hold = TaskLeaveTiming.holdBeforeExit(entry.leave, marked: entry.chip != nil)
      DispatchQueue.main.asyncAfter(deadline: .now() + hold, execute: work)
    }
  }

  /// The exit: a Core Animation transform and fade on the row view
  /// (`KitCardRowView.playLeaveExit`), then a reload whose batch removes the
  /// now-invisible row and closes the gap.
  private func runLeaveExit(_ id: String) {
    guard var entry = leavingRows[id], !entry.exiting else { return }
    entry.exiting = true
    entry.work = nil
    leavingRows[id] = entry
    let finish: () -> Void = { [weak self] in
      MainActor.assumeIsolated {
        guard let self, self.leavingRows[id]?.exiting == true else { return }
        self.leavingRows[id] = nil
        self.exitedLeaveIDs.insert(id)
        self.exitedHeaderKeys.formUnion(self.leaveHeaderKeys.removeValue(forKey: id) ?? [])
        self.reload()
      }
    }
    guard let index = rows.firstIndex(where: { $0.task?.id == id }),
          let rowView = tableView.rowView(atRow: index, makeIfNecessary: false) as? KitCardRowView
    else {
      // Scrolled away: nothing to watch, the batch removes it.
      finish()
      return
    }
    let sign: CGFloat = view.userInterfaceLayoutDirection == .rightToLeft ? -1 : 1
    // The group header goes with its last task: it fades in the same beat,
    // so the batch closes one gap instead of fading the task and then
    // dropping a bare header.
    if let headerIndex = orphanedHeaderIndex(leaving: index),
       let headerView = tableView.rowView(atRow: headerIndex, makeIfNecessary: false) as? KitCardRowView {
      leaveHeaderKeys[id, default: []].insert(rows[headerIndex].key)
      headerView.playLeaveExit(.plain, reduce: KitMotion.reduce, trailingSign: sign, completion: {})
    }
    rowView.playLeaveExit(entry.leave.exit, reduce: KitMotion.reduce, trailingSign: sign,
                          completion: finish)
  }

  /// The group header above the task row at `index` when no other row of its
  /// group stays: every other task in its run is in its own exit. Group
  /// headers are flat (an area header heads only the area's direct tasks), so
  /// only the nearest header is checked. Project headings are task rows and
  /// stay when empty, so they never count.
  private func orphanedHeaderIndex(leaving index: Int) -> Int? {
    var headerIndex = index - 1
    while headerIndex >= 0, case .task(let task, _) = rows[headerIndex], !task.isHeading {
      headerIndex -= 1
    }
    guard headerIndex >= 0, case .header = rows[headerIndex] else { return nil }
    var next = headerIndex + 1
    while next < rows.count, case .task(let task, _) = rows[next] {
      if task.isHeading { return nil }
      if next != index, leavingRows[task.id]?.exiting != true { return nil }
      next += 1
    }
    return headerIndex
  }

  /// An undo during the hold (spec §5.2): the store has the row here again,
  /// so its leave stops, the chip goes back out and the cluster returns. A
  /// row already in its exit finishes it and the reload keeps it.
  private func cancelReturnedLeaves(freshIDs: Set<String>) {
    for (id, entry) in leavingRows where !entry.exiting && freshIDs.contains(id) {
      entry.work?.cancel()
      leavingRows[id] = nil
      leaveCell(id)?.hideLeaveChip(animated: !KitMotion.reduce)
    }
  }

  /// A list switch ends every leave at once (spec §5.4).
  private func cancelAllLeaves() {
    for entry in leavingRows.values { entry.work?.cancel() }
    leavingRows.removeAll()
    pendingLeaveStarts.removeAll()
    exitedLeaveIDs.removeAll()
    leaveHeaderKeys.removeAll()
    exitedHeaderKeys.removeAll()
    leaveLedger.removeAll()
  }

  private func leaveCell(_ id: String) -> SeptenaKitTaskCell? {
    guard let index = rows.firstIndex(where: { $0.task?.id == id }) else { return nil }
    return tableView.view(atColumn: 0, row: index, makeIfNecessary: false) as? SeptenaKitTaskCell
  }

  /// Rows that just arrived from another device and landed on Today get the
  /// promote cue (gold ring + row wash) on top of the diff's slide-in — the
  /// AppKit half of `RemoteTaskSync.flashTodayPromotes`. Capped in list
  /// order so a batch sync pulses the first few, not the page. Played one
  /// turn later: the cue needs the row's CELL, which the insert batch only
  /// has once it has laid out.
  private func queueTodayArrivalFlashes(_ arrived: [SeptenaTask]) {
    let landed = arrived.filter(\.isOnToday).prefix(Self.arrivalFlashCap)
    guard !landed.isEmpty else { return }
    for task in landed { pendingPromoteFlash.insert(task.id) }
    DispatchQueue.main.async { [weak self] in
      self?.playPendingPromoteFlashes()
    }
  }

  private func refreshReminders() {
    let bridge = RemindersBridge.shared
    guard filter == .today, bridge.access == .granted, let calendar = bridge.sourceList()
    else {
      guard !reminderPairs.isEmpty else { return }
      reminderPairs = []
      reload()
      return
    }
    Task { @MainActor in
      let fetched = await bridge.pendingReminders(in: calendar)
      let pairs = fetched.map { ($0, ImportedReminder($0)) }
      // Only rebuild when the set actually changed — `.EKEventStoreChanged`
      // fires for every edit in every Reminders list, including ones we don't
      // mirror, and a needless reload would fight an open editor.
      guard pairs.map(\.1.id) != reminderPairs.map(\.view.id) else { return }
      reminderPairs = pairs
      reload()
    }
  }

  private func importReminder(_ id: String) {
    guard !bulkImportingReminders, importingReminderID == nil,
          let pair = reminderPairs.first(where: { $0.view.id == id }) else { return }
    noteInboxGesture(ids: ["reminder:\(id)"])
    importingReminderID = id
    reload()
    let result = mutator.importReminderByHand(externalID: pair.view.externalID,
                                              title: pair.view.title,
                                              scheduled: pair.view.dueDate,
                                              notes: pair.view.notes)
    try? RemindersBridge.shared.finishImport([pair.reminder])
    reminderPairs.removeAll { $0.view.id == id }
    importingReminderID = nil
    TaskNotices.completeStep(.importTasks)
    // Another device's task: Undo here must not take it back.
    guard let created = result.created else { reload(); return }
    // Undoable like any other create. Redo re-creates (purge is a real
    // delete), and it deliberately does NOT put a removed reminder back in
    // Apple Reminders: re-creating it there would be a write to another
    // app's data on the user's behalf.
    TaskUndo.recordCreate(
      name: String(localized: "Import Reminder", comment: "SeptenaKit: undo action"),
      ids: [created.id], mutator: mutator,
      rebuild: { [mutator] in
        [mutator.create(title: pair.view.title,
                        scheduled: pair.view.dueDate,
                        notes: pair.view.notes, addedVia: .import).id]
      })
    showRemindersImported(ids: [created.id])
    reload()
  }

  private func importAllReminders() {
    guard !bulkImportingReminders, !reminderPairs.isEmpty else { return }
    noteInboxGesture(ids: reminderPairs.map { "reminder:\($0.view.id)" })
    bulkImportingReminders = true
    reload()
    let pairs = reminderPairs
    var createdIDs: [String] = []
    var imported: [ImportedReminder] = []
    for pair in pairs {
      let result = mutator.importReminderByHand(externalID: pair.view.externalID,
                                                title: pair.view.title,
                                                scheduled: pair.view.dueDate,
                                                notes: pair.view.notes)
      guard let created = result.created else { continue }
      createdIDs.append(created.id)
      imported.append(pair.view)
    }
    try? RemindersBridge.shared.finishImport(pairs.map(\.reminder))
    reminderPairs = []
    bulkImportingReminders = false
    TaskNotices.completeStep(.importTasks)
    guard !createdIDs.isEmpty else { reload(); return }
    TaskUndo.recordCreate(
      name: String(localized: "Import Reminders", comment: "SeptenaKit: undo action"),
      ids: createdIDs, mutator: mutator,
      rebuild: { [mutator, imported] in
        imported.map {
          mutator.create(title: $0.title, scheduled: $0.dueDate, notes: $0.notes, addedVia: .import).id
        }
      })
    showRemindersImported(ids: createdIDs)
    reload()
  }

  /// One done line after a Reminders import, with Undo. Same words and the
  /// same ticket pattern as the SwiftUI Inbox (`RemindersInboxSection`).
  private func showRemindersImported(ids: [String]) {
    guard !ids.isEmpty else { return }
    let ticket = TaskUndoTicket()
    toastStore.show(RegistryToasts.importedReminders(count: ids.count)) { [weak self, mutator] in
      ticket.undo { for id in ids { mutator.delete(id: id) } }
      self?.reload()
    }
  }

  /// The Inbox — every unratified row, whatever its source: pending Apple
  /// Reminders first, then agent proposals and loose captures.
  ///
  /// Built with its header even when empty; `reload` drops the header when no
  /// Inbox row is visible and no inbox-zero checkmark is playing, so an empty
  /// Inbox draws no band (#708). Matches `TaskListView.triageSection`.
  private func triageBand(_ rawBand: [SeptenaTask]) -> [Row] {
    let band = activeTagFilterIDs.isEmpty
      ? rawBand
      : rawBand.filter { activeTagFilterIDs.isSubset(of: Set($0.tags)) }
    let reminders = reminderRows()
    // The count includes pending reminders — they ARE Inbox items now, and a
    // header that excluded them would be lying about what sits below it. The
    // bulk-import line is an action, not an item, so it doesn't count.
    let count = band.count + reminderPairs.count
    return [.header(id: "inbox",
                    title: TaskFilter.triage.title,
                    icon: .symbol(count > 0 ? InboxZeroMotion.filledTraySymbol : InboxZeroMotion.emptyTraySymbol),
                    count: count)]
      + reminders
      + band.map(taskRow)
  }

  // MARK: - Inbox zero motion (docs/INBOX_ZERO_MOTION_SPEC.md, #298)

  /// Every visible Inbox row under `.header(id: "inbox")` on Today — pending
  /// Apple Reminders, triage-band rows, loose unfiled Today tasks, and any
  /// settling Inbox rows kept alive by `pinned(_:liveEditors:)`.
  private func visibleInboxIDs(in candidateRows: [Row]) -> Set<String> {
    guard filter == .today,
          let headerIndex = candidateRows.firstIndex(where: {
            if case .header(let id, _, _, _, _, _) = $0 { return id == "inbox" }
            return false
          })
    else { return [] }
    var ids: Set<String> = []
    for index in (headerIndex + 1)..<candidateRows.count {
      switch candidateRows[index] {
      case .reminder(let item, _):
        ids.insert("reminder:\(item.id)")
      case .importAllReminders:
        continue
      case .task(let task, _):
        ids.insert(task.id)
      case .header, .loggedFooter, .fadedFooter, .trackedFooter,
           .screenTitle, .logbookBar, .tagFilterBar, .projectTarget, .newProject, .containerNotes,
           .notice, .noticeStep, .doNotice, .event, .levelOffer, .notesProposal, .sortIndicator, .weeklyReflection:
        return ids
      }
    }
    return ids
  }

  private func noteInboxGesture(ids: [String], clearedTodayArc: Bool = false) {
    guard filter == .today, !ids.isEmpty else { return }
    inboxZeroTracker.recordGesture(
      itemIDs: ids,
      currentInboxIDs: visibleInboxIDs(in: rows),
      clearedTodayArc: clearedTodayArc
    )
  }

  private func inboxHeaderCell() -> KitGroupHeaderCell? {
    guard let index = rows.firstIndex(where: {
      if case .header(let id, _, _, _, _, _) = $0 { return id == "inbox" }
      return false
    }) else { return nil }
    return tableView.view(atColumn: 0, row: index, makeIfNecessary: false) as? KitGroupHeaderCell
  }

  private func applyInboxZeroOutcome(_ outcome: InboxZeroMotionTracker.Outcome, inboxCount: Int) {
    if outcome.cancelInFlightMotion {
      inboxZeroHoldWorkItem?.cancel()
      inboxZeroHoldWorkItem = nil
      let symbol = inboxCount > 0 ? InboxZeroMotion.filledTraySymbol : InboxZeroMotion.emptyTraySymbol
      inboxHeaderCell()?.cancelInboxZeroMotion(symbolName: symbol)
      return
    }
    if outcome.announceVoiceOver {
      A11y.announce(InboxZeroMotion.announcementText)
    }
    // macOS has no haptic (spec §4).
    if outcome.playVisualMotion {
      inboxZeroHoldWorkItem?.cancel()
      inboxHeaderCell()?.playInboxZeroCheckmark()
      let work = DispatchWorkItem { [weak self] in
        guard let self else { return }
        self.inboxZeroHoldWorkItem = nil
        guard self.inboxZeroTracker.phase == .checkmark else { return }
        self.inboxZeroTracker.finishMotion()
        self.inboxHeaderCell()?.finishInboxZeroToEmptyTray()
        // The empty Inbox draws no band (#708): drop the header once the
        // checkmark has played.
        self.reload(animated: true)
      }
      inboxZeroHoldWorkItem = work
      DispatchQueue.main.asyncAfter(deadline: .now() + InboxZeroMotion.holdDuration, execute: work)
    }
  }

  private func cancelInboxZeroMotion() {
    inboxZeroHoldWorkItem?.cancel()
    inboxZeroHoldWorkItem = nil
    if inboxZeroTracker.cancelMotion() {
      let count = visibleInboxIDs(in: rows).count
      let symbol = count > 0 ? InboxZeroMotion.filledTraySymbol : InboxZeroMotion.emptyTraySymbol
      inboxHeaderCell()?.cancelInboxZeroMotion(symbolName: symbol)
    }
  }

  private func resetInboxZeroMotionForFilterChange() {
    inboxZeroHoldWorkItem?.cancel()
    inboxZeroHoldWorkItem = nil
    inboxZeroTracker.resetForFilterChange()
  }

  /// An MCP-authored row can satisfy both the triage band and Today (the band
  /// keys off the agent cue, not the date fields), so Today's own rows drop
  /// anything already shown in the band above.
  private func withoutTriage(_ pool: [SeptenaTask]) -> [SeptenaTask] {
    pool.filter { !$0.isInTriageBand }
  }

  /// A task row with its filing capsule pick, if any. Where the task lives
  /// is the subtitle under the title (`taskContext`), the same rule as the
  /// SwiftUI `TaskRow`, so the row itself carries no list data.
  private func taskRow(_ task: SeptenaTask) -> Row {
    .task(task, suggestion: filingSuggestions[task.id])
  }

  /// Coalesce filing-suggestion scoring onto the next run-loop turn after a
  /// reload paints. Clears stale picks immediately on filter switches so a
  /// fast right-click never sees suggestions from the previous list.
  private func scheduleDeferredFilingSuggestions(pool: [SeptenaTask], inbox: [SeptenaTask]? = nil) {
    if filingSuggestionsFilter != filter {
      filingSuggestions = [:]
      filingSuggestionsFilter = filter
    }
    guard TaskRowFlags.filingSuggestionsEnabled else {
      filingSuggestionsPool = []
      filingSuggestionsInbox = nil
      filingSuggestionsDirty = false
      if !filingSuggestions.isEmpty { filingSuggestions = [:] }
      return
    }
    filingSuggestionsPool = pool
    filingSuggestionsInbox = inbox
    filingSuggestionsDirty = true
    filingSuggestionsGeneration &+= 1
    let gen = filingSuggestionsGeneration
    DispatchQueue.main.async { [weak self] in
      guard let self, self.filingSuggestionsGeneration == gen else { return }
      self.ensureFilingSuggestionsLoaded()
    }
  }

  /// Compute deferred filing suggestions on demand (context menu or ⌥⌘M) if
  /// the post-paint async pass has not run yet.
  private func ensureFilingSuggestionsLoaded() {
    guard filingSuggestionsDirty else { return }
    filingSuggestionsDirty = false
    let pool = filingSuggestionsPool
    let inbox = filingSuggestionsInbox
    filingSuggestionsPool = []
    filingSuggestionsInbox = nil
    refreshFilingSuggestions(pool: pool, inbox: inbox)
  }

  /// Per-row top filing pick, snapshotted each reload for the row's context
  /// menu ("Move to <list>"). The row draws no pill (#1672). The GATE is
  /// `TaskFilingSuggestions.capsuleTop`, shared with the SwiftUI list; `prime`
  /// keeps the model warm for the context menu's Move submenu on Area pages too.
  private func refreshFilingSuggestions(pool: [SeptenaTask], inbox: [SeptenaTask]? = nil) {
    guard TaskRowFlags.filingSuggestionsEnabled else {
      if !filingSuggestions.isEmpty { filingSuggestions = [:] }
      return
    }
    let structure = StructureCache.snapshot(in: context)
    TaskFilingSuggestions.prime(filter: filter, context: context,
                                engine: SuggestionEngine.shared,
                                projects: structure.projects, areas: structure.areas,
                                inbox: inbox)
    let childIds = Self.childProjectIds(in: structure.projects)
    var fresh: [String: SuggestionEngine.Suggestion] = [:]
    for task in pool {
      if let top = TaskFilingSuggestions.capsuleTop(for: task, filter: filter,
                                                    engine: SuggestionEngine.shared,
                                                    childProjectIds: childIds) {
        fresh[task.id] = top
      }
    }
    filingSuggestions = fresh
    filingSuggestionsFilter = filter
  }

  /// One-tap filing from the context menu — always the TOP pick.
  private func applyFilingSuggestion(taskID: String) {
    ensureFilingSuggestionsLoaded()
    guard let suggestion = filingSuggestions[taskID] else { return }
    applyFilingSuggestion(taskID: taskID, suggestion: suggestion)
  }

  /// File a task into one ranked pick — the AppKit twin of
  /// `TaskListView.applySuggestion`, same order and the same side effects.
  /// Both offers share it: the capsule passes its top pick, the context
  /// menu's "Suggested" section passes whichever row the user chose.
  private func applyFilingSuggestion(taskID: String,
                                     suggestion: SuggestionEngine.Suggestion) {
    guard let task = LocalCache.task(id: taskID, in: context)
    else { return }
    applyFilingSuggestions([(task, suggestion)])
  }

  /// ⌥⌘M — file every selected row into ITS OWN top pick, the keyboard twin of
  /// tapping each row's "→ Suggested" capsule. Rows the gate gave no pick are
  /// simply absent from `filingSuggestions`, so a mixed selection files what it
  /// can and leaves the rest alone — the shortcut is a no-op exactly when no
  /// capsule is on screen.
  func fileSuggestedSelection() {
    ensureFilingSuggestionsLoaded()
    applyFilingSuggestions(actionableSelection.compactMap { task in
      filingSuggestions[task.id].map { (task, $0) }
    })
  }

  /// One batch, one undo entry, one reload. Filing row-by-row through repeated
  /// `applyFilingSuggestion` would push N entries onto the SHARED undo stack
  /// (⌘Z would then un-file the batch a row at a time) and reload between each,
  /// which invalidates the `filingSuggestions` snapshot mid-loop.
  private func applyFilingSuggestions(
    _ picks: [(task: SeptenaTask, suggestion: SuggestionEngine.Suggestion)]
  ) {
    guard !picks.isEmpty else { return }
    noteInboxGesture(ids: picks.map(\.task.id))
    let before = picks.map { TaskUndo.FilingSnapshot($0.task) }
    for (task, suggestion) in picks {
      let wasInTriage = task.isInTriageBand
      // Implicit "not this": the user accepted THIS pick, so there is nothing
      // to reject — rejection only fires when they file somewhere else.
      // Clearing stops the engine re-offering a pick that has been acted on.
      SuggestionEngine.shared.clearSuggestion(for: task.id)
      switch suggestion.kind {
      case .area: mutator.moveToArea(id: task.id, area: suggestion.id)
      case .project: mutator.moveToProject(id: task.id, project: suggestion.id)
      }
      // Filing is engagement — clears the agent cue so the row leaves the Inbox.
      mutator.acknowledge(id: task.id)
      if filter == .today, wasInTriage { pendingPromoteFlash.insert(task.id) }
    }
    TaskUndo.recordMove(before: before, context: context, mutator: mutator)
    reload()
    playPendingPromoteFlashes()
  }

  /// Review (docs/REVIEW_SPEC.md §1, ADR 0094): three turns in one list —
  /// Your turn (Questions, Finished work, Faded), Agent’s turn (Working,
  /// Queued, Stopped), and Others & elsewhere (Waiting, Tracked). Tracked and
  /// Faded sit behind toggles that start closed. The AppKit twin of
  /// `TaskListView.reviewGroupRows`.
  private func reviewGroupRows(_ pool: [SeptenaTask]) -> [Row] {
    let byGroup = ReviewGroup.grouped(pool, answered: AgentAnswerHold.shared.heldTaskIDs)
    let needsYouGroups: [ReviewGroup] = [.questions, .finished, .failed]
    let faded = byGroup[.faded] ?? []
    let agentTurnGroups: [ReviewGroup] = [.working, .queued, .stopped]
    let othersTurnGroups: [ReviewGroup] = [.waiting, .tracked]
    let hasNeedsYou = needsYouGroups.contains { !(byGroup[$0]?.isEmpty ?? true) }
    let hasFaded = !faded.isEmpty
    let hasAgentTurn = agentTurnGroups.contains { !(byGroup[$0]?.isEmpty ?? true) }
    let hasOthersTurn = othersTurnGroups.contains { !(byGroup[$0]?.isEmpty ?? true) }

    let offers = LevelOffers.shared.offers

    var result: [Row] = []
    if hasNeedsYou || !offers.isEmpty || hasFaded || hasAgentTurn || hasOthersTurn {
      result.append(.header(id: "review-turn-yours",
                            title: RegistryReviewRow.turnYoursTitle,
                            icon: .titleOnly,
                            count: 0,
                            detail: nil))
    }

    if !hasNeedsYou && offers.isEmpty && (hasFaded || hasAgentTurn || hasOthersTurn) {
      result.append(.header(id: "review-clear-state",
                            title: RegistryReviewRow.clearStateTitle,
                            icon: .titleOnly,
                            count: 0,
                            detail: nil))
    } else {
      for group in needsYouGroups {
        guard let tasks = byGroup[group], !tasks.isEmpty else { continue }
        result.append(.header(id: "review-\(group.rawValue)",
                              title: group.group?.title ?? group.rawValue,
                              icon: .titleOnly,
                              count: tasks.count,
                              detail: group.group?.detail))
        result += tasks.map(taskRow)
      }
    }

    if !offers.isEmpty {
      result.append(.header(id: "review-level-offers",
                            title: RegistryAgentAccess.Offer.title,
                            icon: .titleOnly,
                            count: offers.count,
                            detail: RegistryAgentAccess.Offer.detail))
      result += offers.map { .levelOffer($0) }
    }

    if hasFaded {
      let expanded = UserDefaults.standard.bool(forKey: ReviewGroup.fadedExpandedKey)
      result.append(.fadedFooter(count: faded.count, expanded: expanded,
                                 detail: ReviewGroup.faded.group?.detail))
      if expanded { result += [.notice(TaskNotices.fadedPile)] + faded.map(taskRow) }
    }

    if hasAgentTurn {
      result.append(.header(id: "review-turn-agent",
                            title: RegistryReviewRow.turnAgentTitle,
                            icon: .titleOnly,
                            count: 0,
                            detail: nil))
      for group in agentTurnGroups {
        guard let tasks = byGroup[group], !tasks.isEmpty else { continue }
        result.append(.header(id: "review-\(group.rawValue)",
                              title: group.group?.title ?? group.rawValue,
                              icon: .titleOnly,
                              count: tasks.count,
                              detail: group.group?.detail))
        result += tasks.map(taskRow)
      }
    }

    if hasOthersTurn {
      result.append(.header(id: "review-turn-others",
                            title: RegistryReviewRow.turnOthersTitle,
                            icon: .titleOnly,
                            count: 0,
                            detail: nil))
      for group in othersTurnGroups {
        guard let tasks = byGroup[group], !tasks.isEmpty else { continue }
        result.append(.header(id: "review-\(group.rawValue)",
                              title: group.group?.title ?? group.rawValue,
                              icon: .titleOnly,
                              count: tasks.count,
                              detail: group.group?.detail))
        if group == .tracked {
          let expanded = UserDefaults.standard.bool(forKey: ReviewGroup.trackedExpandedKey)
          result.append(.trackedFooter(count: tasks.count, expanded: expanded))
          if expanded { result += tasks.map(taskRow) }
          continue
        }
        result += tasks.map(taskRow)
      }
    }

    return result
  }

  /// A row of Review ▸ Tracked (ADR 0066): its row menu is `task.tracked`.
  private func isTrackedRow(_ task: SeptenaTask) -> Bool {
    filter == .review && !task.isHeading && task.reviewGroup == .tracked
  }

  /// The Review group whose one row design this task draws in (every
  /// group but Faded, docs/REVIEW_SPEC.md §2, #854), nil for a
  /// task row.
  private func reviewRowGroup(_ task: SeptenaTask) -> ReviewGroup? {
    guard filter == .review, !task.isHeading, let group = task.reviewGroup,
          group != .faded else { return nil }
    return group
  }

  /// The grouped open list — reference implementation is TaskListView's
  /// `orderedFromGroupedOpen`: loose tasks, then each area (direct tasks,
  /// then its projects), then loose projects. Sidebar order throughout
  /// (StructureCache). Headers only appear above non-empty groups, and carry
  /// the same glyph + count as their sidebar row.
  // MARK: - Project/area page chrome (screen title, logged footer)

  /// The current project/area's id, when the list is scoped to one — the
  /// same value both the title row and the logged-footer state key key off.
  private var scopeId: String? {
    switch filter {
    case .project(let id), .area(let id): return id
    default: return nil
    }
  }

  /// The page's own big title — an area's emoji/dot or a project's
  /// completion ring, plus its name at a larger rung than an in-list group
  /// header. macOS windows have no automatic "large title" the way an iOS
  /// nav bar does, so this is what stands in for it, same as the SwiftUI
  /// destination screens.
  /// One standard component on EVERY page, not just project/area — the
  /// smart lists use the same symbols the sidebar rows do
  /// (`NavigationState.filterIcon`), so a page's title always matches the
  /// icon you clicked in the sidebar to get there.
  private func screenTitleRow() -> Row? {
    let snapshot = StructureCache.snapshot(in: context)
    switch filter {
    case .today:
      return .screenTitle(title: TaskFilter.today.title,
                          icon: .symbol("sun.max.fill"))
    case .triage:
      return .screenTitle(title: TaskFilter.triage.title,
                          icon: .symbol("tray"))
    case .review:
      return .screenTitle(title: TaskFilter.review.title,
                          icon: .symbol("eye"))
    case .upcoming:
      return .screenTitle(title: TaskFilter.upcoming.title,
                          icon: .symbol("calendar"))
    case .repeating:
      return .screenTitle(title: TaskFilter.repeating.title,
                          icon: .symbol("arrow.clockwise"))
    case .unscheduled:
      return .screenTitle(title: TaskFilter.unscheduled.title,
                          icon: .symbol("rectangle.stack.fill"))
    case .starred:
      return .screenTitle(title: TaskFilter.starred.title,
                          icon: .symbol("star.fill"))
    case .logbook:
      return .screenTitle(title: TaskFilter.logbook.title,
                          icon: .symbol("checkmark"))
    case .faded:
      return .screenTitle(title: TaskFilter.faded.title,
                          icon: .symbol("circle.dashed"))
    case .recentlyDeleted:
      return .screenTitle(title: TaskFilter.recentlyDeleted.title,
                          icon: .symbol("trash"))
    case .project(let id):
      guard let project = snapshot.projects.first(where: { $0.id == id }) else { return nil }
      return .screenTitle(title: project.title,
                          icon: .project(ProjectGlyph(project, ratios: projectProgress())),
                          share: project.share)
    case .area(let id):
      guard let area = snapshot.areas.first(where: { $0.id == id }) else { return nil }
      return .screenTitle(title: area.title, icon: area.emoji.map(GroupIcon.emoji) ?? .areaDot)
    }
  }

  /// The notes row (plus any open proposal card directly above it) under a
  /// project's or area's title — always one click away (ADR 0012).
  private func containerNotesRows() -> [Row] {
    let snapshot = StructureCache.snapshot(in: context)
    switch filter {
    case .project(let id):
      guard let project = snapshot.projects.first(where: { $0.id == id }) else { return [] }
      let text = project.notes ?? ""
      var out: [Row] = []
      if let proposal = project.notesProposal {
        out.append(.notesProposal(isArea: false, id: id, currentNotes: text, proposal: proposal))
      }
      out.append(.containerNotes(isArea: false, id: id, text: text))
      return out
    case .area(let id):
      guard let area = snapshot.areas.first(where: { $0.id == id }) else { return [] }
      let text = area.context ?? ""
      var out: [Row] = []
      if let proposal = area.notesProposal {
        out.append(.notesProposal(isArea: true, id: id, currentNotes: text, proposal: proposal))
      }
      out.append(.containerNotes(isArea: true, id: id, text: text))
      return out
    default:
      return []
    }
  }

  /// Show more / Show less under the notes.
  private func toggleNotesFold(id: String) {
    if unfoldedNotes.remove(id) == nil { unfoldedNotes.insert(id) }
    guard let row = rows.firstIndex(where: {
      if case .containerNotes(_, id, _) = $0 { return true }
      return false
    }) else { return }
    tableView.reloadData(forRowIndexes: [row], columnIndexes: [0])
    NSAnimationContext.runAnimationGroup { ctx in
      ctx.duration = KitMotion.composerAnimationDuration
      tableView.noteHeightOfRows(withIndexesChanged: [row])
    }
  }

  /// Opens the notes editor anchored to the notes row; closing it saves
  /// through the same mutators the SwiftUI project and area pages use.
  private func editContainerNotes(isArea: Bool, id: String, text: String, anchor: NSView) {
    KitContainerNotesPopover.present(
      isArea: isArea,
      notes: text,
      relativeTo: anchor
    ) { [weak self] newText in
      let value: String? = newText.isEmpty ? nil : newText
      Task { @MainActor in
        do {
          if isArea {
            try await SeptenaServices.shared.areasMutator.setContext(id: id, context: value)
          } else {
            try await SeptenaServices.shared.projectsMutator.setNotes(id: id, notes: value, from: text)
          }
        } catch {
          SeptenaLog.error("[notes] save failed for \(isArea ? "area" : "project") \(id)", error)
        }
        self?.reload()
      }
    }
  }

  private func acceptContainerNotesProposal(isArea: Bool, id: String, currentNotes: String, proposal: NotesProposal) {
    let before: String? = currentNotes.isEmpty ? nil : currentNotes
    let merged = ContainerNotes.replacingBrief(in: before, with: proposal.body)
    let after: String? = merged.isEmpty ? nil : merged
    if isArea {
      TaskUndo.recordAreaProposalDecision(
        id: id, accepted: true, beforeNotes: before, afterNotes: after,
        proposal: proposal, areas: SeptenaServices.shared.areasMutator)
    } else {
      TaskUndo.recordProjectProposalDecision(
        id: id, accepted: true, beforeNotes: before, afterNotes: after,
        proposal: proposal, projects: SeptenaServices.shared.projectsMutator)
    }
    Task { @MainActor in
      do {
        if isArea {
          try await SeptenaServices.shared.areasMutator.acceptNotesProposal(id: id)
        } else {
          try await SeptenaServices.shared.projectsMutator.acceptNotesProposal(id: id)
        }
      } catch {
        SeptenaLog.error("[notes] accept proposal failed for \(isArea ? "area" : "project") \(id)", error)
      }
      self.reload()
    }
  }

  private func rejectContainerNotesProposal(isArea: Bool, id: String, currentNotes: String, proposal: NotesProposal) {
    let current: String? = currentNotes.isEmpty ? nil : currentNotes
    if isArea {
      TaskUndo.recordAreaProposalDecision(
        id: id, accepted: false, beforeNotes: current, afterNotes: current,
        proposal: proposal, areas: SeptenaServices.shared.areasMutator)
    } else {
      TaskUndo.recordProjectProposalDecision(
        id: id, accepted: false, beforeNotes: current, afterNotes: current,
        proposal: proposal, projects: SeptenaServices.shared.projectsMutator)
    }
    Task { @MainActor in
      do {
        if isArea {
          try await SeptenaServices.shared.areasMutator.rejectNotesProposal(id: id)
        } else {
          try await SeptenaServices.shared.projectsMutator.rejectNotesProposal(id: id)
        }
      } catch {
        SeptenaLog.error("[notes] reject proposal failed for \(isArea ? "area" : "project") \(id)", error)
      }
      self.reload()
    }
  }

  private func showContainerNotesHistory(isArea: Bool, id: String) {
    let snapshot = StructureCache.snapshot(in: context)
    let title: String
    let currentNotes: String
    if isArea {
      let area = snapshot.areas.first(where: { $0.id == id })
      title = area?.title ?? ""
      currentNotes = area?.context ?? ""
    } else {
      let project = snapshot.projects.first(where: { $0.id == id })
      title = project?.title ?? ""
      currentNotes = project?.notes ?? ""
    }
    KitNotesHistorySheet.present(
      container: isArea ? .area : .project,
      id: id,
      title: title,
      currentNotes: currentNotes,
      from: self
    ) { [weak self] restored in
      let before: String? = currentNotes.isEmpty ? nil : currentNotes
      let after: String? = restored.isEmpty ? nil : restored
      if isArea {
        TaskUndo.recordAreaNotesRestore(id: id, before: before, after: after,
                                        areas: SeptenaServices.shared.areasMutator)
      } else {
        TaskUndo.recordProjectNotesRestore(id: id, before: before, after: after,
                                           projects: SeptenaServices.shared.projectsMutator)
      }
      Task { @MainActor in
        do {
          if isArea {
            try await SeptenaServices.shared.areasMutator.setContext(id: id, context: after)
          } else {
            try await SeptenaServices.shared.projectsMutator.setNotes(id: id, notes: after)
          }
        } catch {
          SeptenaLog.error("[notes] restore failed for \(isArea ? "area" : "project") \(id)", error)
        }
        self?.reload()
      }
    }
  }

  /// Same UserDefaults key AND encoding `TaskListView`'s
  /// `scopeLoggedExpandedData` (`@AppStorage`-backed `Data` holding a
  /// JSON `Set<String>` of expanded project/area ids) uses — sharing it
  /// means expand/collapse state agrees between this shell and the classic
  /// SwiftUI window instead of drifting into two independent trackers.
  private static let loggedExpandedKey = "septena.tasks.projectLoggedExpanded"

  private func loggedExpandedIds() -> Set<String> {
    guard let data = UserDefaults.standard.data(forKey: Self.loggedExpandedKey) else { return [] }
    return AppStorageStringSetCache.decode(data)
  }

  /// Project detail partitioned by heading — mirrors
  /// `TaskListView.projectGroupedRows`: the un-headed block first, then each
  /// heading as a divider followed by its member tasks. Tasks whose
  /// `heading` points at a since-deleted divider fall back into the
  /// un-headed block. Headings come from `LocalCache.headings(inProject:)`
  /// (they are excluded from every `tasks(in:filter:)` read).
  private func projectGrouped(open: [SeptenaTask], pool: [SeptenaTask], projectId: String) -> [Row] {
    let headings = LocalCache.headings(inProject: projectId, in: context)
    let headingIds = Set(headings.map(\.id))
    let unheaded = open.filter { task in
      guard let h = task.heading else { return true }
      return !headingIds.contains(h)
    }
    var result: [Row] = unheaded.map(taskRow)
    // A Checklist hides a heading whose rows are all checked (core
    // `projectChecklist` groups); the heading row stays. Reuse `pool` (already
    // fetched for `.project(projectId)`) instead of querying SwiftData twice.
    let activeHeadings = checklistMode(projectId) == nil ? nil
      : ProjectChecklist.layout(rows: headings + pool)
        .map { Set($0.groups.map(\.id)) }
    for heading in headings where activeHeadings?.contains(heading.id) ?? true {
      result.append(.task(heading, suggestion: nil))
      let members = open.filter { $0.heading == heading.id }
      result.append(contentsOf: members.map(taskRow))
    }
    return result
  }

  private func checklistMode(_ project: String) -> ProjectChecklistMode? {
    StructureCache.project(id: project, in: context)?.checklistMode
  }

  /// A Checklist's one Checked group after the active rows, built from status
  /// (#860): the list's standard header and task rows. The header folds, per
  /// project, like the SwiftUI list's (#1061).
  private func checklistCheckedRows(pool: [SeptenaTask], projectId: String) -> [Row] {
    guard checklistMode(projectId) != nil else { return [] }
    let checked = pool.filter { $0.status == .checklistChecked }
    guard !checked.isEmpty else { return [] }
    let fold = headerFold("checklist-checked:\(projectId)")
    return [.header(id: "checklist-checked", title: RegistrySurfaces.checklistChecked,
                    icon: .symbol("checkmark.circle"), count: checked.count, fold: fold)]
      + (fold.collapsed ? [] : checked.map(taskRow))
  }

  /// Folded group headers, by `HeaderFold.key`. Session state, like the
  /// SwiftUI list's `checklistCheckedCollapsed`.
  private var collapsedHeaderFolds: Set<String> = []

  private func headerFold(_ key: String) -> HeaderFold {
    HeaderFold(key: key, collapsed: collapsedHeaderFolds.contains(key))
  }

  private func toggleHeaderFold(_ key: String) {
    commitOpenEdits()
    if collapsedHeaderFolds.contains(key) {
      collapsedHeaderFolds.remove(key)
    } else {
      collapsedHeaderFolds.insert(key)
    }
    reload()
  }

  /// Things-style footer: "Show N logged items" / collapsed by default,
  /// expanding into the completed tasks for this page. Matches
  /// `TaskListView.scopeLoggedSection` exactly (same copy, same sort —
  /// newest-completed-first).
  private func loggedFooterRows(completed: [SeptenaTask]) -> [Row] {
    guard let key = loggedScopeKey, !completed.isEmpty else { return [] }
    let expanded = loggedIsExpanded(key)
    var rows: [Row] = [.loggedFooter(count: completed.count, expanded: expanded)]
    if expanded {
      rows.append(contentsOf: completed.map(taskRow))
    }
    return rows
  }

  /// Today's entry in the shared expanded-set. Its MEMBERSHIP MEANS
  /// COLLAPSED, the inverse of a project/area id: Today's footer exists only
  /// while Settings ▸ Tasks ▸ Today ▸ Show completed tasks is on, and that
  /// setting promises the rows are shown, so they start open. The name says
  /// so, and can't collide with a project or area id in the same set.
  private static let todayLoggedCollapsedKey = "today-collapsed"

  /// The footer's key in the expanded-set: the project/area id, or Today's
  /// inverted key. Nil on every other page (no footer).
  private var loggedScopeKey: String? {
    if filter == .today { return Self.todayLoggedCollapsedKey }
    return scopeId
  }

  private func loggedIsExpanded(_ key: String) -> Bool {
    let member = loggedExpandedIds().contains(key)
    return key == Self.todayLoggedCollapsedKey ? !member : member
  }

  /// Today's logged block: what was finished (or cancelled) today, newest
  /// first — the same set the Septena Today drawer's "Done" section shows
  /// (`TasksDestinationView.reload`).
  private func todayLoggedRows() -> [Row] {
    let today = SeptenaDate.today
    let done = LocalCache.tasksCompleted(onDay: today, in: context)
      .sorted { ($0.completedAt ?? "") > ($1.completedAt ?? "") }
    return loggedFooterRows(completed: done)
  }

  func toggleLoggedExpanded() {
    guard let scopeId = loggedScopeKey else { return }
    var ids = loggedExpandedIds()
    if ids.contains(scopeId) { ids.remove(scopeId) } else { ids.insert(scopeId) }
    UserDefaults.standard.set((try? JSONEncoder().encode(ids)) ?? Data(),
                              forKey: Self.loggedExpandedKey)
    // Hard reload, not the diffed animated path: this can insert/remove a
    // whole BLOCK of rows below the footer in one go, and an instant
    // reveal/collapse reads as correct disclosure behavior on its own —
    // no need to fight the diff machinery for what's an infrequent toggle.
    reload(animated: false)
  }

  private static let fadedCollapsedKey = "septena.tasks.projectFadedCollapsed"

  private func fadedCollapsedIds() -> Set<String> {
    guard let data = UserDefaults.standard.data(forKey: Self.fadedCollapsedKey) else { return [] }
    return (try? JSONDecoder().decode(Set<String>.self, from: data)) ?? []
  }

  /// Collapsible faded-tasks section for projects & areas. Starts expanded
  /// (mirrors Today's completed footer); clicking folds or unfolds per list.
  private func fadedFooterRows(faded: [SeptenaTask]) -> [Row] {
    guard let key = scopeId, !faded.isEmpty else { return [] }
    let expanded = !fadedCollapsedIds().contains(key)
    var rows: [Row] = [.fadedFooter(count: faded.count, expanded: expanded)]
    if expanded {
      rows.append(contentsOf: faded.map(taskRow))
    }
    return rows
  }

  /// Folds or unfolds Review ▸ Tracked (device-local, starts closed).
  func toggleTrackedExpanded() {
    let defaults = UserDefaults.standard
    defaults.set(!defaults.bool(forKey: ReviewGroup.trackedExpandedKey), forKey: ReviewGroup.trackedExpandedKey)
    reload(animated: false)
  }

  func toggleFadedExpanded() {
    if filter == .review {
      let defaults = UserDefaults.standard
      defaults.set(!defaults.bool(forKey: ReviewGroup.fadedExpandedKey), forKey: ReviewGroup.fadedExpandedKey)
      reload(animated: false)
      return
    }
    guard let key = scopeId else { return }
    var ids = fadedCollapsedIds()
    if ids.contains(key) { ids.remove(key) } else { ids.insert(key) }
    UserDefaults.standard.set((try? JSONEncoder().encode(ids)) ?? Data(),
                              forKey: Self.fadedCollapsedKey)
    reload(animated: false)
  }

  private func groupedByList(_ pool: [SeptenaTask]) -> [Row] {
    let snapshot = StructureCache.snapshot(in: context)
    let byProject = Dictionary(grouping: pool.filter { $0.project != nil },
                               by: { $0.project! })
    let byArea = Dictionary(grouping: pool.filter { $0.project == nil && $0.area != nil },
                            by: { $0.area! })
    let loose = pool.filter(\.isUnfiled)
    let progress = projectProgress()

    // Loose rows keep their chips: an agent proposal can name a project while
    // still sitting in the ungrouped band.
    var result: [Row] = loose.map(taskRow)
    func appendProject(_ project: Project) {
      guard let tasks = byProject[project.id], !tasks.isEmpty else { return }
      result.append(.header(id: "p-\(project.id)", title: project.title,
                            icon: .project(ProjectGlyph(project, ratios: progress)),
                            count: tasks.count))
      result.append(contentsOf: tasks.map(taskRow))
    }
    for area in snapshot.areas {
      if let direct = byArea[area.id], !direct.isEmpty {
        result.append(.header(id: "a-\(area.id)", title: area.title,
                              icon: area.emoji.map(GroupIcon.emoji) ?? .areaDot,
                              count: direct.count))
        result.append(contentsOf: direct.map(taskRow))
      }
      for project in snapshot.projects where project.area == area.id {
        appendProject(project)
      }
    }
    for project in snapshot.projects where project.area == nil {
      appendProject(project)
    }
    return result
  }

  /// Completion ratio per project — done / (done + open), matching the
  /// sidebar's ring. Cancelled rows don't count either way.
  private func projectProgress() -> [String: Double] {
    // Keep this aggregate at the entity layer: the AppKit list asks for it on
    // every grouped refresh, and allocating one DTO per live task here is
    // unnecessary work.
    LocalCache.projectCompletionRatios(in: context)
  }

  /// Animated structural diff: rows keep identity by `key`, so completes fade
  /// out where they sit, arrivals slide in, and everything else stays put.
  /// Falls back to a hard reload for filter switches / first population, and
  /// collapses to an instant swap under Reduce Motion.
  /// `preserving` are rows whose cell holds a live editor: they are never
  /// re-rendered here, and their presence forces the diff path even when a
  /// hard reload was asked for — `reloadData()` would tear the editor down
  /// mid-keystroke. Under Reduce Motion that diff runs without animation.
  private func apply(_ new: [Row], animated: Bool, preserving: Set<String> = [],
                     preserveInboxHeader: Bool = false) {
    let old = rows
    rows = new

    let diffable = !old.isEmpty && (animated && !KitMotion.reduce || !preserving.isEmpty || preserveInboxHeader)
    guard diffable else {
      tableView.reloadData()
      return
    }
    let moving = animated && !KitMotion.reduce
    let removeAnimation: NSTableView.AnimationOptions = moving ? KitMotion.removeRows : []
    let insertAnimation: NSTableView.AnimationOptions = moving ? KitMotion.insertRows : []
    func isPreserved(_ index: Int) -> Bool {
      if preserveInboxHeader, case .header(let id, _, _, _, _, _) = new[index], id == "inbox" {
        return true
      }
      guard let id = new[index].task?.id else { return false }
      return preserving.contains(id)
    }

    let oldKeys = old.map(\.key)
    let newKeys = new.map(\.key)
    if oldKeys == newKeys {
      var changed = IndexSet()
      for index in new.indices where new[index] != old[index] && !isPreserved(index) {
        changed.insert(index)
      }
      if !changed.isEmpty {
        // Heights are CACHED: `reloadData(forRowIndexes:)` re-renders a cell
        // but never re-asks `heightOfRow`, so a row that just gained (or lost)
        // its context subtitle would draw two lines in a one-line slot and
        // clip. Invalidate first, then re-render.
        // A height that changes on a live update (a header detail or a
        // task's subtitle that arrives with the first pull after launch)
        // slides the rows below it. Outside an animation group they jumped.
        // Reduce Motion keeps the instant change.
        if moving {
          NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = KitMotion.composerDuration
            tableView.noteHeightOfRows(withIndexesChanged: changed)
          }
        } else {
          tableView.noteHeightOfRows(withIndexesChanged: changed)
        }
        tableView.reloadData(forRowIndexes: changed, columnIndexes: [0])
      }
      return
    }

    // Plain difference — deliberately NOT the move-inferring variant
    // (`inferringMoves`; see the appkit-inferring-moves lint rule). An inferred
    // move's `associatedWith` offset is in the ORIGINAL array's coordinate
    // space, but NSTableView applies a begin/endUpdates batch INCREMENTALLY
    // (each call relative to the state the preceding calls left behind), so by
    // the time the move ran its source index had already been shifted by the
    // removes before it — `moveRow` then picked up whatever row had slid into
    // that slot. Moving a task between Today's list groups reproduced it
    // exactly: the group header got moved instead of the task, so the task
    // appeared under the wrong heading and looked duplicated. A plain
    // remove+insert is what NSTableView's incremental batch is defined for
    // (and reads better here anyway — a row changing groups should leave and
    // arrive, not glide).
    // A row whose leave exit already ran is invisible: its removal only
    // closes the gap (docs/TASK_LEAVE_MOTION_SPEC.md §9), with no fade of
    // its own, and with no animation at all under Reduce Motion.
    let exitedRemoveAnimation: NSTableView.AnimationOptions = moving ? [.slideUp] : []
    tableView.beginUpdates()
    for change in newKeys.difference(from: oldKeys) {
      switch change {
      case .remove(let offset, _, _):
        let exited = old.indices.contains(offset)
          && (old[offset].task.map { exitedLeaveIDs.contains($0.id) } == true
              || exitedHeaderKeys.contains(old[offset].key))
        tableView.removeRows(at: [offset],
                             withAnimation: exited ? exitedRemoveAnimation : removeAnimation)
      case .insert(let offset, _, _):
        tableView.insertRows(at: [offset], withAnimation: insertAnimation)
      }
    }
    // Surviving rows whose content changed (rename, date, today flag). Their
    // heights join THIS batch: noted after `endUpdates`, they started a second
    // row animation on top of the first (a header's count or ring changes with
    // every completion), and the rows no longer moved as one.
    let oldByKey = Dictionary(old.map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
    var changed = IndexSet()
    for index in new.indices where !isPreserved(index) {
      if let previous = oldByKey[new[index].key], previous != new[index] {
        changed.insert(index)
      }
    }
    // Same cached-height rule as the equal-keys path above.
    if !changed.isEmpty { tableView.noteHeightOfRows(withIndexesChanged: changed) }
    tableView.endUpdates()
    // The insert/remove/move above can change which SURVIVING rows are now
    // first/last in their card — refresh every on-screen row's geometry
    // directly rather than relying on the content-diff below, which only
    // catches a row whose own `Row` value changed (see the doc comment on
    // `refreshCardGeometry`).
    refreshCardGeometry()
    if !changed.isEmpty {
      tableView.reloadData(forRowIndexes: changed, columnIndexes: [0])
    }
  }

  /// Whether a row command has anything to act on — drives menu enablement.
  var hasActionableSelection: Bool { !actionableSelection.isEmpty }
  /// Exactly one task row is selected: the inspector has one subject.
  var hasSingleActionableSelection: Bool { actionableSelection.count == 1 }
  /// One open task is selected: Waiting On… has a subject.
  var hasSingleOpenSelection: Bool {
    actionableSelection.count == 1 && actionableSelection[0].status == .open
  }
  /// A selected task waits on someone: Got It Back has a subject.
  var hasWaitingSelection: Bool { actionableSelection.contains(where: \.isWaiting) }

  /// The selected Get started steps. They take Return (open), ⌘K (tick) and
  /// their own context menu; no task command sees them.
  private var selectedNoticeSteps: [TaskNoticeStep] {
    tableView.selectedRowIndexes.compactMap { row in
      rows.indices.contains(row) ? rows[row].noticeStep : nil
    }
  }

  /// The selected standalone notices that a ⌘K can dismiss.
  private var selectedDismissibleNotices: [TaskNotice] {
    tableView.selectedRowIndexes.compactMap { row in
      guard rows.indices.contains(row), let notice = rows[row].standaloneNotice,
            notice.dismissible else { return nil }
      return notice
    }
  }

  /// ⌘K and Task ▸ Complete have a target: a task, a Get started step, or a
  /// dismissible notice.
  var hasCompletableSelection: Bool {
    hasActionableSelection || !selectedNoticeSteps.isEmpty || !selectedDismissibleNotices.isEmpty
  }

  /// Task ▸ Complete's title for the selection: Check / Uncheck when every
  /// selected row is a Checklist item (#1061), else nil (the registry's).
  var completeToggleTitle: String? {
    ProjectChecklist.toggleTitle(for: actionableSelection, mutator: mutator)
  }

  /// Copy the selection's titles — one per line. Reached through Edit ▸ Copy
  /// (the table implements `copy(_:)`, so the standard menu item finds it on
  /// the responder chain).
  func copySelection() {
    let titles = actionableSelection.map(\.title)
    guard !titles.isEmpty else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(titles.joined(separator: "\n"), forType: .string)
  }

  /// Paste (⌘V) — one task per non-blank line of the clipboard's text, filed
  /// exactly where ⌘N would file it. Reached through Edit ▸ Paste (the table
  /// implements `paste(_:)`, so the standard menu item finds it on the
  /// responder chain), the mirror of `copySelection` above.
  func pasteTasks() {
    guard let text = NSPasteboard.general.string(forType: .string),
          let context = creationContext() else {
      NSSound.beep()
      return
    }
    let titles = text
      .components(separatedBy: .newlines)
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    guard !titles.isEmpty else {
      NSSound.beep()
      return
    }
    // Reversed: `create` inserts at the top of its group (TaskOrder's
    // insert-at-top, the same placement ⌘N gets), so laying the lines down
    // back-to-front is what leaves the pasted block in reading order.
    var created: [String] = []
    for title in titles.reversed() {
      let task = mutator.create(title: title, area: context.area, project: context.project,
                                scheduled: context.scheduled, today: context.today,
                                atBottom: false)
      created.append(task.id)
    }
    // Re-create rather than un-purge on redo: a purge is a real delete, so
    // there is no row left to restore.
    let mutator = self.mutator
    recordCreateUndo(name: String(localized: "Paste Tasks", comment: "SeptenaKit: undo action"),
                     ids: created,
                     rebuild: {
                       titles.reversed().map { title in
                         mutator.create(title: title, area: context.area,
                                        project: context.project,
                                        scheduled: context.scheduled, today: context.today,
                                        atBottom: false).id
                       }
                     })
    reload()
    // Select what just landed, so ⌘K / move / delete act on the paste.
    let ids = Set(created)
    let indexes = IndexSet(rows.indices.filter {
      guard let id = rows[$0].task?.id else { return false }
      return ids.contains(id)
    })
    if !indexes.isEmpty {
      tableView.selectRowIndexes(indexes, byExtendingSelection: false)
      tableView.scrollRowToVisible(indexes.first!)
    }
  }

  /// Paste is offered only where a new task can actually land, and only when
  /// the clipboard holds text — drives Edit ▸ Paste enablement.
  var canPasteTasks: Bool {
    guard creationContext() != nil,
          let text = NSPasteboard.general.string(forType: .string)
    else { return false }
    return text.contains { !$0.isWhitespace }
  }

  func duplicateSelection() {
    let originals = actionableSelection
    guard !originals.isEmpty else { return }
    let mutator = self.mutator
    let ids = originals.map { mutator.duplicate($0).id }
    reload()
    recordCreateUndo(name: String(localized: "Duplicate Task",
                                  comment: "SeptenaKit: undo action"),
                     ids: ids,
                     rebuild: { originals.map { mutator.duplicate($0).id } })
  }

  /// File the selection. `nil` area+project is the loose "Inbox" case.
  func move(to destination: KitMoveMenu.Destination) {
    move(to: destination, taskIDs: actionableSelection.map(\.id))
  }

  private func move(to destination: KitMoveMenu.Destination, taskIDs: [String]) {
    let liveByID = Dictionary(LocalCache.liveTasks(ids: taskIDs, in: context).map { ($0.id, $0) },
                              uniquingKeysWith: { current, _ in current })
    // A task already filed at `destination` is a no-op: no write and no undo
    // step (⌘Z must not "undo" nothing and skip the real action behind it).
    let selection = taskIDs.compactMap { liveByID[$0] }.filter { task in
      switch destination {
      case .none: return task.area != nil || task.project != nil
      case .area(let areaId): return task.project != nil || task.area != areaId
      case .project(let projectId): return task.project != projectId
      }
    }
    guard !selection.isEmpty else { return }
    switch destination {
    case .none:
      cancelInboxZeroMotion()
    case .area, .project:
      noteInboxGesture(ids: selection.map(\.id))
    }
    // Captured before mutating, so undo can restore each task's exact prior
    // filing, including a heading. A batch move can start from several
    // different lists at once.
    let previous = selection.map(TaskUndo.FilingSnapshot.init)

    func apply(_ destination: KitMoveMenu.Destination, id: String) {
      switch destination {
      case .none:
        mutator.moveToList(id: id, area: nil, project: nil)
      case .area(let areaId):
        mutator.moveToList(id: id, area: areaId, project: nil)
      case .project(let projectId):
        mutator.moveToList(id: id, area: nil, project: projectId)
      }
    }

    // The moved rows lift off the list toward their new place (spec §4).
    leaveLedger.tag(previous.map(\.id))
    isApplyingMove = true
    for entry in previous {
      apply(destination, id: entry.id)
      mutator.acknowledge(id: entry.id)
    }
    isApplyingMove = false
    // An open composer's List pill names the new home right away.
    for entry in previous { refreshComposerRow(taskId: entry.id) }
    // Redo is re-read from the store (`recordMove`), so the undo closures
    // hold only the mutator and outlive this window.
    TaskUndo.recordMove(before: previous, context: context, mutator: mutator)
    // The toast's Undo reverses through the same stack entry (the ticket), so
    // it and ⌘Z can never both fire — the SwiftUI row menu's contract.
    let ticket = TaskUndoTicket()
    let structure = StructureCache.snapshot(in: context)
    let destinationName: String = switch destination {
    case .none: TaskFilter.triage.title
    case .area(let areaId): structure.areas.first { $0.id == areaId }?.title ?? TaskFilter.triage.title
    case .project(let projectId): structure.projects.first { $0.id == projectId }?.title ?? TaskFilter.triage.title
    }
    toastStore.show(RegistryToasts.movedBulk(count: selection.count, destination: destinationName)) { [weak self, mutator] in
      ticket.undo { TaskUndo.restore(previous, using: mutator) }
      self?.reload()
    }
    // Each mutator posts synchronously, but `isApplyingMove` held every
    // intermediate reload back, so this is ONE diff against the final rows:
    // the moved rows animate out instead of the page blinking. The
    // selection falls to the next task by id (see `reload`).
    reload()
  }

  /// ⌘M / ⌘⇧M — the type-to-filter Move picker (`SeptenaKitMovePicker`), the
  /// AppKit counterpart of SwiftUI's `MovePickerSheet`. Built once, reused —
  /// it re-reads structure fresh on every `show`.
  private lazy var movePicker = SeptenaKitMovePicker { [weak self] destination in
    guard let self else { return }
    let taskIDs = self.pendingMoveIDs
    self.pendingMoveIDs = []
    self.move(to: destination, taskIDs: taskIDs)
  }

  /// Exact destination for the picker's checkmark — project if filed there,
  /// otherwise the area, otherwise Inbox.
  private func currentMoveDestination(for task: SeptenaTask) -> KitMoveMenu.Destination? {
    if let project = task.project { return .project(project) }
    if let area = task.area { return .area(area) }
    return KitMoveMenu.Destination.none
  }

  /// `anchor` is the view the picker should hang off when exactly one row is
  /// moving — the row itself by default, or the composer's List pill when the
  /// pill asked. A multi-selection has no single row to point at, so it falls
  /// back to the centered command panel (SeptenaKitSurface.swift, Tier 2).
  func presentMoveMenu(anchor: KitSurfaceAnchor? = nil) {
    commitComposerTextIfOpen()
    let selection = actionableSelection
    guard !selection.isEmpty else { return }
    let single = selection.count == 1
    let title = single
      ? RegistryActions.title(.taskMove, .short)
      : String(localized: "Move \(selection.count) Tasks",
               comment: "SeptenaKit: Move picker title (plural)")
    let current = single ? currentMoveDestination(for: selection[0]) : nil
    pendingMoveIDs = selection.map(\.id)
    movePicker.show(current: current, title: title,
                    anchor: single ? (anchor ?? selectedRowAnchor ?? .window) : .window)
  }

  /// The focused row's rect, for a Tier 1 surface to anchor to.
  private var selectedRowAnchor: KitSurfaceAnchor? {
    guard tableView.selectedRow >= 0 else { return nil }
    return .rect(tableView.rect(ofRow: tableView.selectedRow), tableView)
  }

  /// Open the Reminder popover (⌥⌘R) for the current selection, anchored to
  /// the row or composer pill. Progressive disclosure — only sets/clears the
  /// reminder without altering the task's `scheduled` date.
  func presentReminderPopover(anchor: KitSurfaceAnchor? = nil) {
    commitComposerTextIfOpen()
    let selection = actionableSelection
    guard !selection.isEmpty else { NSSound.beep(); return }
    guard case .rect(let rect, let host)? = anchor ?? selectedRowAnchor else {
      NSSound.beep()
      return
    }
    let initial = selection.count == 1 ? selection[0].reminder : nil
    let anyHasReminder = selection.contains { $0.reminder != nil }
    SeptenaKitReminderPopover.present(
      initial: initial,
      anyHasReminder: anyHasReminder,
      relativeTo: rect,
      of: host
    ) { [weak self] reminder in
      guard let self else { return }
      let before = selection.map(self.scheduleSnapshot)
      for task in selection {
        self.mutator.setReminder(id: task.id, reminder: reminder)
        self.refreshComposerRow(taskId: task.id)
      }
      self.reload()
      self.recordScheduleUndo(name: String(localized: "Change Reminder",
                                           comment: "SeptenaKit: undo action"),
                              before: before)
      self.onStoreChanged?()
    }
  }

  /// Waiting On… (docs/REVIEW_SPEC.md §6) for the one selected open task,
  /// anchored to its row (or to `anchor`). `task` names a task the list may
  /// not have selected (the inspector).
  func presentWaitingPopover(anchor: KitSurfaceAnchor? = nil, task named: SeptenaTask? = nil) {
    commitComposerTextIfOpen()
    guard let task = named ?? (hasSingleOpenSelection ? actionableSelection.first : nil) else {
      NSSound.beep()
      return
    }
    guard case .rect(let rect, let host)? = anchor ?? selectedRowAnchor else {
      NSSound.beep()
      return
    }
    SeptenaKitWaitingPopover.present(task: task, relativeTo: rect, of: host) { [weak self] name, checkBack in
      guard let self else { return }
      let live = LocalCache.task(id: task.id, in: self.context) ?? task
      let day = SeptenaDate.format(checkBack)
      let scheduled: Date?? = day == live.scheduled ? nil : .some(checkBack)
      TaskUndo.setWaiting(id: task.id, on: name, scheduled: scheduled,
                          context: self.context, mutator: self.mutator)
      self.refreshComposerRow(taskId: task.id)
      self.reload()
    }
  }

  /// Got It Back (docs/REVIEW_SPEC.md §6) on the selected waiting tasks, or
  /// on `ids` when given. The tasks stay open where they are.
  func gotItBackSelection(ids: [String]? = nil) {
    let targets = ids ?? actionableSelection.map(\.id)
    TaskUndo.gotItBack(ids: targets, context: context, mutator: mutator)
    for id in targets { refreshComposerRow(taskId: id) }
    reload()
  }

  /// Open the type-to-filter/assign/create Tag popover (`⇧⌘T`) for the current
  /// selection (single or multi-select), anchored to the row or composer pill.
  func presentTagPopover(anchor: KitSurfaceAnchor? = nil) {
    commitComposerTextIfOpen()
    let selection = actionableSelection
    guard !selection.isEmpty else { NSSound.beep(); return }
    guard case .rect(let rect, let host)? = anchor ?? selectedRowAnchor else {
      NSSound.beep()
      return
    }
    let ids = selection.map(\.id)
    SeptenaKitTagPopover.present(
      taskIDs: ids,
      relativeTo: rect,
      of: host
    ) { [weak self] in
      guard let self else { return }
      for id in ids { self.refreshComposerRow(taskId: id) }
      self.reload()
    }
  }

  /// Add Reference for the selected row, anchored to it.
  func presentAddReference() {
    commitComposerTextIfOpen()
    guard TaskRefActions.canAdd, let task = actionableSelection.first,
          case .rect(let rect, let host)? = selectedRowAnchor else {
      NSSound.beep()
      return
    }
    SeptenaKitAddReferencePopover.present(taskID: task.id, relativeTo: rect, of: host)
  }

  private func toggleTagFilter(_ tagID: String) {
    if activeTagFilterIDs.contains(tagID) {
      activeTagFilterIDs.remove(tagID)
    } else {
      activeTagFilterIDs.insert(tagID)
    }
    reload(animated: true)
  }

  private func toggleAssigneeFilter(_ target: TaskAssigneeFilter) {
    activeAssigneeFilter = activeAssigneeFilter == target ? nil : target
    reload(animated: true)
  }

  @discardableResult
  private func clearTagFilterIfActive() -> Bool {
    guard !activeTagFilterIDs.isEmpty || activeAssigneeFilter != nil else { return false }
    activeTagFilterIDs.removeAll()
    activeAssigneeFilter = nil
    reload(animated: true)
    return true
  }

  /// ⌘V on a selected task row (when not editing text): attach file(s) or a
  /// clipboard image directly to the selected task (`docs/ATTACHMENTS_MAC_PARITY_SPEC.md` §3).
  private func pasteAttachmentToSelection() -> Bool {
    guard !isEditingText, let target = actionableSelection.first else { return false }
    guard KitAttachmentPasteHelper.attachFromPasteboard(to: target.id, presentErrorIn: view.window) else {
      return false
    }
    refreshComposerRow(taskId: target.id)
    reload()
    return true
  }

  /// Open the Repeat editor for the current selection, anchored to the row it
  /// edits like When and Deadline. It is intentionally the only AppKit rule
  /// picker: no preset submenu can silently flatten a fixed schedule into an
  /// after-completion rule.
  func presentRecurrencePanel(anchor: KitSurfaceAnchor? = nil) {
    commitComposerTextIfOpen()
    let selection = actionableSelection
    guard !selection.isEmpty else { NSSound.beep(); return }
    guard case .rect(let rect, let host)? = anchor ?? selectedRowAnchor else {
      NSSound.beep()
      return
    }
    SeptenaKitRepeatPopover.present(
      selection: SeptenaKitRepeatSelection(selection),
      relativeTo: rect, of: host
    ) { [weak self] result in
      guard let self else { return }
      let before = selection.map(self.scheduleSnapshot)
      for task in selection {
        if result.clears {
          self.mutator.setRecurrence(id: task.id, recurrence: nil)
        } else {
          // Overlay only the axes the editor answered onto THIS row's own
          // rule. Handing the editor's whole draft to every row is what used
          // to flatten a mixed selection onto row one's cadence.
          self.mutator.setRecurrence(id: task.id,
                                     recurrence: result.applied(to: task.recurrence))
          // `setRecurrence` clears the pause across the series, so editing
          // the cadence of a PAUSED series would silently resume it.
          // Re-assert the pause being kept (or the one just chosen); the
          // false case needs no write, since setRecurrence already cleared it.
          if result.paused ?? task.recurrencePaused {
            self.mutator.setRecurrencePaused(id: task.id, paused: true)
          }
        }
        self.refreshComposerRow(taskId: task.id)
      }
      self.reload()
      self.recordScheduleUndo(name: String(localized: "Change Repeat",
                                           comment: "SeptenaKit: undo action"),
                              before: before)
      self.onStoreChanged?()
    }
  }

  /// Explicit pause/resume is kept separate from editing the cadence, so a
  /// person can stop a series without reopening the rule controls.
  func setRecurrencePaused(_ paused: Bool) {
    let selection = actionableSelection.filter { $0.recurrence != nil }
    guard !selection.isEmpty else { NSSound.beep(); return }
    let before = selection.map(scheduleSnapshot)
    for task in selection {
      mutator.setRecurrencePaused(id: task.id, paused: paused)
      refreshComposerRow(taskId: task.id)
    }
    reload()
    recordScheduleUndo(name: paused
                       ? RegistryActions.title(.taskPauseResumeRepeat)
                       : RegistryActions.title(.taskPauseResumeRepeat, .active),
                       before: before)
    onStoreChanged?()
  }

  /// Start the next copy of each selected repeating task without completing
  /// the current one. The backend makes this idempotent, so invoking it again
  /// after a sync delay cannot create duplicates.
  func createNextCopySelection() {
    let repeating = actionableSelection.filter { $0.recurrence != nil }
    guard !repeating.isEmpty else { NSSound.beep(); return }
    for task in repeating { _ = mutator.createNextOccurrence(id: task.id) }
    reload()
  }

  /// ⌘↑ / ⌘↓ — move the selected task(s) one slot within their group, the
  /// keyboard twin of a drag reorder: same lists (`allowsReorder`), same
  /// group bounds as a drop (`groupBounds`), same write
  /// (`applyManualOrder`), same undo (`TaskUndo.recordReorder`). On Today
  /// it moves the Today order only (`orderLane`, #66). A
  /// selection that spans groups, or is already at the group's edge, beeps.
  /// Only manual order changes; the row never changes list this way.
  func moveSelectionOneSlot(up: Bool) {
    // A sorted list has no manual order on screen to move in (spec §6).
    guard allowsReorder, !isSortedList, composingTaskId == nil else { NSSound.beep(); return }
    let picked = tableView.selectedRowIndexes.filter { index in
      guard rows.indices.contains(index), let task = rows[index].task else { return false }
      return !task.isHeading && task.status == .open
    }
    guard let first = picked.first, let last = picked.last else { NSSound.beep(); return }
    let bounds = groupBounds(aroundGap: first)
    guard bounds.contains(first), bounds.contains(last) else { NSSound.beep(); return }
    let ids = picked.compactMap { rows[$0].task?.id }
    let chosen = Set(ids)
    let groupTasks = rows[bounds].compactMap { row -> SeptenaTask? in
      guard let task = row.task, !task.isHeading, task.status == .open else { return nil }
      return task
    }
    guard let firstPos = groupTasks.firstIndex(where: { chosen.contains($0.id) }),
          let lastPos = groupTasks.lastIndex(where: { chosen.contains($0.id) })
    else { NSSound.beep(); return }
    let sequence = groupTasks.filter { !chosen.contains($0.id) }
    let neighbor: SeptenaTask? = up
      ? groupTasks[..<firstPos].last
      : groupTasks[(lastPos + 1)...].first
    guard let neighbor,
          let neighborPos = sequence.firstIndex(where: { $0.id == neighbor.id })
    else { NSSound.beep(); return }
    // Bands (ADR 0069): a move stays inside its band. A selection across
    // bands, or a neighbour in another band (the band's edge), beeps.
    if ListSort.takesBands(filter) {
      let selected = groupTasks.filter { chosen.contains($0.id) }
      guard Set(selected.map(ListSort.band)).count == 1,
            ListSort.band(neighbor) == ListSort.band(selected[0]) else { NSSound.beep(); return }
    }
    guard let drop = manualDrop(ids: ids, shown: sequence,
                                insertion: up ? neighborPos : neighborPos + 1)
    else { NSSound.beep(); return }
    let before = TaskUndo.reorderSnapshot(of: groupTasks.map(\.id), lane: orderLane, in: context)
    applyManualOrder(ids: ids, into: drop.sequence, at: drop.insertion)
    TaskUndo.recordReorder(before, context: context, mutator: mutator)
    reload()
    if let moved = rows.firstIndex(where: { $0.task.map { chosen.contains($0.id) } ?? false }) {
      tableView.scrollRowToVisible(moved)
    }
  }

  /// The rows a command applies to (headings excluded — they only rename).
  private var actionableSelection: [SeptenaTask] {
    tableView.selectedRowIndexes.compactMap { row in
      guard rows.indices.contains(row), let task = rows[row].task else { return nil }
      return task.isHeading ? nil : task
    }
  }

  // MARK: - Mutations

  /// Uptime of the last ⌘↩ commit that closed an open row editor (or returned
  /// focus from the inspector). A rapid second ⌘↩ within the guard window is
  /// swallowed so finishing an edit cannot accidentally complete the task.
  private var lastCommandReturnCommitAt: TimeInterval = 0
  private static let completeGuardAfterCommit: TimeInterval = 0.55

  func suppressCompleteBriefly() {
    lastCommandReturnCommitAt = ProcessInfo.processInfo.systemUptime
  }

  /// Commit an open composer or field editor in response to ⌘↩, stamping the
  /// double-tap guard. Returns false when no row editor is active.
  @discardableResult
  func commitOpenEditsForCommandReturn() -> Bool {
    guard composingTaskId != nil || isTitleEditorActive else { return false }
    commitComposerEditing()
    return true
  }

  func toggleCompleteSelection(fromKeyboard: Bool = false) {
    if fromKeyboard {
      if composingTaskId != nil || isTitleEditorActive {
        commitComposerEditing()
        return
      }
      if ProcessInfo.processInfo.systemUptime - lastCommandReturnCommitAt < Self.completeGuardAfterCommit {
        return
      }
    }
    // ⌘↩ on a focused checklist step ticks the step (composer or inspector).
    if KitChecklistView.toggleFocusedStep(in: tableView.window) { return }
    // Checkbox tap with the row open: save the typed text, close, complete.
    if composingTaskId != nil {
      completeComposingTask()
      return
    }
    // Mark-complete has no meaning in the trash — checkbox tap and ⌘K both
    // route to restore there (see `toggle(id:)`).
    guard !showingRecentlyDeleted else {
      restoreTasks(actionableSelection.map(\.id))
      return
    }
    // Read the task selection BEFORE dismissing notices: a dismiss moves the
    // selection to the next row, and reading it after would complete a task
    // the user never selected.
    let selection = actionableSelection
    toggleSelectedNoticeSteps()
    dismissSelectedNotices()
    guard !selection.isEmpty else { return }
    apply(completing: selection.filter { $0.status == .open },
         reopening: selection.filter { $0.status != .open })
  }

  /// ⌘K on Get started steps: ticks them, or unticks them when every
  /// selected step is already done (the task rule for a mixed selection).
  private func toggleSelectedNoticeSteps() {
    let steps = selectedNoticeSteps
    guard !steps.isEmpty else { return }
    let reopen = steps.allSatisfy(\.done)
    for step in steps {
      TaskNotices.setStep(step, done: !reopen)
    }
    reload()
  }

  /// Cancel open tasks in the selection — same settle beat as complete
  /// (linger struck-through, then leave for the Logbook). Already-finished
  /// rows are left alone; trash has nothing to cancel.
  func cancelSelection() {
    guard !showingRecentlyDeleted else { return }
    if composingTaskId != nil { collapseComposer(commit: true, animated: false) }
    let open = actionableSelection.filter { $0.status == .open }
    guard !open.isEmpty else { return }
    applyCancel(open)
  }

  private func toggle(id: String) {
    // In the trash, a checkbox tap means "bring this back" — mark-complete
    // has no meaning for an already-deleted row.
    guard !showingRecentlyDeleted else {
      restoreTasks([id])
      return
    }
    guard let task = rows.compactMap(\.task).first(where: { $0.id == id }) else { return }
    // The box form decides, as on every platform: a filled box (done) reopens,
    // an open box (open or cancelled) completes (TaskListView.toggle).
    if TaskRowMarks.boxIsDone(task) {
      apply(completing: [], reopening: [task])
    } else {
      apply(completing: [task], reopening: [])
    }
  }

  // MARK: - Recently Deleted (restore / purge)

  private func restoreTasks(_ ids: [String]) {
    guard !ids.isEmpty else { return }
    let mutator = self.mutator
    recordUndo(name: String(localized: "Restore Task", comment: "SeptenaKit: undo action"),
              undo: { for id in ids { mutator.delete(id: id) } },
              redo: { for id in ids { mutator.restore(id: id) } })
    // Restore is `moved` to the task's list (docs/TASK_LEAVE_MOTION_SPEC.md
    // §5.8): the store alone reads as a filter-only change, so the gesture
    // names it.
    let onScreen = Dictionary(rows.compactMap(\.task).map { ($0.id, $0) },
                              uniquingKeysWith: { a, _ in a })
    for id in ids {
      let task = onScreen[id]
      leaveLedger.tag([id], as: TaskLeave(.moved, .place(areaId: task?.area, projectId: task?.project)))
      mutator.restore(id: id)
    }
    reload()
  }

  private func purgeTasks(_ ids: [String]) {
    // No undo: purge is a real SwiftData delete, not a tombstone — there is
    // no state left to restore from.
    for id in ids { mutator.purge(id: id) }
    reload()
  }

  private func emptyTrash() {
    let ids = LocalCache.tasks(in: context, filter: .recentlyDeleted).map(\.id)
    guard !ids.isEmpty else { return }
    KitPrompt.confirmDestructive(RegistryPrompts.emptyTrash(count: ids.count),
                                 in: view.window) { [weak self] in
      self?.purgeTasks(ids)
    }
  }

  private func selectLogbookTab(_ tab: LogbookTab) {
    guard tab != logbookTab else { return }
    commitOpenEdits()
    logbookTab = tab
    tableView.deselectAll(nil)
    reload(animated: false)
  }

  /// Complete/reopen a batch. Completed rows in drop-done lists get the
  /// settle beat — restyled checked in place, then removed after a beat by
  /// the diffed reload's fade. Views that keep completed rows (Logbook) and
  /// pure reopens refresh immediately.
  ///
  /// Restyling and the `settlingIDs` pin happen BEFORE any `mutator` call —
  /// `TaskMutator.complete`/`uncomplete` post `.septenaTasksChanged`
  /// SYNCHRONOUSLY (`commitAndPush` → `TaskChange.post`, on the calling
  /// thread, before the call returns). Any reload that runs from there keeps
  /// the pinned rows on screen (`pinned`) while the rest of the list
  /// updates, so the pin has to be in place by the time the first mutator
  /// call fires — set afterward, a reload could wipe the row before the
  /// linger ever started.
  private func apply(completing: [SeptenaTask], reopening: [SeptenaTask]) {
    let checklist = (completing + reopening).filter {
      ($0.status == .open || $0.status == .checklistChecked) && mutator.isProjectChecklistItem(id: $0.id)
    }
    for task in checklist {
      TaskUndo.toggleProjectChecklist(id: task.id, mutator: mutator)
    }
    if !checklist.isEmpty {
      let ids = Set(checklist.map(\.id))
      let otherCompleting = completing.filter { !ids.contains($0.id) }
      let otherReopening = reopening.filter { !ids.contains($0.id) }
      if !otherCompleting.isEmpty || !otherReopening.isEmpty {
        apply(completing: otherCompleting, reopening: otherReopening)
      } else {
        reload()
      }
      return
    }
    guard !completing.isEmpty else {
      if isSettling {
        // Un-checking a row that is still lingering. It's on screen, restyled
        // done but not yet dropped, so ⌘K (or a second checkbox tap) has to
        // read as "unchecked" right now — those seconds are exactly the window
        // in which the completion is meant to be reversible. `reload()` is
        // pinned while settling (that pin IS the linger), so
        // restyle in place and let the settle timer's own reload resolve the
        // list. Rows still lingering from the same batch keep their beat.
        settlingIDs.subtract(reopening.map(\.id))
        inboxZeroTracker.cancelGesture(itemIDs: reopening.map(\.id))
        restyle(ids: reopening.map(\.id), to: .open)
        writeCompletion(completing: [], reopening: reopening)
        return
      }
      writeCompletion(completing: [], reopening: reopening)
      reload()
      return
    }

    let dropsCompleted: Bool
    switch filter {
    case .logbook, .recentlyDeleted: dropsCompleted = false
    default: dropsCompleted = true
    }
    guard dropsCompleted else {
      writeCompletion(completing: completing, reopening: reopening)
      reload()
      return
    }

    isSettling = true
    settlingIDs.formUnion(completing.map(\.id))
    noteInboxGesture(ids: completing.map(\.id))
    // The row stays where it is, restyled as completed, for the settle window
    // — you see what you just did before it leaves.
    restyle(ids: completing.map(\.id), to: .done)

    let landed = writeCompletion(completing: completing, reopening: reopening)
    // A rolled-back completion (#826) leaves the task open: stop its linger
    // and show it open again instead of letting it drop as done.
    let failed = completing.map(\.id).filter { !landed.contains($0) }
    if !failed.isEmpty {
      settlingIDs.subtract(failed)
      restyle(ids: failed, to: .open)
    }
    // The completions above are written, so the count already includes them.
    if !landed.isEmpty, clearedToday(),
       TaskReads.doneCount(onDay: SeptenaDate.today, context: context)
         >= RegistryTokens.ClearedMotion.minDoneToday {
      KitClearedBurst.play(in: view)
    }
    beginSettle()
  }

  /// True when the Today list has no open task left once the lingering rows
  /// leave: the SwiftUI list's `clearedToday` (TaskListView). Inbox band rows
  /// are not Today tasks, so they never block or trigger it.
  private func clearedToday() -> Bool {
    guard filter == .today else { return false }
    let band = visibleInboxIDs(in: rows)
    return !rows.compactMap(\.task).contains {
      $0.status == .open && !$0.isHeading && !settlingIDs.contains($0.id) && !band.contains($0.id)
    }
  }

  /// Writes the batch, then records ONE undo step for the ids whose write
  /// committed (#826). A rolled-back write gets no undo entry: undoing it
  /// would reopen or re-complete a row the store never changed. Returns the
  /// completed ids that committed.
  @discardableResult
  private func writeCompletion(completing: [SeptenaTask], reopening: [SeptenaTask]) -> Set<String> {
    let mutator = self.mutator
    let completedIds = completing.map(\.id).filter { mutator.complete(id: $0) }
    for id in completedIds { mutator.acknowledge(id: id) }
    let reopenedIds = reopening.map(\.id).filter { mutator.uncomplete(id: $0) }
    if !completedIds.isEmpty || !reopenedIds.isEmpty {
      recordUndo(name: completedIds.isEmpty
                    ? String(localized: "Reopen Task", comment: "SeptenaKit: undo action")
                    : String(localized: "Complete Task", comment: "SeptenaKit: undo action"),
                undo: {
                  for id in completedIds { mutator.uncomplete(id: id) }
                  for id in reopenedIds { mutator.complete(id: id) }
                },
                redo: {
                  for id in completedIds { mutator.complete(id: id) }
                  for id in reopenedIds { mutator.uncomplete(id: id) }
                })
    }
    return Set(completedIds)
  }

  /// Cancel a batch with the same linger-then-drop path as `apply(completing:)`.
  /// Undo reopens via `uncomplete` (status → open), matching SwiftUI's cancel.
  private func applyCancel(_ tasks: [SeptenaTask]) {
    let ids = tasks.map(\.id)

    let dropsFinished: Bool
    switch filter {
    case .logbook, .recentlyDeleted: dropsFinished = false
    default: dropsFinished = true
    }
    // A proposal turned down dissolves where it sits (cause `dismissed`,
    // docs/TASK_LEAVE_MOTION_SPEC.md §4): no struck-through settle. The
    // reload reads the cause from the store and plays the dissolve.
    if dropsFinished, tasks.contains(where: \.isProposalBox) {
      let proposalIDs = tasks.filter(\.isProposalBox).map(\.id)
      noteInboxGesture(ids: proposalIDs)
      leaveLedger.tag(proposalIDs)
      TaskUndo.recordCancel(ids: proposalIDs.filter { mutator.cancel(id: $0) }, mutator: mutator)
      let rest = tasks.filter { !$0.isProposalBox }
      if rest.isEmpty { reload() } else { applyCancel(rest) }
      return
    }
    guard dropsFinished else {
      // Undo only what committed (#826).
      TaskUndo.recordCancel(ids: ids.filter { mutator.cancel(id: $0) }, mutator: mutator)
      reload()
      return
    }

    isSettling = true
    settlingIDs.formUnion(ids)
    noteInboxGesture(ids: ids)
    restyle(ids: ids, to: .cancelled)
    let landed = ids.filter { mutator.cancel(id: $0) }
    TaskUndo.recordCancel(ids: landed, mutator: mutator)
    // A rolled-back cancel (#826) keeps the row as it was.
    for task in tasks where !landed.contains(task.id) {
      settlingIDs.remove(task.id)
      restyle(ids: [task.id], to: task.status)
    }
    beginSettle()
  }

  /// Repaint the given rows at a new status WITHOUT going through the store.
  /// This is how the settle window shows what you just did: `rows` holds
  /// `SeptenaTask` values, so restyling means swapping the row's own copy and
  /// reloading just those indexes. Used in both directions — checked on
  /// complete/cancel, and back to open when a lingering row is un-checked.
  private func restyle(ids: [String], to status: TaskStatus) {
    let wanted = Set(ids)
    // A row under a live editor keeps its cell: re-rendering it would drop
    // the typed text and the caret. Its value still changes, and the
    // composer's own checkbox is refreshed by `refreshComposerRow`.
    let live = liveEditorIDs
    var restyled = IndexSet()
    for index in rows.indices {
      if case .task(var task, let suggestion) = rows[index],
         wanted.contains(task.id) {
        task.status = status
        rows[index] = .task(task, suggestion: suggestion)
        if !live.contains(task.id) { restyled.insert(index) }
      }
    }
    guard !restyled.isEmpty else { return }
    tableView.reloadData(forRowIndexes: restyled, columnIndexes: [0])
  }

  /// Hold the list still for the settle window, then let the completed rows
  /// fade out on the next diffed reload.
  ///
  /// The settling rows are PINNED meanwhile (reloads still run for the rest of
  /// the list): completing a
  /// task queues a CloudKit change, and the batch's `.septenaTasksChanged`
  /// would otherwise land mid-linger and yank the row out early — which is
  /// exactly the "row vanishes the instant you check it" feel this removes.
  private func beginSettle() {
    settleWorkItem?.cancel()
    isSettling = true
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.isSettling = false
      self.settlingIDs.removeAll()
      self.settleWorkItem = nil
      self.reload()
    }
    settleWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + KitMotion.settleDelay, execute: work)
  }

  /// End the linger immediately — used when the list itself changes out from
  /// under it (a different filter), where holding stale rows makes no sense.
  private func cancelSettle() {
    settleWorkItem?.cancel()
    settleWorkItem = nil
    isSettling = false
    settlingIDs.removeAll()
  }

  // MARK: - Dates (⌘S When, ⌘⇧D Deadline, ⌘⇧. Clear)

  /// Anchor a date popover to the focused row (or to `anchor`: a composer
  /// pill or an inspector row) and apply the choice to the whole actionable
  /// selection. The ONE When / Deadline picker path (ADR 0029). Later on a Do
  /// names its task (`tasks`), because the list may not show it, and hears of
  /// a saved date (`onSaved`).
  func presentDatePopover(kind: SeptenaKitDatePopover.Kind, anchor: KitSurfaceAnchor? = nil,
                          tasks: [SeptenaTask]? = nil, marksCurrent: Bool = false,
                          onSaved: (() -> Void)? = nil) {
    commitComposerTextIfOpen()
    let selection = tasks ?? actionableSelection
    guard !selection.isEmpty, tasks != nil || tableView.selectedRow >= 0 else { return }
    guard case .rect(let anchorRect, let anchorView)? = anchor ?? selectedRowAnchor,
          anchorView.window != nil else { return }

    // From a list command (menu, shortcut, Do Later) the board marks no day:
    // the row already shows the date. The inspector and the composer pill
    // edit one open task, so they mark it (docs/TASK_ROW_MENU_SPEC.md).
    // The Today flag carries no date: mark today's cell, as iPhone, Android
    // and web do.
    let currentWhen = KitDayFormat.date(fromWire: selection.first?.scheduled)
      ?? (selection.first?.today == true ? KitDayFormat.todayDate() : nil)
    let initial: Date? = switch kind {
    case .when: marksCurrent ? currentWhen : nil
    case .deadline: marksCurrent ? KitDayFormat.date(fromWire: selection.first?.deadline) : nil
    }

    // From a list command, a selection that is already all in Today has no
    // use for the Today cell: the strip starts at tomorrow, so the first ↓
    // lands on a real move (mz, 2026-12-06). The inspector and the composer
    // mark the current value, so they keep Today.
    let startsTomorrow = kind == .when && !marksCurrent && selection.allSatisfy(\.isOnToday)

    SeptenaKitDatePopover.present(
      kind: kind,
      initial: initial,
      startsTomorrow: startsTomorrow,
      // The reason line is for one task, never a bulk or mixed selection.
      deadlineReasonDay: kind == .when && selection.count == 1
        ? selection[0].deadlineReasonDay : nil,
      initialStartTime: kind == .when && selection.count == 1 ? selection[0].startTime : nil,
      initialDurationMinutes: kind == .when && selection.count == 1 ? selection[0].durationMinutes : nil,
      relativeTo: anchorRect,
      of: anchorView,
      onTimeSlotChange: kind == .when ? { [weak self] start, duration in
        guard let self else { return }
        let liveSel = selection.map { LocalCache.task(id: $0.id, in: self.context) ?? $0 }
        let before = liveSel.map(self.scheduleSnapshot)
        for task in liveSel {
          self.mutator.apply(.setTimeSlot(startTime: start, durationMinutes: duration,
                                          timeZone: nil), to: task.id)
          self.refreshComposerRow(taskId: task.id)
        }
        self.reload()
        self.recordScheduleUndo(
          name: String(localized: "Change Time", comment: "SeptenaKit: undo action"),
          before: before)
        self.onStoreChanged?()
      } : nil,
      // Repeat lives in the When picker (docs/TASK_ROW_MENU_SPEC.md). The
      // title names the rule only when every selected row agrees on it.
      // The Repeat editor acts on the selection, so it is not offered for a
      // task the caller named.
      repeatTitle: kind == .when && tasks == nil
        ? TaskRepeatLabel.title(Set(selection.map(\.recurrence)).count == 1 ? selection.first?.recurrence : nil)
        : nil,
      // The Repeat editor hangs off the same control as this picker. In the
      // inspector, where When folds open under its row, Repeat folds open
      // under the Repeat row instead (the iOS task page does the same).
      onRepeat: kind == .when && tasks == nil ? { [weak self] in
        self?.presentRecurrencePanel(anchor: anchor?.inlineSibling(attribute: .repeat) ?? anchor)
      } : nil,
      folded: kind == .when && tasks == nil
        ? foldedWhenRows(selection: selection, anchor: anchor, marksCurrent: marksCurrent)
        : []
    ) { [weak self] date, today in
      guard let self else { return }
      // Read the rows again from the store: a time-slot change in the same
      // popover can have moved them on since it opened.
      let liveSel = selection.map { LocalCache.task(id: $0.id, in: self.context) ?? $0 }
      self.noteInboxGesture(ids: liveSel.map(\.id))
      // A row the new date takes off this list leaves toward it (spec §4).
      self.leaveLedger.tag(liveSel.map(\.id))
      let before = liveSel.map(self.scheduleSnapshot)
      var deferredTo: Date?
      var saved = false
      for task in liveSel {
        switch kind {
        case .when:
          // Field rules: `TaskDateActions` (spec §4 A1 / A2 / A5).
          if today {
            let target = KitDayFormat.todayDate()
            guard let mode = self.rescheduleMode(for: task, newDate: target) else { continue }
            self.mutator.apply(.putOnToday, to: task.id, mode: mode)
            saved = true
          } else if let date {
            guard let mode = self.rescheduleMode(for: task, newDate: date) else { continue }
            self.mutator.apply(.scheduleFor(date), to: task.id, mode: mode)
            deferredTo = date
            saved = true
          } else {
            self.mutator.apply(.clearWhenDate, to: task.id)
          }
        case .deadline:
          self.mutator.apply(.setDeadline(date), to: task.id)
          saved = date != nil
        }
        self.refreshComposerRow(taskId: task.id)
      }
      self.reload()
      self.showDeferredToast(deferredTo)
      self.recordScheduleUndo(
        name: kind == .when
          ? String(localized: "Change When", comment: "SeptenaKit: undo action")
          : String(localized: "Change Deadline", comment: "SeptenaKit: undo action"),
        before: before)
      if saved { onSaved?() }
      // The inspector shows the new date when it opened this picker.
      self.onStoreChanged?()
    }
  }

  /// The When picker's rows for the attributes that fold into it and have no
  /// board row of their own (registry `foldsInto`, docs/TASK_DISCLOSURE_SPEC.md
  /// §3): Deadline and Remind. Each opens its own picker, so one attribute
  /// keeps one picker. A value shows only when every selected row agrees.
  private func foldedWhenRows(selection: [SeptenaTask], anchor: KitSurfaceAnchor?,
                              marksCurrent: Bool) -> [SeptenaKitDatePopover.FoldedRow] {
    RegistrySurfaces.foldedAttributes(into: .when, withoutBoardRows: true, on: RegistryPlatform.current)
      .compactMap { attribute in
        let sibling = anchor?.inlineSibling(attribute: attribute.id) ?? anchor
        switch attribute.id {
        case .deadline:
          let agreed = Set(selection.map(\.deadline)).count == 1 ? selection.first?.deadline : nil
          return .init(attribute: attribute, value: agreed.map(KitDayFormat.display),
                       valueIsRed: agreed != nil && selection.allSatisfy(\.isOverdue)) { [weak self] in
            self?.presentDatePopover(kind: .deadline, anchor: sibling, marksCurrent: marksCurrent)
          }
        case .reminder:
          // The reminder picker edits one task.
          guard selection.count == 1 else { return nil }
          return .init(attribute: attribute, value: selection[0].reminder?.badgeText()?.text,
                       valueIsRed: false) { [weak self] in
            self?.presentReminderPopover(anchor: sibling)
          }
        default:
          return nil
        }
      }
  }

  // MARK: - One picker per attribute (ADR 0029)

  /// Open the picker for the action `actionId` (`RegistryActions.opensAttribute`)
  /// on the current selection. The row menu, the Task menu, the composer
  /// pills and the inspector rows all come here, so one attribute has one
  /// picker with the same options from every entry point. `anchor` is the
  /// control that asked; nil anchors to the selected row.
  func openPicker(action actionId: RegistryActionID, anchor: KitSurfaceAnchor? = nil,
                  marksCurrent: Bool = false) {
    switch actionId {
    case .taskWhen: presentDatePopover(kind: .when, anchor: anchor, marksCurrent: marksCurrent)
    case .taskDeadline: presentDatePopover(kind: .deadline, anchor: anchor, marksCurrent: marksCurrent)
    case .taskReminder: presentReminderPopover(anchor: anchor)
    case .taskRepeat: presentRecurrencePanel(anchor: anchor)
    case .taskMove: presentMoveMenu(anchor: anchor)
    case .taskTags: presentTagPopover(anchor: anchor)
    default: assertionFailure("no AppKit picker for \(actionId)")
    }
  }

  /// Open the picker for the task attribute `attributeId` (a composer pill or
  /// an inspector row). The registry names the action that owns the picker.
  func openPicker(attribute attributeId: RegistryTaskAttributeID, anchor: KitSurfaceAnchor?) {
    guard let actionId = RegistryActions.action(opening: attributeId) else {
      assertionFailure("attribute \(attributeId) has no picker")
      return
    }
    // A composer pill or an inspector row edits the one open task.
    openPicker(action: actionId, anchor: anchor, marksCurrent: true)
  }

  /// "Deferred to …" for a new date after today, as the SwiftUI row menu says
  /// it. No Undo button there either: ⌘Z takes it back.
  private func showDeferredToast(_ date: Date?) {
    guard let date, !Calendar.current.isDateInToday(date) else { return }
    toastStore.show(RegistryToasts.deferred(to: date))
  }

  /// Fixed-schedule repeats get the same two-way decision as the iOS shell.
  /// Returning nil means the user cancelled the move for that row.
  private func rescheduleMode(for task: SeptenaTask,
                              newDate: Date?) -> RecurrenceRescheduleMode? {
    guard let rule = task.recurrence, !rule.afterCompletion,
          SeptenaDate.format(newDate) != task.scheduled else {
      return .makeException
    }

    switch KitPrompt.choice(RegistryPrompts.prompt(.rescheduleFixedRepeat)) {
    case .exception: return .makeException
    case .updateRule: return .updateRule
    default: return nil
    }
  }

  /// ⌘⇧. — drop the When date, the deadline and the Today pin, leaving the
  /// task in Anytime. Matches the registry shortcut of `task.clearSchedule`.
  func clearScheduleSelection() {
    let before = actionableSelection.map(scheduleSnapshot)
    noteInboxGesture(ids: actionableSelection.map(\.id))
    leaveLedger.tag(actionableSelection.map(\.id))
    for task in actionableSelection {
      mutator.apply(.clearWhen, to: task.id)
    }
    reload()
    recordScheduleUndo(name: String(localized: "Clear Dates",
                                    comment: "SeptenaKit: undo action"),
                       before: before)
  }

  func toggleTodaySelection() {
    // Typed text first: the reload below keeps an open composer's cell, but
    // the store must already hold what was typed.
    commitComposerTextIfOpen()
    let before = actionableSelection.map(scheduleSnapshot)
    noteInboxGesture(ids: actionableSelection.map(\.id))
    // Spec §4 A4: decided on `isOnToday` (pin OR arrived date), the same
    // test the menu label uses, never the raw pin.
    leaveLedger.tag(actionableSelection.map(\.id))
    let joined = mutator.toggleToday(ids: actionableSelection.map(\.id))
    pendingPromoteFlash.formUnion(joined)
    for task in actionableSelection { refreshComposerRow(taskId: task.id) }
    reload()
    playPendingPromoteFlashes()
    recordScheduleUndo(name: RegistryActions.title(.taskToggleToday), before: before)
  }

  /// ⌥⌘S — star or unstar the current selection (if all are starred, unstar
  /// all; otherwise star all). Recorded on the shared `TaskUndo` stack.
  func toggleStarSelection() {
    commitComposerTextIfOpen()
    let selection = actionableSelection
    guard !selection.isEmpty else { NSSound.beep(); return }
    let nextStarred = !selection.allSatisfy(\.starred)
    let before = selection.map(scheduleSnapshot)
    for task in selection {
      mutator.setStarred(id: task.id, starred: nextStarred)
      refreshComposerRow(taskId: task.id)
    }
    reload()
    recordScheduleUndo(
      name: nextStarred
        ? RegistryActions.title(.taskToggleStar, .add)
        : RegistryActions.title(.taskToggleStar, .remove),
      before: before
    )
    onStoreChanged?()
  }

  /// ⇧⌘C — reveal the checklist on the selected/composing task, insert a step,
  /// and move focus into it (docs/CHECKLISTS_SPEC.md §4).
  func addChecklistItemToSelection() {
    if let composingTaskId,
       let row = rows.firstIndex(where: { $0.task?.id == composingTaskId }),
       let composer = tableView.view(atColumn: 0, row: row, makeIfNecessary: false) as? KitComposerCell {
      composer.addChecklistItemAndFocus()
      return
    }
    guard let task = actionableSelection.first else { NSSound.beep(); return }
    beginComposing(id: task.id)
    DispatchQueue.main.async { [weak self] in
      guard let self,
            let row = self.rows.firstIndex(where: { $0.task?.id == task.id }),
            let composer = self.tableView.view(atColumn: 0, row: row, makeIfNecessary: false) as? KitComposerCell
      else { return }
      composer.addChecklistItemAndFocus()
    }
  }

  func deleteSelection() {
    // A deleted row must not stay pinned open as a composer (`reload` keeps
    // the composing row on screen), so save and fold it first.
    commitOpenEdits()
    deleteTasks(actionableSelection)
  }

  /// Delete `victims` with the Undo toast (in the trash: purge after the
  /// confirm). The one delete path for ⌘⌫, the row menu and the row swipe.
  private func deleteTasks(_ victims: [SeptenaTask]) {
    guard !victims.isEmpty else { return }
    let ids = victims.map(\.id)
    if showingRecentlyDeleted {
      // ⌘⌫ already means "delete" everywhere else; in the trash itself that
      // naturally reads as the final, permanent delete — which has no undo,
      // so it asks first.
      confirmPurge(count: ids.count) { [weak self] in self?.purgeTasks(ids) }
      return
    }
    TaskUndo.recordDelete(ids: ids, mutator: mutator)
    noteInboxGesture(ids: ids)
    // A short fade and collapse, no mark (spec §4).
    leaveLedger.tag(ids, as: TaskLeave(.deleted))
    let ticket = TaskUndoTicket()
    for id in ids { mutator.delete(id: id) }
    let message = victims.count == 1
      ? RegistryToasts.deletedSingle(title: victims[0].title)
      : RegistryToasts.deletedBulk(count: victims.count)
    toastStore.show(message) { [weak self, mutator] in
      ticket.undo { for id in ids { mutator.restore(id: id) } }
      self?.reload()
    }
    // Selection falls to the next task by id (see `reload`), never to a raw
    // index that can land on a header or an event.
    reload()
  }

  /// Permanent delete is the one task command with no undo, so it confirms
  /// first — as a sheet on this window, Cancel the Return-safe default
  /// (`KitPrompt`'s sheet form).
  private func confirmPurge(count: Int, then purge: @escaping @MainActor () -> Void) {
    KitPrompt.confirmDestructive(RegistryPrompts.deletePermanently(count: count),
                                 in: view.window, onConfirm: purge)
  }

  private func commitRename(id: String, title: String) {
    if editingTaskId == id { clearEditingTitle() }
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let wasNew = (id == pendingNewTaskId)
    // Only THIS row's marker. A ⌘N made while this rename was still live
    // owns the marker now, and wiping it would leave that row unpurgeable.
    if wasNew { pendingNewTaskId = nil }
    if wasNew, trimmed.isEmpty {
      // The ⌘N / New Section row was escaped/committed empty — it never really
      // existed for the user, so remove it entirely rather than soft-deleting.
      mutator.purge(id: id)
    } else if wasNew, let existing = LocalCache.task(id: id, in: context), existing.isHeading {
      // Brand-new project heading created via New Section (#209): update title
      // if edited and record creation undo (never rename-back-to-placeholder).
      var landed = true
      if trimmed != existing.title {
        landed = mutator.update(id: id, title: trimmed)
      }
      if landed, let projectId = existing.project {
        TaskUndo.recordHeadingCreate(id: id, title: trimmed, project: projectId,
                                     position: existing.position, mutator: mutator)
      } else if !landed {
        SeptenaLog.error(
          "[SeptenaKit] title for new heading id=\(id) did not land — no undo entry registered", nil)
      }
    } else if wasNew, let existing = LocalCache.task(id: id, in: context),
              let match = headingPrefixForNewTask(title: trimmed, task: existing) {
      // `# Heading` shortcut on a new task inside a project (#209).
      convertNewTaskDraftToHeading(draft: existing, title: match.title, projectId: match.projectId)
    } else if wasNew {
      // The row was born titleless, so undo here means "un-create", not
      // "rename back to empty" — which is what the rename branch below used
      // to register for a brand-new row.
      //
      // Register the undo only when the title actually landed. A rolled-back
      // write leaves a still-untitled row, and an "un-create" entry for it
      // would put a purge on the undo stack for a task the user never got.
      if mutator.update(id: id, title: trimmed) {
        recordNewTaskUndo(id: id)
      } else {
        SeptenaLog.error(
          "[SeptenaKit] title for new task id=\(id) did not land — no undo entry registered", nil)
      }
    } else if let task = LocalCache.task(id: id, in: context),
              !trimmed.isEmpty, trimmed != task.title {
      // Read the STORE for "before": `rows` can hold a pinned pre-edit copy.
      // Same rule for a plain rename: the undo entry describes a write that
      // happened, so it is registered after the write reports success. A
      // rolled-back rename otherwise left ⌘Z claiming it could restore a
      // title that was never replaced.
      let previousTitle = task.title
      guard mutator.update(id: id, title: trimmed) else {
        SeptenaLog.error("[SeptenaKit] rename of id=\(id) did not land — title unchanged", nil)
        reload()
        view.window?.makeFirstResponder(tableView)
        return
      }
      TaskUndo.recordRename(id: id, before: previousTitle, after: trimmed, mutator: mutator)
    }
    reload()
    // Take the keyboard back only when nothing else claimed it while this
    // commit waited a tick: a composer or field editor opened since (⌘N
    // during a live rename), or a click into the sidebar / inspector, keeps
    // its focus.
    let responder = view.window?.firstResponder
    let claimedElsewhere: Bool
    if responder is NSText {
      claimedElsewhere = true
    } else if let other = responder as? NSView {
      claimedElsewhere = !other.isDescendant(of: tableView)
    } else {
      claimedElsewhere = false
    }
    if !claimedElsewhere { view.window?.makeFirstResponder(tableView) }
  }

  // MARK: - Store health

  /// Tell the user a write was rolled back. The AppKit counterpart of the
  /// SwiftUI `.storeHealthAlert()` — same words, same once-per-failure
  /// contract, raised as a window sheet.
  ///
  /// `storeHealthSheetUp` guards against stacking: a run of failures (a wedged
  /// context fails every save the same way) would otherwise queue one sheet
  /// per write and make the app unusable. One sheet reports the condition; the
  /// running count lives in Settings.
  private func reportStoreHealthFailure() {
    guard !storeHealthSheetUp else { return }
    guard let window = view.window else { return }
    guard StoreHealthState.shared.unreportedFailure != nil else { return }
    storeHealthSheetUp = true
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = StoreHealthState.alertTitle
    alert.informativeText = StoreHealthState.alertMessage
    alert.addButton(withTitle: RegistryPrompts.errorConfirmTitle)
    // Get help (docs/SUPPORT_SPEC.md §12): opens Contact Support with
    // diagnostics on.
    alert.addButton(withTitle: RegistrySupport.getHelp)
    alert.beginSheetModal(for: window) { [weak self] response in
      MainActor.assumeIsolated {
        self?.storeHealthSheetUp = false
        StoreHealthState.shared.acknowledge()
        if response == .alertSecondButtonReturn { SeptenaSupport.open(.contact, fromError: true) }
      }
    }
  }

  // MARK: - Creation (⌘N)

  /// Create in the context being looked at — and, on mixed multi-group
  /// surfaces (Today / Anytime), in the area/project of the focused task so
  /// ⌘N stays in the group you're in rather than always dumping into Inbox.
  /// Upcoming schedules tomorrow (the minimal date that keeps the row visible
  /// in that list). The new row appears at the top of its group (TaskOrder's
  /// insert-at-top), selected, with the title editor open.
  /// ⌘N (the menu and the table's key equivalent). Where the draft lands is
  /// the list's `newTaskTarget` (registry/destinations.json), the same rule
  /// as the iPhone and iPad Magic Plus orb and Android: `here` creates on
  /// this list, `tomorrow` creates here scheduled tomorrow (Upcoming,
  /// `creationContext`), `today` opens Today first and creates there.
  /// Project and area pages create here.
  func createTaskFromCommand() {
    if filter.registryDestination?.newTaskTarget == "today", filter != .today {
      commitOpenEdits()
      onNavigate?(.filter(.today, title: TaskFilter.today.title))
      // The sidebar selection shows Today synchronously. If it did not, do
      // not create on the old list.
      guard filter == .today else { return }
    }
    createTask()
  }

  func createTask() {
    // Save and close whatever is open FIRST, synchronously — a live ⌘R
    // rename included, whose own commit would otherwise land a tick later,
    // on top of the row this creates. Read the anchor afterwards: closing a
    // composer reselects its row.
    commitOpenEdits()

    guard let context = creationContext() else {
      NSSound.beep()
      return
    }
    // Things: a new task lands directly BELOW the selected one when it joins
    // that task's list. Captured before the create changes the selection.
    let anchor = focusedTaskForCreate()

    // Bottom-positioned for anything landing in the Inbox run, so the editor
    // opens at the foot of that run instead of shoving everything down.
    //
    // This is keyed on the DESTINATION, not on which gesture asked. A loose
    // capture (no area, no project) is an Inbox row wherever it was typed, so
    // ⌘N from the Inbox page and ⌘N on Today with no list inherited both land
    // at the foot. A ⌘N that inherits a list from the focused row still files
    // into that group at the top, unchanged.
    let landsInInboxRun = TaskInbox.isUnfiled(area: context.area, project: context.project)
    if landsInInboxRun {
      cancelInboxZeroMotion()
    }
    let task = mutator.create(title: "", area: context.area, project: context.project,
                              scheduled: context.scheduled, today: context.today,
                              deferPush: true,
                              atBottom: landsInInboxRun)
    if filter == .starred {
      mutator.setStarred(id: task.id, starred: true)
    }
    pendingNewTaskId = task.id
    if let anchor { place(newTaskId: task.id, below: anchor, context: context) }
    // Not gated by the settle window any more (it pins its rows instead of
    // skipping the reload), so ⌘N within a completion's linger still finds
    // the row it just made.
    reload(animated: false)
    guard let row = rows.firstIndex(where: { $0.task?.id == task.id }) else { return }
    tableView.selectRowIndexes([row], byExtendingSelection: false)
    tableView.scrollRowToVisible(row)
    // Every new task opens the full composer (#205), so it can be given its
    // When / Deadline / List / Repeat without a second gesture, the same as
    // SwiftUI's inline create. The bare field
    // editor is still one keystroke away as ⌘R.
    beginComposing(id: task.id)
  }

  /// Move a just-created task to sit directly below `anchor`, when it landed
  /// in the anchor's own list (same area / project; Upcoming excluded, where
  /// the new row's day need not be the anchor's). Elsewhere the default
  /// placement stands. On a project page the new row also joins the anchor's
  /// section. The slot is the midpoint to the anchor's next neighbour in the
  /// rendered group; if precision has run out there, the default placement
  /// stands rather than renumbering the whole list for one new row.
  ///
  /// Known cost: `reorder` pushes immediately, so this draft reaches CloudKit
  /// before its first title (the create itself defers its push). Fixing that
  /// needs a `position` on `TaskMutator.create`.
  private func place(newTaskId id: String, below anchor: SeptenaTask,
                     context filing: (area: String?, project: String?, today: Bool, scheduled: Date?)) {
    guard filter != .upcoming, allowsReorder, !anchor.isHeading,
          anchor.area == filing.area, anchor.project == filing.project,
          let anchorRow = rows.firstIndex(where: { $0.task?.id == anchor.id })
    else { return }
    var below: Double?
    for index in (anchorRow + 1)..<rows.count {
      if case .header = rows[index] { break }
      guard let next = rows[index].task else { continue }
      if next.isHeading { break }
      guard next.status == .open, next.area == anchor.area,
            next.project == anchor.project, next.heading == anchor.heading
      else { break }
      below = next.orderKey(in: orderLane)
      break
    }
    let above = anchor.orderKey(in: orderLane)
    guard let slot = TaskOrder.positions(count: 1, above: above, below: below).first,
          slot > above, below.map({ slot < $0 }) ?? true
    else { return }
    if case .project = filter, let heading = anchor.heading {
      mutator.setHeading(id: id, heading: heading)
    }
    mutator.reorder(id: id, toPosition: slot, in: orderLane)
  }

  /// Where a newly created task should be filed, given the list being looked
  /// at and (on mixed surfaces) the focused row. Returns nil in the two views
  /// that cannot hold new work — Logbook and Recently Deleted. Shared by ⌘N
  /// and paste so the two can never disagree about filing.
  private func creationContext()
    -> (area: String?, project: String?, today: Bool, scheduled: Date?)? {
    var area: String?
    var project: String?
    var today = false
    var scheduled: Date?
    switch filter {
    case .today:
      today = true
      // Grouped Today: inherit the selected row's filing. Flat Today has no
      // groups, but the same inheritance still files under the focused list.
      if let focused = focusedTaskForCreate() {
        area = focused.area
        project = focused.project
      }
    case .unscheduled, .starred:
      if let focused = focusedTaskForCreate() {
        area = focused.area
        project = focused.project
      }
    case .project(let pid):
      project = pid
    case .area(let aid):
      area = aid
    case .upcoming:
      scheduled = KitDayFormat.tomorrow()
      // Upcoming isn't grouped by list, but still honor a focused task's
      // filing so ⌘N doesn't strand the new row in Inbox.
      if let focused = focusedTaskForCreate() {
        area = focused.area
        project = focused.project
      }
    case .triage: break
    // Repeating lists the templates that already carry a recurrence rule;
    // a plain new task can't join it, so no create here — same as the
    // read-only lists. ⌘N on these lists opens Today first
    // (`createTaskFromCommand`, `newTaskTarget`).
    case .review, .repeating, .logbook, .faded, .recentlyDeleted: return nil
    }
    return (area, project, today, scheduled)
  }

  /// The task that should seed ⌘N's area/project — the table's focused row,
  /// falling back to the sole selected task when focus is on a header/empty.
  private func focusedTaskForCreate() -> SeptenaTask? {
    let row = tableView.selectedRow
    if row >= 0, let task = rows[row].task, !task.isHeading {
      return task
    }
    let selected = actionableSelection
    return selected.count == 1 ? selected[0] : nil
  }

  // MARK: - Editing entry points

  /// ⌘R only — a fast bare-title rename via the field editor, distinct from
  /// the full composer (Return / double-click). Some edits really are just
  /// fixing a typo.
  func beginEditSelectedRow() {
    let row = tableView.selectedRow
    // Nothing to rename on a taskless row that is selectable (an add-row
    // line), so ⌘R can land on it, but it carries no task.
    guard row >= 0, rows[row].task != nil else { return }
    beginEditingRow(row)
  }

  /// Standard AppKit way to act on a row synchronously right after inserting
  /// it: `makeIfNecessary: true` forces the cell into existence instead of
  /// hoping it's already been dequeued (a bare `reloadData()` doesn't
  /// guarantee that timing, so `false` here could silently no-op — the
  /// exact way ⌘N could create a task and NOT actually enter edit mode,
  /// leaving the title un-editable until the user clicked it themselves).
  /// One retry on the next runloop turn as a backstop, so a fresh task is
  /// reliably ready to type into immediately.
  private func beginEditingRow(_ row: Int) {
    if let cell = tableView.view(atColumn: 0, row: row, makeIfNecessary: true)
      as? SeptenaKitTaskCell {
      markEditingTitle(atRow: row)
      cell.beginEditing()
      return
    }
    // Retry by task ID, never by the captured index: a reload in between
    // (a sync batch, a settle ending) can put a different row at that index.
    guard let id = rows.indices.contains(row) ? rows[row].task?.id : nil else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self,
            let fresh = self.rows.firstIndex(where: { $0.task?.id == id }) else { return }
      if let cell = self.tableView.view(atColumn: 0, row: fresh, makeIfNecessary: true)
        as? SeptenaKitTaskCell {
        self.markEditingTitle(atRow: fresh)
        cell.beginEditing()
      }
    }
  }

  /// Flag the row as title-editing and repaint just that row view — NOT a
  /// `reloadData`, which would tear down the field editor we are about to
  /// attach (the same hazard `reload` avoids by preserving `liveEditorIDs`).
  private func markEditingTitle(atRow row: Int) {
    editingTaskId = rows[row].task?.id
    repaintEditingRow(row)
  }

  /// Clear the title-editing flag and repaint whichever row carried it.
  private func clearEditingTitle() {
    guard let id = editingTaskId else { return }
    editingTaskId = nil
    if let row = rows.firstIndex(where: { $0.task?.id == id }) {
      repaintEditingRow(row)
    }
  }

  private func repaintEditingRow(_ row: Int) {
    guard let rowView = tableView.rowView(atRow: row, makeIfNecessary: false)
      as? KitCardRowView else { return }
    let taskId = rows[row].task?.id
    rowView.isEditingTitle = taskId != nil && taskId == editingTaskId
    rowView.needsDisplay = true
  }

  /// Return / double-click — expands the selected row into the inline
  /// composer (title + elective pill rail + notes), the AppKit counterpart of
  /// `TaskComposerCard` in `.inline` mode. Matches the SwiftUI shell, whose
  /// Return already opens the rich editor rather than a bare rename.
  func beginComposingSelectedRow() {
    // Nothing about a deleted task is editable — Return/double-click there
    // restores it instead (matching the checkbox), rather than opening dead
    // controls.
    guard !showingRecentlyDeleted else {
      restoreTasks(actionableSelection.map(\.id))
      return
    }
    let row = tableView.selectedRow
    // Return on the area page's "New Project" line creates, as a click does.
    if rows.indices.contains(row), case .newProject(let areaId) = rows[row] {
      onNewProjectInArea?(areaId)
      return
    }
    // Return on a project in the area page's project card opens it, as a
    // click does (#850).
    if rows.indices.contains(row), case .projectTarget(let id, let title, _, _) = rows[row] {
      onNavigate?(.filter(.project(id), title: title))
      return
    }
    // Return on a Get started step does the step.
    if rows.indices.contains(row), let step = rows[row].noticeStep {
      openNoticeStep(step)
      return
    }
    // Return on a notice does its button (Sweep, Sign In). A notice with no
    // button takes no Return.
    if rows.indices.contains(row), let notice = rows[row].standaloneNotice {
      noticePrimaryAction(notice.id)?()
      return
    }
    // Return on a Do line offers what a click on it offers.
    if rows.indices.contains(row), let notice = rows[row].doNotice {
      pressDoNotice(notice.key)
      return
    }
    guard row >= 0, let task = rows[row].task else { return }
    // A section heading has no pills/notes to open a full composer for —
    // same as the SwiftUI project page, renaming it is a bare title edit.
    guard !task.isHeading else {
      beginEditingRow(row)
      return
    }
    // A Review row about agent work (question, finished work, work in
    // progress) opens the task page (the inspector), where its conversation
    // is, same as iPhone. Only Faded rows expand inline.
    if filter == .review, task.opensConversationInReview {
      onOpenInspector?()
      return
    }
    beginComposing(id: task.id)
  }

  /// ⌘↩ — commit and close the open row, wherever the caret happens to be
  /// (title, notes, or a focused pill). ONE meaning, matching the platform's
  /// ⌘↩ ("finish this": Mail's Send, a sheet's default action) and matching
  /// Escape, which already commits and folds.
  ///
  /// It deliberately does NOT descend into notes any more. Overloading it as
  /// "go one level deeper" from the title while it meant "exit entirely" from
  /// notes made it not its own inverse: two presses from the title landed on a
  /// closed row rather than back where you started, and — since Return in
  /// notes is prose, not a submit — there was no way back up to the title at
  /// all. Descending is `↓` on the title's last line or Tab, both of which
  /// read top-to-bottom instead of as a chord.
  func commitComposerEditing() {
    suppressCompleteBriefly()
    // ⌘↩ in a bare field editor (⌘R) finishes it too.
    if composingTaskId == nil, isTitleEditorActive {
      commitFieldEditorNow()
      return
    }
    guard let id = composingTaskId else { return }
    // Deferred one tick for the same first-responder reentrancy reason as
    // `KitComposerCell.deferCommitAndCollapse` — the key event that asked is
    // still on the stack. Keyed to the row that asked, so a second ⌘↩ (or a
    // composer opened in between) can't fold a different row.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.composingTaskId == id else { return }
      self.collapseComposer(commit: true)
    }
  }

  /// Write the open composer's typed title / notes to the store WITHOUT
  /// closing it — before a command that acts on the composing row (⌘T, ⌘S,
  /// ⌘⇧D, ⌘M, Repeat) and may re-read it. Idempotent: the cell only reports
  /// text that differs from what it last committed.
  private func commitComposerTextIfOpen() {
    guard let id = composingTaskId else { return }
    composerCell(for: id)?.commit()
  }

  /// ⌘K or the composer's own checkbox with the row open: save the typed
  /// text, close the row, then complete it through the ordinary path (undo,
  /// settle beat) — Things' "complete from the open task".
  private func completeComposingTask() {
    guard let id = composingTaskId else { return }
    collapseComposer(commit: true, animated: false)
    guard rows.contains(where: { $0.task?.id == id }) else { return }
    toggle(id: id)
  }

  /// ⌥↩ — open the closed selected row straight into its notes (revealed,
  /// caret at the end). One modifier off Return, which opens the same composer
  /// into the title; ⌘↩ no longer does this, it only ever finishes.
  func beginComposingSelectedRowInNotes() {
    guard composingTaskId == nil else { return }
    guard !showingRecentlyDeleted else { return }
    let row = tableView.selectedRow
    guard row >= 0, let task = rows[row].task, !task.isHeading else { return }
    beginComposing(id: task.id, focusNotes: true)
  }

  /// The live composer cell for `id`, if it is on screen.
  private func composerCell(for id: String) -> KitComposerCell? {
    guard let row = rows.firstIndex(where: { $0.task?.id == id }) else { return nil }
    return tableView.view(atColumn: 0, row: row, makeIfNecessary: false) as? KitComposerCell
  }

  @objc private func beginEditFromDoubleClick() {
    guard tableView.clickedRow >= 0,
          rows[tableView.clickedRow].task != nil || rows[tableView.clickedRow].noticeStep != nil
    else { return }
    tableView.selectRowIndexes([tableView.clickedRow], byExtendingSelection: false)
    beginComposingSelectedRow()
  }

  // MARK: - Inline composer (title + elective pills + notes)

  /// `focusNotes` opens straight into the notes field (⌥↩) instead of the title.
  func beginComposing(id: String, focusNotes: Bool = false) {
    guard composingTaskId != id else { return }
    // Switching rows: fold the open one instantly so two height animations
    // don't fight; the newly opened row still expands.
    // Opening to peek must NOT acknowledge — cue == Inbox membership for
    // agent rows (same contract as SwiftUI `TaskComposer`). Disposition
    // paths (complete / when / move / today) ratify.
    if composingTaskId != nil { collapseComposer(commit: true, animated: false) }
    guard let row = rows.firstIndex(where: { $0.task?.id == id }) else { return }
    // Opening a faded task keeps it (`docs/TASK_FADE_SPEC.md` §4): clears
    // `fadedAt`, stamps `touchedAt`, and records undo. Read from the already
    // loaded row instead of hitting SQLite on every open.
    if let existing = rows[row].task, existing.isFaded {
      let snap = TaskUndo.FadedSnapshot(existing)
      mutator.keepFaded(ids: [id])
      TaskUndo.recordKeepFaded(before: [snap], mutator: mutator)
    }
    composerOpenWriteGen = StoreWriteGeneration.current
    composerReloadSkippedWhileFolding = false
    composingTaskId = id
    tableView.selectRowIndexes([row], byExtendingSelection: false)
    // Swap to the composer cell first (clipped to the still-short row), then
    // animate the height open — `noteHeightOfRows` animates for view-based
    // tables when wrapped in an `NSAnimationContext` with non-zero duration.
    tableView.reloadData(forRowIndexes: [row], columnIndexes: [0])
    // Measure at the row's REAL width before the height animation asks
    // `heightOfRow` — `wireComposer` ran inside `viewFor:`, before the table
    // gave the cell its frame, so a title that wraps was still an unknown.
    // Without this the row opens one line tall and jumps on the next pass.
    // Also flush the cell's initial layout with animations disabled BEFORE
    // `animateComposerHeight` starts: otherwise its first Auto Layout pass
    // runs inside the implicit-animation context and visibly shifts the title.
    // A row the reload has just made has no view yet, so make it here.
    let openedCell = tableView.view(atColumn: 0, row: row, makeIfNecessary: true) as? KitComposerCell
    if let cell = openedCell {
      composerRowHeight = cell.expandedHeight
      NSAnimationContext.runAnimationGroup { ctx in
        ctx.duration = 0
        ctx.allowsImplicitAnimation = false
        cell.layoutSubtreeIfNeeded()
      }
      // Focus immediately once the cell is laid out so the caret appears on
      // frame 1 with zero run-loop delay and without restarting the height
      // animation mid-flight.
      if focusNotes { cell.focusNotes() } else { cell.focusTitle() }
    }
    refreshCardGeometry()
    tableView.scrollRowToVisible(row)
    animateComposerHeight(ofRow: row)
  }

  /// Fold the composing row back to a normal row. `commit` is false when the
  /// cell already committed itself (Return/Esc inside the title/notes field —
  /// see `KitComposerCell.control(_:doCommandBy:)`), true for every other path
  /// (switching to a different row, selecting elsewhere) so nothing typed is
  /// silently dropped.
  private func collapseComposer(commit: Bool, animated: Bool = true) {
    guard let taskId = composingTaskId else { return }
    let wasNewTask = (taskId == pendingNewTaskId)
    let genBeforeCommit = StoreWriteGeneration.current
    // The live cell, fetched whether or not we are the one committing: its
    // field contents are what the USER typed, and the purge decision below
    // needs that independently of whether the write reached the store.
    let composerCell = rows.firstIndex(where: { $0.task?.id == taskId }).flatMap {
      tableView.view(atColumn: 0, row: $0, makeIfNecessary: false) as? KitComposerCell
    }
    let typedTitle = composerCell?.pendingTitle ?? ""
    if commit, let composerCell {
      // The mutator's notification coalesces onto the next run-loop turn
      // (`scheduleReload`), so the height animation below owns the visual
      // fold; the reload at its end lands whatever changed meanwhile.
      composerCell.commit()
    }
    let didWriteDuringEdit = StoreWriteGeneration.current != composerOpenWriteGen
    let onlyCommittedSelfOnManualList = !wasNewTask
      && !isSortedList
      && genBeforeCommit == composerOpenWriteGen
      && !heldReload
      && pendingReloadIDs.isSubset(of: [taskId])
    // Resign before the height fold — a live field editor would keep edit
    // chrome attached through the shrink.
    view.window?.makeFirstResponder(tableView)
    composingTaskId = nil
    composerRowHeight = nil

    // ⌘N now opens the composer rather than the bare field editor, so the
    // abandoned-new-task rule has to live here too — a row created and closed
    // without ever being titled never existed for the user, so purge it
    // instead of folding an empty row back into the list. Same contract as
    // `commitRename`'s branch, and read AFTER `cell.commit()` so a title the
    // user did type has already landed on the model.
    if taskId == pendingNewTaskId {
      pendingNewTaskId = nil
      // `# Heading` shortcut inside a project (#209): convert the brand-new
      // task draft into a project heading on commit, purge the placeholder,
      // and record creation undo.
      if let existing = LocalCache.task(id: taskId, in: context),
         let match = headingPrefixForNewTask(title: typedTitle, task: existing) {
        convertNewTaskDraftToHeading(draft: existing, title: match.title, projectId: match.projectId)
        return
      }
      // Read the STORE, not `rows` — `SeptenaTask` is a struct, so the row
      // array still holds the pre-commit copy and a title the user just typed
      // would look empty here and get the row purged out from under them.
      let trimmedTyped = typedTitle.trimmingCharacters(in: .whitespacesAndNewlines)
      var stored = LocalCache.task(id: taskId, in: context)?.title ?? ""
      // If `onCommit` deferred writing a `# ` title while in a project and the
      // user moved the draft out of the project before closing, persist it now.
      if !trimmedTyped.isEmpty,
         stored.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
         !mutator.lastWriteFailed(id: taskId),
         mutator.update(id: taskId, title: trimmedTyped) {
        stored = trimmedTyped
      }
      // Purge needs BOTH to be empty. The store alone is not enough evidence:
      // `cell.commit()` routes through `StoreHealth.save`, which ROLLS BACK a
      // failed write — so a title the user really did type can leave the store
      // reading empty, and purging on that destroyed their task outright (no
      // trash entry, nothing to restore). `typedTitle` is read straight off
      // the field, so it survives a rolled-back save and keeps the row alive.
      // A wrongly-kept blank row is one ⌘⌫ away; a wrongly-purged task is gone.
      let nothingTyped = trimmedTyped.isEmpty
      let nothingStored = stored.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      if nothingTyped, nothingStored, !mutator.lastWriteFailed(id: taskId) {
        mutator.purge(id: taskId)
        reload()
        return
      }
      if !nothingTyped, nothingStored {
        SeptenaLog.error(
          "[SeptenaKit] new task id=\(taskId) was typed but the store shows no title — keeping the row rather than purging it",
          nil)
      }
      recordNewTaskUndo(id: taskId)
      // The first task a new user saves on Today: say once where it went (#814).
      if filter == .today, let cue = FirstSaveCue.take() {
        toastStore.show(cue)
      }
      // A new Checklist item with no heading joins the core's suggested group.
      if case .project(let project) = filter, checklistMode(project) != nil,
         let created = LocalCache.task(id: taskId, in: context), created.heading == nil {
        ProjectChecklist.placeNewItem(id: taskId, title: created.title, project: project,
                                      mutator: mutator, in: context)
      }
    }

    guard let row = rows.firstIndex(where: { $0.task?.id == taskId }) else {
      reload()
      return
    }
    // Pull the just-committed title/notes into the in-memory row so the
    // closed cell doesn't flash the pre-edit snapshot. Skip the store read
    // completely when nothing changed while the row was open (peek + Esc).
    if didWriteDuringEdit {
      refreshTaskRowInPlace(id: taskId)
    }
    // Shrink FIRST while the composer cell is still on screen — its title
    // sits in the closed-row band, so the glyphs stay put as pills clip away.
    // Swapping to the task cell *before* the shrink would center the title
    // in the still-tall frame (a visible jump).
    // Put the row and its neighbours in their CLOSED look before the shrink,
    // the mirror of `beginComposing`, which applies the open look before it
    // grows. Done at the end instead, the composing card style rode the whole
    // shrink and then everything snapped at once (glass backdrop restored,
    // selection wash back): the janky fold.
    refreshCardGeometry()
    // Lay the composer out as the closed row before it shrinks (#848): one
    // truncated title line, no more re-measuring. Flushed with animations off,
    // as `beginComposing` does, so the title does not slide during the fold.
    if let foldingCell = tableView.view(atColumn: 0, row: row, makeIfNecessary: false)
        as? KitComposerCell {
      foldingCell.prepareToFold()
      NSAnimationContext.runAnimationGroup { ctx in
        ctx.duration = 0
        ctx.allowsImplicitAnimation = false
        foldingCell.layoutSubtreeIfNeeded()
      }
    }
    foldingComposerIDs.insert(taskId)
    let genAtFoldStart = StoreWriteGeneration.current
    animateComposerHeight(ofRow: row, animated: animated, reveal: false) { [weak self] in
      guard let self else { return }
      self.foldingComposerIDs.remove(taskId)
      // By ID, not the index captured before the fold: a reload during the
      // animation can have moved the row.
      if let closed = self.rows.firstIndex(where: { $0.task?.id == taskId }),
         self.composingTaskId != taskId {
        self.tableView.reloadData(forRowIndexes: [closed], columnIndexes: [0])
        self.refreshCardGeometry()
        // Keep the just-closed task selected so Esc returns to the closed-row
        // keyboard surface (arrows / ⌘K / …) instead of an empty selection —
        // unless the user already selected something else meanwhile.
        let current = self.tableView.selectedRowIndexes
        if self.composingTaskId == nil, current.isEmpty || current == [closed] {
          self.tableView.selectRowIndexes([closed], byExtendingSelection: false)
        }
      }
      // Skip a full list diff at the end of the fold when nothing changed
      // (peek + Esc) or only this task's title/notes changed on a manual list
      // (`refreshTaskRowInPlace` + `reloadData(forRowIndexes:)` already landed it).
      let externalChangeDuringFold = StoreWriteGeneration.current != genAtFoldStart
        || self.heldReload
        || (self.composerReloadSkippedWhileFolding && !self.pendingReloadIDs.isSubset(of: [taskId]))
      self.composerReloadSkippedWhileFolding = false
      if !externalChangeDuringFold && (!didWriteDuringEdit || onlyCommittedSelfOnManualList) {
        _ = self.takePendingReloadIDs()
        if didWriteDuringEdit { self.onStoreChanged?() }
      } else {
        // Anything that changed list membership, sort order, or another row
        // while the composer was open lands now.
        self.reload()
      }
    }
  }

  /// Re-read one task from the store into `rows` without a full list rebuild —
  /// enough for the closed cell after a composer commit to show the new title.
  private func refreshTaskRowInPlace(id: String) {
    guard let index = rows.firstIndex(where: { $0.task?.id == id }),
          case .task(_, let suggestion) = rows[index],
          let fresh = LocalCache.task(id: id, in: context)
    else { return }
    rows[index] = .task(fresh, suggestion: suggestion)
  }

  /// Animate (or jump, under Reduce Motion) a row's height to whatever
  /// `heightOfRow` currently returns — used for composer open/close, the
  /// notes expand inside an already-open composer, and typing growth. With
  /// `reveal` (every path but collapse) the list then scrolls so the taller
  /// row — or the caret, if the row outgrows the viewport — stays in view.
  private func animateComposerHeight(ofRow row: Int, animated: Bool = true,
                                     reveal: Bool = true,
                                     completion: (() -> Void)? = nil) {
    guard rows.indices.contains(row) else {
      completion?()
      return
    }
    let duration = animated ? KitMotion.composerAnimationDuration : 0
    if duration <= 0 {
      NSAnimationContext.runAnimationGroup { ctx in
        ctx.duration = 0
        tableView.noteHeightOfRows(withIndexesChanged: [row])
      }
      if reveal { revealComposerRow(row) }
      completion?()
      return
    }
    NSAnimationContext.runAnimationGroup({ ctx in
      ctx.duration = duration
      ctx.timingFunction = KitMotion.composerTimingFunction
      ctx.allowsImplicitAnimation = true
      tableView.noteHeightOfRows(withIndexesChanged: [row])
    }, completionHandler: {
      // AppKit may call this off the main actor; hop back before touching UI.
      DispatchQueue.main.async { [weak self] in
        if reveal { self?.revealComposerRow(row) }
        completion?()
      }
    })
  }

  /// Keep the open row in view after its height changed. A row that fits the
  /// viewport is shown whole — the expand pushed its notes/pills below the
  /// fold at a fixed window height, this pulls them back. A row taller than
  /// the viewport follows the caret instead: that's the line being typed,
  /// and showing the row's top would hide it. `scrollToVisible` respects the
  /// scroll view's content insets, like `scrollRowToVisible`.
  private func revealComposerRow(_ row: Int) {
    guard rows.indices.contains(row) else { return }
    let rowRect = tableView.rect(ofRow: row)
    if rowRect.height <= tableView.visibleRect.height {
      tableView.scrollToVisible(rowRect)
    } else if let caret = composerCaretRect() {
      tableView.scrollToVisible(caret.insetBy(dx: 0, dy: -SeptenaKitTheme.rowHeight))
    }
  }

  /// The insertion point of whichever composer text view holds the keyboard,
  /// in table coordinates; nil when no text view in the list is editing.
  private func composerCaretRect() -> NSRect? {
    guard let editor = view.window?.firstResponder as? NSTextView,
          editor.isDescendant(of: tableView), let window = editor.window else { return nil }
    let caret = editor.selectedRange()
    let onScreen = editor.firstRect(forCharacterRange: NSRange(location: caret.location, length: 0),
                                    actualRange: nil)
    guard onScreen.height > 0 else { return nil }
    return tableView.convert(window.convertFromScreen(onScreen), from: nil)
  }

  /// Re-read the task from the store and refresh the composer cell's PILLS —
  /// used after a pill's popover/menu writes through the mutator. Deliberately
  /// does NOT call `wireComposer`/`cell.configure`: that would re-run
  /// `titleField.stringValue = task.title` and silently discard whatever
  /// title the user has typed but not yet committed (the same bug class as
  /// `SeptenaKitInspectorController.show(_:)`'s same-id guard exists for —
  /// this is the composer's version of it). Still re-binds the action
  /// closures via `bindComposerActions`, since those close over `task` by
  /// value and would otherwise keep acting on a stale pre-edit snapshot.
  private func refreshComposerRow(taskId: String) {
    guard composingTaskId == taskId,
          let fresh = LocalCache.liveTasks(ids: [taskId], in: context).first,
          let row = rows.firstIndex(where: { $0.task?.id == taskId }),
          let cell = tableView.view(atColumn: 0, row: row, makeIfNecessary: false)
            as? KitComposerCell
    else { return }
    cell.refreshPills(with: fresh, listName: listName(for: fresh))
    bindComposerActions(cell, task: fresh)
  }

  /// A header id built by `groupedByList`'s "p-"/"a-" prefix has a real
  /// area/project to drill into; "inbox"/"agenda" don't. ONE place this is
  /// decided — `heightOfRow`'s extra margin and `viewFor:`'s click/cursor
  /// wiring both call this rather than each re-deriving it, which is exactly
  /// the kind of duplicated logic that let them drift apart before.
  private func isNavigableHeaderId(_ id: String) -> Bool {
    id.hasPrefix("p-") || id.hasPrefix("a-")
  }

  /// A header that STARTS a new section gets the extra margin above it —
  /// area/project headers on Today/Anytime, and Upcoming's day headers, which
  /// break the list the same way. Separate from `isNavigableHeaderId`: a day
  /// header owns the same air but has no list to drill into.
  /// Flat Today's single "Lists" divider (see the `.today` branch of `reload`).
  static let flatListsHeaderId = "today-lists"

  private func headerStartsSection(_ id: String) -> Bool {
    // The flat divider stands where an area / project header would, so it
    // takes the same extra break above it — "Inbox"/"Agenda" are sub-groups
    // inside Today's own flow and deliberately don't.
    isNavigableHeaderId(id) || id.hasPrefix("day-") || id == Self.flatListsHeaderId
  }

  private func navigationTarget(forHeaderId id: String) -> TaskFilter? {
    if id.hasPrefix("p-") { return .project(String(id.dropFirst(2))) }
    if id.hasPrefix("a-") { return .area(String(id.dropFirst(2))) }
    return nil
  }

  /// The composer's list pill: nil on the page of that same list, where the
  /// name repeats the title (#1859). Move… in the ⋯ menu still changes it.
  private func listName(for task: SeptenaTask) -> String? {
    if filter.isPlace(area: task.area, project: task.project) { return nil }
    if let id = task.project, let project = StructureCache.project(id: id, in: context) {
      return project.title
    }
    if let id = task.area, let area = StructureCache.area(id: id, in: context) {
      return area.title
    }
    return nil
  }

  /// Populate a composer cell — title, notes, pills — and wire its actions.
  /// Called ONLY when the cell is first dequeued for a task (`viewFor:`).
  /// Never call this on a refresh; see `refreshComposerRow`.
  private func wireComposer(_ cell: KitComposerCell, task: SeptenaTask) {
    cell.listIsToday = filter == .today
    cell.configure(with: task, listName: listName(for: task))
    // A new item in a Checklist shows the core's matches under its title (#860).
    if task.id == pendingNewTaskId, case .project(let project) = filter, checklistMode(project) != nil {
      cell.checklistProjectID = project
    } else {
      cell.checklistProjectID = nil
    }
    cell.onReopenChecklistItem = { [weak self, weak cell] id in
      guard let self else { return }
      cell?.clearTitleForReopen()
      TaskUndo.toggleProjectChecklist(id: id, mutator: self.mutator)
      self.collapseComposer(commit: true)
    }
    composerRowHeight = cell.expandedHeight
    bindComposerActions(cell, task: task)
  }

  /// The pill/checkbox action closures, all closing over `task` by value —
  /// shared by the initial wire-up and every post-pill refresh, so a stale
  /// closure never lingers after the task actually changes underneath it.
  private func bindComposerActions(_ cell: KitComposerCell, task: SeptenaTask) {
    // Both height callbacks act only while THIS task is still the open row. A
    // late callback from a folding or pooled cell would otherwise write its
    // open height into `composerRowHeight` and cut the fold short (#848).
    cell.onNotesVisibilityChanged = { [weak self, weak cell] in
      guard let self, let cell, self.composingTaskId == task.id,
            let row = self.rows.firstIndex(where: { $0.task?.id == task.id }) else { return }
      self.composerRowHeight = cell.expandedHeight
      self.animateComposerHeight(ofRow: row)
    }
    cell.onContentHeightChanged = { [weak self, weak cell] in
      guard let self, let cell, self.composingTaskId == task.id,
            let row = self.rows.firstIndex(where: { $0.task?.id == task.id }) else { return }
      let next = cell.expandedHeight
      guard self.composerRowHeight != next else { return }
      self.composerRowHeight = next
      // Typing growth (a title wrapping onto a new line, notes growing) should
      // track the caret immediately — no open/close easing.
      self.animateComposerHeight(ofRow: row, animated: false)
    }

    cell.onCommit = { [weak self] title, notes, from in
      guard let self,
            // Compare against the STORE, not the `task` this closure captured:
            // a pill, a sync batch or an earlier commit may have moved it on.
            let current = LocalCache.task(id: task.id, in: self.context) else { return }
      let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
      // A brand-new `# Heading` draft inside a project converts on collapse
      // (`collapseComposer`) — don't push the raw `# ...` string as a task first.
      if task.id == self.pendingNewTaskId,
         self.headingPrefixForNewTask(title: trimmed, task: current) != nil {
        return
      }
      // A field nobody typed in is not written: the store may hold a newer
      // value that another device or member wrote while the row was open.
      let titleChanged = !trimmed.isEmpty && trimmed != current.title && title != from.title
      // Same normalization on both sides as the cell applies to what it
      // saves (trailing whitespace only), so an untouched row never rewrites
      // its notes — and never syncs a no-op.
      let storedNotes = KitComposerCell.normalizedNotes(current.notes)
      let notesChanged = notes != from.notes && KitComposerCell.normalizedNotes(notes) != storedNotes
      guard titleChanged || notesChanged else { return }
      // Title and notes are one logical edit. Send one save/notification; an
      // empty notes string is intentional because the backend uses it to clear
      // the optional notes field.
      self.mutator.update(id: task.id,
                          title: titleChanged ? trimmed : nil,
                          notes: notesChanged ? (notes ?? "") : nil,
                          notesFrom: from.notes ?? "")
      // A brand-new row's first save is its CREATION, recorded when it closes
      // (`collapseComposer` → `recordNewTaskUndo`); an edit to an existing row
      // is undoable as an edit.
      if task.id != self.pendingNewTaskId {
        TaskUndo.recordEdit(id: task.id,
                            beforeTitle: current.title,
                            afterTitle: titleChanged ? trimmed : current.title,
                            beforeNotes: current.notes,
                            afterNotes: notesChanged ? (notes ?? "") : current.notes,
                            mutator: self.mutator)
      }
    }
    // Keyed to this row: a deferred collapse that lands after a different row
    // opened must not fold that one.
    cell.onCollapse = { [weak self] in
      guard let self, self.composingTaskId == task.id else { return }
      self.collapseComposer(commit: true)
    }

    cell.onAction = { [weak self] action in
      guard let self else { return }
      switch action {
      case .discuss:
        // `ConversationEngine.discuss`, the same call SwiftUI's Discuss pill
        // makes: the on-device model answers here, or the task goes to the
        // user's Claude when one is connected. The first turn shows in this
        // open row.
        cell.setDiscussWorking(true)
        cell.setDiscussNotice(nil)
        Task { @MainActor [weak self] in
          let outcome = await ConversationEngine.discuss(task: task)
          cell.setDiscussWorking(false)
          // The first turn shows in the open row, not only in the inspector.
          cell.setDiscussNotice(outcome.problemLine)
          self?.reload()
        }
      case .toggleComplete:
        // Same path as ⌘K from the open row: save, close, then complete with
        // the ordinary undo and settle beat.
        self.completeComposingTask()

      case .toggleToday:
        // ⌘T's own path, so the pill gets the same undo and promote cue.
        self.toggleTodaySelection()

      // Every picker pill opens the picker the row menu opens for the same
      // attribute (`openPicker`, ADR 0029). It acts on the current selection,
      // which is this row: selecting it is how compose mode began.
      case .when(let anchor):
        self.openPicker(attribute: .when, anchor: .rect(anchor.bounds, anchor))
        self.refreshComposerRow(taskId: task.id)

      case .deadline(let anchor):
        self.openPicker(attribute: .deadline, anchor: .rect(anchor.bounds, anchor))
        self.refreshComposerRow(taskId: task.id)

      case .reminder(let anchor):
        self.openPicker(attribute: .reminder, anchor: .rect(anchor.bounds, anchor))
        self.refreshComposerRow(taskId: task.id)

      case .toggleStar:
        self.toggleStarSelection()

      case .tags(let anchor):
        self.openPicker(attribute: .tags, anchor: .rect(anchor.bounds, anchor))
        self.refreshComposerRow(taskId: task.id)

      case .list(let anchor):
        // Reuses the exact destination list ⌘M / ⌘⇧M pops up — one picker, not a
        // second to keep in sync — anchored to the pill the user clicked. It
        // acts on the current selection, which is this row (selecting it is
        // how compose mode began).
        self.openPicker(attribute: .list, anchor: .rect(anchor.bounds, anchor))
        self.refreshComposerRow(taskId: task.id)

      case .repeatRule(let anchor):
        self.openPicker(attribute: .repeat, anchor: .rect(anchor.bounds, anchor))
        self.refreshComposerRow(taskId: task.id)

      case .more(let anchor):
        self.presentComposerMoreMenu(cell: cell, taskID: task.id, anchor: anchor)
      }
    }
  }

  /// The quick editor's ⋯ menu (`contextMenus["task.editorMore"]`,
  /// docs/TASK_DISCLOSURE_SPEC.md §1 rule 4): grouped like the row menu, the
  /// same tree the SwiftUI quick editor and the web `openMoreMenu` render.
  /// Attribute items open their picker at the ⋯ button. An item this shell
  /// has no control for is left out. The composer's row is the selection, so
  /// the selection actions act on it.
  private func presentComposerMoreMenu(cell: KitComposerCell, taskID: String, anchor: NSView) {
    commitComposerTextIfOpen()
    guard let task = LocalCache.task(id: taskID, in: context) else { return }
    let pickerAnchor: KitSurfaceAnchor = .rect(anchor.bounds, anchor)
    let open = task.status == .open

    func openPicker(_ attribute: RegistryTaskAttributeID) -> RegistryActionBinding {
      .init { [weak self] in
        self?.openPicker(attribute: attribute, anchor: pickerAnchor)
        self?.refreshComposerRow(taskId: taskID)
      }
    }

    let menu = KitRegistryMenu.build(RegistryActions.menu(.taskEditorMore), bind: { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .taskMove: return openPicker(.list)
      case .taskDeadline: return openPicker(.deadline)
      case .taskReminder: return openPicker(.reminder)
      case .taskRepeat: return openPicker(.repeat)
      case .taskTags: return openPicker(.tags)
      case .taskToggleStar:
        return .init(variant: task.starred ? .remove : .add) { [weak self] in self?.toggleStarSelection() }
      case .taskWaitingOn:
        guard open, self.hasSingleOpenSelection else { return nil }
        return .init { [weak self] in self?.presentWaitingPopover(anchor: pickerAnchor) }
      case .taskAddReference:
        guard TaskRefActions.canAdd else { return nil }
        return .init { [weak self] in self?.presentAddReference() }
      case .taskDuplicate:
        return .init { [weak self] in
          self?.commitComposerTextIfOpen()
          self?.duplicateSelection()
        }
      case .taskShare: return .init { [weak self] in self?.shareSelection() }
      case .taskOpen:
        guard self.onOpenInspector != nil else { return nil }
        return .init { [weak self] in self?.onOpenInspector?() }
      case .taskCancel:
        guard open else { return nil }
        return .init { [weak self] in self?.cancelSelection() }
      case .taskDelete: return .init { [weak self] in self?.deleteSelection() }
      default: return nil
      }
    }, slot: { id in
      switch id {
      case "assignees": return open ? SeptenaSharing.assigneeNodes([task]) : []
      case "editorAttributes":
        // The ⋯ attributes no registry action opens: Attachments, and Paste
        // when the clipboard holds something to paste.
        var nodes: [RegistryMenuNode] = []
        for attribute in RegistrySurfaces.inlineAttributes("more", on: RegistryPlatform.current)
        where attribute.id != .star && RegistryActions.action(opening: attribute.id) == nil {
          let perform: () -> Void
          switch attribute.id {
          case .attachments: perform = { [weak cell] in cell?.pickAttachments() }
          case .paste:
            guard cell.offersPaste else { continue }
            perform = { [weak cell] in cell?.pasteOffered() }
          default: continue
          }
          nodes.append(.item(RegistryMenuEntry(
            id: "attribute.\(attribute.id.rawValue)", title: attribute.label,
            sfSymbol: attribute.sfSymbol, perform: perform)))
        }
        return nodes
      default: return []
      }
    })
    menu.popUp(positioning: nil,
               at: NSPoint(x: 0, y: anchor.isFlipped ? anchor.bounds.maxY + 4 : -4),
               in: anchor)
  }

  // MARK: - Context menus (registry `task.row`, `task.recentlyDeleted`, `task.faded`)

  /// The row menu, rendered from the registry menu `task.row` — the same
  /// tree the SwiftUI shell's `TaskListRowContextMenu` renders, so items,
  /// order, titles and key equivalents match in both shells. Built fresh on
  /// every click, so titles and visibility follow the current selection.
  private func buildContextMenu() -> NSMenu {
    let selection = actionableSelection
    let single = selection.count == 1 ? selection.first : nil
    let plural: RegistryTitleVariant = selection.count > 1 ? .plural : .base
    return KitRegistryMenu.build(RegistryActions.menu(.taskRow), bind: { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .taskEditDetails: return .init { self.beginEditSelectedRow() }
      // Open = the task page (ADR 0029): on the Mac that is the inspector
      // pane. A row double-click and Return stay the inline composer. The
      // inspector follows the selection, so an open pane needs no toggle.
      case .taskOpen:
        guard single != nil else { return nil }
        return .init { self.onOpenInspector?() }
      case .taskShare:
        guard !selection.isEmpty else { return nil }
        return .init { self.shareSelection() }
      case .taskAcceptReview:
        guard let single, single.conversation.needsHumanReview else { return nil }
        return .init { self.acceptReviewTask(id: single.id) }
      case .taskSendBackReview:
        guard let single, single.conversation.needsHumanReview else { return nil }
        return .init { self.presentSendBackForSelectedRow(taskID: single.id) }
      case .taskWaitingOn:
        guard let single, single.status == .open else { return nil }
        return .init { self.presentWaitingPopover() }
      case .taskGotItBack:
        guard selection.contains(where: \.isWaiting) else { return nil }
        return .init { self.gotItBackSelection() }
      case .taskToggleInfo:
        let visible = UserDefaults.standard.bool(forKey: SettingsKey.septenaInspectorVisible)
        return .init(variant: visible ? .active : .base) { self.onToggleInspector?() }
      case .taskDo:
        guard self.startableTask != nil else { return nil }
        return .init { self.startDo() }
      case .taskDuplicate: return .init(variant: plural) { self.duplicateSelection() }
      case .taskToggleComplete:
        // Several tasks only: one task completes from its checkbox
        // (docs/TASK_ROW_MENU_SPEC.md). ⌘K and the menu bar still do one.
        guard selection.count > 1 else { return nil }
        return .init(title: ProjectChecklist.toggleTitle(for: selection, mutator: self.mutator)) {
          self.toggleCompleteSelection()
        }
      case .taskCancel: return .init(variant: plural) { self.cancelSelection() }
      case .taskDelete: return .init(variant: plural) { self.deleteSelection() }
      case .taskToggleToday:
        // On Today every row is already "on Today", so a Today action just
        // competes with Clear Schedule. Hide it; ⌘T still works via the key
        // binding on the table.
        guard self.filter != .today, !selection.isEmpty else { return nil }
        let remove = selection.allSatisfy(\.isOnToday)
        return .init(variant: remove ? .remove : .add) { self.toggleTodaySelection() }
      case .taskToggleStar:
        guard !selection.isEmpty else { return nil }
        let allStarred = selection.allSatisfy(\.starred)
        return .init(variant: allStarred ? .remove : .add) { self.toggleStarSelection() }
      case .taskAddReference:
        guard single != nil, TaskRefActions.canAdd else { return nil }
        return .init { self.presentAddReference() }
      case .taskTags, .taskWhen, .taskDeadline: return .init { self.openPicker(action: id) }
      case .taskReminder:
        guard single != nil else { return nil }
        return .init { self.openPicker(action: id) }
      case .taskClearSchedule:
        guard selection.contains(where: { $0.isOnToday || $0.scheduled != nil || $0.deadline != nil })
        else { return nil }
        return .init { self.clearScheduleSelection() }
      case .taskMove: return .init { self.openPicker(action: id) }
      case .taskRepeat:
        guard single != nil else { return nil }
        return .init { self.openPicker(action: id) }
      case .taskPauseResumeRepeat:
        guard !selection.isEmpty, selection.allSatisfy({ $0.recurrence != nil }) else { return nil }
        let paused = selection.allSatisfy(\.recurrencePaused)
        return .init(variant: paused ? .active : .base) { self.setRecurrencePaused(!paused) }
      case .taskCreateNextCopy:
        guard let single, single.recurrence != nil else { return nil }
        return .init { self.createNextCopySelection() }
      default:
        return nil
      }
    }, slot: { [weak self] id in
      guard let self else { return [] }
      switch id {
      case "moveDestinations": return self.moveDestinationNodes(selection: selection)
      case "sectionDestinations": return self.sectionDestinationNodes(selection: selection)
      case "reviewActions": return self.reviewActionNodes(selection: selection)
      case "filingSuggestion": return self.filingSuggestionNodes(selection: selection)
      case "assignees": return SeptenaSharing.assigneeNodes(selection)
      default: return []
      }
    })
  }

  /// A Questions row's quick answer: the row leaves Questions at once, and the
  /// answer is held for the undo window, then written. "Answered" with Undo
  /// shows in the snackbar. The row button and the row menu both call this.
  private func quickAnswerReview(id: String, turn: ConvoTurn, label: String) {
    let answer = turn.answerTurn([ConvoAnswer(chosen: [label])])
    AgentAnswerHold.shared.hold(answer, taskID: id)
    showToast(RegistrySurfaces.agentPromptAnsweredToast,
              undo: { [weak self] in
                AgentAnswerHold.shared.undo(answer, taskID: id)
                self?.reload()
              },
              duration: Double(RegistryRules.answerUndoSeconds))
    reload()
  }

  /// Resume on a Stopped Review row.
  private func resumeStoppedAgent(id: String) {
    SeptenaServices.shared.taskMutator.setConvoStopped(id: id, false)
    reload()
  }

  /// The buttons a Review row shows, as menu entries (#1773): Submit ▸ with a
  /// Questions row's answers and Other… (#1858), or Submit for a question that
  /// needs the page, and Resume on a Stopped row. Accept, Send Back and Got It
  /// Back are registry actions above this slot.
  private func reviewActionNodes(selection: [SeptenaTask]) -> [RegistryMenuNode] {
    guard filter == .review, selection.count == 1, let task = selection.first,
          let group = reviewRowGroup(task) else { return [] }
    switch group {
    case .questions:
      if let quick = task.reviewQuickQuestion {
        var nodes: [RegistryMenuNode] = quick.question.options.enumerated().map { index, option in
          RegistryMenuEntry.slot(id: "answer.\(index)", title: option.label, sfSymbol: nil) { [weak self] in
            self?.quickAnswerReview(id: task.id, turn: quick.turn, label: option.label)
          }
        }
        if let other = RegistryPrompts.text[.conversationOther]?.title {
          nodes.append(RegistryMenuEntry.slot(id: "answer.other", title: other, sfSymbol: nil) { [weak self] in
            self?.onOpenInspector?()
          })
        }
        return [.submenu(id: "answers", title: RegistrySurfaces.agentPromptSubmitTitle,
                         sfSymbol: nil, children: nodes),
                .divider(id: "answers.divider")]
      }
      return [RegistryMenuEntry.slot(id: "answer.open", title: RegistrySurfaces.agentPromptSubmitTitle,
                                     sfSymbol: nil) { [weak self] in
        self?.onOpenInspector?()
      }, .divider(id: "answers.divider")]
    case .stopped:
      return [RegistryMenuEntry.slot(id: "resume",
                                     title: RegistryActions.title(.taskConversationStop, .active),
                                     sfSymbol: nil) { [weak self] in
        self?.resumeStoppedAgent(id: task.id)
      }, .divider(id: "answers.divider")]
    default:
      return []
    }
  }

  /// "Move to <list>" — the row capsule's pick, first in the menu for an
  /// Inbox row. The Move submenu then leaves its Suggested entry out.
  private func filingSuggestionNodes(selection: [SeptenaTask]) -> [RegistryMenuNode] {
    ensureFilingSuggestionsLoaded()
    guard selection.count == 1, let task = selection.first,
          let suggestion = filingSuggestions[task.id] else { return [] }
    return [RegistryMenuEntry.slot(
      id: "fileSuggested",
      title: String(localized: "Move to \(suggestion.title)",
                    comment: "SeptenaKit: row menu, move an Inbox task to its suggested list"),
      sfSymbol: suggestion.kind == .project ? "number" : "folder") { [weak self] in
        self?.applyFilingSuggestion(taskID: task.id, suggestion: suggestion)
      }]
  }

  /// Share… (`task.share`): the system share picker, anchored to the row.
  private func shareSelection() {
    let text = TaskShareText.text(for: actionableSelection)
    guard !text.isEmpty, tableView.selectedRow >= 0 else { return }
    NSSharingServicePicker(items: [text])
      .show(relativeTo: tableView.rect(ofRow: tableView.selectedRow),
            of: tableView, preferredEdge: .maxY)
  }

  /// Send Back… from the row menu: the same path as the row's button — the
  /// inspector opens with the Send back field open and focused.
  private func presentSendBackForSelectedRow(taskID: String) {
    openSendBack(taskID: taskID)
  }

  /// The trash's own vocabulary (registry `task.recentlyDeleted`) — nothing
  /// else on the normal menu means anything for an already-deleted row.
  private func buildRecentlyDeletedMenu() -> NSMenu {
    KitRegistryMenu.build(RegistryActions.menu(.taskRecentlyDeleted)) { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .taskRestore: return .init { self.restoreTasks(self.actionableSelection.map(\.id)) }
      case .taskDeletePermanently: return .init { self.deleteSelection() }
      default: return nil
      }
    }
  }

  /// Review ▸ Tracked's menu (registry `task.tracked`, ADR 0066): Bring Back
  /// sets `endState = open`; Complete and Delete are the usual handlers. The
  /// row has no checkbox, so Complete shows for one task too.
  private func buildTrackedMenu() -> NSMenu {
    let plural: RegistryTitleVariant = actionableSelection.count > 1 ? .plural : .base
    return KitRegistryMenu.build(RegistryActions.menu(.taskTracked)) { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .taskBringBack: return .init { self.bringBackSelection() }
      case .taskToggleComplete: return .init(variant: plural) { self.toggleCompleteSelection() }
      case .taskDelete: return .init(variant: plural) { self.deleteSelection() }
      default: return nil
      }
    }
  }

  /// Bring Back (registry `task.bringBack`): the selected tracked tasks go
  /// back to their lists, as one undo step.
  private func bringBackSelection() {
    let ids = actionableSelection.filter { $0.reviewGroup == .tracked }.map(\.id)
    guard !ids.isEmpty else { return }
    TaskUndo.bringBack(ids: ids, mutator: mutator)
    reload()
  }

  /// The Faded pile's menu (registry `task.faded`).
  private func buildFadedMenu() -> NSMenu {
    let plural: RegistryTitleVariant = actionableSelection.count > 1 ? .plural : .base
    return KitRegistryMenu.build(RegistryActions.menu(.taskFaded)) { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .taskKeepFaded: return .init { self.menuKeepFaded() }
      case .taskLetGoFaded: return .init { self.menuDropFaded() }
      case .taskDelete: return .init(variant: plural) { self.deleteSelection() }
      default: return nil
      }
    }
  }

  /// The Move submenu's destinations — the same set the SwiftUI menu shows:
  /// the filing suggestion first, then Inbox, every area and every top-level
  /// project. A place that holds every selected row already is left out (#1860).
  private func moveDestinationNodes(selection: [SeptenaTask]) -> [RegistryMenuNode] {
    let snapshot = StructureCache.snapshot(in: context)
    var nodes: [RegistryMenuNode] = []
    if let suggested = suggestedMoveNode(selection: selection, projects: snapshot.projects) {
      nodes.append(suggested)
      nodes.append(.divider(id: "suggested.divider"))
    }
    if !selection.allSatisfy(\.isUnfiled) {
      nodes.append(RegistryMenuEntry.slot(
        id: "inbox", title: TaskFilter.triage.title,
        sfSymbol: RegistryIcons.sfSymbol(for: "list.inbox")) { [weak self] in
          self?.move(to: .none)
        })
    }
    let areas = snapshot.areas.filter { area in
      !selection.allSatisfy { $0.isFiled(area: area.id, project: nil) }
    }
    let topLevel = snapshot.projects.filter { project in
      project.area == nil && project.status == .active
        && !selection.allSatisfy { $0.isFiled(area: nil, project: project.id) }
    }
    if !areas.isEmpty || !topLevel.isEmpty {
      nodes.append(.divider(id: "destinations.divider"))
      for area in areas {
        let title = (area.emoji?.isEmpty == false) ? "\(area.emoji ?? "")  \(area.title)" : area.title
        nodes.append(RegistryMenuEntry.slot(id: "area.\(area.id)", title: title) { [weak self] in
          self?.move(to: .area(area.id))
        })
      }
      for project in topLevel {
        nodes.append(RegistryMenuEntry.slot(
          id: "project.\(project.id)", title: project.title,
          sfSymbol: RegistryIcons.sfSymbol(for: "place.project")) { [weak self] in
            self?.move(to: .project(project.id))
          })
      }
    }
    return nodes
  }

  /// "Suggested: <List>" — the same pick the row's "→ Suggested" capsule
  /// shows, so the menu and the capsule never name different lists. Single
  /// selection only: a pick is ranked for one title.
  private func suggestedMoveNode(selection: [SeptenaTask], projects: [Project]) -> RegistryMenuNode? {
    ensureFilingSuggestionsLoaded()
    guard selection.count == 1, let task = selection.first else { return nil }
    // An Inbox row's pick leads the whole menu ("Move to …"), so the Move
    // submenu doesn't repeat it.
    guard filingSuggestions[task.id] == nil else { return nil }
    // The same GATE live (`TaskFilingSuggestions.top`), so Area pages still
    // offer a suggested child project inside the Move submenu without a row
    // capsule.
    guard let suggestion = TaskFilingSuggestions.top(
        for: task, filter: filter, engine: SuggestionEngine.shared,
        childProjectIds: Self.childProjectIds(in: projects))
    else { return nil }
    return RegistryMenuEntry.slot(
      id: "suggested",
      title: String(localized: "Suggested: \(suggestion.title)",
                    comment: "SeptenaKit: Move submenu, the filing suggestion"),
      sfSymbol: suggestion.kind == .project ? "number" : "folder") { [weak self] in
        self?.applyFilingSuggestion(taskID: task.id, suggestion: suggestion)
      }
  }

  /// Area → its active child projects, the shape `TaskFilingSuggestions` asks
  /// for. One builder, so the capsule and the menu rank an area-direct row
  /// against the same set of destinations.
  private static func childProjectIds(in projects: [Project]) -> (String) -> Set<String> {
    { areaId in
      Set(projects.filter { $0.area == areaId && $0.status == .active }.map(\.id))
    }
  }

  /// Move to Section ▸ — No Section, then every heading of the project page.
  private func sectionDestinationNodes(selection: [SeptenaTask]) -> [RegistryMenuNode] {
    guard case .project = filter, !selection.isEmpty else { return [] }
    let headings = rows.compactMap(\.task).filter(\.isHeading)
    guard !headings.isEmpty else { return [] }
    let ids = selection.map(\.id)
    var nodes: [RegistryMenuNode] = [
      RegistryMenuEntry.slot(id: "section.none", title: RegistrySurfaces.noSectionLabel) { [weak self] in
        self?.fileIntoHeading(ids, heading: nil)
      },
      .divider(id: "sections.divider"),
    ]
    for heading in headings {
      nodes.append(RegistryMenuEntry.slot(id: "section.\(heading.id)", title: heading.title) { [weak self] in
        self?.fileIntoHeading(ids, heading: heading.id)
      })
    }
    return nodes
  }

  /// File `ids` under `heading` (nil = the un-headed block) at the foot of
  /// that group — the same rule as the SwiftUI project page.
  private func fileIntoHeading(_ ids: [String], heading: String?) {
    let members = rows.compactMap(\.task)
      .filter { !$0.isHeading && $0.heading == heading && !ids.contains($0.id) }
    let slots = TaskOrder.positions(count: ids.count,
                                    above: members.last?.orderKey(in: orderLane), below: nil)
    for (id, position) in zip(ids, slots) {
      mutator.setHeading(id: id, heading: heading)
      mutator.reorder(id: id, toPosition: position, in: orderLane)
    }
    reload()
  }

  @objc private func menuKeepFaded() {
    keepFaded(ids: actionableSelection.filter(\.isFaded).map(\.id))
  }

  @objc private func menuDropFaded() {
    dropFaded(ids: actionableSelection.filter(\.isFaded).map(\.id))
  }

  private func keepFaded(ids: [String]) {
    let selected = ids.compactMap { LocalCache.task(id: $0, in: context) }.filter(\.isFaded)
    guard !selected.isEmpty else { return }
    let snapshots = selected.map(TaskUndo.FadedSnapshot.init)
    // Keep leaves the Faded pile as `moved` (spec §5.8).
    leaveLedger.tag(selected.map(\.id))
    mutator.keepFaded(ids: selected.map(\.id))
    TaskUndo.recordKeepFaded(before: snapshots, mutator: mutator)
    reload()
  }

  private func dropFaded(ids: [String]) {
    let selected = ids.compactMap { LocalCache.task(id: $0, in: context) }.filter(\.isFaded)
    guard !selected.isEmpty else { return }
    let snapshots = selected.map(TaskUndo.FadedSnapshot.init)
    // Let go dissolves where it sits (spec §5.8).
    leaveLedger.tag(selected.map(\.id))
    mutator.dropFaded(ids: selected.map(\.id))
    TaskUndo.recordSweepDrop(before: snapshots, mutator: mutator)
    reload()
  }

  private func presentWeeklySweepSheet() {
    let tasks: [SeptenaTask] = filter == .review
      ? LocalCache.tasks(in: context, filter: .faded)
      : TaskNotices.sweepCandidates(context: context)
    guard !tasks.isEmpty else { return }
    let structure = StructureCache.snapshot(in: context)
    var host: NSHostingController<AnyView>?
    let sheet = TaskFadeSweepSheet(
      tasks: tasks,
      areas: structure.areas,
      projects: structure.projects,
      onClose: { [weak self] in
        if let host { self?.dismiss(host) }
        self?.reload()
      }
    )
    .environment(mutator)
    let controller = NSHostingController(rootView: AnyView(sheet))
    host = controller
    presentAsSheet(controller)
  }

  // MARK: - Headings (project sections)
  //
  // A heading is a real task (`isHeading`, `kind == "heading"`) — creating,
  // renaming, and deleting one call the SAME `TaskMutator` methods and use
  // the SAME confirmation copy the SwiftUI project page does
  // (`TaskListView.commitHeadingCreate`/`commitHeadingRename`, and the
  // "Delete this section?" dialog), so a section behaves identically in
  // either shell. Project pages GROUP by heading (`projectGrouped`) and
  // drag-filing calls `setHeading` (`acceptGroupedTaskDrop`) — same
  // shape as SwiftUI's `handleGroupedTaskDrop`/`handleHeadingDrop`.

  /// Right-click on blank list space, project pages only — where "New
  /// Section" lives when there's no heading row to right-click yet
  /// (registry `project.blankSpace`).
  private func buildBlankSpaceMenu() -> NSMenu {
    KitRegistryMenu.build(RegistryActions.menu(.projectBlankSpace)) { [weak self] id in
      guard let self, id == .sectionNew, case .project = self.filter else { return nil }
      return .init { self.menuNewSection() }
    }
  }

  /// The page title's own navigation dropdown — the AppKit counterpart of
  /// `TaskNavMenu`: every sidebar destination in the SAME order (smart
  /// lists, top-level projects, each area + its projects), a checkmark on
  /// whichever one is current, jump on click.
  ///
  /// The smart-list set and order come from
  /// `KitSidebarDestination.smartLists` — the SAME list the AppKit sidebar
  /// builds its rows from (and, one level down, the same
  /// `TaskDestinations.sidebarRoutes` the SwiftUI sidebar and `TaskNavMenu`
  /// read). That's what keeps the dropdown from drifting: it used to spell
  /// its four rows out by hand and silently lost Next and Repeating when the
  /// sidebar gained them. Titles and icons ride off `Route` for the same
  /// reason. Built fresh on every click (like `TaskNavMenu`'s lazy
  /// `menuContent`), not cached — structure changes shouldn't leave a stale
  /// menu around.
  private func buildNavMenu() -> NSMenu {
    let menu = NSMenu()
    let snapshot = StructureCache.snapshot(in: context)

    // One row per destination. Title and icon both ride off the destination
    // (`Route`-backed), so a menu row can't label or picture a list
    // differently from its sidebar row.
    func destItem(_ destination: KitSidebarDestination) -> NSMenuItem {
      let menuItem = NSMenuItem(title: destination.title,
                                action: #selector(navMenuSelect(_:)), keyEquivalent: "")
      menuItem.target = self
      menuItem.image = NSImage(systemSymbolName: destination.symbol,
                               accessibilityDescription: nil)
      menuItem.representedObject = destination
      // Next is its own pane, so the task list never reads as current while
      // it's showing — the checkmark only ever lands on a filter row.
      if case .filter(let destFilter, _) = destination {
        menuItem.state = destFilter == self.filter ? .on : .off
      }
      return menuItem
    }

    func projectItem(_ project: Project) -> NSMenuItem {
      destItem(.filter(.project(project.id), title: project.title))
    }

    for destination in KitSidebarDestination.smartLists(in: .top, context: context) {
      menu.addItem(destItem(destination))
    }

    let topLevel = snapshot.projects.filter { $0.area == nil && $0.status == .active }
    if !topLevel.isEmpty {
      menu.addItem(.separator())
      for project in topLevel { menu.addItem(projectItem(project)) }
    }

    for area in snapshot.areas {
      let areaProjects = snapshot.projects.filter { $0.area == area.id && $0.status == .active }
      menu.addItem(.separator())
      menu.addItem(destItem(.filter(.area(area.id), title: area.title)))
      for project in areaProjects { menu.addItem(projectItem(project)) }
    }

    let bottomSmartLists = KitSidebarDestination.smartLists(in: .bottom, context: context)
    if !bottomSmartLists.isEmpty {
      menu.addItem(.separator())
      for destination in bottomSmartLists { menu.addItem(destItem(destination)) }
    }

    return menu
  }

  @objc private func navMenuSelect(_ sender: NSMenuItem) {
    guard let destination = sender.representedObject as? KitSidebarDestination else { return }
    // Same path Quick Find and a group-header click use — steer the
    // sidebar, which drives the list, so a jump always leaves the two in
    // agreement.
    onNavigate?(destination)
  }

  /// Right-click on a heading row (registry `project.heading`): rename (same
  /// field-editor path as any task), a new task in the section, and delete —
  /// nothing else on the normal task menu applies to a section divider.
  private func buildHeadingContextMenu() -> NSMenu {
    KitRegistryMenu.build(RegistryActions.menu(.projectHeading)) { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .sectionRename: return .init { self.beginEditSelectedRow() }
      case .sectionNewTask: return .init { self.createTaskUnderSelectedHeading() }
      case .sectionDelete: return .init { self.menuDeleteHeading() }
      default: return nil
      }
    }
  }

  /// Right-click on a Get started step (registry `notice.getStartedStep`):
  /// the same things the keyboard does (Return, ⌘K) plus hiding the
  /// checklist. Nothing from the task menu applies to a step.
  private func buildNoticeStepMenu() -> NSMenu {
    let steps = selectedNoticeSteps
    let allDone = !steps.isEmpty && steps.allSatisfy(\.done)
    return KitRegistryMenu.build(RegistryActions.menu(.noticeGetStartedStep)) { [weak self] id in
      guard let self else { return nil }
      switch id {
      case .noticeOpenStep:
        return .init(perform: steps.isEmpty ? nil : { self.menuOpenNoticeStep() })
      case .noticeToggleStep:
        return .init(variant: allDone ? .active : .base,
                     perform: steps.isEmpty ? nil : { self.toggleSelectedNoticeSteps() })
      // A beta row has no Hide Get Started: the card's own button hides it.
      case .noticeHideGetStarted:
        guard steps.allSatisfy({ $0.getStartedID != nil }) else { return nil }
        return .init { self.dismissNotice(.getStarted) }
      default: return nil
      }
    }
  }

  /// Import, Ignore, Delete: the SwiftUI reminder row's menu.
  private func buildReminderMenu(_ id: String) -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false
    let busy = bulkImportingReminders || importingReminderID != nil
    func add(_ copyID: String, _ symbol: String, _ action: Selector) {
      let item = NSMenuItem(title: RegistrySettings.copy("reminders_inbox", copyID),
                            action: action, keyEquivalent: "")
      item.target = self
      item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
      item.representedObject = id
      item.isEnabled = !busy
      menu.addItem(item)
    }
    add("menuImport", "arrow.down", #selector(menuImportReminder(_:)))
    add("menuIgnore", "eye.slash", #selector(menuIgnoreReminder(_:)))
    menu.addItem(.separator())
    add("menuDelete", "trash", #selector(menuDeleteReminder(_:)))
    return menu
  }

  @objc private func menuImportReminder(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    importReminder(id)
  }

  @objc private func menuIgnoreReminder(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    RemindersBridge.shared.setIgnored(true, id: id)
    reminderPairs.removeAll { $0.view.id == id }
    reload()
    toastStore.show(RegistryToasts.ignoredReminder()) { [weak self] in
      RemindersBridge.shared.setIgnored(false, id: id)
      self?.refreshReminders()
    }
  }

  @objc private func menuDeleteReminder(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String,
          let pair = reminderPairs.first(where: { $0.view.id == id }) else { return }
    KitPrompt.confirmDestructive(RegistryPrompts.prompt(.deleteReminder),
                                 in: view.window) { [weak self] in
      do {
        try RemindersBridge.shared.delete([pair.reminder])
      } catch {
        SeptenaLog.error("Reminders delete", error)
        return
      }
      self?.reminderPairs.removeAll { $0.view.id == id }
      self?.reload()
    }
  }

  /// New Task in Section: a titleless row filed under the selected heading,
  /// open for typing — the same as the SwiftUI page's heading menu.
  private func createTaskUnderSelectedHeading() {
    let row = tableView.selectedRow
    guard rows.indices.contains(row), let heading = rows[row].task, heading.isHeading,
          case .project(let projectId) = filter else { return }
    commitOpenEdits()
    let task = mutator.create(title: "", area: nil, project: projectId,
                              scheduled: nil, today: false, deferPush: true, atBottom: true)
    mutator.setHeading(id: task.id, heading: heading.id)
    pendingNewTaskId = task.id
    reload(animated: false)
    guard let newRow = rows.firstIndex(where: { $0.task?.id == task.id }) else { return }
    tableView.selectRowIndexes([newRow], byExtendingSelection: false)
    tableView.scrollRowToVisible(newRow)
    beginEditingRow(newRow)
  }

  private func menuOpenNoticeStep() {
    guard let step = selectedNoticeSteps.first else { return }
    openNoticeStep(step)
  }

  /// True when the list is showing a project (the only surface where headings live).
  var isViewingProject: Bool {
    if case .project = filter { return true }
    return false
  }

  /// Create a new heading in the current project and focus its title for typing.
  func createSection() {
    menuNewSection()
  }

  /// Project header `…` overflow menu: New Section + New Task, built from
  /// canonical registry titles so the Mac project header mirrors iOS's `…`.
  private func buildProjectOverflowMenu(_ projectID: String) -> NSMenu {
    KitRegistryMenu.build([
      RegistryMenuEntry.slot(
        id: "project.newSection",
        title: RegistryActions.title(.sectionNew),
        sfSymbol: "rectangle.split.1x2"
      ) { [weak self] in self?.menuNewSection() },
      RegistryMenuEntry.slot(
        id: "project.newTask",
        title: RegistryActions.title(.appNewTask),
        sfSymbol: "checkmark.circle"
      ) { [weak self] in self?.createTask() },
      RegistryMenuEntry.slot(
        id: RegistryActionID.projectShare.rawValue,
        title: RegistryActions.title(.projectShare),
        sfSymbol: RegistryIcons.sfSymbol(for: "action.share_project")
      ) { SeptenaSharing.present(projectID: projectID) },
      // Sort By for this project (docs/LIST_SORT_SPEC.md §6).
      .divider(id: "project.sortDivider"),
      ListSortMenuNodes.submenu(for: .project(projectID)),
    ])
  }

  /// Non-nil when a brand-new task draft inside a project starts with `# `
  /// and should convert into a project heading on commit (#209). Never fires
  /// outside projects, never on edits, and never on `## ` or bare `# `.
  private func headingPrefixForNewTask(
    title: String,
    task: SeptenaTask
  ) -> (title: String, projectId: String)? {
    guard case .project(let projectId) = filter,
          !task.isHeading,
          task.project == projectId,
          let headingTitle = TaskTitleText.headingPrefixTitle(title)
    else { return nil }
    return (headingTitle, projectId)
  }

  /// Replace a brand-new push-deferred task draft with a project heading
  /// (`# Design` → heading `Design`), record creation undo, reload, and select it.
  private func convertNewTaskDraftToHeading(draft: SeptenaTask,
                                            title: String,
                                            projectId: String) {
    let created = mutator.createHeading(title: title, project: projectId,
                                        afterHeadingID: draft.heading)
    mutator.purge(id: draft.id)
    if let created {
      TaskUndo.recordHeadingCreate(id: created.id, title: title,
                                   project: projectId, position: created.position,
                                   mutator: mutator)
    }
    reload(animated: false)
    if let id = created?.id,
       let row = rows.firstIndex(where: { $0.task?.id == id }) {
      tableView.selectRowIndexes([row], byExtendingSelection: false)
      tableView.scrollRowToVisible(row)
    }
  }

  /// New Section lands as a named row and opens for editing, the way ⌘N lands
  /// a new task and the way Finder lands a new folder. It used to stop the app
  /// with a modal text prompt while the row it was about to create sat right
  /// there, editable.
  private func menuNewSection() {
    guard case .project(let projectId) = filter else { return }
    commitOpenEdits()
    guard let heading = mutator.createHeading(
      title: RegistryActions.title(.sectionNew),
      project: projectId) else { return }
    pendingNewTaskId = heading.id
    reload(animated: false)
    guard let row = rows.firstIndex(where: { $0.task?.id == heading.id }) else { return }
    tableView.selectRowIndexes([row], byExtendingSelection: false)
    tableView.scrollRowToVisible(row)
    beginEditingRow(row)
  }

  // MARK: - Clear logged (issue #208)

  /// Right-click on a project's or area's logged footer: "Clear Logged…",
  /// the same registry menu the SwiftUI footer shows on long press.
  private func buildLoggedFooterMenu() -> NSMenu {
    KitRegistryMenu.build(RegistryActions.menu(.scopeLoggedFooter)) { [weak self] id in
      guard let self, id == .loggedClear else { return nil }
      return .init { self.menuClearLogged() }
    }
  }

  /// The project's or area's own name for the clear prompt.
  private var scopeDisplayName: String {
    let snapshot = StructureCache.snapshot(in: context)
    let name: String?
    switch filter {
    case .project(let id): name = snapshot.projects.first { $0.id == id }?.title
    case .area(let id): name = snapshot.areas.first { $0.id == id }?.title
    default: name = nil
    }
    guard let name, !name.isEmpty else { return filter.title }
    return name
  }

  /// Ask with the registry `clearLogged` copy (page name and exact count),
  /// then soft-delete to Recently Deleted. Undo is recorded at the gesture;
  /// the toast undoes this batch only, same ticket pattern as
  /// `deleteSelection`.
  private func menuClearLogged() {
    commitOpenEdits()
    let ids = loggedClearIDs
    guard !ids.isEmpty else { return }
    let copy = RegistryPrompts.clearLogged(count: ids.count, name: scopeDisplayName)
    KitPrompt.confirmDestructive(copy, in: view.window) { [weak self] in
      guard let self else { return }
      TaskUndo.recordDelete(ids: ids, mutator: self.mutator)
      let ticket = TaskUndoTicket()
      for id in ids { self.mutator.delete(id: id) }
      self.toastStore.show(RegistryToasts.deletedBulk(count: ids.count)) { [weak self, mutator] in
        ticket.undo { for id in ids { mutator.restore(id: id) } }
        self?.reload()
      }
      self.reload()
    }
  }

  private func menuDeleteHeading() {
    let row = tableView.selectedRow
    guard row >= 0, let heading = rows[row].task, heading.isHeading else { return }
    // Registry copy, the same prompt TaskListView's confirmationDialog shows.
    let headingId = heading.id
    KitPrompt.confirmDestructive(RegistryPrompts.prompt(.deleteSection), in: view.window) { [weak self] in
      guard let self else { return }
      self.mutator.delete(id: headingId)
      self.reload()
    }
  }
}

// MARK: - Menu validation

extension SeptenaKitTaskListController: NSMenuItemValidation {
  /// The page title's navigation dropdown is the one selector-based menu
  /// left here; the row menus are registry menus whose items carry their own
  /// enabled state (`KitRegistryMenu`).
  func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
    switch menuItem.action {
    case #selector(navMenuSelect(_:)):
      return true
    default:
      return hasActionableSelection
    }
  }
}

// MARK: - Table data source / delegate

extension SeptenaKitTaskListController: NSTableViewDataSource, NSTableViewDelegate {
  func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

  /// Always false, deliberately — NOT `if case .header = rows[row] { true }`.
  /// A `.header` row already gets full custom appearance from `KitCardRowView`
  /// + `KitGroupHeaderCell` (the same mechanism `.screenTitle` uses, which
  /// DOES render at its intended size). Marking it a group row on top of that
  /// let AppKit's own system "section header" text style — small, secondary
  /// color, semibold — fight the cell's own font, and it wins: that's why
  /// `KitGroupHeaderCell`'s font bumps kept visually not-landing no matter
  /// how large `Self.font` was set. `shouldSelectRow` already excludes
  /// headers from selection on its own (`rows[row].task != nil`), so nothing
  /// downstream actually needed `isGroupRow` to be true.
  func tableView(_ tableView: NSTableView, isGroupRow row: Int) -> Bool { false }

  /// Type-select matches the task TITLE — the cell's own string would be the
  /// chip or the date. Rows with no task (headers, events) don't take part.
  func tableView(_ tableView: NSTableView, typeSelectStringFor tableColumn: NSTableColumn?,
                 row: Int) -> String? {
    guard rows.indices.contains(row) else { return nil }
    return rows[row].task?.title ?? rows[row].noticeStep?.title
      ?? rows[row].standaloneNotice?.title ?? rows[row].doNotice?.title
  }

  func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool {
    // The add-row line is selectable even though it carries no task, so
    // arrow-nav reaches it and Return activates it. Every other taskless row
    // (headers, screen title, logged footer) stays unselectable.
    if case .newProject = rows[row] { return true }
    // A leaving row is not selectable while it holds (docs/TASK_LEAVE_MOTION_SPEC.md §5.5).
    if let id = rows[row].task?.id, leavingRows[id] != nil { return false }
    // A project in an area page's project card is a row too (#850): ↑/↓ reach
    // it in screen order and Return opens it. It carries no task, so
    // `actionableSelection` keeps every task command off it.
    if case .projectTarget = rows[row] { return true }
    // Get started steps are list rows too; the notice header above them is
    // not (it has no task and no step).
    if case .noticeStep = rows[row] { return true }
    // A standalone notice is a row too: ↑/↓ reach it, ⌘K dismisses it.
    if rows[row].standaloneNotice != nil || rows[row].doNotice != nil { return true }
    return rows[row].task != nil
  }

  /// The system row swipe (ADR 0083): a trackpad swipe on a task row shows
  /// the registry slots `swipeActions` (leading = Select, trailing = Delete).
  /// `NSTableView` runs the gesture and its full-swipe; no hand-built swipe.
  /// Select on the Mac toggles the row in the table selection (as ⌘-click
  /// does) and reads Deselect on a selected row. Delete runs the same
  /// undoable path as ⌘⌫, on this row only. Gated like iOS: no swipe on
  /// headings, taskless rows, the trash, a leaving or dragged row, or a row
  /// with an open composer or title editor.
  func tableView(_ tableView: NSTableView, rowActionsForRow row: Int,
                 edge: NSTableView.RowActionEdge) -> [NSTableViewRowAction] {
    guard rows.indices.contains(row), let task = rows[row].task, !task.isHeading,
          !showingRecentlyDeleted, !isDragActive, leavingRows[task.id] == nil,
          composingTaskId != task.id, editingTaskId != task.id else { return [] }
    let ids = edge == .leading ? RegistryActions.swipeLeading : RegistryActions.swipeTrailing
    let isSelected = tableView.selectedRowIndexes.contains(row)
    return ids.compactMap { id in
      let destructive = RegistryActions.destructive.contains(id)
      let deselects = id == .taskSelect && isSelected
      let action = NSTableViewRowAction(
        style: destructive ? .destructive : .regular,
        title: RegistryActions.title(id, deselects ? .remove : .base)
      ) { [weak self] _, _ in
        self?.performSwipe(id, onTaskId: task.id)
      }
      action.image = RegistryActions.sfSymbols[id].flatMap {
        NSImage(systemSymbolName: $0, accessibilityDescription: nil)
      }
      action.backgroundColor = destructive
        ? SeptenaKitTheme.overdueRed : AppearancePreferences.shared.accentNSColor
      return action
    }
  }

  /// Run a swipe slot on the task `taskId`. The row is found again by id: a
  /// reload can move it between the swipe and the tap.
  private func performSwipe(_ action: RegistryActionID, onTaskId taskId: String) {
    tableView.rowActionsVisible = false
    guard let row = rows.firstIndex(where: { $0.task?.id == taskId }),
          let task = rows[row].task else { return }
    switch action {
    case .taskSelect:
      if tableView.selectedRowIndexes.contains(row) {
        tableView.deselectRow(row)
      } else {
        tableView.selectRowIndexes([row], byExtendingSelection: true)
      }
    case .taskDelete:
      commitOpenEdits()
      deleteTasks([task])
    default:
      break
    }
  }

  func tableViewSelectionDidChange(_ notification: Notification) {
    // Selecting a different row while composing has to fold the open row
    // shut first — otherwise clicking elsewhere leaves an orphaned composer
    // (and any typed edits unsaved).
    if let composingId = composingTaskId,
       !(rows.indices.contains(tableView.selectedRow)
         && rows[tableView.selectedRow].task?.id == composingId) {
      collapseComposer(commit: true)
    }
    // Contiguous selection rounding depends on neighbors' selected-ness —
    // refresh every on-screen row so a former run-end re-squares when the
    // next row joins (AppKit only redraws the rows whose selected bit flipped).
    refreshSelectionJoins()
    // The inspector shows a single row; a multi-selection has no one subject.
    let selection = actionableSelection
    onSelectionChange?(selection.count == 1 ? selection.first : nil)
  }

  func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
    switch rows[row] {
    // Headers carry the air between cards, so they're taller than their text.
    // Section-starting headers get EXTRA margin above them (matching the
    // sidebar's per-top-level-area treatment) — area/project headers and
    // Upcoming's day headers; "Inbox"/"Agenda" are sub-groups within Today's
    // own flow and don't need the same visual break.
    case .header(let id, _, _, _, let detail, _):
      // Kept in sync with `KitGroupHeaderCell.font` (17pt).
      let base = 17 * FontScale.shared.factor + 26 + KitGroupHeaderCell.detailHeight(detail)
      return headerStartsSection(id) ? base + 10 : base
    // The page's own title — noticeably taller than an in-list header, the
    // same visual weight a big navigation title would carry.
    case .screenTitle: return SeptenaTypeScale.size(.title2) + 40
    case .sortIndicator: return KitSortIndicatorCell.height
    case .weeklyReflection(let reflection, let rhythm, let detailsOpen):
      return KitWeeklyReflectionCell.height(for: reflection, rhythm: rhythm, detailsOpen: detailsOpen)
    case .logbookBar: return 38
    case .tagFilterBar: return 34
    case .projectTarget: return SeptenaKitTheme.rowHeight
    case .task(let task, _):
      if task.isHeading {
        // Section break between cards — room above matching SwiftUI's
        // `headingRow` top padding so the divider isn't flush to the card.
        return SeptenaKitTheme.heading.pointSize + 28
      }
      if task.id == composingTaskId {
        return composerRowHeight ?? KitComposerCell.baseHeight
      }
      if let group = reviewRowGroup(task) {
        return KitReviewTaskCell.height(for: task, group: group,
                                        contextText: KitListPath.text(for: task, in: context) ?? TaskFilter.triage.title,
                                        link: trackedLinks[task.id],
                                        width: tableView.bounds.width)
      }
      return SeptenaKitTheme.rowHeight
        + (taskContext(for: task) == nil ? 0 : SeptenaKitTaskCell.subtitleExtra)
    case .levelOffer(let offer):
      return KitReviewTaskCell.height(for: offer, width: tableView.bounds.width)
    case .event: return SeptenaKitTheme.rowHeight
    // Blank band above it as tall as a group title, so the footer reads as
    // its own section, not glued to the last task (mz, 2026-11-20).
    case .fadedFooter(_, _, let detail):
      return KitLoggedFooterCell.topGap + SeptenaTypeScale.size(.footnote) + 24
        + KitLoggedFooterCell.detailHeight(detail)
    case .trackedFooter, .loggedFooter:
      return KitLoggedFooterCell.topGap + SeptenaTypeScale.size(.footnote) + 24
    case .newProject: return SeptenaKitTheme.rowHeight
    case .notesProposal(_, _, let currentNotes, let proposal):
      return KitNotesProposalLayout.height(
        currentNotes: currentNotes,
        proposal: proposal,
        rowWidth: tableView.bounds.width)
    case .containerNotes(let isArea, let id, let text):
      return KitContainerNotes.height(
        text: text,
        placeholder: isArea ? ContainerNotes.areaPlaceholder : ContainerNotes.projectPlaceholder,
        rowWidth: notesCellWidth ?? tableView.bounds.width,
        expanded: unfoldedNotes.contains(id))
    // Reminder rows read as task rows (they become tasks on click); their
    // header sits on the page like every other group header.
    case .reminder: return SeptenaKitTheme.rowHeight
    case .importAllReminders: return SeptenaKitTheme.rowHeight
    // Inline notices: one component, its height follows its content.
    case .notice(let notice): return KitNoticeCell.height(for: KitNotice(notice))
    case .noticeStep: return SeptenaKitTheme.rowHeight
    case .doNotice(let notice): return KitNoticeCell.height(for: notice.notice)
    }
  }

  /// Card geometry: a run of task rows between headers draws as one card,
  /// rounded only at its ends (KitCardRowView). Headers sit on the page.
  func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? {
    let identifier = NSUserInterfaceItemIdentifier("cardRow")
    let rowView = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitCardRowView
      ?? {
        let fresh = KitCardRowView()
        fresh.identifier = identifier
        return fresh
      }()
    rowView.selectionHighlightStyle = .none
    // Row views are recycled: a wash still fading on the row this view USED to
    // be would otherwise ride along onto an unrelated task.
    rowView.cancelPromoteWash()
    rowView.resetHover()
    // A recycled row must not inherit a finished leave exit; a row still in
    // its exit stays invisible.
    rowView.resetLeaveExit()
    rowView.resetTodaySettleIn()
    if let id = rows[row].task?.id, leavingRows[id]?.exiting == true {
      rowView.holdLeaveExitHidden()
    } else if leaveHeaderKeys.values.contains(where: { $0.contains(rows[row].key) }) {
      rowView.holdLeaveExitHidden()
    }
    applyCardGeometry(rowView, atRow: row)
    return rowView
  }

  private func applyCardGeometry(_ rowView: KitCardRowView, atRow row: Int) {
    // Compare only when the row HAS a task: `Optional == Optional` makes
    // nil == nil true, so every taskless row (the add-row line, headers)
    // read as composing AND title-editing whenever nothing was — which
    // suppressed `KitCardRowView`'s selection wash, so the selectable
    // add-row line could be selected but never looked it.
    let taskId = rows[row].task?.id
    let composing = taskId != nil && taskId == composingTaskId
    let editingTitle = taskId != nil && taskId == editingTaskId
    let isCard = rows[row].isCardRow
    let previousOnCard = isCard && row > 0 && rows[row - 1].isCardRow
    let nextOnCard = isCard && row + 1 < rows.count && rows[row + 1].isCardRow
    let hoverable = self.tableView(tableView, shouldSelectRow: row)
    rowView.applyGeometry(
      isComposing: composing,
      isEditingTitle: editingTitle,
      isCard: isCard,
      isFirstInGroup: !previousOnCard,
      isLastInGroup: !nextOnCard,
      isHoverable: hoverable
    )
    applySelectionJoins(rowView, atRow: row)
  }

  /// Selection-run joins for contiguous multi-select rounding. Only joins
  /// through adjacent card rows that are also selected — a header between
  /// two selected tasks breaks the visual run the same way it breaks a card.
  private func applySelectionJoins(_ rowView: KitCardRowView, atRow row: Int) {
    let selected = tableView.selectedRowIndexes
    guard selected.contains(row) else {
      rowView.joinsSelectedAbove = false
      rowView.joinsSelectedBelow = false
      return
    }
    rowView.joinsSelectedAbove = row > 0
      && selected.contains(row - 1)
      && rows[row - 1].isCardRow
    rowView.joinsSelectedBelow = row + 1 < rows.count
      && selected.contains(row + 1)
      && rows[row + 1].isCardRow
  }

  /// A row's corner rounding depends on its NEIGHBORS' card-row-ness
  /// (`isFirstInGroup`/`isLastInGroup`), not just its own content — so
  /// inserting/removing/moving a row can change the correct geometry for a
  /// SURVIVING neighbor that itself didn't change (e.g. completing the last
  /// item in a card leaves the new last item still square-cornered on the
  /// bottom, since `apply`'s content-diff only reloads rows whose own `Row`
  /// value changed, never a neighbor purely because it's now first/last).
  /// `insertRows`/`removeRows`/`moveRow` don't re-invoke `rowViewForRow` for
  /// unaffected rows, so on-screen row views need to be corrected directly
  /// rather than through the delegate. Only touches rows already on screen —
  /// cheap, and anything off-screen gets correct geometry the moment
  /// `rowViewForRow` dequeues it fresh.
  private func refreshCardGeometry() {
    tableView.enumerateAvailableRowViews { rowView, row in
      guard let cardRow = rowView as? KitCardRowView, rows.indices.contains(row) else { return }
      applyCardGeometry(cardRow, atRow: row)
    }
  }

  /// Same walk as `refreshCardGeometry`, but only the selection-join flags —
  /// called from `tableViewSelectionDidChange` so contiguous multi-select
  /// corners stay continuous without a full geometry pass.
  private func refreshSelectionJoins() {
    let selected = tableView.selectedRowIndexes
    let showsMarks = showsSelectionMarks
    tableView.enumerateAvailableRowViews { rowView, row in
      guard let cardRow = rowView as? KitCardRowView, rows.indices.contains(row) else { return }
      let prevAbove = cardRow.joinsSelectedAbove
      let prevBelow = cardRow.joinsSelectedBelow
      applySelectionJoins(cardRow, atRow: row)
      if cardRow.joinsSelectedAbove != prevAbove || cardRow.joinsSelectedBelow != prevBelow {
        cardRow.needsDisplay = true
      }
      // A notice draws its selection on its own fill, over the row.
      if let notice = cardRow.view(atColumn: 0) as? KitNoticeCell {
        notice.isRowSelected = selected.contains(row)
      }
      // Select mode (#841) starts and ends with the selection, so every
      // on-screen task row re-reads its mark here.
      let mark: Bool? = showsMarks ? selected.contains(row) : nil
      (cardRow.view(atColumn: 0) as? SeptenaKitTaskCell)?
        .setSelectionMark(mark)
    }
  }

  /// Select mode (#841): a multi-selection of two or more tasks. Every task row
  /// then shows the selection mark in its checkbox column, filled on the
  /// selected rows, the same as the touch Select mode on iPhone and Android.
  private var showsSelectionMarks: Bool {
    actionableSelection.count > 1
  }

  /// The mark `row` shows: nil outside select mode.
  private func selectionMark(forRow row: Int) -> Bool? {
    guard showsSelectionMarks else { return nil }
    return tableView.selectedRowIndexes.contains(row)
  }

  /// A click on a row's selection mark: the ⌘-click of that row.
  private func toggleSelectionMembership(id: String) {
    guard let row = rows.firstIndex(where: { $0.task?.id == id }) else { return }
    if tableView.selectedRowIndexes.contains(row) {
      tableView.deselectRow(row)
    } else {
      tableView.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: true)
    }
  }

  /// Put the insertion bar on the gap `dropAboveRow` names, or hide it.
  /// Above a card row the bar sits on the last points of the row before,
  /// like SwiftUI's `taskInsertionMark`: between the cells, clear of the
  /// card's rounded top. Above a header, a heading or a footer it sits on
  /// that row's top edge. The bar is a subview of the table, raised above
  /// the row views on every move, so no row or card ever covers it.
  private func syncDropMark() {
    guard let gap = dropAboveRow, !rows.isEmpty else {
      dropMark.isHidden = true
      return
    }
    let gapRow = min(max(gap, 0), rows.count)
    let height = KitDropLineView.height
    let y: CGFloat
    if gapRow >= rows.count {
      y = tableView.rect(ofRow: rows.count - 1).maxY - height
    } else if gapRow > 0, rows[gapRow].isCardRow {
      y = tableView.rect(ofRow: gapRow).minY - height
    } else {
      y = tableView.rect(ofRow: gapRow).minY
    }
    let width = tableView.bounds.width
    let inset = SeptenaKitLayout.inset(for: width)
    dropMark.frame = NSRect(x: inset, y: y, width: max(0, width - inset * 2), height: height)
    if dropMark.superview !== tableView || tableView.subviews.last !== dropMark {
      tableView.addSubview(dropMark, positioned: .above, relativeTo: nil)
    }
    dropMark.isHidden = false
  }

  // MARK: Drag & drop (reorder + re-file)

  /// Manual reorder applies wherever manual order is what's shown; archives
  /// don't reorder.
  private var allowsReorder: Bool {
    switch filter {
    case .review, .logbook, .faded, .recentlyDeleted: return false
    default: return true
    }
  }

  func tableView(_ tableView: NSTableView, pasteboardWriterForRow row: Int)
    -> NSPasteboardWriting? {
    guard let task = rows[row].task else { return nil }
    // Headings drag only on a project page (reorder among themselves).
    // Everywhere else they're not a row the user should lift.
    if task.isHeading {
      guard case .project = filter else { return nil }
    }
    let item = NSPasteboardItem()
    item.setString(task.id, forType: .septenaTask)
    return item
  }

  /// A drag that starts here holds reloads until it ends (`isDragActive`).
  func tableView(_ tableView: NSTableView, draggingSession session: NSDraggingSession,
                 willBeginAt screenPoint: NSPoint, forRowIndexes rowIndexes: IndexSet) {
    isDragActive = true
  }

  func tableView(_ tableView: NSTableView, draggingSession session: NSDraggingSession,
                 endedAt screenPoint: NSPoint, operation: NSDragOperation) {
    endDragHold()
  }

  /// Let held reloads through again — the drag dropped, ended, or left.
  private func endDragHold() {
    dropAboveRow = nil
    dropFeel.clear()
    guard isDragActive else { return }
    isDragActive = false
    flushHeldReload()
  }

  func tableView(_ tableView: NSTableView, validateDrop info: NSDraggingInfo,
                 proposedRow row: Int,
                 proposedDropOperation operation: NSTableView.DropOperation)
    -> NSDragOperation {
    let result = validateTaskDrop(info, proposedRow: row, operation: operation)
    // Trackpad tick each time the drag snaps to a new slot (docs/HAPTICS_SPEC.md
    // §4): the gap the insertion bar shows, or the row a file lands on.
    if result.isEmpty {
      dropFeel.show(nil)
    } else if let gap = dropAboveRow {
      dropFeel.show("gap:\(gap)")
    } else {
      dropFeel.show("row:\(row)")
    }
    return result
  }

  private func validateTaskDrop(_ info: NSDraggingInfo, proposedRow row: Int,
                                operation: NSTableView.DropOperation) -> NSDragOperation {
    if KitDrag.ids(from: info).isEmpty {
      // External Finder file drop onto a task row (`docs/ATTACHMENTS_MAC_PARITY_SPEC.md` §3).
      if rows.indices.contains(row),
         let targetTask = rows[row].task, !targetTask.isHeading,
         let urls = info.draggingPasteboard.readObjects(
           forClasses: [NSURL.self],
           options: [.urlReadingFileURLsOnly: true]
         ) as? [URL], !urls.isEmpty {
        dropAboveRow = nil
        tableView.setDropRow(row, dropOperation: .on)
        return .copy
      }
      dropAboveRow = nil
      return []
    }
    guard allowsReorder else {
      dropAboveRow = nil
      return []
    }
    let ids = KitDrag.ids(from: info)
    let gap = dropGap(ids: ids, info: info, proposedRow: row, operation: operation)
    // Agenda drop (docs/AGENDA_SCHEDULING_SPEC.md §5): works even when Today
    // is sorted, and rejects headings, completed tasks, and Inbox proposals
    // with no mark.
    if agendaDropContext(at: gap) != nil {
      guard isValidAgendaDrop(ids: ids) else {
        dropAboveRow = nil
        return []
      }
      isDragActive = true
      if gap != row || operation != .above {
        tableView.setDropRow(gap, dropOperation: .above)
      }
      dropAboveRow = gap
      return .move
    }
    // Sort By (docs/LIST_SORT_SPEC.md §6): a sorted list has no drop between
    // rows. A drop that files the rows into another group still lands (they
    // take their sorted place there), and headings still reorder.
    if isSortedList, !sortedDropFiles(ids: ids, at: gap) {
      dropAboveRow = nil
      return []
    }
    // From the first hover until the drop, the rows this indicator points
    // at must be the rows `acceptDrop` resolves: hold sync reloads.
    isDragActive = true
    // Always a gap, never `.on`: `acceptDrop` then gets exactly the gap the
    // bar shows.
    if gap != row || operation != .above {
      tableView.setDropRow(gap, dropOperation: .above)
    }
    dropAboveRow = gap
    return .move
  }

  /// The gap a task drag lands in: the row edge nearest the pointer.
  ///
  /// AppKit proposes `.above` only in a thin band at a row edge and `.on`
  /// over the rest of the row. An `.on` row becomes the gap above it when
  /// the pointer is in its upper half, the gap below it in its lower half,
  /// so the bar follows the pointer and every gap between two tasks is easy
  /// to hit. Then the gap is kept to the open work: below the page title
  /// and its bars, above the logged / faded footer. A heading drag on a
  /// project page snaps to a section edge (above a heading, or after the
  /// last section), because a heading moves with its whole section.
  private func dropGap(ids: [String], info: NSDraggingInfo,
                       proposedRow row: Int,
                       operation: NSTableView.DropOperation) -> Int {
    var gap = row
    if operation == .on, rows.indices.contains(row) {
      let pointer = tableView.convert(info.draggingLocation, from: nil)
      gap = pointer.y < tableView.rect(ofRow: row).midY ? row : row + 1
    }
    gap = min(max(gap, firstDropGap), rows.count)
    gap = clampDropRow(gap) ?? gap
    if filter == .today, rows.indices.contains(gap),
       case .header(let id, _, _, _, _, _) = rows[gap], id == "agenda",
       gap + 1 <= rows.count {
      gap = gap + 1
    }
    if case .project = filter, !ids.isEmpty {
      let headingIds = Set(rows.compactMap(\.task).filter(\.isHeading).map(\.id))
      if ids.allSatisfy({ headingIds.contains($0) }) {
        let dragged = Set(ids)
        // After the last section: above the Checklist's Checked group or the
        // footers, whichever comes first.
        let end = rows.indices.first { index in
          guard index >= firstDropGap else { return false }
          switch rows[index] {
          case .header, .fadedFooter, .trackedFooter, .loggedFooter: return true
          default: return false
          }
        } ?? rows.count
        gap = (gap..<rows.count).first { index in
          guard let task = rows[index].task else { return false }
          return task.isHeading && !dragged.contains(task.id)
        }.map { min($0, end) } ?? end
      }
    }
    return gap
  }

  /// The first gap a drag can land in: below the page title, its sort and
  /// Do notices, the tag and Logbook bars and the container notes. A gap up
  /// there still files at the top of the list, so the bar shows where the
  /// row lands.
  private var firstDropGap: Int {
    rows.firstIndex { row in
      switch row {
      case .screenTitle, .sortIndicator, .doNotice, .logbookBar, .tagFilterBar,
           .containerNotes, .notesProposal, .weeklyReflection:
        return false
      default:
        return true
      }
    } ?? rows.count
  }

  func tableView(_ tableView: NSTableView, acceptDrop info: NSDraggingInfo,
                 row: Int, dropOperation: NSTableView.DropOperation) -> Bool {
    dropFeel.clear()
    let landed = acceptTaskDrop(info, row: row)
    // The drop is a write that landed: one trackpad commit as the click lifts.
    if landed { KitHaptics.commit() }
    return landed
  }

  private func acceptTaskDrop(_ info: NSDraggingInfo, row: Int) -> Bool {
    dropAboveRow = nil
    // Release the hold BEFORE writing: `rows` is still exactly what the
    // indicator showed (nothing reloads until the explicit `reload()` below —
    // the mutators' notifications coalesce onto the next run-loop turn).
    isDragActive = false
    // Every exit (a refused drop included) lets a held sync reload through.
    defer { flushHeldReload() }
    let ids = KitDrag.ids(from: info)
    if ids.isEmpty {
      guard rows.indices.contains(row),
            let targetTask = rows[row].task, !targetTask.isHeading,
            let urls = info.draggingPasteboard.readObjects(
              forClasses: [NSURL.self],
              options: [.urlReadingFileURLsOnly: true]
            ) as? [URL], !urls.isEmpty else { return false }
      let added = KitAttachmentPasteHelper.attachFiles(urls, to: targetTask.id, presentErrorIn: view.window)
      if added > 0 {
        refreshComposerRow(taskId: targetTask.id)
        reload()
      }
      return added > 0
    }
    let insertAt = clampDropRow(row) ?? row

    // Agenda drop (docs/AGENDA_SCHEDULING_SPEC.md §5): drop onto any gap
    // between Agenda rows (or above the first) assigns sequential start times
    // in one undo step before the reorder path runs.
    if let agenda = agendaDropContext(at: insertAt) {
      return acceptAgendaDrop(ids: ids, agenda: agenda)
    }

    // Project pages: group-aware drop (file under a heading + reorder
    // within the group, or reorder headings among themselves). Mirrors
    // `TaskListView.handleGroupedTaskDrop` / `handleHeadingDrop`.
    if case .project(let projectId) = filter {
      return acceptProjectDrop(ids: ids, at: insertAt, projectId: projectId)
    }

    // A sorted list only files (see `validateDrop`): no order is written.
    if isSortedList {
      let filingBefore = ids.compactMap { LocalCache.task(id: $0, in: context) }
        .map(TaskUndo.FilingSnapshot.init)
      guard refileIfGroupedDrop(ids: ids, at: insertAt) else { return false }
      TaskUndo.recordMove(before: filingBefore, context: context, mutator: mutator)
      reload()
      return true
    }

    let dragged = Set(ids)
    // Order within the RECEIVING group only — the open task rows between the
    // headers around the gap. A neighbour from a different group (grouped
    // Today's next list, Upcoming's next day) has an unrelated order key.
    let bounds = groupBounds(aroundGap: insertAt)
    func orderable(_ row: Row) -> SeptenaTask? {
      guard let task = row.task, !task.isHeading, task.status == .open,
            !dragged.contains(task.id) else { return nil }
      return task
    }
    let sequence = rows[bounds].compactMap(orderable)
    let insertion = rows[bounds.lowerBound..<max(bounds.lowerBound, insertAt)]
      .compactMap(orderable).count

    // Undo: one ⌘Z puts back order, filing and day together (one event, one
    // undo group). Captured before any write.
    let positionsBefore = TaskUndo.reorderSnapshot(of: sequence.map(\.id) + ids, lane: orderLane, in: context)
    let draggedTasks = ids.compactMap { LocalCache.task(id: $0, in: context) }
    let filingBefore = draggedTasks.map(TaskUndo.FilingSnapshot.init)
    let scheduleBefore = draggedTasks.map(TaskUndo.ScheduleSnapshot.init)

    // Re-file and re-date FIRST: re-homing resets `position` to the top of
    // the new home, so ordering has to be written after it, not before.
    let refiled = refileIfGroupedDrop(ids: ids, at: insertAt)
    let rescheduled = rescheduleIfUpcomingDrop(ids: ids, at: insertAt)
    // Through the shared midpoint-with-renumber fallback, so an exhausted
    // gap can't land the row next to the wrong neighbour. On a banded list
    // the drop stays in its band and writes the manual order (ADR 0069).
    if let drop = manualDrop(ids: ids, shown: sequence, insertion: insertion) {
      applyManualOrder(ids: ids, into: drop.sequence, at: drop.insertion)
    }

    if refiled {
      TaskUndo.recordMove(before: filingBefore, context: context, mutator: mutator)
    }
    if rescheduled {
      TaskUndo.recordScheduleChange(
        name: String(localized: "Change When", comment: "SeptenaKit: undo action"),
        before: scheduleBefore, context: context, mutator: mutator)
    }
    TaskUndo.recordReorder(positionsBefore, context: context, mutator: mutator)
    reload()
    return true
  }

  private struct AgendaDropContext {
    let day: String
    let dayStart: Date
    let entries: [AgendaEntry<SeptenaTask>]
    let gap: Int
  }

  /// Resolves whether table gap `gap` lies inside an Agenda card (on Today or
  /// an Upcoming day). Returns the day, the card's `AgendaEntry` rows, and the
  /// gap index (`0...entries.count`) within them.
  private func agendaDropContext(at gap: Int) -> AgendaDropContext? {
    switch filter {
    case .today:
      guard let headerIdx = rows.firstIndex(where: {
        if case .header(let id, _, _, _, _, _) = $0 { return id == "agenda" }
        return false
      }) else { return nil }
      let today = DayClock.appToday
      let start = headerIdx + 1
      var entries: [AgendaEntry<SeptenaTask>] = []
      var idx = start
      while idx < rows.count {
        switch rows[idx] {
        case .event(let event):
          entries.append(.event(event.item))
        case .task(let task, _) where !task.isHeading && !task.isInTriageBand
            && AgendaOrder.minute(of: task, today: today) != nil:
          entries.append(.task(task))
        default:
          break
        }
        if entries.count != idx - start + 1 { break }
        idx += 1
      }
      guard !entries.isEmpty, gap >= start, gap <= idx else { return nil }
      let dayStart = SeptenaDate.startOfDay(for: today) ?? Calendar.current.startOfDay(for: Date())
      return AgendaDropContext(day: today, dayStart: dayStart, entries: entries, gap: gap - start)

    case .upcoming:
      let clamped = min(max(gap, 0), rows.count)
      var headerIdx: Int?
      var dayKey: String?
      for index in stride(from: clamped - 1, through: 0, by: -1) {
        if case .header(let id, _, _, _, _, _) = rows[index] {
          headerIdx = index
          if id.hasPrefix("day-") { dayKey = String(id.dropFirst(4)) }
          break
        }
      }
      guard let headerIdx, let day = dayKey else { return nil }
      let start = headerIdx + 1
      var entries: [AgendaEntry<SeptenaTask>] = []
      var idx = start
      while idx < rows.count {
        switch rows[idx] {
        case .event(let event):
          entries.append(.event(event.item))
        case .task(let task, _) where !task.isHeading
            && AgendaOrder.minute(of: task, onDay: day) != nil:
          entries.append(.task(task))
        default:
          break
        }
        if entries.count != idx - start + 1 { break }
        idx += 1
      }
      guard !entries.isEmpty, gap >= start, gap <= idx else { return nil }
      let dayStart = SeptenaDate.startOfDay(for: day) ?? Calendar.current.startOfDay(for: Date())
      return AgendaDropContext(day: day, dayStart: dayStart, entries: entries, gap: gap - start)

    default:
      return nil
    }
  }

  private func isAgendaDroppable(_ task: SeptenaTask) -> Bool {
    !task.isHeading && task.status == .open && !task.isProposalBox
  }

  /// Resolves `ids` from on-screen rows first (falling back to single-id store
  /// lookups for cross-window drags) and returns them only when every id is an
  /// open, non-heading, non-proposal task.
  private func agendaDroppableTasks(for ids: [String]) -> [SeptenaTask]? {
    guard !ids.isEmpty else { return nil }
    let onScreen = Dictionary(rows.compactMap(\.task).map { ($0.id, $0) },
                              uniquingKeysWith: { a, _ in a })
    var seen = Set<String>()
    var resolved: [SeptenaTask] = []
    for id in ids where seen.insert(id).inserted {
      guard let task = onScreen[id] ?? LocalCache.task(id: id, in: context),
            isAgendaDroppable(task) else { return nil }
      resolved.append(task)
    }
    return resolved.isEmpty ? nil : resolved
  }

  private func isValidAgendaDrop(ids: [String]) -> Bool {
    agendaDroppableTasks(for: ids) != nil
  }

  private func acceptAgendaDrop(ids: [String], agenda: AgendaDropContext) -> Bool {
    guard let tasks = agendaDroppableTasks(for: ids) else { return false }
    let draggedIDs = Set(tasks.map(\.id))
    let isToday = agenda.day == DayClock.appToday
    let remainingTimed = agenda.entries.filter { entry in
      switch entry {
      case .event(let item): return !item.isAllDay
      case .task(let task): return !draggedIDs.contains(task.id)
      }
    }
    if remainingTimed.isEmpty {
      let allAlreadyTimedOnDay = tasks.allSatisfy { task in
        isToday
          ? AgendaOrder.minute(of: task, today: agenda.day) != nil
          : AgendaOrder.minute(of: task, onDay: agenda.day) != nil
      }
      if allAlreadyTimedOnDay { return false }
    }
    let (above, below) = AgendaOrder.dropNeighbors(
      in: agenda.entries, at: agenda.gap, excluding: draggedIDs, dayStart: agenda.dayStart
    )
    let starts = AgendaOrder.dropStarts(above: above, below: below,
                                        durations: tasks.map(\.durationMinutes))
    let before = tasks.map(TaskUndo.ScheduleSnapshot.init)
    let targetDate = SeptenaDate.parse(agenda.day)
    var changed = false
    for (task, startMinute) in zip(tasks, starts) {
      let hhmm = AgendaOrder.hhmm(minute: startMinute)
      let duration = task.durationMinutes.flatMap { $0 > 0 ? $0 : nil } ?? AgendaOrder.defaultDurationMinutes
      let needsTodayMove = isToday && task.scheduled != nil && task.scheduled != agenda.day
      let needsDayMove = !isToday && task.scheduled != agenda.day
      let needsTimeWrite = needsTodayMove || needsDayMove
        || task.startTime != hhmm
        || task.durationMinutes != duration
        || (isToday && !task.isOnToday)
      guard needsTimeWrite else { continue }
      if needsTodayMove {
        guard let mode = rescheduleMode(for: task, newDate: targetDate) else { continue }
        mutator.apply(.putOnToday, to: task.id, mode: mode)
      } else if needsDayMove, let targetDate {
        guard let mode = rescheduleMode(for: task, newDate: targetDate) else { continue }
        mutator.apply(.scheduleFor(targetDate), to: task.id, mode: mode)
      }
      mutator.apply(.setTimeSlot(startTime: hhmm, durationMinutes: duration, timeZone: task.timeZone),
                    to: task.id)
      changed = true
    }
    guard changed else { return false }
    noteInboxGesture(ids: tasks.map(\.id))
    TaskUndo.recordSetTime(before: before, context: context, mutator: mutator)
    reload()
    return true
  }

  /// In a sorted list, whether a drop at `gap` files the rows somewhere new:
  /// headings reordering on a project page, a task under another heading, or
  /// a task into another group of grouped Today / Anytime (the same target
  /// `refileIfGroupedDrop` reads). Reads `rows` first, the store only for a
  /// row this table does not show (a drag from another window).
  private func sortedDropFiles(ids: [String], at gap: Int) -> Bool {
    guard !ids.isEmpty else { return false }
    let onScreen = Dictionary(rows.compactMap(\.task).map { ($0.id, $0) },
                              uniquingKeysWith: { a, _ in a })
    func task(_ id: String) -> SeptenaTask? { onScreen[id] ?? LocalCache.task(id: id, in: context) }
    if case .project = filter {
      let headingIds = Set(onScreen.values.filter(\.isHeading).map(\.id))
      if ids.allSatisfy({ headingIds.contains($0) }) { return true }
      let group = destinationHeading(aboveRow: gap - 1, headingIds: headingIds)
      return ids.contains { id in
        guard let t = task(id), !t.isHeading else { return false }
        return resolvedHeading(t, headingIds: headingIds) != group
      }
    }
    let grouped: Bool
    switch filter {
    case .today: grouped = todayGroupsByList
    case .unscheduled: grouped = true
    default: grouped = false
    }
    guard grouped else { return false }
    var targetProject: String?
    var targetArea: String?
    for index in stride(from: min(gap, rows.count) - 1, through: 0, by: -1) {
      if case .header(let id, _, _, _, _, _) = rows[index] {
        if id.hasPrefix("p-") { targetProject = String(id.dropFirst(2)) }
        if id.hasPrefix("a-") { targetArea = String(id.dropFirst(2)) }
        break
      }
    }
    return ids.contains { id in
      guard let t = task(id) else { return false }
      return t.project != targetProject || (targetProject == nil && t.area != targetArea)
    }
  }

  /// The rows of the group around a drop gap (or a row): from just below the
  /// nearest header / section heading above, to just above the next one.
  private func groupBounds(aroundGap gap: Int) -> Range<Int> {
    func isBreak(_ row: Row) -> Bool {
      if case .header = row { return true }
      return row.task?.isHeading == true
    }
    let gap = min(max(gap, 0), rows.count)
    var start = 0
    for index in stride(from: gap - 1, through: 0, by: -1) where isBreak(rows[index]) {
      start = index + 1
      break
    }
    var end = rows.count
    for index in gap..<rows.count where isBreak(rows[index]) {
      end = index
      break
    }
    return start..<max(start, end)
  }

  /// Upcoming: a drop under another day's header moves the task to THAT day
  /// (Things). The same write the When popover makes for a future date —
  /// `reschedule`, with the fixed-repeat question, then off Today — so the
  /// row lands in the bucket it was dropped in. Returns whether anything
  /// changed.
  private func rescheduleIfUpcomingDrop(ids: [String], at gap: Int) -> Bool {
    guard filter == .upcoming else { return false }
    var dayKey: String?
    for index in stride(from: min(gap, rows.count) - 1, through: 0, by: -1) {
      if case .header(let id, _, _, _, _, _) = rows[index] {
        if id.hasPrefix("day-") { dayKey = String(id.dropFirst(4)) }
        break
      }
    }
    guard let dayKey, let date = SeptenaDate.parse(dayKey) else { return false }
    let today = SeptenaDate.today
    var changed = false
    for id in ids {
      guard let task = LocalCache.task(id: id, in: context) else { continue }
      // The bucket `upcomingBuckets` filed it under — already there: no-op.
      let bucket = [task.scheduled, task.deadline].compactMap { $0 }.filter { $0 > today }.min()
      guard bucket != dayKey, let mode = rescheduleMode(for: task, newDate: date) else { continue }
      mutator.apply(.scheduleFor(date), to: id, mode: mode)
      changed = true
    }
    return changed
  }

  /// Drop row clamped to the open-work region — never into the logged
  /// footer or the completed rows it expands. Returns nil when `row` is
  /// already valid (so validateDrop can avoid a redundant setDropRow).
  private func clampDropRow(_ row: Int) -> Int? {
    guard let footer = rows.firstIndex(where: {
      switch $0 {
      case .fadedFooter, .trackedFooter, .loggedFooter: return true
      default: return false
      }
    }), row > footer else { return nil }
    return footer
  }

  /// Persist a manual-order drop — same midpoint-with-renumber-fallback
  /// `TaskListView.applyManualOrder` uses, so exhausted gaps don't silently
  /// land adjacent to the wrong neighbor. Writes the order of `orderLane`:
  /// Today's own order on Today, `position` everywhere else (#66).
  private func applyManualOrder(ids: [String], into sequence: [SeptenaTask], at insertion: Int) {
    let lane = orderLane
    let above = insertion > 0 ? sequence[insertion - 1].orderKey(in: lane) : nil
    let below = insertion < sequence.count ? sequence[insertion].orderKey(in: lane) : nil
    let slots = TaskOrder.positions(count: ids.count, above: above, below: below)
    let strictlyPlaced =
      zip(slots, slots.dropFirst()).allSatisfy { $0 < $1 }
      && (above.map { slots.first! > $0 } ?? true)
      && (below.map { slots.last! < $0 } ?? true)
    if strictlyPlaced {
      for (id, pos) in zip(ids, slots) { mutator.reorder(id: id, toPosition: pos, in: lane) }
      return
    }
    var final = sequence.map(\.id)
    final.insert(contentsOf: ids, at: insertion)
    let base = sequence.first?.orderKey(in: lane) ?? TaskOrder.gap
    for (i, id) in final.enumerated() {
      let pos = base + TaskOrder.gap * Double(i)
      mutator.reorder(id: id, toPosition: pos == 0 ? TaskOrder.gap / 2 : pos, in: lane)
    }
  }

  /// The manual order this list shows and a reorder writes: Today has its
  /// own (`todayPosition`), so reordering Today never moves a task in its
  /// area / project list (#66).
  private var orderLane: TaskOrderLane { filter == .today ? .today : .list }

  /// Project-page drop: headings reorder among headings; tasks join the
  /// destination group's `heading` and take positions around the gap.
  private func acceptProjectDrop(ids: [String], at row: Int, projectId: String) -> Bool {
    let headings = LocalCache.headings(inProject: projectId, in: context)
    let headingIds = Set(headings.map(\.id))
    let draggingHeading = ids.contains { headingIds.contains($0) }
    let allHeadings = ids.allSatisfy { headingIds.contains($0) }
    // Mixed heading+task drags aren't meaningful in either shell.
    if draggingHeading && !allHeadings { return false }
    if allHeadings {
      return acceptHeadingReorder(ids: ids, at: row, headings: headings)
    }
    return acceptGroupedTaskDrop(ids: ids, at: row, headingIds: headingIds)
  }

  /// Headings dragged onto the heading strip — reorder among themselves
  /// (`TaskListView.handleHeadingDrop`'s heading branch).
  private func acceptHeadingReorder(ids: [String], at row: Int,
                                    headings: [SeptenaTask]) -> Bool {
    let dragged = Set(ids)
    guard !ids.isEmpty else { return false }
    let remaining = headings.filter { !dragged.contains($0.id) }
    let positionsBefore = TaskUndo.positions(of: headings.map(\.id), in: context)
    // Insert before the first non-dragged heading at or below the gap;
    // none → append.
    var insertion = remaining.count
    for index in row..<rows.count {
      if let task = rows[index].task, task.isHeading, !dragged.contains(task.id),
         let ti = remaining.firstIndex(where: { $0.id == task.id }) {
        insertion = ti
        break
      }
    }
    applyManualOrder(ids: ids, into: remaining, at: insertion)
    TaskUndo.recordReorder(before: positionsBefore, context: context, mutator: mutator)
    reload()
    return true
  }

  /// Task drop inside a project's grouped list. Destination group is read
  /// from the row ABOVE the insertion gap: a heading → file under it (at
  /// top); a task → join that task's heading; screen title / nothing →
  /// un-headed block. Same contract as `handleGroupedTaskDrop`, adapted
  /// to NSTableView's gap-based (`.above`) drop model.
  private func acceptGroupedTaskDrop(ids: [String], at row: Int,
                                     headingIds: Set<String>) -> Bool {
    let dragged = Set(ids)
    guard !ids.isEmpty else { return false }

    let group = destinationHeading(aboveRow: row - 1, headingIds: headingIds)
    let byId = Dictionary(rows.compactMap(\.task).map { ($0.id, $0) },
                          uniquingKeysWith: { a, _ in a })
    // Refuse dragging a heading through the task path (defensive — the
    // caller already splits pure-heading drags out).
    if ids.contains(where: { byId[$0]?.isHeading == true }) { return false }

    let groupRows = openTasksInRenderedOrder().filter { task in
      resolvedHeading(task, headingIds: headingIds) == group
        && !dragged.contains(task.id)
    }

    var insertion = 0
    if row > 0, let above = rows[row - 1].task, !above.isHeading,
       !dragged.contains(above.id),
       resolvedHeading(above, headingIds: headingIds) == group,
       let idx = groupRows.firstIndex(where: { $0.id == above.id }) {
      insertion = idx + 1
    }

    // Undo puts back both the section and the order — one gesture.
    let positionsBefore = TaskUndo.positions(of: groupRows.map(\.id) + ids, in: context)
    let filingBefore = ids.compactMap { LocalCache.task(id: $0, in: context) }
      .map(TaskUndo.FilingSnapshot.init)
    var refiled = false
    for id in ids {
      guard let task = byId[id] else { continue }
      if resolvedHeading(task, headingIds: headingIds) != group {
        mutator.setHeading(id: id, heading: group)
        refiled = true
      }
    }
    // A sorted project only files under the heading (docs/LIST_SORT_SPEC.md
    // §6): the rows take their sorted place, no order is written.
    if isSortedList {
      if refiled {
        TaskUndo.recordMove(before: filingBefore, context: context, mutator: mutator)
        reload()
      }
      return refiled
    }
    // Bands (ADR 0069): inside the dragged rows' band of the group, written
    // against the manual order. No row of that band there: file only.
    if let drop = manualDrop(ids: ids, shown: groupRows, insertion: insertion) {
      applyManualOrder(ids: ids, into: drop.sequence, at: drop.insertion)
    }
    if refiled {
      TaskUndo.recordMove(before: filingBefore, context: context, mutator: mutator)
    }
    TaskUndo.recordReorder(before: positionsBefore, context: context, mutator: mutator)
    reload()
    return true
  }

  /// Open (non-heading) tasks in the order currently on screen — the
  /// sequence `applyManualOrder` / group filters read against.
  private func openTasksInRenderedOrder() -> [SeptenaTask] {
    rows.compactMap { row in
      guard let task = row.task, !task.isHeading, task.status == .open else { return nil }
      return task
    }
  }

  /// Heading membership for grouping: a stale FK to a deleted heading
  /// counts as un-headed, matching `projectGrouped`.
  private func resolvedHeading(_ task: SeptenaTask, headingIds: Set<String>) -> String? {
    guard let h = task.heading, headingIds.contains(h) else { return nil }
    return h
  }

  /// Destination `heading` id for a gap whose row above is `index`.
  /// `nil` = the un-headed block at the top of the project.
  private func destinationHeading(aboveRow index: Int, headingIds: Set<String>) -> String? {
    guard index >= 0, rows.indices.contains(index),
          let task = rows[index].task else { return nil }
    if task.isHeading { return task.id }
    return resolvedHeading(task, headingIds: headingIds)
  }

  /// In the grouped Today/Anytime views, a drop inside another area/project
  /// group also re-files the task there (Things behavior): the receiving
  /// group is the nearest header above the insertion gap; none means the
  /// loose zone.
  /// Returns whether any task changed list (so the caller records a move).
  private func refileIfGroupedDrop(ids: [String], at row: Int) -> Bool {
    let grouped: Bool
    switch filter {
    case .today: grouped = todayGroupsByList
    case .unscheduled, .starred: grouped = true
    default: grouped = false
    }
    guard grouped else { return false }

    var targetProject: String?
    var targetArea: String?
    for index in stride(from: row - 1, through: 0, by: -1) {
      if case .header(let id, _, _, _, _, _) = rows[index] {
        if id.hasPrefix("p-") { targetProject = String(id.dropFirst(2)) }
        if id.hasPrefix("a-") { targetArea = String(id.dropFirst(2)) }
        break
      }
    }

    var movedIDs: [String] = []
    for id in ids {
      // The store, not `rows`: a drag from another window's list carries ids
      // this table may not be showing.
      guard let task = LocalCache.task(id: id, in: context) else { continue }
      // Area only matters outside a project group (a project implies its area).
      let destinationChanged = task.project != targetProject
        || (targetProject == nil && task.area != targetArea)
      if destinationChanged {
        mutator.moveToList(id: id, area: targetArea, project: targetProject)
        mutator.acknowledge(id: id)
        movedIDs.append(id)
      }
    }
    if !movedIDs.isEmpty {
      if targetProject != nil || targetArea != nil {
        noteInboxGesture(ids: movedIDs)
      } else {
        cancelInboxZeroMotion()
      }
    }
    return !movedIDs.isEmpty
  }

  func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?,
                 row: Int) -> NSView? {
    switch rows[row] {
    case .header(let id, let title, let icon, let count, let detail, let fold):
      let identifier = NSUserInterfaceItemIdentifier("headerCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitGroupHeaderCell
        ?? KitGroupHeaderCell(identifier: identifier)
      // Only area/project headers have a leaf to drill into — "Inbox" and
      // "Agenda" aren't destinations of their own.
      let target = navigationTarget(forHeaderId: id)
      let keepCheckmark = (id == "inbox" && inboxZeroTracker.phase == .checkmark)
      cell.configure(title: title, icon: icon, count: count,
                     detail: detail,
                     isNavigable: target != nil || id == "review-history",
                     collapsed: fold?.collapsed,
                     keepAnimatedCheckmark: keepCheckmark)
      if id == "review-history" {
        cell.onTap = { [weak self] in
          let history = ReviewDecisionHistory { [weak self] taskID in
            guard let self, let task = LocalCache.task(id: taskID, in: self.context) else { return }
            self.onSelectionChange?(task)
            self.onOpenInspector?()
          }
          self?.presentAsSheet(NSHostingController(rootView: history.frame(width: 520, height: 560)))
        }
      } else if let fold {
        cell.onTap = { [weak self] in self?.toggleHeaderFold(fold.key) }
      } else {
        cell.onTap = target.map { filter in
          { [weak self] in self?.onNavigate?(.filter(filter, title: filter.title)) }
        }
      }
      return cell

    case .screenTitle(let title, let icon, let share):
      let identifier = NSUserInterfaceItemIdentifier("screenTitleCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitScreenTitleCell
        ?? KitScreenTitleCell(identifier: identifier)
      cell.configure(title: title, icon: icon, share: share, showsNavMenu: !isSidebarVisible)
      // The title IS the navigation dropdown (Things-style) when the sidebar is
      // collapsed — same contract as SwiftUI's `TaskNavMenu`. Built fresh per
      // click via the closure rather than once here, so it can never show a
      // stale structure.
      cell.onOpenNavMenu = { [weak self] in self?.buildNavMenu() }
      if case .area(let areaID) = filter {
        cell.onPickGlyph = { [weak self] anchor in
          guard let self,
                let area = StructureCache.snapshot(in: self.context).areas.first(where: { $0.id == areaID })
          else { return }
          KitEmojiPopover.present(for: area, relativeTo: anchor.bounds, of: anchor)
        }
      } else {
        cell.onPickGlyph = nil
      }
      if case .project(let projectID) = filter {
        cell.onOpenOverflowMenu = { [weak self] in self?.buildProjectOverflowMenu(projectID) }
        cell.onOpenMembers = { SeptenaSharing.present(projectID: projectID) }
      } else {
        cell.onOpenOverflowMenu = nil
        cell.onOpenMembers = nil
      }
      return cell

    case .logbookBar(let tab, let deletedCount, let showsSegmented, let canEmptyTrash):
      let identifier = NSUserInterfaceItemIdentifier("logbookBarCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitLogbookBarCell
        ?? KitLogbookBarCell(identifier: identifier)
      cell.configure(tab: tab,
                     deletedCount: deletedCount,
                     showsSegmented: showsSegmented,
                     canEmptyTrash: canEmptyTrash)
      cell.onSelectTab = { [weak self] next in self?.selectLogbookTab(next) }
      cell.onEmptyTrash = { [weak self] in self?.emptyTrash() }
      return cell

    case .tagFilterBar(let tags, let active, let share, let activeAssignee):
      let identifier = NSUserInterfaceItemIdentifier("tagFilterBarCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitTagFilterBarCell
        ?? KitTagFilterBarCell(identifier: identifier)
      cell.configure(tags: tags, activeIDs: Set(active), share: share, activeAssignee: activeAssignee)
      cell.onToggleTag = { [weak self] id in self?.toggleTagFilter(id) }
      cell.onToggleAssignee = { [weak self] target in self?.toggleAssigneeFilter(target) }
      cell.onClear = { [weak self] in _ = self?.clearTagFilterIfActive() }
      return cell

    case .projectTarget(let id, let title, let glyph, let count):
      let identifier = NSUserInterfaceItemIdentifier("projectTargetCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil)
        as? KitProjectTargetCell
        ?? KitProjectTargetCell(identifier: identifier)
      cell.configure(title: title, glyph: glyph, count: count)
      cell.onTap = { [weak self] in
        self?.onNavigate?(.filter(.project(id), title: title))
      }
      return cell

    case .fadedFooter(let count, let expanded, let detail):
      let identifier = NSUserInterfaceItemIdentifier("loggedFooterCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitLoggedFooterCell
        ?? KitLoggedFooterCell(identifier: identifier)
      cell.configure(count: count, expanded: expanded, kind: .faded, detail: detail)
      cell.onTap = { [weak self] in self?.toggleFadedExpanded() }
      return cell

    case .trackedFooter(let count, let expanded):
      let identifier = NSUserInterfaceItemIdentifier("loggedFooterCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitLoggedFooterCell
        ?? KitLoggedFooterCell(identifier: identifier)
      cell.configure(count: count, expanded: expanded, kind: .tracked)
      cell.onTap = { [weak self] in self?.toggleTrackedExpanded() }
      return cell

    case .loggedFooter(let count, let expanded):
      let identifier = NSUserInterfaceItemIdentifier("loggedFooterCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitLoggedFooterCell
        ?? KitLoggedFooterCell(identifier: identifier)
      cell.configure(count: count, expanded: expanded, kind: .logged)
      cell.onTap = { [weak self] in self?.toggleLoggedExpanded() }
      return cell

    case .newProject(let areaId):
      let identifier = NSUserInterfaceItemIdentifier("newProjectCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitNewTaskCell
        ?? KitNewTaskCell(identifier: identifier)
      cell.configure(kind: .project)
      cell.onTap = { [weak self] in self?.onNewProjectInArea?(areaId) }
      return cell

    case .notesProposal(let isArea, let id, let currentNotes, let proposal):
      let identifier = NSUserInterfaceItemIdentifier("notesProposalCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitNotesProposalCell
        ?? KitNotesProposalCell(identifier: identifier)
      cell.configure(currentNotes: currentNotes, proposal: proposal)
      cell.onAccept = { [weak self] in
        self?.acceptContainerNotesProposal(isArea: isArea, id: id, currentNotes: currentNotes, proposal: proposal)
      }
      cell.onReject = { [weak self] in
        self?.rejectContainerNotesProposal(isArea: isArea, id: id, currentNotes: currentNotes, proposal: proposal)
      }
      return cell

    case .weeklyReflection(let reflection, let rhythm, let detailsOpen):
      let identifier = NSUserInterfaceItemIdentifier("weeklyReflectionCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitWeeklyReflectionCell
        ?? KitWeeklyReflectionCell(identifier: identifier)
      cell.configure(reflection, rhythm: rhythm, detailsOpen: detailsOpen)
      cell.onToggle = { [weak self] in
        guard let self else { return }
        self.rhythmOpen.toggle()
        if !self.rhythmOpen { self.rhythmDetailsOpen = false }
        self.reload(animated: true)
      }
      cell.onToggleDetails = { [weak self] in
        guard let self else { return }
        self.rhythmDetailsOpen.toggle()
        self.reload(animated: true)
      }
      return cell

    case .sortIndicator(let line):
      let identifier = NSUserInterfaceItemIdentifier("sortIndicatorCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitSortIndicatorCell
        ?? KitSortIndicatorCell(identifier: identifier)
      cell.configure(line: line)
      return cell

    case .containerNotes(let isArea, let id, let text):
      let identifier = NSUserInterfaceItemIdentifier("containerNotesCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitContainerNotesCell
        ?? KitContainerNotesCell(identifier: identifier)
      cell.configure(text: text,
                     placeholder: isArea ? ContainerNotes.areaPlaceholder : ContainerNotes.projectPlaceholder,
                     expanded: unfoldedNotes.contains(id))
      cell.onToggle = { [weak self] in self?.toggleNotesFold(id: id) }
      cell.onEdit = { [weak self] anchor in
        self?.editContainerNotes(isArea: isArea, id: id, text: text, anchor: anchor)
      }
      cell.onHistory = { [weak self] in
        self?.showContainerNotesHistory(isArea: isArea, id: id)
      }
      cell.onHeightMismatch = { [weak self] width in
        self?.remeasureNotesRow(id: id, cellWidth: width)
      }
      return cell

    case .importAllReminders(let count, let importing):
      let identifier = NSUserInterfaceItemIdentifier("importAllRemindersCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil)
        as? KitImportAllRemindersCell
        ?? KitImportAllRemindersCell(identifier: identifier)
      cell.configure(count: count, importing: importing)
      cell.onTap = { [weak self] in self?.importAllReminders() }
      return cell

    case .notice(let notice):
      let cell = noticeCell(KitNotice(notice))
      cell.isRowSelected = tableView.selectedRowIndexes.contains(row)
      cell.onPrimary = noticePrimaryAction(notice.id)
      cell.onSecondary = notice.secondaryTitle == nil ? nil : { [weak self] in self?.dismissNotice(notice.id) }
      cell.onDismiss = notice.dismissible ? { [weak self] in self?.dismissNotice(notice.id) } : nil
      return cell

    case .doNotice(let notice):
      let cell = noticeCell(notice.notice)
      cell.isRowSelected = tableView.selectedRowIndexes.contains(row)
      cell.onPrimary = nil
      cell.onDismiss = { SeptenaKitDo.shared.clearRequests() }
      cell.onPress = { [weak self] in self?.pressDoNotice(notice.key) }
      return cell

    case .noticeStep(let step):
      let identifier = NSUserInterfaceItemIdentifier("noticeStepCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitNoticeStepCell
        ?? KitNoticeStepCell(identifier: identifier)
      cell.configure(step)
      // The checkbox ticks and unticks, like a task's.
      cell.onToggle = { [weak self] in
        TaskNotices.toggleStep(step)
        self?.reload()
      }
      return cell

    case .reminder(let item, let importing):
      let identifier = NSUserInterfaceItemIdentifier("reminderCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitReminderCell
        ?? KitReminderCell(identifier: identifier)
      cell.configure(with: item, importing: importing)
      cell.onTap = { [weak self] in self?.importReminder(item.id) }
      return cell

    case .levelOffer(let offer):
      let identifier = NSUserInterfaceItemIdentifier("levelOfferCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitReviewTaskCell
        ?? KitReviewTaskCell(identifier: identifier)
      cell.configure(with: offer)
      cell.onAccept = { [weak self] _ in self?.answerLevelOffer(offer, allow: true) }
      cell.onSendBack = { [weak self] _ in self?.answerLevelOffer(offer, allow: false) }
      return cell

    case .task(let task, _):
      if task.id == composingTaskId {
        let identifier = NSUserInterfaceItemIdentifier("composerCell")
        let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitComposerCell
          ?? KitComposerCell(identifier: identifier)
        wireComposer(cell, task: task)
        return cell
      }
      if let group = reviewRowGroup(task) {
        let identifier = NSUserInterfaceItemIdentifier("reviewTaskCell")
        let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitReviewTaskCell
          ?? KitReviewTaskCell(identifier: identifier)
        cell.configure(with: task, group: group,
                       contextText: KitListPath.text(for: task, in: context) ?? TaskFilter.triage.title,
                       link: trackedLinks[task.id])
        cell.onAccept = { [weak self] id in self?.acceptReviewTask(id: id) }
        cell.onSendBack = { [weak self] id in self?.openSendBack(taskID: id) }
        cell.onQuickAnswer = { [weak self] id, turn, label in
          self?.quickAnswerReview(id: id, turn: turn, label: label)
        }
        cell.onGotItBack = { [weak self] id in self?.gotItBackSelection(ids: [id]) }
        cell.onResume = { [weak self] id in self?.resumeStoppedAgent(id: id) }
        cell.onRetry = { [weak self] id in self?.retryFailedRun(id: id) }
        cell.onOpen = { [weak self] id in
          guard let self, self.select(taskId: id) else { return }
          self.onOpenInspector?()
        }
        return cell
      }
      let identifier = NSUserInterfaceItemIdentifier("taskCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? SeptenaKitTaskCell
        ?? SeptenaKitTaskCell(identifier: identifier)
      let listContext = taskContext(for: task)
      cell.configure(with: task, filter: filter,
                     contextText: listContext?.title,
                     checklistSummary: checklistCounts[task.id],
                     attachmentCount: attachmentCounts[task.id] ?? 0,
                     tags: LocalCache.resolvedTags(for: task, tagsByID: tagsByID))
      if showingRecentlyDeleted {
        cell.configureActions(restore: { [weak self] in self?.restoreTasks([task.id]) }, keep: nil, letGo: nil)
      } else if filter == .review && task.isFaded {
        cell.configureActions(restore: nil,
                              keep: { [weak self] in self?.keepFaded(ids: [task.id]) },
                              letGo: { [weak self] in self?.dropFaded(ids: [task.id]) })
      }
      cell.onToggle = { [weak self] id in self?.toggle(id: id) }
      cell.onSelectionToggle = { [weak self] id in self?.toggleSelectionMembership(id: id) }
      cell.setSelectionMark(selectionMark(forRow: row))
      // A leaving row keeps its destination chip through a re-render.
      if let chip = leavingRows[task.id]?.chip {
        cell.showLeaveChip(chip, travel: 0, animated: false)
      }
      // The list name under the title opens that list, as its group header does (#842).
      cell.onOpenContext = listContext.map { list in
        { [weak self] in self?.onNavigate?(.filter(list.target, title: list.title)) }
      }
      // Deferred one runloop tick — same reentrancy hazard as the composer's
      // `deferCommitAndCollapse` (see its doc comment): `onRename` fires from
      // `controlTextDidEndEditing`, itself mid-resign-first-responder, and
      // `commitRename`'s mutator write posts synchronously, which can cascade
      // back into `makeFirstResponder` (via the sidebar's reselect) before
      // this call has even returned. Running the commit on a fresh tick keeps
      // that reentrant call off an in-progress first-responder transition —
      // the "Esc/click-away doesn't close the row" bug.
      cell.onRename = { [weak self] id, title in
        DispatchQueue.main.async { self?.commitRename(id: id, title: title) }
      }
      return cell

    case .event(let event):
      let identifier = NSUserInterfaceItemIdentifier("eventCell")
      let cell = tableView.makeView(withIdentifier: identifier, owner: nil) as? KitEventCell
        ?? KitEventCell(identifier: identifier)
      cell.configure(with: event)
      return cell
    }
  }

  /// Matches SwiftUI `TaskListView.staticRow`'s project/area suppression:
  /// scoped pages already name their context, while grouped Today/Anytime
  /// pages use headers; the remaining surfaces keep the quiet second line.
  private func taskContext(for task: SeptenaTask) -> (title: String, target: TaskFilter)? {
    let suppressProject: Bool = switch filter {
    case .project, .unscheduled: true
    case .today: todayGroupsByList
    default: false
    }
    let suppressArea: Bool = switch filter {
    case .project, .area, .unscheduled: true
    case .today: todayGroupsByList
    default: false
    }

    if !suppressProject, let projectID = task.project,
       let title = projectTitlesByID[projectID] {
      return (title, .project(projectID))
    }
    if !suppressArea, let areaID = task.area,
       let title = areaTitlesByID[areaID] {
      return (title, .area(areaID))
    }
    return nil
  }

  /// Accept a `needs_verify` task from the Review stage: completes it with
  /// lossless undo back into Review (`needs_verify` + check note).
  private func acceptReviewTask(id: String) {
    guard let task = LocalCache.task(id: id, in: context), task.status == .open else { return }
    TaskUndo.acceptReview(id: id, mutator: mutator)
    reload()
  }

  /// Allow or Not now on a level offer (ADR 0098). The server decides; the
  /// row leaves when it answered.
  private func answerLevelOffer(_ offer: LevelOffer, allow: Bool) {
    Task { [weak self] in
      let outcome = await LevelOffers.shared.answer(offer, allow: allow)
      if let note = LevelOffers.note(for: outcome, allow: allow) { self?.showToast(note, undo: nil) }
    }
  }

  private func retryFailedRun(id: String) {
    guard let run = AgentRuns.shared.latestFailedRun(for: id) else { return }
    Task { [weak self] in
      let outcome = await AgentRuns.shared.retry(taskID: id, runID: run.id)
      if let note = AgentRuns.note(for: outcome) { self?.showToast(note, undo: nil) }
    }
  }

  /// Send back from a Review row: the row does not open a field of its own.
  /// It selects the row (so the inspector shows this task) and asks the
  /// shell to open the inspector with the Send back field open and focused
  /// (docs/AGENT_PROMPT_SPEC.md). The send, its undo and the reload run in
  /// the inspector's conversation view, the same path as its own Send back.
  private func openSendBack(taskID: String) {
    guard select(taskId: taskID) else { return }
    onOpenSendBack?()
  }

  /// Keyboard-first Review triage chords (docs/REVIEW_SPEC.md §2.2, RV3):
  /// ⌘⇧A Accept, ⌘⇧B Send Back…, ⌘⇧G Got It Back, ⌘⇧R Resume.
  private func handleReviewShortcut(_ key: String) -> Bool {
    guard filter == .review, let task = actionableSelection.first else { return false }
    switch (key, task.reviewGroup) {
    case ("a", .finished):
      acceptReviewTask(id: task.id)
      return true
    case ("b", .finished):
      openSendBack(taskID: task.id)
      return true
    case ("g", .waiting):
      gotItBackSelection(ids: [task.id])
      return true
    case ("r", .stopped):
      SeptenaServices.shared.taskMutator.setConvoStopped(id: task.id, false)
      reload()
      return true
    default:
      return false
    }
  }
}

// MARK: - Motion

/// AppKit mirror of the SwiftUI a11y gate (`A11yMotion`): every row animation
/// resolves through here so Reduce Motion collapses it to an instant change.
@MainActor
enum KitMotion {
  static var reduce: Bool {
    NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  }
  static var insertRows: NSTableView.AnimationOptions { [.effectFade, .slideDown] }
  static var removeRows: NSTableView.AnimationOptions { [.effectFade, .slideUp] }
  /// How long a checked row keeps its place, visibly completed, before it
  /// leaves the list. Long enough to read as "yes, that one" and to undo by
  /// eye; the pause itself isn't motion, so it survives Reduce Motion and only
  /// the fade afterwards collapses.
  static let settleDelay: TimeInterval = TimeInterval(RegistryTokens.CompletionMotion.settleDelayMs) / 1000.0
  /// Inline composer expand/collapse — matches iOS `Theme.Motion.inlineEditDuration`
  /// with a fast-out deceleration curve so the row responds on frame 1 and
  /// glides smoothly into place. Zero under Reduce Motion.
  static let composerDuration: TimeInterval = 0.18
  static let composerTimingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1.0)
  static var composerAnimationDuration: TimeInterval { reduce ? 0 : composerDuration }
}

// MARK: - Row cell

/// Checkbox + title + trailing meta (deadline / scheduled / repeat), on the
/// shared type ladder via SeptenaKitTheme. The title field is non-editable at
/// rest and becomes the field editor only through `beginEditing()` — the
/// native answer to the SwiftUI Text→TextField swap that corrupts List
/// selection (CLAUDE.md trap).
@MainActor
final class SeptenaKitTaskCell: NSTableCellView, NSTextFieldDelegate {
  /// A click on the selection mark (#841): add the row to the selection or
  /// take it out.
  var onSelectionToggle: ((String) -> Void)?
  var onToggle: ((String) -> Void)?
  var onRename: ((String, String) -> Void)?
  /// Opens the list the subtitle names. Nil leaves the subtitle plain text.
  var onOpenContext: (() -> Void)? {
    didSet { needsLayout = true }
  }

  private let checkbox = KitCheckboxView()
  /// The title, with the title-end glyphs (`RegistryTaskRow.titleEnd`: notes)
  /// inline right after its text.
  private let title = NSTextField(labelWithString: "")
  /// Where the task lives (project, else area), in secondary meta ink under
  /// the title: the same line as the SwiftUI `TaskRow` subtitle on iPhone,
  /// iPad and Android. Hidden where the page already names the list.
  private let subtitle = NSTextField(labelWithString: "")
  private let headingRule = NSBox()
  /// Shared projects: who does this task, when that is somebody else.
  private let assigneeChip = KitChipView()
  /// "Waiting on Anna · 5 days" (docs/REVIEW_SPEC.md §6).
  private let waitingChip = KitChipView()
  /// `taskRow.restore`: Recently Deleted puts the task back.
  private let restoreButton = KitRowActionButton()
  /// `taskRow.fadedActions`: Keep and Let go, on a row of Review's Faded group.
  private let keepButton = KitRowActionButton()
  private let letGoButton = KitRowActionButton()
  private let scheduleGlyph = NSImageView()
  private let detail = NSTextField(labelWithString: "")
  /// `taskRow.time`: the start time, its own item after the date.
  private let timeGlyph = NSImageView()
  private let timeLabel = NSTextField(labelWithString: "")
  private let reminderGlyph = NSImageView()
  private let reminderLabel = NSTextField(labelWithString: "")
  private let checklistGlyph = NSImageView()
  private let checklistLabel = NSTextField(labelWithString: "")
  private let attachmentGlyph = NSImageView()
  private let attachmentLabel = NSTextField(labelWithString: "")
  private let tagStack = NSStackView()
  /// Pooled tag chips + overflow label so cell reuse updates in place instead
  /// of tearing down and reallocating views + 6 constraints per dequeue.
  private var tagChipPool: [KitTagChipView] = []
  private var tagOverflowLabel: NSTextField?
  private let repeatGlyph = NSImageView()
  private let starGlyph = NSImageView()
  /// The trailing cluster, and the destination chip that takes its place
  /// while the row leaves the list (docs/TASK_LEAVE_MOTION_SPEC.md §4.1).
  private var trailingCluster: LeaveInertStackView!
  private let leaveChipGlyph = NSImageView()
  private let leaveChipLabel = NSTextField(labelWithString: "")
  private let leaveChip = NSStackView()
  private var taskId = ""
  private var plainTitle = ""
  private var editing = false
  /// Click target over the subtitle text. It has to be a real `NSButton`:
  /// `NSTableView` claims clicks on an `NSTextField` (same reason as
  /// `KitGroupHeaderCell.hit`). Hidden when the subtitle is absent, so those
  /// clicks reach the table.
  private let contextHit = NSButton()
  /// Title center relative to the row center: 0 on a one-line row, half the
  /// subtitle's height up on a row with a subtitle, so the title keeps the
  /// same top inset either way.
  private var titleCenterConstraint: NSLayoutConstraint!

  private static var cachedSubtitleExtra: (fontSize: CGFloat, value: CGFloat)?

  /// What a subtitle adds to `SeptenaKitTheme.rowHeight`: one meta line plus
  /// the gap above it. `heightOfRow` and the cell layout share it.
  static var subtitleExtra: CGFloat {
    let font = SeptenaKitTheme.meta
    if let hit = cachedSubtitleExtra, hit.fontSize == font.pointSize { return hit.value }
    let value = ceil(NSLayoutManager().defaultLineHeight(for: font)) + subtitleGap
    cachedSubtitleExtra = (font.pointSize, value)
    return value
  }
  private static let subtitleGap: CGFloat = 1
  // Content floats in a centered, max-width column (Things-style) rather than
  // stretching edge-to-edge — see `layout()`.
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    checkbox.translatesAutoresizingMaskIntoConstraints = false
    checkbox.onToggle = { [weak self] in
      guard let self else { return }
      self.onToggle?(self.taskId)
    }
    checkbox.onSelectionToggle = { [weak self] in
      guard let self else { return }
      self.onSelectionToggle?(self.taskId)
    }

    // Single-line, truncate with ellipsis — denser list rhythm; full title
    // is on the tooltip / inspector / composer.
    title.maximumNumberOfLines = 1
    title.cell?.wraps = false
    title.cell?.truncatesLastVisibleLine = true
    title.lineBreakMode = .byTruncatingTail
    title.isEditable = false
    title.isSelectable = false
    title.isBordered = false
    title.isBezeled = false
    title.drawsBackground = false
    title.backgroundColor = .clear
    title.focusRingType = .none
    // Must live on the control itself, not only on attributedStringValue —
    // beginEditing swaps to plain stringValue, and the field editor inherits
    // `font`. Without this, edit mode falls back to the label default (~1–2pt
    // smaller than SeptenaKitTheme.taskTitle).
    title.font = SeptenaKitTheme.taskTitle
    title.delegate = self
    title.translatesAutoresizingMaskIntoConstraints = false
    // Low hugging + compression so the title fills checkbox→trailing and
    // truncates there — without a trailing pin an empty ⌘N title collapses
    // to intrinsic (~1 glyph) width and the field editor inherits that frame.
    title.setContentHuggingPriority(.defaultLow, for: .horizontal)
    title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    detail.lineBreakMode = .byClipping
    detail.isEditable = false
    detail.isSelectable = false
    detail.kitA11yIgnore()
    detail.setContentHuggingPriority(.required, for: .horizontal)
    detail.setContentCompressionResistancePriority(.required, for: .horizontal)
    scheduleGlyph.setContentHuggingPriority(.required, for: .horizontal)
    scheduleGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)

    let timeItem = RegistryTaskRow.item(.taskRowTime)
    timeGlyph.translatesAutoresizingMaskIntoConstraints = false
    timeGlyph.image = NSImage(systemSymbolName: timeItem.sfSymbol ?? "clock", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 11, weight: .regular))
    timeGlyph.contentTintColor = SeptenaKitTheme.inkSecondary
    timeGlyph.setContentHuggingPriority(.required, for: .horizontal)
    timeGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    timeGlyph.kitA11yIgnore()
    timeGlyph.isHidden = true

    timeLabel.font = SeptenaKitTheme.taskRowFont(timeItem.face)
    timeLabel.textColor = SeptenaKitTheme.inkSecondary
    timeLabel.lineBreakMode = .byClipping
    timeLabel.isEditable = false
    timeLabel.isSelectable = false
    timeLabel.setContentHuggingPriority(.required, for: .horizontal)
    timeLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
    timeLabel.kitA11yIgnore()
    timeLabel.isHidden = true

    reminderGlyph.translatesAutoresizingMaskIntoConstraints = false
    reminderGlyph.image = NSImage(systemSymbolName: RegistryTaskRow.item(.taskRowReminder).sfSymbol ?? "bell",
                                  accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .regular))
    reminderGlyph.contentTintColor = SeptenaKitTheme.inkSecondary
    reminderGlyph.setContentHuggingPriority(.required, for: .horizontal)
    reminderGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    reminderGlyph.kitA11yIgnore()
    reminderGlyph.isHidden = true

    reminderLabel.font = SeptenaKitTheme.taskRowFont(RegistryTaskRow.item(.taskRowReminder).face)
    reminderLabel.textColor = SeptenaKitTheme.inkSecondary
    reminderLabel.lineBreakMode = .byClipping
    reminderLabel.isEditable = false
    reminderLabel.isSelectable = false
    reminderLabel.setContentHuggingPriority(.required, for: .horizontal)
    reminderLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
    reminderLabel.kitA11yIgnore()
    reminderLabel.isHidden = true

    checklistGlyph.translatesAutoresizingMaskIntoConstraints = false
    checklistGlyph.image = NSImage(systemSymbolName: RegistryTaskRow.item(.taskRowChecklist).sfSymbol ?? "checklist",
                                   accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .regular))
    checklistGlyph.contentTintColor = SeptenaKitTheme.inkSecondary
    checklistGlyph.setContentHuggingPriority(.required, for: .horizontal)
    checklistGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    checklistGlyph.kitA11yIgnore()
    checklistGlyph.isHidden = true

    checklistLabel.font = SeptenaKitTheme.taskRowFont(RegistryTaskRow.item(.taskRowChecklist).face)
    checklistLabel.textColor = SeptenaKitTheme.inkSecondary
    checklistLabel.lineBreakMode = .byClipping
    checklistLabel.isEditable = false
    checklistLabel.isSelectable = false
    checklistLabel.setContentHuggingPriority(.required, for: .horizontal)
    checklistLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
    checklistLabel.kitA11yIgnore()
    checklistLabel.isHidden = true

    // The repeat marker is the SAME SF Symbol the SwiftUI row uses, in its own
    // glyph view rather than a "↻" concatenated onto the date string — per the
    // DesignSpec, a glyph is a view, never baked into a formatted label.
    repeatGlyph.translatesAutoresizingMaskIntoConstraints = false
    repeatGlyph.contentTintColor = SeptenaKitTheme.inkSecondary
    repeatGlyph.image = NSImage(systemSymbolName: RegistryTaskRow.item(.taskRowRepeat).sfSymbol ?? "arrow.clockwise",
                                accessibilityDescription: TaskA11y.recurring)?
      .withSymbolConfiguration(.init(pointSize: 11, weight: .regular))
    repeatGlyph.setContentHuggingPriority(.required, for: .horizontal)
    repeatGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    repeatGlyph.kitA11yIgnore()

    starGlyph.translatesAutoresizingMaskIntoConstraints = false
    starGlyph.contentTintColor = SeptenaKitTheme.taskRowColor(RegistryTaskRow.item(.taskRowStarred).color)
      ?? SeptenaKitTheme.inkSecondary
    // The star's "on" state of the same icon (`action.star`): a starred task.
    starGlyph.image = NSImage(systemSymbolName: RegistryIcons.sfSymbol(for: "action.star", on: true),
                              accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .regular))
    starGlyph.setContentHuggingPriority(.required, for: .horizontal)
    starGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    starGlyph.kitA11yIgnore()
    starGlyph.isHidden = true

    tagStack.orientation = .horizontal
    tagStack.alignment = .centerY
    tagStack.spacing = 4
    tagStack.translatesAutoresizingMaskIntoConstraints = false
    tagStack.setHuggingPriority(.required, for: .horizontal)
    tagStack.setContentHuggingPriority(.required, for: .horizontal)
    tagStack.setContentCompressionResistancePriority(.required, for: .horizontal)
    tagStack.isHidden = true

    attachmentGlyph.translatesAutoresizingMaskIntoConstraints = false
    attachmentGlyph.image = NSImage(systemSymbolName: RegistryTaskRow.item(.taskRowAttachments).sfSymbol ?? "paperclip",
                                    accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .regular))
    attachmentGlyph.contentTintColor = SeptenaKitTheme.inkSecondary
    attachmentGlyph.setContentHuggingPriority(.required, for: .horizontal)
    attachmentGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    attachmentGlyph.kitA11yIgnore()
    attachmentGlyph.isHidden = true

    attachmentLabel.translatesAutoresizingMaskIntoConstraints = false
    attachmentLabel.font = SeptenaKitTheme.taskRowFont(RegistryTaskRow.item(.taskRowAttachments).face)
    attachmentLabel.textColor = SeptenaKitTheme.inkSecondary
    attachmentLabel.setContentHuggingPriority(.required, for: .horizontal)
    attachmentLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
    attachmentLabel.kitA11yIgnore()
    attachmentLabel.isHidden = true

    // Trailing cluster hugs the row's right edge. It draws
    // `RegistryTaskRow.trailing` in registry order (ADR 0068): each item id
    // maps to its views below; an id with no AppKit equivalent yet maps to
    // nothing. Apple-only pieces the registry does not name yet stay outside
    // the registry run: the filing capsule inboard, the
    // created-from glyph outboard. A leading spacer absorbs any extra
    // width if Auto Layout stretches the stack — without it, NSStackView's
    // default gravity packs visible glyphs to the title and the glyphs
    // stair down the middle of the row.
    let trailingShove = NSView()
    trailingShove.setContentHuggingPriority(.defaultLow, for: .horizontal)
    trailingShove.setContentCompressionResistancePriority(.fittingSizeCompression, for: .horizontal)
    var registryViews: [NSView] = []
    for item in RegistryTaskRow.trailing {
      for view in trailingViews(for: item.id) where !registryViews.contains(where: { $0 === view }) {
        registryViews.append(view)
      }
    }
    let cluster = LeaveInertStackView(views: [trailingShove] + registryViews)
    trailingCluster = cluster
    cluster.orientation = .horizontal
    cluster.alignment = .centerY
    cluster.distribution = .fill
    cluster.spacing = 6
    cluster.setContentHuggingPriority(.required, for: .horizontal)
    cluster.setContentCompressionResistancePriority(.required, for: .horizontal)
    cluster.setHuggingPriority(.required, for: .horizontal)

    leaveChipGlyph.setContentHuggingPriority(.required, for: .horizontal)
    leaveChipGlyph.setContentCompressionResistancePriority(.required, for: .horizontal)
    leaveChipLabel.font = SeptenaKitTheme.taskRowFont(RegistryTaskRow.item(.taskRowScheduled).face)
    leaveChipLabel.textColor = SeptenaKitTheme.inkSecondary
    leaveChipLabel.lineBreakMode = .byTruncatingTail
    leaveChipLabel.maximumNumberOfLines = 1
    leaveChipLabel.isEditable = false
    leaveChipLabel.isSelectable = false
    leaveChip.setViews([leaveChipGlyph, leaveChipLabel], in: .leading)
    leaveChip.orientation = .horizontal
    leaveChip.alignment = .centerY
    leaveChip.spacing = 4
    leaveChip.wantsLayer = true
    leaveChip.isHidden = true
    leaveChip.kitA11yIgnore()

    // The chip is not an arranged view: the cluster keeps its width in the
    // stack while the chip shows, so the title never rewraps (spec §4.1). The
    // chip draws over the cluster's trailing edge.
    let trailing = NSStackView(views: [cluster])
    trailing.orientation = .horizontal
    trailing.alignment = .centerY
    trailing.distribution = .fill
    trailing.spacing = 6
    trailing.translatesAutoresizingMaskIntoConstraints = false
    trailing.setContentHuggingPriority(.required, for: .horizontal)
    trailing.setContentCompressionResistancePriority(.required, for: .horizontal)
    trailing.setHuggingPriority(.required, for: .horizontal)
    // Collapsed by default. The spacer and the title carry the SAME hugging
    // (.defaultLow), so on a row with every trailing glyph hidden — exactly a
    // freshly-created task — the tie let the spacer absorb the row's free
    // width and the title collapsed to ~0, opening its field editor one glyph
    // wide. Pinning it to 0 at .defaultHigh makes the title the only expandable
    // member, while still yielding if a required constraint genuinely
    // stretches the stack (the case this spacer exists for).
    let shoveCollapsed = trailingShove.widthAnchor.constraint(equalToConstant: 0)
    shoveCollapsed.priority = .defaultHigh
    shoveCollapsed.isActive = true
    trailing.kitA11yIgnore()
    leaveChip.translatesAutoresizingMaskIntoConstraints = false
    trailing.addSubview(leaveChip)
    NSLayoutConstraint.activate([
      leaveChip.trailingAnchor.constraint(equalTo: trailing.trailingAnchor),
      leaveChip.centerYAnchor.constraint(equalTo: trailing.centerYAnchor),
      leaveChip.widthAnchor.constraint(lessThanOrEqualToConstant: 168),
    ])

    subtitle.font = SeptenaKitTheme.meta
    subtitle.textColor = SeptenaKitTheme.inkSecondary
    subtitle.lineBreakMode = .byTruncatingTail
    subtitle.maximumNumberOfLines = 1
    subtitle.isEditable = false
    subtitle.isSelectable = false
    subtitle.translatesAutoresizingMaskIntoConstraints = false
    subtitle.setContentHuggingPriority(.defaultHigh, for: .horizontal)
    subtitle.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    subtitle.kitA11yIgnore()
    subtitle.isHidden = true
    assigneeChip.kitA11yIgnore()
    waitingChip.kitA11yIgnore()
    for button in [restoreButton, keepButton, letGoButton] { button.isHidden = true }

    contextHit.isBordered = false
    contextHit.isTransparent = true
    contextHit.title = ""
    contextHit.setButtonType(.momentaryChange)
    contextHit.refusesFirstResponder = true
    contextHit.isHidden = true
    contextHit.target = self
    contextHit.action = #selector(openContext)
    contextHit.kitA11yIgnore()

    // A hairline under a project heading, card width (DesignSpec §3
    // "Project headings"). Hidden on task rows.
    headingRule.boxType = .custom
    headingRule.borderWidth = 0
    headingRule.fillColor = .separatorColor
    headingRule.translatesAutoresizingMaskIntoConstraints = false
    headingRule.isHidden = true
    headingRule.kitA11yIgnore()

    addSubview(checkbox)
    addSubview(title)
    addSubview(subtitle)
    addSubview(trailing)
    addSubview(contextHit)
    addSubview(headingRule)
    textField = title
    // Row announces as one unit (title + notes); the checkbox stays its own
    // element so VoiceOver can still toggle without hopping through glyphs.
    title.kitA11yIgnore()
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    leadingConstraint = checkbox.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + SeptenaKitLayout.rowLeadingPad)
    trailingConstraint = trailing.trailingAnchor.constraint(
      equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    titleCenterConstraint = title.centerYAnchor.constraint(equalTo: centerYAnchor)
    NSLayoutConstraint.activate([
      leadingConstraint,
      // Checkbox and trailing cluster center on the TITLE line, as the
      // SwiftUI row's `.rowTitleCenter` guide does: a subtitle below the
      // title does not pull them down.
      checkbox.centerYAnchor.constraint(equalTo: title.centerYAnchor),
      checkbox.widthAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      checkbox.heightAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      title.leadingAnchor.constraint(equalTo: checkbox.trailingAnchor, constant: 7),
      titleCenterConstraint,
      // Pin through to the trailing cluster so the title (and its field
      // editor) always spans the row — empty create titles have ~0 intrinsic
      // width, which is what made ⌘N open a one-glyph-wide editor.
      title.trailingAnchor.constraint(equalTo: trailing.leadingAnchor, constant: -8),
      trailingConstraint,
      trailing.centerYAnchor.constraint(equalTo: title.centerYAnchor),
      subtitle.leadingAnchor.constraint(equalTo: title.leadingAnchor),
      subtitle.trailingAnchor.constraint(lessThanOrEqualTo: trailing.leadingAnchor, constant: -8),
      subtitle.topAnchor.constraint(equalTo: title.bottomAnchor, constant: Self.subtitleGap),
      headingRule.leadingAnchor.constraint(equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset),
      headingRule.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -KitCardRowView.horizontalInset),
      headingRule.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -4),
      headingRule.heightAnchor.constraint(equalToConstant: 1),
    ])
  }

  required init?(coder: NSCoder) { fatalError("SeptenaKitTaskCell is code-only") }

  /// The views that draw one `RegistryTaskRow.trailing` item. The four date
  /// items (completed, cancelled, deadline, scheduled) share one glyph and one
  /// label: a row shows at most one of them (`configureDetail`).
  private func trailingViews(for id: RegistryTaskRowItemID) -> [NSView] {
    switch id {
    case .taskRowRestore: return [restoreButton]
    case .taskRowFadedActions: return [keepButton, letGoButton]
    case .taskRowWaiting: return [waitingChip]
    case .taskRowAssignee: return [assigneeChip]
    case .taskRowCompleted, .taskRowCancelled, .taskRowDeadline, .taskRowScheduled:
      return [scheduleGlyph, detail]
    case .taskRowTime: return [timeGlyph, timeLabel]
    case .taskRowChecklist: return [checklistGlyph, checklistLabel]
    case .taskRowTags: return [tagStack]
    case .taskRowAttachments: return [attachmentGlyph, attachmentLabel]
    case .taskRowReminder: return [reminderGlyph, reminderLabel]
    case .taskRowRepeat: return [repeatGlyph]
    case .taskRowStarred: return [starGlyph]
    // `taskRow.accept`, `taskRow.tracked` and `taskRow.trackedLink` draw on the
    // Review row (`KitReviewTaskCell`), not on this cell.
    default: return []
    }
  }

  /// `RegistryTaskRow.titleEnd` glyphs as inline text attachments: small,
  /// muted, vertically centered on the title's cap height.
  private static func titleEndGlyphs(_ symbols: [String]) -> NSAttributedString {
    guard !symbols.isEmpty else { return NSAttributedString() }
    let out = NSMutableAttributedString()
    let font = SeptenaKitTheme.taskTitle
    for symbol in symbols {
      guard let image = KitSymbolCache.image(
        symbol: symbol,
        pointSize: 10,
        weight: .regular,
        colorKey: "inkSecondary",
        color: SeptenaKitTheme.inkSecondary
      ) else { continue }
      let attachment = NSTextAttachment()
      attachment.image = image
      let size = image.size
      attachment.bounds = NSRect(x: 0, y: (font.capHeight - size.height) / 2,
                                 width: size.width, height: size.height)
      out.append(NSAttributedString(string: " ", attributes: [.font: font]))
      out.append(NSAttributedString(attachment: attachment))
    }
    return out
  }

  /// Checkbox stays reachable under the combined row label; decorative
  /// trailing glyphs stay hidden (`kitA11yIgnore`).
  override func accessibilityChildren() -> [Any]? {
    checkbox.isHidden ? [] : [checkbox]
  }

  /// Recompute the centered-column inset for the row's current width — called
  /// on every resize (AppKit's normal layout pass), same margin the card
  /// background (`KitCardRowView.cardPath`) draws to.
  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    let lead = inset + SeptenaKitLayout.rowLeadingPad
    let trail = -(inset + 8)
    if leadingConstraint.constant != lead { leadingConstraint.constant = lead }
    if trailingConstraint.constant != trail { trailingConstraint.constant = trail }
    super.layout()
    layoutContextHit()
  }

  private var lastContextHitFrame: NSRect = .zero

  /// Put `contextHit` over the subtitle's text (not its full frame), so a
  /// click on the empty rest of the line still selects the row.
  private func layoutContextHit() {
    guard onOpenContext != nil, !subtitle.isHidden, !subtitle.stringValue.isEmpty else {
      setContextHitHidden(true)
      return
    }
    let padding: CGFloat = 2
    let textWidth = ceil(subtitle.attributedStringValue.size().width) + 2 * padding
    let frame = subtitle.frame
    let nextFrame = NSRect(x: frame.minX, y: frame.minY,
                           width: min(textWidth, frame.width), height: frame.height)
    let frameChanged = nextFrame != lastContextHitFrame
    if frameChanged {
      contextHit.frame = nextFrame
      lastContextHitFrame = nextFrame
    }
    setContextHitHidden(false, frameChanged: frameChanged)
  }

  /// Show or hide `contextHit` and refresh cursor rects only when visibility
  /// or frame actually changed.
  private func setContextHitHidden(_ hidden: Bool, frameChanged: Bool = false) {
    let visibilityChanged = contextHit.isHidden != hidden
    guard visibilityChanged || (!hidden && frameChanged) else { return }
    contextHit.isHidden = hidden
    if hidden { lastContextHitFrame = .zero }
    window?.invalidateCursorRects(for: self)
  }

  @objc private func openContext() { onOpenContext?() }

  /// Pointing hand over the list name only: the platform's "this is a link".
  override func resetCursorRects() {
    super.resetCursorRects()
    if !contextHit.isHidden { addCursorRect(contextHit.frame, cursor: .pointingHand) }
  }

  /// Forwarded to the checkbox: an agent replied, the corner dot pops.
  func popCornerDot() { checkbox.popCornerDot() }

  // MARK: Leave chip (docs/TASK_LEAVE_MOTION_SPEC.md §4.1)

  /// Put the destination chip in place of the trailing cluster. It fades in
  /// over `leave.markInMs` and travels the last few points from the side the
  /// row will exit toward (`travel`: +1 trailing, -1 leading, 0 none). The
  /// cluster keeps its width (invisible) and the chip draws over its trailing
  /// edge, so the title and the checkbox do not move. Under Reduce Motion it appears
  /// without travel; the fade stays (the chip is information).
  func showLeaveChip(_ content: TaskLeaveChipContent, travel: CGFloat, animated: Bool) {
    leaveChipLabel.stringValue = content.label
    leaveChipGlyph.image = Self.leaveChipImage(content.glyph)
    trailingCluster.alphaValue = 0
    trailingCluster.isInert = true
    leaveChip.isHidden = false
    guard animated, let layer = leaveChip.layer else { return }
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0
    fade.toValue = 1
    var animations: [CAAnimation] = [fade]
    if !KitMotion.reduce, travel != 0 {
      let rtl = userInterfaceLayoutDirection == .rightToLeft
      let move = CABasicAnimation(keyPath: "transform")
      move.fromValue = CATransform3DMakeTranslation(
        -travel * (rtl ? -1 : 1) * TaskLeaveChipContent.travelDistance, 0, 0)
      move.toValue = CATransform3DIdentity
      animations.append(move)
    }
    let group = CAAnimationGroup()
    group.animations = animations
    group.duration = TaskLeaveTiming.markIn
    group.timingFunction = CAMediaTimingFunction(name: .easeOut)
    layer.add(group, forKey: "septena.leaveChip")
  }

  /// Undo during the hold (spec §5.2): the chip goes back out and the
  /// cluster returns.
  func hideLeaveChip(animated: Bool) {
    guard !leaveChip.isHidden else { return }
    guard animated else { clearLeaveChip(); return }
    NSAnimationContext.runAnimationGroup({ context in
      context.duration = TaskLeaveTiming.markIn
      leaveChip.animator().alphaValue = 0
    }, completionHandler: { [weak self] in
      MainActor.assumeIsolated { self?.clearLeaveChip() }
    })
  }

  private func clearLeaveChip() {
    leaveChip.layer?.removeAllAnimations()
    leaveChip.alphaValue = 1
    leaveChip.isHidden = true
    trailingCluster.alphaValue = 1
    trailingCluster.isInert = false
  }

  /// The destination's glyph as the sidebar draws it: a list's registry
  /// symbol (only Today wears colour), a project's ring, an area's emoji or
  /// dot.
  private static func leaveChipImage(_ glyph: TaskLeaveChipContent.Glyph) -> NSImage? {
    switch glyph {
    case .list(let iconId, let symbol):
      let isToday = iconId == (TaskFilter.today.registryDestination?.iconId ?? "list.today")
      let tint: NSColor = isToday
        ? AppearancePreferences.shared.glyphNSColor(iconId)
        : SeptenaKitTheme.inkSecondary
      let tag = isToday ? "accent:\(AppearancePreferences.shared.accentColorID)" : "secondary"
      return KitGlyph.symbol(symbol, color: tint, cacheTag: tag)
    case .project(let glyph):
      return KitGlyph.project(glyph, diameter: 12)
    case .area(let emoji):
      return KitGlyph.area(emoji: emoji, diameter: 12)
    }
  }

  /// Select mode (#841): nil shows the checkbox, true / false the selection
  /// mark of a selected / unselected row. Headings keep no mark.
  func setSelectionMark(_ mark: Bool?) {
    checkbox.selectionMark = checkbox.isHidden ? nil : mark
  }

  /// The ordinary check-landing ring, played for a completion that happened
  /// on another device (`classifyVanished`) — the same pulse a
  /// click plays in `KitCheckboxView.fire`, so a phantom check reads as a
  /// touch. The click path keeps its own trigger; this one is controller-driven.
  func playGhostCheckPulse() {
    guard !KitMotion.reduce else { return }
    checkbox.playPulse(color: SeptenaKitTheme.checkboxFill)
  }

  /// The one-tap buttons at the row's end: Restore in Recently Deleted
  /// (`taskRow.restore`), Keep and Let go in Review's Faded group
  /// (`taskRow.fadedActions`). Separate from `configure`, like the suggestion.
  func configureActions(restore: (() -> Void)?, keep: (() -> Void)?, letGo: (() -> Void)?) {
    // row-mark: taskRow.restore
    if let restore {
      restoreButton.configure(title: RegistryActions.title(.taskRestore),
                              symbol: RegistryIcons.sfSymbol(for: "action.restore"),
                              accessibilityTitle: "\(RegistryActions.title(.taskRestore)) \(plainTitle)")
      restoreButton.onPress = restore
      restoreButton.isHidden = false
    }
    // row-mark: taskRow.fadedActions
    if let keep, let letGo {
      keepButton.configure(title: RegistryActions.title(.taskKeepFaded),
                           accessibilityTitle: "\(RegistryActions.title(.taskKeepFaded)) \(plainTitle)")
      keepButton.onPress = keep
      keepButton.isHidden = false
      letGoButton.configure(title: RegistryActions.title(.taskLetGoFaded),
                            accessibilityTitle: "\(RegistryActions.title(.taskLetGoFaded)) \(plainTitle)")
      letGoButton.onPress = letGo
      letGoButton.isHidden = false
    }
  }

  func configure(with task: SeptenaTask, filter: TaskFilter,
                 contextText: String?,
                 checklistSummary: (done: Int, total: Int)? = nil,
                 attachmentCount: Int = 0,
                 tags: [TaskTag] = []) {
    taskId = task.id
    plainTitle = task.title
    editing = false
    // A reused cell starts with its cluster; the controller puts a leaving
    // row's chip back (`showLeaveChip`).
    clearLeaveChip()
    title.isEditable = false
    onOpenContext = nil
    for button in [restoreButton, keepButton, letGoButton] {
      button.isHidden = true
      button.onPress = nil
    }
    let hasSubtitle = !task.isHeading && !(contextText ?? "").isEmpty
    subtitle.isHidden = !hasSubtitle
    subtitle.stringValue = hasSubtitle ? (contextText ?? "") : ""
    titleCenterConstraint.constant = hasSubtitle ? -Self.subtitleExtra / 2 : 0

    headingRule.isHidden = !task.isHeading
    if task.isHeading {
      checkbox.isHidden = true
      checkbox.kitA11yIgnore()
      assigneeChip.isHidden = true
      waitingChip.isHidden = true
      tagStack.isHidden = true
      attachmentGlyph.isHidden = true
      attachmentLabel.isHidden = true
      checklistGlyph.isHidden = true
      checklistLabel.isHidden = true
      reminderGlyph.isHidden = true
      reminderLabel.isHidden = true
      scheduleGlyph.isHidden = true
      timeGlyph.isHidden = true
      timeLabel.isHidden = true
      repeatGlyph.isHidden = true
      starGlyph.isHidden = true
      detail.stringValue = ""
      title.font = SeptenaKitTheme.heading
      title.attributedStringValue = NSAttributedString(
        string: task.title,
        attributes: [
          .font: SeptenaKitTheme.heading,
          .foregroundColor: NSColor.labelColor,
        ])
      let label = TaskA11y.rowLabel(title: task.title, hasNotes: false, isHeading: true)
      kitA11yHeader(label: label)
      return
    }

    checkbox.isHidden = false
    checkbox.setAccessibilityElement(true)
    title.font = SeptenaKitTheme.taskTitle
    let done = task.status != .open
    let boxIsDone = TaskRowMarks.boxIsDone(task)
    // The box carries readiness and Today the same way TaskCheckbox does:
    // dashed = unratified proposal, a sun inside = on Today.
    let isProposal = task.isProposalBox
    let isDashed = !done && isProposal
    // An accepted proposal closes its dashes (`ProposalAcceptMotion`).
    let acceptCloseStart = ProposalAcceptMotion.observe(
      id: task.id, isDashed: isDashed, isOpen: !done && task.deletedAt == nil)
    // The same rule as `TaskCheckboxModel.isToday` (`TaskRowMarks`): no sun
    // on the Today screen itself, where every row is on Today already.
    let isInFadedPile = filter == .review && task.isFaded
    let showFadedInScope = task.isFaded && !isInFadedPile
    let isToday = TaskRowMarks.showsTodaySun(task, listIsToday: filter == .today,
                                             today: DayClock.appToday)
    // The faded mark in the box (`taskRow.box.faded`), where the Faded pill
    // used to show: every list but Review's Faded group.
    let fadedMark = TaskRowMarks.showsFadedMark(task, listShowsFaded: !isInFadedPile)
    // Countdown toward the 7-day fade window in every open list
    // (`docs/TASK_FADE_SPEC.md` §4). In Review's Faded group rows stay at
    // full opacity; inside projects and areas faded rows render visibly faded.
    let tenureFill: Double?
    if showFadedInScope {
      tenureFill = 1.0
    } else {
      tenureFill = (done || filter == .recentlyDeleted || task.deletedAt != nil || isInFadedPile)
        ? nil : task.fadeFill()
    }
    let cornerDot = !done && !isProposal && TaskCheckboxModel.showsCornerDot(task)
    checkbox.configureState(
      isDone: boxIsDone,
      isDashed: isDashed,
      acceptCloseStart: acceptCloseStart,
      isToday: isToday,
      isFadedMark: fadedMark,
      tenureFill: tenureFill,
      cornerDot: cornerDot
    )
    // The whole row fades, checkbox included: same curve as `CheckableRow`.
    let fade = CGFloat(TaskFade.rowOpacity(tenureFill))
    for view in [checkbox, title, subtitle, waitingChip, assigneeChip,
                 restoreButton, keepButton, letGoButton,
                 tagStack, attachmentGlyph, attachmentLabel, checklistGlyph, checklistLabel,
                 reminderGlyph, reminderLabel, scheduleGlyph, detail, timeGlyph, timeLabel,
                 repeatGlyph, starGlyph] as [NSView] {
      view.alphaValue = fade
    }

    var titleAttributes: [NSAttributedString.Key: Any] = [
      .font: SeptenaKitTheme.taskTitle,
      .foregroundColor: NSColor.labelColor,
    ]
    if done {
      titleAttributes[.foregroundColor] = SeptenaKitTheme.inkSecondary
      titleAttributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
    } else if fadedMark && RegistryTaskRow.item(.taskRowBoxFaded).titleIsSecondary {
      // The faded mark lowers the title to the secondary ink (`titleTone`).
      titleAttributes[.foregroundColor] = SeptenaKitTheme.inkSecondary
    }
    let hasNotes = !(task.notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    let composed = NSMutableAttributedString(string: task.title, attributes: titleAttributes)
    // The title-end glyphs sit right after the title text. They never take
    // the strikethrough of a completed title.
    composed.append(Self.titleEndGlyphs(TaskRowMarks.titleEndSymbols(task, hasNotes: hasNotes)))
    title.attributedStringValue = composed

    let waitingLabel = (!done && task.deletedAt == nil) ? task.waitingLabel() : nil
    if let waiting = waitingLabel {
      waitingChip.isHidden = false
      waitingChip.configure(symbol: RegistryIcons.sfSymbol(for: "action.waiting"), title: waiting)
    } else {
      waitingChip.isHidden = true
    }

    let inProjectScope: Bool = {
      if case .project = filter { return true }
      return false
    }()
    let waitingCoversAssignee = waitingLabel != nil && !TaskWaiting.isWaiting(task.waitingOn) && task.sharedWaitingTarget != nil
    if !waitingCoversAssignee,
       let name = SharedProjects.assigneeName(of: task, includeSelf: inProjectScope, in: LocalStore.shared.container.mainContext) {
      assigneeChip.isHidden = false
      assigneeChip.configure(symbol: RegistryIcons.sfSymbol(for: "action.assign"), title: name)
    } else {
      assigneeChip.isHidden = true
    }

    if attachmentCount > 0 {
      attachmentGlyph.isHidden = false
      if attachmentCount > 1 {
        attachmentLabel.stringValue = "\(attachmentCount)"
        attachmentLabel.isHidden = false
      } else {
        attachmentLabel.stringValue = ""
        attachmentLabel.isHidden = true
      }
    } else {
      attachmentGlyph.isHidden = true
      attachmentLabel.stringValue = ""
      attachmentLabel.isHidden = true
    }

    if let summary = checklistSummary, summary.total > 0 {
      checklistLabel.stringValue = "\(summary.done)/\(summary.total)"
      checklistGlyph.isHidden = false
      checklistLabel.isHidden = false
    } else {
      checklistLabel.stringValue = ""
      checklistGlyph.isHidden = true
      checklistLabel.isHidden = true
    }

    if !tags.isEmpty {
      let shownCount = min(2, tags.count)
      let overflow = max(0, tags.count - shownCount)
      while tagChipPool.count < shownCount {
        let chip = KitTagChipView()
        tagChipPool.append(chip)
        if let more = tagOverflowLabel {
          tagStack.insertArrangedSubview(chip, at: max(0, tagStack.arrangedSubviews.firstIndex(of: more) ?? tagStack.arrangedSubviews.count))
        } else {
          tagStack.addArrangedSubview(chip)
        }
      }
      for i in 0..<tagChipPool.count {
        let chip = tagChipPool[i]
        if i < shownCount {
          let tag = tags[i]
          chip.configure(name: tag.name, colorToken: tag.color)
          chip.isHidden = false
        } else {
          chip.isHidden = true
        }
      }
      if overflow > 0 {
        let more: NSTextField
        if let existing = tagOverflowLabel {
          more = existing
        } else {
          let created = NSTextField(labelWithString: "")
          created.font = SeptenaKitTheme.taskRowFont(.mono)
          created.textColor = SeptenaKitTheme.inkSecondary
          tagOverflowLabel = created
          tagStack.addArrangedSubview(created)
          more = created
        }
        more.stringValue = "+\(overflow)"
        more.isHidden = false
      } else {
        tagOverflowLabel?.isHidden = true
      }
      tagStack.isHidden = false
    } else {
      for chip in tagChipPool { chip.isHidden = true }
      tagOverflowLabel?.isHidden = true
      tagStack.isHidden = true
    }

    configureDetail(with: task, filter: filter, done: done)

    setAccessibilityRole(.group)
    setAccessibilityLabel(TaskA11y.rowLabel(title: task.title,
                                            hasNotes: hasNotes,
                                            isHeading: false,
                                            addedBy: task.isAgentAuthored ? task.addedByPhrase : nil))
    setAccessibilityRoleDescription(nil)
  }

  /// Trailing meta mirrors SwiftUI's `TaskRow` registry items (ADR 0068):
  /// one date item (completed, cancelled, deadline or scheduled) in the
  /// shared glyph + label, then the time, reminder, repeat and star items.
  /// Icons, faces and colors come from `RegistryTaskRow`.
  private func configureDetail(with task: SeptenaTask, filter: TaskFilter, done: Bool) {
    scheduleGlyph.isHidden = true
    scheduleGlyph.image = nil
    detail.font = SeptenaKitTheme.meta
    detail.textColor = SeptenaKitTheme.iconMuted
    detail.stringValue = ""
    detail.isHidden = true
    // Independent of every date branch below. It used to ride the date string,
    // so a recurring task scheduled TODAY and viewed in Today — the exact state
    // a weekly task is in on its own day — hit the branch that hides the date
    // and lost its repeat marker entirely.
    repeatGlyph.isHidden = task.recurrence == nil
    // A paused repeat is dimmed (`taskRow.repeat`).
    repeatGlyph.alphaValue = task.recurrencePaused ? 0.4 : 1
    starGlyph.isHidden = !task.starred

    // `taskRow.time`: its own item, on any open task with a start time.
    if !done && task.deletedAt == nil, let slot = task.timeSlotLabel {
      timeLabel.stringValue = slot
      timeGlyph.isHidden = false
      timeLabel.isHidden = false
    } else {
      timeLabel.stringValue = ""
      timeGlyph.isHidden = true
      timeLabel.isHidden = true
    }

    // Quiet trailing bell + time badge only when an open task has an active
    // reminder (progressive disclosure: zero chrome otherwise).
    if !done && task.status == .open && task.deletedAt == nil,
       let badge = task.reminder?.badgeText() {
      let item = RegistryTaskRow.item(.taskRowReminder)
      let muted = SeptenaKitTheme.taskRowColor(item.color) ?? SeptenaKitTheme.inkSecondary
      let tint = badge.isPastDue ? (SeptenaKitTheme.taskRowColor(item.alertColor) ?? SeptenaKitTheme.overdueRed) : muted
      reminderGlyph.contentTintColor = tint
      reminderLabel.textColor = tint
      reminderLabel.stringValue = badge.text
      reminderGlyph.isHidden = false
      reminderLabel.isHidden = false
    } else {
      reminderGlyph.isHidden = true
      reminderLabel.isHidden = true
      reminderLabel.stringValue = ""
    }

    if task.status == .done, let completedAt = task.completedAt {
      let day = String(completedAt.prefix(10))
      guard !day.isEmpty else { return }
      showDateItem(.taskRowCompleted, text: KitDayFormat.taskDate(day))
      return
    }

    if task.status == .cancelled {
      let label = task.dropReason != nil
        ? RegistrySurfaces.weeklyReflectionLetGoLabel
        : String(localized: "Cancelled", comment: "Logbook label for cancelled task")
      if let completedAt = task.completedAt {
        let day = String(completedAt.prefix(10))
        showDateItem(.taskRowCancelled, text: day.isEmpty ? label : "\(label) · \(KitDayFormat.taskDate(day))")
      } else {
        showDateItem(.taskRowCancelled, text: label)
      }
      return
    }

    if let deadline = task.deadline, KitDayFormat.date(fromWire: deadline) != nil {
      // `docs/TASK_DATES_SPEC.md` R3 / R4: due today and overdue are both
      // red; the label says which. A red deadline is still a date: the flag
      // and the mono face stay, only the color is the item's `alertColor`.
      let todayISO = SeptenaDate.format(KitDayFormat.todayDate()) ?? SeptenaDate.today
      let state = task.deadlineState(today: todayISO)
      if state == .dueToday || state == .overdue {
        showDateItem(.taskRowDeadline,
                     text: state == .overdue
                       ? RegistrySurfaces.taskDateBoardOverdueLabel
                       : String(localized: "Today", comment: "Deadline label: due today"),
                     alert: true)
      } else {
        showDateItem(.taskRowDeadline, text: KitDayFormat.taskDate(deadline))
      }
      return
    }

    if let scheduled = task.scheduled, let date = KitDayFormat.date(fromWire: scheduled) {
      let today = KitDayFormat.todayDate() ?? Date()
      let scheduledDay = Calendar.current.startOfDay(for: date)
      let todayDay = Calendar.current.startOfDay(for: today)
      // Today already communicates its own current-day membership, and on
      // other lists the box's Today sun does. Hide redundant today/past When
      // dates in both cases while keeping future When dates.
      let coveredBySun = TaskRowMarks.showsTodaySun(task, listIsToday: filter == .today,
                                                    today: DayClock.appToday)
        && scheduledDay <= todayDay
      if !coveredBySun && (filter != .today || scheduledDay > todayDay) {
        showDateItem(.taskRowScheduled, text: KitDayFormat.taskDate(scheduled))
      }
    }
  }

  /// Shows one of the four date items in the shared glyph + label, in the
  /// item's registry icon, face and color (`alertColor` when `alert`).
  private func showDateItem(_ id: RegistryTaskRowItemID, text: String, alert: Bool = false) {
    let item = RegistryTaskRow.item(id)
    let muted = SeptenaKitTheme.taskRowColor(item.color) ?? SeptenaKitTheme.inkSecondary
    let color = alert ? (SeptenaKitTheme.taskRowColor(item.alertColor) ?? SeptenaKitTheme.overdueRed) : muted
    if let symbol = item.sfSymbol {
      configureScheduleGlyph(named: symbol, color: color)
    }
    detail.font = SeptenaKitTheme.taskRowFont(item.face)
    detail.textColor = color
    detail.stringValue = text
    detail.isHidden = false
  }

  private func configureScheduleGlyph(named name: String, color: NSColor) {
    scheduleGlyph.image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 11, weight: .regular))
    scheduleGlyph.contentTintColor = color
    scheduleGlyph.isHidden = false
  }

  // MARK: - Field-editor rename

  func beginEditing() {
    guard !editing else { return }
    editing = true
    setContextHitHidden(true)
    title.isEditable = true
    // Truncation while the field editor is attached makes AppKit fight the
    // insertion-point scroll — the caret jumps to the far right as you type
    // or arrow through a long title. Clip and scroll horizontally for the
    // duration of the edit so a long title never reflows vertically.
    title.usesSingleLineMode = true
    title.cell?.isScrollable = true
    title.lineBreakMode = .byClipping
    title.cell?.truncatesLastVisibleLine = false
    // Keep the configure-time font (taskTitle / heading) on the plain string
    // so the field editor doesn't drop to the control default.
    let font = title.font ?? SeptenaKitTheme.taskTitle
    title.font = font
    title.stringValue = plainTitle
    // Fresh ⌘N rows can reach here before the first layout pass — without
    // this the title's trailing pin hasn't resolved and the field editor
    // attaches to a near-zero frame (the one-glyph-wide editor bug).
    layoutSubtreeIfNeeded()
    window?.makeFirstResponder(title)
    // Field editor inherits the text field's frame (now full-width via the
    // trailing pin) and defaults to an opaque white fill — clear it so rename
    // reads as in-row text, same as the composer title. Also re-assert font
    // and container geometry: the window's shared field editor can carry a
    // stale face or textContainerInset from another control in the window,
    // which visibly shifted the title vertically on first responder.
    if let editor = title.currentEditor() as? NSTextView {
      editor.drawsBackground = false
      editor.backgroundColor = .clear
      editor.insertionPointColor = .labelColor
      editor.textContainerInset = .zero
      editor.textContainer?.lineFragmentPadding = 2
      editor.font = font
      editor.typingAttributes = [
        .font: font,
        .foregroundColor: NSColor.labelColor,
      ]
      editor.enclosingScrollView?.contentView.scroll(to: .zero)
      editor.selectAll(nil)
    }
  }

  /// Rename holds one line too — flatten a pasted block before it reaches
  /// `controlTextDidEndEditing` and gets written as the title.
  func controlTextDidChange(_ obj: Notification) {
    title.septenaFlattenPastedLineBreaks()
  }

  func controlTextDidEndEditing(_ obj: Notification) {
    guard editing else { return }
    editing = false
    title.isEditable = false
    title.usesSingleLineMode = false
    title.cell?.isScrollable = false
    title.lineBreakMode = .byTruncatingTail
    title.cell?.truncatesLastVisibleLine = true
    onRename?(taskId, title.stringValue)
  }

  /// End the edit NOW and hand back what was typed, without firing
  /// `onRename` — for a caller that commits synchronously itself
  /// (`SeptenaKitTaskListController.commitOpenEdits`). Nil when no edit is
  /// live. `editing` drops first, so the end-editing notification that
  /// `abortEditing` may post finds nothing to commit.
  func takeEditForCommit() -> String? {
    guard editing else { return nil }
    let text = title.currentEditor()?.string ?? title.stringValue
    editing = false
    _ = title.abortEditing()
    title.isEditable = false
    title.usesSingleLineMode = false
    title.cell?.isScrollable = false
    title.lineBreakMode = .byTruncatingTail
    title.cell?.truncatesLastVisibleLine = true
    return text
  }

  func control(_ control: NSControl, textView: NSTextView,
               doCommandBy commandSelector: Selector) -> Bool {
    // Escape SAVES, like Return and click-away — one edit contract for every
    // editor in the list; ⌘Z takes a save back. It used to revert, which
    // threw away a new row's typed title and then purged the row as empty.
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      window?.makeFirstResponder(nil)
      return true
    }
    return false
  }
}

// MARK: - Area project target

/// A project listed inside its parent Area page. This is intentionally a card
/// row rather than a task row: project tasks stay behind the project target,
/// and clicking the row drills into that project's own list.
@MainActor
final class KitProjectTargetCell: NSTableCellView {
  /// Keeps the overlay inside the content column — see `KitContentColumnPin`.
  private var hitPin: KitContentColumnPin!
  private let progress = NSImageView()
  private let title = NSTextField(labelWithString: "")
  private let chevron = NSImageView()
  /// Open tasks, in the sidebar badge's style. Empty at zero, and with View ▸
  /// Show Sidebar Counts off.
  private let badge = NSTextField(labelWithString: "")
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  /// The whole row is the click target, and it has to be a real `NSButton`:
  /// `NSTableView` claims clicks on label and image cell content, so a
  /// recognizer, a `mouseDown`/`mouseUp` pair, or a `hitTest` override on this
  /// cell never runs. Same transparent full-bleed overlay `KitNewTaskCell`
  /// uses. See `KitScreenTitleCell` for the archaeology.
  private let hit = NSButton()

  var onTap: (() -> Void)?

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    progress.translatesAutoresizingMaskIntoConstraints = false
    title.translatesAutoresizingMaskIntoConstraints = false
    title.lineBreakMode = .byTruncatingTail
    title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    chevron.translatesAutoresizingMaskIntoConstraints = false
    chevron.setContentHuggingPriority(.required, for: .horizontal)
    chevron.setContentCompressionResistancePriority(.required, for: .horizontal)
    chevron.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10, weight: .semibold))
    chevron.contentTintColor = SeptenaKitTheme.iconMuted
    badge.translatesAutoresizingMaskIntoConstraints = false
    badge.textColor = SeptenaKitTheme.iconMuted
    badge.setContentHuggingPriority(.required, for: .horizontal)
    badge.setContentCompressionResistancePriority(.required, for: .horizontal)

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(fire)
    hit.kitA11yIgnore()

    progress.kitA11yIgnore()
    title.kitA11yIgnore()
    chevron.kitA11yIgnore()
    badge.kitA11yIgnore()

    addSubview(progress)
    addSubview(title)
    addSubview(chevron)
    addSubview(badge)
    // Last, so it layers above the content and takes every click in the row.
    addSubview(hit)
    textField = title
    setAccessibilityElement(true)
    leadingConstraint = progress.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + SeptenaKitLayout.rowLeadingPad)
    trailingConstraint = badge.trailingAnchor.constraint(
      equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    hitPin = KitContentColumnPin(hit, in: self)
    NSLayoutConstraint.activate([
      leadingConstraint,
      progress.centerYAnchor.constraint(equalTo: centerYAnchor),
      // The checkbox's tap column, so the ring's center and the title's
      // leading edge match a task row's (`SeptenaKitLayout.leadingGlyphCenterX`).
      progress.widthAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      progress.heightAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      title.leadingAnchor.constraint(equalTo: progress.trailingAnchor, constant: 7),
      title.centerYAnchor.constraint(equalTo: centerYAnchor),
      chevron.leadingAnchor.constraint(equalTo: title.trailingAnchor, constant: 6),
      chevron.centerYAnchor.constraint(equalTo: title.centerYAnchor),
      chevron.trailingAnchor.constraint(lessThanOrEqualTo: badge.leadingAnchor, constant: -6),
      badge.centerYAnchor.constraint(equalTo: title.centerYAnchor),
      trailingConstraint,
      hit.topAnchor.constraint(equalTo: topAnchor),
      hit.bottomAnchor.constraint(equalTo: bottomAnchor),
    ] + hitPin.constraints + [
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitProjectTargetCell is code-only") }

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + SeptenaKitLayout.rowLeadingPad
    trailingConstraint.constant = -(inset + 8)
    hitPin.update(width: bounds.width)
    super.layout()
  }

  /// `glyph`: the project's ring or Checklist ring, as in the sidebar.
  func configure(title titleText: String, glyph: ProjectGlyph, count: Int) {
    self.progress.image = KitGlyph.project(glyph, diameter: 13)
    title.attributedStringValue = NSAttributedString(
      string: titleText,
      attributes: [
        .font: NSFont.systemFont(ofSize: SeptenaTypeScale.size(.body) + 1,
                                 weight: .semibold),
        .foregroundColor: NSColor.labelColor,
      ])
    title.toolTip = titleText
    badge.font = SeptenaKitTheme.meta
    badge.stringValue = count > 0 ? String(count) : ""
    // Plain title, like a navigable `KitGroupHeaderCell` — this row drills
    // into the project, it does not open the nav menu.
    kitA11yButton(label: titleText)
    window?.invalidateCursorRects(for: self)
  }

  @objc private func fire() { onTap?() }

  override func accessibilityPerformPress() -> Bool {
    onTap?()
    return true
  }

  override func resetCursorRects() {
    // Scoped to the button, never the whole cell: a cursor rect does NOT go
    // through hit-testing, so a whole-cell rect happily advertises the page
    // padding as clickable when it is not. That false signal is what cost
    // three rounds of debugging in the 2026-08-09 pass.
    addCursorRect(hit.frame, cursor: .pointingHand)
  }
}

// MARK: - Calendar event cell

/// A calendar event woven into the agenda: a tinted dot where the checkbox
/// would be (nothing here is completable), the event's title, and its time.
/// A click opens the event in Calendar (`CalendarEventOpener`, shared with
/// the SwiftUI `CalendarEventRow`); an ended event draws struck through, like
/// a done task.
@MainActor
final class KitEventCell: NSTableCellView {
  private let dot = NSImageView()
  private let title = NSTextField(labelWithString: "")
  private let time = NSTextField(labelWithString: "")
  /// A transparent `NSButton` over the cell: an `NSControl` is what an
  /// `NSTableView` cell takes clicks through (see `KitScreenTitleCell.button`).
  private let hit = NSButton()
  private var event: SeptenaKitTaskListController.Event?
  /// Re-checks the ended strike each minute while the row is on screen.
  private var minuteTimer: Timer?
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    dot.translatesAutoresizingMaskIntoConstraints = false
    dot.image = NSImage(systemSymbolName: "circle.fill", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 6, weight: .regular))
    dot.contentTintColor = SeptenaKitTheme.iconMuted

    title.translatesAutoresizingMaskIntoConstraints = false
    title.font = SeptenaKitTheme.taskTitle
    title.textColor = SeptenaKitTheme.inkSecondary
    title.lineBreakMode = .byTruncatingTail
    title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    time.translatesAutoresizingMaskIntoConstraints = false
    time.font = SeptenaKitTheme.meta
    time.textColor = SeptenaKitTheme.iconMuted
    time.setContentHuggingPriority(.required, for: .horizontal)
    time.setContentCompressionResistancePriority(.required, for: .horizontal)

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(openEvent)

    addSubview(dot)
    addSubview(title)
    addSubview(time)
    addSubview(hit)
    textField = title
    leadingConstraint = dot.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + SeptenaKitLayout.rowLeadingPad)
    trailingConstraint = time.trailingAnchor.constraint(
      equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    NSLayoutConstraint.activate([
      leadingConstraint,
      dot.centerYAnchor.constraint(equalTo: centerYAnchor),
      // The checkbox's tap column — the dot "where the checkbox would be"
      // shares its center, and the title starts where a task title does.
      dot.widthAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      title.leadingAnchor.constraint(equalTo: dot.trailingAnchor, constant: 7),
      title.centerYAnchor.constraint(equalTo: centerYAnchor),
      time.leadingAnchor.constraint(greaterThanOrEqualTo: title.trailingAnchor, constant: 8),
      trailingConstraint,
      time.centerYAnchor.constraint(equalTo: centerYAnchor),
      hit.leadingAnchor.constraint(equalTo: dot.leadingAnchor),
      hit.trailingAnchor.constraint(equalTo: time.trailingAnchor),
      hit.topAnchor.constraint(equalTo: topAnchor),
      hit.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitEventCell is code-only") }

  @objc private func openEvent() {
    guard let event else { return }
    CalendarEventOpener.open(event.item)
  }

  override func resetCursorRects() {
    addCursorRect(hit.frame, cursor: .pointingHand)
  }

  private var lastRenderedTitle: String = ""
  private var lastRenderedEnded: Bool? = nil
  private var lastRenderedAllDay: Bool? = nil

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    syncMinuteTimer()
  }

  private func syncMinuteTimer() {
    minuteTimer?.invalidate()
    minuteTimer = nil
    guard window != nil, let event, !event.item.isAllDay, !event.item.hasEnded(at: Date()) else { return }
    let timer = Timer(timeInterval: 60, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.applyTitle() }
    }
    RunLoop.main.add(timer, forMode: .common)
    minuteTimer = timer
  }

  /// Same centered-column margin as `SeptenaKitTaskCell` — see its `layout()`.
  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    let lead = inset + SeptenaKitLayout.rowLeadingPad
    let trail = -(inset + 8)
    if leadingConstraint.constant != lead { leadingConstraint.constant = lead }
    if trailingConstraint.constant != trail { trailingConstraint.constant = trail }
    super.layout()
  }

  func configure(with event: SeptenaKitTaskListController.Event) {
    self.event = event
    if time.stringValue != event.time { time.stringValue = event.time }
    applyTitle()
    syncMinuteTimer()
  }

  /// Same title treatment as a task cell: the task-title font, and a done
  /// task's secondary ink and strike once the event has ended.
  private func applyTitle() {
    guard let event else { return }
    let ended = event.item.hasEnded(at: Date())
    let isAllDay = event.item.isAllDay
    if ended {
      minuteTimer?.invalidate()
      minuteTimer = nil
    }
    if event.title == lastRenderedTitle && ended == lastRenderedEnded && isAllDay == lastRenderedAllDay {
      return
    }
    lastRenderedTitle = event.title
    lastRenderedEnded = ended
    lastRenderedAllDay = isAllDay
    var attributes: [NSAttributedString.Key: Any] = [
      .font: SeptenaKitTheme.taskTitle,
      .foregroundColor: ended || isAllDay ? SeptenaKitTheme.inkSecondary : SeptenaKitTheme.inkPrimary,
    ]
    if ended {
      attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
    }
    title.attributedStringValue = NSAttributedString(string: event.title, attributes: attributes)
  }
}

// MARK: - Project/area screen title

/// The page's own big title — an area's emoji/dot or a project's completion
/// ring, plus its name at a larger rung than an in-list group header. When the
/// sidebar is collapsed (`showsNavMenu == true`), the title IS the navigation
/// dropdown (Things-style, matching SwiftUI's `TaskNavMenu`/
/// `ScreenTitleMenuLabel`); when the sidebar is visible, it renders as a plain
/// static heading without the chevron or menu popup.
@MainActor
final class KitScreenTitleCell: NSTableCellView {
  /// The symbol the title showed last, so only opening Today plays its motion.
  private static var lastTitleSymbol: String?
  private let icon = NSImageView()
  private let emoji = NSTextField(labelWithString: "")
  /// The title + chevron ARE the control when the sidebar is collapsed — a real
  /// `NSButton`, not a label with hand-tracked mouse handling. Three attempts
  /// to make a custom view receive this click failed at the event layer (a
  /// click recognizer, then mouseDown/mouseUp overrides, then a `hitTest`
  /// override); an `NSControl` is what `NSTableView` is built to host in a
  /// cell, and it brings its own tracking, highlight, accessibility, and
  /// keyboard activation. This is the "use standard components, never get
  /// creative" rule in CLAUDE.md, arrived at the hard way.
  private let button = NSButton()
  /// Plain static heading shown instead of `button` while the sidebar is
  /// visible on screen — full-strength label ink, no chevron, no press
  /// highlight, and static-text accessibility.
  private let titleLabel = NSTextField(labelWithString: "")
  private var showsNavMenu = false
  /// Glyph CENTER on the checkbox axis (`SeptenaKitLayout.leadingGlyphCenterX`).
  private var leadingConstraint: NSLayoutConstraint!
  /// Title button leading, pinned to the content inset — independent of the
  /// glyph, so re-centering the glyph never moves the title.
  private var buttonLeadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  private var labelTrailingConstraint: NSLayoutConstraint!
  /// Builds the dropdown fresh on every click — see the call site's comment
  /// on why this isn't built once and cached. Optional-returning to match
  /// the `[weak self]` closure the controller wires it up with.
  var onOpenNavMenu: (() -> NSMenu?)?
  /// An area page's glyph opens the emoji picker, anchored on the glyph — the
  /// same affordance as the SwiftUI area page's icon button. Nil on every
  /// other page, which leaves the glyph inert.
  var onPickGlyph: ((NSView) -> Void)? {
    didSet { glyphButton.isHidden = onPickGlyph == nil }
  }
  /// A borderless, title-less `NSButton` over the glyph slot — an
  /// `NSControl` for the same reason as `button` above.
  private let glyphButton = NSButton()
  /// Project page trailing `…` overflow menu button (New Section, New Task —
  /// #209). Hidden on every non-project page.
  var onOpenOverflowMenu: (() -> NSMenu?)? {
    didSet {
      moreButton.isHidden = onOpenOverflowMenu == nil
      window?.invalidateCursorRects(for: self)
    }
  }
  private let moreButton = NSButton()
  /// The members of a shared project. Opens Share Project.
  private let membersButton = NSButton()
  /// The share the members button draws, kept to draw it again when a
  /// member photo arrives (#857).
  private var share: ProjectShare?
  private var avatarObserver: NSObjectProtocol?
  var onOpenMembers: (() -> Void)?
  private var moreTrailingConstraint: NSLayoutConstraint!

  private static var font: NSFont { .systemFont(ofSize: SeptenaTypeScale.size(.title2), weight: .bold) }

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    icon.translatesAutoresizingMaskIntoConstraints = false
    emoji.translatesAutoresizingMaskIntoConstraints = false
    emoji.font = .systemFont(ofSize: SeptenaTypeScale.size(.title3))

    button.translatesAutoresizingMaskIntoConstraints = false
    button.isBordered = false
    button.bezelStyle = .inline
    button.font = Self.font
    button.image = NSImage(systemSymbolName: "chevron.down",
                           accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 13, weight: .semibold))
    button.imagePosition = .imageTrailing
    button.contentTintColor = .labelColor
    button.lineBreakMode = .byTruncatingTail
    button.target = self
    button.action = #selector(openNavMenu)
    // Keyboard focus stays on the table — this is a pointer affordance, and
    // the same jumps are already on the menu bar. Matches the checkbox.
    button.refusesFirstResponder = true
    button.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    button.isHidden = true

    titleLabel.translatesAutoresizingMaskIntoConstraints = false
    titleLabel.font = Self.font
    titleLabel.textColor = .labelColor
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.maximumNumberOfLines = 1
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

    glyphButton.translatesAutoresizingMaskIntoConstraints = false
    glyphButton.isBordered = false
    glyphButton.bezelStyle = .inline
    glyphButton.title = ""
    glyphButton.target = self
    glyphButton.action = #selector(pickGlyph)
    glyphButton.refusesFirstResponder = true
    glyphButton.isHidden = true
    glyphButton.setAccessibilityLabel(RegistryActions.title(.areaChangeEmoji))

    moreButton.translatesAutoresizingMaskIntoConstraints = false
    moreButton.isBordered = false
    moreButton.bezelStyle = .inline
    moreButton.title = ""
    moreButton.image = NSImage(systemSymbolName: "ellipsis", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 15, weight: .medium))
    moreButton.imagePosition = .imageOnly
    moreButton.contentTintColor = SeptenaKitTheme.inkSecondary
    moreButton.target = self
    moreButton.action = #selector(openOverflowMenu)
    moreButton.refusesFirstResponder = true
    moreButton.isHidden = true
    moreButton.toolTip = RegistryActions.title(.sectionNew)
    moreButton.setAccessibilityLabel(RegistryActions.title(.sectionNew))

    avatarObserver = NotificationCenter.default.addObserver(
      forName: AvatarStore.memberPhotosChanged, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, let share = self.share else { return }
        self.membersButton.image = KitGlyph.members(share)
      }
    }

    membersButton.translatesAutoresizingMaskIntoConstraints = false
    membersButton.isBordered = false
    membersButton.title = ""
    membersButton.imagePosition = .imageOnly
    membersButton.target = self
    membersButton.action = #selector(openMembers)
    membersButton.refusesFirstResponder = true
    membersButton.isHidden = true
    membersButton.setContentHuggingPriority(.required, for: .horizontal)
    membersButton.setContentCompressionResistancePriority(.required, for: .horizontal)

    icon.kitA11yIgnore()
    emoji.kitA11yIgnore()

    addSubview(icon)
    addSubview(emoji)
    addSubview(button)
    addSubview(titleLabel)
    addSubview(glyphButton)
    addSubview(moreButton)
    addSubview(membersButton)
    leadingConstraint = icon.centerXAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptenaKitLayout.leadingGlyphCenterX)
    buttonLeadingConstraint = button.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptenaKitLayout.screenTitleLeading)
    moreTrailingConstraint = moreButton.trailingAnchor.constraint(
      equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    trailingConstraint = button.trailingAnchor.constraint(
      lessThanOrEqualTo: membersButton.leadingAnchor, constant: -6)
    labelTrailingConstraint = titleLabel.trailingAnchor.constraint(
      lessThanOrEqualTo: membersButton.leadingAnchor, constant: -6)
    NSLayoutConstraint.activate([
      leadingConstraint,
      buttonLeadingConstraint,
      icon.centerYAnchor.constraint(equalTo: button.centerYAnchor),
      icon.widthAnchor.constraint(equalToConstant: 18),
      emoji.centerXAnchor.constraint(equalTo: icon.centerXAnchor),
      emoji.centerYAnchor.constraint(equalTo: icon.centerYAnchor),
      glyphButton.centerXAnchor.constraint(equalTo: icon.centerXAnchor),
      glyphButton.centerYAnchor.constraint(equalTo: icon.centerYAnchor),
      glyphButton.widthAnchor.constraint(equalToConstant: 28),
      glyphButton.heightAnchor.constraint(equalToConstant: 28),
      moreTrailingConstraint,
      membersButton.trailingAnchor.constraint(equalTo: moreButton.leadingAnchor, constant: -4),
      membersButton.centerYAnchor.constraint(equalTo: button.centerYAnchor),
      moreButton.centerYAnchor.constraint(equalTo: button.centerYAnchor),
      moreButton.widthAnchor.constraint(equalToConstant: 28),
      moreButton.heightAnchor.constraint(equalToConstant: 28),
      button.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
      trailingConstraint,
      titleLabel.leadingAnchor.constraint(equalTo: button.leadingAnchor,
                                          constant: SeptenaKitLayout.screenTitleButtonInset),
      titleLabel.firstBaselineAnchor.constraint(equalTo: button.firstBaselineAnchor),
      labelTrailingConstraint,
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitScreenTitleCell is code-only") }

  deinit {
    if let avatarObserver { NotificationCenter.default.removeObserver(avatarObserver) }
  }

  @objc private func pickGlyph() {
    onPickGlyph?(glyphButton)
  }

  @objc private func openMembers() {
    onOpenMembers?()
  }

  @objc private func openOverflowMenu() {
    guard let menu = onOpenOverflowMenu?() else { return }
    menu.popUp(positioning: nil,
               at: NSPoint(x: 0, y: -4),
               in: moreButton)
  }

  /// Fired by the button's own target/action — no hand-tracked mouse handling.
  @objc private func openNavMenu() {
    guard showsNavMenu, let menu = onOpenNavMenu?() else { return }
    // Dropped from the button's own bottom-left, the standard pull-down
    // geometry. `popUp(positioning:at:in:)` takes the point in the anchor
    // view's coordinates; `NSButton` is unflipped, so its bottom edge is y=0.
    menu.popUp(positioning: nil,
               at: NSPoint(x: 0, y: -4),
               in: button)
  }

  /// The pointing-hand cursor is the platform's "this is a link/button"
  /// signal — matches `KitGroupHeaderCell`'s navigable headers. Scoped to the
  /// BUTTON's frame now, not the whole cell, and only active while the nav
  /// dropdown is enabled (sidebar collapsed).
  override func resetCursorRects() {
    if showsNavMenu {
      addCursorRect(button.frame, cursor: .pointingHand)
    }
    if !moreButton.isHidden {
      addCursorRect(moreButton.frame, cursor: .pointingHand)
    }
    if !membersButton.isHidden {
      addCursorRect(membersButton.frame, cursor: .pointingHand)
    }
  }

  /// Same width-dependent centered-column margin as every other row.
  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + SeptenaKitLayout.leadingGlyphCenterX
    buttonLeadingConstraint.constant = inset + SeptenaKitLayout.screenTitleLeading
    moreTrailingConstraint.constant = -(inset + 8)
    super.layout()
  }

  func setShowsNavMenu(_ shows: Bool) {
    guard showsNavMenu != shows else { return }
    showsNavMenu = shows
    button.isHidden = !shows
    titleLabel.isHidden = shows
    window?.invalidateCursorRects(for: self)
  }

  func configure(title titleText: String,
                 icon iconKind: SeptenaKitTaskListController.GroupIcon,
                 share: ProjectShare? = nil,
                 showsNavMenu: Bool) {
    membersButton.isHidden = share == nil
    self.share = share
    membersButton.image = share.map { KitGlyph.members($0) }
    membersButton.toolTip = share?.membersLabel
    membersButton.setAccessibilityLabel(share?.membersLabel ?? "")
    // `attributedTitle`, not `title`: a borderless NSButton otherwise paints
    // its label in the control's default color, which loses the page title's
    // full-strength ink. Populate both the button and the static label so
    // their baselines always match with zero shift when toggling the sidebar.
    let attributed = NSAttributedString(
      string: titleText,
      attributes: [.font: Self.font, .foregroundColor: NSColor.labelColor])
    button.attributedTitle = attributed
    titleLabel.attributedStringValue = attributed
    self.showsNavMenu = showsNavMenu
    button.isHidden = !showsNavMenu
    titleLabel.isHidden = showsNavMenu
    emoji.isHidden = true
    icon.isHidden = false
    let previousTitleSymbol = Self.lastTitleSymbol
    Self.lastTitleSymbol = nil
    switch iconKind {
    case .emoji(let glyph):
      emoji.isHidden = false
      emoji.stringValue = glyph
      icon.isHidden = true
    case .areaDot:
      icon.image = KitGlyph.areaDot()
    case .project(let glyph):
      icon.image = KitGlyph.project(glyph)
    case .symbol(let name):
      icon.image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: 14, weight: .medium))
      icon.contentTintColor = SeptenaKitTheme.inkSecondary
      // The Today sun draws itself in when the page opens (`motion.symbols`
      // `todayMark`). A reload of the same page does not replay it.
      if name != previousTitleSymbol, name == RegistryIcons.sfSymbol(for: "list.today") {
        icon.playSymbolMotion(.todayMark)
      }
      Self.lastTitleSymbol = name
    case .titleOnly:
      icon.image = nil
      icon.isHidden = true
    }
    // The visible control (`button` when the dropdown is active, `titleLabel`
    // otherwise) is the accessibility element directly.
    setAccessibilityElement(false)
    button.setAccessibilityLabel(TaskA11y.navigationTitle(titleText))
    // A reused cell carries a stale cursor rect otherwise — matches
    // `KitGroupHeaderCell.configure`'s identical call.
    window?.invalidateCursorRects(for: self)
  }
}

// MARK: - Sort indicator ("Sorted by When")

/// One quiet line under the page title while the list has a Sort By
/// (docs/LIST_SORT_SPEC.md §6), so the user knows why the rows do not follow
/// their drag order. The AppKit counterpart of SwiftUI's `ListSortIndicator`:
/// meta font, secondary ink, the sort glyph in the checkbox column. Inert:
/// the choice lives in View ▸ Sort By and the page's `…` menu.
@MainActor
final class KitSortIndicatorCell: NSTableCellView {
  static var height: CGFloat { SeptenaTypeScale.size(.footnote) + 14 }

  private let glyph = NSImageView()
  private let label = NSTextField(labelWithString: "")
  private var glyphConstraint: NSLayoutConstraint!
  private var labelConstraint: NSLayoutConstraint!

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier
    glyph.translatesAutoresizingMaskIntoConstraints = false
    glyph.image = NSImage(systemSymbolName: RegistrySurfaces.listSortSymbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 11, weight: .medium))
    glyph.contentTintColor = SeptenaKitTheme.inkSecondary
    glyph.kitA11yIgnore()
    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = SeptenaKitTheme.meta
    label.textColor = SeptenaKitTheme.inkSecondary
    label.lineBreakMode = .byTruncatingTail
    label.maximumNumberOfLines = 1
    addSubview(glyph)
    addSubview(label)
    textField = label
    glyphConstraint = glyph.centerXAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptenaKitLayout.leadingGlyphCenterX)
    labelConstraint = label.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptenaKitLayout.taskTitleLeading)
    NSLayoutConstraint.activate([
      glyphConstraint,
      labelConstraint,
      glyph.centerYAnchor.constraint(equalTo: label.centerYAnchor),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
      label.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor,
                                      constant: -(KitCardRowView.horizontalInset + 8)),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitSortIndicatorCell is code-only") }

  /// Same width-dependent centered-column margin as the page title.
  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    glyphConstraint.constant = inset + SeptenaKitLayout.leadingGlyphCenterX
    labelConstraint.constant = inset + SeptenaKitLayout.taskTitleLeading
    super.layout()
  }

  func configure(line: String) {
    label.stringValue = line
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
    setAccessibilityLabel(line)
  }
}

// MARK: - Logged footer ("Show N logged items")

/// Things-style footer on project/area pages — a quiet link that expands
/// completed tasks for that page. Matches `TaskListView.scopeLoggedToggleRow`
/// exactly: same copy, meta font, secondary ink, left-aligned on the content
/// column (not the wider page gutter).
@MainActor
final class KitLoggedFooterCell: NSTableCellView {
  /// Empty space above the footer text: one group-title row (the same
  /// `17 * factor + 26` a `.header` row is tall).
  static var topGap: CGFloat { 17 * FontScale.shared.factor + 26 }

  /// Keeps the overlay inside the content column — see `KitContentColumnPin`.
  private var hitPin: KitContentColumnPin!
  private let label = NSTextField(labelWithString: "")
  /// Review's Faded subtitle under the link (Faded has no header there).
  /// Hidden when nil; a hidden stack view leaves no gap.
  private let detailLabel = NSTextField(labelWithString: "")
  private let textStack = NSStackView()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  /// A real `NSButton`, not a `hitTest`/`mouseUp` override on the cell —
  /// `NSTableView` claims clicks on an `NSTextField` label, so none of those
  /// overrides ever ran and this footer was inert. Transparent full-bleed
  /// overlay, the `KitNewTaskCell` pattern.
  private let hit = NSButton()
  /// Pointer hover lifts the text-only link to primary ink (#851): the
  /// footer has no surface of its own to wash, the SwiftUI and web footers
  /// do the same.
  private var hover: KitHoverTracker!
  var onTap: (() -> Void)?

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    label.font = SeptenaKitTheme.meta
    label.textColor = SeptenaKitTheme.inkSecondary
    label.kitA11yIgnore()
    detailLabel.font = SeptenaKitTheme.meta
    detailLabel.textColor = SeptenaKitTheme.inkSecondary
    detailLabel.lineBreakMode = .byTruncatingTail
    detailLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    detailLabel.isHidden = true
    detailLabel.kitA11yIgnore()
    textStack.setViews([label, detailLabel], in: .top)
    textStack.orientation = .vertical
    textStack.alignment = .leading
    textStack.spacing = Self.detailGap
    textStack.translatesAutoresizingMaskIntoConstraints = false
    hover = KitHoverTracker(installedOn: hit) { [weak self] hovered in
      self?.label.textColor = hovered ? SeptenaKitTheme.inkPrimary : SeptenaKitTheme.inkSecondary
    }

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(fire)
    hit.kitA11yIgnore()

    addSubview(textStack)
    // Last, so it layers above the label and takes every click in the row.
    addSubview(hit)
    textField = label
    setAccessibilityElement(true)
    leadingConstraint = textStack.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + 6)
    trailingConstraint = textStack.trailingAnchor.constraint(
      lessThanOrEqualTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    hitPin = KitContentColumnPin(hit, in: self)
    NSLayoutConstraint.activate([
      leadingConstraint,
      // Centered in the band below the title-height gap.
      textStack.centerYAnchor.constraint(equalTo: centerYAnchor, constant: Self.topGap / 2),
      trailingConstraint,
      hit.topAnchor.constraint(equalTo: topAnchor, constant: Self.topGap),
      hit.bottomAnchor.constraint(equalTo: bottomAnchor),
    ] + hitPin.constraints + [
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitLoggedFooterCell is code-only") }

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + 6
    trailingConstraint.constant = -(inset + 8)
    hitPin.update(width: bounds.width)
    super.layout()
  }

  enum Kind { case logged, faded, tracked }

  private static let detailGap: CGFloat = 2

  /// The extra row height a subtitle adds under the link; 0 without one.
  static func detailHeight(_ detail: String?) -> CGFloat {
    guard let detail, !detail.isEmpty else { return 0 }
    let font = SeptenaKitTheme.meta
    return detailGap + ceil(font.ascender - font.descender + font.leading)
  }

  func configure(count: Int, expanded: Bool, kind: Kind = .logged, detail: String? = nil) {
    let text: String
    switch kind {
    case .logged:
      text = expanded
        ? String(localized: "Hide \(count) logged items",
                 comment: "Project/area footer — collapse completed tasks (plural)")
        : String(localized: "Show \(count) logged items",
                 comment: "Project/area footer — expand completed tasks (plural)")
    case .faded:
      if expanded {
        text = count == 1
          ? String(localized: "Hide 1 faded item",
                   comment: "Project/area footer — collapse faded tasks (singular)")
          : String(localized: "Hide \(count) faded items",
                   comment: "Project/area footer — collapse faded tasks (plural)")
      } else {
        text = count == 1
          ? String(localized: "Show 1 faded item",
                   comment: "Project/area footer — expand faded tasks (singular)")
          : String(localized: "Show \(count) faded items",
                   comment: "Project/area footer — expand faded tasks (plural)")
      }
    case .tracked:
      if expanded {
        text = count == 1
          ? String(localized: "Hide 1 tracked item",
                   comment: "Review footer — collapse tracked tasks (singular)")
          : String(localized: "Hide \(count) tracked items",
                   comment: "Review footer — collapse tracked tasks (plural)")
      } else {
        text = count == 1
          ? String(localized: "Show 1 tracked item",
                   comment: "Review footer — expand tracked tasks (singular)")
          : String(localized: "Show \(count) tracked items",
                   comment: "Review footer — expand tracked tasks (plural)")
      }
    }
    label.stringValue = text
    let hasDetail = !(detail ?? "").isEmpty
    detailLabel.stringValue = detail ?? ""
    detailLabel.isHidden = !hasDetail
    kitA11yButton(label: hasDetail ? "\(text). \(detail ?? "")" : text)
  }

  @objc private func fire() { onTap?() }

  override func accessibilityPerformPress() -> Bool {
    onTap?()
    return true
  }

  override func resetCursorRects() {
    // Scoped to the button, never the whole cell: a cursor rect does NOT go
    // through hit-testing, so a whole-cell rect happily advertises the page
    // padding as clickable when it is not. That false signal is what cost
    // three rounds of debugging in the 2026-08-09 pass.
    addCursorRect(hit.frame, cursor: .pointingHand)
  }
}

// MARK: - New task cell

/// A clickable add-row line: the area page's "New Project" line (`.project`).
/// `.task` is the older "New task" look and no row uses it now.
///
/// Geometry is `SeptenaKitTaskCell`'s, not an approximation of it — the real
/// `KitCheckboxView` at `tapSize`, pinned `inset + 6` from the leading edge,
/// with the title `7` after the box at `SeptenaKitTheme.taskTitle`. The row
/// has to line up glyph-for-glyph with the task rows it sits under.
///
/// Clicks go to a transparent full-bleed `NSButton` layered over that content
/// rather than to a `hitTest`/`mouseUp` override on the cell. A bare
/// `NSTextField` under the pointer is claimed by the table and no override on
/// the surrounding cell runs, while `resetCursorRects` still paints the
/// pointing hand — so a dead target looks alive. Only a real `NSControl`
/// reliably receives the click.
@MainActor
final class KitNewTaskCell: NSTableCellView {
  /// What the line adds. `.project` is the area page's "New Project" line
  /// (#706): a plus glyph in the checkbox column instead of the empty box.
  enum Kind { case task, project }

  /// Keeps the overlay inside the content column — see `KitContentColumnPin`.
  private var hitPin: KitContentColumnPin!
  private let checkbox = KitCheckboxView()
  private let plus = NSImageView()
  private let label = NSTextField(labelWithString: "")
  private let hit = NSButton()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  var onTap: (() -> Void)?

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    let title = String(localized: "New task",
                       comment: "Quick-add line at the foot of Today's Inbox")

    checkbox.translatesAutoresizingMaskIntoConstraints = false
    // Same empty-box language as SwiftUI's trigger row: never done, never
    // Today, dashed under the v2 row language.
    checkbox.isDone = false
    checkbox.isToday = false
    checkbox.isDashed = TaskRowFlags.languageV2
    // Decorative here — the whole row is the button, so the box must not be
    // separately clickable or focusable.
    checkbox.isEnabled = false
    checkbox.kitA11yIgnore()

    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = SeptenaKitTheme.taskTitle
    label.textColor = SeptenaKitTheme.inkSecondary
    label.stringValue = title
    label.kitA11yIgnore()

    plus.translatesAutoresizingMaskIntoConstraints = false
    plus.image = NSImage(systemSymbolName: "plus", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
    plus.contentTintColor = SeptenaKitTheme.inkSecondary
    plus.isHidden = true
    plus.kitA11yIgnore()

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(fire)

    addSubview(checkbox)
    addSubview(plus)
    addSubview(label)
    // Last, so it layers above the content and takes every click in the row.
    addSubview(hit)
    textField = label
    kitA11yButton(label: title)

    leadingConstraint = checkbox.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + 6)
    trailingConstraint = label.trailingAnchor.constraint(
      lessThanOrEqualTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    hitPin = KitContentColumnPin(hit, in: self)
    NSLayoutConstraint.activate([
      leadingConstraint,
      checkbox.centerYAnchor.constraint(equalTo: centerYAnchor),
      checkbox.widthAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      checkbox.heightAnchor.constraint(equalToConstant: KitCheckboxView.tapSize),
      plus.centerXAnchor.constraint(equalTo: checkbox.centerXAnchor),
      plus.centerYAnchor.constraint(equalTo: checkbox.centerYAnchor),
      label.leadingAnchor.constraint(equalTo: checkbox.trailingAnchor, constant: 7),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
      trailingConstraint,
      hit.topAnchor.constraint(equalTo: topAnchor),
      hit.bottomAnchor.constraint(equalTo: bottomAnchor),
    ] + hitPin.constraints + [
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitNewTaskCell is code-only") }

  func configure(kind: Kind) {
    let title: String
    switch kind {
    case .task:
      title = String(localized: "New task",
                     comment: "Quick-add line at the foot of Today's Inbox")
    case .project:
      title = RegistryActions.title(.areaNewProject)
    }
    checkbox.isHidden = kind == .project
    plus.isHidden = kind != .project
    label.stringValue = title
    kitA11yButton(label: title)
  }

  /// Same centered-column inset the task rows and the card background use.
  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + 6
    trailingConstraint.constant = -(inset + 8)
    hitPin.update(width: bounds.width)
    super.layout()
  }

  override func accessibilityPerformPress() -> Bool {
    onTap?()
    return true
  }

  override func resetCursorRects() {
    // Scoped to the button, never the whole cell: a cursor rect does NOT go
    // through hit-testing, so a whole-cell rect happily advertises the page
    // padding as clickable when it is not. That false signal is what cost
    // three rounds of debugging in the 2026-08-09 pass.
    addCursorRect(hit.frame, cursor: .pointingHand)
  }

  @objc private func fire() { onTap?() }
}

// MARK: - Content-column click targets

/// Constraints pinning a full-bleed click target to the CONTENT COLUMN — the
/// same band the card occupies (`KitCardRowView` insets its card by
/// `SeptenaKitLayout.inset(for:)` on each side).
///
/// A click target that spans the whole row width reaches into the page's side
/// padding, so clicking the empty gutter beside a row would fire that row's
/// button. The padding is page, not row. Owners call `update(width:)` from
/// their own `layout()`, alongside the inset they already apply to content.
@MainActor
struct KitContentColumnPin {
  let leading: NSLayoutConstraint
  let trailing: NSLayoutConstraint

  init(_ target: NSView, in container: NSView) {
    leading = target.leadingAnchor.constraint(equalTo: container.leadingAnchor)
    trailing = target.trailingAnchor.constraint(equalTo: container.trailingAnchor)
  }

  var constraints: [NSLayoutConstraint] { [leading, trailing] }

  func update(width: CGFloat) {
    let inset = SeptenaKitLayout.inset(for: width)
    leading.constant = inset
    trailing.constant = -inset
  }
}

// MARK: - Reminders inbox cells

/// "Import all N from Reminders" — a quiet action line at the foot of the
/// reminder run inside the Inbox, shown only when more than one is waiting.
///
/// A LINE, not a header button: the Inbox header's trailing slot belongs to
/// the `+`, and this action is consequential enough to want a full row and a
/// sentence rather than a glyph.
///
/// When "Remove from Reminders after import" is on, the line says what it
/// costs: importing then DELETES the originals from Apple Reminders and undo
/// cannot reach them. That is the only place in the app where one click
/// removes another app's data, so it says so up front rather than
/// confirming after the fact.
@MainActor
final class KitImportAllRemindersCell: NSTableCellView {
  /// Keeps the overlay inside the content column — see `KitContentColumnPin`.
  private var hitPin: KitContentColumnPin!
  private let glyph = NSImageView()
  private let label = NSTextField(labelWithString: "")
  private let spinner = NSProgressIndicator()
  private let hit = NSButton()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  var onTap: (() -> Void)?

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    glyph.translatesAutoresizingMaskIntoConstraints = false
    glyph.image = NSImage(systemSymbolName: "arrow.down.circle",
                          accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: SeptenaTypeScale.size(.footnote),
                                     weight: .semibold))
    glyph.contentTintColor = SeptenaKitTheme.inkSecondary
    glyph.setContentHuggingPriority(.required, for: .horizontal)
    glyph.kitA11yIgnore()

    label.translatesAutoresizingMaskIntoConstraints = false
    label.font = SeptenaKitTheme.meta
    label.textColor = SeptenaKitTheme.inkSecondary
    label.lineBreakMode = .byTruncatingTail
    label.kitA11yIgnore()

    spinner.translatesAutoresizingMaskIntoConstraints = false
    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.isDisplayedWhenStopped = false

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(fire)
    hit.kitA11yIgnore()

    addSubview(glyph)
    addSubview(label)
    addSubview(spinner)
    // Last, so it layers above the content and takes every click in the row.
    addSubview(hit)
    textField = label

    leadingConstraint = glyph.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + 6)
    trailingConstraint = spinner.trailingAnchor.constraint(
      equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    hitPin = KitContentColumnPin(hit, in: self)
    NSLayoutConstraint.activate([
      leadingConstraint,
      glyph.centerYAnchor.constraint(equalTo: centerYAnchor),
      glyph.widthAnchor.constraint(equalToConstant: 20),
      label.leadingAnchor.constraint(equalTo: glyph.trailingAnchor, constant: 7),
      label.centerYAnchor.constraint(equalTo: centerYAnchor),
      spinner.leadingAnchor.constraint(greaterThanOrEqualTo: label.trailingAnchor,
                                       constant: 8),
      trailingConstraint,
      spinner.centerYAnchor.constraint(equalTo: centerYAnchor),
      hit.topAnchor.constraint(equalTo: topAnchor),
      hit.bottomAnchor.constraint(equalTo: bottomAnchor),
    ] + hitPin.constraints + [
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitImportAllRemindersCell is code-only") }

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + 6
    trailingConstraint.constant = -(inset + 8)
    hitPin.update(width: bounds.width)
    super.layout()
  }

  func configure(count: Int, importing: Bool) {
    let title = importing
      ? String(localized: "Importing…", comment: "SeptenaKit: reminders import in flight")
      : RegistrySettings.copy("reminders_inbox",
                              RemindersBridge.shared.removeAfterImport ? "importAllRemoving" : "importAll")
          .replacingOccurrences(of: "{count}", with: "\(count)")
    label.stringValue = title
    hit.isEnabled = !importing
    alphaValue = importing ? 0.6 : 1
    if importing { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    kitA11yButton(label: title)
    window?.invalidateCursorRects(for: self)
  }

  override func accessibilityPerformPress() -> Bool {
    onTap?()
    return true
  }

  override func resetCursorRects() {
    guard hit.isEnabled else { return }
    addCursorRect(hit.frame, cursor: .pointingHand)
  }

  @objc private func fire() { onTap?() }
}

/// A button that leaves Control-click to the row menu instead of firing.
private final class KitReminderHitButton: NSButton {
  override func mouseDown(with event: NSEvent) {
    if event.modifierFlags.contains(.control) {
      rightMouseDown(with: event)
    } else {
      super.mouseDown(with: event)
    }
  }
}

/// One pending Apple Reminder. A click on the row imports it, as in SwiftUI;
/// the row menu holds the other actions.
@MainActor
final class KitReminderCell: NSTableCellView {
  /// Keeps the overlay inside the content column — see `KitContentColumnPin`.
  private var hitPin: KitContentColumnPin!
  private let arrow = NSImageView()
  private let title = NSTextField(labelWithString: "")
  private let due = NSTextField(labelWithString: "")
  private let hit = KitReminderHitButton()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  var onTap: (() -> Void)?

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    arrow.translatesAutoresizingMaskIntoConstraints = false
    arrow.image = NSImage(systemSymbolName: "arrow.down", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: SeptenaTypeScale.size(.footnote),
                                     weight: .semibold))
    arrow.contentTintColor = SeptenaKitTheme.iconMuted
    arrow.kitA11yIgnore()

    title.translatesAutoresizingMaskIntoConstraints = false
    title.font = SeptenaKitTheme.taskTitle
    title.textColor = SeptenaKitTheme.inkPrimary
    title.lineBreakMode = .byTruncatingTail
    title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    title.kitA11yIgnore()

    due.translatesAutoresizingMaskIntoConstraints = false
    due.font = SeptenaKitTheme.meta
    due.setContentHuggingPriority(.required, for: .horizontal)
    due.setContentCompressionResistancePriority(.required, for: .horizontal)
    due.kitA11yIgnore()

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.target = self
    hit.action = #selector(fire)
    hit.kitA11yIgnore()

    addSubview(arrow)
    addSubview(title)
    addSubview(due)
    // Last, so it layers above the content and takes every click in the row.
    addSubview(hit)
    textField = title

    leadingConstraint = arrow.leadingAnchor.constraint(
      equalTo: leadingAnchor, constant: KitCardRowView.horizontalInset + 6)
    trailingConstraint = due.trailingAnchor.constraint(
      equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    hitPin = KitContentColumnPin(hit, in: self)
    NSLayoutConstraint.activate([
      leadingConstraint,
      arrow.centerYAnchor.constraint(equalTo: centerYAnchor),
      arrow.widthAnchor.constraint(equalToConstant: 20),
      title.leadingAnchor.constraint(equalTo: arrow.trailingAnchor, constant: 7),
      title.centerYAnchor.constraint(equalTo: centerYAnchor),
      due.leadingAnchor.constraint(greaterThanOrEqualTo: title.trailingAnchor, constant: 8),
      trailingConstraint,
      due.centerYAnchor.constraint(equalTo: centerYAnchor),
      hit.topAnchor.constraint(equalTo: topAnchor),
      hit.bottomAnchor.constraint(equalTo: bottomAnchor),
    ] + hitPin.constraints + [
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitReminderCell is code-only") }

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + 6
    trailingConstraint.constant = -(inset + 8)
    hitPin.update(width: bounds.width)
    super.layout()
  }

  func configure(with item: ImportedReminder, importing: Bool) {
    title.stringValue = item.title
    title.toolTip = item.title
    if let date = item.dueDate {
      due.stringValue = Self.shortDate(date)
      due.textColor = Self.isOverdue(date)
        ? SeptenaKitTheme.overdueRed
        : SeptenaKitTheme.inkSecondary
    } else {
      due.stringValue = ""
    }
    hit.isEnabled = !importing
    alphaValue = importing ? 0.5 : 1
    kitA11yButton(label: String(localized: "Import “\(item.title)” from Reminders",
                                comment: "SeptenaKit: reminder row accessibility label"))
    window?.invalidateCursorRects(for: self)
  }

  /// Same wording as `RemindersInboxSection.shortDate`.
  private static func shortDate(_ date: Date) -> String {
    let cal = Calendar.current
    if cal.isDateInToday(date) {
      return TaskFilter.today.title
    }
    if cal.isDateInTomorrow(date) {
      return RegistrySurfaces.tomorrowLabel
    }
    return SeptenaDate.monthDay(date)
  }

  /// Reads `SeptenaDate.today` rather than `Date()`, so time travel moves this
  /// cue with everything else.
  private static func isOverdue(_ date: Date) -> Bool {
    let today = SeptenaDate.startOfDay(for: SeptenaDate.today)
      ?? Calendar.current.startOfDay(for: Date())
    return Calendar.current.startOfDay(for: date) <= today
  }

  override func accessibilityPerformPress() -> Bool {
    onTap?()
    return true
  }

  override func resetCursorRects() {
    guard hit.isEnabled else { return }
    addCursorRect(hit.frame, cursor: .pointingHand)
  }

  @objc private func fire() { onTap?() }
}

// MARK: - Group header cell

/// The header above a run of rows: the group's glyph, its name, and its count
/// — the same trio the sidebar row shows, so a group reads as the sidebar
/// entry it came from.
@MainActor
final class KitGroupHeaderCell: NSTableCellView {
  private let icon = NSImageView()
  private let emoji = NSTextField(labelWithString: "")
  private let title = NSTextField(labelWithString: "")
  private let count = NSTextField(labelWithString: "")
  /// The subtitle under the title (Review's group subtitles). Hidden when nil.
  private let detail = NSTextField(labelWithString: "")
  /// Title bottom on the cell bottom (no subtitle) or on the subtitle's top.
  private var titleBottomConstraint: NSLayoutConstraint!
  private var titleOverDetailConstraint: NSLayoutConstraint!
  /// True for a `.titleOnly` header: the title moves onto the checkbox
  /// column, where the glyph would sit.
  private var titleOnly = false
  /// Glyph CENTER on the checkbox axis (`SeptenaKitLayout.leadingGlyphCenterX`).
  private var leadingConstraint: NSLayoutConstraint!
  /// Title leading, pinned to the content inset — independent of the glyph.
  private var titleLeadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!
  private lazy var chevronTrailingConstraint = chevron.trailingAnchor.constraint(
    equalTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
  /// Set only for area/project headers (see `configure`) — clicking drills
  /// into that list, the same destination its sidebar row goes to. Whether a
  /// header is clickable is entirely a matter of this being non-nil
  /// (`resetCursorRects` below) — NOT a font distinction; every header in
  /// the list reads at ONE size, "Inbox" and "Agenda" included, so a glance
  /// down the list shows one consistent rung of section title.
  var onTap: (() -> Void)?

  /// The click target for a navigable header. It has to be a real `NSButton`
  /// — `NSTableView` claims clicks on the `NSTextField` title and the
  /// `NSImageView` glyph, so the `hitTest`/`mouseDown`/`mouseUp` overrides
  /// this cell used to carry never ran.
  ///
  /// Scoped to the TITLE's own frame — not the row, and not the content
  /// column. The row is mostly empty space, and the header's whole reason for
  /// being tall is the air ABOVE it that separates one card from the next;
  /// neither should navigate. `TaskListView.groupHeaderBody` says the same
  /// outright: "Tappable target is JUST the title (+ chevron) — not the whole
  /// row… so clicks in empty horizontal space don't navigate."
  /// Hidden for a non-navigable header so its clicks reach the table.
  private let hit = NSButton()
  /// A foldable header's chevron (`collapsed` non-nil in `configure`): down
  /// while open, right while folded, as SwiftUI's `foldableSectionHeader`.
  /// A click on it, or on the title, folds the group.
  private let chevron = NSButton()

  /// Matches SwiftUI's ACTUAL group header exactly —
  /// `sectionGroupHeaderTitleStyle()` (`Theme.groupHeaderFontSize` = 15 on
  /// macOS, `.semibold`) — rather than another guessed offset off
  /// `.headline`. Every earlier pass here (`+9`, `+14`, `+10`, `.bold`) was
  /// tuning a number disconnected from the real target, which is why each
  /// round kept reading "wrong" no matter which way it was nudged. A `var`,
  /// not `let`: `FontScale.shared.factor` can change at runtime (Settings ▸
  /// Text Size), and SwiftUI's `scaledFont` reacts live — this should too.
  /// READ THE TOKEN — this had drifted back to a hardcoded `17` while saying
  /// it was 15, so an area/project header link outsized its own rows.
  private static var font: NSFont {
    .systemFont(ofSize: Theme.groupHeaderFontSize * FontScale.shared.factor,
                weight: .semibold)
  }
  /// The icon COLUMN width — same as a task row's checkbox column
  /// (`Theme.checkboxTap` = 22 on macOS). Its CENTER is pinned to the
  /// checkbox axis (`SeptenaKitLayout.leadingGlyphCenterX`), so header glyphs
  /// and row checkboxes share one center X; a wider glyph grows equally both
  /// ways, i.e. left of the text column. NOT the glyph's own size: SwiftUI sizes each
  /// icon KIND differently within this column (`TaskListView.groupHeaderBody`
  /// — `AreaIcon(diameter: 21)`, `ProjectProgressIcon(diameter: 14)`, a
  /// system symbol at `.scaledFont(size: 16)`), so `configure` matches those
  /// per case rather than forcing one shared diameter.
  private static let iconColumnWidth: CGFloat = KitCheckboxView.tapSize

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    for field in [emoji, title, count, detail] {
      field.translatesAutoresizingMaskIntoConstraints = false
    }
    detail.font = SeptenaKitTheme.meta
    detail.textColor = SeptenaKitTheme.inkSecondary
    detail.lineBreakMode = .byTruncatingTail
    detail.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    detail.isHidden = true
    icon.translatesAutoresizingMaskIntoConstraints = false
    title.font = SeptenaKitTheme.groupTitle
    title.textColor = .labelColor
    title.lineBreakMode = .byTruncatingTail
    // Sized to roughly fill the 21pt area-icon slot (matches `AreaIcon`'s
    // emoji sizing), not the title's own font. Dialed down 2pt after visual
    // review — 16 read a touch heavy next to the 17pt title.
    emoji.font = .systemFont(ofSize: 14 * FontScale.shared.factor)
    count.font = SeptenaKitTheme.meta

    count.textColor = SeptenaKitTheme.iconMuted

    hit.translatesAutoresizingMaskIntoConstraints = false
    hit.isBordered = false
    hit.isTransparent = true
    hit.title = ""
    hit.setButtonType(.momentaryChange)
    hit.refusesFirstResponder = true
    hit.isHidden = true
    hit.target = self
    hit.action = #selector(fire)
    hit.kitA11yIgnore()

    chevron.translatesAutoresizingMaskIntoConstraints = false
    chevron.isBordered = false
    chevron.title = ""
    chevron.imagePosition = .imageOnly
    chevron.setButtonType(.momentaryChange)
    chevron.refusesFirstResponder = true
    chevron.contentTintColor = SeptenaKitTheme.iconMuted
    chevron.isHidden = true
    chevron.target = self
    chevron.action = #selector(fire)
    chevron.kitA11yIgnore()

    addSubview(icon)
    addSubview(emoji)
    addSubview(title)
    addSubview(count)
    addSubview(detail)
    addSubview(chevron)
    // Last, so it layers above the title it covers.
    addSubview(hit)
    textField = title
    icon.kitA11yIgnore()
    emoji.kitA11yIgnore()
    title.kitA11yIgnore()
    count.kitA11yIgnore()
    detail.kitA11yIgnore()
    setAccessibilityElement(true)
    leadingConstraint = icon.centerXAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptenaKitLayout.leadingGlyphCenterX)
    titleLeadingConstraint = title.leadingAnchor.constraint(
      equalTo: leadingAnchor,
      constant: KitCardRowView.horizontalInset + SeptenaKitLayout.headerTitleLeading)
    trailingConstraint = count.trailingAnchor.constraint(
      lessThanOrEqualTo: trailingAnchor, constant: -(KitCardRowView.horizontalInset + 8))
    // Bottom-aligned: the header's air belongs above it, separating cards.
    // -5 (was -4) — 1pt more breathing room below the title before the
    // list underneath starts. With a subtitle, the subtitle takes that spot.
    titleBottomConstraint = title.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -5)
    titleOverDetailConstraint = title.bottomAnchor.constraint(equalTo: detail.topAnchor,
                                                               constant: -Self.detailGap)
    NSLayoutConstraint.activate([
      leadingConstraint,
      icon.centerYAnchor.constraint(equalTo: title.centerYAnchor),
      icon.widthAnchor.constraint(equalToConstant: Self.iconColumnWidth),
      emoji.centerXAnchor.constraint(equalTo: icon.centerXAnchor),
      emoji.centerYAnchor.constraint(equalTo: icon.centerYAnchor),
      titleLeadingConstraint,
      titleBottomConstraint,
      detail.leadingAnchor.constraint(equalTo: title.leadingAnchor),
      detail.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor,
                                       constant: -(KitCardRowView.horizontalInset + 8)),
      detail.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -5),
      count.leadingAnchor.constraint(equalTo: title.trailingAnchor, constant: 8),
      count.firstBaselineAnchor.constraint(equalTo: title.firstBaselineAnchor),
      trailingConstraint,
      // The target IS the title: the same box, plus a little vertical slack so
      // a click just off the glyphs still lands.
      hit.leadingAnchor.constraint(equalTo: title.leadingAnchor),
      hit.trailingAnchor.constraint(equalTo: title.trailingAnchor),
      hit.topAnchor.constraint(equalTo: title.topAnchor, constant: -2),
      hit.bottomAnchor.constraint(equalTo: title.bottomAnchor, constant: 2),
      chevron.centerYAnchor.constraint(equalTo: title.centerYAnchor),
      chevron.leadingAnchor.constraint(greaterThanOrEqualTo: title.trailingAnchor, constant: 8),
      chevronTrailingConstraint,
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitGroupHeaderCell is code-only") }

  /// Same centered-column margin as the row cells, so the header's left/right
  /// edges line up with the cards below it.
  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + SeptenaKitLayout.leadingGlyphCenterX
    titleLeadingConstraint.constant = inset
      + (titleOnly ? SeptenaKitLayout.rowLeadingPad : SeptenaKitLayout.headerTitleLeading)
    trailingConstraint.constant = -(inset + 8)
    chevronTrailingConstraint.constant = -(inset + 8)
    super.layout()
  }

  private static let detailGap: CGFloat = 2

  /// The extra row height a subtitle adds under the title; 0 without one.
  /// `heightOfRow` adds it to the header's base height.
  static func detailHeight(_ detail: String?) -> CGFloat {
    guard let detail, !detail.isEmpty else { return 0 }
    let font = SeptenaKitTheme.meta
    return detailGap + ceil(font.ascender - font.descender + font.leading)
  }

  private static func symbolImage(named name: String) -> NSImage? {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 16, weight: .medium))
  }

  /// Spec §3: filled tray → check mark (SF Symbols replace + draw-on effect).
  func playInboxZeroCheckmark() {
    emoji.isHidden = true
    icon.isHidden = false
    icon.contentTintColor = SeptenaKitTheme.inkSecondary
    icon.removeAllSymbolEffects(animated: false)
    if icon.image == nil {
      icon.image = Self.symbolImage(named: InboxZeroMotion.filledTraySymbol)
    }
    if let check = Self.symbolImage(named: InboxZeroMotion.checkmarkSymbol) {
      icon.setSymbolImage(check, contentTransition: .replace)
      icon.addSymbolEffect(.drawOn)
    }
  }

  /// Spec §3 (+0.9 s): check mark → empty tray (`tray`) with replace transition.
  func finishInboxZeroToEmptyTray() {
    emoji.isHidden = true
    icon.isHidden = false
    icon.contentTintColor = SeptenaKitTheme.inkSecondary
    icon.removeAllSymbolEffects(animated: false)
    if let emptyTray = Self.symbolImage(named: InboxZeroMotion.emptyTraySymbol) {
      icon.setSymbolImage(emptyTray, contentTransition: .replace)
    }
  }

  /// Spec §5: cancel any in-flight motion straight to the resting symbol with
  /// no reverse animation.
  func cancelInboxZeroMotion(symbolName: String) {
    emoji.isHidden = true
    icon.isHidden = false
    icon.contentTintColor = SeptenaKitTheme.inkSecondary
    icon.removeAllSymbolEffects(animated: false)
    icon.image = Self.symbolImage(named: symbolName)
  }

  func configure(title titleText: String,
                 icon iconKind: SeptenaKitTaskListController.GroupIcon,
                 count countValue: Int,
                 detail detailText: String? = nil,
                 isNavigable: Bool,
                 collapsed: Bool? = nil,
                 keepAnimatedCheckmark: Bool = false) {
    // Attributed, not `stringValue` + `.font`: a bare font assignment on an
    // NSTableCellView's textField is what AppKit overrides for any
    // `rowSizeStyle` other than `.custom` — belt and braces alongside setting
    // that, since this font carrying is the whole point of the row.
    title.attributedStringValue = NSAttributedString(
      string: titleText,
      attributes: [.font: Self.font, .foregroundColor: NSColor.labelColor])
    // No trailing count on any header, by request — the field stays in the
    // view for layout stability but is never populated.
    count.stringValue = ""
    _ = countValue

    let hasDetail = !(detailText ?? "").isEmpty
    detail.stringValue = detailText ?? ""
    detail.isHidden = !hasDetail
    // Deactivate first, so the two title-bottom rules are never on together.
    if hasDetail {
      titleBottomConstraint.isActive = false
      titleOverDetailConstraint.isActive = true
    } else {
      titleOverDetailConstraint.isActive = false
      titleBottomConstraint.isActive = true
    }
    let isTitleOnly = iconKind == .titleOnly
    if titleOnly != isTitleOnly {
      titleOnly = isTitleOnly
      needsLayout = true
    }

    emoji.isHidden = true
    icon.isHidden = false
    if keepAnimatedCheckmark {
      icon.contentTintColor = SeptenaKitTheme.inkSecondary
      if icon.image == nil {
        icon.image = Self.symbolImage(named: InboxZeroMotion.checkmarkSymbol)
      }
    } else {
      icon.removeAllSymbolEffects(animated: false)
      switch iconKind {
      case .emoji(let glyph):
        emoji.isHidden = false
        emoji.stringValue = glyph
        icon.isHidden = true
      case .areaDot:
        // 21 — matches `AreaIcon(diameter: 21)` in `TaskListView.groupHeaderBody`.
        icon.image = KitGlyph.areaDot(diameter: 21)
      case .project(let glyph):
        // 13 — SwiftUI's own `ProjectProgressIcon(diameter: 14)`, dialed down
        // 1pt after visual review to sit better against the 17pt title.
        icon.image = KitGlyph.project(glyph, diameter: 13)
      case .symbol(let name):
        icon.image = Self.symbolImage(named: name)
        icon.contentTintColor = SeptenaKitTheme.inkSecondary
      case .titleOnly:
        icon.image = nil
        icon.isHidden = true
      }
    }
    let a11yLabel = hasDetail ? "\(titleText). \(detailText ?? "")" : titleText
    let isFoldable = collapsed != nil
    if isNavigable || isFoldable {
      kitA11yButton(label: a11yLabel)
    } else {
      kitA11yHeader(label: a11yLabel)
    }
    chevron.isHidden = !isFoldable
    if let collapsed {
      chevron.image = NSImage(systemSymbolName: collapsed ? "chevron.right" : "chevron.down",
                              accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: 11, weight: .semibold))
    }
    // A recycled cell keeps the previous row's overlay state otherwise, which
    // would make a plain "Inbox" header swallow clicks the table should get.
    hit.isHidden = !(isNavigable || isFoldable)
    // Reused cells carry a stale cursor rect otherwise — a scrolled-in
    // non-navigable header could keep the pointing-hand from whatever row
    // used to occupy this recycled view.
    window?.invalidateCursorRects(for: self)
  }

  @objc private func fire() { onTap?() }

  override func accessibilityPerformPress() -> Bool {
    guard onTap != nil else { return false }
    onTap?()
    return true
  }

  /// The pointing-hand cursor is the platform's "this text is a link/button"
  /// signal — it's what makes "clickable" discoverable without a hover state
  /// to lean on in an `NSTableCellView`.
  override func resetCursorRects() {
    // The title text, and only it. A cursor rect does NOT go through
    // hit-testing, so anything wider would advertise dead space as clickable;
    // that false signal is what cost three rounds of debugging in the
    // 2026-08-09 pass. `isHidden` stands in for "is this header navigable".
    if !hit.isHidden { addCursorRect(hit.frame, cursor: .pointingHand) }
  }
}

/// "YYYY-MM-DD" wire dates → short localized display ("Jun 12").
@MainActor
enum KitDayFormat {
  private static let parse: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyy-MM-dd"
    formatter.locale = Locale(identifier: "en_US_POSIX")
    return formatter
  }()

  private static let render: DateFormatter = {
    let formatter = DateFormatter()
    formatter.setLocalizedDateFormatFromTemplate("MMMd")
    return formatter
  }()

  static func display(_ isoDay: String) -> String {
    guard let date = parse.date(from: isoDay) else { return isoDay }
    return render.string(from: date)
  }

  /// Short task-row date treatment, matching SwiftUI's Today/Tomorrow labels
  /// before falling back to the localized month/day form.
  static func taskDate(_ isoDay: String) -> String {
    guard let date = parse.date(from: isoDay), let today = todayDate() else {
      return display(isoDay)
    }
    let calendar = Calendar.current
    if calendar.isDate(date, inSameDayAs: today) { return "Today" }
    if let tomorrow = calendar.date(byAdding: .day, value: 1, to: today),
       calendar.isDate(date, inSameDayAs: tomorrow) { return RegistrySurfaces.tomorrowLabel }
    return render.string(from: date)
  }

  /// The app's today (SeptenaDate.today, honoring time-travel), not the wall
  /// clock — per the DayClock invariant.
  static func todayDate() -> Date? {
    parse.date(from: SeptenaDate.today)
  }

  /// `offset` days from the app's today.
  static func day(offset: Int) -> Date? {
    guard let today = todayDate() else { return nil }
    return Calendar.current.date(byAdding: .day, value: offset, to: today)
  }

  static func tomorrow() -> Date? { day(offset: 1) }

  private static let clock: DateFormatter = {
    let formatter = DateFormatter()
    formatter.timeStyle = .short
    formatter.dateStyle = .none
    return formatter
  }()

  private static let dayAndClock: DateFormatter = {
    let formatter = DateFormatter()
    formatter.setLocalizedDateFormatFromTemplate("MMMd jm")
    return formatter
  }()

  /// An event's time as the row shows it: the clock alone on Today (the day
  /// is implied), day + time on Upcoming.
  static func eventTime(_ event: EKEvent, on filter: TaskFilter) -> String {
    guard let start = event.startDate else { return "" }
    if event.isAllDay {
      return filter == .today
        ? String(localized: "All day", comment: "SeptenaKit: calendar event time")
        : dayOnly.string(from: start)
    }
    return filter == .today ? clock.string(from: start) : dayAndClock.string(from: start)
  }

  private static let dayOnly: DateFormatter = {
    let formatter = DateFormatter()
    formatter.setLocalizedDateFormatFromTemplate("MMMd")
    return formatter
  }()

  /// Wire form ("YYYY-MM-DD") of a picked date, for reading a task's current
  /// value back into a picker.
  static func date(fromWire wire: String?) -> Date? {
    guard let wire else { return nil }
    return parse.date(from: wire)
  }
}

// MARK: - Table subclass (keyboard)

/// Keyboard seam: the registry shortcut equivalents intercept on the
/// responder chain ahead of the menu bar (whose SwiftUI items are disabled in
/// this window anyway — no focused task-list publisher), Return opens the
/// rename field editor. Everything else — arrows, type-select, ⇧-extension —
/// is stock NSTableView.
@MainActor
final class SeptenaKitTableView: NSTableView {

  /// Selection emphasis is computed per draw (`septenaSelectionIsActive`), so
  /// the rows must repaint when focus enters or leaves this table. AppKit
  /// posts no notification for a first-responder change — these two overrides
  /// are the hook.
  override func becomeFirstResponder() -> Bool {
    let accepted = super.becomeFirstResponder()
    if accepted { septenaRefreshSelectionEmphasis() }
    return accepted
  }

  override func resignFirstResponder() -> Bool {
    let resigned = super.resignFirstResponder()
    if resigned { septenaRefreshSelectionEmphasis() }
    return resigned
  }
  var onToggleComplete: (() -> Void)?
  var onCancel: (() -> Void)?
  var onToggleToday: (() -> Void)?
  /// ⌘J — Do the selected task (docs/DO_SPEC.md §4.1).
  var onDo: (() -> Void)?
  /// ⌘R — bare-title rename.
  var onBeginEdit: (() -> Void)?
  /// Return / double-click — the full inline composer.
  var onOpenComposer: (() -> Void)?
  /// ⌘↩ — commit and close the open row, from wherever the caret is.
  var onCommitEditing: (() -> Void)?
  /// ⌥↩ — open a closed selected row straight into its notes.
  var onOpenNotes: (() -> Void)?
  var onDelete: (() -> Void)?
  var onNewTask: (() -> Void)?
  var onWhen: (() -> Void)?
  var onDeadline: (() -> Void)?
  var onClearSchedule: (() -> Void)?
  var onToggleInspector: (() -> Void)?
  var onQuickFind: (() -> Void)?
  var onDuplicate: (() -> Void)?
  var onMove: (() -> Void)?
  /// ⌥⌘M — file the selection into its suggested list (the row capsule's pick).
  var onFileSuggested: (() -> Void)?
  var onReminder: (() -> Void)?
  var onToggleStar: (() -> Void)?
  var onEditTags: (() -> Void)?
  var onReviewChord: ((String) -> Bool)?
  var onAddChecklistItem: (() -> Void)?
  var onClearTagFilter: (() -> Bool)?
  var onPasteAttachment: (() -> Bool)?
  var onCopy: (() -> Void)?
  var canCopy: (() -> Bool)?
  var onPaste: (() -> Void)?
  var canPaste: (() -> Bool)?
  /// Tab / Shift-Tab — two-pane keyboard nav, sidebar ⇄ list (mirrors the
  /// sidebar's own `onTab` in `KitSidebarOutlineView`).
  var onFocusSidebar: (() -> Void)?
  /// Drag left the table or ended — clear the insertion line. `validateDrop`
  /// is not called on exit, so the table has to report this itself.
  var onDragEnded: (() -> Void)?
  /// ⌘↑ (true) / ⌘↓ (false) — move the selection one slot.
  var onMoveSelection: ((Bool) -> Void)?
  /// The inline composer is open — decides which commands still reach a row
  /// while one of ITS text views holds the caret.
  var isComposing: (() -> Bool)?

  /// A click in the page's side padding is a click on the PAGE, not on the
  /// row that happens to share its y. The card occupies the content column
  /// only (`KitCardRowView` insets its card by `SeptenaKitLayout.inset` on
  /// each side), so selection has to stop at the same edges — otherwise the
  /// ~10% gutter either side selects whatever row is level with the pointer,
  /// which reads as the list grabbing clicks meant for empty space.
  ///
  /// Deselecting is the same thing `NSTableView` already does for a click
  /// below the last row, so the gutter behaves like the rest of the page
  /// background. This override sits on the TABLE, not on a cell — the house
  /// rule against `mouseDown` overrides is about cell views, whose clicks the
  /// table claims before they ever arrive.
  override func mouseDown(with event: NSEvent) {
    guard isInsideContentColumn(event) else {
      deselectAll(nil)
      window?.makeFirstResponder(self)
      return
    }
    super.mouseDown(with: event)
  }

  /// Right-click follows the same rule, so the gutter can't raise a row's
  /// context menu for a row you didn't click.
  override func menu(for event: NSEvent) -> NSMenu? {
    guard isInsideContentColumn(event) else { return nil }
    return super.menu(for: event)
  }

  private func isInsideContentColumn(_ event: NSEvent) -> Bool {
    let x = convert(event.locationInWindow, from: nil).x
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    return x >= inset && x <= bounds.width - inset
  }

  /// Standard responder-chain copy, so Edit ▸ Copy (and its ⌘C) reaches the
  /// task list without a competing menu item.
  @objc func copy(_ sender: Any?) { onCopy?() }

  /// Same responder-chain contract as `copy(_:)` — Edit ▸ Paste and its ⌘V
  /// reach the task list without a competing menu item.
  @objc func paste(_ sender: Any?) { onPaste?() }

  override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
    if item.action == #selector(copy(_:)) { return canCopy?() ?? false }
    if item.action == #selector(paste(_:)) { return canPaste?() ?? false }
    return super.validateUserInterfaceItem(item)
  }

  /// Where the keyboard is, as far as row commands are concerned.
  private enum TextFocus {
    /// No text view holds the caret — every row command applies.
    case noText
    /// A text view OUTSIDE this table (inspector, sidebar rename, a search
    /// field). `performKeyEquivalent` walks the whole window, so without this
    /// the list would steal ⌘K / ⌘⌫ / ⌘R from text the user is typing there.
    case elsewhere
    /// The open composer's title or notes.
    case composer
    /// A bare field editor in a row (⌘R rename, header "+").
    case fieldEditor
  }

  private var textFocus: TextFocus {
    guard let text = window?.firstResponder as? NSText else { return .noText }
    guard text.isDescendant(of: self) else { return .elsewhere }
    return isComposing?() == true ? .composer : .fieldEditor
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    // Only the four real modifiers: arrows carry `.function` / `.numericPad`,
    // and Caps Lock must not turn ⌘K into an unknown chord.
    let flags = event.modifierFlags.intersection([.command, .option, .shift, .control])
    let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
    let focus = textFocus

    // Typing elsewhere in the window: none of this list's bindings apply.
    if focus == .elsewhere { return super.performKeyEquivalent(with: event) }

    // While a text view in a row holds the caret, only commands that make
    // sense mid-edit get through, and each saves what was typed first (the
    // controller does that). Everything else — ⌘⌫ (delete to line start),
    // ⌘↑/⌘↓, ⌘R, ⌘D … — belongs to the text.
    if focus != .noText {
      let composer = focus == .composer
      let command = flags == .command
      let commandShift = flags == [.command, .shift]
      let commandOption = flags == [.command, .option]
      let allowed: Bool
      if command, ["\r", "\u{3}", "n", ",", "k"].contains(key) {
        allowed = true            // ⌘↩ save + close, ⌘K command bar, ⌘N save then create, ⌘, settings
      } else if (commandShift && key == "f") || (commandOption && key == "i") {
        allowed = true            // Command bar alias, inspector: window-level, no row write
      } else if (command && ["t", "s", "m", "j"].contains(key))
                  || (commandShift && ["m", "d", "c"].contains(key))
                  || (commandOption && ["r", "s", "\r", "\u{3}"].contains(key)) {
        allowed = composer        // act on the composing row (text saved first)
      } else {
        allowed = false
      }
      guard allowed else { return super.performKeyEquivalent(with: event) }
    }

    // ⌘↑ / ⌘↓ — keyboard reorder. Arrow keys report their function-key
    // characters, never letters.
    if flags == [.command], let scalar = event.charactersIgnoringModifiers?.unicodeScalars.first {
      switch Int(scalar.value) {
      case NSUpArrowFunctionKey: onMoveSelection?(true); return true
      case NSDownArrowFunctionKey: onMoveSelection?(false); return true
      default: break
      }
    }

    if flags == [.command, .option] {
      switch key {
      // ⌥⌘↩ — cancel selected open tasks (registry task.cancel).
      case "\r", "\u{3}": onCancel?(); return true
      // ⌥⌘I — the platform's inspector toggle.
      case "i": onToggleInspector?(); return true
      // ⌥⌘M — file into the SUGGESTED list, deliberately one modifier from
      // ⌘M (Move…): same family — both answer "where does this go?" — but the
      // suggested one commits without a picker, so it must be impossible to
      // hit by accident. Same relationship ⌥⌘K has to ⌘K.
      case "m": onFileSuggested?(); return true
      // ⌥⌘R — set/edit timed reminder (docs/TIMED_REMINDERS_SPEC.md §5).
      case "r": onReminder?(); return true
      // ⌥⌘S — star / unstar selected tasks (docs/STAR_PRIORITY_SPEC.md §3).
      case "s": onToggleStar?(); return true
      default: return super.performKeyEquivalent(with: event)
      }
    }

    // ⌘⇧D / ⌘⇧. — deliberately the shifted forms (bare ⌘. is the system
    // Cancel equivalent), matching the registry shortcuts. ⌘⇧F is Quick Find, the
    // same binding the SwiftUI window uses.
    if flags == [.command, .shift] {
      switch key {
      case "d": onDeadline?(); return true
      case ".": onClearSchedule?(); return true
      case "f": onQuickFind?(); return true
      case "m": onMove?(); return true
      // ⇧⌘C — reveal checklist & insert a step (docs/CHECKLISTS_SPEC.md §4).
      case "c": onAddChecklistItem?(); return true
      // ⇧⌘T — open type-to-assign/create Tag popover (docs/TAGS_SPEC.md §4).
      case "t": onEditTags?(); return true
      // ⇧⌘A / ⇧⌘B / ⇧⌘G / ⇧⌘R — Review keyboard triage (docs/REVIEW_SPEC.md §2.2).
      case "a", "b", "g", "r":
        if onReviewChord?(key) == true { return true }
        return super.performKeyEquivalent(with: event)
      default: return super.performKeyEquivalent(with: event)
      }
    }

    guard flags == .command else {
      return super.performKeyEquivalent(with: event)
    }
    switch key {
    // ⌘↩ / ⌘keypad-Enter — save and close the open row (composer or field
    // editor), or mark the closed selected row(s) complete (with double-tap
    // guard after closing an editor).
    case "\r", "\u{3}":
      if isComposing?() == true || focus == .fieldEditor {
        onCommitEditing?()
      } else {
        onToggleComplete?()
      }
      return true
    case "k": onQuickFind?(); return true
    case "t": onToggleToday?(); return true
    case "j": onDo?(); return true
    case "r": onBeginEdit?(); return true
    case "n": onNewTask?(); return true
    case "s": onWhen?(); return true
    case "d": onDuplicate?(); return true
    case "m": onMove?(); return true
    case "v": if onPasteAttachment?() == true { return true }; return super.performKeyEquivalent(with: event)
    case ",": SeptenaKitSettingsWindow.show(); return true
    case "\u{7f}": onDelete?(); return true   // ⌘⌫, matching registry task.delete
    default: return super.performKeyEquivalent(with: event)
    }
  }

  override func keyDown(with event: NSEvent) {
    let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
    switch event.keyCode {
    case 36, 76:  // Return / keypad Enter — opens the composer, not a bare rename.
      // ⌥↩ opens the same composer but with the caret already in notes. It
      // arrives here rather than in `performKeyEquivalent` because that only
      // handles command-key combinations; Option alone falls through to the
      // regular key path.
      if flags.contains(.option) { onOpenNotes?() } else { onOpenComposer?() }
    case 48:  // Tab / Shift-Tab — only two stops in the loop, so either
      // direction just crosses to the sidebar (no field editor is live here;
      // one is first responder instead and eats Tab before this fires).
      onFocusSidebar?()
    default:
      super.keyDown(with: event)
    }
  }

  /// Escape clears the selection — the standard AppKit responder method for
  /// "back out of the current state", and the only reliable way to unselect on
  /// a FULL list: clicking the background works, but a list that fills the
  /// view has no background left to click, and the gutter beside a card is
  /// still that row's rect (clicking it selects rather than deselects).
  /// Editing takes priority: while a field editor is live it owns Escape (it
  /// cancels the edit) and this never fires.
  override func cancelOperation(_ sender: Any?) {
    if onClearTagFilter?() == true { return }
    guard !selectedRowIndexes.isEmpty else { return }
    deselectAll(nil)
  }

  /// Finder-standard context-menu targeting: right-click inside the selection
  /// acts on the selection; outside it, the clicked row becomes the selection.
  var onRightClick: ((NSEvent) -> Void)?

  /// Deliberately does NOT call super — see the comment where `onRightClick`
  /// is wired up. `NSTableView`'s default secondary-click handling is what
  /// paints the native row highlight we're avoiding, so this replaces it
  /// entirely rather than adding to it.
  override func rightMouseDown(with event: NSEvent) {
    onRightClick?(event)
  }

  override func draggingExited(_ sender: (any NSDraggingInfo)?) {
    super.draggingExited(sender)
    onDragEnded?()
  }

  /// `draggingEnded:` is an OPTIONAL `NSDraggingDestination` method, and
  /// NSTableView does not implement it on macOS 27: an unguarded
  /// `super.draggingEnded` threw "unrecognized selector" and killed the app
  /// at the end of a drag (Inbox row onto a project).
  override func draggingEnded(_ sender: any NSDraggingInfo) {
    if NSTableView.instancesRespond(to: #selector(NSDraggingDestination.draggingEnded(_:))) {
      super.draggingEnded(sender)
    }
    onDragEnded?()
  }
}

// MARK: - Quiet hairline tag capsule & visual in-list tag filter bar (docs/TAGS_SPEC.md)

@MainActor
private final class KitTagChipView: NSView {
  private let dot = NSView()
  private let label = NSTextField(labelWithString: "")

  init(name: String = "", colorToken: String? = nil) {
    super.init(frame: .zero)
    translatesAutoresizingMaskIntoConstraints = false
    wantsLayer = true
    layer?.cornerRadius = 8
    layer?.borderWidth = 0.75
    layer?.borderColor = NSColor.secondaryLabelColor.withAlphaComponent(0.28).cgColor

    let stack = NSStackView()
    stack.orientation = .horizontal
    stack.alignment = .centerY
    stack.spacing = 4
    stack.translatesAutoresizingMaskIntoConstraints = false
    stack.setHuggingPriority(.required, for: .horizontal)
    stack.setContentHuggingPriority(.required, for: .horizontal)

    dot.wantsLayer = true
    dot.layer?.cornerRadius = 2.5
    dot.translatesAutoresizingMaskIntoConstraints = false
    dot.widthAnchor.constraint(equalToConstant: 5).isActive = true
    dot.heightAnchor.constraint(equalToConstant: 5).isActive = true
    stack.addArrangedSubview(dot)

    label.font = .systemFont(ofSize: SeptenaTypeScale.size(.caption1))
    label.textColor = SeptenaKitTheme.inkSecondary
    label.lineBreakMode = .byTruncatingTail
    label.maximumNumberOfLines = 1
    label.setContentHuggingPriority(.required, for: .horizontal)
    stack.addArrangedSubview(label)

    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 6),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
      stack.topAnchor.constraint(equalTo: topAnchor, constant: 1.5),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -1.5),
    ])
    setContentHuggingPriority(.required, for: .horizontal)
    setContentCompressionResistancePriority(.required, for: .horizontal)
    configure(name: name, colorToken: colorToken)
  }

  func configure(name: String, colorToken: String?) {
    if label.stringValue != name { label.stringValue = name }
    if let colorToken {
      dot.isHidden = false
      dot.layer?.backgroundColor = TagColorPalette.nsColor(for: colorToken).cgColor
    } else {
      dot.isHidden = true
    }
  }

  required init?(coder: NSCoder) { fatalError("KitTagChipView is code-only") }
}

@MainActor
private final class KitTagFilterBarCell: NSTableCellView {
  var onToggleTag: ((String) -> Void)?
  var onToggleAssignee: ((TaskAssigneeFilter) -> Void)?
  var onClear: (() -> Void)?

  private let stack = NSStackView()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    stack.orientation = .horizontal
    stack.alignment = .centerY
    stack.spacing = 6
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)

    leadingConstraint = stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: SeptenaKitLayout.rowLeadingPad)
    trailingConstraint = stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -8)
    NSLayoutConstraint.activate([
      leadingConstraint,
      trailingConstraint,
      stack.centerYAnchor.constraint(equalTo: centerYAnchor),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitTagFilterBarCell is code-only") }

  private struct FilterBarConfig: Equatable {
    struct Item: Equatable {
      let id: String
      let title: String
    }
    let tags: [Item]
    let activeIDs: Set<String>
    let shareMe: String?
    let members: [Item]
    let activeAssignee: TaskAssigneeFilter?
  }
  private var lastConfig: FilterBarConfig?

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    let lead = inset + SeptenaKitLayout.rowLeadingPad
    let trail = -(inset + 8)
    if leadingConstraint.constant != lead { leadingConstraint.constant = lead }
    if trailingConstraint.constant != trail { trailingConstraint.constant = trail }
    super.layout()
  }

  func configure(tags: [TaskTag], activeIDs: Set<String>, share: ProjectShare? = nil, activeAssignee: TaskAssigneeFilter? = nil) {
    let nextConfig = FilterBarConfig(
      tags: tags.map { .init(id: $0.id, title: $0.name) },
      activeIDs: activeIDs,
      shareMe: share?.me,
      members: share?.members.map { .init(id: $0.id, title: $0.name) } ?? [],
      activeAssignee: activeAssignee
    )
    if nextConfig == lastConfig { return }
    lastConfig = nextConfig
    for v in stack.arrangedSubviews {
      stack.removeArrangedSubview(v)
      v.removeFromSuperview()
    }
    if let share {
      for member in share.members {
        let target = TaskAssigneeFilter.member(member.id)
        let pill = KitPillButton()
        pill.title = member.id == share.me ? RegistrySharing.you : member.name
        pill.isOn = activeAssignee == target
        pill.onPress = { [weak self] _ in self?.onToggleAssignee?(target) }
        stack.addArrangedSubview(pill)
      }
      let nobodyPill = KitPillButton()
      nobodyPill.title = RegistrySharing.nobody
      nobodyPill.isOn = activeAssignee == .unassigned
      nobodyPill.onPress = { [weak self] _ in self?.onToggleAssignee?(.unassigned) }
      stack.addArrangedSubview(nobodyPill)
    }
    for tag in tags {
      let isOn = activeIDs.contains(tag.id)
      let pill = KitPillButton()
      pill.title = tag.name
      pill.isOn = isOn
      pill.onPress = { [weak self] _ in self?.onToggleTag?(tag.id) }
      stack.addArrangedSubview(pill)
    }
    if !activeIDs.isEmpty || activeAssignee != nil {
      let clear = NSButton()
      clear.isBordered = false
      clear.bezelStyle = .inline
      clear.title = String(localized: "Clear", comment: "SeptenaKit: clear tag filter")
      clear.font = .systemFont(ofSize: SeptenaTypeScale.size(.caption1))
      clear.contentTintColor = SeptenaKitTheme.inkSecondary
      clear.target = self
      clear.action = #selector(clearPressed)
      stack.addArrangedSubview(clear)
    }
  }

  @objc private func clearPressed() {
    onClear?()
  }
}

/// Logbook sub-view bar (issue #202): segmented `Completed | Deleted (N)`
/// switcher + trailing destructive `Empty Trash` action when viewing Deleted.
@MainActor
private final class KitLogbookBarCell: NSTableCellView {
  var onSelectTab: ((SeptenaKitTaskListController.LogbookTab) -> Void)?
  var onEmptyTrash: (() -> Void)?

  private let segmented = NSSegmentedControl(labels: ["", ""], trackingMode: .selectOne, target: nil, action: nil)
  private let emptyTrashButton = NSButton()
  private var leadingConstraint: NSLayoutConstraint!
  private var trailingConstraint: NSLayoutConstraint!

  init(identifier: NSUserInterfaceItemIdentifier) {
    super.init(frame: .zero)
    self.identifier = identifier

    segmented.translatesAutoresizingMaskIntoConstraints = false
    segmented.segmentStyle = .automatic
    segmented.controlSize = .regular
    segmented.refusesFirstResponder = true
    segmented.target = self
    segmented.action = #selector(segmentChanged)

    emptyTrashButton.translatesAutoresizingMaskIntoConstraints = false
    emptyTrashButton.isBordered = false
    emptyTrashButton.bezelStyle = .inline
    emptyTrashButton.font = .systemFont(ofSize: SeptenaTypeScale.size(.caption1), weight: .medium)
    emptyTrashButton.contentTintColor = OverdueRed.nsColor
    emptyTrashButton.image = NSImage(systemSymbolName: "trash", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 11, weight: .medium))
    emptyTrashButton.imagePosition = .imageLeading
    emptyTrashButton.refusesFirstResponder = true
    emptyTrashButton.target = self
    emptyTrashButton.action = #selector(emptyTrashPressed)

    addSubview(segmented)
    addSubview(emptyTrashButton)

    leadingConstraint = segmented.leadingAnchor.constraint(equalTo: leadingAnchor, constant: SeptenaKitLayout.rowLeadingPad)
    trailingConstraint = emptyTrashButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -SeptenaKitLayout.rowLeadingPad)
    NSLayoutConstraint.activate([
      leadingConstraint,
      segmented.centerYAnchor.constraint(equalTo: centerYAnchor),
      trailingConstraint,
      emptyTrashButton.centerYAnchor.constraint(equalTo: centerYAnchor),
      emptyTrashButton.leadingAnchor.constraint(greaterThanOrEqualTo: segmented.trailingAnchor, constant: 12),
    ])
  }

  required init?(coder: NSCoder) { fatalError("KitLogbookBarCell is code-only") }

  override func layout() {
    let inset = SeptenaKitLayout.inset(for: bounds.width)
    leadingConstraint.constant = inset + SeptenaKitLayout.rowLeadingPad
    trailingConstraint.constant = -(inset + SeptenaKitLayout.rowLeadingPad)
    super.layout()
  }

  override func resetCursorRects() {
    if !emptyTrashButton.isHidden {
      addCursorRect(emptyTrashButton.frame, cursor: .pointingHand)
    }
  }

  func configure(tab: SeptenaKitTaskListController.LogbookTab,
                 deletedCount: Int,
                 showsSegmented: Bool,
                 canEmptyTrash: Bool) {
    segmented.isHidden = !showsSegmented
    segmented.setLabel(RegistrySurfaces.quickFindCompletedLabel, forSegment: 0)
    let deletedBase = TaskFilter.recentlyDeleted.title
    let deletedLabel = deletedCount > 0 ? "\(deletedBase) (\(deletedCount))" : deletedBase
    segmented.setLabel(deletedLabel, forSegment: 1)
    segmented.selectedSegment = tab.rawValue

    emptyTrashButton.isHidden = !canEmptyTrash
    let emptyTitle = RegistryActions.title(.taskEmptyTrash)
    emptyTrashButton.attributedTitle = NSAttributedString(
      string: emptyTitle,
      attributes: [
        .font: NSFont.systemFont(ofSize: SeptenaTypeScale.size(.caption1), weight: .medium),
        .foregroundColor: OverdueRed.nsColor,
      ])
    window?.invalidateCursorRects(for: self)
  }

  @objc private func segmentChanged() {
    guard let tab = SeptenaKitTaskListController.LogbookTab(rawValue: segmented.selectedSegment) else { return }
    onSelectTab?(tab)
  }

  @objc private func emptyTrashPressed() {
    onEmptyTrash?()
  }
}

/// The row's trailing cluster. While a leave chip shows, the cluster keeps its
/// layout width at alpha 0 (spec §4.1), but it takes no clicks and VoiceOver
/// does not see it, as on iPhone, iPad and Android.
final class LeaveInertStackView: NSStackView {
  var isInert = false {
    didSet {
      guard isInert != oldValue else { return }
      NSAccessibility.post(element: self, notification: .layoutChanged)
    }
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    isInert ? nil : super.hitTest(point)
  }

  override func accessibilityChildren() -> [Any]? {
    isInert ? [] : super.accessibilityChildren()
  }
}
#endif
