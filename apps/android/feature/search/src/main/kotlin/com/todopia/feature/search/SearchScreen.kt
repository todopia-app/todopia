// Port of the sidebar's search mode (web/src/lib/features/sidebar/SearchResults.svelte, SearchField.svelte) as a full-screen
// phone screen (spec §8.3): a field focused on open with the keyboard up, results as rows with the matched words marked,
// "Completed (N)", `#tag` narrowing, over the model's in-memory index kept off the main thread.
package com.todopia.feature.search

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.todopia.appmands.Closed
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.TagChip
import com.todopia.core.Faults
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.search.SearchResult
import com.todopia.model.search.TagName
import com.todopia.model.search.matchTags
import com.todopia.model.search.parseQuery
import com.todopia.model.task.isNote
import com.todopia.model.task.isWontDo
import com.todopia.ui.COMPLETE_MS
import com.todopia.ui.Chip
import com.todopia.ui.DopeTextField
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import todopia.sync.v1.Task

/** The checkbox's moment plus a few frames, so a closed result keeps its row until the moment ends (the web's `LINGER_MS`). */
private const val LINGER_MS = COMPLETE_MS + 50L

/** A Title-Case display of a title (the Title case preference changes what shows, never what is stored). */
private fun displayTitle(title: String, titleCase: Boolean): String {
    if (!titleCase || title.isEmpty()) return title
    val out = StringBuilder(title.length)
    var startOfWord = true
    for (c in title) {
        out.append(if (startOfWord && c.isLetter()) c.titlecaseChar() else c)
        startOfWord = c.isWhitespace()
    }
    return out.toString()
}

/**
 * The search screen. [planner] is the app's snapshot of the store: the index is built on a background thread when the
 * screen opens and brought up to date whenever the snapshot's revision moves; a query runs there too (under 10 ms), so
 * typing never waits on it. A result's checkbox runs `task.toggleDone` (`task.toggleWontDo` on a won't-do row) through
 * [runner]; [actions] is everything else (open a task, leave).
 */
@Composable
fun SearchScreen(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    actions: SearchActions,
    modifier: Modifier = Modifier
) {
    val engine = remember { SearchEngine(Dispatchers.Default.limitedParallelism(1)) }
    SearchScreen(planner, runner, actions, engine, modifier)
}

/** Where a failure of the index (its build, an update or a query) is recorded (reliability spec §B). */
internal const val SEARCH_AREA = "search.index"

/**
 * [SearchScreen] over a given [engine] (tests fake its index). An index that throws (built, updated or asked) is
 * reported and the screen says "Search is unavailable right now" with Try again, which builds it afresh; the rest of the
 * app is untouched.
 */
