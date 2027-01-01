import SwiftUI

/// The decision-first Review row in the SwiftUI shell (docs/REVIEW_SPEC.md §2.1,
/// #854, v2). Every group except Faded draws it, with NO leading checkbox:
/// - Top pill strip: agent pill (exact MCP client / provider), question header
///   chip, deadline urgency pill (due today / overdue), and star glyph.
/// - On Questions, the question is the headline (never truncated) and the task
///   title (often a URL) moves to secondary context, with full-width tappable
///   inline options right on the row.
/// - On Finished work, the hand-off note leads as the headline when present,
///   with artifact/link cues and Accept / Send Back… below.
/// - On Zone 2 (Waiting, Working, Queued, Stopped, Tracked), the task title
///   leads with its context line, meta line (plus check-back date on Waiting),
///   and group action (Got It Back, Resume, or issue link).
struct ReviewTaskRow: View {
  let task: SeptenaTask
  let group: ReviewGroup
  let isSelected: Bool
  /// "🎨 Area › Project", the area alone, or the Inbox.
  let listLabel: String
  /// Accent color for prominent actions.
  let accent: Color
  let onOpen: () -> Void
  /// Finished work only.
  var onAccept: (() -> Void)? = nil
  var onSendBack: (() -> Void)? = nil
  /// Questions only: inline tap on a single-select option (docs/REVIEW_SPEC.md §2.1).
  var onQuickAnswer: ((ConvoTurn, String) -> Void)? = nil
  /// Waiting only (RV2).
  var onGotItBack: (() -> Void)? = nil
  /// Stopped only (RV2).
  var onResume: (() -> Void)? = nil
  /// Failed starts only (#1914): Try again.
  var onRetry: (() -> Void)? = nil
  /// Issue / PR reference link (Tracked, Finished work, Questions).
  var link: TaskRefRow? = nil

  private var content: ReviewRowContent { ReviewRowContent(task: task, group: group) }

  /// The newest provider turn (for Questions, Working, Queued, Stopped, and
  /// agent attribution).
  private var newestProviderTurn: ConvoTurn? {
    task.conversation.thread.filter { $0.role == .provider }.max(by: { $0.seq < $1.seq })
  }

  /// The open provider question turn, if this row is in Questions.
  private var openQuestionTurn: ConvoTurn? {
    guard group == .questions,
          let turn = task.conversation.thread.max(by: { $0.seq < $1.seq }),
          turn.role == .provider else { return nil }
    return turn
  }

  /// A single, single-select question (2–4 options) renders its options directly
  /// on the row so the user can answer in one tap without drilling in.
  private var inlineQuestion: (turn: ConvoTurn, question: ConvoQuestion)? {
    guard onQuickAnswer != nil, let turn = openQuestionTurn else { return nil }
    let questions = turn.askedQuestions
    guard questions.count == 1, let q = questions.first, !q.multiSelect,
          !q.options.isEmpty else { return nil }
    return (turn, q)
  }

  /// Agent pill label: prefers the turn's exact `sourceClient` (when stamped
  /// by the server), else the task's `sourceClient` (for MCP-created tasks),
  /// else the turn's model provider from the registry. Text-only (no icons).
  private var agentPillLabel: String? {
    guard group != .waiting else { return nil }
    let turn = openQuestionTurn ?? newestProviderTurn
    if let client = turn?.sourceClient?.trimmingCharacters(in: .whitespacesAndNewlines), !client.isEmpty {
      return client
    }
    if task.source == "mcp",
       let client = task.sourceClient?.trimmingCharacters(in: .whitespacesAndNewlines), !client.isEmpty {
      return client
    }
    switch turn?.provider {
    case .claude:
      return RegistrySurfaces.agentPromptTurnFromClaude
    case .onDevice:
      return RegistrySurfaces.agentPromptTurnFromOnDevice
    case .applePCC:
      return RegistrySurfaces.agentPromptTurnFromCloud
    case .unknown, .none:
      return nil
    }
  }

  /// Red deadline pill when the task's deadline is today or overdue.
  private var urgentDeadlineLabel: String? {
    guard let deadline = task.deadline, !deadline.isEmpty else { return nil }
    let today = DayClock.appToday
    guard deadline <= today else { return nil }
    return SeptenaDate.friendlyLabel(deadline)
  }

