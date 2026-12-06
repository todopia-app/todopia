// The App Group queues drained into the signed-in session (ADR 0047 §8–9; Android's `Capture.drain` into
// `PlannerSession.takeCaptured`, and the widget actions' `setDone`): on activation, when the session becomes ready, when
// the capture screen closes, when the App Group directory changes in the foreground (`GroupWatcher`) and in the refresh
// task. The shell calls them through `SessionDrain`.
import Foundation
import TPCapture
import TPCommands
import TPCore
import TPPlatform
public import TPShared

/// One queue the app drains into the store. Main actor; the queue's files are read off it inside a background-task
/// assertion (a suspended process holding the queue's lock is killed, `0xdead10cc`).
@MainActor
public protocol SessionDrain: AnyObject {
    /// Drains what is queued into `session` (hydrated). Never throws: a failure is reported and the entries stay.
    func drain(into session: PlannerSession) async
}

/// Turns one captured entry into a task (`task.create` in Inbox with the entry's id, idempotent by it). False keeps the
/// entry queued for a later drain (the store or the runner not ready).
@MainActor
public protocol CaptureSink: AnyObject {
    func take(_ entry: CaptureEntry, into session: PlannerSession) -> Bool
}

/// Lock-screen, widget and Siri captures become Inbox tasks with the id they were given at capture (Android's
/// `takeCaptured`): `task.create` with the entry's title and id, one undo step each as on Android. An entry whose task
/// already exists (a crash between the command and the queue's deletion, trashed rows included) is taken without a
/// command. Before the store holds the account's data (hydrated and bootstrapped once: `hasData`) nothing is taken:
/// the entries stay queued for the drain after the first sync.
@MainActor
public final class CommandCaptureSink: CaptureSink {
    public init() {}

    public func take(_ entry: CaptureEntry, into session: PlannerSession) -> Bool {
        guard session.hasData else { return false }
        if session.planner.reader.tasks[entry.id] != nil { return true }
        // A refusal or a failure (reported by the runner) is final for this entry: retrying it would fail the same way.
        session.planner.run(TaskEditCommands.create, TaskCreate(title: entry.title, id: entry.id))
        return true
    }
}

/// The capture queue's drain: the entries are read off the main actor, handed to the sink on it (commands are
/// main-actor), and only those the sink took leave the queue, in a second pass off the main actor. An entry that arrives
/// between the two passes keeps its batch for the next drain (the sink is idempotent by id), so a crash anywhere loses
/// nothing (Android's `Capture.drain` holds the main thread for the file work; this does not).
@MainActor
public final class CaptureQueueDrain: SessionDrain {
    private let queue: LineQueue<CaptureEntry>
    private let sink: any CaptureSink
    private let assertions: any BackgroundAssertions
    private var running = false

    public init(queue: LineQueue<CaptureEntry>, sink: any CaptureSink, assertions: any BackgroundAssertions) {
        self.queue = queue
        self.sink = sink
        self.assertions = assertions
    }

    public func drain(into session: PlannerSession) async {
        guard session.isHydrated, !running else { return }
        running = true
        defer { running = false }
        do {
            let queue = queue
            let queued = try await assertions.run("capture.peek") { try await offMain { try queue.peek() } }
            var taken: Set<String> = []
            var invalid = false
            var valid = 0
            for entry in queued {
                let title = CaptureTitle.clean(entry.title)
                guard !title.isEmpty, Ids.isUuid(entry.id) else {
                    invalid = true // the second pass drops it
                    continue
                }
                valid += 1
                let clean = title == entry.title ? entry : CaptureEntry(id: entry.id, at: entry.at, title: title)
                if sink.take(clean, into: session) { taken.insert(entry.id) }
            }
            // A batch leaves the queue only when the sink took all of its valid entries (CaptureDrain's rule).
            guard !taken.isEmpty || (invalid && valid == 0) else { return }
            let ids = taken
            let engine = session.engine
            _ = try await assertions.run("capture.drain") {
                // The tasks are on disk before their lines leave the queue: a kill in between replays the batch (the
                // sink is idempotent by id), never loses a capture.
                if !ids.isEmpty { await engine.flush() }
                return try await offMain { try CaptureDrain.drain(queue) { ids.contains($0.id) } }
            }
        } catch is CancellationError {
            return
        } catch {
            Faults.report(area: "capture.drain", error: error)
        }
    }
}

/// The action queue's drain: a widget's checkbox (the toggle intent) and a notification's Complete that the app could
/// not run at the time (`ReminderResponder`) become `task.toggleDone` through `PlannerSession.setDone`, which runs only
/// when the task's state differs and drops what no longer exists. Nothing is read before the store holds the account's
/// data (`hasData`: a task would read as gone); then every entry is handled (run, unchanged or dropped), so a batch
/// leaves the queue once all its entries were looked at. One appended between the two passes keeps its batch for the
/// next drain, where the entries already applied in this process are skipped by id (a complete-then-reopen pair is not
/// replayed). A crash between the pass and the deletion replays the batch, which the state check makes harmless. After
/// the pass `applied` asks for the widgets' snapshot to be rebuilt (it shows the optimistic state until then).
@MainActor
public final class ActionQueueDrain: SessionDrain {
    private let queue: LineQueue<ActionEntry>
    private let assertions: any BackgroundAssertions
    private let applied: @MainActor (PlannerSession) -> Void
    private var running = false
    /// Entries this process already applied (ids are UUIDs; a process sees a handful).
    private var seen: Set<String> = []

    public init(
        queue: LineQueue<ActionEntry>,
        assertions: any BackgroundAssertions,
        applied: @escaping @MainActor (PlannerSession) -> Void
    ) {
        self.queue = queue
        self.assertions = assertions
        self.applied = applied
    }

    public func drain(into session: PlannerSession) async {
        guard session.hasData, !running else { return }
        running = true
        defer { running = false }
        do {
            let queue = queue
            let queued = try await assertions.run("actions.peek") { try await offMain { try queue.peek() } }
            guard !queued.isEmpty, session.hasData else { return }
            var handled: Set<String> = []
            for entry in queued {
                if seen.insert(entry.id).inserted {
                    session.setDone(
                        taskId: entry.task, occurrence: entry.occ, done: entry.kind == .complete, anchor: entry.anchor
                    )
                }
                handled.insert(entry.id)
            }
            // The snapshot folds the entries still queued in (`WidgetSnapshot.applying`), so it may be built now.
            applied(session)
            let ids = handled
            let engine = session.engine
            _ = try await assertions.run("actions.drain") {
                // The commands' rows are on disk before the entries leave the queue (a kill in between replays them;
                // the state and anchor checks make a replay harmless).
                await engine.flush()
                return try await offMain { try queue.drain { batch in batch.allSatisfy { ids.contains($0.id) } } }
            }
        } catch is CancellationError {
            return
        } catch {
            Faults.report(area: "actions.drain", error: error)
        }
    }
}
