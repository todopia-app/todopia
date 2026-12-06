// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/gesture/CalendarGesture.kt (web
// web/src/lib/model/calendar-gesture.ts: snapMinute, propose for a slot, a header cell, a card and a bar, directed;
// the Android long-press draft `draftRange`), and the Tasks panel's drop (Kotlin `Press.Sidebar`, here `.carried`). The
// step is 15 minutes, or 5 while a second finger is held (spec §8.2), the shortest duration being the step.
//
// One difference from the Kotlin: the arithmetic stays in wall terms (`CalendarSpan`: days and wall minutes of the
// device zone) and never makes instants. Kotlin builds `Schedule.Timed` with `atWallTime` at the end; here the
// integration does that from the drop (`CalendarMove.edge` names the end that moved, so a resize keeps the other
// end's stored instant exactly, as Kotlin's `fitSpan` does). The validity bounds are the model's (`validSchedule`:
// an all-day span of at most 366 days, a timed one of 1 minute to 14 days), measured on the wall clock.
//
// Across a collapsed night ("Hide the night", spec 2026-11-30 §5; web `keepOutOfNight`): every grid proposal is made on
// the axis the grid shows (`GestureContext.axis`) and kept out of a collapsed piece, so the ghost shows exactly the time
// the one command commits and nothing lands wholly hidden.
public import TPCore
public import TPModel

/// The end of a day in minutes (24:00).
nonisolated public let endOfDay = 1440

/// The 15-minute grid of every gesture.
nonisolated public let gridMinutes = 15

/// The step with a second finger held.
nonisolated public let fineMinutes = 5

/// The longest timed span the model takes (14 days) and the longest all-day one (366 days), as `validSchedule`.
nonisolated let maxTimedMinutes = 14 * 1440
nonisolated let maxAllDayDays = 366

/// A schedule in the device zone's wall terms. A timed span's end minute is 1-1440 on the day it ends (an end at
/// midnight is 1440 of the day before it), so a card of one day is `startDay == endDay`.
nonisolated public enum CalendarSpan: Sendable, Hashable {
    case timed(startDay: EpochDay, startMin: Int, endDay: EpochDay, endMin: Int)
    case allDay(from: EpochDay, to: EpochDay)

    /// The model's bounds (`validSchedule`): a timed span of 1 minute to 14 days, an all-day one of 1 to 367 days.
    public var isValid: Bool {
        switch self {
        case let .timed(sd, sm, ed, em):
            let length = (ed - sd) * 1440 + em - sm
            return length >= 1 && length <= maxTimedMinutes
        case let .allDay(from, to):
            return to - from >= 0 && to - from <= maxAllDayDays
        }
    }

    /// The first day the span covers.
    public var firstDay: EpochDay {
        switch self {
        case let .timed(sd, _, _, _): sd
        case let .allDay(from, _): from
        }
    }

    /// The last day the span covers.
    public var lastDay: EpochDay {
        switch self {
        case let .timed(_, _, ed, _): ed
        case let .allDay(_, to): to
        }
    }
}

/// The step of a gesture: the 15-minute grid, or 5 minutes with a second finger held. Also the shortest duration.
nonisolated public enum Snap: Int, Sendable, Hashable {
    case grid, fine

    public var step: Int { self == .grid ? gridMinutes : fineMinutes }
}

nonisolated public enum Rounding: Sendable { case floor, ceil, round }

/// A point of the calendar in the grid: a day (epoch day of the device zone) and a fractional wall minute.
/// `nightPiece`: the point is on that collapsed strip (its minute is then the strip's proportional one).
nonisolated public struct GridPoint: Sendable, Hashable {
    public var day: EpochDay
    public var minute: Double
    public var nightPiece: Int?

    public init(day: EpochDay, minute: Double, nightPiece: Int? = nil) {
        self.day = day
        self.minute = minute
        self.nightPiece = nightPiece
    }
}

/// A point of the calendar: in the grid, or on a day of the all-day lanes.
nonisolated public enum CalendarPoint: Sendable, Hashable {
    case grid(GridPoint)
    case header(day: EpochDay)

    public var day: EpochDay {
        switch self {
        case let .grid(g): g.day
        case let .header(d): d
        }
    }
}

nonisolated public enum CardPart: Sendable, Hashable { case body, top, bottom }

nonisolated public enum BarPart: Sendable, Hashable { case body, start, end }

