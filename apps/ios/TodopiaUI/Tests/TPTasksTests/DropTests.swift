// Port of apps/android/feature/tasks/src/test/kotlin/com/todopia/feature/tasks/DropTest.kt
import Testing
import TPModel
@testable import TPTasks

struct Rules: DropRules {
    var allow = true
    var place: TaskPlace?
    var doneSubtasks = false

    func canMoveList(_ id: String, parentId: String?) -> Bool { allow }
    func canNest(_ id: String, parentTaskId: String?, listId: String) -> Bool { allow }
    func source(_ id: String) -> TaskPlace? { id == "t-standup" ? place : nil }
}

let allow = Rules()
let refuse = Rules(allow: false)

@MainActor
struct DropTests {
    let reader = Seed.reader()

    func rows(_ by: GroupBy = .list, collapsed: Set<String> = [], doneOpen: Set<String> = [], hideScheduled: Bool = true,
              hideCompletedSubtasks: Bool = true) -> [SidebarRow] {
        sidebarRows(
            reader,
            SidebarOptions(
                groupBy: by, collapsed: collapsed, doneOpen: doneOpen, hideScheduled: hideScheduled,
                hideCompletedSubtasks: hideCompletedSubtasks
            ),
            now: NOW
        )
    }

    func ofTask(_ r: [SidebarRow], _ id: String) -> Int { r.firstIndex { $0.asTask?.id == id } ?? -1 }
    func ofList(_ r: [SidebarRow], _ id: String) -> Int { r.firstIndex { $0.asList?.id == id } ?? -1 }
    func item(_ r: [SidebarRow], _ id: String) -> DragItem {
        let t = r.compactMap(\.asTask).first { $0.id == id }
        return .task(id: id, key: t?.key ?? "")
    }

    func drop(_ r: [SidebarRow], _ item: DragItem, _ at: Int, _ frac: Double, _ by: GroupBy = .list,
              _ rules: Rules = allow) -> DropResult {
        resolveDrop(r, item, at, frac, by, rules)
    }

    @Test func theLowerQuarterOfASiblingDropsAfterIt() {
        let r = rows()
        let result = drop(r, item(r, "t-milk"), ofTask(r, "t-dentist"), 0.9)
        #expect(result.target == .taskMove(listId: "inbox", parentTaskId: nil, index: 1))
        if case .line = result.indicator {} else { Issue.record("a line") }
    }

