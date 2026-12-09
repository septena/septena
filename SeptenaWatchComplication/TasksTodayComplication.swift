import AppIntents
import RelevanceKit
import WidgetKit
import SwiftUI

struct TasksTodayEntry: TimelineEntry {
  let date: Date
  let data: TasksTodayComplicationData
}

struct TasksTodayProvider: TimelineProvider {
  func placeholder(in context: Context) -> TasksTodayEntry {
    TasksTodayEntry(
      date: Date(),
      data: .placeholder)
  }

  func getSnapshot(in context: Context, completion: @escaping (TasksTodayEntry) -> Void) {
    completion(TasksTodayEntry(date: Date(), data: TasksTodayComplicationData.load()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<TasksTodayEntry>) -> Void) {
    Task {
      // A push, the fallback reload or midnight: fetch Today from the server
      // first (SeptenaWatchComplicationPush.swift).
      let data = await TasksTodayComplicationRefresh.current()
      let now = Date()
      let entry = TasksTodayEntry(date: now, data: data)
      // The midnight entry stops showing yesterday's count until the next fetch.
      let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(86_400))
      var tomorrow = data
      tomorrow.firstTitle = nil
      tomorrow.secondTitle = nil
      tomorrow.day = nil
      tomorrow.done = 0
      tomorrow.nextTimedTitle = nil
      tomorrow.nextTimedStart = nil
      let reload = TasksTodayComplicationRefresh.nextReload(after: now, midnight: midnight)
      completion(Timeline(entries: [entry, TasksTodayEntry(date: midnight, data: tomorrow)], policy: .after(reload)))
    }
  }
}

// MARK: - Colors

/// The complications' colors (docs/WIDGETS_V2_SPEC.md §6.1): the user's fruit
/// from `RegistryTokens.fruitAccents`, its dark face (the watch is dark), and
/// the Today glyph by the `multicolorGlyphs` rule: gold under Colorful, the
/// fruit under any other. Under the `accented` rendering mode the face tints
/// the accentable parts, so the views pass no color there.
enum WatchComplicationPalette {
  /// The user's fruit. A nil or unknown id is the Colorful default.
  static func fruit(_ accentId: String?) -> RegistryFruitAccent {
    RegistryTokens.fruitAccents.first { $0.id == accentId }
      ?? RegistryTokens.fruitAccents.first { $0.multicolor }
      ?? RegistryTokens.fruitAccents[0]
  }

  /// The Today glyph's color: the ring, the north glyph, the gauge.
  static func todayGlyph(accentId: String?) -> Color {
    let fruit = fruit(accentId)
    if fruit.multicolor, let hex = RegistryTokens.multicolorGlyphHex[RegistryDestinations.byId[.today]?.iconId ?? ""] {
      return color(hex: hex)
    }
    return color(hex: fruit.darkHex)
  }

  /// The tint for a render: the Today glyph in full color, none (the face's
  /// tint) when the face is accented.
  static func tint(accentId: String?, mode: WidgetRenderingMode) -> Color? {
    mode == .fullColor ? todayGlyph(accentId: accentId) : nil
  }

  static func color(hex: String) -> Color {
    let cleaned = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard cleaned.count == 6, let n = UInt32(cleaned, radix: 16) else { return .primary }
    return Color(
      .sRGB,
      red: Double((n >> 16) & 0xFF) / 255,
      green: Double((n >> 8) & 0xFF) / 255,
      blue: Double(n & 0xFF) / 255,
      opacity: 1)
  }
}

// MARK: - Today Progress (one ring)

/// One ring that fills as the day's tasks get done: done / (done + left).
/// The count of tasks left sits in the middle; a check when Today is clear.
/// The only task complication: the count-and-titles "Today" one was
/// removed (mz, 2026-12-01).
struct TasksTodayProgressComplication: Widget {
  let kind = TasksTodayComplicationData.progressWidgetKind

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: TasksTodayProvider()) { entry in
      TasksTodayProgressView(data: entry.data)
    }
    .configurationDisplayName(RegistryWidgets.kind(.todayProgress).title)
    .description(RegistryWidgets.kind(.todayProgress).detail)
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline])
    .pushHandler(SeptenaWatchWidgetPushHandler.self)
  }
}

private struct TasksTodayProgressView: View {
  let data: TasksTodayComplicationData

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode

  private var done: Int { data.done ?? 0 }

  var body: some View {
    content
      .tint(WatchComplicationPalette.tint(accentId: data.accentId, mode: renderingMode))
      .containerBackground(for: .widget) {
        if family == .accessoryCircular {
          AccessoryWidgetBackground()
        } else {
          Color.clear
        }
      }
  }

  @ViewBuilder
  private var content: some View {
    switch family {
    case .accessoryCorner:
      cornerCenter
        .font(.body.weight(.semibold))
        .widgetLabel {
          Gauge(value: TodayProgressText.fraction(done: done, left: data.remaining)) { EmptyView() }
            .gaugeStyle(.accessoryLinearCapacity)
        }
    case .accessoryRectangular:
      TodayProgressRectangular(done: done, left: data.remaining, hasData: data.connected)
    case .accessoryInline:
      TodayProgressInline(done: done, left: data.remaining, hasData: data.connected)
    default:
      TodayProgressRing(done: done, left: data.remaining, hasData: data.connected)
    }
  }

