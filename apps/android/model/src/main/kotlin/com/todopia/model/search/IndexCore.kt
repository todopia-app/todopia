// Port of web/src/lib/search/index-core.ts, with MiniSearch's semantics written out (the web's index library has no
// Kotlin counterpart; the dependency would cost more than the ~150 lines it saves)
package com.todopia.model.search

import java.util.TreeMap
import kotlin.math.abs
import kotlin.math.ln

/**
 * A task as it crosses to the index. [description] is plain text already ([plainText] of the markdown); [tagIds] are
 * ids, named by [IndexCore.tags]; [completedAt] is milliseconds (0 when none).
 */
internal data class IndexDoc(
    val id: String,
    val title: String,
    val description: String,
    val tagIds: Collection<String>,
    val done: Boolean,
    val completedAt: Long
)

/**
 * A matched task. [terms] are the indexed terms the query matched (none for a tag-only query: `[]`), [inTitle] says a
 * matched term matched the title; [snippet] is about 90 characters of the description around the first match, for a
 * hit not found in its title.
 */
data class SearchHit(
    val id: String,
    val score: Double,
    val terms: List<String>,
    val inTitle: Boolean,
    val snippet: Snippet? = null
)

/** Open and done hits apart, each cut at its limit; the totals count every match. */
data class SearchResult(val open: List<SearchHit>, val done: List<SearchHit>, val openTotal: Int, val doneTotal: Int) {
    companion object {
        val EMPTY = SearchResult(emptyList(), emptyList(), 0, 0)
    }
}

private const val TITLE = 0
private const val DESCRIPTION = 1
private const val TAGS = 2
private val FIELD_BOOST = doubleArrayOf(3.0, 1.0, 2.0)

// BM25+ as MiniSearch defaults it.
private const val BM25_K = 1.2
private const val BM25_B = 0.7
private const val BM25_D = 0.5
private const val PREFIX_WEIGHT = 0.375
private const val FUZZY_WEIGHT = 0.45

/** The shortest term that matches fuzzily (edit distance 1). */
private const val FUZZY_FROM = 4

private class Doc(val id: String, val seq: Int) {
    var title = ""
    var description = ""
    var done = false
    var completedAt = 0L
    val fieldLength = IntArray(3)
    var terms: Set<Term> = emptySet()
    var indexed = false
}

private class Term(val text: String) {
    /** Per field, the term's frequency in each document that holds it. */
    val postings = arrayOfNulls<HashMap<Doc, Int>>(3)
}

/** The edit distance (insert, delete, substitute) of two terms when it is at most 1, else 2. */
private fun distanceUpToOne(a: String, b: String): Int {
    if (a == b) return 0
    if (abs(a.length - b.length) > 1) return 2
    if (a.length == b.length) {
        var mismatches = 0
        for (i in a.indices) if (a[i] != b[i] && ++mismatches > 1) return 2
        return 1
    }
    val (short, long) = if (a.length < b.length) a to b else b to a
    var i = 0
    while (i < short.length && short[i] == long[i]) i++
    return if (long.regionMatches(i + 1, short, i, short.length - i)) 1 else 2
}

private fun bm25(tf: Int, matching: Int, total: Int, fieldLength: Int, avgFieldLength: Double): Double {
    val invDocFreq = ln(1 + (total - matching + 0.5) / (matching + 0.5))
    return invDocFreq *
        (BM25_D + tf * (BM25_K + 1) / (tf + BM25_K * (1 - BM25_B + BM25_B * fieldLength / avgFieldLength)))
}

/**
 * A document's match: the score and the indexed terms it matched ([names], in the order they were found) with the
 * fields each matched in ([masks], one bit per field).
 */
private class Acc(var score: Double) {
    val names = ArrayList<String>(2)
    val masks = ArrayList<Int>(2)

    fun add(term: String, field: Int) {
        val i = names.indexOf(term)
        if (i < 0) {
            names += term
            masks += 1 shl field
        } else {
            masks[i] = masks[i] or (1 shl field)
        }
    }

    /** MiniSearch's `Object.assign(match, other)`: an indexed term of [other] takes the fields it has there. */
    fun assign(other: Acc) {
        for (i in other.names.indices) {
            val at = names.indexOf(other.names[i])
            if (at < 0) {
                names += other.names[i]
                masks += other.masks[i]
            } else {
                masks[at] = other.masks[i]
            }
        }
    }
}

