// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/TaskEditCommandsTest.kt
// The task.create / rename / setDescription / setPriority / removeCover cases of web/src/lib/commands/defs/defs.test.ts
// ("task commands", "task commands for lists, priority and moves", "subtask commands", "cover commands") and of the
// convert cases ("Notes: convert").
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

private func dayReminder(_ daysBefore: UInt32, _ minute: UInt32) -> PbReminder {
    var d = PbDayReminder()
    d.daysBefore = daysBefore
    d.minute = minute
    var r = PbReminder()
    r.day = d
    return r
}

private func cover(_ source: PbCoverSource, ref: String = "", photo: String = "") -> PbTaskCover {
    var c = PbTaskCover()
    c.source = source
    c.ref = ref
    c.photoID = photo
    return c
}

private let epoch = Google_Protobuf_Timestamp()

// "list cover commands (list covers spec §4.4, §4.5)"
private let listCover = cover(.unsplash, ref: "/fixtures/l.jpg?ixid=l", photo: "pl")
private let noneCover = cover(.none)

private func coverLists() -> [PbList] {
    [
        list("w") {
            $0.name = "a"
            $0.sortKey = "b"
            $0.cover = listCover
        },
        list("n") {
            $0.name = "b"
            $0.sortKey = "c"
        },
    ]
}

private func own(_ photo: String) -> PbTaskCover { cover(.unsplash, ref: "/o.jpg", photo: photo) }

private func edited(_ t: PbTask, _ edit: (inout PbTask) -> Void) -> PbTask {
    var c = t
    edit(&c)
    return c
}

@MainActor
struct TaskEditCommandsTests {
    private let create = TaskEditCommands.create

