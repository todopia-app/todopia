// Formatting edits of the description's Markdown source: the formatting bar's buttons and the list helper of Enter, as
// pure functions from the text and the selection to the changes that make the edit and the selection after it. They
// write the dialect the web's TipTap editor writes (web/src/lib/widgets/editor/corpus): `# ` headings 1-3, `**bold**`,
// `*italic*`, `~~struck~~`, `` `code` ``, `- ` bullets, `1. ` numbers, `- [ ] ` task items, `> ` quotes,
// `[label](url)` links, a nested item indented to its parent's content column (2 under `- `, 3 under `1. `). Every
// function reads the lines the selection touches (and their neighbours), never the whole text.
package com.todopia.feature.editor.description

import androidx.compose.ui.text.TextRange

/** One replacement of `[start, end)` of the source by [text]. */
internal data class Change(val start: Int, val end: Int, val text: String)

/** An edit: [changes] in ascending, non-overlapping order, and the selection once they are applied. */
internal data class TextEdit(val changes: List<Change>, val selection: TextRange) {
    fun applyTo(source: CharSequence): String {
        val out = StringBuilder(source)
        for (c in changes.asReversed()) out.replace(c.start, c.end, c.text)
        return out.toString()
    }
}

/**
 * Where offset [o] of the source lands after [changes] (ascending). An offset at an insertion point or at the start of a
 * replaced range goes after the new text when [after], else before it; one inside a replaced range goes to its end
 * ([after]) or its start.
 */
internal fun mapOffset(o: Int, changes: List<Change>, after: Boolean): Int {
    var d = 0
    for (c in changes) {
        val inserted = c.text.length
        when {
            c.start == o && c.end == o -> if (after) d += inserted else return o + d
            c.end <= o && c.start < o -> d += inserted - (c.end - c.start)
            c.start > o || (c.start == o && !after) -> return o + d
            else -> return c.start + d + if (after) inserted else 0
        }
    }
    return o + d
}

private fun editOf(changes: List<Change>, start: Int, end: Int, startAfter: Boolean = true, endAfter: Boolean = false) =
    TextEdit(changes, TextRange(mapOffset(start, changes, startAfter), mapOffset(end, changes, endAfter)))

// ---- lines -------------------------------------------------------------------------------------------------------

internal enum class BlockKind { Paragraph, Heading, Quote, Bullet, Ordered, Task }

/**
 * One line of the source: `[start, end)` without its `\n`; its indent (`[start, indentEnd)`, [indent] columns wide);
 * its block marker (`[indentEnd, contentStart)`: `## `, `> `, `- `, `1. `, `- [ ] `); a list marker ends at [markerEnd]
 * (a task's box is its content, for the nesting column).
 */
internal class MdLine(
    val start: Int,
    val end: Int,
    val indent: Int,
    val indentEnd: Int,
    val markerEnd: Int,
    val contentStart: Int,
    val kind: BlockKind,
    val level: Int = 0,
    val bullet: Char = '-',
    val number: Int = 0,
    val delimiter: Char = '.'
) {
    val isItem: Boolean get() = kind == BlockKind.Bullet || kind == BlockKind.Ordered || kind == BlockKind.Task

    /** The column a child item is indented to. */
    val contentColumn: Int get() = indent + (markerEnd - indentEnd)

    fun isBlank(text: CharSequence): Boolean =
        kind == BlockKind.Paragraph && (start until end).all { text[it].isWhitespace() }
}

private val LEAD = Regex(
    """^([ \t]*)(?:(#{1,6})[ \t]+|(>)[ \t]?|([-*+])([ \t]+)\[[ xX]\][ \t]+|([-*+])[ \t]+|(\d{1,9})([.)])[ \t]+)"""
)
private const val TAB_COLUMNS = 4

private fun lineStartOf(text: CharSequence, offset: Int): Int {
    var i = offset.coerceIn(0, text.length)
    while (i > 0 && text[i - 1] != '\n') i--
    return i
}

private fun lineEndOf(text: CharSequence, offset: Int): Int {
    var i = offset.coerceIn(0, text.length)
    while (i < text.length && text[i] != '\n') i++
    return i
}

/** The line that holds [offset]. */
internal fun lineAt(text: CharSequence, offset: Int): MdLine {
    val start = lineStartOf(text, offset)
    return parseLine(text, start, lineEndOf(text, start))
}

