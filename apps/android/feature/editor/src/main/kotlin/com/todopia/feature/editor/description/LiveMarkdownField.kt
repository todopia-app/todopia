// The description's field while it is edited: the Markdown source styled as it is typed (owner 2026-11-23: "a checklist
// shows boxes, a heading a heading, bold bold, while editing"), over the same `TextFieldState` the controller saves. The
// look is `LiveMarkdown.kt`'s, applied by an OutputTransformation (span styles, paragraph styles): the text the field
// holds, the IME reads and the store gets is the source, unchanged. A marker's gutter is its text stretched (scale X) to
// a set width, measured in the theme's font, so boxes and texts line up and the caret at a content's start stands where
// the text starts. Behind the text it draws the bullets, the quotes' bars and the code blocks' ground; over it, a task
// line's gutter is a real `Checkbox` that toggles `[ ]` / `[x]` in place (the caret and the keyboard stay) and saves at
// once.
//
// The shown characters differ from the source only between the field's paragraphs (a heading on its own, with a taller
// line; runs of lines that wrap alike, with their hanging indent): the line break there is shown as a zero-width space,
// since a paragraph style next to a `\n` would add an empty line (every arrangement does, foundation 1.13). Same length,
// so offsets are the source's. Compose copies the shown text; the field puts the source's back on the platform
// clipboard right after ([CopiedSource]). Never a `Clipboard` of its own in `LocalClipboard`: Compose's selection reads
// the platform clipboard through it and throws on any other implementation (a crash on selecting text, 2026-11-23).
package com.todopia.feature.editor.description

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.then
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.referentialEqualityPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextGeometricTransform
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.todopia.feature.editor.R
import com.todopia.ui.Checkbox
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeColors
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

private const val ZERO_WIDTH_SPACE = "\u200B"

/** A style that changes nothing ([LiveOutput]'s first range). */
private val NEUTRAL = SpanStyle()

/** Every line keeps its full height (a heading is a paragraph of its own: trimmed, the lines around it would shrink). */
private val FIELD_LINE_HEIGHT = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)

/** A heading's size by level (the rendered view's), and its line's height as a multiple of it. */
private val HEADING_SIZES = listOf(22.sp, 19.sp, 17.sp)
private const val HEADING_LINE = 1.35f

/** The space between a checklist box and its text. */
private val BOX_GAP = 6.dp

/** Where a bullet's dot sits: across its gutter, and above the baseline (in ems of the text). */
private const val BULLET_ACROSS = 0.4f
private const val BULLET_RISE = 0.32f

/** Widths in ems, in the field's font, of the text a gutter is stretched from. */
internal class MarkWidths(
    val space: Float = 0.27f,
    val taskOpen: Float = 1.6f,
    val taskDone: Float = 1.7f,
    val bullet: Float = 0.6f,
    val quote: Float = 0.85f
)

/** The span style of each [LiveStyle] and the paragraph styles, for one theme whose marks are [widths] wide. */
internal class LiveStyles(colors: DopeColors, private val widths: MarkWidths = MarkWidths()) {
    private val spans = LiveStyle.entries.map { style(it, colors) }

    private val headings = HEADING_SIZES.map {
        ParagraphStyle(lineHeight = it * HEADING_LINE, lineHeightStyle = FIELD_LINE_HEIGHT)
    }
    private val hanging = HashMap<Float, ParagraphStyle>()

    // An indent's last space spaced to its depth's width (the others hidden).
    private val indents = (1..MAX_LIVE_DEPTH).map { gap(it * INDENT_EM) }

    fun span(style: LiveStyle): SpanStyle = spans[style.ordinal]

    /** A paragraph's style: a heading's of [level], or (0) lines whose wrapped lines start [hang] ems in. */
    fun paragraph(level: Int, hang: Float): ParagraphStyle = if (level > 0) {
        headings[(level - 1).coerceAtMost(headings.size - 1)]
    } else {
        hanging.getOrPut(hang) { ParagraphStyle(textIndent = TextIndent(0.sp, hang.em)) }
    }

    /**
     * A space stretched to [width] ems, without ink. Stretched, not letter-spaced: a letter spacing is laid out half
     * after the character, so the caret at the content's start would stand in the gutter.
     */
    private fun gap(width: Float, from: Float = widths.space) =
        SpanStyle(color = Color.Transparent, textGeometricTransform = TextGeometricTransform(scaleX = width / from))

