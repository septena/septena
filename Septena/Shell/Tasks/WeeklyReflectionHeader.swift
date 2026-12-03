import SwiftUI

// The Weekly Reflection header (docs/USER_STATS_SPEC.md §6, #56). Done and
// Let go lead as two equal numbers: the same face, size and ink, no arrow,
// no red, no comparison with another week. Under them, at most one quiet
// note from the shared core. It draws at the top of the weekly sweep sheet
// (both shells) and of the Logbook on iPhone and iPad; the Mac Logbook draws
// the same value in AppKit (`KitWeeklyReflectionCell`). Nothing shows while
// the synced setting `showReflectionStats` is off.
//
// In the Logbook (`expandable`) the header is the Logbook Rhythm card
// (§6.2, ST3 #818): a tap opens Foundations, Recent weeks and Details under
// a hairline; the next tap closes it. It always opens collapsed.

struct WeeklyReflectionHeader: View {
  /// The local day, from the caller's `DayClock` when it has one.
  var today: String = DayClock.appToday
  /// True in the Logbook: the header opens the Logbook Rhythm. The sweep
  /// sheet keeps the plain header.
  var expandable: Bool = false

  @State private var isOpen = false

  var body: some View {
    // Repaints when the counts or the setting change.
    let _ = StatDays.shared.revision
    if let reflection = WeeklyReflection.current(today: today) {
      if expandable {
        card(reflection)
      } else {
        summary(reflection)
      }
    }
  }

  private func summary(_ reflection: WeeklyReflection) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 28) {
        figure(reflection.done, RegistrySurfaces.weeklyReflectionDoneLabel)
        figure(reflection.letGo, RegistrySurfaces.weeklyReflectionLetGoLabel)
        Spacer(minLength: 0)
      }
      if let note = reflection.note {
        Text(note)
          .font(.septenaMeta)
          .foregroundStyle(Theme.inkSecondary)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func card(_ reflection: WeeklyReflection) -> some View {
    let toggleTitle = isOpen
      ? RegistrySurfaces.logbookRhythmCollapseTitle
      : RegistrySurfaces.logbookRhythmExpandTitle
    return VStack(alignment: .leading, spacing: 0) {
      Button {
        a11yAnimate(.snappy) { isOpen.toggle() }
      } label: {
        summary(reflection)
          .padding(.trailing, 20)
          .overlay(alignment: .topTrailing) {
            Image(systemName: "chevron.down")
              .font(.septenaMetaSmall.weight(.semibold))
              .foregroundStyle(Theme.iconMuted)
              .rotationEffect(.degrees(isOpen ? 180 : 0))
              .accessibilityHidden(true)
          }
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(toggleTitle)
      .accessibilityValue(
        "\(reflection.done.formatted()) \(RegistrySurfaces.weeklyReflectionDoneLabel), "
          + "\(reflection.letGo.formatted()) \(RegistrySurfaces.weeklyReflectionLetGoLabel)")
      .help(toggleTitle)

      if isOpen, let rhythm = LogbookRhythm.current(today: today) {
        LogbookRhythmBody(rhythm: rhythm)
          .padding(.top, 12)
          .transition(.opacity)
      }
    }
  }

  private func figure(_ value: Int, _ label: String) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(value.formatted())
        .font(.septenaHeroMetric())
        .foregroundStyle(Theme.inkPrimary)
      Text(label)
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary)
    }
    .accessibilityElement(children: .combine)
  }
}

// MARK: - Logbook Rhythm body

