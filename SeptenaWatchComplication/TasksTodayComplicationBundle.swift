import WidgetKit
import SwiftUI

@main
struct TasksTodayComplicationBundle: WidgetBundle {
  var body: some Widget {
    TasksTodayProgressComplication()
    TasksTodayRelevanceComplication()
    SeptenaSymbolComplication()
    SeptenaWatchQuickAddControl()
    SeptenaWatchTodayControl()
  }
}