    private func createdId(_ h: Harness) throws -> String { try #require(h.store.calls.last?.first).id }

    private func created(_ h: Harness) throws -> PbTask {
        let id = try createdId(h)
        return try #require(h.task(id))
    }

    @Test func aBlankTitleIsUnavailableAndSoIsAStoreWithoutAnInbox() {
        let h = harness()
        #expect(!h.available(create, TaskCreate(title: "  ")))
        #expect(h.run(create, TaskCreate(title: "  ")).isUnavailable)
        #expect(h.store.calls.isEmpty)
        #expect(!Harness(FakeStore()).available(create, TaskCreate(title: "x")))
    }

    @Test func createAddsOneCleanedTaskAtTheEndOfTheInboxAndSaysWhichOne() throws {
        let first = try SortKeys.between(nil, nil)
        let h = harness(tasks: [top("a", first)])
        let out = h.run(create, TaskCreate(title: "  Buy milk\u{0000} "))
        #expect(h.store.calls.count == 1)
        let m = try #require(h.store.calls.first?.first)
        #expect(h.store.calls.first?.count == 1)
        #expect(m.op == .create && m.entity == .task)
        #expect(out.info == .taskCreated(id: m.id))
        let t = try #require(h.task(m.id))
        #expect(t.listID == INBOX && t.title == "Buy milk" && t.status == .todo)
        #expect(SortKeys.compareCodeUnits(t.sortKey, first) > 0)
        #expect(m.paths == ["list_id", "title", "status", "priority", "schedule_kind", "sort_key"])
    }

    @Test func createWithAClientMadeIdUsesItAndRefusesATakenOne() throws {
        let h = harness(tasks: [top("taken", "a")])
        #expect(!h.available(create, TaskCreate(title: "x", id: "taken")))
        _ = h.run(create, TaskCreate(title: "x", id: uid(7)))
        #expect(try createdId(h) == uid(7))
    }

    @Test func createAtTheTopGoesBeforeEverySibling() throws {
        let h = harness(tasks: [top("a", "b"), top("b", "c")])
        _ = h.run(create, TaskCreate(title: "first", top: true))
        #expect(SortKeys.compareCodeUnits(try created(h).sortKey, "b") < 0)
    }

    @Test func createWithAScheduleIsOneUndoStepAndUndoHardDeletesIt() throws {
        let h = harness()
        let timed = berlin("2026-11-16", 600, 660)
        try h.roundTrip(create, TaskCreate(title: "Call", schedule: .timed(timed)))
        let t = try created(h)
        #expect(t.scheduleKind == .timed)
        #expect(t.tz == "Europe/Berlin")
        h.runner.undo()
        #expect(h.task(t.id) == nil)
        #expect(!h.runner.canUndo)
    }

    @Test func createTakesAnAllDayScheduleAndTheDefaultRemindersOfItsKind() throws {
        let h = harness(settings: settings { $0.defaultRemindersAllDay = [dayReminder(0, 540)] })
        _ = h.run(create, TaskCreate(title: "Trip", schedule: .days("2026-11-16", "2026-11-18")))
        let t = try created(h)
        #expect(t.scheduleKind == .allDay && t.startDate == "2026-11-16" && t.endDate == "2026-11-18")
        #expect(t.reminders.count == 1)
        #expect(try #require(h.store.calls.last?.first).paths.contains("reminders"))
    }

    @Test func createIsUnavailableForAnInvalidScheduleOrABacklogTaskWithADate() {
        let h = harness()
        let t = berlin("2026-11-16", 600, 660)
        let empty = Schedule.Timed(startAt: t.startAt, endAt: t.startAt, tz: t.tz)
        #expect(!h.available(create, TaskCreate(title: "x", schedule: .timed(empty))))
        #expect(!h.available(create, TaskCreate(title: "x", schedule: .days("2026-11-18", "2026-11-16"))))
        #expect(!h.available(create, TaskCreate(title: "x", schedule: .timed(t), backlog: true)))
        #expect(h.available(create, TaskCreate(title: "x", backlog: true)))
    }

    @Test func createNeverReusesTheKeyOfACompletedOrTrashedTask() throws {
        for hide in ["done", "delete"] {
            let h = harness()
            var ids: [String] = []
            func add(_ title: String) throws {
                _ = h.run(create, TaskCreate(title: title))
                ids.append(try createdId(h))
            }
            try add("A")
            try add("B")
            if hide == "done" {
                _ = h.run(TaskCloseCommands.toggleDone, Subject(ids[1]))
            } else {
                _ = h.run(TaskCloseCommands.delete, Subject(ids[1]))
            }
            try add("C")
            let keys = try ids.map { try #require(h.task($0)).sortKey }
            #expect(Set(keys).count == 3, "\(hide): \(keys)")
            #expect(
                SortKeys.compareCodeUnits(keys[0], keys[1]) < 0 && SortKeys.compareCodeUnits(keys[1], keys[2]) < 0,
                "\(hide): \(keys)"
            )
        }
    }

    @Test func createGoesToAnExplicitLiveListATrashedOrMissingOneIsUnavailable() throws {
        let h = harness(lists: [list("w"), list("gone") { $0.deletedAt = epoch }])
        _ = h.run(create, TaskCreate(title: "X", listId: "w"))
        #expect(try created(h).listID == "w")
        #expect(!h.available(create, TaskCreate(title: "X", listId: "gone")))
        #expect(!h.available(create, TaskCreate(title: "X", listId: "nope")))
    }

    @Test func createWithAPriorityAndATagIsOneStepWithTheLink() throws {
        let g = uid(9)
        let h = harness(tags: [tag(g, name: "work")])
        let sent = try h.roundTrip(create, TaskCreate(title: "X", id: uid(1), priority: 3, tagId: g))
        #expect(sent.map(\.entity) == [.task, .taskTag])
        #expect(sent[1].id == (try linkId(uid(1), g)))
        #expect(try #require(h.task(uid(1))).priority == 3)
        #expect(!h.available(create, TaskCreate(title: "X", priority: 4)))
    }

    @Test func createWithAParentAppendsToItsChildrenInItsListAndReopensADoneParentChainInOneStep() throws {
        let h = harness(
            tasks: [
                top("p", "a", list: "w", status: .done),
                sub("c", "p", "a", list: "w", status: .done),
                edited(sub("last", "c", "m", list: "w")) { $0.deletedAt = epoch },
            ],
            lists: [list("w")]
        )
        // The list argument is ignored: a subtask's list is its parent's.
        try h.roundTrip(create, TaskCreate(title: "  New ", listId: INBOX, parentId: "c"))
        let c = try created(h)
        #expect([c.title, c.listID, c.parentTaskID] == ["New", "w", "c"])
        #expect(SortKeys.compareCodeUnits(c.sortKey, "m") > 0, "after the trashed last child too")
        #expect(try #require(h.task("c")).status == .todo)
        #expect(try #require(h.task("p")).status == .todo)
    }

    @Test func createUnderABacklogParentIsBacklog() throws {
        let h = harness(tasks: [top("p", "a", status: .backlog)])
        _ = h.run(create, TaskCreate(title: "child", parentId: "p"))
        #expect(try created(h).status == .backlog)
        #expect(!h.available(create, TaskCreate(title: "dated", parentId: "p", schedule: .days("2026-11-16", "2026-11-16"))))
    }

    @Test func createWithAParentIsUnavailableForAMissingOrTrashedParentAndAtDepth10() {
        let chain = (2...10).map { sub("d\($0)", "d\($0 - 1)", "a") }
        let h = harness(tasks: [edited(top("dead", "a")) { $0.deletedAt = epoch }, top("d1", "b")] + chain)
        #expect(!h.available(create, TaskCreate(title: "x", parentId: "nope")))
        #expect(!h.available(create, TaskCreate(title: "x", parentId: "dead")))
        #expect(h.available(create, TaskCreate(title: "x", parentId: "d9")))
        #expect(!h.available(create, TaskCreate(title: "x", parentId: "d10")))
    }

    @Test func createWithADescriptionWritesItAndRefusesOneOverTheLimit() throws {
        let h = harness()
        _ = h.run(create, TaskCreate(title: "x", description: "notes"))
        #expect(try created(h).descriptionMd == "notes")
        #expect(!h.available(create, TaskCreate(title: "x", description: String(repeating: "a", count: 100 * 1024 + 1))))
    }

    @Test func renameNeedsALiveTaskAndACleanedDifferentTitle() throws {
        let h = harness(tasks: [edited(top("a", "a")) { $0.title = "A" }])
        let rename = TaskEditCommands.rename
        #expect(!h.available(rename, TaskRename("a", "A")))
        #expect(!h.available(rename, TaskRename("a", "  A ")))
        #expect(!h.available(rename, TaskRename("a", " ")))
        #expect(!h.available(rename, TaskRename("zzz", "B")))
        let sent = try h.roundTrip(rename, TaskRename("a", " B "))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["title"])
        #expect(try #require(h.task("a")).title == "B")
    }

