// Port of web/src/lib/model/time-axis.ts ("Hide the night", spec 2026-11-30 §3, ADR 0056): the calendar's vertical time
// axis with a hidden night. Pure. The day is 1440 wall-clock minutes; a collapsed night removes whole ranges ("pieces")
// from the scale and puts a fixed-height strip (`stripPoints`, independent of zoom) in place of each. Every y is
// `vis * px + strips * stripPoints`, where `vis` is the visible minutes before a minute and `strips` the strips before
// it (fractional inside one). The hot functions (`place`, `yAt`, `minuteAt`, `pieceOf`, `nextVisible`) loop over at most
// two pieces and allocate nothing; the identity short-circuits.

/// A collapsed strip's height in points at every zoom (the web's `STRIP_PX`, the `--night-strip` token).
public let stripPoints = 24.0

/// The range rule (`validNight`): both ends whole quarters of an hour, the night 1 to 18 hours long.
public let nightStep = 15
public let nightMinLength = 60
public let nightMaxLength = 1080

/// How long a calendar gesture's finger rests on a collapsed strip before the night opens under it (spec §5, the hold
/// to open, the only way a gesture opens it, owner 2026-11-30; the web's `NIGHT_HOLD_MS`): long enough that passing over
/// a strip never opens it. The strip's fill grows over exactly this time.
public let nightHoldSeconds = 0.6

private let day = 1440

/// The user's night as the synced preference holds it: on / off and the range in minutes of the day (`start > end`
/// wraps midnight).
public struct Night: Hashable, Sendable {
    public var hidden: Bool
    public var start: Int
    public var end: Int

    public init(hidden: Bool, start: Int, end: Int) {
        self.hidden = hidden
        self.start = start
        self.end = end
    }
}

/// A hidden range of a day's minutes, `[from, to)`.
public struct NightPiece: Hashable, Sendable {
    public let from: Int
    public let to: Int

    public init(from: Int, to: Int) {
        self.from = from
        self.to = to
    }
}

/// Visible minutes and strips before a minute (`place`).
public struct AxisPlace: Hashable, Sendable {
    public var vis: Double
    public var strips: Double
}

/// The minute at a y (`minuteAt`): `piece` is the collapsed strip's index when the y falls on one.
public struct AxisHit: Hashable, Sendable {
    public var minute: Double
    public var piece: Int?
}

/// The axis: the night's pieces and whether they are collapsed. Equality is the web's `sameAxis` (the same pieces and
/// state). `identity` (no pieces) is the whole day, linear; an open night lays the day out as the identity does.
public struct TimeAxis: Hashable, Sendable {
    public let pieces: [NightPiece]
    public let collapsed: Bool

    public init(pieces: [NightPiece], collapsed: Bool) {
        self.pieces = pieces
        self.collapsed = collapsed
    }

    public static let identity = TimeAxis(pieces: [], collapsed: false)

    /// Laid out linearly (no piece, or the night open).
    public var isIdentity: Bool { pieces.isEmpty || !collapsed }

    /// The same pieces, collapsed or open.
    public func with(collapsed: Bool) -> TimeAxis { TimeAxis(pieces: pieces, collapsed: collapsed) }

    /// The minutes the axis shows at their scale.
    public var visibleMin: Int {
        if isIdentity { return day }
        var hidden = 0
        for p in pieces { hidden += p.to - p.from }
        return day - hidden
    }

    /// The strips drawn in place of the collapsed pieces.
    public var stripCount: Int { isIdentity ? 0 : pieces.count }

    /// Visible minutes and strips before minute `m`; a strip counts fractionally while `m` is inside it.
    public func place(_ m: Double) -> AxisPlace {
        if isIdentity { return AxisPlace(vis: m, strips: 0) }
        var hidden = 0.0
        var strips = 0.0
        for p in pieces {
            let from = Double(p.from)
            let to = Double(p.to)
            if m >= to {
                hidden += to - from
                strips += 1
            } else if m > from {
                hidden += m - from
                strips += (m - from) / (to - from)
            }
        }
        return AxisPlace(vis: m - hidden, strips: strips)
    }

