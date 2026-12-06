// Port of web/src/lib/search/highlight.ts
package com.todopia.model.search

/** A `[start, end)` range of the original text (UTF-16 units). */
data class TextRange(val start: Int, val end: Int)

/** A window of a description around the first match, with the matched words inside it. */
data class Snippet(val text: String, val ranges: List<TextRange>)

/** Whether [text] has at least one searchable word (a term the index would keep). */
fun hasTerms(text: String): Boolean {
    val scan = WordScanner(text)
    while (scan.advance()) if (normalize(text.substring(scan.start, scan.end)).isNotEmpty()) return true
    return false
}

/**
 * The ranges of the words of [text] whose normalized form is one of [terms] (the index's matched terms). Ranges index
 * the ORIGINAL text, whole words: a decomposed character or `ё` never splits one.
 */
fun markTerms(text: String, terms: Collection<String>): List<TextRange> {
    if (terms.isEmpty() || text.isEmpty()) return emptyList()
    val wanted = terms.toSet()
    val out = ArrayList<TextRange>()
    val scan = WordScanner(text)
    while (scan.advance()) {
        if (normalize(text.substring(scan.start, scan.end)) in wanted) out += TextRange(scan.start, scan.end)
    }
    return out
}

private const val ELLIPSIS = "…"

/** How far before the first match a snippet may start. */
private const val LEAD = 30

private fun isSpaceAt(text: String, i: Int): Boolean = i < 0 || i >= text.length || jsSpace(text[i])

/** [end] would cut a surrogate pair or part a combining mark from its base letter. */
private fun splits(text: String, end: Int): Boolean {
    if (end >= text.length) return false
    val c = text[end]
    if (c.isLowSurrogate()) return true
    if (c.code < 0x300) return false
    return when (Character.getType(c).toByte()) {
        Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> true
        else -> false
    }
}

/**
 * About [width] characters of [text] around the first matched word: starting at a word boundary at most 30 characters
 * before it, `…` where the text is cut (counted in the width), with the ranges of the matched words inside it. Line
 * breaks become spaces (one for one, so no range moves). Scanning stops once the window is filled, so a long
 * description costs no more than a short one. Null when no word matches. A match longer than the window gets no range.
 */
fun snippet(text: String, terms: Collection<String>, width: Int = 90): Snippet? {
    if (terms.isEmpty()) return null
    val wanted = terms.toSet()
    val scan = WordScanner(text)
    var bound = Int.MAX_VALUE

    fun nextMatch(): TextRange? {
        while (scan.advance()) {
            if (scan.start >= bound) return null
            if (normalize(text.substring(scan.start, scan.end)) in wanted) return TextRange(scan.start, scan.end)
        }
        return null
    }

    val first = nextMatch() ?: return null
    var start = maxOf(0, first.start - LEAD)
    // move forward to the start of a word (never past the match)
    while (start > 0 && start < first.start && !(isSpaceAt(text, start - 1) && !isSpaceAt(text, start))) start++
    val lead = if (start > 0) ELLIPSIS else ""

    var end = minOf(text.length, start + width - lead.length)
    if (end < text.length) {
        end = minOf(text.length, start + width - lead.length - ELLIPSIS.length)
        // back up to a word boundary, but keep the first match whole
        var cut = end
        while (cut > first.end && !isSpaceAt(text, cut)) cut--
        if (cut > first.end) end = cut
        while (end > first.end && splits(text, end)) end--
    }
    val trail = if (end < text.length) ELLIPSIS else ""
    bound = end

    val body = StringBuilder(end - start)
    for (i in start until end) body.append(if (jsSpace(text[i])) ' ' else text[i])
    var bodyLength = body.length
    while (bodyLength > 0 && body[bodyLength - 1] == ' ') bodyLength--
    body.setLength(bodyLength)

    val ranges = ArrayList<TextRange>()
    var m: TextRange? = first
    while (m != null) {
        if (m.start >= start && m.end <= start + bodyLength) {
            ranges += TextRange(m.start - start + lead.length, m.end - start + lead.length)
        }
        m = nextMatch()
    }
    return Snippet(lead + body + trail, ranges)
}
