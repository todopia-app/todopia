package com.todopia.model.search

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Ports web/src/lib/search/index-core.test.ts, without the device archive's cases (`archived`, `dropArchived`).

private const val DAY = 86_400_000L

private fun doc(
    id: String,
    title: String,
    description: String = "",
    tags: List<String> = emptyList(),
    done: Boolean = false,
    completedAt: Long = 0
) = IndexDoc(id, title, description, tags, done, completedAt)

/** A core whose tags `g-name` are live with that name. */
private fun withTags(vararg names: String): IndexCore = IndexCore().also { core ->
    core.tags(names.map { TagName("g-$it", it) }, emptyList())
}

private fun ids(core: IndexCore, q: String, limit: Int = 20): List<String> =
    core.query(q, emptyList(), limit, limit).open.map { it.id }

private fun q(core: IndexCore, text: String, tags: List<List<String>> = emptyList(), open: Int = 20, done: Int = 20) =
    core.query(text, tags, open, done)

private fun idsOf(hits: List<SearchHit>) = hits.map { it.id }

class IndexCoreTest {
    @Test
    fun `finds a task by a title word and by a prefix`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Buy groceries"), doc("b", "Call the dentist")))
        assertEquals(listOf("a"), ids(core, "groceries"))
        assertEquals(listOf("a"), ids(core, "groc"))
        assertEquals(listOf("b"), ids(core, "den"))
    }

    @Test
    fun `requires every term (AND)`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Buy milk"), doc("b", "Buy bread and milk"), doc("c", "Bread")))
        assertEquals(listOf("a", "b"), ids(core, "buy milk").sorted())
        assertEquals(listOf("b"), ids(core, "milk bread"))
    }

    @Test
    fun `fuzzy matches (edit distance 1) only from 4 characters`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Meeting notes"), doc("b", "Cat photo")))
        assertEquals(listOf("a"), ids(core, "meting")) // missing letter, 6 chars
        assertEquals(listOf("a"), ids(core, "notez")) // wrong letter, 5 chars
        assertEquals(listOf("b"), ids(core, "catt")) // 4 chars, prefix + fuzzy
        assertEquals(emptyList(), ids(core, "cxt")) // 3 chars: no fuzzy
        assertEquals(emptyList(), ids(core, "cot"))
    }

    @Test
    fun `does not fuzzy match at distance 2`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Meeting")))
        assertEquals(emptyList(), ids(core, "mtng"))
    }

    @Test
    fun `finds by tag and by description`() {
        val core = withTags("finance", "home")
        core.upsert(
            listOf(
                doc("a", "Plan", "the quarterly budget review", listOf("g-finance")),
                doc("b", "Other", "", listOf("g-home"))
            )
        )
        assertEquals(listOf("a"), ids(core, "finance"))
        assertEquals(listOf("a"), ids(core, "budget"))
        assertEquals(listOf("b"), ids(core, "home"))
    }

    @Test
    fun `ranks title above tag above description`() {
        val core = withTags("rocket")
        core.upsert(
            listOf(
                doc("desc", "Zzz", "rocket"),
                doc("tag", "Zzz", "", listOf("g-rocket")),
                doc("title", "rocket", "")
            )
        )
        assertEquals(listOf("title", "tag", "desc"), ids(core, "rocket"))
    }

    @Test
    fun `splits on punctuation`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "e-mail, phone/sms")))
        assertEquals(listOf("a"), ids(core, "mail"))
        assertEquals(listOf("a"), ids(core, "sms"))
    }

    @Test
    fun `normalizes terms, case, accents, ё, й`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Ёлка"), doc("b", "Йод"), doc("c", "Café crème")))
        assertEquals(listOf("a"), ids(core, "ЕЛКА"))
        assertEquals(listOf("b"), ids(core, "иод"))
        assertEquals(listOf("c"), ids(core, "cafe creme"))
        assertEquals(listOf("c"), ids(core, "CAFÉ"))
    }

    @Test
    fun `upsert replaces a document already present`() {
        val core = withTags("oldtag", "newtag")
        core.upsert(listOf(doc("a", "old title", "", listOf("g-oldtag"))))
        core.upsert(listOf(doc("a", "new title", "", listOf("g-newtag"))))
        assertEquals(emptyList(), ids(core, "old"))
        assertEquals(emptyList(), ids(core, "oldtag"))
        assertEquals(listOf("a"), ids(core, "new"))
        assertEquals(listOf("a"), ids(core, "newtag"))
        assertEquals(1, core.size)
    }

    @Test
    fun `upsert with the same id twice in one batch keeps the last`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "first"), doc("a", "second")))
        assertEquals(emptyList(), ids(core, "first"))
        assertEquals(listOf("a"), ids(core, "second"))
    }

    @Test
    fun `remove drops documents and ignores unknown ids`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "alpha task"), doc("b", "alpha other")))
        core.remove(listOf("a", "nope"))
        assertEquals(listOf("b"), ids(core, "alpha"))
        core.remove(listOf("b"))
        assertEquals(emptyList(), ids(core, "alpha"))
    }

    @Test
    fun `a removed id can be added again`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "alpha")))
        core.remove(listOf("a"))
        core.upsert(listOf(doc("a", "beta")))
        assertEquals(emptyList(), ids(core, "alpha"))
        assertEquals(listOf("a"), ids(core, "beta"))
    }

    @Test
    fun `caps hits at the limit and returns score and matched terms`() {
        val core = IndexCore()
        core.upsert(List(30) { doc("t$it", "common word $it") })
        val r = core.query("common", emptyList(), 5, 5)
        assertEquals(5, r.open.size)
        assertEquals(30, r.openTotal)
        assertTrue(r.open[0].score > 0)
        assertEquals(listOf("common"), r.open[0].terms)
    }

    @Test
    fun `an empty or blank query has no hits, an empty index too`() {
        val core = IndexCore()
        assertEquals(SearchResult.EMPTY, core.query("x", emptyList(), 5, 5))
        core.upsert(listOf(doc("a", "alpha")))
        assertEquals(SearchResult.EMPTY, core.query("", emptyList(), 5, 5))
        assertEquals(SearchResult.EMPTY, core.query("   ", emptyList(), 5, 5))
        val capped = core.query("alpha", emptyList(), 0, 0)
        assertEquals(emptyList(), capped.open)
        assertEquals(1, capped.openTotal) // the totals count what matches, the caps only cut the hits
    }

    @Test
    fun `a prefix match ranks below an exact one and the terms name the indexed word`() {
        val core = IndexCore()
        core.upsert(listOf(doc("exact", "plan"), doc("prefix", "planning")))
        val hits = core.query("plan", emptyList(), 5, 5).open
        assertEquals(listOf("exact", "prefix"), idsOf(hits))
        assertEquals(listOf("planning"), hits[1].terms)
    }

    @Test
    fun `equal scores keep the indexing order`() {
        val core = IndexCore()
        core.upsert(listOf(doc("b", "same"), doc("a", "same"), doc("c", "same")))
        assertEquals(listOf("b", "a", "c"), ids(core, "same"))
    }
}

