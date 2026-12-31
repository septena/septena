import Foundation
import CoreGraphics
import EventKit
import SwiftUI

// Mirrors RemindersBridge: shared EKEventStore, auth state, and a
// fetch helper for the next N days of events across all calendars.
// Read-only — Septena doesn't write events.

@MainActor
@Observable
final class CalendarBridge {
  static let shared = CalendarBridge()

  let store = EKEventStore()

  @ObservationIgnored private var storeChangeObserver: NSObjectProtocol?
  @ObservationIgnored private var dayEventsCache: [Date: (fetchedAt: Date, events: [EKEvent])] = [:]
  @ObservationIgnored private var upcomingEventsCache: [Int: (fetchedAt: Date, events: [EKEvent])] = [:]
  /// Short TTL as a safety net alongside `.EKEventStoreChanged` invalidation.
  @ObservationIgnored private static let cacheTTL: TimeInterval = 30

  private init() {
    refreshAccess()
    storeChangeObserver = NotificationCenter.default.addObserver(
      forName: .EKEventStoreChanged,
      object: store,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.invalidateCache()
      }
    }
  }

  func invalidateCache() {
    dayEventsCache.removeAll(keepingCapacity: true)
    upcomingEventsCache.removeAll(keepingCapacity: true)
  }

  // MARK: - Hidden calendars
  //
  // User-controlled per-calendar visibility, persisted by `EKCalendar.title`.
  // We treat hidden calendars as if they weren't there — both fetch helpers
  // strip them, so consumers (timeline, Next, dashboards) don't have to know.
  //
  // Title — not `calendarIdentifier` — is the key on purpose: EventKit assigns
  // identifiers per-store, so the same iCloud calendar has a different id on
  // each device. Matching by title is what lets the synced selection ("set it
  // up once") resolve to the right calendars everywhere. The CloudKit round-trip
  // lives in `SettingsStore` (the `calendarHiddenTitles` settings field); this
  // UserDefaults cache is the offline-safe local authority the fetch filters use.

  private static let hiddenTitlesKey = "septena.calendar.hiddenCalendarTitles"
  /// Pre-sync key, stored `calendarIdentifier`s. Migrated to titles once, then removed.
  private static let legacyHiddenIDsKey = "septena.calendar.hiddenCalendarIDs"

  var hiddenCalendarTitles: Set<String> = Set(UserDefaults.standard.stringArray(forKey: hiddenTitlesKey) ?? []) {
    didSet {
      UserDefaults.standard.set(Array(hiddenCalendarTitles), forKey: Self.hiddenTitlesKey)
      if oldValue != hiddenCalendarTitles { invalidateCache() }
    }
  }

  func isHidden(_ cal: EKCalendar) -> Bool {
    hiddenCalendarTitles.contains(cal.title)
  }

  func setHidden(_ hidden: Bool, for cal: EKCalendar) {
    var s = hiddenCalendarTitles
    if hidden { s.insert(cal.title) }
    else      { s.remove(cal.title) }
    hiddenCalendarTitles = s
  }

  /// Every event calendar the user has, sorted by title for stable UI. Also the
  /// point where any legacy identifier-keyed selection is folded into the
  /// title-keyed set (we have the `EKCalendar`s in hand here to map id → title).
  func allCalendars() -> [EKCalendar] {
    guard access == .granted else { return [] }
    let cals = store.calendars(for: .event)
    migrateLegacyHiddenIfNeeded(from: cals)
    return cals
      .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
  }

  /// One-shot: translate any pre-sync `hiddenCalendarIDs` (identifiers) into the
  /// title-keyed set, then drop the legacy key so this never runs again. No-op
  /// once migrated. Keeps an existing local selection from silently resetting on
  /// the upgrade that moved this preference to titles.
  private func migrateLegacyHiddenIfNeeded(from cals: [EKCalendar]) {
    let defaults = UserDefaults.standard
    guard let legacy = defaults.stringArray(forKey: Self.legacyHiddenIDsKey), !legacy.isEmpty else { return }
    let legacyIDs = Set(legacy)
    let titles = cals.filter { legacyIDs.contains($0.calendarIdentifier) }.map(\.title)
    if !titles.isEmpty { hiddenCalendarTitles.formUnion(titles) }
    defaults.removeObject(forKey: Self.legacyHiddenIDsKey)
  }

  /// Calendars to actually query — drops user-hidden ones. Returns nil
  /// when nothing is hidden so EventKit can take its default fast path.
  private var visibleCalendars: [EKCalendar]? {
    if hiddenCalendarTitles.isEmpty { return nil }
    return store.calendars(for: .event).filter { !hiddenCalendarTitles.contains($0.title) }
  }

  enum Access {
    case granted
    case writeOnly        // useless to us, treat as denied
    case denied
    case notDetermined
  }

  /// Observable permission snapshot. EventKit's class-level authorization
  /// query does not by itself invalidate SwiftUI views.
  private(set) var access: Access = .notDetermined

  private static func currentAccess() -> Access {
    let status = EKEventStore.authorizationStatus(for: .event)
    if #available(iOS 17.0, macOS 14.0, *) {
      switch status {
      case .fullAccess:        return .granted
      case .writeOnly:         return .writeOnly
      case .denied, .restricted: return .denied
      case .notDetermined:     return .notDetermined
      @unknown default:        return .denied
      }
    } else {
      switch status {
      case .authorized:        return .granted
      case .denied, .restricted: return .denied
      case .notDetermined:     return .notDetermined
      default:                 return .denied
      }
    }
  }

  /// Re-check after a system permission sheet or a trip through Settings.
  func refreshAccess() {
    let next = Self.currentAccess()
    if next != access {
      access = next
      invalidateCache()
    }
  }

  func requestAccess() async -> Bool {
    do {
      let granted: Bool
      if #available(iOS 17.0, macOS 14.0, *) {
        granted = try await store.requestFullAccessToEvents()
      } else {
        granted = try await store.requestAccess(to: .event)
      }
      // The request result is the authoritative immediate answer. EventKit's
      // process-wide status can lag a run-loop turn behind the completion.
      access = granted ? .granted : Self.currentAccess()
      return access == .granted
    } catch {
      refreshAccess()
      return false
    }
  }

  /// Events from `Date()` through `Date() + days`. Honors per-calendar
  /// visibility configured in Settings → Calendar.
  func upcomingEvents(days: Int = 7) -> [EKEvent] {
    guard access == .granted else { return [] }
    let now = Date()
    if let hit = upcomingEventsCache[days], now.timeIntervalSince(hit.fetchedAt) < Self.cacheTTL {
      return hit.events
    }
    guard let end = Calendar.current.date(byAdding: .day, value: days, to: now) else { return [] }
    let predicate = store.predicateForEvents(withStart: now, end: end, calendars: visibleCalendars)
    let events = store.events(matching: predicate)
      .sorted { $0.startDate < $1.startDate }
    upcomingEventsCache[days] = (now, events)
    return events
  }

  /// Every event on today's date, including ones that have already ended.
  /// The Today agenda draws the ended ones struck through (mz, 2026-12-10),
  /// so the day reads whole instead of clearing a meeting once it is over.
  func todayEvents() -> [EKEvent] { events(on: Date()) }

  /// Every event on the given calendar day, including ones that have already
  /// ended — so a scrubbed past day on the dial can show its real meetings.
  func events(on day: Date) -> [EKEvent] {
    guard access == .granted else { return [] }
    let cal = Calendar.current
    let start = cal.startOfDay(for: day)
    let now = Date()
    if let hit = dayEventsCache[start], now.timeIntervalSince(hit.fetchedAt) < Self.cacheTTL {
      return hit.events
    }
    guard let end = cal.date(byAdding: .day, value: 1, to: start) else { return [] }
    let predicate = store.predicateForEvents(withStart: start, end: end, calendars: visibleCalendars)
    let events = store.events(matching: predicate)
      .sorted { $0.startDate < $1.startDate }
    if dayEventsCache.count >= 16 { dayEventsCache.removeAll(keepingCapacity: true) }
    dayEventsCache[start] = (now, events)
    return events
  }

  /// Privacy-safe minute spans + calendar hex colors for today's timed events
  /// (never titles, notes, or attendees), formatted for `PUT /v1/companion/day-blocks`.
  func todayCompanionDayBlocks(now: Date = Date()) -> [CompanionDayBlockPayload] {
    guard access == .granted else { return [] }
    let cal = Calendar.current
    let dayStart = cal.startOfDay(for: now)
    var out: [CompanionDayBlockPayload] = []
    for event in events(on: now) {
      if event.isAllDay { continue }
      let rawStart = Int(floor(event.startDate.timeIntervalSince(dayStart) / 60.0))
      let rawEnd = Int(ceil(event.endDate.timeIntervalSince(dayStart) / 60.0))
      let startMin = max(0, min(1440, rawStart))
      let endMin = max(0, min(1440, rawEnd))
      guard endMin > startMin else { continue }
      out.append(CompanionDayBlockPayload(
        startMin: startMin,
        endMin: endMin,
        color: Self.hexColor(event.calendar?.cgColor)
      ))
      if out.count >= 48 { break }
    }
    return out.sorted {
      $0.startMin != $1.startMin ? $0.startMin < $1.startMin : $0.endMin < $1.endMin
    }
  }

  private static func hexColor(_ cgColor: CGColor?) -> String {
    guard let cgColor,
          let srgb = CGColorSpace(name: CGColorSpace.sRGB),
          let converted = cgColor.converted(to: srgb, intent: .defaultIntent, options: nil),
          let c = converted.components,
          !c.isEmpty else {
      return "#0A84FF"
    }
    let r: CGFloat
    let g: CGFloat
    let b: CGFloat
    if c.count >= 3 {
      r = c[0]; g = c[1]; b = c[2]
    } else {
      r = c[0]; g = c[0]; b = c[0]
    }
    let ri = Int((max(0, min(1, r)) * 255.0).rounded())
    let gi = Int((max(0, min(1, g)) * 255.0).rounded())
    let bi = Int((max(0, min(1, b)) * 255.0).rounded())
    return String(format: "#%02X%02X%02X", ri, gi, bi)
  }
}

