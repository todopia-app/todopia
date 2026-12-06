// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/SqlitePersistenceTest.kt, on real SQLite in a temporary
// directory, plus the crash cases of the iOS brief (a crash between transactions loses at most the uncommitted window).
import Foundation
import SQLite3
import Testing
@testable import TPSync
import TPProto

/// Collects write errors (`onError` is called on the writer's queue).
// @unchecked Sendable: `errors` is guarded by `lock`.
private final class Errors: @unchecked Sendable {
    private let lock = NSLock()
    private var items: [any Error] = []

    func add(_ e: any Error) { lock.withLock { items.append(e) } }

    var count: Int { lock.withLock { items.count } }

    var all: [any Error] { lock.withLock { items } }
}

/// Raw SQLite on the test's file (a newer build's write, a check of the journal mode).
@discardableResult
private func raw<T>(_ path: String, _ body: (OpaquePointer) throws -> T) throws -> T {
    var db: OpaquePointer?
    guard sqlite3_open(path, &db) == SQLITE_OK, let db else { throw SQLiteError(code: 1, message: "open") }
    defer { sqlite3_close(db) }
    return try body(db)
}

private func scalar(_ db: OpaquePointer, _ sql: String) -> String {
    var st: OpaquePointer?
    sqlite3_prepare_v2(db, sql, -1, &st, nil)
    defer { sqlite3_finalize(st) }
    guard sqlite3_step(st) == SQLITE_ROW, let c = sqlite3_column_text(st, 0) else { return "" }
    return String(cString: c)
}

struct SqlitePersistenceTests {
    private let dir: TempDir
    private let file: String

    init() throws {
        dir = try TempDir("tp-persist")
        file = dir.file("todopia.db")
    }

    private func open(timer: ManualWriteTimer? = nil, errors: Errors? = nil) -> SqlitePersistence {
        SqlitePersistence(path: file, timer: timer, onError: { errors?.add($0) })
    }

