// The Tasks screen's "Collapse all" / "Expand all" (owner 2026-11-25; Android first, the web has no counterpart yet):
// everything that folds folds at once — every group of the grouping and every task with subtasks — or opens at once.
// Keys are those of [SidebarView.collapsed]: a list's or a task's id, `p0`-`p3`, `t:<tagId>` / `t:none`.
package com.todopia.model.sidebar

import com.todopia.model.store.PlannerReader

/**
 * The collapse keys of everything that folds under [groupBy]: each live task with a live subtask (any status), then
 * each group — every live list (nested ones and the Inbox included), the four priorities, or every live tag and
 * "No tags". The groups come last: [foldGroups] appends in this order and the stored set keeps the newest
 * [MAX_COLLAPSED], so on an account with more parents than that the lists still fold.
 */
fun groupKeys(r: PlannerReader, groupBy: GroupBy): List<String> {
    val parents = r.tasks.values
        .filter { it.deleted_at == null && it.parent_task_id.isNotEmpty() }
        .mapNotNullTo(HashSet()) { child -> child.parent_task_id.takeIf { r.tasks[it]?.deleted_at == null } }
        .sorted()
    val groups = when (groupBy) {
        GroupBy.LIST -> r.lists.values.filter { it.deleted_at == null }.map { it.id }.sorted()

        GroupBy.PRIORITY -> (0..3).map(::priorityKey)

        GroupBy.TAG -> r.tags.values.filter { it.deleted_at == null }.map { tagGroupKey(it.id) }.sorted() +
            tagGroupKey(null)
    }
    return parents + groups
}

/** Whether every one of [groups] is folded in [collapsed] (the button then opens them). */
fun allGroupsCollapsed(collapsed: List<String>, groups: List<String>): Boolean =
    groups.isNotEmpty() && collapsed.containsAll(groups)

/**
 * [collapsed] with every one of [groups] folded ([fold]: moved to the end in their order, the newest keys, ahead of
 * the cap) or opened (removed); every other key kept in its place.
 */
fun foldGroups(collapsed: List<String>, groups: List<String>, fold: Boolean): List<String> {
    val set = groups.toSet()
    val others = collapsed.filter { it !in set }
    return if (fold) others + groups else others
}
