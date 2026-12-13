import Foundation
import SwiftUI
import WatchKit
import WidgetKit

// The watch's state (docs/WATCH.md): the lists it shows, a disk cache so a
// cold launch draws at once, and a persisted queue of changes so a tap on
// the wrist never waits for the network and is never lost offline.
//
// Every change is applied to the screen first (optimistic), then queued. A
// removal (complete, tomorrow, remove from Today, cancel) waits out a short
// undo window before it is queued at all, so Undo never needs a server
// round trip.

/// One change made on the wrist, waiting to reach the backend.
struct WatchOp: Codable, Identifiable, Equatable {
  enum When: String, Codable, CaseIterable { case inbox, today, tomorrow }

  enum Action: Codable, Equatable {
    case complete(String)
    case moveToToday(String)
    case removeFromToday(String)
    case tomorrow(String)
    case cancel(String)
    case create(title: String, when: When)

    var taskID: String? {
      switch self {
      case .complete(let id), .moveToToday(let id), .removeFromToday(let id), .tomorrow(let id), .cancel(let id):
        return id
      case .create: return nil
      }
    }

    /// The `/v1/tasks/:id/:verb` verb.
    var verb: String? {
      switch self {
      case .complete: return "complete"
      case .moveToToday: return "today"
      case .removeFromToday: return "untoday"
      case .tomorrow: return "tomorrow"
      case .cancel: return "cancel"
      case .create: return nil
      }
    }

    /// True when the row leaves Today.
    var removesFromToday: Bool {
      switch self {
      case .complete, .removeFromToday, .tomorrow, .cancel: return true
      default: return false
      }
    }
  }

  var id = UUID()
  var action: Action
  var createdAt = Date()
  /// Local placeholder row id for a create, so the row shows until the
  /// server list carries the real one.
  var placeholderID: String?
}

enum WatchConnection: Equatable {
  /// No session yet: the phone hasn't handed one over.
  case notConnected
  case connected
}

@MainActor
@Observable
final class WatchStore {
  static let shared = WatchStore()

  // MARK: Shown state

  private(set) var today: WatchTaskList?
  private(set) var review: WatchTaskList?
  private(set) var upcoming: WatchTaskList?
  private(set) var repeating: WatchTaskList?
  private(set) var anytime: WatchTaskList?
  private(set) var logbook: WatchTaskList?
  private(set) var starred: WatchTaskList?
  private(set) var structure: WatchStructure?
  private(set) var containers: [String: WatchTaskList] = [:]
  private(set) var connection: WatchConnection = WatchAPI.hasSession ? .connected : .notConnected
  private(set) var isRefreshing = false
  /// The last list fetch failed. An empty list then offers Try Again instead of
  /// a spinner that never ends.
  private(set) var loadFailed = false
  private(set) var lastError: String?
  /// The server refused a change made on the wrist. Kept apart from
  /// `lastError`, which the refresh that follows every send clears.
  private(set) var refusedChange: String?
  /// What Today says above the list.
  var notice: String? { refusedChange ?? lastError }
  private(set) var lastSyncedAt: Date?
  private(set) var offline = false
  private(set) var queue: [WatchOp] = []
  /// The removal still inside its undo window.
  private(set) var undoable: Undoable?
  /// Synced from the iPhone's AppearancePreferences (`currentFruit.darkHex` / `checkDarkHex`).
  private(set) var accentHex: String = UserDefaults.standard.string(forKey: "septena.watch.accentHex") ?? "#0A84FF"
  private(set) var accentInkHex: String = UserDefaults.standard.string(forKey: "septena.watch.accentInkHex") ?? "#FFFFFF"

  var accentColor: Color { Color(watchHex: accentHex) ?? .accentColor }
  var accentInkColor: Color { Color(watchHex: accentInkHex) ?? .white }

  func adoptAccent(hex: String, inkHex: String?) {
    if hex != accentHex {
      accentHex = hex
      UserDefaults.standard.set(hex, forKey: "septena.watch.accentHex")
    }
    if let inkHex, inkHex != accentInkHex {
      accentInkHex = inkHex
      UserDefaults.standard.set(inkHex, forKey: "septena.watch.accentInkHex")
    }
  }

