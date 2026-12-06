// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/Drop.kt
// web/src/lib/model/drop.ts `resolveDrop` for the rows of one drag on the phone: a task in List mode (reorder, nest, move
// between lists) or Priority mode (a priority group), and a list (reorder, nest); a task dragged off the calendar
// (`offCalendar`: its place from the store, `samePlace`). Tag mode has no drop here. Copies and groups are not ported.
// Pure: the rows, a fraction of a row and the tree rules in, one target out.
import TPModel

/// An index past the end of a sibling set: "append" (the commands' `keyForDrop` clamps it).
let endIndex = Int.max

/// What a drop does: one command each.
enum DropTarget: Hashable, Sendable {
    /// `task.move`: `parentTaskId` nil = the list's top level; `index` counts the new parent's shown rows without it.
    case taskMove(listId: String, parentTaskId: String?, index: Int)
    case taskPriority(Int)
    /// `list.move`: `index` counts the new parent's lists without the Inbox and the moved list.
    case listMove(parentId: String?, index: Int)
    case none
}

/// What the drag shows for a target.
enum DropIndicator: Hashable, Sendable {
    /// A line above row `beforeRow` (the row count = after the last), indented for `depth`.
    case line(beforeRow: Int, depth: Int)
    /// The row is highlighted: the item goes inside it.
    case inside(row: Int)
    /// No target, and the reason is a rule (nesting too deep, a cycle): "not allowed".
    case blocked
    case none
}

struct DropResult: Hashable, Sendable {
    let target: DropTarget
    let indicator: DropIndicator

    static let none = DropResult(target: .none, indicator: .none)
    static let blocked = DropResult(target: .none, indicator: .blocked)
}

/// Where a task is (web `TaskPlace`): its list, its parent (nil at the top level), its priority as Priority mode groups
/// it, whether the screen hides it (no row, no `topCount` counts it) and whether it is a note.
struct TaskPlace: Hashable, Sendable {
    let listId: String
    let parentTaskId: String?
    let priority: Int
    let hidden: Bool
    let note: Bool
}

/// The tree rules a target is checked against (the model's `canNest` and `canMoveList` over the store).
protocol DropRules {
    func canMoveList(_ id: String, parentId: String?) -> Bool
    func canNest(_ id: String, parentTaskId: String?, listId: String) -> Bool
    /// An outside drag's task: its place from the store when it is live and open, else nil (web `DropRules.source`).
    func source(_ id: String) -> TaskPlace?
    /// Closed subtasks have rows under their parent (the synced "hide completed subtasks" off): they count as siblings
    /// and are targets before or after them (never inside), and a closed subtask drags among them.
    var doneSubtasks: Bool { get }
}

/// What is dragged: a task row (its `key` names the row in the flat modes) or a list.
enum DragItem: Hashable, Sendable {
    /// `offCalendar`: dragged off the calendar (it may have no row; `key` is then empty): the drop also removes its date,
    /// and its own row or place is a target (web `samePlace`).
    case task(id: String, key: String, offCalendar: Bool = false)
    case list(id: String)
}

private let insideFrom = 0.25
private let insideUntil = 0.75
private let half = 0.5

/// Where `item` lands when dropped on row `i` of `rows`, `frac` (0...1) of the way down that row.
func resolveDrop(
    _ rows: [SidebarRow], _ item: DragItem, _ i: Int, _ frac: Double, _ groupBy: GroupBy, _ rules: some DropRules
) -> DropResult {
    guard rows.indices.contains(i) else { return .none }
    switch item {
    case let .task(id, key, offCalendar):
        switch groupBy {
        case .list: return dropTaskInLists(rows, id, key, offCalendar, i, frac, rules)
        case .priority: return dropTaskOnPriority(rows, id, key, offCalendar, i, rules)
        case .tag: return .none
        }
    case let .list(id):
        return groupBy == .list ? dropList(rows, id, i, frac, rules) : .none
    }
}

// List mode's task rows: a list's open section is contiguous (its list row above, a non-task row below), top-level rows
// have the list's depth and a subtask is one deeper than its parent, so the parent of a row is the nearest task row
// above with a smaller depth, inside that section.

