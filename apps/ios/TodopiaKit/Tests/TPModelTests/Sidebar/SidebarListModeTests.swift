// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/SidebarListModeTest.kt
// web/src/lib/model/sidebar.test.ts: list mode, the subtask tree, priority mode, tag mode.
import Testing
import TPProto
@testable import TPModel

struct SidebarListModeTests {
    @Test func showsTheInboxFirstThenListsDepthFirstWithTheirOpenTasks() {
        let r = views(
            lists: [inboxList, mkList("work", "b", color: "red"), mkList("deep", "a", parentId: "work"), mkList("home", "c", color: "teal")],
            tasks: [todo("t1", "inbox", "a"), todo("t2", "work", "b"), todo("t3", "work", "a"), todo("t4", "deep", "a"), todo("t5", "home", "a")]
        )
        let rows = rowsOf(r)
        #expect(keys(rows) == ["l:inbox", "t:t1", "l:work", "t:t3", "t:t2", "l:deep", "t:t4", "l:home", "t:t5", "new-list"])
        #expect(rows[0] == lrow("inbox", depth: 1, inbox: true, open: 1, top: 1, .green))
        #expect(rows[2] == lrow("work", depth: 1, open: 2, top: 2, .red))
        #expect(rows[5] == lrow("deep", depth: 2, open: 1, top: 1, .neutral))
        #expect(rows[7].asList?.hue == .neutral) // an unknown colour is neutral
        #expect(rows[1] == trow("t1", "inbox"))
        #expect(rows[6] == trow("t4", "deep", depth: 2))
    }

    @Test func hidesTheTasksAndSublistsOfACollapsedList() {
        let r = views(
            lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work")],
            tasks: [todo("t1", "work", "a"), todo("t2", "deep", "a")]
        )
        let rows = rowsOf(r, SidebarOptions(collapsed: ["work"]))
        #expect(keys(rows) == ["l:inbox", "l:work", "new-list"])
        #expect(rows[1] == lrow("work", depth: 1, collapsed: true, open: 1, top: 1, .neutral))
    }

    @Test func skipsTrashedListsWithTheirSubtreesAndTrashedTasks() {
        let r = views(
            lists: [inboxList, mkList("gone", "b").trashed(), mkList("under", parentId: "gone"), mkList("ok", "c")],
            tasks: [todo("t1", "ok", "a"), todo("t2", "ok", "b").trashed(), todo("t3", "ok", "c", parent: "t1"), todo("t4", "under", "a")]
        )
        #expect(keys(rowsOf(r)) == ["l:inbox", "l:ok", "t:t1", "t:t3", "new-list"])
    }

    @Test func listsTheInboxOnce() {
        let r = views(lists: [inboxList, mkList("a", "b")])
        #expect(keys(rowsOf(r)).filter { $0 == "l:inbox" }.count == 1)
    }

