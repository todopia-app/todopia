// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/data/CalendarData.kt
// The calendar's derived views, memoised per store revision (web features/calendar/calendar-state.svelte.ts
// `CalendarDay`, `lookOf`; web model/tasks.ts `subtaskProgress`): the day items of each rendered day (the task's own
// items and the virtual occurrences, own first), their cascade (`layoutDay`), the day's progress, the header of the
// rendered window (`mergeHeader`, `layoutHeader` with the last lanes kept) and each task's look (its cover the model's
// `shownCover`). Every result is a value; a day or header equal to the last one is the last value (its arrays' storage),
// so the grid's diff stops at a pointer check.
//
// iOS additions (the renderer's inputs are richer than Android's `BarModel`): a timed bar carries its last day's end
// minute (`CalendarBar.endMin`: a gesture moves the schedule its two ends make), read from the task's schedule or the
// virtual occurrence's (`Series.occurrenceSchedule`).
import Foundation
import TPCore
import TPModel
import TPProto

/// A header's window and the rest it is drawn after (a new rest packs the lanes afresh).
nonisolated struct HeaderKey: Hashable {
    let from: EpochDay
    let to: EpochDay
    let rest: Int
}

/// What the derived views depend on besides the store: a new value of any of these makes a new `CalendarData`.
nonisolated struct DataKey: Hashable {
    let zone: TimeZone
    let today: EpochDay
    let hour12: Bool
    let titleCase: Bool
    let celebrations: Bool
    let locale: Locale
}

/// The words the accessibility labels add after a card's title, and the title of a task without one (Kotlin's
/// `ItemLabels`, resolved from resources by the screen; English defaults until the strings round).
nonisolated public struct ItemLabels: Hashable, Sendable {
    public var upcoming: String
    public var repeats: String
    public var untitled: String

    public init(upcoming: String = ", upcoming occurrence", repeats: String = ", repeats", untitled: String = "Untitled task") {
        self.upcoming = upcoming
        self.repeats = repeats
        self.untitled = untitled
    }
}

