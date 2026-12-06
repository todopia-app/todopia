// Port of apps/android/model/src/test/kotlin/com/todopia/model/list/ListTest.kt
// web/src/lib/model/list.test.ts and the list.create / list.move compositions of defs/list.ts.
import Testing
import TPProto
@testable import TPModel

private func custom(
    _ id: String,
    parent: String = "",
    key: String = "a",
    color: String = "",
    created: Int64? = nil,
    deleted: Bool = false
) -> PbList {
    lst(id, parent: parent, key: key, color: color, deleted: deleted, created: created.map { instant(ms: $0) })
}

private func chain(_ n: Int) -> [PbList] { (0..<n).map { i in custom("l\(i + 1)", parent: i == 0 ? "" : "l\(i)") } }

struct HueTests {
    @Test func listsTheLoamHuesInOrder() {
        #expect(Hue.allCases.map(\.id) == ["blue", "green", "red", "orange", "purple", "pink", "amber", "neutral"])
    }

    @Test func hueOfMapsEmptyAndUnknownColoursToNeutral() {
        #expect(hueOf("") == .neutral)
        #expect(hueOf("teal") == .neutral)
        #expect(hueOf("red") == .red)
    }

    @Test func nextHueIsRoundRobinAfterTheNewestCustomList() {
        func l(_ id: String, _ color: String, _ ms: Int64, _ kind: PbListKind = .custom) -> PbList {
            lst(id, kind: kind, color: color, created: instant(ms: ms))
        }
        #expect(nextHue([PbList]()) == .blue)
        #expect(nextHue([l("a", "blue", 1)]) == .green)
        #expect(nextHue([l("a", "neutral", 1)]) == .blue)
        #expect(nextHue([l("a", "teal", 1)]) == .blue)
        #expect(nextHue([l("a", "", 1)]) == .blue)
        // newest by created_at, not by iteration order; the Inbox does not count
        #expect(nextHue([l("b", "red", 3), l("a", "blue", 1), l("i", "pink", 9, .inbox)]) == .orange)
        // equal created_at: the greater id wins
        #expect(nextHue([l("a", "blue", 1), l("b", "red", 1)]) == .orange)
        // a list without created_at (created here, delta not yet arrived) is the newest
        #expect(nextHue([l("a", "blue", 5), lst("z", color: "green")]) == .red)
    }
}

struct ListBuildersTests {
    @Test func cleanNameTrimsAndStripsNul() {
        #expect(cleanName("  Work\u{0} ") == "Work")
        #expect(maxListName == 200)
        #expect(!isListNameTooLong(String(repeating: "a", count: 200)))
        #expect(isListNameTooLong(String(repeating: "a", count: 201)))
    }

    @Test func createListBuildsACustomListCreate() {
        let m = createList("Work", parentId: "p", color: .green, sortKey: "a", idGen: TestIds().gen)
        #expect(m.op == .create)
        #expect(m.entity == .list)
        #expect(m.clientMutID == "")
        #expect(m.id == "id1")
        let l = m.list
        #expect(l.id == m.id)
        #expect(l.name == "Work")
        #expect(l.parentID == "p")
        #expect(l.color == "green")
        #expect(l.emoji == "")
        #expect(l.sortKey == "a")
        #expect(l.kind == .custom)
        #expect(m.paths == ["name", "parent_id", "color", "emoji", "sort_key", "kind"])
        #expect(createList("x", parentId: nil, color: .blue, sortKey: "a", idGen: TestIds().gen).list.parentID == "")
    }

    @Test func renameAndColorMaskOneField() {
        let r = renameList(lst("l1"), "New")
        #expect(r.op == .update)
        #expect(r.entity == .list)
        #expect(r.id == "l1")
        #expect(r.clientMutID == "")
        #expect(r.paths == ["name"])
        #expect(r.list.name == "New")
        let c = setListColor(lst("l1"), .pink)
        #expect(c.paths == ["color"])
        #expect(c.list.color == "pink")
    }

    @Test func moveMasksParentAndSortKeyOrSortKeyAloneWithinTheSameParent() {
        let m = moveList(lst("l1", parent: "p"), parentId: "q", sortKey: "b")
        #expect(m.paths == ["parent_id", "sort_key"])
        #expect(m.list.parentID == "q")
        #expect(m.list.sortKey == "b")
        let top = moveList(lst("l1", parent: "p"), parentId: nil, sortKey: "b")
        #expect(top.paths == ["parent_id", "sort_key"])
        #expect(top.list.parentID == "")
        #expect(moveList(lst("l1", parent: "p"), parentId: "p", sortKey: "c").paths == ["sort_key"])
        #expect(moveList(lst("l1"), parentId: nil, sortKey: "c").paths == ["sort_key"])
    }

