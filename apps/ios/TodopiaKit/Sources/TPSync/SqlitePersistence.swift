// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/SqlitePersistence.kt (the counterpart of
// web/src/lib/sync/persistence.ts): the system SQLite through SQLite.swift, the schema of Android spec §5.3.
import Foundation
import SQLite3
import TPProto

/// Schedules the writer's coalescing and retry delays. The default runs on the writer's queue; tests pass a manual one.
public protocol WriteTimer: Sendable {
    func schedule(afterMs ms: Int64, _ action: @escaping @Sendable () -> Void)
}

/// One connection, one writer: `queue` appends to a list (`queue(contentsOf:)` all at once, under one lock); the first write after an idle period waits `coalesceMs` (one
/// frame) and then writes everything queued in one transaction, in order. Every database call runs on one serial
/// dispatch queue (off the main actor). A failed write is reported to `onError` (the server is the authority; the
/// outbox entries of a failed write are still in memory and are resent). The connection opens lazily, on that queue.
///
/// A failed write never lets the stored cursor run ahead of the stored rows: the batch goes back to the front of the
/// queue and is retried with backoff (a busy or full disk is usually transient); after `maxAttempts` failures its row
/// and meta writes are dropped (the server has them), the stored `cursor:` / `kinds:` meta is deleted so the next start
/// bootstraps, and no cursor is written again until a bootstrap replace restores the rows. Its outbox writes are never
/// dropped: they are the user's unsent edits, so they stay queued, in order, and are retried for as long as the
/// instance lives (the backoff capped at `maxRetryMs`).
///
/// The app passes a file in its Application Support directory and sets
/// `FileProtectionType.completeUntilFirstUserAuthentication` on that directory (background pushes and widgets read the
/// store while the device is locked).
// @unchecked Sendable: `pending`, `scheduled`, `transactions`, `closed` and the test hooks are guarded by `lock`; the
// connection and the write state (`conn`, `failures`, `poisoned`, `dropCursor`, the connection counters) are touched
// only on `io`.
public final class SqlitePersistence: Persistence, @unchecked Sendable {
    /// `PRAGMA user_version` of this schema; a stored version that differs wipes the database.
    public static let schemaVersion: Int64 = 1

    /// Consecutive failed writes of a batch before its row and meta writes are dropped.
    static let maxAttempts = 5

    /// The first retry's delay; each next one doubles it.
    static let retryBaseMs: Int64 = 250

    /// The longest wait between two retries of the outbox writes a give-up kept.
    static let maxRetryMs: Int64 = 30_000

    private let path: String
    private let coalesceMs: Int64
    private let onError: @Sendable (any Error) -> Void
    private let io = DispatchQueue(label: "app.todopia.sync.sqlite", qos: .utility)
    private let timer: any WriteTimer

    private let lock = NSLock()
    private var pending: [PersistOp] = []
    private var scheduled = false
    private var closed = false
    private var transactionCount = 0
    private var fault: WriteFault = .none

    private var conn: SQLiteConnection?
    private var released = false // `close()` ran: no connection is opened again
    private var failures = 0 // consecutive failed writes
    private var poisoned = false // rows were dropped: no cursor is written until a bootstrap replace
    private var dropCursor = false // rows were dropped: the next committed write deletes the stored cursor first
    private var openedCount = 0
    private var openCount = 0

    /// - Parameters:
    ///   - fileURL: the database file (the app's Application Support directory; a temporary one in tests).
    ///   - coalesceMs: how long the first queued write waits for more (one frame, as the web's per-frame flush).
    ///   - timer: the coalescing and retry delays (default: on the writer's queue).
    ///   - onError: every failed write (the app reports it as `sync.persistence`).
    public convenience init(
        fileURL: URL,
        coalesceMs: Int64 = 16,
        timer: (any WriteTimer)? = nil,
        onError: @escaping @Sendable (any Error) -> Void = { _ in }
    ) {
        self.init(path: fileURL.path, coalesceMs: coalesceMs, timer: timer, onError: onError)
    }