    /// The y of minute `m` at `px` points per minute.
    public func yAt(_ m: Double, px: Double) -> Double {
        if isIdentity { return m * px }
        let p = place(m)
        return p.vis * px + p.strips * stripPoints
    }

    /// The day's height at `px` points per minute.
    public func dayHeight(px: Double) -> Double { Double(visibleMin) * px + Double(stripCount) * stripPoints }

    /// The minute at `y` (clamped to the day). On a collapsed strip it is the proportional minute and `piece` the
    /// strip's index; at a strip's bottom edge it is the piece's end with no `piece`.
    public func minuteAt(_ y: Double, px: Double) -> AxisHit {
        let top = min(max(y, 0), dayHeight(px: px))
        if isIdentity { return AxisHit(minute: top / px, piece: nil) }
        var y0 = 0.0
        var cursor = 0
        for (i, p) in pieces.enumerated() {
            let h = Double(p.from - cursor) * px
            if top < y0 + h { return AxisHit(minute: Double(cursor) + (top - y0) / px, piece: nil) }
            y0 += h
            if top < y0 + stripPoints {
                return AxisHit(minute: Double(p.from) + (top - y0) / stripPoints * Double(p.to - p.from), piece: i)
            }
            y0 += stripPoints
            cursor = p.to
        }
        return AxisHit(minute: min(Double(cursor) + (top - y0) / px, Double(day)), piece: nil)
    }

    /// The collapsed piece containing minute `m` (`from <= m < to`), else nil.
    public func pieceOf(_ m: Double) -> Int? {
        if isIdentity { return nil }
        for (i, p) in pieces.enumerated() where m >= Double(p.from) && m < Double(p.to) { return i }
        return nil
    }

    /// The piece an item `[start, end)` lies wholly inside (counted, not drawn), else nil.
    public func hiddenWhole(_ start: Int, _ end: Int) -> Int? {
        if isIdentity { return nil }
        for (i, p) in pieces.enumerated() where p.from <= start && start < p.to && end <= p.to { return i }
        return nil
    }

    /// `m`, or the end of the collapsed piece containing it (a wrapped night continues into the piece at 00:00).
    public func nextVisible(_ m: Int) -> Int {
        guard let i = pieceOf(Double(m)) else { return m }
        let p = pieces[i]
        if p.to == day, pieces[0].from == 0, i != 0 { return pieces[0].to }
        return p.to
    }
}

/// A night is 1-18 hours, both ends whole quarters of an hour within the day; it may wrap midnight.
public func validNight(start: Int, end: Int) -> Bool {
    if start < 0 || start >= day || end < 0 || end >= day { return false }
    if start % nightStep != 0 || end % nightStep != 0 { return false }
    let length = ((end - start) % day + day) % day
    return length >= nightMinLength && length <= nightMaxLength
}

/// The hidden minute ranges of a day, sorted; a wrapped night is two, never a zero-length one.
public func nightPieces(start: Int, end: Int) -> [NightPiece] {
    if start < end { return [NightPiece(from: start, to: end)] }
    if end == 0 { return [NightPiece(from: start, to: day)] }
    return [NightPiece(from: 0, to: end), NightPiece(from: start, to: day)]
}

/// The axis the calendar asks for: the identity while the night is off or its range breaks the rule.
public func axisOf(_ night: Night, open: Bool) -> TimeAxis {
    if !night.hidden || !validNight(start: night.start, end: night.end) { return .identity }
    return TimeAxis(pieces: nightPieces(start: night.start, end: night.end), collapsed: !open)
}

private func clock(_ min: Int, hour12: Bool) -> String {
    let h = min / 60
    let m = min % 60
    let mm = m < 10 ? "0\(m)" : "\(m)"
    if hour12 {
        let h12 = h % 12 == 0 ? 12 : h % 12
        return m == 0 ? "\(h12)" : "\(h12):\(mm)"
    }
    return "\(h < 10 ? "0\(h)" : "\(h)"):\(mm)"
}

/// The range in the gutter's label style: `1–7` and `12:30–7` on a 12-hour clock, `23:00–07:00` on a 24-hour one.
public func nightLabel(start: Int, end: Int, hour12: Bool) -> String {
    "\(clock(start, hour12: hour12))–\(clock(end, hour12: hour12))"
}