    @Test func trashIsADeleteWithAnEmptyBatchId() {
        let m = trashList(lst("l1"))
        #expect(m.op == .delete)
        #expect(m.entity == .list)
        #expect(m.id == "l1")
        #expect(m.clientMutID == "")
        #expect(m.trashBatchID == "")
    }
}

struct ListTreeTests {
    @Test func listDepthAndSubtreeHeight() {
        let e = reader(lists: chain(3))
        #expect(listDepth(e, "l1") == 1)
        #expect(listDepth(e, "l3") == 3)
        #expect(subtreeHeight(e, "l1") == 3)
        #expect(subtreeHeight(e, "l3") == 1)
    }

    @Test func subtreeHeightIgnoresTrashedLists() {
        var ls = chain(3)
        ls[2] = custom("l3", parent: "l2", deleted: true)
        #expect(subtreeHeight(reader(lists: ls), "l1") == 2)
    }

    @Test func canMoveListRejectsTheInboxItselfADescendantAndATrashedListOrParent() {
        let e = reader(lists: [lst("inbox", kind: .inbox)] + chain(3) + [custom("x"), custom("gone", deleted: true)])
        #expect(!canMoveList(e, "inbox", parentId: nil))
        #expect(!canMoveList(e, "inbox", parentId: "x"))
        #expect(!canMoveList(e, "l1", parentId: "l1"))
        #expect(!canMoveList(e, "l1", parentId: "l3"))
        #expect(!canMoveList(e, "l1", parentId: "l2"))
        #expect(!canMoveList(e, "gone", parentId: nil))
        #expect(!canMoveList(e, "x", parentId: "gone"))
        #expect(!canMoveList(e, "x", parentId: "inbox"))
        #expect(canMoveList(e, "x", parentId: "l3"))
        #expect(canMoveList(e, "l3", parentId: nil))
        #expect(canMoveList(e, "l3", parentId: "l1"))
    }

    @Test func canMoveListRejectsAMissingListOrParent() {
        let e = reader(lists: [custom("x")])
        #expect(!canMoveList(e, "nope", parentId: nil))
        #expect(!canMoveList(e, "x", parentId: "nope"))
    }

    @Test func canMoveListEnforcesDepth10() {
        let e = reader(lists: chain(10) + [custom("leaf"), custom("s1"), custom("s2", parent: "s1"), custom("s3", parent: "s2")])
        #expect(canMoveList(e, "leaf", parentId: "l9"))
        #expect(!canMoveList(e, "leaf", parentId: "l10"))
        #expect(canMoveList(e, "s1", parentId: "l7"))
        #expect(!canMoveList(e, "s1", parentId: "l8"))
        #expect(!canMoveList(reader(lists: chain(11)), "l1", parentId: nil))
        #expect(canMoveList(reader(lists: chain(10)), "l1", parentId: nil))
    }

    @Test func trashCountsCountsLiveDescendantsAndLiveTasksOnly() {
        let e = reader(
            tk("t1", list: "a"),
            tk("t2", list: "a", deleted: true),
            tk("t3", status: .done, list: "b"),
            tk("t4", list: "c", parent: "t3"),
            tk("t5", list: "e"),
            tk("t6", list: "other"),
            lists: [
                custom("a"),
                custom("b", parent: "a"),
                custom("c", parent: "b"),
                custom("d", parent: "a", deleted: true),
                custom("e", parent: "d"),
            ]
        )
        #expect(trashCounts(e, "a") == TrashCounts(lists: 2, tasks: 3))
        #expect(trashCounts(e, "c") == TrashCounts(lists: 0, tasks: 1))
    }

    @Test func staysFiniteOverATransientCycle() {
        let e = reader(tk("t1", list: "a"), tk("t2", list: "b"), lists: [custom("a", parent: "b"), custom("b", parent: "a")])
        #expect(subtreeHeight(e, "a") == 2)
        #expect(trashCounts(e, "a") == TrashCounts(lists: 1, tasks: 2))
        #expect(listDepth(e, "a") > 0)
        #expect(canMoveList(e, "a", parentId: nil))
    }

