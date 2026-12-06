// The undo surface's host (Android's CommandHostTest, the web's reject notice): a destructive step says so with Undo
// and its Undo undoes; a step that is its own feedback says nothing; a failure and a reject say so without an action.
import Foundation
import Testing
import TPCommands
import TPCore
import TPDesign
import TPModel
import TPProto
import TPSync
@testable import TPComponents

private let inboxID = "01900000-0000-7000-8000-0000000000d1"
private let taskID = "01900000-0000-7000-8000-0000000000d2"

/// The engine's reject listeners, fired by the test.
@MainActor
private final class RejectHub {
    private var listeners: [Int: @MainActor (Rejection) -> Void] = [:]
    private var next = 0

    func add(_ listener: @escaping @MainActor (Rejection) -> Void) -> ListenerToken {
        let key = next
        next += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    func reject(_ code: PbRejectCode, entity: PbEntityKind = .task, op: PbOp = .update) {
        let mutation = PbMutation.with {
            $0.entity = entity
            $0.op = op
        }
        for l in listeners.values { l(Rejection(mutation: mutation, code: code, message: "")) }
    }
}

@MainActor
private final class Sent {
    var steps: [[PbMutation]] = []
}

@MainActor
private final class Rig {
    let hub = RejectHub()
    private let sent = Sent()
    let runner: Runner
    let host: CommandHost

    init(now: @escaping () -> Double = { 0 }) {
        let reader = MapPlannerReader(
            lists: [inboxID: PbList.with {
                $0.id = inboxID
                $0.name = "Inbox"
                $0.sortKey = "a"
                $0.kind = .inbox
            }],
            tasks: [taskID: PbTask.with {
                $0.id = taskID
                $0.listID = inboxID
                $0.title = "t"
                $0.sortKey = "a"
                $0.status = .todo
            }],
            settings: PbUserSettings.with { $0.id = "s"; $0.userID = "u" }
        )
        let hub = hub
        let sent = sent
        runner = Runner(
            sink: { m throws(MutationError) in sent.steps.append(m) },
            reader: { reader },
            rejections: { hub.add($0) },
            clock: SystemClock(),
            environment: { CommandEnvironment(zone: .gmt, locale: Locale(identifier: "en_GB"), themeScheme: { _ in nil }) },
            report: { _, _ in }
        )
        host = CommandHost(
            runner: runner, rejections: { hub.add($0) }, locale: { Locale(identifier: "en_GB") }, now: now
        )
    }

    /// The steps the runner sent to the engine.
    var steps: [[PbMutation]] { sent.steps }

    /// Lets the notice's task show its message.
    func settle() async {
        for _ in 0..<20 { await Task.yield() }
    }
}

/// A player that records what it was asked to play.
@MainActor
private final class FakePlayer: CompletionPlayer {
    var played: [(Voice, Double)] = []
    var previewed: [Voice] = []
    var prepared: [Voice] = []

    func play(_ voice: Voice, nowMs: Double) { played.append((voice, nowMs)) }
    func preview(_ voice: Voice) { previewed.append(voice) }
    func prepare(_ voice: Voice) { prepared.append(voice) }
}

@MainActor
@Suite(.serialized)
struct CommandHostTests {
    @Test func aCompletionPlaysTheVoiceTheHostGivesAtItsTime() async {
        var clock = 1000.0
        let rig = Rig(now: { clock })
        let player = FakePlayer()
        rig.host.sound = player
        rig.host.voice = { completionVoice(.bubble, theme: .blossom) }
        rig.host.run(TaskCloseCommands.toggleDone, Subject(taskID))
        #expect(player.played.map(\.0) == [.koto], "Sakura's own voice replaces Bubble")
        #expect(player.played.map(\.1) == [1000])
        // An undo is no new step: silent.
        clock = 2000
        rig.host.undo()
        #expect(player.played.count == 1)
    }

    @Test func offAndWontDoAndReopeningPlayNothing() async {
        let rig = Rig()
        let player = FakePlayer()
        rig.host.sound = player
        rig.host.voice = { completionVoice(.off, theme: .christmas) }
        rig.host.run(TaskCloseCommands.toggleDone, Subject(taskID))
        #expect(player.played.isEmpty, "Off stays off under a theme with its own voice")
        rig.host.voice = { completionVoice(.glass, theme: .light) }
        rig.host.run(TaskCloseCommands.toggleWontDo, Subject(taskID))
        #expect(player.played.isEmpty, "won't do celebrates nothing")
        rig.host.run(TaskEditCommands.rename, TaskRename(taskID, "renamed"))
        #expect(player.played.isEmpty)
        rig.host.run(TaskCloseCommands.toggleDone, Subject(taskID))
        #expect(player.played.map(\.0) == [.glass], "a Default theme plays the user's choice")
    }

