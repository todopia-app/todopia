// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/ListTagTrashCommandsTest.kt
// The "list commands", "tag commands" and "trash commands (A21-A23, ADR 0016)" cases of
// web/src/lib/commands/defs/defs.test.ts.
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

/// A custom list under `parent` ("" = top level) with an explicit key.
private func cl(
    _ id: String,
    _ key: String,
    _ parent: String = "",
    color: String = "blue",
    _ over: (inout PbList) -> Void = { _ in }
) -> PbList {
    list(id) {
        $0.sortKey = key
        $0.parentID = parent
        $0.color = color
        $0.createdAt = ts(ms: 1)
        over(&$0)
    }
}

@MainActor
private func liveIds(_ h: Harness, _ parent: String = "") -> [String] {
    h.store.reader().listsIn(parent).filter { !$0.hasDeletedAt && $0.kind != .inbox }.map(\.id)
}

/// The single mutation of a call.
private func single(_ ms: [PbMutation]?, sourceLocation: SourceLocation = #_sourceLocation) throws -> PbMutation {
    let ms = try #require(ms, sourceLocation: sourceLocation)
    try #require(ms.count == 1, "\(ms.count) mutations", sourceLocation: sourceLocation)
    return ms[0]
}

private func trashed<T>(_ row: T, ms: Int64, batch: String = "", _ set: (inout T, Google_Protobuf_Timestamp, String) -> Void)
    -> T {
    var r = row
    set(&r, ts(ms: ms), batch)
    return r
}

private func trashedTask(_ t: PbTask, _ ms: Int64, _ batch: String = "") -> PbTask {
    trashed(t, ms: ms, batch: batch) {
        $0.deletedAt = $1
        $0.trashBatchID = $2
    }
}

@MainActor
struct ListCommandsTests {
    @Test func createAppendsAfterTheParentsWholeIndexAndTakesTheNextHue() throws {
        let h = harness(lists: [
            cl("a", "b", color: "green"),
            cl("gone", "c") {
                $0.deletedAt = ts(ms: 2)
                $0.createdAt = ts(ms: 0)
            },
        ])
        let sent = try single(try h.roundTrip(ListCommands.create, ListCreate("  Work ")))
        let l = try #require(h.store.lists[sent.id])
        #expect(l.name == "Work")
        #expect(l.sortKey > "c", "after the trashed last row too")
        #expect(l.color == Hue.red.id, "the hue after the newest list's (green)")
        #expect(sent.paths == ["name", "parent_id", "color", "emoji", "sort_key", "kind"])
    }

    @Test func createUnderAParentAppendsToThatParentsLists() throws {
        let h = harness(lists: [cl("p", "a"), cl("c", "a", "p")])
        _ = h.run(ListCommands.create, ListCreate("New", parentId: "p"))
        let created = try #require(h.store.calls.last?.first)
        #expect(liveIds(h, "p") == ["c", created.id])
    }

    @Test func createIsUnavailableForAnEmptyOrOverLongNameAndADepth10OrInboxParent() {
        let chain = (1...10).map { cl("d\($0)", "a", $0 == 1 ? "" : "d\($0 - 1)") }
        let h = harness(lists: chain)
        #expect(!h.available(ListCommands.create, ListCreate(" ")))
        #expect(!h.available(ListCommands.create, ListCreate(String(repeating: "x", count: 201))))
        #expect(h.available(ListCommands.create, ListCreate(String(repeating: "x", count: 200))))
        #expect(!h.available(ListCommands.create, ListCreate("x", parentId: "d10")))
        #expect(h.available(ListCommands.create, ListCreate("x", parentId: "d9")))
        #expect(!h.available(ListCommands.create, ListCreate("x", parentId: INBOX)))
    }

    @Test func renameWritesTheCleanedNameBlankSameOverLongAndInboxAreUnavailable() throws {
        let h = harness(lists: [cl("w", "a") { $0.name = "Work" }])
        for name in [" ", "Work", " Work ", String(repeating: "x", count: 201)] {
            #expect(!h.available(ListCommands.rename, ListRename("w", name)), "\(name)")
        }
        #expect(!h.available(ListCommands.rename, ListRename(INBOX, "Mail")))
        let sent = try single(try h.roundTrip(ListCommands.rename, ListRename("w", " Job ")))
        #expect(sent.paths == ["name"])
        #expect(h.store.lists["w"]?.name == "Job")
    }

