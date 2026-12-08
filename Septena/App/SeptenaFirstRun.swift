import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftData
import SwiftUI
#if os(iOS)
import UIKit
#endif

// The first run (#814, reworked 2026-11-29): a welcome with two ways in,
// Create account and Sign in, each opening its account step with every
// sign-in method in place. ADR 0077 (2026-12-04) reverses the 11-29 rule
// "Septena needs an account; the welcome has no skip": the welcome gets a
// third way in, "Start without an account" (`startLocal`). It ships on web
// first; this platform adds it after mz approves the web version (#1227). After sign-in a new account sees the beta screen (every new account is in
// the beta, ADR 0078), then the agent step, then Your other devices (ADR 0076), then Today. An account that
// already exists sees "Welcome back", and an account the server does not
// enroll goes to the agent step or Today.
// Every step, its copy, its icons, its platforms and what each button does
// come from `registry/surfaces.json` (`firstRun`, generated as
// `RegistryFirstRun`). This file renders a step by its `kind` and runs the
// closed set of button actions the registry may name; it holds no copy of
// its own (ADR 0015).
//
// Whether the first run has happened is the synced `onboardedAt` setting
// (`RegistryFirstRun.completionSetting`), mirrored into the device-local
// `SettingsKey.welcomeCompleted` flag by `SettingsStore`. A second device
// cannot know before it signs in, so it shows the welcome; once sign-in pulls
// a finished first run or existing tasks, it jumps to the "Welcome back"
// finish.

// MARK: - Gate

@MainActor
enum SeptenaFirstRunGate {
  /// The registry platform name for this device.
  static var platform: String { RegistryPlatform.current }

  /// True when this device still owes the user a first run: not done here,
  /// not done on another device (as far as this device knows), and the
  /// account has nothing in it. `welcomeForce` (Settings ▸ About ▸ Show
  /// Welcome Again) overrides all of that on this device only.
  static func needsFirstRun(settings: SettingsStore, context: ModelContext) -> Bool {
    let defaults = UserDefaults.standard
    if defaults.bool(forKey: SettingsKey.welcomeForce) { return true }
    if defaults.bool(forKey: SettingsKey.welcomeCompleted) { return false }
    if settings.serverSettings?.onboardedAt != nil { return false }
    return !SettingsMirror.accountHasExistingContent(context: context)
  }

  /// Settles the decision once per launch, then sets
  /// `settings.onboardingResolved`. Signed in with an empty local store (a
  /// reinstall keeps the session in the keychain), the answer arrives with
  /// the first pull, so pull before deciding: showing the welcome to a
  /// returning account is the bug `onboardingResolved` exists to prevent.
  static func resolve(settings: SettingsStore) async {
    guard !settings.onboardingResolved else { return }
    let context = LocalStore.shared.container.mainContext
    if needsFirstRun(settings: settings, context: context), TaskSyncEngine.shared.signedIn {
      await TaskSyncEngine.shared.syncNow()
      settings.reloadFromMirror(context: context)
    }
    let engine = SeptenaServices.shared.ckEngine
    settings.reconcileOnboarding(context: context, engine: engine)
    settings.grandfatherOnboardingIfEstablished(now: .now, context: context, engine: engine)
    settings.onboardingResolved = true
  }

  static func shouldPresent(settings: SettingsStore, context: ModelContext) -> Bool {
    settings.onboardingResolved && needsFirstRun(settings: settings, context: context)
  }
}

// MARK: - View

/// The first-run flow. `onFinish` dismisses it; the completion stamp is
/// written before it runs.
///
/// The welcome offers two ways in, Create account and Sign in. Each opens its
/// account step with the sign-in methods in place. After sign-in the flow
/// pulls the account, then shows the beta screen and the agent step to a
/// new account, "Welcome back" to an account that already exists, or Today.
/// The whole flow wears Persimmon (`onboardingSwiftUIColor`), whatever
/// accent the user picked.
struct SeptenaFirstRunView: View {
  var onFinish: () -> Void

