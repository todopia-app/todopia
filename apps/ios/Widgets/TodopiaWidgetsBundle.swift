// The widget extension's entry point: the widgets, the control and their App Intents live in TodopiaUI's TPWidgetsUI
// (ADR 0047 §8); this target only lists them.
import AppIntents
import SwiftUI
import TPWidgetsUI
import WidgetKit

@main
struct TodopiaWidgetsBundle: WidgetBundle {
    var body: some Widget {
        CalendarWidget()
        AgendaWidget()
        QuickAddWidget()
        if #available(iOS 18.0, *) {
            NewTaskControl()
        }
    }
}
