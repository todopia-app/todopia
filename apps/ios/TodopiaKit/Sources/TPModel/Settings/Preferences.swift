// Port of apps/android/model/src/main/kotlin/com/todopia/model/settings/Preferences.kt
// The reading half of web/src/lib/model/settings.ts (M3a §5.3, ADR 0011): the `user_settings` row of the signed-in user
// with the locale defaults filling what it leaves unspecified.
public import Foundation
public import TPProto
import TPCore

/// The row's `time_format` as a choice: `.locale` follows the locale.
public enum TimeFormatChoice: Sendable, CaseIterable {
    case locale
    case h24
    case h12

    public var pb: PbTimeFormat {
        switch self {
        case .locale: .unspecified
        case .h24: .h24
        case .h12: .h12
        }
    }
}

/// The row's `completion_sound` as a choice.
public enum CompletionSoundChoice: Sendable, CaseIterable {
    case bubble
    case glass
    case off

    public var pb: PbCompletionSound {
        switch self {
        case .bubble: .bubble
        case .glass: .glass
        case .off: .off
        }
    }
}

/// The row's `cursor_size` as a choice.
public enum CursorSizeChoice: Sendable, CaseIterable {
    case small
    case medium
    case big

    public var pb: PbCursorSize {
        switch self {
        case .small: .small
        case .medium: .medium
        case .big: .big
        }
    }
}

/// The row's `sidebar_covers` as a choice (list covers spec §4.5): how a cover shows on a list or task row.
public enum SidebarCoversChoice: Sendable, CaseIterable {
    case photo
    case thumbnail

    public var pb: PbSidebarCovers {
        switch self {
        case .photo: .photo
        case .thumbnail: .thumbnail
        }
    }
}

/// The row's `app_icon` as a choice (app icons spec 2026-11-29 §4): the theme's icon in a style, or the brand mark.
public enum AppIconChoice: Sendable, CaseIterable {
    case plastic
    case realistic
    case standard

    public var pb: PbAppIcon {
        switch self {
        case .plastic: .plastic
        case .realistic: .realistic
        case .standard: .standard
        }
    }
}

/// The three synced theme values, raw ("" = Match system / Default); an unknown id reads as Default in the UI.
public struct ThemeChoice: Hashable, Sendable {
    public let theme: String
    public let light: String
    public let dark: String

    public init(theme: String, light: String, dark: String) {
        self.theme = theme
        self.light = light
        self.dark = dark
    }
}

/// What a new member starts with (`planner/settings.Defaults`), also the value while no row is loaded.
public let defaultDurationMin = 60

/// The server's default night (`planner/settings.Defaults`, 23:00-07:00), also what an invalid or missing stored range
/// shows ("Hide the night", spec 2026-11-30 §4).
public let defaultNightStart = 1380
public let defaultNightEnd = 420

public struct Preferences: Hashable, Sendable {
    /// ISO weekday, 1 Monday ... 7 Sunday.
    public var weekStart: Int
    public var hour12: Bool
    /// The stored choice (a row's `time_format`), for the settings screen.
    public var timeFormat: TimeFormatChoice
    public var defaultDurationMin: Int
    /// The zone all-day reminders fire on; "" = unknown (none fire).
    public var timezone: String
    /// Display task titles in Title Case (the stored title is never rewritten).
    public var titleCase: Bool
    /// Hide the sidebar lists' completed tasks.
    public var hideCompleted: Bool
    /// The sound a completed task plays; `.off` is silent.
    public var completionSound: CompletionSoundChoice
    /// Shade Saturday and Sunday in the calendar.
    public var highlightWeekends: Bool
    /// Celebrations (gamification): on by default (the row stores `celebrations_off`).
    public var celebrations: Bool
    /// The weekly report e-mail: sent by default (the row stores `weekly_report_off`).
    public var weeklyReport: Bool
    /// The day progress ring on today only; off by default (a ring on every day with tasks).
    public var dayProgressTodayOnly: Bool
    /// The user's motto, one line always in view; "" = none.
    public var motto: String
    /// The motto line shown; on by default (the row stores `motto_hidden`).
    public var showMotto: Bool
    /// Hide the notes in the sidebar, each with its subtree; off by default. Search still finds them.
    public var hideNotes: Bool
    public var theme: ThemeChoice
    /// How big a theme's own pointer shows; medium by default (a web-only setting, synced).
    public var cursorSize: CursorSizeChoice
    /// How a cover shows on a row of the Tasks screen (the web's sidebar); Photo by default.
    public var sidebarCovers: SidebarCoversChoice
    /// Hide the closed subtasks under an open parent on the Tasks screen (owner 2026-11-24); off by default, so a
    /// parent's progress shows in its subtree.
    public var hideCompletedSubtasks: Bool
    /// The home-screen icon's style; Plastic by default (the chosen theme's icon, `appIconName`).
    public var appIcon: AppIconChoice
    /// Hide the night (spec 2026-11-30): the synced switch and the sleep range in minutes of the day, wrapping midnight
    /// allowed; off, 23:00-07:00 by default.
    public var night: Night
    /// Completing a task moves it to the day it is completed (owner 2026-12-11); on by default (the row stores
    /// `done_keeps_date`).
    public var moveDoneToToday: Bool

