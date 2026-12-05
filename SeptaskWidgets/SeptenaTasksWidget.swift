import AppIntents
import SwiftUI
import WidgetKit
#if os(iOS)
import UIKit
#endif

struct SeptenaTasksEntry: TimelineEntry {
  let date: Date
  let configuration: SeptaskWidgetConfigurationIntent
  let snapshot: TasksWidgetSnapshot
  let list: TasksWidgetListSummary
  /// False when the app has never written a snapshot (not signed in yet).
  var hasData = true
}

struct SeptenaTasksTimelineProvider: AppIntentTimelineProvider {
  typealias Entry = SeptenaTasksEntry
  typealias Intent = SeptaskWidgetConfigurationIntent

  func placeholder(in context: Context) -> SeptenaTasksEntry {
    let snap = TasksWidgetSnapshot.sample
    return SeptenaTasksEntry(
      date: Date(),
      configuration: SeptaskWidgetConfigurationIntent(),
      snapshot: snap,
      list: snap.todayList
    )
  }

  func snapshot(for configuration: SeptaskWidgetConfigurationIntent, in context: Context) async -> SeptenaTasksEntry {
    makeEntry(for: configuration, isPreview: context.isPreview)
  }

  func timeline(for configuration: SeptaskWidgetConfigurationIntent, in context: Context) async -> Timeline<SeptenaTasksEntry> {
    let entry = makeEntry(for: configuration, isPreview: context.isPreview)
    // Refresh automatically at next local midnight so Today / Lock Screen counts
    // roll over cleanly even if the host app did not launch.
    let cal = Calendar.current
    let nextMidnight = cal.nextDate(
      after: Date(),
      matching: DateComponents(hour: 0, minute: 0, second: 5),
      matchingPolicy: .nextTime
    ) ?? Date().addingTimeInterval(3600 * 6)
    return Timeline(entries: [entry], policy: .after(nextMidnight))
  }

  /// Smart Stack: the windows of `RegistryWidgets.relevance` for every placed
  /// Tasks widget (a timed task soon, the morning on Today), from the snapshot.
  func relevance() async -> WidgetRelevance<SeptaskWidgetConfigurationIntent> {
    guard let snapshot = TasksWidgetSnapshotStore.load(),
          let infos = try? await WidgetCenter.shared.currentConfigurations() else {
      return WidgetRelevance([])
    }
    let now = Date()
    var attributes: [WidgetRelevanceAttribute<SeptaskWidgetConfigurationIntent>] = []
    for info in infos where info.kind == TasksWidgetKind.tasks {
      guard let intent = info.widgetConfigurationIntent(of: SeptaskWidgetConfigurationIntent.self) else { continue }
      let windows = TasksWidgetRelevanceRules.windows(
        kind: .tasks, listID: intent.resolvedListID, snapshot: snapshot, now: now)
      for window in windows {
        let kind: RelevantContext.DateKind = window.ruleID == RegistryWidgetRelevanceID.timedTaskSoon.rawValue ? .scheduled : .default
        attributes.append(WidgetRelevanceAttribute(
          configuration: intent,
          context: .date(interval: DateInterval(start: window.start, end: window.end), kind: kind)))
      }
    }
    return WidgetRelevance(attributes)
  }

  private func makeEntry(for configuration: SeptaskWidgetConfigurationIntent, isPreview: Bool) -> SeptenaTasksEntry {
    if let live = TasksWidgetSnapshotStore.load() {
      return entry(configuration, live, hasData: true)
    }
    if isPreview {
      return entry(configuration, .sample, hasData: true)
    }
    let empty = TasksWidgetSnapshot(day: "", updatedAt: Date(), isRedacted: false, lists: [])
    return entry(configuration, empty, hasData: false)
  }

  /// The list the widget shows: its list, filtered by its tag. A list that
  /// is gone (a deleted project) falls back to Today.
  private func entry(
    _ configuration: SeptaskWidgetConfigurationIntent,
    _ snapshot: TasksWidgetSnapshot,
    hasData: Bool
  ) -> SeptenaTasksEntry {
    let chosen = snapshot.resolveList(id: configuration.resolvedListID, tagID: configuration.resolvedTagID)
      ?? snapshot.resolveList(id: TasksWidgetListSummary.todayID, tagID: configuration.resolvedTagID)
      ?? snapshot.todayList
    return SeptenaTasksEntry(
      date: Date(),
      configuration: configuration,
      snapshot: snapshot,
      list: chosen,
      hasData: hasData
    )
  }
}

struct SeptenaTasksWidget: Widget {
  let kind: String = TasksWidgetKind.tasks

  private var families: [WidgetFamily] {
    #if os(iOS)
    var families: [WidgetFamily] = [
      .systemSmall,
      .systemMedium,
      .systemLarge,
      .accessoryRectangular,
      .accessoryCircular,
      .accessoryInline,
    ]
    // Extra large exists on iPad only (spec §8.4); iPhone has no such family.
    if UIDevice.current.userInterfaceIdiom == .pad { families.append(.systemExtraLarge) }
    return families
    #else
    [
      .systemSmall,
      .systemMedium,
      .systemLarge,
      .systemExtraLarge,
    ]
    #endif
  }

  var body: some WidgetConfiguration {
    AppIntentConfiguration(
      kind: kind,
      intent: SeptaskWidgetConfigurationIntent.self,
      provider: SeptenaTasksTimelineProvider()
    ) { entry in
      SeptenaTasksWidgetEntryView(entry: entry)
    }
    .configurationDisplayName(RegistryWidgets.kind(.tasks).title)
    .description(RegistryWidgets.kind(.tasks).detail)
    .supportedFamilies(families)
  }
}
