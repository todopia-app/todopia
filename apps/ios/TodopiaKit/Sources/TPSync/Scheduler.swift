// The Swift counterpart of the coroutine machinery that Engine.kt and Transport.kt run on (apps/android/sync): the
// engine's `main` dispatcher (`scope.launch` posts in order) and its `delay`s (timers on virtual time in tests). Every
// timer and every hop to the main actor of the engine and the transport goes through a `SyncScheduler`, so tests drive
// them deterministically (`VirtualScheduler` in TPSyncTests) as `kotlinx-coroutines-test` drives the Kotlin.
import Foundation

/// A scheduled action that can be called off. Cancelling twice, or after it ran, does nothing.
@MainActor
public protocol ScheduledAction: AnyObject {
    func cancel()
}

/// The engine's clock and its main-actor queue.
public protocol SyncScheduler: AnyObject, Sendable {
    /// Monotonic milliseconds since an arbitrary origin (any thread). It keeps counting while the device sleeps.
    func nowMs() -> Int64

    /// Runs `action` on the main actor after `ms` milliseconds (0: as soon as possible, after what is already due).
    @MainActor
    func schedule(afterMs ms: Int64, _ action: @escaping @MainActor () -> Void) -> any ScheduledAction

    /// From any thread: runs `action` on the main actor soon, in posting order (a decoded frame, an HTTP answer).
    func post(_ action: @escaping @MainActor @Sendable () -> Void)
}

/// The production scheduler: the main dispatch queue (FIFO, the main actor's executor) and the continuous clock.
public final class MainScheduler: SyncScheduler {
    public static let shared = MainScheduler()

    private let origin = ContinuousClock.now

    public init() {}

    public func nowMs() -> Int64 {
        let d = ContinuousClock.now - origin
        return d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000
    }

    @MainActor
    public func schedule(afterMs ms: Int64, _ action: @escaping @MainActor () -> Void) -> any ScheduledAction {
        let token = MainScheduledAction(action)
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(clamping: max(ms, 0)))) {
            MainActor.assumeIsolated { token.fire() }
        }
        return token
    }

    public func post(_ action: @escaping @MainActor @Sendable () -> Void) {
        DispatchQueue.main.async {
            MainActor.assumeIsolated { action() }
        }
    }
}

@MainActor
private final class MainScheduledAction: ScheduledAction {
    private var action: (@MainActor () -> Void)?

    init(_ action: @escaping @MainActor () -> Void) { self.action = action }

    func fire() {
        guard let a = action else { return }
        action = nil
        a()
    }

    func cancel() { action = nil }
}
