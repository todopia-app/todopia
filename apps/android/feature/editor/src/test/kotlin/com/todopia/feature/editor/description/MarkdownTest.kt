package com.todopia.feature.editor.description

import androidx.compose.ui.graphics.Color
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MarkdownTest {
    private val att = "att:018f0000-0000-7000-8000-000000000001"

    private fun text(spans: List<MdSpan>): String = spans.joinToString("") {
        when (it) {
            is MdSpan.Text -> it.text
            is MdSpan.Link -> text(it.children)
            is MdSpan.Attachment -> "[" + it.name + "]"
        }
    }

    @Test
    fun headingsParagraphsAndRules() {
        val b = parseMarkdown("# Title\n\nFirst line\nsecond line\n\n---\n### Small")
        assertEquals(1, (b[0] as MdBlock.Heading).level)
        assertEquals("First line second line", text((b[1] as MdBlock.Paragraph).spans))
        assertTrue(b[2] is MdBlock.Rule)
        assertEquals(3, (b[3] as MdBlock.Heading).level)
    }

    @Test
    fun aTickTickHighlightIsBold() {
        val spans = (parseMarkdown("before ==Сделай цель!!!== after").single() as MdBlock.Paragraph).spans
        assertEquals("before Сделай цель!!! after", text(spans))
        assertTrue(spans.any { it is MdSpan.Text && it.bold && it.text == "Сделай цель!!!" })
        // An equals sign alone is text.
        assertEquals("a = b == c", text((parseMarkdown("a = b == c").single() as MdBlock.Paragraph).spans))
    }

    @Test
    fun anHtmlCommentIsNotShown() {
        // TickTick's backup marks a folded heading so (owner 2026-11-24: it showed in the description).
        val b = parseMarkdown("## Будни <!-- {\"folded\":true} -->\ntext <!-- a --> more")
        assertEquals("Будни ", text((b[0] as MdBlock.Heading).spans))
        assertEquals("text  more", text((b[1] as MdBlock.Paragraph).spans))
        // An unclosed one is text.
        assertEquals("a <!-- b", text((parseMarkdown("a <!-- b").single() as MdBlock.Paragraph).spans))
    }

    @Test
    fun aHardBreakKeepsItsLine() {
        val b = parseMarkdown("one  \ntwo")
        assertEquals("one\ntwo", text((b.single() as MdBlock.Paragraph).spans))
    }

    @Test
    fun listsAndTheirDepth() {
        val b = parseMarkdown("- one\n  - nested\n1. first\n- [ ] todo\n- [x] done")
        val items = b.filterIsInstance<MdBlock.Item>()
        assertEquals(listOf(0, 1, 0, 0, 0), items.map { it.depth })
        assertEquals(listOf("•", "•", "1.", "•", "•"), items.map { it.marker })
        assertEquals(listOf(null, null, null, false, true), items.map { it.checked })
        assertEquals("todo", text(items[3].spans))
    }

    @Test
    fun aTaskItemToggles() {
        val md = "intro\n- [ ] a\n- [x] b\n* [X] c"
        assertEquals("intro\n- [x] a\n- [x] b\n* [X] c", toggleTask(md, 1))
        assertEquals("intro\n- [ ] a\n- [ ] b\n* [X] c", toggleTask(md, 2))
        assertEquals("intro\n- [ ] a\n- [x] b\n* [ ] c", toggleTask(md, 3))
        assertNull(toggleTask(md, 0))
        assertNull(toggleTask(md, 9))
    }

    @Test
    fun theBlockRecordsItsLine() {
        val b = parseMarkdown("a\n\n- [ ] x")
        assertEquals(2, b.filterIsInstance<MdBlock.Item>().single().line)
    }

    @Test
    fun quotesCodeAndTables() {
        val b = parseMarkdown("> quoted\n\n```\ncode here\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |")
        assertEquals("quoted", text((b[0] as MdBlock.Quote).spans))
        assertEquals("code here", (b[1] as MdBlock.Code).text)
        assertEquals(listOf(listOf("a", "b"), listOf("1", "2")), (b[2] as MdBlock.Table).rows)
    }

    @Test
    fun inlineEmphasisCodeAndLinks() {
        val s =
            parseInline(
                "**bold** and *it* and ~~gone~~ and `code` and [site](https://example.com) and ![pic](https://x/y.png)"
            )
        assertEquals("bold and it and gone and code and site and pic", text(s))
        assertTrue(s.any { it is MdSpan.Text && it.text == "bold" && it.bold })
        assertTrue(s.any { it is MdSpan.Text && it.text == "it" && it.italic })
        assertTrue(s.any { it is MdSpan.Text && it.text == "gone" && it.strike })
        assertTrue(s.any { it is MdSpan.Text && it.text == "code" && it.code })
        assertEquals("https://example.com", s.filterIsInstance<MdSpan.Link>().single().url)
    }

    @Test
    fun nestedEmphasisAndIntrawordUnderscores() {
        val s = parseInline("**bold *and italic***")
        assertTrue(s.any { it is MdSpan.Text && it.text == "and italic" && it.bold && it.italic })
        assertEquals("snake_case_name", text(parseInline("snake_case_name")))
    }

    @Test
    fun attachmentReferencesAreChips() {
        val s = parseInline("see [report.pdf]($att) and ![shot]($att?w=50)")
        val chips = s.filterIsInstance<MdSpan.Attachment>()
        assertEquals(listOf("report.pdf", "shot"), chips.map { it.name })
        assertEquals(listOf(false, true), chips.map { it.image })
        assertEquals("018f0000-0000-7000-8000-000000000001", chips[0].id)
    }

    @Test
    fun entitiesTheEditorWritesAreShownDecoded() {
        assertEquals("a & b < c > d", text(parseInline("a &amp; b &lt; c &gt; d")))
        assertEquals(" x", decodeEntities("&#32;x"))
        assertEquals("&unknown;", decodeEntities("&unknown;"))
    }

    @Test
    fun bareAddressesBecomeLinks() {
        val s = parseInline("go to https://example.com/a?b=1, now")
        assertEquals("https://example.com/a?b=1", s.filterIsInstance<MdSpan.Link>().single().url)
        assertEquals("go to https://example.com/a?b=1, now", text(s))
    }

    @Test
    fun anEscapeIsLiteral() {
        assertEquals("*not bold*", text(parseInline("\\*not bold\\*")))
    }

    @Test
    fun emptyTextHasNoBlocks() {
        assertEquals(emptyList(), parseMarkdown(""))
        assertEquals(emptyList(), parseMarkdown("\n\n"))
    }

    @Test
    fun onlyHttpHttpsAndMailtoTargetsAreOpenable() {
        for (ok in listOf("https://example.com", "http://a.b/c?d=e", "HTTPS://X.COM", "mailto:me@example.com")) {
            assertTrue(isOpenableLink(ok), ok)
        }
        val bad = listOf(
            "example.com",
            "foo:",
            "file:///sdcard/x",
            "intent://x#Intent;end",
            "javascript:alert(1)",
            "/relative",
            "#top",
            "",
            "https:",
            "http://a b"
        )
        for (url in bad) assertTrue(!isOpenableLink(url), url)
    }

    @Test
    fun aLinkWithoutASchemeIsPlainTextAndAWebOneIsALink() {
        val spans = (parseMarkdown("[site](example.com) and [doc](https://example.com)")[0] as MdBlock.Paragraph).spans
        val out = annotate(spans, Color.Gray, Color.LightGray, Color.Blue) { }
        val links = out.getLinkAnnotations(0, out.length)
        assertEquals(1, links.size)
        assertEquals("doc", out.text.substring(links[0].start, links[0].end))
        assertEquals("site and doc", out.text)
    }
}
