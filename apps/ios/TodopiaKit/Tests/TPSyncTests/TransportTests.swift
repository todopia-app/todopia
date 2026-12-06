// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/TransportTest.kt (the transport cases of
// web/src/lib/sync/engine.test.ts — "reconnect", "HTTP fallback", "auth" — and engine.final "WebSocket close reasons"),
// on virtual time, plus the mobile background pause and connectivity.
import Foundation
import Network
import Testing
@testable import TPSync
import TPProto

private let pong = serverMessage { $0.pong = PbPong() }

@MainActor
struct TransportTests {
    @Test func theBackoffScheduleStaysInItsBounds() {
        var rng = SeededRandom(3)
        for _ in 0..<200 {
            for n in 0...30 {
                let d = backoffDelay(n) { rng.double() }
                let base = min(30_000.0, 500.0 * pow(2.0, Double(min(n, 20))))
                #expect(d >= Int64(base * 0.5) && d <= Int64(base * 1.5), "n=\(n) d=\(d)")
            }
        }
        var one = SeededRandom(1)
        #expect(backoffDelay(-1) { one.double() } <= 750)
    }

    @Test func theHeartbeatSendsAPingEvery25Seconds() async throws {
        try await engineTest { r in
            let s = await r.connect()
            r.advance(Timing.ping - 1)
            await r.run()
            #expect(s.pings() == 0)
            r.advance(1)
            await r.run()
            #expect(s.pings() == 1)
            s.receive(pong)
            r.advance(Timing.ping)
            await r.run()
            #expect(s.pings() == 2)
            #expect(!s.closed)
        }
    }

    @Test func aLinkWithoutAnyFrameFor60SecondsIsDeadAndReconnected() async throws {
        try await engineTest { r in
            let s = await r.connect()
            r.advance(Timing.deadAfter + Timing.ping)
            await r.run()
            #expect(s.closed)
            r.advance(1_000)
            await r.run()
            #expect(r.socket !== s)
        }
    }

    @Test func aSocketThatNeverAnswersTheHelloIsAbandonedAfterTheConnectTimeout() async throws {
        try await engineTest { r in
            r.engine.start()
            await r.run()
            let s = r.socket
            s.open()
            await r.run()
            r.advance(Timing.connectTimeout - 1)
            await r.run()
            #expect(!s.closed)
            r.advance(1)
            await r.run()
            #expect(s.closed)
        }
    }

