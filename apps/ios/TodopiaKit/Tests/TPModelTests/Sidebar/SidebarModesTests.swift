// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/SidebarModesTest.kt
// web/src/lib/model/sidebar.test.ts: backlog mode, hide scheduled, notes, hide notes, won't do.
import Testing
import TPProto
@testable import TPModel

private let backlogMode = SidebarOptions(mode: .backlog)

private func facts(_ fs: [TaskFact]) -> [String] { fs.map { "\($0.id) \($0.parent ?? "-") \($0.status)" } }

private func fact(_ id: String, _ parent: String?, _ status: PbTaskStatus) -> String { "\(id) \(parent ?? "-") \(status)" }

struct SidebarBacklogModeTests {
    // work: b1 (backlog) > b1a (backlog) > b1d (backlog); b1 > b1b (todo: the tolerated state); b1 > b1c (done);
    // t1 (todo) > s1 (backlog, moved alone); d1 (done, top level). deep (under work): b2. home: only to-do tasks.
    // inbox: b3.
    private func fixture() -> MapPlannerReader {
        views(
            lists: [
                inboxList, mkList("work", "b"), mkList("deep", "a", parentId: "work"), mkList("home", "c"), mkList("outer", "d"),
                mkList("inner", "a", parentId: "outer"),
            ],
            tasks: [
                backlog("b3", "inbox", "a", priority: 2),
                todo("i1", "inbox", "b"),
                backlog("b1", "work", "a", priority: 3),
                backlog("b1a", "work", "a", parent: "b1"),
                backlog("b1d", "work", "a", parent: "b1a"),
                todo("b1b", "work", "b", parent: "b1"),
                todo("t1", "work", "b"),
                backlog("s1", "work", "c", parent: "t1", priority: 1),
                done("b1c", "work", "c", 1, parent: "b1"),
                done("d1", "work", "d", 1),
                backlog("gone", "work", "e").trashed(),
                backlog("b2", "deep", "a"),
                todo("h1", "home", "a"),
                backlog("x1", "inner", "a"),
            ],
            tags: [mkTag("g1", "alpha"), mkTag("g2", "beta")],
            links: [mkLink("b1", "g1"), mkLink("i1", "g2"), mkLink("s1", "g1")]
        )
    }

