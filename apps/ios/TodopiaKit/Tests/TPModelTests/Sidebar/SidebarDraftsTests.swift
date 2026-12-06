// Port of apps/android/model/src/test/kotlin/com/todopia/model/sidebar/SidebarDraftsTest.kt
// web/src/lib/model/sidebar.test.ts: add-task rows, task drafts, a list's top draft, subtask drafts, the Completed
// window.
import Testing
import TPProto
@testable import TPModel

private func add(_ key: String, _ group: AddTarget, _ depth: Int, _ empty: Bool) -> SidebarRow {
    .addTask(AddTaskRow(key: key, group: group, depth: depth, empty: empty))
}

struct SidebarAddTaskRowsTests {
    @Test func listModeOneAfterEveryExpandedListsOpenTasksSubtreeIncludedBeforeCompleted() {
        let r = views(
            lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work")],
            tasks: [todo("t1", "work", "a"), todo("t2", "work", "a", parent: "t1"), done("d1", "work", "b", 1000)]
        )
        let rows = withAdd(r)
        #expect(keys(rows) == ["l:inbox", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "d:work", "l:deep", "a:deep", "new-list"])
        #expect(rows[1] == add("a:inbox", .byList("inbox"), 1, true))
        #expect(rows[5] == add("a:work", .byList("work"), 1, false))
        #expect(rows[8] == add("a:deep", .byList("deep"), 2, true))
    }

    @Test func listModeNoneInACollapsedListOneAfterACollapsedTasksRowALingeringTaskLeavesItEmpty() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("t1", "work", "a"), todo("t2", "work", "a", parent: "t1"), done("d1", "inbox", "a", 5000)]
        )
        #expect(keys(withAdd(r, SidebarOptions(collapsed: ["work"]))) == ["l:inbox", "a:inbox", "d:inbox", "l:work", "new-list"])
        #expect(keys(withAdd(r, SidebarOptions(collapsed: ["t1"]))) == ["l:inbox", "a:inbox", "d:inbox", "l:work", "t:t1", "a:work", "new-list"])
        let lingering = withAdd(r, SidebarOptions(lingering: ["d1"]))
        #expect(keys(lingering) == ["l:inbox", "t:d1", "a:inbox", "l:work", "t:t1", "t:t2", "a:work", "new-list"])
        #expect(lingering[2].asAddTask?.empty == true)
    }

    @Test func priorityModeOneAtTheEndOfEveryExpandedGroupEmptyGroupsIncluded() {
        let r = views(lists: [inboxList], tasks: [todo("t1", "inbox", "a", priority: 2), todo("t2", "inbox", "b")])
        let rows = withAdd(r, SidebarOptions(groupBy: .priority))
        #expect(keys(rows) == ["g:p3", "a:p3", "g:p2", "t:t1", "a:p2", "g:p1", "a:p1", "g:p0", "t:t2", "a:p0"])
        #expect(rows[1] == add("a:p3", .byPriority(3), 1, true))
        #expect(rows[4] == add("a:p2", .byPriority(2), 1, false))
        let collapsed = withAdd(r, SidebarOptions(groupBy: .priority, collapsed: ["p2"]))
        #expect(keys(collapsed) == ["g:p3", "a:p3", "g:p2", "g:p1", "a:p1", "g:p0", "t:t2", "a:p0"])
    }

    @Test func tagModeOneAtTheEndOfEveryExpandedTagGroupAndOfNoTags() {
        let r = views(
            lists: [inboxList],
            tasks: [todo("t1", "inbox", "a"), todo("t2", "inbox", "b")],
            tags: [mkTag("g1", "work"), mkTag("g2", "alpha")],
            links: [mkLink("t1", "g1")]
        )
        let rows = withAdd(r, SidebarOptions(groupBy: .tag))
        #expect(keys(rows) == ["g:t:g2", "a:t:g2", "g:t:g1", "t:g1:t1", "a:t:g1", "g:t:none", "t:none:t2", "a:t:none"])
        #expect(rows[1] == add("a:t:g2", .byTag("g2"), 1, true))
        #expect(rows[4] == add("a:t:g1", .byTag("g1"), 1, false))
        #expect(rows[7] == add("a:t:none", .byTag(nil), 1, false))
        let collapsed = withAdd(r, SidebarOptions(groupBy: .tag, collapsed: ["t:g1", "t:none"]))
        #expect(keys(collapsed) == ["g:t:g2", "a:t:g2", "g:t:g1", "g:t:none"])
    }

    @Test func everyRowKeyStaysUniqueWithAddRowsDraftsAndDoneToggles() {
        let r = views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000)],
            tags: [mkTag("g1", "work")],
            links: [mkLink("t1", "g1")]
        )
        let draft = Draft.newTask(.byList("work"))
        for groupBy in GroupBy.allCases {
            let rows = withAdd(r, SidebarOptions(groupBy: groupBy, doneOpen: ["work"], draft: draft))
            #expect(Set(keys(rows)).count == rows.count, "\(groupBy)")
        }
    }
}

