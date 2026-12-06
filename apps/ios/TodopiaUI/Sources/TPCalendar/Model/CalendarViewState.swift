// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/CalendarState.kt and ViewRules.kt
// (with the bounds of apps/android/model/src/main/kotlin/com/todopia/model/view/CalendarView.kt). The calendar's
// per-device view state (web `calendar-view.ts`, M3a §6.7; UI state, never a mutation): the days shown, the zoom, the
// header's lanes, the left visible day and the top minute. The app persists it (`Codable`) and hands it back.
public import TPCore

/// Day, N days or Week: what a day count is.
nonisolated public enum CalendarViewKind: Sendable, Hashable {
    case day, days, week

    /// 1 is Day, 7 is Week (aligned on the week's start), 2-6 are N days.
    public init(span: Int) {
        switch span {
        case 1: self = .day
        case CalendarViewState.wideMaxDays: self = .week
        default: self = .days
        }
    }
}

nonisolated public struct CalendarViewState: Sendable, Hashable, Codable {
    /// The most days a narrow (compact) window shows: 1-3 (owner 2026-11-23, portrait).
    public static let compactMaxDays = 3
    /// The most days a wide window shows: 1-7.
    public static let wideMaxDays = 7
    public static let minScale = 0.25
    public static let maxScale = 4.0
    public static let defaultScale = 1.0
    public static let minHeaderLanes = 1
    public static let maxHeaderLanes = 8
    public static let defaultHeaderLanes = 2

    /// The days a stored `firstDay` may name: the civil years 0-9999 (the canvas around it stays far from `Int`'s
    /// limits; a garbage value from storage or another build lands on the nearest bound).
    public static let dayRange: ClosedRange<EpochDay> = epochDayOfCivil(0, 1, 1)...epochDayOfCivil(9999, 12, 31)

    // Every field holds its bounds, whoever sets it (an init, a decode, a binding): garbage in, a valid state out.

    /// The stored day count, 1-7 (a rotation is not a choice: a narrow window shows at most `compactMaxDays`).
    public var span: Int {
        didSet { if !(1...Self.wideMaxDays).contains(span) { span = Self.clampSpan(span) } }
    }
    /// Zoom of the time axis in points per minute, `minScale` ... `maxScale` (a non-finite value is the default).
    public var scale: Double {
        didSet { if !(Self.clampScale(scale) == scale) { scale = Self.clampScale(scale) } }
    }
    /// The collapsed all-day header's height in lanes.
    public var headerLanes: Int {
        didSet { if !(Self.minHeaderLanes...Self.maxHeaderLanes).contains(headerLanes) { headerLanes = Self.clampLanes(headerLanes) } }
    }
    /// The header shows every lane its bars use.
    public var headerExpanded: Bool
    /// The left visible day; nil: today (the start of today's week in Week). Within `dayRange`.
    public var firstDay: EpochDay? {
        didSet { if let d = firstDay, !Self.dayRange.contains(d) { firstDay = Self.clampDay(d) } }
    }
    /// The wall minute at the top of the time grid (0-1439); nil: now at a third of the grid's height.
    public var scrollMinute: Int? {
        didSet { if let m = scrollMinute, !(0...1439).contains(m) { scrollMinute = Self.clampMinute(m) } }
    }

    public init(
        span: Int = 1,
        scale: Double = CalendarViewState.defaultScale,
        headerLanes: Int = CalendarViewState.defaultHeaderLanes,
        headerExpanded: Bool = false,
        firstDay: EpochDay? = nil,
        scrollMinute: Int? = nil
    ) {
        self.span = Self.clampSpan(span)
        self.scale = Self.clampScale(scale)
        self.headerLanes = Self.clampLanes(headerLanes)
        self.headerExpanded = headerExpanded
        self.firstDay = firstDay.map(Self.clampDay)
        self.scrollMinute = scrollMinute.map(Self.clampMinute)
    }

    /// The first-run state: Day on a narrow screen (a phone), Week otherwise, at today.
    public static func initial(narrow: Bool) -> CalendarViewState { CalendarViewState(span: narrow ? 1 : 7) }

    public static func clampScale(_ s: Double) -> Double {
        s.isFinite ? min(max(s, minScale), maxScale) : defaultScale
    }

    public static func clampSpan(_ n: Int) -> Int { min(max(n, 1), wideMaxDays) }

    public static func clampLanes(_ n: Int) -> Int { min(max(n, minHeaderLanes), maxHeaderLanes) }

    /// `day` held within `dayRange`.
    public static func clampDay(_ day: EpochDay) -> EpochDay { min(max(day, dayRange.lowerBound), dayRange.upperBound) }

    static func clampMinute(_ m: Int) -> Int { min(max(m, 0), 1439) }

    /// The day counts the switch offers on a compact window or a wide one.
    public static func dayCounts(compact: Bool) -> ClosedRange<Int> { 1...(compact ? compactMaxDays : wideMaxDays) }

    /// The days the stored view shows on a compact window or a wide one: its span, at most the window's most.
    public func shownSpan(compact: Bool) -> Int { min(max(span, 1), Self.dayCounts(compact: compact).upperBound) }

    /// The view the ribbon shows (a stored Week shows as 3 days on a narrow window).
    public func shownKind(compact: Bool) -> CalendarViewKind { CalendarViewKind(span: shownSpan(compact: compact)) }

    /// The header's lanes shown: the expanded lanes or the collapsed ones (a fractional drag is the view's own).
    public func shownLanes(laneCount: Int) -> Int {
        headerExpanded ? min(max(laneCount, Self.minHeaderLanes), Self.maxHeaderLanes) : headerLanes
    }

    /// Lanes rounded and held within the bounds (a header border dropped at a fraction).
    public static func clampLanes(_ n: Double) -> Int {
        min(max(Int((n + 0.5).rounded(.down)), minHeaderLanes), maxHeaderLanes)
    }

    // Garbage in, defaults out: a stored value from an older build or another device.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            span: (try? c.decode(Int.self, forKey: .span)) ?? 1,
            scale: (try? c.decode(Double.self, forKey: .scale)) ?? Self.defaultScale,
            headerLanes: (try? c.decode(Int.self, forKey: .headerLanes)) ?? Self.defaultHeaderLanes,
            headerExpanded: (try? c.decode(Bool.self, forKey: .headerExpanded)) ?? false,
            firstDay: try? c.decode(EpochDay.self, forKey: .firstDay),
            scrollMinute: try? c.decode(Int.self, forKey: .scrollMinute)
        )
    }
}

/// Whether today is off screen (web Calendar.svelte's `todayAway`, Android's TopBar `todayAway`): the toolbar's Today
/// then takes the highlight, the way back (UX polish 2). `visible` is what the grid reports (`visibleDaysChanged`);
/// nil, before its first report, is not away.
nonisolated public func isTodayAway(today: EpochDay, visible: ClosedRange<EpochDay>?) -> Bool {
    guard let visible else { return false }
    return !visible.contains(today)
}
