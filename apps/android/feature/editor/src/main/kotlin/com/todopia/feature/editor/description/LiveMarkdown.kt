// The description's live look while it is edited (owner 2026-11-23: "Markdown does not render" in the field): what each
// line of the Markdown source looks like, as ranges of styles. Pure (no Compose state): `LiveMarkdownField.kt` turns the
// ranges into span styles in the field's OutputTransformation, which never changes the text's length, so an offset of
// the source is an offset of what is shown.
//
// A line's block marker and indent (`## `, `> `, `- `, `- [ ] `, `1. `) are its prefix, without ink: a heading's has no
// width, a list item's or a quote's is a gutter of a set width the field draws a bullet, a box or a bar in (a number
// stays, dimmed; an item's indent is its depth's width); a wrapped line hangs under the content. The caret never rests in a prefix
// ([clampCaret]) and Backspace at the content's start lifts the block ([liftBlock]), as TipTap's do. Inline
// markers (`**`, `*`, `~~`, `` ` ``, a link's brackets and target) stay where they are, dimmed: hidden, the caret's place
// at a mark's edge (inside it or outside) could not be seen. The reading rules are `Markdown.kt`'s (the rendered view's)
// and the bar's (`MarkdownEdits.kt` `parseLine`), so what the field styles is what the view renders.
//
// Lines are cached by their text: an edit reads again only the lines it changed; an analysis of an unchanged text (a
// caret move, the output after the input) is the last one.
package com.todopia.feature.editor.description

import androidx.compose.ui.text.TextRange
import com.todopia.model.attachments.parseRefTarget

/** What a range looks like; `LiveMarkdownField.kt` maps each to a span style. */
internal enum class LiveStyle {
    /** A block marker: no width, no ink. */
    Hidden,

    /**
     * A marker's last space as a task's gutter ([TASK_GUTTER_EM] wide, the field's box in it), no ink; the marker before
     * it is [Hidden].
     */
    TaskGap,

    /** A bullet's gutter ([BULLET_GUTTER_EM], the field's dot in it). */
    BulletGap,

    /** A quote's gutter ([QUOTE_GUTTER_EM], the field's bar in it). */
    QuoteGap,

    /**
     * The usual markers whole (`- [ ] `, `- [x] `, `- `, `> `), each stretched to its gutter as one range: one style run
     * per line instead of two (a long checklist lays out faster).
     */
    TaskOpenMark,
    TaskDoneMark,
    BulletMark,
    QuoteMark,

    /** A marker that stays visible, dimmed: `**`, a link's target, an ordered item's number, a fence, a rule. */
    Marker,
    Bold,
    Italic,
    Strike,
    Code,
    Link,

    /** An attachment reference's name. */
    Chip,
    Quote,

    /** A checked task item's text. */
    Done,

    /** A line in a fenced code block. */
    CodeBlock,
    Heading1,
    Heading2,
    Heading3
}

/** [style] over `[start, end)` of a line. */
internal class LiveRange(val start: Int, val end: Int, val style: LiveStyle)

/** Widths in ems of the field's text; `LiveMarkdownField.kt` stretches the gaps to them. A nesting step: */
internal const val INDENT_EM = 1.25f
internal const val TASK_GUTTER_EM = 1.65f
internal const val BULLET_GUTTER_EM = 1.25f
internal const val QUOTE_GUTTER_EM = 0.85f

/** An ordered item's number as it is shown, roughly: a digit and the `. ` after the digits. */
private const val DIGIT_EM = 0.55f
private const val ORDERED_TAIL_EM = 0.55f

/** The most nesting steps an indent shows (the rendered view's). */
internal const val MAX_LIVE_DEPTH = 6

/**
 * One line's look, its offsets relative to its start: its block [kind] (`Paragraph` for code, rules and tables), the
 * prefix `[0, contentStart)` (empty: 0) with the list marker from [indentEnd] ([indent] columns before it), a task's
 * [box] (the character between `[` and `]`, -1 otherwise), the [ranges] to style (an item's indent is not among them:
 * its width is its depth's, which the lines above decide) and the marker's [gutter] in ems.
 */
internal class LiveLine(
    val kind: BlockKind,
    val level: Int,
    val indentEnd: Int,
    val contentStart: Int,
    val box: Int,
    val checked: Boolean,
    val ranges: List<LiveRange>,
    val indent: Int = 0,
    val gutter: Float = 0f,
    /** The fence this line opens (```` ``` ```` or `~~~`) when it is read outside a code block, else null. */
    val opensFence: String? = null
)