    /** The last space of an item's indent at [depth] (1 or more). */
    fun indent(depth: Int): SpanStyle = indents[(depth - 1).coerceIn(0, indents.size - 1)]

    private fun style(s: LiveStyle, colors: DopeColors): SpanStyle = when (s) {
        // Near zero, not zero: Android refuses a text size of 0.
        LiveStyle.Hidden -> SpanStyle(color = Color.Transparent, fontSize = 0.01.sp)

        LiveStyle.TaskGap -> gap(TASK_GUTTER_EM)

        LiveStyle.BulletGap -> gap(BULLET_GUTTER_EM)

        LiveStyle.QuoteGap -> gap(QUOTE_GUTTER_EM)

        LiveStyle.TaskOpenMark -> gap(TASK_GUTTER_EM, widths.taskOpen)

        LiveStyle.TaskDoneMark -> gap(TASK_GUTTER_EM, widths.taskDone)

        LiveStyle.BulletMark -> gap(BULLET_GUTTER_EM, widths.bullet)

        LiveStyle.QuoteMark -> gap(QUOTE_GUTTER_EM, widths.quote)

        LiveStyle.Marker -> SpanStyle(color = colors.mutedForeground)

        LiveStyle.Bold -> SpanStyle(fontWeight = FontWeight.Bold)

        LiveStyle.Italic -> SpanStyle(fontStyle = FontStyle.Italic)

        LiveStyle.Strike -> SpanStyle(textDecoration = TextDecoration.LineThrough, color = colors.mutedForeground)

        LiveStyle.Code -> SpanStyle(fontFamily = FontFamily.Monospace, background = colors.muted)

        LiveStyle.Link -> SpanStyle(color = colors.brand, textDecoration = TextDecoration.Underline)

        LiveStyle.Chip -> SpanStyle(background = colors.muted, fontWeight = FontWeight.Medium)

        LiveStyle.Quote, LiveStyle.Done -> SpanStyle(color = colors.mutedForeground)

        LiveStyle.CodeBlock -> SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 14.sp)

        LiveStyle.Heading1 -> SpanStyle(fontSize = HEADING_SIZES[0], fontWeight = FontWeight.SemiBold)

        LiveStyle.Heading2 -> SpanStyle(fontSize = HEADING_SIZES[1], fontWeight = FontWeight.SemiBold)

        LiveStyle.Heading3 -> SpanStyle(fontSize = HEADING_SIZES[2], fontWeight = FontWeight.SemiBold)
    }
}

/** The field's look: [styles] over the ranges of [live]'s analysis, the paragraphs' line breaks as zero-width spaces. */
internal class LiveOutput(private val live: LiveMarkdown, private val styles: LiveStyles) : OutputTransformation {
    override fun TextFieldBuffer.transformOutput() {
        val doc = live.analyze(asCharSequence())
        if (length == 0) return
        // A buffer records each style as a change and merges it into the changes before: one change over the whole
        // text first keeps that list one long, so the thousands of ranges of a long description cost linear time
        // (without it 4 000 ranges took 20 ms on the JVM, with it 0.6 ms; foundation 1.13).
        addStyle(NEUTRAL, 0, length)
        val p = doc.paragraphs
        for (b in p.breaks) replace(b, b + 1, ZERO_WIDTH_SPACE)
        for (k in p.starts.indices) addStyle(styles.paragraph(p.levels[k], p.hangs[k]), p.starts[k], p.ends[k])
        val hidden = styles.span(LiveStyle.Hidden)
        for (i in 0 until doc.lineCount) {
            val s = doc.starts[i]
            val line = doc.lines[i]
            for (r in line.ranges) addStyle(styles.span(r.style), s + r.start, s + r.end)
            // An item's indent: its depth's width (a top-level item's stray indent: none).
            if (line.indentEnd > 0 && doc.isItem(i)) {
                val d = doc.depth[i]
                if (d == 0) {
                    addStyle(hidden, s, s + line.indentEnd)
                } else {
                    if (line.indentEnd > 1) addStyle(hidden, s, s + line.indentEnd - 1)
                    addStyle(styles.indent(d), s + line.indentEnd - 1, s + line.indentEnd)
                }
            }
        }
    }
}

/**
 * What the user does at a block's prefix: Backspace at the content's start lifts the block ([liftBlock]); a collapsed
 * caret that lands in a prefix (a tap, an arrow, the IME) rests out of it ([clampCaret]). Never the controller's or the
 * bar's own edits.
 */
