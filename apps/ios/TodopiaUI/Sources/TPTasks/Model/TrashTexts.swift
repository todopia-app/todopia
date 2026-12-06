// The texts of a trash entry (apps/android/feature/tasks/.../TrashScreen.kt `entryTitle`, `entryMeta`), from its data.
import TPModel

/// `List “Work”, 2 lists and 12 tasks`, `“Buy milk” and 3 subtasks`, `Tag “urgent”` (an empty name reads Untitled ...).
func entryTitle(_ e: TrashEntry) -> String {
    let quoted = e.name.isEmpty ? nil : TasksStrings.quoted(e.name)
    switch e.root.kind {
    case .tag:
        return e.name.isEmpty ? TasksStrings.trashUntitledTag : TasksStrings.trashTag(e.name)
    case .task:
        let base = quoted ?? TasksStrings.untitledTask
        return e.subTasks > 0 ? TasksStrings.and(base, TasksStrings.nSubtasks(e.subTasks)) : base
    case .list:
        let base = e.name.isEmpty ? TasksStrings.untitledList : TasksStrings.trashList(e.name)
        let lists = e.subLists > 0 ? TasksStrings.nLists(e.subLists) : nil
        let tasks = e.subTasks > 0 ? TasksStrings.nTasks(e.subTasks) : nil
        switch (lists, tasks) {
        case let (l?, t?): return TasksStrings.andThree(base, l, t)
        case let (l?, nil): return TasksStrings.and(base, l)
        case let (nil, t?): return TasksStrings.and(base, t)
        case (nil, nil): return base
        }
    }
}

/// "Deleted 3 days ago · 27 days left", or "… · In “Work”, which is in the trash" for a nested entry.
func entryMeta(_ e: TrashEntry) -> String {
    let tail: String = if let b = e.blockedBy {
        TasksStrings.nested(
            b.name.isEmpty ? (b.isList ? TasksStrings.untitledList : TasksStrings.untitledTask) : TasksStrings.quoted(b.name)
        )
    } else {
        TasksStrings.daysLeft(e.daysLeft)
    }
    return "\(TasksStrings.deletedAgo(e.daysAgo)) · \(tail)"
}
