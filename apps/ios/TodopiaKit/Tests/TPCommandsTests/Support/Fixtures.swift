// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/Fixtures.kt
// The test twins of web/test/sync-fixtures.ts (rows) and web/test/commands-fixtures.ts (a fake engine): a store that
// applies every mutation with the sync layer's pure rebase, so undo / redo round trips are asserted on real state.
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto
import TPSync

// MARK: - Ids and rows

/// A UUID-shaped id from a small number (a link id needs UUIDs: it is a UUIDv5 over their raw bytes).
func uid(_ n: Int) -> String { "00000000-0000-4000-8000-" + pad12(n) }

func pad12(_ n: Int) -> String {
    let s = String(n)
    return String(repeating: "0", count: max(0, 12 - s.count)) + s
}

let INBOX = "00000000-0000-4000-8000-0000000000aa"
let L1 = "00000000-0000-4000-8000-0000000000a1"

func task(_ id: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    var t = PbTask()
    t.id = id
    t.listID = L1
    t.title = id
    t.sortKey = "a"
    t.status = .todo
    over(&t)
    return t
}

func list(_ id: String, _ over: (inout PbList) -> Void = { _ in }) -> PbList {
    var l = PbList()
    l.id = id
    l.name = id
    l.sortKey = "a"
    l.kind = .custom
    over(&l)
    return l
}

func inbox() -> PbList {
    var l = PbList()
    l.id = INBOX
    l.name = "Inbox"
    l.sortKey = "a1"
    l.kind = .inbox
    return l
}

func tag(_ id: String, name: String? = nil, _ over: (inout PbTag) -> Void = { _ in }) -> PbTag {
    var g = PbTag()
    g.id = id
    g.name = name ?? id
    g.sortKey = "a"
    over(&g)
    return g
}

func settings(_ over: (inout PbUserSettings) -> Void = { _ in }) -> PbUserSettings {
    var s = PbUserSettings()
    s.id = "s1"
    s.userID = "u1"
    over(&s)
    return s
}

func link(_ taskId: String, _ tagId: String) throws -> PbTaskTag {
    var k = PbTaskTag()
    k.id = try linkId(taskId, tagId)
    k.taskID = taskId
    k.tagID = tagId
    return k
}

/// A to-do all-day series on `start` in due mode.
func allDaySeries(_ id: String, _ rrule: String, _ start: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    task(id) {
        $0.scheduleKind = .allDay
        $0.startDate = start
        $0.endDate = start
        $0.rrule = rrule
        $0.repeatMode = .due
        over(&$0)
    }
}

func allDay(_ t: PbTask, _ start: String, _ end: String? = nil) -> PbTask {
    var c = t
    c.scheduleKind = .allDay
    c.startDate = start
    c.endDate = end ?? start
    return c
}

func top(_ id: String, _ key: String, list: String = INBOX, status: PbTaskStatus = .todo) -> PbTask {
    task(id) {
        $0.listID = list
        $0.sortKey = key
        $0.status = status
    }
}

func sub(_ id: String, _ parent: String, _ key: String, list: String = INBOX, status: PbTaskStatus = .todo) -> PbTask {
    task(id) {
        $0.listID = list
        $0.parentTaskID = parent
        $0.sortKey = key
        $0.status = status
    }
}

/// A `Timestamp` of an instant.
func ts(_ d: Date) -> Google_Protobuf_Timestamp { Instants.timestamp(of: d) }

/// A `Timestamp` of Unix milliseconds.
func ts(ms: Int64) -> Google_Protobuf_Timestamp { Instants.timestamp(of: Instants.date(micros: ms * 1000)) }

/// A UTC instant `YYYY-MM-DDTHH:MM[:SS]Z`; a malformed literal is a broken test.
func instant(_ s: String) -> Date {
    let u = Array(s.utf8)
    func num(_ from: Int, _ count: Int) -> Int {
        var v = 0
        for i in from..<(from + count) {
            guard i < u.count, u[i] >= UInt8(ascii: "0"), u[i] <= UInt8(ascii: "9") else {
                preconditionFailure("not a UTC instant: \(s)")
            }
            v = v * 10 + Int(u[i] - UInt8(ascii: "0"))
        }
        return v
    }
    precondition(u.last == UInt8(ascii: "Z"), "not a UTC instant: \(s)")
    let seconds = u.count > 17 ? num(17, 2) : 0
    let day = epochDayOfCivil(num(0, 4), num(5, 2), num(8, 2))
    let total = Int64(day) * 86_400 + Int64(num(11, 2) * 3600 + num(14, 2) * 60 + seconds)
    return Instants.date(micros: total * 1_000_000)
}