internal class BlockInput(private val live: LiveMarkdown) : InputTransformation {
    override fun TextFieldBuffer.transformInput() {
        val before = originalSelection
        // A selection left (a cut, typed over, collapsed after a copy): what it showed and held, for the clipboard
        // ([CopiedSource]), which the platform tells of after the text or the selection has changed.
        if (!before.collapsed) live.lastSelected = live.analyze(originalText).selected(before)
        if (before.collapsed && changes.changeCount == 1) {
            val deleted = changes.getOriginalRange(0)
            if (changes.getRange(0).length == 0 && deleted.length == 1 && deleted.end == before.start) {
                val doc = live.analyze(originalText)
                if (doc.prefixEnd(doc.lineOf(before.start)) == before.start) {
                    val e = liftBlock(originalText, lineAt(originalText, before.start))
                    revertAllChanges()
                    for (c in e.changes.asReversed()) replace(c.start, c.end, c.text)
                    selection = e.selection
                    return
                }
            }
        }
        val sel = selection
        if (!sel.collapsed) return
        val to = live.analyze(asCharSequence()).clampCaret(if (before.collapsed) before.start else -1, sel.start)
        if (to != sel.start) selection = TextRange(to)
    }
}

/** What a range of the field showed ([shown]) and holds ([source]). */
internal class Shown(val shown: String, val source: String)

/** What [sel] of this text shows and holds. */
internal fun LiveDoc.selected(sel: TextRange): Shown? = if (sel.collapsed ||
    sel.max > text.length
) {
    null
} else {
    Shown(shown(sel.min, sel.max), text.substring(sel.min, sel.max))
}

/** [from, to) of the text as the field shows it: the source with its paragraphs' line breaks as zero-width spaces. */
internal fun LiveDoc.shown(from: Int, to: Int): String {
    val out = StringBuilder(to - from).append(text, from, to)
    for (b in paragraphs.breaks) if (b in from until to) out.setCharAt(b - from, ZERO_WIDTH_SPACE[0])
    return out.toString()
}

/**
 * The source text a clip [copied] from the field stands for, or null when it is not the field's or needs nothing: what
 * the [current] selection or the one [last] left (a copy collapses it, a cut removes it, before the platform reports the
 * clip) shows.
 */
internal fun sourceOfClip(copied: CharSequence, current: Shown?, last: Shown?): String? {
    if (!copied.contains(ZERO_WIDTH_SPACE)) return null
    val source = listOfNotNull(current, last).firstOrNull { it.shown.contentEquals(copied) }?.source
    // Nothing to change (a range without a paragraph break, holding a zero-width space of its own): leave it.
    return source?.takeIf { !it.contentEquals(copied) }
}

/**
 * While the field is shown, a clip Compose copied or cut from it (the shown text) is replaced on the platform clipboard
 * by the source text, real line breaks and all: every way to copy (the selection's menu, either context menu, a
 * keyboard, accessibility) ends in the platform clipboard, so this needs no hook into any of them.
 */
private class CopiedSource(
    private val clipboard: ClipboardManager?,
    private val state: TextFieldState,
    private val live: LiveMarkdown
) : ClipboardManager.OnPrimaryClipChangedListener {
    init {
        clipboard?.addPrimaryClipChangedListener(this)
    }

    override fun onPrimaryClipChanged() {
        val clip = runCatching { clipboard?.primaryClip }.getOrNull() ?: return
        if (clip.itemCount != 1) return
        val copied = clip.getItemAt(0).text ?: return
        val current = live.analyze(state.text).selected(state.selection)
        val source = sourceOfClip(copied, current, live.lastSelected) ?: return
        runCatching { clipboard?.setPrimaryClip(ClipData.newPlainText(clip.description.label, source)) }
    }

    fun close() {
        clipboard?.removePrimaryClipChangedListener(this)
    }
}

/** The field's last text layout, read where it is used (the draw and the boxes' layout), so typing recomposes nothing. */
private class LayoutHolder {
    var provider by mutableStateOf<(() -> TextLayoutResult?)?>(null, referentialEqualityPolicy())

    fun result(): TextLayoutResult? = provider?.invoke()
}

/**
 * The description's field: [state]'s Markdown styled while it is typed, [label] its accessible name, [placeholder] shown
 * while it is empty. A checklist box toggled in it changes [state] and calls [onToggled] (the save).
 */