    @Test func setColorIsAllowedOnTheInboxAndTheCurrentHueIsAvailableButDoesNothing() throws {
        let h = harness(lists: [cl("w", "a")])
        #expect(h.available(ListCommands.setColor, ListColor("w", .blue)))
        #expect(h.run(ListCommands.setColor, ListColor("w", .blue)).isUnavailable)
        try h.roundTrip(ListCommands.setColor, ListColor(INBOX, .pink))
        #expect(h.store.lists[INBOX]?.color == "pink")
    }

    @Test func moveReordersAtTheTopLevelAndReparentsAnIndexPastTheEndAppends() throws {
        let h = harness(lists: [cl("a", "a"), cl("b", "b"), cl("c", "c")])
        let sent = try single(try h.roundTrip(ListCommands.move, ListMove("c", parentId: nil, index: 0)))
        #expect(sent.paths == ["sort_key"])
        #expect(liveIds(h) == ["c", "a", "b"])
        #expect(h.run(ListCommands.move, ListMove("c", parentId: nil, index: 0)).isUnavailable, "already there")
        let under = try single(try h.roundTrip(ListCommands.move, ListMove("b", parentId: "a", index: Int.max)))
        #expect(under.paths == ["parent_id", "sort_key"])
        #expect(liveIds(h, "a") == ["b"])
    }

    @Test func moveIsUnavailableForTheInboxACycleADepthOverflowANegativeIndexOrATrashedList() {
        let chain = (1...10).map { cl("d\($0)", "a", $0 == 1 ? "" : "d\($0 - 1)") }
        let h = harness(lists: chain + [cl("x", "b"), cl("gone", "c") { $0.deletedAt = ts(ms: 2) }])
        #expect(!h.available(ListCommands.move, ListMove(INBOX, parentId: nil, index: 0)))
        #expect(!h.available(ListCommands.move, ListMove("d1", parentId: "d5", index: 0)))
        #expect(!h.available(ListCommands.move, ListMove("x", parentId: "d10", index: 0)))
        #expect(!h.available(ListCommands.move, ListMove("x", parentId: nil, index: -1)))
        #expect(!h.available(ListCommands.move, ListMove("gone", parentId: nil, index: 0)))
        #expect(h.available(ListCommands.move, ListMove("x", parentId: "d9", index: 0)))
    }

    @Test func aMoveThatRebalancesWritesTheItemAndTheChangedSiblingsInOneStep() throws {
        let h = harness(lists: [cl("a", "a"), cl("b", "a"), cl("m", "c")])
        let sent = try h.roundTrip(ListCommands.move, ListMove("m", parentId: nil, index: 1))
        #expect(sent.count > 1)
        #expect(liveIds(h) == ["a", "m", "b"])
    }

    @Test func deleteOfAListWithContentAsksWithTheCountsThenListTrashIsOneDeleteUndoneByOneRestore() throws {
        let h = harness(
            tasks: [top("t", "a", list: "w"), top("u", "a", list: "s")],
            lists: [cl("w", "a"), cl("s", "a", "w")]
        )
        #expect(h.run(ListCommands.delete, ListRef("w")).effect == .confirmListDelete(id: "w", lists: 1, tasks: 2))
        #expect(h.store.calls.isEmpty)
        let out = h.run(ListCommands.trash, ListRef("w"))
        #expect(out.ran)
        #expect(out.info == .listDeleted)
        try #require(h.store.calls.count == 1)
        let m = try single(h.store.calls[0])
        #expect(m.op == .delete && m.entity == .list)
        h.runner.undo()
        let back = try single(h.store.calls.last)
        #expect(back.op == .restore && back.trashBatchID == m.trashBatchID)
        #expect(h.store.lists["w"]?.hasDeletedAt == false)
    }

    @Test func deleteOfAnEmptyListDeletesAtOnceAndTheInboxCannotBeDeleted() {
        let h = harness(lists: [cl("w", "a")])
        let out = h.run(ListCommands.delete, ListRef("w"))
        #expect(out.ran)
        #expect(out.info == .listDeleted)
        #expect(h.store.lists["w"]?.hasDeletedAt == true)
        #expect(!h.available(ListCommands.delete, ListRef(INBOX)))
        #expect(!h.available(ListCommands.trash, ListRef(INBOX)))
        #expect(!h.available(ListCommands.delete, ListRef("w")), "already trashed")
    }
}

