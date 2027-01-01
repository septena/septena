import SwiftUI
import UniformTypeIdentifiers

// MARK: - Task drag payload (sidebar re-home + in-list reorder)

/// Drag payload for re-homing one or more tasks onto a sidebar destination,
/// or reordering them within a manually-ordered list (`TaskReorderDrop`).
/// Also carries the floating Magic Plus sentinel (`newTask`) so native drag-
/// and-drop from `+` reuses every existing row gap, heading, group, date, and
/// sidebar drop target.
struct TaskDragIDs: Codable, Hashable, Transferable {
  static let newTaskSentinel = "__septena_magic_plus_new_task__"
  static let newTask = TaskDragIDs(ids: [newTaskSentinel])

  let ids: [String]
  /// True when the dragged selection cannot be dropped into an Agenda gap
  /// (a heading, completed task, or Inbox proposal). Drives an extra UTType so
  /// `DropDelegate.validateDrop` refuses the insertion mark without decoding.
  var blocksAgendaDrop: Bool = false

  enum CodingKeys: String, CodingKey { case ids }

  init(ids: [String], blocksAgendaDrop: Bool = false) {
    self.ids = ids
    self.blocksAgendaDrop = blocksAgendaDrop
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    ids = try container.decode([String].self, forKey: .ids)
    blocksAgendaDrop = false
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(ids, forKey: .ids)
  }

  static func isNewTaskPayload(_ ids: [String]) -> Bool {
    ids == [newTaskSentinel]
  }

  static var transferRepresentation: some TransferRepresentation {
    CodableRepresentation(contentType: .septenaTaskDragIDs)
    DataRepresentation(exportedContentType: .septenaNonAgendaDragIDs) { _ in Data() }
      .exportingCondition(\.blocksAgendaDrop)
  }
}

/// The payload of a section heading's drag. Every drop target reads it as
/// `TaskDragIDs`. The second type only tells a hovered row that headings, not
/// tasks, are dragged: a `DropDelegate` sees the types before the drop, never
/// the data.
struct HeadingDragIDs: Codable, Transferable {
  let ids: [String]

  static var transferRepresentation: some TransferRepresentation {
    CodableRepresentation(contentType: .septenaTaskDragIDs)
    CodableRepresentation(contentType: .septenaHeadingDragIDs)
  }
}

/// Drag payload for reordering Areas and Projects, and moving Projects between
/// Areas (or out to No Area) in the SwiftUI sidebar (`SidebarView`). Kept
/// distinct from `TaskDragIDs` so task-filing drops and structure-arrangement
/// drops never collide.
enum SidebarStructureDragItem: Codable, Hashable, Transferable {
  case area(String)
  case project(String)

  static var transferRepresentation: some TransferRepresentation {
    CodableRepresentation(contentType: .septenaStructureDragItem)
  }
}

extension UTType {
  static let septenaTaskDragIDs = UTType(exportedAs: "com.septena.task-drag-ids")
  static let septenaHeadingDragIDs = UTType(exportedAs: "com.septena.heading-drag-ids")
  static let septenaNonAgendaDragIDs = UTType(exportedAs: "com.septena.non-agenda-drag-ids")
  static let septenaStructureDragItem = UTType(exportedAs: "com.septena.structure-drag-item")
}

/// Row-level reorder target for manually-ordered lists — the in-list
/// counterpart of the sidebar's `SidebarTaskDrop`, same `TaskDragIDs`
/// payload. While a drag hovers, the row shows the `TaskInsertionMark` on the
/// side the drop would land (top half = insert above, bottom half = below).
/// The list does not move. `perform` is nil on rows that aren't reorderable
/// (date/tier-sorted lists), which makes the modifier a pass-through.
///
/// Uses `onDrop(of:delegate:)` rather than `.dropDestination` deliberately:
/// only `DropDelegate.dropUpdated` exposes the hover location live (needed
/// for the insertion side) and the drop proposal (`.move`, so the cursor
/// doesn't wear the green copy badge).
struct TaskReorderDrop: ViewModifier {
  /// On a heading row only a heading can land above it. A task goes under the
  /// heading, so its mark is always below.
  var isHeading = false
  /// Agenda drop targets reject headings, completed tasks, and Inbox proposals
  /// at hover time (no insertion mark, no write).
  var rejectsNonAgenda = false
  let perform: ((_ ids: [String], _ before: Bool) -> Bool)?
  /// nil = no drag hovering; true = would insert above this row; false = below.
  @State private var hoverBefore: Bool? = nil
  @State private var rowHeight: CGFloat = 0

  func body(content: Content) -> some View {
    if let perform {
      content
        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { rowHeight = $0 }
        .taskInsertionMark(before: hoverBefore)
        .onDrop(of: [.septenaTaskDragIDs],
                delegate: TaskReorderDropDelegate(hoverBefore: $hoverBefore,
                                                  rowHeight: { rowHeight },
                                                  isHeading: isHeading,
                                                  rejectsNonAgenda: rejectsNonAgenda,
                                                  perform: perform))
    } else {
      content
    }
  }
}

private struct TaskReorderDropDelegate: DropDelegate {
  @Binding var hoverBefore: Bool?
  let rowHeight: () -> CGFloat
  let isHeading: Bool
  let rejectsNonAgenda: Bool
  let perform: (_ ids: [String], _ before: Bool) -> Bool

  func validateDrop(info: DropInfo) -> Bool {
    guard info.hasItemsConforming(to: [.septenaTaskDragIDs]) else { return false }
    if rejectsNonAgenda {
      if info.hasItemsConforming(to: [.septenaHeadingDragIDs])
          || info.hasItemsConforming(to: [.septenaNonAgendaDragIDs]) {
        return false
      }
    }
    return true
  }

  func dropEntered(info: DropInfo) {
    guard validateDrop(info: info) else { hoverBefore = nil; return }
    update(info)
  }

  func dropUpdated(info: DropInfo) -> DropProposal? {
    guard validateDrop(info: info) else {
      hoverBefore = nil
      return DropProposal(operation: .cancel)
    }
    update(info)
    return DropProposal(operation: .move)
  }

  func dropExited(info: DropInfo) { hoverBefore = nil }

  func performDrop(info: DropInfo) -> Bool {
    let before = hoverBefore ?? true
    hoverBefore = nil
    // A drag carries ONE payload holding the whole selection (see
    // `dragPayload(for:)`), so the first provider is the drop.
    guard let provider = info.itemProviders(for: [.septenaTaskDragIDs]).first
    else { return false }
    provider.loadDataRepresentation(forTypeIdentifier: UTType.septenaTaskDragIDs.identifier) { data, _ in
      guard let data,
            let payload = try? JSONDecoder().decode(TaskDragIDs.self, from: data)
      else { return }
      DispatchQueue.main.async { _ = perform(payload.ids, before) }
    }
    return true
  }

  /// Which side of the row the pointer is on.
  private func update(_ info: DropInfo) {
    let canLandAbove = !isHeading || info.hasItemsConforming(to: [.septenaHeadingDragIDs])
    hoverBefore = canLandAbove && info.location.y < rowHeight() / 2
  }
}


// MARK: - Shared task row
//
// Canonical closed (non-editing) task row: checkbox + title + optional
// inline notes glyph + trailing date. Used by the Tasks drawer
// (`TasksDestinationView`) and intended to become the single row the deep
// `TaskListView` surface renders too, so both surfaces stay visually
// identical. Carries its own h/v padding so it drops straight into a
// `DrawerSection(padding: .none)` the same way `LogEntryRow` does.

/// Trailing provenance cue for an MCP/Claude-created row the user hasn't
/// engaged yet. Calm and peripheral (Things-style): it clears on contact via
/// `TaskMutator.acknowledge` and auto-decays after `AgentCue.decayWindow`.
/// Shares the row's single trailing agent-signal slot with `ConvoBadgeView` —
/// a live conversation's status badge wins, so the two never show at once.
/// Deliberately NOT a sparkle — a small accent dot reads as an unread marker,
/// drawn as a `circle.fill` at `.caption2` so it matches `ConvoBadgeView`'s
/// size and baseline exactly (they share the slot — all the dots read as one
/// family, differing only in color). To change the glyph, swap the symbol name.
struct AgentCueMarker: View {
  var tint: Color
  var body: some View {
    Image(systemName: RegistryIcons.sfSymbol(for: "ui.dot"))
      .font(.caption2)
      .foregroundStyle(tint)
      .accessibilityLabel(Text(TaskA11y.agentCue))
  }
}

/// Trailing cue for a row that *arrived in Today on its own* — a future-dated
/// plan whose day came, so it surfaced at the rollover rather than being added
/// by hand today (see `SeptenaTask.showsArrivedToday`). Same dot family as
/// `AgentCueMarker`/`ConvoBadgeView` so they read as one system, but drawn
/// hollow (`circle`) to say "newly here" rather than the agent cue's filled
/// "unseen by you". Calm and peripheral; it self-clears at the next rollover.
struct ArrivedTodayMarker: View {
  var tint: Color
  var body: some View {
    Image(systemName: RegistryIcons.sfSymbol(for: "selection.mark"))
      .font(.caption2)
      .foregroundStyle(tint)
      .accessibilityLabel(Text(TaskA11y.arrivedToday))
  }
}

