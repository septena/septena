import AppIntents
import SwiftUI
import WidgetKit

// The Tasks widget in the design language of the app (docs/WIDGETS_V2_SPEC.md
// §6, #1109): the task row of `registry/surfaces.json` `taskRow`, filtered by
// the density of `registry/widgets.json`; colors from tokens
// (`WidgetStyle.swift`); copy from `RegistryWidgets`.
// Adapts automatically to Light, Dark, Tinted/Clear Glass, and Dynamic Type.

struct SeptenaTasksWidgetEntryView: View {
  let entry: SeptenaTasksEntry

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var renderingMode
  @Environment(\.colorScheme) private var scheme

  private var palette: WidgetPalette {
    WidgetPalette(accentId: entry.snapshot.accentId, scheme: scheme, mode: renderingMode)
  }

  var body: some View {
    content
      .widgetURL(TasksWidgetDeepLink.list(id: entry.list.id).url)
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
    case .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge:
      HomeTasksWidgetView(entry: entry, palette: palette, size: family.registrySize)
        .widgetTextSize(step: entry.snapshot.textSizeStep)
    #if os(iOS)
    case .accessoryRectangular:
      AccessoryRectangularTasksView(entry: entry)
    case .accessoryCircular:
      AccessoryCircularTasksView(entry: entry)
    case .accessoryInline:
      AccessoryInlineTasksView(entry: entry)
    #endif
    default:
      HomeTasksWidgetView(entry: entry, palette: palette, size: "medium")
        .widgetTextSize(step: entry.snapshot.textSizeStep)
    }
  }
}

extension WidgetFamily {
  /// The key of `registry/widgets.json` `density.<id>.rows`.
  var registrySize: String {
    switch self {
    case .systemSmall: return "small"
    case .systemLarge: return "large"
    case .systemExtraLarge: return "extraLarge"
    default: return "medium"
    }
  }
}

// MARK: - Home Screen / Desktop

/// What the density draws of a row: `density.<id>.rowItems`, and the options.
private struct RowItems {
  let sun: Bool
  let faded: Bool
  let deadline: Bool
  let scheduled: Bool
  let time: Bool
  let star: Bool
  let place: Bool

  init(_ density: RegistryWidgetDensity, hideSubtitle: Bool, small: Bool) {
    let ids = Set(density.rowItems)
    sun = ids.contains(RegistryTaskRowItemID.taskRowBoxToday.rawValue)
    faded = ids.contains(RegistryTaskRowItemID.taskRowBoxFaded.rawValue)
    deadline = ids.contains(RegistryTaskRowItemID.taskRowDeadline.rawValue)
    scheduled = ids.contains(RegistryTaskRowItemID.taskRowScheduled.rawValue)
    time = ids.contains(RegistryTaskRowItemID.taskRowTime.rawValue)
    star = ids.contains(RegistryTaskRowItemID.taskRowStarred.rawValue)
    // The small widget has no room for the trailing items or the place line.
    place = ids.contains("place") && !hideSubtitle && !small
  }
}

