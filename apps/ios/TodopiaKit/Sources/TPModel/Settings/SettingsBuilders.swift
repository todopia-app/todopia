// Port of apps/android/model/src/main/kotlin/com/todopia/model/settings/SettingsBuilders.kt
// The builders of web/src/lib/model/settings.ts. They mirror `server/internal/planner/settings` (bounds) and
// `server/internal/sync/entity/user_settings.go` (mask paths `week_start, time_format, default_duration_min, title_case,
// hide_completed, completion_sound, highlight_weekends, celebrations_off, day_progress_today_only, motto, motto_hidden,
// hide_notes, hide_completed_subtasks, theme, theme_light, theme_dark, cursor_size, sidebar_covers, app_icon, night_hidden, night_start_min, night_end_min, done_keeps_date, weekly_report_off`, and M5c's
// `timezone, default_reminders_timed, default_reminders_all_day`; the row is created by the server and only updated by
// clients) and leave `client_mut_id` empty for the command runner. Each setter is one UPDATE of the settings row `s`
// with a single-path mask (but `setThemePick` and `setNightHours`), or nil when nothing would change or the value is not valid. A
// preference change is no undo step (ADR 0011) except the motto's: that is the command's `undo` flag, not the builder's.
public import TPProto
import TPCore

/// The longest motto, in code points (the server's `maxMottoRunes`).
public let mottoMax = 120

private let themeIdMax = 32

private func update(_ s: PbUserSettings, _ paths: String..., edit: (inout PbUserSettings) -> Void) -> PbMutation {
    var row = PbUserSettings()
    edit(&row)
    row.id = s.id
    return settingsUpdate(s.id, row, paths)
}

/// `day` 0 follows the locale. Nil when unchanged or not 0-7.
public func setWeekStart(_ s: PbUserSettings, _ day: Int) -> PbMutation? {
    if !isWeekStart(day) || Int(s.weekStart) == day { return nil }
    return update(s, "week_start") { $0.weekStart = UInt32(day) }
}

/// Nil when unchanged.
public func setTimeFormat(_ s: PbUserSettings, _ choice: TimeFormatChoice) -> PbMutation? {
    s.timeFormat == choice.pb ? nil : update(s, "time_format") { $0.timeFormat = choice.pb }
}

/// Nil when unchanged or not 5-1440 in steps of 5.
public func setDefaultDuration(_ s: PbUserSettings, _ min: Int) -> PbMutation? {
    if !isDefaultDuration(min) || Int(s.defaultDurationMin) == min { return nil }
    return update(s, "default_duration_min") { $0.defaultDurationMin = UInt32(min) }
}

/// The zone all-day reminders fire on (M5c). Nil when unchanged or not a name the server accepts (`isZoneName`).
public func setTimeZone(_ s: PbUserSettings, _ zone: String) -> PbMutation? {
    !Zones.isZoneName(zone) || s.timezone == zone ? nil : update(s, "timezone") { $0.timezone = zone }
}

/// The default reminders of one kind, canonical (M5c). Nil when unchanged, invalid or of the other kind.
public func setDefaultReminders(_ s: PbUserSettings, _ kind: ReminderKind, _ list: [Reminder]) -> PbMutation? {
    guard let next = canonical(list), next.allSatisfy({ $0.kind == kind }) else { return nil }
    let timed = kind == .timed
    if sameReminders(next, remindersOf(timed ? s.defaultRemindersTimed : s.defaultRemindersAllDay)) { return nil }
    return timed
        ? update(s, "default_reminders_timed") { $0.defaultRemindersTimed = toPb(next) }
        : update(s, "default_reminders_all_day") { $0.defaultRemindersAllDay = toPb(next) }
}

/// Nil when unchanged.
public func setTitleCase(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.titleCase == on ? nil : update(s, "title_case") { $0.titleCase = on }
}

/// Nil when unchanged.
public func setHideCompleted(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.hideCompleted == on ? nil : update(s, "hide_completed") { $0.hideCompleted = on }
}

/// Nil when unchanged.
public func setHighlightWeekends(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.highlightWeekends == on ? nil : update(s, "highlight_weekends") { $0.highlightWeekends = on }
}

/// Nil when unchanged.
public func setDayProgressTodayOnly(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.dayProgressTodayOnly == on ? nil : update(s, "day_progress_today_only") { $0.dayProgressTodayOnly = on }
}

/// Celebrations on / off (the row stores `celebrations_off`). Nil when unchanged.
public func setCelebrations(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.celebrationsOff == !on ? nil : update(s, "celebrations_off") { $0.celebrationsOff = !on }
}

/// The weekly report e-mail on / off (the row stores `weekly_report_off`). Nil when unchanged.
public func setWeeklyReport(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.weeklyReportOff == !on ? nil : update(s, "weekly_report_off") { $0.weeklyReportOff = !on }
}

/// Completing a task moves it to the day it is completed (owner 2026-12-11); the row stores the inverse,
/// `done_keeps_date`. Nil when unchanged.
public func setMoveDoneToToday(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.doneKeepsDate == !on ? nil : update(s, "done_keeps_date") { $0.doneKeepsDate = !on }
}

/// Nil when unchanged.
public func setHideNotes(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.hideNotes == on ? nil : update(s, "hide_notes") { $0.hideNotes = on }
}

