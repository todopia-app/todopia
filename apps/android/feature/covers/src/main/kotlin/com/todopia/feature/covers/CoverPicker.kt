// Port of web/src/lib/widgets/cover/CoverPicker.svelte for a phone (task cover spec §5.1, §8.2, A16-A22; list covers
// spec §4.4): a sheet over the screen instead of a popover, for a task (the editor's ⋯ and its strip's Change) or a
// list (its row's ⋯). Unsplash's editorial grid shows at once; a search field above, three columns of tiles in the
// photo's colour then its 200 px rendition, the photographer's name under each (a link: Unsplash's attribution), the
// footer link to Unsplash. A tile runs `task.setCover` / `list.setCover` (focal point 50 / 50), then the app sends the
// download trigger, and the sheet closes (a phone's picker: the result is what the user wanted to see). "Remove cover"
// runs `task.removeCover` / `list.removeCover` while it is available, and closes too.
package com.todopia.feature.covers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.todopia.appmands.ListCommands
import com.todopia.appmands.ListCoverSet
import com.todopia.appmands.ListRef
import com.todopia.appmands.Runner
import com.todopia.appmands.TaskCoverSet
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskRef
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.cover.CoverPhoto
import com.todopia.appponents.cover.coverColor
import com.todopia.appponents.cover.drawCoverPhoto
import com.todopia.appponents.cover.rememberCoverBitmap
import com.todopia.auth.Photo
import com.todopia.auth.PhotoError
import com.todopia.auth.Photos
import com.todopia.model.cover.CoverSize
import com.todopia.model.cover.UNSPLASH_UTM
import com.todopia.model.cover.ownCover
import com.todopia.model.cover.unsplashCredit
import com.todopia.model.cover.unsplashRendition
import com.todopia.ui.DopeTextField
import com.todopia.ui.GhostChip
import com.todopia.ui.Icon
import com.todopia.ui.Sheet
import com.todopia.ui.SheetDetent
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.rememberSheetState
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import todopia.sync.v1.CoverSource
import todopia.sync.v1.TaskCover

/** The longest title the picker's field starts with (a longer one is cut at a word). */
internal const val SUGGESTED_MAX = 60

/** The query the picker starts with for a task's [title] or a list's name: trimmed, one line, cut at a word. */
internal fun suggestedQuery(title: String?): String {
    val one = title.orEmpty().replace(Regex("\\s+"), " ").trim()
    if (one.length <= SUGGESTED_MAX) return one
    val cut = one.take(SUGGESTED_MAX)
    val space = cut.lastIndexOf(' ')
    return (if (space > 0) cut.take(space) else cut).trim()
}

/** What a cover is for: a task, or a list (list covers spec §4.4). */
sealed interface CoverTarget {
    data class Task(val id: String) : CoverTarget

    data class List(val id: String) : CoverTarget
}

private const val COLUMNS = 3
private const val TILE_RATIO = 1.5f
private const val CENTRE = 50
private const val MORE_AHEAD = 6
private val TileShape = RoundedCornerShape(8.dp)
private const val EXIT_MARGIN_MS = 40L

/** The cover of [photo] as the picker sets it: an Unsplash photo at the centre, credited. */
internal fun coverOf(photo: Photo): TaskCover = TaskCover(
    source = CoverSource.COVER_SOURCE_UNSPLASH,
    ref = photo.raw,
    color = photo.color,
    focus_x = CENTRE,
    focus_y = CENTRE,
    photo_id = photo.id,
    author_name = photo.authorName,
    author_username = photo.authorUsername
)

/**
 * The picker for [target], over the whole screen (place it at the root, above the editor, while it is open). It reads
 * [planner], writes through [runner]; [onChosen] is told the photo a tile set (the app sends Unsplash's download trigger
 * in its own scope, `sendDownloadTrigger`), [onClose] when the sheet is gone.
 */
