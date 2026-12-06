// The description's rendered view (spec §8.3: headings, emphasis, lists, task checkboxes, links, tables as text, `att:`
// chips): the blocks of `Markdown.kt` laid out with the theme's type. A task item's box toggles through [onToggleTask]
// (the line it sits on), a heading's chevron folds its section (`Folds.kt`); everything else is read-only, a tap
// elsewhere is the caller's.
package com.todopia.feature.editor.description

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.todopia.feature.editor.R
import com.todopia.ui.Checkbox
import com.todopia.ui.IconButton
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope

private val INDENT = 20.dp

/**
 * The rendered description. A heading of level 1–3 with something under it has a chevron that folds the blocks under it
 * (owner 2026-11-24, `Folds.kt`): [folded] are the fold keys of the folded headings, [onToggleFold] gets the key of the
 * heading whose chevron was pressed (no chevrons without it).
 */
@Composable
internal fun MarkdownView(
    md: String,
    onToggleTask: (line: Int) -> Unit,
    modifier: Modifier = Modifier,
    folded: Set<String> = emptySet(),
    onToggleFold: ((key: String) -> Unit)? = null
) {
    val blocks = remember(md) { parseMarkdown(md) }
    val keys = remember(blocks) { foldKeysOf(blocks) }
    val hidden = remember(blocks, folded) {
        hiddenBlocks(
            blocks.map { it.foldLevel },
            keys.map {
                it != null &&
                    it in folded
            }
        )
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        blocks.forEachIndexed { i, b ->
            if (hidden[i]) return@forEachIndexed
            val key = keys[i]
            if (key != null && onToggleFold != null && foldsSomething(blocks, i)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) { Block(b, onToggleTask) }
                    val isFolded = key in folded
                    IconButton(
                        if (isFolded) DopeIcons.ChevronRight else DopeIcons.ChevronDown,
                        stringResource(if (isFolded) R.string.description_expand else R.string.description_collapse),
                        { onToggleFold(key) }
                    )
                }
            } else {
                Block(b, onToggleTask)
            }
        }
    }
}

@Composable
private fun Block(b: MdBlock, onToggleTask: (Int) -> Unit) {
    val colors = Dope.colors
    val body = Dope.type.body.copy(color = colors.foreground)
    when (b) {
        is MdBlock.Heading -> {
            val size = when (b.level) {
                1 -> 22.sp
                2 -> 19.sp
                else -> 16.sp
            }
            RichText(b.spans, body.copy(fontSize = size, lineHeight = size * 1.35f, fontWeight = FontWeight.SemiBold))
        }

        is MdBlock.Paragraph -> RichText(b.spans, body)

        is MdBlock.Item -> Row(
            Modifier.padding(start = INDENT * b.depth),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top
        ) {
            val task = b.checked
            if (task != null) {
                Checkbox(task, { onToggleTask(b.line) }, stringResource(R.string.description_task_item))
            } else {
                BasicText(b.marker, Modifier.width(22.dp), style = body.copy(color = colors.mutedForeground))
            }
            // A task item's first line sits on its box's centre (the box's 44 dp touch target is taller than a line;
            // owner 2026-11-23: the text rode above the box).
            val lineTop = if (task == null) {
                0.dp
            } else {
                with(LocalDensity.current) {
                    ((TouchTarget.toPx() - body.lineHeight.toPx()) / 2f).coerceAtLeast(0f).toDp()
                }
            }
            RichText(
                b.spans,
                if (task == true) body.copy(color = colors.mutedForeground) else body,
                Modifier.weight(1f).padding(top = lineTop)
            )
        }

        is MdBlock.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(colors.border))
            RichText(b.spans, body.copy(color = colors.mutedForeground), Modifier.padding(start = 12.dp))
        }

        is MdBlock.Code -> BasicText(
            b.text,
            Modifier.fillMaxWidth().background(colors.muted, Dope.shapes.sm).padding(8.dp),
            style = body.copy(fontFamily = FontFamily.Monospace, fontSize = 13.sp)
        )

        is MdBlock.Rule -> Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))

        is MdBlock.Table -> Column(Modifier.fillMaxWidth().background(colors.muted, Dope.shapes.sm).padding(8.dp)) {
            b.rows.forEachIndexed { i, row ->
                BasicText(
                    decodeEntities(row.joinToString("   |   ")),
                    style = body.copy(
                        fontFamily = FontFamily.Monospace,
                        fontSize = 13.sp,
                        fontWeight = if (i ==
                            0
                        ) {
                            FontWeight.SemiBold
                        } else {
                            FontWeight.Normal
                        }
                    )
                )
            }
        }
    }
}

@Composable
private fun RichText(spans: List<MdSpan>, style: TextStyle, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    val uriHandler = LocalUriHandler.current
    val text = remember(spans, colors, style, uriHandler) {
        annotate(spans, colors.mutedForeground, colors.muted, colors.brand) { url ->
            // No browser for it, a refused scheme: a tap on a link is never worth a crash.
            runCatching { uriHandler.openUri(url) }
        }
    }
    BasicText(text, modifier, style = style)
}

/**
 * The spans as styled text. Only `http`, `https` and `mailto` targets become links ([isOpenableLink]): a scheme-less,
 * relative or `file:` target is shown as plain text, since opening it would throw. [open] runs on a tap.
 */
internal fun annotate(
    spans: List<MdSpan>,
    muted: Color,
    chip: Color,
    link: Color,
    open: (String) -> Unit
): AnnotatedString = buildAnnotatedString {
    fun add(s: MdSpan) {
        when (s) {
            is MdSpan.Text -> {
                val style = SpanStyle(
                    fontWeight = if (s.bold) FontWeight.Bold else null,
                    fontStyle = if (s.italic) FontStyle.Italic else null,
                    textDecoration = if (s.strike) TextDecoration.LineThrough else null,
                    fontFamily = if (s.code) FontFamily.Monospace else null,
                    background = if (s.code) chip else Color.Unspecified,
                    color = if (s.strike) muted else Color.Unspecified
                )
                withStyle(style) { append(s.text) }
            }

            is MdSpan.Link -> if (isOpenableLink(s.url)) {
                withLink(
                    LinkAnnotation.Url(
                        s.url,
                        TextLinkStyles(SpanStyle(color = link, textDecoration = TextDecoration.Underline))
                    ) { open(s.url) }
                ) { s.children.forEach(::add) }
            } else {
                s.children.forEach(::add)
            }

            // The attachment's name as a chip; opening it is the attachments round's.
            is MdSpan.Attachment -> withStyle(SpanStyle(background = chip, fontWeight = FontWeight.Medium)) {
                append(" " + s.name.ifEmpty { "…" } + " ")
            }
        }
    }
    spans.forEach(::add)
}