    /// `path` may be ":memory:" (tests).
    init(
        path: String,
        coalesceMs: Int64 = 16,
        timer: (any WriteTimer)? = nil,
        onError: @escaping @Sendable (any Error) -> Void = { _ in }
    ) {
        self.path = path
        self.coalesceMs = coalesceMs
        self.onError = onError
        self.timer = timer ?? QueueTimer(queue: io)
    }

    /// Write transactions committed so far (tests: coalescing).
    var transactions: Int { lock.withLock { transactionCount } }

    /// Tests: an injected write failure (a full or busy disk).
    enum WriteFault: Sendable {
        case none
        /// Every write transaction fails.
        case every
        /// A transaction fails when it writes a row or a meta value; one of outbox writes only commits.
        case rows
    }

    /// Tests: the injected failure, until set back to `.none`.
    func setWriteFault(_ f: WriteFault) { lock.withLock { fault = f } }

    /// Tests: the `client_mut_id`s whose outbox writes are queued and not yet committed, in queue order.
    var queuedOutboxIDs: [String] {
        lock.withLock {
            pending.compactMap { op in
                switch op {
                case .putOutbox(_, let m): m.clientMutID
                case .delOutbox(let id): id
                default: nil
                }
            }
        }
    }

    /// Tests: returns once the writer's queue has run everything handed to it so far (a timer's write included).
    func idle() async { await onIO {} }

    /// Tests: connections opened so far, and still open.
    func connectionCounts() async -> (opened: Int, open: Int) { await onIO { (self.openedCount, self.openCount) } }

    public func queue(_ op: PersistOp) { queue(contentsOf: [op]) }

    /// Appended under one lock: a write that starts meanwhile takes all of `ops` or none.
    public func queue(contentsOf ops: [PersistOp]) {
        if ops.isEmpty { return }
        let launch: Bool = lock.withLock {
            if closed { return false }
            pending.append(contentsOf: ops)
            let l = !scheduled
            scheduled = true
            return l
        }
        if launch {
            timer.schedule(afterMs: coalesceMs) { [self] in io.async { self.writePending(fromTimer: true) } }
        }
    }

    public func flush() async { await onIO { self.writePending(fromTimer: false) } }

    /// On `io`: write the queued batch in one transaction.
    private func writePending(fromTimer: Bool) {
        let batch: [PersistOp]? = lock.withLock {
            if fromTimer, closed { return nil } // the writer is released: Kotlin's cancelled scope
            let b = pending
            pending = []
            scheduled = false
            return b
        }
        guard let batch, !batch.isEmpty else { return }
        do {
            try write(try connection(), batch)
            failures = 0
        } catch {
            onError(error)
            writeFailed(batch)
        }
    }

    /// On `io`: re-queue `batch` ahead of what came after it and retry with backoff; after `maxAttempts` failures give
    /// up on its rows and meta, never on its outbox writes.
    private func writeFailed(_ batch: [PersistOp]) {
        failures += 1
        let retry = failures >= Self.maxAttempts ? giveUp(batch) : batch
        if retry.isEmpty {
            failures = 0
            return
        }
        let launch: Bool = lock.withLock {
            pending = retry + pending
            let l = !scheduled
            scheduled = true
            return l
        }
        if launch {
            let wait = min(Self.retryBaseMs << Int64(min(failures - 1, 16)), Self.maxRetryMs)
            timer.schedule(afterMs: wait) { [self] in io.async { self.writePending(fromTimer: true) } }
        }
    }

    /// On `io`: the rows and meta of `batch` cannot be written: drop them and make the next start bootstrap instead of
    /// trusting a cursor that is ahead of the rows (the server is the authority). Later batches write no cursor until a
    /// bootstrap replace. Returns the outbox writes of `batch`, in order: the caller keeps them queued.
    private func giveUp(_ batch: [PersistOp]) -> [PersistOp] {
        let kept = batch.filter(\.isOutboxWrite)
        if kept.count == batch.count { return kept }
        poisoned = true
        dropCursor = true
        do {
            let c = try connection()
            try transaction(c) { try Self.deleteCursors(c) }
            dropCursor = false
        } catch {
            onError(error) // still set: the next write that commits deletes the cursor first
        }
        return kept
    }