  @Environment(SettingsStore.self) private var settings
  @Environment(DayClock.self) private var dayClock
  @Environment(\.modelContext) private var modelContext
  @State private var currentID: RegistryFirstRunStepID = RegistryFirstRun.steps.first?.id ?? .welcome
  @State private var history: [RegistryFirstRunStepID] = []
  /// Sign-in found an account that already finished its first run.
  @State private var returning = false
  @State private var checkingAccount = false
  @State private var copiedAction: RegistryFirstRunActionID?
  /// The agent row whose text is on the pasteboard.
  @State private var copiedChoice: String?
  /// The person acted on the agent, devices or letters step; its button then reads `afterDone`.
  @State private var interacted = false
  /// The link to every app is on the pasteboard.
  @State private var copiedLink = false
  @State private var lettersOptIn = false
  @State private var lettersEmail = ""
  @State private var lettersState: LettersState = .idle
  private enum LettersState { case idle, sending, sent, badEmail, failed }
  #if os(iOS)
  @Environment(\.horizontalSizeClass) private var horizontalSizeClass
  #endif
  @Environment(\.openURL) private var openURL
  @State private var showingImport = false
  @State private var showingThings = false
  @State private var showingReminders = false
  private var sync: TaskSyncEngine { .shared }
  private let appearance = AppearancePreferences.shared

  private var brand: Color { appearance.onboardingSwiftUIColor }

  private var step: RegistryFirstRunStep? {
    RegistryFirstRun.steps.first { $0.id == currentID }
  }

  private static func isAccountKind(_ kind: String) -> Bool {
    kind == "account" || kind == "createAccount"
  }

  var body: some View {
    layout
      .tint(brand)
      .onChange(of: sync.signedIn) { _, signedIn in
        if signedIn, let step, Self.isAccountKind(step.kind) { Task { await continueSignedIn() } }
      }
      .sheet(isPresented: $showingImport) {
        importSheet {
          Form { ImportSourcesSection() }
            .formStyle(.grouped)
        }
      }
      .sheet(isPresented: $showingThings) {
        importSheet { ImportFlowView(sourceID: ThingsImportSource.id) }
      }
      .sheet(isPresented: $showingReminders) {
        importSheet { RemindersInboxDetail() }
      }
  }

  // MARK: Layout

  /// iPhone and iPad: one column with the wash behind its top; the welcome
  /// sits in the middle of the screen with its two buttons at the bottom.
  /// Mac: a wide two-column stage, the brand on the left and the step on the
  /// right, because a tall phone stack reads wrong in a desktop sheet.
  @ViewBuilder
  private var layout: some View {
    #if os(macOS)
    HStack(spacing: 0) {
      brandPanel
        .frame(width: 340)
        .frame(maxHeight: .infinity)
      VStack(spacing: 0) {
        topBar
        if let step {
          if step.kind == "intro" {
            VStack(alignment: .leading, spacing: 0) {
              Spacer(minLength: 0)
              stepContent(step)
              Spacer(minLength: 24)
              buttons(for: step)
            }
            .padding(.horizontal, 40)
            .padding(.bottom, 36)
            .id(step.id)
            .transition(.opacity)
          } else {
            ScrollView {
              stepContent(step)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 40)
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .scrollBounceBehavior(.basedOnSize)
            .id(step.id)
            .transition(.opacity)
            buttons(for: step)
              .padding(.horizontal, 40)
              .padding(.bottom, 28)
          }
        }
      }
      .frame(maxWidth: .infinity)
    }
    .background(Theme.paperBackground.ignoresSafeArea())
    .frame(minWidth: 820, idealWidth: 840, minHeight: 540, idealHeight: 560)
    #else
    VStack(spacing: 0) {
      topBar
      if let step {
        if step.kind == "intro" {
          VStack(spacing: 0) {
            Spacer(minLength: 24)
            stepContent(step)
              .frame(maxWidth: 460)
              .padding(.horizontal, 24)
            Spacer(minLength: 24)
            buttons(for: step)
          }
          .frame(maxWidth: .infinity)
          .id(step.id)
          .transition(.opacity)
        } else {
          ScrollView {
            stepContent(step)
              .frame(maxWidth: 460)
              .frame(maxWidth: .infinity)
              .padding(.horizontal, 24)
              .padding(.top, 16)
              .padding(.bottom, 24)
          }
          .scrollBounceBehavior(.basedOnSize)
          .id(step.id)
          .transition(.opacity)
          buttons(for: step)
        }
      }
    }
    .background(alignment: .top) {
      SeptenaFirstRunWash(height: step?.kind == "intro" ? 560 : 320).ignoresSafeArea(edges: .top)
    }
    .background(Theme.paperBackground.ignoresSafeArea())
    #endif
  }

