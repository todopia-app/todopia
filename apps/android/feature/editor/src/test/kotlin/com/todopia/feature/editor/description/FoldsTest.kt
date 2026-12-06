// The fold rules of the rendered description (owner 2026-11-24; the same rules as web model/heading-folds.test.ts).
package com.todopia.feature.editor.description

import com.todopia.feature.editor.MAX_FOLDED_TASKS
import com.todopia.feature.editor.MemoryHeadingFolds
import com.todopia.feature.editor.withHeadingFolds
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class FoldsTest {
    @Test
    fun aHeadingIsNamedByLevelTextAndHowManyEqualHeadingsComeBeforeIt() {
        assertEquals(
            listOf("1|0|Plan", "2|0|Notes", "3|0|Notes", "2|1|Notes"),
            foldKeys(listOf(1 to "Plan", 2 to "Notes", 3 to "Notes", 2 to "Notes"))
        )
        val before = foldKeys(listOf(2 to "Steps")).single()
        assertEquals(before, foldKeys(listOf(1 to "New", 2 to "Steps"))[1])
        assertNotEquals(before, foldKeys(listOf(2 to "Steps!")).single())
    }

    @Test
    fun theKeysAreTheWebEditorsForTheSameMarkdown() {
        // The web names a heading by its text as the editor holds it: escapes and entities decoded, link text kept.
        val blocks = parseMarkdown("# A \\# b &amp; [c](https://x.y)\n\ntext\n\n#### Four\n\n## Two\n\n- item")
        assertEquals(listOf("1|0|A # b & c", null, null, "2|0|Two", null), foldKeysOf(blocks))
    }

    @Test
    fun aFoldedHeadingHidesUpToTheNextHeadingOfItsLevelOrHigher() {
        // H1 · p · H2 · p · H3 · p · H2 · p · H1 · p
        val levels = listOf(1, 0, 2, 0, 3, 0, 2, 0, 1, 0)
        fun fold(vararg i: Int) = levels.indices.map { it in i }
        fun hidden(vararg i: Int) = levels.indices.map { it in i }
        assertEquals(levels.map { false }, hiddenBlocks(levels, fold()))
        assertEquals(hidden(3, 4, 5), hiddenBlocks(levels, fold(2)))
        assertEquals(hidden(1, 2, 3, 4, 5, 6, 7), hiddenBlocks(levels, fold(0)))
        assertEquals(hidden(9), hiddenBlocks(levels, fold(8)))
        // A folded heading inside a folded section stays hidden; its own fold holds once the outer one opens.
        assertEquals(hiddenBlocks(levels, fold(0)), hiddenBlocks(levels, fold(0, 4)))
        assertEquals(hidden(5), hiddenBlocks(levels, fold(4)))
    }

    @Test
    fun onlyAHeadingWithSomethingUnderItFolds() {
        val blocks = parseMarkdown("## Empty\n\n## Full\n\ntext\n\n### Last")
        assertFalse(foldsSomething(blocks, 0))
        assertTrue(foldsSomething(blocks, 1))
        assertFalse(foldsSomething(blocks, 3))
    }

    @Test
    fun theDeviceKeepsTheLatestTasksFoldsUpToTheCap() {
        var m: Map<String, List<String>> = emptyMap()
        m = withHeadingFolds(m, "a", listOf("k"))
        m = withHeadingFolds(m, "b", listOf("k"))
        m = withHeadingFolds(m, "a", listOf("k2"))
        assertEquals(listOf("b", "a"), m.keys.toList())
        assertFalse("a" in withHeadingFolds(m, "a", emptyList()))
        repeat(MAX_FOLDED_TASKS) { m = withHeadingFolds(m, "t$it", listOf("k")) }
        assertEquals(MAX_FOLDED_TASKS, m.size)
        assertFalse("b" in m)

        val memory = MemoryHeadingFolds()
        memory.set("t1", listOf("2|0|Steps"))
        assertEquals(listOf("2|0|Steps"), memory.get("t1"))
        memory.set("t1", emptyList())
        assertTrue(memory.all.isEmpty())
    }
}