/** A checklist line of a [LiveDoc]: [key] names it across edits of other lines; offsets are the text's. */
internal class LiveTask(
    val key: String,
    val checked: Boolean,
    val line: Int,
    val box: Int,
    val markerStart: Int,
    val contentStart: Int
)

/** The look of a whole text: its lines ([starts] their offsets) and which of them are code. */
internal class LiveDoc(
    val text: String,
    val starts: IntArray,
    val lines: Array<LiveLine>,
    /** Whether a line is in a fenced code block (its fences included). */
    val code: BooleanArray,
    /** The code blocks as their first and last line. */
    val codeBlocks: List<IntRange>,
    /** A list item's nesting depth (0 elsewhere), counted as the rendered view counts it. */
    val depth: IntArray
) {
    val lineCount: Int get() = starts.size

    fun lineEnd(i: Int): Int = if (i + 1 < starts.size) starts[i + 1] - 1 else text.length

    /** The line that holds [offset]. */
    fun lineOf(offset: Int): Int {
        var lo = 0
        var hi = starts.size - 1
        while (lo < hi) {
            val mid = (lo + hi + 1) ushr 1
            if (starts[mid] <= offset) lo = mid else hi = mid - 1
        }
        return lo
    }

    /** Whether line [i] is a list item. */
    fun isItem(i: Int): Boolean = !code[i] && lines[i].kind.let {
        it == BlockKind.Bullet || it == BlockKind.Task || it == BlockKind.Ordered
    }

    /** Where line [i]'s wrapped lines start, in ems: under its content. */
    fun hang(i: Int): Float = if (code[i]) 0f else depth[i] * INDENT_EM + lines[i].gutter

    /** The end of the prefix of line [i] (its content's start), or -1 when it has none. */
    fun prefixEnd(i: Int): Int = if (code[i] || lines[i].contentStart == 0) -1 else starts[i] + lines[i].contentStart

    /** The checklist lines, in order. */
    val tasks: List<LiveTask> by lazy {
        val out = ArrayList<LiveTask>()
        val seen = HashMap<String, Int>()
        for (i in 0 until lineCount) {
            val l = lines[i]
            if (code[i] || l.kind != BlockKind.Task) continue
            val s = starts[i]
            // The line's text without its box's state, and how many such lines came before: a toggle keeps the key.
            val body = text.substring(s, s + l.box) + " " + text.substring(s + l.box + 1, lineEnd(i))
            val n = seen.merge(body, 1, Int::plus)!!
            out.add(LiveTask("$n:$body", l.checked, i, s + l.box, s + l.indentEnd, s + l.contentStart))
        }
        out
    }

    /**
     * The paragraphs the field lays the text out in: each heading on its own (its line is taller), the rest in runs of
     * lines that wrap alike ([hang]: one hanging indent per paragraph) of at most [PARAGRAPH_LINES] lines (Compose lays
     * out a paragraph's spans in more than linear time: one paragraph of a long description took several times longer
     * than the same text in runs). A paragraph starts at a line whose line break before it the field shows as a
     * zero-width space ([ParagraphRuns.breaks]); never at the empty line after the text's last line break, which would
     * vanish.
     */
    val paragraphs: ParagraphRuns by lazy {
        val firsts = ArrayList<Int>()
        var run = 0
        for (i in 0 until lineCount) {
            val heading = !code[i] && lines[i].kind == BlockKind.Heading
            val afterHeading = i > 0 && !code[i - 1] && lines[i - 1].kind == BlockKind.Heading
            val starts = i == 0 || heading || afterHeading || run >= PARAGRAPH_LINES || hang(i) != hang(i - 1)
            if (starts && (i == 0 || this.starts[i] < text.length)) {
                firsts.add(i)
                run = 0
            }
            run++
        }
        val breaks = IntArray(firsts.size - 1) { starts[firsts[it + 1]] - 1 }
        val ends = IntArray(firsts.size) { if (it + 1 < firsts.size) starts[firsts[it + 1]] else text.length }
        val levels = IntArray(firsts.size) { k ->
            val i = firsts[k]
            if (!code[i] && lines[i].kind == BlockKind.Heading) lines[i].level else 0
        }
        val hangs = FloatArray(firsts.size) { hang(firsts[it]) }
        ParagraphRuns(IntArray(firsts.size) { starts[firsts[it]] }, ends, levels, hangs, breaks)
    }
}

/** The most lines in one of the field's paragraphs. */
internal const val PARAGRAPH_LINES = 16