  /// Bumps when the phone's watch settings change, so views that read them
  /// redraw. The values live in UserDefaults under their registry storage
  /// keys, so a cold launch draws with the last ones the phone sent.
  private(set) var settingsRevision = 0
  private static let settingsPayloadKey = "septena.watch.settingsPayload"

  /// Takes the phone's `WatchLink.contextSettingsKey` payload. A key the phone
  /// does not send goes back to the registry default.
  func adoptSettings(_ payload: Data) {
    let defaults = UserDefaults.standard
    guard !WatchLink.sameSettings(payload, defaults.data(forKey: Self.settingsPayloadKey)),
          let values = WatchLink.settings(from: payload) else { return }
    for key in RegistrySettings.watchStorageKeys {
      if let value = values[key] { defaults.set(value, forKey: key) } else { defaults.removeObject(forKey: key) }
    }
    defaults.set(payload, forKey: Self.settingsPayloadKey)
    settingsRevision &+= 1
  }

  /// Group Today by List, as the phone has it.
  var todayGroupByList: Bool {
    _ = settingsRevision
    return UserDefaults.standard.object(forKey: RegistrySettings.StorageKey.todayGroupByList) as? Bool
      ?? RegistrySettings.Defaults.todayGroupByList
  }

  /// Task title lines, as the phone has them.
  var taskTitleLines: Int {
    _ = settingsRevision
    let lines = UserDefaults.standard.object(forKey: RegistrySettings.StorageKey.tasksTitleLines) as? Int
      ?? RegistrySettings.Defaults.tasksTitleLines
    let allowed = (RegistrySettings.optionsByKey["tasksTitleLines"] ?? []).compactMap { Int($0.value) }
    return allowed.contains(lines) ? lines : RegistrySettings.Defaults.tasksTitleLines
  }

  /// Also on disk (`undoable.json`) while the window is open: watchOS
  /// suspends the app when the wrist drops.
  struct Undoable: Codable, Equatable {
    let op: WatchOp
    let task: WatchTask
    let message: String
    let deadline: Date
  }

  private static let undoWindow: TimeInterval = 3.5
  /// The longest a sent completion stays hidden while the server still lists
  /// it, so a task reopened on another device comes back.
  private static let sentCompletionHold: TimeInterval = 60

  #if DEBUG
  /// Simulator / screenshot mode: fixed rows, nothing leaves the watch.
  var sampleMode: Bool = UserDefaults.standard.bool(forKey: "septena.watch.sampleMode") {
    didSet {
      UserDefaults.standard.set(sampleMode, forKey: "septena.watch.sampleMode")
      today = nil; upcoming = nil; anytime = nil
      loadCache()
      refresh(.today)
    }
  }
  #else
  let sampleMode = false
  #endif

  // MARK: Derived

  /// Today with every queued / undoable change applied on top.
  var todayRows: [WatchTask] { overlay(today?.tasks ?? [], view: .today) }
  var reviewRows: [WatchTask] { overlay(review?.tasks ?? [], view: .review) }
  var upcomingRows: [WatchTask] { overlay(upcoming?.tasks ?? [], view: .upcoming) }
  var repeatingRows: [WatchTask] { overlay(repeating?.tasks ?? [], view: .repeating) }
  var anytimeRows: [WatchTask] { overlay(anytime?.tasks ?? [], view: .anytime) }
  var logbookRows: [WatchTask] { logbook?.tasks ?? [] }
  var starredRows: [WatchTask] { overlay(starred?.tasks ?? [], view: .starred) }
  func containerRows(key: String) -> [WatchTask] { overlay(containers[key]?.tasks ?? [], view: .repeating) }
  var todayDay: String { today?.today ?? WatchDay.string(from: .now) }

  private var undoTask: Task<Void, Never>?
  private var flushTask: Task<Void, Never>?
  /// The one send loop running now, so an op is never sent twice at once.
  private var sendTask: Task<Void, Never>?
  /// Completions the server took, by task id, until a fetch stops listing them.
  private var sentCompletions: [String: Date] = [:]
  private var placeholders: [String: WatchTask] = [:]

  private init() {
    queue = Self.read([WatchOp].self, "queue.json") ?? []
    for op in queue {
      if case .create(let title, let when) = op.action, let pid = op.placeholderID, when != .tomorrow {
        placeholders[pid] = WatchTask(id: pid, title: title, inbox: true)
      }
    }
    loadCache()
    restoreUndoable()
  }

