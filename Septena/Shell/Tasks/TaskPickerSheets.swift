import SwiftUI

// The three modal pickers a task row can open — When (date), Repeat
// (recurrence), and Move (area/project). Self-contained sheet UI; split out of
// TaskComponents.swift, which was carrying them alongside the row primitives.

// MARK: - Embedded presentation

/// A task picker drawn inside the task page's attribute card instead of a
/// sheet. It is the same picker view (ADR 0029: one picker per attribute);
/// only its frame changes. Embedded, a picker has no navigation bar, no
/// Cancel (the row collapses it) and no inner vertical scroll (the page
/// scrolls), and "close" collapses the card instead of dismissing a sheet.
struct TaskPickerEmbedding {
  let close: () -> Void
}

extension EnvironmentValues {
  /// Set by the task page on the picker it embeds. Nil means the picker is a sheet.
  @Entry var taskPickerEmbedding: TaskPickerEmbedding? = nil
}

/// A vertical scroll in a sheet, plain content when embedded in the page.
private struct TaskPickerScroll<Content: View>: View {
  let embedded: Bool
  @ViewBuilder let content: Content

  var body: some View {
    if embedded { content } else { ScrollView { content } }
  }
}

/// The search field an embedded picker draws itself: `.searchable` needs the
/// navigation bar that only the sheet has.
struct TaskPickerFilterField: View {
  let placeholder: String
  let systemImage: String
  @Binding var text: String

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: systemImage)
        .foregroundStyle(Theme.inkSecondary)
      TextField(placeholder, text: $text)
        .textFieldStyle(.plain)
    }
    .padding(.horizontal, 12)
    .padding(.vertical, 9)
    .background(Theme.mutedSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
  }
}

// MARK: - Date picker sheet

/// Shared picker for both "When" (scheduled) and "Deadline" (due) — the modal
/// wrapper around `TaskDateBoard`, which owns the layout and is the same board
/// the composer's When and Deadline pills expand and the AppKit shell's ⌘S /
/// ⌘⇧D popover mirrors.
///
/// Only the title and the registry rows differ between When and Deadline. Each
/// control commits and dismisses, so there is no confirm button. What this
/// replaced: a four-chip quick row (Today / Tomorrow / This weekend / Next
/// week) above a strip that ALREADY held every one of those days — Today
/// appeared twice — plus a "Set Date · Wed, Jul 8" button only the calendar
/// path needed. The separate Today row went the same way; today is the
/// strip's first cell.
struct DatePickerSheet: View {
  @Environment(DayClock.self) private var clock
  @Environment(SectionTheme.self) private var theme
  let title: String
  let attribute: RegistryDateBoardAttribute
  let initialDate: Date?
  /// The Today flag is set and no date is. The board marks today's cell.
  let initialToday: Bool
  /// From a list command, for tasks that are all in Today: the strip starts
  /// at tomorrow (docs/TASK_ROW_MENU_SPEC.md).
  let startsTomorrow: Bool
  /// When only, from a list: the deadline day when that deadline is the only
  /// reason the task is on Today. The board says so above the strip (#1862).
  let deadlineReasonDay: String?
  /// When only: the Repeat row's title. nil hides the row.
  let repeatLabel: String?
  /// The Repeat row: the caller opens the Repeat editor once this sheet has
  /// dismissed.
  let onRepeat: (() -> Void)?
  /// When only: the time slot editor under the board. A time change applies
  /// at once and does not close the sheet. Nil hides the time controls (Deadline).
  let onTimeSlotChange: ((String?, Int?) -> Void)?
  /// When only: the rows of the attributes folded into When (Deadline,
  /// Remind). Each closes this picker, then hands over to its own control.
  let folded: [TaskDateBoardFoldedRow]
  let onPick: (Date?) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.taskPickerEmbedding) private var embedding

  @State private var startTime: String?
  @State private var durationMinutes: Int?
  @State private var showTimeControls: Bool

  init(title: String, attribute: RegistryDateBoardAttribute,
       initialDate: Date?, initialToday: Bool = false, startsTomorrow: Bool = false, deadlineReasonDay: String? = nil,
       initialStartTime: String? = nil, initialDurationMinutes: Int? = nil,
       onTimeSlotChange: ((String?, Int?) -> Void)? = nil,
       repeatLabel: String? = nil, onRepeat: (() -> Void)? = nil,
       folded: [TaskDateBoardFoldedRow] = [],
       onPick: @escaping (Date?) -> Void) {
    self.title = title
    self.attribute = attribute
    self.initialDate = initialDate
    self.initialToday = initialToday
    self.startsTomorrow = startsTomorrow
    self.deadlineReasonDay = deadlineReasonDay
    self.onTimeSlotChange = onTimeSlotChange
    self.repeatLabel = repeatLabel
    self.onRepeat = onRepeat
    self.folded = folded
    self.onPick = onPick
    _startTime = State(initialValue: initialStartTime)
    _durationMinutes = State(initialValue: initialDurationMinutes)
    _showTimeControls = State(initialValue: initialStartTime != nil)
  }

  private var cal: Calendar { Calendar.current }
  private var anchorDay: Date {
    cal.startOfDay(for: SeptenaDate.parse(clock.today) ?? clock.now)
  }

  /// Fitted sheet height: 7-day strip (today first) + the Tomorrow, calendar and
  /// Clear rows. `.large` stays available as a drag-up fallback for big Dynamic Type.
  static let sheetHeight: CGFloat = 288
  /// Extra height when the board carries the Repeat row.
  static let repeatRowHeight: CGFloat = 44
  /// Extra height for the deadline reason line above the strip.
  static let reasonRowHeight: CGFloat = 28
  /// Extra height for the When sheet's time row (and its duration chips once open).
  static let timeRowHeight: CGFloat = 96

  /// The fitted height for this sheet, Repeat row and time row included.
  static func fittedHeight(showsRepeat: Bool, showsTime: Bool = false, foldedRows: Int = 0,
                           showsReason: Bool = false) -> CGFloat {
    sheetHeight + (showsRepeat ? repeatRowHeight : 0) + (showsTime ? timeRowHeight : 0)
      + (showsReason ? reasonRowHeight : 0)
      + CGFloat(foldedRows) * repeatRowHeight
  }

  /// The detents every host uses for this sheet (ADR 0029: one picker, one presentation).
  static func detents(showsRepeat: Bool, showsTime: Bool, foldedRows: Int = 0,
                       showsReason: Bool = false) -> Set<PresentationDetent> {
    [.height(fittedHeight(showsRepeat: showsRepeat, showsTime: showsTime, foldedRows: foldedRows,
                          showsReason: showsReason)), .large]
  }

  var body: some View {
    if embedding != nil {
      content
    } else {
      NavigationStack {
        content
          .padding(.bottom, 12)
          .navigationTitle(title)
          .septenaInlineTitle()
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              DrawerCloseButton { dismiss() }
            }
          }
      }
      .macSheetFrame(width: 420, height: Self.fittedHeight(showsRepeat: onRepeat != nil,
                                                           showsTime: onTimeSlotChange != nil,
                                                           foldedRows: folded.count,
                                                           showsReason: deadlineReasonDay != nil) + 60)
    }
  }

  private var content: some View {
    VStack(spacing: 0) {
      TaskDateBoard(
        attribute: attribute,
        selected: initialDate.map { cal.startOfDay(for: $0) },
        todayActive: initialToday
          || (initialDate.map { cal.isDate($0, inSameDayAs: anchorDay) } ?? false),
        startsTomorrow: startsTomorrow,
        deadlineReasonDay: deadlineReasonDay,
        repeatLabel: onRepeat == nil ? nil : repeatLabel,
        onRepeat: onRepeat.map { open in { close(); open() } },
        onAddTime: onTimeSlotChange == nil || timeControlsOpen ? nil : { openTimeControls() },
        folded: folded.map { row in
          TaskDateBoardFoldedRow(id: row.id, symbol: row.symbol, title: row.title,
                                 value: row.value, isAlert: row.isAlert) { close(); row.action() }
        },
        onToday: { commit(anchorDay) },
        onPick: { commit($0) },
        onClear: { commit(nil) })
      .padding(.horizontal, Theme.hPadding)
      .padding(.top, 6)

      if onTimeSlotChange != nil, timeControlsOpen {
        timeControls
          .padding(.horizontal, Theme.hPadding)
      }

      if embedding == nil { Spacer(minLength: 0) }
    }
  }

  private func close() {
    if let embedding { embedding.close() } else { dismiss() }
  }

  private var timeControlsOpen: Bool { showTimeControls || startTime != nil }

  private func openTimeControls() {
    a11yAnimate(.snappy(duration: 0.2)) {
      showTimeControls = true
      setSlot(startTime ?? "09:00", durationMinutes)
    }
  }

  /// Start time and duration, the same controls as the AppKit date popover.
  /// They replace the board's Add time row and keep its inset.
  private var timeControls: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        TaskDateBoardRowLabel(symbol: RegistryIcons.sfSymbol(for: "date.time"),
                              title: RegistryTaskPickers.timeLabel)
        Spacer()
        DatePicker(
          RegistryTaskPickers.startTimeLabel,
          selection: Binding(
            get: { TaskTimeSlot.pickerDate(from: startTime) },
            set: { setSlot(TaskTimeSlot.hhmm(from: $0), durationMinutes) }
          ),
          displayedComponents: .hourAndMinute
        )
        .labelsHidden()
        Button(RegistryTaskPickers.clearTimeTitle) {
          a11yAnimate(.snappy(duration: 0.18)) {
            setSlot(nil, nil)
            showTimeControls = false
          }
        }
        .buttonStyle(.plain)
        .font(.septenaCaption)
        .foregroundStyle(Theme.inkSecondary)
        .contentShape(Rectangle())
      }

      HStack(spacing: 6) {
        ForEach(TaskTimeSlot.quickDurations, id: \.minutes) { preset in
          SelectableChip(preset.label,
                         isSelected: durationMinutes == preset.minutes,
                         tint: theme.accent) {
            Haptics.selection()
            a11yAnimate(.snappy(duration: 0.18)) {
              setSlot(startTime ?? "09:00",
                      durationMinutes == preset.minutes ? nil : preset.minutes)
            }
          }
        }
        Spacer(minLength: 0)
      }
    }
    .padding(.horizontal, TaskDateBoardRow.horizontalPadding)
    .padding(.vertical, 8)
  }

  private func setSlot(_ start: String?, _ duration: Int?) {
    startTime = start
    durationMinutes = start == nil ? nil : duration
    onTimeSlotChange?(startTime, durationMinutes)
  }

  private func commit(_ day: Date?) {
    onPick(day.map { cal.startOfDay(for: $0) })
    close()
  }
}

