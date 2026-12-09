import Foundation
import Observation
import SeptenaSharedCore

// Sort By on lists (docs/LIST_SORT_SPEC.md, #779).
//
// A sort is a view setting per list. It never writes a task position, so
// Manual shows the user's own order again. The comparison lives once, in the
// shared core (`sort.rs`, `sortTasks`); this file holds the list keys, the one
// seam to the core and the synced choice per list. Never compare tasks here.

extension Notification.Name {
  /// Posted when the user or an inbound sync changes the sort of any list.
  /// Both shells reload the list on screen.
  static let septenaListSortChanged = Notification.Name("septena.listSortChanged")
}

enum ListSort {
  /// The stored manual order. The default, and the absence of a key.
  static let manual = "manual"

  /// The five choices with their localized titles, in registry order
  /// (`registry/settings.json` `listSort`, values `RegistryEntityEnums.listSort`).
  static let options: [RegistrySettingsOption] = {
    // The settings key, which shares its name with the `listSort` surface.
    let titled = RegistrySettings.optionsByKey["listSort"] ?? [] // septena-lint:allow registry-id-literal
    return RegistryEntityEnums.listSort.map { value in
      titled.first { $0.value == value } ?? RegistrySettingsOption(value: value, title: value)
    }
  }()

  /// The choices the Sort By menu offers on this platform: an option whose
  /// capability (`featureId`) is not available here stays out.
  /// `options` keeps every choice, so a stored one still has its title.
  static func menuOptions(on platform: String) -> [RegistrySettingsOption] {
    options.filter { $0.applies(to: platform) }
  }

  static func isValid(_ sort: String) -> Bool { RegistryEntityEnums.listSort.contains(sort) }

  /// The localized label of a choice ("When", "Title", …).
  static func title(_ sort: String) -> String {
    options.first { $0.value == sort }?.title ?? sort
  }

  /// The header line of a sorted list ("Sorted by When"), nil for Manual.
  static func indicator(_ sort: String) -> String? {
    sort == manual ? nil : RegistrySurfaces.listSortSortedBy(sort: title(sort))
  }

  // MARK: - List keys (spec §5)

  /// The storage key of a list that takes a sort, nil for one that does not.
  /// A smart list takes one when its registry row says `supportsSort`;
  /// every project page and every area page takes one.
  static func key(for filter: TaskFilter) -> String? {
    switch filter {
    case .project(let id): return "project:\(id)"
    case .area(let id): return "area:\(id)"
    default:
      guard let dest = filter.registryDestination, dest.supportsSort else { return nil }
      return dest.id.rawValue
    }
  }

  // MARK: - Ordering

  /// The rows a sort may move on `filter`'s list: open tasks only, never a
  /// heading. The one rule for both shells.
  static func isSortable(_ task: SeptenaTask, in filter: TaskFilter) -> Bool {
    task.status == .open && !task.isHeading
  }

  /// `rows` of `filter`'s list in `sort` (see the other `ordered`).
  static func ordered(_ rows: [SeptenaTask], in filter: TaskFilter, sort: String,
                      pinned: Set<String> = [],
                      onScreen: [String] = []) -> [SeptenaTask] {
    ordered(rows, sort: sort, isSortable: { isSortable($0, in: filter) },
            pinned: pinned, onScreen: onScreen)
  }

