// Port of apps/android/feature/calendar/src/main/kotlin/com/todopia/feature/calendar/data/Models.kt. The renderer's view
// models: placed items, never tasks. `Feature/CalendarData` fills them from TPModel's calendar layout (`layoutDay`,
// `layoutHeader`, `dayProgress`); the renderer computes no cascade and no lanes of its own.
public import Foundation
public import TPCore
public import TPModel

/// The eight list hues (the web's `--pop-<hue>-*`), indexing `CalendarStyle.hues`; `neutral` is the Inbox and every list
/// without a colour. A list's stored key is read by the model (`TPModel.hueOf`), and the feature maps its `Hue` here
/// (`CalendarHue(_:)` in `Feature/`).
nonisolated public enum CalendarHue: Int, CaseIterable, Sendable, Hashable {
    case blue, green, red, orange, purple, pink, amber, neutral
}

/// A task's priority as the checkbox shows it (High red, Medium amber, Low blue, None muted).
nonisolated public enum CalendarPriority: Int, Sendable, Hashable {
    case none, low, medium, high
}

/// How a task looks wherever the calendar draws it (web calendar-state `lookOf`, plus the priority and subtasks).
nonisolated public struct TaskLook: Sendable, Hashable {
    public var title: String
    public var hue: CalendarHue
    public var priority: CalendarPriority
    public var repeats: Bool
    /// Done subtasks and counted ones (total 0 = no ring: none, or celebrations off; web `subtaskProgress`).
    public var subtasksDone: Int
    public var subtasksTotal: Int
    /// The cover the task shows (its own, else its list's: the model's `shownCover`) as a card rendition; nil: none.
    public var coverURL: URL?

    public init(
        title: String,
        hue: CalendarHue,
        priority: CalendarPriority = .none,
        repeats: Bool = false,
        subtasksDone: Int = 0,
        subtasksTotal: Int = 0,
        coverURL: URL? = nil
    ) {
        self.title = title
        self.hue = hue
        self.priority = priority
        self.repeats = repeats
        self.subtasksDone = subtasksDone
        self.subtasksTotal = subtasksTotal
        self.coverURL = coverURL
    }
}

/// What an item is, for its checkbox, opacity and accessible state.
nonisolated public struct ItemState: Sendable, Hashable {
    public var done: Bool
    public var wontDo: Bool
    /// A repeating task's future occurrence, not yet a stored task.
    public var virtual: Bool

    public init(done: Bool = false, wontDo: Bool = false, virtual: Bool = false) {
        self.done = done
        self.wontDo = wontDo
        self.virtual = virtual
    }

    /// Done or won't do: the checkbox shows checked.
    public var closed: Bool { done || wontDo }
}

/// A timed card of one day, placed: `startMin` / `endMin` wall minutes (`endMin` 1440 is the next midnight; equal to
/// `startMin` for a zero-length task), `column` of `columns` (the cascade). `key` is the item key (`itemKey`), `task`
/// the task (the series for an occurrence), `occ` the occurrence date (ISO) of a due-mode series' item: a virtual
/// occurrence's or the series' current one (nil for any other task). `start` / `end` are the time
/// text ("9:00" / "10:30 AM", `end` nil for a zero-length task: the start alone), `label` the accessible name.
nonisolated public struct CalendarCard: Sendable, Hashable, Identifiable {
    public var key: String
    public var task: String
    public var occ: String?
    public var day: EpochDay
    public var startMin: Int
    public var endMin: Int
    public var column: Int
    public var columns: Int
    public var state: ItemState
    public var look: TaskLook
    public var start: String
    public var end: String?
    public var label: String

    public var id: String { key }

    public init(
        key: String,
        task: String,
        occ: String? = nil,
        day: EpochDay,
        startMin: Int,
        endMin: Int,
        column: Int = 0,
        columns: Int = 1,
        state: ItemState = ItemState(),
        look: TaskLook,
        start: String,
        end: String?,
        label: String
    ) {
        // A placement from outside is held within its bounds rather than trusted (a trap here would crash every launch).
        self.key = key
        self.task = task
        self.occ = occ
        self.day = day
        self.startMin = min(max(startMin, 0), endOfDay - 1)
        self.endMin = min(max(endMin, self.startMin), endOfDay)
        self.columns = max(1, columns)
        self.column = min(max(column, 0), self.columns - 1)
        self.state = state
        self.look = look
        self.start = start
        self.end = end
        self.label = label
    }

    /// The time text a card shows: "9:00–10:30 AM", or the start alone for a zero-length task.
    public var timeText: String { end.map { "\(start)–\($0)" } ?? start }
}