// MARK: - Shared picker presentation

extension View {
  /// The one presentation every task picker uses, whether a composer pill, the
  /// task page or a row menu opens it (ADR 0029: one picker per attribute).
  func taskPickerChrome(_ detents: Set<PresentationDetent>) -> some View {
    presentationDetents(detents)
      .presentationBackground(.thinMaterial)
      .presentationCornerRadius(Theme.cornerRadius)
  }
}

/// Detents per picker, so the pill and the row menu size the same sheet the same way.
enum TaskPickerDetents {
  static let move: Set<PresentationDetent> = [.large, .medium]
  static let standard: Set<PresentationDetent> = [.medium, .large]
}

// MARK: - Reminder picker sheet (TR2)

/// Progressive-disclosure Reminder sheet for iOS/iPadOS row context menus.
struct ReminderPickerSheet: View {
  @Environment(SectionTheme.self) private var theme
  let initial: TaskReminder?
  let onPick: (TaskReminder?) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.taskPickerEmbedding) private var embedding

  @State private var pickedDate: Date
  @State private var mode: TaskReminderMode
  @State private var showOptions: Bool
  @State private var notificationsDenied = false

  init(initial: TaskReminder?, onPick: @escaping (TaskReminder?) -> Void) {
    self.initial = initial
    self.onPick = onPick
    let defaultDate = initial?.effectiveFireDate()
      ?? TaskReminder.quickPresets().first?.date
      ?? DayClock.appNow.addingTimeInterval(3600)
    _pickedDate = State(initialValue: defaultDate)
    _mode = State(initialValue: initial?.mode ?? .floating)
    _showOptions = State(initialValue: initial?.mode == .fixed)
  }

  private func save(_ reminder: TaskReminder?) {
    if reminder != nil {
      Task { await TaskReminderScheduler.shared.requestAuthorizationIfNeeded() }
    }
    onPick(reminder)
    close()
  }

  private func close() {
    if let embedding { embedding.close() } else { dismiss() }
  }

  var body: some View {
    // A VStack, never a Group: `.task` on a Group attaches per child (AGENTS.md).
    VStack(spacing: 0) {
      if embedding != nil {
        content
      } else {
        NavigationStack {
          content
            .navigationTitle(RegistryTaskPickers.reminderTitle)
            .septenaInlineTitle()
        }
        .macSheetFrame(width: 440, height: 340)
      }
    }
    .task {
      notificationsDenied = await TaskReminderScheduler.shared.authorizationStatus() == .denied
    }
  }

  private var content: some View {
    VStack(spacing: 0) {
      TaskPickerScroll(embedded: embedding != nil) {
        VStack(alignment: .leading, spacing: 14) {
          if notificationsDenied {
            Button {
              TaskReminderScheduler.openNotificationSettings()
            } label: {
              HStack(spacing: 8) {
                Image(systemName: RegistryIcons.sfSymbol(for: "action.reminder_off"))
                Text(RegistryTaskPickers.reminderNotificationsOff)
                  .font(.subheadline.weight(.medium))
                Spacer(minLength: 0)
              }
              .foregroundStyle(Theme.overdueRed)
              .padding(12)
              .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 12))
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
          }

          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(TaskReminder.quickPresets(), id: \.title) { preset in
                SelectableChip(preset.title, isSelected: false, tint: theme.accent) {
                  save(TaskReminder.make(date: preset.date, mode: mode))
                }
              }
            }
          }

          VStack(alignment: .leading, spacing: 12) {
            DatePicker(
              RegistryTaskPickers.reminderRemindAt,
              selection: $pickedDate,
              displayedComponents: [.date, .hourAndMinute]
            )
            .datePickerStyle(.compact)

            Button {
              a11yAnimate(.snappy(duration: 0.2)) { showOptions.toggle() }
            } label: {
              HStack(spacing: 6) {
                Image(systemName: RegistryIcons.sfSymbol(for: showOptions ? "ui.chevron_down" : "ui.chevron_right"))
                  .font(.caption.weight(.semibold))
                Text(showOptions ? RegistryTaskPickers.reminderHideTimeZoneOptions : RegistryTaskPickers.reminderTimeZoneOptions)
                  .font(.subheadline.weight(.medium))
                Spacer(minLength: 0)
              }
              .foregroundStyle(Theme.inkSecondary)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if showOptions {
              Toggle(
                RegistryTaskPickers.reminderFixedTimeZone,
                isOn: Binding(
                  get: { mode == .fixed },
                  set: { mode = $0 ? .fixed : .floating }
                )
              )
              .tint(theme.accent)
            }
          }
          .padding(16)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 16))
        }
        .padding(.horizontal, Theme.hPadding)
        .padding(.top, 12)
      }

      HStack(spacing: 10) {
        if initial != nil {
          Button {
            Haptics.commit()
            save(nil)
          } label: {
            Text(RegistryTaskPickers.reminderClear)
          }
          .buttonStyle(.bordered)
          .tint(Theme.inkPrimary)
        }

        Spacer(minLength: 0)

        // Embedded, collapsing the row is Cancel.
        if embedding == nil {
          Button(RegistryPrompts.cancelTitle) { dismiss() }
            .buttonStyle(.bordered)
        }

        Button(RegistryWaiting.confirmTitle) {
          save(TaskReminder.make(date: pickedDate, mode: mode))
        }
        .buttonStyle(.borderedProminent)
        .tint(theme.accent)
      }
      .padding(.horizontal, Theme.hPadding)
      .padding(.vertical, 14)
    }
  }
}