    @Test func aPushWithoutAResultFor60SecondsReconnectsAndResends() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            let s = await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            s.receive(pong) // frames keep coming: not a dead link
            r.advance(Timing.pushTimeout)
            await r.run()
            #expect(s.closed)
            r.advance(1_000)
            await r.run()
            await r.handshake()
            #expect(r.pushed() == [["m1"]])
        }
    }

    @Test func retriesAfterAShortBackoffThatGrowsAndResetsOnlyAfterCatchUpAndTenStableSeconds() async throws {
        try await engineTest { r in
            r.engine.start()
            await r.run()
            r.socket.fail()
            await r.run()
            #expect(r.sockets.sockets.count == 1)
            r.advance(750) // attempt 0: at most 500 ms · 1.5
            await r.run()
            #expect(r.sockets.sockets.count == 2)
            r.socket.fail()
            await r.run()
            r.advance(249) // attempt 1: at least 1 s · 0.5
            await r.run()
            #expect(r.sockets.sockets.count == 2)
            r.advance(1_500)
            await r.run()
            #expect(r.sockets.sockets.count == 3)
            // Caught up and stable for 10 s: the next drop retries on the shortest delay again.
            await r.handshake()
            r.advance(Timing.stableAfter)
            await r.run()
            r.socket.drop()
            await r.run()
            r.advance(750)
            await r.run()
            #expect(r.sockets.sockets.count == 4)
        }
    }

    @Test func aCaughtUpLinkThatDiesBeforeTenSecondsStillCountsAsAFailure() async throws {
        try await engineTest { r in
            r.engine.start()
            await r.run()
            for _ in 0..<Timing.fallbackAfter {
                await r.handshake()
                r.advance(Timing.stableAfter - 1)
                await r.run()
                r.socket.drop()
                await r.run()
                r.advance(3_500) // the backoff, not the connect timeout of the next socket
                await r.run()
            }
            // Three young deaths: the HTTP fallback polls instead of opening a socket.
            #expect(r.http.paths().contains("GET /sync/pull"))
        }
    }

    /// Three failed sockets, each followed by its backoff: the engine is in the HTTP fallback.
    private func reachFallback(_ r: Rig) async {
        r.engine.start()
        await r.run()
        for _ in 0..<Timing.fallbackAfter {
            r.socket.fail()
            await r.run()
            r.advance(40_000)
            await r.run()
        }
    }

    @Test func afterThreeWebSocketFailuresTheFallbackPollsEvery5SecondsAndPushesByPost() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await reachFallback(r)
            let sockets = r.sockets.sockets.count
            let pulls = { r.http.paths().filter { $0 == "GET /sync/pull" }.count }
            let before = pulls()
            #expect(before >= 1)
            r.advance(Timing.poll)
            await r.run()
            #expect(pulls() == before + 1)
            #expect(r.engine.status == .synced)
            var pushed: PbPush?
            r.push = { body in
                guard let p = try? PbPush(serializedBytes: body) else { return SyncResponse(status: 400, body: Data()) }
                pushed = p
                let result = PbPushResult.with {
                    $0.results = p.mutations.map { m in
                        PbMutationResult.with {
                            $0.clientMutID = m.clientMutID
                            $0.ack = PbAck.with { $0.syncID = 6 }
                        }
                    }
                }
                return SyncResponse(status: 200, body: result.bytes)
            }
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.run()
            #expect(pushed?.mutations.map(\.clientMutID) == ["m1"])
            let post = try #require(r.http.requests.last { $0.url.contains("/sync/push") })
            #expect(post.headers["Content-Type"] == "application/x-protobuf")
            #expect(post.headers["Authorization"] == "Bearer secret")
            #expect(post.headers["X-TP-Protocol"] == String(protocolVersion))
            r.pull = { since in
                let changes = since < 6 ? [change(6, task("t1", "b"), clientMutID: "m1")] : []
                return SyncResponse(status: 200, body: PbPullResponse.with {
                    $0.changes = changes
                    $0.toSyncID = max(since, 6)
                }.bytes)
            }
            r.advance(Timing.poll)
            await r.run()
            #expect(r.engine.status == .synced)
            #expect(r.engine.tasks["t1"]?.title == "b")
            #expect(r.sockets.sockets.count == sockets) // no socket while polling
            r.advance(Timing.wsRetryInFallback)
            await r.run()
            #expect(r.sockets.sockets.count == sockets + 1) // one WebSocket retry a minute (abandoned if it hangs)
            r.socket.fail()
            await r.run()
            let polls = pulls()
            await r.run()
            r.advance(Timing.poll)
            await r.run()
            #expect(pulls() > polls) // a failed retry goes straight back to polling
        }
    }

    @Test func hasMorePullsContinueAtOnce() async throws {
        try await engineTest { r in
            await reachFallback(r)
            r.pull = { since in
                if since < 3 {
                    return SyncResponse(status: 200, body: PbPullResponse.with {
                        $0.changes = [change(since + 1, task("t\(since)"))]
                        $0.toSyncID = since + 1
                        $0.hasMore_p = true
                    }.bytes)
                }
                return SyncResponse(status: 200, body: PbPullResponse.with { $0.toSyncID = since }.bytes)
            }
            r.advance(Timing.poll)
            await r.run()
            #expect(Set(r.engine.tasks.keys) == ["t1", "t2"])
        }
    }

    @Test func a409FromPullRebootstraps() async throws {
        try await engineTest { r in
            await reachFallback(r)
            r.pull = { _ in SyncResponse(status: 409, body: PbResetRequired.with { $0.workspaceID = WS }.bytes) }
            r.snapshot = snapshot(9, tasks: [task("fresh")])
            r.advance(Timing.poll)
            await r.run()
            #expect(r.http.paths().filter { $0 == "GET /sync/bootstrap" }.count >= 2)
            #expect(r.engine.tasks["fresh"] != nil)
        }
    }

    @Test func repeatedResetRequiredBacksOffInsteadOfSpinning() async throws {
        try await engineTest { r in
            let reset = serverMessage { $0.resetRequired = PbResetRequired.with { $0.workspaceID = WS } }
            r.engine.start()
            await r.run()
            for _ in 0..<4 {
                r.socket.open()
                await r.run()
                r.socket.receive(reset)
                await r.run()
                r.advance(4_000) // the reset backoff so far (never the connect timeout: that would be a failure)
                await r.run()
            }
            let n = r.sockets.sockets.count
            r.socket.open()
            await r.run()
            r.socket.receive(reset)
            await r.run()
            #expect(r.sockets.sockets.count == n) // the third reset in a row waits
        }
    }

    /// Review finding 7: a server that keeps answering with gaps backs the link off like failures do; a link that
    /// stays stable resets it, so a rare gap reconnects within a second.
    @Test func repeatedDeltaGapsBackOffAndAStableLinkResetsTheBackoff() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5)
            r.engine.start()
            await r.run()
            var waits: [Int64] = []
            for _ in 0..<5 {
                await r.handshake(caughtUp: false)
                let s = r.socket
                await r.delta(9, 10, change(10, task("t1", "x"))) // a gap
                #expect(s.closed)
                var waited: Int64 = 0
                while r.socket === s, waited < 60_000 {
                    r.advance(100)
                    await r.run()
                    waited += 100
                }
                waits.append(waited)
            }
            #expect(waits[0] <= 800) // backoffDelay(0) ≤ 750 ms
            #expect(waits[3] >= 2_000) // backoffDelay(3) ≥ 4 s · 0.5: no reconnect loop
            #expect(waits[4] >= 4_000) // and growing
            // Caught up and stable for 10 s: the next gap retries on the shortest delay again.
            await r.handshake()
            r.advance(Timing.stableAfter)
            await r.run()
            let s = r.socket
            await r.delta(9, 10, change(10, task("t1", "x")))
            r.advance(750)
            await r.run()
            #expect(r.socket !== s)
        }
    }

    @Test func aPushResultWithoutAVerdictCountsAsAFailureWithBackoff() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            let s = await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            s.receive(serverMessage {
                $0.pushResult = PbPushResult.with { $0.results = [PbMutationResult.with { $0.clientMutID = "m1" }] }
            })
            await r.run()
            #expect(s.closed)
            #expect(r.engine.pending == 1)
            #expect(s.pushes().count == 1) // no tight resend loop
        }
    }

    // MARK: halts

    @Test func upgradeRequiredHaltsUntilStart() async throws {
        try await engineTest { r in
            let s = await r.connect()
            s.receive(serverMessage { $0.upgradeRequired = PbUpgradeRequired.with { $0.minProtocolVersion = 7 } })
            await r.run()
            #expect(r.engine.status == .upgradeRequired(minProtocolVersion: 7))
            let n = r.sockets.sockets.count
            r.advance(600_000)
            await r.run()
            #expect(r.sockets.sockets.count == n)
            r.engine.start()
            await r.run()
            #expect(r.sockets.sockets.count == n + 1)
            #expect(r.engine.status == .connecting)
        }
    }

    @Test func a426FromTheBootstrapTakesTheUpgradePathWithItsMinimum() async throws {
        try await engineTest { r in
            r.http.handler = { _ in SyncResponse(status: 426, body: Data(#"{"error":"upgrade_required","min": 8}"#.utf8)) }
            r.engine.start()
            await r.run()
            #expect(r.engine.status == .upgradeRequired(minProtocolVersion: 8))
            #expect(r.sockets.sockets.isEmpty)
        }
    }

    @Test func a401FromTheBootstrapIsALostSessionWithNoRetries() async throws {
        try await engineTest { r in
            r.bootstrapStatus = 401
            r.engine.start()
            await r.run()
            #expect(r.engine.status == .sessionLost)
            r.advance(600_000)
            await r.run()
            #expect(r.http.requests.count == 1)
        }
    }

    @Test func a503FromTheBootstrapIsRetried() async throws {
        try await engineTest { r in
            r.bootstrapStatus = 503
            r.engine.start()
            await r.run()
            #expect(r.engine.status == .connecting)
            r.advance(5_000)
            await r.run()
            #expect(r.http.requests.count >= 2)
        }
    }

    @Test(arguments: [
        (4401, "", SyncStatus.sessionLost),
        (1008, "forbidden", SyncStatus.forbidden(httpStatus: 403)),
        (1008, "slow consumer", nil),
        (1011, "", nil),
        (1001, "", nil),
    ] as [(Int, String, SyncStatus?)])
    func closeCodesHaltOrRetry(_ code: Int, _ reason: String, _ expect: SyncStatus?) async throws {
        try await engineTest { r in
            let s = await r.connect()
            s.drop(code: code, reason: reason)
            await r.run()
            let n = r.sockets.sockets.count
            r.advance(60_000)
            await r.run()
            if let expect {
                #expect(r.engine.status == expect)
                #expect(r.sockets.sockets.count == n)
            } else {
                #expect(r.sockets.sockets.count > n)
            }
        }
    }

    @Test(arguments: [
        (401, SyncStatus.sessionLost),
        (403, SyncStatus.forbidden(httpStatus: 403)),
        (404, SyncStatus.forbidden(httpStatus: 404)),
    ])
    func aRefusedUpgradeWithItsStatusHalts(_ status: Int, _ expect: SyncStatus) async throws {
        try await engineTest { r in
            r.engine.start()
            await r.run()
            r.socket.fail(status)
            await r.run()
            #expect(r.engine.status == expect)
            r.advance(60_000)
            await r.run()
            #expect(r.sockets.sockets.count == 1)
        }
    }

    // MARK: mobile: background and connectivity

    @Test func inTheBackgroundTheLinkClosesAfter30SecondsWithNothingPendingAndForegroundReconnects() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            let s = await r.connect()
            r.engine.setForeground(false)
            r.advance(Timing.backgroundPause - 1)
            await r.run()
            s.receive(pong)
            await r.run()
            #expect(!s.closed)
            r.advance(1)
            await r.run()
            #expect(s.closed)
            #expect(r.engine.status == .offline)
            let n = r.sockets.sockets.count
            r.advance(600_000)
            await r.run()
            #expect(r.sockets.sockets.count == n)
            // A widget's checkbox in the background: connect, deliver, close again.
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.run()
            #expect(r.sockets.sockets.count == n + 1)
            await r.handshake()
            await r.ack(("m1", 6))
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(r.socket.closed)
            r.engine.setForeground(true)
            await r.run()
            #expect(r.sockets.sockets.count == n + 2)
        }
    }

    @Test func theBackgroundPauseWaitsForPendingWork() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            let s = await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            r.engine.setForeground(false)
            r.advance(Timing.backgroundPause)
            await r.run()
            #expect(!s.closed) // m1 is not delivered yet
            await r.ack(("m1", 6))
            #expect(!s.closed) // acked, its change still to come
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(s.closed)
        }
    }

    @Test func aForegroundBeforeThe30SecondsKeepsTheLink() async throws {
        try await engineTest { r in
            let s = await r.connect()
            r.engine.setForeground(false)
            r.advance(Timing.backgroundPause / 2)
            r.engine.setForeground(true)
            s.receive(pong)
            r.advance(Timing.backgroundPause)
            await r.run()
            #expect(!s.closed)
        }
    }

    // MARK: the app needs the link now (review finding 8)

    /// The HTTP fallback with every pull failing: the loop sleeps in a backoff that has grown to seconds.
    private func sleepInALongBackoff(_ r: Rig) async {
        r.pull = { _ in SyncResponse(status: 503, body: Data()) }
        await reachFallback(r)
        for _ in 0..<3 {
            r.advance(40_000)
            await r.run()
        }
    }

    @Test func goingToTheBackgroundWithWorkPendingWakesALinkSleepingInItsBackoff() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            await sleepInALongBackoff(r)
            r.pull = { since in SyncResponse(status: 200, body: PbPullResponse.with { $0.toSyncID = since }.bytes) }
            let n = r.http.requests.count
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.run()
            #expect(r.http.requests.count == n) // asleep: nothing to push on
            r.engine.setForeground(false)
            await r.run()
            #expect(r.http.requests.count > n) // woken at once, not after the backoff
            #expect(Set(r.http.paths().suffix(2)) == ["GET /sync/pull", "POST /sync/push"]) // the cycle opens, pushes, pulls
        }
    }

    @Test func goingToTheBackgroundWithNothingPendingLeavesTheBackoffAlone() async throws {
        try await engineTest { r in
            await sleepInALongBackoff(r)
            let n = r.http.requests.count
            r.engine.setForeground(false)
            await r.run()
            #expect(r.http.requests.count == n)
        }
    }

    @Test func aSocketThatDiedDuringASuspensionIsReplacedOnForeground() async throws {
        try await engineTest { r in
            let s = await r.connect()
            r.engine.setForeground(false)
            r.scheduler.suspend(for: 10 * 60_000) // the timers did not run, the clock did
            r.engine.setForeground(true)
            await r.run()
            #expect(s.closed) // dead by the clock: not left to the next heartbeat
            #expect(r.socket !== s) // and replaced at once
        }
    }

    @Test func aLiveSocketIsPingedOnForegroundAndKept() async throws {
        try await engineTest { r in
            let s = await r.connect()
            r.engine.setForeground(false)
            r.advance(5_000)
            await r.run()
            r.engine.setForeground(true)
            await r.run()
            #expect(!s.closed)
            #expect(s.pings() == 1)
        }
    }

    @Test func awaitIdleReplacesADeadSocketAndWakesTheBackoffBeforeWaiting() async throws {
        try await engineTest { r in
            r.snapshot = snapshot(5, tasks: [task("t1", "a")])
            let s = await r.connect()
            try r.engine.mutate([update("t1", "m1", "b")])
            await r.run()
            #expect(s.pushes().count == 1)
            r.scheduler.suspend(for: 10 * 60_000) // the push's answer never came; the process slept
            let n = r.sockets.sockets.count
            let wait = Task { try await r.engine.awaitIdle(timeout: .seconds(30)) }
            for _ in 0..<1000 where r.engine.idleWaiterCount == 0 { await Task.yield() }
            await r.run()
            #expect(s.closed)
            #expect(r.sockets.sockets.count == n + 1) // at once, inside the background task's window
            await r.handshake()
            #expect(r.pushed().last == ["m1"]) // resent on the new link
            await r.ack(("m1", 6))
            await r.delta(5, 6, change(6, task("t1", "b"), clientMutID: "m1"))
            #expect(try await wait.value)
        }
    }

    @Test func lostConnectivityDropsTheLinkAndRegainedRetriesAtOnce() async throws {
        try await engineTest { r in
            let s = await r.connect()
            r.engine.onConnectivity(false)
            await r.run()
            #expect(s.closed)
            #expect(r.engine.status == .offline)
            let n = r.sockets.sockets.count
            r.advance(20_000)
            await r.run()
            #expect(r.sockets.sockets.count == n)
            r.engine.onConnectivity(true)
            await r.run()
            #expect(r.sockets.sockets.count == n + 1)
        }
    }

    @Test func framesAfterTheSessionEndedAreIgnored() async throws {
        try await engineTest { r in
            let s = await r.connect()
            s.drop()
            await r.run()
            s.receive(serverMessage { $0.delta = delta(1, 2, [change(2, task("late"))]) })
            await r.run()
            #expect(r.engine.tasks["late"] == nil)
        }
    }

    /// Swift only: the injected `Connectivity` reaches the transport through the scheduler.
    @Test func anInjectedConnectivityDrivesTheLink() async throws {
        let c = FakeConnectivity()
        let r = Rig(connectivity: c)
        let s = await r.connect()
        c.send(.available(false))
        await r.run()
        #expect(s.closed)
        #expect(r.engine.status == .offline)
        let n = r.sockets.sockets.count
        c.send(.available(true))
        await r.run()
        #expect(r.sockets.sockets.count == n + 1)
        await r.handshake()
        c.send(.networkChanged)
        await r.run()
        #expect(r.sockets.sockets.count == n + 2) // reopened at once, no backoff
        await r.finish()
        await r.engine.close()
        #expect(c.stopped)
    }
}

