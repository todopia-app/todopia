// The field tables of web/src/lib/sync/rebase.ts `applyMask`, written by hand: a mask path is a snake_case proto field
// name (top level only); it maps to the Wire field of the same name. The web derives the table from the schema, so
// every field of the message is in it (the server rejects server-owned paths; rebase mirrors the patch either way).
// An unknown or nested path is ignored (the server is the authority); an unset patch value clears the field.
// A field added to proto/ is added here in the same change (apps/android/AGENTS.md invariant 5); `MasksTest`
// fails when a message gains a field this file does not map.
package com.todopia.sync

import todopia.sync.v1.List as PbList
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.UserSettings

internal object Masks {
    /** [cur] with every masked field of [patch] copied in order; the kinds must match (else [cur] unchanged). */
    fun apply(cur: Row, patch: Row, paths: kotlin.collections.List<String>): Row = when {
        cur is Task && patch is Task -> paths.fold(cur) { t, p -> task(t, patch, p) }
        cur is PbList && patch is PbList -> paths.fold(cur) { l, p -> list(l, patch, p) }
        cur is Tag && patch is Tag -> paths.fold(cur) { t, p -> tag(t, patch, p) }
        cur is UserSettings && patch is UserSettings -> paths.fold(cur) { s, p -> settings(s, patch, p) }
        else -> cur
    }

    val LIST_PATHS =
        listOf(
            "id", "workspace_id", "parent_id", "name", "color", "emoji", "sort_key", "kind", "created_at",
            "updated_at", "deleted_at", "trash_batch_id", "cover", "goal_id"
        )

    private fun list(c: PbList, p: PbList, path: String): PbList = when (path) {
        "id" -> c.copy(id = p.id)
        "workspace_id" -> c.copy(workspace_id = p.workspace_id)
        "parent_id" -> c.copy(parent_id = p.parent_id)
        "name" -> c.copy(name = p.name)
        "color" -> c.copy(color = p.color)
        "emoji" -> c.copy(emoji = p.emoji)
        "sort_key" -> c.copy(sort_key = p.sort_key)
        "kind" -> c.copy(kind = p.kind)
        "cover" -> c.copy(cover = p.cover)
        "created_at" -> c.copy(created_at = p.created_at)
        "updated_at" -> c.copy(updated_at = p.updated_at)
        "deleted_at" -> c.copy(deleted_at = p.deleted_at)
        "trash_batch_id" -> c.copy(trash_batch_id = p.trash_batch_id)
        "goal_id" -> c.copy(goal_id = p.goal_id)
        else -> c
    }

    val TASK_PATHS =
        listOf(
            "id", "workspace_id", "list_id", "parent_task_id", "title", "description_md", "status", "priority",
            "sort_key", "completed_at", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz",
            "created_at", "updated_at", "deleted_at", "trash_batch_id", "rrule", "repeat_mode", "exdates",
            "reminders", "cover", "header_sort_key", "goal_id", "goal_sort_key", "pinned"
        )

    private fun task(c: Task, p: Task, path: String): Task = when (path) {
        "id" -> c.copy(id = p.id)
        "workspace_id" -> c.copy(workspace_id = p.workspace_id)
        "list_id" -> c.copy(list_id = p.list_id)
        "parent_task_id" -> c.copy(parent_task_id = p.parent_task_id)
        "title" -> c.copy(title = p.title)
        "description_md" -> c.copy(description_md = p.description_md)
        "status" -> c.copy(status = p.status)
        "priority" -> c.copy(priority = p.priority)
        "sort_key" -> c.copy(sort_key = p.sort_key)
        "completed_at" -> c.copy(completed_at = p.completed_at)
        "schedule_kind" -> c.copy(schedule_kind = p.schedule_kind)
        "start_date" -> c.copy(start_date = p.start_date)
        "end_date" -> c.copy(end_date = p.end_date)
        "start_at" -> c.copy(start_at = p.start_at)
        "end_at" -> c.copy(end_at = p.end_at)
        "tz" -> c.copy(tz = p.tz)
        "created_at" -> c.copy(created_at = p.created_at)
        "updated_at" -> c.copy(updated_at = p.updated_at)
        "deleted_at" -> c.copy(deleted_at = p.deleted_at)
        "trash_batch_id" -> c.copy(trash_batch_id = p.trash_batch_id)
        "rrule" -> c.copy(rrule = p.rrule)
        "repeat_mode" -> c.copy(repeat_mode = p.repeat_mode)
        "exdates" -> c.copy(exdates = p.exdates)
        "reminders" -> c.copy(reminders = p.reminders)
        "cover" -> c.copy(cover = p.cover)
        "header_sort_key" -> c.copy(header_sort_key = p.header_sort_key)
        "goal_id" -> c.copy(goal_id = p.goal_id)
        "goal_sort_key" -> c.copy(goal_sort_key = p.goal_sort_key)
        "pinned" -> c.copy(pinned = p.pinned)
        else -> c
    }

    val TAG_PATHS =
        listOf(
            "id", "workspace_id", "name", "color", "sort_key", "created_at", "updated_at", "deleted_at",
            "trash_batch_id"
        )

    private fun tag(c: Tag, p: Tag, path: String): Tag = when (path) {
        "id" -> c.copy(id = p.id)
        "workspace_id" -> c.copy(workspace_id = p.workspace_id)
        "name" -> c.copy(name = p.name)
        "color" -> c.copy(color = p.color)
        "sort_key" -> c.copy(sort_key = p.sort_key)
        "created_at" -> c.copy(created_at = p.created_at)
        "updated_at" -> c.copy(updated_at = p.updated_at)
        "deleted_at" -> c.copy(deleted_at = p.deleted_at)
        "trash_batch_id" -> c.copy(trash_batch_id = p.trash_batch_id)
        else -> c
    }

