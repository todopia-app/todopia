// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/RunnerTest.kt
// web/src/lib/commands/runner.svelte.test.ts and runner.run.test.ts (the history: stamping, undo / redo from the
// pre-image, stacks, rejects, coalescing ADR 0008, `undo: false` ADR 0011). Keys, sequences, the palette's meta and the
// reject notice are the UI's, so their cases are not ported.
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto
import TPSync

private func live(_ ctx: CommandContext, _ id: String) -> PbTask? {
    guard let t = ctx.reader.tasks[id], !t.hasDeletedAt else { return nil }
    return t
}

private struct Rename: Sendable {
    let id: String
    let title: String
    init(_ id: String, _ title: String) {
        self.id = id
        self.title = title
    }
}

private let rename = Command<Rename>("task.rename", "Rename task", available: { ctx, a in live(ctx, a.id) != nil }) {
    ctx, a in
    live(ctx, a.id).map { .data(mutations: [renameTask($0, a.title)]) }
}

private let delete = Command<TaskRef>("task.delete", "Delete task", available: { ctx, a in live(ctx, a.id) != nil }) {
    ctx, a in
    live(ctx, a.id).map { .data(mutations: [trashTask($0)]) }
}

private let empty = Command<TaskRef>("task.toggleDone", "Complete") { _, _ in .data(mutations: []) }

private let nothing = Command<TaskRef>("task.startRename", "Rename") { _, _ in nil }

/// An effect (Kotlin's `Effect("signed out")`: effects are a closed enum here, so any case stands in).
private let signedOut = CommandEffect.confirmEmpty(entries: 7)

private let effect = Command<Void>("account.signOut", "Sign out") { _, _ in .effect(signedOut) }

private func priorityOfT1(_ id: String = "task.setPriority", info: StepInfo? = nil) -> Command<Int> {
    Command<Int>(id, "Set priority") { ctx, p in live(ctx, "t1").map { .data(mutations: [setPriority($0, p)], info: info) } }
}

@MainActor
struct RunnerTests {
    private var h = Harness(FakeStore(tasks: [task("t1") { $0.title = "old" }]))

    private func title() -> String? { h.task("t1")?.title }

    @Test func whenUnavailableNothingIsSentAndNothingIsOnTheStack() {
        #expect(!h.available(rename, Rename("nope", "x")))
        #expect(h.run(rename, Rename("nope", "x")).isUnavailable)
        #expect(!h.runner.run(rename, Rename("nope", "x")))
        #expect(h.store.calls.isEmpty)
        #expect(!h.runner.canUndo)
    }

    @Test func aNullResultOrAnEmptyStepIsUnavailableAndChangesNothing() {
        #expect(h.run(nothing, TaskRef("t1")).isUnavailable)
        #expect(h.run(empty, TaskRef("t1")).isUnavailable)
        #expect(!h.available(nothing, TaskRef("t1")))
        #expect(h.store.calls.isEmpty)
        #expect(!h.runner.canUndo)
    }

    @Test func renameUndoRedoEveryApplicationHasFreshClientMutIds() {
        #expect(h.runner.run(rename, Rename("t1", "new")))
        #expect(title() == "new")
        #expect(h.runner.canUndo)
        #expect(h.runner.lastUndoLabel == UndoLabel(id: "task.rename", title: "Rename task"))
        #expect(h.runner.undo())
        #expect(title() == "old")
        #expect(!h.runner.canUndo && h.runner.canRedo)
        #expect(h.runner.lastUndoLabel == nil)
        #expect(h.runner.redo())
        #expect(title() == "new")
        #expect(h.runner.canUndo && !h.runner.canRedo)
        h.runner.undo()
        #expect(title() == "old")
        let ids = h.store.sent.map(\.clientMutID)
        #expect(ids.count == 4)
        #expect(ids.allSatisfy { !$0.isEmpty })
        #expect(Set(ids).count == 4)
        #expect(!h.runner.undo(), "nothing left to undo")
    }

