// Port of apps/android/model/src/test/kotlin/com/todopia/model/backlog/BacklogTest.kt (web/src/lib/model/backlog.test.ts)
import Testing
import TPProto
@testable import TPModel

private let allDayB = Schedule.days("2026-11-16", "2026-11-16")
private let timedB = Schedule.at(instant(ms: 1_800_000_000_000), instant(ms: 1_800_003_600_000), "Europe/Berlin")

struct ToBacklogTests {
    private let e = reader(
        todo("p", schedule: allDayB),
        todo("a", parent: "p", key: "a", schedule: timedB),
        todo("a1", parent: "a", key: "a"),
        done("b", parent: "p", key: "b", schedule: allDayB),
        todo("b1", parent: "b", key: "a"),
        backlog("c", parent: "p", key: "c"),
        todo("c1", parent: "c", key: "a"),
        tk("d", parent: "p", key: "d", deleted: true),
        todo("d1", parent: "d", key: "a"),
        todo("other")
    )

    private func task(_ id: String) -> PbTask { e.tasks[id] ?? PbTask() }

    @Test func movesTheTaskAndItsLiveNotDoneNotBacklogDescendantsInParentsFirstClearingSchedulesOnlyWhereSet() {
        let status = ["status"]
        let cleared = ["status"] + scheduleMask
        #expect(
            summary(toBacklog(e, task("p"))) == [
                Summary("p", .backlog, cleared),
                Summary("a", .backlog, cleared),
                Summary("a1", .backlog, status),
                Summary("b1", .backlog, status),
                Summary("c1", .backlog, status),
            ]
        )
    }

    @Test func writesTheClearedSchedule() throws {
        let t = try #require(toBacklog(e, task("a")).first).task
        #expect(t.status == .backlog)
        #expect(t.scheduleKind == .none)
        #expect(t.startDate == "")
        #expect(t.tz == "")
        #expect(!t.hasStartAt)
        #expect(!t.hasEndAt)
    }

    @Test func isEmptyForADoneOrTrashedTaskAnAlreadyBacklogTaskGivesOnlyItsDescendants() {
        #expect(toBacklog(e, task("b")).isEmpty)
        #expect(toBacklog(e, task("d")).isEmpty)
        #expect(summary(toBacklog(e, task("c"))) == [Summary("c1", .backlog, ["status"])])
        #expect(summary(toBacklog(e, task("other"))) == [Summary("other", .backlog, ["status"])])
    }

    @Test func survivesACycleInTheParentLinks() throws {
        let c = reader(todo("x", parent: "y"), todo("y", parent: "x"))
        #expect(toBacklog(c, try #require(c.tasks["x"])).map(\.id) == ["x", "y"])
    }

    @Test func skipsANoteSubtaskItsOwnOpenSubtasksGoIn() throws {
        let n = reader(todo("p"), note("note", parent: "p", key: "a"), todo("u", parent: "note", key: "a"), todo("t", parent: "p", key: "b"))
        #expect(
            summary(toBacklog(n, try #require(n.tasks["p"]))) == [
                Summary("p", .backlog, ["status"]),
                Summary("u", .backlog, ["status"]),
                Summary("t", .backlog, ["status"]),
            ]
        )
    }

    @Test func aWontDoTaskGoesNowhereAWontDoChildStaysWontDo() throws {
        let w = reader(wontDo("w"), todo("p"), wontDo("c", parent: "p", key: "a"), todo("c1", parent: "c", key: "a"))
        #expect(toBacklog(w, try #require(w.tasks["w"])).isEmpty)
        #expect(summary(toBacklog(w, try #require(w.tasks["p"]))) == [Summary("p", .backlog, ["status"]), Summary("c1", .backlog, ["status"])])
    }
}

struct FromBacklogTests {
    private let e = reader(
        backlog("p"),
        backlog("a", parent: "p", key: "a"),
        todo("b", parent: "p", key: "b"),
        backlog("b1", parent: "b", key: "a"),
        done("c", parent: "p", key: "c"),
        tk("d", status: .backlog, parent: "p", key: "d", deleted: true),
        backlog("d1", parent: "d", key: "a")
    )

    private func task(_ id: String) -> PbTask { e.tasks[id] ?? PbTask() }

    @Test func turnsTheTaskAndItsBacklogDescendantsTodoParentsFirstStatusOnly() {
        #expect(
            summary(fromBacklog(e, task("p"))) == [
                Summary("p", .todo, ["status"]),
                Summary("a", .todo, ["status"]),
                Summary("b1", .todo, ["status"]),
            ]
        )
    }

    @Test func leavesTheTaskItselfOutWithIncludeSelfFalse() {
        #expect(fromBacklog(e, task("p"), includeSelf: false).map(\.id) == ["a", "b1"])
    }

    @Test func isEmptyForATrashedTaskATodoTaskGivesOnlyItsBacklogDescendants() {
        #expect(fromBacklog(e, task("d")).isEmpty)
        #expect(fromBacklog(e, task("b")).map(\.id) == ["b1"])
    }
}

struct IntoBacklogTests {
    @Test func isStatusAloneForAnUnscheduledTaskStatusPlusTheClearedScheduleForAScheduledOne() {
        #expect(intoBacklog(done("u")).paths == ["status"])
        let m = intoBacklog(todo("s", schedule: allDayB))
        #expect(m.paths == ["status"] + scheduleMask)
        #expect(m.task.status == .backlog)
        #expect(m.task.scheduleKind == .none)
        #expect(m.task.startDate == "")
        #expect([todo("a", schedule: allDayB).isScheduled, todo("b", schedule: timedB).isScheduled, todo("c").isScheduled] == [true, true, false])
    }

    @Test func clearsTheRepeatWithTheScheduleSoUndoBringsBothBack() {
        let r = with(tk("r", schedule: allDayB, rrule: "FREQ=DAILY")) {
            $0.exdates = ["2026-11-18"]
            $0.repeatMode = .completion
        }
        let m = intoBacklog(r)
        #expect(m.paths == ["status"] + scheduleMask + repeatMask)
        let after = r.applying(m)
        #expect(after.status == .backlog)
        #expect(after.scheduleKind == .none)
        #expect(after.rrule == "")
        #expect(after.exdates.isEmpty)
        #expect(after.repeatMode == .due)
        #expect(summary(toBacklog(reader(r), r)) == [Summary("r", .backlog, ["status"] + scheduleMask + repeatMask)])
    }

    @Test func clearsTheRemindersWithTheScheduleATaskWithoutMasksNone() {
        let t = with(todo("s", schedule: allDayB)) { $0.reminders = pbReminders("d1m540") }
        let m = intoBacklog(t)
        #expect(m.paths == ["status"] + scheduleMask + ["reminders"])
        #expect(t.applying(m).reminders.isEmpty)
        let r = with(tk("r", schedule: allDayB, rrule: "FREQ=DAILY")) { $0.reminders = pbReminders("d0m540") }
        #expect(intoBacklog(r).paths == ["status"] + scheduleMask + repeatMask + ["reminders"])
        #expect(!intoBacklog(todo("s", schedule: timedB)).paths.contains("reminders"))
    }
}

struct OpenStatusUnderTests {
    @Test func isBacklogUnderABacklogParentElseTodo() {
        #expect(openStatusUnder(backlog("p")) == .backlog)
        #expect(openStatusUnder(todo("p")) == .todo)
        #expect(openStatusUnder(done("p")) == .todo)
        #expect(openStatusUnder(nil) == .todo)
    }
}