    @Test func listFactsBacklogTasksAndToDoTasksUnderThemAreOpenAParentOutOfViewMakesARoot() {
        #expect(facts(listFacts(fixture(), "work", .backlog)) == [
            fact("b1", nil, .todo),
            fact("b1a", "b1", .todo),
            fact("b1d", "b1a", .todo),
            fact("b1b", "b1", .todo),
            fact("b1c", "b1", .done),
            fact("s1", nil, .todo),
            fact("d1", nil, .done),
        ])
        // The lists mode is unchanged: backlog tasks are no facts.
        #expect(listFacts(fixture(), "work").map(\.id) == ["b1b", "t1", "b1c", "d1"])
        #expect(listFacts(fixture(), "work", .lists).map(\.id) == ["b1b", "t1", "b1c", "d1"])
    }

    private func add(_ key: String, _ listId: String, empty: Bool) -> SidebarRow {
        .addTask(AddTaskRow(key: key, group: .byList(listId), depth: 1, empty: empty))
    }

    @Test func listModeOnlyListsWithBacklogRowsAndTheirAncestorsTheTreeUnderEachBacklogTask() {
        let rows = withAdd(fixture(), backlogMode)
        #expect(keys(rows) == [
            "l:inbox", "t:b3", "a:inbox",
            "l:work", "t:b1", "t:b1a", "t:b1d", "t:b1b", "t:s1", "a:work",
            "l:deep", "t:b2", "a:deep",
            "l:outer", // an ancestor kept for the tree: no add row of its own
            "l:inner", "t:x1", "a:inner",
        ])
        let work = rows.first { $0.key == "l:work" }?.asList
        #expect(work?.openCount == 2)
        #expect(work?.depth == 1)
        #expect(rows.first { $0.key == "t:b1" } == trow("b1", "work", hasChildren: true))
        #expect(rows.first { $0.key == "t:b1d" } == trow("b1d", "work", depth: 3))
        #expect(rows.first { $0.key == "t:s1" } == trow("s1", "work"))
        #expect(rows.first { $0.key == "a:work" } == add("a:work", "work", empty: false))
    }

    @Test func listModeTheDoneOpenSetAListDraftAndListsWithoutBacklogRowsChangeNothing() {
        let rows = rowsOf(fixture(), with(backlogMode) {
            $0.doneOpen = ["work"]
            $0.draft = .newList(parentId: nil)
        })
        #expect(!rows.contains { $0.asDoneToggle != nil || $0.asListDraft != nil || $0 == .newList })
        #expect(!rows.contains { $0.asList?.id == "home" })
    }

    @Test func listModeATaskDraftShowsItsGroupAndTheGroupsAncestors() {
        let rows = withAdd(fixture(), with(backlogMode) { $0.draft = .newTask(.byList("home")) })
        #expect(Array(keys(rows).suffix(6)) == ["l:home", "n:home", "l:outer", "l:inner", "t:x1", "a:inner"])
        let fresh = views(lists: [inboxList, mkList("p", "b"), mkList("c", parentId: "p")])
        #expect(keys(withAdd(fresh, with(backlogMode) { $0.draft = .newTask(.byList("c")) })) == ["l:p", "l:c", "n:c"])
    }

    @Test func listModeCollapseStateIsTheListsOwnListsAndTasks() {
        #expect(keys(rowsOf(fixture(), with(backlogMode) { $0.collapsed = ["work", "outer"] })) == ["l:inbox", "t:b3", "l:work", "l:outer"])
        #expect(Array(keys(rowsOf(fixture(), with(backlogMode) { $0.collapsed = ["b1"] }))[2..<6]) == ["l:work", "t:b1", "t:s1", "l:deep"])
    }

    @Test func aDoneBacklogTaskShowsOnlyWhileItLingersInPlaceWithItsLingeringSubtree() {
        let r = views(
            lists: [inboxList],
            tasks: [done("r", "inbox", "a", 1), done("c", "inbox", "a", 1, parent: "r"), backlog("o", "inbox", "b")]
        )
        #expect(keys(rowsOf(r, backlogMode)) == ["l:inbox", "t:o"])
        let rows = rowsOf(r, with(backlogMode) { $0.lingering = ["r", "c"] })
        #expect(keys(rows) == ["l:inbox", "t:r", "t:c", "t:o"])
        #expect(rows[1] == trow("r", "inbox", done: true, lingering: true, hasChildren: true))
        #expect(rows[2].asTask?.depth == 2)
        #expect(rows[0].asList?.openCount == 1)
    }

    @Test func isEmptyWithoutBacklogTasks() {
        let r = views(lists: [inboxList, mkList("w", "b")], tasks: [todo("a", "w", "a"), done("b", "w", "b", 1)])
        for groupBy in GroupBy.allCases {
            #expect(withAdd(r, with(backlogMode) { $0.groupBy = groupBy }).isEmpty, "\(groupBy)")
        }
    }

    @Test func priorityModeOnlyGroupsWithRowsBacklogRootsPlusTheDraftsGroup() {
        #expect(keys(withAdd(fixture(), with(backlogMode) { $0.groupBy = .priority })) == [
            "g:p3", "t:b1", "a:p3",
            "g:p2", "t:b3", "a:p2",
            "g:p1", "t:s1", "a:p1",
            "g:p0", "t:b2", "t:x1", "a:p0",
        ])
        let only = views(lists: [inboxList], tasks: [backlog("a", "inbox", "a", priority: 3)])
        #expect(keys(withAdd(only, with(backlogMode) {
            $0.groupBy = .priority
            $0.draft = .newTask(.byPriority(1))
        })) == ["g:p3", "t:a", "a:p3", "g:p1", "n:p1"])
        #expect(keys(withAdd(only, with(backlogMode) {
            $0.groupBy = .priority
            $0.collapsed = ["p3"]
        })) == ["g:p3"])
    }

    @Test func tagModeOnlyTagGroupsAndNoTagsWithRowsPlusTheDraftsGroup() {
        #expect(keys(withAdd(fixture(), with(backlogMode) { $0.groupBy = .tag })) == [
            "g:t:g1", "t:g1:b1", "t:g1:s1", "a:t:g1",
            "g:t:none", "t:none:b3", "t:none:b2", "t:none:x1", "a:t:none",
        ])
        let rows = keys(withAdd(fixture(), with(backlogMode) {
            $0.groupBy = .tag
            $0.draft = .newTask(.byTag("g2"))
        }))
        #expect(Array(rows[4..<6]) == ["g:t:g2", "n:t:g2"])
    }

    @Test func theListsModeHidesEveryBacklogTaskAndItsWholeSubtree() {
        #expect(keys(rowsOf(fixture())) == [
            "l:inbox", "t:i1", "l:work", "t:t1", "d:work", "l:deep", "l:home", "t:h1", "l:outer", "l:inner", "new-list",
        ])
    }
}

