// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Masks.kt (the field tables of
// web/src/lib/sync/rebase.ts `applyMask`), written by hand: a mask path is a snake_case proto field name (top level
// only); it maps to the Swift property of the same field. The web derives the table from the schema, so every field of
// the message is in it (the server rejects server-owned paths; rebase mirrors the patch either way). An unknown or
// nested path is ignored (the server is the authority); an unset patch value clears the field (a message field is
// cleared, a scalar takes its default). A field added to proto/ is added here in the same change (apps/ios/AGENTS.md
// invariant 4); `MasksTests` fails when a message gains a field this file does not map.
import TPProto

enum Masks {
    /// `cur` with every masked field of `patch` copied in order; the kinds must match (else `cur` unchanged).
    static func apply(_ cur: Row, _ patch: Row, _ paths: [String]) -> Row {
        switch (cur, patch) {
        case (.task(var c), .task(let p)):
            for path in paths { task(&c, p, path) }
            return .task(c)
        case (.list(var c), .list(let p)):
            for path in paths { list(&c, p, path) }
            return .list(c)
        case (.tag(var c), .tag(let p)):
            for path in paths { tag(&c, p, path) }
            return .tag(c)
        case (.userSettings(var c), .userSettings(let p)):
            for path in paths { settings(&c, p, path) }
            return .userSettings(c)
        default:
            return cur
        }
    }

    static let listPaths = [
        "id", "workspace_id", "parent_id", "name", "color", "emoji", "sort_key", "kind", "created_at",
        "updated_at", "deleted_at", "trash_batch_id", "cover", "goal_id",
    ]

    private static func list(_ c: inout PbList, _ p: PbList, _ path: String) {
        switch path {
        case "id": c.id = p.id
        case "workspace_id": c.workspaceID = p.workspaceID
        case "parent_id": c.parentID = p.parentID
        case "name": c.name = p.name
        case "color": c.color = p.color
        case "emoji": c.emoji = p.emoji
        case "sort_key": c.sortKey = p.sortKey
        case "kind": c.kind = p.kind
        case "cover": if p.hasCover { c.cover = p.cover } else { c.clearCover() }
        case "created_at": if p.hasCreatedAt { c.createdAt = p.createdAt } else { c.clearCreatedAt() }
        case "updated_at": if p.hasUpdatedAt { c.updatedAt = p.updatedAt } else { c.clearUpdatedAt() }
        case "deleted_at": if p.hasDeletedAt { c.deletedAt = p.deletedAt } else { c.clearDeletedAt() }
        case "trash_batch_id": c.trashBatchID = p.trashBatchID
        case "goal_id": c.goalID = p.goalID
        default: break
        }
    }

    static let taskPaths = [
        "id", "workspace_id", "list_id", "parent_task_id", "title", "description_md", "status", "priority",
        "sort_key", "completed_at", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz",
        "created_at", "updated_at", "deleted_at", "trash_batch_id", "rrule", "repeat_mode", "exdates",
        "reminders", "cover", "header_sort_key", "goal_id", "goal_sort_key", "pinned",
    ]

    private static func task(_ c: inout PbTask, _ p: PbTask, _ path: String) {
        switch path {
        case "id": c.id = p.id
        case "workspace_id": c.workspaceID = p.workspaceID
        case "list_id": c.listID = p.listID
        case "parent_task_id": c.parentTaskID = p.parentTaskID
        case "title": c.title = p.title
        case "description_md": c.descriptionMd = p.descriptionMd
        case "status": c.status = p.status
        case "priority": c.priority = p.priority
        case "sort_key": c.sortKey = p.sortKey
        case "completed_at": if p.hasCompletedAt { c.completedAt = p.completedAt } else { c.clearCompletedAt() }
        case "schedule_kind": c.scheduleKind = p.scheduleKind
        case "start_date": c.startDate = p.startDate
        case "end_date": c.endDate = p.endDate
        case "start_at": if p.hasStartAt { c.startAt = p.startAt } else { c.clearStartAt() }
        case "end_at": if p.hasEndAt { c.endAt = p.endAt } else { c.clearEndAt() }
        case "tz": c.tz = p.tz
        case "created_at": if p.hasCreatedAt { c.createdAt = p.createdAt } else { c.clearCreatedAt() }
        case "updated_at": if p.hasUpdatedAt { c.updatedAt = p.updatedAt } else { c.clearUpdatedAt() }
        case "deleted_at": if p.hasDeletedAt { c.deletedAt = p.deletedAt } else { c.clearDeletedAt() }
        case "trash_batch_id": c.trashBatchID = p.trashBatchID
        case "rrule": c.rrule = p.rrule
        case "repeat_mode": c.repeatMode = p.repeatMode
        case "exdates": c.exdates = p.exdates
        case "reminders": c.reminders = p.reminders
        case "cover": if p.hasCover { c.cover = p.cover } else { c.clearCover() }
        case "header_sort_key": c.headerSortKey = p.headerSortKey
        case "goal_id": c.goalID = p.goalID
        case "goal_sort_key": c.goalSortKey = p.goalSortKey
        case "pinned": c.pinned = p.pinned
        default: break
        }
    }

    static let tagPaths = [
        "id", "workspace_id", "name", "color", "sort_key", "created_at", "updated_at", "deleted_at", "trash_batch_id",
    ]

