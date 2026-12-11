// Port of apps/android/model/src/test/kotlin/com/todopia/model/task/TaskBuildersTest.kt
// web/src/lib/model/task.test.ts (builders, keys, text rules).
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

struct CreateTaskTests {
    private let ids = TestIds()

    private func new(_ o: NewTask) -> PbMutation { createTask(o, idGen: ids.gen) }

    private func plain() -> NewTask { NewTask(listId: "l1", title: "x", sortKey: "a") }

    @Test func buildsACreateWithTheClientSettableDefaults() {
        let m = new(NewTask(listId: "l1", title: "Buy milk", sortKey: "a"))
        #expect(m.op == .create)
        #expect(m.entity == .task)
        #expect(m.clientMutID == "")
        #expect(m.id == "id1")
        let t = m.task
        #expect(t.id == m.id)
        #expect(t.listID == "l1")
        #expect(t.title == "Buy milk")
        #expect(t.sortKey == "a")
        #expect(t.status == .todo)
        #expect(t.priority == 0)
        #expect(t.scheduleKind == .none)
        #expect(m.paths == ["list_id", "title", "status", "priority", "schedule_kind", "sort_key"])
    }

    @Test func usesAClientMadeIdWhenGivenOneAndEachTaskGetsItsOwn() {
        let id = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
        let m = new(with(plain()) { $0.id = id })
        #expect(m.id == id)
        #expect(m.task.id == id)
        #expect(new(plain()).id != new(plain()).id)
    }

    @Test func writesAStatusWhenAskedStatusIsAlwaysMasked() {
        let m = new(with(plain()) { $0.status = .backlog })
        #expect(m.task.status == .backlog)
        #expect(m.paths == new(plain()).paths)
        #expect(new(with(plain()) { $0.status = .wontDo }).task.status == .wontDo)
    }

    @Test func aRepeatCopyHasADescriptionOnlyWhenNotEmptyAndNeverARule() {
        let m = new(with(plain()) {
            $0.status = .done
            $0.descriptionMd = "# notes"
        })
        #expect(m.task.descriptionMd == "# notes")
        #expect(m.paths.contains("description_md"))
        #expect(m.task.rrule == "")
        #expect(!m.paths.contains("rrule"))
        #expect(new(with(plain()) { $0.descriptionMd = "" }).paths == new(plain()).paths)
    }

    @Test func aTimedScheduleWritesTheKindBothInstantsAndTheZone() {
        let a = instant("2026-11-16T09:00:00Z")
        let b = instant("2026-11-16T10:00:00Z")
        let m = new(with(plain()) { $0.schedule = .at(a, b, "Europe/Berlin") })
        let t = m.task
        #expect(t.scheduleKind == .timed)
        #expect(t.startInstant == a)
        #expect(t.endInstant == b)
        #expect(t.tz == "Europe/Berlin")
        #expect(m.paths == ["list_id", "title", "status", "priority"] + scheduleMask + ["sort_key"])
    }

    @Test func anAllDayScheduleWritesTheDatesAndNoInstants() {
        let m = new(with(plain()) { $0.schedule = .days("2026-11-16", "2026-11-18") })
        let t = m.task
        #expect(t.scheduleKind == .allDay)
        #expect(t.startDate == "2026-11-16")
        #expect(t.endDate == "2026-11-18")
        #expect(t.tz == "")
        #expect(!t.hasStartAt)
        #expect(!t.hasEndAt)
    }

    @Test func noScheduleOrKindNoneIsAsWithoutOne() {
        #expect(new(with(plain()) { $0.schedule = Schedule.none }).paths == new(plain()).paths)
    }

    @Test func aParentIsMaskedOnlyWhenGivenAndPriorityIsWritten() {
        let sub = new(with(plain()) {
            $0.parentTaskId = "p"
            $0.priority = 2
        })
        #expect(sub.task.parentTaskID == "p")
        #expect(sub.paths.contains("parent_task_id"))
        #expect(sub.task.priority == 2)
        #expect(!new(plain()).paths.contains("parent_task_id"))
    }

    @Test func aCoverAndAHeaderKeyAreMaskedOnlyWhenGiven() {
        var c = PbTaskCover()
        c.photoID = "p2"
        let m = new(with(plain()) {
            $0.cover = c
            $0.headerSortKey = "h"
        })
        #expect(m.paths.contains("cover"))
        #expect(m.paths.contains("header_sort_key"))
        #expect(m.task.cover == c)
        #expect(m.task.headerSortKey == "h")
        #expect(!new(plain()).paths.contains("cover"))
        #expect(!new(plain()).paths.contains("header_sort_key"))
    }