// MARK: - Recurrence picker sheet

/// "Repeat" — set or clear a recurrence rule. The iOS and AppKit editors use
/// the same compact Things-inspired structure: a mode picker in the heading,
/// one explanatory rule card, and a small action footer.
struct RecurrencePickerSheet: View {
  @Environment(SectionTheme.self) private var theme
  let initial: Recurrence?
  /// A fixed-schedule rule anchors on the task's scheduled date. Without one it
  /// silently degrades into an after-completion rule, so the toggle is held ON
  /// and explained rather than offering a choice that doesn't do what it says.
  var hasScheduledDate: Bool = true
  /// Optional YYYY-MM-DD scheduled date for live "Next: …" preview.
  var scheduledDate: String? = nil
  let initialPaused: Bool
  let onPick: (Recurrence?) -> Void
  let onPauseChanged: ((Bool) -> Void)?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.taskPickerEmbedding) private var embedding

  private func close() {
    if let embedding { embedding.close() } else { dismiss() }
  }

  private enum MonthlyMode: Int, CaseIterable {
    case anchor = 0
    case dayOfMonth = 1
    case ordinal = 2
  }

  private static let nextPreviewFormatter: DateFormatter = {
    let f = DateFormatter()
    f.setLocalizedDateFormatFromTemplate("EEEMMMd")
    return f
  }()

  @State private var unit: Recurrence.Unit
  @State private var interval: Int
  @State private var afterCompletion: Bool
  @State private var missed: MissedRepeatBehavior?
  @State private var paused: Bool
  @State private var weekdays: Set<Int>
  @State private var monthlyMode: MonthlyMode
  @State private var monthDay: Int
  @State private var ordinal: Int
  @State private var ordinalWeekdayNum: Int
  @State private var showCustom: Bool

  init(initial: Recurrence?, onPick: @escaping (Recurrence?) -> Void) {
    self.init(initial: initial, hasScheduledDate: true, scheduledDate: nil,
              initialPaused: false, onPick: onPick, onPauseChanged: nil)
  }

  init(initial: Recurrence?, hasScheduledDate: Bool,
       scheduledDate: String? = nil,
       initialPaused: Bool = false,
       onPick: @escaping (Recurrence?) -> Void,
       onPauseChanged: ((Bool) -> Void)? = nil) {
    self.initial = initial
    self.hasScheduledDate = hasScheduledDate
    self.scheduledDate = scheduledDate
    self.initialPaused = initialPaused
    self.onPick = onPick
    self.onPauseChanged = onPauseChanged
    _unit = State(initialValue: initial?.unit ?? .day)
    _interval = State(initialValue: initial?.interval ?? 1)
    // With no date the effective anchor IS completion — show what will happen.
    _afterCompletion = State(initialValue: hasScheduledDate ? (initial?.afterCompletion ?? true) : true)
    _missed = State(initialValue: initial?.missed)
    _paused = State(initialValue: initialPaused)
    _weekdays = State(initialValue: Set(initial?.weekdays ?? []))
    let anchor = scheduledDate.flatMap(SeptenaDate.parse) ?? DayClock.appNow
    let cal = Calendar.current
    let anchorDay = cal.component(.day, from: anchor)
    let anchorOrdinal = min(4, max(1, (anchorDay - 1) / 7 + 1))
    let anchorWeekday = cal.component(.weekday, from: anchor)
    if let ow = initial?.ordinalWeekday {
      _monthlyMode = State(initialValue: .ordinal)
      _monthDay = State(initialValue: anchorDay)
      _ordinal = State(initialValue: ow.ordinal)
      _ordinalWeekdayNum = State(initialValue: ow.weekday)
    } else if let md = initial?.monthDay {
      _monthlyMode = State(initialValue: .dayOfMonth)
      _monthDay = State(initialValue: md)
      _ordinal = State(initialValue: anchorOrdinal)
      _ordinalWeekdayNum = State(initialValue: anchorWeekday)
    } else {
      _monthlyMode = State(initialValue: .anchor)
      _monthDay = State(initialValue: anchorDay)
      _ordinal = State(initialValue: anchorOrdinal)
      _ordinalWeekdayNum = State(initialValue: anchorWeekday)
    }
    let hasCustom = initial?.weekdays != nil
      || initial?.monthDay != nil
      || initial?.ordinalWeekday != nil
    _showCustom = State(initialValue: hasCustom)
  }

  private var candidateRecurrence: Recurrence {
    let fixed = hasScheduledDate && !afterCompletion
    let resolvedWeekdays: [Int]? = (fixed && unit == .week && !weekdays.isEmpty)
      ? weekdays.sorted() : nil
    let resolvedMonthDay: Int? = (fixed && (unit == .month || unit == .year) && monthlyMode == .dayOfMonth)
      ? monthDay : nil
    let resolvedOrdinal: RecurrenceOrdinalWeekday? = (fixed && (unit == .month || unit == .year) && monthlyMode == .ordinal)
      ? RecurrenceOrdinalWeekday(ordinal: ordinal, weekday: ordinalWeekdayNum) : nil
    return Recurrence(unit: unit,
                      interval: interval,
                      afterCompletion: !fixed,
                      missed: fixed ? missed ?? (initial == nil ? .keepOneOpen : nil) : nil,
                      weekdays: resolvedWeekdays,
                      monthDay: resolvedMonthDay,
                      ordinalWeekday: resolvedOrdinal)
  }

  private var supportsCustomOptions: Bool {
    hasScheduledDate && !afterCompletion && (unit == .week || unit == .month || unit == .year)
  }

  private var nextPreviewLabel: String? {
    guard let wire = candidateRecurrence.nextDate(completedOn: DayClock.appToday,
                                                  scheduled: scheduledDate),
          let date = SeptenaDate.parse(wire) else { return nil }
    return Self.nextPreviewFormatter.string(from: date)
  }

  var body: some View {
    if embedding != nil {
      content
    } else {
      NavigationStack {
        content
          .navigationTitle(RegistrySurfaces.taskAttribute(.repeat).label)
          .septenaInlineTitle()
      }
      .macSheetFrame(width: 520, height: 400)
    }
  }

  private var content: some View {
    VStack(spacing: 0) {
      TaskPickerScroll(embedded: embedding != nil) {
        VStack(spacing: 0) {
          HStack(spacing: 10) {
            ZStack {
              Circle()
                .fill(theme.accent.opacity(0.18))
              Image(systemName: RegistryIcons.sfSymbol(for: "action.repeat"))
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(theme.accent)
            }
            .frame(width: 30, height: 30)

            Text(RegistrySurfaces.taskAttribute(.repeat).label)
              .font(.system(size: 18, weight: .semibold))
              .foregroundStyle(Theme.inkPrimary)

            Spacer(minLength: 8)

            if hasScheduledDate {
              Picker(RegistrySurfaces.taskAttribute(.repeat).label, selection: $afterCompletion) {
                Text(RegistryTaskPickers.repeatAfterCompletionOption).tag(true)
                Text(RegistryTaskPickers.repeatOnScheduledDateOption).tag(false)
              }
              .pickerStyle(.menu)
              .tint(Theme.inkPrimary)
            } else {
              Text(RegistryTaskPickers.repeatAfterCompletionOption)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Theme.inkPrimary)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 8))
            }
          }
          .padding(.horizontal, Theme.hPadding)
          .padding(.top, 16)

          if hasScheduledDate && !afterCompletion {
            Picker(RegistrySurfaces.missedRepeatLabel, selection: Binding(
              get: { missed ?? .keepOneOpen },
              set: { missed = $0 }
            )) {
              ForEach(MissedRepeatBehavior.allCases, id: \.self) { choice in
                Text(choice.title).tag(choice)
              }
            }
            .pickerStyle(.menu)
            .padding(.horizontal, Theme.hPadding)
          }

          // Quick preset strip — calm defaults with 1-tap Weekdays & Yearly.
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              SelectableChip(RegistryTaskPickers.repeatDaily,
                             isSelected: unit == .day && interval == 1,
                             tint: theme.accent) {
                unit = .day; interval = 1; weekdays = []; monthlyMode = .anchor
              }
              if hasScheduledDate {
                SelectableChip(RegistryTaskPickers.repeatWeekdaysChip,
                               isSelected: !afterCompletion && unit == .week && interval == 1
                                 && weekdays == Set([2, 3, 4, 5, 6]),
                               tint: theme.accent) {
                  unit = .week; interval = 1; afterCompletion = false
                  weekdays = Set([2, 3, 4, 5, 6]); monthlyMode = .anchor
                }
              }
              SelectableChip(RegistryTaskPickers.repeatWeekly,
                             isSelected: unit == .week && interval == 1 && weekdays.isEmpty,
                             tint: theme.accent) {
                unit = .week; interval = 1; weekdays = []; monthlyMode = .anchor
              }
              SelectableChip(RegistryTaskPickers.repeatMonthly,
                             isSelected: unit == .month && interval == 1 && monthlyMode == .anchor,
                             tint: theme.accent) {
                unit = .month; interval = 1; weekdays = []; monthlyMode = .anchor
              }
              SelectableChip(RegistryTaskPickers.repeatYearly,
                             isSelected: unit == .year && interval == 1 && monthlyMode == .anchor,
                             tint: theme.accent) {
                unit = .year; interval = 1; weekdays = []; monthlyMode = .anchor
              }
            }
            .padding(.horizontal, Theme.hPadding)
          }
          .padding(.top, 12)

          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
              Text("\(interval)")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Theme.inkPrimary)
                .frame(width: 44, height: 38)
                .background(Theme.paperBackground, in: RoundedRectangle(cornerRadius: 10))

              Stepper("", value: $interval, in: 1...99)
                .labelsHidden()

              Picker(RegistryTaskPickers.repeatUnitLabel, selection: $unit) {
                Text(RegistryTaskPickers.repeatUnitName("day", count: interval)).tag(Recurrence.Unit.day)
                Text(RegistryTaskPickers.repeatUnitName("week", count: interval)).tag(Recurrence.Unit.week)
                Text(RegistryTaskPickers.repeatUnitName("month", count: interval)).tag(Recurrence.Unit.month)
                Text(RegistryTaskPickers.repeatUnitName("year", count: interval)).tag(Recurrence.Unit.year)
              }
              .pickerStyle(.menu)
              .tint(Theme.inkPrimary)

              Text(cadenceDescription())
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Theme.inkPrimary)
                .fixedSize(horizontal: false, vertical: true)
            }

            if supportsCustomOptions {
              Button {
                a11yAnimate(.snappy(duration: 0.2)) { showCustom.toggle() }
              } label: {
                HStack(spacing: 6) {
                  Image(systemName: RegistryIcons.sfSymbol(for: showCustom ? "ui.chevron_down" : "ui.chevron_right"))
                    .font(.caption.weight(.semibold))
                  Text(showCustom ? RegistryTaskPickers.repeatHideCustomOptions : RegistryTaskPickers.repeatCustomOptions)
                    .font(.subheadline.weight(.medium))
                  Spacer(minLength: 0)
                }
                .foregroundStyle(Theme.inkSecondary)
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)

              if showCustom {
                if unit == .week {
                  HStack(spacing: 6) {
                    ForEach(RegistryTaskPickers.repeatWeekdays, id: \.value) { item in
                      SelectableChip(item.shortTitle,
                                     isSelected: weekdays.contains(item.value),
                                     tint: theme.accent,
                                     shape: .roundedRect,
                                     fillsWidth: true) {
                        if weekdays.contains(item.value) {
                          weekdays.remove(item.value)
                        } else {
                          weekdays.insert(item.value)
                        }
                      }
                      .accessibilityLabel(item.title)
                    }
                  }
                } else if unit == .month || unit == .year {
                  Picker(RegistryTaskPickers.repeatMonthlyRuleLabel, selection: $monthlyMode) {
                    Text(RegistryTaskPickers.repeatMonthlyRuleTitle("anchor")).tag(MonthlyMode.anchor)
                    Text(RegistryTaskPickers.repeatMonthlyRuleTitle("dayOfMonth")).tag(MonthlyMode.dayOfMonth)
                    Text(RegistryTaskPickers.repeatMonthlyRuleTitle("ordinal")).tag(MonthlyMode.ordinal)
                  }
                  .pickerStyle(.segmented)

                  if monthlyMode == .dayOfMonth {
                    HStack(spacing: 8) {
                      Text(RegistryTaskPickers.repeatDayLabel)
                        .font(.subheadline)
                        .foregroundStyle(Theme.inkSecondary)
                      Picker(RegistryTaskPickers.repeatDayOfMonthLabel, selection: $monthDay) {
                        ForEach(1...31, id: \.self) { day in
                          Text("\(day)").tag(day)
                        }
                        Text(RegistryTaskPickers.repeatLastDay).tag(-1)
                      }
                      .pickerStyle(.menu)
                      .tint(Theme.inkPrimary)
                    }
                  } else if monthlyMode == .ordinal {
                    HStack(spacing: 8) {
                      Text(RegistryTaskPickers.repeatOnThe)
                        .font(.subheadline)
                        .foregroundStyle(Theme.inkSecondary)
                      Picker(RegistryTaskPickers.repeatOrdinalLabel, selection: $ordinal) {
                        ForEach(RegistryTaskPickers.repeatOrdinals, id: \.value) { item in
                          Text(item.title).tag(item.value)
                        }
                      }
                      .pickerStyle(.menu)
                      .tint(Theme.inkPrimary)

                      Picker(RegistryTaskPickers.repeatWeekdayLabel, selection: $ordinalWeekdayNum) {
                        ForEach(RegistryTaskPickers.repeatCalendarWeekdays, id: \.value) { item in
                          Text(item.title).tag(item.value)
                        }
                      }
                      .pickerStyle(.menu)
                      .tint(Theme.inkPrimary)
                    }
                  }
                }
              }
            }

            if let next = nextPreviewLabel {
              Text(RegistryTaskPickers.repeatNextInline(summary: candidateRecurrence.shortLabel, date: next))
                .font(.caption)
                .foregroundStyle(Theme.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }

            if !hasScheduledDate {
              Text(RegistryTaskPickers.repeatNoScheduleForFixed)
                .font(.caption)
                .foregroundStyle(Theme.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
          }
          .padding(18)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 16))
          .padding(.horizontal, Theme.hPadding)
          .padding(.top, 12)

          if initial != nil, let onPauseChanged {
            Button {
              paused.toggle()
              onPauseChanged(paused)
            } label: {
              Label(paused ? RegistryActions.title(.taskPauseResumeRepeat, .active) : RegistryActions.title(.taskPauseResumeRepeat),
                    systemImage: RegistryIcons.sfSymbol(for: paused ? "action.repeat_resume" : "action.repeat_pause"))
            }
            .buttonStyle(.bordered)
            .tint(theme.accent)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Theme.hPadding)
            .padding(.top, 12)
          }
        }
      }

      HStack(spacing: 10) {
        if initial != nil {
          Button {
            Haptics.commit()
            onPick(nil)
            close()
          } label: {
            Text(RegistryTaskPickers.repeatDontRepeat)
          }
          .buttonStyle(.bordered)
          .tint(Theme.inkPrimary)
        }

        Spacer(minLength: 0)

        // Embedded, collapsing the row is Cancel.
        if embedding == nil {
          Button(RegistryPrompts.cancelTitle) { dismiss() }
            .buttonStyle(.bordered)
        }

        Button(RegistryPrompts.errorConfirmTitle) {
          onPick(candidateRecurrence)
          close()
        }
        .buttonStyle(.borderedProminent)
        .tint(theme.accent)
      }
      .padding(.horizontal, Theme.hPadding)
      .padding(.vertical, 14)
    }
  }

  private func cadenceDescription() -> String {
    afterCompletion
      ? RegistryTaskPickers.repeatAfterCompletionSentence
      : RegistryTaskPickers.repeatAfterScheduledSentence
  }
}

