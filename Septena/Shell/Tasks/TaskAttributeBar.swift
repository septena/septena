import SwiftUI

// The composer's elective-pill rail — a single row of icon + label capsules
// under the title & notes, in the registry's `taskAttributes` order. A picker
// pill opens the same sheet the row menu opens (TaskPickerSheets.swift, ADR
// 0029); the checklist and attachments render in the composer. On the task
// page (`.rows`) the same picker opens embedded in its attribute's card, not
// as a sheet, and the conversation runs inside the Discuss card. Split out of
// TaskComposer.swift.

// MARK: - Attribute pill bar

/// The horizontal rail of elective pills under the title. Owns which date /
/// repeat editor is expanded inline; the List picker opens as a sheet.
struct TaskAttributeBar: View {
  @Binding var draft: TaskDraft
  let areas: [Area]
  let projects: [Project]
  let accent: Color
  /// Neutral chrome: the inline (Things-style) editor keeps the whole rail
  /// monochrome — filled pills wear a gray capsule, not the section accent — so
  /// the open editor reads as calm form, with color reserved for the checkbox.
  /// The drawer keeps the accent tint.
  var neutral: Bool = false
  /// The composer's shared keyboard cursor — pills bind to `.pill(attr)` so Tab
  /// can land on them and they can draw the focus ring.
  @FocusState.Binding var focus: TaskEditFocus?
  /// One-shot keyboard-activation channel: when the composer sets this to a
  /// pill (Space / Return on a focused pill), the bar runs `select` and clears
  /// it. Pointer taps call `select` directly.
  @Binding var activate: Attribute?
  /// Edit mode only — when set and no conversation exists yet, a Discuss pill
  /// joins the rail to kick off the on-device conversation flow.
  var discussTask: SeptenaTask? = nil
  /// Written whenever `showsDiscuss` changes so the composer can Tab to the pill.
  @Binding var discussVisible: Bool
  /// The composer's Tab loop, handed to the checklist so arrows and Tab walk
  /// out of the steps the same way they walk between them.
  var moveFocus: ((Bool) -> Void)? = nil
  /// The task page blocks this host shows (ADR 0029). Off hides the pill and
  /// its panel.
  var showsChecklist: Bool = true
  var showsAttachments: Bool = true
  /// The task page's `references` block is on at this depth. The page always
  /// shows it, with Add Reference. The inline editor shows it for a task that
  /// has references or suggestions.
  var showsReferences: Bool = false
  /// The task page's `history` block is on at this depth (page only).
  var showsHistory: Bool = false
  /// The task page's `conversation` block is on at this depth (page only).
  /// On the page the conversation draws inside the Discuss card.
  var showsConversation: Bool = false
  /// A chip drawn at the front of the rail, before the pills: the Paste chip
  /// on a blank new task. The composer owns it (it reads the clipboard).
  var leading: AnyView? = nil
  /// How the attributes lay out (ADR 0029). `.rail` is the quick edit: one
  /// sideways row of pills. `.rows` is the task page: a column with one
  /// full-width row per attribute, then the checklist and attachments as
  /// their own sections. Both open the same pickers.
  enum Layout { case rail, rows }
  var layout: Layout = .rail
  /// The block kinds this depth offers before the quick editor hides the
  /// empty ones (docs/TASK_DISCLOSURE_SPEC.md §2). The quick editor's icons
  /// and ⋯ items exist for these. nil: the same as the `shows…` flags.
  var offeredKinds: Set<RegistryTaskPageBlockKind>? = nil
  /// The `inlineWhenSet` blocks the person opened in the quick editor
  /// (Checklist icon, Attachments in ⋯, Discuss). The composer passes them,
  /// with `contentKinds`, to `taskPageBlocks(shownKinds:)`.
  @Binding var revealedKinds: Set<RegistryTaskPageBlockKind>
  /// The blocks that have content (steps, attachments, references), written
  /// by the bar whenever it reads the task.
  @Binding var contentKinds: Set<RegistryTaskPageBlockKind>
  /// The task actions of the quick editor's ⋯ menu (the host's handlers).
  var quickActions: TaskQuickActions? = nil
  /// The list the quick editor is open in. On the page of the draft's own
  /// list the list pill is hidden (#1859); Move… in ⋯ still changes it.
  var pageFilter: TaskFilter? = nil

  private var listRepeatsPage: Bool {
    pageFilter?.isPlace(area: draft.areaId, project: draft.projectId) ?? false
  }

  /// The electives. Order, label and icon come from the registry
  /// (`registry/surfaces.json` `taskAttributes`, ADR 0020) so the AppKit
  /// composer and every other client show the same rail; per-attribute
  /// *values* are derived from the draft in `value(for:)` / `isSet(_:)`, and
  /// each editor lives in its own panel. So every pill is wired identically:
  /// one `ForEach`, one `select(_:)`. The raw value is the registry id.
  enum Attribute: String, Identifiable {
    case when, deadline, reminder, repeatRule = "repeat", star, list, tags, checklist, attachments
    /// Edit-mode AI kickoff — shown only before a conversation exists.
    case discuss
    /// The change log: opens `TaskHistoryPanel` under the rail. Read-only.
    case history
    var id: Self { self }

    /// The quick editor's add icons (`inline: "icon"`), in registry order.
    static let inlineIcons: [Attribute] = RegistrySurfaces.inlineAttributes("icon", on: RegistryPlatform.current)
      .compactMap { Attribute(rawValue: $0.id.rawValue) }
    /// The quick editor's ⋯ attributes: the ones folded into When, then the
    /// `more` tier. An attribute with no control here (Paste) has no case.
    static let moreItems: [Attribute] = (RegistrySurfaces.foldedAttributes(into: .when, on: RegistryPlatform.current)
      + RegistrySurfaces.inlineAttributes("more", on: RegistryPlatform.current))
      .compactMap { Attribute(rawValue: $0.id.rawValue) }
    /// The When picker's folded rows: Deadline and Remind (Repeat has a board row).
    static let whenFolded: [Attribute] = RegistrySurfaces
      .foldedAttributes(into: .when, withoutBoardRows: true, on: RegistryPlatform.current)
      .compactMap { Attribute(rawValue: $0.id.rawValue) }

    var registryID: RegistryTaskAttributeID {
      switch self {
      case .when: return .when
      case .deadline: return .deadline
      case .reminder: return .reminder
      case .repeatRule: return .repeat
      case .star: return .star
      case .list: return .list
      case .tags: return .tags
      case .checklist: return .checklist
      case .attachments: return .attachments
      case .discuss: return .discuss
      case .history: return .history
      }
    }

    private var registry: RegistryTaskAttribute { RegistrySurfaces.taskAttribute(registryID) }

    /// Every pill that ships on this platform, in registry rail order.
    static let rail: [Attribute] = RegistrySurfaces.taskAttributePills(on: RegistryPlatform.current)
      .compactMap { Attribute(rawValue: $0.id.rawValue) }
    /// The pills a draft without a saved task can use (registry `editOnly` false).
    static let draftCases: [Attribute] = rail.filter { !$0.editOnly }

    var icon: String { registry.sfSymbol }
    /// The symbol in the pill's state: the filled variant while set or on
    /// (`icons.json` `sfSymbolOn`; DesignSpec "a toggle that is on is filled").
    func icon(on: Bool) -> String { registry.sfSymbol(on: on) }
    /// The symbol motion its icon plays when the value changes (docs/DesignSpec.md §9).
    var symbolMoment: SymbolMoment? {
      switch self {
      case .star: return .star
      case .reminder: return .reminderSet
      default: return nil
      }
    }
    var label: String { registry.label }
    /// Needs a saved task (tags, checklist, attachments, discuss).
    var editOnly: Bool { registry.editOnly }
    /// A `popover` attribute opens its picker: the same sheet the row menu,
    /// the menu bar and the shortcut open (ADR 0029: one picker per attribute).
    /// The rest act in place (Star) or expand a panel under the rail.
    var presentsSheet: Bool { registry.surfaceTier == "popover" }
  }