  /// A removal the last run left inside its undo window: queue it when the
  /// window has passed, else open the window again for the rest of it.
  private func restoreUndoable() {
    guard let u = Self.read(Undoable.self, "undoable.json") else { return }
    guard !queue.contains(where: { $0.id == u.op.id }) else {
      Self.remove("undoable.json")
      return
    }
    undoable = u
    let remaining = u.deadline.timeIntervalSinceNow
    if remaining > 0 { startUndoTimer(remaining) } else { commitUndoable() }
  }

  // MARK: - Loading

  private func loadCache() {
    if sampleMode {
      today = .sample
      upcoming = WatchTaskList(view: .upcoming, today: WatchTaskList.sample.today, total: 2, tasks: [
        WatchTask(id: "u1", title: "Dentist", scheduled: "2026-11-23", area: "Health"),
        WatchTask(id: "u2", title: "Send invoice", deadline: "2026-11-25", project: "Envisioning"),
      ])
      anytime = WatchTaskList(view: .anytime, today: WatchTaskList.sample.today, total: 1, tasks: [
        WatchTask(id: "a1", title: "Read the bitter lesson again", area: "Envisioning"),
      ])
      return
    }
    today = Self.read(WatchTaskList.self, "today.json")
    upcoming = Self.read(WatchTaskList.self, "upcoming.json")
    repeating = Self.read(WatchTaskList.self, "repeating.json")
    anytime = Self.read(WatchTaskList.self, "anytime.json")
    logbook = Self.read(WatchTaskList.self, "logbook.json")
    structure = Self.read(WatchStructure.self, "structure.json")
    lastSyncedAt = today?.fetchedAt
  }

  func refreshStructure() async {
    guard !sampleMode else { return }
    guard WatchAPI.hasSession else { return }
    do {
      let s = try await WatchAPI.shared.lists()
      structure = s
      Self.write(s, "structure.json")
      offline = false
    } catch let error as WatchAPIError {
      handle(error)
      noteLoadFailed()
    } catch {
      noteLoadFailed()
    }
  }

  func refreshContainer(area: String? = nil, project: String? = nil) async {
    guard !sampleMode else { return }
    guard WatchAPI.hasSession else {
      connection = .notConnected
      WatchPhoneLink.shared.requestSession()
      return
    }
    loadFailed = false
    let key = project.map { "project:\($0)" } ?? area.map { "area:\($0)" } ?? ""
    guard !key.isEmpty else { return }
    await flush()
    do {
      let list = try await WatchAPI.shared.list(area: area, project: project)
      containers[key] = list
      offline = false
    } catch let error as WatchAPIError {
      handle(error)
      noteLoadFailed()
    } catch {
      noteLoadFailed()
    }
  }

  /// Fetches a view. Silent: the cached rows stay on screen meanwhile.
  func refresh(_ view: WatchTaskList.View = .today) {
    Task { await refreshNow(view) }
  }

  func refreshNow(_ view: WatchTaskList.View = .today) async {
    guard !sampleMode else { return }
    guard WatchAPI.hasSession else {
      connection = .notConnected
      WatchPhoneLink.shared.requestSession()
      return
    }
    loadFailed = false
    await flush()
    isRefreshing = true
    defer { isRefreshing = false }
    do {
      let list = try await WatchAPI.shared.list(view)
      if view == .today { releaseSentCompletions(listed: list) }
      apply(list)
      connection = .connected
      offline = false
      lastError = nil
      if view == .today {
        Task { await self.refreshStructure() }
        // The complication's own session (widget push, spec §5.2). A no-op
        // once it exists.
        Task {
          if await WatchAPI.shared.mintWidgetSessionIfNeeded() { WidgetCenter.shared.reloadAllTimelines() }
        }
      }
    } catch let error as WatchAPIError {
      handle(error)
      noteLoadFailed()
    } catch {
      noteLoadFailed()
    }
  }

  /// A fetch cancelled because its screen closed is not a failure.
  private func noteLoadFailed() {
    if !Task.isCancelled { loadFailed = true }
  }