/// Foundations, Recent weeks and Details under a hairline
/// (docs/USER_STATS_SPEC.md §6.2). No streak, no target, no red, no
/// comparison. The Mac Logbook draws the same parts in AppKit
/// (`KitWeeklyReflectionCell`).
private struct LogbookRhythmBody: View {
  let rhythm: LogbookRhythm

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      Rectangle()
        .fill(Theme.border)
        .frame(height: 1)
        .accessibilityHidden(true)
      foundations
      VStack(alignment: .leading, spacing: 8) {
        sectionTitle(RegistrySurfaces.logbookRhythmRecentWeeksTitle)
        LogbookRhythmChart(rhythm: rhythm)
      }
      LogbookRhythmDetails(rhythm: rhythm)
    }
  }

  private var foundations: some View {
    let cells = rhythm.foundationCells
    // Four cells wrap to two rows on a phone, as on the web.
    #if os(macOS)
    let columns = cells.count
    #else
    let columns = cells.count > 3 ? 2 : cells.count
    #endif
    return VStack(alignment: .leading, spacing: 8) {
      sectionTitle(RegistrySurfaces.logbookRhythmFoundationsTitle)
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16, alignment: .topLeading),
                               count: max(columns, 1)),
                alignment: .leading, spacing: 16) {
        ForEach(cells, id: \.id) { cell in
          VStack(alignment: .leading, spacing: 0) {
            Text(cell.value.formatted())
              .font(.septenaHeroMetric())
              .foregroundStyle(Theme.inkPrimary)
            Text(cell.label)
              .font(.septenaMeta)
              .foregroundStyle(Theme.inkSecondary)
            if let note = cell.note {
              Text(note)
                .font(.septenaMetaMicro)
                .foregroundStyle(Theme.iconMuted)
                .padding(.top, 2)
                .fixedSize(horizontal: false, vertical: true)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityElement(children: .combine)
        }
      }
      Text(RegistrySurfaces.logbookRhythmFoundationsFooter)
        .font(.septenaMetaMicro)
        .foregroundStyle(Theme.iconMuted)
    }
  }

  private func sectionTitle(_ title: String) -> some View {
    Text(title)
      .font(.septenaLabel)
      .foregroundStyle(Theme.inkSecondary)
      .accessibilityAddTraits(.isHeader)
  }
}

// MARK: - Recent weeks

extension LogbookRhythm {
  /// A series' fill: the registry's fruit, the side each appearance draws.
  static func markColor(_ metric: String) -> Color {
    guard let hex = markHex(metric) else { return Theme.inkSecondary }
    let light = RGBTriple.fromHex(hex.light)
    let dark = RGBTriple.fromHex(hex.dark)
    #if os(macOS)
    return Color(nsColor: NSColor(name: nil) { appearance in
      let c = appearance.bestMatch(from: [.darkAqua, .vibrantDark]) != nil ? dark : light
      return NSColor(srgbRed: c.r, green: c.g, blue: c.b, alpha: 1)
    })
    #else
    return Color(uiColor: UIColor { traits in
      let c = traits.userInterfaceStyle == .dark ? dark : light
      return UIColor(red: c.r, green: c.g, blue: c.b, alpha: 1)
    })
    #endif
  }
}

/// Done and Let go per week as paired thin bars on one shared scale, oldest
/// left. No axis, no grid, no average or target line. An empty week is the
/// hairline baseline alone. Pointing at a week (or holding it) shows its
/// line in place of the legend and dims the other weeks.
private struct LogbookRhythmChart: View {
  let rhythm: LogbookRhythm
  @State private var focused: Int?
  @Environment(\.displayScale) private var displayScale