  /// Edit-only pill values, read once per render from the live task.
  private struct EditOnlyState {
    let tagNames: [String]
    let stepsDone: Int
    let stepsTotal: Int
    let attachments: Int
    let hasReferences: Bool

    @MainActor init(task: SeptenaTask) {
      let ctx = LocalStore.shared.container.mainContext
      let live = LocalCache.liveTasks(ids: [task.id], in: ctx).first ?? task
      tagNames = LocalCache.resolvedTags(for: live, tagsByID: LocalCache.tagsByID(in: ctx)).map(\.name)
      let steps = LocalCache.checklistItems(forTaskID: task.id, in: ctx)
      stepsDone = steps.filter(\.checked).count
      stepsTotal = steps.count
      attachments = SeptenaServices.shared.taskAttachmentStore.attachmentCount(taskID: task.id)
      hasReferences = LocalCache.hasTaskRefs(taskID: task.id, in: ctx)
    }
  }

  @Environment(DayClock.self) private var clock

  /// The currently expanded inline pill. On the rail never a picker pill (that
  /// presents a sheet); on the page, the picker open in its card.
  @State private var expanded: Attribute?
  /// The picker sheet that shows, if any.
  @State private var picker: Attribute?
  /// A picker to open once the current sheet has gone (When's Repeat row).
  @State private var pendingPicker: Attribute?
  /// Bumped when the task changes outside the draft (tags from the picker,
  /// steps, attachments), so the edit-only pill values read the store again.
  @State private var editRevision = 0
  @State private var discussStarted: Bool
  @State private var discussWorking = false
  /// Discuss found nobody to answer: the connect-first line shows under it.
  @State private var discussProblem: String?
  /// The Add Reference sheet, from the References block.
  @State private var addingReference = false
  /// The links of the draft's text that are not references yet.
  @State private var suggestions: [TaskRefRows.Offer] = []
  /// The other open tasks that point at the same things.
  @State private var alsoIn: [TaskRefLookup.Other] = []
  /// The Checklist pill was tapped on a task with no steps yet. A task WITH
  /// steps shows its checklist without this (same as the Mac composer).
  @State private var checklistOpened = false
  /// Bumped by the Checklist pill while the checklist already shows: the
  /// panel appends a step and focuses it (Mac `appendItemAndFocus`).
  @State private var checklistAddRequest = 0

  init(draft: Binding<TaskDraft>, areas: [Area], projects: [Project], accent: Color,
       neutral: Bool = false, focus: FocusState<TaskEditFocus?>.Binding,
       activate: Binding<Attribute?>, discussTask: SeptenaTask? = nil,
       discussVisible: Binding<Bool> = .constant(false),
       moveFocus: ((Bool) -> Void)? = nil,
       showsChecklist: Bool = true, showsAttachments: Bool = true,
       showsReferences: Bool = false, showsHistory: Bool = false, showsConversation: Bool = false,
       leading: AnyView? = nil, layout: Layout = .rail,
       offeredKinds: Set<RegistryTaskPageBlockKind>? = nil,
       revealedKinds: Binding<Set<RegistryTaskPageBlockKind>> = .constant([]),
       contentKinds: Binding<Set<RegistryTaskPageBlockKind>> = .constant([]),
       quickActions: TaskQuickActions? = nil,
       pageFilter: TaskFilter? = nil) {
    _draft = draft
    self.areas = areas
    self.projects = projects
    self.accent = accent
    self.neutral = neutral
    _focus = focus
    _activate = activate
    self.discussTask = discussTask
    _discussVisible = discussVisible
    self.moveFocus = moveFocus
    self.showsChecklist = showsChecklist
    self.showsAttachments = showsAttachments
    self.showsReferences = showsReferences
    self.showsHistory = showsHistory
    self.showsConversation = showsConversation
    self.leading = leading
    self.layout = layout
    self.offeredKinds = offeredKinds
    _revealedKinds = revealedKinds
    _contentKinds = contentKinds
    self.quickActions = quickActions
    self.pageFilter = pageFilter
    _discussStarted = State(initialValue: discussTask?.conversation.hasStarted ?? true)
  }

  var body: some View {
    let _ = editRevision
    let edit = discussTask.map(EditOnlyState.init(task:))
    return Group {
      switch layout {
      case .rail: railBody(edit: edit)
      case .rows: rowsBody(edit: edit)
      }
    }
    .onAppear {
      reloadDiscussState()
      reloadSuggestions()
      publishContentKinds()
    }
    .onReceive(NotificationCenter.default.publisher(for: .septenaTasksChanged)) { _ in
      reloadDiscussState()
      reloadSuggestions()
      publishContentKinds()
      editRevision += 1
    }
    // A half-typed link is not a suggestion: wait for a pause.
    .task(id: [draft.title, draft.notes]) {
      guard (try? await Task.sleep(for: .milliseconds(500))) != nil else { return }
      reloadSuggestions()
    }
    .sheet(item: $picker, onDismiss: {
      editRevision += 1
      if let next = pendingPicker {
        pendingPicker = nil
        picker = next
      }
    }) { attr in
      pickerSheet(attr)
    }
    .sheet(isPresented: $addingReference) {
      if let task = discussTask {
        AddReferenceSheet(taskID: task.id)
          .taskPickerChrome(TaskPickerDetents.standard)
      }
    }
    // Keyboard Space / Return on a focused pill arrives here.
    .onChange(of: activate) { _, attr in
      guard let attr else { return }
      activate = nil
      select(attr)
    }
  }

  // MARK: - Page layout (rows)

  /// The attributes that get a row on the page. Checklist, attachments and
  /// history are sections, not rows.
  private var rowAttributes: [Attribute] {
    Attribute.rail.filter { shows($0) && ![.checklist, .attachments, .history].contains($0) }
  }

  private func rowsBody(edit: EditOnlyState?) -> some View {
    VStack(alignment: .leading, spacing: 18) {
      // Each attribute is its own card, so every one reads as its own place
      // on the page rather than a line in a list.
      VStack(spacing: 10) {
        ForEach(rowAttributes) { attr in
          rowCard(attr, edit: edit)
        }
      }

      if showsChecklist, let task = discussTask {
        pageSection(.checklist) {
          VStack(alignment: .leading, spacing: 8) {
            if checklistOpened || (edit?.stepsTotal ?? 0) > 0 {
              TaskChecklistPanel(taskID: task.id, addRequest: checklistAddRequest,
                                 focus: $focus, moveFocus: moveFocus)
            }
            AttributeRow(icon: RegistryIcons.sfSymbol(for: "action.add"),
                         label: RegistryActions.title(.taskAddChecklistItem),
                         value: nil, isSet: false, opensPicker: false, isLoading: false,
                         accent: accent) { select(.checklist) }
          }
        }
      }

      if showsAttachments, let task = discussTask {
        pageSection(.attachments) { TaskAttachmentsPanel(taskID: task.id) }
      }

      if showsReferences, let task = discussTask,
         edit?.hasReferences == true
          || (TaskRefActions.canAdd && task.deletedAt == nil) {
        pageSection(.references) {
          TaskReferencesPanel(taskID: task.id, onAdd: task.deletedAt == nil ? { addingReference = true } : nil)
          suggestionChips(for: task)
        }
      }
    }
  }