/** The line `[start, end)` of [text] (no `\n` in it) as the bar reads it; the field's live look reads lines with it too. */
internal fun parseLine(text: CharSequence, start: Int, end: Int): MdLine {
    val s = text.subSequence(start, end).toString()
    var indent = 0
    var k = 0
    while (k < s.length && (s[k] == ' ' || s[k] == '\t')) indent += if (s[k++] == '\t') TAB_COLUMNS else 1
    val indentEnd = start + k
    val m = LEAD.find(s)
    if (m == null || RULE.matches(s)) {
        return MdLine(start, end, indent, indentEnd, indentEnd, indentEnd, BlockKind.Paragraph)
    }
    val g = m.groups
    val contentStart = start + m.range.last + 1
    return when {
        g[2] != null -> MdLine(
            start,
            end,
            indent,
            indentEnd,
            contentStart,
            contentStart,
            BlockKind.Heading,
            g[2]!!.value.length
        )

        g[3] != null -> MdLine(start, end, indent, indentEnd, contentStart, contentStart, BlockKind.Quote)

        g[4] != null -> {
            val markerEnd = indentEnd + 1 + g[5]!!.value.length
            MdLine(start, end, indent, indentEnd, markerEnd, contentStart, BlockKind.Task, bullet = g[4]!!.value[0])
        }

        g[6] != null -> MdLine(
            start,
            end,
            indent,
            indentEnd,
            contentStart,
            contentStart,
            BlockKind.Bullet,
            bullet = g[6]!!.value[0]
        )

        else -> MdLine(
            start,
            end,
            indent,
            indentEnd,
            contentStart,
            contentStart,
            BlockKind.Ordered,
            number = g[7]!!.value.toInt(),
            delimiter = g[8]!!.value[0]
        )
    }
}

/** The line before [line], or null on the first one. */
private fun previousLine(text: CharSequence, line: MdLine): MdLine? =
    if (line.start == 0) null else lineAt(text, line.start - 1)

/** The line after [line], or null on the last one. */
private fun nextLine(text: CharSequence, line: MdLine): MdLine? =
    if (line.end >= text.length) null else lineAt(text, line.end + 1)

/** The lines [sel] touches: a selection that ends at a line's start does not touch that line. */
internal fun touchedLines(text: CharSequence, sel: TextRange): List<MdLine> {
    val last = if (!sel.collapsed && sel.max > 0 && text[sel.max - 1] == '\n') sel.max - 1 else sel.max
    val out = ArrayList<MdLine>()
    var line = lineAt(text, sel.min)
    while (true) {
        out.add(line)
        if (line.end >= last || line.end >= text.length) break
        line = lineAt(text, line.end + 1)
    }
    return out
}

/** The lines a block edit changes: blank ones are skipped when the selection spans several. */
private fun blockLines(text: CharSequence, sel: TextRange): List<MdLine> {
    val lines = touchedLines(text, sel)
    return if (lines.size == 1) lines else lines.filterNot { it.isBlank(text) }.ifEmpty { lines.take(1) }
}

/** Whether [line] is inside a fenced code block (an odd number of fences before it). */
private fun inCodeBlock(text: CharSequence, line: MdLine): Boolean {
    var inside = false
    var i = 0
    while (i < line.start) {
        val end = lineEndOf(text, i)
        if (FENCE.containsMatchIn(text.subSequence(i, end))) inside = !inside
        i = end + 1
    }
    return inside
}

// ---- block formats -----------------------------------------------------------------------------------------------

/** The block marker [kind] writes, after [line]'s indent (a list kind) or at its start. */
private fun leadFor(kind: BlockKind, level: Int, number: Int): String = when (kind) {
    BlockKind.Paragraph -> ""
    BlockKind.Heading -> "#".repeat(level) + " "
    BlockKind.Quote -> "> "
    BlockKind.Bullet -> "- "
    BlockKind.Task -> "- [ ] "
    BlockKind.Ordered -> "$number. "
}

private fun isList(kind: BlockKind) = kind == BlockKind.Bullet || kind == BlockKind.Ordered || kind == BlockKind.Task

