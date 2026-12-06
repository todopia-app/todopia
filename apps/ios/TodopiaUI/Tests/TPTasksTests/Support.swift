// Port of apps/android/feature/tasks/src/test/kotlin/com/todopia/feature/tasks/ScreenStore.kt and TasksPreviewData.kt:
// a store that applies the runner's mutations with the sync layer's pure rebase (a batch RESTORE and PURGE over every
// row of the batch, as the engine mirrors them, ADR 0016) and tells its listeners, so the screen's revisions move as in
// the app; and the seeded rows of the screens' tests.
import Foundation
import TPCommands
import TPComponents
import TPCore
import TPModel
import TPProto
import TPSync
@testable import TPTasks

/// The tests' clock: 2026-11-23 09:00 UTC.
let NOW = Date(timeIntervalSince1970: 1_795_424_400)
let UTC: TimeZone = {
    guard let z = TimeZone(identifier: "UTC") else { preconditionFailure("no UTC") }
    return z
}()
let DAY_MS: Int64 = 86_400_000

struct FixedClock: Clock {
    let at: Date
    func now() -> Date { at }
}

/// A store over plain dictionaries, a `StoreReader` for the revisions and a reader for the model.
@MainActor
final class ScreenStore: StoreReader {
    var lists: [String: PbList]
    var tasks: [String: PbTask]
    var tags: [String: PbTag]
    var taskTags: [String: PbTaskTag]
    var attachments: [String: PbAttachment] = [:]
    var settings: PbUserSettings?
    private(set) var sent: [[PbMutation]] = []
    private var revisions: [Kind: Int] = [:]
    private var listeners: [Int: @MainActor (StoreChange) -> Void] = [:]
    private var nextListener = 0
    private var snapshot: MapPlannerReader?

