package com.todopia.feature.tasks

import com.todopia.model.sidebar.GroupBy
import com.todopia.model.sidebar.GroupRow
import com.todopia.model.sidebar.ListRow
import com.todopia.model.sidebar.Row
import com.todopia.model.sidebar.SidebarOptions
import com.todopia.model.sidebar.TaskRow
import com.todopia.model.sidebar.sidebarRows
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull

class DropTest {
    private val reader = TasksPreviewData.reader()
    private val allow = object : DropRules {
        override fun canMoveList(id: String, parentId: String?) = true

        override fun canNest(id: String, parentTaskId: String?, listId: String) = true
    }
    private val refuse = object : DropRules {
        override fun canMoveList(id: String, parentId: String?) = false

        override fun canNest(id: String, parentTaskId: String?, listId: String) = false
    }

    private fun rows(by: GroupBy = GroupBy.LIST, collapsed: Set<String> = emptySet()): List<Row> = sidebarRows(
        reader,
        SidebarOptions(groupBy = by, hideScheduled = true, collapsed = collapsed),
        TasksPreviewData.NOW
    )

    private fun List<Row>.indexOfTask(id: String) = indexOfFirst { it is TaskRow && it.id == id }

    private fun List<Row>.indexOfList(id: String) = indexOfFirst { it is ListRow && it.id == id }

    private fun task(rows: List<Row>, id: String) =
        rows.filterIsInstance<TaskRow>().first { it.id == id }.let { DragItem.Task(it.id, it.key) }

    private fun drop(
        rows: List<Row>,
        item: DragItem,
        at: Int,
        frac: Float,
        by: GroupBy = GroupBy.LIST,
        rules: DropRules = allow
    ) = resolveDrop(rows, item, at, frac, by, rules)

    @Test
    fun theLowerQuarterOfASiblingDropsAfterIt() {
        val r = rows()
        val result = drop(r, task(r, "t-milk"), r.indexOfTask("t-dentist"), 0.9f)
        assertEquals(DropTarget.TaskMove("inbox", null, 1), result.target)
        assertIs<DropIndicator.Line>(result.indicator)
    }

    @Test
    fun theUpperQuarterDropsBeforeIt() {
        val r = rows()
        val result = drop(r, task(r, "t-dentist"), r.indexOfTask("t-milk"), 0.1f)
        assertEquals(DropTarget.TaskMove("inbox", null, 0), result.target)
    }

    @Test
    fun theMiddleOfATaskNestsUnderItAtTheEndOfItsChildren() {
        val r = rows()
        val result = drop(r, task(r, "t-milk"), r.indexOfTask("t-report"), 0.5f)
        // The report's open children are the outline and the draft (the sent one is done).
        assertEquals(DropTarget.TaskMove("work", "t-report", 2), result.target)
        assertEquals(DropIndicator.Inside(r.indexOfTask("t-report")), result.indicator)
    }

    @Test
    fun theMiddleOfACollapsedTaskAppendsToItsHiddenChildren() {
        val r = rows(collapsed = setOf("t-report"))
        val result = drop(r, task(r, "t-review"), r.indexOfTask("t-report"), 0.5f)
        assertEquals(DropTarget.TaskMove("work", "t-report", END_INDEX), result.target)
    }

    @Test
    fun aListRowTakesTheTaskAtTheEndOfItsOpenTasks() {
        val r = rows()
        val work = r[r.indexOfList("work")] as ListRow
        val result = drop(r, task(r, "t-milk"), r.indexOfList("work"), 0.5f)
        assertEquals(DropTarget.TaskMove("work", null, work.topCount), result.target)
        assertEquals(DropIndicator.Inside(r.indexOfList("work")), result.indicator)
    }

    @Test
    fun theAddRowOfAListIsTheEndOfItsTasks() {
        val r = rows()
        val add = r.indexOfFirst { it is com.todopia.model.sidebar.AddTaskRow }
        val result = drop(r, task(r, "t-review"), add, 0.5f)
        assertEquals(DropTarget.TaskMove("inbox", null, 3), result.target)
    }

    @Test
    fun droppingWhereItIsDoesNothing() {
        val r = rows()
        // After the row above it is where it already is, and so is before itself.
        assertEquals(DropTarget.None, drop(r, task(r, "t-dentist"), r.indexOfTask("t-milk"), 0.9f).target)
        assertEquals(DropTarget.None, drop(r, task(r, "t-dentist"), r.indexOfTask("t-dentist"), 0.1f).target)
        assertEquals(DropTarget.None, drop(r, task(r, "t-dentist"), r.indexOfTask("t-dentist"), 0.5f).target)
    }

