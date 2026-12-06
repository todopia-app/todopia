// Port of apps/android/feature/reminders/src/main/kotlin/com/todopia/feature/reminders/ReminderScheduler.kt (arming the
// earliest fires) and `Reminders.reschedule` / `ReminderEngine.recompute` (recomputing from the store), for
// UNUserNotificationCenter: the pending requests are the stored fires, so there is no ReminderStore — a replan diffs the
// plan against them (the new added, the stale removed, the rest left alone: a notification about to fire is never
// dropped by a remove-all-and-re-add) and a snooze is a pending request of its own that the diff keeps.
import Foundation
import TPSync
import TPCore
import TPModel
import TPProto
import UIKit

/// What a replan does to the center: the requests to (re)add and the identifiers to remove.
nonisolated struct ReminderDiff: Equatable {
    var remove: [String] = []
    var add: [ReminderRequest] = []

    /// How close to its instant a pending request is left alone.
    static let imminent: TimeInterval = 2

    /// `wanted` against `pending`. A planned request that is pending and equal stays untouched; one that is pending but
    /// differs (a renamed task, another list, a new clock style) is added again under the same identifier, which the
    /// center replaces in one step; a pending planned request the plan does not want is removed; a wanted one that is not
    /// pending is added. A snooze stays unless `keepSnooze` says its task is no longer worth it. A pending request that
    /// cannot be read, and one that fires within `imminent` seconds of `now` (the system may be delivering it this very
    /// moment), are left alone.
    static func make(
        wanted: [ReminderRequest],
        pending: [PendingNotification],
        now: Date,
        keepSnooze: (ReminderRequest) -> Bool
    ) -> ReminderDiff {
        var diff = ReminderDiff()
        var wantedById: [String: ReminderRequest] = [:]
        for request in wanted { wantedById[request.id] = request }
        var present = Set<String>()
        for entry in pending {
            if entry.id.hasPrefix(ReminderIds.plannedPrefix) {
                present.insert(entry.id)
                guard let have = entry.request, have.fireAt > now.addingTimeInterval(imminent) else { continue }
                if let want = wantedById[entry.id] {
                    if have != want { diff.add.append(want) }
                } else {
                    diff.remove.append(entry.id)
                }
            } else if entry.id.hasPrefix(ReminderIds.snoozePrefix), let have = entry.request, !keepSnooze(have) {
                diff.remove.append(entry.id)
            }
        }
        for request in wanted where !present.contains(request.id) { diff.add.append(request) }
        // The plan's order (earliest first), whichever way the pending list came.
        let order = Dictionary(uniqueKeysWithValues: wanted.enumerated().map { ($1.id, $0) })
        diff.add.sort { (order[$0.id] ?? 0) < (order[$1.id] ?? 0) }
        return diff
    }
}

extension ReminderDiff {
    /// The delivered notifications of ours whose occurrence is no longer open in `tasks` (the task closed, trashed or
    /// gone; the occurrence completed, skipped or detached). One that cannot be read back is left alone.
    static func staleDelivered(_ delivered: [PendingNotification], tasks: [String: PbTask]) -> [String] {
        delivered.compactMap { entry in
            guard ReminderIds.isOurs(entry.id), let request = entry.request else { return nil }
            return request.target.isOpen(in: tasks) ? nil : entry.id
        }
    }
}

/// Keeps the center's pending reminders equal to the plan. Main actor, like the store.
final class ReminderScheduler {
    /// iOS keeps the soonest 64 pending requests of an app.
    static let systemLimit = 64
    static let debounceMs: Int64 = 500

    private let store: any StoreReader
    private let center: any ReminderNotificationCenter
    private let permission: ReminderPermission
    private let clock: any Clock
    private let timers: any SyncScheduler
    private let format: () -> ReminderFormat
    private let isReady: () -> Bool
    private let notifications: NotificationCenter

    private var listener: ListenerToken?
    private var observers: [any NSObjectProtocol] = []
    private var debounce: (any ScheduledAction)?
    /// The replan the last debounce started (tests await it).
    private(set) var inFlight: Task<Void, Never>?

