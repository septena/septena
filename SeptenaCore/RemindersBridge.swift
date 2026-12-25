import Foundation
import EventKit
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

// Bridge to Apple Reminders. Lets the user nominate one Reminders list as
// Septena's "inbox source"; pending reminders from that list surface in the
// Septena Inbox as task-style rows and can be imported with one tap. Import
// leaves the original in Reminders unless the user turns on "Remove from
// Reminders after import". A kept reminder is remembered by id, so it does
// not come back to the Inbox.

@MainActor
@Observable
final class RemindersBridge {
  static let shared = RemindersBridge()

  let store = EKEventStore()

  private init() {
    refreshAccess()
  }

  // MARK: - Auth

  enum Access {
    case granted        // .fullAccess (or legacy .authorized)
    case writeOnly      // can write but not read — useless for import
    case denied
    case notDetermined
  }

  /// Observable permission snapshot. EventKit's class-level authorization
  /// query does not participate in SwiftUI observation on its own, so pages
  /// must read this value rather than querying EventKit directly.
  private(set) var access: Access = .notDetermined

  private static func currentAccess() -> Access {
    let status = EKEventStore.authorizationStatus(for: .reminder)
    if #available(iOS 17.0, macOS 14.0, *) {
      switch status {
      case .fullAccess: return .granted
      case .writeOnly:  return .writeOnly
      case .denied, .restricted: return .denied
      case .notDetermined: return .notDetermined
      @unknown default: return .denied
      }
    } else {
      switch status {
      case .authorized: return .granted
      case .denied, .restricted: return .denied
      case .notDetermined: return .notDetermined
      // .fullAccess / .writeOnly exist on the enum but only get returned on
      // iOS 17+ / macOS 14+. Handle them so the switch is exhaustive on older
      // SDKs too.
      default: return .denied
      }
    }
  }

  /// Re-check after a system permission sheet or a trip through Settings.
  /// Publishing the new value keeps both the detail page and its parent
  /// integration row honest without requiring navigation to be recreated.
  func refreshAccess() {
    access = Self.currentAccess()
  }

  func requestAccess() async -> Bool {
    do {
      let granted: Bool
      if #available(iOS 17.0, macOS 14.0, *) {
        granted = try await store.requestFullAccessToReminders()
      } else {
        granted = try await store.requestAccess(to: .reminder)
      }
      // The request result is the authoritative immediate answer. EventKit's
      // process-wide status can lag a run-loop turn behind the completion, so
      // publishing it directly prevents the settings page looking unchanged.
      access = granted ? .granted : Self.currentAccess()
      return access == .granted
    } catch {
      refreshAccess()
      return false
    }
  }

  // MARK: - Source list (which Reminders list mirrors into the Inbox)

  private static let sourceKey = "septena.reminders.sourceListID"

  /// Mirrors UserDefaults so @Observable can track changes. Initialized once
  /// on construction; the setter persists.
  var sourceListID: String? = UserDefaults.standard.string(forKey: sourceKey) {
    didSet {
      if let v = sourceListID { UserDefaults.standard.set(v, forKey: Self.sourceKey) }
      else                    { UserDefaults.standard.removeObject(forKey: Self.sourceKey) }
    }
  }

  /// The list the Inbox band imports from. Nil while two-way sync owns the
  /// same list (`RemindersSync`): its reminders already arrive as tasks, so
  /// the band would show each one twice.
  func sourceList() -> EKCalendar? {
    guard let id = sourceListID, !RemindersSync.shared.isSynced(listID: id) else { return nil }
    return store.calendar(withIdentifier: id)
  }

  // MARK: - Auto-import

  private static let autoImportKey = "septena.reminders.autoImport"
  private static let logKey        = "septena.reminders.autoImportLog"
  private static let logCap        = 20

  /// When true, any pending reminder in the source list is imported as a
  /// Septena task without user action (and removed from Reminders when
  /// `removeAfterImport` is on). Triggered
  /// on app launch and whenever the EventKit store changes.
  var autoImport: Bool = UserDefaults.standard.bool(forKey: autoImportKey) {
    didSet {
      UserDefaults.standard.set(autoImport, forKey: Self.autoImportKey)
      // Turning the switch on imports what waits now, not at the next launch.
      if autoImport { RemindersAutoImporter.shared.schedulePass(after: .zero) }
    }
  }

  // MARK: - After import

  private static let removeKey   = "septena.reminders.removeAfterImport"
  private static let importedKey = "septena.reminders.importedIDs"

  /// Off by default: an import never changes another app's data unless the
  /// user asks for it here.
  var removeAfterImport: Bool = UserDefaults.standard.bool(forKey: removeKey) {
    didSet { UserDefaults.standard.set(removeAfterImport, forKey: Self.removeKey) }
  }

  /// Ids of reminders imported and kept in Reminders. `pendingReminders`
  /// leaves them out, which is the dedupe when the original stays.
  @ObservationIgnored private var importedIDs: Set<String> =
    Set(UserDefaults.standard.stringArray(forKey: importedKey) ?? [])

  /// The one step after reminders became tasks: remove them from Reminders,
  /// or remember them so they do not show again.
  func finishImport(_ reminders: [EKReminder]) throws {
    guard !reminders.isEmpty else { return }
    if removeAfterImport {
      try delete(reminders)
    } else {
      for r in reminders { importedIDs.insert(r.calendarItemIdentifier) }
      saveImportedIDs()
    }
  }

  // MARK: - Ignore

  private static let ignoredKey = "septena.reminders.ignoredIDs"

  /// Ids of reminders the user ignored. They stay in Reminders and Septena
  /// does not show or import them. Per device, like `importedIDs`.
  @ObservationIgnored private var ignoredIDs: Set<String> =
    Set(UserDefaults.standard.stringArray(forKey: ignoredKey) ?? [])

  /// Hide a reminder, or show it again (Undo). The change notification makes
  /// every mounted reminders list read again.
  func setIgnored(_ ignored: Bool, id: String) {
    if ignored { ignoredIDs.insert(id) } else { ignoredIDs.remove(id) }
    UserDefaults.standard.set(Array(ignoredIDs), forKey: Self.ignoredKey)
    NotificationCenter.default.post(name: .EKEventStoreChanged, object: store)
  }

  /// True for a reminder the one-way import took and kept, or that the
  /// person ignored. Two-way sync never imports it again: its task exists
  /// with no link, so a second import would duplicate it.
  func wasImportedOrIgnored(_ id: String) -> Bool {
    importedIDs.contains(id) || ignoredIDs.contains(id)
  }

  private func saveImportedIDs() {
    UserDefaults.standard.set(Array(importedIDs), forKey: Self.importedKey)
  }

  /// Most recent auto-imports, newest first, capped at `logCap`. Surfaced in
  /// Settings so the user can confirm what got pulled in (and removed from
  /// Reminders) without diving into Console logs.
  var recentImports: [AutoImportLogEntry] = {
    guard let data = UserDefaults.standard.data(forKey: logKey),
          let decoded = try? JSONDecoder().decode([AutoImportLogEntry].self, from: data)
    else { return [] }
    return decoded
  }() {
    didSet {
      if let data = try? JSONEncoder().encode(recentImports) {
        UserDefaults.standard.set(data, forKey: Self.logKey)
      }
    }
  }

  /// Reentrancy guard — EventKit can fire change notifications mid-import.
  @ObservationIgnored private var autoImporting = false

  /// One pass: fetch pending from the source list, create a Septena task per
  /// item, delete the original on success, append to the log. No-op unless
  /// the toggle is on, access is granted, and a source list is nominated.
  /// `create` returns false for a reminder another device imported already: it
  /// is finished here too, but it is no new import for the log. `ready` runs
  /// only when a reminder waits; false leaves them for a later pass.
  func runAutoImport(ready: () async -> Bool,
                     using create: (ImportedReminder) async throws -> Bool) async {
    guard autoImport, access == .granted, let cal = sourceList(), !autoImporting else { return }
    autoImporting = true
    defer { autoImporting = false }

    let pending = await pendingReminders(in: cal)
    guard !pending.isEmpty, await ready() else { return }

    var imported: [EKReminder] = []
    var entries: [AutoImportLogEntry] = []
    for r in pending {
      let view = ImportedReminder(r)
      let title = view.title
      do {
        let isNew = try await create(view)
        imported.append(r)
        guard isNew else { continue }
        entries.append(AutoImportLogEntry(title: title, importedAt: Date(), succeeded: true))
      } catch {
        entries.append(AutoImportLogEntry(title: title, importedAt: Date(),
                                          succeeded: false,
                                          error: error.localizedDescription))
      }
    }
    // Finishing (remove or remember) is what makes dedupe work: a reminder
    // that imports but is not finished re-imports on the next pass. So a
    // failure is surfaced in the log, never swallowed.
    if !imported.isEmpty {
      do {
        try finishImport(imported)
      } catch {
        SeptenaLog.error("Reminders auto-import delete", error)
        let n = imported.count
        entries.append(AutoImportLogEntry(
          title: "Couldn’t remove \(n) imported reminder\(n == 1 ? "" : "s") from Reminders",
          importedAt: Date(),
          succeeded: false,
          error: error.localizedDescription))
      }
    }
    if !entries.isEmpty {
      // Newest first; trim to cap.
      recentImports = Array((entries.reversed() + recentImports).prefix(Self.logCap))
    }
  }

  // MARK: - Read

  func reminderLists() -> [EKCalendar] {
    store.calendars(for: .reminder)
      .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
  }

  /// Hard ceiling on a single `fetchReminders` call. EventKit's completion
  /// handler is not contractually guaranteed to fire, so we bound the wait and
  /// cancel the request rather than leak a suspended task forever.
  private static let fetchTimeout: Duration = .seconds(10)

  /// Incomplete reminders from `calendar` not imported or ignored before, in the order Reminders returns them.
  /// Uses `predicateForReminders(in:)` and filters in-process — the
  /// `predicateForIncompleteReminders(withDueDateStarting:ending:…)` variant
  /// inconsistently drops items without a due date across OS versions.
  ///
  /// `fetchReminders` is an old-style callback API with no error channel and no
  /// guaranteed completion. We resume exactly once — whichever fires first, the
  /// EventKit callback or a timeout that cancels the in-flight request — so a
  /// store that never calls back can't strand this continuation.
  func pendingReminders(in calendar: EKCalendar) async -> [EKReminder] {
    let predicate = store.predicateForReminders(in: [calendar])
    let hidden = importedIDs.union(ignoredIDs)
    return await withCheckedContinuation { cont in
      let resume = ResumeOnce()
      let request = store.fetchReminders(matching: predicate) { results in
        guard resume.claim() else { return }
        cont.resume(returning: (results ?? []).filter {
          !$0.isCompleted && !hidden.contains($0.calendarItemIdentifier)
        })
      }
      Task { [store, request] in
        try? await Task.sleep(for: Self.fetchTimeout)
        guard resume.claim() else { return }
        store.cancelFetchRequest(request)
        SeptenaLog.error("Reminders fetch timed out",
                         RemindersError.fetchTimedOut)
        cont.resume(returning: [])
      }
    }
  }

  /// Every reminder in `calendars`, completed ones included. Nil when the
  /// fetch timed out or EventKit gave no array: two-way sync must never read
  /// a failed fetch as "the list is empty", or it would move every linked
  /// task to the trash.
  func allReminders(in calendars: [EKCalendar]) async -> [EKReminder]? {
    guard !calendars.isEmpty else { return [] }
    let predicate = store.predicateForReminders(in: calendars)
    return await withCheckedContinuation { cont in
      let resume = ResumeOnce()
      let request = store.fetchReminders(matching: predicate) { results in
        guard resume.claim() else { return }
        cont.resume(returning: results)
      }
      Task { [store, request] in
        try? await Task.sleep(for: Self.fetchTimeout)
        guard resume.claim() else { return }
        store.cancelFetchRequest(request)
        SeptenaLog.error("Reminders sync fetch timed out", RemindersError.fetchTimedOut)
        cont.resume(returning: nil)
      }
    }
  }

  // MARK: - Delete

  /// Batch-remove the given reminders and commit once.
  func delete(_ reminders: [EKReminder]) throws {
    for r in reminders {
      try store.remove(r, commit: false)
    }
    try store.commit()
  }
}