/// The epoch day of an ISO date literal.
func day(_ s: String) -> EpochDay {
    guard let d = epochDayOfIso(s) else { preconditionFailure("bad date \(s)") }
    return d
}

/// UUIDv7-shaped ids from a counter (the rebase stamps a DELETE with the time in its id).
final class TestIds {
    private var n = 0

    func next() -> String {
        n += 1
        return "018f0000-0000-7000-8000-" + pad12(n)
    }
}

// MARK: - State and the fake store

/// The visible state of every kind, by id.
struct State: Equatable {
    var lists: [String: PbList]
    var tasks: [String: PbTask]
    var tags: [String: PbTag]
    var links: [String: PbTaskTag]
    var settings: PbUserSettings?

    /// The state with each trashed row's time and batch replaced by markers (a redo trashes in a fresh batch).
    func trashBlind() -> State {
        let epoch = Google_Protobuf_Timestamp()
        var s = self
        s.lists = lists.mapValues { l in
            guard l.hasDeletedAt else { return l }
            var c = l
            c.deletedAt = epoch
            c.trashBatchID = "b"
            return c
        }
        s.tasks = tasks.mapValues { t in
            guard t.hasDeletedAt else { return t }
            var c = t
            c.deletedAt = epoch
            c.trashBatchID = "b"
            return c
        }
        s.tags = tags.mapValues { g in
            guard g.hasDeletedAt else { return g }
            var c = g
            c.deletedAt = epoch
            c.trashBatchID = "b"
            return c
        }
        return s
    }
}

/// A store that applies mutations with the pure rebase (the engine's optimistic view without a server).
@MainActor
final class FakeStore {
    var lists: [String: PbList]
    var tasks: [String: PbTask]
    var tags: [String: PbTag]
    var links: [String: PbTaskTag]
    var settings: PbUserSettings?

    /// Every batch sent, in order.
    private(set) var calls: [[PbMutation]] = []
    private var rejectListeners: [Int: @MainActor (Rejection) -> Void] = [:]
    private var nextListener = 0