    @Test func setDescriptionIsOneUpdateWithTheSessionsCoalesceKey() throws {
        let h = harness(tasks: [top("a", "a")])
        let result = try h.result(TaskEditCommands.setDescription, TaskDescription("a", md: "md", session: "s1"))
        let r = try #require(result)
        #expect(r.coalesce == "desc:a:s1")
        let ms = try #require(r.mutations)
        #expect(ms.count == 1)
        #expect(ms.first?.paths == ["description_md"])
        #expect(!h.available(TaskEditCommands.setDescription, TaskDescription("a", md: "md", session: "")))
        #expect(!h.available(TaskEditCommands.setDescription, TaskDescription("a", md: "", session: "s1")), "unchanged")
    }

    @Test func theDescriptionLimitIs100KbOfUtf8Not100kCharacters() {
        let h = harness(tasks: [top("a", "a")])
        let c = TaskEditCommands.setDescription
        let limit = 100 * 1024
        #expect(h.available(c, TaskDescription("a", md: String(repeating: "a", count: limit), session: "s")))
        #expect(!h.available(c, TaskDescription("a", md: String(repeating: "a", count: limit + 1), session: "s")))
        #expect(!h.available(c, TaskDescription("a", md: String(repeating: "€", count: 40_000), session: "s")))
        #expect(h.available(c, TaskDescription("a", md: String(repeating: "€", count: 34_000), session: "s")))
    }

    @Test func theSavesOfOneSessionAreOneUndoStepThatRestoresTheTextFromBeforeTheFirst() throws {
        let h = harness(tasks: [edited(top("a", "a")) { $0.descriptionMd = "start" }])
        let c = TaskEditCommands.setDescription
        _ = h.run(c, TaskDescription("a", md: "one", session: "s1"))
        _ = h.run(c, TaskDescription("a", md: "one two", session: "s1"))
        _ = h.run(c, TaskDescription("a", md: "one two three", session: "s1"))
        #expect(h.store.calls.count == 3)
        h.runner.undo()
        #expect(try #require(h.task("a")).descriptionMd == "start")
        #expect(!h.runner.canUndo)
        h.runner.redo()
        #expect(try #require(h.task("a")).descriptionMd == "one two three")
        _ = h.run(c, TaskDescription("a", md: "later", session: "s2"))
        h.runner.undo()
        #expect(try #require(h.task("a")).descriptionMd == "one two three")
    }

