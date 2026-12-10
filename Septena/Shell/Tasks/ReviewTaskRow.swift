import SwiftUI

/// The one Review row in the SwiftUI shell (docs/REVIEW_SPEC.md §2, "The
/// Review row", #854). Every group but Faded draws it: the
/// standard task checkbox, the title, the context line (`ReviewRowContent`),
/// and the meta line "Area › Project · asked 4 hours ago". Checking the box
/// is a plain completion; on Finished work it is Accept. Finished work adds
/// Accept and Send back on their own line. Send back opens the task page with
/// the note field already open: the row never hosts a text field. A tap opens
/// the task page.
struct ReviewTaskRow: View {
  let task: SeptenaTask
  let group: ReviewGroup
  let isSelected: Bool
  /// "Area › Project", the area alone, or the Inbox.
  let listLabel: String
  /// The checkbox tint, the same accent the list's task rows use.
  let accent: Color
  /// The checkbox: the row menu's Complete, or Accept on Finished work.
  let onToggle: () -> Void
  let onOpen: () -> Void
  /// Finished work only.
  var onAccept: (() -> Void)? = nil
  var onSendBack: (() -> Void)? = nil
  /// Tracked only: the issue link, under the meta line. It opens in the
  /// browser; a tap elsewhere opens the task page.
  var link: TaskRefRow? = nil

  private var content: ReviewRowContent { ReviewRowContent(task: task, group: group) }

  /// The touch target of Accept and Send back. The buttons keep the regular
  /// control size; the frame, not `.large`, gives touch its 44pt.
  private static var actionMinHeight: CGFloat {
    #if os(iOS)
    return 44
    #else
    return 0
    #endif
  }

  var body: some View {
    let content = self.content
    // The same box as every task row (`TaskCheckboxModel`). Review draws no
    // Today sun, no fade and no conversation dot: every Review row has a
    // conversation, so the dot says nothing here (§2, "No chips").
    let box = TaskCheckboxModel(task: task, accent: accent, showsTodayIndicator: true)
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .rowTitleCenter, spacing: Theme.iconTextGap) {
        TaskCheckbox(tint: box.tint, isDone: box.isDone, dashed: box.dashed,
                     onToggle: onToggle)
          .alignmentGuide(.rowTitleCenter) { d in d[VerticalAlignment.center] }
        VStack(alignment: .leading, spacing: 3) {
          Text(task.title)
            .font(.septenaTaskTitle)
            .foregroundStyle(.primary)
            .lineLimit(2)
            .alignmentGuide(.rowTitleCenter) { d in d[VerticalAlignment.center] }
          if let context = content.context {
            // row-mark: taskRow.tracked (on Tracked the context line is the end-state note)
            Text(context)
              .font(.septenaMeta)
              .foregroundStyle(Theme.inkSecondary)
              .lineLimit(RegistryReviewRow.contextMaxLines)
          }
          if let meta = ReviewRowContent.meta(list: listLabel, age: content.age) {
            Text(meta)
              .font(.septenaMeta)
              .foregroundStyle(Theme.inkSecondary)
              .lineLimit(1)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .contentShape(Rectangle())
      .onTapGesture(perform: onOpen)

      if let link {
        // row-mark: taskRow.trackedLink (title, then the registry `list.tracked` arrow)
        Button {
          TaskRefActions.open(link, navigation: nil)
        } label: {
          HStack(spacing: 4) {
            Text(link.title).lineLimit(1)
            Image(systemName: RegistryIcons.sfSymbol(for: "list.tracked")).scaledFont(size: 11)
          }
          .font(.septenaMeta)
        }
        .buttonStyle(.borderless)
        .help(link.link?.absoluteString ?? link.title)
        .padding(.leading, Theme.checkboxTap + Theme.iconTextGap)
      }

      if let onAccept, let onSendBack {
        // row-mark: taskRow.accept
        // Same order as the task page's agent prompt: Accept, then Send back.
        HStack(spacing: 8) {
          Button(RegistryActions.title(.taskAcceptReview), action: onAccept)
            .glassProminentButtonStyleCompat()
            .controlSize(.regular)
            .frame(minHeight: Self.actionMinHeight)
            .contentShape(Rectangle())
          Button(RegistryActions.title(.taskSendBackReview), action: onSendBack)
            .glassButtonStyleCompat()
            .controlSize(.regular)
            .frame(minHeight: Self.actionMinHeight)
            .contentShape(Rectangle())
        }
        .padding(.leading, Theme.checkboxTap + Theme.iconTextGap)
      }
    }
    .padding(.horizontal, TaskCardMetrics.headerLeading)
    .padding(.vertical, 12)
    .accessibilityElement(children: .contain)
  }
}
