// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/SettingsCommands.kt
// The synced preferences of web/src/lib/commands/defs/settings.ts, defs/sidebar.ts (toggleCompleted, toggleNotes,
// toggleCompletedSubtasks) and defs/calendar.ts (dayProgressDays, toggleWeekends, toggleNight, nightHours, toggleNightOpen) (M3a §6.6, ADR 0011): one-field
// UPDATEs of the user's `user_settings` row with `undo: false` (sent through the runner, never on the undo stack),
// except the motto's text and line, which are undoable as on the web. Unavailable while the row has not arrived; the
// current value stays available (a menu keeps all its rows) and running it does nothing.
import TPCore
import TPModel
import TPProto

public enum SettingsCommands {
    /// A preference: available when `valid` and the row has arrived; `set` nil (unchanged) does nothing.
    private static func preference<A>(
        _ id: String,
        _ title: String,
        valid: @escaping @Sendable (CommandContext, A) -> Bool = { _, _ in true },
        set: @escaping @Sendable (PbUserSettings, A) -> PbMutation?
    ) -> Command<A> {
        Command<A>(id, title, available: { ctx, a in ctx.row != nil && valid(ctx, a) }) { ctx, a in
            guard let row = ctx.row, valid(ctx, a) else { return nil }
            return stepOf(set(row, a), undo: false)
        }
    }

    /// 0 follows the locale, 1 Monday ... 7 Sunday.
    public static let weekStart = preference(
        "settings.weekStart",
        "Week start",
        valid: { (_, d: Int) in isWeekStart(d) },
        set: setWeekStart
    )

    public static let timeFormat = preference("settings.timeFormat", "Time format", set: setTimeFormat)

    /// 5-1440 minutes in steps of 5.
    public static let defaultDuration = preference(
        "settings.defaultDuration",
        "Default duration",
        valid: { (_, m: Int) in isDefaultDuration(m) },
        set: setDefaultDuration
    )

    private static func defaultsValid(_ a: DefaultReminders) -> Bool {
        canonical(a.reminders)?.allSatisfy { $0.kind == a.kind } == true
    }

    /// M5c A4: one kind's default reminders (`[]` is "None"); with reminders and not quiet, `.defaultReminderSet`
    /// (A23).
    public static let defaultReminders = Command<DefaultReminders>(
        "settings.defaultReminders",
        "Default reminder",
        available: { ctx, a in ctx.row != nil && defaultsValid(a) }
    ) { ctx, a in
        guard let row = ctx.row, defaultsValid(a),
              let m = setDefaultReminders(row, a.kind, a.reminders) else { return nil }
        return .data(
            mutations: [m],
            undo: false,
            info: !a.quiet && !a.reminders.isEmpty ? .defaultReminderSet : nil
        )
    }

    /// M5c A5, A39: the zone all-day reminders fire on.
    public static let timeZone = preference(
        "settings.timeZone",
        "Reminder time zone",
        valid: { (_, z: String) in Zones.isZoneName(z) },
        set: setTimeZone
    )

    /// Display titles in Title Case (the stored title never changes).
    public static let titleCase = preference("settings.titleCase", "Title case", set: setTitleCase)

    /// Choosing a sound plays it, even the current one (`.previewSound`); Off is silent.
    public static let completionSound = Command<CompletionSoundChoice>(
        "settings.completionSound",
        "Completion sound",
        available: { ctx, _ in ctx.row != nil }
    ) { ctx, a in
        guard let row = ctx.row else { return nil }
        let preview: CompletionSoundChoice? = a == .off ? nil : a
        if let m = setCompletionSound(row, a) {
            return .data(mutations: [m], undo: false, info: preview.map { .previewSound($0) })
        }
        return preview.map { .effect(.previewSound($0)) }
    }

    /// How big a theme's own pointer shows (a web-only setting, synced).
    public static let cursorSize = preference("settings.cursorSize", "Cursor size", set: setCursorSize)

    /// The home-screen icon's style (app icons spec 2026-11-29 §4): the chosen theme's icon in Plastic or Realistic, or
    /// the Standard brand mark. The shell applies it (`AppIcons`); iOS shows its own alert on the change.
    public static let appIcon = preference("settings.appIcon", "App icon", set: setAppIcon)

    /// List covers: how a cover shows on a row of the Tasks screen (a photo behind it, or a thumbnail beside it).
    public static let sidebarCovers = preference("settings.sidebarCovers", "Sidebar covers", set: setSidebarCovers)

    /// The gamification switch (the row stores `celebrations_off`).
    public static let celebrations = preference("settings.celebrations", "Celebrations", set: setCelebrations)

    /// The weekly report e-mail (the row stores `weekly_report_off`; the server sends it).
    public static let weeklyReport = preference("settings.weeklyReport", "Weekly report e-mail", set: setWeeklyReport)

    /// Completing a task moves it to the day it is completed (owner 2026-12-11: the week's done tasks show where they
    /// were done; `task.toggleDone` reads it), on by default; the row stores `done_keeps_date`.
    public static let moveDoneToToday =
        preference("settings.moveDoneToToday", "Move completed tasks to today", set: setMoveDoneToToday)