    public init(
        weekStart: Int,
        hour12: Bool,
        timeFormat: TimeFormatChoice,
        defaultDurationMin: Int,
        timezone: String,
        titleCase: Bool,
        hideCompleted: Bool,
        completionSound: CompletionSoundChoice,
        highlightWeekends: Bool,
        celebrations: Bool,
        weeklyReport: Bool = true,
        dayProgressTodayOnly: Bool,
        motto: String,
        showMotto: Bool,
        hideNotes: Bool,
        theme: ThemeChoice,
        cursorSize: CursorSizeChoice,
        sidebarCovers: SidebarCoversChoice = .photo,
        hideCompletedSubtasks: Bool = false,
        appIcon: AppIconChoice = .plastic,
        night: Night = Night(hidden: false, start: defaultNightStart, end: defaultNightEnd),
        moveDoneToToday: Bool = true
    ) {
        self.weekStart = weekStart
        self.hour12 = hour12
        self.timeFormat = timeFormat
        self.defaultDurationMin = defaultDurationMin
        self.timezone = timezone
        self.titleCase = titleCase
        self.hideCompleted = hideCompleted
        self.completionSound = completionSound
        self.highlightWeekends = highlightWeekends
        self.celebrations = celebrations
        self.weeklyReport = weeklyReport
        self.dayProgressTodayOnly = dayProgressTodayOnly
        self.motto = motto
        self.showMotto = showMotto
        self.hideNotes = hideNotes
        self.theme = theme
        self.cursorSize = cursorSize
        self.sidebarCovers = sidebarCovers
        self.hideCompletedSubtasks = hideCompletedSubtasks
        self.appIcon = appIcon
        self.night = night
        self.moveDoneToToday = moveDoneToToday
    }
}

let minDuration = 5
let maxDuration = 1440
let durationStep = 5

/// 5-1440 minutes in steps of 5, as the server validates.
public func isDefaultDuration(_ min: Int) -> Bool { (minDuration...maxDuration).contains(min) && min % durationStep == 0 }

/// 0 = follow the locale, 1 Monday ... 7 Sunday.
public func isWeekStart(_ day: Int) -> Bool { (0...7).contains(day) }

/// UNSPECIFIED (and an unknown value) plays the default, Bubble.
private func completionSoundChoice(_ s: PbUserSettings?) -> CompletionSoundChoice {
    switch s?.completionSound {
    case .glass?: .glass
    case .off?: .off
    default: .bubble
    }
}

/// UNSPECIFIED (and an unknown value) reads as the default, Medium.
private func cursorSizeChoice(_ s: PbUserSettings?) -> CursorSizeChoice {
    switch s?.cursorSize {
    case .small?: .small
    case .big?: .big
    default: .medium
    }
}

/// UNSPECIFIED (and an unknown value) reads as the default, Plastic.
private func appIconChoice(_ s: PbUserSettings?) -> AppIconChoice {
    switch s?.appIcon {
    case .realistic?: .realistic
    case .standard?: .standard
    default: .plastic
    }
}

/// The stored night; a range that breaks the rule (an unset or half-written one) shows the default.
private func nightOf(_ s: PbUserSettings?) -> Night {
    guard let s else { return Night(hidden: false, start: defaultNightStart, end: defaultNightEnd) }
    let start = Int(s.nightStartMin)
    let end = Int(s.nightEndMin)
    let ok = validNight(start: start, end: end)
    return Night(hidden: s.nightHidden, start: ok ? start : defaultNightStart, end: ok ? end : defaultNightEnd)
}

private func timeFormatChoice(_ s: PbUserSettings?) -> TimeFormatChoice {
    switch s?.timeFormat {
    case .h24?: .h24
    case .h12?: .h12
    default: .locale
    }
}

/// The user's preferences; the `locale`'s defaults alone while there is no row (or no user) yet.
public func preferences(_ s: PbUserSettings?, _ locale: Locale) -> Preferences {
    Preferences(
        weekStart: s.flatMap { $0.weekStart > 0 ? Int($0.weekStart) : nil } ?? localeWeekStart(locale),
        hour12: s.flatMap { $0.timeFormat == .unspecified ? nil : $0.timeFormat == .h12 } ?? localeHour12(locale),
        timeFormat: timeFormatChoice(s),
        defaultDurationMin: s.flatMap { isDefaultDuration(Int($0.defaultDurationMin)) ? Int($0.defaultDurationMin) : nil }
            ?? defaultDurationMin,
        timezone: s?.timezone ?? "",
        titleCase: s?.titleCase ?? false,
        hideCompleted: s?.hideCompleted ?? true, // a new user's default, as the server's row
        completionSound: completionSoundChoice(s),
        highlightWeekends: s?.highlightWeekends ?? false,
        celebrations: !(s?.celebrationsOff ?? false),
        weeklyReport: !(s?.weeklyReportOff ?? false),
        dayProgressTodayOnly: s?.dayProgressTodayOnly ?? false,
        motto: s?.motto ?? "",
        showMotto: !(s?.mottoHidden ?? false),
        hideNotes: s?.hideNotes ?? false,
        theme: ThemeChoice(theme: s?.theme ?? "", light: s?.themeLight ?? "", dark: s?.themeDark ?? ""),
        cursorSize: cursorSizeChoice(s),
        // UNSPECIFIED (and an unknown value) reads as the default, Photo.
        sidebarCovers: s?.sidebarCovers == .thumbnail ? .thumbnail : .photo,
        hideCompletedSubtasks: s?.hideCompletedSubtasks ?? false,
        appIcon: appIconChoice(s),
        night: nightOf(s),
        moveDoneToToday: !(s?.doneKeepsDate ?? false)
    )
}

/// The preferences of the signed-in user's row in `r`.
public func preferences(_ r: any PlannerReader, _ locale: Locale) -> Preferences { preferences(r.settings, locale) }
