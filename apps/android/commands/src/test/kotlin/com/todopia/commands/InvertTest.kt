// Port of web/src/lib/commands/invert.test.ts
package com.todopia.appmands

import com.squareup.wire.FieldMask
import com.todopia.model.store.MapPlannerReader
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Attachment
import todopia.sync.v1.CoverSource
import todopia.sync.v1.DayReminder
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.Reminder
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

// UUIDv7-shaped client mutation ids (rebase stamps a DELETE with the embedded time).
private const val M1 = "018f0000-0000-7000-8000-000000000001"
private const val M2 = "018f0000-0000-7000-8000-000000000002"
private const val M3 = "018f0000-0000-7000-8000-000000000003"

private fun ts(ms: Long): Instant = Instant.ofEpochMilli(ms)

private fun pre(
    tasks: List<Task> = emptyList(),
    lists: List<PbList> = emptyList(),
    tags: List<Tag> = emptyList(),
    links: List<TaskTag> = emptyList(),
    settings: UserSettings? = null
) = MapPlannerReader(
    lists = lists.associateBy { it.id },
    tasks = tasks.associateBy { it.id },
    tags = tags.associateBy { it.id },
    taskTags = links.associateBy { it.id },
    settings = settings
)

private fun mut(
    cmid: String,
    op: Op,
    id: String,
    entity: EntityKind = EntityKind.ENTITY_KIND_TASK,
    paths: List<String>? = null,
    batch: String = "",
    task: Task? = null,
    list: PbList? = null,
    tag: Tag? = null,
    link: TaskTag? = null,
    settings: UserSettings? = null,
    attachment: Attachment? = null
): Mutation {
    val kind = when {
        list != null -> EntityKind.ENTITY_KIND_LIST
        tag != null -> EntityKind.ENTITY_KIND_TAG
        link != null -> EntityKind.ENTITY_KIND_TASK_TAG
        settings != null -> EntityKind.ENTITY_KIND_USER_SETTINGS
        attachment != null -> EntityKind.ENTITY_KIND_ATTACHMENT
        else -> entity
    }
    return Mutation(
        client_mut_id = cmid,
        op = op,
        id = id,
        entity = kind,
        mask = paths?.let { FieldMask(it) },
        trash_batch_id = batch,
        task = task?.copy(id = id),
        list = list?.copy(id = id),
        tag = tag?.copy(id = id),
        task_tag = link?.copy(id = id),
        user_settings = settings?.copy(id = id),
        attachment = attachment?.copy(id = id)
    )
}

private fun row(
    id: String,
    over: (Task) -> Task = {
        it
    }
) = over(Task(id = id, workspace_id = "w", list_id = "l1", title = id, sort_key = "a"))

private fun dayReminders(vararg codes: Pair<Int, Int>) = codes.map { (d, m) ->
    Reminder(day = DayReminder(days_before = d, minute = m))
}

private val TASK_OWNED =
    listOf("id", "workspace_id", "completed_at", "created_at", "updated_at", "deleted_at", "trash_batch_id")

class InvertTest {
    @Test
    fun theCreateFieldListsMirrorTheServersClientSettableCreateFields() {
        assertEquals(
            listOf(
                "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key",
                "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode",
                "exdates", "reminders", "header_sort_key", "cover"
            ),
            TASK_CREATE_FIELDS
        )
        assertEquals(listOf("parent_id", "name", "color", "emoji", "sort_key", "kind"), LIST_CREATE_FIELDS)
        assertEquals(listOf("name", "color", "sort_key"), TAG_CREATE_FIELDS)
        assertEquals(listOf("task_id", "tag_id"), TASK_TAG_CREATE_FIELDS)
    }

    @Test
    fun createInvertsToPurgeOfTheSameId() {
        val inv = invertStep(listOf(mut(M1, Op.OP_CREATE, "t1", paths = listOf("title"), task = Task())), pre())
        assertEquals(1, inv.size)
        assertEquals(Op.OP_PURGE, inv[0].op)
        assertEquals("t1", inv[0].id)
        assertEquals(EntityKind.ENTITY_KIND_TASK, inv[0].entity)
        assertEquals("", inv[0].client_mut_id)
        assertNull(inv[0].task)
    }