  private static let doneColor = LogbookRhythm.markColor("done")
  private static let letGoColor = LogbookRhythm.markColor("let_go")

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      GeometryReader { proxy in
        let width = proxy.size.width
        Canvas { context, size in
          let line = 1 / displayScale
          context.fill(Path(CGRect(x: 0, y: size.height - line, width: size.width, height: line)),
                       with: .color(Theme.border))
          for index in rhythm.weeks.indices {
            let opacity = focused == nil || focused == index ? 1 : LogbookRhythm.dimmedOpacity
            let bars = rhythm.bars(week: index, in: size)
            for (rect, color) in [(bars.done, Self.doneColor), (bars.letGo, Self.letGoColor)] where rect.height > 0 {
              context.fill(Path(LogbookRhythm.barPath(rect)), with: .color(color.opacity(opacity)))
            }
          }
        }
        .contentShape(Rectangle())
        .onContinuousHover { phase in
          switch phase {
          case .active(let point): focused = rhythm.week(at: point.x, width: width)
          case .ended: focused = nil
          }
        }
        .simultaneousGesture(
          LongPressGesture(minimumDuration: 0.2)
            .sequenced(before: DragGesture(minimumDistance: 0))
            .onChanged { value in
              if case .second(true, let drag?) = value {
                focused = rhythm.week(at: drag.location.x, width: width)
              }
            }
            .onEnded { _ in focused = nil })
      }
      .frame(height: LogbookRhythm.chartHeight)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(RegistrySurfaces.logbookRhythmRecentWeeksChartLabel(count: rhythm.weeks.count))
      .accessibilityChildren {
        ForEach(rhythm.weeks, id: \.start) { week in
          Text(week.label)
        }
      }

      HStack {
        Text(rhythm.startLabel)
        Spacer(minLength: 8)
        Text(RegistrySurfaces.logbookRhythmRecentWeeksThisWeek)
      }
      .font(.septenaMetaMicro)
      .foregroundStyle(Theme.iconMuted)
      .accessibilityHidden(true)

      Group {
        if let focused, rhythm.weeks.indices.contains(focused) {
          Text(rhythm.weeks[focused].label)
        } else {
          HStack(spacing: 16) {
            swatch(Self.doneColor, RegistrySurfaces.weeklyReflectionDoneLabel)
            swatch(Self.letGoColor, RegistrySurfaces.weeklyReflectionLetGoLabel)
          }
        }
      }
      .font(.septenaMetaSmall)
      .foregroundStyle(Theme.inkSecondary)
      .padding(.top, 4)
      .accessibilityHidden(true)
    }
  }

  private func swatch(_ color: Color, _ label: String) -> some View {
    HStack(spacing: 6) {
      RoundedRectangle(cornerRadius: 2)
        .fill(color)
        .frame(width: 8, height: 8)
      Text(label)
    }
  }
}

// MARK: - Details

/// A quiet disclosure, closed by default: this week's and this month's
/// captures (yours, agents') and moves.
private struct LogbookRhythmDetails: View {
  let rhythm: LogbookRhythm
  @State private var isOpen = false

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Button {
        a11yAnimate(.snappy) { isOpen.toggle() }
      } label: {
        HStack(spacing: 4) {
          Text(RegistrySurfaces.logbookRhythmDetailsTitle)
          Image(systemName: "chevron.down")
            .font(.septenaMetaMicro.weight(.semibold))
            .rotationEffect(.degrees(isOpen ? 180 : 0))
            .accessibilityHidden(true)
        }
        .font(.septenaLabel)
        .foregroundStyle(Theme.inkSecondary)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)

      if isOpen {
        Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
          GridRow {
            Color.clear.frame(width: 0, height: 0)
            Text(RegistrySurfaces.logbookRhythmDetailsThisWeek).gridColumnAlignment(.trailing)
            Text(RegistrySurfaces.logbookRhythmDetailsThisMonth).gridColumnAlignment(.trailing)
          }
          .font(.septenaMetaMicro)
          .foregroundStyle(Theme.iconMuted)
          ForEach(rhythm.detailRows, id: \.label) { row in
            Divider().gridCellUnsizedAxes(.horizontal)
            GridRow {
              Text(row.label)
                .font(.septenaMetaSmall)
                .foregroundStyle(Theme.inkPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
              Text(row.week.formatted())
              Text(row.month.formatted())
            }
            .font(.septenaMetaSmall)
            .foregroundStyle(Theme.inkSecondary)
            .accessibilityElement(children: .combine)
          }
        }
        .transition(.opacity)
      }
    }
  }
}
