// The scheduler: the pending requests follow the plan by a diff. Android's `ReminderSchedulerTest` (the earliest fires
// armed, a cleared task cancels, the earliest few kept) over a fake center, plus what iOS adds: stable identifiers kept,
// the stale removed, snoozes surviving a replan, the debounce and the triggers.
import Foundation
import Testing
import TPCore
import TPProto
import TPShared
import TPSync
import UIKit
@testable import TPReminders

private func request(
    _ id: String,
    at fire: String = "2026-11-23T10:50:00Z",
    title: String = "Call mum · 12:00 PM",
    kind: ReminderRequest.Kind = .planned,
    task: String = "t1"
) -> ReminderRequest {
    ReminderRequest(id: id, kind: kind, fireAt: at(fire), title: title, subtitle: "Inbox",
                    target: ReminderTarget(taskId: task, occurrence: nil))
}

struct ReminderDiffTests {
    private func make(
        _ wanted: [ReminderRequest],
        _ pending: [PendingNotification],
        now: Date = NOW,
        keep: Bool = true
    ) -> ReminderDiff {
        ReminderDiff.make(wanted: wanted, pending: pending, now: now) { _ in keep }
    }

    private func pend(_ r: ReminderRequest) -> PendingNotification { PendingNotification(id: r.id, request: r) }

    @Test func anEqualPendingRequestIsKept() {
        let r = request("tp.reminder.a")
        #expect(make([r], [pend(r)]) == ReminderDiff())
    }

    @Test func aNewRequestIsAddedAndAStaleOneRemoved() {
        let stale = request("tp.reminder.stale")
        let new = request("tp.reminder.new")
        let kept = request("tp.reminder.kept")
        let diff = make([new, kept], [pend(stale), pend(kept)])
        #expect(diff.add == [new])
        #expect(diff.remove == ["tp.reminder.stale"])
    }

    @Test func aChangedRequestIsAddedAgainUnderTheSameIdentifierNotRemoved() {
        let old = request("tp.reminder.a", title: "Old · 12:00 PM")
        let renamed = request("tp.reminder.a", title: "New · 12:00 PM")
        let diff = make([renamed], [pend(old)])
        #expect(diff.add == [renamed])
        #expect(diff.remove.isEmpty)
    }

    @Test func addsFollowThePlansOrder() {
        let a = request("tp.reminder.a"), b = request("tp.reminder.b"), c = request("tp.reminder.c")
        #expect(make([a, b, c], [pend(b)]).add == [a, c])
    }

    @Test func aRequestThatIsNotOursIsNeverTouched() {
        let foreign = PendingNotification(id: "digest.daily", request: nil)
        #expect(make([], [foreign]) == ReminderDiff())
    }

    @Test func anUnreadablePlannedRequestIsLeftAlone() {
        let odd = PendingNotification(id: "tp.reminder.odd", request: nil)
        #expect(make([], [odd]) == ReminderDiff())
        // And what the plan wants under that identifier is not added over it.
        #expect(make([request("tp.reminder.odd")], [odd]) == ReminderDiff())
    }

    @Test func aRequestFiringThisMomentIsLeftAlone() {
        let firing = request("tp.reminder.now", at: "2026-11-23T10:00:01Z")
        #expect(make([], [pend(firing)]) == ReminderDiff())
        let later = request("tp.reminder.later", at: "2026-11-23T10:00:03Z")
        #expect(make([], [pend(later)]).remove == ["tp.reminder.later"])
    }

    @Test func aSnoozeIsKeptWhileItsTaskIsWorthKeepingAndRemovedWhenNot() {
        let snooze = request("tp.snooze.t1.-", kind: .snooze)
        #expect(make([], [pend(snooze)], keep: true) == ReminderDiff())
        #expect(make([], [pend(snooze)], keep: false).remove == ["tp.snooze.t1.-"])
    }
}

struct ReminderSchedulerTests {
    private struct World {
        let center = FakeCenter()
        let store: FakeStore
        let timers = VirtualScheduler()
        let clock = FixedClock(NOW)
        let notifications = NotificationCenter()
        var ready = true
        let scheduler: ReminderScheduler
        let permission: ReminderPermission
        let zoneBox = ZoneBox()

        @MainActor
        final class ZoneBox {
            var zone = berlin
            var ready = true
        }

