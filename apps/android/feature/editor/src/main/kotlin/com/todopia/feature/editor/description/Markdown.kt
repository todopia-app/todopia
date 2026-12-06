// The description's rendered view: a small own Markdown reader for what the web's editor writes (TipTap markdown:
// headings, paragraphs, bullet / ordered / task lists, quotes, code, rules, GFM tables, emphasis, links and `att:`
// attachment references). Not a general parser: unknown syntax stays text. Pure (no Compose): the view in
// `MarkdownView.kt` lays the blocks out; the model's `attachments` rules name the references.
package com.todopia.feature.editor.description

import com.todopia.model.attachments.parseRefTarget

/** A run of inline content. */
internal sealed interface MdSpan {
    data class Text(
        val text: String,
        val bold: Boolean = false,
        val italic: Boolean = false,
        val strike: Boolean = false,
        val code: Boolean = false
    ) : MdSpan

    data class Link(val url: String, val children: List<MdSpan>) : MdSpan

    /** An `att:<id>` reference (a link or an image): a chip named [name]. */
    data class Attachment(val id: String, val name: String, val image: Boolean) : MdSpan
}

/** A block; [line] is the index of its first line in the text (a task item's line is what a toggle rewrites). */
internal sealed interface MdBlock {
    val line: Int

    data class Heading(val level: Int, val spans: List<MdSpan>, override val line: Int) : MdBlock

    data class Paragraph(val spans: List<MdSpan>, override val line: Int) : MdBlock

    /** [marker] is the bullet or the ordinal as written; [checked] is null for a plain item. */
    data class Item(
        val depth: Int,
        val marker: String,
        val checked: Boolean?,
        val spans: List<MdSpan>,
        override val line: Int
    ) : MdBlock

    data class Quote(val spans: List<MdSpan>, override val line: Int) : MdBlock

    data class Code(val text: String, override val line: Int) : MdBlock

    data class Rule(override val line: Int) : MdBlock

    /** A table as text: each row's cells. */
    data class Table(val rows: List<List<String>>, override val line: Int) : MdBlock
}

internal val FENCE = Regex("""^\s*(```|~~~)""")
private val HEADING = Regex("""^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$""")
internal val RULE = Regex("""^\s{0,3}([-*_])(\s*\1){2,}\s*$""")
private val ITEM = Regex("""^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$""")
private val TASK = Regex("""^\[([ xX])\][ \t]+(.*)$""")
private val QUOTE = Regex("""^\s{0,3}>\s?(.*)$""")
private val TABLE_ROW = Regex("""^\s*\|.*\|\s*$""")
private val TABLE_RULE = Regex("""^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-*:?\s*$""")
private val TASK_LINE = Regex("""^([ \t]*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\]""")
private const val TAB_WIDTH = 4
private const val MAX_DEPTH = 6

private fun indentOf(s: String): Int {
    var width = 0
    for (ch in s) width += if (ch == '\t') TAB_WIDTH else 1
    return width
}

