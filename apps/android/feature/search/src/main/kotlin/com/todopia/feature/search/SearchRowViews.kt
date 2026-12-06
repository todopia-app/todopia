// The rows of the search results (web/src/lib/features/sidebar/SearchResults.svelte, widgets/TaskRow.svelte with its meta
// line): a two-line task row with the matched words bold, the "Completed (N)" toggle and the "N more" footer.
package com.todopia.feature.search

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.todopia.appponents.ListDot
import com.todopia.appponents.R as ComponentsR
import com.todopia.appponents.listHue
import com.todopia.appponents.priorityTone
import com.todopia.appponents.scheduleText
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.model.search.SearchHit
import com.todopia.model.search.TextRange
import com.todopia.model.search.markTerms
import com.todopia.model.task.isClosed
import com.todopia.model.task.isNote
import com.todopia.model.task.isWontDo
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.NoteMark
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import java.time.LocalDate
import java.util.Locale
import todopia.sync.v1.Task

private val RowHeight = 56.dp
private const val SEPARATOR = " · "

/** [text] with its [ranges] in semi-bold (the matched words, as the web's `<mark>`). */
internal fun marked(text: String, ranges: List<TextRange>): AnnotatedString {
    if (ranges.isEmpty()) return AnnotatedString(text)
    return buildAnnotatedString {
        var at = 0
        for (r in ranges) {
            if (r.start < at || r.end > text.length) continue
            append(text, at, r.start)
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(text, r.start, r.end) }
            at = r.end
        }
        append(text, at, text.length)
    }
}

/** What a result row shows and does; the screen builds it from the live store, so a row is plain data. */
internal class HitRowModel(
    val task: Task,
    val title: String,
    val meta: ResultMeta,
    val celebrate: Boolean,
    val hour12: Boolean,
    val today: LocalDate,
    val locale: Locale
)

@Composable
internal fun HitRow(
    model: HitRowModel,
    hit: SearchHit,
    onOpen: () -> Unit,
    onCheckedChange: () -> Unit,
    onShowInCalendar: (() -> Unit)? = null
) {
    val colors = Dope.colors
    val task = model.task
    val closed = task.isClosed
    val wontDo = task.isWontDo
    val name = model.title.ifBlank { stringResource(ComponentsR.string.task_untitled) }
    val ink = if (closed) colors.mutedForeground else colors.foreground
    val base = Dope.type.body
    val style = remember(base, ink) { base.copy(color = ink) }
    val title = remember(model.title, hit) { marked(model.title, markTerms(model.title, hit.terms)) }
    Row(
        Modifier.fillMaxWidth().heightIn(min = RowHeight),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Spacer(Modifier.width(3.dp))
        if (task.isNote) {
            Box(Modifier.size(TouchTarget), contentAlignment = Alignment.Center) { NoteMark() }
        } else {
            Checkbox(
                checked = closed,
                onCheckedChange = { onCheckedChange() },
                label = name,
                priority = priorityTone(task.priority),
                mark = if (wontDo) CheckMark.Cross else CheckMark.Check,
                celebrate = model.celebrate
            )
        }
        Column(
            Modifier
                .weight(1f)
                .fillMaxHeight()
                .pressable(onOpen, minTouch = false)
                .padding(start = 8.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
            verticalArrangement = Arrangement.Center
        ) {
            if (model.title.isBlank()) {
                Text(name, style = style, maxLines = 1)
            } else {
                BasicText(title, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            MetaLine(model, hit)
        }
        // A task with a date: its day in the calendar, one tap (owner 2026-11-24). The tab's own picture.
        if (onShowInCalendar != null) {
            IconButton(
                DopeIcons.Calendar,
                stringResource(R.string.search_show_in_calendar, name),
                onClick = onShowInCalendar,
                tint = colors.mutedForeground
            )
        }
    }
}

@Composable
private fun MetaLine(model: HitRowModel, hit: SearchHit) {
    val colors = Dope.colors
    val meta = model.meta
    val small = Dope.type.small.copy(color = colors.mutedForeground)
    val snippet = meta.snippet
    val text: AnnotatedString = if (snippet != null) {
        remember(snippet) { marked(snippet.text, snippet.ranges) }
    } else {
        AnnotatedString(metaText(model))
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (meta.backlog) {
            Text(
                stringResource(R.string.search_backlog),
                Modifier.padding(end = 6.dp),
                style = Dope.type.small.copy(fontWeight = FontWeight.SemiBold),
                color = colors.mutedForeground,
                maxLines = 1
            )
        }
        ListDot(meta.hue.listHue(), Modifier.padding(end = 8.dp), size = 8.dp)
        BasicText(
            text,
            Modifier.weight(1f, fill = false),
            style = small,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/** "List · date · in Parent": the list's name, the schedule (or the closing day) and the parent, as the web joins them. */
@Composable
private fun metaText(model: HitRowModel): String {
    val meta = model.meta
    val parts = ArrayList<String>(3)
    meta.listName?.let { parts += it }
    meta.schedule?.let { parts += scheduleText(it, model.hour12, model.locale) }
    meta.closedOn?.let {
        val day = formatDay(it.day, DayStyle.DATE, model.locale) + " " + it.day.year
        parts += stringResource(if (it.wontDo) R.string.search_wont_do_on else R.string.search_done_on, day)
    }
    meta.parentTitle?.let {
        parts +=
            stringResource(R.string.search_in_parent, it.ifBlank { stringResource(ComponentsR.string.task_untitled) })
    }
    return parts.joinToString(SEPARATOR)
}

/** "Completed (N)" with a chevron: expands the closed matches. */
@Composable
internal fun CompletedToggle(count: Int, open: Boolean, onToggle: () -> Unit) {
    val colors = Dope.colors
    val state = stringResource(if (open) R.string.search_expanded else R.string.search_collapsed)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = TouchTarget)
            .pressable(onToggle)
            .semantics { stateDescription = state }
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            if (open) DopeIcons.ChevronDown else DopeIcons.ChevronRight,
            tint = colors.mutedForeground,
            size = 16.dp
        )
        Text(
            stringResource(R.string.search_completed, count),
            Modifier.padding(start = 8.dp),
            color = colors.mutedForeground
        )
    }
}

/** "N more — refine the search": hits past the caps are counted, not shown. */
@Composable
internal fun MoreFooter(count: Int) {
    Text(
        pluralStringResource(R.plurals.search_more, count, count),
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        color = Dope.colors.mutedForeground
    )
}
