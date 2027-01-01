import SwiftUI
import EventKit

// Mounted at the top of the Inbox. Mirrors pending items from the user's
// nominated Reminders list as task-style rows. Tapping a row imports just that
// item; "Import All" imports the lot. Every successful import deletes the
// original reminder so dedupe is automatic.

struct RemindersInboxSection: View {
  @Environment(TaskMutator.self) private var mutator
  @Environment(SectionTheme.self) private var theme
  @Environment(NavigationState.self) private var nav
  @Environment(DayClock.self) private var clock
  /// Parent calls this after a successful import so the inbox below refreshes.
  let onImported: () -> Void
  /// Whether to surface the setup CTAs (grant access / pick a list / denied
  /// note). On the Today screen we pass `false` so only *actual pending
  /// imports* appear in the triage zone — an unconfigured user sees nothing,
  /// not a permanent setup prompt. Defaults to `true` for the dedicated inbox.
  var showsSetupCTAs: Bool = true

  /// Plain `let` — RemindersBridge is a shared @Observable singleton, and
  /// SwiftUI's observation macros track property accesses on the instance
  /// directly. Wrapping in `@State` here would imply the view owns the
  /// instance's lifecycle, which it doesn't.
  private let bridge = RemindersBridge.shared

  // Derived from the bridge so the very first render reflects the persisted
  // source-list selection. Previously these were @State initialised to nil,
  // which made the section flash the 'Pick a Reminders list' CTA on every
  // Inbox open until .task ran reload() one frame later.
  private var sourceListID: String? { bridge.sourceListID }
  private var sourceList: EKCalendar? { bridge.sourceList() }

  @State private var pairs: [(reminder: EKReminder, view: ImportedReminder)] = []
  @State private var importingID: String?
  @State private var bulkImporting = false
  /// The reminder waiting for the delete confirmation.
  @State private var deleteCandidate: EKReminder?
  /// The task list's snackbar: a done line after an import, with Undo.
  @Environment(\.septenaToast) private var toast


  private var todayAnchor: Date {
    Calendar.current.startOfDay(for: SeptenaDate.parse(clock.today) ?? clock.now)
  }

  var body: some View {
    // A VStack, not a Group: a modifier on a Group attaches to each child, so
    // when every branch renders nothing (no pending reminders) the `.task` and
    // `.onReceive` below never ran, and the section could never load (see
    // CLAUDE.md, "Never hang .task / .onAppear / .onReceive off a Group").
    VStack(alignment: .leading, spacing: 0) {
      switch bridge.access {
      case .granted:
        if sourceList == nil {
          if showsSetupCTAs { pickListCTA }
        } else if !pairs.isEmpty {
          VStack(alignment: .leading, spacing: 0) {
            header
            ForEach(Array(pairs.enumerated()), id: \.element.view.id) { idx, pair in
              let position = TaskCardPosition(index: idx, count: pairs.count)
              reminderRow(pair)
                .taskCardChrome(position)
                .taskCardContextMenu(position) { reminderMenu(pair) }
            }
          }
        }
        // If sourceList is set but pairs is empty, render nothing — list
        // is nominated and just has no pending reminders. Don't clutter.
      case .notDetermined:
        if showsSetupCTAs { grantAccessCTA }
      case .denied, .writeOnly:
        if showsSetupCTAs { deniedNote }
      }
    }
    // `.task(id:)` fires on first appear AND whenever the source list ID
    // changes, so picking a different list in Settings auto-refreshes the
    // section without needing a remount.
    .task(id: bridge.sourceListID) { await reload() }
    .onReceive(NotificationCenter.default.publisher(for: .EKEventStoreChanged)) { _ in
      Task { await reload() }
    }
    .confirmationDialog(
      RegistryPrompts.prompt(.deleteReminder).title,
      isPresented: Binding(
        get: { deleteCandidate != nil },
        set: { if !$0 { deleteCandidate = nil } }
      ),
      titleVisibility: .visible,
      presenting: deleteCandidate
    ) { reminder in
      Button(RegistryPrompts.prompt(.deleteReminder).confirmTitle ?? "", role: .destructive) {
        delete(reminder)
      }
      Button(RegistryPrompts.cancelTitle, role: .cancel) {}
    } message: { _ in
      Text(RegistryPrompts.prompt(.deleteReminder).message)
    }
  }