class IndexCoreOpenDoneTest {
    @Test
    fun `splits hits by done, cuts each group at its own limit and counts the totals`() {
        val core = IndexCore()
        core.upsert(
            List(7) { doc("o$it", "common $it") } +
                List(5) { doc("d$it", "common $it", done = true, completedAt = (it + 1) * DAY) }
        )
        val r = q(core, "common", open = 3, done = 2)
        assertEquals(3, r.open.size)
        assertEquals(2, r.done.size)
        assertEquals(7, r.openTotal)
        assertEquals(5, r.doneTotal)
        assertTrue(r.open.all { it.id.startsWith("o") })
        assertTrue(r.done.all { it.id.startsWith("d") })
    }

    @Test
    fun `a hit carries its score, matched terms and inTitle`() {
        val core = IndexCore()
        core.upsert(listOf(doc("t", "rocket plan"), doc("d", "plan", "launch a rocket soon")))
        val byId = q(core, "rocket").open.associateBy { it.id }
        assertTrue(byId.getValue("t").inTitle)
        assertEquals(listOf("rocket"), byId.getValue("t").terms)
        assertTrue(byId.getValue("t").score > 0)
        assertNull(byId.getValue("t").snippet)
        assertFalse(byId.getValue("d").inTitle)
        assertEquals(listOf("rocket"), byId.getValue("d").terms)
    }
}

class IndexCoreSnippetTest {
    @Test
    fun `a description-only hit has a snippet of at most 90 characters with ranges on the matched words`() {
        val filler = (0 until 30).joinToString(" ") { "filler$it" }
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Plan", "$filler budget $filler")))
        val hit = q(core, "budget").open[0]
        assertFalse(hit.inTitle)
        val s = checkNotNull(hit.snippet)
        assertTrue(s.text.length <= 90)
        assertTrue(s.text.startsWith("…") && s.text.endsWith("…"))
        assertEquals(listOf("budget"), s.ranges.map { s.text.substring(it.start, it.end) })
    }

