// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/Persistence.kt (the seam of
// web/src/lib/sync/persistence.ts, reduced to what one native engine needs: no tombstones, rev guards or archive —
// those protect against other tabs, Android spec §5.1).
public import TPProto

/// Durable local state: confirmed rows (Protobuf bytes with their rev), the outbox and a few meta values (Android spec
/// §5.3). `queue` never blocks: writes are coalesced and written by one background writer, in queue order.
public protocol Persistence: Sendable {
    /// Everything for hydrate, read and decoded off the caller's thread: every stored row, the workspace's outbox, the
    /// meta.
    func load(workspaceID: String) async throws -> Loaded

    /// Queue a write. Any thread; returns at once.
    func queue(_ op: PersistOp)

    /// Queue writes that belong together (one command's mutations, one delta): the writer takes all of them into one
    /// transaction or none, never a part. Any thread; returns at once. The default queues them one by one, which a
    /// writer may split: an implementation that wraps another persistence forwards this call.
    func queue(contentsOf ops: [PersistOp])

    /// Write everything queued so far; returns once it is on disk (or the write failed and is being retried).
    func flush() async

    /// Drop every row of every table (sign-out); writes still queued are dropped too.
    func wipe() async throws

    /// Flush, then release the database (the connection is closed). Idempotent. Afterwards `queue` is ignored and
    /// `load` / `wipe` throw `PersistenceClosedError`: the database is never reopened.
    func close() async
}

extension Persistence {
    public func queue(contentsOf ops: [PersistOp]) {
        for op in ops { queue(op) }
    }
}

public enum PersistOp: Sendable, Equatable {
    case putEntity(kind: Kind, row: Row, rev: UInt64)
    case delEntity(kind: Kind, id: String)
    case putOutbox(workspaceID: String, mutation: PbMutation)
    case delOutbox(clientMutID: String)
    case putMeta(key: String, value: String)
    /// A bootstrap replace (the web's `replaceWorkspace`): every entity row is replaced by `rows` and meta
    /// `cursor:<ws>` set to `cursor`, in the transaction of its write. The database holds one signed-in account's
    /// workspace (sign-out wipes it), so "every entity row" is the workspace's.
    case replaceWorkspace(workspaceID: String, rows: [Row], cursor: UInt64)
}

/// What `Persistence.load` returns.
public struct Loaded: Sendable {
    public let meta: [String: String]
    public let rows: [StoredRow]
    public let outbox: [PbMutation]

    public init(meta: [String: String], rows: [StoredRow], outbox: [PbMutation]) {
        self.meta = meta
        self.rows = rows
        self.outbox = outbox
    }
}

public struct StoredRow: Sendable, Equatable {
    public let kind: Kind
    public let row: Row
    public let rev: UInt64

    public init(kind: Kind, row: Row, rev: UInt64) {
        self.kind = kind
        self.row = row
        self.rev = rev
    }
}

/// Meta keys (the web's).
enum Meta {
    static let clientID = "client_id"

    static func cursor(_ workspaceID: String) -> String { "cursor:\(workspaceID)" }

    static func kinds(_ workspaceID: String) -> String { "kinds:\(workspaceID)" }

    /// The keys that say how far the stored rows are up to date.
    static func isCursorKey(_ key: String) -> Bool { key.hasPrefix("cursor:") || key.hasPrefix("kinds:") }
}