  // MARK: - Row menu

  @ViewBuilder
  private func reminderMenu(_ pair: (reminder: EKReminder, view: ImportedReminder)) -> some View {
    let busy = bulkImporting || importingID != nil
    Button {
      Task { await importOne(pair) }
    } label: {
      Label(RegistrySettings.copy("reminders_inbox", "menuImport"), systemImage: RegistryIcons.sfSymbol(for: "import.row"))
    }
    .disabled(busy)
    Button {
      ignore(pair.view.id)
    } label: {
      Label(RegistrySettings.copy("reminders_inbox", "menuIgnore"), systemImage: RegistryIcons.sfSymbol(for: "action.hide"))
    }
    .disabled(busy)
    Divider()
    Button(role: .destructive) {
      deleteCandidate = pair.reminder
    } label: {
      Label(RegistrySettings.copy("reminders_inbox", "menuDelete"), systemImage: RegistryIcons.sfSymbol(for: "action.delete"))
    }
    .disabled(busy)
  }

  private func ignore(_ id: String) {
    bridge.setIgnored(true, id: id)
    pairs.removeAll { $0.view.id == id }
    toast?.show(RegistryToasts.ignoredReminder()) { [bridge] in
      bridge.setIgnored(false, id: id)
    }
  }

  private func delete(_ reminder: EKReminder) {
    do {
      try bridge.delete([reminder])
    } catch {
      SeptenaLog.error("Reminders delete", error)
    }
    Task { await reload() }
  }

  // MARK: - CTAs surfaced when the section can't show anything yet

  @ViewBuilder
  private var pickListCTA: some View {
    Button { nav.showSettings = true } label: {
      ctaRow(icon: RegistryIcons.sfSymbol(for: "action.checklist"),
             title: RegistrySettings.copy("reminders_inbox", "pickListTitle"),
             subtitle: RegistrySettings.copy("reminders_inbox", "pickListSubtitle"))
    }
    .buttonStyle(.plain)
    .taskCardChrome(.solo)
  }

  @ViewBuilder
  private var grantAccessCTA: some View {
    Button { nav.showSettings = true } label: {
      ctaRow(icon: "lock.open",
             title: RegistrySettings.copy("reminders_inbox", "connectTitle"),
             subtitle: RegistrySettings.copy("reminders_inbox", "connectSubtitle"))
    }
    .buttonStyle(.plain)
    .taskCardChrome(.solo)
  }

  @ViewBuilder
  private var deniedNote: some View {
    ctaRow(icon: "exclamationmark.triangle",
           title: RegistrySettings.copy("reminders_inbox", "blockedTitle"),
           subtitle: RegistrySettings.remindersInboxBlockedSubtitle(app: AppDisplayName.current))
      .taskCardChrome(.solo)
  }

  @ViewBuilder
  private func ctaRow(icon: String, title: String, subtitle: String) -> some View {
    HStack(alignment: .top, spacing: Theme.iconTextGap) {
      Image(systemName: icon)
        .scaledFont(size: 16)
        .foregroundStyle(theme.accent)
        .frame(width: Theme.checkboxTap, alignment: .center)
        .offset(x: -Theme.checkboxLeadingNudge)
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
          .font(.septenaTaskTitle)
          .foregroundStyle(Theme.inkPrimary)
        Text(subtitle)
          .font(.septenaMeta)
          .foregroundStyle(Theme.inkSecondary)
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, TaskCardMetrics.contentInset)
    .padding(.vertical, 10)
    .contentShape(Rectangle())
  }

  // MARK: - Header