    init(lists: [PbList], tasks: [PbTask], tags: [PbTag] = [], taskTags: [PbTaskTag] = [], settings: PbUserSettings? = nil) {
        self.lists = Dictionary(lists.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.tasks = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.tags = Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.taskTags = Dictionary(taskTags.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        self.settings = settings
    }

    /// Every mutation sent, in order.
    var mutations: [PbMutation] { sent.flatMap { $0 } }

    func revision(_ kind: Kind) -> Int { revisions[kind] ?? 0 }

    func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let key = nextListener
        nextListener += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    /// The model's view of the store as it is now (rebuilt after each change).
    var reader: MapPlannerReader {
        if let snapshot { return snapshot }
        let r = MapPlannerReader(
            lists: lists, tasks: tasks, tags: tags, taskTags: taskTags, settings: settings,
            revision: revisions.values.reduce(0, +)
        )
        snapshot = r
        return r
    }

    func mutate(_ m: [PbMutation]) {
        sent.append(m)
        var ids: [Kind: Set<String>] = [:]
        for x in m {
            if !x.trashBatchID.isEmpty && (x.op == .restore || x.op == .purge) { batch(x.op, x.trashBatchID, &ids) }
            switch x.entity {
            case .list:
                lists[x.id] = rebased(lists[x.id].map(Row.list), x)
                ids[.list, default: []].insert(x.id)
            case .task:
                tasks[x.id] = rebased(tasks[x.id].map(Row.task), x)
                ids[.task, default: []].insert(x.id)
            case .tag:
                tags[x.id] = rebased(tags[x.id].map(Row.tag), x)
                ids[.tag, default: []].insert(x.id)
            case .taskTag:
                taskTags[x.id] = rebased(taskTags[x.id].map(Row.taskTag), x)
                ids[.taskTag, default: []].insert(x.id)
            case .userSettings:
                settings = rebased(settings.map(Row.userSettings), x)
                ids[.userSettings, default: []].insert(x.id)
            default: preconditionFailure("unexpected kind \(x.entity)")
            }
        }
        publish(StoreChange(ids: ids))
    }

    /// Changes the store as a delta would: `change` edits the maps, then the listeners hear of `kinds`.
    func edit(_ kinds: Set<Kind>, _ change: (ScreenStore) -> Void) {
        change(self)
        publish(StoreChange(ids: Dictionary(uniqueKeysWithValues: kinds.map { ($0, ["x"]) })))
    }

    private func publish(_ change: StoreChange) {
        snapshot = nil
        for kind in change.ids.keys { revisions[kind, default: 0] += 1 }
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

    private func batch(_ op: PbOp, _ b: String, _ ids: inout [Kind: Set<String>]) {
        let restore = op == .restore
        for (id, l) in lists where l.trashBatchID == b {
            ids[.list, default: []].insert(id)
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
            ids[.task, default: []].insert(id)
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
            ids[.tag, default: []].insert(id)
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
}

/// The model's reader over the store as it is now: the context's reader never changes, the store under it does.
@MainActor
final class LiveReader: PlannerReader {
    let store: ScreenStore
    init(_ store: ScreenStore) { self.store = store }
    var lists: [String: PbList] { store.reader.lists }
    var tasks: [String: PbTask] { store.reader.tasks }
    var tags: [String: PbTag] { store.reader.tags }
    var taskTags: [String: PbTaskTag] { store.reader.taskTags }
    var attachments: [String: PbAttachment] { store.reader.attachments }
    var settings: PbUserSettings? { store.reader.settings }
    var revision: Int { store.reader.revision }
    func tasksIn(_ listId: String) -> [PbTask] { store.reader.tasksIn(listId) }
    func childrenOf(_ taskId: String) -> [PbTask] { store.reader.childrenOf(taskId) }
    func listsIn(_ parentId: String) -> [PbList] { store.reader.listsIn(parentId) }
    func tagsOf(_ taskId: String) -> [PbTaskTag] { store.reader.tagsOf(taskId) }
    func taggedWith(_ tagId: String) -> [PbTaskTag] { store.reader.taggedWith(tagId) }
    func attachmentsOf(_ taskId: String) -> [PbAttachment] { store.reader.attachmentsOf(taskId) }
    func repeatingTasks() -> [PbTask] { store.reader.repeatingTasks() }
    func inBatch(_ batchId: String) -> PlannerBatch { store.reader.inBatch(batchId) }
    func trashBatches() -> [String] { store.reader.trashBatches() }
}

/// What the screen's seams were asked, and the device state the commands read.
@MainActor
final class Seen {
    var panel: Panel = .lists
    var hideScheduled = true
    var opened: [String] = []
    var scheduled: [String] = []
    var views: [SidebarView] = []
    var panels: [Panel] = []
    var settingsOpened = 0
    /// What the runner reported (a command that threw).
    var faults: [String] = []
}

/// A screen over a store, with what its seams were asked.
@MainActor
final class Rig {
    let store: ScreenStore
    let context: PlannerContext
    let seen = Seen()
    let model: TasksModel

    var panel: Panel { seen.panel }
    var hideScheduled: Bool { seen.hideScheduled }
    var opened: [String] { seen.opened }
    var scheduled: [String] { seen.scheduled }
    var views: [SidebarView] { seen.views }
    var panels: [Panel] { seen.panels }
    var settingsOpened: Int { seen.settingsOpened }

    init(_ store: ScreenStore, view: SidebarView = SidebarView()) {
        self.store = store
        let seen = seen
        let reader = LiveReader(store)
        let env: () -> CommandEnvironment = {
            CommandEnvironment(
                zone: UTC, locale: Locale(identifier: "en_US"), themeScheme: { _ in nil }, panel: seen.panel,
                hideScheduled: seen.hideScheduled
            )
        }
        let runner = Runner(
            sink: { m throws(MutationError) in store.mutate(m) },
            reader: { reader },
            rejections: { _ in ListenerToken {} },
            clock: FixedClock(at: NOW),
            environment: env,
            report: { area, error in seen.faults.append("\(area): \(error)") }
        )
        context = PlannerContext(
            reader: reader, runner: runner, revisions: StoreRevisions(store: store), clock: FixedClock(at: NOW),
            environment: env
        )
        model = TasksModel(
            context: context, view: view,
            seams: TasksSeams(
                openTask: { id, _ in seen.opened.append(id) },
                schedule: { id in seen.scheduled.append(id) },
                openSettings: { seen.settingsOpened += 1 },
                openSearch: {},
                viewChanged: { v in
                    seen.views.append(v)
                    seen.hideScheduled = v.hideScheduled
                },
                panelChanged: { p in
                    seen.panels.append(p)
                    seen.panel = p
                }
            ),
            lingerMs: 0
        )
        model.motionOn = false
    }

    var rows: [SidebarRow] { model.rows }

    func taskIds(_ rows: [SidebarRow]? = nil) -> [String] { (rows ?? self.rows).compactMap { $0.asTask?.id } }

    func index(ofTask id: String) -> Int { rows.firstIndex { $0.asTask?.id == id } ?? -1 }

    func index(ofList id: String) -> Int { rows.firstIndex { $0.asList?.id == id } ?? -1 }
}

// MARK: - Rows (ids are the names)

func list(_ id: String, _ name: String, sortKey: String? = nil, color: String = "neutral", parent: String = "") -> PbList {
    var l = PbList()
    l.id = id
    l.name = name
    l.sortKey = sortKey ?? id
    l.color = color
    l.parentID = parent
    l.kind = id == "inbox" ? .inbox : .custom
    return l
}

func task(
    _ id: String, _ listId: String, _ title: String, _ sortKey: String, parent: String = "", priority: Int = 0,
    status: PbTaskStatus = .todo, _ over: (inout PbTask) -> Void = { _ in }
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.listID = listId
    t.title = title
    t.sortKey = sortKey
    t.parentTaskID = parent
    t.priority = UInt32(priority)
    t.status = status
    over(&t)
    return t
}

func ts(ms: Int64) -> Google_Protobuf_Timestamp { Instants.timestamp(of: Date(timeIntervalSince1970: Double(ms) / 1000)) }

private func deletedAt(days: Int, extraMs: Int64) -> Google_Protobuf_Timestamp {
    ts(ms: Instants.millis(NOW) - Int64(days) * DAY_MS - extraMs)
}

/// A row deleted `days` days (and `extraMs`) before the tests' clock, in `batch`.
func gone(_ row: PbList, _ batch: String, days: Int, extraMs: Int64 = 0) -> PbList {
    var c = row
    c.deletedAt = deletedAt(days: days, extraMs: extraMs)
    c.trashBatchID = batch
    return c
}

func gone(_ row: PbTask, _ batch: String, days: Int, extraMs: Int64 = 0) -> PbTask {
    var c = row
    c.deletedAt = deletedAt(days: days, extraMs: extraMs)
    c.trashBatchID = batch
    return c
}

func gone(_ row: PbTag, _ batch: String, days: Int, extraMs: Int64 = 0) -> PbTag {
    var c = row
    c.deletedAt = deletedAt(days: days, extraMs: extraMs)
    c.trashBatchID = batch
    return c
}

func tagRow(_ id: String, _ name: String, color: String = "") -> PbTag {
    var g = PbTag()
    g.id = id
    g.name = name
    g.sortKey = "a"
    g.color = color
    return g
}

func link(_ taskId: String, _ tagId: String) -> PbTaskTag {
    var k = PbTaskTag()
    k.id = "\(taskId)+\(tagId)"
    k.taskID = taskId
    k.tagID = tagId
    return k
}

/// A settings row with "Completed" shown (a new user's default hides it).
func settingsRow(_ over: (inout PbUserSettings) -> Void = { _ in }) -> PbUserSettings {
    var s = PbUserSettings()
    s.id = "s1"
    s.userID = "u1"
    s.hideCompleted = false
    over(&s)
    return s
}

/// Android's TasksPreviewData (its keys one step up: a key may not end in '0', SortKeys): the Inbox, Work with a nested Roadmap (and its own Launch), Home, Someday; open tasks of
/// every priority, subtasks, a repeating task, a note, tasks on the calendar (hidden by default), done and won't-do
/// tasks, two tags.
enum Seed {
    static func closed(_ t: PbTask, _ iso: String) -> PbTask {
        var c = t
        c.completedAt = Instants.timestamp(of: ISO8601DateFormatter().date(from: iso) ?? NOW)
        return c
    }

    static func onTheCalendar(_ t: PbTask) -> PbTask {
        var c = t
        c.scheduleKind = .allDay
        c.startDate = "2026-11-23"
        c.endDate = "2026-11-23"
        return c
    }

    static let lists: [PbList] = [
        list("inbox", "Inbox", sortKey: "a1"),
        list("work", "Work", sortKey: "a2", color: "blue"),
        list("roadmap", "Roadmap", sortKey: "a1", color: "green", parent: "work"),
        list("launch", "Launch", sortKey: "a1", color: "purple", parent: "roadmap"),
        list("home", "Home", sortKey: "a3", color: "orange"),
        list("someday", "Someday", sortKey: "a4", color: "pink"),
    ]

    static let tasks: [PbTask] = [
        task("t-milk", "inbox", "Buy milk", "a1"),
        task("t-dentist", "inbox", "Call the dentist", "a2", priority: 3),
        task("t-ideas", "inbox", "Gift ideas", "a3", status: .note),
        task("t-report", "work", "Write the report", "a1", priority: 2) { $0.descriptionMd = "The [spec](att:att-1) is attached." },
        task("t-outline", "work", "Outline", "a1", parent: "t-report", priority: 1),
        task("t-draft", "work", "Draft", "a2", parent: "t-report"),
        closed(task("t-sent", "work", "Send the draft", "a3", parent: "t-report", status: .done), "2026-11-22T10:00:00Z"),
        task("t-review", "work", "Review pull requests", "a2", priority: 1),
        onTheCalendar(task("t-standup", "work", "Standup", "a3")),
        onTheCalendar(task("t-weekly", "work", "Weekly review", "a4") { $0.rrule = "FREQ=WEEKLY" }),
        closed(task("t-invoice", "work", "Send the invoice", "a5", status: .done), "2026-11-20T10:00:00Z"),
        closed(task("t-licence", "work", "Renew the licence", "a6", status: .wontDo), "2026-11-19T10:00:00Z"),
        task("t-q1", "roadmap", "Plan the first quarter", "a1", priority: 3),
        task("t-beta", "launch", "Invite the beta users", "a1"),
        task("t-kitchen", "home", "Clean the kitchen", "a1"),
        task("t-bulbs", "home", "Change the light bulbs", "a2", priority: 2),
    ]

    static let tags: [PbTag] = [tagRow("g-home", "home", color: "green"), tagRow("g-urgent", "urgent", color: "red")]

    static let taskTags: [PbTaskTag] = [link("t-kitchen", "g-home"), link("t-bulbs", "g-home"), link("t-dentist", "g-urgent")]

    @MainActor
    static func store(settings: PbUserSettings? = settingsRow()) -> ScreenStore {
        ScreenStore(lists: lists, tasks: tasks, tags: tags, taskTags: taskTags, settings: settings)
    }

    static func reader(_ settings: PbUserSettings? = settingsRow()) -> MapPlannerReader {
        MapPlannerReader(
            lists: Dictionary(uniqueKeysWithValues: lists.map { ($0.id, $0) }),
            tasks: Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) }),
            tags: Dictionary(uniqueKeysWithValues: tags.map { ($0.id, $0) }),
            taskTags: Dictionary(uniqueKeysWithValues: taskTags.map { ($0.id, $0) }),
            settings: settings
        )
    }
}
