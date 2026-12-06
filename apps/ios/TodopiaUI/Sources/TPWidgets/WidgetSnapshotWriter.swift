// No Kotlin twin (Android's WidgetUpdater.kt hands RemoteViews to the launcher; iOS widgets read a file): writes the
// snapshot the app built into the App Group and asks WidgetKit to redraw, only when what a widget draws changed.
import Foundation
import TPCore
public import TPShared
import WidgetKit

/// The app's side of `widgets.snapshot`. Main actor, as the store the snapshot is built from.
public final class WidgetSnapshotWriter {
    private let store: SnapshotStore
    private let actions: LineQueue<ActionEntry>?
    private let reload: () -> Void

    /// - Parameters:
    ///   - actions: the widget action queue, whose pending entries are folded into every write
    ///     (`WidgetSnapshot.applying`): a checkbox tapped on the home screen keeps its answer until the drain runs it.
    ///   - reload: WidgetKit's `reloadAllTimelines` (a fake in tests).
    public init(
        store: SnapshotStore,
        actions: LineQueue<ActionEntry>?,
        reload: @escaping () -> Void = { WidgetCenter.shared.reloadAllTimelines() }
    ) {
        self.store = store
        self.actions = actions
        self.reload = reload
    }

    /// The writer of the App Group container (nil without one: a build without the entitlement).
    public convenience init?(group: AppGroup?) {
        guard let group else { return nil }
        self.init(store: group.snapshotStore, actions: group.actionQueue)
    }

    /// Writes `snapshot` and reloads the timelines when it differs from the file's (`generatedAt` aside). Returns
    /// whether it wrote. Throws what the file system throws; nothing is reloaded then. The file is read each time, not
    /// remembered: a widget rewrites it too (a checkbox's optimistic state), so only the file says what widgets show.
    @discardableResult
    public func write(_ snapshot: WidgetSnapshot) throws -> Bool {
        let wrote = try Self.replace(snapshot, store: store, actions: actions)
        if wrote { reload() }
        return wrote
    }

    /// `write` with the file work (the read, the comparison, the atomic replace under the snapshot's lock) off the main
    /// actor, so the UI never waits on the disk; the reload runs back on the main actor. The app's path (the shell
    /// calls it inside a background-task assertion).
    @discardableResult
    public func writeInBackground(_ snapshot: WidgetSnapshot) async throws -> Bool {
        let store = store
        let actions = actions
        let wrote = try await Self.offMain { try Self.replace(snapshot, store: store, actions: actions) }
        if wrote { reload() }
        return wrote
    }

    private nonisolated static func replace(
        _ snapshot: WidgetSnapshot, store: SnapshotStore, actions: LineQueue<ActionEntry>?
    ) throws -> Bool {
        var pending: [ActionEntry] = []
        do {
            pending = try actions?.peek() ?? []
        } catch {
            // The snapshot is still right without the widgets' optimistic answers; the drain redraws after it runs.
            Faults.report(area: "widgets.actions.peek", error: error)
        }
        let next = pending.isEmpty ? snapshot : snapshot.applying(pending)
        if let current = store.read(), sameContent(current, next) { return false }
        try store.write(next)
        return true
    }

    @concurrent
    private nonisolated static func offMain<T: Sendable>(_ body: @Sendable () throws -> T) async throws -> T {
        try body()
    }

    nonisolated static func sameContent(_ a: WidgetSnapshot, _ b: WidgetSnapshot) -> Bool {
        var a = a
        a.generatedAt = b.generatedAt
        return a == b
    }
}