private struct HomeTasksWidgetView: View {
  let entry: SeptenaTasksEntry
  let palette: WidgetPalette
  let size: String

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.widgetContentMargins) private var margins

  private var small: Bool { size == "small" }
  /// Small and medium have the same height: the short widgets.
  private var short: Bool { small || size == "medium" }
  private var list: TasksWidgetListSummary { entry.list }
  private var density: RegistryWidgetDensity { RegistryWidgets.density(entry.configuration.density.registryID) }
  private var items: RowItems {
    RowItems(density, hideSubtitle: entry.configuration.hideSubtitle, small: small)
  }
  /// A small or medium widget uses the tight spacing, so the density's rows fit.
  private var rowSpacing: CGFloat {
    short ? CGFloat(RegistryTokens.Spacing.xs) : WidgetSpacing.row(density)
  }
  private var roomy: Bool { density.id == .roomy }

  var body: some View {
    VStack(alignment: .leading, spacing: rowSpacing) {
      WidgetListHeader(list: list, palette: palette, compact: small)

      if !entry.hasData {
        SignedOutView(compact: small)
      } else if entry.snapshot.isRedacted {
        RedactedCountView(list: list, compact: small)
      } else if list.items.isEmpty && !showsDone {
        AllDoneView(compact: small)
      } else {
        rows
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .padding(.top, -marginCut(margins.top))
    .padding(.bottom, -marginCut(margins.bottom))
  }

  /// How far a short iPhone or iPad widget draws into the system's vertical
  /// margin, so five rows fit. A margin that is already small (StandBy) stays.
  /// The Mac's rows are lower and fit without it.
  private func marginCut(_ margin: CGFloat) -> CGFloat {
    #if os(iOS)
    short ? max(0, margin - WidgetSpacing.shortMargin) : 0
    #else
    0
    #endif
  }

  private var showsDone: Bool { entry.configuration.showCompleted && !list.doneItems.isEmpty }

  /// The rows the density allows for this family.
  private var budget: Int { max(1, density.rows[size] ?? 4) }

  /// One way to fit the rows to the height.
  private struct RowFit: Hashable {
    let count: Int
    let spacing: CGFloat
  }

  /// The ways to try, best first. A short widget closes the gaps before it
  /// drops a row; then every size drops rows (a larger text size, place lines).
  private var fits: [RowFit] {
    let tight: [CGFloat] = short ? [2, 1, 0] : []
    return [RowFit(count: budget, spacing: rowSpacing)]
      + tight.map { RowFit(count: budget, spacing: $0) }
      + stride(from: budget - 1, through: 1, by: -1).map { RowFit(count: $0, spacing: rowSpacing) }
  }

  /// The last row gives up the tail of its title to the "+N more" count: a
  /// line of its own cost a row (mz, 2026-12-02).
  private var rows: some View {
    ViewThatFits(in: .vertical) {
      ForEach(fits, id: \.self) { fit in
        rowStack(limit: fit.count, spacing: fit.spacing)
      }
    }
  }

  private func rowStack(limit: Int, spacing: CGFloat) -> some View {
    let open = Array(list.items.prefix(limit))
    let done = showsDone ? Array(list.doneItems.prefix(max(0, limit - open.count))) : []
    let hidden = max(0, list.count - open.count)
    return VStack(alignment: .leading, spacing: spacing) {
      ForEach(Array(open.enumerated()), id: \.element.id) { index, item in
        TaskRowView(item: item, list: list, day: entry.snapshot.day, palette: palette, items: items, small: small, roomy: roomy,
                    more: hidden > 0 && done.isEmpty && index == open.count - 1 ? RegistryWidgets.more(count: hidden) : nil)
          .transition(reduceMotion ? .identity : .push(from: .bottom))
      }
      ForEach(done) { item in
        TaskRowView(item: item, list: list, day: entry.snapshot.day, palette: palette, items: items, small: small, roomy: roomy)
          .transition(reduceMotion ? .identity : .push(from: .bottom))
      }
      if hidden > 0 && !done.isEmpty {
        Spacer(minLength: 0)
        // With done rows below, "+N more" sits in the bottom-right corner, under the rows.
        HStack {
          Spacer(minLength: 0)
          Text(RegistryWidgets.more(count: hidden))
            .widgetFont(.meta)
            .foregroundStyle(.secondary)
        }
      }
    }
  }
}

// MARK: - Rows

private struct TaskRowView: View {
  let item: TasksWidgetTaskItem
  let list: TasksWidgetListSummary
  let day: String
  let palette: WidgetPalette
  let items: RowItems
  let small: Bool
  let roomy: Bool
  /// The "+N more" count, drawn at the right end of the last row.
  var more: String? = nil

  private var isDone: Bool { item.box == .done }
  private var isFadedMark: Bool { items.faded && TasksWidgetRowRules.showsFaded(item) }

  var body: some View {
    HStack(alignment: .center, spacing: 6) {
      boxControl
      Link(destination: TasksWidgetDeepLink.task(id: item.id).url) {
        HStack(alignment: .center, spacing: 6) {
          VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
              Text(item.title)
                .widgetFont(small ? .body : .row)
                .foregroundStyle(isDone || isFadedMark ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary))
                .lineLimit(1)
              if items.star && item.isStarred && !isDone {
                // taskRow.starred: the star of `action.star`, in todayAccent.
                Image(systemName: RegistryIcons.sfSymbol(for: "action.star", on: true))
                  .widgetFont(.meta)
                  .foregroundStyle(palette.todayAccent)
                  .widgetAccentable()
              }
            }
            placeLine
          }
          Spacer(minLength: 4)
          if let more {
            Text(more)
              .widgetFont(.meta)
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .fixedSize()
          } else if !small && !isDone { trailing }
        }
        .invalidatableContent()
        .contentShape(Rectangle())
      }
    }
  }

  // MARK: Box

  /// The box. A proposal has no box action in a widget: it is a `Link` that
  /// opens the task (spec §4.4). A done row's box reopens it.
  @ViewBuilder private var boxControl: some View {
    let box = WidgetBox(
      kind: kind,
      faded: isFadedMark,
      sun: items.sun && TasksWidgetRowRules.showsTodaySun(item, listKind: list.kind, day: day),
      palette: palette)
    switch item.box {
    case .proposal:
      Link(destination: TasksWidgetDeepLink.task(id: item.id).url) { boxTarget(box) }
    case .done:
      Button(intent: ReopenTaskWidgetIntent(taskID: item.id)) { boxTarget(box) }
        .buttonStyle(.plain)
        .accessibilityLabel(RegistryTaskChrome.a11yReopenTaskFormat(title: item.title))
    case .open:
      Button(intent: CompleteTaskWidgetIntent(taskID: item.id)) { boxTarget(box) }
        .buttonStyle(.plain)
        .accessibilityLabel(RegistryTaskChrome.a11yCompleteTaskFormat(title: item.title))
    }
  }

  private var kind: WidgetBox.Kind {
    switch item.box {
    case .open: return .open
    case .proposal: return .proposal
    case .done: return .done
    }
  }

  private func boxTarget(_ box: WidgetBox) -> some View {
    // The hit area is wider than tall: the row height stays close to the
    // text height, so more rows fit. WidgetKit taps are not fine-grained.
    box
      .frame(width: WidgetBox.size + 8, height: WidgetBox.size + 2)
      .contentShape(Rectangle())
  }

  // MARK: Place

  /// `<area emoji> <area>`, `<filler dot> <area>`, or `<project glyph>
  /// <project>`. An area list shows only projects, a project list nothing.
  @ViewBuilder private var placeLine: some View {
    if items.place, let title = item.subtitle, !title.isEmpty, let placeKind = item.placeKind,
       list.kind != .project, !(list.kind == .area && placeKind == .area) {
      HStack(spacing: 3) {
        switch placeKind {
        case .project:
          Image(systemName: RegistryIcons.sfSymbol(for: "place.project"))
            .widgetFont(.meta)
        case .area:
          if let emoji = item.placeEmoji, !emoji.isEmpty {
            Text(emoji).widgetFont(.meta)
          } else {
            // The area's filler dot, as the app draws it (`AreaIcon`).
            Circle().fill(.tertiary).frame(width: 4, height: 4)
          }
        }
        Text(title)
          .widgetFont(.meta)
          .lineLimit(1)
      }
      .foregroundStyle(.secondary)
    }
  }

  // MARK: Trailing items

  private var deadline: TasksWidgetRowRules.Deadline? {
    items.deadline ? TasksWidgetRowRules.deadline(item.deadline, day: day) : nil
  }

  /// The When day: the rule is in `TasksWidgetRowRules` (a deadline replaces it).
  private var scheduledDay: String? {
    items.scheduled ? TasksWidgetRowRules.scheduledDay(item, listKind: list.kind, day: day) : nil
  }

  private var timeText: String? {
    items.time ? (item.timeBadge ?? item.startTime) : nil
  }

  @ViewBuilder private var trailing: some View {
    if deadline != nil || scheduledDay != nil || timeText != nil {
      if roomy {
        VStack(alignment: .trailing, spacing: 1) { trailingItems }
      } else {
        HStack(spacing: 6) { trailingItems }
      }
    }
  }

  @ViewBuilder private var trailingItems: some View {
    if let deadline {
      // Late and due today are both red (`taskRow.deadline` `alertColor`).
      meta(.taskRowDeadline, WidgetLabels.deadline(deadline, today: day), red: deadline.isAlert)
    }
    if let scheduledDay {
      meta(.taskRowScheduled, WidgetLabels.day(scheduledDay, today: day), red: false)
    }
    if let timeText {
      meta(.taskRowTime, timeText, red: false)
    }
  }

  /// A mono item with its registry glyph. A red deadline is still a date: the
  /// flag and the mono face stay, only the color turns red.
  private func meta(_ id: RegistryTaskRowItemID, _ text: String, red: Bool) -> some View {
    return HStack(spacing: 3) {
      if let symbol = RegistryTaskRow.item(id).sfSymbol {
        Image(systemName: symbol).widgetFont(.meta)
      }
      Text(text)
        .widgetFont(.meta, mono: true)
        .lineLimit(1)
    }
    .foregroundStyle(red ? AnyShapeStyle(palette.overdueRed) : AnyShapeStyle(.secondary))
  }
}

