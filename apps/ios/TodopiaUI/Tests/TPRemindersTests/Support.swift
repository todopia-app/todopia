// Test support: instants and task builders, a fake notification center, a fake store, a virtual scheduler, a fake host.
import Foundation
import Testing
import TPCore
import TPModel
import TPProto
import TPShared
import TPSync
@testable import TPReminders

// MARK: - Instants and zones

/// An instant from an RFC 3339 literal (`2026-11-23T10:00:00Z`).
func at(_ s: String) -> Date {
    guard let d = try? Date(s, strategy: .iso8601) else { preconditionFailure("not an instant: \(s)") }
    return d
}

func zone(_ name: String) -> TimeZone {
    guard let z = Zones.zone(named: name) else { preconditionFailure("unknown zone \(name)") }
    return z
}

func epochDay(_ s: String) -> EpochDay {
    guard let d = epochDayOfIso(s) else { preconditionFailure("bad date \(s)") }
    return d
}

func ts(_ d: Date) -> Google_Protobuf_Timestamp { Instants.timestamp(of: d) }

/// Monday 23 November 2026, 11:00 in Berlin (UTC+1): Android's NOW.
let NOW = at("2026-11-23T10:00:00Z")
let berlin = zone("Europe/Berlin")
let newYork = zone("America/New_York")

func format(
    zone: TimeZone = berlin,
    locale: Locale = Locale(identifier: "en_US"),
    hour12: Bool = true,
    words: ReminderWords = .english
) -> ReminderFormat {
    ReminderFormat(zone: zone, locale: locale, hour12: hour12, words: words)
}

// MARK: - Tasks

/// A reminder by its code: `b15`, `d1m540`.
func reminder(_ code: String) -> PbReminder {
    if code.hasPrefix("b"), let b = Int(code.dropFirst()) { return toPb([.timed(beforeMin: b)])[0] }
    let parts = code.dropFirst().split(separator: "m")
    guard code.hasPrefix("d"), parts.count == 2, let d = Int(parts[0]), let m = Int(parts[1]) else {
        preconditionFailure("not a reminder code: \(code)")
    }
    return toPb([.allDay(daysBefore: d, minute: m)])[0]
}

/// A live to-do task from `start` (RFC 3339, one hour long) in `tz`, with reminders by code.
func timedTask(
    _ id: String,
    start: String = "2026-11-23T11:00:00Z",
    tz: String = "Europe/Berlin",
    reminders codes: [String] = ["b10"],
    title: String = "Call mum",
    list: String = "l1",
    status: PbTaskStatus = .todo,
    rrule: String = "",
    mode: PbRepeatMode = .due,
    deleted: Bool = false
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.title = title
    t.listID = list
    t.status = status
    t.scheduleKind = .timed
    t.startAt = ts(at(start))
    t.endAt = ts(at(start).addingTimeInterval(3600))
    t.tz = tz
    t.rrule = rrule
    t.repeatMode = mode
    t.reminders = codes.map(reminder)
    if deleted { t.deletedAt = ts(NOW) }
    return t
}

/// A live to-do all-day task on `day` (`2026-11-24`), with reminders by code.
func allDayTask(
    _ id: String,
    day: String = "2026-11-24",
    reminders codes: [String] = ["d0m540"],
    title: String = "Pay rent",
    list: String = "l1",
    rrule: String = ""
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.title = title
    t.listID = list
    t.status = .todo
    t.scheduleKind = .allDay
    t.startDate = day
    t.endDate = day
    t.rrule = rrule
    t.repeatMode = .due
    t.reminders = codes.map(reminder)
    return t
}

func list(_ id: String, name: String) -> PbList {
    var l = PbList()
    l.id = id
    l.name = name
    return l
}

func tasks(_ list: PbTask...) -> [String: PbTask] { Dictionary(uniqueKeysWithValues: list.map { ($0.id, $0) }) }

func plan(
    _ tasks: [String: PbTask],
    lists: [String: PbList] = ["l1": list("l1", name: "Inbox")],
    now: Date = NOW,
    limit: Int = ReminderPlanner.limit,
    format: ReminderFormat = format()
) -> [ReminderRequest] {
    ReminderPlanner.plan(tasks: tasks, lists: lists, now: now, limit: limit, format: format)
}

// MARK: - A fake notification center

final class FakeCenter: ReminderNotificationCenter {
    var status: ReminderAuthorization = .authorized
    var grant = true
    var promptFails = false
    private(set) var prompts = 0
    private(set) var requests: [String: ReminderRequest] = [:]
    /// Requests that are not ours, or unreadable: only their identifiers count.
    var foreign: [String] = []
    var deliveredIds: [String] = []
    var failing: Set<String> = []
    private(set) var log: [String] = []
    private(set) var categories = 0

    struct Refused: Error {}

    func authorization() async -> ReminderAuthorization { status }

    func requestAuthorization() async throws -> Bool {
        prompts += 1
        if promptFails { throw Refused() }
        status = grant ? .authorized : .denied
        return grant
    }

    func pending() async -> [PendingNotification] {
        requests.values.sorted { $0.id < $1.id }.map { PendingNotification(id: $0.id, request: $0) }
            + foreign.map { PendingNotification(id: $0, request: nil) }
    }

    func add(_ request: ReminderRequest) async throws {
        if failing.contains(request.id) { throw Refused() }
        log.append("add \(request.id)")
        requests[request.id] = request
    }

    func remove(ids: [String]) {
        for id in ids {
            log.append("remove \(id)")
            requests[id] = nil
            foreign.removeAll { $0 == id }
        }
    }