    @Test
    fun purgeOfADoneTaskInvertsToACreateOfEveryClientSettableFieldAndNoServerOwnedOne() {
        val p = row("t1") {
            it.copy(
                parent_task_id = "t0", title = "Done thing", description_md = "notes",
                status = TaskStatus.TASK_STATUS_DONE, priority = 2, sort_key = "b",
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED, start_at = ts(1_000), end_at = ts(2_000),
                tz = "Europe/Sofia", completed_at = ts(3_000), created_at = ts(500), updated_at = ts(3_000)
            )
        }
        val c = invertStep(listOf(mut(M1, Op.OP_PURGE, "t1")), pre(listOf(p))).single()
        assertEquals(Op.OP_CREATE, c.op)
        assertEquals("", c.client_mut_id)
        assertEquals(TASK_CREATE_FIELDS, c.mask?.paths)
        for (owned in TASK_OWNED) assertTrue(owned !in c.mask!!.paths)
        val v = assertNotNull(c.task)
        assertEquals(
            Task(
                id = "t1", list_id = "l1", parent_task_id = "t0", title = "Done thing", description_md = "notes",
                status = TaskStatus.TASK_STATUS_DONE, priority = 2, sort_key = "b",
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
                start_at = ts(
                    1_000
                ),
                end_at = ts(2_000), tz = "Europe/Sofia"
            ),
            v
        )
    }

    @Test
    fun aCreateCarryingTheRepeatFieldsInvertsToPurgeAndThatPurgeBackToACreateOfThem() {
        val fields = Task(
            list_id = "l1", title = "Stand-up", status = TaskStatus.TASK_STATUS_TODO, sort_key = "b",
            schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY, start_date = "2026-11-16", end_date = "2026-11-16",
            rrule = "FREQ=WEEKLY;BYDAY=MO", repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION,
            exdates = listOf(
                "2026-11-23"
            )
        )
        val created = mut(M1, Op.OP_CREATE, "t1", paths = TASK_CREATE_FIELDS, task = fields)
        assertEquals(listOf(Op.OP_PURGE), invertStep(listOf(created), pre()).map { it.op })
        val c = invertStep(listOf(mut(M2, Op.OP_PURGE, "t1")), pre(listOf(fields.copy(id = "t1")))).single()
        assertEquals(TASK_CREATE_FIELDS, c.mask?.paths)
        assertEquals("FREQ=WEEKLY;BYDAY=MO", c.task?.rrule)
        assertEquals(RepeatMode.REPEAT_MODE_COMPLETION, c.task?.repeat_mode)
        assertEquals(listOf("2026-11-23"), c.task?.exdates)
    }