/// What a gesture started on. `id` of a card or bar is its item key.
nonisolated public enum Press: Sendable, Hashable {
    case slot(GridPoint)
    case headerCell(day: EpochDay)
    case card(id: String, part: CardPart, at: GridPoint)
    case bar(id: String, part: BarPart, day: EpochDay)
    /// A task carried in from another surface (the Tasks panel's row; Kotlin `Press.Sidebar`, the web's `sidebar`):
    /// `id` is the task's id. It has no grab offset: it lands at the slot or on the day under the pointer.
    case carried(id: String)
}

/// Which end of a schedule a change moved: both (a move), the start or the end (a resize).
nonisolated public enum CalendarEdge: Sendable, Hashable { case both, start, end }

nonisolated public enum Proposal: Sendable, Hashable {
    /// A create: the draft ghost.
    case draft(CalendarSpan)
    /// A move or resize of item `id` to `span`; `edge` is the end that moved.
    case change(id: String, span: CalendarSpan, edge: CalendarEdge)
    /// Nothing would change, or it is not allowed.
    case none

    public var span: CalendarSpan? {
        switch self {
        case let .draft(s): s
        case let .change(_, s, _): s
        case .none: nil
        }
    }
}

nonisolated public struct GestureContext: Sendable, Hashable {
    public var snap: Snap
    public var defaultDurationMin: Int
    /// The press ended without a drag.
    public var click: Bool
    /// The time axis the grid shows: while it is collapsed no proposed slot lies wholly inside a hidden piece
    /// (`keepOutOfNight`); the identity proposes as before.
    public var axis: TimeAxis
    /// The pointer's last minute outside the collapsed strips: the side of a piece it came from (`keepOutOfNight`'s
    /// `from`). Nil: the side nearer the slot (a resize's or draw's moving edge).
    public var nightFrom: Double?

    public init(
        snap: Snap = .grid,
        defaultDurationMin: Int = 60,
        click: Bool = false,
        axis: TimeAxis = .identity,
        nightFrom: Double? = nil
    ) {
        self.snap = snap
        self.defaultDurationMin = defaultDurationMin
        self.click = click
        self.axis = axis
        self.nightFrom = nightFrom
    }

    var minDuration: Int { snap.step }
}

/// The nearest multiple of the step in the given direction (JavaScript's `Math.round` for `.round`).
nonisolated public func snapMinute(_ m: Double, step: Int, _ dir: Rounding) -> Int {
    let q = m / Double(step)
    let n: Double = switch dir {
    case .floor: q.rounded(.down)
    case .ceil: q.rounded(.up)
    case .round: (q + 0.5).rounded(.down)
    }
    return Int(n) * step
}

nonisolated private func clamp<T: Comparable>(_ v: T, _ lo: T, _ hi: T) -> T { min(max(v, lo), hi) }

/// A slot's two wall minutes of its day.
nonisolated public struct Slot: Sendable, Hashable {
    public var startMin: Int
    public var endMin: Int

    public init(_ startMin: Int, _ endMin: Int) {
        self.startMin = startMin
        self.endMin = endMin
    }
}

/// The side of a collapsed piece a slot is pushed to: above it (its end at the piece's start) or below it.
nonisolated public enum NightSide: Sendable, Hashable { case above, below }

/// The edge of a slot that stays (a resize's fixed end, a draw's press).
nonisolated public enum FixedEdge: Sendable, Hashable { case start, end }

/// What a slot too long to leave a night keeps out of it, beside the strip: one grid step.
nonisolated private let minShown = gridMinutes

/// A slot kept out of a collapsed night (spec 2026-11-30 §5: no guessed minutes, no vanishing drops), applied after the
/// gesture's own proposal. Without `fixed` (a move, a drop): a slot wholly inside a piece is pushed to the side it came
/// `from` — below: its start to the piece's end; above: its end to the piece's start — keeping its length (the other
/// side when the day has no room there; a slot too long for either, next to the piece with `minShown` of it out of the
/// night); one that only crosses an edge, or spans the piece, is kept. With `fixed` (a resize, a draw: that edge stays):
/// the moving edge, strictly inside a piece, stops at the strip's edge it came from. Nil when no slot fits (the result
/// would still be wholly hidden): nothing is proposed. The identity and an open night change nothing.
nonisolated public func keepOutOfNight(_ axis: TimeAxis, _ startMin: Int, _ endMin: Int, from: NightSide, fixed: FixedEdge? = nil) -> Slot? {
    let slot = Slot(startMin, endMin)
    if axis.isIdentity { return slot }
    func visible(_ s: Slot) -> Bool {
        s.startMin >= 0 && s.endMin <= endOfDay && s.endMin > s.startMin && axis.hiddenWhole(s.startMin, s.endMin) == nil
    }
    guard let fixed else {
        guard let i = axis.hiddenWhole(startMin, endMin) else { return slot }
        let p = axis.pieces[i]
        let length = endMin - startMin
        let below = Slot(p.to, p.to + length)
        let above = Slot(p.from - length, p.from)
        // Too long for the day on either side (a long card, a long night): across the edge, `minShown` of it out.
        let belowEdge = Slot(p.to + minShown - length, p.to + minShown)
        let aboveEdge = Slot(p.from - minShown, p.from - minShown + length)
        let order = from == .below ? [below, above, belowEdge, aboveEdge] : [above, below, aboveEdge, belowEdge]
        return order.first(where: visible)
    }
    let moving = fixed == .start ? endMin : startMin
    var next = slot
    if let i = axis.pieceOf(Double(moving)), moving > axis.pieces[i].from {
        let p = axis.pieces[i]
        let edge = from == .above ? p.from : p.to
        next = fixed == .start ? Slot(startMin, edge) : Slot(edge, endMin)
    }
    return visible(next) ? next : nil
}