  /// When `task.title` itself is a bare URL (and no ref link is attached),
  /// surface it as a clean tappable link pill instead of raw truncated text.
  private var titleURL: (url: URL, label: String)? {
    guard link == nil, decisionHeadline != nil else { return nil }
    let trimmed = task.title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://"),
          let url = URL(string: trimmed), let host = url.host else { return nil }
    let cleanHost = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    let path = url.path == "/" ? "" : url.path
    return (url, cleanHost + path)
  }

  /// Whether this row inverts hierarchy so the decision text (question or
  /// hand-off note) is the headline and the task title is secondary context.
  private var decisionHeadline: String? {
    switch group {
    case .questions:
      return content.context
    case .finished:
      let note = task.conversation.endStateNote?.trimmingCharacters(in: .whitespacesAndNewlines)
      return (note?.isEmpty == false) ? note : nil
    default:
      return nil
    }
  }

  /// Primary headline: the question or hand-off note when present, else task title.
  private var headlineText: String {
    decisionHeadline ?? task.title
  }

  /// Secondary line: task title when inverted (omitted when surfaced as a
  /// tappable URL pill), else the group's context line.
  private var secondaryText: String? {
    if decisionHeadline != nil {
      if titleURL != nil { return nil }
      let t = task.title.trimmingCharacters(in: .whitespacesAndNewlines)
      return t.isEmpty ? nil : t
    }
    return content.context
  }

  /// Meta line: "🎨 Area › Project · asked 2 hours ago" (plus check-back date
  /// on Waiting rows when `scheduled` is set).
  private var metaLine: String? {
    var base = ReviewRowContent.meta(list: listLabel, age: content.age)
    if group == .waiting, let scheduled = task.scheduled, !scheduled.isEmpty {
      let checkBack = SeptenaDate.friendlyLabel(scheduled)
      base = [base, checkBack].compactMap { $0 }.joined(separator: " · ")
    }
    return base
  }

  private var headlineLineLimit: Int? {
    decisionHeadline != nil ? nil : 2
  }

  /// The touch target of inline Review actions.
  static var actionMinHeight: CGFloat {
    #if os(iOS)
    return 44
    #else
    return 0
    #endif
  }