        init(_ tasks: [String: PbTask]) {
            store = FakeStore(tasks: tasks)
            permission = ReminderPermission(center: center)
            let box = zoneBox
            scheduler = ReminderScheduler(
                store: store,
                center: center,
                permission: permission,
                clock: clock,
                timers: timers,
                format: { format(zone: box.zone) },
                isReady: { box.ready },
                notifications: notifications
            )
        }
    }

    private func ids(_ center: FakeCenter) -> [String] { center.pending(.planned).map(\.id) }

    @Test func aReplanSchedulesThePlan() async {
        let w = World(tasks(timedTask("t1", reminders: ["b10", "b30"])))
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).map(\.fireAt) == [at("2026-11-23T10:30:00Z"), at("2026-11-23T10:50:00Z")])
        #expect(w.center.pending(.planned).map(\.title) == ["Call mum · 12:00 PM", "Call mum · 12:00 PM"])
    }

    @Test func aSecondReplanOfTheSameDataTouchesNothing() async {
        let w = World(tasks(timedTask("t1", reminders: ["b10", "b30"]), timedTask("t2", start: "2026-11-24T10:00:00Z")))
        await w.scheduler.replan()
        let before = ids(w.center)
        w.center.clearLog()
        await w.scheduler.replan()
        #expect(w.center.log.isEmpty)
        #expect(ids(w.center) == before)
    }

    @Test func aChangeAddsTheNewAndRemovesTheStaleAndNeverTouchesTheRest() async {
        let w = World(tasks(timedTask("keep", reminders: ["b10"]), timedTask("move", reminders: ["b10"])))
        await w.scheduler.replan()
        let keepId = w.center.pending(.planned).first { $0.target.taskId == "keep" }?.id
        let moveId = w.center.pending(.planned).first { $0.target.taskId == "move" }?.id
        w.center.clearLog()
        // "move" gets a later start: its fire instant, so its identifier, changes.
        w.store.put(timedTask("move", start: "2026-11-23T12:00:00Z", reminders: ["b10"]))
        await w.scheduler.replan()
        #expect(w.center.log.count == 2)
        #expect(w.center.log.contains("remove \(moveId ?? "?")"))
        #expect(w.center.log.contains { $0.hasPrefix("add tp.reminder.move.") })
        #expect(!w.center.log.contains { $0.contains(keepId ?? "?") })
        #expect(w.center.requests[keepId ?? "?"] != nil)
    }

    @Test func aRenamedTaskReplacesItsRequestInPlace() async {
        let w = World(tasks(timedTask("t1", title: "Old")))
        await w.scheduler.replan()
        w.center.clearLog()
        w.store.put(timedTask("t1", title: "New"))
        await w.scheduler.replan()
        #expect(w.center.log.count == 1 && w.center.log[0].hasPrefix("add tp.reminder.t1."))
        #expect(w.center.pending(.planned).map(\.title) == ["New · 12:00 PM"])
    }

    @Test func aCompletedOrDeletedTaskLosesItsRequestsAndOthersStay() async {
        let w = World(tasks(timedTask("a"), timedTask("b"), timedTask("c")))
        await w.scheduler.replan()
        w.store.put(timedTask("a", status: .done))
        w.store.put(timedTask("b", deleted: true))
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).map(\.target.taskId) == ["c"])
    }

    @Test func aRenamedListChangesTheSubtitle() async {
        let w = World(tasks(timedTask("t1")))
        await w.scheduler.replan()
        w.store.lists["l1"] = list("l1", name: "Home")
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).map(\.subtitle) == ["Home"])
    }

    @Test func onlyTheEarliestSixtyArePending() async {
        var all: [String: PbTask] = [:]
        for n in 0..<80 {
            let start = NOW.addingTimeInterval(TimeInterval(3600 + n * 60))
            var t = timedTask("t\(String(format: "%02d", n))", reminders: ["b0"])
            t.startAt = ts(start)
            t.endAt = ts(start.addingTimeInterval(60))
            all[t.id] = t
        }
        let w = World(all)
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).count == 60)
        #expect(w.center.pending(.planned).last?.target.taskId == "t59")
    }

    @Test func snoozesAndForeignRequestsLeaveRoomInTheSixtyFour() async throws {
        var all: [String: PbTask] = [:]
        for n in 0..<80 {
            let start = NOW.addingTimeInterval(TimeInterval(3600 + n * 60))
            var t = timedTask("t\(String(format: "%02d", n))", reminders: ["b0"])
            t.startAt = ts(start)
            t.endAt = ts(start.addingTimeInterval(60))
            all[t.id] = t
        }
        all["open"] = timedTask("open", start: "2026-11-30T10:00:00Z", reminders: [])
        let w = World(all)
        // Six requests outside the plan: three snoozes of an open task and three of another feature.
        for n in 0..<3 {
            try await w.center.add(request("tp.snooze.open.\(n)", at: "2026-11-23T10:10:00Z", kind: .snooze, task: "open"))
        }
        w.center.foreign = ["digest.1", "digest.2", "digest.3"]
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).count == 58)
        #expect(w.center.pending(.snooze).count == 3)
    }

    @Test func aSnoozeSurvivesAReplanWhileItsTaskIsOpen() async throws {
        let w = World(tasks(timedTask("t1", reminders: ["b10"])))
        await w.scheduler.replan()
        let snooze = ReminderRequest(
            id: "tp.snooze.t1.-", kind: .snooze, fireAt: at("2026-11-23T10:10:00Z"),
            title: "Call mum · 12:00 PM", subtitle: "Inbox", target: ReminderTarget(taskId: "t1", occurrence: nil)
        )
        try await w.center.add(snooze)
        w.store.put(timedTask("t1", title: "Renamed"))
        await w.scheduler.replan()
        #expect(w.center.requests[snooze.id] == snooze)
    }

    @Test func aSnoozeGoesWhenItsTaskIsDoneTrashedOrGone() async throws {
        let w = World(tasks(timedTask("done", reminders: []), timedTask("trash", reminders: []), timedTask("open", reminders: [])))
        for id in ["done", "trash", "open", "gone"] {
            try await w.center.add(request("tp.snooze.\(id).-", at: "2026-11-23T10:10:00Z", kind: .snooze, task: id))
        }
        w.store.put(timedTask("done", reminders: [], status: .done))
        w.store.put(timedTask("trash", reminders: [], deleted: true))
        await w.scheduler.replan()
        #expect(w.center.pending(.snooze).map(\.target.taskId) == ["open"])
    }

    @Test func aSnoozeGoesWhenItsOccurrenceIsCompletedEvenThoughTheSeriesStaysOpen() async throws {
        let after = timedTask("after", start: "2026-11-23T11:00:00Z", reminders: [], rrule: "FREQ=DAILY", mode: .completion)
        let due = timedTask("due", start: "2026-11-23T11:00:00Z", reminders: [], rrule: "FREQ=DAILY")
        let w = World(tasks(after, due))
        let snoozes = [
            ReminderTarget(taskId: "after", occurrence: nil, anchor: "2026-11-23"),
            ReminderTarget(taskId: "due", occurrence: "2026-11-23", anchor: "2026-11-23"),
            ReminderTarget(taskId: "due", occurrence: "2026-11-25", anchor: "2026-11-25"),
        ]
        for target in snoozes {
            try await w.center.add(ReminderRequest(
                id: ReminderIds.snooze(target), kind: .snooze, fireAt: at("2026-11-23T10:10:00Z"), title: "x",
                subtitle: nil, target: target
            ))
        }
        await w.scheduler.replan()
        #expect(w.center.pending(.snooze).count == 3)
        // Both series completed today: each is a to-do again, on its next day.
        w.store.put(timedTask("after", start: "2026-11-24T11:00:00Z", reminders: [], rrule: "FREQ=DAILY", mode: .completion))
        w.store.put(timedTask("due", start: "2026-11-24T11:00:00Z", reminders: [], rrule: "FREQ=DAILY"))
        await w.scheduler.replan()
        #expect(w.center.pending(.snooze).map(\.target.occurrence) == ["2026-11-25"])
    }

    @Test func aDeliveredReminderLeavesWhenItsOccurrenceClosesAndTheRestStay() async {
        let after = timedTask("after", start: "2026-11-24T11:00:00Z", reminders: [], rrule: "FREQ=DAILY", mode: .completion)
        let w = World(tasks(after, timedTask("open", reminders: []), timedTask("done", reminders: [], status: .done)))
        func delivered(_ id: String, _ target: ReminderTarget) -> ReminderRequest {
            ReminderRequest(id: id, kind: .planned, fireAt: at("2026-11-23T09:00:00Z"), title: "x", subtitle: nil,
                            target: target)
        }
        // Yesterday's notification of the series completed since, today's, an open task's, a done one's, a gone one's.
        w.center.deliver(delivered("tp.reminder.after.old", ReminderTarget(taskId: "after", occurrence: nil, anchor: "2026-11-23")))
        w.center.deliver(delivered("tp.reminder.after.now", ReminderTarget(taskId: "after", occurrence: nil, anchor: "2026-11-24")))
        w.center.deliver(delivered("tp.reminder.open.1", ReminderTarget(taskId: "open", occurrence: nil)))
        w.center.deliver(delivered("tp.snooze.done.-", ReminderTarget(taskId: "done", occurrence: nil)))
        w.center.deliver(delivered("tp.reminder.gone.1", ReminderTarget(taskId: "gone", occurrence: nil)))
        // Another feature's, and one of ours that cannot be read back: never touched.
        w.center.deliveredIds += ["digest.daily", "tp.reminder.odd"]
        await w.scheduler.replan()
        #expect(w.center.deliveredIds == ["tp.reminder.after.now", "tp.reminder.open.1", "digest.daily", "tp.reminder.odd"])
    }

    @Test func nothingHappensBeforeTheStoreIsReady() async {
        let w = World(tasks(timedTask("t1")))
        w.zoneBox.ready = false
        w.center.foreign = ["x"]
        await w.scheduler.replan()
        #expect(w.center.log.isEmpty)
        w.zoneBox.ready = true
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).count == 1)
    }

    @Test func withoutPermissionNothingIsAddedAndOldRequestsGo() async {
        let w = World(tasks(timedTask("t1")))
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).count == 1)
        w.center.status = .denied
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).isEmpty)
        #expect(w.permission.status == .denied)
        w.center.status = .notDetermined
        await w.scheduler.replan()
        #expect(w.center.log.filter { $0.hasPrefix("add") }.count == 1, "no add after the first")
    }

    @Test func whenThePermissionComesBackThePlanIsScheduledAgain() async {
        let w = World(tasks(timedTask("t1")))
        w.center.status = .denied
        await w.scheduler.replan()
        w.center.status = .authorized
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).count == 1)
        #expect(w.permission.isAuthorized)
    }

    @Test func aReplanCalledWhileOneRunsRunsOnceMoreAndBothReturnWhenItsDone() async {
        let w = World(tasks(timedTask("t1")))
        async let first: Void = w.scheduler.replan()
        async let second: Void = w.scheduler.replan()
        _ = await (first, second)
        #expect(w.center.pending(.planned).count == 1)
        // A task added between them is in the plan once both returned.
        w.store.put(timedTask("t2"))
        async let third: Void = w.scheduler.replan()
        async let fourth: Void = w.scheduler.replan()
        _ = await (third, fourth)
        #expect(w.center.pending(.planned).count == 2)
    }

    @Test func clearRemovesOursPendingAndDeliveredAndNotOthers() async {
        let w = World(tasks(timedTask("t1")))
        await w.scheduler.replan()
        w.center.foreign = ["digest.daily"]
        w.center.deliveredIds = ["tp.reminder.x", "tp.snooze.y.-", "digest.daily"]
        await w.scheduler.clear()
        #expect(w.center.pending(.planned).isEmpty)
        #expect(w.center.foreign == ["digest.daily"])
        #expect(w.center.deliveredIds == ["digest.daily"])
    }

    @Test func aRequestTheSystemRefusesIsReportedAndTheRestStillGo() async {
        await withFaults { faults in
            let w = World(tasks(timedTask("bad"), timedTask("good", start: "2026-11-24T10:00:00Z")))
            let bad = plan(tasks(timedTask("bad")))[0].id
            w.center.failing = [bad]
            await w.scheduler.replan()
            #expect(faults.areas == ["reminders.add"])
            #expect(w.center.pending(.planned).map(\.target.taskId) == ["good"])
            // The next replan tries it again.
            w.center.failing = []
            await w.scheduler.replan()
            #expect(w.center.pending(.planned).count == 2)
        }
    }
}