// MARK: - Move picker sheet

struct MovePickerSheet: View {
  let areas: [Area]
  let projects: [Project]
  var currentAreaId: String? = nil
  var currentProjectId: String? = nil
  /// The Inbox row is not useful when every selected task is already there.
  var hidesInboxTarget: Bool = false
  /// Title of the first row (no area, no project). Project ▸ Move… passes
  /// "No Area" and no projects, so the sheet lists only the areas.
  var noneTitle: String? = nil
  /// When moving multiple tasks, hides the single-row highlight and retitles the sheet.
  var bulkCount: Int = 1
  /// Headings of the current project page. Non-empty adds a "Sections" group at
  /// the top ("No Section" + each heading in list order).
  var sections: [SeptenaTask] = []
  var currentHeadingId: String? = nil
  var onPickSection: ((String?) -> Void)? = nil
  let onPick: (_ areaId: String?, _ projectId: String?) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.taskPickerEmbedding) private var embedding
  @Environment(\.modelContext) private var modelContext
  @State private var query = ""
  // Real done/(done+open) ratio per project id, so the pie glyph matches the
  // sidebar instead of a placeholder. Loaded once on appear.
  @State private var progressByProject: [String: Double] = [:]
  /// The row just tapped (#1665). It shows selected while the sheet holds for
  /// `RegistryTokens.MovePicker.selectedHoldMs`, then closes. Non-nil also
  /// ignores a second tap.
  @State private var pickedKey: String?
  /// `hidesInboxTarget` as it was at the tap: the move changes the tasks, and the
  /// Inbox row must not appear or vanish under the finger while the sheet holds.
  @State private var frozenHidesInbox: Bool?

  private var inboxHidden: Bool { frozenHidesInbox ?? hidesInboxTarget }

  private func close() {
    if let embedding { embedding.close() } else { dismiss() }
  }

  var body: some View {
    if embedding != nil {
      // The page scrolls; the search field sits on top of the rows.
      VStack(alignment: .leading, spacing: 4) {
        TaskPickerFilterField(placeholder: RegistryTaskPickers.moveSearchPlaceholder,
                              systemImage: RegistryIcons.sfSymbol(for: "action.search"),
                              text: $query)
          .padding(.horizontal, Theme.hPadding)
        rows
      }
      .task { loadProgress() }
    } else {
      NavigationStack {
        ScrollView { rows }
          .background(Theme.paperBackground)
          .task { loadProgress() }
          .septenaAlwaysVisibleSearch(text: $query)
          .navigationTitle(bulkCount > 1
            ? RegistryTaskPickers.moveBulkTitle(count: bulkCount)
            : RegistryActions.title(.taskMove, .short))
          .septenaInlineTitle()
          .toolbar {
            // Picking a row is the commit; the only other choice is to leave
            // without moving, so the toolbar offers Close, not a no-op Done.
            ToolbarItem(placement: .cancellationAction) {
              DrawerCloseButton { dismiss() }
            }
          }
      }
      .macSheetFrame(width: 460, height: 520)
    }
  }

  private var rows: some View {
        VStack(alignment: .leading, spacing: CGFloat(RegistryTokens.MovePicker.rowGap)) {
          if showsSectionsGroup {
            Text(RegistrySurfaces.sectionsHeading)
              .font(.septenaCaption)
              .fontWeight(.semibold)
              .foregroundStyle(Theme.inkSecondary)
              .padding(.horizontal, Theme.hPadding)
              .padding(.top, 4)
              .padding(.bottom, 2)

            if matches(noSectionTitle) {
              row(.section, key: "section:none", title: noSectionTitle,
                  selected: showCurrentSelection && currentHeadingId == nil) {
                onPickSection?(nil)
              }
            }

            ForEach(filteredSections) { heading in
              row(.section, key: "section:\(heading.id)", title: heading.title,
                  selected: showCurrentSelection && currentHeadingId == heading.id) {
                onPickSection?(heading.id)
              }
            }

            if hasListDestinations {
              Divider()
                .padding(.horizontal, Theme.hPadding)
                .padding(.vertical, 4)
            }
          }

          // Inbox first — drop both area and project.
          if !inboxHidden && matches(noneTitle ?? TaskFilter.triage.title) {
            row(.inbox, key: "inbox", title: noneTitle ?? TaskFilter.triage.title,
                selected: showCurrentSelection && currentAreaId == nil && currentProjectId == nil) {
              onPick(nil, nil)
            }
          }

          // Top-level projects (no area)
          ForEach(filteredTopProjects) { p in
            row(.project, key: "project:\(p.id)", title: p.title, projectId: p.id,
                selected: showCurrentSelection && p.id == currentProjectId) {
              onPick(nil, p.id)
            }
          }

          // Areas with their projects nested directly underneath, mirroring
          // the sidebar's hierarchy.
          ForEach(filteredAreas) { area in
            row(.area, key: "area:\(area.id)", title: area.title, emoji: area.emoji,
                selected: showCurrentSelection && currentProjectId == nil && area.id == currentAreaId) {
              onPick(area.id, nil)
            }
            ForEach(projectsIn(area.id)) { p in
              row(.project, key: "project:\(p.id)", title: p.title, projectId: p.id,
                  selected: showCurrentSelection && p.id == currentProjectId, indent: true) {
                onPick(area.id, p.id)
              }
            }
          }
        }
        .padding(.vertical, 8)
  }

  // MARK: - Filtering

  private var showCurrentSelection: Bool { bulkCount == 1 }

  private var q: String { query.lowercased() }

  private func matches(_ s: String) -> Bool {
    q.isEmpty || s.lowercased().contains(q)
  }

  private var noSectionTitle: String { RegistrySurfaces.noSectionLabel }

  private var filteredSections: [SeptenaTask] {
    sections.filter { matches($0.title) }
  }

  private var showsSectionsGroup: Bool {
    !sections.isEmpty && onPickSection != nil
      && (matches(noSectionTitle) || !filteredSections.isEmpty)
  }

  private var hasListDestinations: Bool {
    (!inboxHidden && matches(noneTitle ?? TaskFilter.triage.title))
      || !filteredTopProjects.isEmpty
      || !filteredAreas.isEmpty
  }

  private var filteredTopProjects: [Project] {
    projects.filter { $0.area == nil && $0.status == .active && matches($0.title) }
  }

  private var filteredAreas: [Area] {
    areas.filter { area in
      matches(area.title) || !projectsIn(area.id).isEmpty
    }
  }

  private func projectsIn(_ areaId: String) -> [Project] {
    projects.filter { $0.area == areaId && $0.status == .active && matches($0.title) }
  }

  // MARK: - Progress

  // done / (done + open) per project, mirroring the sidebar's aggregate so the
  // pie glyph reads identically here. Cancelled tasks count toward neither side.
  private func loadProgress() {
    progressByProject = LocalCache.projectCompletionRatios(in: modelContext)
  }

  // MARK: - Row primitive

  private enum RowKind { case section, inbox, area, project }

  /// One tap: the move runs at once (a dismiss in flight can never drop it), the
  /// row shows selected for the hold, then the sheet closes. The "Moved to"
  /// toast with Undo comes from the list's move path (#1665).
  private func pick(_ key: String, _ action: () -> Void) {
    guard pickedKey == nil else { return }
    frozenHidesInbox = hidesInboxTarget
    pickedKey = key
    Haptics.selection()
    action()
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(RegistryTokens.MovePicker.selectedHoldMs))
      close()
    }
  }

  /// A row's height: the compact `rowHeight` where a pointer clicks, `touchTarget` on a
  /// touch screen. The hit area is the row itself, so it never reaches into the next row
  /// (`movePicker` token, #1665).
  private var rowHeight: CGFloat {
    #if os(iOS)
    CGFloat(RegistryTokens.MovePicker.touchTarget)
    #else
    CGFloat(RegistryTokens.MovePicker.rowHeight)
    #endif
  }

  @ViewBuilder
  private func row(_ kind: RowKind, key: String, title: String, projectId: String? = nil,
                   emoji: String? = nil, selected: Bool,
                   indent: Bool = false, action: @escaping () -> Void) -> some View {
    let isSelected = pickedKey.map { $0 == key } ?? selected
    Button(action: { pick(key, action) }) {
      HStack(spacing: 12) {
        icon(for: kind, projectId: projectId, emoji: emoji)
          .frame(width: 24, alignment: .center)
        Text(title)
          .scaledFont(size: 16, weight: kind == .area ? .semibold : .regular)
          .foregroundStyle(Theme.inkPrimary)
        Spacer()
        if isSelected {
          Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
            .scaledFont(size: 14, weight: .semibold)
            .foregroundStyle(Theme.inkSecondary)
        }
      }
      .padding(.leading, indent ? Theme.hPadding + 24 : Theme.hPadding)
      .padding(.trailing, Theme.hPadding)
      .frame(minHeight: rowHeight)
      .background {
        if isSelected {
          RoundedRectangle(cornerRadius: 14, style: .continuous)
            .fill(Theme.mutedSurface)
        }
      }
      // The whole row, indent and padding included.
      .contentShape(Rectangle())
    }
    .buttonStyle(MovePickerRowButtonStyle())
  }

  @ViewBuilder
  private func icon(for kind: RowKind, projectId: String? = nil, emoji: String? = nil) -> some View {
    switch kind {
    case .section:
      Image(systemName: RegistryIcons.sfSymbol(for: "place.section"))
        .scaledFont(size: 14)
        .foregroundStyle(Theme.iconMuted)
    case .inbox:
      Image(systemName: RegistryIcons.sfSymbol(for: "list.inbox"))
        .scaledFont(size: 16)
        .foregroundStyle(Theme.iconMuted)
    case .area:
      AreaIcon(diameter: 16, lineWidth: 1.5, emoji: emoji)
    case .project:
      // Pie glyph — same component as sidebar / detail page, driven by the
      // project's real done/open ratio.
      ProjectGlyphIcon(glyph: projectId.map {
                         ProjectGlyph(projectId: $0, projects: projects, ratios: progressByProject)
                       } ?? .progress(0),
                       tint: Theme.inkSecondary, diameter: 14)
    }
  }
}