@Composable
internal fun SearchScreen(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    actions: SearchActions,
    engine: SearchEngine,
    modifier: Modifier = Modifier
) {
    val colors = Dope.colors
    val scope = rememberCoroutineScope()
    val snapshot = planner.value
    val reader = snapshot.reader
    val prefs = snapshot.prefs
    // Saved: a rotation or the process going away keeps the query.
    val field = rememberTextFieldState()
    // How many times the index caught up with the store: a query is asked again after each.
    var indexed by remember { mutableIntStateOf(0) }
    // The index failed: nothing is asked until Try again (which bumps [attempt]) builds it anew.
    var unavailable by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var answer by remember { mutableStateOf<SearchResult?>(null) }
    var doneOpen by remember { mutableStateOf(false) }
    var autoOpened by remember { mutableStateOf<String?>(null) }
    var lingering by remember { mutableStateOf(emptySet<String>()) }
    var celebrating by remember { mutableStateOf(emptySet<String>()) }
    val motionOn = Dope.motion.enabled

    LaunchedEffect(snapshot.revision, attempt) {
        if (unavailable) return@LaunchedEffect
        val input = IndexInput.of(planner.value.reader)
        val synced = Faults.guard(SEARCH_AREA, { false }) {
            engine.sync(input)
            true
        }
        if (synced) indexed++ else unavailable = true
    }

    val query = field.text.toString()
    val parsed = remember(query) { parseQuery(query) }
    val asking = parsed.text.isNotBlank() || parsed.tagTokens.isNotEmpty()
    val tags = remember(snapshot.revision) {
        reader.tags.values.filter { it.deleted_at == null }.map { TagName(it.id, it.name) }
    }
    val groups = remember(parsed, tags) { matchTags(parsed.tagTokens, tags) }
    // The first token no live tag starts with: "No tag matches #x" without asking the index.
    val unknownTag = if (groups == null) parsed.tagTokens.firstOrNull { matchTags(listOf(it), tags) == null } else null
    val chips = remember(groups, tags) {
        val ids = groups?.flatten()?.toSet().orEmpty()
        tags.filter { it.id in ids }
    }

    LaunchedEffect(query, indexed, unavailable) {
        if (!asking || unknownTag != null || indexed == 0 || unavailable) {
            answer = null
            return@LaunchedEffect
        }
        val r = Faults.guard(SEARCH_AREA, { null }) { engine.search(query) }
        if (r == null) {
            unavailable = true
            return@LaunchedEffect
        }
        // A task closed from here keeps its row while the moment plays; the next answer moves it.
        if (lingering.isNotEmpty() && motionOn) delay(LINGER_MS)
        answer = r
        // "Completed" starts expanded when nothing open matches, once per query text.
        if (r.openTotal == 0 && r.doneTotal > 0 && autoOpened != query) {
            autoOpened = query
            doneOpen = true
        }
    }

    val rows = remember(answer, doneOpen, snapshot.revision, unknownTag) {
        val a = answer
        if (a == null || unknownTag != null) {
            emptyList()
        } else {
            resultRows(a, doneOpen) { id -> reader.tasks[id]?.let { it.deleted_at == null } == true }
        }
    }
    val today = remember(snapshot.now, snapshot.zone) { snapshot.now.atZone(snapshot.zone).toLocalDate() }

    fun toggle(task: Task) {
        val outcome = if (task.isWontDo) {
            runner.execute(TaskCloseCommands.toggleWontDo, Subject(task.id))
        } else {
            runner.execute(TaskCloseCommands.toggleDone, Subject(task.id))
        }
        val info = (outcome as? RunOutcome.Ran)?.info as? Closed ?: return
        val repeats = task.rrule.isNotEmpty() && Series.of(task) != null
        if (repeats) {
            // A series' box stays unchecked: it celebrates instead.
            celebrating += task.id
            scope.launch {
                delay(LINGER_MS)
                celebrating -= task.id
            }
        } else if (motionOn) {
            lingering += task.id
            scope.launch {
                delay(LINGER_MS)
                lingering -= task.id
            }
        }
        actions.closed(info)
    }

    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }
    BackHandler { actions.close() }

    Column(modifier.fillMaxSize().background(colors.background).imePadding()) {
        Row(
            // The field's end as far from the screen's edge as the back arrow's glyph from the other.
            Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 8.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(DopeIcons.ArrowLeft, stringResource(R.string.search_back), { actions.close() })
            DopeTextField(
                state = field,
                label = stringResource(R.string.search_field),
                modifier = Modifier.weight(1f).focusRequester(focus),
                placeholder = stringResource(R.string.search_placeholder),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                onSubmit = KeyboardActionHandler { keyboard?.hide() },
                trailing = if (query.isEmpty()) {
                    null
                } else {
                    { IconButton(DopeIcons.X, stringResource(R.string.search_clear), { field.clearText() }) }
                }
            )
        }
        if (chips.isNotEmpty()) {
            Row(
                Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                for (t in chips) TagChip(t.name)
            }
        }
        if (unavailable) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    stringResource(R.string.search_unavailable),
                    Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                    color = colors.mutedForeground
                )
                Chip(onClick = {
                    scope.launch {
                        engine.reset()
                        unavailable = false
                        attempt++
                    }
                }) { Text(stringResource(R.string.search_retry)) }
            }
        }
        val status = when {
            unavailable -> null
            unknownTag != null -> stringResource(R.string.search_no_tag, unknownTag)
            answer != null && rows.isEmpty() -> stringResource(R.string.search_no_tasks, query.trim())
            !asking -> stringResource(R.string.search_hint)
            else -> null
        }
        if (status != null) {
            Text(
                status,
                Modifier
                    .padding(horizontal = 16.dp, vertical = 12.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                color = colors.mutedForeground
            )
        }
        val listName = stringResource(R.string.search_results)
        LazyColumn(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .semantics {
                    contentDescription = listName
                    collectionInfo = CollectionInfo(rows.size, 1)
                }
        ) {
            items(rows, key = { it.key }) { row ->
                when (row) {
                    is ResultRow.Hit -> {
                        val task = reader.tasks[row.id] ?: return@items
                        val model = HitRowModel(
                            task = task,
                            title = displayTitle(task.title, prefs.titleCase),
                            meta = resultMeta(task, row.hit, reader, snapshot.zone, today),
                            celebrate = task.id in celebrating,
                            hour12 = prefs.hour12,
                            today = today,
                            locale = snapshot.locale
                        )
                        val dated = !task.isNote && scheduleOf(task) != Schedule.None
                        HitRow(
                            model,
                            row.hit,
                            onOpen = { actions.openTask(task.id) },
                            onCheckedChange = { toggle(task) },
                            onShowInCalendar = if (dated) ({ actions.showInCalendar(task.id) }) else null
                        )
                    }

                    is ResultRow.Toggle -> CompletedToggle(row.count, row.open) { doneOpen = !doneOpen }

                    is ResultRow.More -> MoreFooter(row.count)
                }
            }
        }
    }
}