    val SETTINGS_PATHS =
        listOf(
            "id", "workspace_id", "user_id", "week_start", "time_format", "default_duration_min", "created_at",
            "updated_at", "timezone", "default_reminders_timed", "default_reminders_all_day", "title_case",
            "hide_completed", "completion_sound", "highlight_weekends", "celebrations_off", "day_progress_today_only",
            "motto", "motto_hidden", "hide_notes", "theme", "theme_light", "theme_dark", "cursor_size",
            "sidebar_covers", "hide_completed_subtasks", "app_icon", "mascot_off", "mascot_sounds_off",
            "mascot_lighting", "night_hidden", "night_start_min", "night_end_min", "weather", "weather_place",
            "weather_lat", "weather_lon", "temperature_unit", "onboarding_pending", "done_keeps_date",
            "delete_needs_mod", "weekly_report_off", "pinned_goal_id", "stronger_grid",
            "pinned_goal_ids", "tab_navigation_off", "lifetime_offer_seen", "nav_hidden", "language",
            "assistants_money", "assistants_journal", "life_pages"
        )

    private fun settings(c: UserSettings, p: UserSettings, path: String): UserSettings = when (path) {
        "id" -> c.copy(id = p.id)
        "workspace_id" -> c.copy(workspace_id = p.workspace_id)
        "user_id" -> c.copy(user_id = p.user_id)
        "week_start" -> c.copy(week_start = p.week_start)
        "time_format" -> c.copy(time_format = p.time_format)
        "default_duration_min" -> c.copy(default_duration_min = p.default_duration_min)
        "created_at" -> c.copy(created_at = p.created_at)
        "updated_at" -> c.copy(updated_at = p.updated_at)
        "timezone" -> c.copy(timezone = p.timezone)
        "default_reminders_timed" -> c.copy(default_reminders_timed = p.default_reminders_timed)
        "default_reminders_all_day" -> c.copy(default_reminders_all_day = p.default_reminders_all_day)
        "title_case" -> c.copy(title_case = p.title_case)
        "hide_completed" -> c.copy(hide_completed = p.hide_completed)
        "completion_sound" -> c.copy(completion_sound = p.completion_sound)
        "highlight_weekends" -> c.copy(highlight_weekends = p.highlight_weekends)
        "celebrations_off" -> c.copy(celebrations_off = p.celebrations_off)
        "day_progress_today_only" -> c.copy(day_progress_today_only = p.day_progress_today_only)
        "motto" -> c.copy(motto = p.motto)
        "motto_hidden" -> c.copy(motto_hidden = p.motto_hidden)
        "hide_notes" -> c.copy(hide_notes = p.hide_notes)
        "theme" -> c.copy(theme = p.theme)
        "theme_light" -> c.copy(theme_light = p.theme_light)
        "theme_dark" -> c.copy(theme_dark = p.theme_dark)
        "cursor_size" -> c.copy(cursor_size = p.cursor_size)
        "sidebar_covers" -> c.copy(sidebar_covers = p.sidebar_covers)
        "hide_completed_subtasks" -> c.copy(hide_completed_subtasks = p.hide_completed_subtasks)
        "app_icon" -> c.copy(app_icon = p.app_icon)
        "mascot_off" -> c.copy(mascot_off = p.mascot_off)
        "mascot_sounds_off" -> c.copy(mascot_sounds_off = p.mascot_sounds_off)
        "mascot_lighting" -> c.copy(mascot_lighting = p.mascot_lighting)
        "night_hidden" -> c.copy(night_hidden = p.night_hidden)
        "night_start_min" -> c.copy(night_start_min = p.night_start_min)
        "night_end_min" -> c.copy(night_end_min = p.night_end_min)
        "weather" -> c.copy(weather = p.weather)
        "weather_place" -> c.copy(weather_place = p.weather_place)
        "weather_lat" -> c.copy(weather_lat = p.weather_lat)
        "weather_lon" -> c.copy(weather_lon = p.weather_lon)
        "temperature_unit" -> c.copy(temperature_unit = p.temperature_unit)
        "onboarding_pending" -> c.copy(onboarding_pending = p.onboarding_pending)
        "done_keeps_date" -> c.copy(done_keeps_date = p.done_keeps_date)
        "delete_needs_mod" -> c.copy(delete_needs_mod = p.delete_needs_mod)
        "weekly_report_off" -> c.copy(weekly_report_off = p.weekly_report_off)
        "pinned_goal_id" -> c.copy(pinned_goal_id = p.pinned_goal_id)
        "stronger_grid" -> c.copy(stronger_grid = p.stronger_grid)
        "pinned_goal_ids" -> c.copy(pinned_goal_ids = p.pinned_goal_ids)
        "tab_navigation_off" -> c.copy(tab_navigation_off = p.tab_navigation_off)
        "lifetime_offer_seen" -> c.copy(lifetime_offer_seen = p.lifetime_offer_seen)
        "nav_hidden" -> c.copy(nav_hidden = p.nav_hidden)
        "language" -> c.copy(language = p.language)
        "assistants_money" -> c.copy(assistants_money = p.assistants_money)
        "assistants_journal" -> c.copy(assistants_journal = p.assistants_journal)
        "life_pages" -> c.copy(life_pages = p.life_pages)
        else -> c
    }
}