  /// One attribute card on the page. A picker attribute folds its picker open
  /// inside the card (no sheet); Discuss holds the conversation once it starts.
  private func rowCard(_ attr: Attribute, edit: EditOnlyState?) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      AttributeRow(icon: attr.icon(on: isSet(attr, edit: edit)), symbolMoment: attr.symbolMoment, label: attr.label,
                   value: value(for: attr, edit: edit),
                   valueIcon: attr == .list ? listRowValueIcon : nil,
                   isSet: isSet(attr, edit: edit),
                   opensPicker: attr.presentsSheet,
                   isExpanded: expanded == attr,
                   isLoading: attr == .discuss && discussWorking,
                   accent: accent) { select(attr) }
        .focused($focus, equals: .pill(attr))
        .disabled(attr == .discuss && discussWorking)

      if attr.presentsSheet && expanded == attr {
        Divider()
          .padding(.horizontal, 12)
        pickerView(attr, embedded: true)
          .environment(\.taskPickerEmbedding, TaskPickerEmbedding { collapse(attr) })
          .padding(.vertical, 12)
          .transition(.opacity.combined(with: .move(edge: .top)))
      }

      if attr == .discuss, discussProblem != nil {
        discussProblemLine
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 12)
          .padding(.bottom, 10)
      }

      if attr == .discuss, showsConversation, let task = discussTask, discussStarted {
        Divider()
          .padding(.horizontal, 12)
        ConversationSection(task: task, accent: accent)
          .padding(12)
          .transition(.opacity.combined(with: .move(edge: .top)))
      }
    }
    .background(Theme.secondaryGroupedBackground,
                in: RoundedRectangle(cornerRadius: 14, style: .continuous))
  }

  /// Closes the picker open in `attr`'s card. A picker that hands off to
  /// another (When's Repeat row) has already moved `expanded`, so leave it.
  private func collapse(_ attr: Attribute) {
    editRevision += 1
    guard expanded == attr else { return }
    a11yAnimate(.snappy(duration: 0.22)) { expanded = nil }
  }

  @ViewBuilder
  private func suggestionChips(for task: SeptenaTask) -> some View {
    if !suggestions.isEmpty || !alsoIn.isEmpty {
      TaskReferenceSuggestions(offers: suggestions, others: alsoIn) { offer in
        // Any result but a new reference reads the store again, too.
        _ = TaskRefActions.add(offer.input, to: task.id)
        reloadSuggestions()
      }
    }
  }

  private func reloadSuggestions() {
    guard offers(.references), let task = discussTask, task.deletedAt == nil else {
      suggestions = []
      alsoIn = []
      return
    }
    let next = TaskRefActions.suggestions(taskID: task.id, title: draft.title, notes: draft.notes)
    if next != suggestions { suggestions = next }
    let others = TaskRefActions.alsoIn(taskID: task.id, title: draft.title, notes: draft.notes)
    if others != alsoIn { alsoIn = others }
  }

  /// A page section: the block's registry heading over its content.
  private func pageSection<Content: View>(_ kind: RegistryTaskPageBlockKind,
                                          @ViewBuilder content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(RegistrySurfaces.taskPageBlock(kind).label ?? "")
        .font(.septenaLabel)
        .foregroundStyle(Theme.inkSecondary)
      content()
    }
  }

  // MARK: - Quick edit layout (rail)

  private func railBody(edit: EditOnlyState?) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      // An `inlineWhenSet` block shows when it has content or the person
      // opened it (docs/TASK_DISCLOSURE_SPEC.md §2). Steps sit open under the
      // notes whenever the task has any, so opening a task shows its
      // checklist without a tap. The Checklist icon starts one.
      if inlineShows(.checklist, edit: edit), let task = discussTask {
        TaskChecklistPanel(taskID: task.id, addRequest: checklistAddRequest,
                           focus: $focus, moveFocus: moveFocus)
          .transition(.opacity.combined(with: .move(edge: .top)))
      }

      if inlineShows(.attachments, edit: edit), let task = discussTask {
        TaskAttachmentsPanel(taskID: task.id)
          .transition(.opacity.combined(with: .move(edge: .top)))
      }

      if inlineShows(.references, edit: edit), let task = discussTask {
        TaskReferencesPanel(taskID: task.id,
                            onAdd: TaskRefActions.canAdd && task.deletedAt == nil
                              ? { addingReference = true } : nil)
      }
      if offers(.references), let task = discussTask { suggestionChips(for: task) }

      // Set values as pills, then the add icons and ⋯ at the trailing edge
      // (docs/TASK_DISCLOSURE_SPEC.md §1). The pills scroll sideways inside
      // their slot so they never widen the card past the screen; the icons
      // stay in the same place, set or not.
      HStack(spacing: 8) {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            if let leading { leading }
            valuePills(edit: edit)
          }
          // Small inset so the capsule glass edge and focus ring don't clip
          // against the scroll viewport's bounds.
          .padding(.vertical, 2)
          .padding(.horizontal, 1)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        // Pills that run past the slot fade out at the edge instead of
        // being cut off against the icons.
        .scrollEdgeFade()
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)

        HStack(spacing: 2) {
          ForEach(Attribute.inlineIcons) { attr in
            if shows(attr) {
              RailIconButton(icon: attr.icon(on: iconIsOn(attr)), label: attr.label,
                             isOn: iconIsOn(attr),
                             isLoading: attr == .discuss && discussWorking,
                             isFocused: focus == .pill(attr),
                             accent: accent, neutral: neutral) { select(attr) }
                .focused($focus, equals: .pill(attr))
                .disabled(attr == .discuss && discussWorking)
            }
          }
          moreMenu(edit: edit)
        }
      }

      discussProblemLine

      inlineEditor
    }
  }

  /// The pills of the values that are set. An empty value is an icon or a ⋯
  /// item, never a pill (docs/TASK_DISCLOSURE_SPEC.md §1 rule 1).
  @ViewBuilder
  private func valuePills(edit: EditOnlyState?) -> some View {
    if whenGroupIsSet {
      RailPill(isFocused: false, accent: accent, neutral: neutral,
               accessibility: whenGroupSummary, action: { select(.when) }) {
        whenGroupLabel
      }
    }
    if !listRepeatsPage, isSet(.list, edit: edit), let name = value(for: .list, edit: edit) {
      RailPill(isFocused: false, accent: accent, neutral: neutral,
               accessibility: "\(Attribute.list.label): \(name)", action: { select(.list) }) {
        HStack(spacing: 5) {
          if let icon = listPillIcon { icon } else {
            Image(systemName: Attribute.list.icon(on: true))
              .font(.system(size: 13, weight: .semibold))
          }
          Text(railTruncated(name))
        }
      }
    }
    if shows(.tags), isSet(.tags, edit: edit), let names = value(for: .tags, edit: edit) {
      RailPill(isFocused: false, accent: accent, neutral: neutral,
               accessibility: "\(Attribute.tags.label): \(names)", action: { select(.tags) }) {
        HStack(spacing: 5) {
          Image(systemName: Attribute.tags.icon(on: true))
            .font(.system(size: 13, weight: .semibold))
          Text(railTruncated(names))
        }
      }
    }
    // Star left the header: a starred task shows a filled star pill (§1 rule 5).
    if draft.starred {
      RailPill(isFocused: false, accent: accent, neutral: neutral,
               accessibility: RegistryActions.title(.taskToggleStar, .remove), action: { select(.star) }) {
        Image(systemName: Attribute.star.icon(on: true))
          .font(.system(size: 13, weight: .semibold))
          .symbolMotion(.star, toggle: draft.starred)
      }
    }
  }

  /// When, Deadline, Remind or Repeat has a value: one pill sums them up.
  private var whenGroupIsSet: Bool {
    draft.scheduled != nil || draft.onToday || draft.startTime != nil
      || draft.deadline != nil || draft.reminder != nil || draft.recurrence != nil
  }

  /// A deadline of today or earlier: the pill and the When picker row draw
  /// it in the overdue red, as the row does.
  private var deadlineIsDue: Bool {
    guard let deadline = draft.deadline else { return false }
    let today = Calendar.current.startOfDay(for: SeptenaDate.parse(clock.today) ?? clock.now)
    return Calendar.current.startOfDay(for: deadline) <= today
  }

  /// The deadline day when the draft's deadline is the only reason the task is
  /// on Today: `TaskListRules.deadlineReasonDay` read from the unsaved draft.
  private var deadlineReasonDay: String? {
    guard deadlineIsDue, !draft.onToday, let deadline = draft.deadline,
          let task = discussTask, task.status == .open, task.fadedAt == nil else { return nil }
    if let when = SeptenaDate.format(draft.scheduled), when <= clock.today { return nil }
    return SeptenaDate.format(deadline)
  }

  /// The When pill: the When day and time, the deadline flag and date, a bell
  /// for a reminder and the repeat mark (§1 rule 2).
  private var whenGroupLabel: some View {
    HStack(spacing: 5) {
      if let when = value(for: .when, edit: nil) {
        Image(systemName: Attribute.when.icon(on: true))
          .font(.system(size: 13, weight: .semibold))
        Text(when)
      }
      if let deadline = draft.deadline {
        Image(systemName: Attribute.deadline.icon(on: true))
          .font(.system(size: 13, weight: .semibold))
          .foregroundStyle(deadlineIsDue ? Theme.overdueRed : Theme.inkPrimary)
        Text(Self.dateLabel(deadline))
          .foregroundStyle(deadlineIsDue ? Theme.overdueRed : Theme.inkPrimary)
      }
      if draft.reminder != nil {
        Image(systemName: Attribute.reminder.icon(on: true))
          .font(.system(size: 13, weight: .semibold))
      }
      if draft.recurrence != nil {
        Image(systemName: Attribute.repeatRule.icon(on: true))
          .font(.system(size: 13, weight: .semibold))
      }
    }
  }

  /// The When pill's spoken summary: each set attribute's label and value.
  private var whenGroupSummary: String {
    [Attribute.when, .deadline, .reminder, .repeatRule].compactMap { attr -> String? in
      guard isSet(attr, edit: nil) else { return nil }
      return value(for: attr, edit: nil).map { "\(attr.label): \($0)" } ?? attr.label
    }.joined(separator: ", ")
  }

  /// An add icon draws filled while its block or value is there.
  private func iconIsOn(_ attr: Attribute) -> Bool {
    switch attr {
    case .discuss: return revealedKinds.contains(.conversation) || discussStarted
    case .checklist: return checklistOpened || (contentKinds.contains(.checklist))
    default: return false
    }
  }

  /// The quick editor's ⋯ menu: the folded and ⋯ attributes with their
  /// shortcuts, then the task actions the page footer holds (§1 rule 4).
  private func moreMenu(edit: EditOnlyState?) -> some View {
    Menu {
      RegistryMenuContent(nodes: moreMenuNodes(edit: edit))
    } label: {
      Image(systemName: RegistryIcons.sfSymbol(for: "action.more"))
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(Theme.inkSecondary)
        .frame(width: 34, height: 34)
        .contentShape(Rectangle())
    }
    .menuIndicator(.hidden)
    .buttonStyle(.plain)
    .accessibilityLabel(RegistryActions.moreTitle)
    .help(RegistryActions.moreTitle)
  }

  /// The ⋯ menu groups like the row menu (`contextMenus["task.editorMore"]`,
  /// docs/TASK_DISCLOSURE_SPEC.md §1 rule 4): Move… and Waiting On… first,
  /// then Assign To ▸ and Set ▸, Open, More ▸, and Cancel and Delete last.
  private func moreMenuNodes(edit: EditOnlyState?) -> [RegistryMenuNode] {
    let task = discussTask
    let actions = quickActions
    return RegistryMenuResolver.resolve(
      RegistryActions.menu(.taskEditorMore),
      bind: { id in
        if id == .taskToggleStar {
          guard shows(.star) else { return nil }
          return RegistryActionBinding(variant: draft.starred ? .remove : .add) { select(.star) }
        }
        if id == .taskAddReference {
          guard offers(.references), TaskRefActions.canAdd, let task, task.deletedAt == nil else { return nil }
          return RegistryActionBinding { addingReference = true }
        }
        if let attr = Self.attribute(openedBy: id) {
          guard shows(attr) else { return nil }
          return RegistryActionBinding { select(attr) }
        }
        guard let task, let actions else { return nil }
        return actions.binding(id, task: task)
      },
      slot: { slot in
        switch slot {
        case "editorAttributes":
          // The ⋯ attributes no registry action opens (Attachments).
          return Attribute.moreItems
            .filter { $0 != .star && Self.opener(of: $0) == nil && shows($0) }
            .map { attr in
              .item(RegistryMenuEntry(id: "attribute.\(attr.rawValue)", title: attr.label,
                                      sfSymbol: attr.icon, perform: { select(attr) }))
            }
        case "assignees":
          guard let task, task.status == .open else { return [] }
          return SeptenaSharing.assigneeNodes([task])
        default:
          return []
        }
      })
  }

  /// The registry action that opens `attr` (`opensAttribute`), if any.
  private static func opener(of attr: Attribute) -> RegistryActionID? {
    RegistryActions.action(opening: attr.registryID)
  }

  /// The ⋯ attribute an `opensAttribute` action opens.
  private static func attribute(openedBy id: RegistryActionID) -> Attribute? {
    (Attribute.moreItems + Attribute.inlineIcons).first { opener(of: $0) == id }
  }

  private var showsDiscuss: Bool {
    // Always before a conversation starts: with nobody to answer, a tap shows
    // the connect-first line (`startDiscuss`), as on the Mac.
    discussTask != nil && !discussStarted
  }

  /// The line under Discuss when no model can answer (`conversationConnectFirst`).
  @ViewBuilder private var discussProblemLine: some View {
    if let discussProblem {
      Text(discussProblem)
        .font(.caption)
        .foregroundStyle(Theme.inkSecondary)
        .transition(.opacity)
    }
  }

  /// The block `kind` exists at this depth (before the quick editor hides
  /// the empty ones).
  private func offers(_ kind: RegistryTaskPageBlockKind) -> Bool {
    if let offeredKinds { return offeredKinds.contains(kind) }
    switch kind {
    case .checklist: return showsChecklist
    case .attachments: return showsAttachments
    case .references: return showsReferences
    default: return false
    }
  }

  /// The quick editor draws an `inlineWhenSet` block: it has content, or the
  /// person opened it. Read from the live task as well as the composer's
  /// `shownKinds`, so a task with steps shows them on the first frame.
  private func inlineShows(_ kind: RegistryTaskPageBlockKind, edit: EditOnlyState?) -> Bool {
    guard offers(kind), discussTask != nil else { return false }
    if revealedKinds.contains(kind) { return true }
    switch kind {
    case .checklist: return checklistOpened || (edit?.stepsTotal ?? 0) > 0
    case .attachments: return (edit?.attachments ?? 0) > 0
    case .references: return edit?.hasReferences == true
    default: return false
    }
  }

  /// Writes the blocks with content into `contentKinds` for the composer.
  private func publishContentKinds() {
    guard layout == .rail else { return }
    var kinds: Set<RegistryTaskPageBlockKind> = []
    if let task = discussTask {
      let edit = EditOnlyState(task: task)
      if edit.stepsTotal > 0 { kinds.insert(.checklist) }
      if edit.attachments > 0 { kinds.insert(.attachments) }
      if edit.hasReferences { kinds.insert(.references) }
    }
    if kinds != contentKinds { contentKinds = kinds }
  }

  /// Whether a pill is on the rail: edit-only pills need a saved task, and
  /// Discuss only shows before a conversation exists.
  private func shows(_ attr: Attribute) -> Bool {
    if attr == .discuss {
      // The quick editor's Discuss icon stays in place: it opens the
      // conversation, and starts it where the device can.
      if layout == .rail { return discussTask != nil }
      // On the page the Discuss card stays once a thread exists: it holds it.
      if layout == .rows && showsConversation && discussTask != nil && discussStarted { return true }
      return showsDiscuss
    }
    if attr == .checklist && !offers(.checklist) { return false }
    if attr == .attachments && !offers(.attachments) { return false }
    if attr == .history && !(showsHistory && TaskHistory.isAvailable) { return false }
    return !attr.editOnly || discussTask != nil
  }

  /// The value shown on a pill (its `nil` falls back to the plain label). All
  /// values are derived from the draft — the single read-side of the rail.
  private func value(for attr: Attribute, edit: EditOnlyState?) -> String? {
    switch attr {
    case .discuss:
      return discussWorking ? RegistrySurfaces.taskAttribute(attr.registryID).workingLabel : nil
    case .tags:
      guard let names = edit?.tagNames, !names.isEmpty else { return nil }
      return names.count == 1 ? names[0] : RegistrySurfaces.taskAttributeCount(attr.registryID, count: names.count)
    case .checklist:
      guard let edit, edit.stepsTotal > 0 else { return nil }
      return "\(edit.stepsDone)/\(edit.stepsTotal)"
    case .attachments:
      guard let count = edit?.attachments, count > 0 else { return nil }
      return RegistrySurfaces.taskAttributeCount(attr.registryID, count: count)
    // "When" folds in Today: a task pinned to today (no date) reads "Today", a
    // future planning date reads its date, nothing set reads as Anytime (nil).
    case .when:
      let slot = TaskTimeSlot.format(startTime: draft.startTime, durationMinutes: draft.durationMinutes)
      if let s = draft.scheduled {
        let base = Self.dateLabel(s)
        return slot.map { "\(base) · \($0)" } ?? base
      }
      if draft.onToday {
        let today = RegistryActions.title(.taskToggleToday, .short)
        return slot.map { "\(today) · \($0)" } ?? today
      }
      return slot
    case .deadline:
      return draft.deadline.map(Self.dateLabel)
    case .reminder:
      return draft.reminder?.badgeText()?.text
    case .repeatRule:
      return draft.recurrence?.shortLabel
    // The filled pill already says it; no second word for "starred".
    case .star:
      return nil
    // The List pill always names its destination — "Inbox" by default, the area
    // or project once filed (but tinted only when explicitly filed, see isSet).
    case .list:
      return draft.listLabel(areas: areas, projects: projects)
    // Read-only: the pill just names the log.
    case .history:
      return nil
    }
  }

  /// Resolved destination for the `.list` pill / row icon so the selected
  /// area emoji (or fallback dot) or project progress ring matches the sidebar.
  private var listPillIcon: AnyView? {
    listIcon(tint: Theme.inkPrimary)
  }

  private var listRowValueIcon: AnyView? {
    listIcon(tint: Theme.inkSecondary)
  }

  private func listIcon(tint: Color) -> AnyView? {
    if let projectId = draft.projectId,
       let project = projects.first(where: { $0.id == projectId }) {
      let glyph = ProjectGlyph(project, ratios: LocalCache.projectCompletionRatios(
        in: LocalStore.shared.container.mainContext))
      return AnyView(ProjectGlyphIcon(glyph: glyph, tint: tint, diameter: 12, lineWidth: 2))
    }
    if let areaId = draft.areaId,
       let area = areas.first(where: { $0.id == areaId }) {
      return AnyView(AreaIcon(tint: tint, diameter: 16, emoji: area.emoji))
    }
    return nil
  }

  /// Whether a pill counts as "filled" — drives the accent tint.
  private func isSet(_ attr: Attribute, edit: EditOnlyState?) -> Bool {
    switch attr {
    case .discuss:     discussWorking
    case .history:     false
    case .tags:        !(edit?.tagNames.isEmpty ?? true)
    case .checklist:   (edit?.stepsTotal ?? 0) > 0
    case .attachments: (edit?.attachments ?? 0) > 0
    case .when:        draft.scheduled != nil || draft.onToday
    case .deadline:    draft.deadline != nil
    case .reminder:    draft.reminder != nil
    case .repeatRule:  draft.recurrence != nil
    case .star:        draft.starred
    case .list:        draft.areaId != nil || draft.projectId != nil
    }
  }

  @ViewBuilder
  private var inlineEditor: some View {
    // History expands a panel under the rail. The checklist, attachments
    // and references render above the rail; the pickers open as sheets.
    if expanded == .history, let task = discussTask {
      TaskHistoryPanel(taskID: task.id)
        .transition(.opacity.combined(with: .move(edge: .top)))
    }
  }

  /// The sheet for a `popover` attribute: the picker with the same detents
  /// that `TaskListModalPresenter` uses from the row menu.
  private func pickerSheet(_ attr: Attribute) -> some View {
    pickerView(attr, embedded: false)
      .taskPickerChrome(pickerDetents(attr))
  }

  private func pickerDetents(_ attr: Attribute) -> Set<PresentationDetent> {
    switch attr {
    case .when: DatePickerSheet.detents(showsRepeat: true, showsTime: true,
                                        foldedRows: Attribute.whenFolded.count,
                                        showsReason: deadlineReasonDay != nil)
    case .deadline: DatePickerSheet.detents(showsRepeat: false, showsTime: false)
    case .list: TaskPickerDetents.move
    default: TaskPickerDetents.standard
    }
  }

  /// The picker for a `popover` attribute. These are the same pickers the row
  /// menu opens, so a pill, a page row and a menu row can never show different
  /// editors (ADR 0029). The pill writes the draft; the composer commits it.
  /// `embedded` is the task page's card: When's Repeat row then opens Repeat
  /// in its own card instead of queueing a second sheet.
  @ViewBuilder
  private func pickerView(_ attr: Attribute, embedded: Bool) -> some View {
    switch attr {
    case .when:
      DatePickerSheet(
        title: attr.label,
        attribute: .when,
        initialDate: draft.scheduled,
        initialToday: draft.onToday && draft.scheduled == nil,
        deadlineReasonDay: deadlineReasonDay,
        initialStartTime: draft.startTime,
        initialDurationMinutes: draft.durationMinutes,
        onTimeSlotChange: { start, minutes in
          draft.startTime = start
          draft.durationMinutes = minutes
          // A time with no day means today, as the AppKit composer does.
          if start != nil && !draft.onToday && draft.scheduled == nil { draft.setToday() }
        },
        // The same Repeat row the row menu's When picker shows (#300).
        repeatLabel: TaskRepeatLabel.title(draft.recurrence),
        onRepeat: {
          if embedded {
            a11yAnimate(.snappy(duration: 0.22)) { expanded = .repeatRule }
          } else {
            pendingPicker = .repeatRule
          }
        },
        // Deadline and Remind fold into When (docs/TASK_DISCLOSURE_SPEC.md §3):
        // each row hands over to its own picker, as the Repeat row does.
        folded: Attribute.whenFolded.map { attr in
          TaskDateBoardFoldedRow(
            id: attr.rawValue, symbol: attr.icon(on: isSet(attr, edit: nil)), title: attr.label,
            value: value(for: attr, edit: nil),
            isAlert: attr == .deadline && deadlineIsDue
          ) {
            if embedded {
              a11yAnimate(.snappy(duration: 0.22)) { expanded = attr }
            } else {
              pendingPicker = attr
            }
          }
        }
      ) { date in
        if let date { draft.setScheduled(date) } else { draft.clearWhen(editing: discussTask) }
      }
    case .deadline:
      DatePickerSheet(title: attr.label, attribute: .deadline,
                      initialDate: draft.deadline) { date in
        draft.deadline = date
      }
    case .reminder:
      ReminderPickerSheet(initial: draft.reminder) { reminder in
        draft.reminder = reminder
      }
    case .repeatRule:
      RecurrencePickerSheet(
        initial: draft.recurrence,
        hasScheduledDate: draft.scheduled != nil,
        scheduledDate: SeptenaDate.format(draft.scheduled),
        initialPaused: discussTask?.recurrencePaused ?? false,
        onPick: { rule in draft.recurrence = rule },
        // Pause is a field of the saved task, not of the draft.
        onPauseChanged: discussTask.map { task -> (Bool) -> Void in
          { paused in
            Haptics.commit()
            SeptenaServices.shared.taskMutator.setRecurrencePaused(id: task.id, paused: paused)
          }
        })
    case .list:
      MovePickerSheet(areas: areas, projects: projects,
                      currentAreaId: draft.areaId, currentProjectId: draft.projectId) { a, p in
        draft.areaId = a; draft.projectId = p
      }
    case .tags:
      if let task = discussTask {
        TagPickerSheet(taskIDs: [task.id])
      }
    case .star, .checklist, .attachments, .discuss, .history:
      EmptyView()
    }
  }

  /// The single dispatch for every pill: on the rail sheet-backed pills open
  /// their sheet, on the page they fold open in their card; inline pills
  /// toggle the expanded panel. Per-attribute setup (Repeat seeding
  /// a default) lives in each panel's `onAppear`, so this stays uniform.
  private func select(_ attr: Attribute) {
    if attr == .discuss {
      // The quick editor opens the conversation block (`shownKinds`), and
      // the device starts it where it can, as the Discuss pill did.
      if layout == .rail {
        a11yAnimate(.snappy(duration: 0.22)) { _ = revealedKinds.insert(.conversation) }
      }
      startDiscuss()
      return
    }
    // Attachments in ⋯: the block opens; its own control adds a file.
    if attr == .attachments && layout == .rail {
      a11yAnimate(.snappy(duration: 0.22)) { _ = revealedKinds.insert(.attachments) }
      return
    }
    if attr == .star {
      focus = .pill(.star)
      Haptics.selection()
      a11yAnimate(.snappy(duration: 0.18)) { draft.starred.toggle() }
      return
    }
    // Checklist: open it (the panel seeds a first blank step and focuses it),
    // or, when it already shows, append a step and focus that.
    if attr == .checklist {
      let showing = checklistOpened
        || discussTask.map { EditOnlyState(task: $0).stepsTotal > 0 } == true
      a11yAnimate(.snappy(duration: 0.22)) {
        expanded = nil
        revealedKinds.insert(.checklist)
        if showing { checklistAddRequest += 1 } else { checklistOpened = true }
      }
      return
    }
    // Move the keyboard cursor onto the pill (also drops the title field's
    // keyboard before a calendar opens — what `onInteractStart` used to do).
    focus = .pill(attr)
    a11yAnimate(.snappy(duration: 0.22)) {
      if attr.presentsSheet && layout == .rail {
        expanded = nil
        picker = attr
      } else {
        expanded = (expanded == attr) ? nil : attr
      }
    }
  }

  private func startDiscuss() {
    guard let task = discussTask, showsDiscuss, !discussWorking else { return }
    focus = .pill(.discuss)
    discussWorking = true
    discussProblem = nil
    Task {
      let outcome = await ConversationEngine.discuss(task: task)
      discussWorking = false
      // The first turn shows where Discuss was tapped: the conversation block
      // opens in place. With nobody to answer, it closes again and a line says why.
      a11yAnimate(.snappy(duration: 0.22)) {
        if let line = outcome.problemLine {
          discussProblem = line
          revealedKinds.remove(.conversation)
        } else {
          revealedKinds.insert(.conversation)
        }
      }
      reloadDiscussState()
    }
  }

  private func reloadDiscussState() {
    guard let id = discussTask?.id else {
      discussStarted = true
      discussVisible = false
      return
    }
    discussStarted = SeptenaServices.shared.taskMutator.conversation(id: id)?.hasStarted ?? false
    discussVisible = shows(.discuss)
  }

  /// "Today" / "Tomorrow" / "May 14" for a pill value.
  static func dateLabel(_ d: Date) -> String {
    let cal = Calendar.current
    if cal.isDateInToday(d) { return RegistryActions.title(.taskToggleToday, .short) }
    if cal.isDateInTomorrow(d) { return RegistrySurfaces.tomorrowLabel }
    return SeptenaDate.monthDay(d)
  }
}

