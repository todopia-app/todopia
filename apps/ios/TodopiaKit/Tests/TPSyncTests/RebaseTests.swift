// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/RebaseTest.kt (web/src/lib/sync/rebase.test.ts).
import Foundation
import Testing
@testable import TPSync
import TPProto

struct RebaseTests {
    // A UUIDv7 of 1 700 000 000 000 ms, written out: the process-wide generator may already be past that time.
    private let v7 = "018bcfe5-6800-7000-8000-000000000001"

    private func rebase(_ c: Row?, _ ms: PbMutation...) -> Row? { Rebase.rebase(c, ms) }

    private func rebase(_ c: some SwiftProtobuf.Message, _ ms: PbMutation...) -> Row? { Rebase.rebase(Row.of(c), ms) }

    @Test func returnsConfirmedWhenNothingIsPending() {
        let c = task("t1")
        #expect(rebase(c) == .task(c))
    }

    @Test func returnsNilForNothingConfirmedAndNothingPending() {
        #expect(rebase(nil as Row?) == nil)
    }

    @Test func createUsesThePatchAsTheBase() {
        let out = rebase(nil as Row?, mut("m1", .create, "t1", PbTask.with {
            $0.id = "t1"
            $0.title = "new"
            $0.priority = 2
        }))?.task
        #expect(out?.title == "new")
        #expect(out?.priority == 2)
    }

    @Test func updateCopiesOnlyTheMaskedPaths() {
        var c = task("t1", "old")
        c.descriptionMd = "keep"
        c.priority = 1
        let m = mut("m1", .update, "t1", PbTask.with {
            $0.title = "new"
            $0.descriptionMd = "ignored"
            $0.priority = 9
        }, ["title", "priority"])
        let out = rebase(c, m)?.task
        #expect(out?.title == "new")
        #expect(out?.priority == 9)
        #expect(out?.descriptionMd == "keep")
        #expect(c.title == "old") // input untouched
    }

    @Test func updateMapsMultiWordSnakeCasePaths() {
        var c = task("t1", listID: "l1")
        c.sortKey = "a"
        let m = mut("m1", .update, "t1", PbTask.with {
            $0.listID = "l2"
            $0.sortKey = "b"
            $0.parentTaskID = "p"
        }, ["list_id", "sort_key", "parent_task_id"])
        let out = rebase(c, m)?.task
        #expect([out?.listID, out?.sortKey, out?.parentTaskID] == ["l2", "b", "p"])
    }

    @Test func updateWithAnUnsetValueInTheMaskClearsTheField() {
        var c = task("t1")
        c.startAt = ts(1000)
        c.status = .todo
        let out = rebase(c, mut("m1", .update, "t1", PbTask(), ["start_at", "status"]))?.task
        #expect(out?.hasStartAt == false)
        #expect(out?.status == .unspecified)
    }

    @Test func updateCopiesATimestamp() {
        let out = rebase(task("t1"), mut("m1", .update, "t1", PbTask.with { $0.startAt = ts(5000) }, ["start_at"]))?.task
        #expect(out?.startAt.seconds == 5)
    }