    @Test
    fun `marks the word a fuzzy or prefix query matched`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Plan", "the quarterly budget review")))
        for (text in listOf("budg", "budjet")) {
            val s = checkNotNull(q(core, text).open[0].snippet)
            assertEquals(listOf("budget"), s.ranges.map { s.text.substring(it.start, it.end) })
        }
    }

    @Test
    fun `a title hit has no snippet, a tag-only match has none either`() {
        val core = withTags("finance")
        core.upsert(listOf(doc("a", "budget", "budget again"), doc("b", "Zzz", "nothing", listOf("g-finance"))))
        assertNull(q(core, "budget").open[0].snippet)
        val b = q(core, "finance").open[0]
        assertEquals("b", b.id)
        assertFalse(b.inTitle)
        assertNull(b.snippet)
    }

    @Test
    fun `snippets come from the plain description as indexed, whatever is cut`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Plan", "line one\nthe needle line")))
        assertEquals("line one the needle line", q(core, "needle").open[0].snippet?.text)
    }

    @Test
    fun `a hit deep in a long description gets a bounded snippet around the match`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "Plan", "${"filler ".repeat(500)}needle ${"filler ".repeat(500)}")))
        val s = checkNotNull(q(core, "needle").open[0].snippet)
        assertTrue(s.text.length <= 90)
        assertEquals(listOf("needle"), s.ranges.map { s.text.substring(it.start, it.end) })
    }
}

class IndexCoreTagsTest {
    @Test
    fun `a word matching a tag name finds the task`() {
        val core = withTags("errands")
        core.upsert(listOf(doc("a", "x", "", listOf("g-errands")), doc("b", "y")))
        assertEquals(listOf("a"), ids(core, "errands"))
    }

    @Test
    fun `a tag never named is not searchable by its id`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "x", "", listOf("g-ghost"))))
        assertEquals(emptyList(), ids(core, "ghost"))
    }

    @Test
    fun `a rename re-indexes the documents carrying the tag`() {
        val core = withTags("errands")
        core.upsert(listOf(doc("a", "x", "", listOf("g-errands")), doc("b", "y")))
        core.tags(listOf(TagName("g-errands", "chores")), emptyList())
        assertEquals(emptyList(), ids(core, "errands"))
        assertEquals(listOf("a"), ids(core, "chores"))
    }

    @Test
    fun `a tag removed from the live set stops matching, restoring it matches again`() {
        val core = withTags("errands")
        core.upsert(listOf(doc("a", "x", "", listOf("g-errands"))))
        core.tags(emptyList(), listOf("g-errands"))
        assertEquals(emptyList(), ids(core, "errands"))
        core.tags(listOf(TagName("g-errands", "errands")), emptyList())
        assertEquals(listOf("a"), ids(core, "errands"))
    }

    @Test
    fun `a tag message re-indexes documents that arrived before the tag`() {
        val core = IndexCore()
        core.upsert(listOf(doc("a", "x", "", listOf("g-late"))))
        assertEquals(emptyList(), ids(core, "late"))
        core.tags(listOf(TagName("g-late", "late")), emptyList())
        assertEquals(listOf("a"), ids(core, "late"))
    }

    @Test
    fun `links on and off re-index the document`() {
        val core = withTags("urgent")
        core.upsert(listOf(doc("a", "x")))
        core.links(listOf("a" to "g-urgent"), emptyList())
        assertEquals(listOf("a"), ids(core, "urgent"))
        core.links(emptyList(), listOf("a" to "g-urgent"))
        assertEquals(emptyList(), ids(core, "urgent"))
    }

    @Test
    fun `a links message for an unknown document applies when the document arrives`() {
        val core = withTags("urgent")
        core.links(listOf("late" to "g-urgent"), emptyList())
        assertEquals(emptyList(), ids(core, "urgent"))
        core.upsert(listOf(doc("late", "x", "", listOf("g-urgent"))))
        assertEquals(listOf("late"), ids(core, "urgent"))
    }

    @Test
    fun `an upsert replaces the tag ids a document had`() {
        val core = withTags("one", "two")
        core.upsert(listOf(doc("a", "x", "", listOf("g-one"))))
        core.upsert(listOf(doc("a", "x", "", listOf("g-two"))))
        assertEquals(emptyList(), ids(core, "one"))
        assertEquals(listOf("a"), ids(core, "two"))
        assertEquals(0, q(core, "", listOf(listOf("g-one"))).openTotal)
    }

    @Test
    fun `a removed document leaves the tag sets`() {
        val core = withTags("t")
        core.upsert(listOf(doc("a", "x", "", listOf("g-t"))))
        core.remove(listOf("a"))
        assertEquals(0, q(core, "", listOf(listOf("g-t"))).openTotal)
    }
}

