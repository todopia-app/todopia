// The description field's live look as ranges of the source: which text each style covers (by the text it covers, never
// by a size), the prefixes the caret leaves, Backspace at a block's start, the line cache, and a long text's bound.
package com.todopia.feature.editor.description

import androidx.compose.ui.text.TextRange
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LiveMarkdownTest {
    /** Every styled range of [text] as `style:covered text`, in order. */
    private fun looks(text: String): List<String> {
        val doc = LiveMarkdown().analyze(text)
        return (0 until doc.lineCount).flatMap { i ->
            doc.lines[i].ranges.map { r ->
                "${r.style}:" + text.substring(doc.starts[i] + r.start, doc.starts[i] + r.end)
            }
        }
    }

    private fun covered(text: String, style: LiveStyle): List<String> =
        looks(text).filter { it.startsWith("$style:") }.map { it.substringAfter(':') }

    @Test
    fun aTickTickHighlightIsBoldWithItsMarkersDimmed() {
        assertEquals(listOf("goal"), covered("a ==goal== b", LiveStyle.Bold))
        assertEquals(listOf("==", "=="), covered("a ==goal== b", LiveStyle.Marker))
    }

    @Test
    fun anHtmlCommentIsHidden() {
        // TickTick's folded heading (owner 2026-11-24): the comment takes no room, the heading's text keeps its look.
        val hidden = covered("## Будни <!-- {\"folded\":true} -->", LiveStyle.Hidden)
        assertEquals(listOf("## ", "<!-- {\"folded\":true} -->"), hidden)
        // An unclosed one is text.
        assertEquals(emptyList(), covered("a <!-- b", LiveStyle.Hidden))
    }

    @Test
    fun aHeadingHidesItsMarkerAndStylesItsText() {
        assertEquals(listOf("Hidden:# ", "Heading1:Plan"), looks("# Plan"))
        assertEquals(listOf("Hidden:## ", "Heading2:Sub"), looks("## Sub"))
        assertEquals(listOf("Hidden:#### ", "Heading3:Deep"), looks("#### Deep"))
        // A tag and a bare `#` are text.
        assertEquals(emptyList(), looks("#tag"))
        assertEquals(emptyList(), looks("#"))
    }

    @Test
    fun listMarkersBecomeGuttersAndANumberStaysDimmed() {
        assertEquals(
            listOf("BulletMark:- ", "Marker:**", "Bold:milk", "Marker:**").sorted(),
            looks("- **milk**").sorted()
        )
        assertEquals(listOf("TaskOpenMark:- [ ] "), looks("- [ ] eggs"))
        assertEquals(listOf("TaskDoneMark:- [x] ", "Done:eggs"), looks("- [x] eggs"))
        assertEquals(listOf("QuoteMark:> ", "Quote:said"), looks("> said"))
        // The indent is the depth's, styled by the field: not among a line's own ranges.
        assertEquals(listOf("TaskOpenMark:- [ ] "), looks("  - [ ] nested"))
        assertEquals(listOf("Marker:1. "), looks("1. first"))
        // Other spellings: the marker hidden, its last space the gutter.
        assertEquals(listOf("Hidden:- [X]", "TaskGap: ", "Done:up"), looks("- [X] up"))
        assertEquals(listOf("Hidden:*", "BulletGap: "), looks("* star"))
        assertEquals(listOf("Hidden:-  ", "BulletGap: "), looks("-   wide"))
        assertEquals(listOf("Hidden:>", "Quote:tight"), looks(">tight"))
    }

    @Test
    fun anItemsDepthAndItsWrappedLinesIndent() {
        val doc = LiveMarkdown().analyze("- a\n  - [ ] b\n    - c\nplain\n  - d\n1. e")
        // Counted as the rendered view counts it: a paragraph closes the list.
        assertEquals(listOf(0, 1, 2, 0, 0, 0), doc.depth.toList())
        assertEquals(BULLET_GUTTER_EM, doc.hang(0))
        assertEquals(INDENT_EM + TASK_GUTTER_EM, doc.hang(1))
        assertEquals(2 * INDENT_EM + BULLET_GUTTER_EM, doc.hang(2))
        assertEquals(0f, doc.hang(3))
        assertTrue(doc.hang(5) > 0f)
        // Lines that wrap alike share a paragraph; another indent starts one.
        val p = LiveMarkdown().analyze("- [ ] a\n- [ ] b\ntext\nmore").paragraphs
        assertEquals(listOf(0, 16), p.starts.toList())
        assertEquals(listOf(TASK_GUTTER_EM, 0f), p.hangs.toList())
    }

    @Test
    fun inlineMarksStyleTheirTextAndDimTheirMarkers() {
        val att = "att:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
        val text = "a **bold** *it* ~~gone~~ `code` [site](https://x.io) ![pic]($att)"
        assertEquals(listOf("bold"), covered(text, LiveStyle.Bold))
        assertEquals(listOf("it"), covered(text, LiveStyle.Italic))
        assertEquals(listOf("gone"), covered(text, LiveStyle.Strike))
        assertEquals(listOf("code"), covered(text, LiveStyle.Code))
        assertEquals(listOf("site"), covered(text, LiveStyle.Link))
        assertEquals(listOf("pic"), covered(text, LiveStyle.Chip))
        assertEquals(
            listOf("**", "**", "*", "*", "~~", "~~", "`", "`", "[", "](https://x.io)", "![", "]($att)"),
            covered(text, LiveStyle.Marker)
        )
    }

    @Test
    fun nestedAndUnclosedMarks() {
        assertEquals(listOf("both"), covered("***both***", LiveStyle.Italic))
        assertEquals(listOf("*both*"), covered("***both***", LiveStyle.Bold))
        // Still being typed: nothing is styled yet.
        assertEquals(emptyList(), looks("**bol"))
        assertEquals(emptyList(), looks("snake_case_name"))
        assertEquals(listOf("Marker:\\"), looks("\\*not\\*").take(1))
        assertEquals(listOf("https://x.io/a"), covered("see https://x.io/a.", LiveStyle.Link))
    }

    @Test
    fun aFencedBlockIsCodeAndItsMarkdownIsNotRead() {
        val text = "```\n# not a heading\n- [ ] not a task\n```\n# Heading"
        val doc = LiveMarkdown().analyze(text)
        assertContentEquals(booleanArrayOf(true, true, true, true, false), doc.code)
        assertEquals(listOf(0..3), doc.codeBlocks)
        assertEquals(emptyList(), doc.tasks)
        assertEquals(-1, doc.prefixEnd(1))
        assertEquals(listOf("# not a heading", "- [ ] not a task"), covered(text, LiveStyle.CodeBlock).drop(1).take(2))
        assertEquals(listOf("Heading"), covered(text, LiveStyle.Heading1))
        // An unclosed fence runs to the end.
        assertEquals(listOf(1..2), LiveMarkdown().analyze("a\n```\nb").codeBlocks)
    }

    @Test
    fun theLookNeverChangesTheText() {
        val text = "# Plan\n\n- [ ] first\n- [x] **second**\n> quote\n1. one\n```\ncode\n```"
        val doc = LiveMarkdown().analyze(text)
        assertEquals(text, doc.text)
        // Every range lies in its line; the shown text differs only at a heading's line breaks, which are `\n`s.
        for (i in 0 until doc.lineCount) {
            for (r in doc.lines[i].ranges) {
                assertTrue(r.start >= 0 && r.end <= doc.lineEnd(i) - doc.starts[i] && r.start < r.end)
            }
        }
        val p = doc.paragraphs
        assertTrue(p.breaks.all { text[it] == '\n' })
        // The heading, the blank line, the checklist, the quote, the numbered item, the code: each wraps its own way.
        assertEquals(listOf(6, 7, 36, 44, 51), p.breaks.toList())
        assertEquals(listOf(1, 0, 0, 0, 0, 0), p.levels.toList())
        assertEquals("# Plan\n", text.substring(p.starts[0], p.ends[0]))
    }

    @Test
    fun theLineBreaksAroundAHeadingButTheTextsLast() {
        val p = LiveMarkdown().analyze("a\n# H\n## I\nb").paragraphs
        assertEquals(listOf(1, 5, 10), p.breaks.toList())
        assertEquals(listOf(0 to 2, 2 to 6, 6 to 11, 11 to 12), p.starts.indices.map { p.starts[it] to p.ends[it] })
        assertEquals(listOf(0, 1, 2, 0), p.levels.toList())
        // The text's last line break is the empty line after the heading: it stays.
        val last = LiveMarkdown().analyze("# H\n").paragraphs
        assertEquals(emptyList(), last.breaks.toList())
        assertEquals(listOf(0 to 4), last.starts.indices.map { last.starts[it] to last.ends[it] })
    }

    @Test
    fun aLongTextIsLaidOutInRunsOfLines() {
        val text = (0 until 40).joinToString("\n") { "line $it" } + "\n"
        val p = LiveMarkdown().analyze(text).paragraphs
        // Contiguous, over the whole text, each at most PARAGRAPH_LINES lines, split at line breaks only.
        assertEquals(0, p.starts.first())
        assertEquals(text.length, p.ends.last())
        for (k in 1 until p.starts.size) assertEquals(p.ends[k - 1], p.starts[k])
        assertTrue(p.breaks.all { text[it] == '\n' && it < text.length - 1 })
        assertTrue(
            p.starts.indices.all { k ->
                text.substring(p.starts[k], p.ends[k]).count { it == '\n' } <=
                    PARAGRAPH_LINES
            }
        )
        assertTrue(p.starts.size > 1)
    }

    @Test
    fun tasksKeepTheirKeyWhenToggledOrWhenOtherLinesChange() {
        val live = LiveMarkdown()
        val a = live.analyze("- [ ] milk\n- [x] eggs").tasks
        assertEquals(listOf(false, true), a.map { it.checked })
        assertEquals(listOf(3, 14), a.map { it.box })
        val toggled = live.analyze("- [x] milk\n- [x] eggs").tasks
        assertEquals(a.map { it.key }, toggled.map { it.key })
        val moved = live.analyze("intro\n- [x] milk\n- [x] eggs").tasks
        assertEquals(a.map { it.key }, moved.map { it.key })
        // Two equal lines are told apart by their order.
        val twins = live.analyze("- [ ] a\n- [ ] a").tasks
        assertEquals(2, twins.map { it.key }.toSet().size)
    }

    @Test
    fun theCaretLeavesAPrefix() {
        val text = "intro\n- [ ] milk"
        val doc = LiveMarkdown().analyze(text)
        val content = text.indexOf("milk")
        // A tap in the gutter or at the line's start: the content's start.
        assertEquals(content, doc.clampCaret(0, content - 3))
        assertEquals(content, doc.clampCaret(0, 6))
        // A step left from the content's start: the end of the line above.
        assertEquals(5, doc.clampCaret(content, content - 1))
        // Elsewhere it stays.
        assertEquals(content + 2, doc.clampCaret(0, content + 2))
        assertEquals(3, doc.clampCaret(0, 3))
        // An empty item: its end.
        val empty = LiveMarkdown().analyze("# ")
        assertEquals(2, empty.clampCaret(-1, 0))
    }

    @Test
    fun backspaceAtABlocksStartLiftsIt() {
        fun lift(text: String): String {
            val caret = text.indexOf('|')
            val t = text.removeRange(caret, caret + 1)
            val e = liftBlock(t, lineAt(t, caret))
            val out = e.applyTo(t)
            return out.substring(0, e.selection.start) + "|" + out.substring(e.selection.start)
        }
        assertEquals("|milk", lift("- [ ] |milk"))
        assertEquals("|Plan", lift("# |Plan"))
        assertEquals("|said", lift("> |said"))
        assertEquals("- a\n- |b", lift("- a\n  - |b"))
        assertEquals("- [ ] a\n|", lift("- [ ] a\n- [ ] |"))
    }

    @Test
    fun anEditReadsOnlyTheLinesItChanged() {
        val live = LiveMarkdown()
        val text = longText()
        live.analyze(text)
        // Every line but the code block's body and closing fence (read as code, not as Markdown).
        assertEquals(text.count { it == '\n' } + 1 - 2, live.parsed)
        val at = text.indexOf("item 500") + 4
        live.analyze(text.substring(0, at) + "x" + text.substring(at))
        assertEquals(1, live.parsed)
        // The same text again is the last analysis.
        val doc = live.analyze(text.substring(0, at) + "x" + text.substring(at))
        assertEquals(1, live.parsed)
        assertNull(doc.tasks.firstOrNull { it.key.isEmpty() })
    }

    @Test
    fun aKeystrokeInALongDescriptionStaysWellUnderAFrame() {
        val live = LiveMarkdown()
        val text = longText()
        assertTrue(text.length >= 30_000)
        live.analyze(text)
        // Warm up, then the median of keystrokes (one line changed each) on the JVM: a cheap phone is ~10× slower,
        // a frame is 16 ms.
        val times = (0 until 60).map { n ->
            val at = text.indexOf("item ${n * 10}") + 4
            val edited = text.substring(0, at) + "x" + text.substring(at)
            val t0 = System.nanoTime()
            val doc = live.analyze(edited)
            doc.tasks
            doc.paragraphs
            System.nanoTime() - t0
        }.drop(20).sorted()
        val medianMs = times[times.size / 2] / 1e6
        assertTrue(medianMs < 1.5, "a keystroke's analysis took $medianMs ms")
        // Each edit starts from the original text: the line edited before is back as it was, and the one edited now.
        assertFalse(live.parsed > 2)
    }

    @Test
    fun aClipFromTheFieldStandsForItsSource() {
        val zw = "\u200B"
        val text = "intro\n# H\nbody"
        val doc = LiveMarkdown().analyze(text)
        // What the field shows differs at the paragraphs' line breaks only.
        assertEquals("intro$zw# H${zw}body", doc.shown(0, text.length))
        // A copy: the selection's shown text, while it is selected or once the copy has collapsed it.
        val selected = doc.selected(TextRange(6, 14))
        assertEquals("# H\nbody", sourceOfClip("# H${zw}body", selected, null))
        assertEquals("# H\nbody", sourceOfClip("# H${zw}body", null, selected))
        // A cut: the platform reports the clip once the selection is gone from the text.
        assertEquals("# H\nbody", sourceOfClip("# H${zw}body", null, Shown("# H${zw}body", "# H\nbody")))
        // Not the field's, or nothing to change.
        assertNull(sourceOfClip("other${zw}text", selected, null))
        assertNull(sourceOfClip("# H\nbody", selected, null))
        val own = LiveMarkdown().analyze("a${zw}b")
        assertNull(sourceOfClip("a${zw}b", own.selected(TextRange(0, 3)), null))
    }

    /** About 40 000 characters of what descriptions hold: headings, checklists, emphasis, links, a code block. */
    private fun longText(): String = buildString {
        for (i in 0 until 1200) {
            when (i % 10) {
                0 -> append("## Section $i\n")
                1 -> append("Some **bold** and *italic* text with a [link](https://example.com/$i) in item $i\n")
                2, 3, 4 -> append("- [ ] item $i to do with `code`\n")
                5 -> append("- [x] item $i done\n")
                6 -> append("  - nested item $i\n")
                7 -> append("> a quote in item $i\n")
                else -> append("1. item $i numbered\n")
            }
        }
        append("```\nval x = 1\n```")
    }
}