/// Time-and-color-only calendar span pushed for the Orb 24h day ring.
struct CompanionDayBlockPayload: Codable, Equatable, Sendable {
  let startMin: Int
  let endMin: Int
  let color: String
}

/// One agenda line as Today draws it: the parts of an `EKEvent` that
/// `CalendarEventRow` reads. A value, so the Today launch snapshot can store
/// the day's agenda and the first frame draws it without EventKit
/// (docs/LAUNCH_PERF.md).
struct CalendarAgendaItem: Codable, Hashable, Identifiable, Sendable {
  /// Same identity as `EKEvent.calendarRowID`: the event id plus its start,
  /// so each occurrence of a recurring event stays distinct.
  var id: String
  var title: String
  var isAllDay: Bool
  var startDate: Date
  var endDate: Date
  /// `EKCalendarItem.calendarItemIdentifier`, which the Mac Calendar app's
  /// `ical://ekevent/` link takes. Optional so a snapshot written before it
  /// existed still decodes.
  var calendarItemID: String?

  init(_ event: EKEvent) {
    let start = event.startDate ?? Date()
    id = "\(event.eventIdentifier ?? "evt")@\(start.timeIntervalSince1970)"
    title = event.title ?? ""
    isAllDay = event.isAllDay
    startDate = start
    endDate = event.endDate ?? start
    calendarItemID = event.calendarItemIdentifier
  }