    @Test
    fun aClosedTaskIsNotDraggable() {
        val r = sidebarRows(
            reader,
            SidebarOptions(doneOpen = setOf("work"), hideScheduled = true),
            TasksPreviewData.NOW
        )
        val done = r.filterIsInstance<TaskRow>().first { it.id == "t-invoice" }
        assertEquals(DropTarget.None, drop(r, DragItem.Task(done.id, done.key), r.indexOfTask("t-review"), 0.9f).target)
    }

    @Test
    fun aRefusedNestingIsBlockedNotIgnored() {
        val r = rows()
        val result = drop(r, task(r, "t-milk"), r.indexOfTask("t-report"), 0.5f, rules = refuse)
        assertEquals(DropTarget.None, result.target)
        assertEquals(DropIndicator.Blocked, result.indicator)
    }

    @Test
    fun aSubtaskDroppedOnTheOuterLevelLeavesItsParent() {
        val r = rows()
        val result = drop(r, task(r, "t-draft"), r.indexOfTask("t-review"), 0.9f)
        assertEquals(DropTarget.TaskMove("work", null, 2), result.target)
    }

    @Test
    fun anOutsideRowDoesNothing() {
        val r = rows()
        assertEquals(DropTarget.None, drop(r, task(r, "t-milk"), -1, 0.5f).target)
        assertEquals(DropTarget.None, drop(r, task(r, "t-milk"), r.size, 0.5f).target)
    }

    @Test
    fun priorityModeDropsOnAGroupToSetThePriority() {
        val r = rows(GroupBy.PRIORITY)
        val high = r.indexOfFirst { it is GroupRow && it.key == "g:p3" }
        val result = drop(r, task(r, "t-milk"), high, 0.5f, GroupBy.PRIORITY)
        assertEquals(DropTarget.TaskPriority(3), result.target)
        assertEquals(DropIndicator.Inside(high), result.indicator)
    }

    @Test
    fun priorityModeIgnoresTheTasksOwnGroupAndRefusesANoteAPriority() {
        val r = rows(GroupBy.PRIORITY)
        val none = r.indexOfFirst { it is GroupRow && it.key == "g:p0" }
        assertEquals(DropTarget.None, drop(r, task(r, "t-milk"), none, 0.5f, GroupBy.PRIORITY).target)
        val high = r.indexOfFirst { it is GroupRow && it.key == "g:p3" }
        assertEquals(DropIndicator.Blocked, drop(r, task(r, "t-ideas"), high, 0.5f, GroupBy.PRIORITY).indicator)
    }

    @Test
    fun tagModeHasNoDrops() {
        val r = rows(GroupBy.TAG)
        val any = r.indexOfFirst { it is GroupRow }
        val first = r.filterIsInstance<TaskRow>().first()
        assertEquals(DropTarget.None, drop(r, DragItem.Task(first.id, first.key), any, 0.5f, GroupBy.TAG).target)
    }

    @Test
    fun aListDroppedBeforeAnotherTakesItsPlaceAmongTheSiblings() {
        val r = rows()
        val result = drop(r, DragItem.ListItem("home"), r.indexOfList("work"), 0.1f)
        assertEquals(DropTarget.ListMove(null, 0), result.target)
    }

    @Test
    fun aListDroppedAfterASectionLandsBelowItsWholeSubtree() {
        val r = rows()
        val result = drop(r, DragItem.ListItem("someday"), r.indexOfList("work"), 0.9f)
        assertEquals(DropTarget.ListMove(null, 1), result.target)
        val line = assertIs<DropIndicator.Line>(result.indicator)
        assertEquals(r.indexOfList("home"), line.beforeRow)
    }

    @Test
    fun aListDroppedInsideAnotherNests() {
        val r = rows()
        val result = drop(r, DragItem.ListItem("someday"), r.indexOfList("home"), 0.5f)
        assertEquals(DropTarget.ListMove("home", 0), result.target)
    }

    @Test
    fun theInboxCannotBeDraggedAndStaysFirst() {
        val r = rows()
        assertEquals(DropTarget.None, drop(r, DragItem.ListItem("inbox"), r.indexOfList("work"), 0.9f).target)
        assertEquals(DropTarget.None, drop(r, DragItem.ListItem("work"), r.indexOfList("inbox"), 0.1f).target)
    }

    @Test
    fun aListMoveTheRulesRefuseIsBlocked() {
        val r = rows()
        val result = drop(r, DragItem.ListItem("someday"), r.indexOfList("home"), 0.5f, rules = refuse)
        assertEquals(DropIndicator.Blocked, result.indicator)
    }