struct SidebarHideScheduledTests {
    private let hide = SidebarOptions(hideScheduled: true)

    @Test func isOffUnlessAskedEveryOpenTaskShows() {
        let r = views(lists: [inboxList], tasks: [todo("a", "inbox", "a"), todo("b", "inbox", "b").allDay(), todo("c", "inbox", "c").timed()])
        #expect(taskKeys(rowsOf(r)) == ["t:a", "t:b", "t:c"])
        #expect(taskKeys(rowsOf(r, SidebarOptions(hideScheduled: false))) == ["t:a", "t:b", "t:c"])
    }

    @Test func hidesOpenTasksWithAnAllDayOrATimedScheduleAndCountsWhatIsListed() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), todo("b", "inbox", "b").allDay(), todo("c", "inbox", "c").timed(), todo("d", "inbox", "d")]
        )
        let rows = rowsOf(r, hide)
        #expect(taskKeys(rows) == ["t:a", "t:d"])
        #expect(rows[0].asList?.openCount == 2)
    }

    @Test func aListWhoseTasksAreAllScheduledStaysWithCount0AndAnEmptyAddRow() {
        let r = views(lists: [inboxList], tasks: [todo("b", "inbox", "b").allDay()])
        let rows = withAdd(r, hide)
        #expect(rows[0].asList?.openCount == 0)
        #expect(rows[1].asAddTask?.empty == true)
    }

    @Test func aRepeatingTaskHasAScheduleHidden() {
        let r = views(lists: [inboxList], tasks: [with(todo("r", "inbox", "a").allDay()) { $0.rrule = "FREQ=DAILY" }, todo("a", "inbox", "b")])
        #expect(taskKeys(rowsOf(r, hide)) == ["t:a"])
    }

    @Test func aScheduledTaskWithAnOpenUnscheduledDescendantStaysAFullyScheduledSubtreeGoes() throws {
        let r = views(
            lists: [inboxList],
            tasks: [
                // p (scheduled) > s1 (scheduled) > s2 (unscheduled): p and s1 are kept for s2
                todo("p", "inbox", "a").allDay(),
                todo("s1", "inbox", "a", parent: "p").allDay(),
                todo("s2", "inbox", "a", parent: "s1"),
                // q (scheduled) > q1 (scheduled): all hidden
                todo("q", "inbox", "b").allDay(),
                todo("q1", "inbox", "a", parent: "q").timed(),
                // u (unscheduled) > u1 (scheduled): u shows, u1 hidden, u has no children shown
                todo("u", "inbox", "c"),
                todo("u1", "inbox", "a", parent: "u").allDay(),
            ]
        )
        let rows = rowsOf(r, hide)
        #expect(taskKeys(rows) == ["t:p", "t:s1", "t:s2", "t:u"])
        #expect(taskRowOf(rows, "p").map(SidebarRow.task) == trow("p", "inbox", hasChildren: true))
        #expect(taskRowOf(rows, "s2")?.depth == 3)
        #expect(try #require(taskRowOf(rows, "u")).hasChildren == false)
        #expect(rows[0].asList?.openCount == 2) // p and u
    }

    @Test func aDoneDescendantDoesNotKeepItsScheduledParentADoneSubtaskIsNotShownAnyway() {
        let r = views(lists: [inboxList], tasks: [todo("p", "inbox", "a").allDay(), done("d", "inbox", "a", 1000, parent: "p")])
        #expect(taskKeys(rowsOf(r, hide)).isEmpty)
        // for the length of its linger
        #expect(taskKeys(rowsOf(r, with(hide) { $0.lingering = ["d"] })) == ["t:p", "t:d"])
    }

    @Test func anOpenChildUnderADoneNonLingeringParentDoesNotKeepAScheduledGrandparent() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("g", "inbox", "a").allDay(), done("p", "inbox", "a", 1000, parent: "g"), todo("c", "inbox", "a", parent: "p")]
        )
        #expect(taskKeys(rowsOf(r, hide)).isEmpty)
    }

    @Test func leavesCompletedUnfilteredADoneScheduledTaskIsInTheTogglesCountAndRows() {
        let r = views(lists: [inboxList], tasks: [done("d", "inbox", "a", 1000).allDay(), done("e", "inbox", "b", 2000)])
        let rows = rowsOf(r, with(hide) { $0.doneOpen = ["inbox"] })
        #expect(rows.compactMap(\.asDoneToggle).first?.count == 2)
        #expect(taskKeys(rows) == ["t:e", "t:d"])
    }

    // Only a row shown before its completion lingers (the screen's linger), so a dated lingering task is one the
    // completion moved to today (owner 2026-12-11): it keeps its place for the linger, as an undated one does.
    @Test func priorityAndTagModesALingeringDatedTaskKeepsItsPlaceToo() {
        let r = views(lists: [inboxList], tasks: [done("a", "inbox", "a", 1000).allDay(), todo("b", "inbox", "b")])
        for groupBy in [GroupBy.priority, .tag] {
            let shown = taskKeys(rowsOf(r, with(hide) { $0.groupBy = groupBy; $0.lingering = ["a"] }))
            #expect(shown.contains { $0.hasSuffix(":a") }, "\(groupBy)")
            let after = taskKeys(rowsOf(r, with(hide) { $0.groupBy = groupBy }))
            #expect(!after.contains { $0.hasSuffix(":a") }, "\(groupBy)")
        }
    }

    @Test func aLingeringTaskKeepsItsPlaceDatedMovedToTodayByItsCompletionOrNot() {
        let r = views(lists: [inboxList], tasks: [done("a", "inbox", "a", 1000).allDay(), done("b", "inbox", "b", 1000)])
        #expect(taskKeys(rowsOf(r, with(hide) { $0.lingering = ["a", "b"] })) == ["t:a", "t:b"])
    }

    @Test func aLingeringCompletedTaskKeepsItsPlaceThoughDatedOnceItStopsLingeringItIsInCompleted() {
        let r = views(lists: [inboxList], tasks: [done("a", "inbox", "a", 5).allDay(), todo("b", "inbox", "b")])
        #expect(taskKeys(rowsOf(r, with(hide) { $0.lingering = ["a"] })) == ["t:a", "t:b"])
        #expect(taskKeys(rowsOf(r, with(hide) { $0.doneOpen = ["inbox"] })) == ["t:b", "t:a"])
    }

    @Test func priorityModeScheduledTasksLeaveTheirGroupsAndTheCountsAKeptParentStays() {
        let r = views(
            lists: [inboxList],
            tasks: [
                todo("a", "inbox", "a", priority: 3),
                todo("b", "inbox", "b", priority: 3).allDay(),
                todo("p", "inbox", "c", priority: 2).timed(),
                todo("s", "inbox", "a", parent: "p"),
                todo("c", "inbox", "d", priority: 2).timed(),
            ]
        )
        let rows = rowsOf(r, with(hide) { $0.groupBy = .priority })
        #expect(keys(rows) == ["g:p3", "t:a", "g:p2", "t:p", "g:p1", "g:p0"])
        #expect(rows[0].asGroup?.openCount == 1)
        #expect(rows[2].asGroup?.openCount == 1)
    }

    @Test func tagModeScheduledTasksLeaveEveryTagGroupTheyAreInAndNoTags() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), todo("b", "inbox", "b").allDay(), todo("c", "inbox", "c").allDay(), todo("d", "inbox", "d")],
            tags: [mkTag("g1", "work")],
            links: [mkLink("a", "g1"), mkLink("b", "g1")]
        )
        let rows = rowsOf(r, with(hide) { $0.groupBy = .tag })
        #expect(keys(rows) == ["g:t:g1", "t:g1:a", "g:t:none", "t:none:d"])
        #expect(rows[0].asGroup?.openCount == 1)
        #expect(rows[2].asGroup?.openCount == 1)
    }

    @Test func theBacklogIsNotFiltered() {
        let r = views(lists: [inboxList], tasks: [backlog("a", "inbox", "a").allDay()])
        #expect(taskKeys(rowsOf(r, with(hide) { $0.mode = .backlog })) == ["t:a"])
    }

    @Test func scheduledIdsListsTheScheduledTasksOfOneListAllDayAndTimedNotATaskWithoutASchedule() {
        let r = views(
            lists: [inboxList, mkList("w", "b")],
            tasks: [todo("a", "inbox", "a").allDay(), todo("b", "inbox", "b"), todo("c", "inbox", "c").timed(), todo("d", "w", "a").allDay()]
        )
        #expect(scheduledIds(r, "inbox").sorted() == ["a", "c"])
        #expect(scheduledIds(r, "nowhere").isEmpty)
    }

    @Test func hiddenInSidebarIsTheOneTaskFormScheduledWithNoOpenUnscheduledDescendant() throws {
        let r = views(
            lists: [inboxList],
            tasks: [
                todo("p", "inbox", "a").allDay(),
                todo("s", "inbox", "a", parent: "p").allDay(),
                todo("q", "inbox", "b").allDay(),
                todo("q1", "inbox", "a", parent: "q"),
                todo("u", "inbox", "c"),
                // a parent cycle in the optimistic view must end
                todo("x", "inbox", "d", parent: "y").allDay(),
                todo("y", "inbox", "e", parent: "x").allDay(),
            ]
        )
        func t(_ id: String) throws -> PbTask { try #require(r.tasks[id]) }
        #expect(hiddenInSidebar(r, try t("p")))
        #expect(hiddenInSidebar(r, try t("s")))
        #expect(!hiddenInSidebar(r, try t("q")))
        #expect(!hiddenInSidebar(r, try t("u")))
        #expect(!hiddenInSidebar(r, try t("x"))) // the cap ends the walk, an unknown tree is shown
    }
}

