// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/CollapseAll.kt
// The Tasks screen's "Collapse all" / "Expand all" (owner 2026-11-25; Android first, the web has no counterpart yet):
// everything that folds folds at once — every group of the grouping and every task with subtasks — or opens at once.
// Keys are those of `SidebarView.collapsed`: a list's or a task's id, `p0`-`p3`, `t:<tagId>` / `t:none`.

/// The collapse keys of everything that folds under `groupBy`: each live task with a live subtask (any status), then
/// each group — every live list (nested ones and the Inbox included), the four priorities, or every live tag and "No
/// tags". The groups come last: `foldGroups` appends in this order and the stored set keeps the newest `maxCollapsed`,
/// so on an account with more parents than that the lists still fold.
public func groupKeys(_ r: any PlannerReader, _ groupBy: GroupBy) -> [String] {
    let tasks = r.tasks
    var parents = Set<String>()
    for child in tasks.values where !child.hasDeletedAt && !child.parentTaskID.isEmpty {
        if let p = tasks[child.parentTaskID], !p.hasDeletedAt { parents.insert(child.parentTaskID) }
    }
    let groups: [String] = switch groupBy {
    case .list: r.lists.values.filter { !$0.hasDeletedAt }.map(\.id).sorted(by: codeUnitLess)
    case .priority: (0...3).map(priorityKey)
    case .tag: r.tags.values.filter { !$0.hasDeletedAt }.map { tagGroupKey($0.id) }.sorted(by: codeUnitLess) + [tagGroupKey(nil)]
    }
    return parents.sorted(by: codeUnitLess) + groups
}

/// Whether every one of `groups` is folded in `collapsed` (the button then opens them).
public func allGroupsCollapsed(_ collapsed: [String], _ groups: [String]) -> Bool {
    !groups.isEmpty && Set(groups).isSubset(of: Set(collapsed))
}

/// `collapsed` with every one of `groups` folded (`fold`: moved to the end in their order, the newest keys, ahead of
/// the cap) or opened (removed); every other key kept in its place.
public func foldGroups(_ collapsed: [String], _ groups: [String], fold: Bool) -> [String] {
    let set = Set(groups)
    let others = collapsed.filter { !set.contains($0) }
    return fold ? others + groups : others
}