    @Test func deleteUndoRedoUndoAFreshBatchPerDeleteEachRestoreCarriesItsDeletesBatch() throws {
        h.run(delete, TaskRef("t1"))
        #expect(h.task("t1")?.hasDeletedAt == true)
        h.runner.undo()
        h.runner.redo()
        h.runner.undo()
        let sent = h.store.sent
        try #require(sent.count == 4)
        let (d1, r1, d2, r2) = (sent[0], sent[1], sent[2], sent[3])
        #expect([d1.op, r1.op, d2.op, r2.op] == [.delete, .restore, .delete, .restore])
        #expect(d1.trashBatchID != "")
        #expect(d2.trashBatchID != "")
        #expect(d1.trashBatchID != d2.trashBatchID)
        #expect(d1.trashBatchID == r1.trashBatchID)
        #expect(d2.trashBatchID == r2.trashBatchID)
        #expect(h.task("t1")?.hasDeletedAt == false)
    }

    @Test func aRemoteEditBetweenUndoAndRedoIsRestoredByTheNextUndoNotTheStaleValue() {
        h.run(rename, Rename("t1", "new"))
        h.runner.undo()
        h.store.tasks["t1"] = task("t1") { $0.title = "remote" }
        h.runner.redo()
        #expect(title() == "new")
        h.runner.undo()
        #expect(title() == "remote")
    }

    @Test func eachStackHoldsAtMost100EntriesTheOldestIsDropped() {
        for i in 0...100 { h.run(rename, Rename("t1", "v\(i)")) }
        for _ in 0..<100 {
            #expect(h.runner.canUndo)
            h.runner.undo()
        }
        #expect(!h.runner.canUndo)
        #expect(title() == "v0")
        // The redo stack is bounded too.
        for _ in 0..<100 { #expect(h.runner.redo()) }
        #expect(!h.runner.redo())
        #expect(title() == "v100")
    }

    @Test func theDepthOptionOverridesTheDefault() {
        let h = Harness(FakeStore(tasks: [task("t1") { $0.title = "old" }]), depth: 2)
        for t in ["a", "b", "c"] { h.run(rename, Rename("t1", t)) }
        h.runner.undo()
        h.runner.undo()
        #expect(!h.runner.canUndo)
        #expect(h.task("t1")?.title == "a")
    }

    @Test func aNewCommandAfterAnUndoClearsRedo() {
        h.run(rename, Rename("t1", "new"))
        h.runner.undo()
        #expect(h.runner.canRedo)
        h.run(rename, Rename("t1", "other"))
        #expect(!h.runner.canRedo)
    }

    @Test func aRejectOfAnUndoDropsItsRedoEntry() {
        h.run(rename, Rename("t1", "new"))
        h.runner.undo()
        #expect(h.runner.canRedo)
        h.store.reject(h.store.calls[1][0])
        #expect(!h.runner.canRedo)
        #expect(!h.runner.canUndo)
        // No stuck state: the runner keeps working.
        h.run(rename, Rename("t1", "again"))
        #expect(h.runner.canUndo)
    }

    @Test func aRejectRemovesExactlyTheEntryHoldingThatMutationsInverse() {
        h.run(rename, Rename("t1", "a"))
        h.run(rename, Rename("t1", "b"))
        h.store.reject(h.store.calls[1][0])
        h.runner.undo() // undoes "a" (the inverse of "b" is gone)
        #expect(title() == "old")
        #expect(!h.runner.canUndo)
        // A reject of a mutation whose entry already left the stacks changes nothing.
        h.store.reject(h.store.calls[0][0])
        #expect(h.runner.canRedo)
    }

    @Test func anEffectReturnsItsValueAndLeavesTheStacksAlone() {
        h.run(rename, Rename("t1", "new"))
        h.run(rename, Rename("t1", "newer"))
        h.runner.undo()
        #expect(h.run(effect).effect == signedOut)
        #expect(h.runner.run(effect))
        #expect(h.runner.canUndo && h.runner.canRedo)
    }

    @Test func aDataStepReturnsItsInfo() {
        let withInfo = Command<Void>("task.rename", "Rename task") { ctx, _ in
            live(ctx, "t1").map { .data(mutations: [renameTask($0, "x")], info: .taskCreated(id: "t1")) }
        }
        let out = h.run(withInfo)
        #expect(out.ran)
        #expect(out.info == .taskCreated(id: "t1"))
    }

    @Test func historyListenersFireBeforeTheCommandRunsOncePerRunUndoOrRedo() {
        let order = Log()
        let logged = Command<Rename>("task.rename", "Rename task") { ctx, a in
            MainActor.assumeIsolated { order.add("run") }
            return live(ctx, a.id).map { .data(mutations: [renameTask($0, a.title)]) }
        }
        let off = h.runner.addHistoryListener { order.add("change") }
        h.run(logged, Rename("t1", "new"))
        h.runner.undo()
        h.runner.redo()
        #expect(order.entries == ["change", "run", "change", "change"])
        // An unavailable command fires nothing.
        h.run(rename, Rename("nope", "x"))
        #expect(order.entries.count == 4)
        off.cancel()
        h.runner.undo()
        #expect(order.entries.count == 4)
    }

    @Test func aRejectThatDropsAnEntryFiresTheHistoryListeners() {
        h.run(rename, Rename("t1", "new"))
        let changes = Counter()
        let token = h.runner.addHistoryListener { changes.n += 1 }
        h.store.reject(h.store.calls[0][0])
        #expect(changes.n == 1)
        h.store.reject(h.store.calls[0][0])
        #expect(changes.n == 1, "no entry left to drop")
        token.cancel()
    }

    @Test func closeUnsubscribesFromRejects() {
        #expect(h.store.rejectListenerCount == 1)
        h.runner.close()
        #expect(h.store.rejectListenerCount == 0)
    }

    /// Kotlin's `aRunInsideARunningCommandThrows`: ADR 0005's refusal is a broken contract, so here it traps (an exit
    /// test). The store saw nothing before it.
    #if os(macOS) // exit tests run only on the host (Swift Testing has none on iOS)
    @Test func aRunInsideARunningCommandTraps() async {
        await #expect(processExitsWith: .failure) {
            await MainActor.run {
                let h = Harness(FakeStore(tasks: [task("t1") { $0.title = "old" }]))
                let nested = Command<Void>("task.rename", "Rename task") { _, _ in
                    MainActor.assumeIsolated { _ = h.run(rename, Rename("t1", "inner")) }
                    return .data(mutations: [])
                }
                h.run(nested)
            }
        }
    }
    #endif

