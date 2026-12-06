// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/EngineTest.kt (web/src/lib/sync/engine.test.ts,
// engine.trash, engine.settings, engine.change, engine.pending and engine.final: the parts this engine has — no
// archive, no hide hooks, no other tabs).
import Foundation
import SQLite3
import Testing
@testable import TPSync
import TPCore
import TPProto

/// Records how the engine hands its writes over: each `queue(contentsOf:)` call is one group the writer must not split.
// @unchecked Sendable: `groups` is guarded by `lock`; `db` is Sendable.
private final class GroupRecorder: Persistence, @unchecked Sendable {
    private let db: any Persistence
    private let lock = NSLock()
    private var items: [[PersistOp]] = []

    init(_ db: any Persistence) { self.db = db }

    var groups: [[PersistOp]] { lock.withLock { items } }

    func load(workspaceID: String) async throws -> Loaded { try await db.load(workspaceID: workspaceID) }

    func queue(_ op: PersistOp) { queue(contentsOf: [op]) }

    func queue(contentsOf ops: [PersistOp]) {
        lock.withLock { items.append(ops) }
        db.queue(contentsOf: ops)
    }

    func flush() async { await db.flush() }

    func wipe() async throws { try await db.wipe() }

    func close() async { await db.close() }
}

@MainActor
struct EngineTests {
    // MARK: mutate