/// `keepOutOfNight` on the context's axis, its `from` the side of the piece concerned (the one the slot lies wholly in,
/// or the moving edge's) the pointer came from (`nightFrom`), else the slot's (the moving edge's) nearer side. The slot
/// as it is on an identity or open axis; nil: no slot.
nonisolated func keep(_ c: GestureContext, _ startMin: Int, _ endMin: Int, fixed: FixedEdge? = nil) -> Slot? {
    let axis = c.axis
    if axis.isIdentity { return Slot(startMin, endMin) }
    let moving: Int? = fixed.map { $0 == .start ? endMin : startMin }
    let piece = moving.map { axis.pieceOf(Double($0)) } ?? axis.hiddenWhole(startMin, endMin)
    guard let i = piece else {
        return fixed == nil ? Slot(startMin, endMin) : keepOutOfNight(axis, startMin, endMin, from: .above, fixed: fixed)
    }
    let p = axis.pieces[i]
    let ref = c.nightFrom ?? moving.map(Double.init) ?? Double(startMin + endMin) / 2
    return keepOutOfNight(axis, startMin, endMin, from: ref * 2 < Double(p.from + p.to) ? .above : .below, fixed: fixed)
}

nonisolated private enum Keep { case start, end, none }

/// A timed span inside `day` from its two ends (wall minutes), `keep` naming the end that must not move: the minimum
/// duration applies, then everything is held within the day (Kotlin's `fitSpan`, whose instants step over a DST gap;
/// on the wall clock there is none).
nonisolated private func fitSpan(_ start0: Int, _ end0: Int, day: EpochDay, _ c: GestureContext, keep: Keep) -> CalendarSpan {
    var start = start0
    var end = end0
    let minutes = c.minDuration
    if keep == .end {
        let latest = end - minutes
        if start > latest { start = max(0, latest) }
    } else {
        let earliest = start + minutes
        if end < earliest { end = earliest }
        if end > endOfDay {
            end = endOfDay
            let latest = endOfDay - minutes
            if keep == .none, start > latest { start = max(0, latest) }
        }
    }
    return .timed(startDay: day, startMin: start, endDay: day, endMin: end)
}

nonisolated private func timedOn(_ day: EpochDay, _ from: Int, _ to: Int, _ c: GestureContext) -> CalendarSpan {
    fitSpan(from, to, day: day, c, keep: .none)
}

/// `[from, from + duration]` clamped to the day: shifted earlier when it would pass 24:00.
nonisolated public func slotAt(_ minute: Double, durationMin: Int, snap: Snap) -> ClosedRange<Int> {
    let duration = min(max(durationMin, snap.step), endOfDay)
    let from = clamp(snapMinute(minute, step: snap.step, .floor), 0, endOfDay - duration)
    return from...(from + duration)
}

nonisolated private func draft(_ s: CalendarSpan) -> Proposal { s.isValid ? .draft(s) : .none }

/// A change to `next` when it is valid and differs from `current` (nil: an undated task, which any place changes).
nonisolated private func change(_ id: String, _ current: CalendarSpan?, _ next: CalendarSpan, _ edge: CalendarEdge) -> Proposal {
    next.isValid && next != current ? .change(id: id, span: next, edge: edge) : .none
}

/// A timed span inside one day: its day and wall minutes.
nonisolated struct CardShape: Sendable {
    var day: EpochDay
    var startMinute: Int
    var endMinute: Int
}