    @Test func rowsOutboxAndMetaRoundTrip() async throws {
        defer { dir.remove() }
        let p = open()
        var t = task("t1", "hello")
        t.startAt = ts(1234)
        let m = mut("m1", .update, "t1", PbTask.with { $0.title = "x" }, ["title"])
        p.queue(.putEntity(kind: .task, row: .task(t), rev: 7))
        p.queue(.putEntity(kind: .list, row: .list(list("l1", "Work")), rev: 8))
        p.queue(.putOutbox(workspaceID: WS, mutation: m))
        p.queue(.putOutbox(workspaceID: "another-workspace", mutation: mut("m2", .create, "t9")))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "8"))
        await p.close()

        let q = open()
        let loaded = try await q.load(workspaceID: WS)
        #expect(loaded.meta == [Meta.cursor(WS): "8"])
        #expect(Set(loaded.rows.map(\.row.id)) == ["t1", "l1"])
        #expect(loaded.rows.first { $0.kind == .task }?.row == .task(t))
        #expect(loaded.rows.first { $0.kind == .list }?.row == .list(list("l1", "Work")))
        #expect(loaded.rows.first { $0.kind == .task }?.rev == 7)
        #expect(loaded.outbox == [m]) // the other workspace's entry is not this one's
        await q.close()
    }

    @Test func deletesRemoveRowsAndOutboxEntries() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        await p.flush()
        p.queue(.delEntity(kind: .task, id: "t1"))
        p.queue(.delOutbox(clientMutID: "m1"))
        await p.flush()
        let loaded = try await p.load(workspaceID: WS)
        #expect(loaded.rows.isEmpty)
        #expect(loaded.outbox.isEmpty)
        await p.close()
    }

    @Test func writesWithinOneFrameAreCoalescedIntoOneTransaction() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let p = open(timer: timer)
        _ = try await p.load(workspaceID: WS) // opens the database
        for i in 0..<50 { p.queue(.putEntity(kind: .task, row: .task(task("t\(i)")), rev: UInt64(i))) }
        timer.advance(by: 15)
        _ = try await p.load(workspaceID: WS) // waits for the writer's queue
        #expect(p.transactions == 0) // nothing is written before the frame ends
        timer.advance(by: 2)
        let rows = try await p.load(workspaceID: WS).rows
        #expect(p.transactions == 1)
        #expect(rows.count == 50)
        p.queue(.putMeta(key: "k", value: "v"))
        timer.advance(by: 17)
        _ = try await p.load(workspaceID: WS)
        #expect(p.transactions == 2)
        await p.close()
    }

    @Test func theDefaultTimerWritesWithinAFewFramesWithoutAFlush() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        for _ in 0..<200 where p.transactions == 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(p.transactions == 1)
        await p.close()
    }

    @Test func flushWritesAtOnce() async throws {
        defer { dir.remove() }
        let p = open(timer: ManualWriteTimer())
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        await p.flush()
        #expect(p.transactions == 1)
        #expect(try await p.load(workspaceID: WS).rows.count == 1)
        await p.close()
    }

    @Test func replaceWorkspaceReplacesEveryRowAndTheCursorInOneTransaction() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putEntity(kind: .task, row: .task(task("old")), rev: 1))
        p.queue(.putEntity(kind: .tag, row: .tag(tag("g1")), rev: 1))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "40"))
        await p.flush()
        let before = p.transactions
        p.queue(.replaceWorkspace(workspaceID: WS, rows: [.task(task("new")), .list(list("l1"))], cursor: 12))
        await p.flush()
        #expect(p.transactions == before + 1)
        let loaded = try await p.load(workspaceID: WS)
        #expect(Set(loaded.rows.map(\.row.id)) == ["new", "l1"])
        #expect(loaded.rows.allSatisfy { $0.rev == 12 })
        #expect(loaded.meta[Meta.cursor(WS)] == "12") // a reset may move the cursor backwards
        #expect(loaded.outbox.count == 1) // the outbox is kept
        await p.close()
    }

    @Test func wipeDropsEverything() async throws {
        defer { dir.remove() }
        let p = open(timer: ManualWriteTimer())
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        p.queue(.putOutbox(workspaceID: "another-workspace", mutation: mut("m2", .create, "t9")))
        p.queue(.putMeta(key: Meta.clientID, value: "c"))
        await p.flush()
        p.queue(.putEntity(kind: .task, row: .task(task("t2")), rev: 2)) // still queued: dropped too
        try await p.wipe()
        await p.flush()
        let loaded = try await p.load(workspaceID: WS)
        #expect(loaded.rows.count + loaded.outbox.count + loaded.meta.count == 0)
        #expect(try await p.load(workspaceID: "another-workspace").outbox.isEmpty) // every workspace's outbox
        await p.close()
    }

    @Test func anUnknownSchemaVersionWipesTheDatabase() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "5"))
        await p.close()
        // A newer build wrote this file (a downgrade).
        try raw(file) { sqlite3_exec($0, "PRAGMA user_version = 99", nil, nil, nil) }

        let q = open()
        let loaded = try await q.load(workspaceID: WS)
        #expect(loaded.rows.count + loaded.meta.count == 0)
        await q.close()
        let version = try raw(file) { scalar($0, "PRAGMA user_version") }
        #expect(version == String(SqlitePersistence.schemaVersion))
    }

    @Test func theDatabaseIsInWalMode() async throws {
        defer { dir.remove() }
        let p = open()
        _ = try await p.load(workspaceID: WS)
        await p.close()
        #expect(try raw(file) { scalar($0, "PRAGMA journal_mode") } == "wal")
    }

    // MARK: unreadable rows and corruption (review finding 2)

    /// One bad entity row no longer fails the load: it is skipped and reported, and the cursor is left out so the
    /// engine bootstraps (the replace overwrites the row).
    @Test func anEntityRowThatCannotBeDecodedIsSkippedReportedAndForcesABootstrap() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "5"))
        p.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        p.queue(.putMeta(key: Meta.clientID, value: "c"))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t2")))
        await p.close()
        try raw(file) { sqlite3_exec($0, "INSERT INTO entity VALUES (2, 'bad', x'ffffffff', 1)", nil, nil, nil) }

        let errors = Errors()
        let q = open(errors: errors)
        let loaded = try await q.load(workspaceID: WS)
        #expect(loaded.rows.map(\.row.id) == ["t1"])
        #expect(loaded.meta == [Meta.clientID: "c"]) // no cursor: the engine bootstraps
        #expect(loaded.outbox.map(\.clientMutID) == ["m1"]) // the unsent edits are kept
        #expect(errors.count == 1)
        #expect((errors.all.first as? UnreadableRows)?.keys == ["bad"])
        await q.close()
    }

    /// An outbox row that cannot be decoded can never be sent: it is reported, dropped from the database, and the
    /// others load.
    @Test func anOutboxRowThatCannotBeDecodedIsReportedAndDropped() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "5"))
        await p.close()
        try raw(file) { sqlite3_exec($0, "INSERT INTO outbox VALUES ('bad', '\(WS)', x'ffffffff')", nil, nil, nil) }

        let errors = Errors()
        let q = open(errors: errors)
        let loaded = try await q.load(workspaceID: WS)
        #expect(loaded.outbox.map(\.clientMutID) == ["m1"])
        #expect(loaded.meta[Meta.cursor(WS)] == "5") // the rows are intact: no bootstrap needed
        #expect((errors.all.first as? UnreadableRows)?.keys == ["bad"])
        #expect(try await q.load(workspaceID: WS).outbox.map(\.clientMutID) == ["m1"])
        #expect(errors.count == 1) // deleted: not reported again
        #expect(try raw(file) { scalar($0, "SELECT count(*) FROM outbox") } == "1")
        await q.close()
    }

    @Test func aFileThatIsNotADatabaseIsCorruption() async throws {
        defer { dir.remove() }
        try Data(repeating: 0x5a, count: 8192).write(to: URL(fileURLWithPath: file))
        let p = open()
        let error = await #expect(throws: (any Error).self) { _ = try await p.load(workspaceID: WS) }
        #expect(error.map(isStoreCorruption) == true, "was \(String(describing: error))")
        await p.close()
    }

    @Test func aSchemaThisBuildCannotReadIsCorruption() async throws {
        defer { dir.remove() }
        try raw(file) { db in
            sqlite3_exec(db, "CREATE TABLE meta (key TEXT PRIMARY KEY, value BLOB)", nil, nil, nil)
            sqlite3_exec(db, "PRAGMA user_version = \(SqlitePersistence.schemaVersion)", nil, nil, nil)
        }
        let p = open()
        let error = await #expect(throws: (any Error).self) { _ = try await p.load(workspaceID: WS) }
        #expect(error is StoreSchemaError, "was \(String(describing: error))")
        #expect(error.map(isStoreCorruption) == true)
        await p.close()
    }

    /// A file that cannot be opened (a missing directory here; a protected file before the first unlock on a device)
    /// is not corruption: deleting it would lose the outbox.
    @Test func aFileThatCannotBeOpenedIsNotCorruption() async throws {
        defer { dir.remove() }
        let p = SqlitePersistence(path: dir.file("missing/todopia.db"))
        let error = await #expect(throws: (any Error).self) { _ = try await p.load(workspaceID: WS) }
        #expect((error as? SQLiteError)?.primaryCode == SQLITE_CANTOPEN)
        #expect(error.map(isStoreCorruption) == false)
        await p.close()
    }

    // Extended codes are C macros Swift does not import: `primary | (n << 8)`.
    @Test(arguments: [
        (SQLITE_CORRUPT, true), (SQLITE_CORRUPT | (3 << 8), true), (SQLITE_CORRUPT | (2 << 8), true), // _INDEX, _SEQUENCE
        (SQLITE_NOTADB, true),
        (SQLITE_FULL, false), (SQLITE_IOERR, false), (SQLITE_IOERR | (3 << 8), false), // _WRITE
        (SQLITE_IOERR | (2 << 8), false), (SQLITE_BUSY, false), (SQLITE_BUSY | (2 << 8), false), // _SHORT_READ, _SNAPSHOT
        (SQLITE_LOCKED, false), (SQLITE_CANTOPEN, false), (SQLITE_PERM, false), (SQLITE_READONLY, false),
        (SQLITE_NOMEM, false), (SQLITE_ERROR, false),
    ])
    func onlyCorruptAndNotADatabaseCodesAreCorruption(_ code: Int32, _ corrupt: Bool) {
        #expect(isStoreCorruption(SQLiteError(code: code, message: "x")) == corrupt)
    }

    @Test func otherErrorsAreNotCorruption() {
        #expect(!isStoreCorruption(NetworkError("offline")))
        #expect(!isStoreCorruption(CancellationError()))
        #expect(!isStoreCorruption(UnreadableRows(table: "entity")))
    }

    // MARK: failed writes (M2)

    @Test func aFailedWriteIsRetriedWithBackoffInOrderAndNothingIsLost() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let errors = Errors()
        let p = open(timer: timer, errors: errors)
        _ = try await p.load(workspaceID: WS)

        p.setWriteFault(.every)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        timer.advance(by: 17)
        _ = try await p.load(workspaceID: WS)
        #expect(errors.count == 1) // the first attempt failed
        #expect(p.transactions == 0)
        p.queue(.putEntity(kind: .task, row: .task(task("t2")), rev: 2)) // queued during the backoff: after the batch
        p.queue(.putMeta(key: Meta.cursor(WS), value: "2"))
        timer.advance(by: SqlitePersistence.retryBaseMs - 20) // the retry is due 250 ms after the failure, at 266
        _ = try await p.load(workspaceID: WS)
        #expect(errors.count == 1) // still waiting
        p.setWriteFault(.none)
        timer.advance(by: 20)
        let loaded = try await p.load(workspaceID: WS)
        #expect(p.transactions == 1)
        #expect(Set(loaded.rows.map(\.row.id)) == ["t1", "t2"])
        #expect(loaded.meta[Meta.cursor(WS)] == "2")
        await p.close()
    }

    @Test func aBatchThatNeverWritesDropsTheCursorAndNoLaterBatchWritesOneUntilABootstrap() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let p = open(timer: timer)
        p.queue(.putEntity(kind: .task, row: .task(task("t0")), rev: 1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        p.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        p.queue(.putMeta(key: Meta.clientID, value: "c"))
        await p.flush()
        #expect(try await p.load(workspaceID: WS).meta[Meta.cursor(WS)] == "1")

        p.setWriteFault(.every)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 2))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "2"))
        for _ in 0..<SqlitePersistence.maxAttempts { // every retry fails
            timer.advance(by: 60_000)
            _ = try await p.load(workspaceID: WS)
        }
        p.setWriteFault(.none)
        // Dropped: the next start must bootstrap, not trust a cursor ahead of the rows.
        #expect(try await p.load(workspaceID: WS).meta == [Meta.clientID: "c"])

        // A later batch commits its rows but never its cursor ...
        p.queue(.putEntity(kind: .task, row: .task(task("t3")), rev: 3))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "3"))
        p.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        p.queue(.putMeta(key: "other", value: "kept"))
        await p.flush()
        #expect(try await p.load(workspaceID: WS).meta == [Meta.clientID: "c", "other": "kept"])

        // ... until a bootstrap replaces every row.
        p.queue(.replaceWorkspace(workspaceID: WS, rows: [.task(task("t9"))], cursor: 9))
        p.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "10"))
        await p.flush()
        let loaded = try await p.load(workspaceID: WS)
        #expect(loaded.meta[Meta.cursor(WS)] == "10")
        #expect(loaded.meta[Meta.kinds(WS)] == Kind.snapshotShape)
        #expect(Set(loaded.rows.map(\.row.id)) == ["t9"])
        await p.close()
    }

    @Test func aFailedWriteThatIsStillQueuedWhenTheDatabaseClosesDropsTheCursorToo() async throws {
        defer { dir.remove() }
        let p = open(timer: ManualWriteTimer())
        p.queue(.putEntity(kind: .task, row: .task(task("t0")), rev: 1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        await p.flush()
        p.setWriteFault(.every)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 2))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "2"))
        await p.close() // the flush fails and its retry will never run
        let q = open()
        #expect(try await q.load(workspaceID: WS).meta.isEmpty)
        await q.close()
    }

    // MARK: a give-up never drops the outbox (review finding 1)

    /// The reviewer's case: an outbox write in a batch that fails `maxAttempts` times is still written once the disk
    /// works again; the batch's rows and cursor are dropped.
    @Test func aGiveUpKeepsTheOutboxWritesQueuedUntilAWriteSucceeds() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let p = open(timer: timer)
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        await p.flush()
        let m1 = mut("m1", .create, "t1")
        p.setWriteFault(.every)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 2))
        p.queue(.putOutbox(workspaceID: WS, mutation: m1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "2"))
        for _ in 0..<SqlitePersistence.maxAttempts {
            timer.advance(by: 60_000)
            _ = try await p.load(workspaceID: WS)
        }
        #expect(p.queuedOutboxIDs == ["m1"]) // given up on the rows, not on the outbox
        p.setWriteFault(.none)
        p.queue(.putMeta(key: "later", value: "x")) // a later write that succeeds
        await p.flush()
        let loaded = try await p.load(workspaceID: WS)
        #expect(loaded.outbox == [m1])
        #expect(loaded.rows.isEmpty) // the rows were dropped: the server has them
        #expect(loaded.meta == ["later": "x"]) // and the cursor with them: the next start bootstraps
        #expect(p.queuedOutboxIDs.isEmpty)
        await p.close()
    }

    /// After a give-up the outbox writes are retried on their own timer, for as long as it takes, the wait capped; a
    /// delete of an entry stays behind its put.
    @Test func keptOutboxWritesAreRetriedIndefinitelyWithACappedBackoff() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let errors = Errors()
        let p = open(timer: timer, errors: errors)
        _ = try await p.load(workspaceID: WS)
        p.setWriteFault(.every)
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m2", .create, "t2")))
        p.queue(.delOutbox(clientMutID: "m1"))
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        for _ in 0..<(SqlitePersistence.maxAttempts * 4) {
            timer.advance(by: SqlitePersistence.maxRetryMs)
            _ = try await p.load(workspaceID: WS)
        }
        #expect(errors.count == SqlitePersistence.maxAttempts * 4) // one attempt per capped wait: still retrying
        #expect(p.queuedOutboxIDs == ["m1", "m2", "m1"])
        p.setWriteFault(.none)
        timer.advance(by: SqlitePersistence.maxRetryMs) // no flush: the retry timer writes them
        let loaded = try await p.load(workspaceID: WS)
        #expect(loaded.outbox.map(\.clientMutID) == ["m2"])
        #expect(loaded.rows.isEmpty)
        await p.close()
    }

    /// A disk that refuses rows but takes the outbox: after the give-up the outbox writes commit alone at once.
    @Test func afterAGiveUpTheOutboxWritesCommitWhileRowsStillFail() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let p = open(timer: timer)
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        p.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        await p.flush()
        p.setWriteFault(.rows)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 2))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "2"))
        for _ in 0..<(SqlitePersistence.maxAttempts + 1) {
            timer.advance(by: 60_000)
            _ = try await p.load(workspaceID: WS)
        }
        let loaded = try await p.load(workspaceID: WS)
        #expect(loaded.outbox.map(\.clientMutID) == ["m1"])
        #expect(loaded.meta.isEmpty) // the cursor and the kinds are gone: the next start bootstraps
        await p.close()
    }

    /// `close()` with a failed write still queued drops its rows and cursor but writes its outbox entries on their own.
    @Test func closeWithAFailedWriteQueuedStillWritesItsOutboxEntries() async throws {
        defer { dir.remove() }
        let p = open(timer: ManualWriteTimer())
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        await p.flush()
        p.setWriteFault(.rows)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 2))
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "2"))
        await p.close()
        let q = open()
        let loaded = try await q.load(workspaceID: WS)
        #expect(loaded.outbox.map(\.clientMutID) == ["m1"])
        #expect(loaded.rows.isEmpty)
        #expect(loaded.meta.isEmpty)
        await q.close()
    }

    // MARK: one group, one transaction (review finding 5)

    /// A writer that runs while groups are being queued from another thread commits whole groups only: every state on
    /// disk holds a multiple of the group size.
    @Test func aWriterRunningMidEnqueueTakesAWholeGroupOrNone() async throws {
        defer { dir.remove() }
        let p = open(timer: ManualWriteTimer())
        _ = try await p.load(workspaceID: WS)
        let groups = 300
        let size = 7
        let producer = Task.detached {
            for g in 0..<groups {
                p.queue(contentsOf: (0..<size).map { i in
                    let id = String(format: "0190%04x-%04x-7000-8000-000000000000", g, i)
                    return .putOutbox(workspaceID: WS, mutation: mut(id, .update, "t\(g)"))
                })
            }
        }
        var torn: [Int] = []
        var states = 0
        var db: OpaquePointer?
        #expect(sqlite3_open(file, &db) == SQLITE_OK)
        defer { sqlite3_close(db) }
        while true { // the writer races the producer; a second connection sees each committed state
            await p.flush()
            guard let db else { break }
            let n = Int(scalar(db, "SELECT count(*) FROM outbox")) ?? -1
            states += 1
            if n % size != 0 { torn.append(n) }
            if n == groups * size { break }
        }
        await producer.value
        #expect(torn.isEmpty, "a write took part of a group: \(torn) of \(states) states")
        await p.close()
    }

    // MARK: after close (review finding 4)

    @Test func afterCloseNoIOReopensTheDatabase() async throws {
        defer { dir.remove() }
        let p = open()
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .create, "t1")))
        await p.close()
        let error = await #expect(throws: PersistenceClosedError.self) { _ = try await p.load(workspaceID: WS) }
        #expect(error.map(isStoreCorruption) == false)
        await #expect(throws: PersistenceClosedError.self) { try await p.wipe() }
        p.queue(.putOutbox(workspaceID: WS, mutation: mut("m2", .create, "t2"))) // ignored
        await p.flush()
        await p.close()
        #expect(await p.connectionCounts() == (opened: 1, open: 0))
        let q = open()
        #expect(try await q.load(workspaceID: WS).outbox.map(\.clientMutID) == ["m1"]) // the wipe never ran
        await q.close()
    }

    // MARK: crashes (iOS brief)

    /// The outbox comes back in `client_mut_id` order after a restart, whatever order it was written in.
    @Test func theOutboxComesBackInClientMutIDOrderAfterARestart() async throws {
        defer { dir.remove() }
        let ids = (0..<20).map { String(format: "0190%04x-0000-7000-8000-000000000000", $0) }
        let p = open()
        for id in ids.shuffled() { p.queue(.putOutbox(workspaceID: WS, mutation: mut(id, .update, "t1"))) }
        await p.close()
        let q = open()
        let outbox = Outbox()
        outbox.restore(try await q.load(workspaceID: WS).outbox)
        #expect(outbox.all().map(\.clientMutID) == ids)
        await q.close()
    }

    /// A process killed between transactions: what was committed survives, the uncommitted window is lost whole (no
    /// half batch), and the database opens cleanly (WAL recovery). The killed instance is never closed or flushed.
    @Test func aCrashBetweenTransactionsLosesAtMostTheUncommittedWindow() async throws {
        defer { dir.remove() }
        let timer = ManualWriteTimer()
        let crashed = open(timer: timer)
        crashed.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        crashed.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        await crashed.flush() // committed
        crashed.queue(.putEntity(kind: .task, row: .task(task("t2")), rev: 2))
        crashed.queue(.putMeta(key: Meta.cursor(WS), value: "2")) // the window: queued, never written
        // The "crash": the instance is abandoned with its connection open and its window queued.

        let next = open()
        let loaded = try await next.load(workspaceID: WS)
        #expect(Set(loaded.rows.map(\.row.id)) == ["t1"])
        #expect(loaded.meta[Meta.cursor(WS)] == "1") // the cursor matches the rows
        await next.close()
        _ = crashed // kept alive until here, as a process that died would leave its files
    }

    /// A transaction that fails part-way leaves nothing of its batch (the rollback), so the cursor never runs ahead.
    @Test func aTransactionThatFailsPartWayLeavesNothingOfItsBatch() async throws {
        defer { dir.remove() }
        let errors = Errors()
        let p = open(timer: ManualWriteTimer(), errors: errors)
        p.queue(.putEntity(kind: .task, row: .task(task("t1")), rev: 1))
        p.queue(.putMeta(key: Meta.cursor(WS), value: "1"))
        await p.flush()
        // A batch whose last write breaks a constraint after its first writes ran.
        try raw(file) { sqlite3_exec($0, "CREATE TRIGGER no_t9 BEFORE INSERT ON entity WHEN NEW.id = 't9' "
            + "BEGIN SELECT RAISE(ABORT, 'no t9'); END", nil, nil, nil) }
        p.queue(.putMeta(key: Meta.cursor(WS), value: "3"))
        p.queue(.putEntity(kind: .task, row: .task(task("t2")), rev: 2))
        p.queue(.putEntity(kind: .task, row: .task(task("t9")), rev: 3))
        await p.flush()
        #expect(errors.count == 1)
        let loaded = try await p.load(workspaceID: WS)
        #expect(Set(loaded.rows.map(\.row.id)) == ["t1"])
        #expect(loaded.meta[Meta.cursor(WS)] == "1")
        await p.close()
    }
}
