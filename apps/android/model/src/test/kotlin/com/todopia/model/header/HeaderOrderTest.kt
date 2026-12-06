package com.todopia.model.header

import com.todopia.model.applying
import com.todopia.model.mutation.paths
import com.todopia.model.tk
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Op

// Port of the headerDropKeys and setHeaderKey cases of web/src/lib/model/header-order.test.ts (startGroup, barDay and
// headerPlacer read the calendar and are the calendar model's and the commands').
private fun bar(id: String, key: String? = null) = HeaderBar(id, key)

/** The group's order once [writes] are applied (plus [extra], a bar that is not in the group yet): keyed bars by key, then unkeyed by id. */
private fun orderAfter(group: List<HeaderBar>, writes: Map<String, String>, extra: String? = null): List<String> {
    val all = if (extra == null) group else group + bar(extra)
    val bars = all.map { if (it.task in writes) it.copy(key = writes[it.task]) else it }
    return (
        bars.filter {
            it.key != null
        }.sortedBy { it.key } + bars.filter { it.key == null }.sortedBy { it.task }
        ).map { it.task }
}

class HeaderDropKeysTest {
    @Test
    fun keyedGroupOneWriteTheMovedBars() {
        val g = listOf(bar("A", "a1"), bar("B", "a2"), bar("C", "a3"))
        val w = assertNotNull(headerDropKeys(g, "C", "A"))
        assertEquals(listOf("C"), w.keys.toList())
        assertEquals(listOf("A", "C", "B"), orderAfter(g, w))
    }

    @Test
    fun toTheTopWithAfterNull() {
        val g = listOf(bar("A", "a1"), bar("B", "a2"), bar("C", "a3"))
        val w = assertNotNull(headerDropKeys(g, "C", null))
        assertEquals(listOf("C"), w.keys.toList())
        assertEquals(listOf("C", "A", "B"), orderAfter(g, w))
    }

    @Test
    fun materializesTheUnkeyedBarsAboveTheDropAndOnlyThose() {
        val g = listOf(bar("A"), bar("B"), bar("C"))
        val w = assertNotNull(headerDropKeys(g, "C", "A"))
        assertEquals(listOf("A", "C"), w.keys.sorted())
        assertEquals(listOf("A", "C", "B"), orderAfter(g, w))
    }

    @Test
    fun toTheTopOfAnUnkeyedGroupOneWrite() {
        val g = listOf(bar("A"), bar("B"), bar("C"))
        val w = assertNotNull(headerDropKeys(g, "C", null))
        assertEquals(listOf("C"), w.keys.toList())
        assertEquals(listOf("C", "A", "B"), orderAfter(g, w))
    }

    @Test
    fun anUnmovedSeriesBarBelowTheDropStaysUnkeyed() {
        val g = listOf(bar("A"), bar("B"), bar("s"))
        val w = assertNotNull(headerDropKeys(g, "B", null))
        assertFalse("s" in w)
        assertEquals(listOf("B", "A", "s"), orderAfter(g, w))
    }

    @Test
    fun mixedGroupKeepsExistingKeys() {
        val g = listOf(bar("A", "a5"), bar("B"), bar("C"))
        val w = assertNotNull(headerDropKeys(g, "A", "C"))
        assertEquals(listOf("A", "B", "C"), w.keys.sorted())
        assertTrue(w.getValue("B") > "a5" && w.getValue("C") > w.getValue("B"))
        assertEquals(listOf("B", "C", "A"), orderAfter(g, w))
    }

    @Test
    fun aKeyedBarThatStaysKeyedIsNotRewrittenInAMixedGroup() {
        val g = listOf(bar("A", "a5"), bar("B"), bar("C"))
        val w = assertNotNull(headerDropKeys(g, "C", "A"))
        assertFalse("A" in w)
        assertEquals(listOf("A", "C", "B"), orderAfter(g, w))
    }

    @Test
    fun rebalanceStaysInsideTheGroup() {
        val g = listOf(bar("A", "a1"), bar("B", "a1"), bar("C", "a2"))
        val w = assertNotNull(headerDropKeys(g, "C", "A"))
        for (id in w.keys) assertTrue(id in listOf("A", "B", "C"))
        assertEquals(listOf("A", "C", "B"), orderAfter(g, w))
    }

    @Test
    fun noOpTheBarAlreadyFollowsAfter() {
        assertNull(headerDropKeys(listOf(bar("A", "a1"), bar("B", "a2")), "B", "A"))
        assertNull(headerDropKeys(listOf(bar("A", "a1"), bar("B", "a2")), "A", null))
        assertNull(headerDropKeys(listOf(bar("A"), bar("B"), bar("C")), "B", "A"))
    }

    @Test
    fun aBarNotInTheGroupYetAGetsAKeyAfterAfter() {
        val g = listOf(bar("A", "a1"), bar("B"))
        val w = assertNotNull(headerDropKeys(g, "new", "A"))
        assertEquals(listOf("new"), w.keys.sorted())
        assertEquals(listOf("A", "new", "B"), orderAfter(g, w, "new"))
    }

    @Test
    fun anAfterThatIsGoneAppends() {
        val g = listOf(bar("A", "a1"), bar("B", "a2"))
        val w = assertNotNull(headerDropKeys(g, "A", "gone"))
        assertEquals(listOf("B", "A"), orderAfter(g, w))
    }

    @Test
    fun writesByTaskIdForAVirtualOccurrencesBar() {
        val g = listOf(bar("A", "a1"), bar("s", "a2"))
        val w = assertNotNull(headerDropKeys(g, "s", null))
        assertEquals(listOf("s"), w.keys.toList())
        assertTrue(w.getValue("s") < "a1")
    }
}

class SetHeaderKeyTest {
    @Test
    fun isOneUpdateOfHeaderSortKey() {
        val m = setHeaderKey(tk("t"), "a5")
        assertEquals(
            listOf(EntityKind.ENTITY_KIND_TASK, Op.OP_UPDATE, "t", listOf("header_sort_key")),
            listOf(m.entity, m.op, m.id, m.paths)
        )
        assertEquals("a5", m.task?.header_sort_key)
    }

    @Test
    fun withHeaderKeyAddsTheKeyToAScheduleUpdate() {
        val base = tk("t")
        val sched = com.todopia.model.schedule.setSchedule(
            base,
            com.todopia.model.schedule.Schedule.AllDay("2026-11-16", "2026-11-16")
        )!!
        val m = sched.withHeaderKey("a7")
        assertEquals(sched.paths + "header_sort_key", m.paths)
        assertEquals("a7", base.applying(m).header_sort_key)
        assertEquals("2026-11-16", base.applying(m).start_date)
    }
}
