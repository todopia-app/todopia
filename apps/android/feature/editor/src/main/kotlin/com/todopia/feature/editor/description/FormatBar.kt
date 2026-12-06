// The description's formatting bar (spec §8.3; the owner, 2026-11-23: "add a formatting panel"): a row of buttons over
// the keyboard while the description is being edited, in place of the editor's footer. Each tap is one edit of the
// Markdown source around the selection or on the touched lines (`MarkdownEdits.kt`); a button is lit when the caret's
// line or text has its format (a tap then takes it off). The heading button cycles H1 → H2 → H3 → text. `Done` ends
// the editing (the rendered view shows). Plus the Enter helper: a typed newline in a list item continues the list.
package com.todopia.feature.editor.description

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.todopia.feature.editor.R
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.Divider
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressFeedback
import com.todopia.ui.tapTarget
import com.todopia.ui.theme.Dope

private val ButtonFace = 36.dp

/** Applies [e] to the field: the changed ranges only (the rest of the text and the keyboard's state stay). */
internal fun TextFieldState.apply(e: TextEdit) = edit {
    for (c in e.changes.asReversed()) replace(c.start, c.end, c.text)
    selection = e.selection
}

/** Enter in a list item or a quote: the new line continues it, on an empty item it ends ([continueList]). */
internal object ListContinuation : InputTransformation {
    override fun TextFieldBuffer.transformInput() {
        val caret = selection
        if (!caret.collapsed || caret.start == 0 || charAt(caret.start - 1) != '\n') return
        // Only a typed newline: the change that ends at the caret inserted one line break, at its end (not a paste).
        var typed = false
        for (i in 0 until changes.changeCount) {
            val r = changes.getRange(i)
            if (r.end != caret.start || r.length <= changes.getOriginalRange(i).length) continue
            typed = (r.start until r.end - 1).none { charAt(it) == '\n' }
        }
        if (!typed) return
        val e = continueList(asCharSequence(), caret.start - 1) ?: return
        for (c in e.changes.asReversed()) replace(c.start, c.end, c.text)
        selection = e.selection
    }
}

/** The bar for [state]; [onDone] ends the editing. */
@Composable
internal fun FormatBar(state: TextFieldState, onDone: () -> Unit, modifier: Modifier = Modifier) {
    // Recomputed on every keystroke from the caret's lines only; the buttons recompose when a format changes.
    val format by remember(state) { derivedStateOf { formatState(state.text, state.selection) } }
    val run = { f: (
        CharSequence,
        TextRange
    ) -> TextEdit? ->
        f(state.text.toString(), state.selection)?.let(state::apply)
    }
    val headingLabel = stringResource(R.string.format_heading)
    Column(modifier.fillMaxWidth()) {
        Divider()
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically
            ) {
                val level = stringResource(R.string.format_heading_level, format.heading)
                FormatButton(
                    headingLabel,
                    active = format.heading > 0,
                    state = if (format.heading > 0) level else null,
                    onClick = { run(::cycleHeading) }
                ) { tint ->
                    Text(
                        if (format.heading > 0) "H${format.heading}" else "H",
                        style = Dope.type.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                        color = tint,
                        maxLines = 1
                    )
                }
                MarkButton(DopeIcons.Bold, R.string.format_bold, format.bold) {
                    run { t, s -> toggleMark(t, s, Mark.Bold) }
                }
                MarkButton(DopeIcons.Italic, R.string.format_italic, format.italic) {
                    run { t, s -> toggleMark(t, s, Mark.Italic) }
                }
                MarkButton(DopeIcons.Strikethrough, R.string.format_strike, format.strike) {
                    run { t, s -> toggleMark(t, s, Mark.Strike) }
                }
                MarkButton(DopeIcons.CheckSquare, R.string.format_checklist, format.block == BlockKind.Task) {
                    run { t, s -> toggleBlock(t, s, BlockKind.Task) }
                }
                MarkButton(DopeIcons.List, R.string.format_bullets, format.block == BlockKind.Bullet) {
                    run { t, s -> toggleBlock(t, s, BlockKind.Bullet) }
                }
                MarkButton(DopeIcons.ListOrdered, R.string.format_numbers, format.block == BlockKind.Ordered) {
                    run { t, s -> toggleBlock(t, s, BlockKind.Ordered) }
                }
                MarkButton(DopeIcons.Outdent, R.string.format_outdent, false, enabled = format.canOutdent) {
                    run { t, s -> nest(t, s, deeper = false) }
                }
                MarkButton(DopeIcons.Indent, R.string.format_indent, false, enabled = format.canIndent) {
                    run { t, s -> nest(t, s, deeper = true) }
                }
                MarkButton(DopeIcons.TextQuote, R.string.format_quote, format.block == BlockKind.Quote) {
                    run { t, s -> toggleBlock(t, s, BlockKind.Quote) }
                }
                MarkButton(DopeIcons.Code, R.string.format_code, format.code) {
                    run { t, s -> toggleMark(t, s, Mark.Code) }
                }
                MarkButton(DopeIcons.Link, R.string.format_link, format.link) { run(::toggleLink) }
            }
            IconButton(DopeIcons.Check, stringResource(R.string.format_done), onDone, tint = Dope.colors.foreground)
        }
    }
}

@Composable
private fun MarkButton(icon: ImageVector, label: Int, active: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    FormatButton(stringResource(label), active, enabled = enabled, onClick = onClick) { tint ->
        Icon(icon, tint = tint)
    }
}

/**
 * One button of the bar: a 44 dp target around a control-cornered face, filled with the `accent` while its format is
 * on ([active]: semantics `selected`, and [state] as its state description). A tap never takes the focus from the field.
 */
@Composable
private fun FormatButton(
    label: String,
    active: Boolean,
    state: String? = null,
    enabled: Boolean = true,
    onClick: () -> Unit,
    content: @Composable (tint: Color) -> Unit
) {
    val colors = Dope.colors
    val source = remember { MutableInteractionSource() }
    Box(
        Modifier
            .size(TouchTarget)
            .tapTarget(source, enabled, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = active
                if (state != null) stateDescription = state
            },
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier
                .size(ButtonFace)
                .background(if (active) colors.accent else Color.Transparent, Dope.shapes.control)
                .pressFeedback(source)
                .alpha(if (enabled) 1f else DISABLED_ALPHA),
            contentAlignment = Alignment.Center
        ) {
            content(if (active) colors.accentForeground else colors.mutedForeground)
        }
    }
}
