package com.todopia.feature.tasks

import androidx.compose.runtime.Immutable
import com.todopia.model.sidebar.GroupBy
import com.todopia.model.sidebar.MAX_COLLAPSED
import com.todopia.model.sidebar.SidebarView

/**
 * The Tasks screen's view state that persists on this device (the web's `SidebarView`, spec M2b §5.6): the grouping, the
 * collapsed keys (list ids, task ids, `p0`-`p3`, `t:<tagId>` / `t:none`, oldest first) and whether the tasks that are
 * on the calendar are hidden (true unless the user chose otherwise). The width and visibility of the web's panel have no
 * meaning on a phone and are not carried; [toView] fills them with the defaults.
 */
@Immutable
data class TasksState(
    val groupBy: GroupBy = GroupBy.LIST,
    val collapsed: List<String> = emptyList(),
    val hideScheduled: Boolean = true
) {
    /** The model's stored form (`SidebarView.toMap` writes it), collapsed capped at the model's bound. */
    fun toView(): SidebarView = SidebarView(groupBy, collapsed.takeLast(MAX_COLLAPSED), hideScheduled)

    companion object {
        /** The state a stored [SidebarView] (`parseSidebarView`) stands for. */
        fun of(view: SidebarView): TasksState = TasksState(view.groupBy, view.collapsed, view.hideScheduled)
    }
}
