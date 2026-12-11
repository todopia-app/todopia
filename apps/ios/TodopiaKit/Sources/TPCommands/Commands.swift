// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Commands.kt
// web/src/lib/commands/defs/index.ts and registry.ts: every command of this client in the web's registration (menu)
// order. Keys, sequences and the palette's variants are the UI's.

/// The registry: every command (for a palette and for tests), each id once.
public enum Commands {
    public static let all: [any AnyCommand] = [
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
        SettingsCommands.toggleNightOpen,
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
        SettingsCommands.themeDark,
    ]

    private static let byId: [String: any AnyCommand] = {
        let map = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        precondition(map.count == all.count, "commands: a duplicate command id")
        return map
    }()

    /// The command with this id, or nil.
    public static subscript(id: String) -> (any AnyCommand)? { byId[id] }

    /// The command with this id and argument type, or nil (what a palette row or a deep link runs).
    public static func command<A>(_ id: String, _: A.Type = A.self) -> Command<A>? { byId[id] as? Command<A> }
}
