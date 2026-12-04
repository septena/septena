import SwiftUI
import SwiftData
import EventKit

// The task list's read/derive layer, pulled out of `TaskListView`.
//
// This is the first increment of docs/TASK_LIST_OBSERVATION_PLAN.md: one
// `@Observable` object owns the list's derived data and is the only thing that
// rebuilds it, instead of a dozen `@State` snapshots the view refreshes by hand
// from ~30 call sites. Each increment moves one concern here and deletes the
// matching state + refresher from the view.
//
// What lives here so far:
//   • the derived snapshots that are pure functions of (filter, store,
//     structure) — the woven calendar agenda, the per-row filing suggestions
//     behind the "→ Suggested" capsule, per-project completion ratios;
//   • the settle store and this session's completed / created ids;
//   • `merge`, which reconciles a fresh store read against what's on screen
//     (ghost-check, settle preservation, arrival detection).
//
// Still in the view, for the next increment: the snapshot arrays themselves
// (`items` / `triageStorage`) and the debounced `load()` that drives them.
// Motion stays in the view on purpose — `merge` returns which beat it earned
// rather than playing it, so this type has no opinion about animation.
@MainActor
@Observable
final class TaskListModel {
  /// The day's calendar events for the lists that weave them in (Today,
  /// Upcoming). Empty whenever the feature is off, access isn't granted, or
  /// this isn't one of those lists — so the view renders straight from this
  /// without re-checking.
  private(set) var calendarEvents: [EKEvent] = []

  /// Top filing pick per visible open row, snapshotted so the row capsule and
  /// the context menu can't disagree (both resolve through
  /// `SuggestionEngine`).
  private(set) var filingSuggestions: [String: SuggestionEngine.Suggestion] = [:]

  /// Completion ratio per project, for the pie glyph in mixed-list headers.
  /// Aggregated from raw entities rather than projecting the whole historical
  /// corpus into row DTOs on every refresh.
  private(set) var progressByProject: [String: Double] = [:]

  /// Drives the "linger → fade" beat after a check: a just-completed row holds
  /// its place for a moment, then fades where it sits instead of being yanked
  /// the instant you tap. Owned here because the merge below has to know which
  /// rows are mid-settle to keep them alive across a re-read.
  let settle = SettleStore()

  /// Rows completed during this view's lifetime, and rows created on this
  /// device this session. Both exist to tell "the user just did this" apart
  /// from "another device did this" — the first animates locally and must not
  /// be ghost-checked again, the second must not get the remote-arrival beat.
  private(set) var sessionDoneIds: Set<String> = []
  var sessionCreatedIds: Set<String> = []

  /// Rows leaving the list for any other reason than a completion: deferred,
  /// moved, deleted, faded, filtered away (docs/TASK_LEAVE_MOTION_SPEC.md).
  /// Owned here for the same reason as `settle`: the merge has to keep a
  /// leaving row on screen through a re-read.
  let leave = LeaveStore()

  /// Which animation a merge earned. Ghost completions prefer settle; remote
  /// arrivals prefer expand; an ordinary re-read gets neither. Returned rather
  /// than applied so the view keeps ownership of motion + the promote flash,
  /// which are presentation, not data.
  enum MergeMotion { case none, settle, expand }

  /// One row that started to leave in this merge. The view plays it
  /// (`LeaveStore.play`) after it assigns the rows.
  struct LeaveStart {
    let id: String
    let leave: TaskLeave
    /// False when more than `leave.batchCap` rows left in this change: no
    /// chip and no hold (spec §5.1).
    let marked: Bool
    /// Another device or an agent made the change: post the announcement.
    let announce: Bool
  }

  struct MergeOutcome {
    let rows: [SeptenaTask]
    let motion: MergeMotion
    /// Rows that arrived from another device — the view flashes any that landed
    /// on Today.
    let arrived: Set<String>
    /// Open rows another device checked off (the ghost check), not the ones it
    /// cancelled. The view plays one `ghostCheck` haptic for them
    /// (docs/HAPTICS_SPEC.md §3).
    var ghostChecked: Set<String> = []
    /// Rows that started to leave (spec §3).
    var leaving: [LeaveStart] = []
    /// Leaving rows the fresh read has again (an undo during the hold): the
    /// view cancels their leave (spec §5.2).
    var returned: [String] = []
  }

  // MARK: - Merge