  /// `rows` in the order the list shows under `sort`.
  ///
  /// Only rows `isSortable` accepts move, and only into the slots sortable
  /// rows held, so everything else (headings, completed rows, Today's Inbox
  /// rows) keeps its place. A grouped list forms its groups from the result
  /// in order, so each group comes out sorted: the core's sort is stable with
  /// manual order as the tie-break, and a subset of a sorted run is sorted.
  ///
  /// `pinned` rows (an open inline editor or a new draft) do not move while
  /// the edit lasts: each goes back after the row it followed on screen
  /// (`onScreen`), or after the row it follows in manual order when it is new.
  ///
  /// Fails safe: Manual, a core that lacks `sortTasks` or returns anything
  /// unexpected gives `rows` back unchanged.
  static func ordered(_ rows: [SeptenaTask], sort: String,
                      isSortable: (SeptenaTask) -> Bool,
                      pinned: Set<String> = [],
                      onScreen: [String] = []) -> [SeptenaTask] {
    guard sort != manual, isValid(sort) else { return rows }
    // Only a sortable row can be pinned: any other row keeps its slot anyway.
    let pinned = pinned.intersection(rows.filter(isSortable).map(\.id))
    let slots = rows.indices.filter { isSortable(rows[$0]) && !pinned.contains(rows[$0].id) }
    guard slots.count > 1 || !pinned.isEmpty else { return rows }
    let sortable = slots.map { rows[$0] }
    guard let ids = sortedIDs(sortable, sort: sort) else { return rows }
    let byID = Dictionary(sortable.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let sorted = ids.compactMap { byID[$0] }
    // The core returns a permutation of the input. Anything else: manual.
    guard sorted.count == sortable.count, Set(ids).count == ids.count else { return rows }
    var result = rows
    for (slot, task) in zip(slots, sorted) { result[slot] = task }
    return pinnedBack(result, manual: rows, pinned: pinned, onScreen: onScreen)
  }

  /// Puts each pinned row after its anchor: the row it followed on screen,
  /// or, for a row not on screen yet, the row it follows in manual order.
  private static func pinnedBack(_ sorted: [SeptenaTask], manual: [SeptenaTask],
                                 pinned: Set<String>, onScreen: [String]) -> [SeptenaTask] {
    let pins = manual.filter { pinned.contains($0.id) }
    guard !pins.isEmpty else { return sorted }
    var result = sorted.filter { !pinned.contains($0.id) }
    for pin in pins {
      let trail: [String]
      if let at = onScreen.firstIndex(of: pin.id) {
        trail = Array(onScreen[..<at].reversed())
      } else if let at = manual.firstIndex(where: { $0.id == pin.id }) {
        trail = manual[..<at].reversed().map(\.id)
      } else {
        trail = []
      }
      var insertAt = 0
      for id in trail {
        if let anchor = result.firstIndex(where: { $0.id == id }) {
          insertAt = anchor + 1
          break
        }
      }
      result.insert(pin, at: insertAt)
    }
    return result
  }

  // MARK: - Bands (ADR 0069, spec §7)

  /// The lists that band their rows: Today first, the rest, Faded last.
  /// Today, Upcoming, Repeating, Review and the Logbook keep their own order.
  static func takesBands(_ filter: TaskFilter) -> Bool {
    switch filter {
    case .area, .project, .unscheduled, .starred: return true
    default: return false
    }
  }

  /// The band of a task: 0 on Today, 1 the rest, 2 faded (faded wins over
  /// Today). Only for drag clamping; the order itself comes from the core.
  static func band(_ task: SeptenaTask) -> Int {
    task.fadedAt != nil ? 2 : (task.isOnToday ? 0 : 1)
  }

  /// `rows` of `filter`'s list with each group in band order, after the
  /// manual order or the Sort By choice (spec §7: manual, `sortTasks`, then
  /// `bandTasks`). Only rows `isSortable` accepts move, and only into the
  /// slots sortable rows held, as in `ordered`. The bands run over the whole
  /// read: each group (a section, an area or project group) is formed from
  /// the result in order, and a subset of a stably banded run is banded, so
  /// every group comes out banded with its own order inside each band.
  /// `pinned` rows (a live editor) keep their place, as in `ordered`.
  /// Fails safe: a list without bands, or any core error, gives `rows` back.
  static func banded(_ rows: [SeptenaTask], in filter: TaskFilter,
                     pinned: Set<String> = [],
                     onScreen: [String] = []) -> [SeptenaTask] {
    guard takesBands(filter) else { return rows }
    let pinned = pinned.intersection(rows.filter { isSortable($0, in: filter) }.map(\.id))
    let slots = rows.indices.filter { isSortable(rows[$0], in: filter) && !pinned.contains(rows[$0].id) }
    let movable = slots.map { rows[$0] }
    // Nothing to band unless two bands meet.
    guard Set(movable.map(band)).count > 1 else { return rows }
    guard let ids = bandedIDs(movable) else { return rows }
    let byID = Dictionary(movable.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let banded = ids.compactMap { byID[$0] }
    guard banded.count == movable.count, Set(ids).count == ids.count else { return rows }
    var result = rows
    for (slot, task) in zip(slots, banded) { result[slot] = task }
    return pinnedBack(result, manual: rows, pinned: pinned, onScreen: onScreen)
  }

  /// A drag reorder in a banded group (ADR 0069 §3). `shown` is the group's
  /// open rows as on screen, without the dragged rows; `insertion` is the gap
  /// the drop chose in it. The drop stays inside the dragged rows' band
  /// (`draggedBand`): a gap outside the band lands at the band's nearest
  /// edge. The result is the same rows in manual order (`lane`, the store's
  /// order: key, then id) and the gap in it, so the write never bakes the
  /// bands into positions. Nil when the group holds no other row of that
  /// band: there is no order to write.
  static func manualInsertion(draggedBand: Int, shown: [SeptenaTask], insertion: Int,
                              lane: TaskOrderLane) -> (sequence: [SeptenaTask], insertion: Int)? {
    // Only open tasks are in a band; other rows keep their slots.
    let inBand = { (t: SeptenaTask) in t.status == .open && !t.isHeading && band(t) == draggedBand }
    let own = shown.filter(inBand)
    guard let last = own.last else { return nil }
    let gap = min(max(insertion, 0), shown.count)
    // Own-band rows above the gap: a gap above the band gives 0 (its top
    // edge), a gap below gives `own.count` (its bottom edge).
    let k = shown[..<gap].filter(inBand).count
    let manual = shown.enumerated().sorted { a, b in
      let ka = a.element.orderKey(in: lane), kb = b.element.orderKey(in: lane)
      if ka != kb { return ka < kb }
      if a.element.id != b.element.id { return a.element.id < b.element.id }
      return a.offset < b.offset
    }.map(\.element)
    let anchorIndex: Int?
    if k < own.count {
      anchorIndex = manual.firstIndex { $0.id == own[k].id }
    } else {
      anchorIndex = manual.firstIndex { $0.id == last.id }.map { $0 + 1 }
    }
    guard let anchorIndex else { return nil }
    return (manual, anchorIndex)
  }

  /// One call to the shared core: the ids in band order, nil on any error.
  private static func bandedIDs(_ tasks: [SeptenaTask]) -> [String]? {
    let input = BandInput(tasks: tasks.map {
      BandTask(id: $0.id, onToday: $0.isOnToday, faded: $0.fadedAt != nil)
    })
    guard let data = try? JSONEncoder().encode(input),
          let json = String(data: data, encoding: .utf8) else { return nil }
    do {
      let out = try invokeJson(function: "bandTasks", inputJson: json)
      return try JSONDecoder().decode([String].self, from: Data(out.utf8))
    } catch {
      SeptenaLog.error("[ListSort] bandTasks failed", error)
      return nil
    }
  }

  private struct BandInput: Encodable {
    let tasks: [BandTask]
  }

  private struct BandTask: Encodable {
    let id: String
    let onToday: Bool
    let faded: Bool
  }

  /// One call to the shared core: the ids in sorted order, nil on any error.
  private static func sortedIDs(_ tasks: [SeptenaTask], sort: String) -> [String]? {
    let input = Input(tasks: tasks.map(Snapshot.init), sort: sort)
    guard let data = try? JSONEncoder().encode(input),
          let json = String(data: data, encoding: .utf8) else { return nil }
    do {
      let out = try invokeJson(function: "sortTasks", inputJson: json)
      return try JSONDecoder().decode([String].self, from: Data(out.utf8))
    } catch {
      SeptenaLog.error("[ListSort] sortTasks failed", error)
      return nil
    }
  }

  private struct Input: Encodable {
    let tasks: [Snapshot]
    let sort: String
  }

  /// The `TaskSnapshot` fields the sort reads (`views.rs`, camelCase; the
  /// core defaults every field left out). The same values
  /// `TaskListRules.snapshot` passes.
  private struct Snapshot: Encodable {
    let id: String
    let title: String
    let status: String
    let kind: String?
    let created: String?
    let createdAt: String?
    let scheduled: String?
    let deadline: String?
    /// The last user gesture (ISO-8601), nil on a task never touched; the
    /// core reads it for Last touched and falls back to the creation time.
    let touchedAt: String?

    init(_ task: SeptenaTask) {
      id = task.id
      title = task.title
      status = task.status.rawValue
      kind = task.kind.isEmpty ? nil : task.kind
      created = task.created
      createdAt = task.createdAt == .distantPast ? nil : SharedCoreValues.instant(task.createdAt)
      scheduled = task.scheduled
      deadline = task.deadline
      touchedAt = task.touchedAt.map(SharedCoreValues.instant)
    }
  }
}

// MARK: - The choice per list

/// The synced `listSort` record (`registry/settings.json`): list key → a
/// `listSort` value other than Manual. Stored and synced the way
/// `SmartListPreferences` stores `smartListPlacement`: a local UserDefaults
/// mirror, adopted from a pull, pushed through `SettingsMirror`.
@MainActor
@Observable
final class ListSortPreferences {
  static let shared = ListSortPreferences()

  /// The record's limit (`maxEntries`).
  static let maxEntries = 256

  private(set) var sorts: [String: String]

  /// Bumped on every change, so a view that reads `shared` invalidates.
  private(set) var revision: UInt = 0

  private var isAdoptingSynced = false
  private var syncObserver: NSObjectProtocol?

  private init() {
    let saved = UserDefaults.standard.dictionary(forKey: RegistrySettings.StorageKey.listSort) as? [String: String] ?? [:]
    sorts = Self.sanitize(saved)
    syncObserver = NotificationCenter.default.addObserver(
      forName: .septenaSettingsPulled, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.adoptSynced(SeptenaSyncedSettings.current())
      }
    }
  }

  /// The sort of `filter`'s list. Manual for a list that takes no sort.
  func sort(for filter: TaskFilter) -> String {
    guard let key = ListSort.key(for: filter) else { return ListSort.manual }
    return sort(forKey: key)
  }

  func sort(forKey key: String) -> String {
    _ = revision
    return sorts[key] ?? ListSort.manual
  }

  /// Picking Manual removes the key. A view change: never on the undo stack.
  func setSort(_ sort: String, for filter: TaskFilter) {
    guard let key = ListSort.key(for: filter), ListSort.isValid(sort) else { return }
    var next = sorts
    if sort == ListSort.manual {
      next.removeValue(forKey: key)
    } else {
      next[key] = sort
    }
    applyLocal(Self.pruned(next, keeping: key))
  }

  /// Resets the local mirror without a push, on an account switch or delete.
  func clearLocalForAccountSwitch() {
    isAdoptingSynced = true
    defer { isAdoptingSynced = false }
    UserDefaults.standard.removeObject(forKey: RegistrySettings.StorageKey.listSort)
    guard !sorts.isEmpty else { return }
    sorts = [:]
    notifyChanged()
  }

  /// Adopts the record from a pull. Does not push again.
  func adoptSynced(_ settings: AppSettings) {
    guard let remote = settings.listSort else { return }
    isAdoptingSynced = true
    defer { isAdoptingSynced = false }
    let clean = Self.sanitize(remote)
    guard clean != sorts else { return }
    sorts = clean
    UserDefaults.standard.set(clean, forKey: RegistrySettings.StorageKey.listSort)
    notifyChanged()
  }

  private func applyLocal(_ next: [String: String]) {
    guard next != sorts else { return }
    sorts = next
    UserDefaults.standard.set(next, forKey: RegistrySettings.StorageKey.listSort)
    pushSynced()
    notifyChanged()
  }

  private func pushSynced() {
    guard !isAdoptingSynced else { return }
    let context = LocalStore.shared.container.mainContext
    var s = SettingsMirror.loadSettings(context: context) ?? SeptenaSyncedSettings.empty
    s.listSort = sorts
    SettingsMirror.upsert(settings: s, context: context, engine: nil)
  }

  private func notifyChanged() {
    revision &+= 1
    ListSortFocus.bump()
    NotificationCenter.default.post(name: .septenaListSortChanged, object: nil)
  }

  /// Valid keys and values only; Manual is never stored.
  private static func sanitize(_ raw: [String: String]) -> [String: String] {
    raw.filter { key, value in
      !key.isEmpty && key.count <= 64 && value != ListSort.manual && ListSort.isValid(value)
    }
  }

  /// On write (spec §5): drop keys of projects and areas that no longer
  /// exist, then keep at most `maxEntries`. An empty structure read may be a
  /// failed read, so it prunes nothing (fail closed: keep the user's sorts).
  private static func pruned(_ raw: [String: String], keeping key: String) -> [String: String] {
    var out = sanitize(raw)
    let structure = StructureCache.snapshot(in: LocalStore.shared.container.mainContext)
    if !structure.areas.isEmpty || !structure.projects.isEmpty {
      let projectIDs = Set(structure.projects.map(\.id))
      let areaIDs = Set(structure.areas.map(\.id))
      out = out.filter { k, _ in
        if k.hasPrefix("project:") { return projectIDs.contains(String(k.dropFirst(8))) }
        if k.hasPrefix("area:") { return areaIDs.contains(String(k.dropFirst(5))) }
        return true
      }
    }
    if out.count > maxEntries {
      // Keep the list the user just set; drop the others in key order.
      let extra = out.keys.filter { $0 != key }.sorted().prefix(out.count - maxEntries)
      for k in extra { out.removeValue(forKey: k) }
    }
    return out
  }
}

/// The list in front, for the View ▸ Sort By menu: the shell that shows a
/// list sets it. The menu bar re-reads it through `revisionKey`, because a
/// `Commands` body re-evaluates on `@AppStorage`, not on a plain read.
@MainActor
enum ListSortFocus {
  /// Device-local, not a setting: only bumped to wake the menu bar.
  nonisolated static let revisionKey = "septena.lists.sortMenuRevision"

  static var filter: TaskFilter? {
    didSet {
      guard oldValue != filter else { return }
      bump()
    }
  }

  static func bump() {
    let ud = UserDefaults.standard
    ud.set(ud.integer(forKey: revisionKey) &+ 1, forKey: revisionKey)
  }
}