    private let timedS = Schedule.at(instant("2026-11-16T09:00:00Z"), instant("2026-11-16T10:00:00Z"), "Europe/Berlin")

    @Test func withAScheduleANonEmptyReminderListIsWrittenAndMaskedAnEmptyOneNot() {
        let m = new(with(plain()) {
            $0.schedule = timedS
            $0.reminders = [reminder("b15")]
        })
        #expect(m.paths.contains("reminders"))
        #expect(remindersOf(m.task.reminders) == [reminder("b15")])
        let none = new(with(plain()) { $0.schedule = timedS })
        #expect(!none.paths.contains("reminders"))
        #expect(none.task.reminders.isEmpty)
    }

    @Test func withoutAScheduleNoRemindersAreWritten() {
        let m = new(with(plain()) { $0.reminders = [reminder("b15")] })
        #expect(!m.paths.contains("reminders"))
        #expect(m.task.reminders.isEmpty)
    }

    @Test func aListIsWrittenInCanonicalOrderAndAnInvalidOneOrOneOfTheOtherKindIsDropped() {
        let sorted = new(with(plain()) {
            $0.schedule = timedS
            $0.reminders = [reminder("b0"), reminder("b15")]
        })
        #expect(remindersOf(sorted.task.reminders) == [reminder("b15"), reminder("b0")])
        for bad in [["b15", "b15"], ["b40321"], ["d0m540"]] {
            let m = new(with(plain()) {
                $0.schedule = timedS
                $0.reminders = bad.map(reminder)
            })
            #expect(!m.paths.contains("reminders"))
            #expect(m.task.reminders.isEmpty)
        }
        let allDay = new(with(plain()) {
            $0.schedule = .days("2026-11-16", "2026-11-16")
            $0.reminders = [reminder("b15")]
        })
        #expect(!allDay.paths.contains("reminders"))
    }
}

struct UpdateBuildersTests {
    @Test func renameMasksOnlyTitle() {
        let m = renameTask(tk("t1"), "New")
        #expect(m.op == .update)
        #expect(m.id == "t1")
        #expect(m.clientMutID == "")
        #expect(m.paths == ["title"])
        #expect(m.task.title == "New")
    }

    @Test func setDoneSetsDoneOrTodoNeverCompletedAt() {
        let doneM = setDone(tk("t1"), true)
        #expect(doneM.paths == ["status"])
        #expect(doneM.task.status == .done)
        #expect(!doneM.task.hasCompletedAt)
        let undone = setDone(tk("t1", status: .done), false)
        #expect(undone.paths == ["status"])
        #expect(undone.task.status == .todo)
    }

    @Test func closeTaskWritesTheClosedStatusOnly() {
        let m = closeTask(tk("t1", status: .done), .wontDo)
        #expect(m.op == .update)
        #expect(m.id == "t1")
        #expect(m.paths == ["status"])
        #expect(m.task.status == .wontDo)
        #expect(closeTask(tk("t1"), .done).task.status == .done)
    }

    #if os(macOS) // exit tests run only on the host (Swift Testing has none on iOS)
    @Test func closeTaskRefusesAnOpenStatus() async {
        await #expect(processExitsWith: .failure) { _ = closeTask(tk("t1"), .todo) }
    }
    #endif

    @Test func trashBuildsADeleteWithAnEmptyBatchId() {
        let m = trashTask(tk("t1"))
        #expect(m.op == .delete)
        #expect(m.entity == .task)
        #expect(m.id == "t1")
        #expect(m.trashBatchID == "")
        #expect(m.clientMutID == "")
        #expect(!m.hasMask)
    }

    @Test func moveToAnotherListMasksListAndSortKey() {
        let m = moveTask(tk("t1", list: "l1"), listId: "l2", parentTaskId: nil, sortKey: "b")
        #expect(m.op == .update)
        #expect(m.paths == ["list_id", "sort_key"])
        #expect(m.task.listID == "l2")
        #expect(m.task.sortKey == "b")
    }

    @Test func moveWithinTheSameListAndParentMasksOnlySortKey() {
        #expect(moveTask(tk("t1"), listId: "l1", parentTaskId: nil, sortKey: "c").paths == ["sort_key"])
        #expect(moveTask(tk("t1", parent: "p"), listId: "l1", parentTaskId: "p", sortKey: "c").paths == ["sort_key"])
    }