  @ViewBuilder
  private var cornerCenter: some View {
    if !data.connected {
      Image(systemName: "checklist")
    } else if data.remaining > 0 {
      Text("\(data.remaining)")
    } else {
      Image(systemName: "checkmark")
    }
  }
}

// MARK: - Smart Stack (relevance)

/// The configuration the relevant widget takes. It has no options: the entry
/// shows the timed task inside its window and Today Progress otherwise.
struct TasksTodayRelevanceIntent: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Today"
  static var isDiscoverable: Bool = false

  init() {}
}

struct TasksTodayRelevanceEntry: RelevanceEntry {
  let data: TasksTodayComplicationData
  let now: Date

  /// The timed task when `now` is inside its `timedTaskSoon` window.
  var timedTask: (title: String, start: Date)? {
    guard let title = data.nextTimedTitle, let start = data.nextTimedStart else { return nil }
    let lead = TasksTodayComplicationData.timedLead
    guard now >= start.addingTimeInterval(-lead), now < start.addingTimeInterval(lead) else { return nil }
    return (title, start)
  }
}

/// The Smart Stack windows of `RegistryWidgets.relevance` on the watch
/// (spec §7.4): Today Progress in the `evening` window, and the next timed
/// task from its lead before the start (`timedTaskSoon`).
struct TasksTodayRelevanceProvider: RelevanceEntriesProvider {
  func relevance() async -> WidgetRelevance<TasksTodayRelevanceIntent> {
    let data = await TasksTodayComplicationRefresh.current()
    let now = Date()
    var attributes: [WidgetRelevanceAttribute<TasksTodayRelevanceIntent>] = []
    let evening = TasksWidgetRelevanceRules.windows(
      kind: .todayProgress, listID: nil, snapshot: TasksWidgetSnapshot(day: "", lists: []), now: now)
    for window in evening {
      attributes.append(WidgetRelevanceAttribute(
        configuration: TasksTodayRelevanceIntent(),
        context: .date(interval: DateInterval(start: window.start, end: window.end), kind: .default)))
    }
    if let start = data.nextTimedStart {
      let lead = TasksTodayComplicationData.timedLead
      let end = start.addingTimeInterval(lead)
      if end > now {
        attributes.append(WidgetRelevanceAttribute(
          configuration: TasksTodayRelevanceIntent(),
          context: .date(interval: DateInterval(start: start.addingTimeInterval(-lead), end: end), kind: .scheduled)))
      }
    }
    return WidgetRelevance(attributes)
  }

  func entry(configuration: TasksTodayRelevanceIntent, context: Context) async throws -> TasksTodayRelevanceEntry {
    TasksTodayRelevanceEntry(data: TasksTodayComplicationData.load(), now: Date())
  }

  func placeholder(context: Context) -> TasksTodayRelevanceEntry {
    TasksTodayRelevanceEntry(data: .placeholder, now: Date())
  }
}

struct TasksTodayRelevanceComplication: Widget {
  let kind = TasksTodayComplicationData.relevanceWidgetKind

  var body: some WidgetConfiguration {
    RelevanceConfiguration(kind: kind, provider: TasksTodayRelevanceProvider()) { entry in
      TasksTodayRelevanceView(entry: entry)
    }
    .configurationDisplayName(RegistryWidgets.kind(.todayProgress).title)
    .description(RegistryWidgets.kind(.todayProgress).detail)
    .supportedFamilies([.accessoryRectangular])
    .pushHandler(SeptenaWatchWidgetPushHandler.self)
  }
}

private struct TasksTodayRelevanceView: View {
  let entry: TasksTodayRelevanceEntry

  @Environment(\.widgetRenderingMode) private var renderingMode

  private static let time: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "HH:mm"
    return f
  }()

  var body: some View {
    content
      .tint(WatchComplicationPalette.tint(accentId: entry.data.accentId, mode: renderingMode))
      .containerBackground(for: .widget) { Color.clear }
  }

  @ViewBuilder
  private var content: some View {
    if let task = entry.timedTask {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 4) {
          if let symbol = RegistryTaskRow.item(.taskRowTime).sfSymbol {
            Image(systemName: symbol)
          }
          Text(Self.time.string(from: task.start))
        }
        .font(.headline.monospacedDigit())
        .foregroundStyle(.tint)
        .widgetAccentable()
        Text(task.title)
          .font(.body)
          .lineLimit(2)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      TodayProgressRectangular(
        done: entry.data.done ?? 0, left: entry.data.remaining, hasData: entry.data.connected)
    }
  }
}

// MARK: - Septena Symbol Complication

struct SeptenaSymbolEntry: TimelineEntry {
  let date: Date
  var accentId: String? = nil
}

