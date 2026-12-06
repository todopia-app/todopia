// The bridge from the sync engine's revisions to SwiftUI's Observation (spec §4.2): a view that reads `tasks` here
// recomputes when a task changed and not otherwise; selectors memoise on these numbers.
public import Observation
public import TPSync

/// The store's revision per kind, as observable properties. One instance per signed-in session, made by the shell.
@Observable
@MainActor
public final class StoreRevisions {
    public private(set) var lists = 0
    public private(set) var tasks = 0
    public private(set) var tags = 0
    public private(set) var taskTags = 0
    public private(set) var settings = 0
    public private(set) var attachments = 0

    @ObservationIgnored private var token: ListenerToken?
    @ObservationIgnored private weak var store: (any StoreReader)?

    public init(store: any StoreReader) {
        self.store = store
        refresh()
        token = store.addListener { [weak self] _ in self?.refresh() }
    }

    /// Any kind changed: a key for selectors that read several kinds.
    public var any: Int { lists &+ tasks &+ tags &+ taskTags &+ settings &+ attachments }

    public func revision(_ kind: Kind) -> Int {
        switch kind {
        case .list: lists
        case .task: tasks
        case .tag: tags
        case .taskTag: taskTags
        case .userSettings: settings
        case .attachment: attachments
        }
    }

    /// Re-reads the store's numbers, assigning only those that moved (an `@Observable` setter notifies on every set).
    private func refresh() {
        guard let store else { return }
        func update(_ path: ReferenceWritableKeyPath<StoreRevisions, Int>, _ kind: Kind) {
            let value = store.revision(kind)
            if self[keyPath: path] != value { self[keyPath: path] = value }
        }
        update(\.lists, .list)
        update(\.tasks, .task)
        update(\.tags, .tag)
        update(\.taskTags, .taskTag)
        update(\.settings, .userSettings)
        update(\.attachments, .attachment)
    }
}
