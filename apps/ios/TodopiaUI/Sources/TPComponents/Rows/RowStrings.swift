// The words of the shared rows (apps/android/components/src/main/res/values/strings.xml): keys of the app's string
// catalog with their English text as the default.
import Foundation

nonisolated enum RowStrings {
    static var untitledTask: String { String(localized: "row.task.untitled", defaultValue: "Untitled task") }
    static var untitledList: String { String(localized: "row.list.untitled", defaultValue: "Untitled list") }
    static var note: String { String(localized: "row.task.note", defaultValue: "Note") }
    static var wontDo: String { String(localized: "row.task.wontDo", defaultValue: "Won't do") }
    static var completed: String { String(localized: "row.task.completed", defaultValue: "Completed") }
    static var repeats: String { String(localized: "row.task.repeats", defaultValue: "Repeats") }
    static var hasAttachments: String {
        String(localized: "row.task.attachments", defaultValue: "Has attachments")
    }
    static var backlog: String { String(localized: "row.task.backlog", defaultValue: "Backlog") }
    static var complete: String { String(localized: "row.action.complete", defaultValue: "Complete") }
    static var reopen: String { String(localized: "row.action.reopen", defaultValue: "Reopen") }
    static var expand: String { String(localized: "row.action.expand", defaultValue: "Expand") }
    static var collapse: String { String(localized: "row.action.collapse", defaultValue: "Collapse") }
    static var expanded: String { String(localized: "row.state.expanded", defaultValue: "Expanded") }
    static var collapsed: String { String(localized: "row.state.collapsed", defaultValue: "Collapsed") }
    static var addTask: String { String(localized: "row.list.addTask", defaultValue: "Add task") }
    static var more: String { String(localized: "row.more", defaultValue: "More") }

    static func subtasks(done: Int, total: Int) -> String {
        String(localized: "row.task.subtasks", defaultValue: "\(done) of \(total) subtasks done")
    }

    static func openCount(_ n: Int) -> String {
        String(localized: "row.list.openCount", defaultValue: "\(n) open tasks")
    }
}
