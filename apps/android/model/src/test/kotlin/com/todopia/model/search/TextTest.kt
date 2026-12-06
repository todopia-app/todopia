package com.todopia.model.search

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Ports web/src/lib/search/{normalize,query,markdown,highlight}.test.ts.

class NormalizeTest {
    @Test
    fun `lower-cases`() {
        assertEquals("inbox", normalize("Inbox"))
        assertEquals("aland", normalize("ÅLAND"))
    }

    @Test
    fun `treats ё as е and й as и`() {
        assertEquals("елка", normalize("Ёлка"))
        assertEquals("иод", normalize("йод"))
        assertEquals("иога еж", normalize("Йога Ёж"))
    }

    @Test
    fun `strips Latin accents`() {
        assertEquals("cafe creme", normalize("Café crème"))
        assertEquals("naive zoe nandu", normalize("naïve Zoë Ñandú"))
    }

    @Test
    fun `is the same for composed and decomposed input`() {
        assertEquals(normalize("é"), normalize("é"))
    }

    @Test
    fun `keeps digits, punctuation and spaces`() {
        assertEquals("3 days: view!", normalize("3 days: view!"))
        assertEquals("", normalize(""))
    }
}

class QueryTest {
    @Test
    fun `splits tag tokens from the text`() {
        assertEquals(ParsedQuery("b", listOf("a", "c")), parseQuery("#a b #c"))
        assertEquals(ParsedQuery("buy milk", emptyList()), parseQuery("buy milk"))
        assertEquals(ParsedQuery("buy milk", listOf("work")), parseQuery("  buy   #Work  milk "))
    }

    @Test
    fun `drops a lone hash`() {
        assertEquals(ParsedQuery("", emptyList()), parseQuery("#"))
        assertEquals(ParsedQuery("milk", emptyList()), parseQuery("# milk"))
    }

    @Test
    fun `removes zero-width characters`() {
        assertEquals(ParsedQuery("milk", listOf("work")), parseQuery("#wo​rk mi‍lk"))
        assertEquals(ParsedQuery("", emptyList()), parseQuery("#​"))
    }

    @Test
    fun `normalizes tag tokens and keeps Russian text`() {
        assertEquals(ParsedQuery("купить хлеб", listOf("елка")), parseQuery("#Ёлка купить хлеб"))
        assertEquals(ParsedQuery("", listOf("cafe")), parseQuery("#Café"))
    }

    @Test
    fun `treats a hash inside a word as text`() {
        assertEquals(ParsedQuery("c# notes", emptyList()), parseQuery("c# notes"))
    }

    private val tags = listOf(
        TagName("1", "Work"),
        TagName("2", "workout"),
        TagName("3", "Deep work"),
        TagName("4", "Ёлка"),
        TagName("5", "zero​width")
    )

    @Test
    fun `matches the live tags whose normalized name starts with the token`() {
        assertEquals(listOf(listOf("1", "2")), matchTags(listOf("work"), tags))
        assertEquals(listOf(listOf("3")), matchTags(listOf("deep"), tags))
        assertEquals(listOf(listOf("3")), matchTags(listOf("deep w"), tags))
        assertEquals(listOf(listOf("4")), matchTags(listOf("елка"), tags))
    }

    @Test
    fun `ignores zero-width characters in names`() {
        assertEquals(listOf(listOf("5")), matchTags(listOf("zerow"), tags))
    }

    @Test
    fun `one group per token, in order`() {
        assertEquals(listOf(listOf("1", "2"), listOf("4")), matchTags(listOf("work", "елка"), tags))
    }

    @Test
    fun `returns null when a token matches no tag, no tokens means no groups`() {
        assertNull(matchTags(listOf("work", "nope"), tags))
        assertNull(matchTags(listOf("x"), emptyList()))
        assertEquals(emptyList(), matchTags(emptyList(), tags))
    }
}

class PlainTextTest {
    @Test
    fun `returns plain text unchanged`() {
        assertEquals("buy milk", plainText("buy milk"))
        assertEquals("", plainText(""))
    }

    @Test
    fun `drops heading markers`() {
        assertEquals("Title Sub", plainText("# Title\n\n### Sub"))
    }

    @Test
    fun `drops list, task-list and quote markers`() {
        assertEquals("one two three", plainText("- one\n* two\n+ three"))
        assertEquals("first second", plainText("1. first\n2) second"))
        assertEquals("open done", plainText("- [ ] open\n- [x] done"))
        assertEquals("quoted deeper", plainText("> quoted\n>> deeper"))
        assertEquals("nested", plainText("  - nested"))
    }

    @Test
    fun `keeps link text without the URL`() {
        assertEquals("see the docs now", plainText("see [the docs](https://example.com/a?b=1) now"))
        assertEquals("t", plainText("[t](https://x.y \"title\")"))
    }

