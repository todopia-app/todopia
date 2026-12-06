// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/gesture/HitTest.kt (web
// Card.svelte's `.card` placement, `.check`, `.handle`; HeaderLanes.svelte's bar placement). Where cards and bars sit
// and what a touch is on, pure and in points: the gesture driver asks it instead of letting each card take its own
// touches (the web's one delegated pointerdown, M3b §5.2). The renderer places its views with the same functions, so
// a card is drawn exactly where a touch finds it. With a collapsed night (`axis`, "Hide the night") a card is placed by
// `TimeAxis.yAt` and one wholly inside a collapsed piece is neither drawn nor hit.
public import TPModel

/// A card's minimum height in minutes: layout packs a shorter task as this long (and the card is drawn so).
nonisolated public let minPackMinutes = 15

/// The calendar's fixed sizes in points.
nonisolated public struct CalendarMetrics: Sendable, Hashable {
    /// A card's inset from the column's left and right edge (the right one leaves an empty slot to press).
    public var insetL = 2.0
    public var insetR = 6.0
    /// The checkbox's corner of a card: the 16 pt box at 4 / 5 pt, a touch on it is the checkbox's.
    public var checkZone = 26.0
    /// A card this short hides its checkbox.
    public var checkMinHeight = 18.0
    /// A lifted card shows its top handle from this height.
    public var topHandleMinHeight = 24.0
    /// A handle's touch target (44 pt, centred on the edge).
    public var handle = 44.0
    /// One header lane's pitch, a bar's inset in it and its height.
    public var lane = laneHeight
    public var barInset = 2.0
    public var barHeight = 24.0
    /// A bar's horizontal inset in its columns.
    public var barSide = 2.0
    /// The gap below a card.
    public var gap = 1.0
    /// The least room above and below a bar's title line.
    public var barTextPad = 2.0

    public init() {}

    /// The header of `lanes` lanes (fractional while its border is dragged): the lanes and the padding around them.
    public func headerHeight(lanes: Double) -> Double { lanes * lane + headerPad }

    /// These metrics with a bar tall enough for a title line of `titleLine` points (Dynamic Type): a bar keeps its
    /// size while the line fits it with `barTextPad` above and below, then grows with the line, and a lane with it.
    public func fitting(titleLine: Double) -> CalendarMetrics {
        var m = self
        m.barHeight = max(barHeight, (titleLine + 2 * barTextPad).rounded(.up))
        m.lane = lane + (m.barHeight - barHeight)
        return m
    }

    /// A card's left edge in its column of `colW` points.
    public func cardLeft(_ c: CalendarCard, colW: Double) -> Double {
        let avail = colW - insetL - insetR
        return Double(c.column) / Double(c.columns) * avail + insetL
    }

    /// A card's width in its column (it runs to the right inset: the cascade).
    public func cardWidth(_ c: CalendarCard, colW: Double) -> Double {
        let avail = colW - insetL - insetR
        return avail * Double(c.columns - c.column) / Double(c.columns)
    }

    public func cardTop(_ c: CalendarCard, scale: Double, axis: TimeAxis = .identity) -> Double {
        axis.isIdentity ? Double(c.startMin) * scale : axis.yAt(Double(c.startMin), px: scale)
    }

    /// A card's height: its duration, at least `minPackMinutes`, `gap` short of its slot.
    public func cardHeight(_ c: CalendarCard, scale: Double, axis: TimeAxis = .identity) -> Double {
        cardHeight(c.startMin, c.endMin, scale: scale, axis: axis)
    }

    public func cardHeight(_ startMin: Int, _ endMin: Int, scale: Double, axis: TimeAxis = .identity) -> Double {
        if axis.isIdentity { return Double(max(endMin - startMin, minPackMinutes)) * scale - gap }
        let end = Double(max(endMin, startMin + minPackMinutes))
        return axis.yAt(end, px: scale) - axis.yAt(Double(startMin), px: scale) - gap
    }

    /// Whether `c` lies wholly inside a collapsed piece of `axis` (counted on its strip, not drawn).
    public func hidden(_ c: CalendarCard, axis: TimeAxis) -> Bool {
        !axis.isIdentity && axis.hiddenWhole(c.startMin, c.endMin) != nil
    }

    /// The topmost card of a day (`cards` in drawing order) under (`x`, `y`) points from the column's left and the
    /// grid's top, or nil. A card hidden in a collapsed night is not there.
    public func cardAt(_ cards: [CalendarCard], colW: Double, scale: Double, x: Double, y: Double, axis: TimeAxis = .identity) -> Int? {
        for i in cards.indices.reversed() {
            let c = cards[i]
            if hidden(c, axis: axis) { continue }
            let left = cardLeft(c, colW: colW)
            let top = cardTop(c, scale: scale, axis: axis)
            if x >= left, x < left + cardWidth(c, colW: colW), y >= top, y < top + cardHeight(c, scale: scale, axis: axis) {
                return i
            }
        }
        return nil
    }

    /// Whether a touch at (`x`, `y`) on `c` is on its checkbox (a card too short for one has none).
    public func spotOf(_ c: CalendarCard, colW: Double, scale: Double, x: Double, y: Double, axis: TimeAxis = .identity) -> CardSpot {
        if cardHeight(c, scale: scale, axis: axis) <= checkMinHeight { return .body }
        let dx = x - cardLeft(c, colW: colW)
        let dy = y - cardTop(c, scale: scale, axis: axis)
        return dx < checkZone && dy < checkZone ? .check : .body
    }

    /// The handle of the lifted card `c` under (`x`, `y`) (column and grid points): `.top`, `.bottom` or nil. A
    /// handle is a 44 pt target centred on the edge's middle; the top one from 24 pt of height.
    public func handleAt(_ c: CalendarCard, colW: Double, scale: Double, x: Double, y: Double, axis: TimeAxis = .identity) -> CardPart? {
        let cx = cardLeft(c, colW: colW) + cardWidth(c, colW: colW) / 2
        if x < cx - handle / 2 || x >= cx + handle / 2 { return nil }
        let top = cardTop(c, scale: scale, axis: axis)
        let height = cardHeight(c, scale: scale, axis: axis)
        let bottom = top + height
        // The bottom one wins where the two overlap on a short card: it is the one that always shows.
        if y >= bottom - handle / 2, y < bottom + handle / 2 { return .bottom }
        if height >= topHandleMinHeight, y >= top - handle / 2, y < top + handle / 2 { return .top }
        return nil
    }

    /// A bar's left edge in points from the window's first column.
    public func barLeft(_ b: CalendarBar, colW: Double) -> Double { Double(b.startCol) * colW + barSide }

    public func barWidth(_ b: CalendarBar, colW: Double) -> Double { Double(b.span) * colW - 2 * barSide }

    /// A bar's top in points from the lanes' top (unscrolled).
    public func barTop(_ b: CalendarBar) -> Double { Double(b.lane) * lane + barInset }

    /// The bar of `bars` under (`x`, `y`) points from the window's first column and the lanes' (scrolled) top, or nil.
    public func barAt(_ bars: [CalendarBar], colW: Double, x: Double, y: Double) -> Int? {
        for i in bars.indices.reversed() {
            let b = bars[i]
            let left = barLeft(b, colW: colW)
            let top = barTop(b)
            if x >= left, x < left + barWidth(b, colW: colW), y >= top, y < top + barHeight { return i }
        }
        return nil
    }

    /// The handle of the lifted bar `b` under (`x`, `y`): `.start`, `.end` or nil (44 pt targets on its two ends).
    public func barHandleAt(_ b: CalendarBar, colW: Double, x: Double, y: Double) -> BarPart? {
        let cy = barTop(b) + barHeight / 2
        if y < cy - handle / 2 || y >= cy + handle / 2 { return nil }
        let left = barLeft(b, colW: colW)
        let right = left + barWidth(b, colW: colW)
        if !b.clippedEnd, x >= right - handle / 2, x < right + handle / 2 { return .end }
        if !b.clippedStart, x >= left - handle / 2, x < left + handle / 2 { return .start }
        return nil
    }

    /// Whether a touch on bar `b` at `x` is on its checkbox (the 16 pt box at its start, a 26 pt zone).
    public func onBarCheck(_ b: CalendarBar, colW: Double, x: Double, stickyShift: Double) -> Bool {
        let dx = x - barLeft(b, colW: colW) - stickyShift
        return dx >= 0 && dx < checkZone
    }

    /// How far a bar's content shifts right to stay at the days' left edge while the bar starts off screen
    /// (`visibleLeft`: the visible left edge in points from the window's first column).
    public func stickyShift(_ b: CalendarBar, colW: Double, visibleLeft: Double) -> Double {
        let left = barLeft(b, colW: colW)
        let room = barWidth(b, colW: colW) - checkZone * 2
        return min(max(visibleLeft - left, 0), max(0, room))
    }
}

nonisolated public enum CardSpot: Sendable, Hashable { case body, check }