  /// Reconcile a fresh store read against what's on screen.
  ///
  /// Three passes, in order, each of which exists because a naive assignment
  /// looked wrong:
  ///   1. **Ghost-check and leave** — every open row that vanished from the
  ///      fresh read is classified against the store (`TaskLeaveRule`). A
  ///      row completed or cancelled on ANOTHER device animates like a local
  ///      tap rather than blinking out (project / area lists keep every
  ///      status, so there a completion is present-but-flipped instead). Every
  ///      other cause starts a leave: the row holds its slot, shows where it
  ///      went, and exits its own way (docs/TASK_LEAVE_MOTION_SPEC.md).
  ///   2. **Settle and leave preservation** — a row mid-fade or mid-leave is
  ///      reinserted at the slot it held, anchored after its nearest surviving
  ///      predecessor, so it leaves in place instead of jumping.
  ///   3. **Arrival detection** — rows that weren't on screen a moment ago and
  ///      weren't created here get the gentle expand-in beat.
  /// `openSettleWindow` is called for each row this pass ghosts, BEFORE the
  /// preservation pass reads `isSettling` — the view supplies it because
  /// closing the window is an animated transaction, and animation belongs to
  /// the view. Without it a remotely-completed row that vanished from the fresh
  /// read is never preserved, so it blinks out instead of fading in place.
  ///
  /// `playsLeaves` is false when the change did not land while this list was
  /// on screen (spec §5.3): the rows then go without a leave, as before.
  /// `elsewhereOnScreen` are ids another part of the same screen shows after
  /// the change (Today's Inbox band and its list): such a row did not leave
  /// the screen, so it does not play a leave.
  func merge(prior: [SeptenaTask],
             fresh: [SeptenaTask],
             context: ModelContext,
             animateArrivals: Bool,
             ownCreations: Set<String>,
             today: String,
             playsLeaves: Bool = false,
             elsewhereOnScreen: Set<String> = [],
             openSettleWindow: (String) -> Void) -> MergeOutcome {
    let ghost = classifyVanished(prior: prior, fresh: fresh, context: context, today: today,
                                 playsLeaves: playsLeaves,
                                 elsewhereOnScreen: elsewhereOnScreen,
                                 openSettleWindow: openSettleWindow)
    let leavingNow = Set(ghost.leaving.map(\.id))
    let rows = RemoteTaskSync.preservingSettling(fresh: fresh,
                                                 prior: ghost.rows,
                                                 isSettling: { id in
      settle.isSettling(id) || leave.isLeaving(id) || leavingNow.contains(id)
    })
    let arrived = RemoteTaskSync.arrivingIDs(prior: prior,
                                             fresh: fresh,
                                             excluding: ownCreations,
                                             animate: animateArrivals)
    let freshIDs = Set(fresh.map(\.id))
    let returned = leave.entries.keys.filter { leave.isLeaving($0) && freshIDs.contains($0) }
    let motion: MergeMotion = !ghost.ghosted.isEmpty ? .settle
                            : (!arrived.isEmpty ? .expand : .none)
    let ghostChecked = Set(ghost.ghosted.filter { $0.value == .done }.keys)
    return MergeOutcome(rows: rows, motion: motion, arrived: arrived,
                        ghostChecked: ghostChecked,
                        leaving: ghost.leaving, returned: returned)
  }

