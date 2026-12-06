// The index's tokenizer: MiniSearch's default `SPACE_OR_PUNCTUATION` (`[\n\r\p{Z}\p{P}]+`) and the web's WORD regex
// of web/src/lib/search/highlight.ts, without a regex. Positions are UTF-16 units of the original text.
package com.todopia.model.search

/** JavaScript's `\s`: the characters a regex treats as white space. */
internal fun jsSpace(c: Char): Boolean = when (c) {
    ' ', '\t', '\n', '\u000B', '\u000C', '\r', ' ', ' ', ' ', ' ', ' ', ' ', '　',
    '﻿' -> true

    else -> c in ' '..' '
}

/** A separator of the tokenizer: a line break, a separator (`\p{Z}`) or a punctuation (`\p{P}`) character. */
internal fun isSeparator(cp: Int): Boolean {
    if (cp == '\n'.code || cp == '\r'.code) return true
    return when (Character.getType(cp).toByte()) {
        Character.SPACE_SEPARATOR, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR,
        Character.CONNECTOR_PUNCTUATION, Character.DASH_PUNCTUATION, Character.START_PUNCTUATION,
        Character.END_PUNCTUATION, Character.INITIAL_QUOTE_PUNCTUATION, Character.FINAL_QUOTE_PUNCTUATION,
        Character.OTHER_PUNCTUATION -> true

        else -> false
    }
}

/**
 * `text.split(SPACE_OR_PUNCTUATION)`: the pieces between runs of separators, an empty piece first when the text
 * starts with a separator and last when it ends with one (`""` is one empty piece), as JavaScript's `split` gives.
 */
internal fun tokenize(text: String): List<String> {
    val out = ArrayList<String>()
    var tokenStart = 0
    var i = 0
    while (i < text.length) {
        val cp = text.codePointAt(i)
        if (!isSeparator(cp)) {
            i += Character.charCount(cp)
            continue
        }
        out += text.substring(tokenStart, i)
        while (i < text.length) {
            val c = text.codePointAt(i)
            if (!isSeparator(c)) break
            i += Character.charCount(c)
        }
        tokenStart = i
    }
    out += text.substring(tokenStart)
    return out
}

/** Walks the words of a text (maximal runs of non-separator characters): [start] and [end] of the current one. */
internal class WordScanner(private val text: String, from: Int = 0) {
    private var pos = from
    var start = 0
        private set
    var end = 0
        private set

    /** Moves to the next word; false at the end of the text. */
    fun advance(): Boolean {
        while (pos < text.length) {
            val cp = text.codePointAt(pos)
            if (!isSeparator(cp)) break
            pos += Character.charCount(cp)
        }
        if (pos >= text.length) return false
        start = pos
        while (pos < text.length) {
            val cp = text.codePointAt(pos)
            if (isSeparator(cp)) break
            pos += Character.charCount(cp)
        }
        end = pos
        return true
    }
}