/// The triggers: store changes (debounced), the zone, the locale, the clock, the foreground.
struct ReminderTriggerTests {
    @MainActor
    final class Zone { var value = berlin }

    private struct World {
        let center = FakeCenter()
        let store: FakeStore
        let timers = VirtualScheduler()
        let notifications = NotificationCenter()
        let zone = Zone()
        let scheduler: ReminderScheduler

        init(_ tasks: [String: PbTask] = tasks(timedTask("t1"))) {
            store = FakeStore(tasks: tasks)
            let zone = zone
            scheduler = ReminderScheduler(
                store: store, center: center, permission: ReminderPermission(center: center), clock: FixedClock(NOW),
                timers: timers, format: { format(zone: zone.value) }, isReady: { true }, notifications: notifications
            )
            scheduler.start()
        }

        /// The observers are on the main queue: let them run.
        func settle() async {
            for _ in 0..<5 where timers.waiting == 0 { try? await Task.sleep(for: .milliseconds(10)) }
        }
    }

    @Test func aBurstOfChangesIsOneReplanFiveHundredMillisecondsAfterTheLast() async {
        let w = World()
        for n in 1...5 {
            w.store.put(timedTask("t\(n)", start: "2026-11-23T1\(n):00:00Z"))
            w.timers.advance(by: 100)
        }
        #expect(w.center.log.isEmpty)
        w.timers.advance(by: 399)
        await w.scheduler.idle()
        #expect(w.center.log.isEmpty, "499 ms after the last change")
        w.timers.advance(by: 1)
        await w.scheduler.idle()
        #expect(w.center.pending(.planned).count == 5)
        #expect(w.timers.waiting == 0)
        // One replan wrote five adds and nothing else.
        #expect(w.center.log.count == 5)
    }

