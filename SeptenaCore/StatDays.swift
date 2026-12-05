import CoreGraphics
import Foundation
import Observation
import SeptenaSharedCore
import SwiftData

// User stats on this device (docs/USER_STATS_SPEC.md, ADR 0063, #820, #56).
//
// `stat_days` holds content-free daily counts: a day, a metric id and a
// count. No task id, title or container. The shared core owns every rule
// (`stats.rs`): which write counts, on which day, the clamp, the weeks and
// the note. This file only stores the rows and calls the core.
//
// Who writes the table:
// - No account: the task write boundary (`CloudKitTasksBackend.saveCounted`)
//   counts each task write before its save, in the same save, and the weekly
//   sweep counts `fadeSweptAt` (`TaskFade.markSweepCompleted`).
// - Signed in: the server counts. The pull (`statDays=1`) replaces the whole
//   table; this device counts nothing and never pushes the rows.

// MARK: - Rows

/// One stored count. `key` is `day|metric`, the table's primary key.
@Model
final class StatDayEntity {
  @Attribute(.unique) var key: String
  var day: String
  var metric: String
  /// The count. Not named `count`: the name is only a guess away from a
  /// Foundation selector, and this one cannot collide.
  var amount: Int

  init(day: String, metric: String, amount: Int) {
    self.key = StatDayEntity.key(day: day, metric: metric)
    self.day = day
    self.metric = metric
    self.amount = amount
  }

  static func key(day: String, metric: String) -> String { "\(day)|\(metric)" }
}

// MARK: - Core seam

/// The task fields the stats rules read (`StatTask` in
/// backend/src/core/index.ts). Nil is an absent key.
struct StatTaskRow: Encodable, Equatable {
  let id: String
  let kind: String?
  let status: String
  let dropReason: String?
  let completedAt: String?
  let created: String?
  let createdAt: String?
  let fadedAt: String?
  let deferCount: Int?
  let source: String?
  let deletedAt: String?
  let endState: String?

  @MainActor
  init(_ t: TaskEntity) {
    id = t.id
    kind = t.kind.isEmpty ? nil : t.kind
    status = t.statusRaw
    dropReason = t.dropReason
    completedAt = t.completedAt
    created = t.created
    createdAt = t.createdAt == .distantPast ? nil : TaskBackendMapping.stamp(t.createdAt)
    fadedAt = t.fadedAt.map(TaskBackendMapping.stamp)
    deferCount = t.deferCount
    source = t.source
    deletedAt = t.deletedAt
    endState = t.conversationJSON == nil ? nil : t.conversation.endState?.rawValue
  }
}

struct StatDelta: Codable, Equatable {
  let day: String
  let metric: String
  let delta: Int
}

/// The core's `summarizeStats` answer.
struct StatSummary: Decodable, Equatable {
  struct Week: Decodable, Equatable {
    let start: String
    let end: String
    let totals: [String: Int]
  }
  struct Month: Decodable, Equatable {
    let month: String
    let totals: [String: Int]
  }
  struct Note: Decodable, Equatable {
    let id: String
    let params: [String: Int]
  }
  struct RecentSweeps: Decodable, Equatable {
    let weeks: Int
    let count: Int
  }
  /// Newest first: `weeks[0]` holds `today`.
  let weeks: [Week]
  /// Newest first: `months[0]` holds `today`.
  let months: [Month]
  /// All-time totals of the foundation metrics.
  let foundations: [String: Int]
  let recentSweeps: RecentSweeps
  let note: Note?

  /// The week that holds `today` (the core lists the newest first).
  var thisWeek: Week? { weeks.first }
}

/// The one seam to the core's stats rules. JSON only, as the other
/// stats hosts (`docs/USER_STATS_SPEC.md` §4.1).
enum StatCore {
  /// Every write this device counts is the user's own.
  static let actor = "app"

  private struct Clock {
    let localDay: String
    let utcOffsetSeconds: Int32

    @MainActor
    static var now: Clock {
      Clock(localDay: DayClock.appToday,
            utcOffsetSeconds: SharedCoreValues.utcOffsetSeconds(at: DayClock.appNow))
    }
  }

  private struct TaskInput: Encodable {
    let before: StatTaskRow?
    let after: StatTaskRow?
    let actor: String
    let localDay: String
    let utcOffsetSeconds: Int32