    private static func deleteCursors(_ c: SQLiteConnection) throws {
        try c.exec("DELETE FROM meta WHERE key LIKE 'cursor:%' OR key LIKE 'kinds:%'")
    }

    /// A row that does not decode is skipped, not fatal: an entity row is reported to `onError` (as `UnreadableRows`)
    /// and the stored cursor is left out of the meta, so the engine bootstraps and the replace overwrites it; an outbox
    /// row is reported and deleted (it can never be sent). Throws when the database itself cannot be read
    /// (`isStoreCorruption` tells a corrupt file from a transient failure).
    public func load(workspaceID: String) async throws -> Loaded {
        try await onIO(qos: .userInitiated) { () throws -> Loaded in
            let c = try self.connection()
            // The statements are this build's own: a table or column they cannot find is a schema this build cannot read.
            func prepare(_ sql: String) throws -> SQLiteStatement {
                do {
                    return try c.prepare(sql)
                } catch let e as SQLiteError where e.primaryCode == SQLITE_ERROR {
                    throw StoreSchemaError(message: e.message)
                }
            }
            var meta: [String: String] = [:]
            let m = try prepare("SELECT key, value FROM meta")
            defer { m.finalize() }
            while try m.step() { meta[m.text(0)] = String(decoding: m.blob(1), as: UTF8.self) }
            var rows: [StoredRow] = []
            var badRows = UnreadableRows(table: "entity")
            let e = try prepare("SELECT kind, id, data, rev FROM entity")
            defer { e.finalize() }
            while try e.step() {
                guard let entity = PbEntityKind(rawValue: Int(e.int64(0))), let kind = Kind.of(entity) else { continue }
                let rev = UInt64(bitPattern: e.int64(3))
                do {
                    rows.append(StoredRow(kind: kind, row: try Row.decode(kind, e.blob(2)), rev: rev))
                } catch {
                    badRows.add(e.text(1), error)
                }
            }
            if badRows.count > 0 {
                self.onError(badRows)
                // The rows on disk are no longer the server's state at the cursor: catch up from scratch.
                for key in meta.keys where Meta.isCursorKey(key) { meta.removeValue(forKey: key) }
            }
            var outbox: [PbMutation] = []
            var badOutbox = UnreadableRows(table: "outbox")
            let o = try prepare("SELECT client_mut_id, data FROM outbox WHERE workspace_id = ?")
            defer { o.finalize() }
            try o.bind(1, workspaceID)
            while try o.step() {
                do {
                    outbox.append(try PbMutation(serializedBytes: o.blob(1)))
                } catch {
                    badOutbox.add(o.text(0), error)
                }
            }
            if badOutbox.count > 0 {
                self.onError(badOutbox)
                self.dropOutboxRows(c, badOutbox.keys)
            }
            return Loaded(meta: meta, rows: rows, outbox: outbox)
        }
    }

    /// On `io`: deletes outbox rows that cannot be decoded; a failure is reported (they are skipped again next time).
    private func dropOutboxRows(_ c: SQLiteConnection, _ ids: [String]) {
        do {
            try transaction(c) {
                let d = try c.prepare("DELETE FROM outbox WHERE client_mut_id = ?")
                defer { d.finalize() }
                for id in ids {
                    try d.bind(1, id)
                    try d.run()
                }
            }
        } catch {
            onError(error)
        }
    }

    public func wipe() async throws {
        try await onIO { () throws in
            self.lock.withLock { self.pending = [] }
            self.failures = 0
            self.poisoned = false
            self.dropCursor = false
            let c = try self.connection()
            try self.transaction(c) {
                try c.exec("DELETE FROM entity")
                try c.exec("DELETE FROM outbox")
                try c.exec("DELETE FROM meta")
            }
        }
    }