/** The blocks of [md]. */
internal fun parseMarkdown(md: String): List<MdBlock> {
    val lines = md.split("\n").map { it.trimEnd('\r') }
    val out = ArrayList<MdBlock>()
    var i = 0
    var paragraph: StringBuilder? = null
    var paragraphLine = 0
    // The indents of the open list items (a nested item sits at its parent's content column: 2 under `- `, 3 under `1. `).
    val open = ArrayList<Int>()

    fun flush() {
        paragraph?.let { out.add(MdBlock.Paragraph(parseInline(it.toString()), paragraphLine)) }
        paragraph = null
    }
    while (i < lines.size) {
        val l = lines[i]
        // Any block but a list item (or a blank line between items) closes the list.
        if (!l.isBlank() && !ITEM.matches(l)) open.clear()
        when {
            l.isBlank() -> {
                flush()
                i++
            }

            FENCE.containsMatchIn(l) -> {
                flush()
                val fence = FENCE.find(l)!!.groupValues[1]
                val start = i
                val body = ArrayList<String>()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith(fence)) body.add(lines[i++])
                i++ // the closing fence
                out.add(MdBlock.Code(body.joinToString("\n"), start))
            }

            HEADING.matches(l) -> {
                flush()
                val m = HEADING.matchEntire(l)!!
                out.add(MdBlock.Heading(m.groupValues[1].length, parseInline(m.groupValues[2]), i))
                i++
            }

            RULE.matches(l) -> {
                flush()
                out.add(MdBlock.Rule(i))
                i++
            }

            TABLE_ROW.matches(l) -> {
                flush()
                val start = i
                val rows = ArrayList<List<String>>()
                while (i < lines.size && TABLE_ROW.matches(lines[i])) {
                    if (!TABLE_RULE.matches(lines[i])) {
                        rows.add(lines[i].trim().trim('|').split("|").map { it.trim() })
                    }
                    i++
                }
                out.add(MdBlock.Table(rows, start))
            }

            QUOTE.matches(l) -> {
                flush()
                out.add(MdBlock.Quote(parseInline(QUOTE.matchEntire(l)!!.groupValues[1]), i))
                i++
            }

            ITEM.matches(l) -> {
                flush()
                val m = ITEM.matchEntire(l)!!
                val task = TASK.matchEntire(m.groupValues[3])
                val marker = m.groupValues[2].let { if (it[0].isDigit()) it else "•" }
                val indent = indentOf(m.groupValues[1])
                while (open.isNotEmpty() && open.last() >= indent) open.removeAt(open.size - 1)
                val depth = open.size.coerceAtMost(MAX_DEPTH)
                open.add(indent)
                val text = task?.groupValues?.get(2) ?: m.groupValues[3]
                out.add(MdBlock.Item(depth, marker, task?.let { it.groupValues[1] != " " }, parseInline(text), i))
                i++
            }

            else -> {
                val p = paragraph
                if (p == null) {
                    paragraph = StringBuilder(l.trim())
                    paragraphLine = i
                } else {
                    // A hard break (two spaces or a backslash) keeps its line; a soft one is a space.
                    val hard = lines[i - 1].endsWith("  ") || lines[i - 1].endsWith("\\")
                    p.append(if (hard) "\n" else " ").append(l.trim())
                }
                i++
            }
        }
    }
    flush()
    return out
}

/** [md] with the task item on [line] checked or unchecked; null when that line is no task item. */
internal fun toggleTask(md: String, line: Int): String? {
    val lines = md.split("\n").toMutableList()
    val l = lines.getOrNull(line) ?: return null
    val m = TASK_LINE.find(l) ?: return null
    val checked = m.groupValues[2] != " "
    val rest = l.substring(m.value.length)
    lines[line] = m.groupValues[1] + (if (checked) "[ ]" else "[x]") + rest
    return lines.joinToString("\n")
}

private val ENTITY = Regex("""&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));""")
private val NAMED = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ")

/** The editor stores `&`, `<` and `>` as named entities and a leading space or tab as a numeric one: shown decoded. */
internal fun decodeEntities(s: String): String = if ('&' !in s) {
    s
} else {
    ENTITY.replace(s) { m ->
        val code = m.groupValues[1].toIntOrNull() ?: m.groupValues[2].toIntOrNull(16)
        when {
            code != null && Character.isValidCodePoint(code) && code != 0 -> String(Character.toChars(code))
            m.groupValues[3].isNotEmpty() -> NAMED.getValue(m.groupValues[3])
            else -> m.value
        }
    }
}

private val BARE_URL = Regex("""^https?://[^\s<>)\]]+""")
internal const val ESCAPABLE = "\\`*_{}[]()#+-.!|>~<"

/** An HTML comment's delimiters: a comment within a line is not shown (the rendered view and the live field). */
internal const val COMMENT_OPEN = "<!--"
internal const val COMMENT_CLOSE = "-->"

internal fun parseInline(s: String): List<MdSpan> {
    val out = ArrayList<MdSpan>()
    inline(s, MdSpan.Text(""), out)
    return out
}

private fun MdSpan.Text.with(text: String) = copy(text = decodeEntities(text))

private fun isWord(c: Char?) = c != null && (c.isLetterOrDigit() || c == '_')

/** Index of the `]` that closes the `[` at [open], or -1. */
private fun closingBracket(s: String, open: Int): Int {
    var depth = 0
    var i = open
    while (i < s.length) {
        when (s[i]) {
            '\\' -> i++
            '[' -> depth++
            ']' -> if (--depth == 0) return i
        }
        i++
    }
    return -1
}

/** Index of the delimiter [marker] that closes an emphasis opened before [from], or -1. */
private fun closingMarker(s: String, marker: String, from: Int): Int {
    var j = from
    while (true) {
        j = s.indexOf(marker, j)
        if (j < 0) return -1
        val before = s.getOrNull(j - 1)
        val after = s.getOrNull(j + marker.length)
        val clean = j > from && before?.isWhitespace() == false
        // Another marker of the same character straight after is a longer run, not this close.
        val longer = after == marker[0] && marker.length == 1 && s.getOrNull(j - 1) != marker[0]
        val intraword = marker[0] == '_' && isWord(after)
        // `***` closes the inner emphasis with its first star and the outer one with the last two.
        if (clean && !longer && !intraword) return if (marker.length == 2 && after == marker[0]) j + 1 else j
        j += marker.length
    }
}

