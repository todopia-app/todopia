// Scene phases and background work (spec §5): background flushes inside an assertion and pauses the link after 30 s
// with nothing pending (virtual time), active resumes it, the refresh task delivers and completes.
import Foundation
import Testing
import TPAccount
import TPAuth
import TPCore
import TPPlatform
import TPProto
import TPSync
@testable import TPAppShell

@MainActor
@Suite(.serialized)
struct LifecycleTests {
    @Test func theLinkPausesThirtySecondsAfterBackgroundAndResumesOnActive() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        rig.shell.phaseChanged(.active)
        let socket = try await rig.connect()
        let session = try #require(rig.shell.session)
        #expect(session.status == .synced)

        rig.shell.phaseChanged(.background)
        rig.scheduler.advance(by: 29_000)
        #expect(!socket.closed)
        rig.scheduler.advance(by: 1_000)
        #expect(socket.closed)
        #expect(session.status == .offline)

        rig.shell.phaseChanged(.active)
        rig.scheduler.runCurrent()
        await rig.settle()
        #expect(rig.sockets.sockets.count == 2) // reconnected at once
    }

    @Test func backgroundFlushesInsideAnAssertionAndAsksForARefresh() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        rig.shell.phaseChanged(.active)
        let flushes = rig.counter["flush"]
        rig.shell.phaseChanged(.background)
        #expect(await eventually(rig) { rig.counter["flush"] > flushes && rig.assertions.open.isEmpty })
        #expect(rig.assertions.begun.contains("sync.background"))
        #expect(await eventually(rig) { !rig.refresh.scheduled.isEmpty })
        let earliest = try #require(rig.refresh.scheduled.last)
        #expect(earliest > Date())
    }

    @Test func anExpiredBackgroundWindowEndsItsAssertion() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        await rig.launch()
        rig.shell.phaseChanged(.active)
        rig.shell.phaseChanged(.background)
        rig.assertions.expireAll()
        #expect(rig.assertions.open.isEmpty)
        #expect(await eventually(rig) { rig.counter["flush"] > 0 })
    }

    @Test func signedOutBackgroundDoesNothing() async throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        await rig.launch()
        rig.shell.phaseChanged(.active)
        rig.shell.phaseChanged(.background)
        await rig.settle()
        #expect(rig.assertions.begun.isEmpty)
        #expect(rig.refresh.scheduled.isEmpty)
    }

    @Test func aBackgroundLaunchStartsTheLinkInTheBackground() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.background = true
        await rig.launch()
        let socket = try await rig.connect()
        rig.scheduler.advance(by: 30_000)
        #expect(socket.closed) // nothing pending: the link pauses as it would after leaving the screen
    }

    @Test func theRefreshTaskDeliversAndCompletes() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.background = true
        rig.shell.registerRefresh()
        let handler = try #require(rig.refresh.handler)
        rig.shell.start()
        let run = FakeRefreshRun()
        handler(run)
        #expect(await eventually(rig) { !run.completions.isEmpty })
        #expect(run.completions == [true]) // nothing pending: delivered
        #expect(rig.shell.session?.isHydrated == true)
        #expect(await eventually(rig) { !rig.refresh.scheduled.isEmpty }) // the next run
    }

    @Test func aSignedOutRefreshCompletesAtOnce() async throws {
        let rig = try ShellRig(stored: nil)
        defer { rig.remove() }
        rig.shell.registerRefresh()
        let handler = try #require(rig.refresh.handler)
        rig.shell.start()
        let run = FakeRefreshRun()
        handler(run)
        #expect(await eventually(rig) { !run.completions.isEmpty })
        #expect(run.completions == [true])
        #expect(rig.refresh.scheduled.isEmpty)
    }
}