    @Test
    fun aListIsNotDraggableInTheFlatModes() {
        val r = rows(GroupBy.PRIORITY)
        assertEquals(DropTarget.None, drop(r, DragItem.ListItem("work"), 0, 0.5f, GroupBy.PRIORITY).target)
    }

    @Test
    fun theLiftedRowsAreTheRowAndItsVisibleSubtree() {
        val r = rows()
        val report = r.indexOfTask("t-report")
        val range = assertNotNull(liftedRange(r, task(r, "t-report")))
        assertEquals(report, range.first)
        // The report's two open subtasks follow it.
        assertEquals(report + 2, range.last)
        val list = assertNotNull(liftedRange(r, DragItem.ListItem("roadmap")))
        assertEquals(r.indexOfList("roadmap"), list.first)
        assertEquals(true, r.indexOfTask("t-beta") in list)
    }

    // A task dragged off the calendar (calendar-to-sidebar spec): its place from the store, its own place a target.

    /** The rules with an outside drag's source: [place] for "t-standup" (scheduled, so hidden with hide scheduled). */
    private fun withSource(place: TaskPlace?) = object : DropRules by allow {
        override fun source(id: String): TaskPlace? = place?.takeIf { id == "t-standup" }
    }

    private val standupHidden = TaskPlace("work", null, priority = 0, hidden = true, note = false)
    private val offCalendar = DragItem.Task("t-standup", "", offCalendar = true)

    @Test
    fun offTheCalendarATaskWithoutARowDropsOnAListAtTheEndOfItsOpenTasks() {
        val r = rows()
        assertEquals(-1, r.indexOfTask("t-standup"), "hidden as scheduled")
        val result = drop(r, offCalendar, r.indexOfList("home"), 0.5f, rules = withSource(standupHidden))
        assertEquals(DropTarget.TaskMove("home", null, 2), result.target)
        assertEquals(DropIndicator.Inside(r.indexOfList("home")), result.indicator)
    }

    @Test
    fun offTheCalendarATaskDropsBetweenRowsAsARowWould() {
        val r = rows()
        val result = drop(r, offCalendar, r.indexOfTask("t-dentist"), 0.1f, rules = withSource(standupHidden))
        assertEquals(DropTarget.TaskMove("inbox", null, 1), result.target)
    }

    @Test
    fun offTheCalendarItsOwnRowIsATargetThatOnlyRemovesTheDate() {
        val r = sidebarRows(reader, SidebarOptions(hideScheduled = false), TasksPreviewData.NOW)
        val own = r.indexOfTask("t-standup")
        val shown = standupHidden.copy(hidden = false)
        val result = drop(r, offCalendar, own, 0.5f, rules = withSource(shown))
        // Its open siblings before it: the report and the review.
        assertEquals(DropTarget.TaskMove("work", null, 2), result.target)
        assertEquals(DropIndicator.Inside(own), result.indicator)
        val sameRowFromTheList = DragItem.Task("t-standup", (r[own] as TaskRow).key)
        assertEquals(DropTarget.None, drop(r, sameRowFromTheList, own, 0.5f, rules = withSource(shown)).target)
    }

    @Test
    fun offTheCalendarEveryPriorityGroupIsATargetButANoteTakesOnlyNoPriority() {
        val r = rows(GroupBy.PRIORITY)
        val none = r.indexOfFirst { it is GroupRow && it.key == "g:p0" }
        val high = r.indexOfFirst { it is GroupRow && it.key == "g:p3" }
        val rules = withSource(standupHidden)
        assertEquals(DropTarget.TaskPriority(0), drop(r, offCalendar, none, 0.5f, GroupBy.PRIORITY, rules).target)
        assertEquals(DropTarget.TaskPriority(3), drop(r, offCalendar, high, 0.5f, GroupBy.PRIORITY, rules).target)
        val note = withSource(standupHidden.copy(note = true))
        assertEquals(DropResult.BLOCKED.indicator, drop(r, offCalendar, high, 0.5f, GroupBy.PRIORITY, note).indicator)
    }

    @Test
    fun offTheCalendarAClosedOrGoneTaskHasNoTarget() {
        val r = rows()
        assertEquals(
            DropTarget.None,
            drop(r, offCalendar, r.indexOfList("home"), 0.5f, rules = withSource(null)).target
        )
    }

    // ---- closed subtasks shown (owner 2026-11-24; web drop.test.ts "resolveDrop, closed subtasks shown") ---------
    // The report's rows: t-outline, t-draft, t-sent (done), then t-review at the top level.

    private val shownDone = object : DropRules by allow {
        override fun doneSubtasks() = true
    }

