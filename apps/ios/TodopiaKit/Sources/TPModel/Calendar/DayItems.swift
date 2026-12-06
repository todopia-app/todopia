// Port of apps/android/model/src/main/kotlin/com/todopia/model/calendar/DayItems.kt
// web/src/lib/model/calendar.ts (dayItems, calendarSeries, occurrenceItems).
public import Foundation
public import TPCore
public import TPProto

/// What a window of days shows: `grid` the timed cards (each on its `GridCard.day`; by day, start, longer first, id)
/// and `header` the bars (all-day tasks and timed tasks crossing a local midnight, each once, `headerOrder`).
public struct DayItems: Hashable, Sendable {
    public var grid: [GridCard]
    public var header: [HeaderItem]

    public init(grid: [GridCard], header: [HeaderItem]) {
        self.grid = grid
        self.header = header
    }

    public static let empty = DayItems(grid: [], header: [])

    /// The items of `day` among those of a window that holds it: the same as `dayItems` of that one day (a card is
    /// placed per day, a bar carries its whole span whatever the window), so one pass over the tasks serves a window's
    /// days (the calendar reads a week per pass instead of a pass per day).
    public func on(_ day: EpochDay) -> DayItems {
        let g = grid.filter { $0.day == day }
        let h = header.filter { $0.from <= day && $0.to >= day }
        return g.isEmpty && h.isEmpty ? .empty : DayItems(grid: g, header: h)
    }
}

/// By day, start, longer first, id.
@inline(__always)
private func gridOrder(_ a: GridCard, _ b: GridCard) -> Bool {
    if a.day != b.day { return a.day < b.day }
    if a.startMin != b.startMin { return a.startMin < b.startMin }
    if a.endMin != b.endMin { return a.endMin > b.endMin }
    return codeUnitLess(a.id, b.id)
}

/// What shows on the calendar: live, not in the backlog, never a note. Done and won't-do tasks show (flagged).
@inline(__always)
private func shown(_ t: PbTask) -> Bool { !t.hasDeletedAt && t.status != .backlog && t.status != .note }

/// A due-mode series' current occurrence (its items carry it); nil for any other task.
private func currentOcc(_ t: PbTask) -> String? {
    if t.rrule.isEmpty { return nil }
    guard let s = Series.of(t) else { return nil }
    return s.mode == .due ? isoOfEpochDay(s.anchor) : nil
}

/// Bars by id in first-insertion order (Kotlin's `LinkedHashMap`): a later item of an id replaces the earlier one in
/// place.
private struct HeaderMap {
    private var at: [String: Int] = [:]
    private(set) var items: [HeaderItem] = []

    mutating func put(_ item: HeaderItem) {
        if let i = at[item.id] {
            items[i] = item
        } else {
            at[item.id] = items.count
            items.append(item)
        }
    }

    func sorted() -> [HeaderItem] { items.sorted(by: headerOrder) }
}

/// The live, non-backlog tasks of the local days `fromDay`...`toDay` (epoch days) of `zone`, split the way the calendar
/// draws them: timed tasks inside a day are cards, all-day tasks and timed tasks that cross a local midnight are bars
/// (carrying their whole span). Tasks only: the virtual occurrences of repeating tasks are `occurrenceItems`.
public func dayItems(_ reader: any PlannerReader, from fromDay: EpochDay, to toDay: EpochDay, zone: TimeZone) -> DayItems {
    precondition(fromDay <= toDay, "empty day range \(fromDay)...\(toDay)")
    var grid: [GridCard] = []
    var header = HeaderMap()
    var bounds = BoundsCache(zone)
    // The instants the window covers: a timed task outside them cannot meet any of its days.
    let lo = bounds.of(fromDay).start
    let hi = bounds.of(toDay).end
    for t in reader.tasks.values {
        if !shown(t) { continue }
        let done = t.status == .done
        let wontDo = t.status == .wontDo
        switch t.scheduleKind {
        case .allDay:
            guard let from = epochDayOfIso(t.startDate) else { continue }
            let end = t.endDate.isEmpty ? nil : epochDayOfIso(t.endDate)
            let to = end.map { max(from, $0) } ?? from
            if from > toDay || to < fromDay { continue }
            header.put(HeaderItem(
                id: t.id,
                task: t.id,
                occ: currentOcc(t),
                from: from,
                to: to,
                key: t.headerSortKey.isEmpty ? nil : t.headerSortKey,
                done: done,
                wontDo: wontDo
            ))
        case .timed:
            guard t.hasStartAt else { continue }
            let startMs = Instants.millis(t.startAt)
            let endMs = endMsOf(t.endInstant, startMs)
            if startMs >= hi || max(endMs, startMs + 1) <= lo { continue }
            let occ = currentOcc(t)
            placeAcross(startMs, endMs, fromDay, toDay, zone, &bounds) { day, p in
                switch p {
                case let .card(startMin, endMin):
                    grid.append(GridCard(
                        id: t.id, task: t.id, occ: occ, day: day, startMin: startMin, endMin: endMin,
                        done: done, wontDo: wontDo
                    ))
                case let .bar(from, to, startMin):
                    header.put(HeaderItem(
                        id: t.id, task: t.id, occ: occ, from: from, to: to, startMin: startMin,
                        key: t.headerSortKey.isEmpty ? nil : t.headerSortKey, done: done, wontDo: wontDo
                    ))
                }
            }
        default:
            continue
        }
    }
    grid.sort(by: gridOrder)
    return DayItems(grid: grid, header: header.sorted())
}

