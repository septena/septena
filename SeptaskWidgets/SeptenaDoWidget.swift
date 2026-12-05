import AppIntents
import SwiftUI
import WidgetKit

// The Do widget (docs/WIDGETS_V2_SPEC.md §8.2, docs/DO_SPEC.md §4): the task
// you do now and the time since it started. Done completes the task, which
// ends the Do. Stop for now ends the Do and leaves the task as it is. With no
// Do open the widget says so, and a tap opens Today.

struct SeptenaDoEntry: TimelineEntry {
  let date: Date
  let snapshot: TasksWidgetSnapshot
  var doing: TasksWidgetDoing? { snapshot.doing }
}

struct SeptenaDoProvider: TimelineProvider {
  func placeholder(in context: Context) -> SeptenaDoEntry {
    SeptenaDoEntry(date: Date(), snapshot: Self.sample)
  }

  func getSnapshot(in context: Context, completion: @escaping (SeptenaDoEntry) -> Void) {
    completion(entry(isPreview: context.isPreview))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SeptenaDoEntry>) -> Void) {
    // The time counts itself (`Text(.currentDate ...)`). The app, the server
    // push and the widget's own buttons reload the timeline when the Do changes.
    completion(Timeline(entries: [entry(isPreview: context.isPreview)], policy: .never))
  }

  private func entry(isPreview: Bool) -> SeptenaDoEntry {
    if let live = TasksWidgetSnapshotStore.load() { return SeptenaDoEntry(date: Date(), snapshot: live) }
    return SeptenaDoEntry(date: Date(), snapshot: isPreview ? Self.sample : TasksWidgetSnapshot(day: "", lists: []))
  }

  private static var sample: TasksWidgetSnapshot {
    var snapshot = TasksWidgetSnapshot.sample
    if let task = snapshot.todayList.items.first {
      snapshot.doing = TasksWidgetDoing(
        sessionId: "preview", taskId: task.id, title: task.title, startedAt: Date().addingTimeInterval(-25 * 60))
    }
    return snapshot
  }

  /// Smart Stack: while a Do is open (`RegistryWidgets.relevance` `doOpen`).
  func relevance() async -> WidgetRelevance<Void> {
    let windows = TasksWidgetRelevanceRules.windows(
      kind: .do, listID: nil,
      snapshot: TasksWidgetSnapshotStore.load() ?? TasksWidgetSnapshot(day: "", lists: []), now: Date())
    return WidgetRelevance(windows.map {
      WidgetRelevanceAttribute(context: .date(interval: DateInterval(start: $0.start, end: $0.end), kind: .default))
    })
  }
}

struct SeptenaDoWidget: Widget {
  let kind = RegistryWidgets.kind(.do).appleKind

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SeptenaDoProvider()) { entry in
      SeptenaDoView(entry: entry)
    }
    .configurationDisplayName(RegistryWidgets.kind(.do).title)
    .description(RegistryWidgets.kind(.do).detail)
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

/// Stop for now, from the Do widget: `WidgetBackendClient.stopDo`, queued when
/// the server is out of reach. The same path as a check-off
/// (`WidgetCheckOff`, `TasksWidgetIntents.swift`). `sessionID` is the Do session.
struct StopDoWidgetIntent: AppIntent {
  static var title: LocalizedStringResource = "Stop Do"
  static var description = IntentDescription("Stops the Do from a Septena widget.")
  static var openAppWhenRun: Bool = false
  static var isDiscoverable: Bool = false

  @Parameter(title: "Session ID")
  var sessionID: String

  init() {
    self.sessionID = ""
  }

  init(sessionID: String) {
    self.sessionID = sessionID
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    let trimmed = sessionID.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .result() }
    await WidgetCheckOff.run(.stopDo, taskID: trimmed)
    return .result()
  }
}

private struct SeptenaDoView: View {
  let entry: SeptenaDoEntry

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode
  @Environment(\.colorScheme) private var scheme

  private var palette: WidgetPalette {
    WidgetPalette(accentId: entry.snapshot.accentId, scheme: scheme, mode: renderingMode)
  }

  var body: some View {
    Group {
      if let doing = entry.doing {
        doingContent(doing)
          .widgetURL(TasksWidgetDeepLink.doScreen.url)
      } else {
        empty
          .widgetURL(TasksWidgetDeepLink.list(id: TasksWidgetListSummary.todayID).url)
      }
    }
    .widgetTextSize(step: entry.snapshot.textSizeStep)
    .containerBackground(for: .widget) {
      #if os(iOS)
      Color(.systemBackground)
      #else
      Color(nsColor: .windowBackgroundColor)
      #endif
    }
  }

  private var empty: some View {
    VStack(spacing: 8) {
      Image(systemName: RegistryWidgets.control(.do).sfSymbol)
        .font(.title)
        .foregroundStyle(palette.accent)
        .accessibilityHidden(true)
      Text(RegistryWidgets.nothingInDo)
        .widgetFont(.row)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private func doingContent(_ doing: TasksWidgetDoing) -> some View {
    VStack(alignment: .leading, spacing: WidgetSpacing.row(RegistryWidgets.density(.roomy))) {
      HStack(spacing: 6) {
        Image(systemName: RegistryWidgets.control(.do).sfSymbol)
          .foregroundStyle(palette.accent)
          .accessibilityHidden(true)
        Text(RegistryWidgets.kind(.do).title)
          .widgetFont(.header)
        Spacer(minLength: 4)
        Text(.currentDate, format: .offset(to: doing.startedAt, allowedFields: [.hour, .minute],
                                           maxFieldCount: 1, sign: .never))
          .widgetFont(.row, mono: true)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .minimumScaleFactor(0.6)
      }
      Text(doing.title)
        .widgetFont(.row, weight: .semibold)
        .lineLimit(family == .systemSmall ? 3 : 2)
      Spacer(minLength: 0)
      buttons(doing)
    }
  }

  @ViewBuilder
  private func buttons(_ doing: TasksWidgetDoing) -> some View {
    if family == .systemSmall {
      VStack(spacing: 6) { done(doing); stop(doing) }
    } else {
      HStack(spacing: 8) { done(doing); stop(doing) }
    }
  }

  private func done(_ doing: TasksWidgetDoing) -> some View {
    Button(intent: CompleteTaskWidgetIntent(taskID: doing.taskId)) {
      label(RegistryActions.titles[.doDone] ?? "", symbol: RegistryActions.sfSymbols[.doDone])
    }
    .buttonStyle(.plain)
  }

  private func stop(_ doing: TasksWidgetDoing) -> some View {
    Button(intent: StopDoWidgetIntent(sessionID: doing.sessionId)) {
      label(RegistryActions.titles[.doStop] ?? "", symbol: RegistryActions.sfSymbols[.doStop])
    }
    .buttonStyle(.plain)
  }

  private func label(_ title: String, symbol: String?) -> some View {
    HStack(spacing: 4) {
      if let symbol { Image(systemName: symbol).accessibilityHidden(true) }
      Text(title).lineLimit(1)
    }
    .widgetFont(.meta, weight: .semibold)
    .frame(maxWidth: .infinity)
    .padding(.vertical, 6)
    .background(palette.accent.opacity(0.15), in: RoundedRectangle(cornerRadius: WidgetSpacing.radius))
    .foregroundStyle(palette.accent)
  }
}