    /// An undo inside a running command traps too (Kotlin throws; the web's `app.undo` is the UI's here).
    #if os(macOS) // exit tests run only on the host (Swift Testing has none on iOS)
    @Test func anUndoInsideARunningCommandTraps() async {
        await #expect(processExitsWith: .failure) {
            await MainActor.run {
                let h = Harness(FakeStore(tasks: [task("t1") { $0.title = "old" }]))
                h.run(rename, Rename("t1", "new"))
                let nested = Command<Void>("task.rename", "Rename task") { _, _ in
                    MainActor.assumeIsolated { _ = h.runner.undo() }
                    return .data(mutations: [])
                }
                h.run(nested)
            }
        }
    }
    #endif

    @Test func theLabelFollowsTheTopOfTheUndoStack() {
        let prio = priorityOfT1()
        h.run(rename, Rename("t1", "new"))
        h.run(prio, 2)
        #expect(h.runner.lastUndoLabel?.id == "task.setPriority")
        h.runner.undo()
        #expect(h.runner.lastUndoLabel?.id == "task.rename")
        h.runner.redo()
        #expect(h.runner.lastUndoLabel?.id == "task.setPriority")
    }

    /// Observation (Swift's own): `canUndo` notifies a view that read it when a step lands.
    @Test func canUndoIsObservable() {
        let changed = Counter()
        withObservationTracking {
            _ = h.runner.canUndo
        } onChange: {
            MainActor.assumeIsolated { changed.n += 1 }
        }
        h.run(rename, Rename("t1", "new"))
        #expect(changed.n == 1)
    }
}

