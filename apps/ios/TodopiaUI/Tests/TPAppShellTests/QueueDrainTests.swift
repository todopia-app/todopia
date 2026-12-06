// The App Group queues drained into the session through the runner (Android's `takeCaptured` and `setDone`): a capture
// becomes one Inbox task, idempotent by its id across a crash's redelivery and kept before the store has data; a
// widget action toggles only when the task's state differs and drops what is gone; another process's append while the
// app is on screen is drained by the directory watch.
import Foundation
import Testing
import TPCommands
import TPCore
import TPModel
import TPProto
import TPShared
import TPSync
@testable import TPAppShell

let inboxID = "01900000-0000-7000-8000-0000000000c1"

/// What the server's first bootstrap gives the rig's account: the Inbox, the settings row, and `tasks`.
func seededSnapshot(tasks: [PbTask] = [], timezone: String = "UTC") -> PbSnapshot {
    PbSnapshot.with {
        $0.syncID = 3
        $0.lists = [PbList.with {
            $0.id = inboxID
            $0.workspaceID = workspaceA
            $0.name = "Inbox"
            $0.sortKey = "a"
            $0.kind = .inbox
        }]
        $0.tasks = tasks
        $0.userSettings = [PbUserSettings.with {
            $0.id = "01900000-0000-7000-8000-0000000000c2"
            $0.userID = userA
            $0.timezone = timezone
        }]
    }
}

/// An Inbox task row of the seed.
func seededTask(_ id: String, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    var t = PbTask()
    t.id = id
    t.workspaceID = workspaceA
    t.listID = inboxID
    t.title = "seeded"
    t.sortKey = "b"
    t.status = .todo
    over(&t)
    return t
}

extension ShellRig {
    /// Launched, on screen, bootstrapped with `snapshot` and in step.
    func ready(_ snapshot: PbSnapshot = seededSnapshot()) async throws -> PlannerSession {
        http.snapshot = snapshot
        await launch()
        shell.phaseChanged(.active)
        try await connect()
        let session = try #require(shell.session)
        #expect(session.hasData)
        await shell.awaitDrains()
        return session
    }
}

/// Counts the runner's new undo steps.
@MainActor
final class StepCounter {
    private(set) var steps: [UndoStep] = []
    private var token: ListenerToken?

    init(_ runner: Runner) {
        token = runner.addStepListener { [weak self] in self?.steps.append($0) }
    }
}

@MainActor
@Suite(.serialized)
struct QueueDrainTests {
    @Test func capturesBecomeOneInboxTaskEachAndARedeliveryAddsNothing() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let first = captureEntry("buy milk")
        let second = captureEntry("call the bank")
        try rig.group.captureQueue.append(first)
        try rig.group.captureQueue.append(second)

        let session = try await rig.ready()
        #expect(await eventually(rig) { session.engine.tasks[second.id] != nil })
        let task = try #require(session.engine.tasks[first.id])
        #expect(task.title == "buy milk")
        #expect(task.listID == inboxID)
        #expect(try rig.group.captureQueue.peek().isEmpty)
        #expect(rig.assertions.begun.contains("capture.peek"))
        #expect(rig.assertions.begun.contains("capture.drain"))

