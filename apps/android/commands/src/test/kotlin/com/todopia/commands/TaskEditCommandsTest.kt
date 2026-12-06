// Port of the task.create / rename / setDescription / setPriority / removeCover cases of
// web/src/lib/commands/defs/defs.test.ts ("task commands", "task commands for lists, priority and moves",
// "subtask commands", "cover commands") and of the convert cases ("Notes: convert").
package com.todopia.appmands

import com.todopia.core.SortKeys
import com.todopia.model.mutation.paths
import com.todopia.model.schedule.Schedule
import com.todopia.model.tasktag.linkId
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.CoverSource
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Op
import todopia.sync.v1.Reminder as PbReminder
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.TaskCover

class TaskEditCommandsTest {
    private val create = TaskEditCommands.create

    private fun createdId(h: Harness) = h.store.calls.last()[0].id

    @Test
    fun aBlankTitleIsUnavailableAndSoIsAStoreWithoutAnInbox() {
        val h = harness()
        assertFalse(h.available(create, TaskCreate("  ")))
        assertEquals(RunOutcome.Unavailable, h.run(create, TaskCreate("  ")))
        assertTrue(h.store.calls.isEmpty())
        assertFalse(Harness(FakeStore()).available(create, TaskCreate("x")))
    }

    @Test
    fun createAddsOneCleanedTaskAtTheEndOfTheInboxAndSaysWhichOne() {
        val first = SortKeys.between(null, null)
        val h = harness(tasks = listOf(top("a", first)))
        val out = h.run(create, TaskCreate("  Buy milk\u0000 "))
        val m = h.store.calls.single().single()
        assertEquals(Op.OP_CREATE to EntityKind.ENTITY_KIND_TASK, m.op to m.entity)
        assertEquals(RunOutcome.Ran(TaskCreated(m.id)), out)
        val t = assertNotNull(h.task(m.id))
        assertEquals(Triple(INBOX, "Buy milk", TODO), Triple(t.list_id, t.title, t.status))
        assertTrue(t.sort_key > first)
        assertEquals(listOf("list_id", "title", "status", "priority", "schedule_kind", "sort_key"), m.paths)
    }

    @Test
    fun createWithAClientMadeIdUsesItAndRefusesATakenOne() {
        val h = harness(tasks = listOf(top("taken", "a")))
        assertFalse(h.available(create, TaskCreate("x", id = "taken")))
        h.run(create, TaskCreate("x", id = uid(7)))
        assertEquals(uid(7), createdId(h))
    }

    @Test
    fun createAtTheTopGoesBeforeEverySibling() {
        val h = harness(tasks = listOf(top("a", "b"), top("b", "c")))
        h.run(create, TaskCreate("first", top = true))
        assertTrue(h.task(createdId(h))!!.sort_key < "b")
    }

