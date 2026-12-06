// Port of apps/android/core/src/test/kotlin/com/todopia/core/FaultsTest.kt
import Foundation
import Testing
@testable import TPCore

private final class Recorder: FaultReporter, @unchecked Sendable {
    let lock = NSLock()
    var areas: [String] = []
    func report(area: String, error: any Error) { lock.withLock { areas.append(area) } }
}

private struct Boom: Error {}

@Suite(.serialized) struct FaultsTests {
    @Test func guardedReportsAndFallsBack() {
        let recorder = Recorder()
        Faults.install(recorder)
        defer { Faults.reset() }
        let value = Faults.guarded("search.index", fallback: { _ in -1 }) { () throws -> Int in throw Boom() }
        #expect(value == -1)
        #expect(recorder.areas == ["search.index"])
    }

    @Test func aCancellationIsNeitherReportedNorSwallowed() {
        let recorder = Recorder()
        Faults.install(recorder)
        defer { Faults.reset() }
        let value = Faults.guarded("x", fallback: { _ in 0 }) { () throws -> Int in throw CancellationError() }
        #expect(value == 0)
        Faults.report(area: "y", error: CancellationError())
        #expect(recorder.areas.isEmpty)
    }

    @Test func asyncGuardedPassesACancellationThrough() async {
        let recorder = Recorder()
        Faults.install(recorder)
        defer { Faults.reset() }
        await #expect(throws: CancellationError.self) {
            _ = try await Faults.guarded("x", fallback: { _ in 0 }) { () async throws -> Int in throw CancellationError() }
        }
        let value = try? await Faults.guarded("cover.load", fallback: { _ in 7 }) { () async throws -> Int in throw Boom() }
        #expect(value == 7)
        #expect(recorder.areas == ["cover.load"])
    }

    @Test func withoutAReporterAReportGoesNowhere() {
        Faults.reset()
        Faults.report(area: "z", error: Boom())
    }
}
