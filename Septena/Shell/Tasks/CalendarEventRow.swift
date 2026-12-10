import EventKit
import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

/// A read-only calendar-event row for the Tasks lists (Today + Upcoming).
///
/// Mirrors `CheckableRow`'s metrics: the same leading column width, the same
/// title font, title band and `rowHInset` / `rowVInset` paddings. An event row
/// is as tall as a task row and its title starts at the same X (mz,
/// 2026-12-10: the condensed strip read smaller than the tasks).
/// Septena never writes events (`CalendarBridge` is read-only). A tap opens
/// the event in the system Calendar app (`CalendarEventOpener`), and an event
/// that has ended draws struck through, like a done task.
struct CalendarEventRow: View {
  /// A value, not the `EKEvent`: the Today launch snapshot draws the same row
  /// before EventKit opens (docs/LAUNCH_PERF.md).
  let event: CalendarAgendaItem

  init(event: CalendarAgendaItem) { self.event = event }
  init(event: EKEvent) { self.event = CalendarAgendaItem(event) }

  @Environment(\.rowHInset) private var rowHInset
  @Environment(\.rowVInset) private var rowVInset
  @Environment(DayClock.self) private var clock

  /// Locale-aware short start time. Nil for all-day events, which read as a
  /// plain titled bar with no clock.
  private var timeLabel: String? {
    guard !event.isAllDay else { return nil }
    return Self.timeFormatter.string(from: event.startDate)
  }

  /// The event's title, never blank. Busy blocks, private or declined
  /// invites and some imported calendars hand us a nil, empty or
  /// whitespace-only title, which drew a blank agenda line. Trim and fall back
  /// so every row reads as something.
  private var displayTitle: String {
    let trimmed = event.title.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? "Event" : trimmed
  }

  var body: some View {
    // `clock.now` ticks each minute, so a meeting strikes through when it ends.
    let ended = event.hasEnded(at: clock.now)
    Button {
      CalendarEventOpener.open(event)
    } label: {
      HStack(alignment: .center, spacing: Theme.iconTextGap) {
        // The time rides the same `checkboxTap` column (centered + nudged) as
        // the row checkboxes, so the title lands on the shared task-title X.
        // All-day events leave the column empty but still reserved. A ZStack,
        // not a Group: a Group with no child (an all-day event) drops the
        // `.frame` with it, so the column collapsed.
        ZStack {
          if let timeLabel {
            Text(timeLabel)
              .font(.septenaMeta)
              .monospacedDigit()
              .lineLimit(1)
              // The time is wider than the `checkboxTap` column it centers in,
              // so pin it to its one-line width and let it overflow.
              .fixedSize(horizontal: true, vertical: false)
              .foregroundStyle(Theme.inkSecondary)
          }
        }
        .frame(width: Theme.checkboxTap, alignment: .center)
        .offset(x: -Theme.checkboxLeadingNudge)
        // Same title treatment as `CheckableRow`: task-title font, the
        // checkbox-high title band, and a done task's strike and fade.
        Text(displayTitle)
          .strikethrough(ended)
          .font(.septenaTaskTitle)
          .foregroundStyle(event.isAllDay || ended ? Theme.inkSecondary : Theme.inkPrimary)
          .opacity(ended ? 0.5 : 1)
          .lineLimit(1)
          .truncationMode(.tail)
          .frame(minHeight: Theme.checkboxTap, alignment: .center)
        Spacer(minLength: 0)
      }
      .padding(.horizontal, rowHInset)
      .padding(.vertical, rowVInset)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityLabel(accessibilityText)
    .accessibilityAddTraits(.isButton)
  }

  private var accessibilityText: String {
    if let timeLabel { return "\(timeLabel), \(displayTitle)" }
    return "All day, \(displayTitle)"
  }

  private static let timeFormatter: DateFormatter = {
    let f = DateFormatter()
    f.locale = .current
    f.timeStyle = .short
    f.dateStyle = .none
    return f
  }()
}

/// Opens an agenda event in the system Calendar app, the same way on every
/// Apple platform: Septena shows the agenda, Calendar owns the event.
/// iOS: `calshow:` takes seconds since the reference date and opens Calendar
/// at that moment. macOS: `ical://ekevent/<calendarItemIdentifier>` opens
/// the event itself (undocumented, community-tested; a recurring event opens
/// its first occurrence). If the link fails, Calendar opens on its own.
enum CalendarEventOpener {
  @MainActor
  static func open(_ event: CalendarAgendaItem) {
    #if os(macOS)
    if let id = event.calendarItemID,
       let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
       let url = URL(string: "ical://ekevent/\(encoded)?method=show&options=more"),
       NSWorkspace.shared.open(url) {
      return
    }
    if let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.iCal") {
      NSWorkspace.shared.openApplication(at: app, configuration: .init())
    }
    #elseif os(iOS)
    let seconds = Int(event.startDate.timeIntervalSinceReferenceDate)
    if let url = URL(string: "calshow:\(seconds)") {
      UIApplication.shared.open(url)
    }
    #endif
  }
}

extension EKEvent {
  /// A stable identity for `ForEach`. `eventIdentifier` is shared across the
  /// occurrences of a recurring event, so it's paired with the start instant to
  /// keep each occurrence distinct (and to survive a nil identifier).
  var calendarRowID: String {
    "\(eventIdentifier ?? "evt")@\(startDate.timeIntervalSince1970)"
  }
}
