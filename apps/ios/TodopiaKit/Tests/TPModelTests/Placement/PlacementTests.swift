// Port of apps/android/model/src/test/kotlin/com/todopia/model/placement/PlacementTest.kt
// placeTask / indent / outdent (web/src/lib/commands/defs/task.ts); its cases are in defs.test.ts (task.move,
// task.indent, task.outdent), re-expressed here over the builders.
import Testing
import TPProto
@testable import TPModel

private func task(_ r: MapPlannerReader, _ id: String) throws -> PbTask { try #require(r.tasks[id]) }

struct PlacementTests {
    @Test func placesBetweenNeighboursWithOneKeyUpdate() throws {
        let e = reader(todo("a", key: "a"), todo("b", key: "c"), todo("m", key: "z"))
        let sibs = siblingsOf(e, "l1", nil)
        let ms = try placeTask(e, task(e, "m"), listId: "l1", parentId: nil, siblings: sibs, at: 1)
        #expect(ms.map(\.id) == ["m"])
        #expect(ms[0].paths == ["sort_key"])
        #expect(("a"..."c").contains(ms[0].task.sortKey))
    }

    @Test func aRebalanceWritesTheChangedLiveSiblingsAndNeverATrashedRow() throws {
        // Two equal keys: concurrent appends. The moved task goes between them.
        let e = reader(todo("a", key: "V"), todo("b", key: "V"), todo("m", key: "W"), tk("dead", key: "V", deleted: true))
        let sibs = siblingsOf(e, "l1", nil)
        let ms = try placeTask(e, task(e, "m"), listId: "l1", parentId: nil, siblings: sibs, at: 1)
        #expect(ms[0].id == "m")
        #expect(ms.dropFirst().allSatisfy { ["a", "b"].contains($0.id) && $0.paths == ["sort_key"] })
        #expect(!ms.contains { $0.id == "dead" })
    }

    @Test func aTaskChangingListTakesItsLiveSubtreeAlong() throws {
        let e = reader(todo("p"), todo("c", parent: "p"), todo("g", parent: "c"))
        let ms = try placeTask(e, task(e, "p"), listId: "l2", parentId: nil, siblings: [], at: 0)
        #expect(ms.map(\.id) == ["p", "c", "g"])
        #expect(ms[0].paths == ["list_id", "sort_key"])
        #expect(ms[1].paths == ["list_id"])
    }

    @Test func anOpenTaskPlacedUnderADoneParentReopensTheChain() throws {
        let e = reader(done("g"), done("p", parent: "g"), todo("t"))
        let ms = try placeTask(e, task(e, "t"), listId: "l1", parentId: "p", siblings: [], at: 0)
        #expect(ms.map(\.id) == ["t", "p", "g"])
        #expect(ms[1].task.status == .todo)
    }

    @Test func aClosedTaskUnderAClosedParentReopensNothingANoteNeither() throws {
        let e = reader(done("p"), done("t"), note("n"))
        #expect(try placeTask(e, task(e, "t"), listId: "l1", parentId: "p", siblings: [], at: 0).map(\.id) == ["t"])
        #expect(try placeTask(e, task(e, "n"), listId: "l1", parentId: "p", siblings: [], at: 0).map(\.id) == ["n"])
    }

    @Test func anOpenTaskPlacedUnderABacklogParentGoesIntoTheBacklogWithItsSubtree() throws {
        let e = reader(backlog("bp"), todo("t"), todo("c", parent: "t"))
        let ms = try placeTask(e, task(e, "t"), listId: "l1", parentId: "bp", siblings: [], at: 0)
        #expect(ms.map(\.id) == ["t", "t", "c"])
        #expect(ms[1].task.status == .backlog)
        #expect(ms[2].task.status == .backlog)
    }

    @Test func indentMakesTheTaskASubtaskOfThePreviousOpenSiblingAtTheEndOfItsChildren() throws {
        let e = reader(todo("a", key: "a"), todo("b", key: "k"), todo("a1", parent: "a", key: "a"))
        let ms = try #require(try indentMutations(e, "b"))
        #expect(ms[0].paths == ["list_id", "parent_task_id", "sort_key"])
        #expect(ms[0].task.parentTaskID == "a")
        #expect(ms[0].task.sortKey > "a")
    }

    @Test func indentIsNilForTheFirstSiblingABacklogTaskOrWhenTheVisibleFilterHidesThePrevious() throws {
        let e = reader(todo("a", key: "a"), todo("b", key: "b"), backlog("bb", key: "c"))
        #expect(try indentMutations(e, "a") == nil)
        #expect(try indentMutations(e, "bb") == nil)
        #expect(try indentMutations(e, "b") { $0.id != "a" } == nil)
        #expect(try indentMutations(e, "b") != nil)
    }

    @Test func indentSkipsAClosedPreviousSibling() throws {
        let e = reader(todo("a", key: "a"), done("d", key: "b"), todo("b", key: "c"))
        #expect(try #require(try indentMutations(e, "b"))[0].task.parentTaskID == "a")
    }

    @Test func outdentPutsTheSubtaskRightAfterItsParent() throws {
        let e = reader(todo("p", key: "a"), todo("q", key: "z"), todo("c", parent: "p", key: "a"))
        let ms = try #require(try outdentMutations(e, "c"))
        #expect(ms[0].paths == ["list_id", "parent_task_id", "sort_key"])
        #expect(ms[0].task.parentTaskID == "")
        #expect(("a"..."z").contains(ms[0].task.sortKey))
    }

    @Test func outdentIsNilForATopLevelTask() throws {
        #expect(try outdentMutations(reader(todo("a")), "a") == nil)
    }
}
