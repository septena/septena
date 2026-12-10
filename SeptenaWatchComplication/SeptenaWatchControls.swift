import AppIntents
import SwiftUI
import WidgetKit

// The watch controls (docs/WIDGETS_V2_SPEC.md §8.3, watchOS 26): Quick Add
// and Today, for Control Center and the Action button. No Do control: the
// watch has no Do yet (DO_SPEC §7). Titles and icons come from
// `RegistryWidgets.controls`. Each intent opens the watch app on a
// deep link (`TasksWidgetDeepLink`); `TodayView` routes it.

// MARK: - Intents

// AppIntents reads an intent's title at build time, so it is a literal. Each
// equals its control's title (`RegistryWidgets.control(_:).title`). The
// intents are not discoverable: people see the control's name and
// description, which come from the registry below.

struct OpenWatchQuickAddIntent: AppIntent {
  static var title: LocalizedStringResource = "Quick Add"
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(TasksWidgetDeepLink.quickAdd.url))
  }
}

struct OpenWatchTodayIntent: AppIntent {
  static var title: LocalizedStringResource = "Today"
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(TasksWidgetDeepLink.list(id: TasksWidgetListSummary.todayID).url))
  }
}

// MARK: - Controls

private func resource(_ text: String) -> LocalizedStringResource {
  LocalizedStringResource(String.LocalizationValue(text))
}

struct SeptenaWatchQuickAddControl: ControlWidget {
  static let kind = "SeptenaWatchQuickAddControl"

  var body: some ControlWidgetConfiguration {
    let control = RegistryWidgets.control(.quickAdd)
    return StaticControlConfiguration(kind: Self.kind) {
      ControlWidgetButton(action: OpenWatchQuickAddIntent()) {
        Label(control.title, systemImage: control.sfSymbol)
      }
    }
    .displayName(resource(control.title))
    .description(resource(RegistryWidgets.kind(.quickAdd).detail))
  }
}

struct SeptenaWatchTodayControl: ControlWidget {
  static let kind = "SeptenaWatchTodayControl"

  var body: some ControlWidgetConfiguration {
    let control = RegistryWidgets.control(.today)
    return StaticControlConfiguration(kind: Self.kind) {
      ControlWidgetButton(action: OpenWatchTodayIntent()) {
        Label(control.title, systemImage: control.sfSymbol)
      }
    }
    .displayName(resource(control.title))
  }
}
