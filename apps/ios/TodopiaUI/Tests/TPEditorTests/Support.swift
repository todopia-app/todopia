// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/Fixtures.kt
// A store that applies every mutation with the sync layer's pure rebase (the engine's optimistic view without a server,
// as TPCommands' own tests), seen through the real `StorePlannerReader` and `StoreRevisions`, a runner over it with a
// recording sink, and the `PlannerContext` the editor reads: what the editor shows follows what the commands did.
import Foundation
import Testing
import TPCommands
import TPComponents
import TPCore
@testable import TPEditor
import TPModel
import TPProto
import TPSync

let ZONE: TimeZone = {
    guard let z = Zones.zone(named: "Europe/Berlin") else { preconditionFailure("no Europe/Berlin") }
    return z
}()

/// 2026-11-23 (a Monday) 10:00 in Berlin.
let NOW = Date(timeIntervalSince1970: TimeInterval(day("2026-11-23")) * 86_400 + 9 * 3600)

let UK = Locale(identifier: "en_GB")

let INBOX = "00000000-0000-4000-8000-0000000000aa"
let WORK = "00000000-0000-4000-8000-0000000000a1"

func uid(_ n: Int) -> String {
    let s = String(n)
    return "00000000-0000-4000-8000-" + String(repeating: "0", count: max(0, 12 - s.count)) + s
}

func day(_ s: String) -> EpochDay {
    guard let d = epochDayOfIso(s) else { preconditionFailure("bad date \(s)") }
    return d
}

func task(_ id: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    var t = PbTask()
    t.id = id
    t.listID = INBOX
    t.title = id
    t.sortKey = "a"
    t.status = .todo
    over(&t)
    return t
}

func allDayTask(_ id: String, _ date: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    task(id) {
        $0.scheduleKind = .allDay
        $0.startDate = date
        $0.endDate = date
        over(&$0)
    }
}

func allDaySeries(_ id: String, _ rrule: String, _ start: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    allDayTask(id, start) {
        $0.rrule = rrule
        $0.repeatMode = .due
        over(&$0)
    }
}

func child(_ id: String, _ parent: String, _ key: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    task(id) {
        $0.parentTaskID = parent
        $0.sortKey = key
        over(&$0)
    }
}

/// A timed schedule on `date` from minute `from` to minute `to` in Berlin.
func timed(_ date: String, _ from: Int, _ to: Int) -> Schedule {
    let d = day(date)
    return .at(atWallTime(d, from, ZONE), atWallTime(d, to, ZONE), ZONE.identifier)
}

func inbox() -> PbList {
    var l = PbList()
    l.id = INBOX
    l.name = "Inbox"
    l.sortKey = "a1"
    l.kind = .inbox
    return l
}

func work(_ over: (inout PbList) -> Void = { _ in }) -> PbList {
    var l = PbList()
    l.id = WORK
    l.name = "Work"
    l.sortKey = "a2"
    l.kind = .custom
    l.color = "green"
    over(&l)
    return l
}

func tag(_ id: String, _ name: String? = nil) -> PbTag {
    var g = PbTag()
    g.id = id
    g.name = name ?? id
    g.sortKey = "a"
    return g
}

func baseSettings(_ over: (inout PbUserSettings) -> Void = { _ in }) -> PbUserSettings {
    var s = PbUserSettings()
    s.id = "s1"
    s.userID = "u1"
    s.weekStart = 1
    s.timeFormat = .h24
    over(&s)
    return s
}

func pbBefore(_ min: UInt32) -> PbReminder {
    var r = PbReminder()
    r.beforeMin = min
    return r
}

func pbDay(_ days: UInt32, _ minute: UInt32) -> PbReminder {
    var d = PbDayReminder()
    d.daysBefore = days
    d.minute = minute
    var r = PbReminder()
    r.day = d
    return r
}

/// UUIDv7-shaped ids from a counter.
final class TestIds: @unchecked Sendable {
    private let prefix: String
    private var n = 0

    init(_ prefix: String = "018f0000") { self.prefix = prefix }

    func next() -> String {
        n += 1
        let s = String(n)
        return prefix + "-0000-7000-8000-" + String(repeating: "0", count: max(0, 12 - s.count)) + s
    }
}

/// A store that applies mutations with the pure rebase and tells its listeners which ids changed, as the engine does.
@MainActor
final class FakeStore: StoreReader {
    var lists: [String: PbList]
    var tasks: [String: PbTask]
    var tags: [String: PbTag]
    var taskTags: [String: PbTaskTag]
    var attachments: [String: PbAttachment] = [:]
    var settings: PbUserSettings?

    /// Every batch sent, in order.
    private(set) var calls: [[PbMutation]] = []
    private var revisions: [Kind: Int] = [:]
    private var listeners: [Int: @MainActor (StoreChange) -> Void] = [:]
    private var nextListener = 0