/// The Move picker row's button: pointer hover as `PlainHoverRowButtonStyle`, and a
/// pressed wash, so a touch shows at once that the row took it (#1665).
private struct MovePickerRowButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .background {
        if configuration.isPressed {
          RoundedRectangle(cornerRadius: 14, style: .continuous)
            .fill(Theme.mutedSurface)
        }
      }
      .rowHover(cornerRadius: Theme.cornerRadiusSmall)
  }
}

// MARK: - Tag colors, picker & Manage Tags sheet (docs/TAGS_SPEC.md)

/// Tag colors are the single-color fruit accents, the app's one palette
/// (`registry/tokens.json` `tagColors`, ADR 0019). A tag stores the fruit
/// id. A color name stored before the fruit palette reads as the nearest
/// fruit (`RegistryTokens.tagColorLegacy`).
enum TagColorPalette {
  struct Swatch: Identifiable, Hashable {
    let id: String
    let label: String
    let token: String?
    let color: Color
  }

  static let swatches: [Swatch] =
    [Swatch(id: "neutral", label: "Default", token: nil, color: Theme.inkSecondary)]
    + RegistryTokens.fruitAccents.filter { !$0.multicolor }.map { fruit in
      Swatch(id: fruit.id, label: fruit.name, token: fruit.id,
             color: AdaptiveColor.dual(light: fruit.lightHex, dark: fruit.darkHex))
    }