/** Makes every line [sel] touches a [kind] block ([level] for a heading; a paragraph drops the marker and the indent). */
internal fun setBlock(text: CharSequence, sel: TextRange, kind: BlockKind, level: Int = 1): TextEdit {
    val lines = blockLines(text, sel)
    val first = lines.first()
    var number = previousLine(text, first)
        ?.takeIf { it.kind == BlockKind.Ordered && it.indent == first.indent && kind == BlockKind.Ordered }
        ?.number ?: 0
    val changes = ArrayList<Change>()
    for (line in lines) {
        if (line.kind == kind && (kind != BlockKind.Heading || line.level == level) &&
            kind != BlockKind.Ordered
        ) {
            continue
        }
        // A list keeps an item's indent (its nesting); anything else starts at the margin.
        val from = if (isList(kind) && line.isItem) line.indentEnd else line.start
        if (kind == BlockKind.Ordered) number++
        val lead = leadFor(kind, level, number)
        if (text.subSequence(from, line.contentStart).toString() !=
            lead
        ) {
            changes.add(Change(from, line.contentStart, lead))
        }
    }
    return editOf(changes, sel.min, sel.max, startAfter = true, endAfter = true).let {
        // A collapsed caret stays collapsed.
        if (sel.collapsed) TextEdit(changes, TextRange(it.selection.start)) else it
    }
}

/** The block button: on when every touched line is [kind] already (then the lines become paragraphs). */
internal fun toggleBlock(text: CharSequence, sel: TextRange, kind: BlockKind, level: Int = 1): TextEdit {
    val all = blockLines(text, sel).all { it.kind == kind && (kind != BlockKind.Heading || it.level == level) }
    return setBlock(text, sel, if (all) BlockKind.Paragraph else kind, level)
}

/** The largest heading level the bar writes (TipTap's `levels: [1, 2, 3]`). */
internal const val MAX_HEADING = 3

/** The heading button: paragraph → H1 → H2 → H3 → paragraph, after the first touched line. */
internal fun cycleHeading(text: CharSequence, sel: TextRange): TextEdit {
    val first = blockLines(text, sel).first()
    val next = if (first.kind == BlockKind.Heading) first.level + 1 else 1
    return if (next >
        MAX_HEADING
    ) {
        setBlock(text, sel, BlockKind.Paragraph)
    } else {
        setBlock(text, sel, BlockKind.Heading, next)
    }
}

// ---- list nesting ------------------------------------------------------------------------------------------------

/** The item above [line] at its indent (the one it would nest under), or null when it is the first of its list. */
private fun previousSibling(text: CharSequence, line: MdLine, indent: Int = line.indent): MdLine? {
    var l = previousLine(text, line)
    while (l != null && l.isItem) {
        if (l.indent == indent) return l
        if (l.indent < indent) return null
        l = previousLine(text, l)
    }
    return null
}

/** The item [line] is nested under, or null at the top level. */
private fun parentItem(text: CharSequence, line: MdLine): MdLine? {
    var l = previousLine(text, line)
    while (l != null && l.isItem) {
        if (l.indent < line.indent) return l
        l = previousLine(text, l)
    }
    return null
}

/** The column the first item would move to, or null when it cannot (not an item, the first of its list, the margin). */
private fun nestTarget(text: CharSequence, first: MdLine, deeper: Boolean): Int? = when {
    !first.isItem -> null
    deeper -> previousSibling(text, first)?.contentColumn
    first.indent == 0 -> null
    else -> parentItem(text, first)?.indent ?: 0
}

/** Whether [nest] would change anything. */
internal fun canNest(text: CharSequence, sel: TextRange, deeper: Boolean): Boolean =
    nestTarget(text, lineAt(text, sel.min), deeper) != null

/**
 * Indent ([deeper]) or outdent the list items [sel] touches: the first goes under its previous sibling's content column
 * (or out to its parent's indent) and the others keep their place relative to it. A moved numbered item takes the next
 * number of its new list. Null when the first touched line cannot move.
 */
