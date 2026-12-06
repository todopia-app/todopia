// Port of apps/android/model/src/main/kotlin/com/todopia/model/view/CalendarView.kt
// web/src/lib/model/calendar-view.ts.
//
// The calendar's view state that persists per device (M3a spec §6.7, ADR 0011): Day / Week / N days, N, the time axis
// zoom (px per minute), whether the all-day lane is expanded and its collapsed height in lanes. It is UI state, not
// user data: never a mutation, never synced. Pure normalisation of what was stored (a JSON object read into
// `StoredValue`s by the owner, which writes `toMap()` back): garbage in, defaults out, field by field.

public enum CalendarViewKind: String, Sendable, CaseIterable {
    case day
    case week
    case days

    /// The stored value.
    public var stored: String { rawValue }
}

/// The width of the "days" view: `minDays`...`maxDays`.
public let minDays = 2
public let maxDays = 14
public let defaultDays = 3

public let minPxPerMin = 0.25
public let maxPxPerMin = 4.0
public let defaultPxPerMin = 1.0

public let minHeaderLanes = 1
public let maxHeaderLanes = 8
public let defaultHeaderLanes = 2

public struct CalendarViewState: Hashable, Sendable {
    public var view: CalendarViewKind
    /// The width of the "days" view, an integer in `minDays`...`maxDays`.
    public var days: Int
    /// Zoom of the time axis, in `minPxPerMin`...`maxPxPerMin`.
    public var pxPerMin: Double
    public var headerExpanded: Bool
    /// The collapsed all-day lane's height in lanes, in `minHeaderLanes`...`maxHeaderLanes`.
    public var headerLanes: Int
    /// The date cells' day progress rings; on unless turned off.
    public var dayProgress: Bool

    public init(
        _ view: CalendarViewKind,
        days: Int = defaultDays,
        pxPerMin: Double = defaultPxPerMin,
        headerExpanded: Bool = false,
        headerLanes: Int = defaultHeaderLanes,
        dayProgress: Bool = true
    ) {
        self.view = view
        self.days = days
        self.pxPerMin = pxPerMin
        self.headerExpanded = headerExpanded
        self.headerLanes = headerLanes
        self.dayProgress = dayProgress
    }

    /// The days the view shows: 1, 7 or `days`.
    public var span: Int {
        switch view {
        case .day: 1
        case .week: 7
        case .days: days
        }
    }

    /// The persisted form, `parseCalendarView`'s input.
    public func toMap() -> [String: StoredValue] {
        [
            "view": .string(view.stored),
            "days": .number(Double(days)),
            "pxPerMin": .number(pxPerMin),
            "headerExpanded": .bool(headerExpanded),
            "headerLanes": .number(Double(headerLanes)),
            "dayProgress": .bool(dayProgress),
        ]
    }
}

public func isValidDays(_ n: Int) -> Bool { (minDays...maxDays).contains(n) }

/// `n` rounded and limited to the lane range.
public func clampHeaderLanes(_ n: Double) -> Int {
    let r = (n + 0.5).rounded(.down)
    if !(r >= Double(minHeaderLanes)) { return minHeaderLanes } // NaN included (Kotlin: 0, then the lower bound)
    return r >= Double(maxHeaderLanes) ? maxHeaderLanes : Int(r)
}

/// `px` limited to the zoom range.
public func clampPxPerMin(_ px: Double) -> Double { min(max(px, minPxPerMin), maxPxPerMin) }

/// A whole number stored as a JSON number, within the 32-bit range (Kotlin's `Int`).
func wholeNumber(_ v: StoredValue?) -> Int? {
    guard let d = v?.number, d.isFinite, d == d.rounded(.down), d >= Double(Int32.min), d <= Double(Int32.max) else {
        return nil
    }
    return Int(d)
}

/// The state `raw` stores: Week (Day when `narrow`: the first-run choice, a stored view wins), 3 days, 1 px/min,
/// collapsed header, 2 lanes, day progress on, field by field.
public func parseCalendarView(_ raw: [String: StoredValue]?, narrow: Bool) -> CalendarViewState {
    var state = CalendarViewState(narrow ? .day : .week)
    guard let raw else { return state }
    if let s = raw["view"]?.string, let v = CalendarViewKind(rawValue: s) { state.view = v }
    if let d = wholeNumber(raw["days"]), isValidDays(d) { state.days = d }
    if let px = raw["pxPerMin"]?.number, px >= minPxPerMin, px <= maxPxPerMin { state.pxPerMin = px }
    if let e = raw["headerExpanded"]?.bool { state.headerExpanded = e }
    if let l = wholeNumber(raw["headerLanes"]), (minHeaderLanes...maxHeaderLanes).contains(l) { state.headerLanes = l }
    if let p = raw["dayProgress"]?.bool { state.dayProgress = p }
    return state
}