    @Test
    fun createWithAScheduleIsOneUndoStepAndUndoHardDeletesIt() {
        val h = harness()
        val timed = berlin("2026-11-16", 600, 660)
        h.roundTrip(create, TaskCreate("Call", schedule = timed))
        val t = h.task(createdId(h))!!
        assertEquals(ScheduleKind.SCHEDULE_KIND_TIMED, t.schedule_kind)
        assertEquals("Europe/Berlin", t.tz)
        h.runner.undo()
        assertNull(h.task(t.id))
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun createTakesAnAllDayScheduleAndTheDefaultRemindersOfItsKind() {
        val h =
            harness(
                settings = settings {
                    it.copy(
                        default_reminders_all_day = listOf(
                            PbReminder(day = todopia.sync.v1.DayReminder(days_before = 0, minute = 540))
                        )
                    )
                }
            )
        h.run(create, TaskCreate("Trip", schedule = Schedule.AllDay("2026-11-16", "2026-11-18")))
        val t = h.task(createdId(h))!!
        assertEquals(
            Triple(ScheduleKind.SCHEDULE_KIND_ALL_DAY, "2026-11-16", "2026-11-18"),
            Triple(t.schedule_kind, t.start_date, t.end_date)
        )
        assertEquals(1, t.reminders.size)
        assertTrue("reminders" in h.store.calls.last()[0].paths)
    }

    @Test
    fun createIsUnavailableForAnInvalidScheduleOrABacklogTaskWithADate() {
        val h = harness()
        val t = berlin("2026-11-16", 600, 660)
        assertFalse(h.available(create, TaskCreate("x", schedule = t.copy(endAt = t.startAt))))
        assertFalse(h.available(create, TaskCreate("x", schedule = Schedule.AllDay("2026-11-18", "2026-11-16"))))
        assertFalse(h.available(create, TaskCreate("x", schedule = t, backlog = true)))
        assertTrue(h.available(create, TaskCreate("x", backlog = true)))
    }

    @Test
    fun createNeverReusesTheKeyOfACompletedOrTrashedTask() {
        for (hide in listOf("done", "delete")) {
            val h = harness()
            val ids = ArrayList<String>()
            fun add(title: String) {
                h.run(create, TaskCreate(title))
                ids += createdId(h)
            }
            add("A")
            add("B")
            if (hide ==
                "done"
            ) {
                h.run(TaskCloseCommands.toggleDone, Subject(ids[1]))
            } else {
                h.run(TaskCloseCommands.delete, Subject(ids[1]))
            }
            add("C")
            val keys = ids.map { h.task(it)!!.sort_key }
            assertEquals(3, keys.toSet().size, "$hide: $keys")
            assertTrue(keys[0] < keys[1] && keys[1] < keys[2], "$hide: $keys")
        }
    }

    @Test
    fun createGoesToAnExplicitLiveListATrashedOrMissingOneIsUnavailable() {
        val h = harness(lists = listOf(list("w"), list("gone") { it.copy(deleted_at = Instant.EPOCH) }))
        h.run(create, TaskCreate("X", listId = "w"))
        assertEquals("w", h.task(createdId(h))!!.list_id)
        assertFalse(h.available(create, TaskCreate("X", listId = "gone")))
        assertFalse(h.available(create, TaskCreate("X", listId = "nope")))
    }

    @Test
    fun createWithAPriorityAndATagIsOneStepWithTheLink() {
        val g = uid(9)
        val h = harness(tags = listOf(tag(g, "work")))
        val sent = h.roundTrip(create, TaskCreate("X", id = uid(1), priority = 3, tagId = g))
        assertEquals(listOf(EntityKind.ENTITY_KIND_TASK, EntityKind.ENTITY_KIND_TASK_TAG), sent.map { it.entity })
        assertEquals(linkId(uid(1), g, com.todopia.core.Ids::uuidv5), sent[1].id)
        assertEquals(3, h.task(uid(1))!!.priority)
        assertFalse(h.available(create, TaskCreate("X", priority = 4)))
    }

    @Test
    fun createWithAParentAppendsToItsChildrenInItsListAndReopensADoneParentChainInOneStep() {
        val h = harness(
            lists = listOf(list("w")),
            tasks = listOf(
                top("p", "a", "w", DONE),
                sub("c", "p", "a", "w", DONE),
                sub("last", "c", "m", "w").copy(deleted_at = Instant.EPOCH)
            )
        )
        // The list argument is ignored: a subtask's list is its parent's.
        h.roundTrip(create, TaskCreate("  New ", parentId = "c", listId = INBOX))
        val created = h.task(createdId(h))!!
        assertEquals(listOf("New", "w", "c"), listOf(created.title, created.list_id, created.parent_task_id))
        assertTrue(created.sort_key > "m", "after the trashed last child too")
        assertEquals(TODO, h.task("c")!!.status)
        assertEquals(TODO, h.task("p")!!.status)
    }

    @Test
    fun createUnderABacklogParentIsBacklog() {
        val h = harness(tasks = listOf(top("p", "a", status = BACKLOG)))
        h.run(create, TaskCreate("child", parentId = "p"))
        assertEquals(BACKLOG, h.task(createdId(h))!!.status)
        assertFalse(
            h.available(
                create,
                TaskCreate("dated", parentId = "p", schedule = Schedule.AllDay("2026-11-16", "2026-11-16"))
            )
        )
    }

    @Test
    fun createWithAParentIsUnavailableForAMissingOrTrashedParentAndAtDepth10() {
        val chain = (2..10).map { sub("d$it", "d${it - 1}", "a") }
        val h = harness(tasks = listOf(top("dead", "a").copy(deleted_at = Instant.EPOCH), top("d1", "b")) + chain)
        assertFalse(h.available(create, TaskCreate("x", parentId = "nope")))
        assertFalse(h.available(create, TaskCreate("x", parentId = "dead")))
        assertTrue(h.available(create, TaskCreate("x", parentId = "d9")))
        assertFalse(h.available(create, TaskCreate("x", parentId = "d10")))
    }

    @Test
    fun createWithADescriptionWritesItAndRefusesOneOverTheLimit() {
        val h = harness()
        h.run(create, TaskCreate("x", description = "notes"))
        assertEquals("notes", h.task(createdId(h))!!.description_md)
        assertFalse(h.available(create, TaskCreate("x", description = "a".repeat(100 * 1024 + 1))))
    }

    @Test
    fun renameNeedsALiveTaskAndACleanedDifferentTitle() {
        val h = harness(tasks = listOf(top("a", "a").copy(title = "A")))
        val rename = TaskEditCommands.rename
        assertFalse(h.available(rename, TaskRename("a", "A")))
        assertFalse(h.available(rename, TaskRename("a", "  A ")))
        assertFalse(h.available(rename, TaskRename("a", " ")))
        assertFalse(h.available(rename, TaskRename("zzz", "B")))
        val sent = h.roundTrip(rename, TaskRename("a", " B "))
        assertEquals(listOf("title"), sent.single().paths)
        assertEquals("B", h.task("a")!!.title)
    }

    @Test
    fun setDescriptionIsOneUpdateWithTheSessionsCoalesceKey() {
        val h = harness(tasks = listOf(top("a", "a")))
        val r = h.result(TaskEditCommands.setDescription, TaskDescription("a", "md", "s1")) as CommandResult.Data
        assertEquals("desc:a:s1", r.coalesce)
        assertEquals(listOf("description_md"), r.mutations.single().paths)
        assertFalse(h.available(TaskEditCommands.setDescription, TaskDescription("a", "md", "")))
        assertFalse(h.available(TaskEditCommands.setDescription, TaskDescription("a", "", "s1")), "unchanged")
    }

    @Test
    fun theDescriptionLimitIs100KbOfUtf8Not100kCharacters() {
        val h = harness(tasks = listOf(top("a", "a")))
        val c = TaskEditCommands.setDescription
        val limit = 100 * 1024
        assertTrue(h.available(c, TaskDescription("a", "a".repeat(limit), "s")))
        assertFalse(h.available(c, TaskDescription("a", "a".repeat(limit + 1), "s")))
        assertFalse(h.available(c, TaskDescription("a", "€".repeat(40_000), "s")))
        assertTrue(h.available(c, TaskDescription("a", "€".repeat(34_000), "s")))
    }

    @Test
    fun theSavesOfOneSessionAreOneUndoStepThatRestoresTheTextFromBeforeTheFirst() {
        val h = harness(tasks = listOf(top("a", "a").copy(description_md = "start")))
        val c = TaskEditCommands.setDescription
        h.run(c, TaskDescription("a", "one", "s1"))
        h.run(c, TaskDescription("a", "one two", "s1"))
        h.run(c, TaskDescription("a", "one two three", "s1"))
        assertEquals(3, h.store.calls.size)
        h.runner.undo()
        assertEquals("start", h.task("a")!!.description_md)
        assertFalse(h.runner.canUndo.value)
        h.runner.redo()
        assertEquals("one two three", h.task("a")!!.description_md)
        h.run(c, TaskDescription("a", "later", "s2"))
        h.runner.undo()
        assertEquals("one two three", h.task("a")!!.description_md)
    }

    @Test
    fun setPriorityWritesPriorityOnlyAndIsANoOpForTheCurrentOne() {
        val h = harness(tasks = listOf(top("a", "a").copy(priority = 1)))
        val c = TaskEditCommands.setPriority
        assertTrue(h.available(c, TaskPriority("a", 1)))
        assertEquals(RunOutcome.Unavailable, h.run(c, TaskPriority("a", 1)))
        assertTrue(h.store.calls.isEmpty())
        val sent = h.roundTrip(c, TaskPriority("a", 3))
        assertEquals(listOf("priority"), sent.single().paths)
        assertEquals(3, h.task("a")!!.priority)
        assertFalse(h.available(c, TaskPriority("nope", 2)))
        assertFalse(h.available(c, TaskPriority("a", 4)))
    }

    @Test
    fun aNoteTakesNoPriority() {
        val h = harness(tasks = listOf(top("n", "a", status = NOTE)))
        assertFalse(h.available(TaskEditCommands.setPriority, TaskPriority("n", 3)))
    }

    @Test
    fun removeCoverIsAvailableWithACoverOnlyAndUndoBringsItBack() {
        val cover = TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "/fixtures/cover.jpg", photo_id = "p")
        val h = harness(tasks = listOf(top("a", "a").copy(cover = cover), top("b", "b")))
        assertFalse(h.available(TaskEditCommands.removeCover, TaskRef("b")))
        val sent = h.roundTrip(TaskEditCommands.removeCover, TaskRef("a"))
        assertEquals(listOf("cover"), sent.single().paths)
        assertNull(h.task("a")!!.cover)
        h.runner.undo()
        assertEquals(cover, h.task("a")!!.cover)
    }