/// The day and wall minutes of a timed span that stays inside one day, else nil (that is a bar).
nonisolated func cardOf(_ s: CalendarSpan) -> CardShape? {
    guard case let .timed(sd, sm, ed, em) = s, sd == ed else { return nil }
    return CardShape(day: sd, startMinute: sm, endMinute: em)
}

nonisolated private func createInGrid(_ at: GridPoint, _ pointer: CalendarPoint, _ c: GestureContext) -> Proposal {
    let day = at.day
    if c.click {
        let slot = slotAt(at.minute, durationMin: c.defaultDurationMin, snap: c.snap)
        guard let k = keep(c, slot.lowerBound, slot.upperBound) else { return .none }
        return draft(timedOn(day, k.startMin, k.endMin, c))
    }
    let other: Double = if case let .grid(g) = pointer { g.minute } else { at.minute }
    let a = clamp(min(at.minute, other), 0, Double(endOfDay))
    let b = clamp(max(at.minute, other), 0, Double(endOfDay))
    var from = snapMinute(a, step: c.snap.step, .floor)
    var to = snapMinute(b, step: c.snap.step, .ceil)
    if to - from < c.minDuration {
        to = from + c.minDuration
        if to > endOfDay {
            to = endOfDay
            from = to - c.minDuration
        }
    }
    // The press is the fixed edge; the pointer's the moving one.
    guard let k = keep(c, from, to, fixed: other >= at.minute ? .start : .end), k.endMin - k.startMin >= c.minDuration else {
        return .none
    }
    return draft(timedOn(day, k.startMin, k.endMin, c))
}

nonisolated private func createInHeader(_ day: EpochDay, _ pointer: CalendarPoint) -> Proposal {
    draft(.allDay(from: min(day, pointer.day), to: max(day, pointer.day)))
}

/// Where a point puts a task that has no grab offset (a bar or a carried task): the header's day, or the slot under the
/// pointer with the default duration.
nonisolated private func dropAt(_ id: String, _ current: CalendarSpan?, _ pointer: CalendarPoint, _ c: GestureContext) -> Proposal {
    switch pointer {
    case let .header(day):
        return change(id, current, .allDay(from: day, to: day), .both)
    case let .grid(g):
        let slot = slotAt(g.minute, durationMin: c.defaultDurationMin, snap: c.snap)
        guard let k = keep(c, slot.lowerBound, slot.upperBound) else { return .none }
        return change(id, current, timedOn(g.day, k.startMin, k.endMin, c), .both)
    }
}

/// A card grabbed at minute `grab` moved to the grid point `pointer`: the same duration, held within the day (and out
/// of a collapsed night: nil when it cannot be).
nonisolated private func cardMoved(_ card: CardShape, grab: Double, _ pointer: GridPoint, _ c: GestureContext) -> CalendarSpan? {
    let duration = card.endMinute - card.startMinute
    let offset = grab - Double(card.startMinute)
    let from = clamp(snapMinute(pointer.minute - offset, step: c.snap.step, .round), 0, endOfDay - duration)
    guard let k = keep(c, from, from + duration) else { return nil }
    return timedOn(pointer.day, k.startMin, k.endMin, c)
}

nonisolated private func moveCard(_ id: String, _ at: GridPoint, _ current: CalendarSpan, _ pointer: CalendarPoint, _ c: GestureContext) -> Proposal {
    guard let card = cardOf(current) else { return .none }
    switch pointer {
    case let .header(day): return change(id, current, .allDay(from: day, to: day), .both)
    case let .grid(g): return cardMoved(card, grab: at.minute, g, c).map { change(id, current, $0, .both) } ?? .none
    }
}

nonisolated private func resizeCard(_ id: String, _ part: CardPart, _ current: CalendarSpan, _ pointer: CalendarPoint, _ c: GestureContext) -> Proposal {
    guard let card = cardOf(current), case let .grid(g) = pointer else { return .none }
    let minimum = c.minDuration
    let edge = snapMinute(g.minute, step: c.snap.step, .round)
    if part == .top {
        // A card already shorter than the minimum can still lose its top down to 00:00.
        let start = clamp(edge, 0, max(0, card.endMinute - minimum))
        guard let k = keep(c, start, card.endMinute, fixed: .end) else { return .none }
        return change(id, current, fitSpan(k.startMin, card.endMinute, day: card.day, c, keep: .end), .start)
    }
    let end = clamp(edge, card.startMinute + minimum, endOfDay)
    guard let k = keep(c, card.startMinute, end, fixed: .start) else { return .none }
    return change(id, current, fitSpan(card.startMinute, k.endMin, day: card.day, c, keep: .start), .end)
}

