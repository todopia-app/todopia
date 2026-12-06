// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/UnscheduleToTest.kt
// The task.unscheduleTo cases of web/src/lib/commands/defs/defs.test.ts ("calendar-to-sidebar drag").
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

private let WEEKLY = "FREQ=WEEKLY;BYDAY=MO"

private func before15() -> PbReminder {
    var r = PbReminder()
    r.beforeMin = 15
    return r
}

/// A timed task on Wednesday 10:00–11:00 with a 15-minute reminder.
private func timed(_ id: String, _ key: String, list: String = INBOX) -> PbTask {
    let s = berlin("2026-11-18", 600, 660)
    var t = top(id, key, list: list)
    t.scheduleKind = .timed
    t.startAt = ts(s.startAt)
    t.endAt = ts(s.endAt)
    t.tz = s.tz
    t.reminders = [before15()]
    return t
}

@MainActor private func topIds(_ h: Harness, _ list: String) -> [String] {
    h.store.tasks.values
        .filter { $0.listID == list && $0.parentTaskID.isEmpty && !$0.hasDeletedAt }
        .sorted { SortKeys.compareCodeUnits($0.sortKey, $1.sortKey) < 0 }
        .map(\.id)
}

@MainActor
struct UnscheduleToTests {
    private let cmd = TaskScheduleCommands.unscheduleTo

    @Test func aMoveRemovesTheDateAndItsRemindersAndPutsTheTaskThereInOneUndoStep() throws {
        let h = harness(tasks: [timed("a", "m"), top("b", "b", list: L1), top("c", "c", list: L1)], lists: [list(L1)])
        try h.roundTrip(cmd, TaskUnscheduleTo("a", to: .move(listId: L1, parentId: nil, index: 1)))
        let a = try #require(h.task("a"))
        #expect(scheduleOf(a) == .none)
        #expect(a.reminders.isEmpty)
        #expect(topIds(h, L1) == ["b", "a", "c"])
        #expect(h.store.calls.count - 2 == 1, "one step (the round trip's undo and redo are the other two)")
        h.runner.undo()
        #expect(h.task("a")?.scheduleKind == .timed)
        #expect(h.task("a")?.reminders == [before15()])
        #expect(h.task("a")?.listID == INBOX)
    }

    @Test func itsOwnPlaceStillRemovesTheDate() throws {
        let h = harness(tasks: [timed("a", "m"), top("b", "z")])
        let sent = try #require(try h.step(cmd, TaskUnscheduleTo("a", to: .move(listId: INBOX, parentId: nil, index: 0))))
        #expect(sent.count == 1, "the clearing alone")
        _ = h.run(cmd, TaskUnscheduleTo("a", to: .move(listId: INBOX, parentId: nil, index: 0)))
        #expect(scheduleOf(try #require(h.task("a"))) == .none)
        #expect(topIds(h, INBOX) == ["a", "b"])
    }

    @Test func aPriorityGroupSetsThePriorityAndTheSamePriorityOnlyRemovesTheDate() throws {
        let h = harness(tasks: [timed("a", "m")])
        try h.roundTrip(cmd, TaskUnscheduleTo("a", to: .priority(3)))
        #expect(h.task("a")?.priority == 3)
        #expect(scheduleOf(try #require(h.task("a"))) == .none)
        let g = harness(tasks: [timed("a", "m")])
        #expect(try g.step(cmd, TaskUnscheduleTo("a", to: .priority(0)))?.count == 1)
    }

    @Test func aSeriesAnUnscheduledATrashedOrAMissingTaskAndARefusedTargetAreUnavailable() throws {
        var series = timed("s", "s")
        series.rrule = WEEKLY
        var trashed = timed("x", "x")
        trashed.deletedAt = Google_Protobuf_Timestamp()
        let h = harness(tasks: [timed("a", "a"), series, top("u", "u"), trashed, timed("p", "p")])
        let home = TaskDropTo.move(listId: INBOX, parentId: nil, index: 0)
        #expect(h.available(cmd, TaskUnscheduleTo("a", to: home)))
        #expect(!h.available(cmd, TaskUnscheduleTo("s", to: home)), "a series: its rule would go")
        #expect(!h.available(cmd, TaskUnscheduleTo("u", to: home)), "no date to remove")
        #expect(!h.available(cmd, TaskUnscheduleTo("x", to: home)), "trashed")
        #expect(!h.available(cmd, TaskUnscheduleTo("nope", to: home)))
        #expect(!h.available(cmd, TaskUnscheduleTo("a", to: .move(listId: INBOX, parentId: "a", index: 0))),
                "into itself")
        #expect(!h.available(cmd, TaskUnscheduleTo("a", to: .move(listId: INBOX, parentId: nil, index: -1))))
        #expect(!h.available(cmd, TaskUnscheduleTo("a", to: .priority(7))))
        #expect(h.run(cmd, TaskUnscheduleTo("s", to: home)).isUnavailable)
        #expect(h.store.calls.isEmpty)
    }
}
