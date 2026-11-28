import SwiftUI

/// The one Review row in the SwiftUI shell (docs/REVIEW_SPEC.md §2, "The
/// Review row", #854). Every group but Faded draws it: the group's icon in
/// the checkbox column, the title, the context line (`ReviewRowContent`), and
/// the meta line "Area › Project · asked 4 hours ago". Finished work adds
/// Accept and Send back on their own line. Send back opens the task page with
/// the note field already open: the row never hosts a text field. A tap opens
/// the task page.
struct ReviewTaskRow: View {
  let task: SeptenaTask
  let group: ReviewGroup
  let isSelected: Bool
  /// "Area › Project", the area alone, or the Inbox.
  let listLabel: String
  let onOpen: () -> Void
  /// Finished work only.
  var onAccept: (() -> Void)? = nil
  var onSendBack: (() -> Void)? = nil

  private var content: ReviewRowContent { ReviewRowContent(task: task, group: group) }

  var body: some View {
    let content = self.content
    VStack(alignment: .leading, spacing: 10) {
      HStack(alignment: .firstTextBaseline, spacing: Theme.iconTextGap) {
        // The checkbox column holds the group's icon: a Review row has no
        // completion checkbox (Complete is in the row menu).
        Image(systemName: content.symbol)
          .font(.septenaTaskTitle)
          .foregroundStyle(Theme.inkSecondary)
          .frame(width: Theme.checkboxTap, alignment: .center)
          .offset(x: -Theme.checkboxLeadingNudge)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          Text(task.title)
            .font(.septenaTaskTitle)
            .foregroundStyle(.primary)
            .lineLimit(2)
          if let context = content.context {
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

      if let onAccept, let onSendBack {
        // Same order as the task page's agent prompt: Accept, then Send back.
        HStack(spacing: 8) {
          Button(RegistryActions.title(.taskAcceptReview), action: onAccept)
            .buttonStyle(.borderedProminent)
            .controlSize(.taskAction)
          Button(RegistryActions.title(.taskSendBackReview), action: onSendBack)
            .buttonStyle(.bordered)
            .controlSize(.taskAction)
        }
        .padding(.leading, Theme.checkboxTap + Theme.iconTextGap)
      }
    }
    .padding(.horizontal, TaskCardMetrics.headerLeading)
    .padding(.vertical, 12)
    .accessibilityElement(children: .contain)
  }
}