internal fun nest(text: CharSequence, sel: TextRange, deeper: Boolean): TextEdit? {
    val lines = touchedLines(text, sel)
    val first = lines.first()
    val target = nestTarget(text, first, deeper) ?: return null
    val delta = target - first.indent
    // The last number given at each column, for the moved numbered items.
    val numbers = HashMap<Int, Int>()
    val changes = ArrayList<Change>()
    for (line in lines) {
        if (!line.isItem) continue
        val indent = (line.indent + delta).coerceAtLeast(0)
        numbers.keys.removeAll { it > indent }
        var lead = " ".repeat(indent)
        var end = line.indentEnd
        if (line.kind == BlockKind.Ordered) {
            val n =
                (
                    numbers[indent]
                        ?: previousSibling(text, first, indent)?.takeIf { it.kind == BlockKind.Ordered }?.number
                        ?: 0
                    ) +
                    1
            numbers[indent] = n
            lead += n
            end = line.indentEnd + line.number.toString().length
        }
        changes.add(Change(line.start, end, lead))
    }
    return editOf(changes, sel.min, sel.max, startAfter = true, endAfter = true)
}

// ---- Enter in a list ---------------------------------------------------------------------------------------------

/**
 * What a typed newline at [newline] (the `\n` already in [text]) does in a list item or a quote: the new line continues
 * it (`- `, `- [ ] `, the next number, `> `; the numbered items below are renumbered). Enter on an empty item ends it:
 * a nested one moves out a level, a top-level one drops its marker (after an item or a quote a blank line stays between,
 * so the next line is not read as part of it). Null when the line is no list item or quote, or is code.
 */
internal fun continueList(text: CharSequence, newline: Int): TextEdit? {
    val start = lineStartOf(text, newline)
    val line = parseLine(text, start, newline)
    if (line.kind == BlockKind.Paragraph || line.kind == BlockKind.Heading) return null
    if (inCodeBlock(text, line)) return null
    val rest = lineEndOf(text, newline + 1)
    val empty = (line.contentStart until newline).all { text[it].isWhitespace() } &&
        (newline + 1 until rest).all { text[it].isWhitespace() }
    if (empty) {
        val drop = Change(newline, newline + 1, "")
        if (line.isItem && line.indent > 0) {
            val out = nest(text, TextRange(line.start), deeper = false) ?: return null
            val changes = out.changes + drop
            return TextEdit(changes, TextRange(mapOffset(newline + 1, changes, after = false)))
        }
        val before = previousLine(text, line)
        val keepBlank = before != null && (before.isItem || before.kind == BlockKind.Quote)
        val changes = listOfNotNull(Change(line.start, newline, ""), drop.takeUnless { keepBlank })
        return TextEdit(changes, TextRange(mapOffset(newline + 1, changes, after = false)))
    }
    val indent = text.subSequence(line.start, line.indentEnd).toString()
    val lead = when (line.kind) {
        BlockKind.Bullet -> indent + line.bullet + " "
        BlockKind.Task -> indent + line.bullet + " [ ] "
        BlockKind.Ordered -> indent + (line.number + 1) + line.delimiter + " "
        else -> text.subSequence(line.start, line.contentStart).toString()
    }
    val changes = arrayListOf(Change(newline + 1, newline + 1, lead))
    if (line.kind == BlockKind.Ordered) {
        // The numbered siblings below follow the new item.
        var n = line.number + 1
        var next = nextLine(text, lineAt(text, newline + 1))
        while (next != null && next.isItem && next.indent >= line.indent) {
            if (next.indent == line.indent) {
                if (next.kind != BlockKind.Ordered) break
                n++
                if (next.number !=
                    n
                ) {
                    changes.add(Change(next.indentEnd, next.indentEnd + next.number.toString().length, "$n"))
                }
            }
            next = nextLine(text, next)
        }
    }
    return TextEdit(changes, TextRange(newline + 1 + lead.length))
}

// ---- inline marks ------------------------------------------------------------------------------------------------

/** The inline marks of the bar, as TipTap writes them. */
internal enum class Mark(val marker: String) { Bold("**"), Italic("*"), Strike("~~"), Code("`") }

private const val MARK_CHARS = "*~`"

private fun isWordChar(c: Char) = c.isLetterOrDigit()

/**
 * A run of text a mark applies to: its core `[coreStart, coreEnd)` and the marker characters around it
 * (`[leftStart, coreStart)`, `[coreEnd, rightEnd)`).
 */
private class Span(val coreStart: Int, val coreEnd: Int, val leftStart: Int, val rightEnd: Int)

