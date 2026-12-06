// The system's background execution as seams the shell drives (spec §5): a background-task assertion around work that
// must not be cut when the app leaves the screen (the store's flush, a push of pending mutations, every App Group queue
// and snapshot call — a suspended process that holds a shared file lock is killed, `0xdead10cc`), and the app-refresh
// task (`BGAppRefreshTask`) that pushes what widgets and notifications changed while the app was not running.
public import Foundation
import BackgroundTasks
import UIKit

// MARK: - Assertions

/// One background-task assertion; `end()` releases it (idempotent).
@MainActor
public final class BackgroundAssertion {
    private var release: (@MainActor () -> Void)?

    public init(release: @escaping @MainActor () -> Void) { self.release = release }

    public var isEnded: Bool { release == nil }

    public func end() {
        let r = release
        release = nil
        r?()
    }
}

/// Keeps the process running while work that must finish runs, for as long as the system allows.
@MainActor
public protocol BackgroundAssertions: AnyObject {
    /// Begins an assertion named `name`. `expired` runs on the main actor when the system is about to suspend the app
    /// anyway; the assertion is ended right after it (the system kills an app that keeps an expired one).
    func begin(_ name: String, expired: @escaping @MainActor () -> Void) -> BackgroundAssertion
}

extension BackgroundAssertions {
    /// Runs `body` inside an assertion. When the system's time runs out first, `body`'s task is cancelled (cancellation
    /// aware work returns soon) and the assertion ends at once; the caller still gets what `body` returns.
    public func run<T: Sendable>(
        _ name: String,
        _ body: @escaping @MainActor () async throws -> T
    ) async throws -> T {
        let work = Task { @MainActor in try await body() }
        let assertion = begin(name) { work.cancel() }
        defer { assertion.end() }
        return try await withTaskCancellationHandler { try await work.value } onCancel: { work.cancel() }
    }

    /// `run` for work that cannot fail.
    public func keepAlive(_ name: String, _ body: @escaping @MainActor () async -> Void) async {
        let work = Task { @MainActor in await body() }
        let assertion = begin(name) { work.cancel() }
        await withTaskCancellationHandler { await work.value } onCancel: { work.cancel() }
        assertion.end()
    }
}

/// `UIApplication.beginBackgroundTask`: about 30 s after the app leaves the screen.
@MainActor
public final class UIKitBackgroundAssertions: BackgroundAssertions {
    public init() {}

    public func begin(_ name: String, expired: @escaping @MainActor () -> Void) -> BackgroundAssertion {
        let app = UIApplication.shared
        let box = TaskIDBox()
        let assertion = BackgroundAssertion {
            if box.id != .invalid { app.endBackgroundTask(box.id) }
            box.id = .invalid
        }
        box.id = app.beginBackgroundTask(withName: name) {
            // UIKit calls the handler on the main thread.
            MainActor.assumeIsolated {
                expired()
                assertion.end()
            }
        }
        return assertion
    }

    @MainActor
    private final class TaskIDBox {
        var id: UIBackgroundTaskIdentifier = .invalid
    }
}

// MARK: - App refresh

/// One run of the app-refresh task the system granted.
@MainActor
public protocol RefreshRun: AnyObject {
    /// Called on the main actor when the system takes the time back before `complete`.
    var expirationHandler: (@MainActor () -> Void)? { get set }

    /// Ends the run (once; later calls are ignored).
    func complete(success: Bool)
}

/// Registers and schedules the app-refresh task.
public nonisolated protocol RefreshScheduling: AnyObject, Sendable {
    /// Registers the handler of every run. Call it before the app finishes launching; false when the identifier is
    /// not in the Info.plist's `BGTaskSchedulerPermittedIdentifiers` (or was registered before).
    @MainActor
    func register(_ handler: @escaping @MainActor (any RefreshRun) -> Void) -> Bool

    /// Asks for the next run no earlier than `earliest` (one pending request; a newer one replaces it). May block
    /// briefly: call it off the main actor. Throws the scheduler's refusal (`BGRefreshScheduler.isUnavailable` tells
    /// the simulator's and a switched-off Background App Refresh from a failure).
    func schedule(earliest: Date) throws
}

/// `BGTaskScheduler` with one `BGAppRefreshTask` identifier.
public nonisolated final class BGRefreshScheduler: RefreshScheduling {
    /// The app's refresh task (`Config/App-Info.plist`'s `BGTaskSchedulerPermittedIdentifiers`).
    public static let appRefresh = "com.todopia.app.refresh"

    public let identifier: String

    public init(identifier: String = BGRefreshScheduler.appRefresh) { self.identifier = identifier }

    /// Whether `error` only says that background refresh is off here (the simulator, the user's switch, Low Power
    /// Mode): not a failure.
    public static func isUnavailable(_ error: any Error) -> Bool {
        (error as? BGTaskScheduler.Error)?.code == .unavailable
    }

    @MainActor
    public func register(_ handler: @escaping @MainActor (any RefreshRun) -> Void) -> Bool {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            // The main queue was given: the launch handler runs on the main thread.
            MainActor.assumeIsolated {
                guard let refresh = task as? BGAppRefreshTask else {
                    task.setTaskCompleted(success: false)
                    return
                }
                handler(BGRefreshRun(refresh))
            }
        }
    }

    public func schedule(earliest: Date) throws {
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = earliest
        try BGTaskScheduler.shared.submit(request)
    }
}

@MainActor
private final class BGRefreshRun: RefreshRun {
    private let task: BGAppRefreshTask
    private var completed = false

    init(_ task: BGAppRefreshTask) { self.task = task }

    var expirationHandler: (@MainActor () -> Void)? {
        didSet {
            let handler = expirationHandler
            task.expirationHandler = handler.map { h in { Task { @MainActor in h() } } }
        }
    }

    func complete(success: Bool) {
        if completed { return }
        completed = true
        task.setTaskCompleted(success: success)
    }
}
