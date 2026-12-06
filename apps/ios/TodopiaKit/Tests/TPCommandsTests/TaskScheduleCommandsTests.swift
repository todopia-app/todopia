// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/TaskScheduleCommandsTest.kt
// The task.setSchedule / task.schedulePreset / task.headerMove / task.setReminders cases of
// web/src/lib/commands/defs/defs.test.ts ("subtask commands" task.setSchedule, "M5a" leaving the backlog by a date,
// "M5b" a schedule change of an occurrence detaches it, "M5c" task.setReminders and defaults, "header order").
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

private let MONDAY = instant("2026-11-16T12:00:00Z")
private let WEEKLY = "FREQ=WEEKLY;BYDAY=MO"
private let MON = day("2026-11-16")

private func oneDay(_ d: String) -> Schedule { .days(d, d) }

private func series(_ rrule: String = WEEKLY, _ start: String = "2026-11-16") -> PbTask {
    allDaySeries("w", rrule, start) {
        $0.listID = INBOX
        $0.sortKey = "m"
        $0.title = "Stand-up"
    }
}

private func bar(_ id: String, _ key: String, _ start: String = "2026-11-16", _ end: String? = nil,
                 header: String = "") -> PbTask {
    var t = allDay(top(id, key), start, end ?? start)
    t.headerSortKey = header
    return t
}

/// A timed task at `s` (Kotlin's `copy(schedule_kind = TIMED, start_at, end_at, tz)`).
private func timedTask(_ t: PbTask, _ s: Schedule.Timed) -> PbTask {
    var c = t
    c.scheduleKind = .timed
    c.startAt = ts(s.startAt)
    c.endAt = ts(s.endAt)
    c.tz = s.tz
    return c
}

private func pbBefore(_ min: UInt32) -> PbReminder {
    var r = PbReminder()
    r.beforeMin = min
    return r
}

private func pbDay(_ days: UInt32, _ minute: UInt32) -> PbReminder {
    var d = PbDayReminder()
    d.daysBefore = days
    d.minute = minute
    var r = PbReminder()
    r.day = d
    return r
}

@MainActor
struct TaskScheduleCommandsTests {
    private let setSchedule = TaskScheduleCommands.setSchedule

    private func on(_ tasks: PbTask..., settings: PbUserSettings? = nil) -> Harness {
        harness(tasks: tasks, settings: settings, now: MONDAY)
    }

    private func copies(_ h: Harness) -> [PbTask] {
        h.store.tasks.values.filter {
            $0.id != "w" && $0.parentTaskID.isEmpty && !$0.hasDeletedAt && $0.rrule.isEmpty && $0.title == "Stand-up"
        }
    }

    private func w(_ h: Harness) throws -> PbTask { try #require(h.task("w")) }

    @Test func setScheduleIsOneUpdateOfTheScheduleFieldsWithTheSessionsCoalesceKey() throws {
        let h = on(top("a", "a"))
        let r = try #require(try h.result(setSchedule, TaskSchedule("a", oneDay("2026-11-16"), session: "s1")))
        #expect(r.coalesce == "sched:a:s1")
        let sent = try h.roundTrip(setSchedule, TaskSchedule("a", oneDay("2026-11-16"), session: "s1"))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == schedulePaths)
        let a = try #require(h.task("a"))
        #expect(a.scheduleKind == .allDay)
        #expect(a.startDate == "2026-11-16")
        #expect(a.endDate == "2026-11-16")
    }