// MARK: - Checkable row primitive
//
// The shared skeleton behind every row with a checkbox — tasks, habits,
// supplements, chores. Owns the checkbox (+ baseline guide), an optional
// leading emoji (the checklist sections), the title with its inactive
// (done / skipped / deferred / cancelled) treatment, an optional subtitle,
// and the h/v padding so it drops into a
// `DrawerSection(padding: .none)` the same way `LogEntryRow` does. The only
// genuinely per-type piece — the trailing region (dates, time, badges) — is a
// `@ViewBuilder` slot the caller fills. Per-type toggle side-effects
// (celebrations, haptics) live in `onToggle`; per-type long-press actions are
// attached by the caller via `.contextMenu` on the returned row.
extension VerticalAlignment {
  private enum RowTitleCenter: AlignmentID {
    static func defaultValue(in d: ViewDimensions) -> CGFloat { d[VerticalAlignment.center] }
  }
  /// Vertical center of a row's *title* text. The checkbox pins to this so it
  /// stays optically centered whether the title is a single line or wraps to
  /// two — `.firstTextBaseline` only ever tracks the first line, so a two-line
  /// title left the checkbox riding high. A subtitle below the title does not
  /// pull the guide down, since it's set on the title line alone.
  static let rowTitleCenter = VerticalAlignment(RowTitleCenter.self)
}

/// Default leading slot for `CheckableRow`: the standard `TaskCheckbox` with
/// its optional hero-animation anchor. Kept as a concrete wrapper type so
/// `CheckableRow` can accept a custom leading control (such as the Reminders
/// import arrow) without losing static typing or `AnyView` erasure.
struct TaskCheckboxSlot: View {
  let tint: Color
  let isDone: Bool
  let dashed: Bool
  var acceptCloseStart: Date? = nil
  let cornerDot: Color?
  let isToday: Bool
  var isFadedMark: Bool = false
  let tenureFill: Double?
  let promoteFlashTrigger: Int
  var dotPopTrigger: Int = 0
  let checkboxMatchID: String?
  let heroMatchNS: Namespace.ID?
  let heroMatchIsSource: Bool
  /// Select mode (#841): non-nil draws the `SelectionMark` (selected or not)
  /// in place of the checkbox, and a tap runs `onToggle`, which the list
  /// routes to the selection.
  var selectionMark: Bool? = nil
  let onToggle: () -> Void

  var body: some View {
    if let selectionMark {
      Button(action: onToggle) { SelectionMark(isSelected: selectionMark) }
        .buttonStyle(.plain)
        .focusable(false)
    } else {
      checkbox
    }
  }

  private var checkbox: some View {
    TaskCheckbox(
      tint: tint,
      isDone: isDone,
      dashed: dashed,
      acceptCloseStart: acceptCloseStart,
      cornerDot: cornerDot,
      isToday: isToday,
      isFadedMark: isFadedMark,
      tenureFill: tenureFill,
      dotPopTrigger: dotPopTrigger,
      onToggle: onToggle
    )
    .matchedHeroGeometry(checkboxMatchID, heroMatchNS, isSource: heroMatchIsSource)
  }
}

struct CheckableRow<Leading: View, Trailing: View>: View {
  /// Days carried on Today as 0…1, or nil. Fades the row's text and trailing
  /// cluster and leading control, all by the same amount (`TaskFade`).
  var tenureFill: Double? = nil
  /// Strikethrough + dimmed title. Usually `isDone`, but habits fold in
  /// skipped and chores fold in deferred, so the caller decides.
  var isInactive: Bool = false
  /// Optional leading emoji (checklist sections). Off → the title sits next
  /// to the box. Tasks leave this nil; their agent cue rides the trailing slot.
  var leadingEmoji: String? = nil
  let title: String
  /// Whether the row's accessibility label mentions notes.
  var showsNotesGlyph: Bool = false
  /// SF Symbols drawn inline right after the title text, at the end of its
  /// last line (`RegistryTaskRow.titleEnd`: notes). Small and muted, never
  /// at the right edge.
  var titleEndSymbols: [String] = []
  /// Who added the task, for the row's accessibility label (agent rows).
  var addedBy: String? = nil
  /// A box mark lowers the title to the secondary ink (`titleIsSecondary`,
  /// the faded mark).
  var titleIsSecondary: Bool = false
  var subtitle: String? = nil
  /// Set when the subtitle names a list (the task's area or project): the
  /// subtitle is then its own button that opens that list, and a tap on the
  /// rest of the row still reaches the row (#842).
  var onSubtitleTap: (() -> Void)? = nil
  /// Fixed minimum height for the title's single-line box, centered on the
  /// checkbox line. Task rows opt in (via `TaskRow`) so the CLOSED row's title
  /// `Text` and the OPEN inline editor's title field (`InlineTitleTextView` on
  /// iOS, plain `TextField` on macOS) occupy an identical, centered band on the
  /// same checkbox line with zero vertical jump. nil (non-task rows) keeps the
  /// intrinsic height. See `TaskComposerCard.titleField`.
  var titleBandHeight: CGFloat? = nil
  /// How many lines the title may occupy before it truncates.
  var titleLineLimit: Int = 2
  /// Neutral selection capsule while this row's detail/edit modal is open
  /// (drawer surfaces — the deep list paints via `listRowBackground` instead).
  var isSelected: Bool = false
  /// Native `List(selection:)` cursor — keep title ink dark on the gray capsule.
  var isListSelected: Bool = false
  /// Rising-edge counter from `PromoteFlashStore` — plays a brief amber row wash.
  var promoteFlashTrigger: Int = 0
  /// Optional hero-animation anchors (`matchedGeometryEffect`): the Things-style
  /// inline editor reuses the same id + namespace on ITS title and checkbox, so
  /// on expand/collapse they GLIDE between the closed row and the open editor
  /// instead of cross-fading into a new position. Shared namespace, distinct
  /// ids. Nil everywhere else.
  var titleMatchID: String? = nil
  var heroMatchNS: Namespace.ID? = nil
  /// Which endpoint of the hero glide is the `matchedGeometryEffect` source.
  /// Closed row and open editor must never both be `true` during a transition.
  var heroMatchIsSource: Bool = true
  @ViewBuilder var leading: () -> Leading
  @ViewBuilder var trailing: () -> Trailing
  var onTap: (() -> Void)? = nil

  @Environment(\.rowHInset) private var rowHInset
  @Environment(\.rowVInset) private var rowVInset
  @Environment(\.a11yMotion) private var motion
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var washOpacity: Double = 0

  private var titleInk: Color {
    if isInactive || titleIsSecondary { return Theme.inkSecondary }
    if isListSelected { return Theme.listSelectedInk }
    return Theme.inkPrimary
  }

  /// The title, then the title-end glyphs inline. The strikethrough marks
  /// the title only, never the glyphs.
  private var titleText: Text {
    titleEndSymbols.reduce(Text(title).strikethrough(isInactive)) { text, symbol in
      let glyph = Text(Image(systemName: symbol))
        .font(.system(size: 10))
        .foregroundStyle(Theme.inkSecondary)
      return Text("\(text) \(glyph)")
    }
  }

  private var titleLine: some View {
    titleText
      .foregroundStyle(titleInk)
      .font(.septenaTaskTitle)
      .opacity(isInactive ? 0.5 : 1)
      .lineLimit(titleLineLimit)
      .truncationMode(.tail)
      .fixedSize(horizontal: false, vertical: true)
      .matchedHeroGeometry(titleMatchID, heroMatchNS, isSource: heroMatchIsSource)
      .accessibilityLabel(TaskA11y.rowLabel(title: title, hasNotes: showsNotesGlyph, isHeading: false,
                                            addedBy: addedBy))
  }

