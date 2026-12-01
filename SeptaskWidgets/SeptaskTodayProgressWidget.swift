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

  /// Smart Stack: the evening window of `RegistryWidgets.relevance`.
  func relevance() async -> WidgetRelevance<Void> {
    let windows = TasksWidgetRelevanceRules.windows(
      kind: .todayProgress, listID: nil, snapshot: TasksWidgetSnapshotStore.load() ?? TasksWidgetSnapshot(day: "", lists: []),
      now: Date())
    return WidgetRelevance(windows.map {
      WidgetRelevanceAttribute(context: .date(interval: DateInterval(start: $0.start, end: $0.end), kind: .default))
    })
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
    .configurationDisplayName(RegistryWidgets.kind(.todayProgress).title)
    .description(RegistryWidgets.kind(.todayProgress).detail)
    .supportedFamilies(families)
  }
}

private struct SeptaskTodayProgressView: View {
  let entry: SeptaskTodayProgressEntry

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode
  @Environment(\.colorScheme) private var scheme

  private var progress: (done: Int, left: Int, fraction: Double) { entry.snapshot.todayProgress }

  /// The ring wears the Today glyph's color: gold under Colorful, the
  /// user's fruit accent under a fruit (`tokens.json` `multicolorGlyphs`).
  private var accent: Color {
    WidgetPalette(accentId: entry.snapshot.accentId, scheme: scheme, mode: renderingMode).glyph("list.today")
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

  // MARK: Lock Screen

  private var circular: some View {
    TodayProgressRing(done: progress.done, left: progress.left, hasData: entry.hasData)
  }

  private var rectangular: some View {
    TodayProgressRectangular(done: progress.done, left: progress.left, hasData: entry.hasData)
  }

  private var inline: some View {
    TodayProgressInline(done: progress.done, left: progress.left, hasData: entry.hasData)
  }

  // MARK: Home Screen, StandBy, Desktop

  private var small: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(RegistryDestinations.byId[.today]?.title ?? "")
        .font(.headline)
      TodayProgressRing(
        done: progress.done, left: progress.left, hasData: entry.hasData,
        lineWidth: TodayProgressMetrics.systemLineWidth, color: accent,
        centerFont: .title3.weight(.semibold), glyphHeight: TodayProgressMetrics.systemGlyphHeight)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      Text(TodayProgressText.caption(done: progress.done, left: progress.left, hasData: entry.hasData))
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
  }
}