@MainActor
struct TagCommandsTests {
    private let t1 = uid(1)
    private let g1 = uid(11)
    private let g2 = uid(12)

    private func tagIds(_ h: Harness, _ task: String? = nil) -> [String] {
        let id = task ?? t1
        return h.store.links.values.filter { $0.taskID == id }.map(\.tagID).sorted()
    }

    @Test func addTagByNameReusesALiveTagCaseInsensitively() throws {
        let h = harness(tasks: [top(t1, "a")], tags: [tag(g1, name: "Work")])
        let sent = try h.roundTrip(TagCommands.addTag, .byName(id: t1, name: "work"))
        #expect(sent.map(\.entity) == [.taskTag])
        #expect(tagIds(h) == [g1])
        #expect(h.store.tags.count == 1)
    }

    @Test func addTagWithANewNameCreatesTheTagAndTheLinkInOneStep() throws {
        let h = harness(
            tasks: [top(t1, "a")],
            tags: [tag(g1, name: "work") {
                $0.color = "green"
                $0.createdAt = ts(ms: 1)
            }]
        )
        let sent = try h.roundTrip(TagCommands.addTag, .byName(id: t1, name: "home"))
        try #require(sent.count == 2)
        #expect(sent[0].op == .create && sent[0].entity == .tag)
        #expect(sent[1].op == .create && sent[1].entity == .taskTag)
        let created = try #require(h.store.tags[sent[0].id])
        #expect(created.name == "home")
        #expect(created.color == "red")
        h.runner.undo()
        #expect(h.store.tags[sent[0].id] == nil)
        #expect(tagIds(h).isEmpty)
    }

    @Test func addTagByIdLinksItUnavailableWhenAlreadyTaggedTrashedUnknownOrAnInvalidName() throws {
        let h = harness(
            tasks: [top(t1, "a")],
            tags: [tag(g1), tag(g2) { $0.deletedAt = ts(ms: 1) }],
            links: [try link(t1, g1)]
        )
        #expect(!h.available(TagCommands.addTag, .byId(id: t1, tagId: g1)))
        #expect(!h.available(TagCommands.addTag, .byId(id: t1, tagId: g2)))
        #expect(!h.available(TagCommands.addTag, .byId(id: t1, tagId: uid(99))))
        #expect(!h.available(TagCommands.addTag, .byName(id: t1, name: "two words")))
        #expect(!h.available(TagCommands.addTag, .byName(id: t1, name: " ")))
        let g = harness(tasks: [top(t1, "a")], tags: [tag(g1)])
        try g.roundTrip(TagCommands.addTag, .byId(id: t1, tagId: g1))
        #expect(tagIds(g) == [g1])
    }

    @Test func removeTagPurgesTheLinkAndUndoRestoresIt() throws {
        let h = harness(tasks: [top(t1, "a")], tags: [tag(g1)], links: [try link(t1, g1)])
        let sent = try single(try h.roundTrip(TagCommands.removeTag, TaskTagRef(t1, tagId: g1)))
        #expect(sent.op == .purge)
        #expect(tagIds(h).isEmpty)
        h.runner.undo()
        #expect(tagIds(h) == [g1])
        #expect(!h.available(TagCommands.removeTag, TaskTagRef(t1, tagId: g2)))
    }

    @Test func retagSwapsOneTagForAnotherFromNoTagsOnlyAddsToNullClears() throws {
        let h = harness(tasks: [top(t1, "a")], tags: [tag(g1), tag(g2)], links: [try link(t1, g1)])
        let sent = try h.roundTrip(TagCommands.retag, TaskRetag(t1, from: g1, to: g2))
        #expect(sent.map(\.op) == [.purge, .create])
        #expect(tagIds(h) == [g2])
        #expect(h.run(TagCommands.retag, TaskRetag(t1, from: g1, to: g2)).isUnavailable, "nothing to change")
        try h.roundTrip(TagCommands.retag, TaskRetag(t1, from: nil, to: g1))
        #expect(tagIds(h) == [g1, g2].sorted())
        try h.roundTrip(TagCommands.retag, TaskRetag(t1, from: g1, to: nil))
        #expect(tagIds(h).isEmpty)
        #expect(!h.available(TagCommands.retag, TaskRetag(t1, from: nil, to: uid(99))))
    }