/** The best [k] of [items] by [cmp] (negative = first), without sorting all of them. */
private fun <T> topK(items: List<T>, k: Int, cmp: Comparator<T>): List<T> {
    if (k <= 0) return emptyList()
    if (items.size <= k) return items.sortedWith(cmp)
    val best = ArrayList<T>(k + 1)
    for (item in items) {
        if (best.size == k && cmp.compare(item, best[k - 1]) >= 0) continue
        var lo = 0
        var hi = best.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (cmp.compare(item, best[mid]) < 0) hi = mid else lo = mid + 1
        }
        best.add(lo, item)
        if (best.size > k) best.removeAt(best.size - 1)
    }
    return best
}

/**
 * The task index's logic: documents' plain text and tag sets, so a tag rename or a link change is one small call.
 * Fields title (boost 3), tags (2), description (1); prefix on every term; fuzzy distance 1 for terms of 4+
 * characters; every term must match (AND); terms are [normalize]d; the tokenizer splits on whitespace and
 * punctuation ([tokenize]). Scores are MiniSearch's (BM25+ with prefix weight 0.375 and fuzzy 0.45, summed over the
 * terms and multiplied by their number); equal scores keep the order the documents were (re)indexed in. Pure and
 * single-threaded: the owner confines it to one thread (the search thread).
 *
 * Not ported: the device archive's documents (`archived`, `dropArchived`; the Android client has no archive in v1,
 * spec §3).
 */
internal class IndexCore {
    private val docs = HashMap<String, Doc>()
    private var nextSeq = 0
    private val terms = TreeMap<String, Term>()
    private val termsByLength = HashMap<Int, HashSet<Term>>()
    private val totalLength = LongArray(3)

    /** Tag ids of a task, and the tasks of a tag: kept for ids not indexed yet too, so the order of calls does not matter. */
    private val docTags = HashMap<String, HashSet<String>>()
    private val tagDocs = HashMap<String, HashSet<String>>()

    /** The names of the live tags. */
    private val tagNames = HashMap<String, String>()

    val size: Int get() = docs.size

    private fun link(taskId: String, tagId: String) {
        docTags.getOrPut(taskId) { HashSet() }.add(tagId)
        tagDocs.getOrPut(tagId) { HashSet() }.add(taskId)
    }

    private fun unlink(taskId: String, tagId: String) {
        docTags[taskId]?.let { if (it.remove(tagId) && it.isEmpty()) docTags.remove(taskId) }
        tagDocs[tagId]?.let { if (it.remove(taskId) && it.isEmpty()) tagDocs.remove(tagId) }
    }

    private fun unlinkAll(taskId: String) {
        for (tagId in docTags[taskId]?.toList().orEmpty()) unlink(taskId, tagId)
    }

    private fun removeFromBucket(term: Term) {
        val bucket = termsByLength[term.text.length] ?: return
        bucket.remove(term)
        if (bucket.isEmpty()) termsByLength.remove(term.text.length)
    }

    private fun removeFromIndex(doc: Doc) {
        for (term in doc.terms) {
            for (f in 0..2) {
                val posting = term.postings[f] ?: continue
                posting.remove(doc)
                if (posting.isEmpty()) term.postings[f] = null
            }
            if (term.postings.all { it == null }) {
                terms.remove(term.text)
                removeFromBucket(term)
            }
        }
        doc.terms = emptySet()
        doc.indexed = false
        for (f in 0..2) totalLength[f] -= doc.fieldLength[f]
    }

    private fun addToIndex(doc: Doc, tagsText: String) {
        val indexed = LinkedHashSet<Term>()
        val texts = arrayOf(doc.title, doc.description, tagsText)
        for (f in 0..2) {
            val tokens = tokenize(texts[f])
            doc.fieldLength[f] = HashSet(tokens).size
            totalLength[f] += doc.fieldLength[f]
            for (token in tokens) {
                val processed = normalize(token)
                if (processed.isEmpty()) continue
                val term = terms.getOrPut(processed) {
                    Term(processed).also { termsByLength.getOrPut(processed.length) { HashSet() }.add(it) }
                }
                val posting = term.postings[f] ?: HashMap<Doc, Int>().also { term.postings[f] = it }
                posting[doc] = (posting[doc] ?: 0) + 1
                indexed += term
            }
        }
        doc.terms = indexed
        doc.indexed = true
    }

