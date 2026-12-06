package com.todopia.seed

import com.todopia.sync.Kind
import com.todopia.sync.StoreChange
import com.todopia.sync.StoreReader
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import todopia.sync.v1.Attachment
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

class ShowcaseTest {
    private val zone = ZoneId.of("Europe/Chisinau")

    // A Wednesday at 11:00: the story's morning is done, its afternoon to come.
    private val today = LocalDate.of(2026, 12, 2)
    private val now = today.atTime(LocalTime.of(11, 0)).atZone(zone).toInstant()
    private fun showcase(theme: String = "light") = Showcase(today, zone, now, theme)

    @Test
    fun anEmptyAccountGetsTheDemoWeek() {
        val store = FakeStore()
        store.apply(showcase().plan(store))
        assertEquals(listOf("Inbox") + Showcase.LISTS.map { it.first }, store.lists.values.map { it.name })
        val top = store.tasks.values.filter { it.parent_task_id.isEmpty() }
        // Every day of the week from Monday holds timed tasks, and the past ones are done.
        val monday = today.minusDays((today.dayOfWeek.value - 1).toLong())
        val days = top.filter { it.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED }
            .map { java.time.Instant.ofEpochMilli(it.start_at!!.toEpochMilli()).atZone(zone).toLocalDate() }
            .toSet()
        assertTrue((0L until 7L).all { monday.plusDays(it) in days }, "$days")
        val team = top.single { it.title == "Team meeting" }
        assertEquals(TaskStatus.TASK_STATUS_DONE, team.status)
        assertEquals(TaskStatus.TASK_STATUS_TODO, top.single { it.title == "Lunch with Anna" }.status)
        assertTrue(top.count { it.cover != null } >= 5)
        assertEquals(2, top.count { it.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY })
        assertEquals(TaskStatus.TASK_STATUS_NOTE, top.single { it.title == "Lisbon ideas" }.status)
        // A subtask belongs to its parent's list.
        val sub = store.tasks.values.first { it.parent_task_id.isNotEmpty() }
        assertEquals(store.tasks.getValue(sub.parent_task_id).list_id, sub.list_id)
    }

    @Test
    fun theServersRulesHold() {
        for (t in showcase().plan(FakeStore()).mapNotNull { it.task }) {
            assertTrue(t.sort_key.matches(Regex("[0-9A-Za-z]*[1-9A-Za-z]")), "sort key ${t.sort_key}")
            if (t.status == TaskStatus.TASK_STATUS_NOTE) {
                assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, t.schedule_kind)
                assertEquals(0, t.priority)
            }
            if (t.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED) assertTrue(t.end_at!! > t.start_at!!, t.title)
        }
    }

    @Test
    fun theThemeAndTheMottoGoToTheSettings() {
        val store = FakeStore(UserSettings(id = "s"))
        val m = showcase("paper").plan(store).single { it.entity == EntityKind.ENTITY_KIND_USER_SETTINGS }
        assertEquals(listOf("theme", "motto", "week_start"), m.mask!!.paths)
        assertEquals("paper", m.user_settings!!.theme)
    }

    @Test
    fun aSecondRunAddsNothingAndAnotherThemeChangesOnlyTheSettings() {
        val store = FakeStore(UserSettings(id = "s"))
        store.apply(showcase().plan(store))
        assertEquals(emptyList(), showcase().plan(store))
        val next = showcase("midnight").plan(store)
        assertEquals(listOf(EntityKind.ENTITY_KIND_USER_SETTINGS), next.map { it.entity })
        assertEquals(listOf("theme"), next.single().mask!!.paths)
    }

    private class FakeStore(override var settings: UserSettings? = null) : StoreReader {
        override val lists =
            linkedMapOf("inbox" to PbList(id = "inbox", name = "Inbox", kind = ListKind.LIST_KIND_INBOX))
        override val tasks = LinkedHashMap<String, Task>()
        override val tags = LinkedHashMap<String, Tag>()
        override val taskTags = LinkedHashMap<String, TaskTag>()
        override val attachments = emptyMap<String, Attachment>()

        override fun revision(kind: Kind): Long = 0

        override fun addListener(listener: (StoreChange) -> Unit): AutoCloseable = AutoCloseable {}

        fun apply(plan: List<Mutation>) {
            for (m in plan) {
                when {
                    m.op == Op.OP_CREATE && m.list != null -> lists[m.id] = m.list!!

                    m.op == Op.OP_CREATE && m.task != null -> tasks[m.id] = m.task!!

                    m.op == Op.OP_UPDATE && m.user_settings != null -> {
                        val patch = m.user_settings!!
                        var row = settings!!
                        for (p in m.mask!!.paths) {
                            row = when (p) {
                                "theme" -> row.copy(theme = patch.theme)
                                "motto" -> row.copy(motto = patch.motto)
                                "week_start" -> row.copy(week_start = patch.week_start)
                                else -> error("unexpected path $p")
                            }
                        }
                        settings = row
                    }

                    else -> error("unexpected $m")
                }
            }
        }
    }
}