    /// Review finding 5: one `mutate` call (one command) reaches the persistence as one group, so the writer stores all
    /// of its mutations or none; a delta's rows and cursor are one group too.
    @Test func oneMutateCallIsQueuedAsOneGroupAndSoIsADelta() async throws {
        let scheduler = VirtualScheduler()
        let sockets = FakeWebSockets()
        let http = FakeHttp()
        http.handler = { _ in SyncResponse(status: 200, body: snapshot(5, tasks: [task("t1", "a")]).bytes) }
        let recorder = GroupRecorder(SqlitePersistence(path: ":memory:"))
        let engine = Engine(
            config: EngineConfig(baseURL: "https://tp.test", workspaceID: WS, userID: USER) { "secret" },
            persistence: recorder,
            network: SyncNetwork(webSockets: sockets, http: http),
            scheduler: scheduler
        )
        try await engine.hydrate()
        let before = recorder.groups.count
        try engine.mutate([update("t1", "m1", "b"), update("t1", "m2", "c"), mut("m3", .delete, "t1", batch: "b1")])
        #expect(recorder.groups.count == before + 1)
        #expect(recorder.groups.last?.map(\.isOutboxWrite) == [true, true, true])

        engine.start()
        await engine.awaitStarting()
        scheduler.runCurrent()
        let s = sockets.last
        s.open()
        scheduler.runCurrent()
        s.receive(serverMessage { $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) } })
        scheduler.runCurrent()
        let n = recorder.groups.count
        s.receive(serverMessage {
            $0.delta = delta(5, 7, [change(6, task("t2", "x")), change(7, task("t3", "y"))], caughtUp: true)
        })
        scheduler.runCurrent()
        #expect(recorder.groups.count == n + 1)
        #expect(recorder.groups.last?.count == 3) // two rows and the cursor
        engine.stop()
        scheduler.runCurrent()
        await recorder.close()
    }

    @Test func mutateIsSynchronousTheVisibleStateChangesBeforeAnyDispatch() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            #expect(r.engine.tasks["t1"]?.title == "b")
            #expect(r.engine.pending == 1)
        }
    }

    @Test func programmerErrorsThrowBeforeAnythingApplies() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            try r.engine.mutate([update("t1", "m0", "x")])
            var foreign = update("t1", "m1", "b")
            foreign.externalEvent = PbExternalEvent()
            let bad = [
                update("t1", "", "b"),
                update("", "m1", "b"),
                mut("m1", .unspecified, "t1"),
                mut("m1", .update, "t1", list("t1"), ["name"], entity: .task),
                mut("m1", .update, "t1", entity: .unspecified),
                foreign,
                update("t1", "m0", "dup of the outbox"),
            ]
            for m in bad {
                #expect(throws: MutationError.self) { try r.engine.mutate([update("t1", "ok", "y"), m]) }
            }
            #expect(throws: MutationError.self) {
                try r.engine.mutate([update("t1", "d", "y"), update("t1", "d", "z")])
            }
            #expect(r.engine.tasks["t1"]?.title == "x")
            #expect(r.engine.pending == 1)
        }
    }

    @Test func mutateBeforeHydrateThrowsAndAfterWipeIsIgnored() async throws {
        try await engineTest { r in
            #expect(throws: MutationError.notHydrated) { try r.engine.mutate([update("t1", "m1", "b")]) }
            await r.connect()
            try await r.engine.wipe()
            try r.engine.mutate([update("t1", "m2", "b")])
            #expect(r.engine.pending == 0)
        }
    }

    // MARK: connect

    @Test func firstStartBootstrapsOverHttpThenConnectsWithSinceTheCursor() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(7, lists: [list("l1", "Work")])
            r.engine.start()
            await r.run()
            #expect(r.http.paths() == ["GET /sync/bootstrap"])
            let req = try #require(r.http.requests.first)
            #expect(req.url == "https://tp.test/sync/bootstrap?ws=\(WS)")
            #expect(req.headers["Authorization"] == "Bearer secret")
            #expect(req.headers["X-TP-Protocol"] == String(protocolVersion))
            #expect(!req.headers.keys.contains { $0.lowercased() == "origin" })
            #expect(r.engine.lists["l1"]?.name == "Work")
            let s = r.socket
            #expect(s.url == "wss://tp.test/sync/ws")
            #expect(s.headers["Authorization"] == "Bearer secret")
            #expect(s.headers["X-TP-Protocol"] == String(protocolVersion))
            s.open()
            await r.run()
            let hello = try #require(s.hellos().first)
            #expect(s.hellos().count == 1)
            #expect(hello.protocolVersion == UInt32(protocolVersion))
            #expect(hello.subscriptions.map(\.since) == [7])
            #expect(hello.subscriptions.map(\.workspaceID) == [WS])
            #expect(!hello.clientID.isEmpty)
        }
    }

    @Test func statusGoesOfflineConnectingCatchingUpSyncedAndBackToConnectingOnDrop() async throws {
        try await engineTest { r in
            #expect(r.engine.status == .offline)
            r.engine.start()
            await r.run()
            #expect(r.engine.status == .connecting)
            await r.handshake(caughtUp: false)
            #expect(r.engine.status == .catchingUp) // no quiet-period heuristic: caught_up decides
            await r.delta(1, 1, caughtUp: true) // honoured even when the delta carries nothing new
            #expect(r.engine.status == .synced)
            r.socket.drop()
            await r.run()
            #expect(r.engine.status == .connecting)
        }
    }

    @Test func syncedRequiresAnEmptyOutboxNoAckedAwaitingAndNoPushInFlight() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            #expect(r.engine.status == .synced)
            try r.engine.mutate([update("t1", "m1", "b")])
            #expect(r.engine.status == .catchingUp)
            await r.ack(("m1", 6))
            #expect(r.engine.status == .catchingUp) // acked, its change still to come
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(r.engine.status == .synced)
        }
    }

    // MARK: push

    @Test func anAckRemovesTheOutboxEntryButKeepsTheEffectUntilTheDelta() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            #expect(r.pushed() == [["m1"]])
            await r.ack(("m1", 6))
            #expect(r.engine.pending == 0)
            await r.engine.flush()
            #expect(try await r.persistence.load(workspaceID: WS).outbox.isEmpty)
            #expect(r.engine.tasks["t1"]?.title == "b")
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(r.engine.tasks["t1"]?.title == "b")
            #expect(r.engine.syncState.ackedCount == 0)
        }
    }

    @Test func aRemoteChangeRebasesUnderAPendingEdit() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            var remote = task("t1", "a")
            remote.priority = 3
            await r.delta(5, 6, change(6, remote))
            #expect(r.engine.tasks["t1"]?.title == "b") // the pending title survives
            #expect(r.engine.tasks["t1"]?.priority == 3) // the remote priority shows
        }
    }

    @Test func ackFirstThenADeltaWithAnotherTitleTheServerWinsOnceTheCursorPasses() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.ack(("m1", 7))
            await r.delta(5, 6, change(6, task("t1", "c"))) // another device, before our change
            #expect(r.engine.tasks["t1"]?.title == "b")
            await r.delta(6, 8, change(7, task("t1", "b"), clientMutID: "m1"), change(8, task("t1", "z")))
            #expect(r.engine.tasks["t1"]?.title == "z")
        }
    }

    @Test func theAuthorsOwnChangeUnmasksAServerNormalizedRowBeforeTheAck() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "  b  ")])
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(r.engine.tasks["t1"]?.title == "b")
            #expect(r.engine.pending == 1) // in the outbox until its Ack
            await r.ack(("m1", 6))
            #expect(r.engine.tasks["t1"]?.title == "b")
        }
    }

    @Test func unmaskingFollowsOnlyTheMutationsOwnEntity() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a"), task("t2", "x")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            // A cascade row carries the mutation's id too; it must not unmask t1.
            await r.delta(5, 6, change(6, task("t2", "y"), clientMutID: "m1"))
            await r.delta(6, 7, change(7, task("t1", "remote")))
            #expect(r.engine.tasks["t1"]?.title == "b")
        }
    }

    @Test func aRejectRollsBackRemovesTheEntryAndIsReportedBeforeTheChange() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            var events: [String] = []
            let a = r.engine.addRejectListener { [unowned r] in
                events.append("reject \($0.code) title=\(r.engine.tasks["t1"]?.title ?? "") pending=\(r.engine.pending)")
            }
            let b = r.engine.addListener { events.append("change \($0[.task].sorted())") }
            try r.engine.mutate([update("t1", "m1", "b")])
            events = []
            await r.reject("m1", .deleted)
            #expect(events == ["reject deleted title=a pending=0", "change [\"t1\"]"])
            #expect(r.rejects.map(\.mutation.clientMutID) == ["m1"])
            await r.engine.flush()
            #expect(try await r.persistence.load(workspaceID: WS).outbox.isEmpty)
            a.cancel()
            b.cancel()
        }
    }

    @Test func aCancelledListenerIsNotCalled() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            var calls = 0
            r.engine.addRejectListener { _ in calls += 1 }.cancel()
            r.engine.addListener { _ in calls += 1 }.cancel()
            r.engine.addSyncListener { _ in calls += 1 }.cancel()
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.reject("m1", .invalid)
            #expect(calls == 0)
        }
    }

    @Test func batchesHoldAtMost100MutationsKeepOrderAndOneIsInFlight() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            let ids = (1...250).map { String(format: "m%03d", $0) }
            try r.engine.mutate(ids.map { update("t1", $0, $0) })
            #expect(r.pushed() == [Array(ids[0..<100])])
            await r.ack(ids[0..<100].map { ($0, 0) })
            await r.ack(ids[100..<200].map { ($0, 0) })
            #expect(r.pushed() == [Array(ids[0..<100]), Array(ids[100..<200]), Array(ids[200...])])
        }
    }

    @Test func batchesSplitBySizeAndAnOversizedMutationGoesAlone() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            let big = String(repeating: "x", count: 400_000)
            try r.engine.mutate((1...3).map {
                mut("m\($0)", .update, "t1", PbTask.with { $0.descriptionMd = big }, ["description_md"])
            })
            await r.ack(("m1", 0), ("m2", 0))
            #expect(r.pushed() == [["m1", "m2"], ["m3"]])
            #expect(r.socket.pushes().allSatisfy { $0.bytes.count < maxPushBytes })
            await r.ack(("m3", 0))
            let huge = String(repeating: "y", count: 1_200_000)
            try r.engine.mutate([mut("huge", .update, "t1", PbTask.with { $0.descriptionMd = huge }, ["description_md"])])
            #expect(r.pushed().last == ["huge"])
        }
    }

    @Test func pendingMutationsAreSentWhenTheLinkOpensAndResentAfterAReconnect() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            r.engine.start()
            await r.run()
            try r.engine.mutate([update("t1", "m1", "b")]) // offline: nothing to send on
            await r.handshake()
            #expect(r.pushed() == [["m1"]])
            let first = r.socket
            first.drop()
            await r.run()
            r.advance(1_000)
            await r.run()
            #expect(r.socket !== first)
            await r.handshake()
            #expect(r.pushed() == [["m1"]]) // the same id: the server dedupes
        }
    }

    // MARK: deltas

    @Test func aPurgeChangeRemovesTheRowAndTheCursorIsPersisted() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            await r.delta(5, 6, change(6, nil, id: "t1", kind: .task))
            #expect(r.engine.tasks["t1"] == nil)
            await r.engine.flush()
            let loaded = try await r.persistence.load(workspaceID: WS)
            #expect(loaded.meta[Meta.cursor(WS)] == "6")
            #expect(!loaded.rows.contains { $0.kind == .task })
        }
    }

    @Test func staleDuplicateAndOverlappingDeltasApplyOnlyWhatIsNew() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            await r.delta(5, 6, change(6, task("t1", "b")))
            await r.delta(5, 6, change(6, task("t1", "dup")))
            await r.delta(4, 5, change(5, task("t1", "stale")))
            #expect(r.engine.tasks["t1"]?.title == "b")
            await r.delta(5, 7, change(6, task("t1", "old")), change(7, task("t2", "new")))
            #expect(r.engine.tasks["t1"]?.title == "b")
            #expect(r.engine.tasks["t2"]?.title == "new")
        }
    }

    @Test func aGapDropsTheLinkAndReconnectsFromTheCursor() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5)
            await r.connect()
            let first = r.socket
            await r.delta(9, 10, change(10, task("t1", "x")))
            #expect(r.engine.tasks["t1"] == nil)
            #expect(first.closed)
            await r.run()
            #expect(r.socket === first) // after the backoff (review finding 7), not at once
            r.advance(750) // attempt 0: at most 500 ms · 1.5
            await r.run()
            #expect(r.socket !== first)
            r.socket.open()
            await r.run()
            #expect(r.socket.hellos().map { $0.subscriptions.map(\.since) } == [[5]])
        }
    }

    @Test func deltasOfAnotherWorkspaceAreIgnored() async throws {
        try await engineTest { r in
            await r.connect()
            r.socket.receive(serverMessage { $0.delta = delta(1, 2, [change(2, task("t1"))], ws: "other") })
            await r.run()
            #expect(r.engine.tasks["t1"] == nil)
        }
    }

    @Test func unknownKindsAndMismatchedArmsAreSkipped() async throws {
        try await engineTest { r in
            await r.connect()
            var unknown = change(2, task("t1"))
            unknown.entity = .unspecified
            var mismatched = change(3, task("t2"))
            mismatched.entity = .list
            var external = change(4, task("t3"))
            external.entity = .externalEvent
            var foreignArm = change(5, task("t4"))
            foreignArm.externalEvent = PbExternalEvent() // a TASK change carrying another kind's row: not a purge
            await r.delta(1, 3, unknown, mismatched)
            #expect(r.engine.tasks.isEmpty && r.engine.lists.isEmpty)
            await r.delta(3, 4, change(4, task("t4")))
            await r.delta(4, 6, external, foreignArm)
            #expect(Array(r.engine.tasks.keys) == ["t4"]) // the malformed change left t4 alone
        }
    }

    // MARK: reset

    @Test func resetRequiredRebootstrapsWholesaleKeepsTheOutboxAndResends() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a"), task("gone", "g")])
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            r.snapshot = snapshot(3, tasks: [task("t1", "server")])
            r.socket.receive(serverMessage { $0.resetRequired = PbResetRequired.with { $0.workspaceID = WS } })
            await r.run()
            #expect(r.http.paths().filter { $0 == "GET /sync/bootstrap" }.count == 2)
            #expect(r.engine.tasks["gone"] == nil)
            #expect(r.engine.tasks["t1"]?.title == "b")
            await r.handshake()
            #expect(r.socket.hellos().map { $0.subscriptions.map(\.since) } == [[3]]) // moved backwards
            #expect(r.pushed() == [["m1"]])
            await r.engine.flush()
            let stored = try await r.persistence.load(workspaceID: WS)
            #expect(Set(stored.rows.map(\.row.id)) == ["t1"])
            #expect(stored.meta[Meta.cursor(WS)] == "3")
        }
    }

    @Test func aBootstrapReplaceDropsARowShownOnlyByAnAckedCreateTheServerNoLongerHas() async throws {
        // Found by the Kotlin convergence test: the web's #applySnapshot leaves such a row on screen.
        try await engineTest { r in
            r.snapshot = snapshot(5)
            await r.connect()
            try r.engine.mutate([mut("m1", .create, "t1", task("t1", "new"), ["title", "list_id"])])
            await r.ack(("m1", 6)) // acked, its change still to come; meanwhile it was purged elsewhere
            r.snapshot = snapshot(9)
            r.socket.receive(serverMessage { $0.resetRequired = PbResetRequired.with { $0.workspaceID = WS } })
            await r.run()
            #expect(r.engine.tasks["t1"] == nil)
        }
    }

    // MARK: restart

    @Test func aRestartRendersFromSqliteBeforeConnectingAndResendsTheOutboxInOrder() async throws {
        let dir = try TempDir("tp-restart")
        defer { dir.remove() }
        let file = dir.file("tp.db")
        let first = Ids.uuidv7(nowMs: 3_000_000_000_000)
        let second = Ids.uuidv7(nowMs: 3_000_000_000_001)
        // Written by a clock far ahead (literal: this process's generator never made it, so the floor is what orders
        // the next id after it).
        let later = "03a35294-4000-7000-8000-000000000001"
        let ids = [first, second, later]

        let a = Rig(file: file)
        a.snapshot = snapshot(5, tasks: [task("t1", "a")])
        a.engine.start()
        await a.run()
        try a.engine.mutate([update("t1", ids[1], "b"), update("t1", ids[0], "c")]) // stamped out of order
        try a.engine.mutate([update("t1", later, "d")])
        a.engine.stop()
        await a.run()
        await a.persistence.close()

        let b = Rig(file: file)
        try await b.engine.hydrate()
        #expect(b.engine.tasks["t1"]?.title == "d") // rendered before any network
        #expect(b.engine.pending == 3)
        #expect(Ids.uuidv7() > later) // the generator is floored to the newest restored id
        b.engine.start()
        await b.run()
        #expect(b.http.requests.isEmpty) // cursor and kind set stored: no bootstrap
        await b.handshake()
        #expect(b.socket.hellos().map { $0.subscriptions.map(\.since) } == [[5]])
        #expect(b.pushed() == [ids]) // ordered by client_mut_id
        b.engine.stop()
        await b.run()
        await b.persistence.close()
    }

    @Test func aStoredKindSetThatDiffersForcesABootstrap() async throws {
        let dir = try TempDir("tp-kinds")
        defer { dir.remove() }
        let file = dir.file("tp.db")
        let a = Rig(file: file)
        a.persistence.queue(.putMeta(key: Meta.cursor(WS), value: "4"))
        a.persistence.queue(.putMeta(key: Meta.kinds(WS), value: "list,tag,task,task_tag"))
        await a.persistence.close()
        let b = Rig(file: file)
        b.snapshot = snapshot(9)
        b.engine.start()
        await b.run()
        #expect(b.http.paths() == ["GET /sync/bootstrap"])
        await b.engine.flush()
        #expect(try await b.persistence.load(workspaceID: WS).meta[Meta.kinds(WS)] == Kind.snapshotShape)
        #expect(Kind.snapshotShape == "attachment,list,tag,task,task_tag,user_settings+trash")
        b.engine.stop()
        await b.run()
        await b.persistence.close()
    }

    /// Review finding 2: a stored row that does not decode costs a bootstrap, not the store; the outbox survives.
    @Test func aStoredRowThatDoesNotDecodeHydratesTheRestAndBootstraps() async throws {
        let dir = try TempDir("tp-badrow")
        defer { dir.remove() }
        let file = dir.file("tp.db")
        let a = Rig(file: file)
        a.persistence.queue(.putEntity(kind: .task, row: .task(task("t1", "kept")), rev: 3))
        a.persistence.queue(.putOutbox(workspaceID: WS, mutation: update("t1", "m1", "edited")))
        a.persistence.queue(.putMeta(key: Meta.cursor(WS), value: "4"))
        a.persistence.queue(.putMeta(key: Meta.kinds(WS), value: Kind.snapshotShape))
        await a.persistence.close()
        var db: OpaquePointer?
        #expect(sqlite3_open(file, &db) == SQLITE_OK)
        sqlite3_exec(db, "INSERT INTO entity VALUES (2, 'bad', x'ffffffff', 1)", nil, nil, nil)
        sqlite3_close(db)

        let b = Rig(file: file)
        b.snapshot = snapshot(9, tasks: [task("t1", "kept")])
        try await b.engine.hydrate()
        #expect(b.engine.tasks["t1"]?.title == "edited") // the readable rows and the outbox are there at once
        b.engine.start()
        await b.run()
        #expect(b.http.paths() == ["GET /sync/bootstrap"]) // the stored cursor is not trusted
        #expect(b.engine.pending == 1)
        b.engine.stop()
        await b.run()
        await b.persistence.close()
    }

    // MARK: trash batches (ADR 0016)

    @Test func aBatchRestoreRestoresEveryConfirmedRowOfTheBatchAndARejectRollsItBack() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(
                5,
                lists: [trashed(list("l1"), "b1")],
                tasks: [trashed(task("t1", listID: "l1"), "b1"), trashed(task("t2"), "b2")]
            )
            await r.connect()
            r.changes = []
            try r.engine.mutate([mut("m1", .restore, "l1", batch: "b1", entity: .list)])
            #expect(r.engine.lists["l1"]?.hasDeletedAt == false)
            #expect(r.engine.tasks["t1"]?.hasDeletedAt == false)
            #expect(r.engine.tasks["t2"]?.hasDeletedAt == true) // another batch
            #expect(r.changes.count == 1) // one change batch
            await r.reject("m1", .deleted)
            #expect(r.engine.lists["l1"]?.hasDeletedAt == true)
            #expect(r.engine.tasks["t1"]?.hasDeletedAt == true)
        }
    }

    @Test func aRowThatJoinsTheBatchByADeltaIsRestoredWithIt() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, lists: [trashed(list("l1"), "b1")], tasks: [task("t1", listID: "l1")])
            await r.connect()
            try r.engine.mutate([mut("m1", .restore, "l1", batch: "b1", entity: .list)])
            await r.delta(5, 6, change(6, trashed(task("t1", listID: "l1"), "b1")))
            #expect(r.engine.tasks["t1"]?.hasDeletedAt == false)
        }
    }

    @Test func anAckedBatchRestoreSplitOverTwoPagesKeepsMaskingUntilTheCursorReachesItsAck() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(
                5,
                lists: [trashed(list("l1"), "b1")],
                tasks: [trashed(task("t1", listID: "l1"), "b1")]
            )
            await r.connect()
            try r.engine.mutate([mut("m1", .restore, "l1", batch: "b1", entity: .list)])
            await r.ack(("m1", 7))
            await r.delta(5, 6, change(6, list("l1"), op: .restore, clientMutID: "m1"))
            #expect(r.engine.tasks["t1"]?.hasDeletedAt == false) // its row arrives on the next page
            await r.delta(6, 7, change(7, task("t1", listID: "l1"), op: .restore, clientMutID: "m1"))
            #expect(r.engine.tasks["t1"]?.hasDeletedAt == false)
            #expect(r.engine.syncState.ackedCount == 0)
        }
    }

    @Test func aBatchPurgeHidesTheBatchAtOnceAndARejectBringsItBack() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(
                5,
                lists: [trashed(list("l1"), "b1")],
                tasks: [trashed(task("t1", listID: "l1"), "b1"), task("t2")]
            )
            await r.connect()
            try r.engine.mutate([mut("m1", .purge, "l1", batch: "b1", entity: .list)])
            #expect(r.engine.lists["l1"] == nil)
            #expect(r.engine.tasks["t1"] == nil)
            #expect(r.engine.tasks["t2"] != nil)
            await r.reject("m1", .notFound)
            #expect(r.engine.lists["l1"] != nil)
            #expect(r.engine.tasks["t1"] != nil)
        }
    }

    @Test func aPerRowPurgeRemovesOnlyItsRow() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [trashed(task("t1"), "b1"), trashed(task("t2"), "b1")])
            await r.connect()
            try r.engine.mutate([mut("m1", .purge, "t1")])
            #expect(r.engine.tasks["t1"] == nil)
            #expect(r.engine.tasks["t2"] != nil)
        }
    }

    @Test func batchOpsOfARestoredOutboxOverlayTheirBatchesAtHydrate() async throws {
        let dir = try TempDir("tp-batch")
        defer { dir.remove() }
        let file = dir.file("tp.db")
        let a = Rig(file: file)
        a.persistence.queue(.putEntity(kind: .task, row: .task(trashed(task("t1"), "b1")), rev: 3))
        a.persistence.queue(.putEntity(kind: .task, row: .task(trashed(task("t2"), "b1")), rev: 3))
        a.persistence.queue(.putEntity(kind: .task, row: .task(trashed(task("t3"), "b2")), rev: 3))
        a.persistence.queue(.putEntity(kind: .task, row: .task(trashed(task("t4"), "b2")), rev: 3))
        a.persistence.queue(.putOutbox(workspaceID: WS, mutation: mut("m1", .restore, "t1", batch: "b1")))
        a.persistence.queue(.putOutbox(workspaceID: WS, mutation: mut("m2", .purge, "t3", batch: "b2")))
        await a.persistence.close()
        let b = Rig(file: file)
        try await b.engine.hydrate()
        #expect(b.engine.tasks["t2"]?.hasDeletedAt == false)
        #expect(b.engine.tasks["t2"] != nil)
        #expect(b.engine.tasks["t4"] == nil)
        await b.persistence.close()
    }

    // MARK: settings

    @Test func settingsIsTheSignedInUsersRowAndAnUpdateShowsAtOnce() async throws {
        try await engineTest { r in
            var mine = settings("s1")
            mine.weekStart = 0
            mine.motto = "m"
            r.snapshot = snapshot(5, settings: [settings("s0", userID: "someone-else"), mine])
            await r.connect()
            #expect(r.engine.settings?.id == "s1")
            try r.engine.mutate([mut("m1", .update, "s1", PbUserSettings.with {
                $0.titleCase = true
                $0.motto = "ignored"
            }, ["title_case"])])
            #expect(r.engine.settings?.titleCase == true)
            #expect(r.engine.settings?.motto == "m")
            #expect(r.socket.pushes().flatMap(\.mutations).map(\.entity) == [.userSettings])
            await r.reject("m1", .invalid)
            #expect(r.engine.settings?.titleCase == false)
            var next = settings("s1")
            next.weekStart = 1
            await r.delta(5, 6, change(6, next))
            #expect(r.engine.settings?.weekStart == 1)
        }
    }

    // MARK: change reports, revisions, pending

    @Test func aLocalMutateIsReportedOnceWithItsIdsAndBumpsOnlyItsKindsRevision() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")], tags: [tag("g1")])
            await r.connect()
            r.changes = []
            let tasks = r.engine.revision(.task)
            let tags = r.engine.revision(.tag)
            try r.engine.mutate([update("t1", "m1", "b"), update("t1", "m2", "c")])
            #expect(r.changes == [StoreChange(ids: [.task: ["t1"]])])
            #expect(r.engine.revision(.task) == tasks + 1)
            #expect(r.engine.revision(.tag) == tags)
        }
    }

    @Test func aNoOpRecomputeIsNotReported() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await r.connect()
            r.changes = []
            try r.engine.mutate([update("t1", "m1", "a")])
            #expect(r.changes.isEmpty)
        }
    }

    @Test func theHydrateAndTheFirstBootstrapReportEveryRowTheyCreate() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, lists: [list("l1")], tasks: [task("t1"), task("t2")])
            await r.connect()
            #expect(Set(r.changes.flatMap { $0[.task] }) == ["t1", "t2"])
            #expect(Set(r.changes.flatMap { $0[.list] }) == ["l1"])
        }
    }

    @Test func isConfirmedFollowsTheServer() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1")])
            await r.connect()
            #expect(r.engine.isConfirmed(.task, "t1"))
            try r.engine.mutate([mut("m1", .create, "t2", task("t2"), ["title", "list_id"])])
            #expect(!r.engine.isConfirmed(.task, "t2"))
            await r.ack(("m1", 6))
            #expect(r.engine.isConfirmed(.task, "t2"))
            #expect(!r.engine.isConfirmed(.task, "nope"))
        }
    }

    @Test func wipeDropsEveryRowAndTheOutboxInMemoryAndOnDisk() async throws {
        let dir = try TempDir("tp-wipe")
        defer { dir.remove() }
        let r = Rig(file: dir.file("tp.db"))
        r.snapshot = snapshot(5, tasks: [task("t1", "a")])
        await r.connect()
        try r.engine.mutate([update("t1", "m1", "b")])
        r.changes = []
        try await r.engine.wipe()
        #expect(r.engine.tasks.isEmpty)
        #expect(r.engine.pending == 0)
        #expect(r.engine.status == .offline)
        #expect(r.changes.map { $0[.task] } == [["t1"]])
        let stored = try await SqlitePersistence(path: dir.file("tp.db")).load(workspaceID: WS)
        #expect(stored.rows.count + stored.outbox.count + stored.meta.count == 0)
        let sockets = r.sockets.sockets.count
        r.advance(120_000)
        await r.run()
        #expect(r.sockets.sockets.count == sockets) // disconnected for good
    }

    /// Swift only: `status` and `pending` are reported to sync listeners when either changes.
    @Test func syncListenersHearStatusAndPendingChanges() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            var seen: [String] = []
            let token = r.engine.addSyncListener { [unowned r] s in seen.append("\(s) \(r.engine.pending)") }
            await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.ack(("m1", 6))
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(seen.first == "connecting 0")
            #expect(seen.contains("catchingUp 1"))
            #expect(seen.last == "synced 0")
            token.cancel()
        }
    }
}