  /// Classify every open row that vanished (spec §3, §6). Done and cancelled
  /// rows replay the settle with no `TaskCelebration`: the view plays the
  /// fainter `ghostCheck` once per merge instead (docs/HAPTICS_SPEC.md §3).
  /// Every other cause becomes a `LeaveStart`.
  private func classifyVanished(prior: [SeptenaTask],
                                fresh: [SeptenaTask],
                                context: ModelContext,
                                today: String,
                                playsLeaves: Bool,
                                elsewhereOnScreen: Set<String>,
                                openSettleWindow: (String) -> Void)
    -> (rows: [SeptenaTask], ghosted: [String: TaskStatus], leaving: [LeaveStart]) {
    let candidates = prior.filter {
      !$0.isHeading && !settle.isSettling($0.id) && !leave.isLeaving($0.id)
        && !sessionDoneIds.contains($0.id)
    }
    guard !candidates.isEmpty else { return (prior, [:], []) }
    let freshByID = Dictionary(fresh.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    var ghosted: [String: TaskStatus] = [:]
    var vanished: [SeptenaTask] = []
    for c in candidates {
      if let f = freshByID[c.id] {
        // Present but flipped: a list that keeps every status.
        if c.status == .open, f.status == .done || f.status == .cancelled { ghosted[c.id] = f.status }
      } else if !elsewhereOnScreen.contains(c.id) {
        vanished.append(c)
      }
    }
    var leaving: [(id: String, leave: TaskLeave, announce: Bool)] = []
    if !vanished.isEmpty {
      let facts = LocalCache.leaveFacts(ids: Set(vanished.map(\.id)), in: context)
      for row in vanished {
        let local = leave.ledger.take(row.id)
        let before = TaskLeaveFacts(row)
        let classified = local.override.map { TaskLeaveRule.tagged($0, before: before) }
          ?? TaskLeaveRule.leaveCause(before: before, after: facts[row.id], today: today)
        switch classified.cause {
        case .done, .cancelled:
          // Only an open row replays the settle. An archive row (Logbook)
          // that is done and stays done just leaves.
          if row.status == .open {
            ghosted[row.id] = classified.cause == .done ? .done : .cancelled
          } else if playsLeaves {
            leaving.append((row.id, TaskLeave(.none), !local.isLocal))
          }
        default:
          if playsLeaves { leaving.append((row.id, classified, !local.isLocal)) }
        }
      }
    }
    var rows = prior
    for (id, status) in ghosted {
      openSettleWindow(id)
      sessionDoneIds.insert(id)
      if let i = rows.firstIndex(where: { $0.id == id }) { rows[i].status = status }
    }
    let marked = leaving.count <= TaskLeaveTiming.batchCap
    let starts = leaving.map {
      LeaveStart(id: $0.id, leave: $0.leave, marked: marked, announce: $0.announce)
    }
    return (rows, ghosted, starts)
  }

  // MARK: - Session bookkeeping

  func noteCompleted(_ id: String, done: Bool) {
    if done { sessionDoneIds.insert(id) } else { sessionDoneIds.remove(id) }
  }

  func noteCreated(_ id: String) { sessionCreatedIds.insert(id) }

  /// A filter swap starts a fresh session: nothing on the new list was
  /// completed or created "just now" from the user's point of view.
  func resetSession() {
    sessionDoneIds = []
    sessionCreatedIds = []
    settle.cancelAll()
    leave.cancelAll()
  }

  // MARK: - Calendar agenda

  /// Pull the day's events for the lists that show them. `CalendarBridge` is
  /// `@MainActor` like this type, so the read is a direct call — which is what
  /// lets the view refresh synchronously on appear and on a filter swap, and
  /// get a correct first frame instead of popping a beat later.
  func refreshCalendarEvents(filter: TaskFilter, enabled: Bool) {
    guard enabled,
          filter == .today || filter == .upcoming,
          CalendarBridge.shared.access == .granted
    else {
      if !calendarEvents.isEmpty { calendarEvents = [] }
      return
    }
    calendarEvents = filter == .today
      ? CalendarBridge.shared.remainingTodayEvents()
      : CalendarBridge.shared.upcomingEvents(days: RegistryRules.upcomingCalendarDays)
  }

  // MARK: - Filing suggestions

  /// Rebuild the per-row filing-suggestion snapshot. Cheap to call eagerly: the
  /// classifier's model build is memoized on a corpus signature
  /// (`SuggestionEngine.ensureModel`), so an appear beat and a load beat train
  /// it at most once between them.
  ///
  /// `rankedTop` is supplied by the caller rather than reimplemented here so
  /// the snapshot and the on-demand context-menu path stay one code path.
  func refreshFilingSuggestions(
    filter: TaskFilter,
    context: ModelContext,
    engine: SuggestionEngine,
    projects: [Project],
    areas: [Area],
    candidates: [SeptenaTask],
    inbox: [SeptenaTask]? = nil,
    rankedTop: (SeptenaTask) -> SuggestionEngine.Suggestion?
  ) {
    guard TaskRowFlags.filingSuggestionsEnabled,
          filter != .logbook, filter != .faded, filter != .recentlyDeleted else {
      if !filingSuggestions.isEmpty { filingSuggestions = [:] }
      return
    }
    if candidates.isEmpty {
      if !filingSuggestions.isEmpty { filingSuggestions = [:] }
      if case .area = filter {
        // Area lists may still classify newly opened rows via context menu.
      } else {
        return
      }
    }
    TaskFilingSuggestions.prime(filter: filter, context: context, engine: engine,
                                projects: projects, areas: areas, inbox: inbox)
    var fresh: [String: SuggestionEngine.Suggestion] = [:]
    for task in candidates {
      if let top = rankedTop(task) { fresh[task.id] = top }
    }
    filingSuggestions = fresh
  }

  // MARK: - Project progress

  /// Only the surfaces that render project headers pay for this; everywhere
  /// else it clears so a stale ratio can't paint after a filter swap.
  func refreshProjectProgress(filter: TaskFilter, context: ModelContext) {
    if filter == .today || filter == .unscheduled {
      progressByProject = LocalCache.projectCompletionRatios(in: context)
    } else if !progressByProject.isEmpty {
      progressByProject = [:]
    }
  }
}