/**
 * The field's paragraphs: `[starts[k], ends[k])`, a heading of [levels] `k` (0: not a heading) whose wrapped lines start
 * [hangs] `k` ems in, and the line [breaks] between them.
 */
internal class ParagraphRuns(
    val starts: IntArray,
    val ends: IntArray,
    val levels: IntArray,
    val hangs: FloatArray,
    val breaks: IntArray
)

/**
 * Where a collapsed caret moved from [old] to [new] rests: out of a line's prefix, at its content's start, or (a step
 * left from that start) at the end of the line above.
 */
internal fun LiveDoc.clampCaret(old: Int, new: Int): Int {
    val i = lineOf(new)
    val end = prefixEnd(i)
    if (end < 0 || new >= end) return new
    return if (old == end && new == end - 1 && starts[i] > 0) starts[i] - 1 else end
}

/**
 * What Backspace at the content's start of [line] does: a nested item moves out a level, any other block (a heading, a
 * quote, a top-level item) becomes a paragraph. The bar's own edits (`MarkdownEdits.kt`).
 */
internal fun liftBlock(text: CharSequence, line: MdLine): TextEdit {
    val at = TextRange(line.contentStart)
    return (if (line.isItem && canNest(text, at, deeper = false)) nest(text, at, deeper = false) else null)
        ?: setBlock(text, at, BlockKind.Paragraph)
}

/** The analyses of a field's text, with the line cache. Main thread only (the field's transformations). */
internal class LiveMarkdown {
    private var cache = HashMap<String, LiveLine>()
    private val codeLines = HashMap<Int, LiveLine>()
    private val fenceLines = HashMap<Int, LiveLine>()
    private var last: LiveDoc? = null

    /** The field's last selection, as shown and as held (its clipboard fix, `LiveMarkdownField.kt`). */
    var lastSelected: Shown? = null

    /** How many lines the last new analysis read (not found in the cache). */
    var parsed: Int = 0
        private set

    fun analyze(text: CharSequence): LiveDoc {
        last?.let { if (it.text.contentEquals(text)) return it }
        val s = text.toString()
        val starts = ArrayList<Int>()
        var at = 0
        while (true) {
            starts.add(at)
            val nl = s.indexOf('\n', at)
            if (nl < 0) break
            at = nl + 1
        }
        val n = starts.size
        val lines = arrayOfNulls<LiveLine>(n)
        val code = BooleanArray(n)
        val blocks = ArrayList<IntRange>()
        val next = HashMap<String, LiveLine>(n * 2)
        var reads = 0
        var fence: String? = null
        var blockStart = 0
        val depth = IntArray(n)
        // The indents of the open list items (the rendered view's `parseMarkdown`).
        val open = ArrayList<Int>()
        for (i in 0 until n) {
            val start = starts[i]
            val end = if (i + 1 < n) starts[i + 1] - 1 else s.length
            if (fence != null) {
                code[i] = true
                open.clear()
                if (closesFence(s, start, end, fence)) {
                    lines[i] = fenceLines.getOrPut(end - start) { fenceLine(end - start) }
                    blocks.add(blockStart..i)
                    fence = null
                } else {
                    lines[i] = codeLines.getOrPut(end - start) { codeLine(end - start) }
                }
                continue
            }
            val key = s.substring(start, end)
            val line = next[key] ?: cache[key] ?: analyzeLine(key).also { reads++ }
            next[key] = line
            if (line.opensFence != null) {
                code[i] = true
                lines[i] = fenceLines.getOrPut(end - start) { fenceLine(end - start) }
                fence = line.opensFence
                blockStart = i
                open.clear()
                continue
            }
            lines[i] = line
            val item = line.kind == BlockKind.Bullet || line.kind == BlockKind.Task || line.kind == BlockKind.Ordered
            if (item) {
                while (open.isNotEmpty() && open.last() >= line.indent) open.removeAt(open.size - 1)
                depth[i] = open.size.coerceAtMost(MAX_LIVE_DEPTH)
                open.add(line.indent)
            } else if (end > start && !key.isBlank()) {
                open.clear()
            }
        }
        // An unclosed fence runs to the end, as the rendered view reads it.
        if (fence != null) blocks.add(blockStart until n)
        cache = next
        parsed = reads
        @Suppress("UNCHECKED_CAST")
        return LiveDoc(s, starts.toIntArray(), lines as Array<LiveLine>, code, blocks, depth).also { last = it }
    }
}

private fun closesFence(s: String, start: Int, end: Int, fence: String): Boolean {
    var i = start
    while (i < end && s[i].isWhitespace()) i++
    return s.startsWith(fence, i) && i + fence.length <= end
}

