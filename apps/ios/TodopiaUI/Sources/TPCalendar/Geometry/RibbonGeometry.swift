// Port of apps/android/model/src/main/kotlin/com/todopia/model/view/Ribbon.kt (web/src/lib/model/ribbon.ts). Ribbon
// geometry (spec M3a §5.4, §6.2), pure. The calendar's days sit on a finite horizontal canvas of 2R + 1 columns centred
// on an origin day; days are epoch days. x is canvas points from the canvas' left edge, which is also the horizontal
// scroller's offset of a day at the left edge of the days area (the gutter is outside the canvas). When the scroll
// comes to rest far from the origin, the origin moves (re-anchoring), so the canvas never runs out. TPModel will own
// a port of the same file; this one stays the renderer's until the integration round decides (TPCalendar AGENTS.md).
public import TPCore

/// The ribbon's measures. `origin` is the canvas' middle day, `colW` one day column's width, `viewportW` the days
/// area's width (the scroller's width without the gutter) and `days` the days that fill the viewport (1, 7 or N).
nonisolated public struct RibbonGeometry: Sendable, Hashable {
    /// Days on each side of the origin day.
    public static let canvasRadius = 366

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

    public var firstDay: EpochDay { origin - Self.canvasRadius }
    public var lastDay: EpochDay { origin + Self.canvasRadius }
    public var canvasWidth: Double { Double(2 * Self.canvasRadius + 1) * colW }

    /// Canvas points of the day's left edge.
    public func xOfDay(_ day: EpochDay) -> Double { Double(day - firstDay) * colW }

    /// The day whose column contains canvas point `x`.
    public func dayAtX(_ x: Double) -> EpochDay { firstDay + Int((x / colW).rounded(.down)) }

    /// The days the viewport shows at `scrollLeft`, partially visible ones included.
    public func visibleRange(_ scrollLeft: Double) -> ClosedRange<EpochDay> {
        dayAtX(scrollLeft)...(firstDay + Int(((scrollLeft + viewportW) / colW).rounded(.up)) - 1)
    }

    /// The days to compose: the visible ones plus one viewport of days on each side, within the canvas.
    public func renderWindow(_ scrollLeft: Double) -> ClosedRange<EpochDay> {
        let v = visibleRange(scrollLeft)
        return max(firstDay, v.lowerBound - days)...min(lastDay, v.upperBound + days)
    }

    /// The nearest day edge to `scrollLeft` (ties round up, as JavaScript's `Math.round`).
    public func snapLeft(_ scrollLeft: Double) -> Double { (scrollLeft / colW + 0.5).rounded(.down) * colW }

    /// Whole days to move the origin by at rest: 0 while the left visible day is within R/2 of the origin, else the
    /// distance to it (the origin moves onto the left day and the scroll offset by -shift * colW, which keeps the left
    /// day and its offset).
    public func reanchorShift(_ scrollLeft: Double) -> Int {
        let k = dayAtX(scrollLeft) - origin
        return abs(Double(k)) > Double(Self.canvasRadius) / 2 ? k : 0
    }
}

/// The first day of the week containing `day`, for a week starting on ISO weekday `weekStart` (1-7).
nonisolated public func weekStartDay(_ day: EpochDay, _ weekStart: Int) -> EpochDay {
    let d = weekdayOfEpochDay(day) - weekStart
    return day - ((d % 7) + 7) % 7
}

/// One day column's width and the gutter's, both whole points.
nonisolated public struct RibbonColumns: Sendable, Hashable {
    public var colW: Int
    public var gutterW: Int
}

/// Sizes the columns to the scroller's `width` (web `Ribbon.svelte` `measure`): whole-point columns, the gutter the
/// rest. A width narrower than the days gives 1-point columns and no gutter, never a negative one.
nonisolated public func measureColumns(_ width: Int, days: Int, gutterMin: Int) -> RibbonColumns {
    let raw = width - gutterMin
    let colW = max(1, raw >= 0 ? raw / days : -((-raw + days - 1) / days))
    return RibbonColumns(colW: colW, gutterW: max(0, width - colW * days))
}

/// One header lane's pitch (a bar is 24 tall with a 2 inset).
nonisolated public let laneHeight = 28.0

/// The header's vertical padding around its lanes; the header is `lanes * lane + headerPad` tall
/// (`calendar-state.svelte.ts`, `CalendarMetrics.headerHeight`).
nonisolated public let headerPad = 4.0
