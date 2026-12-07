import SwiftUI
import WidgetKit

// Quick Add: one `+` and the registry title. A tap opens Quick Entry
// (docs/WIDGETS_V2_SPEC.md §8.1). A widget cannot take text, so it opens the app.

struct SeptenaQuickAddEntry: TimelineEntry {
  let date: Date
  /// The user's fruit (`snapshot.accentId`); nil is the Colorful default.
  let accentId: String?
}

struct SeptenaQuickAddProvider: TimelineProvider {
  func placeholder(in context: Context) -> SeptenaQuickAddEntry {
    SeptenaQuickAddEntry(date: Date(), accentId: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (SeptenaQuickAddEntry) -> Void) {
    completion(entry())
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SeptenaQuickAddEntry>) -> Void) {
    // The accent only changes when the app publishes a snapshot, and every
    // publish reloads the timelines.
    completion(Timeline(entries: [entry()], policy: .never))
  }

  private func entry() -> SeptenaQuickAddEntry {
    SeptenaQuickAddEntry(date: Date(), accentId: TasksWidgetSnapshotStore.load()?.accentId)
  }
}

struct SeptenaQuickAddWidget: Widget {
  let kind = RegistryWidgets.kind(.quickAdd).appleKind

  private var families: [WidgetFamily] {
    #if os(iOS)
    [.systemSmall, .accessoryCircular]
    #else
    [.systemSmall]
    #endif
  }

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SeptenaQuickAddProvider()) { entry in
      SeptenaQuickAddView(entry: entry)
    }
    .configurationDisplayName(RegistryWidgets.kind(.quickAdd).title)
    .description(RegistryWidgets.kind(.quickAdd).detail)
    .supportedFamilies(families)
  }
}

private struct SeptenaQuickAddView: View {
  let entry: SeptenaQuickAddEntry

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode
  @Environment(\.colorScheme) private var scheme

  private var title: String { RegistryWidgets.kind(.quickAdd).title }
  private var symbol: String { RegistryWidgets.control(.quickAdd).sfSymbol }
  private var palette: WidgetPalette {
    WidgetPalette(accentId: entry.accentId, scheme: scheme, mode: renderingMode)
  }

  var body: some View {
    content
      .widgetURL(TasksWidgetDeepLink.quickAdd.url)
      .containerBackground(for: .widget) {
        #if os(iOS)
        if family == .accessoryCircular {
          AccessoryWidgetBackground()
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
    #if os(iOS)
    if family == .accessoryCircular {
      Image(systemName: symbol)
        .font(.title2.weight(.semibold))
        .accessibilityLabel(title)
    } else {
      small
    }
    #else
    small
    #endif
  }

  private var small: some View {
    VStack(spacing: 8) {
      Image(systemName: symbol)
        .font(.system(size: 40, weight: .semibold))
        .foregroundStyle(palette.accent)
        .accessibilityHidden(true)
      Text(title)
        .widgetFont(.row, weight: .semibold)
        .lineLimit(1)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}
