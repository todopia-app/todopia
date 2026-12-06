// Port of web/src/lib/widgets/ListRow.svelte (a list header of the sidebar tree) and widgets/tree-indent.ts.
package com.todopia.appponents

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.appponents.cover.CoverPhoto
import com.todopia.appponents.cover.ROW_PHOTO_ALPHA
import com.todopia.appponents.cover.RowCoverLook
import com.todopia.appponents.cover.RowCoverPhoto
import com.todopia.appponents.cover.RowCoverThumb
import com.todopia.appponents.cover.coverRef
import com.todopia.appponents.cover.haloStyle
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ListHue

/** dp per tree level (lists, subtasks) for the first [WIDE_LEVELS] levels below the top (`tree-indent.ts`). */
const val TREE_STEP = 34

/** Levels below the top that take the full [TREE_STEP]; deeper ones take [DEEP_STEP]. */
const val WIDE_LEVELS = 3
const val DEEP_STEP = 16

/**
 * On a touch screen the indent stops growing after this model depth (`tree-indent.ts` `COARSE_TREE_LEVELS`, owner
 * 2026-11-23): a list ten levels deep did not leave its "+" and "⋯" on a phone. Deeper lists sit at this depth's
 * indent, and so do their tasks (one level in from it). The phone is always a coarse pointer, so always capped.
 */
const val COARSE_TREE_LEVELS = 6

private const val GUTTER = 4
private const val TOP_TASK_INDENT = 8

/** The indent of [levels] steps below the top: [TREE_STEP] each for the first [WIDE_LEVELS], then [DEEP_STEP]. */
fun treeOffset(levels: Int): Dp {
    val n = levels.coerceAtLeast(0)
    return (minOf(n, WIDE_LEVELS) * TREE_STEP + (n - WIDE_LEVELS).coerceAtLeast(0) * DEEP_STEP).dp
}

/** The tree offset of a row at model [depth] (1 = top level), capped at [COARSE_TREE_LEVELS] (`depthOffset`). */
private fun depthOffset(depth: Int): Dp = treeOffset(minOf(depth, COARSE_TREE_LEVELS) - 1)

/** A list or group row's left padding at [depth] (1 = top level): where its chevron starts. */
fun listIndent(depth: Int): Dp = GUTTER.dp + depthOffset(depth)

/** A list row's chevron and its colour dot with the gaps around it (the row's layout below and [taskIndent]). */
private val ChevronWidth = 24.dp
private val DotGapBefore = 8.dp
private val DotSize = 10.dp
private val DotGapAfter = 10.dp

/** Where a list row's name starts, from the row's left edge, at [depth]. */
private fun listNameStart(depth: Int): Dp = listIndent(depth) + ChevronWidth + DotGapBefore + DotSize + DotGapAfter

/**
 * A task row's left edge at [depth] (1 = top level; a list's own tasks are its depth + 1): where the checkbox's box
 * starts. At depth 2 and deeper the box starts where the name of the list one level up starts, as a subtask's under its
 * parent's title, so a list's tasks read as its children (owner 2026-11-23, the web's `tree-indent.ts`).
 */
fun taskIndent(depth: Int): Dp = if (depth <= 1) TOP_TASK_INDENT.dp else listNameStart(1) + depthOffset(depth - 1)

/**
 * From a task row's chevron's centre to its checkbox's box, at every depth: a list's task's chevron sits under its
 * list's dot (half the dot and the gap after it).
 */
val TaskChevronToBox: Dp = DotSize / 2 + DotGapAfter

/**
 * One list header of the tree: chevron, colour dot, name, open [count]. A press on the chevron / dot / name / count
 * area calls [onToggle] (collapse or expand); [onAddTask] ("+": a task at the top of the list) and [onMore] ("⋯") are
 * their own 44 dp buttons, absent when null. While [renameState] is set the name is a field ([onRenameDone],
 * [onRenameBlur]). [menu] is placed inside the "⋯" button's box, so a [com.todopia.ui.Menu] opens under it.
 * [cover] is the list's own cover (list covers spec §4.6) in [coverLook]: a photo behind the row's end or a thumbnail
 * after the name; the row then carries [CoverRef].
 */