/// The derived views of one `DataKey`. Not `Sendable`: it lives where the reader it reads does (the main actor for the
/// store's `StorePlannerReader`), as Kotlin's "main thread only".
nonisolated final class CalendarData {
    static let cacheDays = 48
    static let cacheWeeks = 8
    static let weekDays = 7
    static let cacheLooks = 2048

    private let key: DataKey
    private let now: Date
    private let labels: ItemLabels
    private var current: (any PlannerReader)?
    private var revision = Int.min

    private lazy var series = Memo<Int, [CalendarSeries]> { [unowned self] _ in calendarSeries(self.reader) }
    private lazy var seriesById = Memo<Int, [String: Series]> { [unowned self] _ in
        Dictionary(self.series.get(self.revision, 0).map { ($0.id, $0.series) }, uniquingKeysWith: { a, _ in a })
    }
    // A week of days per pass over the tasks (a new day in view reads no store when its week is read).
    private lazy var weeks = RevisionCache<Int, DayItems>(capacity: Self.cacheWeeks) { [unowned self] w in
        dayItems(self.reader, from: w * Self.weekDays, to: w * Self.weekDays + Self.weekDays - 1, zone: self.key.zone)
    }
    private lazy var own = RevisionCache<EpochDay, DayItems>(capacity: Self.cacheDays) { [unowned self] d in
        self.weeks.get(self.revision, Self.floorDiv(d, Self.weekDays)).on(d)
    }
    private lazy var occurrences = RevisionCache<EpochDay, DayItems>(capacity: Self.cacheDays) { [unowned self] d in
        let now = self.now
        return occurrenceItems(self.series.get(self.revision, 0), from: d, to: d, zone: self.key.zone) { zone in
            localDay(now, zone)
        }
    }
    private lazy var looks = RevisionCache<String, TaskLook>(capacity: Self.cacheLooks) { [unowned self] id in
        self.lookOf(id)
    }
    private lazy var days = RevisionCache<EpochDay, CalendarDay>(capacity: Self.cacheDays) { [unowned self] d in
        self.buildDay(d)
    }
    private var lastDays: [EpochDay: CalendarDay] = [:]
    private lazy var headers = Memo<HeaderKey, CalendarHeader> { [unowned self] k in self.buildHeader(k) }
    private var lastHeader = CalendarHeader.empty

    // The last lane assignment, the revision and rest it was packed at and its window (the web's calendar-state
    // `prev`, `packedAt`, `packedWin`): only a layout for a moved window keeps the lanes (bars entering or leaving at
    // its edges never move the others while the ribbon scrolls); a change of the bars themselves (a reorder, a drop, a
    // delete) and a rest pack afresh, so the lanes follow the header order (owner 2026-11-24).
    private var lanes: [String: Int]?
    private var packedRevision = Int.min
    private var packedRest = Int.min
    private var packedFrom = 0
    private var packedTo = -1

    init(key: DataKey, now: Date, labels: ItemLabels) {
        self.key = key
        self.now = now
        self.labels = labels
    }

    private var reader: any PlannerReader {
        guard let current else { preconditionFailure("read before a snapshot") }
        return current
    }

    private func at(_ r: any PlannerReader) {
        current = r
        revision = r.revision
    }

    /// The day `day` of the store `r`.
    func day(_ r: any PlannerReader, _ day: EpochDay) -> CalendarDay {
        at(r)
        return days.get(revision, day)
    }

    /// The header of the days `from`...`to` of the store `r`; `rest` counts the ribbon's rests: a new one packs the
    /// lanes afresh.
    func header(_ r: any PlannerReader, from: EpochDay, to: EpochDay, rest: Int = 0) -> CalendarHeader {
        at(r)
        return headers.get(revision, HeaderKey(from: from, to: to, rest: rest))
    }

    /// The look of task `id` (a missing task reads as untitled and neutral).
    func look(_ r: any PlannerReader, _ id: String) -> TaskLook {
        at(r)
        return looks.get(revision, id)
    }

    private func buildDay(_ day: EpochDay) -> CalendarDay {
        let mine = own.get(revision, day)
        let virtual = occurrences.get(revision, day)
        let grid = virtual.grid.isEmpty ? mine.grid : mine.grid + virtual.grid
        let header = virtual.header.isEmpty ? mine.header : mine.header + virtual.header
        let columns = layoutDay(grid)
        let label = formatDay(day, .chip, key.locale)
        var cards: [CalendarCard] = []
        cards.reserveCapacity(grid.count)
        for item in grid {
            // `layoutDay` places every item it is given; a missing one would be a model bug, drawn alone.
            let place = columns[item.id] ?? ColumnPlacement(column: 0, columns: 1)
            cards.append(card(item, place.column, place.columns, label))
        }
        cards.sort(by: Self.drawOrder)
        let built = CalendarDay(day: day, cards: cards, progress: dayProgress(day, grid: grid, header: header))
        if lastDays.count > Self.cacheDays { lastDays.removeAll(keepingCapacity: true) }
        if let last = lastDays[day], last == built { return last }
        lastDays[day] = built
        return built
    }

    private func card(_ item: GridCard, _ column: Int, _ columns: Int, _ dayLabel: String) -> CalendarCard {
        let look = looks.get(revision, item.task)
        let ends = item.endMin > item.startMin ? formatTimeRange(item.startMin, item.endMin, hour12: key.hour12) : nil
        let start = ends?.start ?? formatTime(item.startMin, hour12: key.hour12)
        let range = ends.map { "\(start)–\($0.end)" } ?? start
        let state = ItemState(done: item.done, wontDo: item.wontDo, virtual: item.virtual)
        return CalendarCard(
            key: item.id,
            task: item.task,
            occ: item.occ,
            day: item.day,
            startMin: item.startMin,
            endMin: item.endMin,
            column: column,
            columns: columns,
            state: state,
            look: look,
            start: start,
            end: ends?.end,
            label: "\(look.title), \(dayLabel), \(range)\(kindOf(state, look))"
        )
    }

    private func buildHeader(_ k: HeaderKey) -> CalendarHeader {
        let from = k.from
        let to = k.to
        if from > to { return .empty }
        var perDay: [[HeaderItem]] = []
        perDay.reserveCapacity(2 * (to - from + 1))
        for d in from...to {
            perDay.append(own.get(revision, d).header)
            perDay.append(occurrences.get(revision, d).header)
        }
        let items = mergeHeader(perDay)
        let fresh = revision != packedRevision || k.rest != packedRest || (from == packedFrom && to == packedTo)
        let layout = layoutHeader(DayRange(from, to), items, prev: fresh ? nil : lanes)
        lanes = Dictionary(layout.lanes.map { ($0.id, $0.lane) }, uniquingKeysWith: { a, _ in a })
        packedRevision = revision
        packedRest = k.rest
        packedFrom = from
        packedTo = to
        let byId = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let bars = layout.lanes.compactMap { lane in
            byId[lane.id].map { bar($0, lane.lane, lane.startCol, lane.span, from, to) }
        }
        let built = CalendarHeader(from: from, to: to, bars: bars, laneCount: layout.laneCount)
        if built == lastHeader { return lastHeader }
        lastHeader = built
        return built
    }

    private func bar(_ item: HeaderItem, _ lane: Int, _ startCol: Int, _ span: Int, _ from: EpochDay, _ to: EpochDay) -> CalendarBar {
        let look = looks.get(revision, item.task)
        let state = ItemState(done: item.done, wontDo: item.wontDo, virtual: item.virtual)
        let time = item.startMin.map { formatTime($0, hour12: key.hour12) }
        let first = formatDay(item.from, .chip, key.locale)
        let dates = item.to == item.from ? first : "\(first) – \(formatDay(item.to, .chip, key.locale))"
        let at = time.map { ", \($0)" } ?? ""
        return CalendarBar(
            key: item.id,
            task: item.task,
            occ: item.occ,
            from: item.from,
            to: item.to,
            headerKey: item.key,
            lane: lane,
            startCol: startCol,
            span: span,
            clippedStart: item.from < from,
            clippedEnd: item.to > to,
            state: state,
            look: look,
            time: time,
            label: "\(look.title), \(dates)\(at)\(kindOf(state, look))",
            startMin: item.startMin,
            endMin: item.startMin == nil ? nil : endMinute(item)
        )
    }

    /// A timed bar's end on its last day's wall clock (1-1440, `wallOf`): the task's schedule, or the virtual
    /// occurrence's. Nil when the schedule is not timed (a store row changed under a stale item: the bar then moves as
    /// all-day, which the command refuses for a timed task).
    private func endMinute(_ item: HeaderItem) -> Int? {
        guard let t = reader.tasks[item.task] else { return nil }
        let schedule: Schedule
        if item.virtual, let occ = item.occ, let day = epochDayOfIso(occ), let s = seriesById.get(revision, 0)[item.task] {
            schedule = s.occurrenceSchedule(day)
        } else {
            schedule = scheduleOf(t)
        }
        guard let timed = schedule.asTimed else { return nil }
        return wallOf(timed, key.zone).endMinute
    }

    private func kindOf(_ state: ItemState, _ look: TaskLook) -> String {
        if state.virtual { return labels.upcoming }
        if look.repeats { return labels.repeats }
        return ""
    }

    private func lookOf(_ id: String) -> TaskLook {
        let t = reader.tasks[id]
        let raw = t?.title ?? ""
        let title: String
        if isBlank(raw) {
            title = labels.untitled
        } else if key.titleCase {
            title = titleCase(raw)
        } else {
            title = raw
        }
        let list = t.flatMap { reader.lists[$0.listID] }
        let hue = CalendarHue(hueOf(list?.color ?? ""))
        let priority: CalendarPriority = switch t?.priority ?? 0 {
        case 3: .high
        case 2: .medium
        case 1: .low
        default: .none
        }
        let repeats = t.map { !$0.rrule.isEmpty && Series.of($0) != nil } ?? false
        var done = 0
        var total = 0
        if key.celebrations, t != nil {
            for c in reader.childrenOf(id) {
                if c.hasDeletedAt { continue }
                if c.status == .note || c.status == .wontDo { continue }
                total += 1
                if c.status == .done { done += 1 }
            }
        }
        let cover = t.flatMap { shownCover($0, list) }.flatMap { coverUrl($0, .card) }.flatMap(URL.init(string:))
        return TaskLook(
            title: title, hue: hue, priority: priority, repeats: repeats, subtasksDone: done, subtasksTotal: total,
            coverURL: cover
        )
    }

    /// Kotlin's `isBlank`: empty or whitespace only.
    private func isBlank(_ s: String) -> Bool { s.unicodeScalars.allSatisfy { $0.properties.isWhitespace } }

    /// Later columns draw on top (the cascade); within a column by start, longer first, then key.
    static func drawOrder(_ a: CalendarCard, _ b: CalendarCard) -> Bool {
        if a.column != b.column { return a.column < b.column }
        if a.startMin != b.startMin { return a.startMin < b.startMin }
        if a.endMin != b.endMin { return a.endMin > b.endMin }
        return SortKeys.compareCodeUnits(a.key, b.key) < 0
    }

    static func floorDiv(_ a: Int, _ b: Int) -> Int {
        let q = a / b
        return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
    }
}

extension CalendarHue {
    /// The renderer's hue of the model's (`TPModel.hueOf` reads a list's stored key).
    nonisolated public init(_ hue: Hue) {
        switch hue {
        case .blue: self = .blue
        case .green: self = .green
        case .red: self = .red
        case .orange: self = .orange
        case .purple: self = .purple
        case .pink: self = .pink
        case .amber: self = .amber
        case .neutral: self = .neutral
        }
    }
}