    @Test func setScheduleIsUnavailableForAMissingOrTrashedTaskAnEmptySessionAnUnchangedOrAnInvalidSchedule() throws {
        var x = top("x", "b")
        x.deletedAt = Google_Protobuf_Timestamp()
        let h = on(allDay(top("a", "a"), "2026-11-16"), x)
        let next = oneDay("2026-11-17")
        #expect(h.available(setSchedule, TaskSchedule("a", next, session: "s")))
        #expect(!h.available(setSchedule, TaskSchedule("nope", next, session: "s")))
        #expect(!h.available(setSchedule, TaskSchedule("x", next, session: "s")))
        #expect(!h.available(setSchedule, TaskSchedule("a", next, session: "")))
        #expect(!h.available(setSchedule, TaskSchedule("a", oneDay("2026-11-16"), session: "s")))
        #expect(!h.available(setSchedule, TaskSchedule("a", .days("2026-11-17", "2026-11-16"), session: "s")))
        #expect(!h.available(setSchedule, TaskSchedule("a", .timed(berlin("2026-11-16", 600, 600)), session: "s")))
        #expect(!h.available(setSchedule, TaskSchedule("a", .days("2026-01-01", "2027-01-03"), session: "s")))
        #expect(h.run(setSchedule, TaskSchedule("a", .timed(berlin("2026-11-16", 660, 600)), session: "s"))
            .isUnavailable)
        #expect(h.store.calls.isEmpty)
    }

    @Test func theRunsOfOneSessionAreOneUndoStepThatRestoresTheScheduleFromBeforeTheFirst() throws {
        let h = on(allDay(top("a", "a"), "2026-11-10"))
        _ = h.run(setSchedule, TaskSchedule("a", oneDay("2026-11-16"), session: "s1"))
        _ = h.run(setSchedule, TaskSchedule("a", .timed(berlin("2026-11-16", 600, 660)), session: "s1"))
        #expect(h.store.calls.count == 2)
        #expect(h.task("a")?.scheduleKind == .timed)
        h.runner.undo()
        let t = try #require(h.task("a"))
        #expect(t.scheduleKind == .allDay)
        #expect(t.startDate == "2026-11-10")
        #expect(t.tz == "")
        #expect(!t.hasStartAt)
        #expect(!h.runner.canUndo)
        h.runner.redo()
        #expect(h.task("a")?.scheduleKind == .timed)
        _ = h.run(setSchedule, TaskSchedule("a", .none, session: "s2"))
        h.runner.undo()
        #expect(h.task("a")?.scheduleKind == .timed)
    }

    @Test func aBacklogParentLeavesTheBacklogByADateWithItsBacklogSubtreeAndOneUndoRestoresAll() throws {
        let h = on(top("p", "a", status: .backlog), sub("c", "p", "a", status: .backlog))
        _ = h.run(setSchedule, TaskSchedule("p", oneDay("2026-11-16"), session: "s"))
        _ = h.run(setSchedule, TaskSchedule("p", oneDay("2026-11-17"), session: "s"))
        #expect(h.task("p")?.status == .todo)
        #expect(h.task("c")?.status == .todo)
        h.runner.undo()
        #expect(h.task("p")?.status == .backlog)
        #expect(h.task("c")?.status == .backlog)
        #expect(scheduleOf(try #require(h.task("p"))) == .none)
        #expect(!h.runner.canUndo)
    }

    @Test func aBacklogSubtaskOfABacklogParentTakesNoDate() throws {
        let h = on(
            top("p", "a", status: .backlog),
            sub("c", "p", "a", status: .backlog),
            top("q", "b"),
            sub("d", "q", "a", status: .backlog)
        )
        #expect(!h.available(setSchedule, TaskSchedule("c", oneDay("2026-11-16"), session: "s")))
        #expect(h.available(setSchedule, TaskSchedule("d", oneDay("2026-11-16"), session: "s")))
        #expect(!h.available(TaskScheduleCommands.schedulePreset, TaskPreset("c", .today)))
    }

    @Test func aFirstDateGetsTheDefaultRemindersAMoveMasksNone() throws {
        let defaults = settings { $0.defaultRemindersAllDay = [pbDay(1, 540)] }
        let h = on(top("a", "a"), settings: defaults)
        _ = h.run(setSchedule, TaskSchedule("a", oneDay("2026-11-18"), session: "s"))
        #expect(h.store.calls[0][0].paths.contains("reminders"))
        #expect(remindersOf(try #require(h.task("a")).reminders) == [.allDay(daysBefore: 1, minute: 540)])
        _ = h.run(setSchedule, TaskSchedule("a", oneDay("2026-11-19"), session: "t"))
        #expect(!h.store.calls[1][0].paths.contains("reminders"))
    }

    @Test func aScheduleChangeOfAnOccurrenceDetachesItEachCallItsOwnStep() throws {
        let h = on(series())
        let out = h.run(setSchedule, TaskSchedule("w", oneDay("2026-11-25"), session: "s", occurrence: "2026-11-23"))
        let all = copies(h)
        #expect(all.count == 1)
        let copy = try #require(all.first)
        #expect(out.ran)
        #expect(out.info == .detached(holder: copy.id))
        #expect(copy.status == .todo)
        #expect(copy.startDate == "2026-11-25")
        #expect(try w(h).exdates == ["2026-11-23"])
        _ = h.run(setSchedule, TaskSchedule("w", oneDay("2026-12-02"), session: "s", occurrence: "2026-11-30"))
        #expect(try w(h).exdates == ["2026-11-23", "2026-11-30"])
        h.runner.undo()
        #expect(try w(h).exdates == ["2026-11-23"])
        #expect(copies(h).map(\.startDate) == ["2026-11-25"])
        h.runner.undo()
        #expect(copies(h).isEmpty)
        #expect(!h.runner.canUndo)
    }

    @Test func theCurrentOccurrenceDetachesByTheSeriesAdvanceAndStaleOrEmptyChangesAreUnavailable() throws {
        let h = on(series())
        _ = h.run(setSchedule, TaskSchedule("w", oneDay("2026-11-17"), session: "s", occurrence: "2026-11-16"))
        #expect(copies(h).map(\.startDate) == ["2026-11-17"])
        #expect(try w(h).startDate == "2026-11-23")
        #expect(!h.available(setSchedule, TaskSchedule("w", .none, session: "s", occurrence: "2026-11-30")))
        #expect(!h.available(setSchedule, TaskSchedule("w", oneDay("2026-11-30"), session: "s",
                                                       occurrence: "2026-11-30")))
        #expect(!h.available(setSchedule, TaskSchedule("w", oneDay("2026-11-18"), session: "s",
                                                       occurrence: "2026-11-16")))
    }

    @Test func theLastOccurrenceTakesTheChangeItselfAndDropsItsRepeat() throws {
        let h = on(series("\(WEEKLY);COUNT=1"))
        let out = h.run(setSchedule, TaskSchedule("w", oneDay("2026-11-18"), session: "s", occurrence: "2026-11-16"))
        #expect(out.ran)
        #expect(out.info == .detached(holder: "w"))
        #expect(copies(h).isEmpty)
        #expect(try w(h).startDate == "2026-11-18")
        #expect(try w(h).rrule == "")
    }

    @Test func withoutAnOccurrenceTheSeriesStartMovesAndNoDateClearsTheRepeat() throws {
        let h = on(series())
        _ = h.run(setSchedule, TaskSchedule("w", oneDay("2026-11-17"), session: "s"))
        #expect(try w(h).startDate == "2026-11-17")
        #expect(try w(h).rrule == WEEKLY)
        _ = h.run(setSchedule, TaskSchedule("w", .none, session: "t"))
        #expect(try w(h).scheduleKind == .none)
        #expect(try w(h).rrule == "")
        h.runner.undo()
        #expect(try w(h).startDate == "2026-11-17")
        #expect(try w(h).rrule == WEEKLY)
    }

    @Test func aPresetWritesOneNormalUndoStep() throws {
        let h = on(top("a", "a"), top("b", "b"))
        let preset = TaskScheduleCommands.schedulePreset
        let r = try #require(try h.result(preset, TaskPreset("a", .today)))
        #expect(r.coalesce == nil)
        try h.roundTrip(preset, TaskPreset("a", .today))
        #expect(h.task("a")?.startDate == "2026-11-16")
        _ = h.run(preset, TaskPreset("b", .nextWeek))
        // The UK week starts on Monday: the next one after Monday 16 Nov.
        #expect(h.task("b")?.startDate == "2026-11-23")
        #expect(!h.available(preset, TaskPreset("a", .today)), "unchanged")
        #expect(r.info == nil, "only Remove date says so")
        let cleared = try #require(try h.result(preset, TaskPreset("a", .clear)))
        #expect(cleared.info == .dateRemoved)
        _ = h.run(preset, TaskPreset("a", .clear))
        #expect(h.task("a")?.scheduleKind == PbScheduleKind.none)
    }

    @Test func aPresetOfABacklogParentTakesItsBacklogSubtreeOutInTheSameStep() throws {
        let h = on(top("p", "a", status: .backlog), sub("c", "p", "a", status: .backlog))
        let sent = try h.roundTrip(TaskScheduleCommands.schedulePreset, TaskPreset("p", .tomorrow))
        #expect(sent.map(\.id) == ["p", "c"])
        #expect(h.task("p")?.startDate == "2026-11-17")
    }

    @Test func aPresetOnAnOccurrenceDetachesToThePresetsDateAndRemoveDateIsUnavailableThere() throws {
        let h = on(series())
        #expect(!h.available(TaskScheduleCommands.schedulePreset, TaskPreset("w", .clear, occurrence: "2026-11-23")))
        _ = h.run(TaskScheduleCommands.schedulePreset, TaskPreset("w", .tomorrow, occurrence: "2026-11-23"))
        #expect(copies(h).map(\.startDate) == ["2026-11-17"])
        #expect(try w(h).exdates == ["2026-11-23"])
    }

    @Test func aHeaderReorderWithinADayWritesHeaderKeysOnlyAsOneUndoStep() throws {
        let h = on(bar("a", "a"), bar("b", "b"), bar("c", "c"))
        let sent = try h.roundTrip(TaskScheduleCommands.headerMove, TaskHeaderMove("c", day: MON, after: "a",
                                                                                   session: "s"))
        #expect(Set(sent.flatMap(\.paths)) == ["header_sort_key"])
        // The unkeyed bar above the drop gets a key, so the group reads a, c, then the unkeyed b.
        let ka = try #require(h.task("a")).headerSortKey
        let kb = try #require(h.task("b")).headerSortKey
        let kc = try #require(h.task("c")).headerSortKey
        #expect(!ka.isEmpty && ka < kc, "\(ka) \(kb) \(kc)")
        #expect(kb == "")
        #expect(h.task("a")?.sortKey == "a")
        h.runner.undo()
        #expect(["a", "b", "c"].map { h.task($0)?.headerSortKey } == ["", "", ""])
    }

    @Test func aHeaderMoveToAnotherDayWritesTheScheduleAndTheKeysInOneStep() throws {
        let h = on(bar("a", "a"), bar("b", "b"), bar("t", "t", "2026-11-17"))
        try h.roundTrip(
            TaskScheduleCommands.headerMove,
            TaskHeaderMove("t", day: MON, after: nil, session: "s", schedule: oneDay("2026-11-16"))
        )
        #expect(h.store.calls.count - 2 == 1, "one step (and its undo and redo)")
        let t = try #require(h.task("t"))
        #expect(t.startDate == "2026-11-16")
        // Keyed bars come before the unkeyed ones: t heads the group, a and b below it keep no key.
        #expect(!t.headerSortKey.isEmpty)
        #expect(["a", "b"].map { h.task($0)?.headerSortKey } == ["", ""])
    }

    @Test func aHeaderMoveThatChangesNothingIsUnavailable() throws {
        let h = on(bar("a", "a", header: "a1"), bar("b", "b", header: "a2"))
        #expect(!h.available(TaskScheduleCommands.headerMove, TaskHeaderMove("b", day: MON, after: "a", session: "s")))
        #expect(!h.available(TaskScheduleCommands.headerMove, TaskHeaderMove("a", day: MON, after: nil, session: "")),
                "no session")
    }

    @Test func aHeaderMoveOfAnOccurrenceOnTheSameDayKeysTheSeries() throws {
        let h = on(series(WEEKLY, "2026-11-09"), bar("a", "a", header: "a1"))
        _ = h.run(
            TaskScheduleCommands.headerMove,
            TaskHeaderMove("w", day: MON, after: nil, session: "s", occurrence: "2026-11-16")
        )
        let key = try w(h).headerSortKey
        #expect(!key.isEmpty && key < "a1")
        #expect(h.store.tasks.count == 2, "no copy")
    }

    @Test func aHeaderMoveOfADueOccurrenceToAnotherDayCreatesTheDetachedCopyWithItsHeaderKey() throws {
        let h = on(series("FREQ=WEEKLY;BYDAY=TU", "2026-11-10"), bar("a", "a", header: "a1"))
        let out = h.run(
            TaskScheduleCommands.headerMove,
            TaskHeaderMove("w", day: MON, after: nil, session: "s", schedule: oneDay("2026-11-16"),
                           occurrence: "2026-11-17")
        )
        let others = h.store.tasks.values.filter { $0.id != "w" && $0.id != "a" }
        #expect(others.count == 1)
        let copy = try #require(others.first)
        #expect(out.ran)
        #expect(out.info == .detached(holder: copy.id))
        #expect(copy.startDate == "2026-11-16")
        #expect(copy.rrule == "")
        #expect(!copy.headerSortKey.isEmpty && copy.headerSortKey < "a1")
        #expect(try w(h).exdates == ["2026-11-17"])
        #expect(h.store.calls.count == 1)
    }

    @Test func setRemindersIsOneUpdateMaskingRemindersInCanonicalOrder() throws {
        let h = on(timedTask(top("a", "a"), berlin("2026-11-18", 600, 660)))
        let sent = try h.roundTrip(
            TaskScheduleCommands.setReminders,
            TaskReminders("a", [.timed(beforeMin: 5), .timed(beforeMin: 60)])
        )
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["reminders"])
        #expect(remindersOf(try #require(h.task("a")).reminders) == [.timed(beforeMin: 60), .timed(beforeMin: 5)])
    }

    @Test func theRemindersOfOneSessionAreOneUndoEntryWithoutASessionTwo() throws {
        let r0 = Reminder.allDay(daysBefore: 0, minute: 540)
        let r1 = Reminder.allDay(daysBefore: 1, minute: 540)
        let h = on(allDay(top("a", "a"), "2026-11-18"))
        let c = TaskScheduleCommands.setReminders
        #expect(try h.result(c, TaskReminders("a", [r0], session: "s"))?.coalesce == "remind:a:s")
        _ = h.run(c, TaskReminders("a", [r0], session: "s"))
        _ = h.run(c, TaskReminders("a", [r1, r0], session: "s"))
        h.runner.undo()
        #expect(h.task("a")?.reminders.isEmpty == true)
        #expect(!h.runner.canUndo)
        let g = on(allDay(top("a", "a"), "2026-11-18"))
        _ = g.run(c, TaskReminders("a", [r0]))
        _ = g.run(c, TaskReminders("a", [.allDay(daysBefore: 2, minute: 540)]))
        g.runner.undo()
        #expect(remindersOf(try #require(g.task("a")).reminders) == [r0])
    }

    @Test func setRemindersIsUnavailableForATrashedMissingOrUnscheduledTaskTheOtherKindOrAnUnchangedList() throws {
        var timed = timedTask(top("a", "a"), berlin("2026-11-18", 600, 660))
        timed.reminders = [pbBefore(15)]
        var x = allDay(top("x", "x"), "2026-11-18")
        x.deletedAt = Google_Protobuf_Timestamp()
        let h = on(timed, top("u", "u"), x)
        func ok(_ rs: [Reminder], _ id: String = "a") -> Bool {
            h.available(TaskScheduleCommands.setReminders, TaskReminders(id, rs))
        }
        #expect(ok([.timed(beforeMin: 30)]))
        #expect(ok([]))
        #expect(!ok([.timed(beforeMin: 15)]), "unchanged")
        #expect(!ok([.allDay(daysBefore: 0, minute: 540)]), "the other kind")
        #expect(!ok([.timed(beforeMin: 5), .timed(beforeMin: 5)]), "a duplicate")
        #expect(!ok([0, 5, 10, 15, 30, 60].map { .timed(beforeMin: $0) }), "more than 5")
        #expect(!ok([.timed(beforeMin: 30)], "u"), "unscheduled")
        #expect(!ok([.allDay(daysBefore: 0, minute: 540)], "x"), "trashed")
        #expect(!ok([.timed(beforeMin: 30)], "nope"))
    }
}
