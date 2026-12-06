// The search screen's test store: the same store as TPTasksTests' (apps/android/feature/search/src/test/.../
// SearchFixtures.kt `SearchStore`): mutations applied with the pure rebase, listeners told, the revisions moving.
import Foundation
import TPCommands
import TPComponents
import TPCore
import TPModel
import TPProto
import TPSync
@testable import TPSearchUI

/// The tests' clock: 2026-11-23 09:00 UTC.
let NOW = Date(timeIntervalSince1970: 1_795_424_400)
let UTC: TimeZone = {
    guard let z = TimeZone(identifier: "UTC") else { preconditionFailure("no UTC") }
    return z
}()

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

/// A search screen over a store.
@MainActor
final class SearchRig {
    let store: ScreenStore
    let context: PlannerContext
    let model: SearchModel
    private let box: OpenedBox

    init(_ store: ScreenStore) {
        self.store = store
        let reader = LiveReader(store)
        let env: () -> CommandEnvironment = {
            CommandEnvironment(zone: UTC, locale: Locale(identifier: "en_US"), themeScheme: { _ in nil })
        }
        let runner = Runner(
            sink: { m throws(MutationError) in store.mutate(m) },
            reader: { reader },
            rejections: { _ in ListenerToken {} },
            clock: FixedClock(at: NOW),
            environment: env
        )
        context = PlannerContext(
            reader: reader, runner: runner, revisions: StoreRevisions(store: store), clock: FixedClock(at: NOW),
            environment: env
        )
        let box = OpenedBox()
        self.box = box
        model = SearchModel(context: context, seams: SearchSeams(openTask: { box.ids.append($0) }, close: {}))
    }

    var openedIds: [String] { box.ids }

    /// Types `q` and waits for the answer (the index brought up to date first, as the screen's task does).
    func type(_ q: String) async {
        await model.syncIndex()
        model.query = q
        await model.runQuery()
    }

    var hitIds: [String] {
        model.rows.compactMap { if case let .hit(_, id, _) = $0 { id } else { nil } }
    }
}

@MainActor
final class OpenedBox {
    var ids: [String] = []
}

func task(
    _ id: String, _ title: String, list: String = "inbox", description: String = "", status: PbTaskStatus = .todo,
    closedAt: Date? = nil
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.listID = list
    t.title = title
    t.descriptionMd = description
    t.sortKey = id
    t.status = status
    if let closedAt { t.completedAt = Instants.timestamp(of: closedAt) }
    return t
}

func listRow(_ id: String, _ name: String, color: String, inbox: Bool = false) -> PbList {
    var l = PbList()
    l.id = id
    l.name = name
    l.sortKey = id
    l.color = color
    l.kind = inbox ? .inbox : .custom
    return l
}

func tagRow(_ id: String, _ name: String) -> PbTag {
    var g = PbTag()
    g.id = id
    g.name = name
    g.sortKey = id
    return g
}

func link(_ taskId: String, _ tagId: String) -> PbTaskTag {
    var k = PbTaskTag()
    k.id = "\(taskId)+\(tagId)"
    k.taskID = taskId
    k.tagID = tagId
    return k
}

/// Android's SearchFixtures `Seed`.
enum Seed {
    static let lists = [listRow("inbox", "Inbox", color: "neutral", inbox: true), listRow("work", "Work", color: "blue")]
    static let tasks = [
        task("t-milk", "Buy milk", description: "Oat milk, not the dairy one"),
        task("t-report", "Write the report", list: "work", description: "Quarterly numbers for the board"),
        task("t-bills", "Pay the milk bill", list: "work"),
        task("t-groceries", "Groceries", description: "Remember to buy milk tomorrow"),
        task("t-cow", "Milk the cow", status: .done, closedAt: Date(timeIntervalSince1970: 1_795_168_800)),
        task("t-ideas", "Gift ideas", status: .note),
        task(
            "t-dropped", "Renew the licence", list: "work", status: .wontDo,
            closedAt: Date(timeIntervalSince1970: 1_795_082_400)
        ),
    ]
    static let tags = [tagRow("g-home", "home"), tagRow("g-urgent", "urgent")]
    static let links = [
        link("t-milk", "g-home"), link("t-groceries", "g-home"), link("t-milk", "g-urgent"), link("t-cow", "g-home"),
    ]

    @MainActor
    static func store(tasks: [PbTask] = tasks) -> ScreenStore {
        ScreenStore(lists: lists, tasks: tasks, tags: tags, taskTags: links)
    }

    static func input(tasks: [PbTask] = tasks, links: [PbTaskTag] = links) -> IndexInput {
        IndexInput(
            tasks: Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) }),
            tags: Dictionary(uniqueKeysWithValues: tags.map { ($0.id, $0) }),
            taskTags: Dictionary(uniqueKeysWithValues: links.map { ($0.id, $0) })
        )
    }
}