struct SidebarNotesTests {
    private let hide = SidebarOptions(hideScheduled: true)

    @Test func listFactsInListsModeIncludesANoteAsANote() {
        let r = views(lists: [inboxList], tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b"), done("d", "inbox", "c", 1000)])
        #expect(listFacts(r, "inbox").map { "\($0.id) \($0.status)" } == ["a \(PbTaskStatus.todo)", "n \(PbTaskStatus.note)", "d \(PbTaskStatus.done)"])
    }

    @Test func listModeATopLevelNoteIsARowNotDoneAndMarkedNeverInCompletedAndNotCounted() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b"), todo("b", "inbox", "c"), done("d", "inbox", "d", 1000)]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["inbox"]))
        #expect(keys(rows) == ["l:inbox", "t:a", "t:n", "t:b", "d:inbox", "t:d", "new-list"])
        #expect(taskRowOf(rows, "n").map(SidebarRow.task) == trow("n", "inbox", note: true))
        #expect(taskRowOf(rows, "a")?.note == false)
        #expect(rows[0] == lrow("inbox", depth: 1, inbox: true, open: 2, top: 3, .green))
        #expect(rows.compactMap(\.asDoneToggle).first?.count == 1)
    }

    @Test func listModeANoteSubtaskShowsUnderItsParentANotesSubtasksShowUnderIt() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("p", "inbox", "a"), note("n", "inbox", "a", parent: "p"), todo("c", "inbox", "a", parent: "n")]
        )
        let rows = rowsOf(r)
        #expect(taskKeys(rows) == ["t:p", "t:n", "t:c"])
        #expect(taskRowOf(rows, "p")?.hasChildren == true)
        #expect(taskRowOf(rows, "n").map(SidebarRow.task) == trow("n", "inbox", depth: 2, hasChildren: true, note: true))
    }

    @Test func priorityModeANoteSitsInNoPriorityAndItsCountLeavesItOut() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b", priority: 3), todo("b", "inbox", "c", priority: 3)]
        )
        let rows = rowsOf(r, SidebarOptions(groupBy: .priority))
        #expect(keys(rows) == ["g:p3", "t:b", "g:p2", "g:p1", "g:p0", "t:a", "t:n"])
        #expect(rows[4].asGroup?.openCount == 1)
        #expect(taskRowOf(rows, "n").map(SidebarRow.task) == trow("n", "p0", note: true))
    }

    @Test func tagModeANoteHasItsRowsAndTheGroupCountsLeaveItOut() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), note("n", "inbox", "b"), note("m", "inbox", "c")],
            tags: [mkTag("g1", "work")],
            links: [mkLink("a", "g1"), mkLink("n", "g1")]
        )
        let rows = rowsOf(r, SidebarOptions(groupBy: .tag))
        #expect(keys(rows) == ["g:t:g1", "t:g1:a", "t:g1:n", "g:t:none", "t:none:m"])
        #expect(rows[0].asGroup?.openCount == 1)
        #expect(rows[3].asGroup?.openCount == 0)
    }

    @Test func hideScheduledAParentWhoseOnlyChildIsANoteIsHiddenHiddenIdsAndHiddenInSidebarAgree() throws {
        let r = views(lists: [inboxList], tasks: [todo("p", "inbox", "a").allDay(), note("n", "inbox", "a", parent: "p")])
        #expect(taskKeys(rowsOf(r, hide)).isEmpty)
        #expect(hiddenInSidebar(r, try #require(r.tasks["p"])))
    }

    @Test func hideScheduledAScheduledParentWithANoteChildThatHasAnOpenToDoChildIsKeptThroughTheNote() throws {
        let r = views(
            lists: [inboxList],
            tasks: [todo("p", "inbox", "a").allDay(), note("n", "inbox", "a", parent: "p"), todo("c", "inbox", "a", parent: "n")]
        )
        #expect(taskKeys(rowsOf(r, hide)) == ["t:p", "t:n", "t:c"])
        #expect(!hiddenInSidebar(r, try #require(r.tasks["p"])))
        // Its to-do child scheduled too: nothing keeps the tree.
        let s = views(
            lists: [inboxList],
            tasks: [todo("p", "inbox", "a").allDay(), note("n", "inbox", "a", parent: "p"), todo("c", "inbox", "a", parent: "n").allDay()]
        )
        #expect(taskKeys(rowsOf(s, hide)).isEmpty)
        #expect(hiddenInSidebar(s, try #require(s.tasks["p"])))
    }

    @Test func hideScheduledANoteUnderAKeptParentIsShownATopLevelNoteIsNeverHiddenNorCounted() throws {
        let r = views(
            lists: [inboxList],
            tasks: [
                todo("p", "inbox", "a").allDay(),
                note("n", "inbox", "a", parent: "p"),
                todo("u", "inbox", "b", parent: "p"),
                todo("q", "inbox", "b"),
                note("n2", "inbox", "a", parent: "q"),
                note("top", "inbox", "c"),
                note("top2", "inbox", "d"),
                todo("s", "inbox", "a", parent: "top2").allDay(),
            ]
        )
        let rows = rowsOf(r, hide)
        #expect(taskKeys(rows) == ["t:p", "t:n", "t:u", "t:q", "t:n2", "t:top", "t:top2"])
        let list = rows[0].asList
        #expect(list?.openCount == 2) // p and q; the notes have rows only
        #expect(list?.topCount == 4)
        #expect(taskRowOf(rows, "top2")?.hasChildren == false) // its scheduled child is hidden
        #expect(!hiddenInSidebar(r, try #require(r.tasks["top"])))
        #expect(!hiddenInSidebar(r, try #require(r.tasks["top2"])))
    }

    @Test func hideScheduledInPriorityAndTagModeHidesAndKeepsAlike() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("p", "inbox", "a").allDay(), note("n", "inbox", "a", parent: "p"), note("top", "inbox", "b")]
        )
        #expect(taskKeys(rowsOf(r, with(hide) { $0.groupBy = .priority })) == ["t:top"])
        #expect(taskKeys(rowsOf(r, with(hide) { $0.groupBy = .tag })) == ["t:none:top"])
    }

    @Test func backlogANoteUnderABacklogTaskIsAnInViewFactANoteWhoseParentIsNotInViewIsNone() {
        let r = views(
            lists: [inboxList],
            tasks: [
                backlog("b", "inbox", "a"),
                note("n", "inbox", "a", parent: "b"),
                todo("c", "inbox", "a", parent: "n"),
                todo("t", "inbox", "b"),
                note("m", "inbox", "a", parent: "t"),
                note("top", "inbox", "c"),
            ]
        )
        // store order (sort key, then id)
        #expect(facts(listFacts(r, "inbox", .backlog)) == [fact("b", nil, .todo), fact("c", "n", .todo), fact("n", "b", .note)])
        let rows = rowsOf(r, SidebarOptions(mode: .backlog))
        #expect(taskKeys(rows) == ["t:b", "t:n", "t:c"])
        #expect(taskRowOf(rows, "n").map(SidebarRow.task) == trow("n", "inbox", depth: 2, hasChildren: true, note: true))
        #expect(rows[0].asList?.openCount == 1)
    }
}

