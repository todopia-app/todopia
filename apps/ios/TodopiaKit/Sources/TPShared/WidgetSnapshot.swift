// The widgets' data (ADR 0047 §8): the app lays out the coming days with the model and writes this file; the widget
// extension decodes only it — never the store, the engine or the model (its memory limit is ~30 MB).
public import Foundation

/// Everything the widgets draw, for a window of days. Versioned: a widget that cannot read a newer version shows its
/// placeholder until the app (updated together with it) rewrites the file.
public struct WidgetSnapshot: Codable, Equatable, Sendable {
    public static let currentVersion = 1

    public var version: Int
    /// When the app wrote it.
    public var generatedAt: Date
    /// False after a sign-out: the widgets show "Sign in to todopia" and no data.
    public var signedIn: Bool
    /// The user's zone (IANA), the zone the days below are laid out in.
    public var timeZone: String
    public var hour12: Bool
    /// ISO weekday the week starts on (1 Monday … 7 Sunday).
    public var weekStart: Int
    public var highlightWeekends: Bool
    /// The theme for a light and for a dark appearance (the same one under a Single theme).
    public var lightTheme: WidgetTheme
    public var darkTheme: WidgetTheme
    /// Consecutive days, in order.
    public var days: [WidgetDay]

    public init(
        generatedAt: Date, signedIn: Bool, timeZone: String, hour12: Bool, weekStart: Int, highlightWeekends: Bool,
        lightTheme: WidgetTheme, darkTheme: WidgetTheme, days: [WidgetDay]
    ) {
        version = Self.currentVersion
        self.generatedAt = generatedAt
        self.signedIn = signedIn
        self.timeZone = timeZone
        self.hour12 = hour12
        self.weekStart = weekStart
        self.highlightWeekends = highlightWeekends
        self.lightTheme = lightTheme
        self.darkTheme = darkTheme
        self.days = days
    }

    /// The day `epochDay`, if the window holds it.
    public func day(_ epochDay: Int) -> WidgetDay? {
        guard let first = days.first?.epochDay else { return nil }
        let index = epochDay - first
        return days.indices.contains(index) ? days[index] : nil
    }
}

/// One day of the window.
public struct WidgetDay: Codable, Equatable, Sendable {
    public var epochDay: Int
    /// The day's open and closed to-dos (the progress ring), notes and won't-do excluded as in the app.
    public var done: Int
    public var total: Int
    /// Header bars that cover this day (an all-day task, or a multi-day one), in lane order.
    public var allDay: [WidgetItem]
    /// Timed cards, placed by the model's cascade (`column` of `columns`), by start.
    public var timed: [WidgetItem]

    public init(epochDay: Int, done: Int, total: Int, allDay: [WidgetItem], timed: [WidgetItem]) {
        self.epochDay = epochDay
        self.done = done
        self.total = total
        self.allDay = allDay
        self.timed = timed
    }
}

/// A task as a widget shows it.
public struct WidgetItem: Codable, Equatable, Sendable, Identifiable {
    public enum State: String, Codable, Sendable {
        case open
        case done
        case wontDo
    }

    /// The item key (unique in a day: the task id, or the task id and the occurrence date).
    public var id: String
    public var taskId: String
    /// The occurrence date (`YYYY-MM-DD`) of a due-mode repeating task's future occurrence; nil for the task itself.
    public var occurrence: String?
    public var title: String
    /// The list's hue key (`blue`, `green`, `red`, `orange`, `purple`, `pink`, `amber`, `neutral` — TPDesign's
    /// `ListHue`); Inbox and a list without a colour are `neutral`.
    public var hue: String
    public var state: State
    /// 0 none, 1 low, 2 medium, 3 high.
    public var priority: Int
    public var repeats: Bool
    /// Minutes of the day on the day's wall clock (timed items); `endMinute` may be 1440.
    public var startMinute: Int
    public var endMinute: Int
    /// The cascade (timed items) or the lane (all-day items).
    public var column: Int
    public var columns: Int
    /// All-day items: the first and the last day the bar covers (a multi-day bar repeats on each day it covers).
    public var firstDay: Int
    public var lastDay: Int