    /** (Re)indexes the document of [id] from its entry and its live tags' names. */
    private fun indexDoc(id: String) {
        var doc = docs[id] ?: return
        if (doc.indexed) {
            removeFromIndex(doc)
            // A replaced document is a new one for the order of equal scores.
            val old = doc
            doc = Doc(id, nextSeq++).also {
                it.title = old.title
                it.description = old.description
                it.done = old.done
                it.completedAt = old.completedAt
            }
            docs[id] = doc
        }
        val names = ArrayList<String>()
        for (tagId in docTags[id].orEmpty()) tagNames[tagId]?.let(names::add)
        addToIndex(doc, names.joinToString(" "))
    }

    private fun reindexTag(tagId: String) {
        for (id in tagDocs[tagId].orEmpty().toList()) indexDoc(id)
    }

    /** Add the documents; one whose id is already indexed is replaced, and its tag ids with it. */
    fun upsert(batch: List<IndexDoc>) {
        for (d in batch) {
            val doc = docs.getOrPut(d.id) { Doc(d.id, nextSeq++) }
            doc.title = d.title
            doc.description = d.description
            doc.done = d.done
            doc.completedAt = d.completedAt
            val keep = d.tagIds.toSet()
            for (tagId in docTags[d.id]?.toList().orEmpty()) if (tagId !in keep) unlink(d.id, tagId)
            for (tagId in d.tagIds) link(d.id, tagId)
            indexDoc(d.id)
        }
    }

    /** Drop the documents and their tag sets; an unknown id is ignored. */
    fun remove(ids: Collection<String>) {
        for (id in ids) {
            unlinkAll(id)
            docs.remove(id)?.takeIf { it.indexed }?.let(::removeFromIndex)
        }
    }

    /** Name the live tags ([set]) and drop the names of [remove]; the documents carrying a changed tag are re-indexed. */
    fun tags(set: List<TagName>, remove: Collection<String>) {
        for (t in set) {
            if (tagNames[t.id] == t.name) continue
            tagNames[t.id] = t.name
            reindexTag(t.id)
        }
        for (id in remove) if (tagNames.remove(id) != null) reindexTag(id)
    }

    /** Add and remove task-tag links; the documents present are re-indexed. A link of a document not indexed yet waits for it. */
    fun links(on: List<Pair<String, String>>, off: List<Pair<String, String>>) {
        val touched = LinkedHashSet<String>()
        for ((taskId, tagId) in on) {
            link(taskId, tagId)
            touched += taskId
        }
        for ((taskId, tagId) in off) {
            unlink(taskId, tagId)
            touched += taskId
        }
        for (id in touched) indexDoc(id)
    }

    private fun carries(id: String, groups: List<List<String>>): Boolean {
        val tags = docTags[id] ?: return false
        return groups.all { group -> group.any { it in tags } }
    }

    private fun hitOf(doc: Doc, score: Double, acc: Acc): SearchHit {
        var inTitle = false
        var inDescription = false
        for (mask in acc.masks) {
            if (mask and (1 shl TITLE) != 0) inTitle = true
            if (mask and (1 shl DESCRIPTION) != 0) inDescription = true
        }
        val terms = acc.names.toList()
        val s = if (!inTitle && inDescription) snippet(doc.description, terms) else null
        return SearchHit(doc.id, score, terms, inTitle, s)
    }

    /** One query term's matches: exact, prefix (weight by length) and, from [FUZZY_FROM] characters, edit distance 1. */
    private fun termResults(term: String): HashMap<Doc, Acc> {
        val results = HashMap<Doc, Acc>()
        val avg = DoubleArray(3) { if (docs.isEmpty()) 0.0 else totalLength[it].toDouble() / docs.size }

        fun collect(derived: Term, weight: Double) {
            for (f in 0..2) {
                val posting = derived.postings[f] ?: continue
                for ((doc, tf) in posting) {
                    val raw = bm25(tf, posting.size, docs.size, doc.fieldLength[f], avg[f])
                    val acc = results.getOrPut(doc) { Acc(0.0) }
                    acc.score += weight * FIELD_BOOST[f] * raw
                    acc.add(derived.text, f)
                }
            }
        }
        terms[term]?.let { collect(it, 1.0) }
        val prefixed = HashSet<String>()
        for ((text, derived) in terms.tailMap(term, true)) {
            if (!text.startsWith(term)) break
            val distance = text.length - term.length
            if (distance == 0) continue
            prefixed += text
            collect(derived, PREFIX_WEIGHT * text.length / (text.length + 0.3 * distance))
        }
        if (term.length >= FUZZY_FROM) {
            val fuzzy = ArrayList<Pair<Term, Int>>()
            for (length in term.length - 1..term.length + 1) {
                for (derived in termsByLength[length].orEmpty()) {
                    if (derived.text in prefixed) continue
                    val distance = distanceUpToOne(term, derived.text)
                    if (distance == 1) fuzzy += derived to distance
                }
            }
            // A set's order is not stable: the sum of float scores must not depend on it.
            fuzzy.sortBy { it.first.text }
            for ((derived, distance) in fuzzy) {
                collect(derived, FUZZY_WEIGHT * derived.text.length / (derived.text.length + distance))
            }
        }
        return results
    }