struct SidebarTaskDraftsTests {
    private func fixture() -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [todo("t1", "work", "a", priority: 3), done("d1", "work", "b", 1000)],
            tags: [mkTag("g1", "work")],
            links: [mkLink("t1", "g1")]
        )
    }

    @Test func aDraftReplacesItsGroupsAddRowWithTheGroupsDepth() {
        let rows = withAdd(fixture(), SidebarOptions(doneOpen: ["work"], draft: .newTask(.byList("work"))))
        #expect(keys(rows) == ["l:inbox", "a:inbox", "l:work", "t:t1", "n:work", "d:work", "t:d1", "new-list"])
        #expect(rows[4] == .taskDraft(TaskDraftRow(key: "n:work", group: .byList("work"), depth: 1)))
    }

    @Test func worksInPriorityAndTagModeForNoTagsToo() {
        let p = withAdd(fixture(), SidebarOptions(groupBy: .priority, draft: .newTask(.byPriority(3))))
        #expect(keys(p) == ["g:p3", "t:t1", "n:p3", "g:p2", "a:p2", "g:p1", "a:p1", "g:p0", "a:p0"])
        let t = withAdd(fixture(), SidebarOptions(groupBy: .tag, draft: .newTask(.byTag(nil))))
        #expect(keys(t) == ["g:t:g1", "t:g1:t1", "a:t:g1", "g:t:none", "n:t:none"])
        #expect(t.last == .taskDraft(TaskDraftRow(key: "n:t:none", group: .byTag(nil), depth: 1)))
    }

    @Test func showsNothingForACollapsedGroupOrAGroupOfAnotherModeAndTheAddRowsStay() {
        let collapsed = withAdd(fixture(), SidebarOptions(collapsed: ["work"], draft: .newTask(.byList("work"))))
        #expect(keys(collapsed) == ["l:inbox", "a:inbox", "l:work", "new-list"])
        let other = withAdd(fixture(), SidebarOptions(draft: .newTask(.byPriority(3))))
        #expect(keys(other) == ["l:inbox", "a:inbox", "l:work", "t:t1", "a:work", "d:work", "new-list"])
    }

    @Test func aListDraftAndATaskDraftAreOneOptionTheListDraftLeavesEveryAddRow() {
        let rows = withAdd(fixture(), SidebarOptions(draft: .newList(parentId: nil)))
        #expect(keys(rows) == ["l:inbox", "a:inbox", "l:work", "t:t1", "a:work", "d:work", "draft", "new-list"])
    }
}

struct SidebarTopDraftTests {
    private func fixture() -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work")],
            tasks: [todo("t1", "work", "a"), done("d1", "work", "b", 1000), todo("x1", "deep", "a")]
        )
    }

    private func top(_ listId: String) -> Draft { .newTask(.byList(listId), top: true) }

    @Test func comesRightAfterTheListRowKeyedOListIdAtTheListsDepthTheListsAddRowStays() {
        let rows = withAdd(fixture(), SidebarOptions(draft: top("work")))
        #expect(keys(rows) == [
            "l:inbox", "a:inbox", "l:work", "o:work", "t:t1", "a:work", "d:work", "l:deep", "t:x1", "a:deep", "new-list",
        ])
        #expect(rows[3] == .taskDraft(TaskDraftRow(key: "o:work", group: .byList("work"), depth: 1)))
        let deep = withAdd(fixture(), SidebarOptions(draft: top("deep")))
        #expect(Array(keys(deep)[6..<9]) == ["l:deep", "o:deep", "t:x1"])
        #expect(deep[7].asTaskDraft?.depth == 2)
        #expect(Set(keys(rows)).count == rows.count)
    }

    @Test func anEmptyListGetsItBeforeItsAddRow() {
        let empty = views(lists: [inboxList])
        #expect(keys(withAdd(empty, SidebarOptions(draft: top("inbox")))) == ["l:inbox", "o:inbox", "a:inbox", "new-list"])
    }

    @Test func isAbsentForACollapsedListAListOfACollapsedParentAndInPriorityAndTagMode() {
        #expect(keys(withAdd(fixture(), SidebarOptions(collapsed: ["work"], draft: top("work")))) == ["l:inbox", "a:inbox", "l:work", "new-list"])
        #expect(!withAdd(fixture(), SidebarOptions(collapsed: ["work"], draft: top("deep"))).contains { $0.key == "o:deep" })
        for groupBy in [GroupBy.priority, .tag] {
            #expect(!withAdd(fixture(), SidebarOptions(groupBy: groupBy, draft: top("work"))).contains { $0.asTaskDraft != nil }, "\(groupBy)")
        }
    }

    @Test func theBacklogShowsTheDraftsListAndItsAddRowThoughItHasNoBacklogTask() {
        let b = views(lists: [inboxList, mkList("work", "b")], tasks: [backlog("b1", "inbox", "a"), todo("w1", "work", "a")])
        let mode = SidebarOptions(mode: .backlog)
        #expect(keys(withAdd(b, mode)) == ["l:inbox", "t:b1", "a:inbox"])
        #expect(keys(withAdd(b, with(mode) { $0.draft = top("work") })) == ["l:inbox", "t:b1", "a:inbox", "l:work", "o:work", "a:work"])
    }
}

