import AppIntents
import SwiftUI
import WidgetKit

// Controls (docs/WIDGETS_V2_SPEC.md §8.3): Quick Add, Today and Do, for
// Control Center, the Lock Screen, the Action button and the Mac menu bar.
// Titles and icons come from `RegistryWidgets.controls`. Each intent opens the
// app on a `septask://` link (`TasksWidgetDeepLink`), so it runs in the
// extension and needs no app-target file.

// MARK: - Intents

struct OpenQuickAddControlIntent: AppIntent {
  static var title: LocalizedStringResource = "Quick Add"
  static var description = IntentDescription("Opens Quick Entry in Septena.")
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(TasksWidgetDeepLink.quickAdd.url))
  }
}

struct OpenTodayControlIntent: AppIntent {
  static var title: LocalizedStringResource = "Today"
  static var description = IntentDescription("Opens Today in Septena.")
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult & OpensIntent {
    .result(opensIntent: OpenURLIntent(TasksWidgetDeepLink.list(id: TasksWidgetListSummary.todayID).url))
  }
}

struct OpenDoControlIntent: AppIntent {
  static var title: LocalizedStringResource = "Do"
  static var description = IntentDescription("Opens the Do screen in Septena, or Today when nothing is in Do.")
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult & OpensIntent {
    let isDoing = TasksWidgetSnapshotStore.load()?.doing != nil
    let link: TasksWidgetDeepLink = isDoing ? .doScreen : .list(id: TasksWidgetListSummary.todayID)
    return .result(opensIntent: OpenURLIntent(link.url))
  }
}

// MARK: - Controls

private func resource(_ text: String) -> LocalizedStringResource {
  LocalizedStringResource(String.LocalizationValue(text))
}

struct SeptenaQuickAddControl: ControlWidget {
  static let kind = "SeptenaQuickAddControl"

  var body: some ControlWidgetConfiguration {
    let control = RegistryWidgets.control(.quickAdd)
    return StaticControlConfiguration(kind: Self.kind) {
      ControlWidgetButton(action: OpenQuickAddControlIntent()) {
        Label(control.title, systemImage: control.sfSymbol)
      }
    }
    .displayName(resource(control.title))
    .description(resource(RegistryWidgets.kind(.quickAdd).detail))
  }
}

struct SeptenaTodayControl: ControlWidget {
  static let kind = "SeptenaTodayControl"

  var body: some ControlWidgetConfiguration {
    let control = RegistryWidgets.control(.today)
    return StaticControlConfiguration(kind: Self.kind) {
      ControlWidgetButton(action: OpenTodayControlIntent()) {
        Label(control.title, systemImage: control.sfSymbol)
      }
    }
    .displayName(resource(control.title))
  }
}

/// The Do control's label shows the title of the Do that is open.
struct SeptenaDoControl: ControlWidget {
  static let kind = "SeptenaDoControl"

  struct Value: Sendable {
    var title: String?
  }

  struct Provider: ControlValueProvider {
    var previewValue: Value { Value(title: nil) }

    func currentValue() async throws -> Value {
      Value(title: TasksWidgetSnapshotStore.load()?.doing?.title)
    }
  }

  var body: some ControlWidgetConfiguration {
    let control = RegistryWidgets.control(.do)
    return StaticControlConfiguration(kind: Self.kind, provider: Provider()) { value in
      ControlWidgetButton(action: OpenDoControlIntent()) {
        Label(value.title ?? control.title, systemImage: control.sfSymbol)
      }
    }
    .displayName(resource(control.title))
    .description(resource(RegistryWidgets.kind(.do).detail))
  }
}
