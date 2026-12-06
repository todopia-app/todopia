package com.todopia.model.view

import kotlin.test.Test
import kotlin.test.assertEquals

class MemoTest {
    @Test
    fun `recomputes only when the revision or the key changes`() {
        var runs = 0
        val memo = Memo<String, String> {
            runs++
            it.uppercase()
        }
        assertEquals("A", memo.get(1, "a"))
        assertEquals("A", memo.get(1, "a"))
        assertEquals(1, runs)
        assertEquals("A", memo.get(2, "a"))
        assertEquals(2, runs)
        assertEquals("B", memo.get(2, "b"))
        assertEquals(3, runs)
    }

    @Test
    fun `the revision cache computes each key once per revision and forgets them when it moves`() {
        var runs = 0
        val cache = RevisionCache<Int, Int> {
            runs++
            it * 2
        }
        assertEquals(listOf(2, 4, 2), listOf(1, 2, 1).map { cache.get(7, it) })
        assertEquals(2, runs)
        assertEquals(2, cache.get(8, 1))
        assertEquals(3, runs)
    }

    @Test
    fun `the revision cache holds at most its capacity, dropping the least recently used`() {
        var runs = 0
        val cache = RevisionCache<Int, Int>(capacity = 2) {
            runs++
            it
        }
        cache.get(1, 1)
        cache.get(1, 2)
        cache.get(1, 1) // 1 is now the most recent
        cache.get(1, 3) // drops 2
        assertEquals(3, runs)
        cache.get(1, 1)
        assertEquals(3, runs)
        cache.get(1, 2)
        assertEquals(4, runs)
    }
}