    @Test func setPriorityWritesPriorityOnlyAndIsANoOpForTheCurrentOne() throws {
        let h = harness(tasks: [edited(top("a", "a")) { $0.priority = 1 }])
        let c = TaskEditCommands.setPriority
        #expect(h.available(c, TaskPriority("a", 1)))
        #expect(h.run(c, TaskPriority("a", 1)).isUnavailable)
        #expect(h.store.calls.isEmpty)
        let sent = try h.roundTrip(c, TaskPriority("a", 3))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["priority"])
        #expect(try #require(h.task("a")).priority == 3)
        #expect(!h.available(c, TaskPriority("nope", 2)))
        #expect(!h.available(c, TaskPriority("a", 4)))
    }

    @Test func aNoteTakesNoPriority() {
        let h = harness(tasks: [top("n", "a", status: .note)])
        #expect(!h.available(TaskEditCommands.setPriority, TaskPriority("n", 3)))
    }

    @Test func removeCoverIsAvailableWithACoverOnlyAndUndoBringsItBack() throws {
        let c = cover(.unsplash, ref: "/fixtures/cover.jpg", photo: "p")
        let h = harness(tasks: [edited(top("a", "a")) { $0.cover = c }, top("b", "b")])
        #expect(!h.available(TaskEditCommands.removeCover, TaskRef("b")))
        let sent = try h.roundTrip(TaskEditCommands.removeCover, TaskRef("a"))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["cover"])
        #expect(try #require(h.task("a")).coverOrNil == nil)
        h.runner.undo()
        #expect(try #require(h.task("a")).coverOrNil == c)
    }

    @Test func removeCoverUnderAListCoverWritesNoneElseClearsAndIsUnavailableWhereNothingShows() throws {
        let h = harness(
            tasks: [
                edited(top("own", "a", list: "w")) { $0.cover = own("po") },
                top("inh", "b", list: "w"),
                edited(top("hid", "c", list: "w")) { $0.cover = noneCover },
                top("bare", "d", list: "n"),
                edited(top("own2", "e", list: "n")) { $0.cover = own("p2") },
            ],
            lists: coverLists()
        )
        let sent = try h.roundTrip(TaskEditCommands.removeCover, TaskRef("own"))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["cover"])
        let ownTask = try #require(h.task("own"))
        let ownCover = try #require(ownTask.coverOrNil)
        #expect(ownCover.source == .none)
        #expect(ownCover.photoID == "")
        #expect(h.available(TaskEditCommands.removeCover, TaskRef("inh")))
        #expect(!h.available(TaskEditCommands.removeCover, TaskRef("hid")))
        #expect(!h.available(TaskEditCommands.removeCover, TaskRef("bare")))
        try h.roundTrip(TaskEditCommands.removeCover, TaskRef("own2"))
        #expect(try #require(h.task("own2")).coverOrNil == nil)
    }

    @Test func useListCoverIsForAnOwnOrNoneCoverUnderAListCoverAndClearsTheField() throws {
        let h = harness(
            tasks: [
                edited(top("own", "a", list: "w")) { $0.cover = own("po") },
                edited(top("hid", "b", list: "w")) { $0.cover = noneCover },
                top("inh", "c", list: "w"),
                edited(top("o2", "d", list: "n")) { $0.cover = own("p2") },
            ],
            lists: coverLists()
        )
        #expect(TaskEditCommands.useListCover.title == "Use list cover")
        #expect(h.available(TaskEditCommands.useListCover, TaskRef("own")))
        #expect(h.available(TaskEditCommands.useListCover, TaskRef("hid")))
        #expect(!h.available(TaskEditCommands.useListCover, TaskRef("inh")))
        #expect(!h.available(TaskEditCommands.useListCover, TaskRef("o2")))
        let sent = try h.roundTrip(TaskEditCommands.useListCover, TaskRef("hid"))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["cover"])
        #expect(try #require(h.task("hid")).coverOrNil == nil)
    }

    @Test func setCoverIsOneMaskedUpdateAnEqualCoverIsNoStepAndUndoRestores() throws {
        let h = harness(tasks: [top("a", "a", list: "w")], lists: coverLists())
        let sent = try h.roundTrip(TaskEditCommands.setCover, TaskCoverSet("a", own("p1")))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["cover"])
        #expect(try #require(h.task("a")).coverOrNil?.photoID == "p1")
        let calls = h.store.calls.count
        #expect(h.run(TaskEditCommands.setCover, TaskCoverSet("a", own("p1"))).isUnavailable)
        #expect(h.store.calls.count == calls)
        #expect(!h.available(TaskEditCommands.setCover, TaskCoverSet("gone", own("p1"))))
        h.runner.undo()
        #expect(try #require(h.task("a")).coverOrNil == nil)
    }

    @Test func listSetCoverIsOneMaskedUpdateNullForAnEqualOrNoneCoverAndUndoRemovesIt() throws {
        let h = harness(lists: coverLists())
        #expect(!h.available(ListCommands.setCover, ListCoverSet("n", noneCover)))
        #expect(h.run(ListCommands.setCover, ListCoverSet("w", listCover)).isUnavailable)
        #expect(h.store.calls.isEmpty)
        let sent = try h.roundTrip(ListCommands.setCover, ListCoverSet("n", listCover))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["cover"])
        #expect(try #require(h.store.lists["n"]).coverOrNil?.photoID == "pl")
        h.runner.undo()
        #expect(try #require(h.store.lists["n"]).coverOrNil == nil)
        #expect(ListCommands.setCover.isInternal)
    }

    @Test func listRemoveCoverNeedsACoverAndIsAllowedOnTheInbox() throws {
        let h = harness(lists: coverLists())
        #expect(ListCommands.removeCover.title == "Remove cover")
        #expect(!h.available(ListCommands.removeCover, ListRef("n")))
        #expect(!h.available(ListCommands.removeCover, ListRef(INBOX)))
        try h.roundTrip(ListCommands.removeCover, ListRef("w"))
        #expect(try #require(h.store.lists["w"]).coverOrNil == nil)
        #expect(h.available(ListCommands.setCover, ListCoverSet(INBOX, listCover)))
        try h.roundTrip(ListCommands.setCover, ListCoverSet(INBOX, listCover))
        #expect(h.available(ListCommands.removeCover, ListRef(INBOX)))
    }

    @Test func toNoteClearsWhatANoteCannotHaveAndUndoRestoresIt() throws {
        let dated = edited(allDay(top("a", "a"), "2026-11-16")) {
            $0.priority = 2
            $0.headerSortKey = "k"
            $0.reminders = [dayReminder(0, 540)]
        }
        let h = harness(tasks: [dated, top("n", "b", status: .note)])
        #expect(!h.available(TaskEditCommands.toNote, TaskRef("n")))
        let sent = try h.roundTrip(TaskEditCommands.toNote, TaskRef("a"))
        let t = try #require(h.task("a"))
        #expect(t.status == .note)
        #expect(t.scheduleKind == .none)
        #expect(t.priority == 0)
        #expect(t.headerSortKey == "")
        #expect(t.reminders.isEmpty)
        #expect(sent.count == 1)
        #expect(sent.first?.paths.first == "status")
    }

    @Test func toNoteOfABacklogTaskTakesItsBacklogSubtreeOut() throws {
        let h = harness(tasks: [top("p", "a", status: .backlog), sub("c", "p", "a", status: .backlog)])
        let sent = try h.roundTrip(TaskEditCommands.toNote, TaskRef("p"))
        #expect(sent.map(\.id) == ["p", "c"])
        #expect(try #require(h.task("c")).status == .todo)
    }

    @Test func toTaskMakesANoteToDoAndReopensADoneParentChain() throws {
        let h = harness(tasks: [top("p", "a", status: .done), sub("n", "p", "a", status: .note), top("t", "b")])
        #expect(!h.available(TaskEditCommands.toTask, TaskRef("t")))
        try h.roundTrip(TaskEditCommands.toTask, TaskRef("n"))
        #expect(try #require(h.task("n")).status == .todo)
        #expect(try #require(h.task("p")).status == .todo)
    }

    @Test func toTaskUnderABacklogParentIsBacklog() throws {
        let h = harness(tasks: [top("p", "a", status: .backlog), sub("n", "p", "a", status: .note)])
        _ = h.run(TaskEditCommands.toTask, TaskRef("n"))
        #expect(try #require(h.task("n")).status == .backlog)
    }
}