  private func apply(_ list: WatchTaskList) {
    switch list.view {
    case .today:
      var list = list
      // The phone's snapshot carries no done count: keep the day's last one.
      if list.doneToday == nil, let previous = today, previous.today == list.today {
        list.doneToday = previous.doneToday
      }
      // Nor an accent: keep the last one the server sent.
      if list.accent == nil { list.accent = today?.accent }
      today = list
      lastSyncedAt = list.fetchedAt
      // A placeholder whose create already landed is now a real row.
      if queue.allSatisfy({ if case .create = $0.action { return false } else { return true } }) {
        placeholders.removeAll()
      }
      Self.write(list, "today.json")
      updateComplication()
    case .upcoming:
      upcoming = list
      Self.write(list, "upcoming.json")
    case .repeating:
      repeating = list
      Self.write(list, "repeating.json")
    case .anytime:
      anytime = list
      Self.write(list, "anytime.json")
    case .completed:
      logbook = list
      Self.write(list, "logbook.json")
    case .review:
      review = list
    case .starred:
      starred = list
    case .inbox:
      break
    }
  }

  private func releaseSentCompletions(listed list: WatchTaskList) {
    let ids = Set(list.tasks.map(\.id))
    sentCompletions = sentCompletions.filter {
      ids.contains($0.key) && Date.now.timeIntervalSince($0.value) < Self.sentCompletionHold
    }
  }

  /// The phone's application context: newer than the cache, older than a
  /// fetch the watch made itself a moment ago.
  func adoptPhoneSnapshot(_ list: WatchTaskList) {
    guard !sampleMode else { return }
    if let mine = today?.fetchedAt, let theirs = list.fetchedAt, mine > theirs { return }
    apply(list)
  }

  // MARK: - Session

  func adopt(_ handoff: WatchSessionHandoff) async {
    await WatchAPI.shared.adopt(handoff)
    connection = .connected
    lastError = nil
    await refreshNow(.today)
  }

  func signedOutOnPhone() async {
    await WatchAPI.shared.signOut()
    connection = .notConnected
    today = nil; upcoming = nil; anytime = nil
    queue = []; placeholders = [:]
    undoTask?.cancel()
    undoable = nil
    sentCompletions = [:]
    refusedChange = nil
    Self.remove("undoable.json")
    Self.write(queue, "queue.json")
    for name in ["today.json", "upcoming.json", "anytime.json"] { Self.remove(name) }
    updateComplication()
  }

  // MARK: - Changes

  func complete(_ task: WatchTask) {
    WKInterfaceDevice.current().play(.success)
    removeWithUndo(task, .complete(task.id), message: String(localized: "Completed"))
  }

  func tomorrow(_ task: WatchTask) {
    WKInterfaceDevice.current().play(.click)
    removeWithUndo(task, .tomorrow(task.id), message: String(localized: "Moved to Tomorrow"))
  }

  func removeFromToday(_ task: WatchTask) {
    WKInterfaceDevice.current().play(.click)
    removeWithUndo(task, .removeFromToday(task.id), message: String(localized: "Removed from Today"))
  }

  func cancel(_ task: WatchTask) {
    WKInterfaceDevice.current().play(.click)
    removeWithUndo(task, .cancel(task.id), message: String(localized: "Task cancelled"))
  }

  func moveToToday(_ task: WatchTask) {
    WKInterfaceDevice.current().play(.success)
    refusedChange = nil
    enqueue(WatchOp(action: .moveToToday(task.id)))
    // Show it on Today at once, at the end, until the next fetch orders it.
    if var list = today, !list.tasks.contains(where: { $0.id == task.id }) {
      list.tasks.append(task)
      list.total += 1
      today = list
      updateComplication()
    }
  }

  func create(title: String, when: WatchOp.When) {
    // The title ceiling (ADR 0092): cut before it is queued, never refused.
    let trimmed = EntityTextLimit.title(title.trimmingCharacters(in: .whitespacesAndNewlines))
    guard !trimmed.isEmpty else { return }
    WKInterfaceDevice.current().play(.success)
    let pid = "local-\(UUID().uuidString.prefix(8))"
    if when != .tomorrow {
      // A watch capture lands in Today's Inbox section (unfiled), same as
      // the phone draws it.
      placeholders[pid] = WatchTask(id: pid, title: trimmed, inbox: true)
    }
    refusedChange = nil
    enqueue(WatchOp(action: .create(title: trimmed, when: when), placeholderID: pid))
    updateComplication()
  }