// MARK: - Page row

/// One attribute on the task page: icon, label, current value. A picker
/// attribute shows a chevron and folds the same picker as its pill's sheet
/// open in the card under the row.
private struct AttributeRow: View {
  let icon: String
  var symbolMoment: SymbolMoment? = nil
  let label: String
  let value: String?
  var valueIcon: AnyView? = nil
  let isSet: Bool
  let opensPicker: Bool
  /// The picker is open in this row's card: the chevron points down.
  var isExpanded: Bool = false
  let isLoading: Bool
  let accent: Color
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: Theme.iconTextGap) {
        Image(systemName: icon)
          .font(.septenaSidebarRow)
          .foregroundStyle(isSet ? accent : Theme.inkSecondary)
          .symbolMotion(symbolMoment, toggle: isSet)
          .frame(width: 22)
        Text(label)
          .font(.septenaSidebarRow)
          .foregroundStyle(Theme.inkPrimary)
        Spacer(minLength: 8)
        if isLoading {
          ProgressView().controlSize(.small)
        } else if let value {
          HStack(spacing: 5) {
            if let valueIcon { valueIcon }
            Text(value)
              .font(.septenaSidebarRow)
              .foregroundStyle(isSet ? Theme.inkPrimary : Theme.inkSecondary)
              .lineLimit(1)
          }
        }
        if opensPicker {
          Image(systemName: RegistryIcons.sfSymbol(for: "ui.chevron_right"))
            .font(.septenaBadge)
            .foregroundStyle(Theme.inkSecondary)
            .rotationEffect(.degrees(isExpanded ? 90 : 0))
        }
      }
      .padding(.horizontal, 12)
      .padding(.vertical, 11)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

