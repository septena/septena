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
    let entry = TasksTodayEntry(date: Date(), data: TasksTodayComplicationData.load())
    // The app reloads after every change; the midnight entry stops showing
    // yesterday's count until the app refreshes.
    let midnight = Calendar.current.startOfDay(for: Date().addingTimeInterval(86_400))
    var tomorrow = entry.data
    tomorrow.firstTitle = nil
    tomorrow.secondTitle = nil
    tomorrow.day = nil
    tomorrow.done = 0
    let timeline = Timeline(entries: [entry, TasksTodayEntry(date: midnight, data: tomorrow)], policy: .never)
    completion(timeline)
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
    .configurationDisplayName("Today Progress")
    .description("A ring that fills as you finish today's tasks.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryRectangular, .accessoryInline])
  }
}

private struct TasksTodayProgressView: View {
  let data: TasksTodayComplicationData

  @Environment(\.widgetFamily) private var family

  private var done: Int { data.done ?? 0 }

  var body: some View {
    content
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
        .font(.title3.weight(.semibold))
        .foregroundStyle(.secondary)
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

// MARK: - Septena Symbol Complication

struct SeptenaSymbolEntry: TimelineEntry {
  let date: Date
}

struct SeptenaSymbolProvider: TimelineProvider {
  func placeholder(in context: Context) -> SeptenaSymbolEntry {
    SeptenaSymbolEntry(date: Date())
  }

  func getSnapshot(in context: Context, completion: @escaping (SeptenaSymbolEntry) -> Void) {
    completion(SeptenaSymbolEntry(date: Date()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SeptenaSymbolEntry>) -> Void) {
    completion(Timeline(entries: [SeptenaSymbolEntry(date: Date())], policy: .never))
  }
}

struct SeptenaSymbolComplication: Widget {
  let kind = "SeptenaSymbol"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: SeptenaSymbolProvider()) { _ in
      SeptenaSymbolComplicationView()
    }
    .configurationDisplayName("Septena")
    .description("Just the Septena symbol — tap to open Today.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner])
  }
}

private struct SeptenaSymbolComplicationView: View {
  @Environment(\.widgetFamily) private var family

  var body: some View {
    Group {
      if family == .accessoryCorner {
        SeptenaCompassMark()
          .padding(3)
          .widgetLabel { Text("Septena") }
      } else {
        ZStack {
          AccessoryWidgetBackground()
          SeptenaCompassMark()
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
        ctx.fill(north, with: .color(.accentColor))
      }
      .widgetAccentable()
    }
    .aspectRatio(1, contentMode: .fit)
  }
}