  /// The fruit id for a stored token: the token itself, or the fruit an old
  /// color name maps to. Nil for no color or an unknown token.
  static func fruitID(for token: String?) -> String? {
    guard let token else { return nil }
    let id = RegistryTokens.tagColorLegacy[token] ?? token
    return swatches.contains { $0.token == id } ? id : nil
  }

  static func color(for token: String?) -> Color {
    let id = fruitID(for: token)
    return swatches.first { $0.token == id && id != nil }?.color ?? Theme.inkSecondary
  }

  #if os(macOS)
  static func nsColor(for token: String?) -> NSColor {
    guard fruitID(for: token) != nil else { return .secondaryLabelColor }
    return NSColor(color(for: token))
  }
  #endif
}

/// Modal tag picker for assigning tags to one or more tasks (iOS/SwiftUI
/// context menu & batch bar). Supports tap-to-toggle chips, inline create on
/// Return, and quick access to Manage Tags.
struct TagPickerSheet: View {
  let taskIDs: [String]
  let onDone: (() -> Void)?

  @Environment(\.dismiss) private var dismiss
  @Environment(\.taskPickerEmbedding) private var embedding
  @Environment(\.modelContext) private var modelContext

  @State private var allTags: [TaskTag] = []
  @State private var newTagName: String = ""
  @State private var showingManageTags = false
  @FocusState private var fieldFocused: Bool

  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  init(taskIDs: [String], onDone: (() -> Void)? = nil) {
    self.taskIDs = taskIDs
    self.onDone = onDone
  }

