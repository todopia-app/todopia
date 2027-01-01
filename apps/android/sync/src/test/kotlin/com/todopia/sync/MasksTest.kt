package com.todopia.sync

import com.squareup.wire.FieldMask
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import todopia.sync.v1.AppIcon
import todopia.sync.v1.CompletionSound
import todopia.sync.v1.CoverSource
import todopia.sync.v1.CursorSize
import todopia.sync.v1.DayReminder
import todopia.sync.v1.LifePages
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.MascotLighting
import todopia.sync.v1.Reminder
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.SidebarCovers
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TimeFormat
import todopia.sync.v1.UserSettings

/** The hand-written field tables of `Masks` cover every field of proto/ and copy each to itself. */
class MasksTest {
    private fun protoFields(message: String): List<String> {
        val proto = File(System.getProperty("tp.repoRoot"), "proto/todopia/sync/v1/entities.proto").readText()
        val body = proto.substringAfter("message $message {").substringBefore("\n}")
        val field = Regex("""^\s*(?:repeated\s+)?[\w.]+\s+(\w+)\s*=\s*\d+\s*;""")
        return body.lines().mapNotNull { field.find(it)?.groupValues?.get(1) }
    }

    @Test
    fun everyProtoFieldIsInItsTable() {
        assertEquals(protoFields("List").sorted(), Masks.LIST_PATHS.sorted())
        assertEquals(protoFields("Task").sorted(), Masks.TASK_PATHS.sorted())
        assertEquals(protoFields("Tag").sorted(), Masks.TAG_PATHS.sorted())
        assertEquals(protoFields("UserSettings").sorted(), Masks.SETTINGS_PATHS.sorted())
    }

    private fun allPaths(patch: Row, paths: List<String>, empty: Row) {
        assertEquals(
            patch,
            Rebase.rebase(
                empty,
                listOf(mut("m", todopia.sync.v1.Op.OP_UPDATE, "x", patch).copy(mask = FieldMask(paths)))
            )
        )
    }

    @Test
    fun everyListPathCopiesItsOwnField() {
        val p =
            PbList(
                id = "x", workspace_id = "w", parent_id = "p", name = "n", color = "c", emoji = "e", sort_key = "s",
                kind = ListKind.LIST_KIND_CUSTOM, created_at = ts(1000), updated_at = ts(2000), deleted_at = ts(9000),
                trash_batch_id = "b", cover = TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "l"),
                goal_id = "g"
            )
        allPaths(p, Masks.LIST_PATHS, PbList())
    }

    @Test
    fun everyTaskPathCopiesItsOwnField() {
        val p =
            Task(
                id = "x", workspace_id = "w", list_id = "l", parent_task_id = "p", title = "t", description_md = "d",
                status = TaskStatus.TASK_STATUS_DONE, priority = 3, sort_key = "s", completed_at = ts(1000),
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED, start_date = "2026-01-01", end_date = "2026-01-02",
                start_at = ts(2000), end_at = ts(3000), tz = "Europe/Berlin", created_at = ts(4000),
                updated_at = ts(5000), deleted_at = ts(9000), trash_batch_id = "b", rrule = "FREQ=DAILY",
                repeat_mode = RepeatMode.REPEAT_MODE_COMPLETION, exdates = listOf("2026-01-03"),
                reminders = listOf(
                    Reminder(before_min = 15)
                ),
                cover = TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "r"),
                header_sort_key = "h", goal_id = "g", goal_sort_key = "k", pinned = true
            )
        allPaths(p, Masks.TASK_PATHS, Task())
    }

    @Test
    fun everyTagPathCopiesItsOwnField() {
        val p =
            Tag(
                id = "x", workspace_id = "w", name = "n", color = "c", sort_key = "s", created_at = ts(1),
                updated_at = ts(2), deleted_at = ts(9000), trash_batch_id = "b"
            )
        allPaths(p, Masks.TAG_PATHS, Tag())
    }

    @Test
    fun everySettingsPathCopiesItsOwnField() {
        val p =
            UserSettings(
                id = "x", workspace_id = "w", user_id = "u", week_start = 1, time_format = TimeFormat.TIME_FORMAT_H12,
                default_duration_min = 45, created_at = ts(1), updated_at = ts(2), timezone = "Europe/Berlin",
                default_reminders_timed = listOf(Reminder(before_min = 5)),
                default_reminders_all_day = listOf(Reminder(day = DayReminder(days_before = 1, minute = 540))),
                title_case = true, hide_completed = true, completion_sound = CompletionSound.COMPLETION_SOUND_GLASS,
                highlight_weekends = true, celebrations_off = true, day_progress_today_only = true, motto = "m",
                motto_hidden = true, hide_notes = true, theme = "paper", theme_light = "mint", theme_dark = "olive",
                cursor_size = CursorSize.CURSOR_SIZE_BIG, sidebar_covers = SidebarCovers.SIDEBAR_COVERS_THUMBNAIL,
                hide_completed_subtasks = true, app_icon = AppIcon.APP_ICON_REALISTIC, mascot_off = true,
                mascot_sounds_off = true, mascot_lighting = MascotLighting.MASCOT_LIGHTING_SOFT, night_hidden = true,
                night_start_min = 60, night_end_min = 420, weekly_report_off = true,
                pinned_goal_id = "g", stronger_grid = true, pinned_goal_ids = listOf("g", "h"),
                tab_navigation_off = true, lifetime_offer_seen = true, nav_hidden = true, language = "ru",
                assistants_money = true, assistants_journal = true,
                life_pages = LifePages.LIFE_PAGES_ON
            )
        allPaths(p, Masks.SETTINGS_PATHS, UserSettings())
    }
}
