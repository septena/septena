import SwiftUI
import SwiftData
import Combine

/// Septena — the focused task app over the shared task data (docs/SEPTENA.md).
///
/// The task data/services are shared process-wide. Navigation is deliberately
/// *not*: every restored window owns its own route, presented sheet, and sidebar
/// state so opening a second Septena window never steers the first one.
@main
struct SeptenaApp: App {
  /// Declared first: moves the keys stored under the old `septask` names before
  /// any property below, window or `@AppStorage` reads one (#1449).
  private let storedKeys: Void = StoredKeyRenames.run()
  @State private var theme = SectionTheme()
  @State private var dayClock = DayClock()
  @State private var iPadChrome = IPadChromeModel()
  @State private var logCommit = LogCommitCenter()
  @State private var settingsStore = SettingsStore()
  /// The Settings window is its own scene and `navigation` is deliberately
  /// per-window (see the note above), so this scene owns a detached route
  /// state rather than borrowing a main window's. Previously the scene
  /// injected no NavigationState at all — anything in Settings that read one
  /// would have crashed on open.
  @State private var settingsNavigation = NavigationState()
  private let localStore = LocalStore.shared
  private let services = SeptenaServices.shared

  #if os(iOS)
  @UIApplicationDelegateAdaptor(SeptenaAppDelegate.self) private var appDelegate
  #else
  // macOS runs the AppKit shell as its default window; this delegate opens it
  // and owns the launch sequence (docs/SEPTENA.md, "AppKit shell on macOS").
  @NSApplicationDelegateAdaptor(SeptenaMacAppDelegate.self) private var appDelegate
  #endif

  init() {
    #if os(macOS)
    // AppKit swallows an exception raised while it handles an event, and the
    // app stays alive half-built. An exception unwound through Swift frames
    // is undefined behavior anyway. Crash with a report, as iOS does.
    UserDefaults.standard.register(defaults: ["NSApplicationCrashOnExceptions": true])
    #endif
    // Launch signpost (docs/LAUNCH_PERF.md). The stored properties above run
    // first, so `launch.localStoreOpen` lands before this milestone.
    LaunchTrace.milestone("launch.appInit")
    SeptenaLaunchMetrics.shared.start()
    // Before any sign-in can run: another account's sign-in asks first (#575).
    SeptenaAccountSwitchPrompt.install()
    // Record install/launch timestamp for store rating prompt pacing (#1813).
    RatingPromptController.shared.noteLaunch()
  }

  var body: some Scene {
    WindowGroup("Septena", id: "main") {
      SeptenaMainWindow(
        localStore: localStore,
        services: services,
        theme: theme,
        dayClock: dayClock,
        iPadChrome: iPadChrome,
        logCommit: logCommit,
        settingsStore: settingsStore
      )
    }
    #if os(macOS)
    .windowStyle(.hiddenTitleBar)
    .defaultSize(width: 980, height: 700)
    .defaultPosition(.center)
    // The classic SwiftUI window still exists — Go ▸ Classic Window opens it —
    // but macOS launches into the AppKit shell, so this scene neither presents
    // itself at launch nor gets restored on top of it.
    .defaultLaunchBehavior(.suppressed)
    .restorationBehavior(.disabled)
    #else
    .restorationBehavior(.automatic)
    #endif
    .commands { SeptenaCommandMenus() }

    #if os(macOS)
    Window("Settings", id: "septena-settings") {
      SeptenaSettingsSceneRoot(
        settingsNavigation: settingsNavigation,
        theme: theme,
        settingsStore: settingsStore,
        dayClock: dayClock,
        logCommit: logCommit,
        services: services,
        localStore: localStore
      )
    }
    .windowStyle(.hiddenTitleBar)
    .windowResizability(.contentSize)
    // Contact Support and beta feedback open in `SeptenaSupportWindow`
    // (an AppKit window), so the AppKit shell can open it too.
    #endif
  }
}