@Composable
fun CoverPickerSheet(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    target: CoverTarget,
    photos: Photos,
    onChosen: (Photo) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier
) {
    var visible by remember { mutableStateOf(true) }
    val sheet = rememberSheetState(SheetDetent.Half)
    val scope = rememberCoroutineScope()
    val motion = Dope.motion
    val search = remember(photos) { PhotoSearch(photos, scope) }
    // The field starts with the task's title or the list's name, so the first grid already fits it (owner 2026-11-24);
    // cleared, it is the editorial grid.
    val initialQuery = remember(target) {
        val snap = planner.value
        suggestedQuery(
            when (target) {
                is CoverTarget.Task -> snap.reader.tasks[target.id]?.title
                is CoverTarget.List -> snap.reader.lists[target.id]?.name
            }
        )
    }
    LaunchedEffect(search) { search.search(initialQuery) }
    // A pick or a remove slides the sheet out, then the host removes it (a drag or Back already slid it).
    LaunchedEffect(visible) {
        if (!visible) {
            delay(if (motion.enabled) motion.slowMs + EXIT_MARGIN_MS else 0L)
            onClose()
        }
    }
    fun close() {
        visible = false
    }
    Sheet(
        visible = visible,
        onDismiss = onClose,
        label = stringResource(R.string.picker_label),
        modifier = modifier,
        state = sheet
    ) {
        // Read so that availability and the chosen tile follow the store.
        val snapshot = planner.value
        val removable = when (target) {
            is CoverTarget.Task -> runner.available(TaskEditCommands.removeCover, TaskRef(target.id))
            is CoverTarget.List -> runner.available(ListCommands.removeCover, ListRef(target.id))
        }
        val current = when (target) {
            is CoverTarget.Task -> snapshot.reader.tasks[target.id]?.let(::ownCover)
            is CoverTarget.List -> snapshot.reader.lists[target.id]?.cover
        }
        val chosen = current?.takeIf { it.source == CoverSource.COVER_SOURCE_UNSPLASH }?.photo_id
        PickerContent(
            search = search,
            initialQuery = initialQuery,
            chosen = chosen,
            removable = removable,
            onPick = { photo ->
                val ran = when (target) {
                    is CoverTarget.Task -> runner.run(
                        TaskEditCommands.setCover,
                        TaskCoverSet(target.id, coverOf(photo))
                    )

                    is CoverTarget.List -> runner.run(ListCommands.setCover, ListCoverSet(target.id, coverOf(photo)))
                }
                if (ran) onChosen(photo)
                close()
            },
            onRemove = {
                when (target) {
                    is CoverTarget.Task -> runner.run(TaskEditCommands.removeCover, TaskRef(target.id))
                    is CoverTarget.List -> runner.run(ListCommands.removeCover, ListRef(target.id))
                }
                close()
            }
        )
    }
}