@Composable
internal fun LiveMarkdownField(
    state: TextFieldState,
    label: String,
    placeholder: String,
    onToggled: () -> Unit,
    modifier: Modifier = Modifier,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default
) {
    val colors = Dope.colors
    val base = Dope.type.input
    val live = remember(state) { LiveMarkdown() }
    val textStyle = remember(base, colors) {
        base.copy(color = colors.foreground, lineHeightStyle = FIELD_LINE_HEIGHT)
    }
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val widths = remember(measurer, textStyle, density) {
        val em = with(density) { textStyle.fontSize.toPx() }

        // A mark's advance: what comes after it starts there (a trailing space has no width of its own in a layout).
        fun width(mark: String, fallback: Float): Float {
            val r = measurer.measure(mark + "x", textStyle)
            return (r.getHorizontalPosition(mark.length, true) / em).takeIf { it > 0f } ?: fallback
        }
        val d = MarkWidths()
        MarkWidths(
            width(" ", d.space),
            width("- [ ] ", d.taskOpen),
            width("- [x] ", d.taskDone),
            width("- ", d.bullet),
            width("> ", d.quote)
        )
    }
    val styles = remember(colors, widths) { LiveStyles(colors, widths) }
    val output = remember(live, styles) { LiveOutput(live, styles) }
    val input = remember(live) { ListContinuation.then(BlockInput(live)) }
    val layout = remember { LayoutHolder() }
    val context = LocalContext.current
    DisposableEffect(context, state, live) {
        val copied = CopiedSource(context.getSystemService(ClipboardManager::class.java), state, live)
        onDispose(copied::close)
    }
    // A selection made without a change of the text (a long press, the handles) is remembered too.
    LaunchedEffect(state, live) {
        snapshotFlow { state.selection }.collect { sel ->
            if (!sel.collapsed) live.lastSelected = live.analyze(state.text).selected(sel)
        }
    }
    run {
        BasicTextField(
            state = state,
            modifier = modifier.semantics { contentDescription = label },
            inputTransformation = input,
            outputTransformation = output,
            textStyle = textStyle,
            keyboardOptions = keyboardOptions,
            lineLimits = TextFieldLineLimits.MultiLine(2),
            onTextLayout = { layout.provider = it },
            cursorBrush = SolidColor(colors.foreground),
            decorator = { inner ->
                Box(Modifier.fillMaxWidth().sizeIn(minHeight = TouchTarget).padding(vertical = 10.dp)) {
                    Box(Modifier.fillMaxWidth()) {
                        if (state.text.isEmpty() && placeholder.isNotEmpty()) {
                            Text(placeholder, style = base, color = colors.mutedForeground, maxLines = 1)
                        }
                        Box(
                            Modifier.matchParentSize().drawBehind {
                                val l = layout.result() ?: return@drawBehind
                                drawLive(live.analyze(state.text), l, colors, textStyle)
                            }
                        )
                        inner()
                        TaskBoxes(state, live, layout, onToggled, Modifier.matchParentSize())
                    }
                }
            }
        )
    }
}

/** The bullets, the quotes' bars and the code blocks' ground of [doc], placed by the field's layout [l]. */
private fun DrawScope.drawLive(doc: LiveDoc, l: TextLayoutResult, colors: DopeColors, style: TextStyle) {
    // A layout of another text (a frame between an edit and its layout) draws nothing.
    if (l.layoutInput.text.length != doc.text.length) return
    val bleed = 6.dp.toPx()
    for (b in doc.codeBlocks) {
        val top = l.getLineTop(l.getLineForOffset(doc.starts[b.first]))
        val bottom = l.getLineBottom(l.getLineForOffset(doc.lineEnd(b.last)))
        drawRoundRect(
            colors.muted,
            Offset(-bleed, top),
            Size(size.width + 2 * bleed, bottom - top),
            CornerRadius(4.dp.toPx())
        )
    }
    val em = style.fontSize.toPx()
    for (i in 0 until doc.lineCount) {
        if (doc.code[i]) continue
        val line = doc.lines[i]
        val s = doc.starts[i]
        when (line.kind) {
            BlockKind.Bullet -> {
                val x0 = l.getHorizontalPosition(s + line.indentEnd, true)
                val x1 = l.getHorizontalPosition(s + line.contentStart, true)
                val baseline = l.getLineBaseline(l.getLineForOffset(s + line.indentEnd))
                drawCircle(
                    colors.mutedForeground,
                    2.5.dp.toPx(),
                    Offset(x0 + (x1 - x0) * BULLET_ACROSS, baseline - em * BULLET_RISE)
                )
            }

            BlockKind.Quote -> {
                val top = l.getLineTop(l.getLineForOffset(s))
                val bottom = l.getLineBottom(l.getLineForOffset(doc.lineEnd(i)))
                val x0 = l.getHorizontalPosition(s + line.indentEnd, true)
                drawRect(colors.border, Offset(x0, top), Size(3.dp.toPx(), bottom - top))
            }

            else -> Unit
        }
    }
}