  private var filteredTags: [TaskTag] {
    let q = newTagName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !q.isEmpty else { return allTags }
    return allTags.filter { $0.name.localizedCaseInsensitiveContains(q) }
  }

  private func currentTagSets() -> [String: [String]] {
    // Fetch only the selected tasks, not every task in the store.
    var out: [String: [String]] = [:]
    for t in LocalCache.liveTasks(ids: taskIDs, in: modelContext) { out[t.id] = t.tags }
    return out
  }

  private func assignmentState(for tagID: String) -> AssignmentState {
    let sets = currentTagSets()
    guard !sets.isEmpty else { return .none }
    let count = sets.values.filter { $0.contains(tagID) }.count
    if count == 0 { return .none }
    if count == sets.count { return .all }
    return .some
  }

  private enum AssignmentState { case none, some, all }

  var body: some View {
    if embedding != nil {
      // Each tap applies at once, so there is no Done; Manage sits under the list.
      VStack(alignment: .leading, spacing: 12) {
        content
        Button(RegistryTagsPicker.manageTitle) { showingManageTags = true }
          .buttonStyle(.plain)
          .font(.septenaLabel)
          .foregroundStyle(Theme.inkSecondary)
          .padding(.horizontal, Theme.hPadding)
          .contentShape(Rectangle())
      }
      .sheet(isPresented: $showingManageTags, onDismiss: reload) {
        ManageTagsSheet()
      }
      .onAppear { reload() }
      .onReceive(NotificationCenter.default.publisher(for: .septenaTasksChanged)) { _ in reload() }
    } else {
      NavigationStack {
        VStack(alignment: .leading, spacing: 12) {
          content
          Spacer(minLength: 0)
        }
        .padding(.top, 12)
        .navigationTitle(Text(RegistrySurfaces.taskAttribute(.tags).label))
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(RegistryTagsPicker.manageTitle) { showingManageTags = true }
          }
          ToolbarItem(placement: .confirmationAction) {
            Button(RegistryActions.title(.doDone)) {
              onDone?()
              dismiss()
            }
              .keyboardShortcut(.cancelAction)
          }
        }
        .sheet(isPresented: $showingManageTags, onDismiss: reload) {
          ManageTagsSheet()
        }
        .onAppear { reload() }
        .onReceive(NotificationCenter.default.publisher(for: .septenaTasksChanged)) { _ in reload() }
      }
    }
  }

  @ViewBuilder
  private var content: some View {
        HStack(spacing: 8) {
          Image(systemName: RegistryIcons.sfSymbol(for: "action.tag"))
            .foregroundStyle(Theme.inkSecondary)
          TextField(RegistryTagsPicker.filterPlaceholder, text: $newTagName)
            .textFieldStyle(.plain)
            .focused($fieldFocused)
            .onSubmit { createOrToggleFromField() }
          if !newTagName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Button(RegistryTagsPicker.addTitle) { createOrToggleFromField() }
              .buttonStyle(.plain)
              .font(.septenaLabel)
              .foregroundStyle(Theme.inkPrimary)
              .contentShape(Rectangle())
          }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Theme.mutedSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(.horizontal, Theme.hPadding)

        if filteredTags.isEmpty && newTagName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          VStack(spacing: 6) {
            Text(RegistryTagsPicker.emptyTitle)
              .font(.septenaLabel)
              .foregroundStyle(Theme.inkSecondary)
            Text(RegistryTagsPicker.emptyDetail)
              .font(.septenaCaption)
              .foregroundStyle(Theme.inkSecondary)
              .multilineTextAlignment(.center)
          }
          .frame(maxWidth: .infinity)
          .padding(.vertical, 28)
          .padding(.horizontal, Theme.hPadding)
        } else {
          TaskPickerScroll(embedded: embedding != nil) {
            VStack(spacing: 2) {
              ForEach(filteredTags) { tag in
                let state = assignmentState(for: tag.id)
                Button {
                  toggle(tag)
                } label: {
                  HStack(spacing: 10) {
                    Circle()
                      .fill(TagColorPalette.color(for: tag.color))
                      .frame(width: 8, height: 8)
                    Text(tag.name)
                      .font(.septenaLabel)
                      .foregroundStyle(Theme.inkPrimary)
                    Spacer()
                    if state == .all {
                      Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.inkPrimary)
                    } else if state == .some {
                      Image(systemName: RegistryIcons.sfSymbol(for: "selection.partial"))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.inkSecondary)
                    }
                  }
                  .padding(.horizontal, Theme.hPadding)
                  .padding(.vertical, 9)
                  .contentShape(Rectangle())
                }
                .buttonStyle(PlainHoverRowButtonStyle())
              }
            }
          }
        }
  }

  private func reload() {
    allTags = LocalCache.allTags(in: modelContext)
  }

  private func createOrToggleFromField() {
    let trimmed = newTagName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    if let exact = allTags.first(where: { $0.name.localizedCaseInsensitiveCompare(trimmed) == .orderedSame }) {
      toggle(exact)
      newTagName = ""
      return
    }
    guard let created = mutator.createTag(name: trimmed) else { return }
    TaskUndo.recordTagCreate(created, mutator: mutator)
    toggle(created)
    newTagName = ""
    reload()
  }

  private func toggle(_ tag: TaskTag) {
    let before = currentTagSets()
    guard !before.isEmpty else { return }
    let removing = assignmentState(for: tag.id) == .all
    var after: [String: [String]] = [:]
    Haptics.commit()
    for (id, tags) in before {
      let next: [String]
      if removing {
        next = tags.filter { $0 != tag.id }
      } else {
        next = tags.contains(tag.id) ? tags : tags + [tag.id]
      }
      after[id] = next
      mutator.setTaskTags(id: id, tagIDs: next)
    }
    TaskUndo.recordTaskTags(before: before, after: after, mutator: mutator)
    reload()
  }
}

