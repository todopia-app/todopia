// The formatting edits as text in, text out: `|` marks a caret and `«…»` a selection, before and after the edit.
package com.todopia.feature.editor.description

import androidx.compose.ui.text.TextRange
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MarkdownEditsTest {
    private fun parse(marked: String): Pair<String, TextRange> {
        val caret = marked.indexOf('|')
        if (caret >= 0) return marked.removeRange(caret, caret + 1) to TextRange(caret)
        val a = marked.indexOf('«')
        val b = marked.indexOf('»') - 1
        return marked.replace("«", "").replace("»", "") to TextRange(a, b)
    }

    private fun show(text: String, sel: TextRange): String = if (sel.collapsed) {
        text.substring(0, sel.start) + "|" + text.substring(sel.start)
    } else {
        text.substring(0, sel.min) + "«" + text.substring(sel.min, sel.max) + "»" + text.substring(sel.max)
    }

    private fun edit(marked: String, f: (String, TextRange) -> TextEdit?): String? {
        val (text, sel) = parse(marked)
        val e = f(text, sel) ?: return null
        return show(e.applyTo(text), e.selection)
    }

    private fun state(marked: String): FormatState = parse(marked).let { (t, s) -> formatState(t, s) }

    /** A typed newline at the caret, then the list helper (or the plain newline when it has nothing to do). */
    private fun enter(marked: String): String {
        val (text, sel) = parse(marked)
        val typed = text.substring(0, sel.start) + "\n" + text.substring(sel.start)
        val e = continueList(typed, sel.start) ?: return show(typed, TextRange(sel.start + 1))
        return show(e.applyTo(typed), e.selection)
    }

    // ---- marks ---------------------------------------------------------------------------------------------------

    @Test
    fun aSelectionIsWrappedAndUnwrapped() {
        assertEquals("a **«bold»** word", edit("a «bold» word") { t, s -> toggleMark(t, s, Mark.Bold) })
        assertEquals("a «bold» word", edit("a **«bold»** word") { t, s -> toggleMark(t, s, Mark.Bold) })
        // The markers selected with the text, and spaces at the ends, are not the text.
        assertEquals("a «bold» word", edit("a «**bold**» word") { t, s -> toggleMark(t, s, Mark.Bold) })
        assertEquals("a  ~~«gone»~~ ", edit("a « gone »") { t, s -> toggleMark(t, s, Mark.Strike) })
        assertEquals("`«x»`", edit("«x»") { t, s -> toggleMark(t, s, Mark.Code) })
    }

    @Test
    fun theCaretInAWordMarksTheWord() {
        assertEquals("say *hel|lo* now", edit("say hel|lo now") { t, s -> toggleMark(t, s, Mark.Italic) })
        assertEquals("say hel|lo now", edit("say *hel|lo* now") { t, s -> toggleMark(t, s, Mark.Italic) })
        // Just after a formatted word's closing markers it is that word.
        assertEquals("say hello| now", edit("say **hello**| now") { t, s -> toggleMark(t, s, Mark.Bold) })
    }

    @Test
    fun theCaretOutsideAWordGetsAPairToTypeInto() {
        assertEquals("say **|**", edit("say |") { t, s -> toggleMark(t, s, Mark.Bold) })
        assertEquals("say |", edit("say **|**") { t, s -> toggleMark(t, s, Mark.Bold) })
    }

    @Test
    fun boldAndItalicShareTheStar() {
        assertEquals("***«x»***", edit("**«x»**") { t, s -> toggleMark(t, s, Mark.Italic) })
        assertEquals("*«x»*", edit("***«x»***") { t, s -> toggleMark(t, s, Mark.Bold) })
        assertEquals("**«x»**", edit("***«x»***") { t, s -> toggleMark(t, s, Mark.Italic) })
        assertTrue(state("**«x»**").bold)
        assertFalse(state("**«x»**").italic)
        assertTrue(state("*«x»*").italic)
        assertFalse(state("*«x»*").bold)
    }

    @Test
    fun aSelectionOverLinesIsMarkedLineByLine() {
        assertEquals("- **«a**\n- **b»**", edit("- «a\n- b»") { t, s -> toggleMark(t, s, Mark.Bold) })
        assertEquals("- «a\n- b»", edit("- **«a**\n- **b»**") { t, s -> toggleMark(t, s, Mark.Bold) })
    }

    // ---- blocks --------------------------------------------------------------------------------------------------

    @Test
    fun theHeadingButtonCycles() {
        assertEquals("# Plan|", edit("Plan|") { t, s -> cycleHeading(t, s) })
        assertEquals("## Plan|", edit("# Plan|") { t, s -> cycleHeading(t, s) })
        assertEquals("### Plan|", edit("## Plan|") { t, s -> cycleHeading(t, s) })
        assertEquals("Plan|", edit("### Plan|") { t, s -> cycleHeading(t, s) })
        // An empty line becomes a heading to type into.
        assertEquals("a\n# |", edit("a\n|") { t, s -> cycleHeading(t, s) })
        assertEquals(2, state("## P|lan").heading)
    }

    @Test
    fun listButtonsToggleTheLinePrefix() {
        assertEquals("- [ ] milk|", edit("milk|") { t, s -> toggleBlock(t, s, BlockKind.Task) })
        assertEquals("milk|", edit("- [ ] milk|") { t, s -> toggleBlock(t, s, BlockKind.Task) })
        assertEquals("milk|", edit("- [x] milk|") { t, s -> toggleBlock(t, s, BlockKind.Task) })
        assertEquals("- mi|lk", edit("mi|lk") { t, s -> toggleBlock(t, s, BlockKind.Bullet) })
        assertEquals("> mi|lk", edit("- mi|lk") { t, s -> toggleBlock(t, s, BlockKind.Quote) })
        // Another list kind replaces the marker and keeps the nesting.
        assertEquals("- a\n  - [ ] b|", edit("- a\n  - b|") { t, s -> toggleBlock(t, s, BlockKind.Task) })
        assertEquals(BlockKind.Task, state("- [ ] a|").block)
    }

    @Test
    fun numbersCountOnFromTheItemAbove() {
        assertEquals("1. a\n2. b|", edit("1. a\nb|") { t, s -> toggleBlock(t, s, BlockKind.Ordered) })
        assertEquals("1. «a\n\n2. b»", edit("«a\n\nb»") { t, s -> toggleBlock(t, s, BlockKind.Ordered) })
        assertEquals("«a\n\nb»", edit("«1. a\n\n2. b»") { t, s -> toggleBlock(t, s, BlockKind.Ordered) })
    }

    @Test
    fun aSelectionEndingAtALineStartLeavesThatLine() {
        assertEquals("- «a\n»b", edit("«a\n»b") { t, s -> toggleBlock(t, s, BlockKind.Bullet) })
    }

    // ---- nesting -------------------------------------------------------------------------------------------------

    @Test
    fun indentGoesUnderThePreviousSiblingsContent() {
        assertEquals("- a\n  - b|", edit("- a\n- b|") { t, s -> nest(t, s, deeper = true) })
        assertEquals("1. a\n   1. b|", edit("1. a\n2. b|") { t, s -> nest(t, s, deeper = true) })
        assertEquals("- [ ] a\n  - [ ] b|", edit("- [ ] a\n- [ ] b|") { t, s -> nest(t, s, deeper = true) })
        // The first item of a list, and a paragraph, cannot.
        assertNull(edit("- a|") { t, s -> nest(t, s, deeper = true) })
        assertNull(edit("text|") { t, s -> nest(t, s, deeper = true) })
        assertFalse(state("- a|").canIndent)
        assertTrue(state("- a\n- b|").canIndent)
    }

    @Test
    fun outdentGoesToTheParentsIndent() {
        assertEquals("- a\n- b|", edit("- a\n  - b|") { t, s -> nest(t, s, deeper = false) })
        assertEquals("1. a\n2. b|", edit("1. a\n   1. b|") { t, s -> nest(t, s, deeper = false) })
        assertNull(edit("- a|") { t, s -> nest(t, s, deeper = false) })
        assertTrue(state("- a\n  - b|").canOutdent)
    }

    // ---- Enter ---------------------------------------------------------------------------------------------------

    @Test
    fun enterContinuesTheList() {
        assertEquals("- a\n- |", enter("- a|"))
        assertEquals("* a\n* |", enter("* a|"))
        assertEquals("- [x] a\n- [ ] |", enter("- [x] a|"))
        assertEquals("  - a\n  - |", enter("  - a|"))
        assertEquals("> a\n> |", enter("> a|"))
        // Splitting an item moves the rest into the new one.
        assertEquals("- ab\n- |cd", enter("- ab|cd"))
    }

    @Test
    fun enterNumbersTheNewItemAndTheOnesBelow() {
        assertEquals("1. a\n2. |\n3. b", enter("1. a|\n2. b"))
        assertEquals("1. a\n2. |\n   1. x\n3. b", enter("1. a|\n   1. x\n2. b"))
    }

    @Test
    fun enterOnAnEmptyItemEndsTheList() {
        // After an item a blank line stays between, so what follows is not read as part of the list.
        assertEquals("- a\n\n|", enter("- a\n- |"))
        assertEquals("- a\n\n|", enter("- a\n- [ ] |"))
        assertEquals("> a\n\n|", enter("> a\n> |"))
        // A nested empty item moves out a level instead.
        assertEquals("- a\n- |", enter("- a\n  - |"))
        // Alone, it just drops its marker.
        assertEquals("|", enter("- |"))
    }

    @Test
    fun enterElsewhereIsAPlainNewline() {
        assertEquals("# T\n|", enter("# T|"))
        assertEquals("text\n|", enter("text|"))
        assertEquals("```\n- a\n|\n```", enter("```\n- a|\n```"))
    }

    // ---- links ---------------------------------------------------------------------------------------------------

    @Test
    fun theLinkButtonWrapsAndUnwraps() {
        assertEquals("see [docs](«https://»)", edit("see «docs»") { t, s -> toggleLink(t, s) })
        assertEquals("see «docs»", edit("see [do|cs](https://x.y)") { t, s -> toggleLink(t, s) })
        assertEquals("see [|](https://)", edit("see |") { t, s -> toggleLink(t, s) })
        assertEquals("[«https://x.y»](https://x.y)", edit("«https://x.y»") { t, s -> toggleLink(t, s) })
        assertTrue(state("see [do|cs](https://x.y)").link)
        assertFalse(state("see |docs").link)
    }

    // ---- what the bar writes reads back -------------------------------------------------------------------------

    @Test
    fun whatTheBarWritesIsWhatTheViewReads() {
        val md = "# T\n\n**b** *i* ~~s~~ `c` [l](https://x.y)\n\n- [ ] t\n  - [x] u\n1. one\n   1. sub\n\n> q"
        val blocks = parseMarkdown(md)
        assertEquals(1, (blocks[0] as MdBlock.Heading).level)
        val spans = (blocks[1] as MdBlock.Paragraph).spans
        assertTrue(spans.any { it is MdSpan.Text && it.bold && it.text == "b" })
        assertTrue(spans.any { it is MdSpan.Text && it.italic && it.text == "i" })
        assertTrue(spans.any { it is MdSpan.Text && it.strike && it.text == "s" })
        assertTrue(spans.any { it is MdSpan.Text && it.code && it.text == "c" })
        assertTrue(spans.any { it is MdSpan.Link && it.url == "https://x.y" })
        val items = blocks.filterIsInstance<MdBlock.Item>()
        assertEquals(listOf(0, 1, 0, 1), items.map { it.depth })
        assertEquals(listOf(false, true, null, null), items.map { it.checked })
        assertTrue(blocks.last() is MdBlock.Quote)
    }

    @Test
    fun anOffsetFollowsTheChanges() {
        val changes = listOf(Change(0, 0, "ab"), Change(2, 4, "x"))
        assertEquals(2, mapOffset(0, changes, after = true))
        assertEquals(0, mapOffset(0, changes, after = false))
        assertEquals(4, mapOffset(3, changes, after = false))
        assertEquals(7, mapOffset(6, changes, after = false))
    }
}