    init(
        lists: [PbList] = [],
        tasks: [PbTask] = [],
        tags: [PbTag] = [],
        links: [PbTaskTag] = [],
        settings: PbUserSettings? = nil
    ) {
        self.lists = Dictionary(lists.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.tasks = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.tags = Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.links = Dictionary(links.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.settings = settings
    }

    var sent: [PbMutation] { calls.flatMap { $0 } }

    func mutate(_ m: [PbMutation]) {
        calls.append(m)
        for x in m { apply(x) }
    }

    private func apply(_ m: PbMutation) {
        // The engine mirrors a batch RESTORE / PURGE over every row of the batch (ADR 0016).
        if !m.trashBatchID.isEmpty && (m.op == .restore || m.op == .purge) { batch(m.op, m.trashBatchID) }
        switch m.entity {
        case .list: lists[m.id] = rebased(lists[m.id].map(Row.list), m)
        case .task: tasks[m.id] = rebased(tasks[m.id].map(Row.task), m)
        case .tag: tags[m.id] = rebased(tags[m.id].map(Row.tag), m)
        case .taskTag: links[m.id] = rebased(links[m.id].map(Row.taskTag), m)
        case .userSettings: settings = rebased(settings.map(Row.userSettings), m)
        default: preconditionFailure("unexpected kind \(m.entity)")
        }
    }

    private func rebased<T>(_ row: Row?, _ m: PbMutation) -> T? {
        switch Rebase.rebase(row, [m]) {
        case nil: return nil
        case let .list(r)?: return r as? T
        case let .task(r)?: return r as? T
        case let .tag(r)?: return r as? T
        case let .taskTag(r)?: return r as? T
        case let .userSettings(r)?: return r as? T
        case let .attachment(r)?: return r as? T
        }
    }

    private func batch(_ op: PbOp, _ b: String) {
        let restore = op == .restore
        for (id, l) in lists where l.trashBatchID == b {
            if restore {
                var c = l
                c.clearDeletedAt()
                c.trashBatchID = ""
                lists[id] = c
            } else {
                lists[id] = nil
            }
        }
        for (id, t) in tasks where t.trashBatchID == b {
            if restore {
                var c = t
                c.clearDeletedAt()
                c.trashBatchID = ""
                tasks[id] = c
            } else {
                tasks[id] = nil
            }
        }
        for (id, g) in tags where g.trashBatchID == b {
            if restore {
                var c = g
                c.clearDeletedAt()
                c.trashBatchID = ""
                tags[id] = c
            } else {
                tags[id] = nil
            }
        }
    }

    func reader() -> any PlannerReader {
        MapPlannerReader(lists: lists, tasks: tasks, tags: tags, taskTags: links, settings: settings)
    }

    func state() -> State { State(lists: lists, tasks: tasks, tags: tags, links: links, settings: settings) }

    func addRejectListener(_ listener: @escaping @MainActor (Rejection) -> Void) -> ListenerToken {
        let key = nextListener
        nextListener += 1
        rejectListeners[key] = listener
        return ListenerToken { [weak self] in self?.rejectListeners[key] = nil }
    }

    /// The server refused `m` (the engine's rollback is not modelled: the runner only reads the rejection).
    func reject(_ m: PbMutation, _ code: PbRejectCode = .invalid) {
        for key in rejectListeners.keys.sorted() { rejectListeners[key]?(Rejection(mutation: m, code: code, message: "")) }
    }

    var rejectListenerCount: Int { rejectListeners.count }
}

// MARK: - The harness

let ZONE: TimeZone = {
    guard let z = Zones.zone(named: "Europe/Berlin") else { preconditionFailure("no Europe/Berlin") }
    return z
}()

/// 2026-11-23 (a Monday) 10:00 in Berlin.
let NOW = instant("2026-11-23T09:00:00Z")

/// The UK locale (the Kotlin's `Locale.UK`).
let UK = Locale(identifier: "en_GB")

/// Ids of the theme catalogue the tests know: `default-light`, `paper` light; `default-dark`, `midnight` dark.
@Sendable func themeScheme(_ id: String) -> ThemeScheme? {
    switch id {
    case "default-light", "paper": .light
    case "default-dark", "midnight": .dark
    default: nil
    }
}

/// A runner over a `FakeStore` with deterministic ids and a fixed clock.
@MainActor
final class Harness {
    let store: FakeStore
    private let envBox: EnvBox
    let ids: TestIds
    let clock: FixedClock
    let runner: Runner

    /// The environment the next run reads.
    var env: CommandEnvironment {
        get { envBox.env }
        set { envBox.env = newValue }
    }

    init(
        _ store: FakeStore,
        env: CommandEnvironment = CommandEnvironment(zone: ZONE, locale: UK, themeScheme: themeScheme,
                                                     hideScheduled: false),
        now: Date = NOW,
        depth: Int = Runner.defaultDepth,
        report: @escaping (String, any Error) -> Void = { _, _ in }
    ) {
        self.store = store
        let box = EnvBox(env)
        envBox = box
        let clock = FixedClock(now)
        self.clock = clock
        let ids = TestIds()
        self.ids = ids
        runner = Runner(
            sink: { [store] in store.mutate($0) },
            reader: { [store] in store.reader() },
            rejections: { [store] in store.addRejectListener($0) },
            clock: clock,
            environment: { box.env },
            ids: { ids.next() },
            depth: depth,
            report: report
        )
    }

    @discardableResult
    func run<A>(_ command: Command<A>, _ args: A) -> RunOutcome { runner.execute(command, args) }

    @discardableResult
    func run(_ command: Command<Void>) -> RunOutcome { runner.execute(command, ()) }

    func available<A>(_ command: Command<A>, _ args: A) -> Bool { runner.available(command, args) }

    func available(_ command: Command<Void>) -> Bool { runner.available(command, ()) }

    private func context() -> CommandContext {
        let fresh = TestIds()
        return CommandContext(reader: store.reader(), clock: clock, env: env, idGen: { fresh.next() })
    }

    /// The mutations `command` would send now (its step), without running it.
    func step<A>(_ command: Command<A>, _ args: A) throws -> [PbMutation]? {
        try command.run(context(), args)?.mutations
    }

    func step(_ command: Command<Void>) throws -> [PbMutation]? { try step(command, ()) }

    /// What `command` returns now, without running it.
    func result<A>(_ command: Command<A>, _ args: A) throws -> CommandResult? { try command.run(context(), args) }

    func result(_ command: Command<Void>) throws -> CommandResult? { try result(command, ()) }

    func task(_ id: String) -> PbTask? { store.tasks[id] }

    func state() -> State { store.state() }

    /// Runs `command`, then asserts the round trips: undo gives back the state before it, redo the state after it
    /// (trashed rows compared without their time and batch: a redo trashes in a fresh batch). Returns the step sent.
    @discardableResult
    func roundTrip<A>(
        _ command: Command<A>,
        _ args: A,
        sourceLocation: SourceLocation = #_sourceLocation
    ) throws -> [PbMutation] {
        let before = state()
        let calls = store.calls.count
        let out = run(command, args)
        guard case .ran = out else {
            Issue.record("\(command.id) did not run: \(out)", sourceLocation: sourceLocation)
            throw RoundTripFailed()
        }
        let sent = store.calls[calls]
        let after = state()
        try #require(runner.undo(), "nothing to undo", sourceLocation: sourceLocation)
        #expect(before.trashBlind() == state().trashBlind(), "undo of \(command.id)", sourceLocation: sourceLocation)
        try #require(runner.redo(), "nothing to redo", sourceLocation: sourceLocation)
        #expect(after.trashBlind() == state().trashBlind(), "redo of \(command.id)", sourceLocation: sourceLocation)
        return sent
    }
}

struct RoundTripFailed: Error {}

/// The harness's environment, shared with its runner's closure.
@MainActor
final class EnvBox {
    var env: CommandEnvironment
    init(_ env: CommandEnvironment) { self.env = env }
}

func berlin(_ d: String, _ from: Int, _ to: Int) -> Schedule.Timed {
    Schedule.Timed(startAt: atWallTime(day(d), from, ZONE), endAt: atWallTime(day(d), to, ZONE), tz: "Europe/Berlin")
}

@MainActor
func harness(
    tasks: [PbTask] = [],
    lists: [PbList] = [],
    tags: [PbTag] = [],
    links: [PbTaskTag] = [],
    settings: PbUserSettings? = nil,
    panel: Panel = .lists,
    hideScheduled: Bool = false,
    now: Date = NOW
) -> Harness {
    Harness(
        FakeStore(lists: [inbox()] + lists, tasks: tasks, tags: tags, links: links, settings: settings),
        env: CommandEnvironment(zone: ZONE, locale: UK, themeScheme: themeScheme, panel: panel,
                                hideScheduled: hideScheduled),
        now: now
    )
}

extension RunOutcome {
    /// `.unavailable`.
    var isUnavailable: Bool {
        if case .unavailable = self { return true }
        return false
    }

    /// The step's info of `.ran`, nil otherwise; `ran` says whether it ran.
    var ran: Bool {
        if case .ran = self { return true }
        return false
    }

    var info: StepInfo? {
        if case let .ran(i) = self { return i }
        return nil
    }

    var effect: CommandEffect? {
        if case let .effect(e) = self { return e }
        return nil
    }
}

extension CommandResult {
    var info: StepInfo? {
        if case let .data(_, _, _, i) = self { return i }
        return nil
    }

    var effect: CommandEffect? {
        if case let .effect(e) = self { return e }
        return nil
    }

    var coalesce: String? {
        if case let .data(_, c, _, _) = self { return c }
        return nil
    }

    var undo: Bool? {
        if case let .data(_, _, u, _) = self { return u }
        return nil
    }
}