    public func close() async {
        await flush()
        await onIO {
            // The last write failed and its retry will never run: give up on its rows as a retry loop would, and try
            // its outbox writes once more on their own (the last chance to keep the unsent edits).
            let left: [PersistOp] = self.lock.withLock {
                self.closed = true
                let l = self.pending
                self.pending = []
                return l
            }
            if !left.isEmpty {
                let kept = self.giveUp(left)
                if !kept.isEmpty {
                    do {
                        try self.write(try self.connection(), kept)
                    } catch {
                        self.onError(error)
                    }
                }
            }
            if let c = self.conn {
                c.close()
                self.conn = nil
                self.openCount -= 1
            }
            self.released = true
        }
    }

    // MARK: the database (on io)

    /// Runs `body` on the serial I/O queue. The queue's own QoS is `.utility` (background writes); a read the UI waits for
    /// (the launch hydrate) passes `.userInitiated`, enforced for that block: iOS throttles utility work's CPU and disk
    /// I/O, and a 10 000-task hydrate at utility QoS took ~20 s on the simulator against ~0.3 s here.
    private func onIO<T: Sendable>(
        qos: DispatchQoS = .unspecified,
        _ body: @escaping @Sendable () throws -> T
    ) async throws -> T {
        try await withCheckedThrowingContinuation { c in
            io.async(qos: qos, flags: qos == .unspecified ? [] : .enforceQoS) { c.resume(with: Result { try body() }) }
        }
    }

    private func onIO<T: Sendable>(_ body: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { c in io.async { c.resume(returning: body()) } }
    }

    private func connection() throws -> SQLiteConnection {
        if released { throw PersistenceClosedError() } // never reopen a released database (a late load or wipe)
        if let c = conn { return c }
        let c = try open()
        conn = c
        return c
    }

    private func transaction(_ c: SQLiteConnection, _ body: () throws -> Void) throws {
        try c.exec("BEGIN IMMEDIATE")
        do {
            try body()
            try c.exec("COMMIT")
        } catch {
            if c.inTransaction {
                do {
                    try c.exec("ROLLBACK")
                } catch let rollback {
                    onError(rollback) // reported; the original error is the one the caller handles
                }
            }
            throw error
        }
    }

    private func open() throws -> SQLiteConnection {
        let c = try SQLiteConnection(path: path)
        do {
            _ = try c.scalarText("PRAGMA journal_mode=WAL")
            try c.exec("PRAGMA synchronous=NORMAL")
            let version = try c.scalarInt("PRAGMA user_version") ?? 0
            if version != Self.schemaVersion {
                // 0: a new file. Anything else is a version this build does not know (a downgrade): wipe, and the
                // engine bootstraps again (the server is the authority).
                try transaction(c) {
                    for t in ["entity", "outbox", "meta", "archive"] { try c.exec("DROP TABLE IF EXISTS \(t)") }
                    try c.exec(
                        "CREATE TABLE entity (kind INTEGER NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL, "
                            + "rev INTEGER NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID"
                    )
                    try c.exec(
                        "CREATE TABLE outbox (client_mut_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, "
                            + "data BLOB NOT NULL) WITHOUT ROWID"
                    )
                    try c.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID")
                    try c.exec("PRAGMA user_version = \(Self.schemaVersion)")
                }
            }
        } catch {
            c.close()
            throw error
        }
        openedCount += 1
        openCount += 1
        return c
    }