        // A crash between the command and the queue's deletion delivers the same entry again.
        let steps = StepCounter(session.planner.runner)
        try rig.group.captureQueue.append(first)
        rig.shell.queuesChanged()
        await rig.shell.awaitDrains()
        #expect(try rig.group.captureQueue.peek().isEmpty)
        #expect(session.engine.tasks.values.filter { $0.title == "buy milk" }.count == 1)
        #expect(steps.steps.isEmpty)
        #expect(rig.assertions.open.isEmpty)
    }

    @Test func aCaptureOfATaskInTheTrashIsTakenWithoutACommand() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id) {
            $0.deletedAt = Instants.timestamp(of: Date())
            $0.trashBatchID = Ids.uuidv7()
        }]))
        let steps = StepCounter(session.planner.runner)
        #expect(CommandCaptureSink().take(CaptureEntry(id: id, at: 1, title: "again"), into: session))
        #expect(steps.steps.isEmpty)
    }

    @Test func entriesStayQueuedUntilTheStoreHasData() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        rig.loads.close() // the database read has not finished
        rig.shell.start()
        await rig.shell.awaitLaunch()
        rig.shell.phaseChanged(.active)
        let session = try #require(rig.shell.session)
        #expect(!session.isHydrated)
        let entry = captureEntry("water the plants")
        try rig.group.captureQueue.append(entry)
        #expect(!CommandCaptureSink().take(entry, into: session))
        rig.shell.queuesChanged()
        await rig.shell.awaitDrains()
        #expect(try rig.group.captureQueue.peek() == [entry])

        // Hydrated but never bootstrapped (a fresh sign-in): still kept, the store has no Inbox yet.
        rig.loads.open()
        await session.awaitHydrated()
        #expect(session.isHydrated)
        #expect(!CommandCaptureSink().take(entry, into: session))
        await rig.shell.awaitDrains()
        #expect(try rig.group.captureQueue.peek() == [entry])

        // The first sync brings the Inbox; the drain after it takes the entry.
        rig.http.snapshot = seededSnapshot()
        try await rig.connect()
        #expect(await eventually(rig) { session.engine.tasks[entry.id] != nil })
        // The drain removes the line only after the engine's write reached the disk (flush before dequeue).
        await rig.shell.awaitDrains()
        #expect(try rig.group.captureQueue.peek().isEmpty)
    }

    @Test func widgetActionsToggleOnlyWhenTheStateDiffersAndDropWhatIsGone() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id)]))
        let steps = StepCounter(session.planner.runner)
        var rebuilt = 0
        rig.shell.rebuildWidgetSnapshot = { _ in rebuilt += 1 }
        func action(_ kind: ActionEntry.Kind, _ task: String, occ: String? = nil) throws {
            try rig.group.actionQueue.append(ActionEntry(id: Ids.uuidv7(), kind: kind, task: task, occ: occ, at: 1))
        }

        try action(.complete, id)
        try action(.complete, id) // a second tap of a stale widget
        try action(.complete, Ids.uuidv7()) // a task deleted meanwhile
        rig.shell.queuesChanged()
        await rig.shell.awaitDrains()
        #expect(session.engine.tasks[id]?.status == .done)
        #expect(steps.steps.map(\.label.id) == [TaskCloseCommands.toggleDone.id])
        #expect(try rig.group.actionQueue.peek().isEmpty)
        #expect(rebuilt == 1)
        #expect(rig.assertions.begun.contains("actions.peek"))
        #expect(rig.assertions.begun.contains("actions.drain"))

        try action(.reopen, id)
        try action(.reopen, id)
        // A task that is no series has no occurrence to complete or reopen.
        try action(.complete, id, occ: "2026-01-02")
        rig.shell.queuesChanged()
        await rig.shell.awaitDrains()
        #expect(session.engine.tasks[id]?.status == .todo)
        #expect(steps.steps.count == 2)
        #expect(try rig.group.actionQueue.peek().isEmpty)
        #expect(rig.assertions.open.isEmpty)
    }

    @Test func anOccurrenceIsCompletedOnceAndAReopenOfItDoesNothing() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let id = Ids.uuidv7()
        let today = localToday()
        let session = try await rig.ready(seededSnapshot(tasks: [seededTask(id) {
            $0.scheduleKind = .allDay
            $0.startDate = isoOfEpochDay(today)
            $0.endDate = isoOfEpochDay(today)
            $0.rrule = "FREQ=DAILY"
            $0.repeatMode = .due
        }]))
        let steps = StepCounter(session.planner.runner)
        let occ = isoOfEpochDay(today)
        #expect(session.setDone(taskId: id, occurrence: occ, done: false) == id) // open already: nothing runs
        #expect(steps.steps.isEmpty)
        let holder = session.setDone(taskId: id, occurrence: occ, done: true)
        #expect(holder != nil)
        #expect(steps.steps.count == 1)
        #expect(session.setDone(taskId: id, occurrence: occ, done: true) == nil) // no longer an occurrence: stale
        #expect(steps.steps.count == 1)
        #expect(session.engine.tasks[id]?.isClosed == false) // the series goes on
    }

    @Test func anAppendFromAnotherProcessWhileOnScreenIsDrained() async throws {
        let rig = try ShellRig()
        defer { rig.remove() }
        let session = try await rig.ready()
        let entry = captureEntry("from the widget")
        try rig.group.captureQueue.append(entry) // the directory gains the queue's file
        let clock = ContinuousClock()
        let end = clock.now + .seconds(5)
        while session.engine.tasks[entry.id] == nil, clock.now < end {
            try await Task.sleep(for: .milliseconds(20)) // the source's event arrives on the main queue
            rig.scheduler.advance(by: GroupWatcher.debounceMs)
            await rig.settle(2)
        }
        #expect(session.engine.tasks[entry.id] != nil)
        // The line leaves the queue once the task is on disk (the drain flushes first).
        await rig.shell.awaitDrains()
        #expect(try rig.group.captureQueue.peek().isEmpty)

        // Off screen nothing watches: the next activation drains.
        rig.shell.phaseChanged(.background)
        let later = captureEntry("while away")
        try rig.group.captureQueue.append(later)
        try await Task.sleep(for: .milliseconds(100))
        rig.scheduler.advance(by: GroupWatcher.debounceMs)
        await rig.settle()
        #expect(session.engine.tasks[later.id] == nil)
        rig.shell.phaseChanged(.active)
        #expect(await eventually(rig) { session.engine.tasks[later.id] != nil })
    }
}
