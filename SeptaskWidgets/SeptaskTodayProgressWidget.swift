import SwiftUI
import WidgetKit

// Today Progress: one ring that fills as today's tasks get done,
// done / (done + left). The same idea as the watch complication
// (`TasksTodayProgressComplication`, docs/WATCH.md) and the Android
// Today Progress widget. Reads the shared `TasksWidgetSnapshot`.

struct SeptaskTodayProgressEntry: TimelineEntry {
  let date: Date
  let snapshot: TasksWidgetSnapshot
  /// False when the app has never written a snapshot (not signed in yet).
  let hasData: Bool
}

struct SeptaskTodayProgressProvider: TimelineProvider {
  func placeholder(in context: Context) -> SeptaskTodayProgressEntry {
    SeptaskTodayProgressEntry(date: Date(), snapshot: .sample, hasData: true)
  }

  func getSnapshot(in context: Context, completion: @escaping (SeptaskTodayProgressEntry) -> Void) {
    completion(entry(isPreview: context.isPreview))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SeptaskTodayProgressEntry>) -> Void) {
    let now = entry(isPreview: context.isPreview)
    // At midnight the done count is yesterday's: show an empty ring with the
    // tasks still on Today until the app publishes the new day.
    let midnight = Calendar.current.startOfDay(for: Date().addingTimeInterval(86_400))
    var tomorrow = now.snapshot
    tomorrow.doneToday = 0
    let next = SeptaskTodayProgressEntry(date: midnight, snapshot: tomorrow, hasData: now.hasData)
    completion(Timeline(entries: [now, next], policy: .never))
  }

  private func entry(isPreview: Bool) -> SeptaskTodayProgressEntry {
    if let live = TasksWidgetSnapshotStore.load() {
      return SeptaskTodayProgressEntry(date: Date(), snapshot: live, hasData: true)
    }
    if isPreview {
      return SeptaskTodayProgressEntry(date: Date(), snapshot: .sample, hasData: true)
    }
    return SeptaskTodayProgressEntry(
      date: Date(), snapshot: TasksWidgetSnapshot(day: "", lists: []), hasData: false)
  }
}

struct SeptaskTodayProgressWidget: Widget {
  let kind = TasksWidgetKind.todayProgress

  private var families: [WidgetFamily] {
    #if os(iOS)
    [.accessoryCircular, .accessoryRectangular, .accessoryInline, .systemSmall]
    #else
    [.systemSmall]
    #endif
  }

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SeptaskTodayProgressProvider()) { entry in
      SeptaskTodayProgressView(entry: entry)
    }
    .configurationDisplayName("Today Progress")
    .description("A ring that fills as you finish today's tasks.")
    .supportedFamilies(families)
  }
}

private struct SeptaskTodayProgressView: View {
  let entry: SeptaskTodayProgressEntry

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode

  private var progress: (done: Int, left: Int, fraction: Double) { entry.snapshot.todayProgress }

  /// The user's fruit accent when they picked one, else Today gold (the
  /// Tasks widget's Today color).
  private var accent: Color {
    if renderingMode == .accented { return .accentColor }
    if let hex = entry.snapshot.accentHex { return WidgetColorHelper.color(fromHex: hex) }
    return Color(red: 0.96, green: 0.78, blue: 0.13)
  }

  var body: some View {
    content
      .widgetURL(TasksWidgetDeepLink.list(id: TasksWidgetListSummary.todayID).url)
      .containerBackground(for: .widget) {
        #if os(iOS)
        if family == .accessoryCircular {
          AccessoryWidgetBackground()
        } else if family == .accessoryRectangular || family == .accessoryInline {
          Color.clear
        } else {
          Color(.systemBackground)
        }
        #else
        Color(nsColor: .windowBackgroundColor)
        #endif
      }
  }

  @ViewBuilder
  private var content: some View {
    switch family {
    #if os(iOS)
    case .accessoryCircular: circular
    case .accessoryRectangular: rectangular
    case .accessoryInline: inline
    #endif
    default: small
    }
  }

  /// The middle of the ring: tasks left, a check when Today is clear.
  @ViewBuilder
  private var center: some View {
    if !entry.hasData {
      Image(systemName: "checklist")
    } else if progress.left > 0 {
      Text("\(progress.left)")
    } else {
      Image(systemName: "checkmark")
    }
  }

  private var doneLine: String {
    if !entry.hasData { return String(localized: "Open Septena") }
    if progress.left == 0 { return progress.done > 0 ? String(localized: "All clear") : String(localized: "Nothing on Today") }
    return String(localized: "\(progress.done) of \(progress.done + progress.left) done")
  }

  // MARK: Lock Screen

  private var circular: some View {
    Gauge(value: progress.fraction) {
      EmptyView()
    } currentValueLabel: {
      center
    }
    .gaugeStyle(.accessoryCircularCapacity)
    .widgetAccentable()
  }

  private var rectangular: some View {
    VStack(alignment: .leading, spacing: 3) {
      Text("Today")
        .font(.headline)
        .widgetAccentable()
      Text(doneLine)
        .font(.caption)
        .foregroundStyle(.secondary)
      Gauge(value: progress.fraction) { EmptyView() }
        .gaugeStyle(.accessoryLinearCapacity)
        .widgetAccentable()
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var inline: some View {
    Label(doneLine, systemImage: progress.left == 0 && entry.hasData ? "checkmark.circle" : "circle.dashed")
  }

  // MARK: Home Screen, StandBy, Desktop

  private var small: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Today")
        .font(.headline)
      ZStack {
        Circle()
          .stroke(accent.opacity(0.2), lineWidth: 10)
        Circle()
          .trim(from: 0, to: progress.fraction)
          .stroke(accent, style: StrokeStyle(lineWidth: 10, lineCap: .round))
          .rotationEffect(.degrees(-90))
          .widgetAccentable()
        center
          .font(.title2.weight(.semibold).monospacedDigit())
      }
      .padding(4)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      Text(doneLine)
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
  }
}