    @Test func hasADoneToggleOnlyWhenTheListHasDoneTasksWithTheDoneRowsOnlyWhenOpen() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000), done("d2", "work", "c", 2000), done("d3", "work", "d", 500).trashed()]
        )
        let closed = rowsOf(r)
        #expect(keys(closed) == ["l:inbox", "l:work", "t:t1", "d:work", "new-list"])
        #expect(closed[3] == .doneToggle(DoneToggleRow(key: "d:work", listId: "work", depth: 1, count: 2, open: false)))

        let open = rowsOf(r, SidebarOptions(doneOpen: ["work"]))
        #expect(keys(open) == ["l:inbox", "l:work", "t:t1", "d:work", "t:d2", "t:d1", "new-list"])
        #expect(open[3] == .doneToggle(DoneToggleRow(key: "d:work", listId: "work", depth: 1, count: 2, open: true)))
        #expect(open[4] == trow("d2", "work", done: true))
    }

    @Test func hideCompletedDropsTheCompletedRowAndItsDoneRowsOpenOrNot() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000), done("d2", "work", "c", 2000)]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"], hideCompleted: true))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:t1", "new-list"])
        #expect(rows[1].asList?.openCount == 1)
    }

    @Test func hideCompletedKeepsALingeringDoneTaskInPlace() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("a", "work", "a"), done("b", "work", "b", 5000), done("d", "work", "d", 1000)]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"], lingering: ["b"], hideCompleted: true))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:a", "t:b", "new-list"])
    }

    @Test func aListOfOnlyDoneTasksKeepsItsListRowAndAddRowUnderHideCompleted() {
        let r = views(lists: [inboxList, mkList("work", "b")], tasks: [done("d1", "work", "a", 1000)])
        let rows = withAdd(r, SidebarOptions(hideCompleted: true))
        #expect(rows.compactMap(\.asList).first { $0.id == "work" }?.openCount == 0)
        #expect(rows.contains { $0.asAddTask?.group == .byList("work") })
        #expect(!rows.contains { $0.asDoneToggle != nil })
    }

    @Test func keepsALingeringTaskInItsOpenPositionOutOfTheDoneRowsAndOfOpenCount() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("a", "work", "a"), done("b", "work", "b", 5000), todo("c", "work", "c"), done("d", "work", "d", 1000)]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"], lingering: ["b"]))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:a", "t:b", "t:c", "d:work", "t:d", "new-list"])
        #expect(rows[1].asList?.openCount == 2)
        #expect(rows[3] == trow("b", "work", done: true, lingering: true))
        #expect(rows[5].asDoneToggle?.count == 1)
    }

    @Test func showsALingeringIdOnceWhenItIsOpenAgainAndNotAtAllWhenItWasDeleted() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("a", "work", "a"), todo("b", "work", "b"), with(done("c", "work", "c", 1)) { $0.deletedAt = tsMs(2) }]
        )
        let rows = rowsOf(r, SidebarOptions(lingering: ["b", "c"]))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:a", "t:b", "new-list"])
        #expect(rows[3] == trow("b", "work"))
        #expect(rows[1].asList?.openCount == 2)
    }

    @Test func placesTheDraftRowUnderItsParentListAfterTheSublistsAndAtTopLevelBeforeNewList() {
        let r = views(lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work"), mkList("home", "c")])
        let under = rowsOf(r, SidebarOptions(draft: .newList(parentId: "work")))
        #expect(keys(under) == ["l:inbox", "l:work", "l:deep", "draft", "l:home", "new-list"])
        #expect(under[3] == .listDraft(ListDraftRow(key: "draft", parentId: "work", depth: 2)))

        let top = rowsOf(r, SidebarOptions(draft: .newList(parentId: nil)))
        #expect(keys(top) == ["l:inbox", "l:work", "l:deep", "l:home", "draft", "new-list"])
        #expect(top[top.count - 2] == .listDraft(ListDraftRow(key: "draft", parentId: nil, depth: 1)))
    }

    @Test func doesNotShowTheDraftOfACollapsedParent() {
        let r = views(lists: [inboxList, mkList("work", "b")])
        let rows = rowsOf(r, SidebarOptions(collapsed: ["work"], draft: .newList(parentId: "work")))
        #expect(keys(rows) == ["l:inbox", "l:work", "new-list"])
    }

    @Test func returnsWithoutTrappingOnACycleInTheLists() {
        let r = views(
            lists: [inboxList, mkList("x", parentId: "y"), mkList("y", parentId: "x"), mkList("ok", "c")],
            tasks: [todo("t1", "ok", "a")]
        )
        #expect(keys(rowsOf(r)) == ["l:inbox", "l:ok", "t:t1", "new-list"])
    }

    @Test func walksACycleThatHangsUnderAReachableListOnce() {
        // a pending local move of "a" under "c" over the confirmed tree
        let r = views(lists: [inboxList, mkList("a", "b", parentId: "c"), mkList("b", parentId: "a"), mkList("c", parentId: "b")])
        #expect(keys(rowsOf(r)) == ["l:inbox", "new-list"])
        // a cycle through a list the tree reaches is walked once
        let reach = views(lists: [inboxList, mkList("a", "b"), mkList("b", parentId: "a"), mkList("c", parentId: "b")])
        #expect(keys(rowsOf(reach)) == ["l:inbox", "l:a", "l:b", "l:c", "new-list"])
    }
}