struct SidebarSubtaskDraftsTests {
    // work: a (a2 (a2x), a1), b, in sort-key order; done: d (with c, done); home: h
    private func fixture(_ more: PbTask...) -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b"), mkList("home", "c")],
            tasks: [
                todo("a", "work", "a"),
                todo("b", "work", "b"),
                todo("a1", "work", "b", parent: "a"),
                todo("a2", "work", "a", parent: "a"),
                todo("a2x", "work", "a", parent: "a2"),
                done("d", "work", "c", 1000),
                todo("h", "home", "a"),
            ] + more
        )
    }

    private func sub(_ parentId: String, _ depth: Int) -> SubtaskDraftRow {
        SubtaskDraftRow(key: "s:\(parentId)", parentId: parentId, depth: depth)
    }

    private func draftOf(_ rows: [SidebarRow]) -> [SubtaskDraftRow] { rows.compactMap(\.asSubtaskDraft) }

    private func draft(_ id: String) -> Draft { .newSubtask(parentId: id) }

    @Test func landsAfterTheParentsLastShownDescendantNestedOnesIncludedOneLevelDeeperThanTheParent() {
        let top = withAdd(fixture(), SidebarOptions(draft: draft("a")))
        #expect(Array(keys(top)[2..<9]) == ["l:work", "t:a", "t:a2", "t:a2x", "t:a1", "s:a", "t:b"])
        #expect(top.first { $0.key == "s:a" }?.asSubtaskDraft == sub("a", 2))
        let inner = withAdd(fixture(), SidebarOptions(draft: draft("a2")))
        #expect(Array(keys(inner)[3..<8]) == ["t:a", "t:a2", "t:a2x", "s:a2", "t:a1"])
        #expect(inner.first { $0.key == "s:a2" }?.asSubtaskDraft == sub("a2", 3))
    }

    @Test func comesRightAfterAChildlessParentAlsoTheListsLastTaskBeforeTheAddRowTheAddRowsStay() {
        let leaf = withAdd(fixture(), SidebarOptions(draft: draft("a2x")))
        #expect(Array(keys(leaf)[5..<8]) == ["t:a2x", "s:a2x", "t:a1"])
        #expect(leaf.first { $0.key == "s:a2x" }?.asSubtaskDraft == sub("a2x", 4))
        let last = withAdd(fixture(), SidebarOptions(draft: draft("b")))
        #expect(Array(keys(last)[7..<10]) == ["t:b", "s:b", "a:work"])
        #expect(last.first { $0.key == "s:b" }?.asSubtaskDraft == sub("b", 2))
        #expect(last.compactMap(\.asAddTask).map(\.key) == ["a:inbox", "a:work", "a:home"])
        #expect(Set(keys(last)).count == last.count)
    }

    @Test func nestsUnderTheListsDepth() {
        let deep = views(
            lists: [inboxList, mkList("work", "b"), mkList("deep", parentId: "work")],
            tasks: [todo("p", "deep", "a"), todo("c", "deep", "a", parent: "p")]
        )
        #expect(draftOf(withAdd(deep, SidebarOptions(draft: draft("p")))) == [sub("p", 3)])
    }

    @Test func isAbsentWhenTheParentHasNoRowCollapsedHiddenAsScheduledOrMissing() {
        #expect(draftOf(withAdd(fixture(), SidebarOptions(collapsed: ["work"], draft: draft("a")))).isEmpty)
        #expect(draftOf(withAdd(fixture(), SidebarOptions(collapsed: ["a"], draft: draft("a2x")))).isEmpty)
        let scheduled = fixture(todo("s", "home", "b").allDay())
        #expect(draftOf(withAdd(scheduled, SidebarOptions(draft: draft("s")))) == [sub("s", 2)])
        #expect(draftOf(withAdd(scheduled, SidebarOptions(hideScheduled: true, draft: draft("s")))).isEmpty)
        #expect(draftOf(withAdd(fixture(), SidebarOptions(draft: draft("nope")))).isEmpty)
    }

    @Test func isAbsentForADoneParentLingeringInPlaceOrInTheCompletedBlock() {
        #expect(draftOf(withAdd(fixture(), SidebarOptions(doneOpen: ["work"], draft: draft("d")))).isEmpty)
        let rows = withAdd(fixture(), SidebarOptions(lingering: ["d"], draft: draft("d")))
        #expect(rows.contains { $0.key == "t:d" })
        #expect(draftOf(rows).isEmpty)
    }

    @Test func isAbsentInPriorityAndTagModeTheirSubtasksAreFlat() {
        for groupBy in [GroupBy.priority, .tag] {
            let rows = withAdd(fixture(), SidebarOptions(groupBy: groupBy, draft: draft("a")))
            #expect(draftOf(rows).isEmpty, "\(groupBy)")
            #expect(!rows.contains { $0.asTaskDraft != nil }, "\(groupBy)")
        }
    }

    @Test func worksInTheBacklogsListMode() {
        let b = views(lists: [inboxList], tasks: [backlog("p", "inbox", "a"), backlog("c", "inbox", "a", parent: "p")])
        let rows = withAdd(b, SidebarOptions(mode: .backlog, draft: draft("p")))
        #expect(keys(rows) == ["l:inbox", "t:p", "t:c", "s:p", "a:inbox"])
    }

    @Test func oneDraftAtATimeATaskDraftOrAListDraftShowsNoSubtaskDraft() {
        let byTask = withAdd(fixture(), SidebarOptions(draft: .newTask(.byList("work"))))
        #expect(draftOf(byTask).isEmpty)
        #expect(byTask.compactMap(\.asTaskDraft).map(\.key) == ["n:work"])
        #expect(draftOf(withAdd(fixture(), SidebarOptions(draft: .newList(parentId: nil)))).isEmpty)
        let bySubtask = withAdd(fixture(), SidebarOptions(draft: draft("a")))
        #expect(!bySubtask.contains { $0.asTaskDraft != nil || $0.asListDraft != nil })
    }
}

