// Port of web/src/lib/features/calendar/Card.svelte (the card's anatomy, its short-card rules, a covered card's look)
// and CardTime.svelte.
package com.todopia.feature.calendar.ui

import android.content.res.Resources
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.appponents.cover.CoverScrims
import com.todopia.appponents.cover.coverRef
import com.todopia.appponents.cover.drawCoverDim
import com.todopia.appponents.cover.drawCoverPhoto
import com.todopia.appponents.cover.drawCoverVignette
import com.todopia.appponents.cover.rememberCoverBitmap
import com.todopia.feature.calendar.R
import com.todopia.feature.calendar.data.CardModel
import com.todopia.feature.calendar.data.ItemState
import com.todopia.feature.calendar.data.TaskLook
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Icon
import com.todopia.ui.ProgressRing
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.DONE_OPACITY
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.OCCURRENCE_OPACITY

/** A gesture's source item, dimmed in place (the web's `.source`). */
internal const val SOURCE_OPACITY = 0.4f

/** Counts card compositions (tests: a drag must recompose no card). Null outside tests. */
internal class RecompositionProbe {
    var cards = 0
}

internal val LocalRecompositionProbe = staticCompositionLocalOf<RecompositionProbe?> { null }

/** No pulse: an item that is not pointed out. */
internal val NO_PULSE: () -> Float = { 0f }

private const val PULSE_SCALE = 0.04f
private const val PULSE_WASH = 0.22f
private val PULSE_STROKE = 2.5.dp

/** How much a pointed-out item grows at the pulse's height (read in the layer, no relayout). */
internal fun pulseScale(p: Float): Float = 1f + PULSE_SCALE * p

/**
 * The pulse of an item pointed out ([CalendarHighlight]): a wash and a ring of the theme's selection colour over the
 * item, inside its clip, at [pulse]'s strength (read in draw).
 */
internal fun Modifier.revealPulse(pulse: () -> Float, ring: Color, radius: Dp): Modifier = drawWithContent {
    drawContent()
    val p = pulse()
    if (p <= 0f) return@drawWithContent
    val r = minOf(radius.toPx(), size.height / 2)
    drawRoundRect(ring.copy(alpha = ring.alpha * PULSE_WASH * p), cornerRadius = CornerRadius(r, r))
    val w = PULSE_STROKE.toPx()
    drawRoundRect(
        ring.copy(alpha = ring.alpha * p),
        Offset(w / 2, w / 2),
        Size(size.width - w, size.height - w),
        CornerRadius(maxOf(0f, r - w / 2)),
        style = Stroke(w)
    )
}

/** The opacity of a done, won't-do or upcoming item (the web's literals and `--wont-do-opacity`). */
internal fun opacityOf(state: ItemState, wontDoOpacity: Float): Float = when {
    state.wontDo -> wontDoOpacity
    state.done -> DONE_OPACITY
    state.virtual -> OCCURRENCE_OPACITY
    else -> 1f
}

/** The checkbox's accessible name (web Card.svelte). */
@Composable
internal fun checkLabel(state: ItemState, title: String): String = when {
    state.wontDo -> stringResource(R.string.cal_reopen_task, title)
    state.done -> stringResource(R.string.cal_unmark_task, title)
    else -> stringResource(R.string.cal_complete_task, title)
}

/** The state an item's accessible node announces. */
internal fun stateLabel(res: Resources, state: ItemState): String? = when {
    state.wontDo -> res.getString(com.todopia.ui.R.string.ui_wont_do)
    state.done -> res.getString(R.string.cal_state_done)
    else -> null
}

/**
 * An item's accessible node (a card's, a bar's): its name, state, a click that opens it and the actions Complete /
 * Reopen and Open. The words are looked up when the semantics are read (accessibility, tests), not per composition.
 */
internal fun SemanticsPropertyReceiver.itemSemantics(
    res: Resources,
    label: String,
    state: ItemState,
    checked: Boolean,
    onToggle: () -> Unit,
    onOpen: () -> Unit
) {
    val openLabel = res.getString(R.string.cal_open)
    contentDescription = label
    role = Role.Button
    stateLabel(res, state)?.let { stateDescription = it }
    onClick(label = openLabel) {
        onOpen()
        true
    }
    customActions = listOf(
        CustomAccessibilityAction(
            res.getString(if (checked) R.string.cal_action_reopen else R.string.cal_action_complete)
        ) {
            onToggle()
            true
        },
        CustomAccessibilityAction(openLabel) {
            onOpen()
            true
        }
    )
}