@Composable
private fun ColumnScope.PickerContent(
    search: PhotoSearch,
    initialQuery: String,
    chosen: String?,
    removable: Boolean,
    onPick: (Photo) -> Unit,
    onRemove: () -> Unit
) {
    val colors = Dope.colors
    val shapes = Dope.shapes
    val uri = LocalUriHandler.current
    val query = rememberTextFieldState(initialQuery)
    // Changes only (the field's first value is the first grid's own query, already on its way).
    LaunchedEffect(query, search) {
        snapshotFlow { query.text.toString() }.distinctUntilChanged().drop(1).collect { search.typed(it) }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.picker_source),
                Modifier.background(colors.primary, shapes.control).padding(horizontal = 12.dp, vertical = 3.dp),
                color = colors.primaryForeground,
                maxLines = 1
            )
            Box(Modifier.weight(1f))
            if (removable) {
                GhostChip(onRemove) { Text(stringResource(R.string.picker_remove), maxLines = 1) }
            }
        }
        DopeTextField(
            query,
            stringResource(R.string.picker_search),
            Modifier.fillMaxWidth(),
            placeholder = stringResource(R.string.picker_search),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            onSubmit = KeyboardActionHandler { search.submit(query.text.toString()) },
            leading = { Icon(DopeIcons.Search, tint = colors.mutedForeground, size = 16.dp) }
        )
    }
    val grid = rememberLazyGridState()
    val nearEnd by remember(search) {
        derivedStateOf {
            val last = grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
            search.results.isNotEmpty() && last >= search.results.size - MORE_AHEAD
        }
    }
    LaunchedEffect(nearEnd, search.loading, search.page) { if (nearEnd) search.more() }
    LazyVerticalGrid(
        GridCells.Fixed(COLUMNS),
        Modifier.weight(1f).fillMaxWidth(),
        state = grid,
        contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        items(search.results, key = { it.id }) { photo ->
            Tile(photo, photo.id == chosen, { onPick(photo) }) {
                uri.openUri(unsplashCredit(photo.authorName, photo.authorUsername).profile)
            }
        }
        item(span = { GridItemSpan(COLUMNS) }) { Status(search) }
    }
    Text(
        stringResource(R.string.picker_footer),
        Modifier
            .fillMaxWidth()
            .pressable({ uri.openUri("https://unsplash.com/?$UNSPLASH_UTM") }, minTouch = false)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        style = Dope.type.small,
        color = colors.mutedForeground,
        maxLines = 1
    )
}

/** One photo: its colour, then its tile rendition; the chosen one ringed; the photographer's name under it. */
@Composable
private fun Tile(photo: Photo, chosen: Boolean, onPick: () -> Unit, onAuthor: () -> Unit) {
    val colors = Dope.colors
    val url = remember(photo.raw) { unsplashRendition(photo.raw, CoverSize.TILE.width) }
    val look = remember(photo) { CoverPhoto(url, coverColor(photo.color), CENTRE, CENTRE, photo.raw) }
    val bitmap = rememberCoverBitmap(url)
    val label = if (photo.alt.isBlank()) {
        stringResource(R.string.picker_photo_by, photo.authorName)
    } else {
        stringResource(R.string.picker_photo_by_alt, photo.authorName, photo.alt)
    }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(TILE_RATIO)
                .then(if (chosen) Modifier.border(2.dp, colors.ring, TileShape) else Modifier)
                .padding(if (chosen) 3.dp else 0.dp)
                .clip(TileShape)
                .drawBehind { drawCoverPhoto(look, bitmap.image) }
                .pressable(onPick, TileShape, minTouch = false)
                .semantics {
                    contentDescription = label
                    role = Role.Button
                    selected = chosen
                }
        )
        val profile = stringResource(R.string.picker_author_profile, photo.authorName)
        Text(
            photo.authorName,
            Modifier
                .fillMaxWidth()
                .pressable(onAuthor, minTouch = false)
                .semantics {
                    onClick(label = profile) {
                        onAuthor()
                        true
                    }
                },
            style = Dope.type.small,
            color = colors.mutedForeground,
            maxLines = 1
        )
    }
}

@Composable
private fun Status(search: PhotoSearch) {
    val error = search.error
    val text = when {
        error != null -> stringResource(
            when (error) {
                PhotoError.NOT_CONFIGURED -> R.string.picker_not_configured
                PhotoError.UNAVAILABLE, PhotoError.RATE_LIMITED -> R.string.picker_busy
                PhotoError.NETWORK -> R.string.picker_offline
                PhotoError.UPSTREAM, PhotoError.UNAUTHENTICATED, PhotoError.BAD_REQUEST -> R.string.picker_failed
            }
        )

        search.loading -> stringResource(R.string.picker_loading)

        search.results.isEmpty() && search.shown.isEmpty() -> stringResource(R.string.picker_none)

        search.results.isEmpty() -> stringResource(R.string.picker_none_for, search.shown)

        else -> null
    }
    if (text != null) {
        Text(
            text,
            Modifier.fillMaxWidth().height(44.dp).padding(top = 12.dp),
            color = Dope.colors.mutedForeground,
            maxLines = 2
        )
    }
}