    @Test func renameIsUnavailableForAnInvalidUnchangedOrAnotherLiveTagsName() throws {
        let h = harness(tags: [tag(g1, name: "work"), tag(g2, name: "Home")])
        for name in ["work", "home", "HOME", "two words", ""] {
            #expect(!h.available(TagCommands.rename, TagRename(g1, name)), "\(name)")
        }
        let sent = try single(try h.roundTrip(TagCommands.rename, TagRename(g1, "job")))
        #expect(sent.paths == ["name"])
    }

    @Test func setColorWritesTheColourTheCurrentHueIsAvailableButDoesNothing() throws {
        let h = harness(tags: [tag(g1) { $0.color = "blue" }])
        #expect(h.available(TagCommands.setColor, TagColor(g1, .blue)))
        #expect(h.run(TagCommands.setColor, TagColor(g1, .blue)).isUnavailable)
        try h.roundTrip(TagCommands.setColor, TagColor(g1, .green))
        #expect(h.store.tags[g1]?.color == "green")
    }

    @Test func deleteOfATagOnLiveTasksAsksWithTheCountThenTrashesItAnUnusedTagGoesAtOnce() throws {
        let t2 = uid(2)
        let h = harness(
            tasks: [top(t1, "a"), trashedTask(top(t2, "b"), 1)],
            tags: [tag(g1), tag(g2)],
            links: [try link(t1, g1), try link(t2, g1)]
        )
        #expect(h.run(TagCommands.delete, TagRef(g1)).effect == .confirmTagDelete(id: g1, tasks: 1))
        #expect(h.store.calls.isEmpty)
        try h.roundTrip(TagCommands.trash, TagRef(g1))
        #expect(h.store.tags[g1]?.hasDeletedAt == true)
        let out = h.run(TagCommands.delete, TagRef(g2))
        #expect(out.ran)
        #expect(out.info == .tagDeleted)
        #expect(!h.available(TagCommands.delete, TagRef(g2)), "trashed")
        #expect(!h.available(TagCommands.delete, TagRef(uid(99))))
    }
}

@MainActor
struct TrashCommandsTests {
    private func trashHarness() -> Harness {
        harness(
            tasks: [
                trashedTask(top("w1", "a", list: "work"), 50, "bl"),
                trashedTask(top("w2", "a", list: "sub"), 50, "bl"),
                trashedTask(top("old", "b", list: "sub"), 40, "bt"),
                top("p", "a", status: .done),
                trashedTask(sub("s1", "p", "a"), 60, "bs"),
                trashedTask(sub("s1a", "s1", "a"), 60, "bs"),
                trashedTask(top("orphan", "a", list: "vanished"), 30, "bx"),
            ],
            lists: [
                cl("work", "b") {
                    $0.name = "Work"
                    $0.deletedAt = ts(ms: 50)
                    $0.trashBatchID = "bl"
                },
                cl("sub", "a", "work") {
                    $0.name = "Sub"
                    $0.deletedAt = ts(ms: 50)
                    $0.trashBatchID = "bl"
                },
            ],
            tags: [tag("urgent") {
                $0.deletedAt = ts(ms: 70)
                $0.trashBatchID = "bg"
            }]
        )
    }

    private let work = TrashRoot(.list, "work", "bl")
    private let old = TrashRoot(.task, "old", "bt")
    private let milk = TrashRoot(.task, "s1", "bs")
    private let urgent = TrashRoot(.tag, "urgent", "bg")

    @Test func restoreIsAvailableForARootWhoseContainerIsLive() {
        let h = trashHarness()
        #expect(h.available(TrashCommands.restore, work))
        #expect(h.available(TrashCommands.restore, urgent))
        #expect(!h.available(TrashCommands.restore, old), "nested")
        #expect(!h.available(TrashCommands.restore, TrashRoot(.list, "sub", "bl")), "not the root")
        #expect(!h.available(TrashCommands.restore, TrashRoot(.task, "orphan", "bx")), "a missing container")
    }

    @Test func restoreIsOneRestoreWithTheBatchUndoneByOneUndo() throws {
        let h = trashHarness()
        let out = h.run(TrashCommands.restore, work)
        #expect(out.ran)
        #expect(out.info == .restored(.list))
        try #require(h.store.calls.count == 1)
        let m = try single(h.store.calls[0])
        #expect(m.op == .restore)
        #expect(m.entity == .list)
        #expect(m.id == "work")
        #expect(m.trashBatchID == "bl")
        #expect(h.store.lists["work"]?.hasDeletedAt == false)
        #expect(try #require(h.task("w1")).hasDeletedAt == false, "the whole batch")
        h.runner.undo()
        #expect(try single(h.store.calls[1]).op == .delete)
        #expect(h.store.lists["work"]?.hasDeletedAt == true)
    }

