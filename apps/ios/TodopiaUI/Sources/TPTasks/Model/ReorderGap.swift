// The phone's reorder gesture onto the model's drop (Drop.swift): the native List reorder (`onMove`) reports a gap
// between two rows, not a point inside one, so a gap is read as the drop on the row next to it that the user sees the
// row land beside. iOS-only (Android drags a ghost over a row and reads its fraction); the targets and the commands are
// Android's.
import TPModel

/// The drop of `item` into gap `gap` (0 = before the first row, `rows.count` = after the last; SwiftUI's `onMove`
/// destination, counted before the moved row is taken out).
func resolveGap(
    _ rows: [SidebarRow], _ item: DragItem, _ gap: Int, _ groupBy: GroupBy, _ rules: some DropRules
) -> DropResult {
    guard gap >= 0, gap <= rows.count else { return .none }
    let above = gap > 0 ? gap - 1 : nil
    let below = gap < rows.count ? gap : nil
    switch (item, groupBy) {
    case (.task, .priority):
        // A gap belongs to the group of the row above it (right under a header: that header's group).
        guard let above else { return .none }
        return resolveDrop(rows, item, above, 0.5, groupBy, rules)
    case (.task, .list):
        return taskGap(rows, item, above, below, rules)
    case (.list, .list):
        return listGap(rows, item, above, below, rules)
    default:
        return .none
    }
}

private func taskGap(
    _ rows: [SidebarRow], _ item: DragItem, _ above: Int?, _ below: Int?, _ rules: some DropRules
) -> DropResult {
    guard case let .task(id, _, _) = item else { return .none }
    if let below {
        let r = rows[below]
        // Onto its own row's top edge: where it already is.
        if r.asTask?.id == id { return .none }
        // Before the row below it: its sibling there (the first child of a parent above, a list's first task).
        if let t = r.asTask, !t.done || rules.doneSubtasks {
            let hit = resolveDrop(rows, item, below, 0, .list, rules)
            if hit.target != .none || hit.indicator == .blocked { return hit }
        }
        // Before a list's add row: the end of that list.
        if r.asAddTask != nil || r.asTaskDraft != nil { return resolveDrop(rows, item, below, 0.5, .list, rules) }
    }
    guard let above else { return .none }
    // Under a list row with nothing shown below it (collapsed, or empty): into that list.
    if rows[above].asList != nil { return resolveDrop(rows, item, above, 0.5, .list, rules) }
    // Under a task with a "Completed" block or the next list below: after that task.
    if let t = rows[above].asTask, !t.done { return resolveDrop(rows, item, above, 1, .list, rules) }
    return .none
}

private func listGap(
    _ rows: [SidebarRow], _ item: DragItem, _ above: Int?, _ below: Int?, _ rules: some DropRules
) -> DropResult {
    if let below {
        // Before the list below: its sibling there.
        if rows[below].asList != nil { return resolveDrop(rows, item, below, 0, .list, rules) }
        // Among a list's rows: into that list.
        if rows[below].asTask != nil || rows[below].asAddTask != nil || rows[below].asDoneToggle != nil {
            return resolveDrop(rows, item, below, 0.5, .list, rules)
        }
    }
    // At the end ("New list" below): after the last top-level list.
    guard let above, let last = rows[...above].lastIndex(where: { $0.asList?.depth == 1 }) else { return .none }
    return resolveDrop(rows, item, last, 1, .list, rules)
}
