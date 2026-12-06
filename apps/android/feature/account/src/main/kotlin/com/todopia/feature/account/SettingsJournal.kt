// No web twin: Settings → About → Error journal (docs/specs/2026-11-23-android-reliability-design.md §C), the crashes and
// isolated failures the app recorded on this device, newest first: each expandable to its full report, Copy all, Clear.
package com.todopia.feature.account

import android.content.ClipData
import android.content.ClipboardManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.todopia.ui.Chip
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.launch

/**
 * One recorded entry: [id] is stable (its file's name), [at] when it happened (null when unreadable), [crash] whether the
 * app closed (else a feature failed and degraded: [area] names it), [summary] the exception's first line, [text] the
 * whole report as written on the device (what Copy copies, what `scripts/android-crashes.sh` retraces).
 */
@Immutable
data class JournalEntry(
    val id: String,
    val at: Instant?,
    val crash: Boolean,
    val area: String?,
    val summary: String,
    val text: String
)

/** The app's journal: both calls do their disk work off the main thread. */
interface ErrorJournal {
    /** Every entry, newest first. */
    suspend fun entries(): List<JournalEntry>

    /** Deletes every entry. */
    suspend fun clear()
}

/** What Copy all puts on the clipboard: every report, newest first, apart by a rule. */
internal fun copyText(entries: List<JournalEntry>): String = entries.joinToString("\n----\n\n") {
    it.text.trimEnd() +
        "\n"
}

/**
 * The journal screen: [journal] is read when it opens (and after Clear); [zone] and [locale] format the times. Fills its
 * parent; Back and the arrow call [onBack].
 */
@Composable
fun ErrorJournalScreen(
    journal: ErrorJournal,
    onBack: () -> Unit,
    zone: ZoneId,
    locale: Locale,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var version by remember { mutableIntStateOf(0) }
    var entries by remember { mutableStateOf<List<JournalEntry>?>(null) }
    var expanded by remember { mutableStateOf(emptySet<String>()) }
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(journal, version) { entries = journal.entries() }
    val time = remember(zone, locale) {
        DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withLocale(locale).withZone(zone)
    }
    BackHandler { onBack() }
    Column(modifier.fillMaxSize().background(colors.background)) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(start = 4.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            IconButton(DopeIcons.ArrowLeft, stringResource(R.string.settings_back), onBack)
            Text(
                stringResource(R.string.journal_title),
                Modifier.weight(1f).semantics { heading() },
                style = Dope.type.title,
                maxLines = 1
            )
        }
        val list = entries
        if (!list.isNullOrEmpty()) {
            val clipLabel = stringResource(R.string.journal_title)
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Chip(onClick = {
                    val clipboard = context.getSystemService(ClipboardManager::class.java)
                    clipboard?.setPrimaryClip(
                        ClipData.newPlainText(clipLabel, copyText(list))
                    )
                    copied = true
                }) { Text(stringResource(if (copied) R.string.journal_copied else R.string.journal_copy_all)) }
                Chip(onClick = {
                    scope.launch {
                        journal.clear()
                        expanded = emptySet()
                        copied = false
                        version++
                    }
                }) { Text(stringResource(R.string.journal_clear)) }
            }
        }
        when {
            list == null -> Unit

            list.isEmpty() -> Text(
                stringResource(R.string.journal_empty),
                Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                color = colors.mutedForeground
            )

            else -> LazyColumn(
                Modifier.fillMaxWidth().weight(1f),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(list, key = { it.id }) { entry ->
                    JournalRow(entry, entry.id in expanded, time) {
                        expanded = if (entry.id in expanded) expanded - entry.id else expanded + entry.id
                    }
                }
            }
        }
    }
}

/** An entry on the theme's card: what and when, the exception's first line; expanded, the whole report. */
@Composable
private fun JournalRow(entry: JournalEntry, open: Boolean, time: DateTimeFormatter, onToggle: () -> Unit) {
    val colors = Dope.colors
    val kind = if (entry.crash) {
        stringResource(R.string.journal_crash)
    } else {
        stringResource(R.string.journal_failure, entry.area.orEmpty())
    }
    val state = stringResource(if (open) R.string.journal_expanded else R.string.journal_collapsed)
    Column(Modifier.fillMaxWidth().clip(Dope.shapes.lg).background(colors.card)) {
        Column(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .pressable(onClick = onToggle, shape = RectangleShape)
                .semantics { stateDescription = state }
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            Text(
                entry.at?.let { "${time.format(it)} · $kind" } ?: kind,
                style = Dope.type.bodyMedium,
                color = if (entry.crash) colors.hues.red.ink else colors.foreground
            )
            Text(entry.summary, color = colors.mutedForeground, maxLines = if (open) Int.MAX_VALUE else 2)
        }
        if (open) {
            // Stack lines are long: the report scrolls sideways instead of wrapping every frame.
            Text(
                entry.text,
                Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                style = Dope.type.small.copy(fontFamily = FontFamily.Monospace, lineHeight = 16.sp),
                color = colors.foreground
            )
        }
    }
}