#if os(macOS)
private struct SeptenaSettingsSceneRoot: View {
  let settingsNavigation: NavigationState
  let theme: SectionTheme
  let settingsStore: SettingsStore
  let dayClock: DayClock
  let logCommit: LogCommitCenter
  let services: SeptenaServices
  let localStore: LocalStore
  private let appearance = AppearancePreferences.shared

  var body: some View {
    SeptenaSettingsView()
      // Its own scene, so it replicates the main window's chain — via the
      // same shared injector, which also gives this scene the NavigationState
      // it was previously missing.
      .septenaSharedEnvironment(navigation: settingsNavigation, theme: theme,
                                settings: settingsStore, dayClock: dayClock,
                                logCommit: logCommit, services: services)
      .modelContainer(localStore.container)
      .septenaTextSize()
      .tint(appearance.accentSwiftUIColor)
      .preferredColorScheme(appearance.preferredColorScheme)
  }
}
#endif

/// The main-window composition root. Its `NavigationState` is intentionally
/// created here, inside the WindowGroup content closure, rather than on App.
private struct SeptenaMainWindow: View {
  @State private var navigation = NavigationState()
  @State private var support = SupportCenter.shared
  /// App Store review screenshots open the plan sheet at launch
  /// (`DemoSeedMode.planReview`, debug builds only). Never true in use.
  @State private var showsPlanReview = DemoSeedMode.planReview != nil