/// What a listener saw, in order.
@MainActor
final class Log {
    private(set) var entries: [String] = []
    func add(_ s: String) { entries.append(s) }
}

@MainActor
final class Counter {
    var n = 0
}

// MARK: - Coalescing (ADR 0008)

/// The coalescing key and the extra task of the next rename, shared with the commands' closures.
@MainActor
private final class CoalesceKnobs {
    var key: String? = "desc:t1:s1"
    /// Another task the next rename also renames (a run outside the entry's footprint).
    var also: String?
}

@MainActor
struct CoalescingTests {
    private let knobs = CoalesceKnobs()
    private let h = Harness(FakeStore(tasks: [task("t1") { $0.title = "old" }, task("t2") { $0.title = "other" }]))

    private var coalescing: Command<Rename> {
        let knobs = knobs
        return Command<Rename>("task.rename", "Rename task") { ctx, a in
            let (key, also) = MainActor.assumeIsolated { (knobs.key, knobs.also) }
            let ms = [a.id, also].compactMap { $0 }.compactMap { live(ctx, $0) }.map { renameTask($0, a.title) }
            return .data(mutations: ms, coalesce: key)
        }
    }

    private let priority = priorityOfT1()

    /// A data step without an inverse (its target is unknown): applied, but nothing is pushed.
    private let ghost = Command<Void>("task.delete", "Rename a task the store does not have") { _, _ in
        .data(mutations: [renameTask(task("ghost"), "x")])
    }

    private func title() -> String? { h.task("t1")?.title }

    private func rename(_ t: String, sourceLocation: SourceLocation = #_sourceLocation) {
        #expect(h.runner.run(coalescing, Rename("t1", t)), sourceLocation: sourceLocation)
    }

    /// Undoes until the stack is empty; the number of entries it held.
    private func undoAll() -> Int {
        var n = 0
        while h.runner.canUndo {
            h.runner.undo()
            n += 1
        }
        return n
    }

    @Test func twoRunsWithTheSameKeyBothSentOneUndoEntry() {
        rename("B")
        rename("C")
        #expect(h.store.calls.count == 2)
        #expect(title() == "C")
        h.runner.undo()
        #expect(title() == "old")
        #expect(!h.runner.canUndo)
    }

    @Test func redoReappliesTheLatestForwardState() {
        rename("B")
        rename("C")
        rename("D")
        h.runner.undo()
        #expect(title() == "old")
        h.runner.redo()
        #expect(title() == "D")
        #expect(!h.runner.canRedo)
        h.runner.undo()
        #expect(title() == "old")
    }

    @Test func aDifferentCommandInBetweenEndsTheMerge() {
        rename("B")
        #expect(h.runner.run(priority, 2))
        rename("C")
        h.runner.undo()
        #expect(title() == "B")
        #expect(h.task("t1")?.priority == 2)
        #expect(undoAll() == 2)
        #expect(title() == "old")
        #expect(h.task("t1")?.priority == 0)
    }

    @Test func aDifferentKeyStartsANewEntry() {
        rename("B")
        knobs.key = "desc:t1:s2"
        rename("C")
        h.runner.undo()
        #expect(title() == "B")
        #expect(undoAll() == 1)
        #expect(title() == "old")
    }

    @Test func aResultWithoutAKeyNeverMerges() {
        knobs.key = nil
        rename("B")
        rename("C")
        #expect(undoAll() == 2)
        #expect(title() == "old")
    }

    @Test func afterAnUndoOrARedoARunWithTheOldKeyStartsANewEntry() {
        rename("B")
        rename("C")
        h.runner.undo()
        h.runner.redo()
        #expect(title() == "C")
        rename("D")
        h.runner.undo()
        #expect(title() == "C")
        h.runner.undo()
        #expect(title() == "old")
        #expect(!h.runner.canUndo)

        rename("E")
        h.runner.undo()
        rename("F")
        h.runner.undo()
        #expect(title() == "old")
        #expect(!h.runner.canUndo)
    }

