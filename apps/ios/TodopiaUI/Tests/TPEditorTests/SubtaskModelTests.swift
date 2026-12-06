// Port of apps/android/feature/editor/src/test/kotlin/com/todopia/feature/editor/subtasks/SubtaskModelTest.kt
import Testing
@testable import TPEditor
import TPModel
import TPProto

private func reader(_ t: PbTask...) -> MapPlannerReader {
    MapPlannerReader(tasks: Dictionary(t.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b }))
}

@MainActor
struct SubtaskModelTests {
    @Test func openChildrenAreTheOpenOnesInOrderAndClosedChildrenFollow() {
        let r = reader(
            task("p"),
            child("a", "p", "a"),
            child("b", "p", "b") { $0.status = .done },
            child("c", "p", "c") { $0.status = .wontDo },
            child("d", "p", "d") { $0.status = .note },
            child("e", "p", "e") { $0.deletedAt = Google_Protobuf_Timestamp() }
        )
        #expect(openChildren(r, "p").map(\.id) == ["a", "d"])
        #expect(doneChildren(r, "p").map(\.id) == ["b", "c"])
    }

    @Test func aBacklogParentListsItsNotClosedChildren() {
        let r = reader(task("p") { $0.status = .backlog }, child("a", "p", "a") { $0.status = .backlog }, child("b", "p", "b"))
        #expect(openChildren(r, "p").map(\.id) == ["a", "b"])
    }

    @Test func theHeadingCountsTasksOnly() {
        let r = reader(
            task("p"),
            child("a", "p", "a"),
            child("n", "p", "b") { $0.status = .note },
            child("d", "p", "c") { $0.status = .done },
            child("w", "p", "d") { $0.status = .wontDo }
        )
        let p = subtaskProgress(openChildren(r, "p"), doneChildren(r, "p"))
        #expect(p == SubtaskProgress(done: 1, total: 2))
    }

    private let ids = ["a", "b", "c", "d"]

    @Test func aDropOnItsOwnPlaceIsNothing() {
        // The centre of row b (index 1) stays in the row.
        #expect(resolveSubtaskDrop(ids, "b", y: 1.5 * 44, rowHeight: 44) == nil)
        #expect(resolveSubtaskDrop(ids, "b", y: 1.7 * 44, rowHeight: 44) == nil)
    }

    @Test func aDropPastTheNextRowMovesItDownOne() {
        #expect(resolveSubtaskDrop(ids, "b", y: 2.6 * 44, rowHeight: 44) == SubtaskDrop(index: 2, slot: 3))
    }

    @Test func aDropBeforeThePreviousRowMovesItUpOne() {
        #expect(resolveSubtaskDrop(ids, "b", y: 0.4 * 44, rowHeight: 44) == SubtaskDrop(index: 0, slot: 0))
    }

    @Test func aDropBelowTheLastOpenRowGoesToTheEnd() {
        #expect(resolveSubtaskDrop(ids, "a", y: 9 * 44, rowHeight: 44) == SubtaskDrop(index: 3, slot: 4))
    }

    @Test func aClosedOrUnknownRowOrANegativePositionIsNoDrop() {
        #expect(resolveSubtaskDrop(ids, "zz", y: 44, rowHeight: 44) == nil)
        #expect(resolveSubtaskDrop(ids, "b", y: -5, rowHeight: 44) == nil)
        #expect(resolveSubtaskDrop(ids, "b", y: .nan, rowHeight: 44) == nil)
    }
}
