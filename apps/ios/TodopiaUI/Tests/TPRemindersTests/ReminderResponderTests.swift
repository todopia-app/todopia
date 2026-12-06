// What a tap, Complete and Snooze do. Ports apps/android/feature/reminders `ReminderActionsTest` (complete runs the
// hook's command, a due series' occurrence names its date, snooze re-posts ten minutes on, snoozes of two tasks are two,
// complete forgets a snooze, a tap opens the task) and the lateness cases of `ReminderDeliveryTest`.
import Foundation
import Testing
import TPCore
import TPShared
@testable import TPReminders

final class FakeHost: ReminderHost {
    var opened: [ReminderTarget] = []
    var completed: [ReminderTarget] = []
    var editing: Set<String> = []
    /// What `completeTask` answers; nil makes it wait until cancelled (a store that never hydrates).
    var answer: Bool? = true
    private(set) var cancelled = false

    func openTask(_ target: ReminderTarget) { opened.append(target) }

    func completeTask(_ target: ReminderTarget) async -> Bool {
        completed.append(target)
        guard let answer else {
            while !Task.isCancelled { await Task.yield() }
            cancelled = true
            return false
        }
        return answer
    }

    func isEditing(taskId: String) -> Bool { editing.contains(taskId) }
}


struct ReminderResponderTests {
    private struct Rig {
        let center = FakeCenter()
        let host = FakeHost()
        let timers = VirtualScheduler()
        let clock = FixedClock(NOW)
        let queue: LineQueue<ActionEntry>
        let directory: URL
        let responder: ReminderResponder

        init(queue withQueue: Bool = true, host attach: Bool = true) {
            (queue, directory) = tempQueue()
            responder = ReminderResponder(center: center, actionQueue: withQueue ? queue : nil, clock: clock, timers: timers)
            if attach { responder.host = host }
        }

        func finish() { try? FileManager.default.removeItem(at: directory) }
    }

    private func notification(
        task: String = "t1",
        occurrence: String? = nil,
        fire: String = "2026-11-23T10:00:00Z",
        kind: ReminderRequest.Kind = .planned
    ) -> ReminderRequest {
        let target = ReminderTarget(taskId: task, occurrence: occurrence)
        return ReminderRequest(
            id: "tp.reminder.\(task).\(occurrence ?? "x").1", kind: kind, fireAt: at(fire),
            title: "Call mum · 12:00 PM", subtitle: "Family", target: target
        )
    }

    // MARK: Tap

