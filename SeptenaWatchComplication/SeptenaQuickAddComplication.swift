import SwiftUI
import WidgetKit

// Quick Add on the watch face and in the Smart Stack: one `+` and the
// registry title. A tap opens Quick Add through the same deep link as the
// Quick Add control and the iPhone widget (docs/WIDGETS_V2_SPEC.md §8.1).
// A complication cannot take text, so it opens the watch app.

struct SeptenaQuickAddEntry: TimelineEntry {
  let date: Date
  /// The user's fruit; nil is the Colorful default.
  var accentId: String? = nil
}

struct SeptenaQuickAddProvider: TimelineProvider {
  func placeholder(in context: Context) -> SeptenaQuickAddEntry {
    SeptenaQuickAddEntry(date: Date())
  }

  func getSnapshot(in context: Context, completion: @escaping (SeptenaQuickAddEntry) -> Void) {
    completion(SeptenaQuickAddEntry(date: Date(), accentId: TasksTodayComplicationData.load().accentId))
  }

  /// The watch app reloads every complication when it writes (the accent may
  /// have changed).
  func getTimeline(in context: Context, completion: @escaping (Timeline<SeptenaQuickAddEntry>) -> Void) {
    let entry = SeptenaQuickAddEntry(date: Date(), accentId: TasksTodayComplicationData.load().accentId)
    completion(Timeline(entries: [entry], policy: .never))
  }
}

struct SeptenaQuickAddComplication: Widget {
  let kind = RegistryWidgets.kind(.quickAdd).appleKind

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SeptenaQuickAddProvider()) { entry in
      SeptenaQuickAddComplicationView(accentId: entry.accentId)
    }
    .configurationDisplayName(RegistryWidgets.kind(.quickAdd).title)
    .description(RegistryWidgets.kind(.quickAdd).detail)
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline])
  }
}

private struct SeptenaQuickAddComplicationView: View {
  let accentId: String?

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode

  private var title: String { RegistryWidgets.kind(.quickAdd).title }
  private var symbol: String { RegistryWidgets.control(.quickAdd).sfSymbol }
  private var tint: Color {
    WatchComplicationPalette.tint(accentId: accentId, mode: renderingMode) ?? .accentColor
  }

  var body: some View {
    content
      .widgetURL(TasksWidgetDeepLink.quickAdd.url)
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
      Image(systemName: symbol)
        .font(.title3.weight(.semibold))
        .foregroundStyle(tint)
        .widgetLabel { Text(title) }
    case .accessoryRectangular:
      HStack(spacing: 8) {
        Image(systemName: symbol)
          .font(.title2.weight(.semibold))
          .foregroundStyle(tint)
          .accessibilityHidden(true)
        Text(title)
          .font(.headline)
          .lineLimit(1)
        Spacer(minLength: 0)
      }
    case .accessoryInline:
      Label(title, systemImage: symbol)
    default:
      Image(systemName: symbol)
        .font(.title2.weight(.semibold))
        .foregroundStyle(tint)
        .accessibilityLabel(title)
    }
  }
}
