// Port of web/src/lib/search/query.ts
package com.todopia.model.search

// Zero-width space, non-joiner, joiner, word joiner and the byte-order mark: tag names may contain them, so neither a
// query nor a name is compared with them.
private fun isZeroWidth(c: Char): Boolean = c in '​'..'‍' || c == '⁠' || c == '﻿'

private fun withoutZeroWidth(s: String): String {
    if (s.none(::isZeroWidth)) return s
    return s.filterNot(::isZeroWidth)
}

/** The text of a name or token as tags are compared: normalized, zero-width characters removed. */
private fun tagKey(s: String): String = normalize(withoutZeroWidth(s))

/** A search string split into its text and its `#tag` tokens. */
data class ParsedQuery(val text: String, val tagTokens: List<String>)

/**
 * Splits a search string into its text and its `#tag` tokens (spec M4b §6.3). A token is a whitespace-separated word
 * that starts with `#` and has characters after it; it is normalized (zero-width characters removed). A lone `#` is
 * dropped. The rest, joined by single spaces, is the text.
 */
fun parseQuery(q: String): ParsedQuery {
    val text = ArrayList<String>()
    val tagTokens = ArrayList<String>()
    val s = withoutZeroWidth(q)
    var i = 0
    while (i < s.length) {
        while (i < s.length && jsSpace(s[i])) i++
        val start = i
        while (i < s.length && !jsSpace(s[i])) i++
        if (i == start) break
        val word = s.substring(start, i)
        if (word[0] != '#') {
            text += word
        } else if (word.length > 1) {
            tagTokens += tagKey(word.substring(1))
        }
    }
    return ParsedQuery(text.joinToString(" "), tagTokens)
}

/** A live tag as the matcher reads it. */
data class TagName(val id: String, val name: String)

/**
 * Per token, the ids of the given (live) tags whose normalized name starts with it (spec M4b A15: `#deep` finds
 * "deep work"); null when a token matches no tag. No tokens, no groups.
 */
fun matchTags(tokens: List<String>, tags: List<TagName>): List<List<String>>? {
    if (tokens.isEmpty()) return emptyList()
    val keys = tags.map { it.id to tagKey(it.name) }
    val groups = ArrayList<List<String>>()
    for (token in tokens) {
        val ids = keys.filter { it.second.startsWith(token) }.map { it.first }
        if (ids.isEmpty()) return null
        groups += ids
    }
    return groups
}