    @Test func moveToAnotherListClearsTheParent() {
        let m = moveTask(tk("t1", parent: "p"), listId: "l2", parentTaskId: nil, sortKey: "b")
        #expect(m.paths == ["list_id", "parent_task_id", "sort_key"])
        #expect(m.task.parentTaskID == "")
    }

    @Test func moveUsesTheParentExactlyAsPassedEvenWithAnotherList() {
        let m = moveTask(tk("t1", parent: "p"), listId: "l2", parentTaskId: "p", sortKey: "b")
        #expect(m.paths == ["list_id", "sort_key"])
        #expect(m.task.parentTaskID == "p")
    }

    @Test func aSubtaskWithAStaleListReorderedUnderTheSameParentPinsTheListKeepsTheParent() {
        let m = moveTask(tk("c", list: "l1", parent: "p", key: "a"), listId: "l2", parentTaskId: "p", sortKey: "b")
        #expect(m.paths == ["list_id", "sort_key"])
        #expect(m.task.parentTaskID == "p")
        #expect(m.task.listID == "l2")
    }

    @Test func aStaleSubtaskUnNestedOntoItsOldListPinsThatList() {
        let m = moveTask(tk("c", list: "l2", parent: "p"), listId: "l1", parentTaskId: nil, sortKey: "b")
        #expect(m.paths == ["list_id", "parent_task_id", "sort_key"])
        #expect(m.task.listID == "l1")
        #expect(m.task.parentTaskID == "")
        // Even when the local list happens to match, a parent change pins the list.
        #expect(
            moveTask(tk("c", list: "l1", parent: "p"), listId: "l1", parentTaskId: nil, sortKey: "b").paths
                == ["list_id", "parent_task_id", "sort_key"]
        )
    }

    @Test func moveMasksSortKeyOnlyWhenItChangesButNeverSendsAnEmptyMask() {
        let t = tk("t1", list: "l1", key: "a")
        #expect(moveTask(t, listId: "l2", parentTaskId: nil, sortKey: "a").paths == ["list_id"])
        #expect(moveTask(t, listId: "l1", parentTaskId: nil, sortKey: "a").paths == ["sort_key"])
    }

    @Test func moveUnderANewParentMasksTheParentAndPinsTheList() {
        let same = moveTask(tk("t1", list: "l1"), listId: "l1", parentTaskId: "p", sortKey: "b")
        #expect(same.paths == ["list_id", "parent_task_id", "sort_key"])
        #expect(same.task.parentTaskID == "p")
        #expect(moveTask(tk("t1", list: "l1"), listId: "l2", parentTaskId: "p", sortKey: "b").paths == ["list_id", "parent_task_id", "sort_key"])
    }

    @Test func setTaskListPriorityDescriptionMaskOneField() {
        #expect(setTaskList(tk("t1"), "l2").paths == ["list_id"])
        #expect(setTaskList(tk("t1"), "l2").task.listID == "l2")
        #expect(setPriority(tk("t1"), 3).paths == ["priority"])
        #expect(setPriority(tk("t1"), 3).task.priority == 3)
        let d = setDescription(tk("t1"), "# hi")
        #expect(d.paths == ["description_md"])
        #expect(d.task.descriptionMd == "# hi")
    }
}

struct TaskRulesTests {
    @Test func cleanTitleTrimsAndStripsNul() {
        #expect(cleanTitle("  a\u{0}b  ") == "ab")
        #expect(cleanTitle(" \u{0} ") == "")
    }

    @Test func cleanTitleTrimsJavaScriptsWhiteSpaceOnly() {
        // A BOM and a no-break space are JS white space; a zero-width space is not.
        #expect(cleanTitle("\u{FEFF}\u{A0}a\u{2028}") == "a")
        #expect(cleanTitle("\u{200B}a") == "\u{200B}a")
        // A combining mark after a space stays (JS trims code units, not graphemes).
        #expect(cleanTitle("a \u{301}") == "a \u{301}")
    }

    @Test func fitsDescriptionCounts100KbOfUtf8NotCharacters() {
        let limit = 100 * 1024
        #expect(fitsDescription(String(repeating: "a", count: limit)))
        #expect(!fitsDescription(String(repeating: "a", count: limit + 1)))
        #expect(fitsDescription(String(repeating: "€", count: 34_133)))
        #expect(!fitsDescription(String(repeating: "€", count: 34_134)))
    }