  var body: some View {
    HStack(alignment: .rowTitleCenter, spacing: Theme.iconTextGap) {
      leading()
        .alignmentGuide(.rowTitleCenter) { d in d[VerticalAlignment.center] }
        // The leading control fades with the row, by the same amount (mz, 2026-11-20),
        // so a slipping task reads as one fading line. It stays tappable.
        .opacity(TaskFade.rowOpacity(tenureFill))

      if let leadingEmoji {
        Text(leadingEmoji).font(.body)
      }

      VStack(alignment: .leading, spacing: 4) {
        titleLine
          // Equal, centered title box across view ↔ edit (see `titleBandHeight`).
          // `minHeight: 0` (non-task rows) is a no-op, preserving intrinsic size.
          .frame(minHeight: titleBandHeight ?? 0, alignment: .center)
          .alignmentGuide(.rowTitleCenter) { d in d[VerticalAlignment.center] }
        if let subtitle {
          if let onSubtitleTap {
            // `.borderless`, not `.plain`: the button takes only its own
            // label's taps, and the row's tap gesture keeps every other point.
            Button(action: onSubtitleTap) { subtitleText(subtitle) }
              .buttonStyle(.borderless)
          } else {
            subtitleText(subtitle)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .opacity(TaskFade.rowOpacity(tenureFill))

      trailing()
        .opacity(TaskFade.rowOpacity(tenureFill))
    }
    .a11yAnimation(Theme.Motion.quick, value: tenureFill)
    .padding(.horizontal, rowHInset)
    .padding(.vertical, rowVInset)
    .background(selectionHighlight)
    .contentShape(Rectangle())
    .modifier(OptionalTap(action: onTap))
    .onChange(of: promoteFlashTrigger) { old, new in
      guard new > old, !reduceMotion else { return }
      playPromoteWash()
    }
  }

  private func subtitleText(_ text: String) -> some View {
    Text(text)
      .font(.septenaMeta)
      .foregroundStyle(Theme.inkSecondary)
      .lineLimit(1)
      .truncationMode(.tail)
  }

  private func playPromoteWash() {
    washOpacity = 0.22
    motion.run(Theme.Motion.promote) { washOpacity = 0 }
  }

  @ViewBuilder private var selectionHighlight: some View {
    ZStack {
      if isSelected {
        RoundedRectangle(cornerRadius: Theme.cornerRadiusSmall, style: .continuous)
          .fill(Theme.listSelectionFill)
          .padding(.horizontal, max(0, rowHInset - 6))
      }
      if washOpacity > 0 {
        RoundedRectangle(cornerRadius: Theme.cornerRadiusSmall, style: .continuous)
          .fill(Theme.todayAccent.opacity(washOpacity))
          .padding(.horizontal, max(0, rowHInset - 6))
      }
    }
  }
}

extension CheckableRow where Leading == TaskCheckboxSlot {
  init(
    tint: Color,
    isDone: Bool,
    isToday: Bool = false,
    isFadedMark: Bool = false,
    dashed: Bool = false,
    acceptCloseStart: Date? = nil,
    cornerDot: Color? = nil,
    tenureFill: Double? = nil,
    isInactive: Bool,
    leadingEmoji: String? = nil,
    title: String,
    showsNotesGlyph: Bool = false,
    titleEndSymbols: [String] = [],
    addedBy: String? = nil,
    subtitle: String? = nil,
    onSubtitleTap: (() -> Void)? = nil,
    titleBandHeight: CGFloat? = nil,
    titleLineLimit: Int = 2,
    isSelected: Bool = false,
    isListSelected: Bool = false,
    selectionMark: Bool? = nil,
    promoteFlashTrigger: Int = 0,
    dotPopTrigger: Int = 0,
    titleMatchID: String? = nil,
    checkboxMatchID: String? = nil,
    heroMatchNS: Namespace.ID? = nil,
    heroMatchIsSource: Bool = true,
    @ViewBuilder trailing: @escaping () -> Trailing,
    onToggle: @escaping () -> Void,
    onTap: (() -> Void)? = nil
  ) {
    self.init(
      tenureFill: tenureFill,
      isInactive: isInactive,
      leadingEmoji: leadingEmoji,
      title: title,
      showsNotesGlyph: showsNotesGlyph,
      titleEndSymbols: titleEndSymbols,
      addedBy: addedBy,
      titleIsSecondary: isFadedMark && RegistryTaskRow.item(.taskRowBoxFaded).titleIsSecondary,
      subtitle: subtitle,
      onSubtitleTap: onSubtitleTap,
      titleBandHeight: titleBandHeight,
      titleLineLimit: titleLineLimit,
      isSelected: isSelected,
      isListSelected: isListSelected,
      promoteFlashTrigger: promoteFlashTrigger,
      titleMatchID: titleMatchID,
      heroMatchNS: heroMatchNS,
      heroMatchIsSource: heroMatchIsSource,
      leading: {
        TaskCheckboxSlot(
          tint: tint,
          isDone: isDone,
          dashed: dashed,
          acceptCloseStart: acceptCloseStart,
          cornerDot: cornerDot,
          isToday: isToday,
          isFadedMark: isFadedMark,
          tenureFill: tenureFill,
          promoteFlashTrigger: promoteFlashTrigger,
          dotPopTrigger: dotPopTrigger,
          checkboxMatchID: checkboxMatchID,
          heroMatchNS: heroMatchNS,
          heroMatchIsSource: heroMatchIsSource,
          selectionMark: selectionMark,
          onToggle: onToggle
        )
      },
      trailing: trailing,
      onTap: onTap
    )
  }
}

extension CheckableRow where Leading == TaskCheckboxSlot, Trailing == EmptyView {
  init(tint: Color, isDone: Bool, isToday: Bool = false,
       isInactive: Bool, leadingEmoji: String? = nil,
       title: String, subtitle: String? = nil, isSelected: Bool = false,
       onToggle: @escaping () -> Void, onTap: (() -> Void)? = nil) {
    self.init(tint: tint, isDone: isDone, isToday: isToday,
              isInactive: isInactive,
              leadingEmoji: leadingEmoji, title: title, subtitle: subtitle,
              isSelected: isSelected,
              trailing: { EmptyView() }, onToggle: onToggle, onTap: onTap)
  }
}

extension View {
  /// Conditionally tag a view as a `matchedGeometryEffect` source/target so it
  /// GLIDES between the closed row and the open inline editor instead of
  /// cross-fading. Only position is matched (`.position`) — e.g. the closed-row
  /// title `Text` and the editor's `TextField` have different intrinsic sizes —
  /// so we glide the top-leading corner and let each keep its own size. No-op
  /// when either arg is nil. Used for both the title and the checkbox.
  @ViewBuilder
  func matchedHeroGeometry(_ id: String?, _ ns: Namespace.ID?, isSource: Bool = true) -> some View {
    if let id, let ns {
      matchedGeometryEffect(
        id: id, in: ns, properties: .position, anchor: .topLeading, isSource: isSource)
    } else {
      self
    }
  }
}

/// Adds an `onTapGesture` only when an action is supplied. Rows inside a
/// SwiftUI `List` (the deep `TaskListView`) pass `nil` so the row's own tap
/// gesture never swallows List selection — they wire tap externally instead.
private struct OptionalTap: ViewModifier {
  let action: (() -> Void)?
  func body(content: Content) -> some View {
    if let action {
      content.onTapGesture(perform: action)
    } else {
      content
    }
  }
}

// MARK: - Task checkbox model
//
// The SINGLE source of truth for how a `SeptenaTask` maps to its checkbox
// chrome. Both the closed `TaskRow` and the open inline editor's title-line
// checkbox (`TaskComposerCard`) derive their box from this, so the two can
// never drift in logic — the box looks/behaves identically in view-row mode and
// edit mode. Pure derivation from the task + the surface's `showsTodayIndicator`
// (the one piece of context the box needs that isn't on the task itself).

struct TaskCheckboxModel {
  var tint: Color
  var isDone: Bool
  var isToday: Bool
  /// The faded mark inside the box (`taskRow.box.faded`).
  var isFadedMark: Bool
  var dashed: Bool
  /// When the box's accept close started, while it plays
  /// (`ProposalAcceptMotion`): the dashes closing into a solid line.
  var acceptCloseStart: Date?
  var cornerDot: Color?
  var tenureFill: Double?

  init(task: SeptenaTask, accent: Color, showsTodayIndicator: Bool,
       showsFadedIndicator: Bool = false, today: String = SeptenaDate.today) {
    // A volunteered, still-unratified agent proposal — the dashed "not a task
    // yet" form. Human captures stay solid; only MCP triage-band rows read so.
    let isProposal = task.isProposalBox
    tint = accent
    isDone = TaskRowMarks.boxIsDone(task)
    // A row in Recently Deleted is out of every list, Today included, so it
    // never shows Today status or fading.
    let isDeleted = task.deletedAt != nil
    // The Today sun inside the box (`taskRow.box.today`, ADR 0068).
    isToday = TaskRowMarks.showsTodaySun(task, listIsToday: !showsTodayIndicator, today: today)
    isFadedMark = TaskRowMarks.showsFadedMark(task, listShowsFaded: showsFadedIndicator)
    dashed = TaskRowFlags.languageV2 && isProposal
    acceptCloseStart = ProposalAcceptMotion.observe(id: task.id, isDashed: dashed,
                                                    isOpen: task.status == .open && !isDeleted)
    // Accent corner dot for an open, committed task with an active or finished
    // conversation (agent work or Discuss). Proposals read as dashed instead,
    // and completed/cancelled or stopped tasks hide the dot.
    cornerDot = Self.showsCornerDot(task) ? accent : nil
    // Countdown toward the 7-day fade window in every open list
    // (`docs/TASK_FADE_SPEC.md` §4). Inside the Faded pile itself
    // (`showsFadedIndicator == false`), faded rows stay at full opacity; inside
    // a project or area (`showsFadedIndicator == true`), they render visibly
    // faded at `TaskFade.minOpacity`.
    if task.isFaded && showsFadedIndicator && !isDeleted {
      tenureFill = 1.0
    } else {
      tenureFill = !isDeleted ? task.fadeFill() : nil
    }
  }
}

extension TaskCheckboxModel {
  // Keep the local receipt while the outbox syncs the read to other devices.
  private static func unreadSequence(_ task: SeptenaTask) -> Int? {
    guard let last = task.conversation.thread.max(by: { $0.seq < $1.seq }),
          last.role == .provider,
          last.seq > (task.conversation.convoSeenSeq ?? 0),
          last.seq > UserDefaults.standard.integer(forKey: "agentRead.\(task.id)") else { return nil }
    return last.seq
  }

  @MainActor static func markRead(_ task: SeptenaTask) {
    guard let last = task.conversation.thread.max(by: { $0.seq < $1.seq }),
          last.role == .provider, last.seq > (task.conversation.convoSeenSeq ?? 0) else { return }
    let seq = last.seq
    TaskSyncEngine.shared.markConversationRead(task.id, sequence: seq)
    guard unreadSequence(task) != nil else { return }
    UserDefaults.standard.set(seq, forKey: "agentRead.\(task.id)")
  }

  static func showsCornerDot(_ task: SeptenaTask) -> Bool {
    guard TaskRowFlags.languageV2, task.status == .open,
          !(task.isInTriageBand && task.source == TaskSource.mcp) else { return false }
    return unreadSequence(task) != nil
  }
}

extension TaskCheckbox {
  /// Build the row checkbox from the shared model. Selection stays per-call:
  /// it is surface chrome (list highlight), not task identity, so it does not
  /// belong in the shared model.
  init(model: TaskCheckboxModel,
       onToggle: @escaping () -> Void) {
    self.init(tint: model.tint, isDone: model.isDone, dashed: model.dashed,
              acceptCloseStart: model.acceptCloseStart,
              cornerDot: model.cornerDot,
              isToday: model.isToday, isFadedMark: model.isFadedMark,
              tenureFill: model.tenureFill,
              onToggle: onToggle)
  }
}

/// Compact notes marker for a non-task checkable row's trailing cluster (the
/// Reminders import rows). Task rows draw notes at the title end instead
/// (`RegistryTaskRow.titleEnd`).
enum TaskNotesGlyph {
  static var view: some View {
    Image(systemName: RegistryTaskRow.item(.taskRowNotes).sfSymbol ?? "text.alignleft")
      .font(.system(size: 10))
      .foregroundStyle(Theme.inkSecondary)
      .accessibilityHidden(true)
  }
}

/// The visibility rules of the task row marks (`registry/surfaces.json`
/// `taskRow`, ADR 0068) that more than one Apple row reads: the SwiftUI
/// `TaskRow`, the inline editor, the AppKit cell and the AppKit composer.
enum TaskRowMarks {
  /// `taskRow.box.done`: the filled box with a check. Done and a checked
  /// checklist item only. A cancelled task keeps the open box (its title
  /// carries the strike), and tapping that box completes it.
  static func boxIsDone(_ task: SeptenaTask) -> Bool {
    task.status == .done || task.status == .checklistChecked
  }

  /// `taskRow.box.today`: the sun inside the empty box. The task is on Today
  /// and the list is not Today. Only an open, committed box: no sun on a done,
  /// cancelled, deleted, faded or proposal (dashed) box. A deadline of today
  /// already says "Today" in red, so the sun stays off then (#854).
  static func showsTodaySun(_ task: SeptenaTask, listIsToday: Bool,
                            today: String = SeptenaDate.today) -> Bool {
    guard !listIsToday, task.isOnToday, task.status == .open,
          task.deletedAt == nil, !task.isFaded else { return false }
    let isProposal = task.isProposalBox
    guard !isProposal else { return false }
    return task.deadlineState(today: today) != .dueToday
  }

  /// `taskRow.box.faded`: the box outline drops to `boxOpacity` with nothing
  /// inside. It shows where the list shows faded tasks (`listShowsFaded`, the old Faded pill's
  /// condition). Only an open, committed box: no mark on a done, cancelled,
  /// deleted or proposal (dashed) box. A faded task never shows the sun
  /// (`showsTodaySun` checks `isFaded`), so faded wins.
  static func showsFadedMark(_ task: SeptenaTask, listShowsFaded: Bool) -> Bool {
    guard listShowsFaded, task.isFaded, task.status == .open, task.deletedAt == nil else { return false }
    return !task.isProposalBox
  }

  /// `RegistryTaskRow.titleEnd`, in registry order: the SF Symbols drawn right
  /// after the title text (the notes glyph, including on agent-authored rows).
  static func titleEndSymbols(_ task: SeptenaTask, hasNotes: Bool) -> [String] {
    RegistryTaskRow.titleEnd.compactMap { item in
      switch item.id {
      case .taskRowNotes: return hasNotes ? item.sfSymbol : nil
      default: return nil
      }
    }
  }
}

extension Theme {
  /// The `tokens.json` color a task row item names (`RegistryTaskRow`). Nil
  /// for no token: the item then uses the muted ink.
  static func taskRowColor(_ token: String?) -> Color? {
    switch token {
    case "todayAccent": return todayAccent
    case "overdueRed": return overdueRed
    default: return nil
    }
  }

  /// The font of a task row item's text by its registry `face`: mono for a
  /// date, a time or a count, sans for a word that names a state (ADR 0068).
  static func taskRowFont(_ face: RegistryTaskRowItem.Face) -> Font {
    face == .mono ? .septenaMeta : .septenaCaption
  }
}

/// The task page's "Added by" section (`taskPage.provenance`): who added the
/// task (an agent's name, or "You") and when. Read-only metadata.
struct TaskProvenanceSection: View {
  let task: SeptenaTask
  let label: String
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label)
        .font(.septenaLabel)
        .foregroundStyle(Theme.inkSecondary)
      HStack(spacing: 6) {
        if task.isAgentAuthored {
          Image(systemName: RegistrySurfaces.provenanceAgentSymbol)
            .font(.system(size: 12))
            .foregroundStyle(Theme.inkSecondary)
            .accessibilityHidden(true)
        }
        Text(task.addedByDetail)
          .font(.septenaMeta)
          .foregroundStyle(Theme.inkPrimary)
          .textSelection(.enabled)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

// MARK: - Task row
//
// The single closed (non-editing) task row used by every task surface — the
// Tasks drawer, the deep `TaskListView`, and the dashboard Next feed — so a
// task looks identical wherever it appears. A thin, data-driven wrapper over
// `CheckableRow`: it owns the canonical trailing (notes + recurrence glyph +
// the due / scheduled date treatment) and resolves the project→area subtitle.
struct TaskRow: View {
  let task: SeptenaTask
  var accent: Color
  /// Backing catalog for the project / area subtitle. Empty → no subtitle.
  var areas: [Area] = []
  var projects: [Project] = []
  /// Suppress the project / area chip when the surrounding context already
  /// shows it (a project page suppresses both; an area page suppresses area
  /// only). The deep list maps these from its `TaskFilter`.
  var suppressProject: Bool = false
  var suppressArea: Bool = false
  /// Show the Today sun in the box (and the scheduled date) on off-Today surfaces.
  /// Pass `false` on Today / Next surfaces (where every row is already Today).
  var showsTodayIndicator: Bool = true
  /// Show a trailing Faded pill and faded row opacity when a faded task appears
  /// inside a project or area. Pass `false` inside the Faded pile itself.
  var showsFadedIndicator: Bool = false
  /// Highlight this row while its edit modal is open (see `CheckableRow`).
  var isSelected: Bool = false
  /// Native `List(selection:)` cursor on the deep task list.
  var isListSelected: Bool = false
  /// Select mode (#841): non-nil shows the selection mark in place of the
  /// checkbox, filled when true. `onToggle` then changes the selection.
  var selectionMark: Bool? = nil
  /// The row was just checked and still holds its place (`SettleStore`). Its
  /// trailing cluster stays as it was, so the title never rewraps and the rows
  /// below do not move until the row leaves.
  var isSettling: Bool = false
  /// The row is leaving the list and names where it went
  /// (docs/TASK_LEAVE_MOTION_SPEC.md §4.1): the chip takes the place of the
  /// trailing cluster for the hold and the exit. Nil draws the cluster.
  var leaveChip: TaskLeaveChipContent? = nil
  /// The leave's exit, for the side the chip comes in from.
  var leaveExit: TaskLeaveExit? = nil
  /// True inside a shared project so rows also show "You" for your own tasks
  /// (`docs/PROJECT_SHARING_SPEC.md` §8). Outside the project, hides yours.
  var showsOwnAssignee: Bool = false
  /// Optional inboard-most trailing accessory — the deep list passes the Inbox
  /// "file here" capsule here so it sits left of the date (a variable-width
  /// element kept inboard of the fixed glyphs). Nil on every other surface.
  var accessory: AnyView? = nil
  /// Optional 1-level checklist progress summary (`done/total`). Zero extra
  /// chrome when nil or `total == 0` (docs/CHECKLISTS_SPEC.md §4).
  var checklistSummary: (done: Int, total: Int)? = nil
  /// Attachments on this task (`taskRow.attachments`): the clip, and the count past one.
  var attachmentCount: Int = 0
  /// Resolved live tags on this task (empty when untagged -> zero chrome).
  var tagChips: [TaskTag] = []
  /// Hero-animation anchors forwarded to `CheckableRow` so the closed row's
  /// title + checkbox glide into the inline editor. See `CheckableRow`.
  var titleMatchID: String? = nil
  var checkboxMatchID: String? = nil
  var heroMatchNS: Namespace.ID? = nil
  var heroMatchIsSource: Bool = true
  let onToggle: () -> Void
  var onTap: (() -> Void)? = nil
  /// Opens the list the subtitle names. Nil keeps the subtitle plain text.
  var onOpenList: ((Route) -> Void)? = nil

  @Environment(PromoteFlashStore.self) private var promoteFlash
  @Environment(DayClock.self) private var clock
  @Environment(\.layoutDirection) private var layoutDirection


  private var todayAnchor: Date {
    SeptenaDate.startOfDay(for: clock.today) ?? Calendar.current.startOfDay(for: clock.now)
  }

  private var isInactive: Bool {
    task.status == .done || task.status == .cancelled || task.status == .checklistChecked
  }
  private var hasNotes: Bool {
    !(task.notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  /// Project wins over area (a task in a project implies its area), each
  /// honoring its suppression flag. Mirrors the old `TaskListView.metaLine`.
  private var subtitle: (title: String, route: Route)? {
    if !suppressProject, let pid = task.project {
      if let p = StructureCache.project(id: pid) { return (p.title, .project(id: p.id)) }
      if let p = projects.first(where: { $0.id == pid }) { return (p.title, .project(id: p.id)) }
    }
    if !suppressArea, let aid = task.area {
      if let a = StructureCache.area(id: aid) { return (a.title, .area(id: a.id)) }
      if let a = areas.first(where: { $0.id == aid }) { return (a.title, .area(id: a.id)) }
    }
    return nil
  }

  var body: some View {
    // The box is derived once, in `TaskCheckboxModel`, shared with the inline
    // editor's checkbox so view-row and edit-row can't drift.
    let box = TaskCheckboxModel(task: task, accent: accent,
                                showsTodayIndicator: showsTodayIndicator,
                                showsFadedIndicator: showsFadedIndicator,
                                today: clock.today)
    let list = subtitle
    let openList: (() -> Void)? = {
      guard let list, let onOpenList else { return nil }
      return { onOpenList(list.route) }
    }()
    return CheckableRow(
      tint: box.tint,
      isDone: box.isDone,
      isToday: box.isToday,
      isFadedMark: box.isFadedMark,
      dashed: box.dashed,
      acceptCloseStart: box.acceptCloseStart,
      cornerDot: box.cornerDot,
      tenureFill: box.tenureFill,
      isInactive: isInactive,
      title: task.title,
      showsNotesGlyph: hasNotes,
      titleEndSymbols: TaskRowMarks.titleEndSymbols(task, hasNotes: hasNotes),
      addedBy: task.isAgentAuthored ? task.addedByPhrase : nil,
      subtitle: list?.title,
      onSubtitleTap: openList,
      // Pin the title box to the checkbox band so it matches the inline editor's
      // field (closest reliable view↔edit match). Normal rows already stand at
      // this height (the checkbox sets it), so nothing visibly changes here.
      titleBandHeight: Theme.checkboxTap,
      isSelected: isSelected,
      isListSelected: isListSelected,
      selectionMark: selectionMark,
      promoteFlashTrigger: promoteFlash.trigger(for: task.id),
      dotPopTrigger: promoteFlash.dotPopTrigger(for: task.id),
      titleMatchID: titleMatchID,
      checkboxMatchID: checkboxMatchID,
      heroMatchNS: heroMatchNS,
      heroMatchIsSource: heroMatchIsSource,
      trailing: { trailing },
      onToggle: onToggle,
      onTap: onTap
    )
  }

  /// The task the trailing cluster draws: a just-checked row draws the cluster
  /// it had while open (`isSettling`).
  private var trailingTask: SeptenaTask {
    guard isSettling, task.status == .done else { return task }
    var open = task
    open.status = .open
    return open
  }

  // The trailing cluster draws `RegistryTaskRow.trailing` in registry order,
  // one renderer per item id (ADR 0068). The Restore and Keep capsules
  // (passed in as `accessory`) draw inboard of the loop.
  @ViewBuilder private var trailing: some View {
    // The cluster keeps its place in layout (invisible) while the chip shows,
    // so the title column keeps its width and never rewraps (spec §4.1). The
    // chip draws over the slot's trailing edge.
    HStack(spacing: Theme.iconTextGap) { cluster }
      .opacity(leaveChip == nil ? 1 : 0)
      .accessibilityHidden(leaveChip != nil)
      .allowsHitTesting(leaveChip == nil)
      .overlay(alignment: .trailing) {
        if let leaveChip {
          TaskLeaveChip(content: leaveChip)
            .fixedSize()
            .transition(leaveChipTransition)
        }
      }
  }

  /// The chip fades in and travels the last few points from the side the row
  /// will exit toward; a lift chip does not travel (spec §4.1). The removal
  /// is the same path back, for an undo during the hold (spec §5.2).
  private var leaveChipTransition: AnyTransition {
    let sign = TaskLeaveChipContent.travel(for: leaveExit ?? .lift)
      * (layoutDirection == .rightToLeft ? -1 : 1)
    return .opacity.combined(with: .offset(x: -sign * TaskLeaveChipContent.travelDistance))
  }

  @ViewBuilder private var cluster: some View {
    let task = trailingTask
    let activeDateItem = dateItemID(task)
    if let accessory { accessory }
    ForEach(RegistryTaskRow.trailing) { item in
      if let view = trailingItem(item, task: task, activeDateItem: activeDateItem) {
        view
      }
    }
    agentSignal
  }

  /// One trailing item. Type-erased per active item so the switch does not nest
  /// into one deep generic view type (the iOS launch stack trap in AGENTS.md),
  /// returning `nil` for inactive slots to avoid ~10 `AnyView(EmptyView())` heap
  /// allocations per visible row per render.
  private func trailingItem(_ item: RegistryTaskRowItem, task: SeptenaTask,
                            activeDateItem: RegistryTaskRowItemID?) -> AnyView? {
    let isLive = task.status == .open && task.deletedAt == nil
    let font = Theme.taskRowFont(item.face)
    let muted = Theme.taskRowColor(item.color) ?? Theme.inkSecondary
    switch item.id {
    case .taskRowWaiting:
      // "Waiting on Anna · 5 days" (docs/REVIEW_SPEC.md §6).
      guard let waiting = waitingLabel(task) else { return nil }
      return AnyView(TaskStatusPill(symbol: item.sfSymbol ?? "hourglass", title: waiting, font: font))
    case .taskRowAssignee:
      let waitingCoversAssignee = waitingLabel(task) != nil && !TaskWaiting.isWaiting(task.waitingOn) && task.sharedWaitingTarget != nil
      guard !waitingCoversAssignee,
            let name = SharedProjects.assigneeName(of: task, includeSelf: showsOwnAssignee,
                                                   in: LocalStore.shared.container.mainContext)
      else { return nil }
      return AnyView(TaskStatusPill(symbol: item.sfSymbol ?? "person", title: name, font: font))
    case .taskRowCompleted, .taskRowCancelled, .taskRowDeadline, .taskRowScheduled:
      return dateItem(item, task: task, activeDateItem: activeDateItem)
    case .taskRowTime:
      guard isLive, let slot = task.timeSlotLabel else { return nil }
      return AnyView(metaItem(item, text: slot, color: muted)
        .accessibilityLabel(RegistryTaskChrome.a11yScheduledTimeFormat(time: slot)))
    case .taskRowChecklist:
      guard let summary = checklistSummary, summary.total > 0 else { return nil }
      return AnyView(metaItem(item, text: "\(summary.done)/\(summary.total)", color: muted)
        .accessibilityLabel(String(localized: "\(summary.done) of \(summary.total) checklist items complete",
                                   comment: "Task row checklist progress a11y")))
    case .taskRowAttachments:
      // row-mark: taskRow.attachments
      guard attachmentCount > 0 else { return nil }
      return AnyView(HStack(spacing: 3) {
        if let symbol = item.sfSymbol {
          Image(systemName: symbol).scaledFont(size: 11)
        }
        if attachmentCount > 1 {
          Text("\(attachmentCount)").font(Theme.taskRowFont(item.face))
        }
      }
      .foregroundStyle(muted)
      .accessibilityLabel(RegistrySurfaces.taskAttributeCount(.attachments, count: attachmentCount) ?? ""))
    case .taskRowTags:
      guard !tagChips.isEmpty else { return nil }
      return AnyView(tagCluster(font: font))
    case .taskRowReminder:
      guard isLive, let badge = task.reminder?.badgeText() else { return nil }
      let color = badge.isPastDue ? (Theme.taskRowColor(item.alertColor) ?? Theme.overdueRed) : muted
      return AnyView(metaItem(item, text: badge.text, color: color)
        .accessibilityLabel(RegistryTaskChrome.a11yReminderFormat(time: badge.text)))
    case .taskRowRepeat:
      guard task.recurrence != nil else { return nil }
      return AnyView(Image(systemName: item.sfSymbol ?? "arrow.clockwise")
        .scaledFont(size: 12)
        .foregroundStyle(muted)
        .opacity(task.recurrencePaused ? 0.4 : 1)
        .accessibilityLabel(TaskA11y.recurring))
    case .taskRowStarred:
      guard task.starred else { return nil }
      // The star's "on" state of the same icon (`action.star`): a starred task.
      return AnyView(Image(systemName: RegistryIcons.sfSymbol(for: "action.star", on: true))
        .scaledFont(size: 11)
        .foregroundStyle(muted)
        .accessibilityLabel(TaskFilter.starred.title))
    default:
      // `taskRow.restore` and `taskRow.fadedActions` arrive as the row's
      // `accessory` (`TaskListView.row`); `taskRow.accept`, `taskRow.tracked`
      // and `taskRow.trackedLink` draw on the Review row (`ReviewTaskRow`).
      return nil
    }
  }

  private func waitingLabel(_ task: SeptenaTask) -> String? {
    (task.status == .open && task.deletedAt == nil) ? task.waitingLabel(today: clock.today) : nil
  }

  /// An icon and a text in the item's face and color.
  private func metaItem(_ item: RegistryTaskRowItem, text: String, color: Color) -> some View {
    HStack(spacing: 3) {
      if let symbol = item.sfSymbol {
        Image(systemName: symbol).scaledFont(size: 11)
      }
      Text(text).font(Theme.taskRowFont(item.face))
    }
    .foregroundStyle(color)
  }

  private func tagCluster(font: Font) -> some View {
    let visibleLimit = 2
    let shown = Array(tagChips.prefix(visibleLimit))
    let overflow = max(0, tagChips.count - visibleLimit)
    return HStack(spacing: 4) {
      ForEach(shown) { tag in
        HStack(spacing: 3) {
          if tag.color != nil {
            Circle()
              .fill(TagColorPalette.color(for: tag.color))
              .frame(width: 5, height: 5)
          }
          Text(tag.name)
            .font(font)
            .lineLimit(1)
        }
        .foregroundStyle(Theme.inkSecondary)
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .overlay(
          Capsule().strokeBorder(Theme.inkSecondary.opacity(0.28), lineWidth: 0.75)
        )
      }
      if overflow > 0 {
        // A count: mono.
        Text("+\(overflow)")
          .font(Theme.taskRowFont(.mono))
          .foregroundStyle(Theme.inkSecondary)
      }
    }
    .accessibilityLabel(Text(tagChips.map(\.name).joined(separator: ", ")))
  }

  /// The single trailing signal dot, in priority order: a live conversation's
  /// status badge wins; absent that, the calm "unseen" cue for a Claude-created
  /// row the user hasn't engaged yet; absent that, the "arrived in Today on its
  /// own" cue for a future-dated plan whose day just came. Mutually exclusive —
  /// the row never shows two dots, and the cue rides the same right edge as
  /// every other row glyph. The `hasStarted && badge != nil` guard mirrors
  /// `ConvoBadgeView`'s own, so when it wins the badge always renders.
  @ViewBuilder private var agentSignal: some View {
    if TaskRowFlags.languageV2 {
      // Language v2: the agent signal rides the LEFT box — dashed = proposal,
      // corner dot = unread context. The fresh agent cue and "arrived in Today
      // on its own" have no mark at all: a row draws only what
      // `registry/surfaces.json` `taskRow` lists, on every platform.
      EmptyView()
    } else if task.conversation.hasStarted, deriveConvo(task.conversation).badge != nil {
      ConvoBadgeView(convo: task.conversation)
    } else if task.showsAgentCue() {
      AgentCueMarker(tint: accent)
    } else if task.showsArrivedToday() {
      // The "rolled into Today on its own" cue wears the Today accent (yellow),
      // not the section accent — it's a Today signal, matching the checkbox's
      // promoted-to-Today color.
      ArrivedTodayMarker(tint: Theme.todayAccent)
    }
  }

  /// The one date item a row shows, in this precedence: done → `completed`
  /// (the Completed view reads as a dated archive), cancelled or let go →
  /// `cancelled` (`docs/TASK_FADE_SPEC.md` §5), a deadline → `deadline`, a
  /// When date → `scheduled`. Nil shows no date.
  private func dateItemID(_ task: SeptenaTask) -> RegistryTaskRowItemID? {
    if task.status == .done, let done = task.completedAt,
       done.count >= 10, TaskBackendMapping.isValidDay(String(done.prefix(10))) {
      return .taskRowCompleted
    }
    if task.status == .cancelled { return .taskRowCancelled }
    if let due = task.deadline,
       due.count >= 10, TaskBackendMapping.isValidDay(String(due.prefix(10))) {
      return .taskRowDeadline
    }
    guard let scheduled = task.scheduled, scheduled.count >= 10 else { return nil }
    let schedDay = String(scheduled.prefix(10))
    guard TaskBackendMapping.isValidDay(schedDay) else { return nil }
    let today = clock.today
    // On Today / Next, past/today When dates are noise (the row is already
    // on Today). On other lists, when the box shows the Today sun, a
    // today/past When date beside it says the same thing again.
    let coveredBySun = TaskRowMarks.showsTodaySun(task, listIsToday: !showsTodayIndicator, today: today)
      && schedDay <= today
    return !coveredBySun && (showsTodayIndicator || schedDay > today) ? .taskRowScheduled : nil
  }

  /// `taskRow.completed`, `cancelled`, `deadline`, `scheduled`. All mono.
  /// `docs/TASK_DATES_SPEC.md` R3 / R4: due today and overdue are both red,
  /// and the label says which. A red deadline is still a date: the flag and
  /// the mono face stay, only the color is the item's `alertColor`.
  private func dateItem(_ item: RegistryTaskRowItem, task: SeptenaTask,
                        activeDateItem: RegistryTaskRowItemID?) -> AnyView? {
    guard activeDateItem == item.id else { return nil }
    let muted = Theme.taskRowColor(item.color) ?? Theme.inkSecondary
    switch item.id {
    case .taskRowCompleted:
      guard let done = task.completedAt.flatMap({ SeptenaDate.parse(String($0.prefix(10))) })
      else { return nil }
      return AnyView(metaItem(item, text: Self.shortDate(done), color: muted))
    case .taskRowCancelled:
      let label = task.dropReason != nil
        ? RegistrySurfaces.weeklyReflectionLetGoLabel
        : RegistryTaskChrome.listCancelled
      let dateText = task.completedAt.flatMap { SeptenaDate.parse(String($0.prefix(10))) }.map(Self.shortDate)
      return AnyView(metaItem(item, text: dateText.map { "\(label) · \($0)" } ?? label, color: muted))
    case .taskRowDeadline:
      guard let due = task.deadline.flatMap(SeptenaDate.parse) else { return nil }
      let red = Theme.taskRowColor(item.alertColor) ?? Theme.overdueRed
      switch task.deadlineState(today: clock.today) {
      case .dueToday:
        return AnyView(metaItem(item, text: RegistryActions.title(.taskToggleToday, .short),
                                color: red))
      case .overdue:
        return AnyView(metaItem(item, text: RegistrySurfaces.taskDateBoardOverdueLabel, color: red))
      case .none, .later:
        return AnyView(metaItem(item, text: Self.shortDate(due), color: muted))
      }
    case .taskRowScheduled:
      guard let scheduled = task.scheduled.flatMap(SeptenaDate.parse) else { return nil }
      return AnyView(metaItem(item, text: Self.shortDate(scheduled), color: muted))
    default:
      return nil
    }
  }

  static func shortDate(_ d: Date) -> String {
    let cal = Calendar.current
    if cal.isDateInToday(d) { return RegistryActions.title(.taskToggleToday, .short) }
    if cal.isDateInTomorrow(d) { return RegistrySurfaces.tomorrowLabel }
    return SeptenaDate.monthDay(d)
  }
}

/// Quiet read-only status pill (`Waiting on Anna`, an assignee) on the trailing
/// edge of a task row. Uses OS 26/27 frosted Liquid Glass capsule
/// material (falling back to solid `mutedSurface` under Reduce Transparency).
private struct TaskStatusPill: View {
  let symbol: String
  let title: String
  /// The item's registry face (`Theme.taskRowFont`).
  var font: Font = .septenaCaption
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

  var body: some View {
    HStack(spacing: 3) {
      Image(systemName: symbol)
        .scaledFont(size: 10)
      Text(title)
        .font(font)
    }
    .foregroundStyle(Theme.inkSecondary)
    .padding(.horizontal, 7)
    .padding(.vertical, 2.5)
    .modifier(RowGlassPillSurface(reduceTransparency: reduceTransparency))
    .accessibilityLabel(title)
  }
}

/// Shared OS 26/27 frosted glass capsule fill for neutral row pills/badges.
private struct RowGlassPillSurface: ViewModifier {
  let reduceTransparency: Bool

  func body(content: Content) -> some View {
    if reduceTransparency {
      content.background(Theme.mutedSurface, in: Capsule())
    } else {
      #if os(iOS)
      // `.glassEffect` already supplies the OS 26 translucent capsule surface;
      // stacking `.ultraThinMaterial` underneath adds a second live backdrop blur
      // pass on every visible pill during 120Hz scrolling.
      content
        .glassEffect(.regular, in: .capsule)
      #else
      content
        .background(.thinMaterial, in: Capsule())
        .overlay(
          Capsule()
            .strokeBorder(Color.primary.opacity(0.10), lineWidth: 0.5)
        )
      #endif
    }
  }
}

// MARK: - Screen title

struct ScreenTitle: View {
  let icon: String
  let iconTint: Color
  let title: String
  /// The symbol motion the icon plays when it appears (the Today sun draws in).
  var iconMoment: SymbolMoment? = nil

  var body: some View {
    // Shares the list's leading grid with `ScreenTitleMenuLabel`: the icon
    // rides the same `checkboxTap` column (parked at `headerLeading`, nudged
    // like every row checkbox and section-header glyph) and the title lands
    // one `iconTextGap` past it, so toggling the sidebar never shifts the
    // title horizontally.
    HStack(spacing: Theme.iconTextGap) {
      Image(systemName: icon)
        .font(.title2)
        .foregroundStyle(iconTint)
        .symbolMotionOnAppear(iconMoment)
        .frame(width: Theme.checkboxTap, alignment: .center)
        .offset(x: -Theme.checkboxLeadingNudge)
      Text(title)
        .font(.septenaScreenTitle)
        .foregroundStyle(.primary)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.leading, TaskCardMetrics.headerLeading)
    .padding(.trailing, TaskCardMetrics.margin)
    .padding(.top, 12)
    .padding(.bottom, 18)
  }
}


// MARK: - Week strip

/// Which 7-day window a `WeekStrip` covers.
enum WeekStripRange {
  /// Today + the next 6 days, today FIRST. The scheduling default
  /// (When / Deadline). Today is a cell of the strip, not a separate row above
  /// it: one control, one axis, and the leading cell is the answer people pick
  /// most. (It was the other way round — a Today row over a strip that started
  /// tomorrow — until the two shapes were collapsed into one.)
  case upcoming
  /// Tomorrow + the next 6 days. A list command's When board uses it when
  /// every task is already in Today: Today is no move there
  /// (docs/TASK_ROW_MENU_SPEC.md, mz 2026-12-06).
  case fromTomorrow
  /// The previous 6 days + today, with today rightmost. Used by the
  /// drawer time-travel picker, where you look *back* at past logs.
  case recent
}

/// Lean 7-day strip: today + the next 6 days as Reminders-style chips
/// (weekday on top, day number below). One tap = one pick.
/// Used by both the When and Deadline pickers so quick scheduling
/// within the coming week never opens a full calendar.
///
/// The leading cell of `.upcoming` is TODAY, and its weekday line reads
/// "Today" rather than the weekday name — it carries the word the separate
/// Today row used to carry.
struct WeekStrip: View {
  @Environment(SectionTheme.self) private var theme
  @Environment(DayClock.self) private var clock
  /// Currently-selected day (start-of-day), or nil for none.
  let selected: Date?
  /// Window the strip spans. Defaults to `.upcoming` so existing
  /// scheduling callers are unaffected.
  var range: WeekStripRange = .upcoming
  let onPick: (Date) -> Void

  private static let cal = Calendar.current
  private static let weekdayFmt: DateFormatter = {
    let f = DateFormatter(); f.dateFormat = "EEE"; return f   // Sun … Sat
  }()

  private var anchorDay: Date {
    Self.cal.startOfDay(for: SeptenaDate.parse(clock.today) ?? clock.now)
  }

  private var days: [Date] {
    let today = anchorDay
    switch range {
    case .upcoming:
      return (0...6).compactMap { Self.cal.date(byAdding: .day, value: $0, to: today) }
    case .fromTomorrow:
      return (1...7).compactMap { Self.cal.date(byAdding: .day, value: $0, to: today) }
    case .recent:
      return (-6...0).compactMap { Self.cal.date(byAdding: .day, value: $0, to: today) }
    }
  }

  var body: some View {
    HStack(spacing: 6) {
      ForEach(days, id: \.self) { d in
        let isSelected = selected.map { Self.cal.isDate($0, inSameDayAs: d) } ?? false
        let isToday = Self.cal.isDate(d, inSameDayAs: anchorDay)
        let isWeekend = Self.cal.isDateInWeekend(d)
        Button {
          Haptics.selection()
          onPick(Self.cal.startOfDay(for: d))
        } label: {
          // Selection reuses the canonical chip fill/ink (SelectionLanguage).
          // This used to paint a SOLID `theme.accent` with white text — and
          // `theme.accent` is the app's adaptive ink, which is WHITE in dark
          // mode, so the selected day rendered white-on-white and vanished.
          // A wash plus matching ink is contrast-safe in both appearances; the
          // selected day is then separated from "today" by a full-weight
          // stroke rather than by fill strength alone.
          VStack(spacing: 2) {
            Text(isToday
                 ? RegistryActions.title(.taskToggleToday, .short)
                 : Self.weekdayFmt.string(from: d))
              .scaledFont(size: 11, weight: .medium)
              .lineLimit(1)
              .minimumScaleFactor(0.7)
              .foregroundStyle(isSelected ? theme.accent : Theme.inkSecondary)
            Text("\(Self.cal.component(.day, from: d))")
              .scaledFont(size: 17, weight: .semibold, design: .rounded)
              .foregroundStyle(isSelected || isToday ? theme.accent : Theme.inkPrimary)
          }
          .frame(maxWidth: .infinity)
          .padding(.vertical, 8)
          .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
              .fill(isSelected
                    ? SelectableChipStyle.fill(tint: theme.accent, isSelected: true)
                    : (isToday ? theme.accent.opacity(0.12)
                       : (isWeekend ? Theme.inkSecondary.opacity(0.09) : Color.clear)))
          )
          .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
              .strokeBorder(isSelected ? theme.accent
                            : Theme.inkSecondary.opacity(0.18),
                            lineWidth: isSelected ? 1.5 : 0.5)
          )
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
    }
  }
}

// MARK: - Task date board

/// THE date board for tasks — one component, every task date surface.
///
/// Shape, in order: a **seven-day strip starting TODAY**, then the rows from
/// the registry (`RegistrySurfaces.dateBoardRows`) in three groups: pick (the
/// strip and Pick another date, Apple's month calendar for anything further
/// out), refine (Add time, Repeat; When only) and remove (Clear). A hairline
/// separates the groups. Every row is a `TaskDateBoardRow`.
/// It is the SwiftUI twin of the AppKit shell's ⌘S / ⌘⇧D popover
/// (`Septena/App/SeptenaKitDatePopover.swift`), so When and Deadline ask the
/// question the same way in both apps.
///
/// Today is the strip's FIRST CELL, not a row above it. The board used to
/// carry both — a Today row over a strip that started tomorrow — which asked
/// one question (which day?) with two controls in two vocabularies. One strip
/// answers it on one axis, and the cell people pick most is the leading one.
/// Tomorrow is a strip cell only. It was also a row (2026-11-24), but the
/// duplicate made the board read as an unordered list (mz, 2026-11-26).
///
/// Every control commits on the spot — there is no confirm button.
///
/// The caller decides what "Today" means. `.when` treats it as the today FLAG
/// (`onToday`), Deadline as an ordinary date — the board only reports the
/// gesture.
struct TaskDateBoard: View {
  @Environment(SectionTheme.self) private var theme
  @Environment(DayClock.self) private var clock
  /// Which attribute the board edits. The registry picks the rows for it.
  let attribute: RegistryDateBoardAttribute
  /// The dated value the board should show as chosen, or nil for none.
  let selected: Date?
  /// Whether the Today row itself is the current value.
  var todayActive: Bool = false
  /// The tasks are all in Today already, so Today is no move: the strip
  /// starts at tomorrow (docs/TASK_ROW_MENU_SPEC.md).
  var startsTomorrow: Bool = false
  /// When only, from a list: the deadline day that is the only reason the task
  /// is on Today. The board names it above the strip (#1862).
  var deadlineReasonDay: String? = nil
  /// When only: the Repeat row's title ("Repeat…" / "Repeat: Every week").
  /// The row hides when nil. Repeat is set where the date is set
  /// (docs/TASK_ROW_MENU_SPEC.md).
  var repeatLabel: String? = nil
  var onRepeat: (() -> Void)? = nil
  /// When only: opens the time controls. The row hides when nil.
  var onAddTime: (() -> Void)? = nil
  /// When only: one row per attribute folded into When that has no board row
  /// of its own (Deadline, Remind; docs/TASK_DISCLOSURE_SPEC.md §3). They
  /// close the refine group, before Clear.
  var folded: [TaskDateBoardFoldedRow] = []
  let onToday: () -> Void
  let onPick: (Date) -> Void
  let onClear: () -> Void

  @State private var calendarDate = Date()
  @State private var showingCalendar = false
  /// On the task page the board is embedded in its card, so the month
  /// calendar opens under the button instead of in a popover.
  @Environment(\.taskPickerEmbedding) private var embedding

  private var cal: Calendar { Calendar.current }
  private var anchorDay: Date {
    cal.startOfDay(for: SeptenaDate.parse(clock.today) ?? clock.now)
  }

  var body: some View {
    VStack(spacing: 0) {
      if let day = deadlineReasonDay, let date = SeptenaDate.parse(day) {
        Text(RegistrySurfaces.dateBoardDeadlineReason(
          date: date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())))
          .font(.footnote)
          .foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 4)
          .padding(.top, 4)
      }
      // `todayActive` is the today FLAG, which carries no date — the strip
      // takes a date, so map the flag onto today's cell here.
      WeekStrip(selected: selected ?? (todayActive ? anchorDay : nil),
                range: startsTomorrow ? .fromTomorrow : .upcoming) { d in
        let day = cal.startOfDay(for: d)
        // Today's cell reports the Today GESTURE, so `.when` can keep writing
        // the flag rather than a dated schedule.
        if cal.isDate(day, inSameDayAs: anchorDay) { onToday() } else { onPick(day) }
      }
      .padding(.top, 4)
      .padding(.bottom, 6)

      VStack(spacing: 0) {
        let entries = boardEntries
        ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
          // The strip opens the first group, so a divider goes only where
          // the group changes.
          let previous = index == 0 ? RegistryDateBoardGroup.pick : entries[index - 1].group
          if entry.group != previous {
            Hairline(leadingInset: 0)
              .padding(.vertical, 4)
          }
          switch entry {
          case .registry(let row):
            boardRow(row)
          case .folded(let row):
            TaskDateBoardRow(symbol: row.symbol, title: row.title,
                             value: row.value, valueIsAlert: row.isAlert) {
              Haptics.press()
              row.action()
            }
          }
        }
      }
    }
  }

  /// One line of the board under the strip: a registry row or a folded
  /// attribute's row.
  private enum BoardEntry: Identifiable {
    case registry(RegistryDateBoardRow)
    case folded(TaskDateBoardFoldedRow)

    var id: String {
      switch self {
      case .registry(let row): return row.id
      case .folded(let row): return "folded.\(row.id)"
      }
    }

    var group: RegistryDateBoardGroup {
      switch self {
      case .registry(let row): return row.group
      case .folded: return .refine
      }
    }
  }

  /// The visible registry rows with the folded rows at the end of the refine
  /// group, before the remove group (Clear).
  private var boardEntries: [BoardEntry] {
    var entries = visibleRows.map(BoardEntry.registry)
    guard !folded.isEmpty else { return entries }
    let at = entries.firstIndex { $0.group == .remove } ?? entries.endIndex
    entries.insert(contentsOf: folded.map(BoardEntry.folded), at: at)
    return entries
  }

  /// The registry rows this board can act on. A group with no rows draws no
  /// divider, so the filter runs before the dividers are placed.
  private var visibleRows: [RegistryDateBoardRow] {
    RegistrySurfaces.dateBoardRows(for: attribute, on: RegistryPlatform.current).filter { row in
      switch row.kind {
      case .repeatRule: return repeatLabel != nil && onRepeat != nil
      case .time: return onAddTime != nil
      case .calendar, .clear: return true
      }
    }
  }

  @ViewBuilder
  private func boardRow(_ row: RegistryDateBoardRow) -> some View {
    switch row.kind {
    case .calendar:
      calendarRow(row)
      if embedding != nil && showingCalendar {
        calendar
          .padding(.bottom, 8)
          .transition(.opacity.combined(with: .move(edge: .top)))
      }
    case .clear:
      TaskDateBoardRow(symbol: row.sfSymbol, title: row.label(for: attribute)) {
        Haptics.commit()
        onClear()
      }
    case .repeatRule:
      if let repeatLabel, let onRepeat {
        TaskDateBoardRow(symbol: row.sfSymbol, title: repeatLabel) {
          Haptics.press()
          onRepeat()
        }
      }
    case .time:
      if let onAddTime {
        TaskDateBoardRow(symbol: row.sfSymbol, title: row.label(for: attribute)) {
          Haptics.press()
          onAddTime()
        }
      }
    }
  }

  /// A value past the strip. The calendar row names it, so the board always
  /// shows what the task has now.
  private var dateBeyondStrip: Date? {
    guard let selected else { return nil }
    let days = cal.dateComponents([.day], from: anchorDay, to: cal.startOfDay(for: selected)).day ?? 0
    return (0...6).contains(days) ? nil : selected
  }

  /// The "further out" path. The strip already covers the coming week, so the
  /// month calendar hides behind one tap — popover on iPad/Mac, small sheet on
  /// iPhone — and picking a day there commits it, like every other control.
  private func calendarRow(_ row: RegistryDateBoardRow) -> some View {
    TaskDateBoardRow(
      symbol: row.sfSymbol,
      title: dateBeyondStrip.map {
        RegistrySurfaces.dateBoardCalendarLabel(
          date: $0.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
      } ?? row.label(for: attribute),
      active: dateBeyondStrip != nil
    ) {
      Haptics.press()
      calendarDate = selected ?? anchorDay
      a11yAnimate(.snappy(duration: 0.22)) { showingCalendar.toggle() }
    }
    .popover(isPresented: Binding(get: { embedding == nil && showingCalendar },
                                  set: { showingCalendar = $0 })) {
      calendar
        .padding(8)
        .frame(minWidth: 300, idealWidth: 320, minHeight: 360)
        .presentationDetents([.medium])
        .presentationCompactAdaptation(.sheet)
    }
  }

  /// The month calendar: in the popover from a sheet, inline on the task page.
  private var calendar: some View {
      VStack(spacing: 8) {
        DatePicker("", selection: $calendarDate, displayedComponents: [.date])
          .datePickerStyle(.graphical)
          .labelsHidden()
          .tint(theme.accent)
          // Commit only when the user picks a DAY. Paging the month or using
          // the month/year wheel also rewrites the bound date (same day number,
          // other month), and committing that closed the calendar mid-browse.
          .onChange(of: calendarDate) { old, new in
            guard cal.component(.day, from: old) != cal.component(.day, from: new)
            else { return }
            commitCalendarDate()
          }
        // The one case the day compare can't see: after browsing to another
        // month, picking the SAME day number changes nothing. This commits
        // whatever is shown.
        Button(RegistryTaskChrome.listSetDate) { commitCalendarDate() }
          .buttonStyle(.borderless)
          .tint(theme.accent)
      }
  }

  private func commitCalendarDate() {
    showingCalendar = false
    onPick(cal.startOfDay(for: calendarDate))
  }
}

/// One full-width row of the date board — symbol, then title. The AppKit
/// board's row shape, wearing the inset palette highlight when it holds the
/// current value. `.contentShape` is required: a `.plain` button is only
/// tappable where it draws, so without it the trailing half of the row is a
/// dead zone.
struct TaskDateBoardRow: View {
  /// The When sheet's time controls line up with the rows' symbol and title.
  static let horizontalPadding: CGFloat = 10
  static let verticalPadding: CGFloat = 12

  let symbol: String
  let title: String
  /// A folded attribute's current value, drawn at the trailing edge.
  var value: String? = nil
  /// The value is due (a deadline of today or earlier): the overdue red.
  var valueIsAlert: Bool = false
  var active: Bool = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 0) {
        TaskDateBoardRowLabel(symbol: symbol, title: title)
        Spacer(minLength: 8)
        if let value {
          Text(value)
            .scaledFont(size: 15)
            .foregroundStyle(valueIsAlert ? Theme.overdueRed : Theme.inkSecondary)
            .lineLimit(1)
        }
      }
      .padding(.horizontal, Self.horizontalPadding)
      .padding(.vertical, Self.verticalPadding)
      .contentShape(Rectangle())
      .background(InsetSelectionBackground(isSelected: active, horizontalInset: 0))
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(active ? .isSelected : [])
  }
}

/// A row of the When picker for an attribute folded into When (Deadline,
/// Remind; `RegistrySurfaces.foldedAttributes(into: .when, withoutBoardRows: true)`).
/// Activating it hands over to the attribute's own picker.
struct TaskDateBoardFoldedRow: Identifiable {
  let id: String
  let symbol: String
  let title: String
  let value: String?
  var isAlert: Bool = false
  let action: () -> Void
}

/// A row's symbol and title, shared with the open time controls.
struct TaskDateBoardRowLabel: View {
  let symbol: String
  let title: String

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: symbol)
        .scaledFont(size: 17)
        .foregroundStyle(Theme.inkSecondary)
        .frame(width: 22)
      Text(title)
        .scaledFont(size: 16)
        .foregroundStyle(Theme.inkPrimary)
        .lineLimit(1)
    }
  }
}

