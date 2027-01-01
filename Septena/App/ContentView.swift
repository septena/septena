import SwiftUI

struct ContentView: View {
  @Environment(NavigationState.self) private var nav
  @Environment(SectionTheme.self) private var theme

  #if os(iOS)
  @Environment(\.usesPushNavigation) private var usesPushNavigation
  #endif

  var body: some View {
    @Bindable var nav = nav
    layout(path: $nav.path)
      .tint(AppearancePreferences.shared.accentSwiftUIColor)
  }

  @ViewBuilder
  private func layout(path: Binding<[Route]>) -> some View {
    #if os(macOS)
    splitLayout(path: path)
    #else
    if usesPushNavigation {
      splitLayout(path: path)
    } else {
      stackLayout(path: path)
    }
    #endif
  }

  // iPhone / compact: sidebar IS the root, routes push onto the stack.
  // The app is conceptually flat (selectRoute replaces the path rather
  // than appending), so stack depth is always 1 — the back chevron iOS
  // renders is simply "return to sidebar".
  private func stackLayout(path: Binding<[Route]>) -> some View {
    NavigationStack(path: path) {
      SidebarRootView()
        .navigationDestination(for: Route.self) {
          destination(for: $0)
            .environment(\.isInPushedDetail, true)
        }
    }
  }

  // iPad regular / macOS: two-column. Sidebar stays put, detail swaps.
  //
  // The app is conceptually flat — sidebar selection always sets
  // `nav.path = [route]` (single element, never pushed onto). So instead of
  // a NavigationStack(path:) that animates a pop+push on every click, the
  // detail pane just renders the current route directly. `.id(route)` keeps
  // each project/area as its own fresh view instance.
  private func splitLayout(path: Binding<[Route]>) -> some View {
    @Bindable var nav = nav
    let route = nav.path.last ?? .filter(.today)
    return NavigationSplitView(columnVisibility: $nav.sidebarVisibility) {
      SidebarRootView()
    } detail: {
      // Per-route `.id` is applied inside `destination(for:)` only for
      // `.project`/`.area` so `.filter` swaps reuse `TaskListView` in place.
      destination(for: route)
    }
    // A task manager needs its sidebar to reserve real layout space: opening
    // it should push the list/detail across, rather than floating over and
    // obscuring active work. This is the standard balanced split-view behavior.
    .navigationSplitViewStyle(.balanced)
    .iPadReportsNavDepth(id: "tasks", atRoot: true)
    // Split surfaces always show a detail pane, so the sidebar must always
    // have a row selected — seed Today when the path is still empty (launch,
    // or compact → regular resize) and never let it clear back to none.
    .onAppear { ensureSplitTasksSelection() }
    .onChange(of: nav.path) { _, newPath in
      if newPath.isEmpty { nav.path = [.filter(.today)] }
    }
  }

  /// Keep `nav.path` aligned with the detail fallback on iPad regular / macOS.
  private func ensureSplitTasksSelection() {
    if nav.path.isEmpty { nav.path = [.filter(.today)] }
  }

  // Per-route .id is applied INSIDE destination(for:) — TaskListView is
  // intentionally reused across filter swaps (sub-second snap; resets its
  // own session state via .onChange(of: filter)), while Project / Area
  // detail use their entity ids so navigating between two projects gives
  // a fresh view with fresh state.
  @ViewBuilder
  private func destination(for route: Route) -> some View {
    switch route {
    case .filter(let f):  TaskListView(filter: f)
    case .next:
      // Septena has no Next page (removed 2026-11-19). Nothing routes here;
      // a stray `.next` lands on Today rather than an empty pane.
      TaskListView(filter: .today)
    case .project(let id): ProjectRouteDestination(id: id).id(route.id)
    case .area(let id):    AreaRouteDestination(id: id).id(route.id)
  }
}

/// Resolve an ID route from the live structure cache (`StructureCache`). Routes
/// intentionally do not carry record snapshots: a rename, move, or cross-app
/// sync posts `.septenaStructureChanged` and refreshes the open detail in place,
/// while avoiding a fresh SwiftData `@Query` fetch on every navigation push.
private struct ProjectRouteDestination: View {
  let id: String
  @State private var project: Project?

  init(id: String) {
    self.id = id
    _project = State(initialValue: StructureCache.project(id: id))
  }

  var body: some View {
    Group {
      if let project {
        ProjectDetailView(project: project)
      } else {
        ContentUnavailableView(RegistryTaskChrome.unavailableProjectTitle,
                               systemImage: RegistryIcons.sfSymbol(for: "place.project"),
                               description: Text(RegistryTaskChrome.unavailableProjectDetail))
      }
    }
    .onReceive(NotificationCenter.default.publisher(for: .septenaStructureChanged)) { _ in
      project = StructureCache.project(id: id)
    }
    .onReceive(NotificationCenter.default.publisher(for: .septenaDataChanged)) { _ in
      project = StructureCache.project(id: id)
    }
  }
}

private struct AreaRouteDestination: View {
  let id: String
  @State private var area: Area?

  init(id: String) {
    self.id = id
    _area = State(initialValue: StructureCache.area(id: id))
  }

  var body: some View {
    Group {
      if let area {
        AreaDetailView(area: area)
      } else {
        ContentUnavailableView(RegistryTaskChrome.unavailableAreaTitle,
                               systemImage: RegistryIcons.sfSymbol(for: "place.area"),
                               description: Text(RegistryTaskChrome.unavailableAreaDetail))
      }
    }
    .onReceive(NotificationCenter.default.publisher(for: .septenaStructureChanged)) { _ in
      area = StructureCache.area(id: id)
    }
    .onReceive(NotificationCenter.default.publisher(for: .septenaDataChanged)) { _ in
      area = StructureCache.area(id: id)
    }
  }
}
}