@Composable
fun ListRow(
    name: String,
    count: Int,
    hue: ListHue,
    depth: Int,
    collapsed: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    renameState: TextFieldState? = null,
    onRenameDone: () -> Unit = {},
    onRenameBlur: () -> Unit = {},
    onAddTask: (() -> Unit)? = null,
    onMore: (() -> Unit)? = null,
    cover: CoverPhoto? = null,
    coverLook: RowCoverLook = RowCoverLook.PHOTO,
    menu: @Composable () -> Unit = {}
) {
    val toggleLabel = stringResource(if (collapsed) R.string.row_expand else R.string.row_collapse, name)
    val state = stringResource(if (collapsed) R.string.row_state_collapsed else R.string.row_state_expanded)
    val photo = cover?.takeIf { coverLook == RowCoverLook.PHOTO }
    val thumb = cover?.takeIf { coverLook == RowCoverLook.THUMBNAIL }
    val nameStyle = if (photo != null) haloStyle(Dope.type.bodyMedium) else Dope.type.bodyMedium
    val countStyle = if (photo != null) haloStyle(Dope.type.figures) else Dope.type.figures
    Box(
        modifier
            .fillMaxWidth()
            .height(TouchTarget)
            .then(if (cover != null) Modifier.semantics { coverRef = cover.ref } else Modifier)
    ) {
        if (photo != null) RowCoverPhoto(photo, ROW_PHOTO_ALPHA)
        ListRowContent(
            name, count, hue, depth, collapsed, onToggle, renameState, onRenameDone, onRenameBlur, onAddTask, onMore,
            thumb, nameStyle, countStyle, toggleLabel, state, menu
        )
    }
}

@Composable
private fun ListRowContent(
    name: String,
    count: Int,
    hue: ListHue,
    depth: Int,
    collapsed: Boolean,
    onToggle: () -> Unit,
    renameState: TextFieldState?,
    onRenameDone: () -> Unit,
    onRenameBlur: () -> Unit,
    onAddTask: (() -> Unit)?,
    onMore: (() -> Unit)?,
    thumb: CoverPhoto?,
    nameStyle: TextStyle,
    countStyle: TextStyle,
    toggleLabel: String,
    state: String,
    menu: @Composable () -> Unit
) {
    val colors = Dope.colors
    Row(
        Modifier
            .fillMaxSize()
            .padding(start = listIndent(depth), end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        val chevron: @Composable () -> Unit = {
            Box(Modifier.width(ChevronWidth).fillMaxHeight(), contentAlignment = Alignment.Center) {
                Icon(
                    if (collapsed) DopeIcons.ChevronRight else DopeIcons.ChevronDown,
                    tint = colors.mutedForeground,
                    size = 16.dp
                )
            }
        }
        if (renameState == null) {
            Row(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .pressable(onToggle, minTouch = false, onClickLabel = toggleLabel)
                    .semantics { stateDescription = state },
                verticalAlignment = Alignment.CenterVertically
            ) {
                chevron()
                Spacer(Modifier.width(DotGapBefore))
                ListDot(hue, size = DotSize)
                Spacer(Modifier.width(DotGapAfter))
                Text(name, Modifier.weight(1f), style = nameStyle, maxLines = 1)
                if (thumb != null) RowCoverThumb(thumb, Modifier.padding(start = 8.dp))
                if (count > 0) {
                    val countLabel = pluralStringResource(R.plurals.list_open_count, count, count)
                    Text(
                        count.toString(),
                        Modifier
                            .padding(horizontal = 8.dp)
                            .semantics { contentDescription = countLabel },
                        style = countStyle,
                        color = colors.mutedForeground,
                        maxLines = 1
                    )
                }
            }
        } else {
            chevron()
            Spacer(Modifier.width(DotGapBefore))
            ListDot(hue, size = DotSize)
            Spacer(Modifier.width(DotGapAfter))
            RowField(
                renameState,
                stringResource(R.string.list_name_field),
                onRenameDone,
                onRenameBlur,
                Modifier.weight(1f)
            )
            if (thumb != null) RowCoverThumb(thumb, Modifier.padding(start = 8.dp))
        }
        if (onAddTask != null && renameState == null) {
            IconButton(DopeIcons.Plus, stringResource(R.string.list_add_task, name), onAddTask)
        }
        if (onMore != null && renameState == null) {
            Box(Modifier.size(TouchTarget)) {
                IconButton(DopeIcons.MoreHorizontal, stringResource(R.string.list_more, name), onMore)
                menu()
            }
        }
    }
}