/// Review finding 7: `PathMonitorConnectivity`'s filter between `NWPathMonitor` and the engine.
@Suite struct PathDebouncerTests {
    // @unchecked Sendable: `items` is guarded by `lock`.
    private final class Events: @unchecked Sendable {
        private let lock = NSLock()
        private var items: [ConnectivityEvent] = []

        func add(_ e: ConnectivityEvent) { lock.withLock { items.append(e) } }

        var all: [ConnectivityEvent] { lock.withLock { items } }
    }

    private let wifi = PathState(available: true, interface: .wifi)
    private let cellular = PathState(available: true, interface: .cellular)
    private let vpn = PathState(available: true, interface: .other)
    private let none = PathState(available: false, interface: nil)

    private func make() -> (PathDebouncer, ManualWriteTimer, Events) {
        let timer = ManualWriteTimer()
        let events = Events()
        let d = PathDebouncer(delayMs: 1_000, emit: { events.add($0) }) { ms, action in timer.schedule(afterMs: ms, action) }
        return (d, timer, events)
    }

    @Test func theFirstPathOnlyRecordsTheStateUnlessThereIsNoNetwork() {
        let (d, timer, events) = make()
        d.update(wifi)
        timer.advance(by: 5_000)
        #expect(events.all.isEmpty)
        let (d2, _, events2) = make()
        d2.update(none)
        #expect(events2.all == [.available(false)]) // at once
    }