/// Lightweight "Manage Tags" sheet reachable from Settings ▸ Tasks and every
/// tag popover/picker. Supports create, rename, color, merge (Tag A → Tag B),
/// and delete (`docs/TAGS_SPEC.md` §4).
struct ManageTagsSheet: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.modelContext) private var modelContext

  @State private var tags: [TaskTag] = []
  @State private var openCounts: [String: Int] = [:]
  @State private var newTagName: String = ""
  @State private var renameTarget: TaskTag? = nil
  @State private var renameDraft: String = ""

  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          HStack(spacing: 8) {
            TextField(RegistryTagsPicker.newTagPlaceholder, text: $newTagName)
              .onSubmit { addNewTag() }
            Button(RegistryTagsPicker.addTitle) { addNewTag() }
              .disabled(newTagName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }

        Section {
          if tags.isEmpty {
            Text(RegistryTagsPicker.manageEmptyDetail)
              .font(.septenaCaption)
              .foregroundStyle(Theme.inkSecondary)
          } else {
            ForEach(tags) { tag in
              HStack(spacing: 10) {
                Circle()
                  .fill(TagColorPalette.color(for: tag.color))
                  .frame(width: 9, height: 9)
                Text(tag.name)
                  .foregroundStyle(Theme.inkPrimary)
                Spacer()
                let count = openCounts[tag.id] ?? 0
                if count > 0 {
                  Text("\(count)")
                    .font(.septenaCaption)
                    .foregroundStyle(Theme.inkSecondary)
                }
                Menu {
                  Button {
                    renameDraft = tag.name
                    renameTarget = tag
                  } label: {
                    Label(RegistryTagsPicker.renameMenu, systemImage: RegistryIcons.sfSymbol(for: "action.rename"))
                  }
                  Menu {
                    ForEach(TagColorPalette.swatches) { swatch in
                      Button {
                        changeColor(tag, token: swatch.token)
                      } label: {
                        HStack {
                          Text(swatch.label)
                          if TagColorPalette.fruitID(for: tag.color) == swatch.token {
                            Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
                          }
                        }
                      }
                    }
                  } label: {
                    Label(RegistryTagsPicker.colorMenu, systemImage: RegistryIcons.sfSymbol(for: "settings.appearance"))
                  }
                  let others = tags.filter { $0.id != tag.id }
                  if !others.isEmpty {
                    Menu {
                      ForEach(others) { target in
                        Button(target.name) {
                          mutator.mergeTag(sourceID: tag.id, into: target.id)
                          reload()
                        }
                      }
                    } label: {
                      Label(RegistryTagsPicker.mergeIntoMenu, systemImage: RegistryIcons.sfSymbol(for: "action.merge"))
                    }
                  }
                  Divider()
                  Button(role: .destructive) {
                    delete(tag)
                  } label: {
                    Label(RegistryTagsPicker.deleteTag, systemImage: RegistryIcons.sfSymbol(for: "action.delete"))
                  }
                } label: {
                  Image(systemName: RegistryIcons.sfSymbol(for: "action.more_circle"))
                    .foregroundStyle(Theme.inkSecondary)
                    .contentShape(Rectangle())
                }
                #if os(macOS)
                .menuStyle(.borderlessButton)
                #endif
                .fixedSize()
                .accessibilityLabel(Text(RegistryTagsPicker.actionsForTag(name: tag.name)))
              }
            }
          }
        } header: {
          Text(RegistrySurfaces.taskAttribute(.tags).label)
        } footer: {
          Text(RegistryTagsPicker.manageFooter)
        }
      }
      .formStyle(.grouped)
      .navigationTitle(Text(RegistryTagsPicker.manageTagsTitle))
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button(RegistryActions.title(.doDone)) { dismiss() }
            .keyboardShortcut(.cancelAction)
        }
      }
      .alert(RegistryTagsPicker.renameTagTitle, isPresented: Binding(
        get: { renameTarget != nil },
        set: { if !$0 { renameTarget = nil } }
      )) {
        TextField(RegistryTagsPicker.tagNamePlaceholder, text: $renameDraft)
        Button(RegistryActions.title(.areaRename)) {
          if let t = renameTarget { commitRename(t, newName: renameDraft) }
          renameTarget = nil
        }
        Button(RegistryPrompts.cancelTitle, role: .cancel) { renameTarget = nil }
      }
      .onAppear { reload() }
      .onReceive(NotificationCenter.default.publisher(for: .septenaTasksChanged)) { _ in reload() }
    }
    #if os(macOS)
    .frame(minWidth: 380, minHeight: 360)
    #endif
  }

  private func reload() {
    tags = LocalCache.allTags(in: modelContext)
    var counts: [String: Int] = [:]
    for t in LocalCache.allTasks(in: modelContext) where t.status == .open && !t.isHeading {
      for tid in t.tags { counts[tid, default: 0] += 1 }
    }
    openCounts = counts
  }

  private func addNewTag() {
    let trimmed = newTagName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    if let created = mutator.createTag(name: trimmed) {
      TaskUndo.recordTagCreate(created, mutator: mutator)
    }
    newTagName = ""
    reload()
  }

  private func commitRename(_ tag: TaskTag, newName: String) {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed != tag.name else { return }
    var after = tag
    after.name = trimmed
    if mutator.updateTag(id: tag.id, name: trimmed) {
      TaskUndo.recordTagUpdate(before: tag, after: after, mutator: mutator)
    }
    reload()
  }

  private func changeColor(_ tag: TaskTag, token: String?) {
    guard tag.color != token else { return }
    var after = tag
    after.color = token
    if mutator.updateTag(id: tag.id, color: .some(token)) {
      TaskUndo.recordTagUpdate(before: tag, after: after, mutator: mutator)
    }
    reload()
  }

  private func delete(_ tag: TaskTag) {
    mutator.deleteTag(id: tag.id)
    TaskUndo.recordTagDelete(tag, mutator: mutator)
    reload()
  }
}
