package com.todopia.model.order

import com.todopia.core.SortKeys
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue
import todopia.sync.v1.Task

// Port of web/src/lib/model/order.test.ts
class KeyForDropTest {
    private fun row(id: String, key: String) = Keyed(id, key)

    /** The order after a drop: apply the result to the siblings and sort. */
    private fun applyDrop(siblings: List<Keyed>, movedId: String, drop: DropKeys): List<String> {
        val keys = siblings.associate { it.id to it.sortKey }.toMutableMap()
        keys[movedId] = drop.sortKey
        if (drop is DropKeys.Rebalance) for (c in drop.changed) keys[c.id] = c.sortKey
        return keys.map {
            it.key to it.value
        }.sortedWith { a, b -> SortKeys.compare(a.second, a.first, b.second, b.first) }.map { it.first }
    }

    @Test
    fun insertsBetweenTwoNeighboursWithAPlainKey() {
        val d = keyForDrop(listOf(row("x", "a"), row("y", "b")), "m", 1)
        assertIs<DropKeys.Key>(d)
        assertTrue(d.sortKey > "a" && d.sortKey < "b" && SortKeys.isValid(d.sortKey))
    }

    @Test
    fun ignoresTheMovedItemsOwnKeyWhenItIsInTheSet() {
        val s = listOf(row("x", "a"), row("m", "b"), row("y", "c"))
        // Without m the set is [x, y]; index 1 sits between "a" and "c".
        val d = keyForDrop(s, "m", 1)
        assertIs<DropKeys.Key>(d)
        assertTrue(d.sortKey > "a" && d.sortKey < "c")
        assertEquals(listOf("x", "m", "y"), applyDrop(s, "m", d))
        // Moving to the end uses the last other row as the lower neighbour.
        val end = keyForDrop(s, "x", 2)
        assertIs<DropKeys.Key>(end)
        assertTrue(end.sortKey > "c")
    }

    @Test
    fun worksAtIndexZeroAndAtTheEnd() {
        val s = listOf(row("x", "a"), row("y", "b"))
        val first = keyForDrop(s, "m", 0)
        assertIs<DropKeys.Key>(first)
        assertTrue(first.sortKey < "a")
        val last = keyForDrop(s, "m", 2)
        assertIs<DropKeys.Key>(last)
        assertTrue(last.sortKey > "b")
        assertEquals(last, keyForDrop(s, "m", Int.MAX_VALUE)) // past the end appends
        assertEquals(first, keyForDrop(s, "m", -3)) // negative clamps to the start
        val only = keyForDrop(emptyList(), "m", 0)
        assertIs<DropKeys.Key>(only)
        assertTrue(SortKeys.isValid(only.sortKey))
    }

    @Test
    fun keepsAKeyOfExactly24Characters() {
        // Neighbours whose midpoint is exactly MAX_KEY_LENGTH long: the longest key that is still kept.
        val a = "a" + "1".repeat(22)
        val b = "a" + "1".repeat(21) + "2"
        val d = keyForDrop(listOf(row("x", a), row("y", b)), "m", 1)
        assertIs<DropKeys.Key>(d)
        assertEquals(MAX_KEY_LENGTH, d.sortKey.length)
    }

    @Test
    fun rebalancesWhenTheNewKeyWouldBe25Characters() {
        val a = "a" + "1".repeat(23) // 24 chars
        val b = "a" + "1".repeat(22) + "2" // 24 chars, adjacent: the key between is 25 long
        val s = listOf(row("x", a), row("y", b), row("z", "b"))
        val d = keyForDrop(s, "m", 1)
        assertIs<DropKeys.Rebalance>(d)
        assertEquals(listOf("x", "m", "y", "z"), applyDrop(s, "m", d))
        assertTrue(SortKeys.isValid(d.sortKey))
        for (c in d.changed) assertTrue(c.sortKey.length <= MAX_KEY_LENGTH)
    }

    @Test
    fun rebalancesEqualNeighbours() {
        val s = listOf(row("x", "V"), row("y", "V"))
        val d = keyForDrop(s, "m", 1)
        assertIs<DropKeys.Rebalance>(d)
        assertEquals(listOf("x", "m", "y"), applyDrop(s, "m", d))
    }

    @Test
    fun rebalancesInvertedNeighbours() {
        val s = listOf(row("x", "b"), row("y", "a"))
        val d = keyForDrop(s, "m", 1)
        assertIs<DropKeys.Rebalance>(d)
        assertEquals(listOf("x", "m", "y"), applyDrop(s, "m", d))
    }

    @Test
    fun rebalancesAtTheEndsToo() {
        val longTail = "z" + "z".repeat(23) + "1" // after() grows it past 24
        val s = listOf(row("x", "a"), row("y", longTail))
        val d = keyForDrop(s, "m", 2)
        assertIs<DropKeys.Rebalance>(d)
        assertEquals(listOf("x", "y", "m"), applyDrop(s, "m", d))
    }

    @Test
    fun reportsOnlyRowsWhoseKeyChangesNeverTheMovedItem() {
        // Inverted neighbours y/z at index 2; x already holds its even key ("C" for four rows).
        val s = listOf(row("x", "C"), row("y", "b"), row("z", "a"))
        val d = keyForDrop(s, "m", 2)
        assertIs<DropKeys.Rebalance>(d)
        assertEquals(listOf("y", "z"), d.changed.map { it.id }.sorted())
        assertEquals(listOf("x", "y", "m", "z"), applyDrop(s, "m", d))
    }

    @Test
    fun isDeterministic() {
        val s = listOf(row("x", "V"), row("y", "V"))
        assertEquals(keyForDrop(s, "m", 1), keyForDrop(s, "m", 1))
    }

    @Test
    fun liveChildrenKeepTheLiveChildrenOfOneTaskInOrder() {
        val kids = listOf(Task(id = "a"), Task(id = "b", deleted_at = Instant.ofEpochMilli(1)), Task(id = "c"))
        assertEquals(listOf("a", "c"), liveChildren(kids).map { it.id })
    }
}
