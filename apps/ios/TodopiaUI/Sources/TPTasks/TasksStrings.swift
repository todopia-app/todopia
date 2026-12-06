// Port of apps/android/feature/tasks/src/main/res/values/strings.xml: keys of the app's string catalog with their English
// text as the default. A value with a name or a number takes it as an interpolation.
import Foundation

nonisolated enum TasksStrings {
    static var title: String { String(localized: "tasks.title", defaultValue: "Tasks") }
    static var backlog: String { String(localized: "tasks.backlog.title", defaultValue: "Backlog") }
    static var trash: String { String(localized: "tasks.trash.title", defaultValue: "Trash") }
    static var more: String { String(localized: "tasks.more", defaultValue: "More") }
    static var search: String { String(localized: "tasks.search", defaultValue: "Search") }
    static var collapseAll: String { String(localized: "tasks.collapseAll", defaultValue: "Collapse all") }
    static var expandAll: String { String(localized: "tasks.expandAll", defaultValue: "Expand all") }
    static var back: String { String(localized: "tasks.back", defaultValue: "Lists") }

    // The panel's menu.
    static var groupBy: String { String(localized: "tasks.panel.groupBy", defaultValue: "Group by") }
    static var groupList: String { String(localized: "tasks.panel.group.list", defaultValue: "List") }
    static var groupPriority: String { String(localized: "tasks.panel.group.priority", defaultValue: "Priority") }
    static var groupTag: String { String(localized: "tasks.panel.group.tag", defaultValue: "Tag") }
    static var showScheduled: String { String(localized: "tasks.panel.showScheduled", defaultValue: "Show scheduled") }
    static var hideScheduled: String { String(localized: "tasks.panel.hideScheduled", defaultValue: "Hide scheduled") }
    static var showCompleted: String { String(localized: "tasks.panel.showCompleted", defaultValue: "Show completed") }
    static var hideCompleted: String { String(localized: "tasks.panel.hideCompleted", defaultValue: "Hide completed") }
    static var showCompletedSubtasks: String {
        String(localized: "tasks.panel.showCompletedSubtasks", defaultValue: "Show completed subtasks")
    }
    static var hideCompletedSubtasks: String {
        String(localized: "tasks.panel.hideCompletedSubtasks", defaultValue: "Hide completed subtasks")
    }
    static var showNotes: String { String(localized: "tasks.panel.showNotes", defaultValue: "Show notes") }
    static var hideNotes: String { String(localized: "tasks.panel.hideNotes", defaultValue: "Hide notes") }
    static var newList: String { String(localized: "tasks.panel.newList", defaultValue: "New list") }
    static var settings: String { String(localized: "tasks.panel.settings", defaultValue: "Settings") }

    // Rows.
    static var addTask: String { String(localized: "tasks.row.addTask", defaultValue: "Add task") }
    static var inboxZero: String { String(localized: "tasks.row.inboxZero", defaultValue: "Inbox zero") }
    static var untitledList: String { String(localized: "tasks.row.untitledList", defaultValue: "Untitled list") }
    static var untitledTag: String { String(localized: "tasks.row.untitledTag", defaultValue: "Untitled tag") }
    static var untitledTask: String { String(localized: "tasks.row.untitledTask", defaultValue: "Untitled task") }
    static var noTags: String { String(localized: "tasks.group.noTags", defaultValue: "No tags") }
    static var newTaskField: String { String(localized: "tasks.field.newTask", defaultValue: "New task") }
    static var newSubtaskField: String { String(localized: "tasks.field.newSubtask", defaultValue: "New subtask") }
    static var newListField: String { String(localized: "tasks.field.newList", defaultValue: "New list") }
    static var listNameHint: String { String(localized: "tasks.hint.listName", defaultValue: "List name") }

    static func completed(_ n: Int) -> String { String(localized: "tasks.row.completed", defaultValue: "Completed (\(n))") }
    static func hintInList(_ name: String) -> String {
        String(localized: "tasks.hint.inList", defaultValue: "Add a task to \(name)")
    }
    static func hintTagged(_ name: String) -> String {
        String(localized: "tasks.hint.tagged", defaultValue: "Add a task tagged #\(name)")
    }
    static var hintNoTags: String { String(localized: "tasks.hint.noTags", defaultValue: "Add a task without tags") }
    static func hintSubtask(_ parent: String) -> String {
        String(localized: "tasks.hint.subtaskOf", defaultValue: "Add a subtask to \(parent)")
    }
    static func hintPriority(_ p: Int) -> String {
        switch p {
        case 3: String(localized: "tasks.hint.high", defaultValue: "Add a high-priority task")
        case 2: String(localized: "tasks.hint.medium", defaultValue: "Add a medium-priority task")
        case 1: String(localized: "tasks.hint.low", defaultValue: "Add a low-priority task")
        default: String(localized: "tasks.hint.none", defaultValue: "Add a task without priority")
        }
    }

    static func priority(_ p: Int) -> String {
        switch p {
        case 3: String(localized: "tasks.priority.high", defaultValue: "High")
        case 2: String(localized: "tasks.priority.medium", defaultValue: "Medium")
        case 1: String(localized: "tasks.priority.low", defaultValue: "Low")
        default: String(localized: "tasks.priority.none", defaultValue: "No priority")
        }
    }

    // Menus.
    static var rename: String { String(localized: "tasks.menu.rename", defaultValue: "Rename") }
    static var complete: String { String(localized: "tasks.menu.complete", defaultValue: "Complete") }
    static var reopen: String { String(localized: "tasks.menu.reopen", defaultValue: "Reopen") }
    static var wontDo: String { String(localized: "tasks.menu.wontDo", defaultValue: "Won't do") }
    static var schedule: String { String(localized: "tasks.menu.schedule", defaultValue: "Schedule") }
    static var today: String { String(localized: "tasks.swipe.today", defaultValue: "Today") }
    static var moveTo: String { String(localized: "tasks.menu.moveTo", defaultValue: "Move to") }
    static var toBacklog: String { String(localized: "tasks.menu.toBacklog", defaultValue: "Move to backlog") }
    static var moveToList: String { String(localized: "tasks.menu.moveToList", defaultValue: "Move to list") }
    static var toNote: String { String(localized: "tasks.menu.toNote", defaultValue: "Convert to note") }
    static var toTask: String { String(localized: "tasks.menu.toTask", defaultValue: "Convert to task") }
    static var delete: String { String(localized: "tasks.menu.delete", defaultValue: "Delete") }
    static var priorityHeader: String { String(localized: "tasks.menu.priority", defaultValue: "Priority") }
    static var addSubtask: String { String(localized: "tasks.menu.addSubtask", defaultValue: "Add subtask") }
    static var makeSubtask: String { String(localized: "tasks.menu.makeSubtask", defaultValue: "Make subtask") }
    static var moveOut: String { String(localized: "tasks.menu.moveOut", defaultValue: "Move out") }
    static var moveUp: String { String(localized: "tasks.menu.moveUp", defaultValue: "Move up") }
    static var moveDown: String { String(localized: "tasks.menu.moveDown", defaultValue: "Move down") }
    static var newSublist: String { String(localized: "tasks.menu.newSublist", defaultValue: "New sublist") }
    static var colour: String { String(localized: "tasks.menu.colour", defaultValue: "Colour") }
    static var removeCover: String { String(localized: "tasks.menu.removeCover", defaultValue: "Remove cover") }
    static var topLevel: String { String(localized: "tasks.menu.topLevel", defaultValue: "Top level") }

    static func hue(_ key: String) -> String {
        switch key {
        case "blue": String(localized: "tasks.hue.blue", defaultValue: "Blue")
        case "green": String(localized: "tasks.hue.green", defaultValue: "Green")
        case "red": String(localized: "tasks.hue.red", defaultValue: "Red")
        case "orange": String(localized: "tasks.hue.orange", defaultValue: "Orange")
        case "purple": String(localized: "tasks.hue.purple", defaultValue: "Purple")
        case "pink": String(localized: "tasks.hue.pink", defaultValue: "Pink")
        case "amber": String(localized: "tasks.hue.amber", defaultValue: "Amber")
        default: String(localized: "tasks.hue.neutral", defaultValue: "Neutral")
        }
    }

    // Questions.
    static var cancel: String { String(localized: "tasks.confirm.cancel", defaultValue: "Cancel") }
    static func deleteListTitle(_ name: String) -> String {
        String(localized: "tasks.confirm.deleteList", defaultValue: "Delete “\(name)”?")
    }
    static func deleteListBody(lists: Int, tasks: Int) -> String {
        String(
            localized: "tasks.confirm.deleteListBody",
            defaultValue: "It holds \(lists) lists and \(tasks) tasks. They go to the Trash for 30 days."
        )
    }
    static var deleteRepeatTitle: String {
        String(localized: "tasks.confirm.deleteRepeat", defaultValue: "Delete repeating task")
    }
    static var onlyThis: String { String(localized: "tasks.confirm.onlyThis", defaultValue: "Only this") }
    static var allFuture: String { String(localized: "tasks.confirm.allFuture", defaultValue: "All future") }
    static var allUnfinished: String { String(localized: "tasks.confirm.allUnfinished", defaultValue: "All unfinished") }

    // Backlog and trash.
    static var backlogEmpty: String { String(localized: "tasks.backlog.empty", defaultValue: "The backlog is empty") }
    static var backlogEmptyHint: String {
        String(localized: "tasks.backlog.emptyHint", defaultValue: "Tasks for someday wait here, out of your lists.")
    }
    static var trashEmpty: String { String(localized: "tasks.trash.empty", defaultValue: "The trash is empty") }
    static var trashEmptyHint: String {
        String(localized: "tasks.trash.emptyHint", defaultValue: "Deleted lists, tasks and tags stay here for 30 days.")
    }
    static var restore: String { String(localized: "tasks.trash.restore", defaultValue: "Restore") }
    static var deleteForever: String { String(localized: "tasks.trash.deleteForever", defaultValue: "Delete forever") }
    static var emptyTrash: String { String(localized: "tasks.trash.emptyAction", defaultValue: "Empty trash") }
    static var purgeTitle: String { String(localized: "tasks.trash.purgeTitle", defaultValue: "Delete forever?") }
    static func purgeBody(_ title: String) -> String {
        String(localized: "tasks.trash.purgeBody", defaultValue: "\(title) will be deleted. This cannot be undone.")
    }
    static var purgeNested: String {
        String(localized: "tasks.trash.purgeNested", defaultValue: "What was deleted from it before goes too.")
    }
    static var emptyTitle: String { String(localized: "tasks.trash.emptyTitle", defaultValue: "Empty trash?") }
    static func emptyBody(_ n: Int) -> String {
        String(localized: "tasks.trash.emptyBody", defaultValue: "\(n) items will be deleted. This cannot be undone.")
    }
    static func quoted(_ name: String) -> String { "“\(name)”" }
    static func trashList(_ name: String) -> String { String(localized: "tasks.trash.list", defaultValue: "List “\(name)”") }
    static func trashTag(_ name: String) -> String { String(localized: "tasks.trash.tag", defaultValue: "Tag “\(name)”") }
    static var trashUntitledTag: String { String(localized: "tasks.trash.untitledTag", defaultValue: "Untitled tag") }
    static func and(_ a: String, _ b: String) -> String { String(localized: "tasks.trash.and", defaultValue: "\(a) and \(b)") }
    static func andThree(_ a: String, _ b: String, _ c: String) -> String {
        String(localized: "tasks.trash.andThree", defaultValue: "\(a), \(b) and \(c)")
    }
    static func nSubtasks(_ n: Int) -> String {
        n == 1 ? String(localized: "tasks.trash.oneSubtask", defaultValue: "1 subtask")
            : String(localized: "tasks.trash.nSubtasks", defaultValue: "\(n) subtasks")
    }
    static func nTasks(_ n: Int) -> String {
        n == 1 ? String(localized: "tasks.trash.oneTask", defaultValue: "1 task")
            : String(localized: "tasks.trash.nTasks", defaultValue: "\(n) tasks")
    }
    static func nLists(_ n: Int) -> String {
        n == 1 ? String(localized: "tasks.trash.oneList", defaultValue: "1 list")
            : String(localized: "tasks.trash.nLists", defaultValue: "\(n) lists")
    }
    static func deletedAgo(_ days: Int) -> String {
        switch days {
        case 0: String(localized: "tasks.trash.deletedToday", defaultValue: "Deleted today")
        case 1: String(localized: "tasks.trash.deletedYesterday", defaultValue: "Deleted yesterday")
        default: String(localized: "tasks.trash.deletedDaysAgo", defaultValue: "Deleted \(days) days ago")
        }
    }
    static func daysLeft(_ n: Int) -> String {
        switch n {
        case 0: String(localized: "tasks.trash.forGood", defaultValue: "Deleted for good soon")
        case 1: String(localized: "tasks.trash.oneDayLeft", defaultValue: "1 day left")
        default: String(localized: "tasks.trash.daysLeft", defaultValue: "\(n) days left")
        }
    }
    static func nested(_ container: String) -> String {
        String(localized: "tasks.trash.nested", defaultValue: "In \(container), which is in the trash")
    }
}