// MARK: - Single-resume latch

/// Thread-safe one-shot guard. `claim()` returns true to exactly one caller;
/// every later caller gets false. Used to race a callback against a timeout
/// without ever resuming a continuation twice. The callback and the timeout
/// task run on different executors, so the latch must be lock-backed.
private final class ResumeOnce: @unchecked Sendable {
  private let lock = NSLock()
  private var claimed = false
  func claim() -> Bool {
    lock.lock(); defer { lock.unlock() }
    if claimed { return false }
    claimed = true
    return true
  }
}

enum RemindersError: Error {
  case fetchTimedOut
}

// MARK: - View-model snapshot

struct ImportedReminder: Identifiable, Hashable {
  let id: String              // EKReminder.calendarItemIdentifier
  /// The id every device sees for this reminder (`calendarItemExternalIdentifier`).
  let externalID: String?
  let title: String
  let notes: String?
  let dueDate: Date?

  static func == (lhs: ImportedReminder, rhs: ImportedReminder) -> Bool { lhs.id == rhs.id }
  func hash(into hasher: inout Hasher) { hasher.combine(id) }

  init(_ r: EKReminder) {
    self.id = r.calendarItemIdentifier
    self.externalID = r.calendarItemExternalIdentifier
    self.title = r.title ?? "Untitled"
    self.notes = r.notes
    self.dueDate = r.dueDateComponents?.date
  }
}

