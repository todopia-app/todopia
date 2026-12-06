// The gestures' changes as VoiceOver actions (no Kotlin source: Android's calendar offers TalkBack the same moves as
// custom accessibility actions in a later round). A card moves by a step of the grid or a day and its end moves by a
// step; a bar moves by a day and its last day moves by one. Each action makes the same `CalendarMove` a drop makes
// (root invariant 12: one call), in wall terms, and is offered only when the result is a schedule the model takes.
import TPCore

/// One accessible change of an item's schedule.
nonisolated public enum AccessibleStep: Sendable, Hashable, CaseIterable {
    /// The whole item `gridMinutes` earlier or later (timed items).
    case earlier, later
    /// The whole item a day earlier or later.
    case previousDay, nextDay
    /// The end `gridMinutes` earlier or later (timed), or the last day one day earlier or later (all-day).
    case shorter, longer
}

/// The schedule `span` changed by `step`, or nil when the step does not apply (minutes of an all-day item) or the result
/// is not a valid schedule (shorter than a step, longer than the model allows, a card pushed off its day).
nonisolated public func accessibleMove(_ span: CalendarSpan, _ step: AccessibleStep, card: Bool) -> CalendarMove? {
    let move: CalendarMove
    switch span {
    case let .timed(sd, sm, ed, em):
        let start = sd * endOfDay + sm
        let end = ed * endOfDay + em
        let (s, e, edge): (Int, Int, CalendarEdge) = switch step {
        case .earlier: (start - gridMinutes, end - gridMinutes, .both)
        case .later: (start + gridMinutes, end + gridMinutes, .both)
        case .previousDay: (start - endOfDay, end - endOfDay, .both)
        case .nextDay: (start + endOfDay, end + endOfDay, .both)
        case .shorter: (start, end - gridMinutes, .end)
        case .longer: (start, end + gridMinutes, .end)
        }
        if (step == .shorter || step == .longer), e - s < gridMinutes { return nil }
        let startDay = floorDiv(s, endOfDay)
        // An end at midnight is 1440 of the day before (CalendarSpan); a zero-length item ends where it starts.
        let endDay = e == s ? startDay : floorDiv(e - 1, endOfDay)
        let next = CalendarSpan.timed(startDay: startDay, startMin: s - startDay * endOfDay, endDay: endDay, endMin: e - endDay * endOfDay)
        // A card stays a card of one day: crossing midnight is a day's move, not a step's.
        if card, endDay != startDay { return nil }
        move = CalendarMove(span: next, edge: edge)
    case let .allDay(from, to):
        switch step {
        case .earlier, .later: return nil
        case .previousDay: move = CalendarMove(span: .allDay(from: from - 1, to: to - 1), edge: .both)
        case .nextDay: move = CalendarMove(span: .allDay(from: from + 1, to: to + 1), edge: .both)
        case .shorter: move = CalendarMove(span: .allDay(from: from, to: to - 1), edge: .end)
        case .longer: move = CalendarMove(span: .allDay(from: from, to: to + 1), edge: .end)
        }
    }
    return move.span.isValid ? move : nil
}

/// `a / b` rounded toward negative infinity (`b` > 0).
nonisolated private func floorDiv(_ a: Int, _ b: Int) -> Int { (a - ((a % b) + b) % b) / b }