  let localStore: LocalStore
  let services: SeptenaServices
  let theme: SectionTheme
  let dayClock: DayClock
  let iPadChrome: IPadChromeModel
  let logCommit: LogCommitCenter
  let settingsStore: SettingsStore
  private let appearance = AppearancePreferences.shared

  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    SeptenaRootView()
      .overlay { LogCommitOverlay() }
      #if os(iOS)
      .sheet(isPresented: $showsPlanReview) {
        SeptenaPlusSheet()
      }
      // Contact Support from the iPad Help menu (ADR 0054) and beta
      // feedback from the floating button (spec §11.2). Settings pushes the
      // same view as a page.
      .sheet(isPresented: $support.isPresentingSheet) {
        NavigationStack {
          SupportView(mode: support.presentedMode)
            .toolbar {
              ToolbarItem(placement: .confirmationAction) {
                Button(RegistrySupport.closeTitle) { support.isPresentingSheet = false }
                  .keyboardShortcut(.cancelAction)
              }
            }
        }
      }
      #endif
      .tint(appearance.accentSwiftUIColor)
      .preferredColorScheme(appearance.preferredColorScheme)
      // No CloudKit batch listener: Septena's settings arrive with the task
      // backend pull, and `SettingsStore` reloads itself on
      // `.septenaSettingsPulled`. Septena has no section colors to repaint.
      .onChange(of: navigation.pendingShortcut) { _, action in
        guard let action else { return }
        switch action {
        case .newTask:
          navigation.startNewTaskOnToday()
        case .today:
          navigation.path = [.filter(.today)]
        }
        navigation.pendingShortcut = nil
      }
      // Where the sender is, for support diagnostics (ids only, spec §11.3).
      .onChange(of: navigation.path, initial: true) { _, _ in publishSupportContext() }
      .onChange(of: navigation.openTaskID) { _, _ in publishSupportContext() }
      .onOpenURL { url in
        SeptenaDeepLinkRouter.handle(url, navigation: navigation, context: localStore.container.mainContext)
      }
      // Shared with Septena — see `septenaSharedEnvironment`. Adding a
      // dependency there breaks BOTH roots until each supplies it, which is
      // what stops one app launching into a missing-environment crash.
      .septenaSharedEnvironment(navigation: navigation, theme: theme,
                                settings: settingsStore, dayClock: dayClock,
                                logCommit: logCommit, services: services)
      // Septena-only chrome.
      .environment(iPadChrome)
      .modelContainer(localStore.container)
      .septenaTextSize()
      // Ungated on iPad on purpose (unlike the task-list publishers, which are
      // `#if os(macOS)`): the iPad `.focusedSceneValue` crash came from publishing
      // inside a NavigationSplitView *detail* column. This is at the WindowGroup
      // content root, above the split view, so it's safe — and iPad Septena needs
      // these window-level actions (⌘N etc.) in the shortcut HUD.
      .focusedSceneValue(\.septenaNavigationActions, navigationActions)
      .task {
        #if os(iOS)
        if let pending = SeptenaAppDelegate.consumePendingShortcut() {
          navigation.pendingShortcut = pending
        }
        if let intentAction = SeptenaDeepLinkRouter.consumePendingIntentAction() {
          SeptenaDeepLinkRouter.apply(
            intentAction,
            navigation: navigation,
            context: localStore.container.mainContext
          )
        }
        // A Home Screen quick action targets the foreground window. Updating
        // this reference when a scene activates keeps the delegate's warm path
        // aligned with that window while the underlying navigation stays local.
        SeptenaAppDelegate.navigation = navigation
        #endif

        // Shared with the macOS AppKit root — see `SeptenaLaunch`. Idempotent,
        // so it's harmless when that root already ran it.
        await SeptenaLaunch.run(settings: settingsStore)
        // No watch snapshot: it was a CloudKit record, and Septena is
        // CloudKit-free (docs/SEPTENA_BACKEND.md §9). The Septena watch needs
        // a new transport before its embed is restored (project.yml).
        #if DEBUG
        if DemoSeedMode.isOn {
          DemoSeed.populate(context: localStore.container.mainContext, today: dayClock.today)
          NotificationCenter.default.post(name: .septenaTasksChanged, object: nil)
          NotificationCenter.default.post(name: .septenaDataChanged, object: nil)
        }
        #endif
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .background {
          // Close the backend live socket and try once more to drain the
          // task outbox.
          TaskSyncEngine.shared.enterBackground()
          SharedTaskCaptureImporter.publishLinkIndex(in: localStore.container.mainContext)
        }
        if phase == .active {
          #if os(iOS)
          SeptenaAppDelegate.navigation = navigation
          #endif
          publishSupportContext()
          Task { @MainActor in
            await SeptenaLaunch.activate()
          }
        }
      }
  }

  private var navigationActions: SeptenaNavigationActions {
    SeptenaNavigationActions(
      go: { filter in navigation.go(to: .filter(filter)) },
      newTask: { navigation.requestNewTask() },
      newProject: { navigation.shouldCreateProject = true },
      newArea: { navigation.shouldCreateArea = true },
      toggleSidebar: {
        navigation.sidebarVisibility = navigation.sidebarVisibility == .detailOnly ? .all : .detailOnly
      },
      sidebarVisibility: navigation.sidebarVisibility,
      showQuickFind: { navigation.showQuickFind = true },
      showQuickAdd: { navigation.presentAddInfo() },
      showSettings: { navigation.showSettings = true },
      showKeyboardShortcuts: { navigation.showKeyboardShortcuts = true },
      canGoBack: navigation.canGoBack,
      canGoForward: navigation.canGoForward,
      goBack: { navigation.goBack(exists: routeExists) },
      goForward: { navigation.goForward(exists: routeExists) }
    )
  }

  /// This window's list and open task, for support diagnostics. The window
  /// that changed or came to the front last wins.
  private func publishSupportContext() {
    SupportContext.screen = DoStore.shared.isFullHere ? "do" : (navigation.path.last ?? .filter(.today)).id
    SupportContext.openTaskID = navigation.openTaskID
  }

  /// Back / Forward skip an area or project that was deleted since the visit.
  private func routeExists(_ route: Route) -> Bool {
    let structure = StructureCache.snapshot(in: localStore.container.mainContext)
    switch route {
    case .area(let id), .filter(.area(let id)):
      return structure.areas.contains { $0.id == id }
    case .project(let id), .filter(.project(let id)):
      return structure.projects.contains { $0.id == id }
    case .filter, .next:
      return true
    }
  }
}
