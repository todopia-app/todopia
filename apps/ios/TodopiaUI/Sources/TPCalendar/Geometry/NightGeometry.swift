// Port of the pure halves of "Hide the night" on the web (spec 2026-11-30): features/calendar/night/night-counts.ts (the
// strip's counts), Ribbon.svelte's `firstChange` / `shownAxis` (the anchoring of an axis change) and zoom.svelte.ts's
// `anchoredScrollTop` (a zoom about a strip), gestures.svelte.ts's `anchorAt` (where a night a gesture opened collapses),
// NightGutter.svelte's handle drag (15-minute steps under the range rule) and Calendar.svelte's hour rules (the labels on
// a strip, the dimmed hours of an open night). Pure and in points, tested without UIKit.
public import TPModel

// ---- Counts ----

/// The day's hidden cards per collapsed piece (the axis's order), or nil when none is hidden (or nothing is collapsed):
/// the cards of the day's grid wholly inside a piece by their real minutes (a zero-length or short card too). Whatever
/// the grid lists is counted alike: open, done or won't do, virtual occurrences.
nonisolated public func dayHidden(_ cards: [CalendarCard], axis: TimeAxis) -> [Int]? {
    if axis.isIdentity { return nil }
    var counts: [Int]?
    for c in cards {
        guard let piece = axis.hiddenWhole(c.startMin, c.endMin) else { continue }
        if counts == nil { counts = Array(repeating: 0, count: axis.pieces.count) }
        counts![piece] += 1
    }
    return counts
}

// ---- The axis shown ----

/// The minute where the layouts of two axes first differ (the earliest piece collapsed in one and not, or not alike,
/// in the other), or nil when they lay the day out alike (an open night and the identity, say).
nonisolated public func firstChange(_ a: TimeAxis, _ b: TimeAxis) -> Int? {
    let pa = a.isIdentity ? [] : a.pieces
    let pb = b.isIdentity ? [] : b.pieces
    var first: Int?
    for p in pa where !pb.contains(p) { first = min(first ?? p.from, p.from) }
    for p in pb where !pa.contains(p) { first = min(first ?? p.from, p.from) }
    return first
}

/// What keeps its place on screen when the grid goes from `prev` to `next` with the content scrolled to `top` (spec §2,
/// anchoring): `minute` and its distance below the viewport's top, `offset`, on `prev`. The first changed piece's top
/// when it is at or below the viewport's top; else the minute at the top (when that is hidden in either axis, on the
/// old strip or in an open night about to collapse: the piece's end, the first minute visible in both); `anchor`: that
/// minute instead. Nil when the two lay the day out alike.
nonisolated public func axisAnchor(
    from prev: TimeAxis,
    to next: TimeAxis,
    top: Double,
    px: Double,
    anchor: Double? = nil
) -> (minute: Double, offset: Double)? {
    guard let change = firstChange(prev, next) else { return nil }
    var m = anchor ?? Double(change)
    if anchor == nil, prev.yAt(Double(change), px: px) < top {
        let hit = prev.minuteAt(top, px: px)
        if let piece = hit.piece {
            m = Double(prev.pieces[piece].to)
        } else if let inNext = next.pieceOf(hit.minute) {
            m = Double(next.pieces[inNext].to)
        } else {
            m = hit.minute
        }
    }
    return (m, prev.yAt(m, px: px) - top)
}

/// The scroll that keeps the content under `focalY` (points from the viewport's top) in place when the scale goes from
/// `from` to `to` points per minute: the minute there stays; on a collapsed strip (which does not scale) the strip
/// stays (zoom.svelte.ts `anchoredScrollTop`).
nonisolated public func anchoredScroll(_ scrollY: Double, focalY: Double, from: Double, to: Double, axis: TimeAxis) -> Double {
    let y = scrollY + focalY
    if axis.isIdentity { return y / from * to - focalY }
    let hit = axis.minuteAt(y, px: from)
    guard let piece = hit.piece else { return axis.yAt(hit.minute, px: to) - focalY }
    let top = Double(axis.pieces[piece].from)
    return axis.yAt(top, px: to) + (y - axis.yAt(top, px: from)) - focalY
}

/// Where a night a gesture opened collapses again once it dropped `startMin ... endMin` (one day's card): its start when
/// that stays visible, else the night's end inside it (the card runs out of the piece), else its start (on the strip,
/// whose chip counts it). `keepOpen`: a draft wholly inside the night (an unsaved task being edited there) keeps it open.
nonisolated public func collapseAnchor(pieces: [NightPiece], startMin: Int, endMin: Int, draft: Bool) -> (anchor: Int, keepOpen: Bool) {
    let shut = TimeAxis(pieces: pieces, collapsed: true)
    guard let i = shut.pieceOf(Double(startMin)) else { return (startMin, false) }
    let p = shut.pieces[i]
    if endMin <= p.to { return (startMin, draft) }
    return (p.to, false)
}

// ---- The gutter ----

/// An hour label on a collapsed night's strip: inside a piece or on either of its edges (the strip replaces it).
nonisolated public func hourOnStrip(_ hour: Int, axis: TimeAxis) -> Bool {
    if axis.isIdentity { return false }
    let m = hour * 60
    return axis.pieces.contains { $0.from <= m && m <= $0.to }
}

/// An hour inside the open night (owner 2026-11-30): its label and line fainter. `range` is the night as shown (a
/// handle's preview included).
nonisolated public func hourDimmed(_ hour: Int, axis: TimeAxis, range: Night) -> Bool {
    if axis.pieces.isEmpty || axis.collapsed { return false }
    let m = hour * 60
    return nightPieces(start: range.start, end: range.end).contains { m >= $0.from && m < $0.to }
}

/// Which edge of the night a handle moves.
nonisolated public enum NightHandle: Sendable, Hashable { case start, end }

/// A handle dragged to minute `minute` (the open, linear day): the range with that end at the nearest quarter hour
/// (midnight at the day's end is 0), or nil when that breaks the range rule (`validNight`: 1-18 hours, start ≠ end) and
/// the handle stays where it was.
nonisolated public func nightDrag(_ range: Night, handle: NightHandle, minute: Double) -> Night? {
    let snapped = Int((minute / Double(nightStep)).rounded()) * nightStep
    let m = ((min(max(snapped, 0), 1440)) % 1440)
    var next = range
    if handle == .start { next.start = m } else { next.end = m }
    return validNight(start: next.start, end: next.end) ? next : nil
}

/// A handle moved one step (`delta` quarter hours) by VoiceOver's adjustable action: nil when it breaks the rule.
nonisolated public func nightStepped(_ range: Night, handle: NightHandle, delta: Int) -> Night? {
    var next = range
    let move = { (m: Int) in ((m + delta * nightStep) % 1440 + 1440) % 1440 }
    if handle == .start { next.start = move(range.start) } else { next.end = move(range.end) }
    return validNight(start: next.start, end: next.end) ? next : nil
}

/// The y of a handle's line on the open day (`px` points per minute): the start's, or the end's (a night ending at
/// midnight sits on the day's bottom line, 24:00).
nonisolated public func handleLineY(_ range: Night, handle: NightHandle, px: Double) -> Double {
    let m = handle == .start ? range.start : (range.end == 0 ? 1440 : range.end)
    return Double(m) * px
}

/// A handle's centre `height` tall on its line at `lineY`, hung inside a content `contentH` tall where centring it
/// would cross the top or bottom edge (owner 2026-11-30: a handle is never clipped).
nonisolated public func handleCenterY(lineY: Double, height: Double, contentH: Double) -> Double {
    min(max(lineY, height / 2), max(height / 2, contentH - height / 2))
}