  /// The event has ended. An all-day event runs to midnight, so it never
  /// reads as past on its own day.
  func hasEnded(at now: Date) -> Bool {
    !isAllDay && endDate <= now
  }
}

// MARK: - Agenda order (docs/AGENDA_SCHEDULING_SPEC.md §4)

/// One Agenda line: a calendar event or a timed task.
enum AgendaEntry<Task> {
  case event(CalendarAgendaItem)
  case task(Task)
}

/// Calendar & task helpers on `AgendaOrder` (the pure drop-time rule lives in
/// `AgendaDrop.swift` so `SeptenaCoreTests` compiles it without EventKit/SwiftUI).
extension AgendaOrder {
  /// A Today task's minute of the day when it joins the Agenda: it has a
  /// start time, and no date or the date `today`. A task carried over from
  /// an earlier day keeps its group: its time was for that day.
  static func minute(of task: SeptenaTask, today: String) -> Int? {
    guard task.scheduled == nil || task.scheduled == today,
          let (h, m) = TaskTimeSlot.parse(task.startTime) else { return nil }
    return h * 60 + m
  }

  /// An Upcoming task's minute of the day when it joins that day's Agenda:
  /// it is scheduled for `day` and has a start time.
  static func minute(of task: SeptenaTask, onDay day: String) -> Int? {
    guard task.scheduled == day,
          let (h, m) = TaskTimeSlot.parse(task.startTime) else { return nil }
    return h * 60 + m
  }

