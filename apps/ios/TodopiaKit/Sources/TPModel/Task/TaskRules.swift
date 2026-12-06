// Port of apps/android/model/src/main/kotlin/com/todopia/model/task/TaskRules.kt
// web/src/lib/model/task.ts: the text and key rules (cleanTitle, fitsDescription, endSortKey, startSortKey), and the
// tree rules (taskDepth, taskSubtreeHeight, canNest).
import TPProto
import TPCore

/// 0 none, 1 low, 2 medium, 3 high.
public enum Priority {
    public static let none = 0
    public static let low = 1
    public static let medium = 2
    public static let high = 3

    public static func isValid(_ p: Int) -> Bool { (none...high).contains(p) }
}

/// The deepest a task (or a list) may sit: depth(parent) + height(subtree) at most this.
public let maxDepth = 10

/// Trim and drop NUL (PostgreSQL text cannot hold U+0000); trims as JS `trim()` does (a BOM is white space there).
public func cleanTitle(_ s: String) -> String { s.trimmedScalars(dropNul: true, isJsSpace) }

/// A sort key after every row of the place. `keys` are the sort keys of the place's whole index in order (`tasksIn`:
/// done and trashed rows included): a key taken from the open tasks only would repeat the key of a completed or trashed
/// last row, and `SortKeys.between` throws on equal bounds. Throws when the last key is not a valid sort key.
public func endSortKey(_ keys: [String]) throws -> String { try SortKeys.between(keys.last, nil) }

/// A key before every one of `keys` (the list's "+": a task at the top of the list).
public func startSortKey(_ keys: [String]) throws -> String { try SortKeys.between(nil, keys.min(by: codeUnitLess)) }

/// The server's description limit, in bytes of UTF-8.
public let maxDescriptionBytes = 100 * 1024

/// Whether a description fits the server's limit (bytes, not characters).
public func fitsDescription(_ md: String) -> Bool { md.utf8.count <= maxDescriptionBytes }

/// Depth of a task, 1 = top level. A missing ancestor ends the walk.
public func taskDepth(_ r: any PlannerReader, _ id: String) -> Int {
    let tasks = r.tasks
    var depth = 1
    var cur = tasks[id]
    // `depth <= maxDepth * 10` only guards against a cycle in corrupt data.
    while let c = cur, !c.parentTaskID.isEmpty, depth <= maxDepth * 10 {
        cur = tasks[c.parentTaskID]
        if cur != nil { depth += 1 }
    }
    return depth
}

/// Height of the live subtree rooted at a task, 1 = a leaf. A `seen` set keeps a transient cycle in the optimistic view
/// (a pending local move over a confirmed remote one) from recursing forever.
public func taskSubtreeHeight(_ r: any PlannerReader, _ id: String) -> Int {
    var seen = Set<String>()
    return taskSubtreeHeight(r, id, &seen)
}

func taskSubtreeHeight(_ r: any PlannerReader, _ id: String, _ seen: inout Set<String>) -> Int {
    seen.insert(id)
    var deepest = 0
    for child in r.childrenOf(id) where !child.hasDeletedAt && !seen.contains(child.id) {
        deepest = max(deepest, taskSubtreeHeight(r, child.id, &seen))
    }
    return deepest + 1
}

/// Whether the task may be placed under `newParentId` (nil = top level) in the list `listId` (the parent's list for a
/// subtask): the client mirror of the server's task rules. Not itself or one of its descendants, a live parent in
/// `listId`, a live list, `depth(parent) + height(task) <= 10`, and no parent for a task with a repeat rule (the server
/// refuses it whatever the status) - unless `copy`: a copy of the task goes there, and a copy never repeats.
public func canNest(
    _ r: any PlannerReader,
    _ id: String,
    newParentId: String?,
    listId: String,
    copy: Bool = false
) -> Bool {
    let tasks = r.tasks
    guard let t = tasks[id], !t.hasDeletedAt else { return false }
    guard let l = r.lists[listId], !l.hasDeletedAt else { return false }
    guard let newParentId else { return taskSubtreeHeight(r, id) <= maxDepth }
    if newParentId == id || (!t.rrule.isEmpty && !copy) { return false }
    // A subtask's list is its parent's (the server ignores the caller's list for one).
    guard let p = tasks[newParentId], !p.hasDeletedAt, p.listID == listId else { return false }
    var cur: PbTask? = p
    var n = 0
    while let c = cur, !c.parentTaskID.isEmpty, n <= maxDepth * 10 {
        if c.parentTaskID == id { return false }
        cur = tasks[c.parentTaskID]
        n += 1
    }
    return taskDepth(r, newParentId) + taskSubtreeHeight(r, id) <= maxDepth
}