/// Sibling rows before task row `i` (same parent, same list) that `task.move`'s index counts, without `except`: the open
/// ones, and closed subtasks when `done`.
private func openSiblingsBefore(_ rows: [SidebarRow], _ i: Int, _ except: String, _ done: Bool = false) -> Int {
    guard let depth = rows[i].asTask?.depth else { return 0 }
    let withDone = done && parentTaskOf(rows, i) != nil
    var n = 0
    var j = i - 1
    while j >= 0 {
        guard let r = rows[j].asTask, r.depth >= depth else { break }
        if r.depth == depth && (!r.done || withDone) && r.id != except { n += 1 }
        j -= 1
    }
    return n
}

/// The parent task id of task row `i`, nil at the list's top level.
private func parentTaskOf(_ rows: [SidebarRow], _ i: Int) -> String? {
    guard let depth = rows[i].asTask?.depth else { return nil }
    var j = i - 1
    while j >= 0 {
        guard let r = rows[j].asTask else { return nil }
        if r.depth < depth { return r.id }
        j -= 1
    }
    return nil
}

/// Child rows of task row `i` that `task.move`'s index counts (open, and closed when `done`), without `except`.
private func openChildRows(_ rows: [SidebarRow], _ i: Int, _ except: String, _ done: Bool = false) -> Int {
    guard let depth = rows[i].asTask?.depth else { return 0 }
    var n = 0
    for j in (i + 1)..<rows.count {
        guard let r = rows[j].asTask, r.depth > depth else { break }
        if r.depth == depth + 1 && (!r.done || done) && r.id != except { n += 1 }
    }
    return n
}

/// The row after task row `i`'s visible subtree (a collapsed task is a leaf): "after it" is drawn there.
func subtreeEnd(_ rows: [SidebarRow], _ i: Int) -> Int {
    guard let depth = rows[i].asTask?.depth else { return i + 1 }
    var j = i + 1
    while j < rows.count, let r = rows[j].asTask, r.depth > depth { j += 1 }
    return j
}

private func isAddRow(_ r: SidebarRow) -> Bool { r.asAddTask != nil || r.asTaskDraft != nil }

/// The row of the dragged task: by its key, else by its id; -1 when it has none.
private func sourceRow(_ rows: [SidebarRow], _ id: String, _ key: String) -> Int {
    if let si = rows.firstIndex(where: { $0.asTask?.key == key && $0.asTask?.id == id }) { return si }
    return rows.firstIndex { $0.asTask?.id == id } ?? -1
}

private func dropTaskInLists(
    _ rows: [SidebarRow], _ id: String, _ key: String, _ own: Bool, _ i: Int, _ frac: Double, _ rules: some DropRules
) -> DropResult {
    let done = rules.doneSubtasks
    let si = sourceRow(rows, id, key)
    let src = si >= 0 ? rows[si].asTask : nil
    // A done or lingering task is not draggable, except a closed subtask while closed subtasks have rows.
    if let src, src.done, !(done && parentTaskOf(rows, si) != nil) { return .none }
    // An outside drag: the task's place comes from the store, with or without a row.
    var outside: TaskPlace?
    if own {
        guard let place = rules.source(id) else { return .none }
        outside = place
    }
    if outside == nil && src == nil { return .none }
    let r = rows[i]

    // Whether the moved task is one of list `listId`'s open top-level tasks (counted in its `topCount`).
    func topLevelIn(_ listId: String) -> Bool {
        if let outside { return !outside.hidden && outside.listId == listId && outside.parentTaskId == nil }
        return src?.parent == listId && parentTaskOf(rows, si) == nil
    }

    let listId: String
    let parentTaskId: String?
    let index: Int
    let indicator: DropIndicator
    if let l = r.asList {
        // The end of the list's open top-level tasks, notes included (also when collapsed).
        listId = l.id
        parentTaskId = nil
        index = l.topCount - (topLevelIn(l.id) ? 1 : 0)
        indicator = .inside(row: i)
    } else if isAddRow(r) {
        // After the list's last open top-level task: the end.
        let group = r.asAddTask?.group ?? r.asTaskDraft?.group
        guard case let .byList(gid)? = group,
              let list = rows.lazy.compactMap(\.asList).first(where: { $0.id == gid }) else { return .none }
        listId = gid
        parentTaskId = nil
        index = list.topCount - (topLevelIn(gid) ? 1 : 0)
        indicator = .line(beforeRow: i, depth: r.asAddTask?.depth ?? r.asTaskDraft?.depth ?? 1)
    } else if let t = r.asTask, !t.done || (done && parentTaskOf(rows, i) != nil) {
        if t.id == id && !own { return .none } // its own row, inside itself included
        listId = t.parent
        if t.id == id {
            // Its own row as its own place (`samePlace`): where it is, the row highlighted.
            parentTaskId = parentTaskOf(rows, i)
            index = openSiblingsBefore(rows, i, id, done)
            indicator = .inside(row: i)
        } else if frac >= insideFrom && frac < insideUntil && !t.done {
            // Inside: the end of its open children.
            parentTaskId = t.id
            index = t.collapsed ? endIndex : openChildRows(rows, i, id, done)
            indicator = .inside(row: i)
        } else {
            let after = t.done ? frac >= half : frac >= insideUntil // a closed subtask takes no children
            parentTaskId = parentTaskOf(rows, i)
            index = openSiblingsBefore(rows, i, id, done) + (after ? 1 : 0)
            indicator = .line(beforeRow: after ? subtreeEnd(rows, i) : i, depth: t.depth)
        }
    } else {
        return .none // done-toggle, done / lingering task, draft, new-list
    }
    if !own, let src, src.parent == listId, parentTaskOf(rows, si) == parentTaskId,
       index == openSiblingsBefore(rows, si, id, done) {
        return .none // where it already is
    }
    if !rules.canNest(id, parentTaskId: parentTaskId, listId: listId) { return .blocked }
    return DropResult(target: .taskMove(listId: listId, parentTaskId: parentTaskId, index: index), indicator: indicator)
}

