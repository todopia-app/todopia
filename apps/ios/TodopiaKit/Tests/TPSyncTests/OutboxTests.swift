// Port of apps/android/sync/src/test/kotlin/com/todopia/sync/OutboxTest.kt (web/src/lib/sync/outbox.test.ts).
import Testing
@testable import TPSync

struct OutboxTests {
    private func ids(_ o: Outbox) -> [String] { o.all().map(\.clientMutID) }

    @Test func enqueueReturnsAnIncreasingSeqAndKeepsOrder() {
        let o = Outbox()
        let s1 = o.enqueue(mut("a", .create, "t1"))
        let s2 = o.enqueue(mut("b", .update, "t1"))
        #expect(s2 > s1)
        #expect(ids(o) == ["a", "b"])
    }

    @Test func pendingForFiltersByEntityInOrder() {
        let o = Outbox()
        o.enqueue(mut("a", .create, "t1"))
        o.enqueue(mut("b", .create, "t2"))
        o.enqueue(mut("c", .update, "t1"))
        #expect(o.pendingFor("t1").map(\.clientMutID) == ["a", "c"])
        #expect(o.pendingFor("zz").isEmpty)
    }

    @Test func ackRemovesAndRejectRemovesAndReturnsTheMutation() {
        let o = Outbox()
        o.enqueue(mut("a", .create, "t1"))
        o.enqueue(mut("b", .update, "t1"))
        #expect(o.ack("a"))
        #expect(ids(o) == ["b"])
        #expect(o.reject("b")?.clientMutID == "b")
        #expect(ids(o).isEmpty)
        #expect(o.reject("b") == nil)
        #expect(!o.ack("nope"))
    }

    @Test func restoreOrdersByClientMutIDAndKeepsEnqueueingAfterIt() {
        let o = Outbox()
        o.restore([mut("c", .update, "t1"), mut("a", .create, "t1"), mut("B", .update, "t1")])
        #expect(ids(o) == ["B", "a", "c"]) // code units: B < a
        o.enqueue(mut("d", .update, "t1"))
        #expect(ids(o) == ["B", "a", "c", "d"])
    }

    @Test func hasFollowsEnqueueRejectAndRestore() {
        let o = Outbox()
        o.enqueue(mut("a", .create, "t1"))
        #expect(o.has("a"))
        o.reject("a")
        #expect(!o.has("a"))
        o.restore([mut("b", .create, "t1")])
        #expect([o.has("a"), o.has("b")] == [false, true])
    }

    @Test func pendingForWithBatchIsTheEntitysOwnAndItsBatchOpsInSendOrderEachOnce() {
        let o = Outbox()
        o.enqueue(mut("a", .delete, "t1", batch: "b1"))
        o.enqueue(mut("b", .restore, "l1", batch: "b1")) // the batch's root: a batch op for t1
        o.enqueue(mut("c", .update, "t2"))
        o.enqueue(mut("d", .purge, "t1", batch: "b1")) // its own and a batch op: once
        o.enqueue(mut("e", .purge, "l2", batch: "b2")) // another batch
        o.enqueue(mut("f", .purge, "x", batch: "")) // a per-row purge is no batch op
        #expect(o.pendingForWithBatch("t1", "b1").map(\.clientMutID) == ["a", "b", "d"])
        #expect(o.pendingForWithBatch("t1", "").map(\.clientMutID) == ["a", "d"])
        #expect(o.pendingForWithBatch("t9", "b1").map(\.clientMutID) == ["b", "d"])
        #expect(o.pendingForWithBatch("t9", "").isEmpty)
    }

    @Test func ackRejectAndRestoreKeepTheIndexesInStep() {
        let o = Outbox()
        o.enqueue(mut("a", .update, "t1"))
        o.enqueue(mut("b", .restore, "l1", batch: "b1"))
        #expect(o.ack("b"))
        #expect(o.pendingForWithBatch("t1", "b1").map(\.clientMutID) == ["a"])
        o.reject("a")
        #expect(o.pendingFor("t1").isEmpty)
        o.restore([mut("d", .purge, "l1", batch: "b1"), mut("c", .update, "t1")])
        #expect(o.pendingForWithBatch("t1", "b1").map(\.clientMutID) == ["c", "d"])
    }

    /// Swift only: the lazy deletion of the send order compacts and keeps the order of the live entries.
    @Test func manyAcksAtTheFrontKeepTheSendOrderOfTheRest() {
        let o = Outbox()
        for i in 0..<500 { o.enqueue(mut("m\(1000 + i)", .update, "t\(i % 7)")) }
        for i in 0..<400 where i % 3 != 0 { o.ack("m\(1000 + i)") }
        let expected = (0..<500).filter { $0 >= 400 || $0 % 3 == 0 }.map { "m\(1000 + $0)" }
        #expect(ids(o) == expected)
        #expect(o.count == expected.count)
        o.enqueue(mut("z", .update, "t1"))
        #expect(ids(o).last == "z")
    }
}