    @Test func startSortKeyIsValidForAnEmptyListAndLandsBeforeTheSmallestKey() throws {
        #expect(SortKeys.isValid(try startSortKey([])))
        let key = try startSortKey(["W", "M", "V", "Y"])
        #expect(SortKeys.isValid(key))
        #expect(key < "M")
    }

    @Test func startSortKeyYieldsStrictlyDecreasingValidKeysWhenFedBack() throws {
        var keys = ["V"]
        for _ in 0..<50 {
            let key = try startSortKey(keys)
            #expect(SortKeys.isValid(key))
            #expect(keys.allSatisfy { key < $0 })
            keys.append(key)
        }
    }

    @Test func endSortKeyLandsAfterEveryRow() throws {
        let key = try endSortKey(["V", "W"])
        #expect(SortKeys.isValid(key))
        #expect(key > "W")
        #expect(SortKeys.isValid(try endSortKey([])))
    }

    @Test func endSortKeyYieldsStrictlyIncreasingValidKeysWhenFedBack() throws {
        var keys: [String] = []
        var prev = ""
        for _ in 0..<5 {
            let key = try endSortKey(keys)
            #expect(SortKeys.isValid(key))
            #expect(key > prev)
            keys.append(key)
            prev = key
        }
    }

    @Test func endSortKeyThrowsOnAStoredKeyThatIsNotASortKey() {
        #expect(throws: SortKeyError.self) { try endSortKey(["a0"]) }
    }

    @Test func liveTopLevelKeepsLiveTasksWithoutAParentInOrder() {
        let index = [tk("a"), tk("b", parent: "a"), tk("c", deleted: true), tk("d")]
        #expect(liveTopLevel(index).map(\.id) == ["a", "d"])
    }

    @Test func statusPredicates() {
        #expect(tk("a", status: .todo).isOpen)
        #expect(tk("a", status: .note).isOpen)
        #expect(!tk("a", status: .done).isOpen)
        #expect(!tk("a", status: .backlog).isOpen)
        #expect(tk("a", status: .wontDo).isClosed)
        #expect(tk("a", status: .done).isClosed)
        #expect(!tk("a", status: .note).isClosed)
        #expect(tk("a", status: .wontDo).isWontDo)
        #expect(!tk("a", status: .done).isWontDo)
    }
}

struct SetRemindersTests {
    private func timedTask(_ codes: String...) -> PbTask {
        with(tk("t", schedule: .at(instant(ms: 1_800_000_000_000), instant(ms: 1_800_003_600_000), "Europe/Berlin"))) {
            $0.reminders = toPb(codes.map(reminder))
        }
    }

    @Test func isOneUpdateMaskingOnlyRemindersInCanonicalOrder() throws {
        let m = try #require(setReminders(timedTask(), [reminder("b0"), reminder("b15")]))
        #expect(m.op == .update)
        #expect(m.entity == .task)
        #expect(m.clientMutID == "")
        #expect(m.paths == ["reminders"])
        #expect(remindersOf(m.task.reminders) == [reminder("b15"), reminder("b0")])
        #expect(setReminders(timedTask("b15"), [])?.paths == ["reminders"])
    }

    @Test func isNilForAnUnchangedListAndForAnInvalidOne() {
        let t = timedTask("b15", "b0")
        #expect(setReminders(t, [reminder("b0"), reminder("b15")]) == nil)
        #expect(setReminders(timedTask(), []) == nil)
        #expect(setReminders(timedTask(), [reminder("b15"), reminder("b15")]) == nil)
        #expect(setReminders(timedTask(), ["b0", "b5", "b10", "b15", "b30", "b60"].map(reminder)) == nil)
        #expect(setReminders(timedTask(), [reminder("b40321")]) == nil)
        // Another kind than the schedule's, or any reminder without a schedule, is refused by the server.
        #expect(setReminders(timedTask(), [reminder("d0m540")]) == nil)
        #expect(setReminders(tk("u"), [reminder("b15")]) == nil)
    }

    @Test func appliedItRewritesTheTask() throws {
        let t = timedTask()
        let after = t.applying(try #require(setReminders(t, [reminder("b5")])))
        #expect(remindersOf(after.reminders) == [reminder("b5")])
    }
}

struct CanNestTests {
    /// A chain t1 > t2 > ... > tN in list l1 (t1 top level).
    private func chain(_ n: Int, _ extra: PbTask...) -> MapPlannerReader {
        readerOf((0..<n).map { i in i == 0 ? todo("t1") : todo("t\(i + 1)", parent: "t\(i)") } + extra)
    }