/// Row index of the group header above row `i` (the flat modes), -1 when none.
private func headerOf(_ rows: [SidebarRow], _ i: Int) -> Int {
    var h = i
    while h >= 0 && rows[h].asGroup == nil { h -= 1 }
    return h
}

private func dropTaskOnPriority(
    _ rows: [SidebarRow], _ id: String, _ key: String, _ offCalendar: Bool, _ i: Int, _ rules: some DropRules
) -> DropResult {
    guard rows.first?.asGroup != nil else { return .none }
    let si = sourceRow(rows, id, key)
    let src = si >= 0 ? rows[si].asTask : nil
    if src?.done == true { return .none }
    var outside: TaskPlace?
    if offCalendar {
        guard let place = rules.source(id) else { return .none }
        outside = place
    }
    if outside == nil && src == nil { return .none }
    let r = rows[i]
    if r.asGroup == nil && r.asTask == nil && !isAddRow(r) { return .none }
    let header = headerOf(rows, i)
    guard header >= 0, case let .byPriority(priority)? = rows[header].asGroup?.group else { return .none }
    // A note has no priority but "No priority": another priority group refuses it.
    if priority != 0 && (outside?.note ?? src?.note ?? false) { return .blocked }
    // Off the calendar every group is a target, its own included (`samePlace`: the drop removes the date).
    if outside != nil { return DropResult(target: .taskPriority(priority), indicator: .inside(row: header)) }
    let from = headerOf(rows, si)
    if from >= 0, rows[from].asGroup?.group == .byPriority(priority) { return .none } // its own group
    return DropResult(target: .taskPriority(priority), indicator: .inside(row: header))
}

// Lists.

/// Row index of the list row whose section row `i` belongs to (a list, its task rows, its done-toggle, its add row).
private func listRowOf(_ rows: [SidebarRow], _ i: Int) -> Int {
    let r = rows[i]
    if r.asList != nil { return i }
    let id: String?
    switch r {
    case let .task(t): id = t.parent
    case let .doneToggle(d): id = d.listId
    case let .addTask(a): id = if case let .byList(l) = a.group { l } else { nil }
    case let .taskDraft(d): id = if case let .byList(l) = d.group { l } else { nil }
    default: id = nil
    }
    guard let id else { return -1 }
    var j = i - 1
    while j >= 0 {
        if let c = rows[j].asList, c.id == id { return j }
        j -= 1
    }
    return -1
}

/// Row index of the parent of list row `ai` (the nearest list row above with a smaller depth), -1 at top level.
private func parentRowOf(_ rows: [SidebarRow], _ ai: Int, _ depth: Int) -> Int {
    if depth <= 1 { return -1 }
    var j = ai - 1
    while j >= 0 {
        if let r = rows[j].asList, r.depth < depth { return j }
        j -= 1
    }
    return -1
}