struct SeptenaSymbolProvider: TimelineProvider {
  func placeholder(in context: Context) -> SeptenaSymbolEntry {
    SeptenaSymbolEntry(date: Date())
  }

  func getSnapshot(in context: Context, completion: @escaping (SeptenaSymbolEntry) -> Void) {
    completion(SeptenaSymbolEntry(date: Date(), accentId: TasksTodayComplicationData.load().accentId))
  }

  /// The watch app reloads every complication when it writes (the accent may
  /// have changed).
  func getTimeline(in context: Context, completion: @escaping (Timeline<SeptenaSymbolEntry>) -> Void) {
    let entry = SeptenaSymbolEntry(date: Date(), accentId: TasksTodayComplicationData.load().accentId)
    completion(Timeline(entries: [entry], policy: .never))
  }
}

struct SeptenaSymbolComplication: Widget {
  let kind = "SeptenaSymbol"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SeptenaSymbolProvider()) { entry in
      SeptenaSymbolComplicationView(accentId: entry.accentId)
    }
    .configurationDisplayName("Septena")
    .description("Just the Septena symbol. Tap to open Today.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner])
  }
}

private struct SeptenaSymbolComplicationView: View {
  let accentId: String?

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode

  /// The north pointer: the Today glyph's color in full color, the face's
  /// accent when the face is accented.
  private var pointer: Color {
    WatchComplicationPalette.tint(accentId: accentId, mode: renderingMode) ?? .accentColor
  }

  var body: some View {
    Group {
      if family == .accessoryCorner {
        SeptenaCompassMark(pointer: pointer)
          .padding(3)
          .widgetLabel { Text("Septena") }
      } else {
        ZStack {
          AccessoryWidgetBackground()
          SeptenaCompassMark(pointer: pointer)
            .padding(4)
        }
      }
    }
    .containerBackground(for: .widget) {
      if family == .accessoryCircular {
        AccessoryWidgetBackground()
      } else {
        Color.clear
      }
    }
  }
}

/// The canonical Septena Upright Compass symbol (from AppIconPickerSection):
/// 6 machined ticks + upright North pointer (-90°) + sculpted checkmark.
/// Scaled from its 720-unit inner dial so it fills a circular complication crisply.
private struct SeptenaCompassMark: View {
  let pointer: Color

  var body: some View {
    ZStack {
      // 6 radial ticks (neutral)
      Canvas { ctx, size in
        let sc = min(size.width, size.height) / 720.0
        let cx = size.width / 2
        let cy = size.height / 2
        let step = 360.0 / 7.0
        let tickStyle = StrokeStyle(lineWidth: max(1.4, 28 * sc), lineCap: .round)
        for i in 1..<7 {
          let rad = (-90.0 + Double(i) * step) * .pi / 180.0
          var p = Path()
          p.move(to: CGPoint(x: cx + cos(rad) * 260 * sc, y: cy + sin(rad) * 260 * sc))
          p.addLine(to: CGPoint(x: cx + cos(rad) * 316 * sc, y: cy + sin(rad) * 316 * sc))
          ctx.stroke(p, with: .color(.primary.opacity(0.65)), style: tickStyle)
        }
      }
      // Sculpted checkmark (primary)
      Canvas { ctx, size in
        let sc = min(size.width, size.height) / 720.0
        let cx = size.width / 2
        let cy = size.height / 2
        var check = Path()
        check.move(to: CGPoint(x: cx + (377 - 512) * sc, y: cy + (511 - 512) * sc))
        check.addLine(to: CGPoint(x: cx + (460 - 512) * sc, y: cy + (598 - 512) * sc))
        check.addLine(to: CGPoint(x: cx + (639 - 512) * sc, y: cy + (426 - 512) * sc))
        let checkStyle = StrokeStyle(lineWidth: max(2.2, 68 * sc), lineCap: .round, lineJoin: .round)
        ctx.stroke(check, with: .color(.primary), style: checkStyle)
      }
      // Upright North compass pointer (accentable on tinted watch faces)
      Canvas { ctx, size in
        let sc = min(size.width, size.height) / 720.0
        let cx = size.width / 2
        let cy = size.height / 2
        let a0 = -90.0 * .pi / 180.0
        let aL = (-90.0 - 12.0) * .pi / 180.0
        let aR = (-90.0 + 12.0) * .pi / 180.0
        var north = Path()
        north.move(to: CGPoint(x: cx + cos(a0) * 342 * sc, y: cy + sin(a0) * 342 * sc))
        north.addLine(to: CGPoint(x: cx + cos(aR) * 238 * sc, y: cy + sin(aR) * 238 * sc))
        north.addLine(to: CGPoint(x: cx + cos(a0) * 260 * sc, y: cy + sin(a0) * 260 * sc))
        north.addLine(to: CGPoint(x: cx + cos(aL) * 238 * sc, y: cy + sin(aL) * 238 * sc))
        north.closeSubpath()
        ctx.fill(north, with: .color(pointer))
      }
      .widgetAccentable()
    }
    .aspectRatio(1, contentMode: .fit)
  }
}