// MARK: - Chrome

private struct WidgetListHeader: View {
  let list: TasksWidgetListSummary
  let palette: WidgetPalette
  let compact: Bool

  /// The icon id of the list (`icons.json`), for the `multicolorGlyphs` rule.
  private var iconID: String {
    switch list.kind {
    case .today: return "list.today"
    case .upcoming: return "list.upcoming"
    case .anytime: return "list.anytime"
    case .starred: return "list.starred"
    case .project: return "place.project"
    case .area: return "place.area"
    }
  }

  var body: some View {
    HStack(spacing: 6) {
      Image(systemName: list.symbol)
        .widgetFont(compact ? .body : .header, weight: .semibold)
        .foregroundStyle(palette.glyph(iconID))
        .widgetAccentable()
        // The glyph centres over the checkboxes below: the same width as a
        // row's box target (mz, 2026-12-02).
        .frame(width: WidgetBox.size + 8)

      Text(list.title)
        .widgetFont(compact ? .body : .header, weight: .semibold)
        .foregroundStyle(.primary)
        .lineLimit(1)

      if list.count > 0 {
        Text("\(list.count)")
          .widgetFont(.count, weight: .medium)
          .foregroundStyle(.secondary)
      }

      Spacer(minLength: 4)

      let quickAdd = RegistryWidgets.control(.quickAdd)
      Link(destination: TasksWidgetDeepLink.quickAdd.url) {
        // A round accent button with the plus in the accent's check ink.
        Image(systemName: quickAdd.sfSymbol)
          .widgetFont(.count, weight: .bold)
          .foregroundStyle(palette.checkInk)
          .frame(width: 24, height: 24)
          .background(palette.accent, in: Circle())
          .widgetAccentable()
          .contentShape(Circle())
      }
      .accessibilityLabel(quickAdd.title)
    }
  }
}

