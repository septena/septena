import SwiftUI

/// Septena's root. There is no tab bar (removed 2026-11-22, Things /
/// Reminders model): on iPhone the sidebar list (Today, Upcoming, smart lists,
/// areas, projects) IS the root of one `NavigationStack`, and every list
/// pushes onto it. The app opens on Today with the list one Back away. On iPad
/// regular / macOS the split-view sidebar is the switcher. Composition only:
/// `ContentView` and the task views are shared and unchanged.
///
/// Quick capture lives in the floating circular Magic Plus orb
/// (`MagicPlusOrb`) at the bottom-right edge: tap makes a new task, long
/// press opens the create quick menu, and drag drops a new inline task onto
/// any row gap, heading, group, or Upcoming day — or creates a Project/Area on
/// the list root.
/// Search lives in the trailing nav bar.
///
/// Septena has no Next page (removed 2026-11-19: it showed life-OS content,
/// not tasks; Today covers "what's next" for tasks).
struct SeptenaRootView: View {
  @Environment(NavigationState.self) private var nav
  @Environment(SectionTheme.self) private var theme
  // Read the full task environment here (all injected by SeptenaApp, so these
  // are safe) so the modal sheets below can RE-inject it. `.sheet` normally
  // inherits `@Observable` environment, but the quick-add path presents
  // AddTaskPage directly (not via AddInfoSheet), and a sheet that reparents
  // must not be left guessing — a missing object is a hard launch trap
  // (docs/SEPTENA.md P1 env-injection note).
  @Environment(DayClock.self) private var dayClock
  @Environment(TaskMutator.self) private var taskMutator
  @Environment(AreasMutator.self) private var areasMutator
  @Environment(ProjectsMutator.self) private var projectsMutator
  @Environment(CKEngine.self) private var ckEngine
  @Environment(SettingsStore.self) private var settingsStore
  @Environment(LogCommitCenter.self) private var logCommit
  @Environment(\.modelContext) private var modelContext
  @State private var magicPlusDrag = MagicPlusDragState()
  /// The first run (`SeptenaFirstRun.swift`), shown once per account.
  @State private var showingFirstRun = false
  /// Settings ▸ About ▸ Show Welcome Again sets this; observed so the flow
  /// opens at once instead of on the next launch.
  @AppStorage(SettingsKey.welcomeForce) private var welcomeForce = false
  #if os(iOS)
  @Environment(\.horizontalSizeClass) private var hSize
  @Environment(\.verticalSizeClass) private var vSize
  /// Matches `ResolveAdaptiveNavigation` (`usesPushNavigation`): split layout
  /// only when BOTH dimensions are regular (unfolded iPhone Duo, iPad full-
  /// screen / large multitasking). Testing `== .regular` rather than
  /// `!= .compact` keeps a transient `nil` size class during fold/unfold in
  /// the safe compact branch, and keeps compact-height landscape phones out of
  /// a cramped split view.
  private var usesSplitLayout: Bool { hSize == .regular && vSize == .regular }
  #else
  @Environment(\.openWindow) private var openWindow
  #endif

  /// Re-inject the whole task environment onto a presented sheet's content —
  /// belt-and-suspenders against `@Observable` environment loss across a
  /// presentation boundary.
  private func withEnvironment<V: View>(_ content: V) -> some View {
    content
      .environment(nav)
      .environment(theme)
      .environment(dayClock)
      .environment(taskMutator)
      .environment(areasMutator)
      .environment(projectsMutator)
      .environment(ckEngine)
      .environment(settingsStore)
      .environment(logCommit)
      .tint(AppearancePreferences.shared.accentSwiftUIColor)
      .preferredColorScheme(AppearancePreferences.shared.preferredColorScheme)
  }

