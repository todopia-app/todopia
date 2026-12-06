// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/Rows.kt
// The row types of web/src/lib/model/sidebar.ts. The Kotlin file's own `Hue` and `hueOf` duplicate `list/Hue.kt`; here
// the sidebar uses TPModel's one `Hue` (List/Hue.swift), the same eight values and the same reading of "" and unknown
// colours.

public enum GroupBy: String, Sendable, CaseIterable {
    case list
    case priority
    case tag

    /// The stored value.
    public var stored: String { rawValue }
}

/// The sidebar's panel: the lists, or the backlog (the same tree over the backlog tasks).
public enum SidebarMode: Sendable, Hashable {
    case lists
    case backlog
}

/// Collapse key of a priority group: `p<n>`.
public func priorityKey(_ priority: Int) -> String { "p\(priority)" }

/// Collapse key of a Tag-mode group: `t:<tagId>`, or `t:none` for "No tags".
public func tagGroupKey(_ tagId: String?) -> String { tagId.map { "t:\($0)" } ?? "t:none" }

/// What a group row stands for: a priority (Priority mode) or a tag, nil = "No tags" (Tag mode). Kotlin's `Group`:
/// SwiftUI has a `Group` of its own.
public enum SidebarGroup: Hashable, Sendable {
    case byPriority(Int)
    case byTag(String?)
}

/// What an "+ Add task" row and a task draft stand for: a list (List mode), a priority group or a tag group.
public enum AddTarget: Hashable, Sendable {
    case byList(String)
    case byPriority(Int)
    case byTag(String?)

    /// The collapse key of the group it belongs to: the list id, `p<n>` or `t:<tagId>` / `t:none`.
    public var key: String {
        switch self {
        case let .byList(id): id
        case let .byPriority(p): priorityKey(p)
        case let .byTag(id): tagGroupKey(id)
        }
    }
}

/// An inline input: a new list, a new task in a group (at a list's top, or replacing its add row) or a subtask.
public enum Draft: Hashable, Sendable {
    /// "New list" at the position the list will take under `parentId` (nil = top level).
    case newList(parentId: String?)

    /// "New task" in a group, replacing its add row; `top`: right after the list's row (the list row's "+").
    case newTask(AddTarget, top: Bool = false)

    /// "New subtask" under `parentId` (List mode, after its subtasks; none when the task has no row).
    case newSubtask(parentId: String)
}

/// A list. `openCount`: its to-dos (the badge: tasks only); `topCount`: its open top-level rows, notes included (what a
/// drop index counts).
public struct ListRow: Hashable, Sendable {
    public let key: String
    public let id: String
    public let depth: Int
    public let inbox: Bool
    public let collapsed: Bool
    public let openCount: Int
    public let topCount: Int
    public let hue: Hue

    public init(
        key: String, id: String, depth: Int, inbox: Bool, collapsed: Bool, openCount: Int, topCount: Int, hue: Hue
    ) {
        self.key = key
        self.id = id
        self.depth = depth
        self.inbox = inbox
        self.collapsed = collapsed
        self.openCount = openCount
        self.topCount = topCount
        self.hue = hue
    }
}

public struct GroupRow: Hashable, Sendable {
    public let key: String
    public let group: SidebarGroup
    public let collapsed: Bool
    public let openCount: Int

    public init(key: String, group: SidebarGroup, collapsed: Bool, openCount: Int) {
        self.key = key
        self.group = group
        self.collapsed = collapsed
        self.openCount = openCount
    }
}

/// A task row. `parent` is the row's section: the list id (List mode, subtasks too), `p<n>` (Priority mode) or the tag
/// group key `t:<tagId>` / `t:none` (Tag mode). `depth` is the list's depth plus the subtask level (List mode), 1 in the
/// flat modes. `hasChildren`: the task has children shown under it, whether or not it is `collapsed` (List mode only).
/// Keys: `t:<id>` (List and Priority mode), `<tag group key>:<id>` (Tag mode, where a task with two tags has two rows).
/// `note`: a note (a row, never done, in no count). `done` means closed: done or won't do, out of the open rows and
/// counts, in "Completed"; `wontDo` marks a won't-do row (with `done`).
public struct TaskRow: Hashable, Sendable {
    public let key: String
    public let id: String
    public let depth: Int
    public let parent: String
    public let done: Bool
    public let lingering: Bool
    public let hasChildren: Bool
    public var collapsed: Bool
    public let note: Bool
    public let wontDo: Bool

