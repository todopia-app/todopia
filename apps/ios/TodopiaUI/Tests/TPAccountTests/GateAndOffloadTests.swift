import Foundation
import Testing

@testable import TPAccount

struct GateAndOffloadTests {
    @MainActor
    private final class Probe {
        var events: [String] = []
        var inside = 0
        var maxInside = 0
    }

    @Test func theGateRunsOneBodyAtATimeInTheOrderTheyAsked() async {
        let gate = AsyncGate()
        let probe = Probe()
        var tasks: [Task<Void, Never>] = []
        for index in 0..<5 {
            tasks.append(
                Task {
                    // Staggered so the order of asking is the order of the loop.
                    try? await Task.sleep(for: .milliseconds(index * 2))
                    await gate.run {
                        probe.inside += 1
                        probe.maxInside = max(probe.maxInside, probe.inside)
                        probe.events.append("start\(index)")
                        try? await Task.sleep(for: .milliseconds(15)) // a suspension point inside the gate
                        probe.events.append("end\(index)")
                        probe.inside -= 1
                    }
                }
            )
        }
        for task in tasks { await task.value }
        #expect(probe.maxInside == 1)
        #expect(probe.events == (0..<5).flatMap { ["start\($0)", "end\($0)"] })
    }

    @Test func theGateIsFreeAgainAfterABodyReturns() async {
        let gate = AsyncGate()
        #expect(await gate.run { 1 } == 1)
        #expect(await gate.run { 2 } == 2)
    }

    @Test func anOperationThatFinishesInTimeAnswers() async {
        #expect(await withTimeout(.seconds(5)) { 42 } == 42)
    }

    @Test func anOperationThatDoesNotFinishInTimeIsCancelledAndAnswersNothing() async {
        let started = Date()
        let result: Int? = await withTimeout(.milliseconds(50)) {
            try await Task.sleep(for: .seconds(30))
            return 1
        }
        #expect(result == nil)
        #expect(Date().timeIntervalSince(started) < 5, "the hanging operation was cancelled, not waited for")
    }

    @Test func offMainRunsOffTheMainThreadAndReturnsItsResult() async throws {
        let onMain = await offMain { Thread.isMainThread }
        #expect(!onMain)
        struct Boom: Error {}
        await #expect(throws: Boom.self) {
            _ = try await offMainThrowing { () throws -> Int in throw Boom() }
        }
    }
}
