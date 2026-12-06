// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/EngineLifecycleTest.kt: the engine's end of life and its
// network and idle hooks — wipe and close release the database, a changed default network restarts the link,
// awaitIdle waits for the outbox. No web counterpart (mobile additions, Android spec §5.2).
import Foundation
import Testing
@testable import TPSync
import TPProto

@MainActor
private final class Box<T> {
    var value: T?
}

@MainActor
struct EngineLifecycleTests {
    private func stored(_ file: String, _ workspace: String) async throws -> Loaded {
        let p = SqlitePersistence(path: file)
        let loaded = try await p.load(workspaceID: workspace)
        await p.close()
        return loaded
    }

    /// Lets tasks the test started (an `awaitIdle`) run up to their first wait.
    private func settle(_ r: Rig, waiters: Int) async {
        for _ in 0..<1000 where r.engine.idleWaiterCount < waiters { await Task.yield() }
    }

    // MARK: wipe and close (M4)

    @Test func wipeReleasesTheDatabaseAndDropsEveryWorkspacesRowsAndOutbox() async throws {
        let dir = try TempDir("tp-engine")
        defer { dir.remove() }
        let file = dir.file("todopia.db")
        let r = Rig(file: file)
        r.persistence.queue(.putOutbox(workspaceID: "another-workspace", mutation: mut("old", .create, "t9")))
        r.snapshot = snapshot(5, tasks: [task("t1", "a")])
        await r.connect()
        try r.engine.mutate([update("t1", "m1", "b")])
        await r.persistence.flush()
        #expect(await r.persistence.connectionCounts().open == 1)

        try await r.engine.wipe()
        await r.run()

        #expect(await r.persistence.connectionCounts().open == 0) // the connection is closed, not leaked
        let mine = try await stored(file, WS)
        #expect(mine.rows.count + mine.outbox.count + mine.meta.count == 0)
        #expect(try await stored(file, "another-workspace").outbox.isEmpty)
    }

    @Test func closePersistsWhatIsQueuedReleasesTheDatabaseAndIsIdempotent() async throws {
        let dir = try TempDir("tp-engine")
        defer { dir.remove() }
        let file = dir.file("todopia.db")
        let r = Rig(file: file)
        await r.connect()
        try r.engine.mutate([mut("c1", .create, "t1", task("t1", "kept"), ["title", "list_id"])])
        let sockets = r.sockets.sockets.count

        await r.engine.close()
        await r.engine.close()
        await r.run()

        #expect(await r.persistence.connectionCounts().open == 0)
        #expect(try await stored(file, WS).outbox.map(\.clientMutID) == ["c1"]) // flushed before closing
        try r.engine.mutate([update("t1", "m2", "ignored")]) // closed: ignored
        #expect(r.engine.pending == 1)
        #expect(r.engine.status == .offline)
        r.advance(120_000)
        await r.run()
        #expect(r.sockets.sockets.count == sockets) // disconnected for good
    }

    @Test func closeAfterWipeDoesNotReopenTheDatabase() async throws {
        let dir = try TempDir("tp-engine")
        defer { dir.remove() }
        let r = Rig(file: dir.file("todopia.db"))
        await r.connect()
        try await r.engine.wipe()
        await r.engine.close()
        await r.run()
        let counts = await r.persistence.connectionCounts()
        #expect(counts.opened == 1)
        #expect(counts.open == 0)
    }

    /// Review finding 4: an engine closed before (or while) it hydrates never reopens the released database.
    @Test func aHydrateAfterCloseDoesNotReopenTheDatabase() async throws {
        let dir = try TempDir("tp-engine")
        defer { dir.remove() }
        let r = Rig(file: dir.file("todopia.db"))
        await r.engine.close()
        try await r.engine.hydrate()
        #expect(try await r.engine.awaitIdle(timeout: .seconds(1)))
        r.engine.start()
        await r.run()
        #expect(!r.engine.isHydrated)
        let counts = await r.persistence.connectionCounts()
        #expect(counts.opened == 0)
        #expect(counts.open == 0)
        #expect(r.sockets.sockets.isEmpty)
    }

    /// Review finding 3: an engine dropped without `close()` stops its link, and its socket's late events (which keep
    /// the session alive through the listener) are ignored instead of reaching a freed transport.
    @Test func anEngineDroppedWithoutCloseStopsItsLinkAndIgnoresLateSocketEvents() async throws {
        let scheduler = VirtualScheduler()
        let sockets = FakeWebSockets()
        let http = FakeHttp()
        http.handler = { _ in SyncResponse(status: 200, body: snapshot(5).bytes) }
        let persistence = SqlitePersistence(path: ":memory:")
        var engine: Engine? = Engine(
            config: EngineConfig(baseURL: "https://tp.test", workspaceID: WS, userID: USER) { "secret" },
            persistence: persistence,
            network: SyncNetwork(webSockets: sockets, http: http),
            scheduler: scheduler
        )
        engine?.start()
        await engine?.awaitStarting()
        scheduler.runCurrent()
        let s = sockets.last
        s.open()
        scheduler.runCurrent()
        s.receive(serverMessage { $0.helloAck = PbHelloAck.with { $0.protocolVersion = UInt32(protocolVersion) } })
        scheduler.runCurrent()
        weak let released = engine
        engine = nil
        #expect(released == nil)
        #expect(s.closed) // the deinit stopped the link

        s.receive(serverMessage { $0.delta = delta(5, 6, caughtUp: true) }) // late frames, then the close
        s.receive(serverMessage { $0.pong = PbPong() })
        s.drop()
        scheduler.runCurrent()
        scheduler.advance(by: 120_000)
        #expect(sockets.sockets.count == 1) // nothing reconnects
        await persistence.close()
    }

