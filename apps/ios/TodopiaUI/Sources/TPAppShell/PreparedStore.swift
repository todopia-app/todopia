// Port of apps/android/app/src/main/kotlin/com/todopia/app/wiring/PreparedStore.kt: the stored account's database is
// opened and read off the main actor from the process's first moment, while the main actor brings the UI up; by the
// time the account is confirmed and its session hydrates, the rows are in memory.
import Foundation
import TPCore
import TPProto
import TPSync

/// The signed-in account's database with its first read already under way. The first `load` for `workspaceID` returns
/// that read; everything else is the database's own. Nothing writes the database before a session owns it, and a wipe
/// throws a prepared read away (`PreparedStores.discard`).
// @unchecked Sendable: `read` is guarded by `lock`; `db` is Sendable.
nonisolated final class PreparedStore: Persistence, @unchecked Sendable {
    let userID: String
    let workspaceID: String
    private let db: any Persistence
    private let lock = NSLock()
    private var read: Task<Loaded, any Error>?

    init(userID: String, workspaceID: String, db: any Persistence) {
        self.userID = userID
        self.workspaceID = workspaceID
        self.db = db
        read = Task.detached(priority: .userInitiated) { [db] in try await db.load(workspaceID: workspaceID) }
    }

    func load(workspaceID: String) async throws -> Loaded {
        let prepared = lock.withLock { () -> Task<Loaded, any Error>? in
            defer { read = nil }
            return read
        }
        if let prepared, workspaceID == self.workspaceID { return try await prepared.value }
        return try await db.load(workspaceID: workspaceID)
    }

    func queue(_ op: PersistOp) { db.queue(op) }

    /// One engine apply's ops, handed over as one group (all or none in a transaction).
    func queue(contentsOf ops: [PersistOp]) { db.queue(contentsOf: ops) }

    func flush() async { await db.flush() }

    func wipe() async throws { try await db.wipe() }

    func close() async { await db.close() }
}

/// Hands the `PreparedStore` made at the process's start to the first session of the same account, once. A store
/// prepared after a session claimed (the session opened first), for another account, or before a wipe, is handed back
/// to be closed unused: whichever of the two sides comes second sees the other (both go through the lock).
// @unchecked Sendable: every field is guarded by `lock`.
nonisolated final class PreparedStores: @unchecked Sendable {
    private let lock = NSLock()
    private var store: PreparedStore?
    private var claimed = false

    /// The background side: offers `prepared`; returns it when a session already claimed (the caller closes it).
    func offer(_ prepared: PreparedStore) -> PreparedStore? {
        lock.withLock {
            if claimed { return prepared }
            store = prepared
            return nil
        }
    }

    /// The main side: the prepared store of `userID` / `workspaceID`, and one to close (prepared for someone else).
    func claim(userID: String, workspaceID: String) -> (store: PreparedStore?, unused: PreparedStore?) {
        lock.withLock {
            claimed = true
            guard let prepared = store else { return (nil, nil) }
            store = nil
            if prepared.userID == userID, prepared.workspaceID == workspaceID { return (prepared, nil) }
            return (nil, prepared)
        }
    }

    /// A wipe is coming: a prepared read of the rows it deletes must never hydrate a session. The caller closes it.
    func discard() -> PreparedStore? {
        lock.withLock {
            claimed = true
            defer { store = nil }
            return store
        }
    }
}

/// A session's database, decided on its first read, off the main actor: the session is made on the main actor at once
/// and touches the disk only from its hydrate. `resolve` waits for the launch's prepared read to be offered and claims
/// it, or opens the file itself (never both: two connections creating the schema at once would fail with a busy
/// database). A failure to find the file is the hydrate's failure (the shell's `session.hydrate` path).
// @unchecked Sendable: `task` and `made` are guarded by `lock`.
nonisolated final class DeferredPersistence: Persistence, @unchecked Sendable {
    private let resolve: @Sendable () async throws -> any Persistence
    private let lock = NSLock()
    private var task: Task<any Persistence, any Error>?
    private var made: (any Persistence)?

    init(resolve: @escaping @Sendable () async throws -> any Persistence) { self.resolve = resolve }

    private func db() async throws -> any Persistence {
        let resolving = lock.withLock { () -> Task<any Persistence, any Error> in
            if let task { return task }
            let resolve = resolve
            let t = Task.detached(priority: .userInitiated) { try await resolve() }
            task = t
            return t
        }
        let db = try await resolving.value
        lock.withLock { made = db }
        return db
    }

    private var existing: (any Persistence)? { lock.withLock { made } }

    func load(workspaceID: String) async throws -> Loaded {
        try await db().load(workspaceID: workspaceID)
    }

    /// The engine queues only after a hydrate, which made the database; a write before it has nowhere to go.
    func queue(_ op: PersistOp) {
        guard let db = existing else {
            Faults.report(area: "sync.persistence", error: NotOpened())
            return
        }
        db.queue(op)
    }

    /// One engine apply's ops, handed over as one group (all or none in a transaction).
    func queue(contentsOf ops: [PersistOp]) {
        guard let db = existing else {
            Faults.report(area: "sync.persistence", error: NotOpened())
            return
        }
        db.queue(contentsOf: ops)
    }

    func flush() async { await existing?.flush() }

    func wipe() async throws { try await db().wipe() }

    /// Releases the database; one still being decided is released once it is (a session closed before its hydrate).
    func close() async {
        let pending = lock.withLock { made == nil ? task : nil }
        // A resolve that failed opened nothing (its failure is the hydrate's, reported there).
        if let pending, let db = try? await pending.value {
            await db.close()
            return
        }
        await existing?.close()
    }

    struct NotOpened: Error, CustomStringConvertible {
        var description: String { "a write was queued before the database was opened" }
    }
}
