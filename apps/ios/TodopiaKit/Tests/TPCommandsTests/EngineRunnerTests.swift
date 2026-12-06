// No Kotlin counterpart: the runner against the real `TPSync.Engine` (in-memory persistence, a fake network on virtual
// time), wired as the app wires it — the engine's `mutate` as the sink, a `StorePlannerReader` over the engine as the
// reader, the engine's reject listener — for a few end-to-end steps.
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto
import TPSync

@MainActor
struct EngineRunnerTests {
    private let rig: EngineRig
    private let store: StorePlannerReader
    private let runner: Runner

    init() async throws {
        let t1 = task("t1") {
            $0.listID = INBOX
            $0.title = "old"
            $0.workspaceID = RIG_WS
        }
        rig = EngineRig(snapshot: PbSnapshot.with {
            $0.syncID = 5
            $0.lists = [inbox()]
            $0.tasks = [t1]
            $0.userSettings = [settings()]
        })
        try await rig.connect()
        let engine = rig.engine
        let store = StorePlannerReader(engine)
        self.store = store
        runner = Runner(
            sink: { m throws(MutationError) in try engine.mutate(m) },
            reader: { store },
            rejections: { engine.addRejectListener($0) },
            clock: FixedClock(NOW),
            environment: { CommandEnvironment(zone: ZONE, locale: UK, themeScheme: themeScheme) }
        )
    }

    private func pushed() -> [PbMutation] { rig.socket?.pushes().flatMap(\.mutations) ?? [] }

    @Test func createEditUndoRedoGoThroughTheEngine() async throws {
        let created = runner.execute(TaskEditCommands.create, TaskCreate(title: "Buy milk"))
        guard case let .ran(.taskCreated(id)?) = created else {
            Issue.record("not created: \(created)")
            return
        }
        #expect(rig.engine.tasks[id]?.title == "Buy milk")
        #expect(rig.engine.tasks[id]?.listID == INBOX)
        // The step left at once (a push in flight); the runner stamped it.
        let first = try #require(pushed().first)
        #expect(first.op == .create && first.id == id && !first.clientMutID.isEmpty)
        try await rig.ack([first.clientMutID], from: 6)

        #expect(runner.run(TaskEditCommands.rename, TaskRename("t1", "new")))
        #expect(rig.engine.tasks["t1"]?.title == "new")
        #expect(runner.lastUndoLabel == UndoLabel(id: "task.rename", title: "Rename task"))

        #expect(runner.undo())
        #expect(rig.engine.tasks["t1"]?.title == "old")
        #expect(runner.canRedo)
        #expect(runner.redo())
        #expect(rig.engine.tasks["t1"]?.title == "new")

        // Undo twice more: the rename, then the create (a PURGE of the new task).
        #expect(runner.undo())
        #expect(runner.undo())
        #expect(rig.engine.tasks[id] == nil)
        #expect(!runner.canUndo)
        // The undone steps are queued for the server like any other (the push in flight holds the first of them).
        #expect(rig.engine.pending > 0)
        await rig.finish()
    }

    @Test func aRejectRollsTheStepBackAndDropsItsEntry() async throws {
        #expect(runner.run(TaskEditCommands.setPriority, TaskPriority("t1", 3)))
        #expect(rig.engine.tasks["t1"]?.priority == 3)
        #expect(runner.canUndo)
        let m = try #require(pushed().last)
        #expect(m.op == .update && m.id == "t1" && m.paths == ["priority"])
        let changes = Counter()
        let token = runner.addHistoryListener { changes.n += 1 }

        try await rig.reject(m.clientMutID, .invalid)

        // The engine rolled the step back; the entry that would undo it is gone.
        #expect(rig.engine.tasks["t1"]?.priority == 0)
        #expect(!runner.canUndo)
        #expect(runner.lastUndoLabel == nil)
        #expect(changes.n == 1)
        // The runner keeps working on the engine.
        #expect(runner.run(TaskEditCommands.rename, TaskRename("t1", "after")))
        #expect(rig.engine.tasks["t1"]?.title == "after")
        #expect(runner.canUndo)
        token.cancel()
        await rig.finish()
    }

    @Test func theStoreReaderSeesEveryStepBeforeTheNextOneIsComputed() async throws {
        // Move up / down read the sibling order the previous press wrote: two presses, one coalesced entry.
        #expect(runner.run(TaskEditCommands.create, TaskCreate(title: "second")))
        let ids = store.tasksIn(INBOX).map(\.id)
        #expect(ids.count == 2 && ids.first == "t1")
        let second = try #require(ids.last)
        #expect(runner.run(TaskPlaceCommands.moveUp, TaskRef(second)))
        #expect(store.tasksIn(INBOX).map(\.id) == [second, "t1"])
        #expect(!runner.available(TaskPlaceCommands.moveUp, TaskRef(second)))
        #expect(runner.run(TaskPlaceCommands.moveDown, TaskRef(second)))
        #expect(store.tasksIn(INBOX).map(\.id) == ["t1", second])
        #expect(runner.undo())
        #expect(store.tasksIn(INBOX).map(\.id) == ["t1", second], "the presses were one step; the create stays")
        #expect(runner.lastUndoLabel?.id == "task.create")
        await rig.finish()
    }
}
