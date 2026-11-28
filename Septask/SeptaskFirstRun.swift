import SwiftData
import SwiftUI
#if os(iOS)
import UIKit
#endif

// The first run (#814): one Arrival beat (the Compass over the brand wash,
// Open Today, and quiet Sign in / Import links), the account step only when
// the user asks for it, and "Welcome back" only for an account that already
// exists. Nothing stands between Arrival and the first saved task. Every step,
// its copy, its icons, its platforms and what each button does come from
// `registry/surfaces.json` (`firstRun`, generated as `RegistryFirstRun`). This
// file renders a step by its `kind` and runs the closed set of button actions
// the registry may name; it holds no copy of its own (ADR 0015).
//
// Whether the first run has happened is the synced `onboardedAt` setting
// (`RegistryFirstRun.completionSetting`), mirrored into the device-local
// `SettingsKey.welcomeCompleted` flag by `SettingsStore`. A second device
// cannot know before it signs in, so it shows Arrival; once sign-in pulls a
// finished first run or existing tasks, it jumps to the "Welcome back" finish.

// MARK: - Gate

@MainActor
enum SeptaskFirstRunGate {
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
struct SeptaskFirstRunView: View {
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
  @State private var showingImport = false
  @State private var showingThings = false
  @State private var showingReminders = false
  private var sync: TaskSyncEngine { .shared }

  private var step: RegistryFirstRunStep? {
    RegistryFirstRun.steps.first { $0.id == currentID }
  }

