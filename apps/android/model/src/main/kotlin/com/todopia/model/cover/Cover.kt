// Port of web/src/lib/model/cover.ts (renditions, focal clamp, equality, `ownCover`, `shownCover`, `listCoverOf`) and
// of the cover builders of web/src/lib/model/task.ts (setCover): a task's cover on the client (task cover spec §6.3,
// R6; list covers spec §4.3). The CSS custom properties the web paints from (`coverStyle`) are the UI's. Pure: no store.
package com.todopia.model.cover

import com.todopia.model.mutation.updateTask
import com.todopia.model.store.PlannerReader
import todopia.sync.v1.CoverSource
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover

/** The surface a rendition is for: cards, bars and rows share the 480 px one. */
enum class CoverSize(val width: Int) { CARD(480), EDITOR(1080), TILE(200) }

private val OWN_PARAMS = listOf("w=", "q=", "auto=")

/**
 * [raw] (a photo's `urls.raw`) at [width] px: its own query (`ixid`, ...) is kept, `w`, `q=60` and `auto=format` are set
 * (an existing `w`, `q` or `auto` is replaced).
 */
fun unsplashRendition(raw: String, width: Int): String {
    val at = raw.indexOf('?')
    val base = if (at < 0) raw else raw.substring(0, at)
    val kept = if (at <
        0
    ) {
        emptyList()
    } else {
        raw.substring(at + 1).split('&').filter { p ->
            p.isNotEmpty() &&
                OWN_PARAMS.none(p::startsWith)
        }
    }
    return "$base?${(kept + listOf("w=$width", "q=60", "auto=format")).joinToString("&")}"
}

/** The cover's image for a surface; null where there is none to show (an upload, until M5d; a `NONE` cover). */
fun coverUrl(cover: TaskCover, size: CoverSize): String? =
    if (cover.source == CoverSource.COVER_SOURCE_UNSPLASH) unsplashRendition(cover.ref, size.width) else null

private const val CENTRE = 50
private const val FULL = 100

/** A focal-point coordinate as a whole percent, 0..100. */
fun clampFocus(n: Int): Int = n.coerceIn(0, FULL)

/** A focal-point coordinate from a gesture as a whole percent, 0..100 (a broken number is the centre). */
fun clampFocus(n: Double): Int = if (n.isFinite()) Math.round(n).toInt().coerceIn(0, FULL) else CENTRE

/** Whether two covers are the same (every field; none equals none): setting an equal cover is a no-op. */
fun coversEqual(a: TaskCover?, b: TaskCover?): Boolean = a == b

/** The cover as a whole (one mask path, `cover`); null removes it. */
fun setCover(task: Task, cover: TaskCover?): Mutation = updateTask(task) { set("cover") { copy(cover = cover) } }

/** A task's explicit "no cover" (list covers spec §4.1): it hides its list's cover; it carries no other field. */
val NONE_COVER: TaskCover = TaskCover(source = CoverSource.COVER_SOURCE_NONE)

/** The task's own photo or upload; a `NONE` cover (it hides its list's) and no cover are both null. */
fun ownCover(task: Task): TaskCover? = task.cover?.takeIf {
    it.source == CoverSource.COVER_SOURCE_UNSPLASH || it.source == CoverSource.COVER_SOURCE_UPLOAD
}

/**
 * The cover a task shows (list covers spec §4.3): its own, else none when it hides its list's (`NONE`), else its
 * [list]'s. No inheritance between nested lists: only the task's own list counts.
 */
fun shownCover(task: Task, list: PbList?): TaskCover? {
    ownCover(task)?.let { return it }
    return if (task.cover?.source == CoverSource.COVER_SOURCE_NONE) null else list?.cover
}

/** The cover of the task's list (the commands that remove or fall back on it). */
fun listCoverOf(task: Task, r: PlannerReader): TaskCover? = r.lists[task.list_id]?.cover

/** [shownCover] of [task] in the store [r]. */
fun shownCover(task: Task, r: PlannerReader): TaskCover? = shownCover(task, r.lists[task.list_id])

/**
 * `task.removeCover`: null when the task shows none. Under a list cover it writes [NONE_COVER] (it hides the list's),
 * else it clears the field: a `NONE` under a list without a cover would hide one the user adds later.
 */
fun removeCover(task: Task, r: PlannerReader): Mutation? {
    if (shownCover(task, r) == null) return null
    return setCover(task, if (listCoverOf(task, r) != null) NONE_COVER else null)
}

/** `task.useListCover`: clears the task's field (own or `NONE`) when its list has a cover to fall back on. */
fun useListCover(task: Task, r: PlannerReader): Mutation? =
    if (task.cover == null || listCoverOf(task, r) == null) null else setCover(task, null)