    @Test func theUpperQuarterDropsBeforeIt() {
        let r = rows()
        #expect(drop(r, item(r, "t-dentist"), ofTask(r, "t-milk"), 0.1).target
            == .taskMove(listId: "inbox", parentTaskId: nil, index: 0))
    }

    @Test func theMiddleOfATaskNestsUnderItAtTheEndOfItsChildren() {
        let r = rows()
        let result = drop(r, item(r, "t-milk"), ofTask(r, "t-report"), 0.5)
        // The report's open children are the outline and the draft (the sent one is done).
        #expect(result.target == .taskMove(listId: "work", parentTaskId: "t-report", index: 2))
        #expect(result.indicator == .inside(row: ofTask(r, "t-report")))
    }

    @Test func theMiddleOfACollapsedTaskAppendsToItsHiddenChildren() {
        let r = rows(collapsed: ["t-report"])
        #expect(drop(r, item(r, "t-review"), ofTask(r, "t-report"), 0.5).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: endIndex))
    }

    @Test func aListRowTakesTheTaskAtTheEndOfItsOpenTasks() {
        let r = rows()
        let work = r[ofList(r, "work")].asList
        let result = drop(r, item(r, "t-milk"), ofList(r, "work"), 0.5)
        #expect(result.target == .taskMove(listId: "work", parentTaskId: nil, index: work?.topCount ?? -1))
        #expect(result.indicator == .inside(row: ofList(r, "work")))
    }

    @Test func theAddRowOfAListIsTheEndOfItsTasks() {
        let r = rows()
        let add = r.firstIndex { $0.asAddTask != nil } ?? -1
        #expect(drop(r, item(r, "t-review"), add, 0.5).target == .taskMove(listId: "inbox", parentTaskId: nil, index: 3))
    }

    @Test func droppingWhereItIsDoesNothing() {
        let r = rows()
        #expect(drop(r, item(r, "t-dentist"), ofTask(r, "t-milk"), 0.9).target == .none)
        #expect(drop(r, item(r, "t-dentist"), ofTask(r, "t-dentist"), 0.1).target == .none)
        #expect(drop(r, item(r, "t-dentist"), ofTask(r, "t-dentist"), 0.5).target == .none)
    }

    @Test func aClosedTaskIsNotDraggable() {
        let r = rows(doneOpen: ["work"])
        #expect(drop(r, item(r, "t-invoice"), ofTask(r, "t-review"), 0.9).target == .none)
    }

    @Test func aRefusedNestingIsBlockedNotIgnored() {
        let r = rows()
        let result = drop(r, item(r, "t-milk"), ofTask(r, "t-report"), 0.5, .list, refuse)
        #expect(result.target == .none)
        #expect(result.indicator == .blocked)
    }

    @Test func aSubtaskDroppedOnTheOuterLevelLeavesItsParent() {
        let r = rows()
        #expect(drop(r, item(r, "t-draft"), ofTask(r, "t-review"), 0.9).target
            == .taskMove(listId: "work", parentTaskId: nil, index: 2))
    }

    @Test func anOutsideRowDoesNothing() {
        let r = rows()
        #expect(drop(r, item(r, "t-milk"), -1, 0.5).target == .none)
        #expect(drop(r, item(r, "t-milk"), r.count, 0.5).target == .none)
    }

    @Test func priorityModeDropsOnAGroupToSetThePriority() {
        let r = rows(.priority)
        let high = r.firstIndex { $0.asGroup?.key == "g:p3" } ?? -1
        let result = drop(r, item(r, "t-milk"), high, 0.5, .priority)
        #expect(result.target == .taskPriority(3))
        #expect(result.indicator == .inside(row: high))
    }

    @Test func priorityModeIgnoresTheTasksOwnGroupAndRefusesANoteAPriority() {
        let r = rows(.priority)
        let none = r.firstIndex { $0.asGroup?.key == "g:p0" } ?? -1
        #expect(drop(r, item(r, "t-milk"), none, 0.5, .priority).target == .none)
        let high = r.firstIndex { $0.asGroup?.key == "g:p3" } ?? -1
        #expect(drop(r, item(r, "t-ideas"), high, 0.5, .priority).indicator == .blocked)
    }

    @Test func tagModeHasNoDrops() {
        let r = rows(.tag)
        let any = r.firstIndex { $0.asGroup != nil } ?? -1
        let first = r.compactMap(\.asTask)[0]
        #expect(drop(r, .task(id: first.id, key: first.key), any, 0.5, .tag).target == .none)
    }

    @Test func aListDroppedBeforeAnotherTakesItsPlaceAmongTheSiblings() {
        let r = rows()
        #expect(drop(r, .list(id: "home"), ofList(r, "work"), 0.1).target == .listMove(parentId: nil, index: 0))
    }

    @Test func aListDroppedAfterASectionLandsBelowItsWholeSubtree() {
        let r = rows()
        let result = drop(r, .list(id: "someday"), ofList(r, "work"), 0.9)
        #expect(result.target == .listMove(parentId: nil, index: 1))
        #expect(result.indicator == .line(beforeRow: ofList(r, "home"), depth: 1))
    }

    @Test func aListDroppedInsideAnotherNests() {
        let r = rows()
        #expect(drop(r, .list(id: "someday"), ofList(r, "home"), 0.5).target == .listMove(parentId: "home", index: 0))
    }

    @Test func theInboxCannotBeDraggedAndStaysFirst() {
        let r = rows()
        #expect(drop(r, .list(id: "inbox"), ofList(r, "work"), 0.9).target == .none)
        #expect(drop(r, .list(id: "work"), ofList(r, "inbox"), 0.1).target == .none)
    }

    @Test func aListMoveTheRulesRefuseIsBlocked() {
        let r = rows()
        #expect(drop(r, .list(id: "someday"), ofList(r, "home"), 0.5, .list, refuse).indicator == .blocked)
    }

    @Test func aListIsNotDraggableInTheFlatModes() {
        let r = rows(.priority)
        #expect(drop(r, .list(id: "work"), 0, 0.5, .priority).target == .none)
    }

    @Test func theLiftedRowsAreTheRowAndItsVisibleSubtree() throws {
        let r = rows()
        let report = ofTask(r, "t-report")
        let range = try #require(liftedRange(r, item(r, "t-report")))
        #expect(range.lowerBound == report)
        // The report's two open subtasks follow it.
        #expect(range.upperBound - 1 == report + 2)
        let lists = try #require(liftedRange(r, .list(id: "roadmap")))
        #expect(lists.lowerBound == ofList(r, "roadmap"))
        #expect(lists.contains(ofTask(r, "t-beta")))
    }

    // A task dragged off the calendar: its place from the store, its own place a target.

    let standupHidden = TaskPlace(listId: "work", parentTaskId: nil, priority: 0, hidden: true, note: false)
    let offCalendar = DragItem.task(id: "t-standup", key: "", offCalendar: true)

    @Test func offTheCalendarATaskWithoutARowDropsOnAListAtTheEndOfItsOpenTasks() {
        let r = rows()
        #expect(ofTask(r, "t-standup") == -1, "hidden as scheduled")
        let result = drop(r, offCalendar, ofList(r, "home"), 0.5, .list, Rules(place: standupHidden))
        #expect(result.target == .taskMove(listId: "home", parentTaskId: nil, index: 2))
        #expect(result.indicator == .inside(row: ofList(r, "home")))
    }

    @Test func offTheCalendarATaskDropsBetweenRowsAsARowWould() {
        let r = rows()
        #expect(drop(r, offCalendar, ofTask(r, "t-dentist"), 0.1, .list, Rules(place: standupHidden)).target
            == .taskMove(listId: "inbox", parentTaskId: nil, index: 1))
    }

    @Test func offTheCalendarItsOwnRowIsATargetThatOnlyRemovesTheDate() {
        let r = rows(hideScheduled: false)
        let own = ofTask(r, "t-standup")
        let shown = TaskPlace(listId: "work", parentTaskId: nil, priority: 0, hidden: false, note: false)
        let result = drop(r, offCalendar, own, 0.5, .list, Rules(place: shown))
        // Its open siblings before it: the report and the review.
        #expect(result.target == .taskMove(listId: "work", parentTaskId: nil, index: 2))
        #expect(result.indicator == .inside(row: own))
        #expect(drop(r, item(r, "t-standup"), own, 0.5, .list, Rules(place: shown)).target == .none)
    }

    @Test func offTheCalendarEveryPriorityGroupIsATargetButANoteTakesOnlyNoPriority() {
        let r = rows(.priority)
        let none = r.firstIndex { $0.asGroup?.key == "g:p0" } ?? -1
        let high = r.firstIndex { $0.asGroup?.key == "g:p3" } ?? -1
        let rules = Rules(place: standupHidden)
        #expect(drop(r, offCalendar, none, 0.5, .priority, rules).target == .taskPriority(0))
        #expect(drop(r, offCalendar, high, 0.5, .priority, rules).target == .taskPriority(3))
        let note = Rules(place: TaskPlace(listId: "work", parentTaskId: nil, priority: 0, hidden: true, note: true))
        #expect(drop(r, offCalendar, high, 0.5, .priority, note).indicator == .blocked)
    }

    @Test func offTheCalendarAClosedOrGoneTaskHasNoTarget() {
        let r = rows()
        #expect(drop(r, offCalendar, ofList(r, "home"), 0.5, .list, Rules(place: nil)).target == .none)
    }

    // Closed subtasks shown (owner 2026-11-24). The report's rows: t-outline, t-draft, t-sent (done), then t-review.

    let shownDone = Rules(doneSubtasks: true)

    @Test func closedSubtasksShownTheSentDraftHasItsRowInPlace() {
        let r = rows(hideCompletedSubtasks: false)
        let sent = ofTask(r, "t-sent")
        #expect(sent == ofTask(r, "t-draft") + 1)
        #expect(r[sent].asTask?.depth == r[ofTask(r, "t-draft")].asTask?.depth)
        #expect(r[sent].asTask?.done == true)
        #expect(r[sent].asTask?.lingering == false)
    }

    @Test func aClosedSubtaskIsASiblingADropBeforeOrAfterItCountsIt() {
        let r = rows(hideCompletedSubtasks: false)
        let sent = ofTask(r, "t-sent")
        let depth = r[sent].asTask?.depth ?? 0
        let before = drop(r, item(r, "t-milk"), sent, 0.1, .list, shownDone)
        #expect(before.target == .taskMove(listId: "work", parentTaskId: "t-report", index: 2))
        #expect(before.indicator == .line(beforeRow: sent, depth: depth))
        let after = drop(r, item(r, "t-milk"), sent, 0.9, .list, shownDone)
        #expect(after.target == .taskMove(listId: "work", parentTaskId: "t-report", index: 3))
        #expect(after.indicator == .line(beforeRow: sent + 1, depth: depth))
    }

    @Test func neverInsideAClosedSubtaskItsUpperHalfIsBeforeItItsLowerHalfAfter() {
        let r = rows(hideCompletedSubtasks: false)
        let sent = ofTask(r, "t-sent")
        let milk = item(r, "t-milk")
        #expect(drop(r, milk, sent, 0.4, .list, shownDone).target == .taskMove(listId: "work", parentTaskId: "t-report", index: 2))
        #expect(drop(r, milk, sent, 0.6, .list, shownDone).target == .taskMove(listId: "work", parentTaskId: "t-report", index: 3))
    }

    @Test func theMiddleOfAParentCountsItsClosedSubtasksShown() {
        let r = rows(hideCompletedSubtasks: false)
        #expect(drop(r, item(r, "t-milk"), ofTask(r, "t-report"), 0.5, .list, shownDone).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: 3))
    }

    @Test func aClosedSubtaskDragsAmongItsSiblingsWhereItAlreadyIsIsNoTarget() {
        let r = rows(hideCompletedSubtasks: false)
        let sent = item(r, "t-sent")
        #expect(drop(r, sent, ofTask(r, "t-outline"), 0.1, .list, shownDone).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: 0))
        #expect(drop(r, sent, ofTask(r, "t-outline"), 0.9, .list, shownDone).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: 1))
        #expect(drop(r, sent, ofTask(r, "t-draft"), 0.9, .list, shownDone).target == .none)
        #expect(drop(r, item(r, "t-outline"), ofTask(r, "t-sent"), 0.1, .list, shownDone).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: 1))
    }

    @Test func withoutDoneSubtasksAClosedRowIsNeitherATargetNorASource() {
        let r = rows(hideCompletedSubtasks: false)
        let sent = ofTask(r, "t-sent")
        #expect(drop(r, item(r, "t-milk"), sent, 0.1).target == .none)
        #expect(drop(r, item(r, "t-sent"), ofTask(r, "t-outline"), 0.1).target == .none)
        #expect(drop(r, item(r, "t-milk"), ofTask(r, "t-report"), 0.5).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: 2))
    }

    @Test func aClosedTopLevelTaskStaysUndraggableWithDoneSubtasks() {
        let r = rows(doneOpen: ["work"], hideCompletedSubtasks: false)
        #expect(drop(r, item(r, "t-invoice"), ofTask(r, "t-review"), 0.9, .list, shownDone).target == .none)
        #expect(drop(r, item(r, "t-milk"), ofTask(r, "t-invoice"), 0.1, .list, shownDone).target == .none)
    }

    // The native reorder's gaps (iOS): a gap reads as the drop beside the row the user sees it land next to.

    @Test func aGapBeforeATaskIsItsSiblingThere() {
        let r = rows()
        // Between the milk and the dentist: after the milk, among the Inbox's top-level tasks.
        #expect(resolveGap(r, item(r, "t-review"), ofTask(r, "t-dentist"), .list, allow).target
            == .taskMove(listId: "inbox", parentTaskId: nil, index: 1))
        // Right under a parent: its first subtask.
        #expect(resolveGap(r, item(r, "t-milk"), ofTask(r, "t-outline"), .list, allow).target
            == .taskMove(listId: "work", parentTaskId: "t-report", index: 0))
    }

    @Test func theGapsAroundItselfAreNoMove() {
        let r = rows()
        let at = ofTask(r, "t-dentist")
        #expect(resolveGap(r, item(r, "t-dentist"), at, .list, allow).target == .none)
        #expect(resolveGap(r, item(r, "t-dentist"), at + 1, .list, allow).target == .none)
    }

    @Test func aGapBeforeAnAddRowIsTheEndOfThatList() {
        let r = rows()
        let add = r.firstIndex { $0.asAddTask?.group == .byList("home") } ?? -1
        #expect(resolveGap(r, item(r, "t-milk"), add, .list, allow).target
            == .taskMove(listId: "home", parentTaskId: nil, index: 2))
    }

    @Test func aGapUnderACollapsedListIsIntoThatList() {
        let r = rows(collapsed: ["home"])
        let home = ofList(r, "home")
        #expect(resolveGap(r, item(r, "t-milk"), home + 1, .list, allow).target
            == .taskMove(listId: "home", parentTaskId: nil, index: 2))
    }

    @Test func aPriorityGapBelongsToTheGroupAbove() {
        let r = rows(.priority)
        let high = r.firstIndex { $0.asGroup?.key == "g:p3" } ?? -1
        #expect(resolveGap(r, item(r, "t-milk"), high + 1, .priority, allow).target == .taskPriority(3))
        #expect(resolveGap(r, item(r, "t-milk"), 0, .priority, allow).target == .none)
    }

    @Test func aListGapBeforeAListIsItsSiblingAndTheEndIsTheTopLevelsEnd() {
        let r = rows()
        #expect(resolveGap(r, .list(id: "someday"), ofList(r, "home"), .list, allow).target
            == .listMove(parentId: nil, index: 1))
        #expect(resolveGap(r, .list(id: "home"), r.count, .list, allow).target == .listMove(parentId: nil, index: 2))
    }
}
