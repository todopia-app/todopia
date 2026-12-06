// Port of apps/android/feature/search/src/main/res/values/strings.xml: keys of the app's string catalog with their
// English text as the default.
import Foundation

nonisolated enum SearchStrings {
    static var field: String { String(localized: "search.field", defaultValue: "Search") }
    static var placeholder: String { String(localized: "search.placeholder", defaultValue: "Search tasks or #tag") }
    static var hint: String {
        String(localized: "search.hint", defaultValue: "Search titles and descriptions; #tag narrows to a tag.")
    }
    static var close: String { String(localized: "search.close", defaultValue: "Close") }
    static var results: String { String(localized: "search.results", defaultValue: "Results") }
    static var untitledList: String { String(localized: "search.untitledList", defaultValue: "Untitled list") }
    static var untitledTask: String { String(localized: "search.untitledTask", defaultValue: "Untitled task") }
    static func noTag(_ token: String) -> String {
        String(localized: "search.noTag", defaultValue: "No tag matches #\(token)")
    }
    static func noTasks(_ query: String) -> String {
        String(localized: "search.noTasks", defaultValue: "No tasks match “\(query)”")
    }
    static func completed(_ n: Int) -> String { String(localized: "search.completed", defaultValue: "Completed (\(n))") }
    static func more(_ n: Int) -> String {
        String(localized: "search.more", defaultValue: "\(n) more — refine the search")
    }
    static func inParent(_ title: String) -> String { String(localized: "search.inParent", defaultValue: "in \(title)") }
    static func doneOn(_ day: String) -> String { String(localized: "search.doneOn", defaultValue: "Done \(day)") }
    static func wontDoOn(_ day: String) -> String { String(localized: "search.wontDoOn", defaultValue: "Won't do \(day)") }
}