    private fun textQuery(text: String, groups: List<List<String>>, open: Int, done: Int): SearchResult {
        val queryTerms = LinkedHashSet<String>()
        for (token in tokenize(text)) normalize(token).takeIf { it.isNotEmpty() }?.let(queryTerms::add)
        var combined: HashMap<Doc, Acc>? = null
        for (term in queryTerms) {
            val results = termResults(term)
            val prev = combined
            if (prev == null) {
                combined = results
                continue
            }
            val next = HashMap<Doc, Acc>()
            for ((doc, b) in results) {
                val a = prev[doc] ?: continue
                a.assign(b)
                a.score += b.score
                next[doc] = a
            }
            combined = next
        }
        val ranked = ArrayList<Pair<Doc, Acc>>()
        for ((doc, acc) in combined.orEmpty()) {
            if (groups.isNotEmpty() && !carries(doc.id, groups)) continue
            ranked += doc to acc
        }
        // By score, equal scores in indexing order. Every hit matched every distinct query term, so MiniSearch's
        // factor (the number of query terms matched) is the same for all and does not change the order.
        ranked.sortWith { a, b ->
            val byScore = b.second.score.compareTo(a.second.score)
            if (byScore != 0) byScore else a.first.seq.compareTo(b.first.seq)
        }
        val quality = queryTerms.size.coerceAtLeast(1)
        val openHits = ArrayList<SearchHit>()
        val doneHits = ArrayList<SearchHit>()
        var openTotal = 0
        var doneTotal = 0
        for ((doc, acc) in ranked) {
            if (doc.done) {
                if (doneHits.size < done) doneHits += hitOf(doc, acc.score * quality, acc)
                doneTotal++
            } else {
                if (openHits.size < open) openHits += hitOf(doc, acc.score * quality, acc)
                openTotal++
            }
        }
        return SearchResult(openHits, doneHits, openTotal, doneTotal)
    }

    private fun tagQuery(groups: List<List<String>>, open: Int, done: Int): SearchResult {
        val first = LinkedHashSet<String>()
        for (tagId in groups[0]) first += tagDocs[tagId].orEmpty()
        val openIds = ArrayList<String>()
        val doneIds = ArrayList<String>()
        for (id in first) {
            val d = docs[id] ?: continue
            if (!carries(id, groups)) continue
            (if (d.done) doneIds else openIds) += id
        }
        fun hit(id: String) = SearchHit(id, 0.0, emptyList(), false)
        // Open ones by id descending (UUIDv7: newest created first), done ones by completion descending.
        val byIdDesc = Comparator<String> { a, b -> b.compareTo(a) }
        val byCompletion = Comparator<String> { a, b ->
            val d = docs.getValue(b).completedAt.compareTo(docs.getValue(a).completedAt)
            if (d != 0) d else b.compareTo(a)
        }
        return SearchResult(
            open = topK(openIds, open, byIdDesc).map(::hit),
            done = topK(doneIds, done, byCompletion).map(::hit),
            openTotal = openIds.size,
            doneTotal = doneIds.size
        )
    }

    /**
     * [text] (prefix on every term, fuzzy distance 1 from 4 characters, every term must match, normalized) within the
     * documents that carry, for every inner list of [tags], at least one of its tag ids. Empty text with tags lists
     * the documents carrying them: open ones by id descending, done ones by completion descending. Neither: empty.
     * Text that tokenizes to no terms (`-`, `...`) counts as empty text.
     */
    fun query(text: String, tags: List<List<String>>, open: Int, done: Int): SearchResult {
        if (!hasTerms(text)) return if (tags.isEmpty()) SearchResult.EMPTY else tagQuery(tags, open, done)
        return textQuery(text, tags, open, done)
    }
}