    @Test
    fun `drops att targets and keeps the names of attachments`() {
        val id = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d"
        assertEquals("Screenshot 10.04.png", plainText("![Screenshot 10.04.png](att:$id)"))
        assertEquals(
            "Screenshot.png invoice-2026-11.pdf",
            plainText("![Screenshot.png](att:$id?w=50)\n\n[invoice-2026-11.pdf](att:$id)")
        )
        assertEquals("see the log now", plainText("see [the log](att:$id) now"))
        assertEquals("a ] b [c] (d).png", plainText("![a \\] b \\[c\\] (d).png](att:$id)"))
    }

    @Test
    fun `keeps image alt text without the URL`() {
        assertEquals("a cat here", plainText("![a cat](cat.png) here"))
    }

    @Test
    fun `drops emphasis markers`() {
        assertEquals("bold and it and b and i and gone", plainText("**bold** and *it* and __b__ and _i_ and ~~gone~~"))
        assertEquals("both", plainText("***both***"))
    }

    @Test
    fun `keeps intraword underscores and arithmetic stars`() {
        assertEquals("snake_case_name", plainText("snake_case_name"))
        assertEquals("привет_мир_тест", plainText("привет_мир_тест"))
        assertEquals("слово жирно и курсив", plainText("слово *жирно* и _курсив_"))
        assertEquals("2*3*4", plainText("2*3*4"))
    }

    @Test
    fun `keeps code text and drops the markers`() {
        assertEquals("run make check now", plainText("run `make check` now"))
        assertEquals("const a = 1;", plainText("```ts\nconst a = 1;\n```"))
        assertEquals("# not a heading", plainText("~~~\n# not a heading\n~~~"))
    }

    @Test
    fun `does not apply emphasis inside code`() {
        assertEquals("a*b*c and *x*", plainText("`a*b*c` and `*x*`"))
    }

    @Test
    fun `keeps HTML-like text as text`() {
        assertEquals("use <div> and <b>x</b>", plainText("use <div> and <b>x</b>"))
    }

    @Test
    fun `unescapes backslash-escaped punctuation`() {
        assertEquals("*not emphasis*", plainText("\\*not emphasis\\*"))
    }

    @Test
    fun `drops horizontal rules`() {
        assertEquals("a b", plainText("a\n\n---\n\nb"))
    }

    @Test
    fun `collapses whitespace`() {
        assertEquals("a b c", plainText("a  \n\n\n b\t\tc  "))
    }

    // The editor stores & < > as entities and a leading space or tab as a numeric one; they must not become terms.
    @Test
    fun `decodes the named entities`() {
        assertEquals("a & b", plainText("a &amp; b"))
        assertEquals("x < y > z", plainText("x &lt; y &gt; z"))
    }

    @Test
    fun `decodes a numeric leading space or tab and collapses it`() {
        assertEquals("indented", plainText("&#32;indented"))
        assertEquals("tabbed", plainText("&#9;tabbed"))
        assertEquals("line one line two", plainText("line one\n&#32;&#32;line two"))
    }

    @Test
    fun `decodes quotes, hex references and astral code points`() {
        assertEquals("\"q\" 's' 't'", plainText("&quot;q&quot; &#39;s&#39; &apos;t&apos;"))
        assertEquals("AB", plainText("&#x41;&#X42;"))
        assertEquals("😀 ok", plainText("&#128512; ok"))
    }

    @Test
    fun `decodes once, amp lt is the text lt`() {
        assertEquals("&lt; and &amp;", plainText("&amp;lt; and &amp;amp;"))
    }

    @Test
    fun `leaves unknown or invalid references as text`() {
        assertEquals(
            "&foo; &#0; &#xD800; &#99999999; AT&T",
            plainText("&foo; &#0; &#xD800; &#99999999; AT&T")
        )
    }

    @Test
    fun `decodes inside code and after markup is gone`() {
        assertEquals("a & b and x < y", plainText("**a &amp; b** and `x &lt; y`"))
        assertEquals("R&D", plainText("[R&amp;D](https://x.y)"))
    }
}

private fun words(text: String, ranges: List<TextRange>) = ranges.map { text.substring(it.start, it.end) }

class MarkTermsTest {
    @Test
    fun `marks the words whose normalized form is a term`() {
        val text = "Buy groceries, then Groceries again"
        val ranges = markTerms(text, listOf("groceries"))
        assertEquals(listOf("groceries", "Groceries"), words(text, ranges))
        assertEquals(listOf(TextRange(4, 13), TextRange(20, 29)), ranges)
    }

    @Test
    fun `matches whole words only`() {
        assertEquals(emptyList(), markTerms("grocery store", listOf("groc")))
    }

    @Test
    fun `ranges index the original text with decomposed characters and ё`() {
        val text = "Café ёлка й x"
        assertEquals(listOf("Café", "ёлка", "й"), words(text, markTerms(text, listOf("cafe", "елка", "и"))))
        val precomposed = "Café крем"
        assertEquals(listOf("Café"), words(precomposed, markTerms(precomposed, listOf("cafe"))))
    }