    public init(
        id: String, taskId: String, occurrence: String?, title: String, hue: String, state: State, priority: Int,
        repeats: Bool, startMinute: Int, endMinute: Int, column: Int, columns: Int, firstDay: Int, lastDay: Int
    ) {
        self.id = id
        self.taskId = taskId
        self.occurrence = occurrence
        self.title = title
        self.hue = hue
        self.state = state
        self.priority = priority
        self.repeats = repeats
        self.startMinute = startMinute
        self.endMinute = endMinute
        self.column = column
        self.columns = columns
        self.firstDay = firstDay
        self.lastDay = lastDay
    }
}

/// The colours and shapes a widget needs from a theme, as sRGB hex (`#RRGGBB` or `#RRGGBBAA`).
public struct WidgetTheme: Codable, Equatable, Sendable {
    public var id: String
    public var dark: Bool
    public var background: String
    public var surface: String
    public var ink: String
    public var inkMuted: String
    public var line: String
    public var brand: String
    public var onBrand: String
    public var nowLine: String
    public var weekend: String
    /// The eight list hues by key (`WidgetItem.hue`): a card's fill and its edge / time text.
    public var hues: [String: WidgetHue]
    public var priorityHigh: String
    public var priorityMedium: String
    public var priorityLow: String
    public var cardRadius: Double
    public var wontDoOpacity: Double
    /// A card's and bar's title and time on its fill and a won't-do card's fill (the web's `--card-text`,
    /// `--card-text-muted`, `--wont-do-tint`; Neon lights its cards). Optional: a snapshot written before them decodes,
    /// and nil is `ink`, `inkMuted` and the neutral hue's surface, as before.
    public var cardInk: String?
    public var cardInkMuted: String?
    public var wontDo: String?

    public init(
        id: String, dark: Bool, background: String, surface: String, ink: String, inkMuted: String, line: String,
        brand: String, onBrand: String, nowLine: String, weekend: String, hues: [String: WidgetHue],
        priorityHigh: String, priorityMedium: String, priorityLow: String,
        cardRadius: Double, wontDoOpacity: Double,
        cardInk: String? = nil, cardInkMuted: String? = nil, wontDo: String? = nil
    ) {
        self.id = id
        self.dark = dark
        self.background = background
        self.surface = surface
        self.ink = ink
        self.inkMuted = inkMuted
        self.line = line
        self.brand = brand
        self.onBrand = onBrand
        self.nowLine = nowLine
        self.weekend = weekend
        self.hues = hues
        self.priorityHigh = priorityHigh
        self.priorityMedium = priorityMedium
        self.priorityLow = priorityLow
        self.cardRadius = cardRadius
        self.wontDoOpacity = wontDoOpacity
        self.cardInk = cardInk
        self.cardInkMuted = cardInkMuted
        self.wontDo = wontDo
    }
}

/// One list hue in a widget theme: `card` fills a card or bar (the web's `--pop-<hue>-card`; optional, nil is
/// `surface`, so a snapshot written before it decodes).
public struct WidgetHue: Codable, Equatable, Sendable {
    public var surface: String
    public var ink: String
    public var card: String?

    public init(surface: String, ink: String, card: String? = nil) {
        self.surface = surface
        self.ink = ink
        self.card = card
    }
}

extension WidgetSnapshot {
    /// This snapshot with every item an action names set to the action's state, in queue order: the app folds the
    /// action queue's pending entries into each snapshot it builds, so a widget checkbox's optimistic answer survives a
    /// rebuild that happens before the app drains the action.
    public func applying(_ actions: [ActionEntry]) -> WidgetSnapshot {
        var copy = self
        for action in actions {
            copy.setState(action.kind == .complete ? .done : .open, taskId: action.task, occurrence: action.occ)
        }
        return copy
    }

    /// Sets the state of every item of `taskId` / `occurrence` and keeps each day's ring right.
    mutating func setState(_ state: WidgetItem.State, taskId: String, occurrence: String?) {
        for d in days.indices {
            var doneDelta = 0
            var totalDelta = 0
            func update(_ items: inout [WidgetItem]) {
                for i in items.indices where items[i].taskId == taskId && items[i].occurrence == occurrence {
                    let was = items[i].state
                    items[i].state = state
                    // The ring counts to-dos: won't do is out of it, done is its numerator (as in the app).
                    doneDelta += (state == .done ? 1 : 0) - (was == .done ? 1 : 0)
                    totalDelta += (state != .wontDo ? 1 : 0) - (was != .wontDo ? 1 : 0)
                }
            }
            update(&days[d].allDay)
            update(&days[d].timed)
            days[d].done += doneDelta
            days[d].total += totalDelta
        }
    }
}

