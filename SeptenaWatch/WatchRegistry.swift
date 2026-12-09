import SwiftUI

// The watch draws from the registry like every other platform: list names,
// icons, order and empty text (`destinations.json`), action titles, icons and
// swipe slots (`actions.json` `swipeActions.watch`), and the phone's settings
// that `settings.json` marks `watchos` (`WatchStore.adoptSettings`). This file
// only binds registry ids to watch routes and store verbs.

enum WatchRegistry {
  static func destination(_ id: RegistryDestinationID) -> RegistryDestination {
    RegistryDestinations.byId[id]!
  }

  /// The sidebar lists of one section (`top` or `bottom`), in registry order,
  /// that the watch can open.
  static func sidebar(_ section: String) -> [RegistryDestination] {
    var out: [RegistryDestination] = []
    for d in RegistryDestinations.all where d.sidebarSection == section {
      guard d.visibility == "always" || d.visibility == "whenNonEmpty" else { continue }
      guard route(for: d.id) != nil else { continue }
      out.append(d)
    }
    return out
  }

  static func route(for id: RegistryDestinationID) -> WatchRoute? {
    switch id {
    case .today: return .today
    case .review: return .review
    case .upcoming: return .upcoming
    case .repeating: return .repeating
    case .anytime: return .anytime
    case .logbook: return .logbook
    case .starred: return .starred
    default: return nil
    }
  }

  static let areaSymbol = RegistryIcons.sfSymbol(for: "place.area")
  static let projectSymbol = RegistryIcons.sfSymbol(for: "place.project")

  // MARK: Actions

  static func title(_ id: RegistryActionID, _ variant: String? = nil) -> String {
    if let variant, let t = RegistryActions.alternateTitles[id]?[variant] { return t }
    return RegistryActions.titles[id] ?? id.rawValue
  }

  static func symbol(_ id: RegistryActionID) -> String {
    RegistryActions.sfSymbols[id] ?? "circle"
  }
}

/// One swipe button from a registry action id. `onToday` picks the Today
/// toggle's direction: Remove from Today on Today, Today elsewhere.
struct WatchSwipeButton: View {
  let action: RegistryActionID
  let task: WatchTask
  let onToday: Bool
  private var store: WatchStore { .shared }

  var body: some View {
    switch action {
    case .taskToggleComplete:
      Button { store.complete(task) } label: {
        Label(WatchRegistry.title(action, "shortTitle"), systemImage: WatchRegistry.symbol(action))
      }
      .tint(.green)
    case .taskTomorrow:
      Button { store.tomorrow(task) } label: {
        Label(WatchRegistry.title(action), systemImage: WatchRegistry.symbol(action))
      }
      .tint(.orange)
    case .taskToggleToday where onToday:
      Button { store.removeFromToday(task) } label: {
        Label(WatchRegistry.title(action, "removeTitle"), systemImage: RegistryIcons.sfSymbol(for: "action.today_remove"))
      }
      .tint(.gray)
    case .taskToggleToday:
      Button { store.moveToToday(task) } label: {
        Label(WatchRegistry.title(action, "shortTitle"), systemImage: WatchRegistry.symbol(action))
      }
      .tint(.yellow)
    default:
      // An action the watch has no verb for yet draws nothing.
      EmptyView()
    }
  }
}

extension View {
  /// The registry's watch swipe slots on a task row: `today` for rows on
  /// Today, else `list`.
  func watchSwipes(_ task: WatchTask, onToday: Bool) -> some View {
    let leading = onToday ? RegistryActions.watchSwipeTodayLeading : RegistryActions.watchSwipeListLeading
    let trailing = onToday ? RegistryActions.watchSwipeTodayTrailing : RegistryActions.watchSwipeListTrailing
    return self
      .swipeActions(edge: .leading, allowsFullSwipe: true) {
        ForEach(leading, id: \.self) { WatchSwipeButton(action: $0, task: task, onToday: onToday) }
      }
      .swipeActions(edge: .trailing, allowsFullSwipe: !onToday) {
        ForEach(trailing, id: \.self) { WatchSwipeButton(action: $0, task: task, onToday: onToday) }
      }
  }
}