    @Test func depthAndHeight() {
        let e = chain(3)
        #expect(taskDepth(e, "t1") == 1)
        #expect(taskDepth(e, "t3") == 3)
        #expect(taskSubtreeHeight(e, "t3") == 1)
        #expect(taskSubtreeHeight(e, "t1") == 3)
    }

    @Test func theHeightCountsLiveTasksOnly() {
        let e = chain(2, tk("x", parent: "t2", deleted: true))
        #expect(taskSubtreeHeight(e, "t1") == 2)
    }

    @Test func aCycleInTheOptimisticViewTerminates() {
        let e = reader(todo("a", parent: "b"), todo("b", parent: "a"))
        #expect(taskDepth(e, "a") == 101)
        #expect(taskSubtreeHeight(e, "a") == 2)
    }

    @Test func nilParentIsTopLevelInALiveList() {
        let e = chain(3)
        #expect(canNest(e, "t3", newParentId: nil, listId: "l1"))
        #expect(canNest(e, "t3", newParentId: nil, listId: "l2"))
        #expect(!canNest(e, "t3", newParentId: nil, listId: "missing"))
    }

    @Test func aNonNilParentMustBeInTheGivenList() {
        let e = chain(2, todo("s"), todo("o", list: "l2"))
        #expect(canNest(e, "s", newParentId: "t2", listId: "l1"))
        #expect(!canNest(e, "s", newParentId: "t2", listId: "l2"))
        #expect(canNest(e, "s", newParentId: "o", listId: "l2"))
        #expect(!canNest(e, "s", newParentId: "o", listId: "l1"))
    }

    @Test func refusesItselfAndItsDescendants() {
        let e = chain(3)
        #expect(!canNest(e, "t1", newParentId: "t1", listId: "l1"))
        #expect(!canNest(e, "t1", newParentId: "t3", listId: "l1"))
        #expect(!canNest(e, "t1", newParentId: "t2", listId: "l1"))
    }

    @Test func allowsASiblingAnUnrelatedTaskAndTheCurrentParentsAncestors() {
        let e = chain(3, todo("s"), todo("s2", parent: "t1"))
        #expect(canNest(e, "s", newParentId: "t3", listId: "l1"))
        #expect(canNest(e, "s2", newParentId: "t2", listId: "l1"))
        #expect(canNest(e, "t3", newParentId: "t1", listId: "l1"))
    }

    @Test func refusesAMissingTrashedOrUnknownTaskAndATrashedParent() {
        let e = chain(2, todo("s"), tk("dead", deleted: true))
        #expect(!canNest(e, "nope", newParentId: nil, listId: "l1"))
        #expect(!canNest(e, "dead", newParentId: nil, listId: "l1"))
        #expect(!canNest(e, "s", newParentId: "dead", listId: "l1"))
        #expect(!canNest(e, "s", newParentId: "nope", listId: "l1"))
    }

    @Test func aRepeatingTaskNestsAsAnyTaskDoes() {
        // ADR 0068, superseding M5b A6.
        let e = chain(2, tk("r", rrule: "FREQ=DAILY"), tk("done", status: .done, rrule: "FREQ=DAILY"))
        #expect(canNest(e, "r", newParentId: "t2", listId: "l1"))
        #expect(canNest(e, "r", newParentId: nil, listId: "l1"))
        #expect(canNest(e, "done", newParentId: "t1", listId: "l1"))
        // A repeating task may be a parent, and the other rules still hold for it.
        #expect(canNest(e, "t2", newParentId: "r", listId: "l1"))
        #expect(!canNest(e, "r", newParentId: "r", listId: "l1"))
    }

    @Test func enforcesDepth10() {
        let e = chain(8, todo("a", key: "a"), todo("b", parent: "a"), todo("c", parent: "b"))
        #expect(taskSubtreeHeight(e, "a") == 3)
        #expect(!canNest(e, "a", newParentId: "t8", listId: "l1")) // 8 + 3 = 11
        #expect(canNest(e, "b", newParentId: "t8", listId: "l1")) // 8 + 2 = 10
        #expect(canNest(e, "c", newParentId: "t8", listId: "l1")) // 8 + 1 = 9
        #expect(canNest(e, "a", newParentId: "t7", listId: "l1")) // 7 + 3 = 10
    }
}