    @Test func updateIgnoresUnknownAndNestedPaths() {
        let c = task("t1", "old")
        #expect(rebase(c, mut("m1", .update, "t1", PbTask.with { $0.title = "new" }, ["nope", "start_at.seconds"]))
            == .task(c))
    }

    @Test func updateOfAMissingEntityIsANoOp() {
        #expect(rebase(nil as Row?, mut("m1", .update, "t1", PbTask.with { $0.title = "x" }, ["title"])) == nil)
    }

    @Test func updateAppliesToListsToo() {
        var l = list("l1")
        l.color = "blue"
        let out = rebase(l, mut("m1", .update, "l1", PbList.with {
            $0.name = "renamed"
            $0.color = "red"
        }, ["name"]))?.list
        #expect(out?.name == "renamed")
        #expect(out?.color == "blue")
    }

    @Test func deleteSetsDeletedAtAndTheBatch() {
        let out = rebase(task("t1"), mut(v7, .delete, "t1", batch: "b1"))?.task
        #expect(out?.trashBatchID == "b1")
        #expect(out?.deletedAt.seconds == 1_700_000_000)
    }

    @Test func deleteTimeIsDeterministicAcrossRecomputes() {
        let m = mut(v7, .delete, "t1", batch: "b1")
        #expect(rebase(task("t1"), m)?.task?.deletedAt == rebase(task("t1"), m)?.task?.deletedAt)
    }

    @Test func updateOfATrashedEntityIsSkipped() {
        var c = task("t1", "old")
        c.deletedAt = ts(1)
        c.trashBatchID = "b"
        #expect(rebase(c, mut("m1", .update, "t1", PbTask.with { $0.title = "new" }, ["title"]))?.task?.title == "old")
    }

    @Test func deleteOfATrashedEntityKeepsItsOriginalBatch() {
        var c = task("t1")
        c.deletedAt = ts(1)
        c.trashBatchID = "old"
        #expect(rebase(c, mut("m1", .delete, "t1", batch: "b2"))?.task?.trashBatchID == "old")
    }

    @Test func restoreWithAMatchingBatchClearsTheTrashFields() {
        let out = rebase(trashed(task("t1"), "b1"), mut("m1", .restore, "t1", batch: "b1"))?.task
        #expect(out?.hasDeletedAt == false)
        #expect(out?.trashBatchID == "")
    }

    @Test func restoreWithADifferentBatchLeavesTheEntityTrashed() {
        let out = rebase(trashed(task("t1"), "b1"), mut("m1", .restore, "t1", batch: "other"))?.task
        #expect(out?.trashBatchID == "b1")
        #expect(out?.hasDeletedAt == true)
    }

    @Test func purgeYieldsNil() {
        #expect(rebase(task("t1"), mut("m1", .purge, "t1")) == nil)
    }

    @Test func appliesMutationsInOrder() {
        let out = rebase(
            nil as Row?,
            mut("m1", .create, "t1", PbTask.with {
                $0.id = "t1"
                $0.title = "a"
            }),
            mut("m2", .update, "t1", PbTask.with { $0.title = "b" }, ["title"]),
            mut("m3", .delete, "t1", batch: "b"),
            mut("m4", .restore, "t1", batch: "b"),
            mut("m5", .update, "t1", PbTask.with { $0.title = "c" }, ["title"])
        )?.task
        #expect(out?.title == "c")
        #expect(out?.hasDeletedAt == false)
    }

    @Test func aPurgeEndsTheHistory() {
        let out = rebase(
            task("t1", "a"),
            mut("m1", .update, "t1", PbTask.with { $0.title = "b" }, ["title"]),
            mut("m2", .purge, "t1"),
            mut("m3", .update, "t1", PbTask.with { $0.title = "c" }, ["title"])
        )
        #expect(out == nil)
    }

    @Test func aCreateAfterAPurgeIsTheBaseWhateverCameBefore() {
        let out = rebase(
            task("t1", "a"),
            mut("m1", .delete, "t1", batch: "b"),
            mut("m2", .purge, "t1", batch: "b"),
            mut("m3", .create, "t1", PbTask.with {
                $0.id = "t1"
                $0.title = "again"
            }),
            mut("m4", .update, "t1", PbTask.with { $0.title = "edited" }, ["title"])
        )?.task
        #expect(out?.title == "edited")
        #expect(out?.hasDeletedAt == false)
    }

    @Test func neverChangesTheConfirmedRowOrAPatch() {
        // Wire messages are values: the property is structural. The confirmed row comes back as it is when nothing
        // applies.
        let c = task("t1", "a")
        #expect(rebase(c) == .task(c))
        let create = mut("m1", .create, "t1", PbTask.with {
            $0.id = "t1"
            $0.title = "p"
        })
        let before = create.task
        _ = rebase(c, create, mut("m2", .update, "t1", PbTask.with { $0.title = "q" }, ["title"]))
        #expect(create.task == before)
        #expect(create.task.title == "p")
    }

    @Test func aTagIsRebasedLikeTheOtherKinds() {
        let created = rebase(nil as Row?, mut("m1", .create, "g1", PbTag.with {
            $0.id = "g1"
            $0.name = "work"
            $0.color = "red"
        }))
        #expect([created?.tag?.name, created?.tag?.color] == ["work", "red"])
        let renamed = Rebase.rebase(created, [mut("m2", .update, "g1", PbTag.with {
            $0.name = "home"
            $0.color = "blue"
        }, ["name"])])
        #expect([renamed?.tag?.name, renamed?.tag?.color] == ["home", "red"])
        let trashedTag = Rebase.rebase(renamed, [mut(v7, .delete, "g1", PbTag(), batch: "b1")])
        #expect(trashedTag?.tag?.deletedAt == ts(1_700_000_000_000))
        #expect(trashedTag?.tag?.trashBatchID == "b1")
        let restored = Rebase.rebase(trashedTag, [mut("m4", .restore, "g1", PbTag(), batch: "b1")])
        #expect(restored?.tag?.hasDeletedAt == false)
    }

    @Test func aLinkCreateUsesThePatchAsTheBaseAndPurgeRemovesIt() {
        let out = rebase(nil as Row?, mut("m1", .create, "t1:g1", PbTaskTag.with {
            $0.id = "t1:g1"
            $0.taskID = "t1"
            $0.tagID = "g1"
        }))
        #expect([out?.taskTag?.id, out?.taskTag?.taskID, out?.taskTag?.tagID] == ["t1:g1", "t1", "g1"])
        #expect(Rebase.rebase(out, [mut("m2", .purge, "t1:g1", entity: .taskTag)]) == nil)
    }

    @Test func deleteAndRestoreOfALinkAreNoOps() {
        let c = taskTag("t1", "g1")
        let out = rebase(
            c,
            mut(v7, .delete, c.id, batch: "b1", entity: .taskTag),
            mut("m2", .restore, c.id, batch: "b1", entity: .taskTag)
        )
        #expect(out == .taskTag(c))
    }

    @Test func aMaskedUpdateOfALinkIsANoOp() {
        let c = taskTag("t1", "g1")
        let out = rebase(c, mut("m1", .update, c.id, PbTaskTag.with {
            $0.taskID = "t2"
            $0.tagID = "g2"
        }, ["task_id", "tag_id"]))
        #expect(out == .taskTag(c))
    }

    @Test func anUpdateOfATagWithATaskPatchIsIgnored() {
        let c = tag("g1", "work")
        #expect(rebase(c, mut("m1", .update, "g1", PbTask.with { $0.title = "x" }, ["name", "title"]))?.tag?.name
            == "work")
    }

    @Test func settingsUpdateCopiesOnlyTheMaskedPaths() {
        var c = settings("s1")
        c.weekStart = 0
        c.defaultDurationMin = 60
        let out = rebase(c, mut("m1", .update, "s1", PbUserSettings.with {
            $0.weekStart = 1
            $0.defaultDurationMin = 90
        }, ["week_start"]))?.settings
        #expect(out?.weekStart == 1)
        #expect(out?.defaultDurationMin == 60)
        #expect(c.weekStart == 0)
    }

    @Test func settingsDeleteAndRestoreAreNoOps() {
        let c = settings("s1")
        let out = rebase(
            c,
            mut("m1", .delete, "s1", batch: "b", entity: .userSettings),
            mut("m2", .restore, "s1", batch: "b", entity: .userSettings)
        )
        #expect(out == .userSettings(c))
    }

    @Test func anAttachmentCreateUsesThePatchAsTheBase() {
        let p = PbAttachment.with {
            $0.id = "a1"
            $0.taskID = "t1"
            $0.sizeBytes = 5
            $0.waveform = Data([1, 2])
        }
        let out = rebase(nil as Row?, mut("m1", .create, "a1", p))?.attachment
        #expect([out?.id, out?.taskID] == ["a1", "t1"])
        #expect(out?.sizeBytes == 5)
        #expect(out.map { Array($0.waveform) } == [1, 2])
    }

    @Test func aClientUpdateDeleteAndRestoreOfAnAttachmentChangeNothing() {
        let c = attachment("a1")
        let out = rebase(
            c,
            mut("m1", .update, "a1", PbAttachment.with { $0.name = "x" }, ["name", "referenced"]),
            mut(v7, .delete, "a1", batch: "b", entity: .attachment),
            mut("m3", .restore, "a1", batch: "b", entity: .attachment)
        )
        #expect(out == .attachment(c))
    }

    @Test func anAttachmentPurgeYieldsNil() {
        #expect(rebase(attachment("a1"), mut("m1", .purge, "a1", entity: .attachment)) == nil)
    }

    @Test func theLinkAndTheAttachmentKindsAreFlaggedImmutableNoOther() {
        #expect(Kind.allCases.filter(\.immutable) == [.taskTag, .attachment])
    }
}