/**
 * From the colour edge (the card's left side in a theme without one) to the checkbox's box, and to the bare text; a
 * header bar's checkbox keeps the same gap (owner 2026-11-30).
 */
internal val EDGE_GAP = 4.dp

/** From the checkbox's box to the text. */
private val CHECK_TEXT_GAP = 6.dp
private val PAD_RIGHT = 4.dp
private val PAD_TOP = 3.dp
private val PAD_TOP_SHORT = 1.dp
private val RING_TOP = 6.dp
private val RING_RIGHT = 4.dp
private val RING_ROOM = 16.dp
private val CHECK_BOX = 16.dp

/** The checkbox's touch target in the calendar: the gesture layer's check zone (`Metrics.checkZone`, 26 dp), not 44 dp. */
internal val CHECK_HIT = 26.dp
private val CHECK_TOP = 5.dp
private val SHOW_TIME = 34.dp
private val SHORT = 24.dp
private val ONE_LINE = 20.dp
private val NO_TEXT = 15.dp
private val NO_CHECK = 18.dp
private val REPEAT_ICON = 14.dp
private const val EDGE_RADIUS_SHARE = 0.15f

/**
 * A timed card (web Card.svelte), sized by its parent: the list hue's card fill (`--pop-<hue>-card`, the surface unless
 * the theme lights its cards; the theme's won't-do tint when won't do) under the theme's card inks (`--card-text`,
 * `--card-text-muted`, a checked box in `--card-check`) with the theme's colour edge on the left, the 600 title (after the repeat icon for a series) and the time range under it, the
 * checkbox at the top left with the priority's tone, the subtask ring at the top right. By height (the zoom decides,
 * in layout, without a recomposition): under 34 dp no time, under 24 dp the title rises, under 20 dp the title is
 * centred, under 15 dp no text, at 18 dp or less no checkbox. Done, won't-do and upcoming cards fade; the gesture's
 * source dims ([source] is read in the draw phase). Semantics: the card's name, its state, a click that opens it and
 * the actions Complete / Reopen and Open; the checkbox is its own node. A covered card (the look's `cover`, task
 * cover spec §4, list covers §4.3) paints the stored colour, the photo, the px-stop scrim (none on a theme's clear cover,
 * `--cover-lit`), the theme's vignette and dim under white ink (or the theme's cover inks), keeps the list's edge, and carries [CoverRef]; its photo is the shared bitmap of its URL, read in draw.
 */
@Composable
internal fun CardView(
    card: CardModel,
    checked: Boolean,
    source: State<String?>,
    onToggle: (CardModel) -> Unit,
    onOpen: (CardModel) -> Unit,
    modifier: Modifier = Modifier,
    pulse: () -> Float = NO_PULSE
) {
    val res = LocalResources.current
    LocalRecompositionProbe.current?.let { it.cards++ }
    val colors = Dope.colors
    val shapes = Dope.shapes
    val look = card.look
    val state = card.state
    val hue = colors.hue(look.hue)
    val surface = if (state.wontDo) colors.wontDoTint else hue.card
    val edgeInk = hue.ink
    val opacity = opacityOf(state, shapes.wontDoOpacity)
    val radius = shapes.radiusCalendarCard
    val clipShape = shapes.calendarCard
    val edge = shapes.cardEdge
    val cover = look.cover
    // A set's outline and the reveal in the card's own colours (Neon's lit cards take dark ones); a cover keeps the theme's.
    val ring = if (cover == null) colors.cardSelection else colors.selectionRing
    val photo = if (cover == null) null else rememberCoverBitmap(cover.url)
    val dim = shapes.coverDim
    val lit = shapes.coverLit
    val vignette = shapes.coverVignette
    Layout(
        content = {
            if (cover == null) {
                CardTitle(look, Modifier, colors.cardText)
            } else {
                CardTitle(look, Modifier, colors.coverInks.title, photoStyle(Dope.type.cardTitle))
            }
            Text(
                if (card.end == null) card.start else "${card.start}–${card.end}",
                style = if (cover == null) Dope.type.small else photoStyle(Dope.type.small),
                color = if (cover == null) colors.cardTextMuted else colors.coverInks.timeInk,
                maxLines = 1
            )
            CardInk(cover != null) {
                Checkbox(
                    modifier = Modifier.size(CHECK_HIT),
                    checked = checked,
                    onCheckedChange = { onToggle(card) },
                    label = checkLabel(state.copy(done = checked && !state.wontDo), look.title),
                    priority = look.priority,
                    mark = if (state.wontDo) CheckMark.Cross else CheckMark.Check,
                    boxSize = CHECK_BOX
                )
            }
            if (look.subtasksTotal > 0) {
                CardInk(cover != null) {
                    ProgressRing(
                        done = look.subtasksDone,
                        total = look.subtasksTotal,
                        label = stringResource(R.string.cal_subtasks_progress, look.subtasksDone, look.subtasksTotal),
                        modifier = Modifier.ringDisc(cover != null)
                    )
                }
            }
        },
        modifier = modifier
            .graphicsLayer {
                alpha = if (source.value == card.key) SOURCE_OPACITY else opacity
                clip = true
                shape = clipShape
                val s = pulseScale(pulse())
                scaleX = s
                scaleY = s
            }
            .revealPulse(pulse, ring, radius)
            .drawBehind {
                if (cover != null && photo != null) {
                    // Clipped to the card's shape by its layer: the photo fills the box.
                    drawCoverPhoto(cover, photo.image)
                    if (!lit) with(CoverScrims) { drawCardScrim() }
                    drawCoverVignette(vignette)
                    drawCoverDim(dim)
                } else {
                    val r = minOf(radius.toPx(), size.height * EDGE_RADIUS_SHARE)
                    drawRoundRect(surface, cornerRadius = CornerRadius(r, r))
                }
                val w = edge.toPx()
                if (w > 0f) drawRect(edgeInk, Offset.Zero, Size(w, size.height))
            }
            .semantics {
                itemSemantics(res, card.label, state, checked, { onToggle(card) }, { onOpen(card) })
                if (cover != null) coverRef = cover.ref
            }
    ) { measurables, constraints ->
        cardLayout(measurables, constraints, look.subtasksTotal > 0, edge.roundToPx())
    }
}

