// Port of apps/android/model/src/test/kotlin/com/todopia/model/note/NoteTest.kt
// web/src/lib/model/note.test.ts, plus the per-task steps of web/src/lib/commands/convert-step.ts.
import Testing
import TPProto
@testable import TPModel

struct NoteFieldsTests {
    @Test func aTimedRepeatingTaskWithRemindersAPriorityAndAHeaderKeyEveryPathOfTheInvariantEachFieldCleared() {
        let start = instant("2026-11-20T09:00:00Z")
        let t = with(tk("a", schedule: .at(start, start.addingTimeInterval(1800), "Europe/Berlin"), rrule: "FREQ=DAILY")) {
            $0.exdates = ["2026-11-21"]
            $0.reminders = pbReminders("b15")
            $0.priority = 2
            $0.headerSortKey = "h"
            $0.repeatMode = .completion
        }
        let m = updateTask(t, noteFields(t))
        #expect(m.paths.sorted() == (["status"] + scheduleMask + repeatMask + ["reminders", "priority", "header_sort_key"]).sorted())
        let after = t.applying(m)
        #expect(after.status == .note)
        #expect(after.scheduleKind == .none)
        #expect(after.tz == "")
        #expect(!after.hasStartAt)
        #expect(after.rrule == "")
        #expect(after.exdates.isEmpty)
        #expect(after.reminders.isEmpty)
        #expect(after.priority == 0)
        #expect(after.headerSortKey == "")
        #expect(!m.task.hasCompletedAt)
    }

    @Test func anAllDayTaskTheSchedulePathsAsSetScheduleClearsThem() {
        let t = todo("a", schedule: .days("2026-11-20", "2026-11-20"))
        #expect(updateTask(t, noteFields(t)).paths == ["status"] + scheduleMask)
    }

    @Test func anUndatedPriority0TaskADoneOneTooStatusOnly() {
        #expect(updateTask(todo("a"), noteFields(todo("a"))).paths == ["status"])
        #expect(updateTask(done("a"), noteFields(done("a"))).paths == ["status"])
    }
}

struct ConvertTests {
    @Test func toNoteOfABacklogTaskTakesItsBacklogSubtreeOutOfTheBacklog() throws {
        let e = reader(backlog("p"), backlog("c", parent: "p"), todo("t", parent: "p", key: "b"))
        let ms = convertToNote(e, try #require(e.tasks["p"]))
        #expect(ms.map(\.id) == ["p", "c"])
        #expect(ms[0].task.status == .note)
        #expect(ms[1].task.status == .todo)
    }

    @Test func toNoteOfATodoTaskIsItsFieldsAlone() throws {
        let e = reader(todo("p"))
        #expect(convertToNote(e, try #require(e.tasks["p"])).map(\.id) == ["p"])
    }

    @Test func toTaskMakesATodoReopeningADoneParentChain() throws {
        let e = reader(done("g"), done("p", parent: "g"), tk("n", status: .note, parent: "p"))
        #expect(
            summary(convertToTask(e, try #require(e.tasks["n"]))) == [
                Summary("n", .todo, ["status"]),
                Summary("p", .todo, ["status"]),
                Summary("g", .todo, ["status"]),
            ]
        )
    }

    @Test func toTaskUnderABacklogParentIsBacklog() throws {
        let e = reader(backlog("p"), tk("n", status: .note, parent: "p"))
        #expect(summary(convertToTask(e, try #require(e.tasks["n"]))) == [Summary("n", .backlog, ["status"])])
    }
}
