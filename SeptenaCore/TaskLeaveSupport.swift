import Foundation
import SwiftData

// App-side glue for the leave motion (docs/TASK_LEAVE_MOTION_SPEC.md): the
// facts the pure rule reads, the store read a merge runs for the rows that
// vanished, the local-change ledger both shells keep, and the chip's words and
// glyph. The rule itself is `TaskLeave.swift` (Foundation-only, unit-tested).

extension TaskLeaveFacts {
  init(_ task: SeptenaTask) {
    let status: Status
    switch task.status {
    case .open: status = .open
    case .done, .checklistChecked: status = .done
    case .cancelled, .repeatExpired: status = .cancelled
    }
    self.init(status: status,
              today: task.today,
              scheduled: task.scheduled,
              areaId: task.area,
              projectId: task.project,
              deleted: task.deletedAt != nil,
              faded: task.fadedAt != nil,
              dropReason: task.dropReason)
  }
}

extension LocalCache {
  /// The store row of each id, as leave facts, whatever its status: done,
  /// cancelled and trashed rows included (a row pending deletion or inside a
  /// deleted area or project reads as deleted). An id the store no longer has
  /// is absent, which the rule reads as deleted too. Called only for the rows
  /// that vanished from a visible list, so the read is small.
  @MainActor
  static func leaveFacts(ids: Set<String>, in context: ModelContext) -> [String: TaskLeaveFacts] {
    guard !ids.isEmpty else { return [:] }
    let wanted = Array(ids)
    let dead = DeletedContainerLedger.snapshot()
    let rows = StoreHealth.fetch(context, FetchDescriptor<TaskEntity>(
      predicate: #Predicate { e in wanted.contains(e.id) }
    ))
    var out: [String: TaskLeaveFacts] = [:]
    for entity in rows {
      var facts = TaskLeaveFacts(SeptenaTask(entity))
      if entity.pendingDeletion || entity.deletedAt != nil
        || DeletedContainerLedger.hides(area: entity.area, project: entity.project, in: dead) {
        facts.deleted = true
      }
      out[entity.id] = facts
    }
    return out
  }
}

/// Ids this process changed itself, from the ids a local mutation's
/// `.septenaTasksChanged` carries (`TaskChange.post`). A sync batch posts no
/// ids, so a row that leaves and is not in the ledger left because of another
/// device or an agent: it plays silently and is announced (spec §4.1, §6). A
/// gesture can also name the cause outright (`tag`), for the archive actions
/// the rule cannot tell from the store (Restore is `moved`, spec §5.8).
@MainActor
struct TaskLeaveLedger {
  private var local: [String: Date] = [:]
  private var overrides: [String: TaskLeave] = [:]

  /// How long a local id stays local. A change made in a sheet plays when the
  /// sheet closes (spec §5.3), so this outlives a sheet, not a frame.
  private static let window: TimeInterval = 120

  mutating func noteLocal(_ ids: some Sequence<String>, now: Date = Date()) {
    for id in ids { local[id] = now }
  }

  mutating func tag(_ ids: some Sequence<String>, as leave: TaskLeave? = nil, now: Date = Date()) {
    for id in ids {
      local[id] = now
      if let leave { overrides[id] = leave } else { overrides[id] = nil }
    }
  }

  /// Read and forget one id: was it changed here, and did a gesture name its
  /// cause?
  mutating func take(_ id: String, now: Date = Date()) -> (isLocal: Bool, override: TaskLeave?) {
    let stamp = local.removeValue(forKey: id)
    let override = overrides.removeValue(forKey: id)
    let fresh = stamp.map { now.timeIntervalSince($0) < Self.window } ?? false
    return (fresh, fresh ? override : nil)
  }

  mutating func removeAll() {
    local.removeAll()
    overrides.removeAll()
  }
}

/// The destination chip's words and glyph (spec §4.1), one model for the
/// SwiftUI row (`TaskLeaveChip`) and the AppKit cell.
struct TaskLeaveChipContent: Hashable {
  enum Glyph: Hashable {
    /// A list's registry icon (`destinations.json`): `iconId` picks its tint
    /// the way the sidebar does (only Today wears colour).
    case list(iconId: String, symbol: String)
    /// A project's ring, as the sidebar draws it.
    case project(progress: Double)
    /// An area's emoji, or its dot.
    case area(emoji: String?)
  }