    @Test func aDeleteSaysSoWithUndoAndItsUndoSendsTheInverse() async {
        let rig = Rig()
        rig.host.run(TaskCloseCommands.delete, Subject(taskID))
        await rig.settle()
        let shown = rig.host.snackbar.current
        #expect(shown?.text.isEmpty == false)
        #expect(shown?.actionLabel != nil)
        #expect(rig.steps.count == 1)

        rig.host.snackbar.performAction()
        await rig.settle()
        #expect(rig.steps.count == 2) // the undo step went to the sink (the fake store never applies, so no redo)
        #expect(rig.host.snackbar.current == nil)
    }

    @Test func aStepThatIsItsOwnFeedbackSaysNothing() async {
        let rig = Rig()
        rig.host.run(TaskEditCommands.rename, TaskRename(taskID, "renamed"))
        await rig.settle()
        #expect(rig.steps.count == 1)
        #expect(rig.host.snackbar.current == nil)
        // Moves and reschedules speak only for a tab's gesture, never for the editor's fields.
        let move = UndoStep(label: UndoLabel(id: TaskPlaceCommands.move.id, title: ""), info: nil)
        #expect(rig.host.noticeOf(move) == nil)
    }

    @Test func aDatePresetSaysSoWithUndoAndRemoveDateSaysTheDateWasRemoved() async {
        // The Tasks screen's "Today" swipe: the row leaves the list, so the step says so with Undo.
        let rig = Rig()
        rig.host.run(TaskScheduleCommands.schedulePreset, TaskPreset(taskID, .today))
        await rig.settle()
        #expect(rig.steps.count == 1)
        #expect(rig.host.snackbar.current?.actionLabel != nil)
        let today = UndoStep(label: UndoLabel(id: TaskScheduleCommands.schedulePreset.id, title: ""), info: nil)
        let removed = UndoStep(label: UndoLabel(id: TaskScheduleCommands.schedulePreset.id, title: ""), info: .dateRemoved)
        #expect(rig.host.noticeOf(today) != nil)
        #expect(rig.host.noticeOf(removed) != nil)
        #expect(rig.host.noticeOf(today) != rig.host.noticeOf(removed))
    }

    @Test func aCompletionOfAnOccurrenceNamesTheNextDay() {
        let rig = Rig()
        let closed = Closed(status: .done, celebrate: [], notice: .next(day: 20_000), select: nil)
        let step = UndoStep(label: UndoLabel(id: TaskCloseCommands.toggleDone.id, title: ""), info: .closed(closed))
        let text = rig.host.noticeOf(step)
        #expect(text?.contains(formatDay(20_000, .chip, Locale(identifier: "en_GB"))) == true)
        let reopened = UndoStep(label: UndoLabel(id: TaskCloseCommands.toggleDone.id, title: ""), info: nil)
        #expect(rig.host.noticeOf(reopened) != nil)
        #expect(rig.host.noticeOf(reopened) != text)
    }

    @Test func aFailureSaysSoWithoutAnAction() async {
        let rig = Rig()
        struct Broken: Error {}
        rig.host.run(Command<Void>("test.fail", "Fail") { _, _ in throw Broken() }, ())
        await rig.settle()
        #expect(rig.host.snackbar.current?.text.isEmpty == false)
        #expect(rig.host.snackbar.current?.actionLabel == nil)
    }

    @Test func aRejectSaysWhyExceptForALinkAlreadyGone() async {
        let rig = Rig()
        rig.hub.reject(.notFound, entity: .taskTag, op: .purge)
        await rig.settle()
        #expect(rig.host.snackbar.current == nil)

        rig.hub.reject(.forbidden)
        await rig.settle()
        let forbidden = rig.host.snackbar.current?.text
        #expect(forbidden?.isEmpty == false)
        #expect(rig.host.snackbar.current?.actionLabel == nil)
        rig.hub.reject(.deleted)
        await rig.settle()
        #expect(rig.host.snackbar.current?.text != forbidden) // one sentence per code
    }

    @Test func releaseTakesTheNoticeAwayAndStopsListening() async {
        let rig = Rig()
        rig.host.run(TaskCloseCommands.delete, Subject(taskID))
        await rig.settle()
        #expect(rig.host.snackbar.current != nil)
        rig.host.release()
        #expect(rig.host.snackbar.current == nil)
        rig.hub.reject(.forbidden)
        await rig.settle()
        #expect(rig.host.snackbar.current == nil)
    }
}