private fun codeLine(length: Int) =
    LiveLine(BlockKind.Paragraph, 0, 0, 0, -1, false, listOf(LiveRange(0, length, LiveStyle.CodeBlock)))

private fun fenceLine(length: Int) = LiveLine(
    BlockKind.Paragraph,
    0,
    0,
    0,
    -1,
    false,
    listOf(LiveRange(0, length, LiveStyle.CodeBlock), LiveRange(0, length, LiveStyle.Marker))
)

/** The look of one line read outside a code block. */
internal fun analyzeLine(s: String): LiveLine {
    var first = 0
    while (first < s.length && s[first].isWhitespace()) first++
    if (first < s.length && (s[first] == '`' || s[first] == '~')) {
        FENCE.find(s)?.let { m ->
            return LiveLine(BlockKind.Paragraph, 0, 0, 0, -1, false, emptyList(), opensFence = m.groupValues[1])
        }
    }
    val line = parseLine(s, 0, s.length)
    val out = ArrayList<LiveRange>()

    fun add(start: Int, end: Int, style: LiveStyle) {
        if (end > start) out.add(LiveRange(start, end, style))
    }
    val cs = line.contentStart
    val ie = line.indentEnd - line.start
    var box = -1
    var checked = false
    var gutter = 0f

    // The usual marker stretched whole; another hidden, its last space (if it ends in one) stretched into the gutter.
    fun marker(from: Int, gap: LiveStyle, width: Float) {
        val whole = when (s.substring(from, cs)) {
            "- [ ] " -> LiveStyle.TaskOpenMark
            "- [x] " -> LiveStyle.TaskDoneMark
            "- " -> LiveStyle.BulletMark
            "> " -> LiveStyle.QuoteMark
            else -> null
        }
        if (whole != null) {
            add(from, cs, whole)
            gutter = width
        } else if (cs > from && s[cs - 1].isWhitespace()) {
            add(from, cs - 1, LiveStyle.Hidden)
            add(cs - 1, cs, gap)
            gutter = width
        } else {
            add(from, cs, LiveStyle.Hidden)
        }
    }
    when (line.kind) {
        BlockKind.Heading -> {
            add(0, cs, LiveStyle.Hidden)
            add(
                cs,
                s.length,
                when (line.level) {
                    1 -> LiveStyle.Heading1
                    2 -> LiveStyle.Heading2
                    else -> LiveStyle.Heading3
                }
            )
        }

        BlockKind.Quote -> {
            marker(0, LiveStyle.QuoteGap, QUOTE_GUTTER_EM)
            add(cs, s.length, LiveStyle.Quote)
        }

        BlockKind.Bullet -> marker(ie, LiveStyle.BulletGap, BULLET_GUTTER_EM)

        BlockKind.Task -> {
            marker(ie, LiveStyle.TaskGap, TASK_GUTTER_EM)
            box = s.indexOf('[', line.markerEnd - line.start) + 1
            checked = s[box] != ' '
            if (checked) add(cs, s.length, LiveStyle.Done)
        }

        BlockKind.Ordered -> {
            add(ie, cs, LiveStyle.Marker)
            gutter = line.number.toString().length * DIGIT_EM + ORDERED_TAIL_EM
        }

        BlockKind.Paragraph -> if (RULE.matches(s)) add(0, s.length, LiveStyle.Marker)
    }
    if (line.kind != BlockKind.Paragraph || !RULE.matches(s)) inline(s, cs, s.length, out)
    return LiveLine(line.kind, line.level, ie, cs, box, checked, out, line.indent, gutter)
}

private val URL_AT = Regex("""https?://[^\s<>)\]]+""")

private fun isWord(c: Char?) = c != null && (c.isLetterOrDigit() || c == '_')

/** Index of the `]` before [to] that closes the `[` at [open], or -1. */
private fun closingBracket(s: String, open: Int, to: Int): Int {
    var depth = 0
    var i = open
    while (i < to) {
        when (s[i]) {
            '\\' -> i++
            '[' -> depth++
            ']' -> if (--depth == 0) return i
        }
        i++
    }
    return -1
}

/** `Markdown.kt`'s `closingMarker` over `[from, to)` of [s]. */
private fun closingMarker(s: String, marker: String, from: Int, to: Int): Int {
    var j = from
    while (true) {
        j = s.indexOf(marker, j)
        if (j < 0 || j + marker.length > to) return -1
        val before = s[j - 1]
        val after = if (j + marker.length < to) s[j + marker.length] else null
        val clean = j > from && !before.isWhitespace()
        val longer = after == marker[0] && marker.length == 1 && before != marker[0]
        val intraword = marker[0] == '_' && isWord(after)
        if (clean && !longer && !intraword) return if (marker.length == 2 && after == marker[0]) j + 1 else j
        j += marker.length
    }
}