    @Test func aBurstOfPathsIsReportedOnceAfterItSettles() {
        let (d, timer, events) = make()
        d.update(wifi)
        for _ in 0..<10 { // Wi-Fi Assist flapping, a VPN toggling
            d.update(cellular)
            timer.advance(by: 300)
            d.update(vpn)
            timer.advance(by: 300)
        }
        d.update(cellular)
        #expect(events.all.isEmpty) // still moving
        timer.advance(by: 999)
        #expect(events.all.isEmpty)
        timer.advance(by: 1)
        #expect(events.all == [.networkChanged]) // one restart for the whole burst
    }

    @Test func aBurstThatEndsWhereItBeganReportsNothing() {
        let (d, timer, events) = make()
        d.update(wifi)
        d.update(none)
        timer.advance(by: 200)
        d.update(cellular)
        timer.advance(by: 200)
        d.update(wifi)
        timer.advance(by: 5_000)
        #expect(events.all.isEmpty)
    }

    @Test func lossAndRegainAreReportedAndASameTypePathIsNot() {
        let (d, timer, events) = make()
        d.update(wifi)
        d.update(none)
        timer.advance(by: 1_000)
        #expect(events.all == [.available(false)])
        d.update(cellular)
        timer.advance(by: 1_000)
        #expect(events.all == [.available(false), .available(true)]) // regained: not also a network change
        d.update(PathState(available: true, interface: .cellular)) // another cell, the same type
        timer.advance(by: 1_000)
        #expect(events.all.count == 2)
        d.update(wifi)
        timer.advance(by: 1_000)
        #expect(events.all.last == .networkChanged)
    }

    @Test func cancelDropsAPendingReport() {
        let (d, timer, events) = make()
        d.update(wifi)
        d.update(none)
        d.cancel()
        timer.advance(by: 5_000)
        #expect(events.all.isEmpty)
    }
}

/// A `Connectivity` the test drives.
// @unchecked Sendable: the handler and the flag are guarded by `lock`.
final class FakeConnectivity: Connectivity, @unchecked Sendable {
    private let lock = NSLock()
    private var handler: (@Sendable (ConnectivityEvent) -> Void)?
    private var isStopped = false

    func start(_ onEvent: @escaping @Sendable (ConnectivityEvent) -> Void) { lock.withLock { handler = onEvent } }

    func stop() {
        lock.withLock {
            handler = nil
            isStopped = true
        }
    }

    var stopped: Bool { lock.withLock { isStopped } }

    func send(_ e: ConnectivityEvent) { lock.withLock { handler }?(e) }
}
