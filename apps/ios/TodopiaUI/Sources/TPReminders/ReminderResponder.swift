// Port of the notification's side of apps/android/feature/reminders (`ReminderEngine.complete`, `snooze`,
// `onSnoozeDue`; `ReminderReceiver`; the tap's `ReminderIntents.openTask`): what a tap, Complete and Snooze do. The
// system delivers a notification and its action to `ReminderNotificationDelegate`, which hands plain values here.
import Foundation
public import TPShared
import TPCore
import TPSync

/// The app's side of a notification: what the shell lends this module. Main actor.
public protocol ReminderHost: AnyObject {
    /// A tap on a notification: open the task (the occurrence of a due-mode series when `target.occurrence` is set),
    /// as the deep link `target.url` does.
    func openTask(_ target: ReminderTarget)

    /// The notification's Complete: close the task, or one occurrence of a repeating task, as the done command does. For
    /// a series `target.anchor` is the occurrence's day: a series that repeats after completion stays open, so the host
    /// completes only while the series is still on that day (a late Complete must not close the next occurrence).
    /// Returns true when the command ran and false when the app is not ready (the store is not hydrated yet): the
    /// responder then queues the completion for the app to drain. May wait for the store; it is cancelled when the
    /// time the system gives a background action runs short.
    func completeTask(_ target: ReminderTarget) async -> Bool

    /// Whether the editor of the task is open on screen: its reminder then shows no banner.
    func isEditing(taskId: String) -> Bool
}

/// What the user did with a notification.
public nonisolated enum ReminderAction: Hashable, Sendable {
    /// A tap on the notification.
    case open
    case complete
    case snooze

    /// The action a system action identifier names; nil for a dismissal or one that is not ours.
    public init?(identifier: String) {
        switch identifier {
        case "com.apple.UNNotificationDefaultActionIdentifier": self = .open
        case ReminderCategory.complete: self = .complete
        case ReminderCategory.snooze: self = .snooze
        default: return nil
        }
    }
}

/// How a notification that arrives while the app is open is shown.
public enum ReminderPresentation: Hashable, Sendable {
    case banner
    case silent
}

public final class ReminderResponder {
    /// What a background action may take: the system gives about thirty seconds; the store waits at most this long
    /// before the completion is queued instead.
    static let completeBudgetMs: Int64 = 8_000

    public weak var host: (any ReminderHost)? {
        didSet {
            // A cold launch from a tap: the delegate heard the tap before the shell was there.
            if let host, let target = unopened {
                unopened = nil
                host.openTask(target)
            }
        }
    }

    private let center: any ReminderNotificationCenter
    private let queue: LineQueue<ActionEntry>?
    private let clock: any Clock
    private let timers: any SyncScheduler
    private var unopened: ReminderTarget?

    public init(
        center: any ReminderNotificationCenter,
        actionQueue: LineQueue<ActionEntry>?,
        clock: any Clock,
        timers: any SyncScheduler
    ) {
        self.center = center
        self.queue = actionQueue
        self.clock = clock
        self.timers = timers
    }

    /// A tap or an action on a notification whose content is `request`.
    public func handle(_ action: ReminderAction, on request: ReminderRequest) async {
        switch action {
        case .open: open(request.target)
        case .complete: await complete(request)
        case .snooze: await snooze(request)
        }
    }

    /// Shown as a banner unless the task's editor is open or the notification is more than an hour late (a device that was
    /// off, the app reopened hours after: the reminder is no longer news).
    public func presentation(of request: ReminderRequest) -> ReminderPresentation {
        if host?.isEditing(taskId: request.target.taskId) == true { return .silent }
        if ReminderPlanner.isTooLate(fireAt: request.fireAt, now: clock.now()) { return .silent }
        return .banner
    }

    // MARK: Actions

    private func open(_ target: ReminderTarget) {
        if let host { host.openTask(target) } else { unopened = target }
    }

    /// The host's completion within the budget; otherwise one line in the action queue, which the app drains into the
    /// same command (idempotent by the entry's id, so a late finish of the host's call is harmless). The notification's
    /// snooze, if any, goes: the task is done.
    private func complete(_ request: ReminderRequest) async {
        let target = request.target
        center.remove(ids: [ReminderIds.snooze(target)])
        if let host, await withinBudget({ await host.completeTask(target) }) { return }
        enqueueCompletion(request)
    }

    /// The same notification again ten minutes on, as a request of its own. The delivered one is already gone (the
    /// system dismisses a notification when its action runs).
    private func snooze(_ request: ReminderRequest) async {
        let again = request.snoozed(until: clock.now().addingTimeInterval(ReminderCategory.snoozeInterval))
        do {
            try await center.add(again)
        } catch {
            Faults.report(area: "reminders.snooze", error: error)
        }
    }

    private func enqueueCompletion(_ request: ReminderRequest) {
        let entry = ActionEntry(
            id: Self.entryId(request.id),
            kind: .complete,
            task: request.target.taskId,
            occ: request.target.occurrence,
            at: clock.now().epochMillis,
            anchor: request.target.anchor
        )
        do {
            guard let queue else { throw ReminderError.noActionQueue }
            try queue.append(entry)
        } catch {
            // Nothing more can be done from here: the notification is dismissed; the task stays open.
            Faults.report(area: "reminders.complete", error: error)
        }
    }

    /// A UUID derived from the notification's identifier: a second tap of the same notification (or a retry) is the same
    /// entry, which the drain applies once.
    static func entryId(_ requestId: String) -> String {
        do {
            return try Ids.uuidv5(namespace: "6ba7b810-9dad-11d1-80b4-00c04fd430c8", name: requestId)
        } catch {
            Faults.report(area: "reminders.complete", error: error)
            return Ids.uuidv7()
        }
    }

    /// Runs `work` and answers its result, or false when `completeBudgetMs` passes first (then `work` is cancelled).
    private func withinBudget(_ work: @escaping () async -> Bool) async -> Bool {
        let race = Race()
        return await withCheckedContinuation { continuation in
            race.continuation = continuation
            race.task = Task { race.settle(await work()) }
            race.timer = timers.schedule(afterMs: Self.completeBudgetMs) { race.settle(false) }
        }
    }

    /// The first of the host's answer and the budget settles it; the other is ignored.
    private final class Race {
        var continuation: CheckedContinuation<Bool, Never>?
        var task: Task<Void, Never>?
        var timer: (any ScheduledAction)?

        func settle(_ result: Bool) {
            guard let continuation else { return }
            self.continuation = nil
            timer?.cancel()
            if !result { task?.cancel() }
            continuation.resume(returning: result)
        }
    }
}

enum ReminderError: Error {
    /// The App Group's container is not available to this process (a build without the entitlement).
    case noActionQueue
}