  func undo() {
    guard undoable != nil else { return }
    undoTask?.cancel()
    undoable = nil
    Self.remove("undoable.json")
    WKInterfaceDevice.current().play(.retry)
    updateComplication()
  }

  private func removeWithUndo(_ task: WatchTask, _ action: WatchOp.Action, message: String) {
    // A second removal inside the window commits the first at once.
    commitUndoable()
    refusedChange = nil
    let u = Undoable(op: WatchOp(action: action), task: task, message: message,
                     deadline: .now.addingTimeInterval(Self.undoWindow))
    undoable = u
    if !sampleMode { Self.write(u, "undoable.json") }
    updateComplication()
    startUndoTimer(Self.undoWindow)
  }

  private func startUndoTimer(_ seconds: TimeInterval) {
    undoTask = Task { @MainActor in
      try? await Task.sleep(for: .seconds(seconds))
      guard !Task.isCancelled else { return }
      self.commitUndoable()
    }
  }

  /// The app is leaving the screen: end the undo window now and send, holding
  /// the process awake while the request runs.
  func commitPending() {
    commitUndoable()
    guard !queue.isEmpty else { return }
    let done = DispatchSemaphore(value: 0)
    ProcessInfo.processInfo.performExpiringActivity(withReason: "Send task changes") { @Sendable expired in
      // The activity lasts as long as this block runs. A second call with
      // `expired` releases it; what is unsent stays in the queue.
      guard !expired else {
        done.signal()
        return
      }
      Task { @MainActor in
        await WatchStore.shared.flush()
        done.signal()
      }
      done.wait()
    }
  }

  func dismissNotice() {
    refusedChange = nil
    lastError = nil
  }

  private func commitUndoable() {
    undoTask?.cancel()
    guard let u = undoable else { return }
    undoable = nil
    enqueue(u.op)
    // After the queue is on disk, so the change is never in neither file.
    Self.remove("undoable.json")
  }

  private func enqueue(_ op: WatchOp) {
    if sampleMode {
      applyLocally(op)
      return
    }
    queue.append(op)
    Self.write(queue, "queue.json")
    scheduleFlush()
  }

  /// Sample mode: make the change stick in the fixed rows.
  private func applyLocally(_ op: WatchOp) {
    if let pid = op.placeholderID, let row = placeholders.removeValue(forKey: pid) {
      today?.tasks.insert(row, at: 0)
    }
    guard let id = op.action.taskID else { return }
    if case .complete = op.action, today?.tasks.contains(where: { $0.id == id }) == true {
      today?.doneToday = (today?.doneToday ?? 0) + 1
    }
    if op.action.removesFromToday { today?.tasks.removeAll { $0.id == id } }
    upcoming?.tasks.removeAll { $0.id == id }
    anytime?.tasks.removeAll { $0.id == id }
  }

  private func scheduleFlush() {
    flushTask?.cancel()
    flushTask = Task { @MainActor in
      await self.flush()
      // One quiet refresh after a burst of changes, so ordering and any
      // spawned repeat show up.
      try? await Task.sleep(for: .seconds(1.5))
      guard !Task.isCancelled else { return }
      await self.refreshNow(.today)
      WatchPhoneLink.shared.notifyChanged()
    }
  }

  /// Sends queued changes in order. Stops at the first retryable failure.
  func flush() async {
    if let sendTask {
      await sendTask.value
      return
    }
    let task = Task { @MainActor in
      await self.sendQueue()
      self.sendTask = nil
    }
    sendTask = task
    await task.value
  }

  private func sendQueue() async {
    while let op = queue.first {
      do {
        try await WatchAPI.shared.send(op)
        if case .complete(let id) = op.action { sentCompletions[id] = .now }
        drop(op)
      } catch let error as WatchAPIError {
        switch error {
        case .notFound:
          drop(op)
          refuse(RegistrySurfaces.watchTaskGoneLabel)
        case .rejected(let why):
          drop(op)
          refuse(why)
        default:
          handle(error)
          return
        }
      } catch {
        return
      }
    }
  }