    private fun shownRows(): List<Row> = sidebarRows(
        reader,
        SidebarOptions(hideScheduled = true, hideCompletedSubtasks = false),
        TasksPreviewData.NOW
    )

    @Test
    fun closedSubtasksShownTheSentDraftHasItsRowInPlace() {
        val r = shownRows()
        val sent = r.indexOfTask("t-sent")
        assertEquals(r.indexOfTask("t-draft") + 1, sent)
        val row = r[sent] as TaskRow
        assertEquals((r[r.indexOfTask("t-draft")] as TaskRow).depth, row.depth)
        assertEquals(true, row.done)
        assertEquals(false, row.lingering)
    }

    @Test
    fun aClosedSubtaskIsASiblingADropBeforeOrAfterItCountsIt() {
        val r = shownRows()
        val sent = r.indexOfTask("t-sent")
        val depth = (r[sent] as TaskRow).depth
        val before = drop(r, task(r, "t-milk"), sent, 0.1f, rules = shownDone)
        assertEquals(DropTarget.TaskMove("work", "t-report", 2), before.target)
        assertEquals(DropIndicator.Line(sent, depth), before.indicator)
        val after = drop(r, task(r, "t-milk"), sent, 0.9f, rules = shownDone)
        assertEquals(DropTarget.TaskMove("work", "t-report", 3), after.target)
        assertEquals(DropIndicator.Line(sent + 1, depth), after.indicator)
    }

    @Test
    fun neverInsideAClosedSubtaskItsUpperHalfIsBeforeItItsLowerHalfAfter() {
        val r = shownRows()
        val sent = r.indexOfTask("t-sent")
        val milk = task(r, "t-milk")
        assertEquals(DropTarget.TaskMove("work", "t-report", 2), drop(r, milk, sent, 0.4f, rules = shownDone).target)
        assertEquals(DropTarget.TaskMove("work", "t-report", 3), drop(r, milk, sent, 0.6f, rules = shownDone).target)
    }

    @Test
    fun theMiddleOfAParentCountsItsClosedSubtasksShown() {
        val r = shownRows()
        val result = drop(r, task(r, "t-milk"), r.indexOfTask("t-report"), 0.5f, rules = shownDone)
        assertEquals(DropTarget.TaskMove("work", "t-report", 3), result.target)
    }

    @Test
    fun aClosedSubtaskDragsAmongItsSiblingsWhereItAlreadyIsIsNoTarget() {
        val r = shownRows()
        val sent = task(r, "t-sent")
        assertEquals(
            DropTarget.TaskMove("work", "t-report", 0),
            drop(r, sent, r.indexOfTask("t-outline"), 0.1f, rules = shownDone).target
        )
        assertEquals(
            DropTarget.TaskMove("work", "t-report", 1),
            drop(r, sent, r.indexOfTask("t-outline"), 0.9f, rules = shownDone).target
        )
        // After the draft: its own place.
        assertEquals(DropTarget.None, drop(r, sent, r.indexOfTask("t-draft"), 0.9f, rules = shownDone).target)
        // An open sibling dropped before the closed one counts it.
        assertEquals(
            DropTarget.TaskMove("work", "t-report", 1),
            drop(r, task(r, "t-outline"), r.indexOfTask("t-sent"), 0.1f, rules = shownDone).target
        )
    }

    @Test
    fun withoutDoneSubtasksAClosedRowIsNeitherATargetNorASource() {
        val r = shownRows()
        val sent = r.indexOfTask("t-sent")
        assertEquals(DropTarget.None, drop(r, task(r, "t-milk"), sent, 0.1f).target)
        assertEquals(DropTarget.None, drop(r, task(r, "t-sent"), r.indexOfTask("t-outline"), 0.1f).target)
        val inside = drop(r, task(r, "t-milk"), r.indexOfTask("t-report"), 0.5f)
        assertEquals(DropTarget.TaskMove("work", "t-report", 2), inside.target)
    }

    @Test
    fun aClosedTopLevelTaskStaysUndraggableWithDoneSubtasks() {
        val r = sidebarRows(
            reader,
            SidebarOptions(doneOpen = setOf("work"), hideScheduled = true, hideCompletedSubtasks = false),
            TasksPreviewData.NOW
        )
        val done = r.filterIsInstance<TaskRow>().first { it.id == "t-invoice" }
        val item = DragItem.Task(done.id, done.key)
        assertEquals(DropTarget.None, drop(r, item, r.indexOfTask("t-review"), 0.9f, rules = shownDone).target)
        val onIt = drop(r, task(r, "t-milk"), r.indexOfTask("t-invoice"), 0.1f, rules = shownDone)
        assertEquals(DropTarget.None, onIt.target)
    }
}