// MARK: - Auto-import log

struct AutoImportLogEntry: Codable, Identifiable, Hashable {
  let id: UUID
  let title: String
  let importedAt: Date
  let succeeded: Bool
  let error: String?

  init(id: UUID = UUID(), title: String, importedAt: Date,
       succeeded: Bool, error: String? = nil) {
    self.id = id
    self.title = title
    self.importedAt = importedAt
    self.succeeded = succeeded
    self.error = error
  }
}

// MARK: - Auto-import owner

/// The one caller of `RemindersBridge.runAutoImport`. Started once at launch
/// (after the first pull, like `RemindersSync`), it runs a pass at once, on
/// every `.EKEventStoreChanged` (debounced) and when the app becomes active.
/// Both shells share it: it lives here, not in a list view. The import is not
/// a user gesture, so it records no undo (AGENTS.md).
@MainActor
final class RemindersAutoImporter {
  static let shared = RemindersAutoImporter()

  private let bridge = RemindersBridge.shared
  private var started = false
  private var observers: [NSObjectProtocol] = []
  private var pending: Task<Void, Never>?
  private var running = false
  private var rerun = false

  private init() {}

  func start() {
    guard !started else { return }
    started = true
    var names: [Notification.Name] = [.EKEventStoreChanged]
    #if os(iOS)
    names.append(UIApplication.didBecomeActiveNotification)
    #elseif os(macOS)
    names.append(NSApplication.didBecomeActiveNotification)
    #endif
    for name in names {
      observers.append(NotificationCenter.default.addObserver(
        forName: name, object: nil, queue: .main
      ) { _ in
        MainActor.assumeIsolated { RemindersAutoImporter.shared.schedulePass() }
      })
    }
    schedulePass(after: .zero)
  }