struct SidebarSubtaskTreeTests {
    // work: a (a2 (a2x), a1), b, in sort-key order; home: h
    private func tree(_ more: PbTask...) -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b"), mkList("home", "c")],
            tasks: [
                todo("a", "work", "a"),
                todo("b", "work", "b"),
                todo("a1", "work", "b", parent: "a"),
                todo("a2", "work", "a", parent: "a"),
                todo("a2x", "work", "a", parent: "a2"),
                todo("h", "home", "a"),
            ] + more
        )
    }

    @Test func putsOpenChildrenAfterTheirParentDepthFirstBySortKeyOneLevelDeeper() {
        let rows = rowsOf(tree())
        #expect(keys(rows) == ["l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"])
        #expect(rows[1].asList?.openCount == 2) // top-level tasks only
        #expect(rows[2] == trow("a", "work", hasChildren: true))
        #expect(rows[3] == trow("a2", "work", depth: 2, hasChildren: true))
        #expect(rows[4] == trow("a2x", "work", depth: 3))
        #expect(rows[5] == trow("a1", "work", depth: 2))
        #expect(rows[6] == trow("b", "work"))
    }

    @Test func nestsUnderTheListsDepth() {
        let r = views(
            lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work")],
            tasks: [todo("p", "deep", "a"), todo("c", "deep", "a", parent: "p")]
        )
        let rows = rowsOf(r)
        #expect(keys(rows) == ["l:inbox", "l:work", "l:deep", "t:p", "t:c", "new-list"])
        #expect(rows[3].asTask?.depth == 2)
        #expect(rows[4] == trow("c", "deep", depth: 3))
    }

    @Test func aCollapsedTaskHidesItsWholeSubtreeACollapsedLeafIdChangesNothing() {
        let r = tree()
        let inner = rowsOf(r, SidebarOptions(collapsed: ["a2"]))
        #expect(keys(inner) == ["l:inbox", "l:work", "t:a", "t:a2", "t:a1", "t:b", "l:home", "t:h", "new-list"])
        #expect(inner[3] == trow("a2", "work", depth: 2, hasChildren: true, collapsed: true))
        #expect(inner[2].asTask?.collapsed == false)
        let outer = rowsOf(r, SidebarOptions(collapsed: ["a", "a2"]))
        #expect(keys(outer) == ["l:inbox", "l:work", "t:a", "t:b", "l:home", "t:h", "new-list"])
        #expect(outer[2].asTask?.collapsed == true)
        let leaf = rowsOf(r, SidebarOptions(collapsed: ["b"]))
        let b = taskRowOf(leaf, "b")
        #expect(b?.collapsed == false)
        #expect(b?.hasChildren == false)
    }

    @Test func hidesDoneSubtasksAndWhatHangsUnderThemHasChildrenCountsOpenChildren() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("p", "work", "a"),
                done("c1", "work", "a", 1, parent: "p"),
                todo("c1x", "work", "a", parent: "c1"),
                todo("q", "work", "b"),
                todo("q1", "work", "a", parent: "q"),
                done("q2", "work", "b", 2, parent: "q"),
            ]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"]))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:p", "t:q", "t:q1", "new-list"])
        #expect(rows[2].asTask?.hasChildren == false)
        #expect(rows[3].asTask?.hasChildren == true)
    }

    @Test func closedSubtasksShownSitInPlaceUnderAnOpenParentWithWhatHangsUnderThem() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("p", "work", "a"),
                done("c1", "work", "a", 1, parent: "p"),
                todo("c1x", "work", "a", parent: "c1"),
                todo("q", "work", "b"),
                todo("q1", "work", "a", parent: "q"),
                wontDo("q2", "work", "b", 2, parent: "q"),
            ]
        )
        let rows = rowsOf(r, SidebarOptions(hideCompletedSubtasks: false))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:p", "t:c1", "t:c1x", "t:q", "t:q1", "t:q2", "new-list"])
        #expect(rows[2].asTask?.hasChildren == true)
        #expect(rows[3] == trow("c1", "work", depth: 2, done: true, hasChildren: true))
        #expect(rows[4].asTask?.depth == 3)
        #expect(rows[7] == trow("q2", "work", depth: 2, done: true, wontDo: true))
        // The list counts its open top-level tasks only; hidden again under "hide completed subtasks".
        #expect(rows[1].asList?.openCount == 2)
        #expect(keys(rowsOf(r, SidebarOptions(hideCompletedSubtasks: true))) == ["l:inbox", "l:work", "t:p", "t:q", "t:q1", "new-list"])
    }

    @Test func closedSubtasksShownADoneParentStillSitsInCompletedWithoutItsChildren() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [done("p", "work", "b", 5), done("c", "work", "a", 5, parent: "p")]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"], hideCompletedSubtasks: false))
        #expect(keys(rows) == ["l:inbox", "l:work", "d:work", "t:p", "new-list"])
    }

    @Test func closedSubtasksShownOnlyALingeringOneIsMarkedLingeringAndHideScheduledDoesNotHideOne() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("p", "work", "a"),
                done("a", "work", "a", 5, parent: "p"),
                done("b", "work", "b", 5, parent: "p").allDay(),
                todo("o", "work", "c", parent: "p"),
            ]
        )
        let o = SidebarOptions(lingering: ["a"], hideScheduled: true, hideCompletedSubtasks: false)
        let rows = rowsOf(r, o)
        #expect(keys(rows) == ["l:inbox", "l:work", "t:p", "t:a", "t:b", "t:o", "new-list"])
        #expect(rows[3] == trow("a", "work", depth: 2, done: true, lingering: true))
        #expect(rows[4] == trow("b", "work", depth: 2, done: true))
    }

    @Test func showsADoneParentInCompletedWithoutItsChildrenWhichCountNowhere() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("o", "work", "a"), done("p", "work", "b", 5), todo("c", "work", "a", parent: "p"), done("c2", "work", "b", 6, parent: "p")]
        )
        let rows = rowsOf(r, SidebarOptions(doneOpen: ["work"]))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:o", "d:work", "t:p", "new-list"])
        #expect(rows[1].asList?.openCount == 1)
        #expect(rows[3].asDoneToggle?.count == 1)
        #expect(rows[4] == trow("p", "work", done: true))
    }

    @Test func aLingeringSubtaskStaysInPlaceALingeringParentKeepsItsLingeringSubtree() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("a", "work", "a"),
                done("a1", "work", "a", 5, parent: "a"),
                todo("a2", "work", "b", parent: "a"),
                done("a3", "work", "c", 4, parent: "a"),
                done("p", "work", "b", 6),
                done("p1", "work", "a", 6, parent: "p"),
                done("p0", "work", "b", 1, parent: "p"),
            ]
        )
        let rows = rowsOf(r, SidebarOptions(lingering: ["a1", "p", "p1"]))
        #expect(keys(rows) == ["l:inbox", "l:work", "t:a", "t:a1", "t:a2", "t:p", "t:p1", "new-list"])
        #expect(rows[3] == trow("a1", "work", depth: 2, done: true, lingering: true))
        #expect(rows[5] == trow("p", "work", done: true, lingering: true, hasChildren: true))
        #expect(rows[6] == trow("p1", "work", depth: 2, done: true, lingering: true))
        #expect(rows[1].asList?.openCount == 1)
    }

    @Test func hidesTrashedSubtasksAndTheSubtreeOfATrashedParent() {
        let r = tree(todo("x", "work", "c").trashed(), todo("x1", "work", "a", parent: "x"), todo("b1", "work", "a", parent: "b").trashed())
        let rows = rowsOf(r)
        #expect(keys(rows) == ["l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"])
        #expect(rows[6].asTask?.hasChildren == false)
    }

    @Test func returnsOnACycleInTheParentLinks() {
        let r = tree(todo("y", "work", "c", parent: "z"), todo("z", "work", "d", parent: "y"))
        #expect(keys(rowsOf(r)) == ["l:inbox", "l:work", "t:a", "t:a2", "t:a2x", "t:a1", "t:b", "l:home", "t:h", "new-list"])
    }

    @Test func priorityModeStaysFlatTopLevelTasksOnlyWithoutChildren() {
        let rows = rowsOf(tree(), SidebarOptions(groupBy: .priority))
        #expect(keys(rows) == ["g:p3", "g:p2", "g:p1", "g:p0", "t:a", "t:b", "t:h"])
        #expect(rows[4] == trow("a", "p0"))
        let collapsed = rowsOf(tree(), SidebarOptions(groupBy: .priority, collapsed: ["a"]))
        #expect(collapsed[4].asTask?.collapsed == false)
    }
}