/**
 * A `Checkbox` over each task line's gutter (the box and its 44 dp target shrink to the gutter, so a tap on the line
 * beside it still places the caret), for the lines on screen and a screen around them only (a long checklist would
 * otherwise measure and place hundreds of boxes per keystroke). Keyed by the line's text ([LiveTask.key]): a toggle
 * keeps the box (its moment plays), a line moved by an edit elsewhere keeps its box. Placed from the text layout in the
 * layout phase: typing recomposes nothing here unless the boxes in the window change.
 */
@Composable
private fun TaskBoxes(
    state: TextFieldState,
    live: LiveMarkdown,
    layout: LayoutHolder,
    onToggled: () -> Unit,
    modifier: Modifier
) {
    // The field's part on screen and a screen around it, in its own pixels, in steps of a screen (a scroll moves it
    // only when it crosses a step).
    var window by remember { mutableStateOf(IntRange.EMPTY) }
    val tasks by remember(state, live, layout) {
        derivedStateOf {
            val l = layout.result() ?: return@derivedStateOf emptyList()
            val w = window
            // A layout of the text before the last keystroke places them for a frame: close enough for the window.
            val last = l.layoutInput.text.length
            live.analyze(state.text).tasks.mapNotNull { t ->
                val y = l.getLineTop(l.getLineForOffset(t.markerStart.coerceAtMost(last))).roundToInt()
                if (y in w) t.key to t.checked else null
            }
        }
    }
    val label = stringResource(R.string.description_task_item)
    Layout(
        content = {
            for ((k, checked) in tasks) {
                key(k) {
                    Checkbox(checked, { toggleTask(state, live, k, onToggled) }, label)
                }
            }
        },
        modifier = modifier.onGloballyPositioned { c ->
            val shown = c.boundsInWindow()
            val top = c.positionInWindow().y
            val screen = (shown.height).coerceAtLeast(1f)
            val from = floor((shown.top - top - screen) / screen) * screen
            val to = ceil((shown.bottom - top + screen) / screen) * screen
            val next = from.roundToInt()..to.roundToInt()
            if (next != window) window = next
        }
    ) { measurables, constraints ->
        val doc = live.analyze(state.text)
        val l = layout.result()?.takeIf { it.layoutInput.text.length == doc.text.length }
        val byKey = doc.tasks.associateBy { it.key }
        val shown = tasks
        val placed = if (l == null) {
            emptyList()
        } else {
            measurables.mapIndexedNotNull { i, m ->
                val t = shown.getOrNull(i)?.let { byKey[it.first] } ?: return@mapIndexedNotNull null
                val x0 = l.getHorizontalPosition(t.markerStart, true)
                val x1 = l.getHorizontalPosition(t.contentStart, true)
                val row = l.getLineForOffset(t.markerStart)
                val top = l.getLineTop(row)
                // The box sits at the gutter's start, a gap before the text.
                val w = (x1 - x0 - BOX_GAP.toPx()).roundToInt().coerceAtLeast(1)
                val h = (l.getLineBottom(row) - top).roundToInt().coerceAtLeast(1)
                Triple(m.measure(Constraints.fixed(w, h)), x0.roundToInt(), top.roundToInt())
            }
        }
        layout(constraints.maxWidth, constraints.maxHeight) {
            for ((p, x, y) in placed) p.place(x, y)
        }
    }
}

/** Toggles the box of the checklist line [key] of [state] in place, then [onToggled]. */
private fun toggleTask(state: TextFieldState, live: LiveMarkdown, key: String, onToggled: () -> Unit) {
    val t = live.analyze(state.text).tasks.firstOrNull { it.key == key } ?: return
    state.edit { replace(t.box, t.box + 1, if (t.checked) " " else "x") }
    onToggled()
}
