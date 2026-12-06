// The renderer's whole input (no Kotlin source: Android's screen reads `CalendarData` from the store per frame; here
// the integration hands over one value per change). A snapshot covers a window of days the host chose; the grid shows
// empty days outside it and reports the days it shows (`CalendarActions.visibleDaysChanged`) so the host can widen it.
public import Foundation
public import TPCore
public import TPModel

/// The preferences the calendar draws with (the synced `user_settings` the web and Android read).
nonisolated public struct CalendarPrefs: Sendable, Hashable {
    /// A 12-hour clock for the gutter's labels and the ghost's times.
    public var hour12: Bool
    /// The first day of the week, an ISO weekday 1-7 (Week aligns on it); anything else (an unset proto `week_start`
    /// arrives as 0) is the locale's first weekday.
    public var weekStart: Int {
        didSet { if !(1...7).contains(weekStart) { weekStart = Self.localeWeekStart(locale) } }
    }
    public var highlightWeekends: Bool
    /// The date row's progress rings (`dayProgress` of the view).
    public var dayRings: Bool
    /// `day_progress_today_only`: other days' rings show only once closed.
    public var ringsTodayOnly: Bool
    /// A held empty slot's draft length, in minutes (1-1440; anything else is an hour).
    public var defaultDurationMin: Int {
        didSet { if !(1...endOfDay).contains(defaultDurationMin) { defaultDurationMin = Self.defaultDuration } }
    }
    /// Names of days and months (the date row, the ghost's dates, accessible labels).
    public var locale: Locale
    /// Hide the night (spec 2026-11-30): the synced switch and range; a range that breaks the rule shows the whole day.
    public var night: Night

    public init(
        hour12: Bool = false,
        weekStart: Int = 1,
        highlightWeekends: Bool = true,
        dayRings: Bool = true,
        ringsTodayOnly: Bool = false,
        defaultDurationMin: Int = 60,
        locale: Locale = Locale(identifier: "en_US"),
        night: Night = Night(hidden: false, start: defaultNightStart, end: defaultNightEnd)
    ) {
        // Synced values arrive here unchecked: bad ones become defaults instead of trapping.
        self.hour12 = hour12
        self.weekStart = (1...7).contains(weekStart) ? weekStart : Self.localeWeekStart(locale)
        self.highlightWeekends = highlightWeekends
        self.dayRings = dayRings
        self.ringsTodayOnly = ringsTodayOnly
        self.defaultDurationMin = (1...endOfDay).contains(defaultDurationMin) ? defaultDurationMin : Self.defaultDuration
        self.locale = locale
        self.night = night
    }

    static let defaultDuration = 60

    /// The night shown: on with a range the rule takes (`validNight`), else off.
    public var nightShown: Bool { night.hidden && validNight(start: night.start, end: night.end) }

    /// The locale's first weekday as an ISO weekday (1 Monday ... 7 Sunday).
    static func localeWeekStart(_ locale: Locale) -> Int {
        var c = Calendar(identifier: .gregorian)
        c.locale = locale
        return (c.firstWeekday + 5) % 7 + 1
    }
}

/// The calendar's data for the days `from` ... `to`: each day's placed cards and progress, the header's bars over the
/// same window, today and the current wall minute (the now line), and the preferences.
nonisolated public struct CalendarSnapshot: Sendable, Hashable {
    public var from: EpochDay
    public var to: EpochDay
    /// One entry per day of `from` ... `to` that has anything (a missing day is empty).
    public var days: [EpochDay: CalendarDay]
    public var header: CalendarHeader
    public var today: EpochDay
    /// The wall minute of now (0-1439) on `today`.
    public var nowMinute: Int
    public var prefs: CalendarPrefs

    public init(
        from: EpochDay,
        to: EpochDay,
        days: [CalendarDay],
        header: CalendarHeader,
        today: EpochDay,
        nowMinute: Int,
        prefs: CalendarPrefs = CalendarPrefs()
    ) {
        self.from = from
        self.to = to
        var map: [EpochDay: CalendarDay] = [:]
        map.reserveCapacity(days.count)
        for d in days { map[d.day] = d }
        self.days = map
        self.header = header
        self.today = today
        self.nowMinute = nowMinute
        self.prefs = prefs
    }

    /// An empty calendar at `today` (before the first data arrives).
    public static func empty(today: EpochDay, nowMinute: Int = 0, prefs: CalendarPrefs = CalendarPrefs()) -> Self {
        CalendarSnapshot(from: today, to: today, days: [], header: .empty, today: today, nowMinute: nowMinute, prefs: prefs)
    }

    /// The cards of `day` in drawing order (empty outside the window).
    public func cards(_ day: EpochDay) -> [CalendarCard] { days[day]?.cards ?? [] }

    /// The progress of `day` (none outside the window).
    public func progress(_ day: EpochDay) -> DayProgress { days[day]?.progress ?? .none }

    /// A card by item key on any day of the window.
    public func card(_ key: String) -> CalendarCard? {
        for d in days.values { if let c = d.card(key) { return c } }
        return nil
    }
}