  private func refuse(_ why: String) {
    lastError = why
    refusedChange = why
    WKInterfaceDevice.current().play(.failure)
    updateComplication()
  }

  private func drop(_ op: WatchOp) {
    queue.removeAll { $0.id == op.id }
    Self.write(queue, "queue.json")
  }

  private func handle(_ error: WatchAPIError) {
    switch error {
    case .notConnected:
      connection = .notConnected
      WatchPhoneLink.shared.requestSession()
    case .network:
      offline = true
    case .server(let code):
      lastError = String(localized: "Server error \(code)")
    case .rejected(let why):
      lastError = why
    case .badResponse:
      lastError = String(localized: "Unexpected reply from the server")
    case .notFound:
      break
    }
  }

  // MARK: - Overlay

  /// Changes the server's lists may not show yet: queued, inside the undo
  /// window, or a completion just sent.
  private var pendingActions: [WatchOp.Action] {
    var pending = queue.map(\.action)
    if let u = undoable { pending.append(u.op.action) }
    pending.append(contentsOf: sentCompletions.keys.map { .complete($0) })
    return pending
  }

  private func overlay(_ rows: [WatchTask], view: WatchTaskList.View) -> [WatchTask] {
    var hidden = Set<String>()
    for action in pendingActions {
      guard let id = action.taskID else { continue }
      switch view {
      case .today:
        if action.removesFromToday { hidden.insert(id) }
      case .upcoming:
        // Tomorrow keeps a row in Upcoming (it only changes day).
        if action != .tomorrow(id) { hidden.insert(id) }
      case .anytime, .inbox:
        hidden.insert(id)
      case .repeating, .starred, .review:
        if case .complete = action { hidden.insert(id) }
        if case .cancel = action { hidden.insert(id) }
      case .completed:
        break
      }
    }
    var out = rows.filter { !hidden.contains($0.id) }
    if view == .today {
      let fresh = placeholders.values.filter { p in !out.contains { $0.title == p.title && $0.isInbox } }
      out.insert(contentsOf: fresh.sorted { $0.id < $1.id }, at: 0)
    }
    return out
  }

  // MARK: - Complication

  private func updateComplication() {
    let rows = todayRows
    // Server count plus completes the server's list does not show yet.
    let todayIDs = Set(today?.tasks.map(\.id) ?? [])
    let pendingDone = pendingActions.filter { action in
      if case .complete(let id) = action { return todayIDs.contains(id) }
      return false
    }.count
    let next = TasksTodayComplicationData.nextTimed(rows.map { ($0.title, $0.startTime) }, day: todayDay)
    TasksTodayComplicationData(
      remaining: rows.count,
      done: (today?.doneToday ?? 0) + pendingDone,
      firstTitle: rows.first?.title,
      secondTitle: rows.dropFirst().first?.title,
      day: todayDay,
      connected: connection == .connected || sampleMode,
      updatedAt: .now,
      appWrittenAt: .now,
      accentId: today?.accent?.id,
      nextTimedTitle: next?.title,
      nextTimedStart: next?.start
    ).save()
    // Every complication: the symbol wears the accent too.
    WidgetCenter.shared.reloadAllTimelines()
  }

  // MARK: - Disk

  private static var directory: URL? {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
      .appendingPathComponent("Watch", isDirectory: true)
  }

  private static func read<T: Decodable>(_ type: T.Type, _ name: String) -> T? {
    guard let url = directory?.appendingPathComponent(name),
          let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder.watchWire.decode(type, from: data)
  }

  private static func write<T: Encodable>(_ value: T, _ name: String) {
    guard let dir = directory, let data = try? JSONEncoder.watchWire.encode(value) else { return }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try? data.write(to: dir.appendingPathComponent(name), options: .atomic)
  }

  private static func remove(_ name: String) {
    guard let url = directory?.appendingPathComponent(name) else { return }
    try? FileManager.default.removeItem(at: url)
  }
}

/// YYYY-MM-DD in the watch's zone, the wire's day format.
enum WatchDay {
  private static let formatter: DateFormatter = {
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd"
    f.locale = Locale(identifier: "en_US_POSIX")
    return f
  }()

  static func string(from date: Date) -> String { formatter.string(from: date) }
  static func date(from ymd: String) -> Date? { formatter.date(from: ymd) }
}
