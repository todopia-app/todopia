// Port of web/src/lib/search/markdown.ts
package com.todopia.model.search

// Markdown reduced to plain text for the search index (spec M4a §7.2): a small own function, no markdown library. Not
// a parser: it drops the markup that would otherwise become search terms (markers, link targets) and keeps every word
// the user wrote. `WS` / `NWS` spell JavaScript's `\s` / `\S` (Unicode white space) out: the JVM's `(?U)` flag would do
// it, but Android's ICU regex engine refuses `(?U)` (a PatternSyntaxException that crashed Search on the phone,
// 2026-11-23), and a bare `\s` differs between the two (ASCII on the JVM, Unicode in ICU).
private const val WS = "[\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"
private const val NWS = "[^\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]"

private val FENCE = Regex("""^$WS*(```|~~~)""")
private val RULE = Regex("""^$WS*([-*_=])($WS*\1){2,}$WS*$""")
private val BLOCK_MARKER =
    Regex("""^$WS*(?:(?:>$WS*)+|#{1,6}$WS+|(?:[-*+]|\d+[.)])$WS+(?:\[[ xX]\]$WS+)?)+""")
private val ESCAPE = Regex("""\\([\\`*_{}\[\]()#+\-.!|>~<])""")
private val CODE_SPAN = Regex("""`+([^`]+?)`+""")
private val IMAGE_INLINE = Regex("""!\[([^\]]*)\]\([^)]*\)""")
private val IMAGE_REF = Regex("""!\[([^\]]*)\]\[[^\]]*\]""")
private val LINK_INLINE = Regex("""\[([^\]]*)\]\([^)]*\)""")
private val LINK_REF = Regex("""\[([^\]]+)\]\[[^\]]*\]""")

// Word characters in any script: `привет_мир_тест` is one word, not emphasis.
private val STARS = Regex("""(?<![\p{L}\p{N}_*])\*{1,3}(?=$NWS)([^*]+?)(?<=$NWS)\*{1,3}(?![\p{L}\p{N}_*])""")
private val UNDERSCORES = Regex("""(?<![\p{L}\p{N}_])_{1,3}(?=$NWS)([^_]+?)(?<=$NWS)_{1,3}(?![\p{L}\p{N}_])""")
private val STRIKE = Regex("""~~(?=$NWS)(.+?)(?<=$NWS)~~""")
private val STASHED = Regex("""(\d+)""")
private val ENTITY = Regex("""&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));""")
private val SPACES = Regex("""$WS+""")
private val LINE_BREAK = Regex("""\r?\n""")

private val ENTITIES = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'")

// The editor stores & < > as named entities and a leading space or tab as a numeric one; left alone they would index
// as the terms `amp`, `lt`, `32`. One pass, so `&amp;lt;` decodes to `&lt;` and not further. Unknown names and invalid
// code points stay as written.
private fun decodeEntities(s: String): String = s.replace(ENTITY) { m ->
    val (dec, hex, name) = m.destructured
    if (name.isNotEmpty()) return@replace ENTITIES.getValue(name)
    val cp = if (dec.isNotEmpty()) dec.toLongOrNull() else hex.toLongOrNull(16)
    if (cp != null && cp > 0 && cp <= 0x10FFFF && cp !in 0xD800..0xDFFF) {
        String(Character.toChars(cp.toInt()))
    } else {
        m.value
    }
}

/**
 * Plain text of a markdown description: heading, list and quote markers dropped, link and image text kept without the
 * URL, emphasis and code markers dropped, code text kept, whitespace collapsed, the entities the editor writes
 * decoded. Text that merely looks like HTML stays as it is.
 */
fun plainText(md: String): String {
    val stash = ArrayList<String>()

    fun keep(s: String): String {
        stash += s
        return "${stash.size - 1}"
    }
    val lines = ArrayList<String>()
    var fenced = false
    for (raw in LINE_BREAK.split(md)) {
        if (FENCE.containsMatchIn(raw)) {
            fenced = !fenced
            continue
        }
        if (fenced) {
            lines += keep(raw)
            continue
        }
        if (RULE.containsMatchIn(raw)) continue
        var s = BLOCK_MARKER.replaceFirst(raw, "")
        // protected first, so nothing below touches them: backslash escapes and code spans
        s = s.replace(ESCAPE) { keep(it.groupValues[1]) }
        s = s.replace(CODE_SPAN) { keep(it.groupValues[1]) }
        s = s.replace(IMAGE_INLINE, "\$1").replace(IMAGE_REF, "\$1")
        s = s.replace(LINK_INLINE, "\$1").replace(LINK_REF, "\$1")
        s = s.replace(STARS, "\$1")
        s = s.replace(UNDERSCORES, "\$1")
        s = s.replace(STRIKE, "\$1")
        lines += s
    }
    val restored = lines.joinToString(" ").replace(STASHED) { stash[it.groupValues[1].toInt()] }
    return decodeEntities(restored).replace(SPACES, " ").trim()
}