    @Test func aChangeOfTagsOrLinksOrAttachmentsIsNotAReplan() async {
        let w = World()
        w.store.emit(.tag, ["g"])
        w.store.emit(.taskTag, ["k"])
        w.store.emit(.attachment, ["a"])
        #expect(w.timers.waiting == 0)
        w.timers.advance(by: 1000)
        await w.scheduler.idle()
        #expect(w.center.log.isEmpty)
    }

    @Test func listsAndSettingsChangesReplan() async {
        let w = World()
        w.store.emit(.list, ["l1"])
        #expect(w.timers.waiting == 1)
        w.timers.advance(by: 500)
        await w.scheduler.idle()
        w.store.emit(.userSettings, ["s"])
        #expect(w.timers.waiting == 1)
    }

    @Test func aTimeZoneChangePlansAllDayRemindersAgainOnTheNewZone() async {
        let w = World(tasks(allDayTask("t1", day: "2026-11-24", reminders: ["d0m540"])))
        await w.scheduler.replan()
        #expect(w.center.pending(.planned).map(\.fireAt) == [at("2026-11-24T08:00:00Z")])
        w.zone.value = newYork
        w.notifications.post(name: .NSSystemTimeZoneDidChange, object: nil)
        await w.settle()
        w.timers.advance(by: 500)
        await w.scheduler.idle()
        #expect(w.center.pending(.planned).map(\.fireAt) == [at("2026-11-24T14:00:00Z")])
    }

    @Test func theLocaleTheClockAndTheForegroundReplanToo() async {
        for name in [NSLocale.currentLocaleDidChangeNotification, UIApplication.significantTimeChangeNotification,
                     UIApplication.didBecomeActiveNotification] {
            let w = World()
            w.notifications.post(name: name, object: nil)
            await w.settle()
            #expect(w.timers.waiting == 1, "\(name.rawValue)")
        }
    }

    @Test func stopDetachesEverything() async {
        let w = World()
        w.store.put(timedTask("t2"))
        w.scheduler.stop()
        #expect(w.store.listenerCount == 0)
        #expect(w.timers.waiting == 0)
        w.notifications.post(name: .NSSystemTimeZoneDidChange, object: nil)
        await Task.yield()
        #expect(w.timers.waiting == 0)
        #expect(w.center.log.isEmpty)
    }

    @Test func startTwiceListensOnce() {
        let w = World()
        w.scheduler.start()
        #expect(w.store.listenerCount == 1)
    }
}