struct SidebarPriorityModeTests {
    private func fixture() -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work"), mkList("gone", "c").trashed()],
            tasks: [
                todo("t1", "inbox", "a", priority: 3),
                todo("t2", "work", "b", priority: 3),
                todo("t3", "work", "a", priority: 3),
                todo("t4", "deep", "a", priority: 3),
                todo("t5", "deep", "b", priority: 1),
                todo("t6", "gone", "a", priority: 3),
                todo("t7", "work", "c", parent: "t2", priority: 3),
                done("d1", "work", "d", 1, priority: 3),
                todo("t8", "work", "e", priority: 0),
            ]
        )
    }

    @Test func showsFourGroupsHighToNoneEvenEmptyWithTasksAcrossListsInTreeOrder() {
        let rows = rowsOf(fixture(), SidebarOptions(groupBy: .priority))
        #expect(keys(rows) == ["g:p3", "t:t1", "t:t3", "t:t2", "t:t4", "g:p2", "g:p1", "t:t5", "g:p0", "t:t8"])
        #expect(rows[0] == .group(GroupRow(key: "g:p3", group: .byPriority(3), collapsed: false, openCount: 4)))
        #expect(rows[5] == .group(GroupRow(key: "g:p2", group: .byPriority(2), collapsed: false, openCount: 0)))
        #expect(rows[1] == trow("t1", "p3"))
    }

    @Test func hidesTheTasksOfACollapsedGroupKeepsItsCountAndIgnoresListCollapseAndDraft() {
        let rows = rowsOf(fixture(), SidebarOptions(groupBy: .priority, collapsed: ["p3", "work"], draft: .newList(parentId: nil)))
        #expect(keys(rows) == ["g:p3", "g:p2", "g:p1", "t:t5", "g:p0", "t:t8"])
        #expect(rows[0] == .group(GroupRow(key: "g:p3", group: .byPriority(3), collapsed: true, openCount: 4)))
    }

    @Test func keepsALingeringTaskInItsGroupOutOfTheGroupsOpenCount() {
        let r = views(
            lists: [inboxList],
            tasks: [
                todo("a", "inbox", "a", priority: 2),
                done("b", "inbox", "b", 5000, priority: 2),
                todo("c", "inbox", "c", priority: 2),
                done("d", "inbox", "d", 1000, priority: 2),
            ]
        )
        let rows = rowsOf(r, SidebarOptions(groupBy: .priority, lingering: ["b"]))
        #expect(keys(rows) == ["g:p3", "g:p2", "t:a", "t:b", "t:c", "g:p1", "g:p0"])
        #expect(rows[1].asGroup?.openCount == 2)
        #expect(rows[3] == trow("b", "p2", done: true, lingering: true))
    }

    @Test func isFineOnAnEmptyStore() {
        #expect(keys(rowsOf(views(), SidebarOptions(groupBy: .priority))) == ["g:p3", "g:p2", "g:p1", "g:p0"])
    }

    @Test func survivesAListCycle() {
        let r = views(
            lists: [inboxList, mkList("x", parentId: "y"), mkList("y", parentId: "x")],
            tasks: [todo("t1", "inbox", "a", priority: 2)]
        )
        #expect(keys(rowsOf(r, SidebarOptions(groupBy: .priority))) == ["g:p3", "g:p2", "t:t1", "g:p1", "g:p0"])
    }

    @Test func priorityKeyAndTagGroupKey() {
        #expect(priorityKey(3) == "p3")
        #expect(priorityKey(0) == "p0")
        #expect(tagGroupKey("g1") == "t:g1")
        #expect(tagGroupKey(nil) == "t:none")
    }
}