struct SidebarHideNotesTests {
    // work: a; n (a note) with c (a task) under it and d (done) under c; b; p (a task) with m (a note subtask) under it.
    private func tree() -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("a", "work", "a"),
                note("n", "work", "b"),
                todo("c", "work", "a", parent: "n"),
                done("d", "work", "a", 1000, parent: "c"),
                todo("b", "work", "c"),
                todo("p", "work", "d"),
                note("m", "work", "a", parent: "p"),
            ]
        )
    }

    @Test func hidesEveryNoteWithItsWholeSubtreeInEachGroupingTheListsCountFollowsWhatIsListed() {
        let r = tree()
        #expect(taskKeys(rowsOf(r)) == ["t:a", "t:n", "t:c", "t:b", "t:p", "t:m"])
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"], hideNotes: true))
        #expect(taskKeys(rows) == ["t:a", "t:b", "t:p"])
        #expect(rows.first { $0.key == "l:work" }?.asList?.openCount == 3)
        #expect(taskRowOf(rows, "p")?.hasChildren == false)
        for groupBy in [GroupBy.priority, .tag] {
            let ids = taskKeys(rowsOf(r, SidebarOptions(groupBy: groupBy, hideNotes: true)))
            #expect(!ids.contains("t:n"), "\(groupBy)")
            #expect(!ids.contains("t:c"), "\(groupBy)")
            #expect(!ids.contains("t:m"), "\(groupBy)")
        }
    }

    @Test func underNoteIsANoteOrAnythingUnderOneShownOpenCountsNoHiddenNoteWithHideNotes() {
        let r = tree()
        func t(_ id: String) -> PbTask? { r.tasks[id] }
        #expect(["n", "c", "d", "m"].map { underNote(r, t($0)) } == [true, true, true, true])
        #expect(["a", "b", "p"].map { underNote(r, t($0)) } == [false, false, false])
        let top = ["a", "n", "b", "p"].compactMap(t)
        #expect(top.filter(shownOpen(r, false)).map(\.id) == ["a", "n", "b", "p"])
        #expect(top.filter(shownOpen(r, false, except: nil, hideNotes: true)).map(\.id) == ["a", "b", "p"])
        // the task acted on stays in
        #expect(top.filter(shownOpen(r, false, except: "n", hideNotes: true)).map(\.id) == ["a", "n", "b", "p"])
    }
}

