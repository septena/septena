import SwiftUI
import WidgetKit

@main
struct SeptaskWidgetsBundle: WidgetBundle {
  var body: some Widget {
    SeptaskTasksWidget()
    SeptaskTodayProgressWidget()
    #if os(iOS)
    SeptaskDoActivity()
    #endif
  }
}
