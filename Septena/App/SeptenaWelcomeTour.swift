import SwiftUI

// The welcome after sign-in (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.1 to
// §3.7): which screens a case shows, the per-device flag, and the small live
// views of the shape tour. The order is data (`RegistryFirstRun.paths`); this
// file only walks it, as the web's `lib/welcome.ts` does. The welcome itself
// renders in `SeptenaFirstRunView`.

// MARK: - Paths

/// One screen of the welcome: a tour card, or a step of the first run.
enum SeptenaWelcomeScreen: Hashable {
  case tour(RegistryTourCard)
  case step(RegistryFirstRunStepID)
}

/// What the client knows when the welcome opens (spec §3.2).
struct SeptenaWelcomeFacts {
  var signedIn: Bool
  /// The server says `member` and the account was not set up before.
  var betaMember: Bool
  /// This device stamped `welcomeSeenAt`.
  var welcomeSeen: Bool
  /// The account has an agent.
  var agentConnected: Bool

  func holds(_ condition: String) -> Bool {
    switch condition {
    case "signedIn": return signedIn
    case "betaMember": return betaMember
    case "welcomeSeen": return welcomeSeen
    case "agentConnected": return agentConnected
    default: return false
    }
  }
}

@MainActor
enum SeptenaWelcome {
  /// The screens of one case, in order: the path minus every step that does
  /// not ship here, whose `requires` fails or whose `skipWhen` holds. The tour
  /// step expands to its cards.
  static func screens(_ path: RegistryFirstRunPathID, facts: SeptenaWelcomeFacts) -> [SeptenaWelcomeScreen] {
    let platform = RegistryPlatform.current
    var out: [SeptenaWelcomeScreen] = []
    for id in RegistryFirstRun.paths[path] ?? [] {
      guard let step = RegistryFirstRun.steps.first(where: { $0.id == id }) else { continue }
      if !step.platforms.isEmpty, !step.platforms.contains(platform) { continue }
      if let featureId = step.featureId, !RegistryCapabilities.isAvailable(featureId, on: platform) { continue }
      if let requires = step.requires, !facts.holds(requires) { continue }
      if let skipWhen = step.skipWhen, facts.holds(skipWhen) { continue }
      if step.id == .tour {
        out += RegistryFirstRunTour.cards
          .filter { RegistryCapabilities.isAvailable($0.featureId, on: platform) }
          .map(SeptenaWelcomeScreen.tour)
      } else {
        out.append(.step(step.id))
      }
    }
    return out
  }

  /// The index Skip moves to: past the tour on a tour card, the next screen on a step.
  static func skipTarget(_ screens: [SeptenaWelcomeScreen], from index: Int) -> Int {
    guard screens.indices.contains(index) else { return index + 1 }
    switch screens[index] {
    case .tour, .step(.greeting), .step(.done): break
    default: return index + 1
    }
    var next = index + 1
    while next < screens.count, case .tour = screens[next] { next += 1 }
    return next
  }

  // MARK: The per-device flag (`settings.json` `welcomeSeenAt`, scope device)

  private static let seenKey = RegistrySettings.StorageKey.welcomeSeenAt

  /// This device has seen the welcome, or had Septena before ADR 0087.
  static var seen: Bool { UserDefaults.standard.string(forKey: seenKey) != nil }

  /// Stamps the flag once; a later stamp keeps the first time.
  static func stampSeen() {
    guard !seen else { return }
    UserDefaults.standard.set(ISO8601DateFormatter().string(from: .now), forKey: seenKey)
  }
}

// MARK: - Mini views