  var body: some View {
    @Bindable var nav = nav
    return rootLayout
      // A beta tester's feedback button (docs/SUPPORT_SPEC.md §11.2).
      .overlay(alignment: betaFeedbackAlignment) { betaFeedbackOverlay }
      .overlay(alignment: .bottom) { SeptenaToastCapsule(store: BetaFeedbackToast.store) }
      // Same as RootTabView: resolve the push-vs-sheet rule once at the
      // shell root and publish `\.usesPushNavigation` to every surface.
      .resolvesAdaptiveNavigation()
      .doFlowSheets()
      // The app-global modals, one `.sheet(item:)` like RootTabView — the
      // subset with a Septena surface. The mood check-in and new-meal sheets
      // left with the Next page (2026-11-19). Anything else ever set shows
      // empty rather than crashing.
      .sheet(item: $nav.presentedModal) { modal in
        switch modal {
        case .quickFind:
          withEnvironment(QuickFindView())
            .septenaModalSheet(detents: [.medium, .large],
                               macWidth: 560, macHeight: 420)
        case .addInfo:
          // Septena's quick capture IS the task composer — no multi-section
          // palette here (the tasks-only twin of AddInfoSheet), whatever
          // section the request names.
          withEnvironment(SeptenaQuickAdd())
            .septenaModalSheet(detents: [.medium, .large],
                               macWidth: 560, macHeight: 520)
        case .keyboardShortcuts:
          withEnvironment(KeyboardShortcutsView())
            .septenaModalSheet(detents: [.medium, .large],
                               macWidth: 480, macHeight: 560)
        default:
          EmptyView()
        }
      }
      // Settings — mirrors RootTabView exactly: a sheet on iOS, a real
      // Settings window on macOS (traffic lights, ⌘W), opened by flipping
      // `nav.showSettings`. The window scene lives in SeptenaApp.
      #if os(iOS)
      .sheet(isPresented: $nav.showSettings) {
        withEnvironment(SeptenaSettingsView())
      }
      .fullScreenCover(isPresented: $showingFirstRun) {
        withEnvironment(SeptenaFirstRunView { showingFirstRun = false })
          .environment(\.modelContext, modelContext)
      }
      .task {
        await SeptenaFirstRunGate.resolve(settings: settingsStore)
        // The review screenshots open the plan sheet instead (debug only).
        showingFirstRun = DemoSeedMode.planReview == nil
          && SeptenaFirstRunGate.shouldPresent(settings: settingsStore, context: modelContext)
      }
      // A cover cannot open over the Settings sheet, so a forced welcome
      // waits until Settings has closed.
      .onChange(of: welcomeForce) { _, forced in
        if forced, !nav.showSettings { showingFirstRun = true }
      }
      .onChange(of: nav.showSettings) { _, open in
        if !open, welcomeForce, !showingFirstRun { showingFirstRun = true }
      }
      // The account ended (#1593): close Settings, and the forced welcome
      // above opens over Today.
      .onReceive(NotificationCenter.default.publisher(for: .septenaAccountEnded)) { _ in
        nav.showSettings = false
      }
      #else
      .onChange(of: nav.showSettings) { _, open in
        guard open else { return }
        openWindow(id: "septena-settings")
        nav.showSettings = false
      }
      #endif
  }

  /// Bottom leading on iPhone, where the Magic Plus orb holds the trailing
  /// corner. Bottom trailing in the split layout: the orb sits in the
  /// sidebar there, and the Mac shell puts the button in the same corner.
  private var betaFeedbackAlignment: Alignment {
    #if os(iOS)
    return usesSplitLayout ? .bottomTrailing : .bottomLeading
    #else
    return .bottomTrailing
    #endif
  }

  /// The button steps aside when the orb does: a selection bar, a toast,
  /// the keyboard, an open task. Isolated in a leaf view so keyboard/editor/
  /// toast changes never re-evaluate `SeptenaRootView` -> `ContentView`.
  private var betaFeedbackOverlay: some View {
    BetaFeedbackOverlayView()
  }

  /// The lists, or the Do screen in their place (docs/DO_SPEC.md §4): no list
  /// is behind it, so no list command can run. A ZStack always exists, so the
  /// root's lifecycle modifiers do not run again when the two change places.
  private var rootLayout: some View {
    ZStack {
      if DoFlow.isAvailable, DoStore.shared.isFullHere, let doing = DoStore.shared.current {
        DoScreen(doing: doing)
          .id(doing.sessionID)
          .transition(.opacity)
      } else {
        lists
          .transition(.opacity)
      }
    }
    .a11yAnimation(.easeInOut(duration: 0.25), value: DoStore.shared.isFullHere)
  }

  @ViewBuilder
  private var lists: some View {
    #if os(iOS)
    if usesSplitLayout {
      ContentView()
    } else {
      compactStack
    }
    #else
    ContentView()
    #endif
  }

  #if os(iOS)
  /// Start a new task inline (never a modal sheet/drawer). The list root
  /// and the history lists send it to Today's Inbox.
  private func triggerInlineNewTask() {
    Haptics.press()
    nav.startNewTaskHere()
  }