// MARK: - Quick editor pills and icons

/// The host's task actions for the quick editor's ⋯ menu (Waiting On…,
/// Duplicate, Share…, Open, Cancel, Delete). A nil handler leaves its item out.
struct TaskQuickActions {
  var waitingOn: ((SeptenaTask) -> Void)?
  var duplicate: ((SeptenaTask) -> Void)?
  var share: ((SeptenaTask) -> Void)?
  var open: ((SeptenaTask) -> Void)?
  var cancel: ((SeptenaTask) -> Void)?
  var delete: ((SeptenaTask) -> Void)?

  /// The registry binding for one ⋯ action on `task`. Waiting On… and
  /// Cancel need an open task.
  func binding(_ id: RegistryActionID, task: SeptenaTask) -> RegistryActionBinding? {
    let isOpen = task.status == .open && task.deletedAt == nil
    let handler: ((SeptenaTask) -> Void)?
    switch id {
    case .taskWaitingOn: handler = isOpen ? waitingOn : nil
    case .taskDuplicate: handler = duplicate
    case .taskShare: handler = share
    case .taskOpen: handler = open
    case .taskCancel: handler = isOpen ? cancel : nil
    case .taskDelete: handler = delete
    default: handler = nil
    }
    guard let handler else { return nil }
    return RegistryActionBinding { handler(task) }
  }
}