// MARK: - Paper-themed action sheet
//
// iOS Menu pops with system materials (translucent gray) and can't be
// re-themed. For action lists ("Cancel / Delete") we want
// the same warm-paper surface as the rest of the app, so we present a
// custom bottom sheet of action rows instead of a Menu.

struct ActionSheet: View {
  struct Action: Identifiable {
    let id = UUID()
    let title: String
    let icon: String
    var role: ButtonRole? = nil          // .destructive renders red
    /// When true, renders a trailing checkmark in the section accent — used
    /// for sort-mode rows where one of N is the current selection.
    var selected: Bool = false
    let perform: () -> Void
  }

  let title: String?
  let actions: [Action]
  @Environment(SectionTheme.self) private var theme
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    VStack(spacing: 0) {
      if let title {
        Text(title)
          .font(.septenaSectionTitle)
          .foregroundStyle(Theme.inkPrimary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, Theme.hPadding)
          .padding(.top, 18)
          .padding(.bottom, 8)
        Hairline()
      }

      ForEach(actions) { action in
        Button {
          action.perform()
          dismiss()
        } label: {
          HStack(spacing: 14) {
            Image(systemName: action.icon)
              .scaledFont(size: 16)
              .foregroundStyle(action.role == .destructive ? Theme.overdueRed : Theme.inkSecondary)
              .frame(width: 22)
            Text(action.title)
              .font(.septenaSidebarRow)
              .foregroundStyle(action.role == .destructive ? Theme.overdueRed : Theme.inkPrimary)
            Spacer()
            if action.selected {
              Image(systemName: RegistryIcons.sfSymbol(for: "selection.checked"))
                .scaledFont(size: 14, weight: .semibold)
                .foregroundStyle(theme.accent)
            }
          }
          .padding(.horizontal, Theme.hPadding)
          .frame(height: Theme.sidebarRowHeight)
          .contentShape(Rectangle())
        }
        .buttonStyle(PlainHoverRowButtonStyle())
        Hairline()
      }

      Button(RegistryPrompts.cancelTitle) { dismiss() }
        .font(.septenaButton)
        .foregroundStyle(theme.accent)
        .frame(maxWidth: .infinity)
        .frame(height: 56)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .background(Theme.paperBackground.ignoresSafeArea())
  }
}

// MARK: - Hairline divider

struct Hairline: View {
  var leadingInset: CGFloat = Theme.hPadding
  var body: some View {
    Rectangle()
      .fill(Theme.divider)
      .frame(height: 0.5)
      .padding(.leading, leadingInset)
  }
}