/// Nil when unchanged.
public func setHideCompletedSubtasks(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.hideCompletedSubtasks == on ? nil : update(s, "hide_completed_subtasks") { $0.hideCompletedSubtasks = on }
}

/// The motto line shown / hidden (the row stores `motto_hidden`). Nil when unchanged.
public func setShowMotto(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.mottoHidden == !on ? nil : update(s, "motto_hidden") { $0.mottoHidden = !on }
}

/// A motto as stored: line breaks become one space, trimmed, cut to `mottoMax` code points (the end trimmed again).
public func normalizeMotto(_ text: String) -> String {
    var line = String.UnicodeScalarView()
    var previousCR = false
    for c in text.unicodeScalars {
        if c == "\n", previousCR {
            previousCR = false // "\r\n" is one space, already written for the "\r"
            continue
        }
        previousCR = c == "\r"
        line.append(c == "\r" || c == "\n" ? " " : c)
    }
    let trimmed = String(line).trimJs()
    let cut = trimmed.codePointCount > mottoMax ? String(String.UnicodeScalarView(trimmed.unicodeScalars.prefix(mottoMax))) : trimmed
    return cut.trimEndJs()
}

/// The normalised motto; nil when unchanged.
public func setMotto(_ s: PbUserSettings, _ text: String) -> PbMutation? {
    let motto = normalizeMotto(text)
    return motto == s.motto ? nil : update(s, "motto") { $0.motto = motto }
}

/// Nil when unchanged.
public func setCompletionSound(_ s: PbUserSettings, _ choice: CompletionSoundChoice) -> PbMutation? {
    s.completionSound == choice.pb ? nil : update(s, "completion_sound") { $0.completionSound = choice.pb }
}

/// Nil when unchanged. A row with no stored value reads Medium, yet choosing Medium still writes it.
public func setCursorSize(_ s: PbUserSettings, _ choice: CursorSizeChoice) -> PbMutation? {
    s.cursorSize == choice.pb ? nil : update(s, "cursor_size") { $0.cursorSize = choice.pb }
}

/// Nil when unchanged. A row with no stored value reads Photo, yet choosing Photo still writes it (the web's).
public func setSidebarCovers(_ s: PbUserSettings, _ choice: SidebarCoversChoice) -> PbMutation? {
    s.sidebarCovers == choice.pb ? nil : update(s, "sidebar_covers") { $0.sidebarCovers = choice.pb }
}

/// Nil when unchanged. A row with no stored value reads Plastic, yet choosing Plastic still writes it.
public func setAppIcon(_ s: PbUserSettings, _ choice: AppIconChoice) -> PbMutation? {
    s.appIcon == choice.pb ? nil : update(s, "app_icon") { $0.appIcon = choice.pb }
}

/// Hide the night on / off (spec 2026-11-30). Nil when unchanged.
public func setNightHidden(_ s: PbUserSettings, _ on: Bool) -> PbMutation? {
    s.nightHidden == on ? nil : update(s, "night_hidden") { $0.nightHidden = on }
}

/// The night's range: both ends in one mutation, never one alone, so no client makes a half range; nil when unchanged
/// or not `validNight`.
public func setNightHours(_ s: PbUserSettings, start: Int, end: Int) -> PbMutation? {
    if !validNight(start: start, end: end) || (Int(s.nightStartMin) == start && Int(s.nightEndMin) == end) { return nil }
    return update(s, "night_start_min", "night_end_min") {
        $0.nightStartMin = Int32(start)
        $0.nightEndMin = Int32(end)
    }
}

/// A theme id as the server accepts it: 1-32 characters of a-z, 0-9 and - (no catalog check).
public func isThemeIdSyntax(_ id: String) -> Bool {
    let u = id.utf8
    return (1...themeIdMax).contains(u.count) && u.allSatisfy { c in
        (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(c) || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(c)
            || c == UInt8(ascii: "-")
    }
}

/// The Single theme; nil when unchanged or malformed (`""`, Match system, is `setThemeMatchSystem`).
public func setTheme(_ s: PbUserSettings, _ id: String) -> PbMutation? {
    !isThemeIdSyntax(id) || s.theme == id ? nil : update(s, "theme") { $0.theme = id }
}

/// Match system (`theme = ""`), keeping its picks; nil when already.
public func setThemeMatchSystem(_ s: PbUserSettings) -> PbMutation? {
    s.theme.isEmpty ? nil : update(s, "theme") { $0.theme = "" }
}

public enum ThemeScheme: Sendable, CaseIterable {
    case light
    case dark
}

/// Match system's pick for one scheme. On a Single theme it also switches to Match system in the same mutation: a pick
/// that changes nothing on screen would look broken. Nil when unchanged or malformed.
public func setThemePick(_ s: PbUserSettings, _ scheme: ThemeScheme, _ id: String) -> PbMutation? {
    guard isThemeIdSyntax(id) else { return nil }
    let same = (scheme == .light ? s.themeLight : s.themeDark) == id
    if same && s.theme.isEmpty { return nil }
    var paths: [String] = []
    if !same { paths.append(scheme == .light ? "theme_light" : "theme_dark") }
    if !s.theme.isEmpty { paths.append("theme") }
    var row = PbUserSettings()
    if scheme == .light { row.themeLight = id } else { row.themeDark = id }
    row.theme = ""
    row.id = s.id
    return settingsUpdate(s.id, row, paths)
}