  let glyph: Glyph
  let label: String

  /// "Moved to Tomorrow", "Moved to Work": the toast's own words
  /// (`registry/surfaces.json` `toasts.moved`).
  var announcement: String { RegistryToasts.moved(destination: label) }

  /// The chip comes in from the side opposite its exit: +1 travels toward the
  /// trailing edge (a forward exit), -1 toward the leading edge (back), 0
  /// does not travel (lift).
  static func travel(for exit: TaskLeaveExit) -> CGFloat {
    switch exit {
    case .forward: return 1
    case .back: return -1
    default: return 0
    }
  }

  /// The distance the chip travels as it comes in (spec §4.1, "the last
  /// 6 pt"). The spec names it in prose, not as a `motion.leave` token.
  static let travelDistance: CGFloat = 6

  static func make(_ destination: TaskLeaveDestination,
                   areas: [Area], projects: [Project],
                   progress: [String: Double] = [:]) -> TaskLeaveChipContent {
    switch destination {
    case .today:
      return list(.today, fallback: TaskFilter.today.title)
    case .anytime:
      return list(.anytime, fallback: TaskFilter.unscheduled.title)
    case .day(let ymd):
      let upcoming = RegistryDestinations.byId[.upcoming]
      let label = SeptenaDate.parse(ymd).map(SeptenaDate.scheduleHeaderLabel(for:)) ?? ymd
      return TaskLeaveChipContent(
        glyph: .list(iconId: upcoming?.iconId ?? "list.upcoming",
                     symbol: upcoming?.sfSymbol ?? RegistryIcons.sfSymbol(for: "list.upcoming")),
        label: label)
    case .place(let areaId, let projectId):
      if let projectId, let project = projects.first(where: { $0.id == projectId }) {
        return TaskLeaveChipContent(glyph: .project(progress: progress[projectId] ?? 0),
                                    label: project.title)
      }
      if let areaId, let area = areas.first(where: { $0.id == areaId }) {
        return TaskLeaveChipContent(glyph: .area(emoji: area.emoji), label: area.title)
      }
      return list(.inbox, fallback: TaskFilter.triage.title)
    }
  }

  private static func list(_ id: RegistryDestinationID, fallback: String) -> TaskLeaveChipContent {
    let destination = RegistryDestinations.byId[id]
    let iconId = destination?.iconId ?? "list.\(id.rawValue)"
    return TaskLeaveChipContent(
      glyph: .list(iconId: iconId, symbol: destination?.sfSymbol ?? RegistryIcons.sfSymbol(for: iconId)),
      label: destination?.title ?? fallback)
  }
}

/// Leave-motion timing from `registry/tokens.json` `motion.leave`, in
/// seconds. Shells never type these numbers (DesignSpec §9).
enum TaskLeaveTiming {
  static let markIn = TimeInterval(RegistryTokens.LeaveMotion.markInMs) / 1000
  static let hold = TimeInterval(RegistryTokens.LeaveMotion.holdMs) / 1000
  static let exit = TimeInterval(RegistryTokens.LeaveMotion.exitMs) / 1000
  static let deleteExit = TimeInterval(RegistryTokens.LeaveMotion.deleteExitMs) / 1000
  static let dissolve = TimeInterval(RegistryTokens.LeaveMotion.dissolveMs) / 1000
  static let slideDistance = CGFloat(RegistryTokens.LeaveMotion.slideDistance)
  static let liftScale = CGFloat(RegistryTokens.LeaveMotion.liftScale)
  static let batchCap = RegistryTokens.LeaveMotion.batchCap

  /// How long the row stays before its exit starts: the mark and the hold
  /// when it shows a chip, else nothing.
  static func holdBeforeExit(_ leave: TaskLeave, marked: Bool) -> TimeInterval {
    marked && leave.showsChip ? markIn + hold : 0
  }

  /// The exit's own duration (the faded dissolve's collapse after its fade).
  static func exitDuration(_ exit: TaskLeaveExit) -> TimeInterval {
    exit == .delete ? deleteExit : self.exit
  }
}