/** The inline ranges of `[from, to)` of [s]: `Markdown.kt`'s `inline` with offsets. */
private fun inline(s: String, from: Int, to: Int, out: MutableList<LiveRange>) {
    fun add(start: Int, end: Int, style: LiveStyle) {
        if (end > start) out.add(LiveRange(start, end, style))
    }
    var i = from
    while (i < to) {
        val c = s[i]
        if (c == '\\' && i + 1 < to && s[i + 1] in ESCAPABLE) {
            add(i, i + 1, LiveStyle.Marker)
            i += 2
            continue
        }
        if (c == '`') {
            var n = 1
            while (i + n < to && s[i + n] == '`') n++
            val end = s.indexOf("`".repeat(n), i + n)
            if (end > 0 && end + n <= to) {
                add(i, i + n, LiveStyle.Marker)
                add(i + n, end, LiveStyle.Code)
                add(end, end + n, LiveStyle.Marker)
                i = end + n
                continue
            }
        }
        if (c == '[' || (c == '!' && i + 1 < to && s[i + 1] == '[')) {
            val image = c == '!'
            val open = if (image) i + 1 else i
            val close = closingBracket(s, open, to)
            if (close > 0 && close + 1 < to && s[close + 1] == '(') {
                val end = s.indexOf(')', close + 2)
                if (end in 0 until to) {
                    val url = s.substring(close + 2, end).trim().substringBefore(' ')
                    add(i, open + 1, LiveStyle.Marker)
                    when {
                        parseRefTarget(url) != null -> add(open + 1, close, LiveStyle.Chip)

                        image -> Unit

                        else -> {
                            add(open + 1, close, LiveStyle.Link)
                            inline(s, open + 1, close, out)
                        }
                    }
                    add(close, end + 1, LiveStyle.Marker)
                    i = end + 1
                    continue
                }
            }
        }
        if (c == '<' && s.startsWith(COMMENT_OPEN, i)) {
            val end = s.indexOf(COMMENT_CLOSE, i + COMMENT_OPEN.length)
            if (end > 0 && end + COMMENT_CLOSE.length <= to) {
                add(i, end + COMMENT_CLOSE.length, LiveStyle.Hidden)
                i = end + COMMENT_CLOSE.length
                continue
            }
        }
        if (c == '<') {
            val end = s.indexOf('>', i)
            if (end in 0 until to && URL_AT.matchEntire(s.substring(i + 1, end)) != null) {
                add(i, i + 1, LiveStyle.Marker)
                add(i + 1, end, LiveStyle.Link)
                add(end, end + 1, LiveStyle.Marker)
                i = end + 1
                continue
            }
        }
        if (c == 'h' && (i == from || !isWord(s[i - 1])) && s.startsWith("http", i)) {
            val m = URL_AT.matchAt(s, i)
            if (m != null) {
                val url = s.substring(i, minOf(m.range.last + 1, to)).trimEnd('.', ',', ';', ':', '!', '?')
                add(i, i + url.length, LiveStyle.Link)
                i += url.length.coerceAtLeast(1)
                continue
            }
        }
        val marker = when {
            s.startsWith("**", i) && i + 2 <= to -> "**"
            s.startsWith("__", i) && i + 2 <= to -> "__"
            s.startsWith("~~", i) && i + 2 <= to -> "~~"
            s.startsWith("==", i) && i + 2 <= to -> "=="
            c == '*' || c == '_' -> c.toString()
            else -> null
        }
        if (marker != null && !(marker[0] == '_' && i > from && isWord(s[i - 1])) &&
            i + marker.length < to && !s[i + marker.length].isWhitespace()
        ) {
            val end = closingMarker(s, marker, i + marker.length, to)
            if (end > 0) {
                val inner = i + marker.length
                add(i, inner, LiveStyle.Marker)
                add(
                    inner,
                    end,
                    when (marker) {
                        "**", "__", "==" -> LiveStyle.Bold
                        "~~" -> LiveStyle.Strike
                        else -> LiveStyle.Italic
                    }
                )
                inline(s, inner, end, out)
                add(end, end + marker.length, LiveStyle.Marker)
                i = end + marker.length
                continue
            }
        }
        i++
    }
}