/// The small live view of one tour card (spec §3.5): a piece of the app drawn
/// with the app's own checkbox and tokens, from the cast text the registry
/// resolved. Not interactive: one element to VoiceOver, labelled with the
/// card's `label`. The motion plays once per show and stops under Reduce
/// Motion, where the view draws its last frame.
struct SeptenaTourMini: View {
  let card: RegistryTourCard
  /// The welcome's colour (Persimmon), for the marks the cast person wears.
  let brand: Color

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .body) private var height: CGFloat = 214
  @State private var phase = 0

  /// One beat of the motion. Three beats and the last fade stay under 2.5 s.
  private static let beat: Duration = .milliseconds(650)

  private var lastPhase: Int {
    switch card.scene {
    case .inboxBand: return 1
    case .fade, .projectNotes: return 2
    case .agentTurn: return 3
    }
  }

  var body: some View {
    scene
      .frame(maxWidth: .infinity, alignment: .topLeading)
      .padding(8)
      .frame(height: height, alignment: .top)
      .clipped()
      .background(Theme.paperBackground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.border))
      .allowsHitTesting(false)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(card.label)
      .accessibilityAddTraits(.isImage)
      .task(id: card.id) { await play() }
      .onChange(of: reduceMotion) { _, reduced in
        if reduced { phase = lastPhase }
      }
  }

  private func play() async {
    if reduceMotion {
      phase = lastPhase
      return
    }
    phase = 0
    for next in 1...lastPhase {
      try? await Task.sleep(for: Self.beat)
      if Task.isCancelled { return }
      a11yAnimate(.easeOut(duration: 0.5)) { phase = next }
    }
  }

  @ViewBuilder
  private var scene: some View {
    switch card.scene {
    case let .inboxBand(inbox, capture, today):
      inboxBand(inbox: inbox, capture: capture, today: today)
    case let .fade(before, faded, after):
      fade(before: before, faded: faded, after: after)
    case let .agentTurn(title, question, options, answer, artifact):
      agentTurn(title: title, question: question, options: options, answer: answer, artifact: artifact)
    case let .projectNotes(project, notes, tasks, agentTitle, say):
      projectNotes(project: project, notes: notes, tasks: tasks, agentTitle: agentTitle, say: say)
    }
  }

  // MARK: Kinds

  private func inboxBand(inbox: [RegistryTourInboxTask], capture: String?, today: [String]) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      heading(.inbox)
      rows {
        if let capture, phase >= 1 {
          MiniTaskRow(title: capture)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
        ForEach(inbox, id: \.self) { task in
          MiniTaskRow(title: task.title, proposal: task.proposal)
        }
      }
      heading(.today)
      rows {
        ForEach(today, id: \.self) { title in
          MiniTaskRow(title: title, today: true)
        }
      }
    }
  }

  private func fade(before: String, faded: String, after: String) -> some View {
    let moved = phase >= 2
    return VStack(alignment: .leading, spacing: 0) {
      rows {
        MiniTaskRow(title: before)
        if !moved {
          MiniTaskRow(title: faded, faded: phase >= 1)
            .opacity(phase >= 1 ? RegistryRules.fadeMinOpacity : 1)
        }
        MiniTaskRow(title: after)
      }
      if moved {
        VStack(alignment: .leading, spacing: 0) {
          heading(.faded, showsSymbol: false)
          rows {
            MiniTaskRow(title: faded, faded: true)
              .opacity(RegistryRules.fadeMinOpacity)
          }
        }
        .transition(.move(edge: .top).combined(with: .opacity))
      }
    }
  }

  private func agentTurn(title: String, question: String, options: [String], answer: String,
                         artifact: String) -> some View {
    rows {
      MiniTaskRow(title: title)
      VStack(alignment: .leading, spacing: 8) {
        Label(question, systemImage: "bubble.left.and.bubble.right")
          .font(.caption.weight(.medium))
          .foregroundStyle(Theme.inkPrimary)
        HStack(spacing: 6) {
          ForEach(Array(options.enumerated()), id: \.offset) { index, option in
            chip(option, filled: phase >= 1 && index == 0)
          }
        }
        if phase >= 2 {
          Text(answer)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(2)
            .transition(.opacity)
        }
      }
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Theme.mutedSurface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
      .padding(.horizontal, 10)
      .padding(.bottom, 8)
      if phase >= 3 {
        HStack(spacing: 6) {
          Text(verbatim: "\(Self.destinationTitle(.review)) · \(artifact)")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.secondary)
            .lineLimit(1)
          Spacer(minLength: 6)
          chip(RegistryPrompts.text[.sendBackReview]?.confirmTitle ?? "", filled: false)
          chip(RegistryActions.title(.taskAcceptReview), filled: true)
        }
        .padding(.horizontal, 10)
        .padding(.bottom, 8)
        .transition(.opacity)
      }
    }
  }

  private func projectNotes(project: String, notes: String, tasks: [String], agentTitle: String?,
                            say: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(project)
        .font(.subheadline.weight(.semibold))
        .padding(.horizontal, 10)
        .padding(.top, 4)
      VStack(alignment: .leading, spacing: 4) {
        Label(Self.notesTitle, systemImage: "text.alignleft")
          .font(.caption2.weight(.medium))
          .foregroundStyle(.secondary)
        Text(notes)
          .font(.caption)
          .foregroundStyle(Theme.inkPrimary)
          .fixedSize(horizontal: false, vertical: true)
      }
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(phase >= 1 ? brand.opacity(0.16) : Theme.mutedSurface,
                  in: RoundedRectangle(cornerRadius: 8, style: .continuous))
      .padding(.horizontal, 4)
      rows {
        ForEach(tasks, id: \.self) { MiniTaskRow(title: $0) }
        if let agentTitle { MiniTaskRow(title: agentTitle) }
        if phase >= 2 {
          Label(say, systemImage: "bubble.left.and.bubble.right")
            .font(.caption2)
            .foregroundStyle(.secondary)
            .padding(.leading, 38)
            .padding(.bottom, 6)
            .transition(.opacity)
        }
      }
    }
  }

  // MARK: Parts

  private func rows<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 0) { content() }
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
  }

  private func heading(_ id: RegistryDestinationID, showsSymbol: Bool = true) -> some View {
    HStack(spacing: 5) {
      if showsSymbol, let symbol = Self.destination(id)?.sfSymbol {
        Image(systemName: symbol)
          .foregroundStyle(id == .today ? brand : .secondary)
      }
      Text(Self.destinationTitle(id))
    }
    .font(.caption2.weight(.semibold))
    .foregroundStyle(.secondary)
    .padding(.horizontal, 10)
    .padding(.top, 8)
    .padding(.bottom, 4)
  }

  private func chip(_ title: String, filled: Bool) -> some View {
    Text(title)
      .font(.caption2.weight(.medium))
      .lineLimit(1)
      .padding(.horizontal, 9)
      .padding(.vertical, 3)
      .foregroundStyle(filled ? Color.white : Color.secondary)
      .background(Capsule().fill(filled ? brand : Color.clear))
      .overlay(Capsule().strokeBorder(filled ? brand : Theme.border))
  }

  private static func destination(_ id: RegistryDestinationID) -> RegistryDestination? {
    RegistryDestinations.all.first { $0.id == id }
  }

  private static func destinationTitle(_ id: RegistryDestinationID) -> String {
    destination(id)?.title ?? ""
  }

  /// The word for a task's notes (`taskAttributes` `notes`).
  private static var notesTitle: String {
    RegistrySurfaces.taskAttributes.first { $0.id == .notes }?.label ?? ""
  }
}

/// One task row of a mini view: the app's own checkbox and the title, one line.
private struct MiniTaskRow: View {
  let title: String
  var proposal = false
  var today = false
  var faded = false

  var body: some View {
    HStack(spacing: 8) {
      TaskCheckbox(isDone: false, dashed: proposal, isToday: today, isFadedMark: faded, onToggle: {})
      Text(title)
        .font(.subheadline)
        .foregroundStyle(Theme.inkPrimary)
        .lineLimit(1)
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 5)
  }
}
