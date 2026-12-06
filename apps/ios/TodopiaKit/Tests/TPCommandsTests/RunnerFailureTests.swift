// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/RunnerFailureTest.kt
// Android's own (spec 2026-11-23 reliability §B): a command whose step cannot be computed applies nothing, is reported
// and returns a failure the shell shows. Two Kotlin cases change shape in Swift: a cancellation or a VM error cannot
// come out of a synchronous computation (Swift traps on a VM error, and nothing here awaits), and the engine's
// `mutate` throws only before it applies anything, so its error is isolated like a computation's (it is not on the JVM).
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto
import TPSync

private let rename = Command<String>("task.rename", "Rename task") { ctx, title in
    ctx.reader.tasks["t1"].map { .data(mutations: [renameTask($0, title)]) }
}

private struct Boom: Error, Equatable {
    let message: String
}

private func throwing(_ error: Boom, available: Bool = false) -> Command<Void> {
    if available {
        return Command<Void>("task.move", "Move task", available: { _, _ throws -> Bool in throw error }) { _, _ in
            throw error
        }
    }
    return Command<Void>("task.move", "Move task") { _, _ throws -> CommandResult? in throw error }
}

/// What the runner reported, in order (the runner's `report` seam: `Faults` in the app).
@MainActor
private final class Reports {
    var entries: [(area: String, error: any Error)] = []
    var areas: [String] { entries.map(\.area) }
}

@MainActor
struct RunnerFailureTests {
    private let reported = Reports()
    private let failures = FailureLog()
    private let h: Harness
    private let token: ListenerToken

    init() {
        let reported = reported
        h = Harness(FakeStore(tasks: [task("t1") { $0.title = "old" }])) { area, error in
            MainActor.assumeIsolated { reported.entries.append((area, error)) }
        }
        let failures = failures
        token = h.runner.addFailureListener { failures.entries.append($0) }
    }

    @Test func aCommandThatThrowsComputesNothingAppliesNothingReportsAndFails() throws {
        h.run(rename, "first")
        let sentBefore = h.store.calls.count
        let boom = Boom(message: "bad regex")
        let out = h.run(throwing(boom))
        guard case let .failed(e) = out else {
            Issue.record("not a failure: \(out)")
            return
        }
        #expect(e as? Boom == boom)
        #expect(h.store.calls.count == sentBefore, "nothing reached the store")
        #expect(h.task("t1")?.title == "first")
        #expect(reported.areas == ["command:task.move"])
        #expect(reported.entries.first?.error as? Boom == boom)
        #expect(failures.entries.map(\.label) == [UndoLabel(id: "task.move", title: "Move task")])
        #expect(failures.entries.first?.error as? Boom == boom)
        // The history is as it was: the earlier step is still the one undone.
        #expect(h.runner.lastUndoLabel == UndoLabel(id: "task.rename", title: "Rename task"))
        #expect(!h.runner.run(throwing(boom)), "run says nothing ran")
        #expect(h.runner.undo())
        #expect(h.task("t1")?.title == "old")
    }

    @Test func theRunnerKeepsWorkingAfterAFailure() {
        h.run(throwing(Boom(message: "x")))
        #expect(h.run(rename, "new").ran)
        #expect(h.task("t1")?.title == "new")
    }

    @Test func anAvailableThatThrowsIsNotOfferedAndIsReported() {
        let boom = Boom(message: "x")
        #expect(!h.available(throwing(boom, available: true)))
        #expect(reported.areas == ["command:task.move"])
        guard case let .failed(e) = h.run(throwing(boom, available: true)) else {
            Issue.record("not a failure")
            return
        }
        #expect(e as? Boom == boom)
    }

    /// Kotlin's `anExceptionFromTheEngineIsNotIsolated`: the engine refuses a step before it applies any of it
    /// (`MutationError`), so the store and the history are unchanged and the refusal is isolated like a computation's.
    @Test func aRefusalFromTheEngineChangesNothingAndIsIsolated() {
        let reported = reported
        let store = h.store
        let runner = Runner(
            sink: { _ throws(MutationError) in throw .notHydrated },
            reader: { store.reader() },
            rejections: { store.addRejectListener($0) },
            clock: h.clock,
            environment: { [h] in h.env },
            report: { area, error in MainActor.assumeIsolated { reported.entries.append((area, error)) } }
        )
        guard case let .failed(e) = runner.execute(rename, "new") else {
            Issue.record("not a failure")
            return
        }
        #expect(e as? MutationError == .notHydrated)
        #expect(reported.areas == ["command:task.rename"])
        #expect(!runner.canUndo)
        #expect(h.task("t1")?.title == "old")
    }

    /// Kotlin's `anUndoWhoseRedoCannotBeComputedSendsNothingAndKeepsTheEntry`. Here the reader cannot throw (the store
    /// and a snapshot always read) and the inverse is pure, so what can stop an undo before it applies is the engine's
    /// refusal: nothing sent, reported like a failed run, the entry kept.
    @Test func anUndoTheEngineRefusesSendsNothingAndKeepsTheEntry() {
        let store = h.store
        let refuse = Flag()
        let reported = reported
        let failures = failures
        let runner = Runner(
            sink: { m throws(MutationError) in
                if refuse.on { throw .invalid("refused") }
                store.mutate(m)
            },
            reader: { store.reader() },
            rejections: { store.addRejectListener($0) },
            clock: h.clock,
            environment: { [h] in h.env },
            report: { area, error in MainActor.assumeIsolated { reported.entries.append((area, error)) } }
        )
        let off = runner.addFailureListener { failures.entries.append($0) }
        runner.execute(rename, "new")
        let sent = store.calls.count
        refuse.on = true
        #expect(!runner.undo())
        #expect(store.calls.count == sent)
        #expect(h.task("t1")?.title == "new")
        #expect(reported.areas == ["command:task.rename"])
        #expect(failures.entries.map(\.label) == [UndoLabel(id: "task.rename", title: "Rename task")])
        refuse.on = false
        #expect(runner.canUndo, "the entry stays")
        #expect(runner.undo())
        #expect(h.task("t1")?.title == "old")
        #expect(runner.canRedo)
        off.cancel()
    }
}

@MainActor
final class Flag {
    var on = false
}

@MainActor
final class FailureLog {
    var entries: [CommandFailure] = []
}