  /// All-day events first, then events and timed tasks by start minute. At
  /// the same minute an event goes first. Ties keep their input order.
  static func merge<Task>(events: [CalendarAgendaItem],
                          tasks: [(task: Task, minute: Int)],
                          dayStart: Date) -> [AgendaEntry<Task>] {
    // Key: (all-day rank, minute, kind rank, input index).
    var keyed: [((Int, Int, Int, Int), AgendaEntry<Task>)] = []
    for (i, event) in events.enumerated() {
      let minute = event.isAllDay
        ? 0
        : max(0, Int(event.startDate.timeIntervalSince(dayStart) / 60))
      keyed.append(((event.isAllDay ? 0 : 1, minute, 0, i), .event(event)))
    }
    for (i, entry) in tasks.enumerated() {
      keyed.append(((1, entry.minute, 1, i), .task(entry.task)))
    }
    return keyed.sorted { $0.0 < $1.0 }.map(\.1)
  }

  /// Project an Agenda row onto `AgendaDropRow` for `dropStart(above:below:)`.
  static func dropRow(for entry: AgendaEntry<SeptenaTask>, dayStart: Date) -> AgendaDropRow? {
    switch entry {
    case .event(let item):
      if item.isAllDay { return .allDay }
      let start = max(0, Int(floor(item.startDate.timeIntervalSince(dayStart) / 60.0)))
      let end = max(start, Int(ceil(item.endDate.timeIntervalSince(dayStart) / 60.0)))
      return .event(startMinute: start, endMinute: end)
    case .task(let task):
      guard let (h, m) = TaskTimeSlot.parse(task.startTime) else { return nil }
      return .task(startMinute: h * 60 + m, durationMinutes: task.durationMinutes)
    }
  }

  /// Nearest non-all-day Agenda rows above and below `gap` (`0...entries.count`),
  /// skipping any tasks currently being dragged.
  static func dropNeighbors(in entries: [AgendaEntry<SeptenaTask>],
                            at gap: Int,
                            excluding draggedIDs: Set<String>,
                            dayStart: Date) -> (above: AgendaDropRow?, below: AgendaDropRow?) {
    let clamped = min(max(gap, 0), entries.count)
    func timedRow(_ entry: AgendaEntry<SeptenaTask>) -> AgendaDropRow? {
      if case .task(let task) = entry, draggedIDs.contains(task.id) { return nil }
      guard let row = dropRow(for: entry, dayStart: dayStart), !row.isAllDay else { return nil }
      return row
    }
    let above = entries[0..<clamped].reversed().lazy.compactMap(timedRow).first
    let below = entries[clamped..<entries.count].lazy.compactMap(timedRow).first
    return (above, below)
  }
}

extension AgendaEntry where Task: Identifiable, Task.ID == String {
  /// A stable list identity across events and tasks.
  var agendaID: String {
    switch self {
    case .event(let event): return "evt:" + event.id
    case .task(let task): return task.id
    }
  }

  /// The identity in a list of several days: a multi-day event repeats on
  /// each day it covers, so its id carries the day.
  func agendaID(day: String) -> String {
    switch self {
    case .event: return day + ":" + agendaID
    case .task: return agendaID
    }
  }
}