    /// The motto as typed, saved normalised: text the user wrote, so one undo step (unlike the switches).
    public static let motto = Command<String>(
        "settings.motto",
        "Set motto",
        isInternal: true,
        available: { ctx, _ in ctx.row != nil }
    ) { ctx, a in stepOf(ctx.row.flatMap { setMotto($0, a) }) }

    /// The motto line shown or hidden, one undo step (owner, 2026-11-20); hiding it says where it comes back
    /// (`.mottoHidden`).
    public static let showMotto = Command<Bool>(
        "settings.showMotto",
        "Motto in the top bar",
        available: { ctx, _ in ctx.row != nil }
    ) { ctx, a in stepOf(ctx.row.flatMap { setShowMotto($0, a) }, info: a ? nil : .mottoHidden) }

    /// The Single theme: a catalogue id.
    public static let theme = preference(
        "settings.theme",
        "Theme",
        valid: { (ctx, id: String) in ctx.env.themeScheme(id) != nil },
        set: setTheme
    )

    /// Match system (`theme = ""`), keeping its picks; unavailable when already.
    public static let themeMatchSystem = Command<Void>(
        "settings.themeMatchSystem",
        "Theme: Match system",
        available: { ctx, _ in ctx.row?.theme.isEmpty == false }
    ) { ctx, _ in stepOf(ctx.row.flatMap(setThemeMatchSystem), undo: false) }

    private static func pick(_ id: String, _ title: String, _ scheme: ThemeScheme) -> Command<String> {
        preference(id, title, valid: { ctx, theme in ctx.env.themeScheme(theme) == scheme }) { row, theme in
            setThemePick(row, scheme, theme)
        }
    }

    /// Match system's pick for light mode; on a Single theme it also switches to Match system.
    public static let themeLight = pick("settings.themeLight", "Light mode theme", .light)

    public static let themeDark = pick("settings.themeDark", "Dark mode theme", .dark)

    /// Flips the synced "hide completed tasks"; only while the lists are in view.
    public static let toggleCompleted = Command<Void>(
        "sidebar.toggleCompleted",
        "Hide completed tasks",
        available: { ctx, _ in ctx.env.panel == .lists && ctx.row != nil }
    ) { ctx, _ in
        guard let row = ctx.row, ctx.env.panel == .lists else { return nil }
        return stepOf(setHideCompleted(row, !row.hideCompleted), undo: false)
    }

    /// Flips the synced "hide notes" (notes 2026-11-21).
    public static let toggleNotes = Command<Void>("sidebar.toggleNotes", "Hide notes") { ctx, _ in
        ctx.row.flatMap { stepOf(setHideNotes($0, !$0.hideNotes), undo: false) }
    }

    /// Flips the synced "hide completed subtasks" (owner 2026-11-24): shown by default, a parent's closed subtasks
    /// stay under it on the Tasks screen.
    public static let toggleCompletedSubtasks = Command<Void>(
        "sidebar.toggleCompletedSubtasks",
        "Hide completed subtasks"
    ) { ctx, _ in
        ctx.row.flatMap { stepOf(setHideCompletedSubtasks($0, !$0.hideCompletedSubtasks), undo: false) }
    }

    /// Day progress rings on every day, or today only (`true`).
    public static let dayProgressDays = preference(
        "calendar.dayProgressDays",
        "Day progress",
        set: setDayProgressTodayOnly
    )

    /// Shade Saturday and Sunday or not (the synced `highlight_weekends`).
    public static let toggleWeekends = Command<Void>("calendar.toggleWeekends", "Highlight weekends") { ctx, _ in
        ctx.row.flatMap { stepOf(setHighlightWeekends($0, !$0.highlightWeekends), undo: false) }
    }

    /// Hide the night on / off (spec 2026-11-30 §7; the synced `night_hidden`). One title: iOS has no palette.
    public static let toggleNight = Command<Void>(
        "calendar.toggleNight",
        "Hide night hours",
        available: { ctx, _ in ctx.row != nil }
    ) { ctx, _ in
        ctx.row.flatMap { stepOf(setNightHidden($0, !$0.nightHidden), undo: false) }
    }

    /// The night's range, both ends in one UPDATE (the grid's handles and Settings run it); an invalid range
    /// (`validNight`) runs nothing.
    public static let nightHours = preference(
        "calendar.nightHours",
        "Set night hours",
        valid: { (_, a: NightHours) in validNight(start: a.start, end: a.end) },
        set: { row, a in setNightHours(row, start: a.start, end: a.end) }
    )

    /// Expand or collapse the hidden night on this device (a view state, not a preference): the effect the calendar's
    /// host carries out; offered only while the night is hidden.
    public static let toggleNightOpen = Command<Void>(
        "calendar.toggleNightOpen",
        "Expand night",
        available: { ctx, _ in ctx.row?.nightHidden == true }
    ) { ctx, _ in ctx.row?.nightHidden == true ? .effect(.toggleNightOpen) : nil }
}