    private static func tag(_ c: inout PbTag, _ p: PbTag, _ path: String) {
        switch path {
        case "id": c.id = p.id
        case "workspace_id": c.workspaceID = p.workspaceID
        case "name": c.name = p.name
        case "color": c.color = p.color
        case "sort_key": c.sortKey = p.sortKey
        case "created_at": if p.hasCreatedAt { c.createdAt = p.createdAt } else { c.clearCreatedAt() }
        case "updated_at": if p.hasUpdatedAt { c.updatedAt = p.updatedAt } else { c.clearUpdatedAt() }
        case "deleted_at": if p.hasDeletedAt { c.deletedAt = p.deletedAt } else { c.clearDeletedAt() }
        case "trash_batch_id": c.trashBatchID = p.trashBatchID
        default: break
        }
    }

    static let settingsPaths = [
        "id", "workspace_id", "user_id", "week_start", "time_format", "default_duration_min", "created_at",
        "updated_at", "timezone", "default_reminders_timed", "default_reminders_all_day", "title_case",
        "hide_completed", "completion_sound", "highlight_weekends", "celebrations_off", "day_progress_today_only",
        "motto", "motto_hidden", "hide_notes", "theme", "theme_light", "theme_dark", "cursor_size",
        "sidebar_covers", "hide_completed_subtasks", "app_icon", "mascot_off", "mascot_sounds_off",
        "mascot_lighting", "night_hidden", "night_start_min", "night_end_min", "weather", "weather_place",
        "weather_lat", "weather_lon", "temperature_unit", "onboarding_pending", "done_keeps_date",
        "delete_needs_mod", "weekly_report_off", "pinned_goal_id", "stronger_grid", "pinned_goal_ids",
        "tab_navigation_off", "lifetime_offer_seen", "nav_hidden", "language", "assistants_money", "assistants_journal",
        "life_pages",
    ]

    private static func settings(_ c: inout PbUserSettings, _ p: PbUserSettings, _ path: String) {
        switch path {
        case "id": c.id = p.id
        case "workspace_id": c.workspaceID = p.workspaceID
        case "user_id": c.userID = p.userID
        case "week_start": c.weekStart = p.weekStart
        case "time_format": c.timeFormat = p.timeFormat
        case "default_duration_min": c.defaultDurationMin = p.defaultDurationMin
        case "created_at": if p.hasCreatedAt { c.createdAt = p.createdAt } else { c.clearCreatedAt() }
        case "updated_at": if p.hasUpdatedAt { c.updatedAt = p.updatedAt } else { c.clearUpdatedAt() }
        case "timezone": c.timezone = p.timezone
        case "default_reminders_timed": c.defaultRemindersTimed = p.defaultRemindersTimed
        case "default_reminders_all_day": c.defaultRemindersAllDay = p.defaultRemindersAllDay
        case "title_case": c.titleCase = p.titleCase
        case "hide_completed": c.hideCompleted = p.hideCompleted
        case "completion_sound": c.completionSound = p.completionSound
        case "highlight_weekends": c.highlightWeekends = p.highlightWeekends
        case "celebrations_off": c.celebrationsOff = p.celebrationsOff
        case "day_progress_today_only": c.dayProgressTodayOnly = p.dayProgressTodayOnly
        case "motto": c.motto = p.motto
        case "motto_hidden": c.mottoHidden = p.mottoHidden
        case "hide_notes": c.hideNotes = p.hideNotes
        case "theme": c.theme = p.theme
        case "theme_light": c.themeLight = p.themeLight
        case "theme_dark": c.themeDark = p.themeDark
        case "cursor_size": c.cursorSize = p.cursorSize
        case "sidebar_covers": c.sidebarCovers = p.sidebarCovers
        case "hide_completed_subtasks": c.hideCompletedSubtasks = p.hideCompletedSubtasks
        case "app_icon": c.appIcon = p.appIcon
        case "mascot_off": c.mascotOff = p.mascotOff
        case "mascot_sounds_off": c.mascotSoundsOff = p.mascotSoundsOff
        case "mascot_lighting": c.mascotLighting = p.mascotLighting
        case "night_hidden": c.nightHidden = p.nightHidden
        case "night_start_min": c.nightStartMin = p.nightStartMin
        case "night_end_min": c.nightEndMin = p.nightEndMin
        case "weather": c.weather = p.weather
        case "weather_place": c.weatherPlace = p.weatherPlace
        case "weather_lat": c.weatherLat = p.weatherLat
        case "weather_lon": c.weatherLon = p.weatherLon
        case "temperature_unit": c.temperatureUnit = p.temperatureUnit
        case "onboarding_pending": c.onboardingPending = p.onboardingPending
        case "done_keeps_date": c.doneKeepsDate = p.doneKeepsDate
        case "delete_needs_mod": c.deleteNeedsMod = p.deleteNeedsMod
        case "weekly_report_off": c.weeklyReportOff = p.weeklyReportOff
        case "pinned_goal_id": c.pinnedGoalID = p.pinnedGoalID
        case "stronger_grid": c.strongerGrid = p.strongerGrid
        case "pinned_goal_ids": c.pinnedGoalIds = p.pinnedGoalIds
        case "tab_navigation_off": c.tabNavigationOff = p.tabNavigationOff
        case "lifetime_offer_seen": c.lifetimeOfferSeen = p.lifetimeOfferSeen
        case "nav_hidden": c.navHidden = p.navHidden
        case "language": c.language = p.language
        case "assistants_money": c.assistantsMoney = p.assistantsMoney
        case "assistants_journal": c.assistantsJournal = p.assistantsJournal
        case "life_pages": c.lifePages = p.lifePages
        default: break
        }
    }
}
