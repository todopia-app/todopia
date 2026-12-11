// Port of web/src/lib/commands/defs/index.ts and registry.ts: every command of this client in the web's registration
// (menu) order. Keys, sequences and the palette's variants are the UI's.
package com.todopia.appmands

/** The registry: every command (for a future palette and for tests), each id once. */
object Commands {
    val all: List<Command<*>> = listOf(
        TaskEditCommands.create,
        TaskEditCommands.rename,
        TaskCloseCommands.toggleDone,
        TaskCloseCommands.toggleWontDo,
        TaskCloseCommands.delete,
        TaskCloseCommands.deleteRepeat,
        TaskPlaceCommands.move,
        TaskPlaceCommands.pickList,
        TaskEditCommands.setCover,
        TaskEditCommands.removeCover,
        TaskEditCommands.useListCover,
        TaskCloseCommands.toggleBacklog,
        TaskEditCommands.toNote,
        TaskEditCommands.toTask,
        TaskEditCommands.setPriority,
        TaskEditCommands.setDescription,
        TaskScheduleCommands.setSchedule,
        TaskScheduleCommands.headerMove,
        TaskScheduleCommands.unscheduleTo,
        TaskScheduleCommands.schedulePreset,
        TaskRepeatCommands.setRepeat,
        TaskScheduleCommands.setReminders,
        TaskRepeatCommands.skipOccurrence,
        TaskRepeatCommands.detachOccurrence,
        TaskPlaceCommands.indent,
        TaskPlaceCommands.outdent,
        TaskPlaceCommands.moveUp,
        TaskPlaceCommands.moveDown,
        TagCommands.addTag,
        TagCommands.removeTag,
        TagCommands.retag,
        TagCommands.rename,
        TagCommands.setColor,
        TagCommands.delete,
        TagCommands.trash,
        ListCommands.create,
        ListCommands.rename,
        ListCommands.setColor,
        ListCommands.setCover,
        ListCommands.removeCover,
        ListCommands.move,
        ListCommands.delete,
        ListCommands.trash,
        TrashCommands.restore,
        TrashCommands.purge,
        TrashCommands.purgeNow,
        TrashCommands.empty,
        TrashCommands.emptyNow,
        SettingsCommands.toggleCompleted,
        SettingsCommands.toggleNotes,
        SettingsCommands.toggleCompletedSubtasks,
        SettingsCommands.dayProgressDays,
        SettingsCommands.toggleWeekends,
        SettingsCommands.toggleNight,
        SettingsCommands.nightHours,
        SettingsCommands.weekStart,
        SettingsCommands.timeFormat,
        SettingsCommands.defaultDuration,
        SettingsCommands.defaultReminders,
        SettingsCommands.timeZone,
        SettingsCommands.titleCase,
        SettingsCommands.completionSound,
        SettingsCommands.cursorSize,
        SettingsCommands.appIcon,
        SettingsCommands.sidebarCovers,
        SettingsCommands.celebrations,
        SettingsCommands.moveDoneToToday,
        SettingsCommands.weeklyReport,
        SettingsCommands.motto,
        SettingsCommands.showMotto,
        SettingsCommands.theme,
        SettingsCommands.themeMatchSystem,
        SettingsCommands.themeLight,
        SettingsCommands.themeDark
    )

    private val byId: Map<String, Command<*>> = all.associateBy { it.id }

    init {
        check(byId.size == all.size) { "commands: a duplicate command id" }
    }

    /** The command with this id, or null. */
    operator fun get(id: String): Command<*>? = byId[id]
}
