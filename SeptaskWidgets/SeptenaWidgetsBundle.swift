import SwiftUI
import WidgetKit

@main
struct SeptenaWidgetsBundle: WidgetBundle {
  var body: some Widget {
    SeptenaTasksWidget()
    SeptenaTodayProgressWidget()
    SeptenaQuickAddWidget()
    SeptenaDoWidget()
    SeptenaQuickAddControl()
    SeptenaTodayControl()
    SeptenaDoControl()
    #if os(iOS)
    SeptenaDoActivity()
    #endif
  }
}