    @Test
    fun purgeOfACoveredTaskCarriesTheCoverAndACoverChangeInvertsToThePreviousOneOrNone() {
        fun cover(photo: String) =
            TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "/fixtures/cover.jpg", photo_id = photo)
        val before = row("t1") { it.copy(cover = cover("old")) }
        val c = invertStep(listOf(mut(M1, Op.OP_PURGE, "t1")), pre(listOf(before))).single()
        assertTrue("cover" in c.mask!!.paths)
        assertEquals(before.cover, c.task?.cover)
        val set = mut(M1, Op.OP_UPDATE, "t1", paths = listOf("cover"), task = Task(cover = cover("new")))
        val back = invertStep(listOf(set), pre(listOf(before))).single()
        assertEquals(listOf("cover"), back.mask?.paths)
        assertEquals("old", back.task?.cover?.photo_id)
        val none = invertStep(listOf(set), pre(listOf(row("t1")))).single()
        assertEquals(listOf("cover"), none.mask?.paths)
        assertNull(none.task?.cover)
    }

    @Test
    fun aCreateCarryingRemindersInvertsToPurgeAndThatPurgeBackToACreateOfThem() {
        val fields = Task(
            list_id = "l1",
            title = "Stand-up",
            status = TaskStatus.TASK_STATUS_TODO,
            sort_key = "b",
            schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
            start_date = "2026-11-16",
            end_date = "2026-11-16",
            reminders = dayReminders(1 to 540, 0 to 540)
        )
        val created = mut(M1, Op.OP_CREATE, "t1", paths = TASK_CREATE_FIELDS, task = fields)
        assertEquals(listOf(Op.OP_PURGE), invertStep(listOf(created), pre()).map { it.op })
        val c = invertStep(listOf(mut(M2, Op.OP_PURGE, "t1")), pre(listOf(fields.copy(id = "t1")))).single()
        assertTrue("reminders" in c.mask!!.paths)
        assertEquals(dayReminders(1 to 540, 0 to 540), c.task?.reminders)
    }

    @Test
    fun purgeOfATaskMadeOnThisDeviceMasksTheUnsetRepeatMode() {
        val c = invertStep(
            listOf(mut(M1, Op.OP_PURGE, "t1")),
            pre(listOf(row("t1") { it.copy(repeat_mode = RepeatMode.REPEAT_MODE_UNSPECIFIED) }))
        ).single()
        assertTrue("repeat_mode" in c.mask!!.paths)
        assertEquals(RepeatMode.REPEAT_MODE_UNSPECIFIED, c.task?.repeat_mode)
    }

    @Test
    fun purgeOfAListInvertsToACreateWithEveryClientSettableListField() {
        val p = PbList(
            id = "l2", workspace_id = "w", parent_id = "l1", name = "Work", color = "#f00", emoji = "x", sort_key = "c",
            kind = ListKind.LIST_KIND_CUSTOM, created_at = ts(1)
        )
        val c = invertStep(listOf(mut(M1, Op.OP_PURGE, "l2", list = PbList())), pre(lists = listOf(p))).single()
        assertEquals(Op.OP_CREATE, c.op)
        assertEquals(EntityKind.ENTITY_KIND_LIST, c.entity)
        assertEquals(LIST_CREATE_FIELDS, c.mask?.paths)
        assertEquals(
            PbList(
                id = "l2",
                parent_id = "l1",
                name = "Work",
                color = "#f00",
                emoji = "x",
                sort_key = "c",
                kind = ListKind.LIST_KIND_CUSTOM
            ),
            c.list
        )
    }

    @Test
    fun anUpdateInvertsToAnUpdateWithTheOldValue() {
        val inv = invertStep(
            listOf(mut(M1, Op.OP_UPDATE, "t1", paths = listOf("title"), task = Task(title = "New"))),
            pre(listOf(row("t1") { it.copy(title = "Old", description_md = "keep") }))
        ).single()
        assertEquals(Op.OP_UPDATE, inv.op)
        assertEquals(listOf("title"), inv.mask?.paths)
        assertEquals(Task(id = "t1", title = "Old"), inv.task)
    }

    @Test
    fun anUpdateOfAFieldThePreImageDoesNotHaveClearsIt() {
        val inv = invertStep(
            listOf(
                mut(M1, Op.OP_UPDATE, "t1", paths = listOf("description_md"), task = Task(description_md = "added"))
            ),
            pre(listOf(row("t1")))
        ).single()
        assertEquals(listOf("description_md"), inv.mask?.paths)
        assertEquals("", inv.task?.description_md)
    }

    @Test
    fun deleteInvertsToRestoreOfItsBatchAndRestoreToDelete() {
        val del = invertStep(listOf(mut(M1, Op.OP_DELETE, "t1", batch = "b")), pre(listOf(row("t1")))).single()
        assertEquals(Op.OP_RESTORE, del.op)
        assertEquals("b", del.trash_batch_id)
        val res = invertStep(
            listOf(mut(M1, Op.OP_RESTORE, "t1", batch = "b")),
            pre(listOf(row("t1") { it.copy(deleted_at = ts(1), trash_batch_id = "b") }))
        ).single()
        assertEquals(Op.OP_DELETE, res.op)
        assertEquals("b", res.trash_batch_id)
    }

    @Test
    fun aRestoreBringsItsBatchBackSoALaterUpdateOfAnotherRowOfTheBatchIsInverted() {
        val inv = invertStep(
            listOf(
                mut(M1, Op.OP_RESTORE, "root", batch = "b"),
                mut(
                    M2,
                    Op.OP_UPDATE,
                    "child",
                    paths = listOf("status"),
                    task = Task(status = TaskStatus.TASK_STATUS_BACKLOG)
                ),
                // Another batch stays trashed: no inverse.
                mut(
                    M3,
                    Op.OP_UPDATE,
                    "other",
                    paths = listOf("status"),
                    task = Task(status = TaskStatus.TASK_STATUS_BACKLOG)
                )
            ),
            pre(
                listOf(
                    row("root") { it.copy(deleted_at = ts(1), trash_batch_id = "b") },
                    row("child") {
                        it.copy(
                            parent_task_id = "root",
                            status = TaskStatus.TASK_STATUS_TODO,
                            deleted_at = ts(1),
                            trash_batch_id = "b"
                        )
                    },
                    row("other") {
                        it.copy(status = TaskStatus.TASK_STATUS_TODO, deleted_at = ts(1), trash_batch_id = "x")
                    }
                )
            )
        )
        assertEquals(listOf(Op.OP_UPDATE to "child", Op.OP_DELETE to "root"), inv.map { it.op to it.id })
        assertEquals(TaskStatus.TASK_STATUS_TODO, inv[0].task?.status)
        // A RESTORE without a batch id brings no batch back.
        assertEquals(
            listOf(Op.OP_DELETE),
            invertStep(
                listOf(
                    mut(M1, Op.OP_RESTORE, "root", batch = ""),
                    mut(M2, Op.OP_UPDATE, "child", paths = listOf("title"), task = Task(title = "t"))
                ),
                pre(listOf(row("root") { it.copy(deleted_at = ts(1)) }, row("child") { it.copy(deleted_at = ts(1)) }))
            ).map { it.op }
        )
        // A RESTORE that has no inverse (another batch) restores nothing.
        assertEquals(
            emptyList(),
            invertStep(
                listOf(
                    mut(M1, Op.OP_RESTORE, "root", batch = "x"),
                    mut(M2, Op.OP_UPDATE, "child", paths = listOf("title"), task = Task(title = "t"))
                ),
                pre(
                    listOf(
                        row("root") { it.copy(deleted_at = ts(1), trash_batch_id = "b") },
                        row("child") { it.copy(deleted_at = ts(1), trash_batch_id = "x") }
                    )
                )
            )
        )
    }

    @Test
    fun noInverseForAMissingTarget() {
        assertEquals(
            emptyList(),
            invertStep(listOf(mut(M1, Op.OP_UPDATE, "nope", paths = listOf("title"), task = Task(title = "x"))), pre())
        )
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_DELETE, "nope", batch = "b")), pre()))
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_PURGE, "nope")), pre()))
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_RESTORE, "nope", batch = "b")), pre()))
    }

    @Test
    fun noInverseForUpdateOrDeleteOfATrashedTaskOrRestoreOfALiveOne() {
        val trashed = pre(listOf(row("t1") { it.copy(deleted_at = ts(1), trash_batch_id = "b") }))
        assertEquals(
            emptyList(),
            invertStep(listOf(mut(M1, Op.OP_UPDATE, "t1", paths = listOf("title"), task = Task(title = "x"))), trashed)
        )
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_DELETE, "t1", batch = "c")), trashed))
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_RESTORE, "t1", batch = "b")), pre(listOf(row("t1")))))
        // Trashed in another batch.
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_RESTORE, "t1", batch = "x")), trashed))
    }

    @Test
    fun twoUpdatesOfOneTaskInvertInReverseOrderOverTheRunningOverlay() {
        val inv = invertStep(
            listOf(
                mut(M1, Op.OP_UPDATE, "t1", paths = listOf("title"), task = Task(title = "B")),
                mut(M2, Op.OP_UPDATE, "t1", paths = listOf("title"), task = Task(title = "C"))
            ),
            pre(listOf(row("t1") { it.copy(title = "A") }))
        )
        assertEquals(listOf("B", "A"), inv.map { it.task?.title })
    }

    @Test
    fun createThenUpdateInOneStepSeesTheCreatedEntity() {
        val inv = invertStep(
            listOf(
                mut(M1, Op.OP_CREATE, "t9", paths = listOf("title"), task = Task(title = "first")),
                mut(M2, Op.OP_UPDATE, "t9", paths = listOf("title"), task = Task(title = "second"))
            ),
            pre()
        )
        assertEquals(listOf(Op.OP_UPDATE, Op.OP_PURGE), inv.map { it.op })
        assertEquals("first", inv[0].task?.title)
    }

    @Test
    fun anUpdateAfterADeleteOfTheSameTaskInOneStepHasNoInverse() {
        val inv = invertStep(
            listOf(
                mut(M1, Op.OP_DELETE, "t1", batch = "b"),
                mut(M2, Op.OP_UPDATE, "t1", paths = listOf("title"), task = Task(title = "x"))
            ),
            pre(listOf(row("t1")))
        )
        assertEquals(listOf(Op.OP_RESTORE), inv.map { it.op })
    }

    @Test
    fun tasksAndListsWithTheSameIdDoNotShareAnOverlayEntry() {
        val inv = invertStep(
            listOf(mut(M1, Op.OP_UPDATE, "x", paths = listOf("name"), list = PbList(name = "N"))),
            pre(listOf(row("x")), listOf(PbList(id = "x", name = "Old")))
        ).single()
        assertEquals(EntityKind.ENTITY_KIND_LIST, inv.entity)
        assertEquals("Old", inv.list?.name)
    }

    @Test
    fun aLinkPurgeInvertsToACreateWithTaskIdAndTagIdOnly() {
        val p =
            TaskTag(
                id = "t1:g1",
                workspace_id = "w",
                task_id = "t1",
                tag_id = "g1",
                created_at = ts(1),
                updated_at = ts(2)
            )
        val c = invertStep(
            listOf(mut(M1, Op.OP_PURGE, p.id, entity = EntityKind.ENTITY_KIND_TASK_TAG)),
            pre(links = listOf(p))
        ).single()
        assertEquals(Op.OP_CREATE, c.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK_TAG, c.entity)
        assertEquals(listOf("task_id", "tag_id"), c.mask?.paths)
        assertEquals(TaskTag(id = "t1:g1", task_id = "t1", tag_id = "g1"), c.task_tag)
    }

    @Test
    fun aLinkCreateInvertsToAPurgeOfTheLink() {
        val inv = invertStep(
            listOf(
                mut(
                    M1,
                    Op.OP_CREATE,
                    "t1:g1",
                    paths = listOf("task_id", "tag_id"),
                    link = TaskTag(task_id = "t1", tag_id = "g1")
                )
            ),
            pre()
        ).single()
        assertEquals(Op.OP_PURGE, inv.op)
        assertEquals(EntityKind.ENTITY_KIND_TASK_TAG, inv.entity)
        assertNull(inv.task_tag)
    }

    @Test
    fun noInverseForACreateOfALinkThePreImageAlreadyHas() {
        val create =
            mut(
                M1,
                Op.OP_CREATE,
                "t1:g1",
                paths = listOf("task_id", "tag_id"),
                link = TaskTag(task_id = "t1", tag_id = "g1")
            )
        assertEquals(
            emptyList(),
            invertStep(listOf(create), pre(links = listOf(TaskTag(id = "t1:g1", task_id = "t1", tag_id = "g1"))))
        )
    }

    @Test
    fun noInverseForAnUpdateDeleteOrRestoreOfALink() {
        val links = pre(links = listOf(TaskTag(id = "t1:g1", task_id = "t1", tag_id = "g1")))
        val e = EntityKind.ENTITY_KIND_TASK_TAG
        assertEquals(
            emptyList(),
            invertStep(
                listOf(mut(M1, Op.OP_UPDATE, "t1:g1", paths = listOf("tag_id"), link = TaskTag(tag_id = "g2"))),
                links
            )
        )
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_DELETE, "t1:g1", entity = e, batch = "b")), links))
        assertEquals(emptyList(), invertStep(listOf(mut(M1, Op.OP_RESTORE, "t1:g1", entity = e, batch = "b")), links))
    }

    @Test
    fun aTagUpdateInvertsToTheOldName() {
        val inv = invertStep(
            listOf(mut(M1, Op.OP_UPDATE, "g1", paths = listOf("name"), tag = Tag(name = "home"))),
            pre(tags = listOf(Tag(id = "g1", name = "work", color = "blue")))
        ).single()
        assertEquals(EntityKind.ENTITY_KIND_TAG, inv.entity)
        assertEquals(listOf("name"), inv.mask?.paths)
        assertEquals(Tag(id = "g1", name = "work"), inv.tag)
    }

    @Test
    fun aTagDeleteInvertsToRestoreAndARestoreToDelete() {
        val tagEntity = EntityKind.ENTITY_KIND_TAG
        val del = invertStep(
            listOf(mut(M1, Op.OP_DELETE, "g1", entity = tagEntity, batch = "b")),
            pre(tags = listOf(Tag(id = "g1")))
        ).single()
        assertEquals(Op.OP_RESTORE to "b", del.op to del.trash_batch_id)
        assertEquals(tagEntity, del.entity)
        val res = invertStep(
            listOf(mut(M1, Op.OP_RESTORE, "g1", entity = tagEntity, batch = "b")),
            pre(tags = listOf(Tag(id = "g1", deleted_at = ts(1), trash_batch_id = "b")))
        ).single()
        assertEquals(Op.OP_DELETE to "b", res.op to res.trash_batch_id)
    }

    @Test
    fun noInverseForUpdateOrDeleteOfATrashedTag() {
        val trashed = pre(tags = listOf(Tag(id = "g1", deleted_at = ts(1), trash_batch_id = "b")))
        assertEquals(
            emptyList(),
            invertStep(listOf(mut(M1, Op.OP_UPDATE, "g1", paths = listOf("name"), tag = Tag(name = "x"))), trashed)
        )
        assertEquals(
            emptyList(),
            invertStep(listOf(mut(M1, Op.OP_DELETE, "g1", entity = EntityKind.ENTITY_KIND_TAG, batch = "c")), trashed)
        )
    }

    @Test
    fun aTagPurgeInvertsToACreateOfNameColorAndSortKey() {
        val p = Tag(id = "g1", workspace_id = "w", name = "work", color = "green", sort_key = "c", created_at = ts(1))
        val c = invertStep(
            listOf(mut(M1, Op.OP_PURGE, "g1", entity = EntityKind.ENTITY_KIND_TAG)),
            pre(tags = listOf(p))
        ).single()
        assertEquals(Op.OP_CREATE, c.op)
        assertEquals(listOf("name", "color", "sort_key"), c.mask?.paths)
        assertEquals(Tag(id = "g1", name = "work", color = "green", sort_key = "c"), c.tag)
    }

    @Test
    fun aTagCreateAndItsLinkCreateInOneStepInvertToLinkPurgeThenTagPurge() {
        val inv = invertStep(
            listOf(
                mut(M1, Op.OP_CREATE, "g9", paths = listOf("name", "color", "sort_key"), tag = Tag(name = "new")),
                mut(
                    M2,
                    Op.OP_CREATE,
                    "t1:g9",
                    paths = listOf("task_id", "tag_id"),
                    link = TaskTag(task_id = "t1", tag_id = "g9")
                )
            ),
            pre(listOf(row("t1")))
        )
        assertEquals(
            listOf(
                Triple(Op.OP_PURGE, EntityKind.ENTITY_KIND_TASK_TAG, "t1:g9"),
                Triple(Op.OP_PURGE, EntityKind.ENTITY_KIND_TAG, "g9")
            ),
            inv.map { Triple(it.op, it.entity, it.id) }
        )
    }

    @Test
    fun aTagAndATaskWithTheSameIdDoNotShareAnOverlayEntry() {
        val inv = invertStep(
            listOf(mut(M1, Op.OP_UPDATE, "x", paths = listOf("name"), tag = Tag(name = "N"))),
            pre(listOf(row("x") { it.copy(title = "task") }), tags = listOf(Tag(id = "x", name = "Old")))
        ).single()
        assertEquals(EntityKind.ENTITY_KIND_TAG, inv.entity)
        assertEquals("Old", inv.tag?.name)
    }

    @Test
    fun aSettingsUpdateInvertsToTheOldMaskedValue() {
        val row = UserSettings(id = "s1", user_id = "u1", week_start = 1, default_duration_min = 30)
        val inv = invertStep(
            listOf(mut(M1, Op.OP_UPDATE, "s1", paths = listOf("week_start"), settings = UserSettings(week_start = 7))),
            pre(settings = row)
        ).single()
        assertEquals(Op.OP_UPDATE, inv.op)
        assertEquals(listOf("week_start"), inv.mask?.paths)
        assertEquals(UserSettings(id = "s1", week_start = 1), inv.user_settings)
    }

    @Test
    fun anUpdateOfTheReminderSettingsRestoresTheOldZoneAndDefaults() {
        val timed = listOf(Reminder(before_min = 15))
        val row = UserSettings(id = "s1", user_id = "u1", timezone = "Europe/Berlin", default_reminders_timed = timed)
        val inv = invertStep(
            listOf(
                mut(
                    M1,
                    Op.OP_UPDATE,
                    "s1",
                    paths = listOf("timezone"),
                    settings = UserSettings(timezone = "Asia/Tokyo")
                ),
                mut(
                    M2,
                    Op.OP_UPDATE,
                    "s1",
                    paths = listOf("default_reminders_timed", "default_reminders_all_day"),
                    settings = UserSettings(default_reminders_all_day = dayReminders(0 to 540))
                )
            ),
            pre(settings = row)
        )
        assertEquals(
            listOf(listOf("default_reminders_timed", "default_reminders_all_day"), listOf("timezone")),
            inv.map {
                it.mask?.paths
            }
        )
        assertEquals(timed, inv[0].user_settings?.default_reminders_timed)
        assertEquals(emptyList(), inv[0].user_settings?.default_reminders_all_day)
        assertEquals("Europe/Berlin", inv[1].user_settings?.timezone)
    }

    @Test
    fun aMissingSettingsRowHasNoInverse() {
        val m = mut(M1, Op.OP_UPDATE, "s1", paths = listOf("week_start"), settings = UserSettings(week_start = 7))
        assertEquals(emptyList(), invertStep(listOf(m), pre()))
        // Another user's row id is not the signed-in user's row.
        assertEquals(emptyList(), invertStep(listOf(m), pre(settings = UserSettings(id = "s2"))))
    }

    @Test
    fun anAttachmentCreateHasNoInverseAndAStepHoldingOneInvertsOnlyTheRest() {
        val create =
            mut(
                M1,
                Op.OP_CREATE,
                "a1",
                paths = listOf("task_id", "name"),
                attachment = Attachment(task_id = "t1", name = "a.pdf")
            )
        assertEquals(emptyList(), invertStep(listOf(create), pre(listOf(row("t1")))))
        val rename = mut(M2, Op.OP_UPDATE, "t1", paths = listOf("title"), task = Task(title = "new"))
        val inv = invertStep(listOf(create, rename), pre(listOf(row("t1") { it.copy(title = "old") }))).single()
        assertEquals(EntityKind.ENTITY_KIND_TASK, inv.entity)
    }
}