    @Test func anEffectRunAndAnUnavailableRunInBetweenKeepTheMergeOpen() {
        rename("B")
        #expect(h.run(effect).effect == signedOut)
        #expect(h.run(nothing, TaskRef("t1")).isUnavailable)
        rename("C")
        #expect(undoAll() == 1)
        #expect(title() == "old")
    }

    @Test func aDataRunThatPushesNothingInBetweenEndsTheMerge() {
        rename("B")
        #expect(h.runner.run(ghost))
        rename("C")
        h.runner.undo()
        #expect(title() == "B")
        #expect(undoAll() == 1)
        #expect(title() == "old")
    }

    @Test func aSameKeyRunOutsideTheEntrysFootprintIsItsOwnEntry() {
        rename("B")
        knobs.also = "t2"
        rename("C")
        #expect(h.task("t2")?.title == "C")
        h.runner.undo()
        #expect(title() == "B")
        #expect(h.task("t2")?.title == "other")
        h.runner.undo()
        #expect(title() == "old")
        #expect(!h.runner.canUndo)
    }

    @Test func afterARunOutsideTheFootprintTheNextRunWithTheKeyMergesIntoTheNewEntry() {
        rename("B")
        knobs.also = "t2"
        rename("C")
        rename("D")
        #expect(undoAll() == 2)
        #expect(title() == "old")
        #expect(h.task("t2")?.title == "other")
    }

    @Test func aRejectOfTheMergedRunsMutationDropsTheCoalescedEntry() {
        rename("B")
        rename("C")
        let changes = Counter()
        let token = h.runner.addHistoryListener { changes.n += 1 }
        h.store.reject(h.store.calls[1][0])
        #expect(!h.runner.canUndo)
        #expect(changes.n == 1)
        // The first run's id still belonged to the same (now dropped) entry: nothing else to drop.
        h.store.reject(h.store.calls[0][0])
        #expect(changes.n == 1)
        token.cancel()
    }

    @Test func aRejectOfTheFirstRunsMutationDropsTheCoalescedEntryToo() {
        rename("B")
        rename("C")
        h.store.reject(h.store.calls[0][0])
        #expect(!h.runner.canUndo)
        rename("D")
        h.runner.undo()
        #expect(title() == "C")
    }
}

// MARK: - undo: false (ADR 0011)

private struct Pref: Sendable {
    let day: Int
}

private let pref = Command<Pref>("settings.weekStart", "Week start") { ctx, a in
    ctx.reader.settings.flatMap { setWeekStart($0, a.day) }.map { .data(mutations: [$0], undo: false) }
}

private let renameKeyed = Command<Rename>("task.rename", "Rename task") { ctx, a in
    live(ctx, a.id).map { .data(mutations: [renameTask($0, a.title)], coalesce: "desc:t1:s1") }
}

@MainActor
struct NonUndoableTests {
    private let priority = priorityOfT1()

    private let h = Harness(
        FakeStore(tasks: [task("t1") { $0.title = "old" }], settings: settings { $0.weekStart = 1 })
    )

    private func title() -> String? { h.task("t1")?.title }

    private func weekStart() -> UInt32? { h.store.settings?.weekStart }

    private func pref(_ day: Int, sourceLocation: SourceLocation = #_sourceLocation) {
        #expect(h.runner.run(TPCommandsTests.pref, Pref(day: day)), sourceLocation: sourceLocation)
    }

    @Test func sendsTheMutationWithAFreshIdAndPushesNoUndoEntry() {
        pref(7)
        #expect(weekStart() == 7)
        #expect(h.store.calls.count == 1)
        #expect(h.store.calls[0][0].clientMutID != "")
        #expect(!h.runner.canUndo)
        #expect(!h.runner.canRedo)
    }

    @Test func undoAfterARenameAndAPreferenceUndoesTheRenameThePreferenceStays() {
        h.run(renameKeyed, Rename("t1", "new"))
        pref(7)
        #expect(h.runner.canUndo)
        h.runner.undo()
        #expect(title() == "old")
        #expect(weekStart() == 7)
        #expect(!h.runner.canUndo)
    }

