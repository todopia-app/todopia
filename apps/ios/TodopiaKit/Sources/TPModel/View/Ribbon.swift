// Port of apps/android/model/src/main/kotlin/com/todopia/model/view/Ribbon.kt
// web/src/lib/model/ribbon.ts.
//
// Ribbon geometry (spec M3a §5.4, §6.2), pure. The calendar's days sit on a finite horizontal canvas of 2R + 1 columns
// centred on an origin day; days are epoch days. x is canvas px from the canvas' left edge, which is also the
// scroller's offset of a day at the left edge of the days area (the sticky gutter is outside the canvas). When the
// scroll comes to rest far from the origin, the origin moves (re-anchoring), so the canvas never runs out.
public import Foundation
public import TPCore

/// Days on each side of the origin day.
public let canvasRadius = 366

/// The ribbon's measures. `origin` is the canvas' middle day, `colW` one day column's width in px, `viewportW` the days
/// area's width (the scroller's width without the gutter) and `days` the days that fill the viewport (the view: 1, 7 or
/// N).
public struct Geometry: Hashable, Sendable {
    public var origin: EpochDay
    public var colW: Double
    public var viewportW: Double
    public var days: Int

    public init(origin: EpochDay, colW: Double, viewportW: Double, days: Int) {
        self.origin = origin
        self.colW = colW
        self.viewportW = viewportW
        self.days = days
    }

    public var firstDay: EpochDay { origin - canvasRadius }
    public var lastDay: EpochDay { origin + canvasRadius }
    public var canvasWidth: Double { Double(2 * canvasRadius + 1) * colW }

    /// Canvas px of the day's left edge.
    public func xOfDay(_ day: EpochDay) -> Double { Double(day - firstDay) * colW }

    /// The day whose column contains canvas px `x`.
    public func dayAtX(_ x: Double) -> EpochDay { firstDay + Int((x / colW).rounded(.down)) }

    /// The days the viewport shows at `scrollLeft`, partially visible ones included.
    public func visibleRange(_ scrollLeft: Double) -> VisibleDays {
        VisibleDays(dayAtX(scrollLeft), firstDay + Int(((scrollLeft + viewportW) / colW).rounded(.up)) - 1)
    }

    /// The days to compose: the visible ones plus one viewport of days on each side, within the canvas.
    public func renderWindow(_ scrollLeft: Double) -> VisibleDays {
        let v = visibleRange(scrollLeft)
        return VisibleDays(max(firstDay, v.from - days), min(lastDay, v.to + days))
    }

    /// The nearest day edge to `scrollLeft` (ties round up, as JavaScript's `Math.round`).
    public func snapLeft(_ scrollLeft: Double) -> Double { (scrollLeft / colW + 0.5).rounded(.down) * colW }

    /// Whole days to move the origin by at rest: 0 while the left visible day is within R/2 of the origin, else the
    /// distance to it (the origin moves onto the left day and the scroll offset by -shift * colW, which keeps the left
    /// day and its offset).
    public func reanchorShift(_ scrollLeft: Double) -> Int {
        let k = dayAtX(scrollLeft) - origin
        return Double(abs(k)) > Double(canvasRadius) / 2 ? k : 0
    }
}

/// Inclusive epoch days.
public struct VisibleDays: Hashable, Sendable {
    public let from: EpochDay
    public let to: EpochDay

    public init(_ from: EpochDay, _ to: EpochDay) {
        self.from = from
        self.to = to
    }
}

/// ISO weekday of an epoch day: 1 = Monday ... 7 = Sunday (epoch day 0 was a Thursday).
public func isoWeekday(_ day: EpochDay) -> Int { weekdayOfEpochDay(day) }

/// The first day of the week containing `day`, for a week starting on ISO weekday `weekStart` (1-7).
public func weekStartDay(_ day: EpochDay, _ weekStart: Int) -> EpochDay { day - floorMod(isoWeekday(day) - weekStart, 7) }

/// The week start in effect: the user's `week_start` setting (1-7), else the locale's (0 follows the locale, as does
/// any other value).
public func effectiveWeekStart(_ setting: Int, _ locale: Locale) -> Int {
    (1...7).contains(setting) ? setting : localeWeekStart(locale)
}

/// The gutter's minimum width (room for "10 AM" or the "All day" toggle); it also takes the px left over by whole-pixel
/// columns.
public let gutterPx = 84

/// One day column's width and the gutter's, both whole numbers of the unit of the measured width.
public struct Columns: Hashable, Sendable {
    public let colW: Int
    public let gutterW: Int

    public init(colW: Int, gutterW: Int) {
        self.colW = colW
        self.gutterW = gutterW
    }
}

/// Sizes the columns to the scroller's `width` (web `Ribbon.svelte` `measure`): whole-unit columns, the gutter the rest.
/// A width narrower than the days (a pane being laid out at 0 during a rotation) gives 1-unit columns and no gutter,
/// never a negative one.
public func measureColumns(_ width: Int, _ days: Int, gutterMin: Int = gutterPx) -> Columns {
    precondition(days >= 1, "no days to measure")
    let colW = max(1, floorDiv(width - gutterMin, days))
    return Columns(colW: colW, gutterW: max(0, width - colW * days))
}

/// One header lane's pitch (a bar is 24 tall with a 2 inset).
public let lanePx = 28

/// The header's vertical padding around its lanes.
public let headerPad = 4

/// The header is `lanes * lanePx + headerPad` tall (`calendar-state.svelte.ts`).
public func headerHeight(_ lanes: Int) -> Int { lanes * lanePx + headerPad }