    private func write(_ c: SQLiteConnection, _ batch: [PersistOp]) throws {
        var skipCursors = poisoned
        let fault = lock.withLock { self.fault }
        try transaction(c) {
            switch fault { // tests
            case .none: break
            case .every: throw SQLiteError.injected
            case .rows: if batch.contains(where: { !$0.isOutboxWrite }) { throw SQLiteError.injected }
            }
            if dropCursor { try Self.deleteCursors(c) }
            let putEntity = try c.prepare("INSERT OR REPLACE INTO entity (kind, id, data, rev) VALUES (?, ?, ?, ?)")
            let delEntity = try c.prepare("DELETE FROM entity WHERE kind = ? AND id = ?")
            let putOutbox = try c.prepare(
                "INSERT OR REPLACE INTO outbox (client_mut_id, workspace_id, data) VALUES (?, ?, ?)"
            )
            let delOutbox = try c.prepare("DELETE FROM outbox WHERE client_mut_id = ?")
            let putMeta = try c.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
            defer {
                putEntity.finalize()
                delEntity.finalize()
                putOutbox.finalize()
                delOutbox.finalize()
                putMeta.finalize()
            }
            for op in batch {
                switch op {
                case .putEntity(let kind, let row, let rev):
                    try Self.put(putEntity, kind, row, rev)
                case .delEntity(let kind, let id):
                    try delEntity.bind(1, Int64(kind.entity.rawValue))
                    try delEntity.bind(2, id)
                    try delEntity.run()
                case .putOutbox(let workspaceID, let mutation):
                    try putOutbox.bind(1, mutation.clientMutID)
                    try putOutbox.bind(2, workspaceID)
                    try putOutbox.bind(3, Wire.encode(mutation))
                    try putOutbox.run()
                case .delOutbox(let clientMutID):
                    try delOutbox.bind(1, clientMutID)
                    try delOutbox.run()
                case .putMeta(let key, let value):
                    if !(skipCursors && Meta.isCursorKey(key)) { try Self.meta(putMeta, key, value) }
                case .replaceWorkspace(let workspaceID, let rows, let cursor):
                    skipCursors = false // every row and the cursor are replaced: consistent again
                    try c.exec("DELETE FROM entity")
                    for row in rows { try Self.put(putEntity, row.kind, row, cursor) }
                    try Self.meta(putMeta, Meta.cursor(workspaceID), String(cursor))
                }
            }
        }
        lock.withLock { transactionCount += 1 }
        poisoned = skipCursors
        dropCursor = false
    }

    private static func put(_ st: SQLiteStatement, _ kind: Kind, _ row: Row, _ rev: UInt64) throws {
        try st.bind(1, Int64(kind.entity.rawValue))
        try st.bind(2, row.id)
        try st.bind(3, row.encoded())
        try st.bind(4, Int64(bitPattern: rev))
        try st.run()
    }

    private static func meta(_ st: SQLiteStatement, _ key: String, _ value: String) throws {
        try st.bind(1, key)
        try st.bind(2, Data(value.utf8))
        try st.run()
    }
}

extension PersistOp {
    /// A write of the outbox: the user's unsent edits, never dropped by a give-up.
    var isOutboxWrite: Bool {
        switch self {
        case .putOutbox, .delOutbox: true
        default: false
        }
    }
}

extension SQLiteError {
    /// The failure the test hooks inject (SQLITE_IOERR).
    static let injected = SQLiteError(code: SQLITE_IOERR, message: "disk I/O error (injected)")
}

/// I/O asked of a persistence after its `close()`: the database is released and is not reopened.
public struct PersistenceClosedError: Error, CustomStringConvertible, Equatable {
    public var description: String { "the sync database is closed" }
}

/// Stored rows that do not decode, reported to `onError` once per table and load.
struct UnreadableRows: Error, CustomStringConvertible {
    let table: String
    private(set) var keys: [String] = []
    private(set) var first: (any Error)?

    init(table: String) { self.table = table }

    var count: Int { keys.count }

    mutating func add(_ key: String, _ error: any Error) {
        keys.append(key)
        if first == nil { first = error }
    }

    var description: String {
        "\(count) unreadable \(table) row(s), skipped (first: \(keys.first ?? "")): \(first.map { "\($0)" } ?? "")"
    }
}

/// The default `WriteTimer`: a delay on the writer's own queue.
private struct QueueTimer: WriteTimer {
    let queue: DispatchQueue

    func schedule(afterMs ms: Int64, _ action: @escaping @Sendable () -> Void) {
        queue.asyncAfter(deadline: .now() + .milliseconds(Int(clamping: ms)), execute: action)
    }
}
