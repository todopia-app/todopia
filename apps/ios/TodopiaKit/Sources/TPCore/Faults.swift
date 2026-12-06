// Port of apps/android/core/src/main/kotlin/com/todopia/core/Faults.kt — the fault seam (Android reliability spec §B).
// A feature's background work that fails is reported here and the feature degrades; the app installs the reporter.
import Foundation

/// Where an isolated failure goes: the app's error journal. Called on any thread; must not throw.
public protocol FaultReporter: Sendable {
    /// `area` names the feature and the work that failed (`search.index`, `cover.load`, `command:task.move`).
    func report(area: String, error: any Error)
}

/// The process's fault reporter. Only the seams catch: a feature's background job, a command's computation, a loader.
/// Until the app installs a reporter, a report goes nowhere (pure modules' tests, previews).
public enum Faults {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var reporter: (any FaultReporter)?

    /// The app's reporter (installed first at launch).
    public static func install(_ reporter: any FaultReporter) { lock.withLock { self.reporter = reporter } }

    /// Forgets the reporter (tests).
    public static func reset() { lock.withLock { reporter = nil } }

    /// Records `error` as an isolated failure of `area`. A cancellation is not a failure and is not reported.
    public static func report(area: String, error: any Error) {
        if error is CancellationError { return }
        let current = lock.withLock { reporter }
        current?.report(area: area, error: error)
    }

    /// Runs `body`; a thrown error is reported under `area` and answered by `fallback` (the feature's degraded value).
    /// A `CancellationError` is answered by `fallback` too, without a report: cancelled work is not a failure.
    public static func guarded<T>(_ area: String, fallback: (any Error) -> T, _ body: () throws -> T) -> T {
        do {
            return try body()
        } catch {
            report(area: area, error: error)
            return fallback(error)
        }
    }

    /// The async form of `guarded`: a cancellation passes through (the caller's task is being cancelled), anything
    /// else is reported and answered by `fallback`.
    public static func guarded<T>(
        _ area: String,
        fallback: (any Error) -> T,
        _ body: () async throws -> T
    ) async throws(CancellationError) -> T {
        do {
            return try await body()
        } catch let cancellation as CancellationError {
            throw cancellation
        } catch {
            report(area: area, error: error)
            return fallback(error)
        }
    }
}