  @ViewBuilder
  private var header: some View {
    #if os(macOS)
    let headerTopPadding: CGFloat = 24
    #else
    let headerTopPadding: CGFloat = 18
    #endif
    HStack(spacing: Theme.iconTextGap) {
      Image(systemName: RegistryIcons.sfSymbol(for: "action.checklist"))
        .scaledFont(size: 16)
        .foregroundStyle(Theme.iconMuted)
        .frame(width: Theme.checkboxTap, alignment: .center)
        .offset(x: -Theme.checkboxLeadingNudge)
      Text(RegistrySettings.copy("reminders_inbox", "fromReminders"))
        .sectionGroupHeaderTitleStyle()
      Spacer()
      // Bulk import only earns a button when there is more than one item waiting.
      if pairs.count > 1 {
        Button {
          Haptics.commit()
          Task { await importAll() }
        } label: {
          HStack(spacing: 4) {
            if bulkImporting {
              ProgressView().scaleEffect(0.6)
            } else {
              Image(systemName: RegistryIcons.sfSymbol(for: "import.row"))
                .scaledFont(size: 11, weight: .semibold)
            }
            Text(bulkImporting ? RegistryTaskChrome.listImporting : RegistrySettings.copy("reminders_inbox", "importAllButton"))
              .scaledFont(size: 13, weight: .semibold)
          }
          .foregroundStyle(Color.accentColor)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .inlineHover(capsule: true)
        .disabled(bulkImporting || importingID != nil)
      }
    }
    .padding(.leading, TaskCardMetrics.headerLeading)
    .padding(.trailing, TaskCardMetrics.margin)
    .padding(.top, headerTopPadding)
    .padding(.bottom, 8)
  }

  // MARK: - Row

  @ViewBuilder
  private func reminderRow(_ pair: (reminder: EKReminder, view: ImportedReminder)) -> some View {
    let isImporting = importingID == pair.view.id
    let hasNotes = !(pair.view.notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    Button {
      Haptics.commit()
      Task { await importOne(pair) }
    } label: {
      CheckableRow(
        title: pair.view.title,
        showsNotesGlyph: hasNotes,
        titleBandHeight: Theme.checkboxTap,
        leading: {
          importGlyph(isImporting: isImporting)
        },
        trailing: {
          reminderTrailing(dueDate: pair.view.dueDate, hasNotes: hasNotes)
        }
      )
      .contentShape(Rectangle())
      .opacity(isImporting ? 0.5 : 1)
    }
    .buttonStyle(.plain)
    .disabled(isImporting || bulkImporting)
    .accessibilityLabel(RegistryTaskChrome.listImportReminderA11y(title: pair.view.title))
  }

  /// Sits in the checkbox slot (`Theme.checkboxTap`, nudged to the shared
  /// leading grid): importing a reminder takes the place of checking a task.
  @ViewBuilder
  private func importGlyph(isImporting: Bool) -> some View {
    Group {
      if isImporting {
        ProgressView()
          #if os(macOS)
          .controlSize(.small)
          .scaleEffect(0.65)
          #else
          .scaleEffect(0.7)
          #endif
      } else {
        Image(systemName: RegistryIcons.sfSymbol(for: "import.row"))
          #if os(macOS)
          .scaledFont(size: 12, weight: .semibold)
          #else
          .scaledFont(size: 14, weight: .semibold)
          #endif
          .foregroundStyle(Theme.checkboxStroke)
      }
    }
    .frame(width: Theme.checkboxTap, height: Theme.checkboxTap)
    .offset(x: -Theme.checkboxLeadingNudge)
  }

  /// Same deadline + notes treatment as `TaskRow.trailing`.
  @ViewBuilder
  private func reminderTrailing(dueDate: Date?, hasNotes: Bool) -> some View {
    if let due = dueDate {
      let cal = Calendar.current
      let dueDay = cal.startOfDay(for: due)
      if dueDay <= todayAnchor {
        Text(cal.isDateInToday(due) ? (RegistryDestinations.byId[.today]?.title ?? "") : TaskRow.shortDate(due))
          .font(.septenaMeta.weight(.semibold))
          .foregroundStyle(Theme.overdueRed)
      } else {
        HStack(spacing: 4) {
          Image(systemName: RegistryIcons.sfSymbol(for: "action.deadline_filled")).scaledFont(size: 12)
          Text(TaskRow.shortDate(due)).font(.septenaMeta)
        }
        .foregroundStyle(Theme.inkSecondary)
      }
    }
    if hasNotes {
      TaskNotesGlyph.view
    }
  }

  // MARK: - Load / import

  private func reload() async {
    SeptenaLog.info("Reminders reload: access=\(bridge.access) sourceID=\(sourceListID ?? "nil") sourceList=\(sourceList?.title ?? "nil")")
    // The section reads EventKit after Today is on screen, so its rows
    // arrive and leave with motion, never as a jump.
    guard bridge.access == .granted, let cal = sourceList else {
      a11yAnimate(Theme.Motion.expand) { pairs = [] }
      return
    }
    let fetched = await bridge.pendingReminders(in: cal)
    SeptenaLog.info("Reminders reload: fetched \(fetched.count) pending from '\(cal.title)'")
    a11yAnimate(Theme.Motion.expand) { pairs = fetched.map { ($0, ImportedReminder($0)) } }
  }

  private func importOne(_ pair: (reminder: EKReminder, view: ImportedReminder)) async {
    importingID = pair.view.id
    defer { importingID = nil }
    let result = mutator.importReminderByHand(
      externalID: pair.view.externalID,
      title: pair.view.title,
      scheduled: pair.view.dueDate,
      notes: pair.view.notes
    )
    try? bridge.finishImport([pair.reminder])
    pairs.removeAll { $0.view.id == pair.view.id }
    TaskNotices.completeStep(.importTasks)
    // Another device's task: Undo here must not take it back.
    guard let created = result.created else { onImported(); return }
    TaskUndo.recordCreate(
      name: RegistryTaskChrome.undoImportReminder,
      ids: [created.id], mutator: mutator,
      rebuild: { [mutator] in
        [mutator.create(title: pair.view.title,
                        scheduled: pair.view.dueDate,
                        notes: pair.view.notes, addedVia: .import).id]
      })
    showDone(ids: [created.id])
    onImported()
  }

  /// One done line after an import: how many reminders arrived, with Undo.
  /// Same ticket pattern as the task list's delete toast, so the toast and
  /// ⌘Z take back the same batch.
  private func showDone(ids: [String]) {
    guard !ids.isEmpty else { return }
    let ticket = TaskUndoTicket()
    toast?.show(RegistryToasts.importedReminders(count: ids.count)) { [mutator] in
      ticket.undo { for id in ids { mutator.delete(id: id) } }
      onImported()
    }
  }

  private func importAll() async {
    bulkImporting = true
    defer { bulkImporting = false }
    let batch = pairs
    var createdIDs: [String] = []
    var imported: [ImportedReminder] = []
    var succeeded: [EKReminder] = []
    var succeededIDs: Set<String> = []
    for pair in batch {
      let result = mutator.importReminderByHand(
        externalID: pair.view.externalID,
        title: pair.view.title,
        scheduled: pair.view.dueDate,
        notes: pair.view.notes
      )
      if let created = result.created {
        createdIDs.append(created.id)
        imported.append(pair.view)
      }
      succeeded.append(pair.reminder)
      succeededIDs.insert(pair.view.id)
    }
    if !succeeded.isEmpty {
      try? bridge.finishImport(succeeded)
      pairs.removeAll { succeededIDs.contains($0.view.id) }
      TaskNotices.completeStep(.importTasks)
      if !createdIDs.isEmpty {
        TaskUndo.recordCreate(
          name: RegistryTaskChrome.undoImportReminders,
          ids: createdIDs, mutator: mutator,
          rebuild: { [mutator, imported] in
            imported.map {
              mutator.create(title: $0.title, scheduled: $0.dueDate, notes: $0.notes, addedVia: .import).id
            }
          })
      }
      showDone(ids: createdIDs)
      onImported()
    }
  }
}