    private var busy = false
    private var again = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    init(
        store: any StoreReader,
        center: any ReminderNotificationCenter,
        permission: ReminderPermission,
        clock: any Clock,
        timers: any SyncScheduler,
        format: @escaping () -> ReminderFormat,
        isReady: @escaping () -> Bool,
        notifications: NotificationCenter
    ) {
        self.store = store
        self.center = center
        self.permission = permission
        self.clock = clock
        self.timers = timers
        self.format = format
        self.isReady = isReady
        self.notifications = notifications
    }

    // MARK: Triggers

    /// Starts listening: a store change that touches tasks, lists or settings; a time-zone, locale or clock change; the
    /// app becoming active. Each asks for a debounced replan.
    func start() {
        guard listener == nil else { return }
        listener = store.addListener { [weak self] change in
            guard !change[.task].isEmpty || !change[.list].isEmpty || !change[.userSettings].isEmpty else { return }
            self?.replanSoon()
        }
        let names: [Notification.Name] = [
            .NSSystemTimeZoneDidChange,
            NSLocale.currentLocaleDidChangeNotification,
            UIApplication.significantTimeChangeNotification,
            UIApplication.didBecomeActiveNotification,
        ]
        observers = names.map { name in
            notifications.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.replanSoon() }
            }
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
        for observer in observers { notifications.removeObserver(observer) }
        observers = []
        debounce?.cancel()
        debounce = nil
    }

    /// A replan 500 ms after the last call: a burst of edits (typing a title) is one replan.
    func replanSoon() {
        debounce?.cancel()
        debounce = timers.schedule(afterMs: Self.debounceMs) { [weak self] in
            guard let self else { return }
            debounce = nil
            inFlight = Task { await self.replan() }
        }
    }

    // MARK: Replanning

    /// Makes the pending reminders equal the plan now. A call while a replan runs makes it run once more (the data may
    /// have moved) and returns when that is done. Nothing happens until the store is ready: an unhydrated store is not
    /// "no tasks".
    func replan() async {
        if busy {
            again = true
            await withCheckedContinuation { waiters.append($0) }
            return
        }
        busy = true
        repeat {
            again = false
            await replanOnce()
        } while again
        busy = false
        let done = waiters
        waiters = []
        for waiter in done { waiter.resume() }
    }

    /// Returns when no replan is running or queued.
    func idle() async {
        if busy { await withCheckedContinuation { waiters.append($0) } }
        await inFlight?.value
    }

    private func replanOnce() async {
        guard isReady() else { return }
        let status = await permission.refresh()
        let pending = await center.pending()
        let delivered = await center.deliveredRequests()
        // Read the store after the awaits and compute without suspending: the plan and the diff see one revision.
        let tasks = store.tasks
        let now = clock.now()
        let others = pending.filter { !$0.id.hasPrefix(ReminderIds.plannedPrefix) }.count
        let limit = min(ReminderPlanner.limit, max(0, Self.systemLimit - others))
        let wanted = status == .authorized
            ? ReminderPlanner.plan(tasks: tasks, lists: store.lists, now: now, limit: limit, format: format())
            : []
        let diff = ReminderDiff.make(wanted: wanted, pending: pending, now: now) { snooze in
            // A snooze is worth keeping while its occurrence is still open: the task a live to-do and, for a series, the
            // snoozed occurrence not completed, skipped or detached since (a series that repeats after completion stays
            // a to-do, on its next occurrence).
            snooze.target.isOpen(in: tasks)
        }
        center.remove(ids: diff.remove)
        // A delivered reminder whose occurrence closed (here, on another device, from the widget) leaves the
        // Notification Center: its Complete would otherwise act on a task that moved on.
        center.removeDelivered(ids: ReminderDiff.staleDelivered(delivered, tasks: tasks))
        for request in diff.add {
            do {
                try await center.add(request)
            } catch {
                // The next replan tries again; one refused request does not stop the rest.
                Faults.report(area: "reminders.add", error: error)
            }
        }
    }

    /// Sign-out: every reminder of ours, pending and delivered, goes (the store is about to be wiped).
    func clear() async {
        debounce?.cancel()
        debounce = nil
        await idle()
        let pending = await center.pending().map(\.id).filter(ReminderIds.isOurs)
        center.remove(ids: pending)
        center.removeDelivered(ids: await center.delivered().filter(ReminderIds.isOurs))
    }
}