    // `before` / `after` are required keys: null means an insert or a purge.
    func encode(to encoder: Encoder) throws {
      var c = encoder.container(keyedBy: CodingKeys.self)
      try c.encode(before, forKey: .before)
      try c.encode(after, forKey: .after)
      try c.encode(actor, forKey: .actor)
      try c.encode(localDay, forKey: .localDay)
      try c.encode(utcOffsetSeconds, forKey: .utcOffsetSeconds)
    }
    enum CodingKeys: String, CodingKey { case before, after, actor, localDay, utcOffsetSeconds }
  }

  private struct SweepSettings: Encodable {
    let fadeSweptAt: String?
    func encode(to encoder: Encoder) throws {
      var c = encoder.container(keyedBy: CodingKeys.self)
      try c.encode(fadeSweptAt, forKey: .fadeSweptAt)
    }
    enum CodingKeys: String, CodingKey { case fadeSweptAt }
  }

  private struct SettingsInput: Encodable {
    let before: SweepSettings
    let after: SweepSettings
    let actor: String
    let localDay: String
    let utcOffsetSeconds: Int32
  }

  private struct ApplyInput: Encodable {
    let rows: [StatDayRow]
    let deltas: [StatDelta]
  }

  private struct SummaryInput: Encodable {
    let rows: [StatDayRow]
    let today: String
    let weekEndsOn: Int
    let weeks: Int
    let months: Int
  }

  private static func call<In: Encodable, Out: Decodable>(_ function: String, _ input: In, returning type: Out.Type) -> Out? {
    do {
      let data = try JSONEncoder().encode(input)
      let out = try invokeJson(function: function, inputJson: String(decoding: data, as: UTF8.self))
      return try JSONDecoder().decode(Out.self, from: Data(out.utf8))
    } catch {
      SeptenaLog.error("[Stats] \(function) failed", error)
      return nil
    }
  }

  @MainActor
  static func classify(before: StatTaskRow?, after: StatTaskRow?) -> [StatDelta] {
    guard before != after else { return [] }
    let clock = Clock.now
    let input = TaskInput(before: before, after: after, actor: actor,
                          localDay: clock.localDay, utcOffsetSeconds: clock.utcOffsetSeconds)
    return call("classifyTaskTransition", input, returning: [StatDelta].self) ?? []
  }

  @MainActor
  static func classifySweep(before: Date?, after: Date?) -> [StatDelta] {
    let clock = Clock.now
    let input = SettingsInput(
      before: SweepSettings(fadeSweptAt: before.map(TaskBackendMapping.stamp)),
      after: SweepSettings(fadeSweptAt: after.map(TaskBackendMapping.stamp)),
      actor: actor, localDay: clock.localDay, utcOffsetSeconds: clock.utcOffsetSeconds)
    return call("classifySettingsTransition", input, returning: [StatDelta].self) ?? []
  }

  static func apply(rows: [StatDayRow], deltas: [StatDelta]) -> [StatDayRow]? {
    call("applyStatDeltas", ApplyInput(rows: rows, deltas: deltas), returning: [StatDayRow].self)
  }

  /// Weeks end on Sunday (ISO 7) until the review-day chapters (ADR 0070)
  /// move it. The reflection header reads the newest week; the Logbook
  /// Rhythm reads all twelve, the current month and the foundations.
  static func summarize(rows: [StatDayRow], today: String) -> StatSummary? {
    call("summarizeStats",
         SummaryInput(rows: rows, today: today, weekEndsOn: 7, weeks: LogbookRhythm.weekCount, months: 1),
         returning: StatSummary.self)
  }
}

// MARK: - Store

/// The local `stat_days` table and its summary. Views read `summary(today:)`;
/// it recomputes only after the table changed (`revision`).
@MainActor
@Observable
final class StatDays {
  static let shared = StatDays()

  /// Bumped after every change of the table. Views observe it.
  private(set) var revision = 0

  @ObservationIgnored private var cachedRows: [StatDayRow]?
  @ObservationIgnored private var cachedSummary: (revision: Int, today: String, value: StatSummary?)?

  private init() {}

  private var main: ModelContext { LocalStore.shared.container.mainContext }

  /// True when this device counts its own writes: no account session.
  static var countsLocally: Bool { !TaskBackendClient.hasSession && !DemoSeedMode.isOn }