private struct AllDoneView: View {
  let compact: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Spacer(minLength: 0)
      HStack(spacing: 6) {
        Image(systemName: RegistryIcons.sfSymbol(for: "action.complete"))
          .widgetFont(compact ? .body : .row)
          .foregroundStyle(.secondary)
        Text(RegistryWidgets.allDone)
          .widgetFont(compact ? .meta : .body)
          .foregroundStyle(.secondary)
      }
      Spacer(minLength: 0)
    }
  }
}

/// No snapshot yet: the app has not signed in or has not run.
private struct SignedOutView: View {
  let compact: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Spacer(minLength: 0)
      Text(RegistryWidgets.signedOut)
        .widgetFont(compact ? .meta : .body)
        .foregroundStyle(.secondary)
      Spacer(minLength: 0)
    }
  }
}

private struct RedactedCountView: View {
  let list: TasksWidgetListSummary
  let compact: Bool

  private var countPhrase: String {
    if list.count == 0 { return RegistryWidgets.allDone }
    return list.kind == .today ? RegistryWidgets.redactedToday(count: list.count) : RegistryWidgets.unlockToSee
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Spacer(minLength: 0)
      HStack(spacing: 6) {
        Image(systemName: RegistryIcons.sfSymbol(for: "privacy.locked"))
          .widgetFont(.meta)
          .foregroundStyle(.secondary)
        Text(countPhrase)
          .widgetFont(compact ? .meta : .body, weight: .medium)
          .foregroundStyle(.primary)
      }
      if !compact && list.kind == .today && list.count > 0 {
        Text(RegistryWidgets.unlockToSee)
          .widgetFont(.meta)
          .foregroundStyle(.secondary)
      }
      Spacer(minLength: 0)
    }
  }
}

// MARK: - iOS Lock Screen Accessories

#if os(iOS)
private struct AccessoryRectangularTasksView: View {
  let entry: SeptenaTasksEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 4) {
        Image(systemName: entry.list.symbol)
          .font(.caption2.weight(.semibold))
        Text(entry.list.title)
          .font(.caption2.weight(.semibold))
        Spacer()
        if entry.list.count > 0 {
          Text("\(entry.list.count)")
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
      }

      if !entry.hasData {
        Text(RegistryWidgets.signedOut)
          .font(.caption)
          .foregroundStyle(.secondary)
      } else if entry.snapshot.isRedacted {
        Text(entry.list.count == 0 ? RegistryWidgets.allDone : RegistryWidgets.redactedToday(count: entry.list.count))
          .font(.caption)
          .foregroundStyle(.secondary)
      } else if entry.list.items.isEmpty {
        Text(RegistryWidgets.allDone)
          .font(.caption)
          .foregroundStyle(.secondary)
      } else {
        ForEach(entry.list.items.prefix(2)) { item in
          Text(item.title)
            .font(.caption)
            .lineLimit(1)
        }
      }
    }
  }
}

private struct AccessoryCircularTasksView: View {
  let entry: SeptenaTasksEntry

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: 1) {
        if entry.list.count > 0 {
          Text("\(entry.list.count)")
            .font(.title3.weight(.semibold))
          Image(systemName: entry.list.symbol)
            .font(.caption2)
            .foregroundStyle(.secondary)
        } else {
          Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
            .font(.body.weight(.semibold))
        }
      }
    }
  }
}

private struct AccessoryInlineTasksView: View {
  let entry: SeptenaTasksEntry

  var body: some View {
    if entry.list.count == 0 {
      Label(RegistryWidgets.allDone, systemImage: RegistryIcons.sfSymbol(for: "onboarding.done"))
    } else if entry.list.kind == .today {
      Text(RegistryWidgets.redactedToday(count: entry.list.count))
    } else {
      Text("\(entry.list.count) · \(entry.list.title)")
    }
  }
}
#endif
