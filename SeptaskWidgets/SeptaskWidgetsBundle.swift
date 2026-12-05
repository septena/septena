import SwiftUI
import WidgetKit

@main
struct SeptaskWidgetsBundle: WidgetBundle {
  var body: some Widget {
    SeptaskTasksWidget()
    SeptaskTodayProgressWidget()
    SeptaskQuickAddWidget()
    SeptaskDoWidget()
    SeptaskQuickAddControl()
    SeptaskTodayControl()
    SeptaskDoControl()
    #if os(iOS)
    SeptaskDoActivity()
    #endif
  }
}