  private var hasTopPills: Bool {
    agentPillLabel != nil
      || (inlineQuestion?.question.header?.isEmpty == false)
      || urgentDeadlineLabel != nil
      || task.starred
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      VStack(alignment: .leading, spacing: 5) {
        if hasTopPills {
          topPillStrip
        }
        ReviewRowText(headline: headlineText, headlineLines: headlineLineLimit,
                      secondary: secondaryText,
                      secondaryLines: decisionHeadline != nil ? 1 : RegistryReviewRow.contextMaxLines,
                      secondaryTruncation: decisionHeadline != nil ? .middle : .tail,
                      meta: metaLine)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(Rectangle())
      .onTapGesture(perform: onOpen)

      if let link {
        Button {
          TaskRefActions.open(link, navigation: nil)
        } label: {
          Label(link.title, systemImage: link.sfSymbol)
            .font(.septenaMeta)
            .lineLimit(1)
            .truncationMode(.middle)
        }
        .buttonStyle(.borderless)
        .help(link.link?.absoluteString ?? link.title)
      } else if let urlItem = titleURL {
        Link(destination: urlItem.url) {
          Label(urlItem.label, systemImage: RegistryIcons.sfSymbol(for: "reference.other"))
            .font(.septenaMeta)
            .lineLimit(1)
            .truncationMode(.middle)
        }
      }

      if group == .finished, let artifact = task.conversation.artifact, !artifact.title.isEmpty {
        Button(action: onOpen) {
          Label(artifact.title, systemImage: RegistryIcons.sfSymbol(for: "reference.file"))
            .font(.septenaMeta)
            .foregroundStyle(Theme.inkSecondary)
            .lineLimit(1)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
      }

      if group == .finished, let preview = ReviewImagePicker.pick(for: task.id) {
        ReviewImagePreview(
          attachment: preview.attachment,
          extraCount: preview.extraCount,
          onOpenTask: onOpen
        )
      }

      if let onAccept, let onSendBack {
        // Same order as the task page's agent prompt: Accept, then Send back.
        ReviewRowDecision(primaryTitle: RegistryActions.title(.taskAcceptReview),
                          secondaryTitle: RegistryActions.title(.taskSendBackReview),
                          minHeight: Self.actionMinHeight,
                          onPrimary: onAccept, onSecondary: onSendBack)
      } else if let inline = inlineQuestion, let onQuickAnswer {
        inlineOptionsView(turn: inline.turn, question: inline.question, onQuickAnswer: onQuickAnswer)
      } else if group == .questions, let turn = openQuestionTurn, !turn.askedQuestions.isEmpty {
        // Multi-question or multi-select turn: one prominent tap opens the Answer page.
        Button(action: onOpen) {
          Label(RegistrySurfaces.agentPromptSubmitTitle, systemImage: RegistryIcons.sfSymbol(for: "onboarding.agent"))
        }
        .glassProminentButtonStyleCompat()
        .controlSize(.regular)
        .frame(minHeight: Self.actionMinHeight)
        .contentShape(Rectangle())
      } else if let onRetry {
        Button(RegistryAgentAccess.Runs.tryAgain, action: onRetry)
          .glassProminentButtonStyleCompat()
          .controlSize(.regular)
          .frame(minHeight: Self.actionMinHeight)
          .contentShape(Rectangle())
      } else if let onGotItBack {
        Button(RegistryActions.title(.taskGotItBack), action: onGotItBack)
          .glassButtonStyleCompat()
          .controlSize(.regular)
          .frame(minHeight: Self.actionMinHeight)
          .contentShape(Rectangle())
      } else if let onResume {
        Button(RegistryActions.title(.taskConversationStop, .active), action: onResume)
          .glassButtonStyleCompat()
          .controlSize(.regular)
          .frame(minHeight: Self.actionMinHeight)
          .contentShape(Rectangle())
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 14)
    .accessibilityElement(children: .contain)
  }

  /// Compact top metadata strip: agent pill, question header chip, urgent
  /// deadline pill, and star glyph.
  private var topPillStrip: some View {
    HStack(spacing: 6) {
      if let agent = agentPillLabel {
        Text(agent)
          .font(.septenaMetaMicro)
          .fontWeight(.medium)
          .lineLimit(1)
          .foregroundStyle(Theme.inkSecondary)
          .padding(.horizontal, 8)
          .padding(.vertical, 3)
          .background(Color.primary.opacity(0.06), in: Capsule())
      }
      if let header = inlineQuestion?.question.header, !header.isEmpty {
        Text(header)
          .font(.septenaMetaMicro)
          .fontWeight(.medium)
          .foregroundStyle(accent)
          .lineLimit(1)
          .padding(.horizontal, 8)
          .padding(.vertical, 3)
          .background(accent.opacity(0.12), in: Capsule())
      }
      if let deadline = urgentDeadlineLabel {
        HStack(spacing: 3) {
          Image(systemName: RegistryIcons.sfSymbol(for: "action.deadline"))
            .font(.septenaMetaMicro)
            .accessibilityHidden(true)
          Text(deadline)
            .font(.septenaMetaMicro)
            .fontWeight(.medium)
            .lineLimit(1)
        }
        .foregroundStyle(OverdueRed.color)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(OverdueRed.color.opacity(0.12), in: Capsule())
      }
      if task.starred {
        Image(systemName: RegistryIcons.sfSymbol(for: "action.star", on: true))
          .font(.septenaMetaMicro)
          .foregroundStyle(Color.orange)
      }
      Spacer(minLength: 0)
    }
  }

  /// Tappable full-width option rows for a single-select Question right inside
  /// the Review card (docs/REVIEW_SPEC.md §2.1). Never truncates option labels
  /// or descriptions; Other… matches the same full-width button geometry.
  @ViewBuilder
  private func inlineOptionsView(
    turn: ConvoTurn,
    question: ConvoQuestion,
    onQuickAnswer: @escaping (ConvoTurn, String) -> Void
  ) -> some View {
    let held = AgentAnswerHold.shared.heldAnswer(taskID: task.id, replyTo: turn.seq)
    let heldLabel = held?.answers?.first?.chosen.first ?? held?.chosen
    let optionMinHeight: CGFloat = {
      #if os(iOS)
      return 54
      #else
      return 40
      #endif
    }()
    VStack(alignment: .leading, spacing: 8) {
      ForEach(question.options, id: \.label) { opt in
        let isPicked = heldLabel == opt.label
        let isProminent = isPicked || (held == nil && opt.recommended == true)
        Button {
          onQuickAnswer(turn, opt.label)
        } label: {
          HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
              HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(opt.label)
                  .font(.septenaLabel)
                  .multilineTextAlignment(.leading)
                  .fixedSize(horizontal: false, vertical: true)
                if opt.recommended == true && !isPicked {
                  Text(RegistrySurfaces.agentPromptRecommendedLabel)
                    .font(.septenaMetaMicro)
                    .opacity(0.8)
                }
              }
              if let desc = opt.description?.trimmingCharacters(in: .whitespacesAndNewlines), !desc.isEmpty {
                Text(desc)
                  .font(.septenaMeta)
                  .opacity(isProminent ? 0.85 : 0.78)
                  .multilineTextAlignment(.leading)
                  .fixedSize(horizontal: false, vertical: true)
              }
            }
            Spacer(minLength: 0)
            if isPicked {
              Image(systemName: RegistryIcons.sfSymbol(for: "list.logbook"))
                .font(.septenaMeta)
                .accessibilityHidden(true)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 14)
          .padding(.vertical, 13)
          .frame(minHeight: optionMinHeight)
          .background(
            isProminent ? accent.opacity(0.16) : Color.primary.opacity(0.05),
            in: RoundedRectangle(cornerRadius: 11, style: .continuous)
          )
          .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
              .strokeBorder(isProminent ? accent.opacity(0.45) : Color.primary.opacity(0.09), lineWidth: 1)
          )
          .foregroundStyle(isProminent ? accent : Theme.inkPrimary)
        }
        .buttonStyle(.plain)
        .disabled(held != nil)
      }
      if held == nil, let otherTitle = RegistryPrompts.text[.conversationOther]?.title {
        Button(action: onOpen) {
          HStack(spacing: 8) {
            Text(otherTitle)
              .font(.septenaLabel)
              .foregroundStyle(Theme.inkSecondary)
            Spacer(minLength: 0)
            Image(systemName: RegistryIcons.sfSymbol(for: "action.go_forward"))
              .font(.septenaMetaMicro)
              .foregroundStyle(Theme.inkSecondary.opacity(0.6))
              .accessibilityHidden(true)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 14)
          .padding(.vertical, 13)
          .frame(minHeight: optionMinHeight)
          .background(
            Color.primary.opacity(0.03),
            in: RoundedRectangle(cornerRadius: 11, style: .continuous)
          )
          .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
              .strokeBorder(Color.primary.opacity(0.09), lineWidth: 1)
          )
        }
        .buttonStyle(.plain)
      }
    }
  }
}

