// Android's `onIo` / `withTimeoutOrNull` of AccountController.
import Foundation

/// Runs blocking work (the Keychain, the preferences) off the main actor and returns its result.
nonisolated func offMain<T: Sendable>(_ work: @escaping @Sendable () -> T) async -> T {
    await Task.detached(priority: .userInitiated) { work() }.value
}

/// The throwing form: the work's error comes back to the caller.
nonisolated func offMainThrowing<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
    try await Task.detached(priority: .userInitiated) { try work() }.value
}

/// The result of `operation` if it finishes within `timeout`, else nil (and the operation is cancelled). A cancelled
/// operation is a timeout too.
nonisolated func withTimeout<T: Sendable>(
    _ timeout: Duration,
    _ operation: @escaping @Sendable () async throws -> T
) async -> T? {
    await withTaskGroup(of: T?.self) { group in
        group.addTask {
            do {
                return try await operation()
            } catch {
                return nil // cancelled by the timeout (or by the caller): not finished
            }
        }
        group.addTask {
            // Only a cancellation ends the sleep early, and then the operation has finished first.
            try? await Task.sleep(for: timeout)
            return nil
        }
        let first = await group.next() ?? nil
        group.cancelAll()
        return first
    }
}