private fun inline(s: String, style: MdSpan.Text, out: MutableList<MdSpan>) {
    val plain = StringBuilder()

    fun emit() {
        if (plain.isNotEmpty()) out.add(style.with(plain.toString()))
        plain.setLength(0)
    }
    var i = 0
    while (i < s.length) {
        val c = s[i]
        if (c == '\\' && i + 1 < s.length && s[i + 1] in ESCAPABLE) {
            plain.append(s[i + 1])
            i += 2
            continue
        }
        if (c == '`') {
            var n = 1
            while (s.getOrNull(i + n) == '`') n++
            val fence = "`".repeat(n)
            val end = s.indexOf(fence, i + n)
            if (end > 0) {
                emit()
                out.add(MdSpan.Text(s.substring(i + n, end).trim(), code = true))
                i = end + n
                continue
            }
        }
        if (c == '[' || (c == '!' && s.getOrNull(i + 1) == '[')) {
            val image = c == '!'
            val open = if (image) i + 1 else i
            val close = closingBracket(s, open)
            if (close > 0 && s.getOrNull(close + 1) == '(') {
                val end = s.indexOf(')', close + 2)
                if (end > 0) {
                    emit()
                    val label = s.substring(open + 1, close)
                    val url = s.substring(close + 2, end).trim().substringBefore(' ')
                    val ref = parseRefTarget(url)
                    if (ref != null) {
                        out.add(MdSpan.Attachment(ref.id, decodeEntities(label), image))
                    } else if (image) {
                        out.add(style.with(label.ifEmpty { url }))
                    } else {
                        val kids = ArrayList<MdSpan>()
                        inline(label, style, kids)
                        out.add(MdSpan.Link(url, kids))
                    }
                    i = end + 1
                    continue
                }
            }
        }
        if (c == '<' && s.startsWith(COMMENT_OPEN, i)) {
            // An HTML comment (TickTick's folded heading `<!-- {"folded":true} -->`): not shown, as the web's
            // editor drops it.
            val end = s.indexOf(COMMENT_CLOSE, i + COMMENT_OPEN.length)
            if (end > 0) {
                emit()
                i = end + COMMENT_CLOSE.length
                continue
            }
        }
        if (c == '<') {
            val end = s.indexOf('>', i)
            val inner = if (end > 0) s.substring(i + 1, end) else ""
            if (BARE_URL.matches(inner)) {
                emit()
                out.add(MdSpan.Link(inner, listOf(style.with(inner))))
                i = end + 1
                continue
            }
        }
        if (c == 'h' && (i == 0 || !isWord(s[i - 1]))) {
            val m = BARE_URL.find(s.substring(i))
            if (m != null) {
                val url = m.value.trimEnd('.', ',', ';', ':', '!', '?')
                emit()
                out.add(MdSpan.Link(url, listOf(style.with(url))))
                i += url.length
                continue
            }
        }
        val marker = when {
            s.startsWith("**", i) -> "**"

            s.startsWith("__", i) -> "__"

            s.startsWith("~~", i) -> "~~"

            // TickTick's highlight (an import before it became bold): shown bold, the description has no highlight.
            s.startsWith("==", i) -> "=="

            c == '*' || c == '_' -> c.toString()

            else -> null
        }
        if (marker != null && !(marker[0] == '_' && isWord(s.getOrNull(i - 1))) &&
            s.getOrNull(i + marker.length)?.isWhitespace() == false
        ) {
            val end = closingMarker(s, marker, i + marker.length)
            if (end > 0) {
                emit()
                val inner = when (marker) {
                    "**", "__", "==" -> style.copy(bold = true)
                    "~~" -> style.copy(strike = true)
                    else -> style.copy(italic = true)
                }
                inline(s.substring(i + marker.length, end), inner, out)
                i = end + marker.length
                continue
            }
        }
        plain.append(c)
        i++
    }
    emit()
}

/** Whether a link target may be opened: an absolute `http`, `https` or `mailto` URL (anything else would throw when tapped). */
internal fun isOpenableLink(url: String): Boolean {
    val colon = url.indexOf(':')
    if (colon <= 0) return false
    val scheme = url.substring(0, colon)
    if (!scheme.equals("http", ignoreCase = true) && !scheme.equals("https", ignoreCase = true) &&
        !scheme.equals("mailto", ignoreCase = true)
    ) {
        return false
    }
    return url.length > colon + 1 && url.none { it.isWhitespace() }
}