    func delivered() async -> [String] { deliveredIds }

    /// What the delivered notifications hold, by identifier (one without an entry reads as unreadable).
    var deliveredContent: [String: ReminderRequest] = [:]

    func deliveredRequests() async -> [PendingNotification] {
        deliveredIds.map { PendingNotification(id: $0, request: deliveredContent[$0]) }
    }

    /// Delivers `request`: it shows in the Notification Center until it is removed.
    func deliver(_ request: ReminderRequest) {
        deliveredIds.append(request.id)
        deliveredContent[request.id] = request
    }

    func removeDelivered(ids: [String]) { deliveredIds.removeAll { ids.contains($0) } }

    func registerCategory() { categories += 1 }

    /// The pending requests of one kind, earliest first.
    func pending(_ kind: ReminderRequest.Kind) -> [ReminderRequest] {
        requests.values.filter { $0.kind == kind }.sorted { ($0.fireAt, $0.id) < ($1.fireAt, $1.id) }
    }

    func clearLog() { log = [] }
}

// MARK: - A fake store

final class FakeStore: StoreReader {
    var lists: [String: PbList] = [:]
    var tasks: [String: PbTask] = [:]
    var tags: [String: PbTag] = [:]
    var taskTags: [String: PbTaskTag] = [:]
    var attachments: [String: PbAttachment] = [:]
    var settings: PbUserSettings?
    private var listeners: [Int: @MainActor (StoreChange) -> Void] = [:]
    private var next = 0

    init(tasks: [String: PbTask] = [:], lists: [String: PbList] = ["l1": list("l1", name: "Inbox")]) {
        self.tasks = tasks
        self.lists = lists
    }

    func revision(_ kind: Kind) -> Int { 0 }

    func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let key = next
        next += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    var listenerCount: Int { listeners.count }

    /// Puts `task` in the store and announces it as a change.
    func put(_ task: PbTask) {
        tasks[task.id] = task
        emit(.task, [task.id])
    }

    func emit(_ kind: Kind, _ ids: Set<String>) {
        let change = StoreChange(ids: [kind: ids])
        for listener in listeners.values { listener(change) }
    }
}

// MARK: - Virtual time

final class VirtualScheduler: SyncScheduler, @unchecked Sendable {
    private let lock = NSLock()
    private var now: Int64 = 0
    private var jobs: [(due: Int64, seq: Int, action: Action)] = []
    private var seq = 0

    @MainActor
    final class Action: ScheduledAction {
        var run: (@MainActor () -> Void)?
        init(_ run: @escaping @MainActor () -> Void) { self.run = run }
        func cancel() { run = nil }
    }

    func nowMs() -> Int64 { lock.withLock { now } }

    @MainActor
    func schedule(afterMs ms: Int64, _ action: @escaping @MainActor () -> Void) -> any ScheduledAction {
        let token = Action(action)
        lock.withLock {
            seq += 1
            jobs.append((now + max(ms, 0), seq, token))
        }
        return token
    }

    func post(_ action: @escaping @MainActor @Sendable () -> Void) {
        Task { @MainActor in action() }
    }

    /// Timers still waiting (cancelled ones excluded).
    @MainActor
    var waiting: Int { lock.withLock { jobs.filter { $0.action.run != nil }.count } }

    /// Moves time on, running the timers that fall due in order.
    @MainActor
    func advance(by ms: Int64) {
        let target = nowMs() + ms
        while true {
            let job: (due: Int64, seq: Int, action: Action)? = lock.withLock {
                let due = jobs.enumerated().filter { $0.element.due <= target }
                    .min { ($0.element.due, $0.element.seq) < ($1.element.due, $1.element.seq) }
                guard let due else { return nil }
                let taken = jobs.remove(at: due.offset)
                now = max(now, taken.due)
                return taken
            }
            guard let job else { break }
            if let run = job.action.run {
                job.action.run = nil
                run()
            }
        }
        lock.withLock { now = max(now, target) }
    }
}

// MARK: - Faults

final class FaultLog: FaultReporter, @unchecked Sendable {
    private let lock = NSLock()
    private var entries: [String] = []

    func report(area: String, error: any Error) { lock.withLock { entries.append(area) } }

    var areas: [String] { lock.withLock { entries } }
}

/// One test at a time owns the process-wide reporter: tests run in parallel, `Faults` is global.
private actor FaultGate {
    static let shared = FaultGate()
    private var held = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func acquire() async {
        if !held {
            held = true
            return
        }
        await withCheckedContinuation { waiting.append($0) }
    }

    func release() {
        if waiting.isEmpty { held = false } else { waiting.removeFirst().resume() }
    }
}

/// Runs `body` with a fresh reporter installed, alone among the tests that read `Faults`.
func withFaults<T>(_ body: (FaultLog) async throws -> T) async rethrows -> T {
    await FaultGate.shared.acquire()
    let log = FaultLog()
    Faults.install(log)
    do {
        let result = try await body(log)
        Faults.reset()
        await FaultGate.shared.release()
        return result
    } catch {
        Faults.reset()
        await FaultGate.shared.release()
        throw error
    }
}

func tempQueue() -> (LineQueue<ActionEntry>, URL) {
    let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent("tp-reminders-\(UUID().uuidString)", isDirectory: true)
    do {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    } catch {
        preconditionFailure("no temp directory: \(error)")
    }
    return (LineQueue(directory: directory, name: "action.queue"), directory)
}