    // "list cover commands (list covers spec §4.4, §4.5)"
    private val listCover =
        TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "/fixtures/l.jpg?ixid=l", photo_id = "pl")
    private val none = TaskCover(source = CoverSource.COVER_SOURCE_NONE)

    private fun coverLists() = listOf(
        list("w") { it.copy(name = "a", sort_key = "b", cover = listCover) },
        list("n") { it.copy(name = "b", sort_key = "c") }
    )

    private fun own(photo: String) =
        TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "/o.jpg", photo_id = photo)

    @Test
    fun removeCoverUnderAListCoverWritesNoneElseClearsAndIsUnavailableWhereNothingShows() {
        val h = harness(
            tasks = listOf(
                top("own", "a", "w").copy(cover = own("po")),
                top("inh", "b", "w"),
                top("hid", "c", "w").copy(cover = none),
                top("bare", "d", "n"),
                top("own2", "e", "n").copy(cover = own("p2"))
            ),
            lists = coverLists()
        )
        val sent = h.roundTrip(TaskEditCommands.removeCover, TaskRef("own"))
        assertEquals(listOf("cover"), sent.single().paths)
        assertEquals(CoverSource.COVER_SOURCE_NONE, h.task("own")!!.cover?.source)
        assertEquals("", h.task("own")!!.cover?.photo_id)
        assertTrue(h.available(TaskEditCommands.removeCover, TaskRef("inh")))
        assertFalse(h.available(TaskEditCommands.removeCover, TaskRef("hid")))
        assertFalse(h.available(TaskEditCommands.removeCover, TaskRef("bare")))
        h.roundTrip(TaskEditCommands.removeCover, TaskRef("own2"))
        assertNull(h.task("own2")!!.cover)
    }

    @Test
    fun useListCoverIsForAnOwnOrNoneCoverUnderAListCoverAndClearsTheField() {
        val h = harness(
            tasks = listOf(
                top("own", "a", "w").copy(cover = own("po")),
                top("hid", "b", "w").copy(cover = none),
                top("inh", "c", "w"),
                top("o2", "d", "n").copy(cover = own("p2"))
            ),
            lists = coverLists()
        )
        assertEquals("Use list cover", TaskEditCommands.useListCover.title)
        assertTrue(h.available(TaskEditCommands.useListCover, TaskRef("own")))
        assertTrue(h.available(TaskEditCommands.useListCover, TaskRef("hid")))
        assertFalse(h.available(TaskEditCommands.useListCover, TaskRef("inh")))
        assertFalse(h.available(TaskEditCommands.useListCover, TaskRef("o2")))
        val sent = h.roundTrip(TaskEditCommands.useListCover, TaskRef("hid"))
        assertEquals(listOf("cover"), sent.single().paths)
        assertNull(h.task("hid")!!.cover)
    }

    @Test
    fun setCoverIsOneMaskedUpdateAnEqualCoverIsNoStepAndUndoRestores() {
        val h = harness(tasks = listOf(top("a", "a", "w")), lists = coverLists())
        val sent = h.roundTrip(TaskEditCommands.setCover, TaskCoverSet("a", own("p1")))
        assertEquals(listOf("cover"), sent.single().paths)
        assertEquals("p1", h.task("a")!!.cover?.photo_id)
        val calls = h.store.calls.size
        assertEquals(RunOutcome.Unavailable, h.run(TaskEditCommands.setCover, TaskCoverSet("a", own("p1"))))
        assertEquals(calls, h.store.calls.size)
        assertFalse(h.available(TaskEditCommands.setCover, TaskCoverSet("gone", own("p1"))))
        h.runner.undo()
        assertNull(h.task("a")!!.cover)
    }

    @Test
    fun listSetCoverIsOneMaskedUpdateNullForAnEqualOrNoneCoverAndUndoRemovesIt() {
        val h = harness(lists = coverLists())
        assertFalse(h.available(ListCommands.setCover, ListCoverSet("n", none)))
        assertEquals(RunOutcome.Unavailable, h.run(ListCommands.setCover, ListCoverSet("w", listCover)))
        assertTrue(h.store.calls.isEmpty())
        val sent = h.roundTrip(ListCommands.setCover, ListCoverSet("n", listCover))
        assertEquals(listOf("cover"), sent.single().paths)
        assertEquals("pl", h.store.lists["n"]!!.cover?.photo_id)
        h.runner.undo()
        assertNull(h.store.lists["n"]!!.cover)
        assertTrue(ListCommands.setCover.internal)
    }

    @Test
    fun listRemoveCoverNeedsACoverAndIsAllowedOnTheInbox() {
        val h = harness(lists = coverLists())
        assertEquals("Remove cover", ListCommands.removeCover.title)
        assertFalse(h.available(ListCommands.removeCover, ListRef("n")))
        assertFalse(h.available(ListCommands.removeCover, ListRef(INBOX)))
        h.roundTrip(ListCommands.removeCover, ListRef("w"))
        assertNull(h.store.lists["w"]!!.cover)
        assertTrue(h.available(ListCommands.setCover, ListCoverSet(INBOX, listCover)))
        h.roundTrip(ListCommands.setCover, ListCoverSet(INBOX, listCover))
        assertTrue(h.available(ListCommands.removeCover, ListRef(INBOX)))
    }

    @Test
    fun toNoteClearsWhatANoteCannotHaveAndUndoRestoresIt() {
        val dated = allDay(top("a", "a"), "2026-11-16").copy(
            priority = 2,
            header_sort_key = "k",
            reminders = listOf(PbReminder(day = todopia.sync.v1.DayReminder(days_before = 0, minute = 540)))
        )
        val h = harness(tasks = listOf(dated, top("n", "b", status = NOTE)))
        assertFalse(h.available(TaskEditCommands.toNote, TaskRef("n")))
        val sent = h.roundTrip(TaskEditCommands.toNote, TaskRef("a"))
        val t = h.task("a")!!
        assertEquals(NOTE, t.status)
        assertEquals(ScheduleKind.SCHEDULE_KIND_NONE, t.schedule_kind)
        assertEquals(0, t.priority)
        assertEquals("", t.header_sort_key)
        assertTrue(t.reminders.isEmpty())
        assertEquals("status", sent.single().paths.first())
    }

    @Test
    fun toNoteOfABacklogTaskTakesItsBacklogSubtreeOut() {
        val h = harness(tasks = listOf(top("p", "a", status = BACKLOG), sub("c", "p", "a", status = BACKLOG)))
        val sent = h.roundTrip(TaskEditCommands.toNote, TaskRef("p"))
        assertEquals(listOf("p", "c"), sent.map { it.id })
        assertEquals(TODO, h.task("c")!!.status)
    }

    @Test
    fun toTaskMakesANoteToDoAndReopensADoneParentChain() {
        val h = harness(tasks = listOf(top("p", "a", status = DONE), sub("n", "p", "a", status = NOTE), top("t", "b")))
        assertFalse(h.available(TaskEditCommands.toTask, TaskRef("t")))
        h.roundTrip(TaskEditCommands.toTask, TaskRef("n"))
        assertEquals(TODO, h.task("n")!!.status)
        assertEquals(TODO, h.task("p")!!.status)
    }

    @Test
    fun toTaskUnderABacklogParentIsBacklog() {
        val h = harness(tasks = listOf(top("p", "a", status = BACKLOG), sub("n", "p", "a", status = NOTE)))
        h.run(TaskEditCommands.toTask, TaskRef("n"))
        assertEquals(BACKLOG, h.task("n")!!.status)
    }
}