/// A header bar placed in the window: `lane`, `startCol` and `span` in days of the header's window; `from` / `to` its
/// whole span (epoch days); `clippedStart` / `clippedEnd` when the window cuts it; `time` the start text of a timed
/// bar. `startMin` / `endMin` are a timed bar's wall minutes on its first and last day (nil for an all-day bar): a
/// gesture moves the schedule they make.
nonisolated public struct CalendarBar: Sendable, Hashable, Identifiable {
    public var key: String
    public var task: String
    public var occ: String?
    public var from: EpochDay
    public var to: EpochDay
    public var headerKey: String?
    public var lane: Int
    public var startCol: Int
    public var span: Int
    public var clippedStart: Bool
    public var clippedEnd: Bool
    public var state: ItemState
    public var look: TaskLook
    public var time: String?
    public var label: String
    public var startMin: Int?
    public var endMin: Int?

    public var id: String { key }

    public init(
        key: String,
        task: String,
        occ: String? = nil,
        from: EpochDay,
        to: EpochDay,
        headerKey: String? = nil,
        lane: Int,
        startCol: Int,
        span: Int,
        clippedStart: Bool = false,
        clippedEnd: Bool = false,
        state: ItemState = ItemState(),
        look: TaskLook,
        time: String? = nil,
        label: String,
        startMin: Int? = nil,
        endMin: Int? = nil
    ) {
        self.key = key
        self.task = task
        self.occ = occ
        self.from = from
        self.to = to
        self.headerKey = headerKey
        self.lane = max(0, lane)
        self.startCol = startCol
        self.span = max(1, span)
        self.clippedStart = clippedStart
        self.clippedEnd = clippedEnd
        self.state = state
        self.look = look
        self.time = time
        self.label = label
        self.startMin = startMin
        self.endMin = endMin
    }

    /// The bar's schedule in wall terms: all-day over its dates, or timed from its first day's start minute to its
    /// last day's end minute.
    public var schedule: CalendarSpan {
        if let s = startMin, let e = endMin { return .timed(startDay: from, startMin: s, endDay: to, endMin: e) }
        return .allDay(from: from, to: to)
    }
}

extension DayProgress {
    /// No counted task: no ring (a day outside the snapshot's window).
    nonisolated public static let none = DayProgress(done: 0, total: 0)
}

/// One day of the window: its cards in drawing order (column, then start) and its progress.
nonisolated public struct CalendarDay: Sendable, Hashable {
    public var day: EpochDay
    public var cards: [CalendarCard]
    public var progress: DayProgress

    public init(day: EpochDay, cards: [CalendarCard], progress: DayProgress = .none) {
        self.day = day
        self.cards = cards
        self.progress = progress
    }

    /// A card by item key (gestures and the lift read it), or nil.
    public func card(_ key: String) -> CalendarCard? { cards.first { $0.key == key } }
}

/// The header of a window of days `from` ... `to`: every bar placed, and the lanes they use.
nonisolated public struct CalendarHeader: Sendable, Hashable {
    public var from: EpochDay
    public var to: EpochDay
    public var bars: [CalendarBar]
    public var laneCount: Int

    public init(from: EpochDay, to: EpochDay, bars: [CalendarBar], laneCount: Int) {
        self.from = from
        self.to = to
        self.bars = bars
        self.laneCount = laneCount
    }

    public static let empty = CalendarHeader(from: 0, to: -1, bars: [], laneCount: 0)

    public func bar(_ key: String) -> CalendarBar? { bars.first { $0.key == key } }
}

/// What a tap or a drop is about: a card of the grid or a bar of the lanes.
nonisolated public enum CalendarItem: Sendable, Hashable {
    case card(CalendarCard)
    case bar(CalendarBar)

    public var key: String {
        switch self {
        case let .card(c): c.key
        case let .bar(b): b.key
        }
    }

    public var task: String {
        switch self {
        case let .card(c): c.task
        case let .bar(b): b.task
        }
    }

    /// The occurrence date (ISO) of a repeating task's occurrence, else nil.
    public var occ: String? {
        switch self {
        case let .card(c): c.occ
        case let .bar(b): b.occ
        }
    }

    public var state: ItemState {
        switch self {
        case let .card(c): c.state
        case let .bar(b): b.state
        }
    }

    public var look: TaskLook {
        switch self {
        case let .card(c): c.look
        case let .bar(b): b.look
        }
    }
}