    @Test func leavesRedoAsItWas() {
        h.run(renameKeyed, Rename("t1", "new"))
        h.runner.undo()
        #expect(h.runner.canRedo)
        pref(7)
        #expect(h.runner.canRedo)
        h.runner.redo()
        #expect(title() == "new")
        #expect(weekStart() == 7)
    }

    @Test func doesNotMakeRedoAppearWhenThereWasNone() {
        h.run(renameKeyed, Rename("t1", "new"))
        pref(7)
        #expect(!h.runner.canRedo)
    }

    @Test func aCoalescingRunContinuesAcrossIt() {
        h.run(renameKeyed, Rename("t1", "B"))
        pref(7)
        h.run(renameKeyed, Rename("t1", "C"))
        #expect(title() == "C")
        #expect(h.store.calls.count == 3)
        h.runner.undo()
        #expect(title() == "old")
        #expect(!h.runner.canUndo)
    }

    @Test func aNormalDataRunBetweenStillEndsTheCoalescingRun() {
        h.run(renameKeyed, Rename("t1", "B"))
        h.run(priority, 1)
        h.run(renameKeyed, Rename("t1", "C"))
        var n = 0
        while h.runner.canUndo {
            h.runner.undo()
            n += 1
        }
        #expect(n == 3)
    }

    @Test func aRejectOfAPreferenceTouchesNoHistory() {
        h.run(renameKeyed, Rename("t1", "new"))
        h.runner.undo()
        pref(7)
        h.store.reject(h.store.calls[2][0])
        #expect(h.runner.canRedo)
        #expect(!h.runner.canUndo)
        h.runner.redo()
        #expect(title() == "new")
    }

    @Test func aRejectOfTheEarlierRenameStillDropsItsEntryAfterAPreferenceRan() {
        h.run(renameKeyed, Rename("t1", "new"))
        pref(7)
        h.store.reject(h.store.calls[0][0])
        #expect(!h.runner.canUndo)
    }
}

// MARK: - addStepListener (the phone's Undo notice)

/// `addStepListener`: one event per new undo entry, nothing else.
@MainActor
struct StepListenerTests {
    private let withInfo = priorityOfT1(info: .taskCreated(id: "t1"))

    private let ghost = Command<Void>("task.rename", "Rename a task the store does not have") { _, _ in
        .data(mutations: [renameTask(task("ghost"), "x")])
    }

    private let h = Harness(
        FakeStore(tasks: [task("t1") { $0.title = "old" }], settings: settings { $0.weekStart = 1 })
    )
    private let steps = StepLog()
    private let off: ListenerToken

    init() {
        let steps = steps
        off = h.runner.addStepListener { steps.entries.append($0) }
    }

    @Test func aNewEntryReportsItsCommandAndInfoAfterItIsOnTheStack() {
        let canUndoThen = Counter()
        let runner = h.runner
        let token = h.runner.addStepListener { _ in if runner.canUndo { canUndoThen.n += 1 } }
        h.run(withInfo, 2)
        #expect(steps.entries == [UndoStep(label: UndoLabel(id: "task.setPriority", title: "Set priority"),
                                           info: .taskCreated(id: "t1"))])
        #expect(canUndoThen.n == 1)
        token.cancel()
    }

    @Test func aMergedRunAPreferenceAnUndoARedoAndAnUnavailableRunReportNothing() {
        h.run(renameKeyed, Rename("t1", "a"))
        h.run(renameKeyed, Rename("t1", "ab"))
        #expect(steps.entries.count == 1, "the merged run is part of the first entry")
        h.run(pref, Pref(day: 7))
        h.runner.undo()
        h.runner.redo()
        h.run(rename, Rename("nope", "x"))
        h.run(ghost)
        h.run(effect)
        #expect(steps.entries.count == 1)
    }

    @Test func closeUnsubscribes() {
        off.cancel()
        h.run(withInfo, 2)
        #expect(steps.entries.isEmpty)
    }
}

@MainActor
final class StepLog {
    var entries: [UndoStep] = []
}