struct SidebarCompletedWindowTests {
    private let msDay: Int64 = 86_400_000
    private let now: Int64 = 1_800_000_000_000

    private func fixture() -> MapPlannerReader {
        views(
            lists: [inboxList, mkList("work", "b")],
            tasks: [
                todo("t1", "work", "a"),
                done("old", "work", "b", now - 91 * msDay),
                done("edge", "work", "c", now - 90 * msDay),
                done("recent", "work", "d", now - 89 * msDay),
                done("fresh", "work", "e", now - 1000),
                with(todo("nodate", "work", "f")) { $0.status = .done },
                done("ancient", "inbox", "a", now - 500 * msDay),
            ]
        )
    }

    private func rows(_ o: SidebarOptions, at: Int64? = nil) -> [SidebarRow] { sidebarRows(fixture(), o, now: instant(ms: at ?? now)) }

    @Test func keepsTheTasksCompletedWithin90DaysATaskWithoutACompletionTimeAndCountsOnlyThem() {
        let rows = rows(SidebarOptions(doneOpen: ["work"]))
        #expect(rows.compactMap(\.asTask).filter(\.done).map(\.id) == ["nodate", "fresh", "recent", "edge"])
        let toggle = rows.compactMap(\.asDoneToggle).first
        #expect(toggle?.listId == "work")
        #expect(toggle?.count == 4)
    }

    @Test func dropsTheToggleOfAListWhoseDoneTasksAreAllOlder() {
        #expect(!rows(SidebarOptions(doneOpen: ["inbox"])).contains { $0.asDoneToggle?.listId == "inbox" })
    }

    @Test func readsTheClockWhenTheRowsAreBuilt() {
        let later = rows(SidebarOptions(), at: now + 2 * msDay)
        // "edge" and "recent" are 92 and 91 days old by then
        #expect(later.compactMap(\.asDoneToggle).first?.count == 2)
    }
}