    init(tasks: [PbTask], lists: [PbList], tags: [PbTag], links: [PbTaskTag], settings: PbUserSettings?) {
        self.tasks = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.lists = Dictionary(lists.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.tags = Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        taskTags = Dictionary(links.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.settings = settings
    }

    var sent: [PbMutation] { calls.flatMap { $0 } }

    func revision(_ kind: Kind) -> Int { revisions[kind] ?? 0 }

    func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let key = nextListener
        nextListener += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    /// The runner's sink: records the step, applies it, tells the listeners.
    func mutate(_ m: [PbMutation]) {
        calls.append(m)
        apply(m)
    }

    /// Another device's change (not recorded as sent).
    func remote(_ m: [PbMutation]) { apply(m) }

    private func apply(_ m: [PbMutation]) {
        var changed: [Kind: Set<String>] = [:]
        for x in m {
            guard let kind = Kind.of(x.entity) else { continue }
            if x.op == .purge && !x.trashBatchID.isEmpty { continue }
            changed[kind, default: []].insert(x.id)
            switch kind {
            case .list: lists[x.id] = rebased(lists[x.id].map(Row.list), x)
            case .task: tasks[x.id] = rebased(tasks[x.id].map(Row.task), x)
            case .tag: tags[x.id] = rebased(tags[x.id].map(Row.tag), x)
            case .taskTag: taskTags[x.id] = rebased(taskTags[x.id].map(Row.taskTag), x)
            case .userSettings: settings = rebased(settings.map(Row.userSettings), x)
            case .attachment: attachments[x.id] = rebased(attachments[x.id].map(Row.attachment), x)
            }
        }
        for k in changed.keys { revisions[k, default: 0] += 1 }
        let change = StoreChange(ids: changed)
        for key in listeners.keys.sorted() { listeners[key]?(change) }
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
}

/// What the editor's actions were told.
@MainActor
final class Recorder {
    var closed = 0
    var opened: [(String, String?)] = []
    var celebrated: [[String]] = []
    var reports: [StepInfo] = []
    var permissions = 0
    var shown: [(String, String?)] = []

    func actions(calendar: Bool = false) -> EditorActions {
        var show: (@MainActor (String, String?) -> Void)?
        if calendar { show = { @MainActor id, o in self.shown.append((id, o)) } }
        return EditorActions(
            close: { self.closed += 1 },
            openTask: { id, o in self.opened.append((id, o)) },
            reported: { info in self.reports.append(info) },
            celebrate: { ids in self.celebrated.append(ids) },
            requestReminderPermission: { self.permissions += 1 },
            showInCalendar: show
        )
    }
}

/// The world of one test: the store, the real reader and revisions, a runner with a recording sink, the context.
@MainActor
final class Env {
    let store: FakeStore
    let reader: StorePlannerReader
    let revisions: StoreRevisions
    let runner: Runner
    let context: PlannerContext
    let recorder = Recorder()
    private let ids = TestIds()

    init(
        tasks: [PbTask] = [],
        lists: [PbList] = [],
        tags: [PbTag] = [],
        links: [PbTaskTag] = [],
        settings: PbUserSettings? = baseSettings()
    ) {
        let store = FakeStore(tasks: tasks, lists: [inbox(), work()] + lists, tags: tags, links: links, settings: settings)
        self.store = store
        // The reader first: its indexes move before anything else hears of a change (as the shell builds it).
        let reader = StorePlannerReader(store)
        self.reader = reader
        revisions = StoreRevisions(store: store)
        let clock = FixedClock(NOW)
        let ids = self.ids
        let environment = { CommandEnvironment(zone: ZONE, locale: UK, themeScheme: { _ in nil }, hideScheduled: false) }
        runner = Runner(
            sink: { [store] in store.mutate($0) },
            reader: { reader },
            rejections: { _ in ListenerToken {} },
            clock: clock,
            environment: environment,
            ids: { ids.next() }
        )
        context = PlannerContext(reader: reader, runner: runner, revisions: revisions, clock: clock, environment: environment)
    }

    var tasks: [String: PbTask] { store.tasks }
    var sent: [PbMutation] { store.sent }
    var calls: [[PbMutation]] { store.calls }

    func t(_ id: String) -> PbTask {
        guard let t = store.tasks[id] else { preconditionFailure("no task \(id)") }
        return t
    }

    func model(_ target: EditorTarget, calendar: Bool = false) -> EditorModel {
        let gen = TestIds("018f2222")
        return EditorModel(context: context, target: target, actions: recorder.actions(calendar: calendar), ids: { gen.next() })
    }
}

/// Lets the editor's store observation run (it hops to the main actor after a change).
@MainActor
func settle() async {
    for _ in 0..<5 { await Task.yield() }
}