/// Sibling lists (not the Inbox, not `exceptId`) before row `ai` under the same parent.
private func siblingsBefore(_ rows: [SidebarRow], _ ai: Int, _ depth: Int, _ exceptId: String) -> Int {
    var n = 0
    var j = ai - 1
    while j >= 0 {
        if let r = rows[j].asList {
            if r.depth < depth { break }
            if r.depth == depth && !r.inbox && r.id != exceptId { n += 1 }
        }
        j -= 1
    }
    return n
}

/// The row after list row `ai`'s whole section: "after the list" lands there, so the line is drawn there.
private func sectionEnd(_ rows: [SidebarRow], _ ai: Int, _ depth: Int) -> Int {
    var j = ai + 1
    while j < rows.count {
        let r = rows[j]
        if let l = r.asList, l.depth <= depth { return j }
        if let d = r.asListDraft, d.depth <= depth { return j }
        if r == .newList { return j }
        j += 1
    }
    return rows.count
}

/// Visible child lists of list row `pi`, without `exceptId`.
private func visibleChildren(_ rows: [SidebarRow], _ pi: Int, _ exceptId: String) -> Int {
    guard let depth = rows[pi].asList?.depth else { return 0 }
    var n = 0
    for j in (pi + 1)..<rows.count {
        guard let r = rows[j].asList else { continue }
        if r.depth <= depth { break }
        if r.depth == depth + 1 && r.id != exceptId { n += 1 }
    }
    return n
}

private enum Place { case before, after, inside }

private func dropList(_ rows: [SidebarRow], _ id: String, _ i: Int, _ frac: Double, _ rules: some DropRules) -> DropResult {
    guard let si = rows.firstIndex(where: { $0.asList?.id == id }), let src = rows[si].asList, !src.inbox else {
        return .none
    }
    let ai = listRowOf(rows, i)
    guard ai >= 0, let anchor = rows[ai].asList else { return .none }
    let place: Place = if rows[i].asList == nil || (frac >= insideFrom && frac < insideUntil) {
        .inside
    } else if frac < insideFrom {
        .before
    } else {
        .after
    }
    let parentId: String?
    let index: Int
    let indicator: DropIndicator
    if place == .inside {
        if anchor.id == id { return .none }
        parentId = anchor.id
        index = anchor.collapsed ? endIndex : visibleChildren(rows, ai, id)
        indicator = .inside(row: ai)
    } else {
        if anchor.id == id { return .none } // before or after itself
        if anchor.inbox && place == .before { return .none } // the Inbox stays first
        let pi = parentRowOf(rows, ai, anchor.depth)
        parentId = pi < 0 ? nil : rows[pi].asList?.id
        index = siblingsBefore(rows, ai, anchor.depth, id) + (place == .after && !anchor.inbox ? 1 : 0)
        indicator = .line(beforeRow: place == .after ? sectionEnd(rows, ai, anchor.depth) : ai, depth: anchor.depth)
    }
    let spi = parentRowOf(rows, si, src.depth)
    let srcParent = spi < 0 ? nil : rows[spi].asList?.id
    if parentId == srcParent && index == siblingsBefore(rows, si, src.depth, id) { return .none }
    if !rules.canMoveList(id, parentId: parentId) { return .blocked }
    return DropResult(target: .listMove(parentId: parentId, index: index), indicator: indicator)
}

/// The rows a drag lifts out of view: the dragged row and its visible subtree.
func liftedRange(_ rows: [SidebarRow], _ item: DragItem) -> Range<Int>? {
    let start: Int? = switch item {
    case let .list(id): rows.firstIndex { $0.asList?.id == id }
    case let .task(_, key, _): rows.firstIndex { $0.asTask?.key == key }
    }
    guard let start else { return nil }
    if rows[start].asTask != nil { return start..<subtreeEnd(rows, start) }
    guard let depth = rows[start].asList?.depth else { return nil }
    var end = start + 1
    while end < rows.count {
        let r = rows[end]
        if r == .newList || r.asGroup != nil { break }
        if let l = r.asList, l.depth <= depth { break }
        if let d = r.asListDraft, d.depth <= depth { break }
        end += 1
    }
    return start..<end
}