private fun spanOf(text: CharSequence, line: MdLine, from: Int, to: Int): Span {
    val lo = line.contentStart.coerceAtMost(line.end)
    var a = from.coerceIn(lo, line.end)
    var b = to.coerceIn(lo, line.end)
    if (a < b) {
        while (a < b && text[a].isWhitespace()) a++
        while (b > a && text[b - 1].isWhitespace()) b--
        // A selection that takes the markers in is the text inside them.
        while (a < b && text[a] in MARK_CHARS) a++
        while (b > a && text[b - 1] in MARK_CHARS) b--
    } else {
        val p = a
        val word = { i: Int -> i >= lo && i < line.end && isWordChar(text[i]) }
        var left = p
        while (left > lo && text[left - 1] in MARK_CHARS) left--
        var right = p
        while (right < line.end && text[right] in MARK_CHARS) right++
        when {
            word(p - 1) && word(p) -> {
                a = p
                b = p
            }

            // The caret just after a formatted word's closing markers, or just before its opening ones.
            left < p && word(left - 1) -> {
                a = left
                b = left
            }

            right > p && word(right) -> {
                a = right
                b = right
            }

            else -> return Span(p, p, left, right)
        }
        while (word(a - 1)) a--
        while (word(b)) b++
    }
    var l = a
    while (l > lo && text[l - 1] in MARK_CHARS) l--
    var r = b
    while (r < line.end && text[r] in MARK_CHARS) r++
    return Span(a, b, l, r)
}

private fun count(text: CharSequence, from: Int, to: Int, c: Char): Int = (from until to).count { text[it] == c }

private fun hasMark(text: CharSequence, s: Span, mark: Mark): Boolean {
    val c = mark.marker[0]
    val n = minOf(count(text, s.leftStart, s.coreStart, c), count(text, s.coreEnd, s.rightEnd, c))
    return when (mark) {
        Mark.Bold, Mark.Strike -> n >= 2
        Mark.Italic -> n == 1 || n >= 3
        Mark.Code -> n >= 1
    }
}

/** The spans [sel] covers: one per touched line with text (the selection on one line: that part of it). */
private fun spansOf(text: CharSequence, sel: TextRange): List<Span> {
    val lines = touchedLines(text, sel)
    if (lines.size == 1) return listOf(spanOf(text, lines[0], sel.min, sel.max))
    return lines.map { spanOf(text, it, maxOf(sel.min, it.start), minOf(sel.max, it.end)) }
        .filter { it.coreStart < it.coreEnd }
}

/** Whether every span [sel] covers has [mark]. */
internal fun hasMark(text: CharSequence, sel: TextRange, mark: Mark): Boolean {
    val spans = spansOf(text, sel)
    return spans.isNotEmpty() && spans.all { hasMark(text, it, mark) }
}

/**
 * The mark buttons: wraps the selection (or the word under the caret, or nothing: a pair to type into) in [mark], or
 * unwraps it when every part of it has the mark already. A selection over several lines is marked line by line.
 */
internal fun toggleMark(text: CharSequence, sel: TextRange, mark: Mark): TextEdit {
    val spans = spansOf(text, sel)
    if (spans.isEmpty()) return TextEdit(emptyList(), sel)
    val on = spans.all { hasMark(text, it, mark) }
    val m = mark.marker
    val c = m[0]
    val changes = ArrayList<Change>()
    for (s in spans) {
        if (on) {
            // The marker characters nearest the text go (the outer ones may be another mark's).
            val take = if (mark == Mark.Italic) 1 else m.length
            val left = ArrayList<Int>()
            var i = s.coreStart - 1
            while (i >= s.leftStart && left.size < take) {
                if (text[i] == c) left.add(i)
                i--
            }
            val right = ArrayList<Int>()
            i = s.coreEnd
            while (i < s.rightEnd && right.size < take) {
                if (text[i] == c) right.add(i)
                i++
            }
            left.asReversed().forEach { changes.add(Change(it, it + 1, "")) }
            right.forEach { changes.add(Change(it, it + 1, "")) }
        } else if (!hasMark(text, s, mark)) {
            if (s.coreStart == s.coreEnd) {
                changes.add(Change(s.coreStart, s.coreStart, m + m))
            } else {
                changes.add(Change(s.coreStart, s.coreStart, m))
                changes.add(Change(s.coreEnd, s.coreEnd, m))
            }
        }
    }
    changes.sortBy { it.start }
    val only = spans.singleOrNull()
    return when {
        // A pair to type into: the caret between its halves.
        only != null && !on && only.coreStart == only.coreEnd -> TextEdit(changes, TextRange(only.coreStart + m.length))

        // The caret keeps its place in the word, or before or after its markers.
        sel.collapsed && only != null ->
            TextEdit(changes, TextRange(mapOffset(sel.start, changes, after = sel.start > only.coreStart)))

        else -> editOf(changes, spans.first().coreStart, spans.last().coreEnd)
    }
}