    @Test func aTapOpensTheTaskThroughTheHost() async {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.open, on: notification())
        #expect(rig.host.opened == [ReminderTarget(taskId: "t1", occurrence: nil)])
        #expect(rig.host.opened[0].url.absoluteString == "todopia://task/t1")
    }

    @Test func aTapOnAnOccurrenceNamesItsDate() async {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.open, on: notification(occurrence: "2026-11-24"))
        #expect(rig.host.opened[0].url.absoluteString == "todopia://task/t1?occ=2026-11-24")
    }

    @Test func aTapThatLaunchedTheAppWaitsForTheShellToAttach() async {
        let rig = Rig(host: false); defer { rig.finish() }
        await rig.responder.handle(.open, on: notification(task: "cold"))
        #expect(rig.host.opened.isEmpty)
        rig.responder.host = rig.host
        #expect(rig.host.opened.map(\.taskId) == ["cold"])
        // Attached once: not delivered twice.
        rig.responder.host = nil
        rig.responder.host = rig.host
        #expect(rig.host.opened.count == 1)
    }

    // MARK: Complete

    @Test func completeRunsTheHostsCommand() async throws {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.complete, on: notification())
        #expect(rig.host.completed == [ReminderTarget(taskId: "t1", occurrence: nil)])
        #expect(try rig.queue.peek().isEmpty)
    }

    @Test func completeOfADueSeriesOccurrenceNamesItsDate() async {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.complete, on: notification(occurrence: "2026-11-24"))
        #expect(rig.host.completed == [ReminderTarget(taskId: "t1", occurrence: "2026-11-24")])
    }

    @Test func completeForgetsASnoozeOfTheSameOccurrence() async throws {
        let rig = Rig(); defer { rig.finish() }
        let n = notification(occurrence: "2026-11-24")
        await rig.responder.handle(.snooze, on: n)
        let other = notification(task: "t2")
        await rig.responder.handle(.snooze, on: other)
        #expect(rig.center.pending(.snooze).count == 2)
        await rig.responder.handle(.complete, on: n)
        #expect(rig.center.pending(.snooze).map(\.target.taskId) == ["t2"])
    }

    @Test func aCompleteTheAppCannotRunYetIsQueuedForTheAppToDrain() async throws {
        let rig = Rig(); defer { rig.finish() }
        rig.host.answer = false
        await rig.responder.handle(.complete, on: notification(task: "t1", occurrence: "2026-11-24"))
        let entries = try rig.queue.peek()
        #expect(entries.count == 1)
        let entry = try #require(entries.first)
        #expect(entry.kind == .complete && entry.task == "t1" && entry.occ == "2026-11-24")
        #expect(entry.at == NOW.epochMillis)
        #expect(Ids.isUuid(entry.id))
    }

    @Test func aQueuedCompleteOfASeriesCarriesItsAnchorDay() async throws {
        let rig = Rig(host: false); defer { rig.finish() }
        let target = ReminderTarget(taskId: "after", occurrence: nil, anchor: "2026-11-23")
        let n = ReminderRequest(id: "tp.reminder.after.2026-11-23.1", kind: .planned, fireAt: at("2026-11-23T10:00:00Z"),
                                title: "Water the plants", subtitle: nil, target: target)
        await rig.responder.handle(.complete, on: n)
        let entry = try #require(try rig.queue.peek().first)
        #expect(entry.anchor == "2026-11-23")
        #expect(entry.occ == nil)
        // The host hears the same day.
        let hosted = Rig(); defer { hosted.finish() }
        await hosted.responder.handle(.complete, on: n)
        #expect(hosted.host.completed == [target])
    }

    @Test func aCompleteWithoutAHostIsQueuedToo() async throws {
        let rig = Rig(host: false); defer { rig.finish() }
        await rig.responder.handle(.complete, on: notification())
        #expect(try rig.queue.peek().map(\.task) == ["t1"])
    }

    @Test func theSameNotificationCompletedTwiceIsTheSameQueueEntry() async throws {
        let rig = Rig(host: false); defer { rig.finish() }
        await rig.responder.handle(.complete, on: notification())
        await rig.responder.handle(.complete, on: notification())
        let ids = try rig.queue.peek().map(\.id)
        #expect(ids.count == 2 && Set(ids).count == 1)
        // Another notification is another entry.
        await rig.responder.handle(.complete, on: notification(task: "t2"))
        #expect(Set(try rig.queue.peek().map(\.id)).count == 2)
    }

    @Test func aHostThatTakesTooLongIsCancelledAndTheCompletionIsQueued() async throws {
        let rig = Rig(); defer { rig.finish() }
        rig.host.answer = nil
        async let handled: Void = rig.responder.handle(.complete, on: notification())
        // Let the host start waiting, then the budget pass.
        while rig.host.completed.isEmpty { await Task.yield() }
        #expect(try rig.queue.peek().isEmpty)
        rig.timers.advance(by: ReminderResponder.completeBudgetMs - 1)
        await Task.yield()
        #expect(try rig.queue.peek().isEmpty)
        rig.timers.advance(by: 1)
        await handled
        #expect(try rig.queue.peek().map(\.task) == ["t1"])
        while !rig.host.cancelled { await Task.yield() }
        #expect(rig.host.cancelled)
        #expect(rig.timers.waiting == 0)
    }

    @Test func aHostThatAnswersInTimeLeavesNoTimerBehind() async {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.complete, on: notification())
        #expect(rig.timers.waiting == 0)
    }

    @Test func aCompleteThatCannotBeQueuedIsReported() async {
        await withFaults { faults in
            let rig = Rig(queue: false, host: false); defer { rig.finish() }
            await rig.responder.handle(.complete, on: notification())
            #expect(faults.areas == ["reminders.complete"])
        }
    }

    // MARK: Snooze

    @Test func snoozeSchedulesTheSameNotificationTenMinutesOn() async throws {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.snooze, on: notification())
        let snooze = try #require(rig.center.pending(.snooze).first)
        #expect(snooze.id == "tp.snooze.t1.-")
        #expect(snooze.fireAt == NOW.addingTimeInterval(600))
        #expect(snooze.title == "Call mum · 12:00 PM" && snooze.subtitle == "Family")
        #expect(snooze.target == ReminderTarget(taskId: "t1", occurrence: nil))
        #expect(ReminderCategory.snoozeInterval == 600)
    }

    @Test func snoozesOfTwoTasksAreTwoAndSnoozingAgainReplacesTheFirst() async {
        let rig = Rig(); defer { rig.finish() }
        await rig.responder.handle(.snooze, on: notification(task: "t1"))
        await rig.responder.handle(.snooze, on: notification(task: "t2"))
        rig.clock.advance(by: 600)
        await rig.responder.handle(.snooze, on: notification(task: "t1"))
        let snoozes = rig.center.pending(.snooze)
        #expect(snoozes.count == 2)
        #expect(snoozes.first { $0.target.taskId == "t1" }?.fireAt == NOW.addingTimeInterval(1200))
    }

    @Test func aSnoozeTheSystemRefusesIsReported() async {
        await withFaults { faults in
            let rig = Rig(); defer { rig.finish() }
            rig.center.failing = ["tp.snooze.t1.-"]
            await rig.responder.handle(.snooze, on: notification())
            #expect(faults.areas == ["reminders.snooze"])
            #expect(rig.center.pending(.snooze).isEmpty)
        }
    }

    // MARK: Foreground

    @Test func aNotificationInTheForegroundIsABanner() {
        let rig = Rig(); defer { rig.finish() }
        #expect(rig.responder.presentation(of: notification()) == .banner)
    }

    @Test func noBannerWhileTheEditorOfThatTaskIsOpen() {
        let rig = Rig(); defer { rig.finish() }
        rig.host.editing = ["t1"]
        #expect(rig.responder.presentation(of: notification(task: "t1")) == .silent)
        #expect(rig.responder.presentation(of: notification(task: "t2")) == .banner)
    }

    @Test func aNotificationMoreThanAnHourLateIsNotPresented() {
        let rig = Rig(); defer { rig.finish() }
        rig.clock.set(at("2026-11-23T11:00:00Z"))
        #expect(rig.responder.presentation(of: notification(fire: "2026-11-23T10:00:00Z")) == .banner)
        rig.clock.set(at("2026-11-23T11:00:01Z"))
        #expect(rig.responder.presentation(of: notification(fire: "2026-11-23T10:00:00Z")) == .silent)
    }
}