/// `dayItems` of one day.
public func dayItems(_ reader: any PlannerReader, day: EpochDay, zone: TimeZone) -> DayItems {
    dayItems(reader, from: day, to: day, zone: zone)
}

/// A due-mode series as the calendar expands it: the task id and header key beside its `Series`.
public struct CalendarSeries: Sendable {
    public let id: String
    public let key: String
    public let series: Series

    public init(id: String, key: String, series: Series) {
        self.id = id
        self.key = key
        self.series = series
    }
}

/// The series whose virtual occurrences the calendar draws: live, not closed, not in the backlog, due mode (a
/// completion-mode series has none). Build it once per revision for every rendered day (`Series.of` reads the task's
/// fields and parses its rule), so `occurrenceItems` reads plain values only.
public func calendarSeries<S: Sequence>(_ tasks: S) -> [CalendarSeries] where S.Element == PbTask {
    var out: [CalendarSeries] = []
    for t in tasks {
        guard let s = Series.of(t) else { continue }
        if s.mode == .due && t.status != .backlog { out.append(CalendarSeries(id: t.id, key: t.headerSortKey, series: s)) }
    }
    return out
}

public func calendarSeries(_ reader: any PlannerReader) -> [CalendarSeries] { calendarSeries(reader.repeatingTasks()) }

/// The zones apart from the shown one an occurrence can reach the window from: up to two days off (zones are at most
/// 26 h apart).
private let near = 2

/// The virtual occurrences touching the local days `fromDay`...`toDay` of `zone`, split like `dayItems`: for every
/// series, the occurrences after its current one (`Series.futureOccurrences`: exdates, COUNT, UNTIL) whose span meets the
/// window; an all-day one on its floating dates, a timed one at its wall start minute in its `tz`, shown on the device's
/// wall clock. An all-day series draws none on a day before the calendar's today (`todayIn` of `zone`); a timed series
/// none whose last day in its own `tz` is before `todayIn` of that zone (each occurrence in its own zone); an occurrence
/// that began before today and still covers it shows. The current occurrence is the task's own item (`dayItems`).
public func occurrenceItems(
    _ series: [CalendarSeries],
    from fromDay: EpochDay,
    to toDay: EpochDay,
    zone: TimeZone,
    todayIn: (TimeZone) -> EpochDay
) -> DayItems {
    precondition(fromDay <= toDay, "empty day range \(fromDay)...\(toDay)")
    if series.isEmpty { return .empty }
    var grid: [GridCard] = []
    var header = HeaderMap()
    var bounds = BoundsCache(zone)
    for cs in series {
        let s = cs.series
        guard let timed = s.timed else {
            let first = max(fromDay, todayIn(zone))
            if first > toDay { continue }
            for d in s.futureOccurrences(from: first - s.spanDays, to: toDay) {
                header.put(virtualBar(cs, d, from: d, to: d + s.spanDays, startMin: nil))
            }
            continue
        }
        // The series' dates that can reach the window: up to two days off the shown zone's. An occurrence whose last
        // day in its own zone is before that zone's today is past.
        let dates = s.futureOccurrences(
            from: max(fromDay - s.spanDays - near, todayIn(timed.zone) - s.spanDays),
            to: toDay + near
        )
        for d in dates {
            guard case let .timed(o) = s.occurrenceSchedule(d) else { continue }
            let startMs = startMsOf(o.startAt)
            let endMs = endMsOf(o.endAt, startMs)
            placeAcross(startMs, endMs, fromDay, toDay, zone, &bounds) { day, p in
                switch p {
                case let .card(startMin, endMin):
                    grid.append(virtualGrid(cs, d, day: day, startMin: startMin, endMin: endMin))
                case let .bar(from, to, startMin):
                    header.put(virtualBar(cs, d, from: from, to: to, startMin: startMin))
                }
            }
        }
    }
    grid.sort(by: gridOrder)
    return DayItems(grid: grid, header: header.sorted())
}

private func virtualGrid(_ cs: CalendarSeries, _ date: EpochDay, day: EpochDay, startMin: Int, endMin: Int) -> GridCard {
    let occ = isoOfEpochDay(date)
    return GridCard(
        id: "\(cs.id)/\(occ)", task: cs.id, occ: occ, virtual: true, day: day, startMin: startMin, endMin: endMin
    )
}

private func virtualBar(_ cs: CalendarSeries, _ date: EpochDay, from: EpochDay, to: EpochDay, startMin: Int?) -> HeaderItem {
    let occ = isoOfEpochDay(date)
    return HeaderItem(
        id: "\(cs.id)/\(occ)", task: cs.id, occ: occ, virtual: true, from: from, to: to, startMin: startMin,
        key: cs.key.isEmpty ? nil : cs.key
    )
}