    public init(
        key: String,
        id: String,
        depth: Int,
        parent: String,
        done: Bool,
        lingering: Bool,
        hasChildren: Bool,
        collapsed: Bool,
        note: Bool = false,
        wontDo: Bool = false
    ) {
        self.key = key
        self.id = id
        self.depth = depth
        self.parent = parent
        self.done = done
        self.lingering = lingering
        self.hasChildren = hasChildren
        self.collapsed = collapsed
        self.note = note
        self.wontDo = wontDo
    }
}

/// "Completed (N)" of a list.
public struct DoneToggleRow: Hashable, Sendable {
    public let key: String
    public let listId: String
    public let depth: Int
    public let count: Int
    public let open: Bool

    public init(key: String, listId: String, depth: Int, count: Int, open: Bool) {
        self.key = key
        self.listId = listId
        self.depth = depth
        self.count = count
        self.open = open
    }
}

public struct ListDraftRow: Hashable, Sendable {
    public let key: String
    public let parentId: String?
    public let depth: Int

    public init(key: String, parentId: String?, depth: Int) {
        self.key = key
        self.parentId = parentId
        self.depth = depth
    }
}

/// "+ Add task" at the end of an expanded group's open tasks; `empty`: the group has no open task.
public struct AddTaskRow: Hashable, Sendable {
    public let key: String
    public let group: AddTarget
    public let depth: Int
    public let empty: Bool

    public init(key: String, group: AddTarget, depth: Int, empty: Bool) {
        self.key = key
        self.group = group
        self.depth = depth
        self.empty = empty
    }
}

public struct TaskDraftRow: Hashable, Sendable {
    public let key: String
    public let group: AddTarget
    public let depth: Int

    public init(key: String, group: AddTarget, depth: Int) {
        self.key = key
        self.group = group
        self.depth = depth
    }
}

public struct SubtaskDraftRow: Hashable, Sendable {
    public let key: String
    public let parentId: String
    public let depth: Int

    public init(key: String, parentId: String, depth: Int) {
        self.key = key
        self.parentId = parentId
        self.depth = depth
    }
}

/// A row of the sidebar's flat row list (Kotlin's sealed `Row`; TPSync has a `Row` of its own); `key` is unique among the
/// rows of one list.
public enum SidebarRow: Hashable, Sendable, Identifiable {
    case list(ListRow)
    case group(GroupRow)
    case task(TaskRow)
    case doneToggle(DoneToggleRow)
    case listDraft(ListDraftRow)
    case addTask(AddTaskRow)
    case taskDraft(TaskDraftRow)
    case subtaskDraft(SubtaskDraftRow)
    case newList

    public var key: String {
        switch self {
        case let .list(r): r.key
        case let .group(r): r.key
        case let .task(r): r.key
        case let .doneToggle(r): r.key
        case let .listDraft(r): r.key
        case let .addTask(r): r.key
        case let .taskDraft(r): r.key
        case let .subtaskDraft(r): r.key
        case .newList: "new-list"
        }
    }

    public var id: String { key }

    public var asList: ListRow? {
        if case let .list(r) = self { return r }
        return nil
    }

    public var asGroup: GroupRow? {
        if case let .group(r) = self { return r }
        return nil
    }

    public var asTask: TaskRow? {
        if case let .task(r) = self { return r }
        return nil
    }

    public var asDoneToggle: DoneToggleRow? {
        if case let .doneToggle(r) = self { return r }
        return nil
    }

    public var asListDraft: ListDraftRow? {
        if case let .listDraft(r) = self { return r }
        return nil
    }

    public var asAddTask: AddTaskRow? {
        if case let .addTask(r) = self { return r }
        return nil
    }

    public var asTaskDraft: TaskDraftRow? {
        if case let .taskDraft(r) = self { return r }
        return nil
    }

    public var asSubtaskDraft: SubtaskDraftRow? {
        if case let .subtaskDraft(r) = self { return r }
        return nil
    }
}
