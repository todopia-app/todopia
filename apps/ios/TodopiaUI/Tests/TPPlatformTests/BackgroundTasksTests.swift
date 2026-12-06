// The background-task assertion's helpers (work runs inside one, an expiry cancels the work and ends it) and the
// process's launch time.
import Foundation
import Testing
@testable import TPPlatform

@MainActor
struct BackgroundTasksTests {
    @Test func runEndsTheAssertionWhenTheWorkReturns() async throws {
        let assertions = RecordingAssertions()
        let value = try await assertions.run("work") { 42 }
        #expect(value == 42)
        #expect(assertions.names == ["work"])
        #expect(assertions.allEnded)
    }

    @Test func runEndsTheAssertionWhenTheWorkThrows() async {
        let assertions = RecordingAssertions()
        await #expect(throws: Boom.self) {
            try await assertions.run("work") { throw Boom() }
        }
        #expect(assertions.allEnded)
    }

    @Test func anExpiryCancelsTheWorkAndEndsTheAssertionAtOnce() async throws {
        let assertions = RecordingAssertions()
        let started = AsyncStream<Void>.makeStream()
        let outcome = Task { @MainActor in
            try await assertions.run("long") { () async throws -> Bool in
                started.continuation.yield()
                try await Task.sleep(for: .seconds(60))
                return true
            }
        }
        for await _ in started.stream { break }
        assertions.expire()
        #expect(assertions.allEnded) // ended inside the handler, before the work returns
        await #expect(throws: CancellationError.self) { try await outcome.value }
    }

    @Test func cancellingTheCallerCancelsTheWork() async {
        let assertions = RecordingAssertions()
        let finished = Flag()
        let outer = Task { @MainActor in
            await assertions.keepAlive("long") {
                do {
                    try await Task.sleep(for: .seconds(60))
                } catch {
                    finished.set()
                }
            }
        }
        while assertions.names.isEmpty { await Task.yield() }
        outer.cancel()
        await outer.value
        #expect(finished.value)
        #expect(assertions.allEnded)
    }

    @Test func theProcessLaunchIsInThePast() throws {
        let launched = try #require(ProcessLaunch.date)
        #expect(launched <= Date())
        #expect(launched > Date().addingTimeInterval(-24 * 3600))
        #expect((ProcessLaunch.millisecondsSinceLaunch() ?? -1) >= 0)
    }

    @Test func unavailableRefreshIsNotAFailure() {
        #expect(!BGRefreshScheduler.isUnavailable(Boom()))
        #expect(BGRefreshScheduler.appRefresh == "com.todopia.app.refresh")
    }
}

private struct Boom: Error {}

@MainActor
private final class Flag {
    private(set) var value = false

    func set() { value = true }
}

@MainActor
private final class RecordingAssertions: BackgroundAssertions {
    private(set) var names: [String] = []
    private(set) var made: [BackgroundAssertion] = []
    private var handlers: [@MainActor () -> Void] = []

    func begin(_ name: String, expired: @escaping @MainActor () -> Void) -> BackgroundAssertion {
        names.append(name)
        let assertion = BackgroundAssertion {}
        made.append(assertion)
        handlers.append {
            expired()
            assertion.end()
        }
        return assertion
    }

    func expire() { for h in handlers { h() } }

    var allEnded: Bool { !made.contains { !$0.isEnded } }
}