class IndexCoreTagFilterTest {
    private fun tagged(): IndexCore {
        val core = withTags("a", "b", "c")
        core.upsert(
            listOf(
                doc("1", "buy milk", "", listOf("g-a")),
                doc("2", "buy bread", "", listOf("g-b")),
                doc("3", "buy eggs", "", listOf("g-a", "g-b")),
                doc("4", "sell car", "", listOf("g-c"))
            )
        )
        return core
    }

    @Test
    fun `ANDs across groups and ORs within one`() {
        val core = tagged()
        assertEquals(listOf("3"), idsOf(q(core, "", listOf(listOf("g-a"), listOf("g-b"))).open))
        assertEquals(listOf("1", "2", "3"), idsOf(q(core, "", listOf(listOf("g-a", "g-b"))).open).sorted())
        assertEquals(listOf("3"), idsOf(q(core, "", listOf(listOf("g-a", "g-c"), listOf("g-b"))).open))
    }

    @Test
    fun `filters a text query the same way`() {
        val core = tagged()
        assertEquals(listOf("1", "3"), idsOf(q(core, "buy", listOf(listOf("g-a"))).open).sorted())
        assertEquals(listOf("3"), idsOf(q(core, "buy", listOf(listOf("g-a"), listOf("g-b"))).open))
        assertEquals(0, q(core, "sell", listOf(listOf("g-a"))).openTotal)
    }

    @Test
    fun `an empty group matches nothing`() {
        val core = tagged()
        assertEquals(0, q(core, "", listOf(emptyList())).openTotal)
        assertEquals(0, q(core, "buy", listOf(emptyList())).openTotal)
    }

    @Test
    fun `tag-only open by id descending, done by completion descending, with totals and caps`() {
        val core = withTags("t")
        core.upsert(
            listOf(
                doc("0001", "x", "", listOf("g-t")),
                doc("0003", "x", "", listOf("g-t")),
                doc("0002", "x", "", listOf("g-t")),
                doc("d1", "x", "", listOf("g-t"), done = true, completedAt = 5 * DAY),
                doc("d2", "x", "", listOf("g-t"), done = true, completedAt = 9 * DAY),
                doc("d3", "x", "", listOf("g-t"), done = true, completedAt = 7 * DAY),
                doc("none", "x")
            )
        )
        val r = q(core, "", listOf(listOf("g-t")), 2, 2)
        assertEquals(listOf("0003", "0002"), idsOf(r.open))
        assertEquals(listOf("d2", "d3"), idsOf(r.done))
        assertEquals(3, r.openTotal)
        assertEquals(3, r.doneTotal)
        assertEquals(SearchHit("0003", 0.0, emptyList(), false), r.open[0])
    }

    @Test
    fun `tag-only ties in completion order fall back to id descending`() {
        val core = withTags("t")
        core.upsert(
            listOf(
                doc("a", "x", "", listOf("g-t"), done = true, completedAt = DAY),
                doc("c", "x", "", listOf("g-t"), done = true, completedAt = DAY),
                doc("b", "x", "", listOf("g-t"), done = true, completedAt = DAY)
            )
        )
        assertEquals(listOf("c", "b", "a"), idsOf(q(core, "", listOf(listOf("g-t"))).done))
    }

    @Test
    fun `tag-only skips tag links of documents that were never indexed`() {
        val core = withTags("t")
        core.links(listOf("ghost" to "g-t"), emptyList())
        assertEquals(0, q(core, "", listOf(listOf("g-t"))).openTotal)
    }

    @Test
    fun `text that tokenizes to nothing is empty, a tag query lists every carrier, no tags is empty`() {
        val core = withTags("gar")
        core.upsert(listOf(doc("a", "x", "", listOf("g-gar")), doc("b", "y")))
        for (text in listOf("-", " - ", "...", "́")) {
            assertEquals(listOf("a"), idsOf(q(core, text, listOf(listOf("g-gar"))).open), text)
            assertEquals(0, q(core, text).openTotal, text)
        }
    }
}