  /// The iPhone shell: `ContentView`'s compact `NavigationStack` (the
  /// sidebar list is its root) with the floating circular Magic Plus orb
  /// over the bottom-right corner (Things 3 style), so it stays behind the
  /// keyboard when typing inline.
  private var compactStack: some View {
    ZStack(alignment: .bottomTrailing) {
      ContentView()

      // Isolated in a leaf view so editor/keyboard/toast/selection toggles
      // never re-evaluate `ContentView()` on the root stack.
      CompactMagicPlusOverlay(
        drag: magicPlusDrag,
        onNewTask: { triggerInlineNewTask() }
      )
    }
    .environment(\.magicPlusDrag, magicPlusDrag)
    .onAppear {
      // An empty list root has no insert point: a drop there makes an Area.
      magicPlusDrag.fallbackDrop = {
        if nav.path.isEmpty { nav.shouldCreateArea = true } else { triggerInlineNewTask() }
      }
      // Open on Today, with the list root one Back away. The split layout
      // already falls back to Today when the path is empty (ContentView).
      if nav.path.isEmpty { nav.path = [.filter(.today)] }
    }
    .onChange(of: nav.path) { _, _ in
      if !magicPlusDrag.isDragging {
        magicPlusDrag.reset()
      }
    }
  }

  #endif
}

/// Leaf overlay for the beta feedback button so editor/keyboard/toast/selection
/// toggles don't re-evaluate `SeptenaRootView` -> `ContentView`.
private struct BetaFeedbackOverlayView: View {
  @Environment(NavigationState.self) private var nav
  @State private var keyboardVisible = false

  var body: some View {
    let hidden = nav.isTaskMultiSelectActive || SeptenaToastActivity.shared.hasActiveToast
      || keyboardVisible || nav.isTaskEditorOpen
    BetaFeedbackButton { SeptenaSupport.open(.beta) }
      .padding(.horizontal, 16)
      .padding(.bottom, 12)
      .opacity(hidden ? 0 : 1)
      .allowsHitTesting(!hidden)
      .a11yAnimation(.easeInOut(duration: 0.25), value: hidden)
      #if os(iOS)
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
        keyboardVisible = true
      }
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
        keyboardVisible = false
      }
      #endif
  }
}

#if os(iOS)
/// Leaf overlay for the iPhone Magic Plus orb so keyboard/editor/toast/selection
/// and route changes don't re-evaluate `ContentView()` on the root stack.
private struct CompactMagicPlusOverlay: View {
  @Environment(NavigationState.self) private var nav
  let drag: MagicPlusDragState
  let onNewTask: () -> Void
  @State private var keyboardVisible = false

  private var isViewingProject: Bool {
    if case .project = nav.path.last { return true }
    return false
  }

  private var isViewingReview: Bool {
    nav.path.last == .filter(.review)
  }

  private var isViewingArea: Bool {
    if case .area = nav.path.last { return true }
    return false
  }

  var body: some View {
    let hideMagicPlus = nav.isTaskMultiSelectActive || SeptenaToastActivity.shared.hasActiveToast
      || keyboardVisible || nav.isTaskEditorOpen || isViewingReview
    MagicPlusOrb(
      drag: drag,
      isViewingProject: isViewingProject,
      isViewingArea: isViewingArea,
      onNewTask: onNewTask,
      onNewSection: { nav.shouldCreateHeading = true },
      onNewProject: { nav.shouldCreateProject = true },
      onNewArea: { nav.shouldCreateArea = true },
      onJoinShared: { SeptenaSharing.presentJoin() }
    )
    .padding(.trailing, 16)
    .padding(.bottom, 8)
    .opacity(hideMagicPlus ? 0 : 1)
    .allowsHitTesting(!hideMagicPlus)
    .a11yAnimation(.easeInOut(duration: 0.25), value: hideMagicPlus)
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
      keyboardVisible = true
    }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
      keyboardVisible = false
    }
  }
}
#endif

/// Quick-add sheet: a fresh router per presentation so the draft never
/// leaks between opens. Sizing comes from the host's `septenaModalSheet`.
///
/// The SAME `AddTaskPage` Septena's quick-add palette shows, in its
/// self-hosted mode: Septena feeds the page's query from `AddInfoSheet`'s
/// search bar, which Septena doesn't compile, so here the page draws its own
/// focused title field plus Cancel / Add, and files to the Inbox. (Presenting
/// the page bare used to leave the sheet with no text field at all.)
private struct SeptenaQuickAdd: View {
  @State private var router = AddInfoRouter()

  var body: some View {
    NavigationStack {
      AddTaskPage(router: router, hostsTitleField: true, forcesInbox: true)
        .navigationTitle(RegistryActions.title(.appNewTask))
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
    }
  }
}