  /// The synced setting `showReflectionStats` (default on). Off hides every
  /// header; the rows stay.
  static var isShown: Bool {
    SeptenaSyncedSettings.current().showReflectionStats ?? RegistrySettings.Defaults.showReflectionStats
  }

  // MARK: Read

  /// Every row, sorted by day then metric.
  func rows() -> [StatDayRow] {
    if let cachedRows { return cachedRows }
    let entities = StoreHealth.fetch(main, FetchDescriptor<StatDayEntity>(
      sortBy: [SortDescriptor(\.day), SortDescriptor(\.metric)]))
    let rows = entities.map { StatDayRow(day: $0.day, metric: $0.metric, count: $0.amount) }
    cachedRows = rows
    return rows
  }

  /// This week's numbers and note, or nil when the core refused the rows.
  func summary(today: String) -> StatSummary? {
    if let cachedSummary, cachedSummary.revision == revision, cachedSummary.today == today {
      return cachedSummary.value
    }
    let value = StatCore.summarize(rows: rows(), today: today)
    cachedSummary = (revision, today, value)
    return value
  }

  // MARK: Write

  /// Counts the task writes waiting in `context`, before its save. The new
  /// counts go into the same context, so the save commits the task and its
  /// count together and a rolled-back save takes both back. A no-op while
  /// signed in (the server counts) and for a save with no task in it.
  func countPendingTaskWrites(in context: ModelContext) {
    guard Self.countsLocally else { return }
    // A purge (`deletedModels`) counts nothing (USER_STATS_SPEC.md §4.1).
    let inserted = context.insertedModelsArray.compactMap { $0 as? TaskEntity }
    let changed = context.changedModelsArray.compactMap { $0 as? TaskEntity }
    guard !inserted.isEmpty || !changed.isEmpty else { return }
    let stored = storedRows(ids: changed.map(\.id), container: context.container)
    var deltas: [StatDelta] = []
    for task in inserted {
      deltas += StatCore.classify(before: nil, after: StatTaskRow(task))
    }
    for task in changed {
      // A row the store does not hold yet is an insert.
      deltas += StatCore.classify(before: stored[task.id], after: StatTaskRow(task))
    }
    stage(deltas, in: context)
  }

  /// Counts a finished weekly sweep (`fadeSweptAt` moved to `after`).
  func countSweep(before: Date?, after: Date?) {
    guard Self.countsLocally else { return }
    let deltas = StatCore.classifySweep(before: before, after: after)
    guard !deltas.isEmpty else { return }
    let context = main
    stage(deltas, in: context)
    _ = StoreHealth.save(context, op: "stats.sweep")
    changed()
  }

  /// Replaces the whole table: a signed-in pull (`statDays`) or a backup
  /// import. Rows with a count below 1 are left out.
  func replaceAll(with rows: [StatDayRow]) {
    let context = main
    var wanted: [String: StatDayRow] = [:]
    for row in rows where row.count > 0 {
      wanted[StatDayEntity.key(day: row.day, metric: row.metric)] = row
    }
    for entity in StoreHealth.fetch(context, FetchDescriptor<StatDayEntity>()) {
      if let row = wanted.removeValue(forKey: entity.key) {
        if entity.amount != row.count { entity.amount = row.count }
      } else {
        context.delete(entity)
      }
    }
    for row in wanted.values {
      context.insert(StatDayEntity(day: row.day, metric: row.metric, amount: row.count))
    }
    if context.hasChanges { _ = StoreHealth.save(context, op: "stats.replace") }
    changed()
  }

  /// Puts back the rows a backup holds, row by row. Other rows stay.
  func restore(_ rows: [StatDayRow]) {
    let context = main
    for row in rows where row.count > 0 {
      let key = StatDayEntity.key(day: row.day, metric: row.metric)
      if let entity = entity(key: key, in: context) {
        entity.amount = row.count
      } else {
        context.insert(StatDayEntity(day: row.day, metric: row.metric, amount: row.count))
      }
    }
    if context.hasChanges { _ = StoreHealth.save(context, op: "stats.restore") }
    changed()
  }

  /// Clear reflection stats (docs/USER_STATS_SPEC.md §6 item 4). Signed in:
  /// `POST /v1/stats/clear`, then the local mirror empties. Signed out: the
  /// local table only. A failed request throws and changes nothing. Tasks
  /// never change.
  func clear() async throws {
    if TaskBackendClient.hasSession {
      try await TaskBackendClient.shared.clearStats()
    }
    replaceAll(with: [])
  }