/// A bar's schedule shifted by `shift` days (all-day by its dates, timed by its wall clock).
nonisolated private func barMoved(_ current: CalendarSpan, shift: Int) -> CalendarSpan {
    switch current {
    case let .allDay(from, to): .allDay(from: from + shift, to: to + shift)
    case let .timed(sd, sm, ed, em): .timed(startDay: sd + shift, startMin: sm, endDay: ed + shift, endMin: em)
    }
}

nonisolated private func moveBar(_ id: String, _ day: EpochDay, _ current: CalendarSpan, _ pointer: CalendarPoint, _ c: GestureContext) -> Proposal {
    if case .grid = pointer { return dropAt(id, current, pointer, c) }
    return change(id, current, barMoved(current, shift: pointer.day - day), .both)
}

nonisolated private func resizeBar(_ id: String, _ part: BarPart, _ current: CalendarSpan, _ pointer: CalendarPoint) -> Proposal {
    let p = pointer.day
    switch current {
    case let .allDay(start, end):
        let next: CalendarSpan = part == .start
            ? .allDay(from: min(p, end), to: end)
            : .allDay(from: start, to: max(p, start))
        return change(id, current, next, part == .start ? .start : .end)
    case let .timed(sd, sm, ed, em):
        // A timed bar keeps crossing midnight: its end day stays at least a day after its start day.
        let next: CalendarSpan = part == .start
            ? .timed(startDay: min(p, ed - 1), startMin: sm, endDay: ed, endMin: em)
            : .timed(startDay: sd, startMin: sm, endDay: max(p, sd + 1), endMin: em)
        return change(id, current, next, part == .start ? .start : .end)
    }
}

/// The press as its drag's first movement (`dx`, `dy` from the press) makes it: a card's top or bottom handle dragged
/// sideways, or a bar's start or end handle dragged up or down, is a move (that resize could change nothing). A tie
/// stays a resize.
nonisolated public func directed(_ press: Press, dx: Double, dy: Double) -> Press {
    switch press {
    case let .card(id, part, at) where part != .body && abs(dx) > abs(dy):
        return .card(id: id, part: .body, at: at)
    case let .bar(id, part, day) where part != .body && abs(dy) > abs(dx):
        return .bar(id: id, part: .body, day: day)
    default:
        return press
    }
}

/// What the press would do with the pointer where it is: a create (`.draft`), a move or resize of an item
/// (`.change`), or `.none` (the same schedule, an invalid one, an item that is gone: `current` nil). `current` is the
/// item's schedule; a slot or a header cell ignores it, and for a carried task nil is an undated one.
nonisolated public func propose(_ press: Press, current: CalendarSpan?, pointer: CalendarPoint, _ c: GestureContext) -> Proposal {
    switch press {
    case let .slot(at):
        return createInGrid(at, pointer, c)
    case let .headerCell(day):
        return createInHeader(day, pointer)
    case let .card(id, part, at):
        guard let current else { return .none }
        return part == .body ? moveCard(id, at, current, pointer, c) : resizeCard(id, part, current, pointer, c)
    case let .bar(id, part, day):
        guard let current else { return .none }
        return part == .body ? moveBar(id, day, current, pointer, c) : resizeBar(id, part, current, pointer)
    case let .carried(id):
        return dropAt(id, current, pointer, c)
    }
}

/// The draft a long press on an empty slot grows into (spec §8.2, an Android rule: the web makes the draft on the hold
/// and leaves the range to its handles): the default duration at the slot under the press, extended by the same drag
/// to the pointer, either way, never shorter than the default; held within the press day.
nonisolated public func draftRange(press: Double, pointer: Double, defaultDurationMin: Int, snap: Snap) -> ClosedRange<Int> {
    let slot = slotAt(press, durationMin: defaultDurationMin, snap: snap)
    let p = clamp(pointer, 0, Double(endOfDay))
    let from = min(slot.lowerBound, snapMinute(p, step: snap.step, .floor))
    let to = min(max(slot.upperBound, snapMinute(p, step: snap.step, .ceil)), endOfDay)
    return from...to
}

/// `draftRange` as a timed draft on `day` (fitted to the day as every grid proposal), kept out of a collapsed night with
/// `fixed` the press's edge (the pointer's moves).
nonisolated public func draftOn(_ day: EpochDay, _ range: ClosedRange<Int>, _ c: GestureContext, fixed: FixedEdge = .start) -> Proposal {
    guard let k = keep(c, range.lowerBound, range.upperBound, fixed: fixed), k.endMin - k.startMin >= c.minDuration else {
        return .none
    }
    return draft(timedOn(day, k.startMin, k.endMin, c))
}