  var body: some View {
    layout
      .onChange(of: sync.signedIn) { _, signedIn in
        if signedIn, step?.kind == "account" { Task { await afterSignIn() } }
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

  /// iPhone and iPad: one column with the wash behind its top. Mac: a wide
  /// two-column stage, the brand on the left and the step on the right,
  /// because a tall phone stack reads wrong in a desktop sheet.
  @ViewBuilder
  private var layout: some View {
    #if os(macOS)
    HStack(spacing: 0) {
      brandPanel
        .frame(width: 300)
        .frame(maxHeight: .infinity)
      Divider()
      VStack(spacing: 0) {
        topBar
        ScrollView {
          if let step {
            stepContent(step, showsMark: false)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(.horizontal, 32)
              .padding(.top, 8)
              .padding(.bottom, 16)
              .id(step.id)
              .transition(.opacity)
          }
        }
        .scrollBounceBehavior(.basedOnSize)
        if let step { buttons(for: step) }
      }
      .frame(maxWidth: .infinity)
    }
    .background(Theme.paperBackground.ignoresSafeArea())
    .frame(minWidth: 720, idealWidth: 760, minHeight: 460, idealHeight: 480)
    #else
    VStack(spacing: 0) {
      topBar
      ScrollView {
        if let step {
          stepContent(step, showsMark: true)
            .frame(maxWidth: 460)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 24)
            .padding(.top, 24)
            .padding(.bottom, 32)
            .id(step.id)
            .transition(.opacity)
        }
      }
      .scrollBounceBehavior(.basedOnSize)
      if let step { buttons(for: step) }
    }
    .background(alignment: .top) {
      SeptaskFirstRunWash(height: 360).ignoresSafeArea(edges: .top)
    }
    .background(Theme.paperBackground.ignoresSafeArea())
    #endif
  }

  #if os(macOS)
  /// The Mac stage's left column: the wash and the Compass.
  private var brandPanel: some View {
    ZStack {
      SeptaskFirstRunWash(height: 480)
      SeptenaIconTile(size: 112)
        .accessibilityHidden(true)
    }
    .clipped()
  }
  #endif

  // MARK: Chrome

  private var topBar: some View {
    HStack {
      if !history.isEmpty, step?.kind != "finish" {
        Button {
          a11yAnimate(.easeInOut(duration: 0.2)) { currentID = history.removeLast() }
        } label: {
          Label(RegistryFirstRun.backTitle, systemImage: "chevron.left")
        }
        .buttonStyle(.borderless)
      }
      Spacer()
      // Closing counts as finished, so the first run never traps the user
      // (2026-11-22). About ▸ Show Welcome Again brings it back.
      if step?.kind != "finish" {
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
  #else
  private let alignment: HorizontalAlignment = .center
  private let textAlignment: TextAlignment = .center
  #endif

  @ViewBuilder
  private func stepContent(_ step: RegistryFirstRunStep, showsMark: Bool) -> some View {
    VStack(alignment: alignment, spacing: 20) {
      if showsMark {
        if step.kind == "intro" {
          // The Upright Compass, the app's own icon, never a generic glyph.
          SeptenaIconTile(size: 96)
            .accessibilityHidden(true)
        } else {
          Image(systemName: RegistryIcons.sfSymbol(for: step.icon))
            .resizable()
            .scaledToFit()
            .frame(width: 56, height: 56)
            .foregroundStyle(.tint)
            .accessibilityHidden(true)
        }
      }
      VStack(alignment: alignment, spacing: 10) {
        Text(title(for: step))
          .font(.largeTitle.bold())
          .multilineTextAlignment(textAlignment)
        let body = body(for: step)
        if !body.isEmpty {
          Text(body)
            .font(.body)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(textAlignment)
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

  @ViewBuilder
  private func kindContent(_ step: RegistryFirstRunStep) -> some View {
    switch step.kind {
    case "account":
      // The trial reads as the plan the user meets in Settings and in the
      // sheet (docs/PREMIUM_LANGUAGE.md, "Onboarding").
      VStack(alignment: .leading, spacing: 14) {
        PlanHead(tier: .plus, line: RegistryPlans.trialTitle, markSize: 44)
        ForEach(PlanTier.plus.benefits) { PlanBenefitRow(benefit: $0) }
        Text(RegistryPlans.trialDetail)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(16)
      .background(Theme.cardSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    default:
      EmptyView()
    }
  }

  // MARK: Buttons

  @ViewBuilder
  private func buttons(for step: RegistryFirstRunStep) -> some View {
    VStack(spacing: 10) {
      if step.kind == "account" {
        if checkingAccount {
          ProgressView().controlSize(.regular).frame(height: 50)
        } else {
          // Every method the server has on (Apple where the build may use
          // it, Google, Microsoft, email, another device), so a Developer ID
          // Mac never lands on device approval alone (#664).
          SeptaskSignInButton()
            .frame(maxWidth: 400)
        }
      } else if let primary = step.primary {
        Button { perform(primary.action) } label: {
          Text(copiedAction == primary.action ? RegistrySettings.copy("claude_connector", "copied") : primary.title)
            .frame(maxWidth: 400)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .keyboardShortcut(.defaultAction)
      }
      if let secondary = step.secondary {
        Button(secondary.title) { perform(secondary.action) }
          .buttonStyle(.borderless)
          .controlSize(.large)
          .disabled(checkingAccount)
      }
      ForEach(step.links, id: \.title) { link in
        Button(link.title) { perform(link.action) }
          .buttonStyle(.borderless)
      }
      if let footnote = step.footnote {
        Text(footnote)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .multilineTextAlignment(.center)
          .frame(maxWidth: 400)
      }
    }
    .padding(.horizontal, 24)
    .padding(.top, 12)
    .padding(.bottom, 24)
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
    case .showSignIn:
      show(.account)
    case .importTasks:
      showingImport = true
    case .importThings:
      showingThings = true
    case .importReminders:
      showingReminders = true
    case .copySetupPrompt:
      SeptaskClipboard.copy(RegistryFirstRun.setupPrompt)
      copiedAction = action
    }
  }

  private func show(_ id: RegistryFirstRunStepID) {
    guard id != currentID else { return }
    copiedAction = nil
    a11yAnimate(.easeInOut(duration: 0.2)) {
      history.append(currentID)
      currentID = id
    }
  }

  /// The next step that applies on this device in the current state.
  private func advance(from step: RegistryFirstRunStep) {
    let steps = RegistryFirstRun.steps
    guard let index = steps.firstIndex(where: { $0.id == step.id }) else { return }
    let next = steps[(index + 1)...].first(where: applies) ?? steps.last
    guard let next, next.id != step.id else { return }
    show(next.id)
  }

  private func applies(_ step: RegistryFirstRunStep) -> Bool {
    let platform = SeptaskFirstRunGate.platform
    if !step.platforms.isEmpty, !step.platforms.contains(platform) { return false }
    if let featureId = step.featureId,
       !RegistryCapabilities.isAvailable(featureId, on: platform) {
      return false
    }
    if step.skipWhen == "signedIn", sync.signedIn { return false }
    if step.requires == "signedIn", !sync.signedIn { return false }
    return true
  }

  /// Signed in on the account step: pull, then jump to the "Welcome back"
  /// finish when the account already finished its first run (on another
  /// device) or already holds tasks. A new account goes straight to Today.
  private func afterSignIn() async {
    guard let step, step.kind == "account" else { return }
    checkingAccount = true
    await sync.syncNow()
    settings.reloadFromMirror(context: modelContext)
    checkingAccount = false
    let finished = settings.serverSettings?.onboardedAt != nil
      || SettingsMirror.accountHasExistingContent(context: modelContext)
    if finished, let last = RegistryFirstRun.steps.last {
      returning = true
      show(last.id)
    } else {
      finish()
    }
  }

  private func finish() {
    // A new account gets the starter project once (#812). Read before the
    // stamp below: `onboardedAt` counts as prior use.
    let seedsStarter = !returning
      && settings.serverSettings?.onboardedAt == nil
      && !SettingsMirror.accountHasExistingContent(context: modelContext)
    settings.markOnboardingComplete(now: dayClock.now, context: modelContext,
                                    engine: SeptenaServices.shared.ckEngine)
    if seedsStarter { Task { await StarterProject.seed() } }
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
    step.hints.filter { $0.platforms.isEmpty || $0.platforms.contains(SeptaskFirstRunGate.platform) }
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
    #if os(macOS)
    .frame(minWidth: 520, minHeight: 560)
    #endif
  }
}

// MARK: - Wash

/// The first run's backdrop: the procedural Header Wash in the brand color
/// (`topography`, Persimmon under Colorful), whatever texture the user has
/// picked, because a new install has picked nothing yet. It drifts slowly
/// unless Reduce Motion or Low Power Mode is on, then it holds still.
struct SeptaskFirstRunWash: View {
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
      accent: appearance.brandRGB(isDark: isDark),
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
