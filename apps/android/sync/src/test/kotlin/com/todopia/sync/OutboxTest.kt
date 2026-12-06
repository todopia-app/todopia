// Port of web/src/lib/sync/outbox.test.ts.
package com.todopia.sync

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Op

class OutboxTest {
    private fun Outbox.ids() = all().map { it.client_mut_id }

    @Test
    fun enqueueReturnsAnIncreasingSeqAndKeepsOrder() {
        val o = Outbox()
        val s1 = o.enqueue(mut("a", Op.OP_CREATE, "t1"))
        val s2 = o.enqueue(mut("b", Op.OP_UPDATE, "t1"))
        assertTrue(s2 > s1)
        assertEquals(listOf("a", "b"), o.ids())
    }

    @Test
    fun pendingForFiltersByEntityInOrder() {
        val o = Outbox()
        o.enqueue(mut("a", Op.OP_CREATE, "t1"))
        o.enqueue(mut("b", Op.OP_CREATE, "t2"))
        o.enqueue(mut("c", Op.OP_UPDATE, "t1"))
        assertEquals(listOf("a", "c"), o.pendingFor("t1").map { it.client_mut_id })
        assertEquals(emptyList(), o.pendingFor("zz"))
    }

    @Test
    fun ackRemovesAndRejectRemovesAndReturnsTheMutation() {
        val o = Outbox()
        o.enqueue(mut("a", Op.OP_CREATE, "t1"))
        o.enqueue(mut("b", Op.OP_UPDATE, "t1"))
        assertTrue(o.ack("a"))
        assertEquals(listOf("b"), o.ids())
        assertEquals("b", o.reject("b")?.client_mut_id)
        assertEquals(emptyList(), o.ids())
        assertNull(o.reject("b"))
        assertFalse(o.ack("nope"))
    }

    @Test
    fun restoreOrdersByClientMutIdAndKeepsEnqueueingAfterIt() {
        val o = Outbox()
        o.restore(listOf(mut("c", Op.OP_UPDATE, "t1"), mut("a", Op.OP_CREATE, "t1"), mut("B", Op.OP_UPDATE, "t1")))
        assertEquals(listOf("B", "a", "c"), o.ids()) // code units: B < a
        o.enqueue(mut("d", Op.OP_UPDATE, "t1"))
        assertEquals(listOf("B", "a", "c", "d"), o.ids())
    }

    @Test
    fun hasFollowsEnqueueRejectAndRestore() {
        val o = Outbox()
        o.enqueue(mut("a", Op.OP_CREATE, "t1"))
        assertTrue(o.has("a"))
        o.reject("a")
        assertFalse(o.has("a"))
        o.restore(listOf(mut("b", Op.OP_CREATE, "t1")))
        assertEquals(listOf(false, true), listOf(o.has("a"), o.has("b")))
    }

    @Test
    fun pendingForWithBatchIsTheEntitysOwnAndItsBatchOpsInSendOrderEachOnce() {
        val o = Outbox()
        o.enqueue(mut("a", Op.OP_DELETE, "t1", batch = "b1"))
        o.enqueue(mut("b", Op.OP_RESTORE, "l1", batch = "b1")) // the batch's root: a batch op for t1
        o.enqueue(mut("c", Op.OP_UPDATE, "t2"))
        o.enqueue(mut("d", Op.OP_PURGE, "t1", batch = "b1")) // its own and a batch op: once
        o.enqueue(mut("e", Op.OP_PURGE, "l2", batch = "b2")) // another batch
        o.enqueue(mut("f", Op.OP_PURGE, "x", batch = "")) // a per-row purge is no batch op
        assertEquals(listOf("a", "b", "d"), o.pendingForWithBatch("t1", "b1").map { it.client_mut_id })
        assertEquals(listOf("a", "d"), o.pendingForWithBatch("t1", "").map { it.client_mut_id })
        assertEquals(listOf("b", "d"), o.pendingForWithBatch("t9", "b1").map { it.client_mut_id })
        assertEquals(emptyList(), o.pendingForWithBatch("t9", ""))
    }

    @Test
    fun ackRejectAndRestoreKeepTheIndexesInStep() {
        val o = Outbox()
        o.enqueue(mut("a", Op.OP_UPDATE, "t1"))
        o.enqueue(mut("b", Op.OP_RESTORE, "l1", batch = "b1"))
        assertTrue(o.ack("b"))
        assertEquals(listOf("a"), o.pendingForWithBatch("t1", "b1").map { it.client_mut_id })
        o.reject("a")
        assertEquals(emptyList(), o.pendingFor("t1"))
        o.restore(listOf(mut("d", Op.OP_PURGE, "l1", batch = "b1"), mut("c", Op.OP_UPDATE, "t1")))
        assertEquals(listOf("c", "d"), o.pendingForWithBatch("t1", "b1").map { it.client_mut_id })
    }
}