/** The title line: the repeat icon for a series, then the title on one line with an ellipsis. */
@Composable
internal fun CardTitle(
    look: TaskLook,
    modifier: Modifier,
    color: Color = Color.Unspecified,
    style: androidx.compose.ui.text.TextStyle = Dope.type.cardTitle
) {
    if (!look.repeats) {
        // Most cards: the text alone (no row to lay out around it).
        Text(look.title, modifier, style = style, color = color, maxLines = 1)
        return
    }
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon(DopeIcons.Repeat, Modifier.padding(end = 2.dp), tint = color, size = REPEAT_ICON)
        Text(look.title, style = style, color = color, maxLines = 1)
    }
}

/** The card's short-card rules (Card.svelte's container queries), all in layout. */
private fun androidx.compose.ui.layout.MeasureScope.cardLayout(
    measurables: List<Measurable>,
    constraints: Constraints,
    ring: Boolean,
    edge: Int
): androidx.compose.ui.layout.MeasureResult {
    val w = constraints.maxWidth
    val h = constraints.maxHeight
    val bare = h <= NO_CHECK.toPx()
    // The checkbox keeps a gap from the colour edge (owner 2026-11-23: it touched the edge); the text follows it.
    val checkLeft = edge + EDGE_GAP.roundToPx()
    val left = if (bare) checkLeft else checkLeft + CHECK_BOX.roundToPx() + CHECK_TEXT_GAP.roundToPx()
    val right = PAD_RIGHT.roundToPx() + if (ring) RING_ROOM.roundToPx() else 0
    // The text is measured for the width only, so a zoom (a new height) re-measures nothing of it.
    val textW = (w - left - right).coerceAtLeast(0)
    val title = measurables[0].measure(Constraints(maxWidth = textW))
    val time = measurables[1].measure(Constraints(maxWidth = textW))
    val check = measurables[2].measure(Constraints())
    val ringPlaceable = if (ring) measurables[3].measure(Constraints()) else null
    return layout(w, h) {
        if (h >= NO_TEXT.toPx()) {
            val titleY = when {
                h < ONE_LINE.toPx() -> (h - title.height) / 2
                h < SHORT.toPx() -> PAD_TOP_SHORT.roundToPx()
                else -> PAD_TOP.roundToPx()
            }
            title.place(left, titleY)
            if (h >= SHOW_TIME.toPx()) time.place(left, titleY + title.height)
        }
        if (!bare) {
            val box = CHECK_BOX.roundToPx()
            check.place(
                checkLeft + (box - check.width) / 2,
                CHECK_TOP.roundToPx() + (box - check.height) / 2
            )
        }
        ringPlaceable?.place(w - RING_RIGHT.roundToPx() - ringPlaceable.width, RING_TOP.roundToPx())
    }
}