/// A horizontal scroll view's content fades out at an edge where more
/// content lies beyond it, so a cut-off pill reads as "scroll for more"
/// instead of a broken clip. No fade while everything fits.
private struct ScrollEdgeFade: ViewModifier {
  struct Edges: Equatable {
    var leading = false
    var trailing = false
  }

  @State private var edges = Edges()
  private let width: CGFloat = 20

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: Edges.self) { geometry in
        let offset = geometry.contentOffset.x + geometry.contentInsets.leading
        let visible = geometry.containerSize.width
        return Edges(leading: offset > 1,
                     trailing: offset + visible < geometry.contentSize.width - 1)
      } action: { _, new in
        a11yAnimate(.easeOut(duration: 0.15)) { edges = new }
      }
      .mask {
        HStack(spacing: 0) {
          LinearGradient(colors: [.black.opacity(edges.leading ? 0 : 1), .black],
                         startPoint: .leading, endPoint: .trailing)
            .frame(width: width)
          Rectangle()
          LinearGradient(colors: [.black, .black.opacity(edges.trailing ? 0 : 1)],
                         startPoint: .leading, endPoint: .trailing)
            .frame(width: width)
        }
      }
  }
}

private extension View {
  func scrollEdgeFade() -> some View { modifier(ScrollEdgeFade()) }
}