  /// Stages the deletes of every row in `context`, for the account wipe.
  /// The caller saves.
  func stageDeleteAll(in context: ModelContext) {
    for entity in StoreHealth.fetch(context, FetchDescriptor<StatDayEntity>()) { context.delete(entity) }
  }

  /// Drops the caches after the table changed outside this type's own writes.
  func changed() {
    cachedRows = nil
    cachedSummary = nil
    revision += 1
  }

  // MARK: Private

  /// The stored state of `ids`, read in a fresh context so the pending
  /// changes of the caller's context do not show.
  private func storedRows(ids: [String], container: ModelContainer) -> [String: StatTaskRow] {
    guard !ids.isEmpty else { return [:] }
    let fresh = ModelContext(container)
    let wanted = ids
    let rows = StoreHealth.fetch(fresh, FetchDescriptor<TaskEntity>(
      predicate: #Predicate { e in wanted.contains(e.id) }))
    var out: [String: StatTaskRow] = [:]
    for row in rows { out[row.id] = StatTaskRow(row) }
    return out
  }

  private func entity(key: String, in context: ModelContext) -> StatDayEntity? {
    var d = FetchDescriptor<StatDayEntity>(predicate: #Predicate { $0.key == key })
    d.fetchLimit = 1
    return StoreHealth.fetch(context, d).first
  }

  /// Folds `deltas` into the rows they touch, through the core, and stages
  /// the result in `context`. Nothing is saved here.
  private func stage(_ deltas: [StatDelta], in context: ModelContext) {
    guard !deltas.isEmpty else { return }
    let keys = Set(deltas.map { StatDayEntity.key(day: $0.day, metric: $0.metric) })
    var entities: [String: StatDayEntity] = [:]
    for key in keys {
      if let e = entity(key: key, in: context) { entities[key] = e }
    }
    let current = entities.values.map { StatDayRow(day: $0.day, metric: $0.metric, count: $0.amount) }
    guard let next = StatCore.apply(rows: current, deltas: deltas) else { return }
    var kept = Set<String>()
    for row in next {
      let key = StatDayEntity.key(day: row.day, metric: row.metric)
      kept.insert(key)
      if let e = entities[key] {
        if e.amount != row.count { e.amount = row.count }
      } else {
        context.insert(StatDayEntity(day: row.day, metric: row.metric, amount: row.count))
      }
    }
    for (key, e) in entities where !kept.contains(key) { context.delete(e) }
    cachedRows = nil
    cachedSummary = nil
    // Observers repaint after the save; a rolled-back save only re-reads.
    Task { @MainActor in self.revision += 1 }
  }
}

// MARK: - Weekly Reflection

/// What the Weekly Reflection header shows (docs/USER_STATS_SPEC.md §6,
/// docs/TASK_FADE_SPEC.md §8, #56): this week's Done and Let go as two equal
/// numbers, then at most one note line. The SwiftUI header
/// (`WeeklyReflectionHeader`) and the AppKit Logbook cell
/// (`KitWeeklyReflectionCell`) both draw this value.
struct WeeklyReflection: Equatable {
  let done: Int
  let letGo: Int
  /// The core's note in the registry's words, or nil: no line then.
  let note: String?

  /// Nil when the setting is off or the core refused the rows: no header.
  /// A quiet week is still a header, with zeros.
  @MainActor
  static func current(today: String) -> WeeklyReflection? {
    guard StatDays.isShown, let summary = StatDays.shared.summary(today: today) else { return nil }
    let totals = summary.thisWeek?.totals ?? [:]
    return WeeklyReflection(
      done: totals["done"] ?? 0,
      letGo: totals["let_go"] ?? 0,
      note: summary.note.flatMap { RegistrySurfaces.weeklyReflectionNote($0.id, params: $0.params) })
  }
}

// MARK: - Logbook Rhythm

/// What the Logbook Rhythm shows when the Logbook's Weekly Reflection card
/// opens (docs/USER_STATS_SPEC.md §6.2, ST3 #818): all-time foundations,
/// the last twelve weeks of Done and Let go, and this week's and this
/// month's captures and moves. Every number comes from the core's
/// `summarizeStats`; nothing here adds days into weeks. The SwiftUI card
/// (`WeeklyReflectionHeader` in the Logbook) and the AppKit cell
/// (`KitWeeklyReflectionCell`) both draw this value.
struct LogbookRhythm: Equatable {
  /// The weeks the chart draws, and the weeks `summarizeStats` returns.
  static let weekCount = 12

  struct Week: Equatable {
    let start: String
    let done: Int
    let letGo: Int
    /// "Week of Nov 24: 12 done, 3 let go": the hover line and the
    /// accessibility label.
    let label: String
  }

  struct Counts: Equatable {
    let capturedByYou: Int
    let capturedByAgents: Int
    let moved: Int

    init(_ totals: [String: Int]?) {
      capturedByYou = totals?["created"] ?? 0
      capturedByAgents = totals?["created_agent"] ?? 0
      moved = totals?["deferred"] ?? 0
    }
  }

  let done: Int
  let letGo: Int
  let sweeps: Int
  /// Shown only above 0: nothing counts wrap-ups until Daily Review ships.
  let wrapUps: Int
  /// "Swept in 3 of the last 4 weeks".
  let recentSweeps: String
  /// Oldest first, so this week sits on the trailing edge.
  let weeks: [Week]
  /// The largest Done or Let go of `weeks`: the one scale both series
  /// share. 0 when every week is empty.
  let scaleMax: Int
  /// The start of the oldest week (short month and day), under the chart.
  let startLabel: String
  let thisWeek: Counts
  let thisMonth: Counts

  /// Nil when the setting is off or the core refused the rows.
  @MainActor
  static func current(today: String) -> LogbookRhythm? {
    guard StatDays.isShown, let summary = StatDays.shared.summary(today: today) else { return nil }
    return LogbookRhythm(summary)
  }

  init(_ summary: StatSummary) {
    let f = summary.foundations
    done = f["done"] ?? 0
    letGo = f["let_go"] ?? 0
    sweeps = f["sweep"] ?? 0
    wrapUps = f["wrap_up"] ?? 0
    recentSweeps = RegistrySurfaces.logbookRhythmFoundationsRecentSweeps(
      count: summary.recentSweeps.count, weeks: summary.recentSweeps.weeks.formatted())
    weeks = summary.weeks.reversed().map { w in
      let done = w.totals["done"] ?? 0
      let letGo = w.totals["let_go"] ?? 0
      return Week(start: w.start, done: done, letGo: letGo,
                  label: RegistrySurfaces.logbookRhythmRecentWeeksWeekLabel(
                    date: Self.shortDate(w.start), done: done.formatted(), letGo: letGo.formatted()))
    }
    scaleMax = weeks.reduce(0) { max($0, $1.done, $1.letGo) }
    startLabel = weeks.first.map { Self.shortDate($0.start) } ?? ""
    thisWeek = Counts(summary.weeks.first?.totals)
    thisMonth = Counts(summary.months.first?.totals)
  }

  /// A `YYYY-MM-DD` day as a short month and day ("Nov 24").
  static func shortDate(_ ymd: String) -> String {
    let parts = ymd.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3,
          let date = Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    else { return ymd }
    return date.formatted(.dateTime.month(.abbreviated).day())
  }

  // MARK: Chart geometry (§6.2), in plot units

  static let barWidth: CGFloat = 7
  static let pairGap: CGFloat = 2
  /// The empty space around each week's pair, inside its slot.
  static let slotPadding: CGFloat = 10
  static let plotHeight: CGFloat = 56
  static let minBarHeight: CGFloat = 2
  static let barRadius: CGFloat = 2
  /// The plot's height on screen; the units scale to it.
  static let chartHeight: CGFloat = 64
  /// The opacity of the other weeks while one is pointed at or held.
  static let dimmedOpacity: Double = 0.45

  /// A bar's height in plot units: 0 draws nothing, any count draws at
  /// least `minBarHeight`.
  func barHeight(_ value: Int) -> CGFloat {
    guard value > 0, scaleMax > 0 else { return 0 }
    return max(Self.minBarHeight, CGFloat(value) / CGFloat(scaleMax) * Self.plotHeight)
  }

  /// The two bars of week `index` (Done, then Let go) in a plot `size`
  /// wide and tall: rectangles that stand on the bottom edge. An empty
  /// bar has a zero height.
  func bars(week index: Int, in size: CGSize) -> (done: CGRect, letGo: CGRect) {
    let slot = size.width / CGFloat(max(weeks.count, 1))
    let unit = slot / (2 * Self.barWidth + Self.pairGap + Self.slotPadding)
    let yScale = size.height / Self.plotHeight
    let barW = Self.barWidth * unit
    let x = CGFloat(index) * slot + (slot - (2 * Self.barWidth + Self.pairGap) * unit) / 2
    let week = weeks[index]
    func bar(_ x: CGFloat, _ value: Int) -> CGRect {
      let h = barHeight(value) * yScale
      return CGRect(x: x, y: size.height - h, width: barW, height: h)
    }
    return (bar(x, week.done), bar(x + barW + Self.pairGap * unit, week.letGo))
  }

  /// The week under `x` in a plot `width` wide.
  func week(at x: CGFloat, width: CGFloat) -> Int? {
    guard !weeks.isEmpty, width > 0, x >= 0, x < width else { return nil }
    return min(weeks.count - 1, Int(x / (width / CGFloat(weeks.count))))
  }

  /// A bar standing on the baseline with rounded top corners only, in a
  /// top-left origin space (SwiftUI; AppKit flips its view).
  static func barPath(_ rect: CGRect) -> CGPath {
    let r = min(barRadius * rect.width / barWidth, rect.height, rect.width / 2)
    let p = CGMutablePath()
    p.move(to: CGPoint(x: rect.minX, y: rect.maxY))
    p.addLine(to: CGPoint(x: rect.minX, y: rect.minY + r))
    p.addQuadCurve(to: CGPoint(x: rect.minX + r, y: rect.minY), control: CGPoint(x: rect.minX, y: rect.minY))
    p.addLine(to: CGPoint(x: rect.maxX - r, y: rect.minY))
    p.addQuadCurve(to: CGPoint(x: rect.maxX, y: rect.minY + r), control: CGPoint(x: rect.maxX, y: rect.minY))
    p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
    p.closeSubpath()
    return p
  }

  /// A series' fruit accent (`logbookRhythm.marks`) as light and dark hex.
  /// Done is haskap; Let go is yuzu, light in both appearances.
  static func markHex(_ metric: String) -> (light: String, dark: String)? {
    guard let id = RegistrySurfaces.logbookRhythmMarkFruit[metric],
          let fruit = RegistryTokens.fruitAccents.first(where: { $0.id == id }) else { return nil }
    func side(_ variant: String?) -> String { variant == "dark" ? fruit.darkHex : fruit.lightHex }
    return (side(RegistrySurfaces.logbookRhythmMarkLightVariant[metric]),
            side(RegistrySurfaces.logbookRhythmMarkDarkVariant[metric]))
  }
}

extension LogbookRhythm {
  /// One Foundations cell: number over label, an optional line under it.
  struct FoundationCell: Equatable {
    let id: String
    let label: String
    let value: Int
    let note: String?
  }

  /// Done, Let go, Sweeps (with the recent-sweeps line), then Wrap-ups only
  /// above 0. Both shells draw these cells in this order.
  var foundationCells: [FoundationCell] {
    var cells = [
      FoundationCell(id: "done", label: RegistrySurfaces.weeklyReflectionDoneLabel, value: done, note: nil),
      FoundationCell(id: "letGo", label: RegistrySurfaces.weeklyReflectionLetGoLabel, value: letGo, note: nil),
      FoundationCell(id: "sweeps", label: RegistrySurfaces.logbookRhythmFoundationsSweepsLabel,
                     value: sweeps, note: recentSweeps),
    ]
    if wrapUps > 0 {
      cells.append(FoundationCell(id: "wrapUps", label: RegistrySurfaces.logbookRhythmFoundationsWrapUpsLabel,
                                  value: wrapUps, note: nil))
    }
    return cells
  }

  /// One Details row: this week's and this month's count.
  struct DetailRow: Equatable {
    let label: String
    let week: Int
    let month: Int
  }

  /// Captured by you, Captured by agents, Moved.
  var detailRows: [DetailRow] {
    [
      DetailRow(label: RegistrySurfaces.logbookRhythmDetailsCapturedByYou,
                week: thisWeek.capturedByYou, month: thisMonth.capturedByYou),
      DetailRow(label: RegistrySurfaces.logbookRhythmDetailsCapturedByAgents,
                week: thisWeek.capturedByAgents, month: thisMonth.capturedByAgents),
      DetailRow(label: RegistrySurfaces.logbookRhythmDetailsMoved,
                week: thisWeek.moved, month: thisMonth.moved),
    ]
  }
}