// ---- links -------------------------------------------------------------------------------------------------------

private val LINK = Regex("""\[([^\]\n]*)]\(([^)\s]*)(?:[ \t]+"[^"\n]*")?\)""")
private val URL = Regex("""^(https?://|mailto:)\S+$""")

/** The link the URL placeholder of a new link stands for (selected, so a paste replaces it). */
internal const val LINK_PLACEHOLDER = "https://"

/** The `[label](url)` [sel] lies in, as its range, or null. */
private fun linkAt(text: CharSequence, sel: TextRange): MatchResult? {
    val line = lineAt(text, sel.min)
    if (sel.max > line.end) return null
    val s = text.subSequence(line.start, line.end)
    return LINK.findAll(s).firstOrNull { m ->
        val a = line.start + m.range.first
        val b = line.start + m.range.last + 1
        (m.range.first == 0 || s[m.range.first - 1] != '!') && a <= sel.min && sel.max <= b &&
            !(sel.collapsed && (sel.min == a || sel.min == b))
    }?.let { m -> LINK.find(text, line.start + m.range.first) }
}

/** Whether [sel] lies in a link. */
internal fun inLink(text: CharSequence, sel: TextRange): Boolean = linkAt(text, sel) != null

/**
 * The link button: in a link it leaves the label as plain text; on a selection (or the word under the caret) it makes
 * `[text](https://)` with the URL placeholder selected (a URL becomes its own label); on nothing it makes `[](https://)`
 * with the caret in the label.
 */
internal fun toggleLink(text: CharSequence, sel: TextRange): TextEdit {
    linkAt(text, sel)?.let { m ->
        val label = m.groupValues[1]
        val a = m.range.first
        return TextEdit(listOf(Change(a, m.range.last + 1, label)), TextRange(a, a + label.length))
    }
    val line = lineAt(text, sel.min)
    val s = spanOf(text, line, sel.min, minOf(sel.max, line.end))
    val a = s.coreStart
    val b = s.coreEnd
    if (a == b) return TextEdit(listOf(Change(a, a, "[]($LINK_PLACEHOLDER)")), TextRange(a + 1))
    val core = text.subSequence(a, b).toString()
    if (URL.matches(
            core
        )
    ) {
        return TextEdit(listOf(Change(a, b, "[$core]($core)")), TextRange(a + 1, a + 1 + core.length))
    }
    val url = b + 1 + 2
    return TextEdit(
        listOf(Change(a, a, "["), Change(b, b, "]($LINK_PLACEHOLDER)")),
        TextRange(url, url + LINK_PLACEHOLDER.length)
    )
}

// ---- the bar's state ---------------------------------------------------------------------------------------------

/** What the caret's line and selection are, for the bar's buttons. [heading] is 0 off a heading. */
internal data class FormatState(
    val block: BlockKind = BlockKind.Paragraph,
    val heading: Int = 0,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val strike: Boolean = false,
    val code: Boolean = false,
    val link: Boolean = false,
    val canIndent: Boolean = false,
    val canOutdent: Boolean = false
)

/** The bar's state at [sel]: reads the touched lines only. */
internal fun formatState(text: CharSequence, sel: TextRange): FormatState {
    val line = lineAt(text, sel.min)
    return FormatState(
        block = line.kind,
        heading = if (line.kind == BlockKind.Heading) line.level else 0,
        bold = hasMark(text, sel, Mark.Bold),
        italic = hasMark(text, sel, Mark.Italic),
        strike = hasMark(text, sel, Mark.Strike),
        code = hasMark(text, sel, Mark.Code),
        link = inLink(text, sel),
        canIndent = canNest(text, sel, deeper = true),
        canOutdent = canNest(text, sel, deeper = false)
    )
}