    @Test
    fun `splits on punctuation as the index does`() {
        val text = "e-mail, phone/sms"
        assertEquals(listOf("mail", "sms"), words(text, markTerms(text, listOf("mail", "sms"))))
    }

    @Test
    fun `is empty for no terms or no text`() {
        assertEquals(emptyList(), markTerms("anything", emptyList()))
        assertEquals(emptyList(), markTerms("", listOf("a")))
    }

    @Test
    fun `hasTerms says whether a text has a searchable word`() {
        assertTrue(hasTerms("a"))
        assertFalse(hasTerms(""))
        assertFalse(hasTerms("-"))
        assertFalse(hasTerms(" ... "))
        assertFalse(hasTerms("́"))
    }
}

class SnippetTest {
    @Test
    fun `is null when nothing matches`() {
        assertNull(snippet("nothing to see", listOf("zebra")))
        assertNull(snippet("", listOf("a")))
    }

    @Test
    fun `returns a short text whole, with ranges on the matched words`() {
        val s = checkNotNull(snippet("the quarterly budget review", listOf("budget")))
        assertEquals("the quarterly budget review", s.text)
        assertEquals(listOf("budget"), words(s.text, s.ranges))
    }

    @Test
    fun `is at most 90 characters, starts at a word at most 30 before the match, with ellipses`() {
        val filler = (0 until 40).joinToString(" ") { "word$it" }
        val s = checkNotNull(snippet("$filler needle $filler", listOf("needle")))
        assertTrue(s.text.length <= 90)
        assertTrue(s.text.startsWith("…"))
        assertTrue(s.text.endsWith("…"))
        assertEquals(listOf("needle"), words(s.text, s.ranges))
        assertTrue(s.text.indexOf("needle") <= 32) // the ellipsis plus at most 30 characters
        // the first kept word is whole
        assertTrue(Regex("^word\\d+ ").containsMatchIn(s.text.substring(1)))
    }

    @Test
    fun `has no leading ellipsis when the match is within the first 30 characters`() {
        val s = checkNotNull(snippet("a needle ${"tail ".repeat(40)}", listOf("needle")))
        assertTrue(s.text.startsWith("a needle"))
        assertTrue(s.text.endsWith("…"))
        assertTrue(s.text.length <= 90)
    }

    @Test
    fun `has no trailing ellipsis when the text ends inside the window`() {
        val s = checkNotNull(snippet("${"head ".repeat(30)}needle end", listOf("needle")))
        assertTrue(s.text.endsWith("needle end"))
        assertFalse(s.text.endsWith("…"))
        assertTrue(s.text.startsWith("…"))
    }

    @Test
    fun `marks every matched word inside the window and drops those outside`() {
        val s = checkNotNull(snippet("x needle y ${"pad ".repeat(60)} needle z", listOf("needle")))
        assertEquals(listOf("needle"), words(s.text, s.ranges))
    }

    @Test
    fun `turns line breaks into spaces without moving the ranges`() {
        val s = checkNotNull(snippet("first line\nsecond needle line", listOf("needle")))
        assertEquals("first line second needle line", s.text)
        assertEquals(listOf("needle"), words(s.text, s.ranges))
    }

    @Test
    fun `honours another width`() {
        val s = checkNotNull(snippet("${"pad ".repeat(30)}needle ${"pad ".repeat(30)}", listOf("needle"), 40))
        assertTrue(s.text.length <= 40)
        assertEquals(listOf("needle"), words(s.text, s.ranges))
    }

    @Test
    fun `never cuts a surrogate pair at the end`() {
        val s = checkNotNull(snippet("w match ${"😀".repeat(60)}", listOf("match")))
        assertTrue(s.text.length <= 90)
        assertTrue(s.text.endsWith("…"))
        assertFalse(Regex("[\\uD800-\\uDBFF]…$").containsMatchIn(s.text))
        assertFalse(Regex("(?<![\\uD800-\\uDBFF])[\\uDC00-\\uDFFF]").containsMatchIn(s.text))
    }

    @Test
    fun `never separates a combining mark from its base letter at the end`() {
        val s = checkNotNull(snippet("a match ${"é".repeat(60)}", listOf("match")))
        assertTrue(s.text.length <= 90)
        val body = s.text.dropLast(1)
        assertFalse(body.endsWith("e")) // a base letter without its mark would have been cut apart
        assertTrue(body.endsWith("́"))
    }

    @Test
    fun `stops scanning once the window is filled`() {
        val text = "needle ${"x ".repeat(100_000)}"
        val start = System.nanoTime()
        val s = checkNotNull(snippet(text, listOf("needle")))
        assertTrue((System.nanoTime() - start) / 1_000_000 < 200)
        assertEquals(listOf(TextRange(0, 6)), s.ranges)
    }
}
