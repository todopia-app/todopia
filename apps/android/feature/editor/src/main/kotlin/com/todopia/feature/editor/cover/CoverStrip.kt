// Port of the editor's cover strip (web widgets/TaskEditor.svelte `.strip`, widgets/cover/CoverControls.svelte): the
// cover the task shows (its own, else its list's: the cards' rule) edge to edge at the top, 120 dp compact and 200 dp
// full, under a top and a bottom scrim and the theme's dim; a theme with `coverMount` sets it inside the padding with
// small corners. "Change" opens the picker; "Use list cover" shows while the task's field hides or replaces the list's
// cover; the credit links the photographer and Unsplash (UTM, A18). No Reposition on the phone: the stored focal point
// is honoured, a phone does not move it (a drag on the strip would fight the sheet's).
package com.todopia.feature.editor.cover

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import com.todopia.appponents.cover.CoverScrims
import com.todopia.appponents.cover.coverPhoto
import com.todopia.appponents.cover.coverRef
import com.todopia.appponents.cover.drawCoverDim
import com.todopia.appponents.cover.drawCoverPhoto
import com.todopia.appponents.cover.rememberCoverBitmap
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.R
import com.todopia.model.cover.CoverSize
import com.todopia.model.cover.unsplashCredit
import com.todopia.ui.SheetHandleArea
import com.todopia.ui.Text
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import todopia.sync.v1.CoverSource

private val CompactHeight = 120.dp
private val FullHeight = 200.dp
private val ChipHeight = 32.dp
private val ChipFill = Color(0f, 0f, 0f, 0.32f)
private val CreditInk = Color(1f, 1f, 1f, 0.9f)
private const val CREDIT_SHADOW = 0.5f
private const val CREDIT_SHARE = 0.55f

/**
 * The strip at the top of the editor, edge to edge of the sheet and up under its handle row (the handle is drawn again
 * over the photo); nothing without a shown cover.
 */
@Composable
internal fun CoverStrip(c: EditorController, full: Boolean) {
    val cover = c.cover ?: return
    val photo = remember(cover) { coverPhoto(cover, CoverSize.EDITOR) } ?: return
    val bitmap = rememberCoverBitmap(photo.url)
    val shapes = Dope.shapes
    val dim = shapes.coverDim
    // Edge to edge as the sheet's header in every theme (a mounted theme's frame would cut it from the sheet's top).
    val shape = RectangleShape
    val label = if (cover.author_name.isBlank()) {
        stringResource(R.string.cover_photo)
    } else {
        stringResource(R.string.cover_photo_by, cover.author_name)
    }
    Box(
        Modifier
            .fillMaxWidth()
            .underHandle()
            .height(if (full) FullHeight else CompactHeight)
            .clip(shape)
            .drawBehind {
                drawCoverPhoto(photo, bitmap.image)
                with(CoverScrims) { drawStripScrim() }
                drawCoverDim(dim)
                // The sheet's handle, covered by the photo, drawn again on it.
                val w = HandleWidth.toPx()
                val h = HandleThickness.toPx()
                drawRoundRect(
                    HandleInk,
                    Offset((size.width - w) / 2, (SheetHandleArea.toPx() - h) / 2),
                    Size(w, h),
                    CornerRadius(h / 2)
                )
            }
            .semantics {
                contentDescription = label
                role = Role.Image
                coverRef = photo.ref
            }
    ) {
        // The actions at the bottom right, under the thumb (owner 2026-11-23), the credit at the left.
        Row(
            Modifier.align(Alignment.BottomEnd).padding(8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (c.canUseListCover) StripChip(stringResource(R.string.action_use_list_cover), c::useListCover)
            StripChip(stringResource(R.string.cover_change), c::pickCover)
        }
        if (cover.source == CoverSource.COVER_SOURCE_UNSPLASH && !c.canUseListCover) {
            Credit(
                cover.author_name,
                cover.author_username,
                Modifier.align(Alignment.BottomStart).padding(start = 4.dp)
            )
        } else if (cover.source == CoverSource.COVER_SOURCE_UNSPLASH) {
            // Two chips leave no room beside the credit: it stands under the handle at the left.
            Credit(
                cover.author_name,
                cover.author_username,
                Modifier.align(Alignment.TopStart).padding(top = SheetHandleArea)
            )
        }
    }
}

/** Up under the sheet's handle row: placed [SheetHandleArea] higher, and that much shorter to what follows. */
private fun Modifier.underHandle(): Modifier = layout { measurable, constraints ->
    val lift = SheetHandleArea.roundToPx()
    val placeable = measurable.measure(constraints)
    layout(placeable.width, (placeable.height - lift).coerceAtLeast(0)) { placeable.place(0, -lift) }
}

private val HandleWidth = 36.dp
private val HandleThickness = 4.dp
private val HandleInk = Color(1f, 1f, 1f, 0.7f)

@Composable
private fun StripChip(text: String, onClick: () -> Unit) {
    Box(
        Modifier
            .heightIn(min = ChipHeight)
            .clip(Dope.shapes.control)
            .background(ChipFill)
            .pressable(onClick, Dope.shapes.control)
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center
    ) { Text(text, color = Color.White, maxLines = 1) }
}

/** "Photo by <name> on Unsplash", both names links (the template's placeholders split the localised sentence). */
@Composable
private fun Credit(name: String, username: String, modifier: Modifier) {
    val template = stringResource(R.string.cover_credit)
    val credit = remember(name, username) { unsplashCredit(name, username) }
    val density = LocalDensity.current
    val style = Dope.type.small.let { base ->
        remember(base, density) {
            with(density) {
                base.copy(
                    color = CreditInk,
                    shadow = Shadow(Color(0f, 0f, 0f, CREDIT_SHADOW), Offset(0f, 1.dp.toPx()), 2.dp.toPx())
                )
            }
        }
    }
    val text = remember(template, credit) { creditText(template, credit.name, credit.profile, credit.unsplash) }
    Box(modifier.padding(horizontal = 12.dp, vertical = 10.dp).fillMaxWidth(CREDIT_SHARE), Alignment.CenterEnd) {
        BasicText(text, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

private val LINK = TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))

/** [template] ("Photo by %1$s on %2$s") with the name linked to [profile] and "Unsplash" to [unsplash]. */
internal fun creditText(template: String, name: String, profile: String, unsplash: String): AnnotatedString =
    buildAnnotatedString {
        var rest = template
        while (rest.isNotEmpty()) {
            val a = rest.indexOf("%1\$s")
            val b = rest.indexOf("%2\$s")
            val next = listOf(a, b).filter { it >= 0 }.minOrNull()
            if (next == null) {
                append(rest)
                break
            }
            append(rest.substring(0, next))
            if (next == a) {
                withLink(LinkAnnotation.Url(profile, LINK)) { append(name) }
            } else {
                withLink(LinkAnnotation.Url(unsplash, LINK)) { append("Unsplash") }
            }
            rest = rest.substring(next + 4)
        }
    }