  #if os(macOS)
  /// The Mac stage's left column: the wash, the Compass and the name.
  private var brandPanel: some View {
    ZStack {
      SeptenaFirstRunWash(height: 560)
      VStack(spacing: 16) {
        SeptenaIconTile(size: 120)
        // The product name, never translated.
        Text(verbatim: "Septena") // septena-lint:allow registry-owned-literal
          .font(.title2.weight(.semibold))
      }
      .accessibilityHidden(true)
    }
    .clipped()
  }
  #endif

  // MARK: Chrome

  private var topBar: some View {
    HStack {
      if !history.isEmpty, let step, !["finish", "beta"].contains(step.kind), step.id != .connectAgent {
        Button {
          a11yAnimate(.easeInOut(duration: 0.2)) { currentID = history.removeLast() }
        } label: {
          Label(RegistryFirstRun.backTitle, systemImage: "chevron.left")
        }
        .buttonStyle(.borderless)
        .disabled(checkingAccount)
      }
      Spacer()
      // Septena needs an account (mz, 2026-11-29), so the welcome has no
      // close while signed out. Signed in (Settings ▸ About ▸ Show Welcome
      // Again) it closes, and closing counts as finished.
      if sync.signedIn, let step, !["finish", "beta"].contains(step.kind), step.id != .connectAgent {
        Button(action: finish) {
          Label("Close", systemImage: "xmark")
            .labelStyle(.iconOnly)
        }
        .buttonStyle(.borderless)
        .keyboardShortcut(.cancelAction)
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 12)
    .frame(minHeight: 44)
  }

  /// The Mac stage reads left to right; the phone column is centered.
  #if os(macOS)
  private let alignment: HorizontalAlignment = .leading
  private let textAlignment: TextAlignment = .leading
  private let frameAlignment: Alignment = .leading
  #else
  private let alignment: HorizontalAlignment = .center
  private let textAlignment: TextAlignment = .center
  private let frameAlignment: Alignment = .center
  #endif

  @ViewBuilder
  private func stepContent(_ step: RegistryFirstRunStep) -> some View {
    VStack(alignment: alignment, spacing: 24) {
      mark(for: step)
      VStack(alignment: alignment, spacing: 10) {
        Text(title(for: step))
          .font(step.kind == "intro" ? .largeTitle.bold() : .title.bold())
          .multilineTextAlignment(textAlignment)
          .fixedSize(horizontal: false, vertical: true)
        let body = body(for: step)
        if !body.isEmpty {
          Text(body)
            .font(step.kind == "intro" ? .title3 : .body)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(textAlignment)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      ForEach(hints(for: step), id: \.text) { hint in
        Label(hint.text, systemImage: "keyboard")
          .font(.callout)
          .foregroundStyle(.secondary)
      }
      kindContent(step)
    }
  }

  /// The welcome wears the Upright Compass, the app's own icon (on the Mac
  /// it is on the brand panel). Every other step wears its symbol in a
  /// Persimmon disc.
  @ViewBuilder
  private func mark(for step: RegistryFirstRunStep) -> some View {
    if step.kind == "intro" {
      #if !os(macOS)
      SeptenaIconTile(size: 112)
        .shadow(color: .black.opacity(0.12), radius: 16, y: 8)
        .accessibilityHidden(true)
      #endif
    } else {
      Image(systemName: RegistryIcons.sfSymbol(for: step.icon))
        .font(.system(size: 26, weight: .semibold))
        .foregroundStyle(brand)
        .frame(width: 60, height: 60)
        .background(brand.opacity(0.14), in: Circle())
        .accessibilityHidden(true)
    }
  }

  @ViewBuilder
  private func kindContent(_ step: RegistryFirstRunStep) -> some View {
    switch step.kind {
    case "account", "createAccount":
      Group {
        if checkingAccount {
          ProgressView()
            .controlSize(.regular)
            .frame(maxWidth: .infinity, minHeight: 120)
        } else {
          // Every method the server has on (Apple where the build may use
          // it, Google, Microsoft, email, another device), so a Developer ID
          // Mac never lands on device approval alone (#664). A new account
          // leaves out device approval.
          SeptenaSignInButton(purpose: step.kind == "createAccount" ? .createAccount : .signIn,
                              sheetTint: brand)
        }
      }
      .frame(maxWidth: 400, alignment: frameAlignment)
    case "connectAgent": // septena-lint:allow registry-id-literal
      VStack(alignment: .leading, spacing: 18) {
        ForEach(step.choices) { choice in
          HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
              Text(choice.title).font(.headline)
              Text(choice.detail)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            Button(agentButtonTitle(choice)) { run(choice) }
              .buttonStyle(.bordered)
          }
        }
      }
      .frame(maxWidth: 440, alignment: .leading)
      .padding(20)
      .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    case "devices":
      devicesContent(step)
    case "letters":
      lettersContent(step)
    case "beta":
      VStack(alignment: .leading, spacing: 18) {
        ForEach(step.points, id: \.self) { point in
          HStack(alignment: .top, spacing: 14) {
            Image(systemName: RegistryIcons.sfSymbol(for: point.icon))
              .font(.system(size: 18, weight: .semibold))
              .foregroundStyle(brand)
              .frame(width: 28, height: 28)
              .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
              Text(point.title).font(.headline)
              Text(point.detail)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }
          }
        }
      }
      .frame(maxWidth: 440, alignment: .leading)
      .padding(20)
      .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    default:
      EmptyView()
    }
  }

  // MARK: Other devices

  /// A phone-width screen shows the link alone; every larger screen shows the QR code for a phone camera too.
  private var showsQR: Bool {
    #if os(iOS)
    horizontalSizeClass != .compact
    #else
    true
    #endif
  }

  /// The link as a person types it: no scheme.
  private var getLink: String { RegistryFirstRun.getUrl.replacingOccurrences(of: "https://", with: "") }

  @ViewBuilder
  private func devicesContent(_ step: RegistryFirstRunStep) -> some View {
    VStack(spacing: 16) {
      if showsQR, let qr = SeptenaQRImage.make(RegistryFirstRun.getUrl) {
        Image(decorative: qr, scale: 1)
          .resizable()
          .interpolation(.none)
          .frame(width: 168, height: 168)
          .padding(12)
          .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        if let detail = step.qrDetail {
          Text(detail)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
      HStack(spacing: 12) {
        Text(getLink)
          .font(.headline.monospacedDigit())
          .lineLimit(1)
          .minimumScaleFactor(0.7)
        Spacer(minLength: 12)
        Button(RegistrySettings.copy("claude_connector", copiedLink ? "copied" : "copy")) {
          SeptenaClipboard.copy(RegistryFirstRun.getUrl)
          copiedLink = true
          interacted = true
        }
        .buttonStyle(.bordered)
      }
    }
    .frame(maxWidth: 440)
    .padding(20)
    .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
  }

  // MARK: Letters opt-in

  @ViewBuilder
  private func lettersContent(_ step: RegistryFirstRunStep) -> some View {
    if let letters = step.letters {
      VStack(alignment: .leading, spacing: 12) {
        if lettersState == .sent {
          HStack(alignment: .top, spacing: 10) {
            Image(systemName: "checkmark.circle.fill")
              .foregroundStyle(brand)
              .accessibilityHidden(true)
            Text(letters.sent)
              .font(.subheadline)
              .fixedSize(horizontal: false, vertical: true)
          }
        } else {
          Button {
            lettersOptIn.toggle()
            if !lettersOptIn, lettersState == .badEmail || lettersState == .failed {
              lettersState = .idle
            }
          } label: {
            HStack(alignment: .top, spacing: 10) {
              Image(systemName: lettersOptIn ? "checkmark.square.fill" : "square")
                .font(.title3)
                .foregroundStyle(lettersOptIn ? brand : .secondary)
                .accessibilityHidden(true)
              VStack(alignment: .leading, spacing: 2) {
                Text(letters.toggle)
                  .font(.subheadline.weight(.semibold))
                  .foregroundStyle(.primary)
                  .fixedSize(horizontal: false, vertical: true)
                Text(letters.toggleDetail)
                  .font(.footnote)
                  .foregroundStyle(.secondary)
                  .fixedSize(horizontal: false, vertical: true)
              }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityAddTraits(lettersOptIn ? [.isSelected] : [])
          if lettersOptIn {
            TextField(letters.placeholder, text: $lettersEmail, prompt: Text(letters.placeholder))
              .textContentType(.emailAddress)
              #if os(iOS)
              .keyboardType(.emailAddress)
              .textInputAutocapitalization(.never)
              #endif
              .autocorrectionDisabled()
              .textFieldStyle(.roundedBorder)
              .onSubmit { submitLetters() }
              .disabled(lettersState == .sending)
              .onChange(of: lettersEmail) { _, _ in
                if lettersState == .badEmail || lettersState == .failed { lettersState = .idle }
              }
            if lettersState == .badEmail || lettersState == .failed {
              Text(lettersState == .badEmail ? letters.badEmail : letters.failed)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }
          }
        }
      }
      .frame(maxWidth: 440, alignment: .leading)
      .padding(20)
      .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
  }

  private func submitLetters() {
    let trimmed = lettersEmail.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, lettersState != .sending,
          let url = URL(string: RegistryFirstRun.lettersUrl) else { return }
    lettersState = .sending
    Task {
      var request = URLRequest(url: url)
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.timeoutInterval = 15
      let payload = [
        "email": trimmed,
        "source": "onboarding:\(SeptenaFirstRunGate.platform)",
      ]
      request.httpBody = try? JSONSerialization.data(withJSONObject: payload)
      do {
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status) {
          lettersState = .sent
          interacted = true
        } else if status == 400 {
          lettersState = .badEmail
        } else {
          lettersState = .failed
        }
      } catch {
        lettersState = .failed
      }
    }
  }

  // MARK: Agent rows

  private func agentButtonTitle(_ choice: RegistryFirstRunChoice) -> String {
    if choice.action == .openClaudeDirectory { return RegistrySettings.copy("claude_connector", "open") }
    return RegistrySettings.copy("claude_connector", copiedChoice == choice.id ? "copied" : "copy")
  }

  private func run(_ choice: RegistryFirstRunChoice) {
    interacted = true
    switch choice.action {
    case .copy, .copyConnectorUrl:
      SeptenaClipboard.copy(choice.value ?? RegistryFirstRun.connectorUrl)
      copiedChoice = choice.id
    default:
      perform(choice.action)
    }
  }

  // MARK: Buttons

  #if os(macOS)
  private let buttonWidth: CGFloat = 320
  #else
  private let buttonWidth: CGFloat = 400
  #endif

  @ViewBuilder
  private func buttons(for step: RegistryFirstRunStep) -> some View {
    VStack(alignment: alignment, spacing: 12) {
      // An account step's buttons are the sign-in methods in its content.
      if !Self.isAccountKind(step.kind), let primary = step.primary {
        let lettersSendActive = step.id == .letters && step.letters != nil && lettersOptIn && lettersState != .sent
        let primaryTitle = lettersSendActive
          ? (lettersState == .sending ? (step.letters?.sending ?? primary.title) : (step.letters?.submit ?? primary.title))
          : (((step.id == .connectAgent || step.kind == "devices" || step.id == .letters) && interacted ? step.afterDone?.title : nil) ?? primary.title)
        let primaryDisabled = checkingAccount || (lettersSendActive && (lettersState == .sending || lettersEmail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
        Button {
          if lettersSendActive { submitLetters() } else { perform(primary.action) }
        } label: {
          Text(copiedAction == primary.action ? RegistrySettings.copy("claude_connector", "copied") : primaryTitle)
            .font(.headline)
            .frame(maxWidth: buttonWidth)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.extraLarge)
        .keyboardShortcut(.defaultAction)
        .disabled(primaryDisabled)
      }
      if let secondary = step.secondary {
        Button { perform(secondary.action) } label: {
          Text(secondary.title)
            .font(.headline)
            .frame(maxWidth: buttonWidth)
        }
        .buttonStyle(.bordered)
        .controlSize(.extraLarge)
        .disabled(checkingAccount)
      }
      if checkingAccount, step.kind == "intro" {
        ProgressView().controlSize(.small)
      }
      ForEach(step.links, id: \.title) { link in
        Button(link.title) { perform(link.action) }
          .buttonStyle(.borderless)
          .disabled(checkingAccount)
      }
      if let footnote = step.footnote {
        Text(footnote)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .multilineTextAlignment(textAlignment)
          .frame(maxWidth: buttonWidth, alignment: frameAlignment)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: frameAlignment)
    #if !os(macOS)
    .padding(.horizontal, 24)
    .padding(.top, 12)
    .padding(.bottom, 24)
    #endif
  }

  // MARK: Actions (the closed set `scripts/gen-registries.mjs` allows)

  private func perform(_ action: RegistryFirstRunActionID) {
    switch action {
    case .next:
      if let step { advance(from: step) }
    case .finish:
      finish()
    case .signIn:
      // The sign-in list starts sign-in itself; `onChange(of: signedIn)`
      // continues the flow.
      break
    case .createAccount:
      openAccountStep(kind: "createAccount")
    case .showSignIn:
      openAccountStep(kind: "account")
    case .importTasks:
      showingImport = true
    case .importThings:
      showingThings = true
    case .importReminders:
      showingReminders = true
    case .copySetupPrompt:
      SeptenaClipboard.copy(RegistryFirstRun.setupPrompt)
      copiedAction = action
    case .openClaudeDirectory:
      if let url = URL(string: RegistryFirstRun.claudeDirectoryUrl) { openURL(url) }
    case .copyConnectorUrl:
      SeptenaClipboard.copy(RegistryFirstRun.connectorUrl)
      copiedAction = action
    case .copy:
      // Only a choice row carries the text to copy (`run(_:)`).
      break
    case .startLocal:
      // Local mode (ADR 0077) ships on web first. The generator leaves the
      // link out of the Apple registry until this platform runs it (#1227).
      break
    }
  }

  /// Opens the Create account or Sign in step. Already signed in (Show
  /// Welcome Again), it skips to what follows sign-in instead.
  private func openAccountStep(kind: String) {
    if sync.signedIn {
      Task { await continueSignedIn() }
      return
    }
    guard let target = RegistryFirstRun.steps.first(where: { $0.kind == kind }) else { return }
    show(target.id)
  }

  private func show(_ id: RegistryFirstRunStepID) {
    guard id != currentID else { return }
    copiedAction = nil
    interacted = false
    copiedLink = false
    lettersOptIn = false
    lettersEmail = ""
    lettersState = .idle
    let target = RegistryFirstRun.steps.first { $0.id == id }
    // Switching between the two account steps replaces the step, so Back
    // still returns to the welcome.
    let swaps = step.map { Self.isAccountKind($0.kind) } == true
      && target.map { Self.isAccountKind($0.kind) } == true
    a11yAnimate(.easeInOut(duration: 0.2)) {
      if !swaps { history.append(currentID) }
      currentID = id
    }
  }

  /// The next step that applies on this device in the current state. A new
  /// account never lands on "Welcome back" (the `finish` step): when no
  /// other step is left, the first run ends.
  private func advance(from step: RegistryFirstRunStep) {
    let steps = RegistryFirstRun.steps
    guard let index = steps.firstIndex(where: { $0.id == step.id }) else { return }
    guard let next = steps[(index + 1)...].first(where: applies), next.kind != "finish" else {
      finish()
      return
    }
    show(next.id)
  }

  private func applies(_ step: RegistryFirstRunStep) -> Bool {
    let platform = SeptenaFirstRunGate.platform
    if !step.platforms.isEmpty, !step.platforms.contains(platform) { return false }
    if let featureId = step.featureId,
       !RegistryCapabilities.isAvailable(featureId, on: platform) {
      return false
    }
    if step.skipWhen == "signedIn", sync.signedIn { return false }
    if step.requires == "signedIn", !sync.signedIn { return false }
    if step.requires == "betaMember", !BetaCenter.shared.isMember { return false }
    return true
  }

  /// Signed in: pull the account and read the beta state, each bounded so
  /// the step never waits forever. Then the beta screen (its Continue leads
  /// on to the agent step), "Welcome back" for an account that already
  /// finished its first run (on another device) or already holds tasks, else
  /// the agent step or Today.
  private func continueSignedIn() async {
    guard !checkingAccount else { return }
    checkingAccount = true
    await Self.bounded(seconds: 15) { await TaskSyncEngine.shared.syncNow() }
    settings.reloadFromMirror(context: modelContext)
    await Self.bounded(seconds: 8) { await BetaCenter.shared.refresh() }
    checkingAccount = false
    let established = settings.serverSettings?.onboardedAt != nil
      || SettingsMirror.accountHasExistingContent(context: modelContext)
    returning = established
    // The beta screen is for the account's first run only: an account that
    // finished it on another device gets "Welcome back" (as on web).
    let onboarded = settings.serverSettings?.onboardedAt != nil
    if !onboarded, let beta = RegistryFirstRun.steps.first(where: { $0.kind == "beta" }), applies(beta) {
      show(beta.id)
    } else if established, let last = RegistryFirstRun.steps.last {
      show(last.id)
    } else if let agents = RegistryFirstRun.steps.first(where: { $0.id == .connectAgent }), applies(agents) {
      show(agents.id)
    } else {
      finish()
    }
  }

  /// Runs `work`, giving up on the wait after `seconds`.
  private static func bounded(seconds: Double, _ work: @escaping @MainActor @Sendable () async -> Void) async {
    await withTaskGroup(of: Void.self) { group in
      group.addTask { await work() }
      group.addTask { try? await Task.sleep(for: .seconds(seconds)) }
      await group.next()
      group.cancelAll()
    }
  }

  private func finish() {
    // A new account gets the starter project once (#812). Read before the
    // stamp below: `onboardedAt` counts as prior use. A beta tester gets the
    // server's beta checklist project instead, so one welcome project
    // is enough.
    let tester = BetaCenter.shared.isMember
    let seedsStarter = !returning && !tester
      && settings.serverSettings?.onboardedAt == nil
      && !SettingsMirror.accountHasExistingContent(context: modelContext)
    settings.markOnboardingComplete(now: dayClock.now, context: modelContext,
                                    engine: SeptenaServices.shared.ckEngine)
    if seedsStarter {
      Task {
        await Self.bounded(seconds: 2) { await AgentRoster.shared.refresh() }
        let hasAgent = (AgentRoster.shared.access?.agentCount ?? 0) > 0
        await StarterProject.seed(includeAgentTask: !hasAgent)
      }
    }
    // A new user gets one line after the first task saved on Today.
    if !returning { FirstSaveCue.arm() }
    onFinish()
  }

  // MARK: Helpers

  private func title(for step: RegistryFirstRunStep) -> String {
    returning ? (step.returningTitle ?? step.title) : step.title
  }

  private func body(for step: RegistryFirstRunStep) -> String {
    returning ? (step.returningBody ?? step.body) : step.body
  }

  private func hints(for step: RegistryFirstRunStep) -> [RegistryFirstRunHint] {
    step.hints.filter { $0.platforms.isEmpty || $0.platforms.contains(SeptenaFirstRunGate.platform) }
  }

  private func importSheet<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
    NavigationStack {
      content()
        .toolbar {
          ToolbarItem(placement: .confirmationAction) {
            Button("Done") {
              showingImport = false
              showingThings = false
              showingReminders = false
            }
              .keyboardShortcut(.cancelAction)
          }
        }
    }
    .tint(brand)
    #if os(macOS)
    .frame(minWidth: 520, minHeight: 560)
    #endif
  }
}

// MARK: - Wash

/// The first run's backdrop: the procedural Header Wash in Persimmon
/// (`topography`, the height map), whatever texture or accent the user has
/// picked, because a new install has picked nothing yet. It drifts slowly
/// unless Reduce Motion or Low Power Mode is on, then it holds still.
struct SeptenaFirstRunWash: View {
  var height: CGFloat
  private let appearance = AppearancePreferences.shared
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorSchemeContrast) private var contrast
  @Environment(\.displayScale) private var displayScale

  private func params(phase: Double) -> HeaderWashParams {
    let isDark = colorScheme == .dark
    return HeaderWashParams(
      style: .topography,
      isDark: isDark,
      accent: appearance.onboardingRGB(isDark: isDark),
      intensity: 70,
      seed: 7,
      phase: phase,
      fadeHeight: height,
      mini: false,
      increaseContrast: contrast == .increased
    )
  }

  var body: some View {
    ZStack {
      if reduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled {
        let still = params(phase: 0)
        let scale = min(displayScale, 2.0)
        Canvas(opaque: false, rendersAsynchronously: false) { context, size in
          if let img = HeaderWashBitmapCache.image(for: still, size: size, scale: scale) {
            context.draw(Image(decorative: img, scale: scale), in: CGRect(origin: .zero, size: size))
          }
        }
      } else {
        TimelineView(.animation(minimumInterval: 1.0 / 15.0)) { timeline in
          let p = params(phase: timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3600))
          Canvas(opaque: false, rendersAsynchronously: true) { context, size in
            context.withCGContext { cg in HeaderWashEngine.draw(in: cg, size: size, params: p) }
          }
        }
      }
    }
    .frame(maxWidth: .infinity)
    .frame(height: height)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

// MARK: - QR code

/// The QR code for a short text, from Core Image (error correction M, as the backend and the web encode).
enum SeptenaQRImage {
  /// Dark modules black, light modules white, one pixel per module scaled up without smoothing by the view.
  static func make(_ text: String) -> CGImage? {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(text.utf8)
    filter.correctionLevel = "M"
    guard let output = filter.outputImage else { return nil }
    return CIContext().createCGImage(output, from: output.extent)
  }
}