    // MARK: a changed default network (M7)

    @Test func aChangedDefaultNetworkRestartsTheOpenLinkAtOnce() async throws {
        try await engineTest { r in
            let first = await r.connect()
            let n = r.sockets.sockets.count

            r.engine.onNetworkChanged() // Wi-Fi to cellular: no onLost, the old socket is dead
            await r.run()

            #expect(first.closed)
            #expect(r.sockets.sockets.count == n + 1) // reconnected without any backoff
            let second = await r.handshake()
            #expect(r.engine.status == .synced)
            #expect(!second.closed)
            // Not a failure: the next change is again at once, never after a growing backoff.
            r.engine.onNetworkChanged()
            await r.run()
            #expect(r.sockets.sockets.count == n + 2)
        }
    }

    @Test func aChangedNetworkDoesNothingWhileOfflineStoppedOrPausedInTheBackground() async throws {
        try await engineTest { r in
            r.engine.onNetworkChanged() // not started
            await r.run()
            #expect(r.sockets.sockets.isEmpty)

            await r.connect()
            r.engine.onConnectivity(false)
            await r.run()
            let n = r.sockets.sockets.count
            r.engine.onNetworkChanged() // no network at all: onConnectivity(true) will connect
            await r.run()
            #expect(r.sockets.sockets.count == n)
            r.engine.onConnectivity(true)
            await r.run()
            await r.handshake()
            #expect(r.sockets.sockets.count == n + 1)

            r.engine.setForeground(false)
            r.advance(Timing.backgroundPause + 1)
            await r.run()
            #expect(r.engine.status == .offline)
            r.engine.onNetworkChanged() // paused: the radio stays down
            await r.run()
            #expect(r.sockets.sockets.count == n + 1)
        }
    }

    // MARK: awaitIdle

    @Test func awaitIdleWaitsForTheServerToAcknowledgeTheOutboxAndFlushes() async throws {
        let dir = try TempDir("tp-engine")
        defer { dir.remove() }
        let file = dir.file("todopia.db")
        let r = Rig(file: file)
        await r.connect()
        try r.engine.mutate([update("nope", "m1", "x")])
        try r.engine.mutate([update("nope", "m2", "y")])
        let result = Box<Bool>()
        let idle = Task { @MainActor in
            let v = try await r.engine.awaitIdle(timeout: .seconds(30))
            result.value = v
            return v
        }
        await settle(r, waiters: 1)
        await r.run()
        #expect(result.value == nil)
        await r.ack(("m1", 2))
        r.advance(1_000)
        await r.run()
        #expect(result.value == nil) // m2 is still on its way
        await r.ack(("m2", 3))
        #expect(try await idle.value)
        #expect(r.engine.pending == 0)
        #expect(try await stored(file, WS).outbox.isEmpty) // on disk when it returns
        await r.engine.close()
    }

    @Test func awaitIdleHydratesFirstAndReturnsAtOnceWithNothingToDeliver() async throws {
        try await engineTest { r in
            let delivered = try await r.engine.awaitIdle(timeout: .seconds(1))
            #expect(delivered)
            #expect(r.engine.isHydrated)
        }
    }

    @Test func awaitIdleGivesUpAtTheTimeoutAndAtAHalt() async throws {
        try await engineTest { r in
            let s = await r.connect()
            try r.engine.mutate([update("nope", "m1", "x")])
            let slow = Task { @MainActor in try await r.engine.awaitIdle(timeout: .seconds(5)) }
            await settle(r, waiters: 1)
            r.advance(5_001)
            await r.run()
            #expect(try await slow.value == false)
            #expect(r.engine.pending == 1)

            let halted = Task { @MainActor in try await r.engine.awaitIdle(timeout: .seconds(60)) }
            await settle(r, waiters: 1)
            await r.run()
            s.drop(code: 4401) // the session is revoked: delivery is impossible until a new start
            await r.run()
            #expect(r.engine.status == .sessionLost)
            #expect(try await halted.value == false)
            #expect(r.scheduler.nowMs() < 60_000) // returned at the halt, not at the timeout
        }
    }

    /// Swift only: a cancelled caller gets false at once and leaves no waiter behind.
    @Test func awaitIdleOfACancelledTaskReturnsFalse() async throws {
        try await engineTest { r in
            await r.connect()
            try r.engine.mutate([update("nope", "m1", "x")])
            let t = Task { @MainActor in try await r.engine.awaitIdle(timeout: .seconds(600)) }
            await settle(r, waiters: 1)
            t.cancel()
            for _ in 0..<10 { await r.run() }
            #expect(try await t.value == false)
            #expect(r.engine.idleWaiterCount == 0)
        }
    }
}