struct SidebarWontDoTests {
    @Test func listFactsInListsModeIncludesAWontDoTaskAsWontDo() {
        let r = views(lists: [inboxList], tasks: [todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 1000)])
        #expect(listFacts(r, "inbox").map { "\($0.id) \($0.status)" } == ["a \(PbTaskStatus.todo)", "w \(PbTaskStatus.wontDo)"])
    }

    @Test func listModeAWontDoTaskSitsInCompletedCountedThereAndNotOpenItsRowIsDoneAndWontDo() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 2000), done("d", "inbox", "c", 1000), wontDo("ws", "inbox", "a", 3000, parent: "a")]
        )
        let closed = rowsOf(r)
        #expect(keys(closed) == ["l:inbox", "t:a", "d:inbox", "new-list"])
        let list = closed[0].asList
        #expect(list?.openCount == 1)
        #expect(list?.topCount == 1)
        #expect(closed[1].asTask?.hasChildren == false) // a won't-do subtask has no row, as a done one
        #expect(closed.compactMap(\.asDoneToggle).first?.count == 2)
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["inbox"]))
        #expect(keys(rows) == ["l:inbox", "t:a", "d:inbox", "t:w", "t:d", "new-list"])
        #expect(taskRowOf(rows, "w").map(SidebarRow.task) == trow("w", "inbox", done: true, wontDo: true))
        #expect(taskRowOf(rows, "d")?.wontDo == false)
        #expect(taskRowOf(rows, "a")?.wontDo == false)
    }

    @Test func hideCompletedLeavesAWontDoTaskOut() {
        let r = views(lists: [inboxList], tasks: [todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 1000)])
        #expect(keys(rowsOf(r, SidebarOptions(doneOpen: ["inbox"], hideCompleted: true))) == ["l:inbox", "t:a", "new-list"])
    }

    @Test func aFreshlyClosedWontDoTaskLingersInPlaceLikeADoneOneInEveryGrouping() throws {
        let r = views(
            lists: [inboxList],
            tasks: [todo("a", "inbox", "a"), wontDo("w", "inbox", "b", 1000), todo("b", "inbox", "c")],
            tags: [mkTag("g1", "work")],
            links: [mkLink("w", "g1")]
        )
        let lingering: Set<String> = ["w"]
        let rows = rowsOf(r, SidebarOptions(lingering: lingering))
        #expect(keys(rows) == ["l:inbox", "t:a", "t:w", "t:b", "new-list"])
        let w = try #require(taskRowOf(rows, "w"))
        #expect(w.done && w.lingering && w.wontDo)
        #expect(rows[0].asList?.openCount == 2)
        #expect(rows.compactMap(\.asDoneToggle).first == nil)
        let prio = rowsOf(r, SidebarOptions(groupBy: .priority, lingering: lingering))
        let pw = try #require(taskRowOf(prio, "w"))
        #expect(pw.done && pw.lingering && pw.wontDo)
        #expect(prio.compactMap(\.asGroup).first { $0.key == "g:p0" }?.openCount == 2)
        #expect(!rowsOf(r, SidebarOptions(groupBy: .priority)).contains { $0.asTask?.id == "w" })
        let tags = rowsOf(r, SidebarOptions(groupBy: .tag, lingering: lingering))
        let tw = try #require(taskRowOf(tags, "w"))
        #expect(tw.done && tw.lingering && tw.wontDo)
        #expect(tags.compactMap(\.asGroup).first { $0.key == "g:t:g1" }?.openCount == 0)
    }

    @Test func backlogModeAWontDoTaskIsAClosedFactThatLingersLikeADoneOne() throws {
        let r = views(
            lists: [inboxList],
            tasks: [backlog("b", "inbox", "a"), wontDo("w", "inbox", "b", 1000), wontDo("wc", "inbox", "a", 1000, parent: "b")]
        )
        #expect(facts(listFacts(r, "inbox", .backlog)) == [fact("b", nil, .todo), fact("wc", "b", .wontDo), fact("w", nil, .wontDo)])
        let rows = rowsOf(r, SidebarOptions(mode: .backlog, lingering: ["w"]))
        let w = try #require(taskRowOf(rows, "w"))
        #expect(w.done && w.lingering && w.wontDo)
        #expect(taskRowOf(rows, "wc") == nil)
    }
}