/// Reads and writes the snapshot file atomically (a temp file renamed over it), so a widget never reads half a file.
public struct SnapshotStore: Sendable {
    public let url: URL

    public init(url: URL) { self.url = url }

    var lockURL: URL { url.appendingPathExtension("lock") }

    /// Replaces the snapshot (the app). Under the snapshot's lock, so it never interleaves with a widget's `setState`.
    public func write(_ snapshot: WidgetSnapshot) throws {
        try SharedFiles.withLock(lockURL) { try writeUnlocked(snapshot) }
    }

    /// The snapshot, or nil when there is none yet or it is of another version (the widget shows its placeholder).
    /// The file is replaced atomically, so a read needs no lock.
    public func read() -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let snapshot = try? decoder.decode(WidgetSnapshot.self, from: data),
              snapshot.version == WidgetSnapshot.currentVersion else { return nil }
        return snapshot
    }

    /// Rewrites one item's state in every day it appears (a widget checkbox's optimistic answer, before the app drains
    /// the action), read and written under the lock. Returns false when there is no snapshot.
    @discardableResult
    public func setState(_ state: WidgetItem.State, taskId: String, occurrence: String?) throws -> Bool {
        try SharedFiles.withLock(lockURL) {
            guard var snapshot = read() else { return false }
            snapshot.setState(state, taskId: taskId, occurrence: occurrence)
            try writeUnlocked(snapshot)
            return true
        }
    }

    private func writeUnlocked(_ snapshot: WidgetSnapshot) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .millisecondsSince1970
        let data = try encoder.encode(snapshot)
        try SharedFiles.prepare(url.deletingLastPathComponent())
        try data.write(to: url, options: [.atomic])
    }
}

/// How far each widget kind is paged from today, written by the paging App Intents. WidgetKit gives intents no
/// instance id, so every instance of a kind and family pages together.
public struct WidgetStateStore: Sendable {
    public let url: URL

    public init(url: URL) { self.url = url }

    public struct State: Codable, Equatable, Sendable {
        /// Days from today, by `<kind>.<family>`.
        public var offsets: [String: Int] = [:]
        /// When each offset was set: an offset older than the day it was set on resets to today.
        public var setOn: [String: Int] = [:]
        /// The day count chosen with the Calendar widget's days chip, by `<kind>.<family>` (absent: Auto).
        public var days: [String: Int] = [:]

        public init() {}

        private enum CodingKeys: String, CodingKey { case offsets, setOn, days }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            offsets = try c.decodeIfPresent([String: Int].self, forKey: .offsets) ?? [:]
            setOn = try c.decodeIfPresent([String: Int].self, forKey: .setOn) ?? [:]
            days = try c.decodeIfPresent([String: Int].self, forKey: .days) ?? [:]
        }
    }

    public func read() -> State {
        guard let data = try? Data(contentsOf: url), let s = try? JSONDecoder().decode(State.self, from: data) else {
            return State()
        }
        return s
    }

    /// The offset of `key` on `today` (an epoch day); a page set on an earlier day has expired.
    public func offset(_ key: String, today: Int) -> Int {
        let s = read()
        guard let day = s.setOn[key], day == today else { return 0 }
        return s.offsets[key] ?? 0
    }

    public func setOffset(_ offset: Int, for key: String, today: Int) throws {
        try update { s in
            s.offsets[key] = offset
            s.setOn[key] = today
        }
    }

    /// Stores the day count `key` shows (the days chip); kept until the next choice.
    public func setDays(_ days: Int, for key: String) throws {
        try update { $0.days[key] = days }
    }

    private func update(_ change: (inout State) -> Void) throws {
        try SharedFiles.withLock(url.appendingPathExtension("lock")) {
            var s = read()
            change(&s)
            try SharedFiles.prepare(url.deletingLastPathComponent())
            try JSONEncoder().encode(s).write(to: url, options: [.atomic])
        }
    }
}
