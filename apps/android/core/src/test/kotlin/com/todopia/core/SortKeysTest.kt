package com.todopia.core

import kotlin.math.ceil
import kotlin.math.ln
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// Port of web/src/lib/core/order.test.ts
class SortKeysTest {
    @Test
    fun betweenOfNothingIsAValidKey() {
        assertTrue(SortKeys.isValid(SortKeys.between(null, null)))
        assertEquals("V", SortKeys.between(null, null))
    }

    @Test
    fun betweenThrowsWhenLowerIsNotBelowUpper() {
        assertFailsWith<IllegalArgumentException> { SortKeys.between("a1", "a1") }
        assertFailsWith<IllegalArgumentException> { SortKeys.between("b", "a") }
    }

    @Test
    fun betweenRejectsInvalidInputs() {
        assertFailsWith<IllegalArgumentException> { SortKeys.between("a0", null) }
        assertFailsWith<IllegalArgumentException> { SortKeys.between(null, "") }
        assertFailsWith<IllegalArgumentException> { SortKeys.between("a-", null) }
    }

    @Test
    fun isValidFollowsTheServerRule() {
        assertTrue(SortKeys.isValid("a"))
        assertTrue(SortKeys.isValid("Zz9"))
        assertFalse(SortKeys.isValid(""))
        assertFalse(SortKeys.isValid("a0"))
        assertFalse(SortKeys.isValid("a-b"))
        assertFalse(SortKeys.isValid("é"))
    }

    @Test
    fun betweenHandlesBoundaries() {
        val first = SortKeys.between(null, "1")
        assertTrue(first < "1" && SortKeys.isValid(first))
        val after = SortKeys.between("zzz", null)
        assertTrue(after > "zzz" && SortKeys.isValid(after))
        val tight = SortKeys.between("1", "11")
        assertTrue(tight > "1" && tight < "11" && SortKeys.isValid(tight))
    }

    @Test
    fun betweenComparesByCodeUnitsUppercaseBeforeLowercase() {
        val k = SortKeys.between("Z", "a")
        assertTrue(k > "Z" && k < "a")
    }

    @Test
    fun randomInsertsKeepOrderAndValidity() {
        var seed = 42L
        fun rnd(): Double {
            seed = (seed * 1664525L + 1013904223L) and 0xFFFFFFFFL
            return seed.toDouble() / 4294967296.0
        }
        val keys = mutableListOf<String>()
        repeat(10_000) {
            val pos = (rnd() * (keys.size + 1)).toInt()
            val k = SortKeys.between(keys.getOrNull(pos - 1), keys.getOrNull(pos))
            assertTrue(SortKeys.isValid(k))
            keys.add(pos, k)
        }
        for (i in 1 until keys.size) assertTrue(keys[i - 1] < keys[i])
    }

    @Test
    fun repeatedAppendAndPrependStayOrdered() {
        var tail: String? = null
        repeat(500) {
            val k = SortKeys.between(tail, null)
            if (tail != null) assertTrue(k > tail)
            tail = k
        }
        var head: String? = null
        repeat(500) {
            val k = SortKeys.between(null, head)
            if (head != null) assertTrue(k < head)
            assertTrue(SortKeys.isValid(k))
            head = k
        }
    }

    @Test
    fun unboundedAppendsAndPrependsGrowSlowly() {
        var tail: String? = null
        repeat(1000) {
            val k = SortKeys.between(tail, null)
            assertTrue(SortKeys.isValid(k) && (tail == null || k > tail))
            tail = k
        }
        assertTrue(tail.orEmpty().length <= 20)
        var head: String? = null
        repeat(1000) {
            val k = SortKeys.between(null, head)
            assertTrue(SortKeys.isValid(k) && (head == null || k < head))
            head = k
        }
        assertTrue(head.orEmpty().length <= 20)
    }

    @Test
    fun prependEdgeCases() {
        for (b in listOf("1", "11", "01", "0V", "001", "z", "zz")) {
            val k = SortKeys.between(null, b)
            assertTrue(SortKeys.isValid(k) && k < b, "$b -> $k")
        }
    }

    @Test
    fun ordersTiesById() {
        fun cmp(ka: String, ia: String, kb: String, ib: String) = SortKeys.ORDER.compare(ka to ia, kb to ib)
        assertTrue(cmp("a", "2", "b", "1") < 0)
        assertTrue(cmp("a", "1", "a", "2") < 0)
        assertTrue(cmp("a", "2", "a", "1") > 0)
        assertEquals(0, cmp("a", "1", "a", "1"))
    }

    // ---- even ----

    private fun maxLen(n: Int): Int = ceil(ln(n + 1.0) / ln(62.0) - 1e-12).toInt()

    @Test
    fun evenOfZeroIsEmpty() {
        assertEquals(emptyList(), SortKeys.even(0))
    }

    @Test
    fun evenKeysAreStrictlyIncreasingValidShortAndDeterministic() {
        for (n in listOf(1, 2, 61, 62, 1000)) {
            val keys = SortKeys.even(n)
            assertEquals(n, keys.size)
            for (k in keys) {
                assertTrue(SortKeys.isValid(k), "n=$n $k")
                assertTrue(k.length <= maxLen(n), "n=$n $k")
            }
            for (i in 1 until n) assertTrue(keys[i - 1] < keys[i])
            assertEquals(keys, SortKeys.even(n))
        }
    }

    @Test
    fun evenLeavesRoomOnBothSidesForOneMoreInsert() {
        val keys = SortKeys.even(5)
        assertTrue(SortKeys.isValid(SortKeys.between(null, keys[0])))
        assertTrue(SortKeys.isValid(SortKeys.between(keys[4], null)))
    }

    @Test
    fun evenOfFourIsTheKeysTheWebWrites() {
        // n = 4: 62^1 = 62 >= 5, key i = floor(i * 62 / 5): 12, 24, 37, 49 -> "C", "O", "b", "n"; the web's rebalance
        // tests rely on "C" being the first of four.
        assertEquals(listOf("C", "O", "b", "n"), SortKeys.even(4))
    }
}