    @Test func liveListsIsLiveOrderedAndHasNoInboxAtTopLevel() {
        let e = reader(lists: [
            lst("inbox", key: "a", kind: .inbox),
            custom("b", key: "c"),
            custom("a", key: "b"),
            custom("gone", key: "d", deleted: true),
            custom("child2", parent: "a", key: "b"),
            custom("child1", parent: "a", key: "a"),
        ])
        #expect(liveLists(e, nil).map(\.id) == ["a", "b"])
        #expect(liveLists(e, "a").map(\.id) == ["child1", "child2"])
    }
}

struct ListCommandsTests {
    private let ids = TestIds()

    @Test func createListTakesTheNextHueAndAnEndKeyOfTheWholeIndex() throws {
        let e = reader(lists: [
            lst("inbox", key: "a1", kind: .inbox),
            custom("x", key: "b", color: "red", created: 5),
            custom("gone", key: "m", color: "blue", created: 1, deleted: true),
        ])
        let m = try #require(try createListMutation(e, "  New ", parentId: nil, idGen: ids.gen))
        #expect(m.list.name == "New")
        #expect(m.list.color == "orange")
        #expect(m.list.sortKey > "m")
        #expect(try createListMutation(e, "  ", parentId: nil, idGen: ids.gen) == nil)
        #expect(try createListMutation(e, String(repeating: "a", count: 201), parentId: nil, idGen: ids.gen) == nil)
        #expect(try createListMutation(e, "n", parentId: "inbox", idGen: ids.gen) == nil)
        #expect(try createListMutation(e, "n", parentId: "gone", idGen: ids.gen) == nil)
        #expect(try createListMutation(e, "n", parentId: "x", idGen: ids.gen) != nil)
    }

    @Test func createListUnderADepth10ParentIsRefused() throws {
        let e = reader(lists: chain(10))
        #expect(try createListMutation(e, "n", parentId: "l10", idGen: ids.gen) == nil)
        #expect(try createListMutation(e, "n", parentId: "l9", idGen: ids.gen) != nil)
    }

    @Test func renameRefusesTheInboxEmptyUnchangedAndLongNames() {
        let e = reader(lists: [lst("inbox", kind: .inbox), custom("x")])
        #expect(renameListMutation(e, "inbox", "Z") == nil)
        #expect(renameListMutation(e, "x", " ") == nil)
        #expect(renameListMutation(e, "x", "x") == nil)
        #expect(renameListMutation(e, "x", " Z ")?.list.name == "Z")
    }

    @Test func colourIsAllowedOnTheInbox() {
        let e = reader(lists: [lst("inbox", kind: .inbox), custom("x", color: "red")])
        #expect(setListColorMutation(e, "inbox", .pink)?.list.color == "pink")
        #expect(setListColorMutation(e, "x", .red) == nil)
        #expect(setListColorMutation(e, "nope", .red) == nil)
    }

    @Test func moveWritesTheKeyOfTheDropAndSkipsWhenAlreadyThere() throws {
        let e = reader(lists: [lst("inbox", kind: .inbox), custom("a", key: "a"), custom("b", key: "c"), custom("m", key: "z")])
        let ms = try #require(try moveListMutations(e, "m", parentId: nil, index: 1))
        #expect(ms.map(\.id) == ["m"])
        #expect(ms[0].paths == ["sort_key"])
        #expect(try moveListMutations(e, "m", parentId: nil, index: 2) == nil)
        #expect(try moveListMutations(e, "inbox", parentId: nil, index: 0) == nil)
        #expect(try moveListMutations(e, "m", parentId: "m", index: 0) == nil)
        #expect(try moveListMutations(e, "m", parentId: nil, index: -1) == nil)
    }

    @Test func moveRebalancesChangedSiblingsInTheSameStep() throws {
        let e = reader(lists: [custom("a", key: "V"), custom("b", key: "V"), custom("m", key: "W")])
        let ms = try #require(try moveListMutations(e, "m", parentId: nil, index: 1))
        #expect(ms[0].id == "m")
        #expect(ms.dropFirst().allSatisfy { ["a", "b"].contains($0.id) && $0.paths == ["sort_key"] })
    }

    @Test func moveUnderAParentMasksTheParent() throws {
        let e = reader(lists: [custom("a", key: "a"), custom("m", key: "b")])
        let ms = try #require(try moveListMutations(e, "m", parentId: "a", index: 0))
        #expect(ms[0].paths == ["parent_id", "sort_key"])
        #expect(ms[0].list.parentID == "a")
    }
}