/// A long pill value (a list name, a tag) truncates at this many characters
/// instead of making one pill eat the rail. The rail's horizontal scroll
/// proposes no width, so a frame cap would not truncate; cut the string.
private func railTruncated(_ text: String, max: Int = 24) -> String {
  text.count > max ? String(text.prefix(max - 1)) + "…" : text
}

/// A value pill of the quick editor: the set value in a capsule. A tap opens
/// its control.
private struct RailPill<Content: View>: View {
  var isFocused: Bool = false
  let accent: Color
  /// Monochrome rail (inline editor): see `TaskAttributeBar.neutral`.
  var neutral: Bool = false
  let accessibility: String
  let action: () -> Void
  @ViewBuilder let content: () -> Content
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  private static var height: CGFloat { 34 }
  private var tint: Color { neutral ? Theme.inkPrimary.opacity(0.12) : accent.opacity(0.22) }
  private var fill: Color { neutral ? Theme.inkPrimary.opacity(0.11) : accent.opacity(0.30) }

  var body: some View {
    Button(action: action) {
      content()
        .font(.subheadline.weight(.medium))
        .lineLimit(1)
        .foregroundStyle(Theme.inkPrimary)
        .padding(.horizontal, 12)
        .frame(height: Self.height)
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .modifier(AttributePillGlassBackground(circleFill: fill, tint: tint,
                                           reduceTransparency: reduceTransparency))
    .overlay {
      Capsule()
        .strokeBorder(neutral ? Theme.selectionNeutral : accent, lineWidth: 2)
        .opacity(isFocused ? 1 : 0)
        .allowsHitTesting(false)
    }
    .accessibilityLabel(accessibility)
    .help(accessibility)
  }
}

/// An add icon of the quick editor (`inline: "icon"`): the attribute's
/// symbol, its label for assistive tech and as the tooltip.
private struct RailIconButton: View {
  let icon: String
  let label: String
  var isOn: Bool = false
  var isLoading: Bool = false
  /// The keyboard cursor is on this icon — draw the focus ring.
  var isFocused: Bool = false
  let accent: Color
  var neutral: Bool = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Group {
        if isLoading {
          ProgressView().controlSize(.mini)
        } else {
          Image(systemName: icon)
            .font(.system(size: 15, weight: .semibold))
        }
      }
      .foregroundStyle(isOn ? Theme.inkPrimary : Theme.inkSecondary)
      .frame(width: 34, height: 34)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .overlay {
      Circle()
        .strokeBorder(neutral ? Theme.selectionNeutral : accent, lineWidth: 2)
        .opacity(isFocused ? 1 : 0)
        .allowsHitTesting(false)
    }
    .accessibilityLabel(label)
    .help(label)
  }
}

private struct AttributePillGlassBackground: ViewModifier {
  let circleFill: Color
  let tint: Color?
  let reduceTransparency: Bool

  func body(content: Content) -> some View {
    if reduceTransparency {
      content.background(Capsule().fill(circleFill))
    } else {
      #if os(iOS)
      if let tint {
        content.glassEffect(.regular.tint(tint).interactive(), in: .capsule)
      } else {
        content.glassEffect(.regular.interactive(), in: .capsule)
      }
      #else
      content
        .background(.thinMaterial, in: Capsule())
        .background(Capsule().fill(tint ?? .clear))
        .overlay(Capsule().strokeBorder(Color.primary.opacity(0.10), lineWidth: 0.5))
      #endif
    }
  }
}
// MARK: - Inline Checklist panel

/// The step ⌘K ticks instead of the task: set while a checklist step holds the
/// keyboard, nil otherwise. The task list's ⌘K handler reads it first (same
/// rule as the Mac's `KitChecklistView.toggleFocusedStep`).
@MainActor @Observable
final class FocusedChecklistStep {
  static let shared = FocusedChecklistStep()
  var toggle: (() -> Void)?
}

/// The task's checklist inside the SwiftUI task editor (iPhone, iPad). Drawn
/// and driven like the Mac composer's `KitChecklistView`: steps read as part
/// of the document under the notes (notes-size text, no card), ↑/↓ and Tab
/// walk title → notes → steps → rail, Return inserts below, Backspace on an
/// empty step deletes it, ⌘K ticks the focused step. Move and delete sit in
/// the row's context menu (long-press here, right-click on the Mac), with the
/// same × delete button on the row. Every edit records on `TaskUndo`.
struct TaskChecklistPanel: View {
  let taskID: String
  /// Each change appends a step and focuses it (the Checklist pill).
  var addRequest: Int = 0
  @FocusState.Binding var focus: TaskEditFocus?
  /// The composer's focus loop (`TaskComposerCard.moveFocus`), which lists
  /// every step between notes and the rail.
  var moveFocus: ((Bool) -> Void)?

  @State private var items: [ChecklistItem] = []
  @State private var drafts: [String: String] = [:]