    @Test func restoreOfAnOpenTaskUnderADoneParentReopensTheParentInTheSameStep() throws {
        let h = trashHarness()
        _ = h.run(TrashCommands.restore, milk)
        try #require(h.store.calls.count == 1)
        #expect(h.store.calls[0].map(\.op) == [.restore, .update])
        #expect(h.store.calls[0].map(\.id) == ["s1", "p"])
        #expect(try #require(h.task("p")).status == .todo)
        h.runner.undo()
        #expect(try #require(h.task("p")).status == .done)
        #expect(try #require(h.task("s1")).hasDeletedAt)
    }

    @Test func undoOfARestoreIntoTheBacklogBringsTheRestoredSubtreesStatusesAndDatesBack() throws {
        let h = harness(tasks: [
            top("p", "a"),
            sub("s", "p", "a"),
            allDay(sub("c1", "s", "a"), "2026-11-16"),
            allDay(sub("c2", "s", "b"), "2026-11-16"),
        ])
        _ = h.run(TaskCloseCommands.delete, Subject("s"))
        // The server cascades the delete to the live subtree, in the same batch.
        let batch = try #require(h.task("s")).trashBatchID
        for id in ["c1", "c2"] { h.store.tasks[id] = trashedTask(try #require(h.task(id)), 9, batch) }
        _ = h.run(TaskCloseCommands.toggleBacklog, TaskRef("p"))
        #expect(h.runner.run(TrashCommands.restore, TrashRoot(.task, "s", batch)))
        #expect(try ["s", "c1", "c2"].map { try #require(h.task($0)).status } == [.backlog, .backlog, .backlog])
        h.runner.undo()
        let last = try #require(h.store.calls.last)
        #expect(last.map(\.op) == [.update, .update, .update, .delete])
        #expect(last.map(\.id) == ["c2", "c1", "s", "s"])
        #expect(try ["s", "c1", "c2"].map { try #require(h.task($0)).status } == [.todo, .todo, .todo])
        for id in ["c1", "c2"] { #expect(try #require(h.task(id)).startDate == "2026-11-16") }
    }

    @Test func purgeAsksFirstThenPurgeNowIsOneBatchPurgeWithNoUndoEntryAndAnEarlierRedoKept() throws {
        let h = trashHarness()
        #expect(h.run(TrashCommands.purge, work).effect == .confirmPurge(root: work, nested: true))
        #expect(h.run(TrashCommands.purge, urgent).effect == .confirmPurge(root: urgent, nested: false))
        #expect(h.run(TrashCommands.purge, old).effect == .confirmPurge(root: old, nested: false), "a nested entry may go")
        #expect(!h.available(TrashCommands.purge, TrashRoot(.list, "sub", "bl")))
        #expect(h.store.calls.isEmpty)
        _ = h.run(TaskEditCommands.rename, TaskRename("p", "Parent"))
        h.runner.undo()
        #expect(h.runner.run(TrashCommands.purgeNow, work))
        let m = try single(h.store.calls.last)
        #expect(m.op == .purge)
        #expect(m.id == "work")
        #expect(m.trashBatchID == "bl")
        #expect(!h.runner.canUndo)
        #expect(h.runner.canRedo)
        #expect(h.store.lists["work"] == nil)
    }

    @Test func emptyAsksThenEmptyNowPurgesEachTopRootNestedOnesSkippedNoUndoEntry() throws {
        let h = trashHarness()
        #expect(h.run(TrashCommands.empty).effect == .confirmEmpty(entries: 3))
        #expect(h.runner.run(TrashCommands.emptyNow))
        try #require(h.store.calls.count == 1)
        #expect(h.store.calls[0].map(\.id) == ["urgent", "s1", "work"], "newest deletion first")
        #expect(h.store.calls[0].allSatisfy { $0.op == .purge && !$0.trashBatchID.isEmpty })
        #expect(!h.runner.canUndo)
        #expect(!harness().available(TrashCommands.empty))
    }
}