struct SidebarTagModeTests {
    // Tags: "work" (g1), "Home" (g2), "alpha" (g4, unused), "zzz" (g3, trashed). Alphabetical: alpha, Home, work; then
    // "No tags".
    private func fixture() -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("t1", "inbox", "a"),
                todo("t2", "work", "a"),
                todo("t3", "inbox", "c"),
                todo("t4", "inbox", "b"),
                todo("t5", "inbox", "d").trashed(),
                todo("t6", "inbox", "a", parent: "t1"),
                done("d1", "inbox", "e", 1),
                done("d2", "work", "b", 2),
            ],
            tags: [mkTag("g1", "work"), mkTag("g2", "Home"), mkTag("g3", "zzz").trashed(), mkTag("g4", "alpha")],
            links: [
                mkLink("t1", "g1"), mkLink("t1", "g2"), mkLink("t2", "g1"), mkLink("t4", "g3"), mkLink("t5", "g1"),
                mkLink("t6", "g1"), mkLink("d1", "g1"), mkLink("d2", "g2"), mkLink("t3", "gone"),
            ]
        )
    }

    private let byTag = SidebarOptions(groupBy: .tag)

    @Test func oneGroupPerLiveTagAlphabeticalThenNoTagsOpenTopLevelTasksInTreeOrder() {
        let rows = rowsOf(fixture(), byTag)
        #expect(keys(rows) == ["g:t:g4", "g:t:g2", "t:g2:t1", "g:t:g1", "t:g1:t1", "t:g1:t2", "g:t:none", "t:none:t4", "t:none:t3"])
        #expect(rows[0] == .group(GroupRow(key: "g:t:g4", group: .byTag("g4"), collapsed: false, openCount: 0)))
        #expect(rows[3] == .group(GroupRow(key: "g:t:g1", group: .byTag("g1"), collapsed: false, openCount: 2)))
        #expect(rows[6] == .group(GroupRow(key: "g:t:none", group: .byTag(nil), collapsed: false, openCount: 2)))
        #expect(rows[4] == trow("t1", "t:g1", key: "t:g1:t1"))
        #expect(rows[7].asTask?.parent == "t:none")
    }

    @Test func aTaskWithTwoTagsShowsTwiceAndEveryRowKeyIsUnique() {
        let rows = rowsOf(fixture(), byTag)
        #expect(rows.filter { $0.asTask?.id == "t1" }.count == 2)
        #expect(Set(keys(rows)).count == rows.count)
    }

    @Test func hidesTrashedTagsTrashedTasksAndSubtasks() {
        let rows = rowsOf(fixture(), byTag)
        #expect(!keys(rows).contains { $0.contains("g3") })
        #expect(!rows.contains { $0.asTask?.id == "t5" || $0.asTask?.id == "t6" })
    }

    @Test func collapsesAGroupByTIdOrTNoneKeepingItsCountListAndTaskIdsAreIgnored() {
        let rows = rowsOf(fixture(), SidebarOptions(groupBy: .tag, collapsed: ["t:g1", "t:none", "work", "t1"]))
        #expect(keys(rows) == ["g:t:g4", "g:t:g2", "t:g2:t1", "g:t:g1", "g:t:none"])
        #expect(rows[3] == .group(GroupRow(key: "g:t:g1", group: .byTag("g1"), collapsed: true, openCount: 2)))
        #expect(rows[4] == .group(GroupRow(key: "g:t:none", group: .byTag(nil), collapsed: true, openCount: 2)))
    }

    @Test func keepsALingeringTaskInEachOfItsGroupsOutOfTheOpenCounts() {
        let rows = rowsOf(fixture(), SidebarOptions(groupBy: .tag, lingering: ["d1"]))
        #expect(keys(rows) == [
            "g:t:g4", "g:t:g2", "t:g2:t1", "g:t:g1", "t:g1:t1", "t:g1:d1", "t:g1:t2", "g:t:none", "t:none:t4", "t:none:t3",
        ])
        #expect(rows[3].asGroup?.openCount == 2)
        #expect(rows[5] == trow("d1", "t:g1", key: "t:g1:d1", done: true, lingering: true))
    }

    @Test func hasOnlyNoTagsWithoutTagsAndIgnoresTheDraft() {
        let r = views(lists: [inboxList], tasks: [todo("t1", "inbox", "a")])
        let rows = rowsOf(r, SidebarOptions(groupBy: .tag, draft: .newList(parentId: nil)))
        #expect(keys(rows) == ["g:t:none", "t:none:t1"])
    }

    @Test func aTrashedTagsTaskIsInNoTagsWhenNothingElseIsLeft() {
        #expect(keys(rowsOf(fixture(), byTag)).contains("t:none:t4"))
    }
}