  private var mutator: TaskMutator { SeptenaServices.shared.taskMutator }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
        checklistRow(item: item, index: idx, total: items.count)
      }

      if !items.isEmpty {
        Button {
          addStep()
        } label: {
          HStack(spacing: 6) {
            Image(systemName: RegistryIcons.sfSymbol(for: "action.add"))
              .font(.system(size: 11, weight: .medium))
              .frame(width: 24)
            Text(RegistryTaskPickers.checklistAddStep)
              .font(.septenaLabel)
            Spacer(minLength: 0)
          }
          .foregroundStyle(Theme.inkSecondary)
          .padding(.vertical, 2)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(RegistryTaskPickers.checklistAddStepA11y))
      }
    }
    .onAppear {
      reload()
      if items.isEmpty { addStep() }
    }
    .onChange(of: addRequest) { _, _ in addStep() }
    .onChange(of: focus) { oldValue, newValue in
      if case .step(let id)? = oldValue, newValue != oldValue,
         let item = items.first(where: { $0.id == id }) {
        commitTitle(item)
      }
      publishFocusedStep(newValue)
    }
    .onReceive(NotificationCenter.default.publisher(for: .septenaTasksChanged)) { _ in
      reload()
    }
    .onDisappear {
      flushAllDrafts()
      FocusedChecklistStep.shared.toggle = nil
    }
  }

  private func checklistRow(item: ChecklistItem, index: Int, total: Int) -> some View {
    let binding = Binding<String>(
      get: { drafts[item.id] ?? item.title },
      set: { newValue in
        // Multi-line paste splits into 1 step per non-empty line.
        if newValue.contains("\n") || newValue.contains("\r") {
          let lines = newValue
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
          if lines.count > 1 {
            splitPaste(item, lines: lines)
            return
          }
          drafts[item.id] = lines.first ?? ""
        } else {
          drafts[item.id] = newValue
        }
      }
    )

    let spokenTitle = item.title.isEmpty ? RegistryTaskPickers.checklistUntitledStep : item.title
    let spokenState = item.checked ? RegistryTaskPickers.checklistCheckedState : RegistryTaskPickers.checklistUncheckedState
    let itemA11y = RegistryTaskPickers.checklistItemA11y(
      title: spokenTitle, index: String(index + 1), total: String(total), state: spokenState
    )

    return HStack(spacing: 6) {
      Button {
        toggle(item)
      } label: {
        Image(systemName: RegistryIcons.sfSymbol(for: "selection.mark", on: item.checked))
          .font(.system(size: 15, weight: .regular))
          .foregroundStyle(item.checked ? Theme.inkSecondary : Theme.iconMuted)
          .frame(width: 24, height: 24)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(Text(itemA11y))

      TextField(RegistryTaskPickers.checklistItemPlaceholder, text: binding)
        .textFieldStyle(.plain)
        .font(.septenaTaskTitle)
        .foregroundStyle(item.checked ? Theme.inkSecondary : Theme.inkPrimary)
        .strikethrough(item.checked, color: Theme.inkSecondary)
        .focused($focus, equals: .step(item.id))
        .onSubmit {
          commitTitle(item)
          insertBelow(item)
        }
        .onKeyPress(.upArrow) { moveFocus?(false); return .handled }
        .onKeyPress(.downArrow) { moveFocus?(true); return .handled }
        .onKeyPress(keys: [.tab]) { press in
          moveFocus?(!press.modifiers.contains(.shift)); return .handled
        }
        .onKeyPress(.delete) {
          guard (drafts[item.id] ?? item.title).isEmpty else { return .ignored }
          delete(item, focusPrevious: true)
          return .handled
        }
        .accessibilityLabel(Text(itemA11y))

      Button {
        delete(item, focusPrevious: false)
      } label: {
        Image(systemName: RegistryIcons.sfSymbol(for: "action.remove"))
          .font(.system(size: 10, weight: .semibold))
          .foregroundStyle(Theme.iconMuted)
          .frame(width: 24, height: 24)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(Text(RegistryTaskPickers.checklistDeleteStepA11y))
    }
    .contextMenu {
      if index > 0 {
        Button {
          moveOrder(itemID: item.id, delta: -1)
        } label: {
          Label(RegistryActions.title(.areaMoveUp), systemImage: RegistryIcons.sfSymbol(for: "action.move_up"))
        }
      }
      if index + 1 < total {
        Button {
          moveOrder(itemID: item.id, delta: 1)
        } label: {
          Label(RegistryActions.title(.areaMoveDown), systemImage: RegistryIcons.sfSymbol(for: "action.move_down"))
        }
      }
      Button(role: .destructive) {
        delete(item, focusPrevious: false)
      } label: {
        Label(RegistryTaskPickers.checklistDeleteStepMenu, systemImage: RegistryIcons.sfSymbol(for: "action.delete"))
      }
    }
  }

  /// ⌘K targets the focused step while one of THIS task's steps holds focus.
  private func publishFocusedStep(_ value: TaskEditFocus?) {
    if case .step(let id)? = value, items.contains(where: { $0.id == id }) {
      FocusedChecklistStep.shared.toggle = { [id] in
        guard let item = items.first(where: { $0.id == id }) else { return }
        toggle(item)
      }
    } else {
      FocusedChecklistStep.shared.toggle = nil
    }
  }

  private func reload() {
    let loaded = LocalCache.checklistItems(forTaskID: taskID, in: LocalStore.shared.container.mainContext)
    items = loaded
    for item in loaded where focus != .step(item.id) {
      drafts[item.id] = item.title
    }
  }

  private func flushAllDrafts() {
    for item in items { commitTitle(item) }
  }

  private func commitTitle(_ item: ChecklistItem) {
    guard let raw = drafts[item.id] else { return }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed != item.title else { return }
    var after = item
    after.title = trimmed
    mutator.updateChecklistItem(id: item.id, title: trimmed)
    TaskUndo.recordChecklistUpdate(before: item, after: after, mutator: mutator)
    if let i = items.firstIndex(where: { $0.id == item.id }) { items[i].title = trimmed }
  }

  private func addStep() {
    flushAllDrafts()
    guard let created = mutator.addChecklistItem(taskID: taskID, title: "") else { return }
    TaskUndo.recordChecklistAdd(created, mutator: mutator)
    drafts[created.id] = ""
    reload()
    focus = .step(created.id)
  }

  private func insertBelow(_ item: ChecklistItem) {
    flushAllDrafts()
    let idx = items.firstIndex(where: { $0.id == item.id }) ?? (items.count - 1)
    let pos: Double?
    if idx + 1 < items.count {
      let mid = (items[idx].position + items[idx + 1].position) / 2.0
      pos = (mid > items[idx].position && mid < items[idx + 1].position) ? mid : nil
    } else {
      pos = nil
    }
    guard let created = mutator.addChecklistItem(taskID: taskID, title: "", position: pos) else { return }
    TaskUndo.recordChecklistAdd(created, mutator: mutator)
    drafts[created.id] = ""
    reload()
    focus = .step(created.id)
  }

  private func toggle(_ item: ChecklistItem) {
    flushAllDrafts()
    Haptics.commit()
    var after = item
    after.checked.toggle()
    mutator.updateChecklistItem(id: item.id, checked: after.checked)
    TaskUndo.recordChecklistUpdate(before: item, after: after, mutator: mutator)
    a11yAnimate(.snappy(duration: 0.18)) { reload() }
  }

  private func moveOrder(itemID: String, delta: Int) {
    flushAllDrafts()
    guard let idx = items.firstIndex(where: { $0.id == itemID }) else { return }
    let target = idx + delta
    guard items.indices.contains(target) else { return }
    let beforeIDs = items.map(\.id)
    var afterIDs = beforeIDs
    afterIDs.swapAt(idx, target)
    mutator.reorderChecklistItems(taskID: taskID, orderedIDs: afterIDs)
    TaskUndo.recordChecklistReorder(taskID: taskID, beforeIDs: beforeIDs, afterIDs: afterIDs, mutator: mutator)
    a11yAnimate(.snappy(duration: 0.18)) { reload() }
  }

  private func delete(_ item: ChecklistItem, focusPrevious: Bool) {
    let idx = items.firstIndex(where: { $0.id == item.id })
    let prevID = idx.flatMap { $0 > 0 ? items[$0 - 1].id : nil }
    let hadFocus = focus == .step(item.id)
    drafts.removeValue(forKey: item.id)
    mutator.deleteChecklistItem(id: item.id)
    TaskUndo.recordChecklistDelete(item, mutator: mutator)
    a11yAnimate(.snappy(duration: 0.18)) { reload() }
    if hadFocus { focus = (focusPrevious ? prevID : nil).map { .step($0) } }
  }

  private func splitPaste(_ item: ChecklistItem, lines: [String]) {
    guard let first = lines.first else { return }
    drafts[item.id] = first
    commitTitle(item)
    let rest = Array(lines.dropFirst())
    guard !rest.isEmpty else { return }
    let idx = items.firstIndex(where: { $0.id == item.id }) ?? (items.count - 1)
    let belowPos = idx + 1 < items.count
      ? items[idx + 1].position
      : (items[idx].position + TaskOrder.gap * Double(rest.count + 1))
    let span = belowPos - items[idx].position
    var lastID = item.id
    for (offset, text) in rest.enumerated() {
      let pos = items[idx].position + span * Double(offset + 1) / Double(rest.count + 1)
      if let created = mutator.addChecklistItem(taskID: taskID, title: text, position: pos) {
        TaskUndo.recordChecklistAdd(created, mutator: mutator)
        drafts[created.id] = text
        lastID = created.id
      }
    }
    reload()
    focus = .step(lastID)
  }
}