/// The three text lines of a Review row: headline, context, meta.
private struct ReviewRowText: View {
  let headline: String
  let headlineLines: Int?
  let secondary: String?
  let secondaryLines: Int
  let secondaryTruncation: Text.TruncationMode
  let meta: String?

  var body: some View {
    Text(headline)
      .font(.septenaTaskTitle)
      .foregroundStyle(.primary)
      .lineLimit(headlineLines)
      .fixedSize(horizontal: false, vertical: true)
    if let secondary {
      Text(secondary)
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary)
        .lineLimit(secondaryLines)
        .truncationMode(secondaryTruncation)
    }
    if let meta {
      Text(meta)
        .font(.septenaMeta)
        .foregroundStyle(Theme.inkSecondary.opacity(0.85))
        .lineLimit(1)
    }
  }
}

/// The two buttons of a Review row: the one that says yes first.
private struct ReviewRowDecision: View {
  let primaryTitle: String
  let secondaryTitle: String
  let minHeight: CGFloat
  let onPrimary: () -> Void
  let onSecondary: () -> Void

  var body: some View {
    HStack(spacing: 8) {
      Button(primaryTitle, action: onPrimary)
        .glassProminentButtonStyleCompat()
        .controlSize(.regular)
        .frame(minHeight: minHeight)
        .contentShape(Rectangle())
      Button(secondaryTitle, action: onSecondary)
        .glassButtonStyleCompat()
        .controlSize(.regular)
        .frame(minHeight: minHeight)
        .contentShape(Rectangle())
    }
  }
}

/// A level offer in Review (ADR 0098, docs/REVIEW_SPEC.md §2.3): the Review
/// row with no task behind it, so only its two buttons act.
struct LevelOfferRow: View {
  let copy: LevelOffer.Copy
  let isAnswering: Bool
  let onAnswer: (Bool) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      VStack(alignment: .leading, spacing: 5) {
        ReviewRowText(headline: copy.record, headlineLines: 2, secondary: copy.next,
                      secondaryLines: LevelOffer.contextMaxLines, secondaryTruncation: .tail,
                      meta: copy.now)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      ReviewRowDecision(primaryTitle: RegistryAgentAccess.Offer.allow,
                        secondaryTitle: RegistryAgentAccess.Offer.dismiss,
                        minHeight: ReviewTaskRow.actionMinHeight,
                        onPrimary: { onAnswer(true) }, onSecondary: { onAnswer(false) })
        .disabled(isAnswering)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 14)
    .accessibilityElement(children: .contain)
  }
}