  func schedulePass(after delay: Duration = .seconds(2)) {
    guard started || delay == .zero else { return }
    pending?.cancel()
    pending = Task { @MainActor [weak self] in
      try? await Task.sleep(for: delay)
      guard !Task.isCancelled else { return }
      await self?.runPass()
    }
  }

  private func runPass() async {
    if running { rerun = true; return }
    guard bridge.autoImport, !DemoSeedMode.isOn else { return }
    running = true
    defer { running = false }
    repeat {
      rerun = false
      let mutator = SeptenaServices.shared.taskMutator
      await bridge.runAutoImport(ready: { await self.upToDate() }) { reminder in
        // A reminder's date is a plan, not a promise: it becomes When, as in the
        // two-way sync (`RemindersSync`), never a deadline (#1666).
        mutator.importReminder(externalID: reminder.externalID, title: reminder.title,
                               scheduled: reminder.dueDate, notes: reminder.notes).created != nil
      }
    } while rerun
  }

  /// A Mac that wakes reads Reminders before it has the tasks the phone made
  /// from them. An import then writes the reminder's first text and open state
  /// over the phone's edits. So a signed-in device syncs first, and waits when
  /// it cannot. A device without an account has only its own tasks.
  private func upToDate() async -> Bool {
    let engine = TaskSyncEngine.shared
    guard engine.signedIn else { return true }
    if await engine.syncNowAndConfirm() { return true }
    schedulePass(after: .seconds(60))
    return false
  }
}
