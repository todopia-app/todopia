# :model

**What:** The domain: rules and mutation builders, schedule, recurrence, repeat, reminders and fire times, calendar
layout, sidebar rows, search. Built so far (A1.2): the corpus-bound part — recurrence, repeat (series and occurrence
operations as value results), reminders and their fire times, drop keys, attachment references. The mutation builders,
calendar and sidebar views and search follow (A2.1, A2.2).

**Layer:** 3 (apps/android/layering.gradle.kts).
**May import:** :core, :proto, :sync.
**Must not import:** :auth, :ui, :commands and above, any android.* class.

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- Pure: no wall clock, no default zone or locale; `now`, the user's zone and "today" are parameters.
- Epoch days (`Int`, days since 1970-01-01 on the series' wall clock) are the currency of recurrence and repeat, as in
  the web; `LocalDate` appears only at the edges (`Rule.until`, `Fire.occurrence`).
- Nothing here writes the store or builds a `Mutation`: the repeat operations return values, the builders (A2.1) turn
  them into masked patches.

## Ports

| Kotlin (`com.todopia.model.…`) | Ports |
|---|---|
| `recurrence/Rule.kt` | `web/src/lib/model/recurrence.ts` `parseRule` / `formatRule` / `isSimple`; `server/internal/planner/recurrence/recurrence.go` `Parse` / `String` / `Simple` |
| `recurrence/Expand.kt` | `recurrence.ts` `matches` / `nextDate` / `addInterval`; `recurrence/expand.go` |
| `schedule/Schedule.kt` | `schedule.ts` `Schedule`, `scheduleOf` only; A2.1 extends it (`validSchedule`, `scheduleFields`, transitions, `setSchedule`) |
| `repeat/Series.kt` | `repeat.ts` `seriesOf`, `isOccurrence`, `futureOccurrences`, `occurrenceSchedule`, `nextStart`, `seriesToday`, `occurrenceDayIn`; `server/internal/planner/series/series.go` (`Of`, `IsOccurrence`, `After`, `Start`, `lastOf`) |
| `repeat/Occurrences.kt` | `repeat.ts` `advance`, `closeOccurrence`, `skipOccurrence`, `detachOccurrence`, `endBefore`, `setRepeat`, `repeatPresets` (as `OccurrenceOutcome` / `SeriesUpdate` values) |
| `reminders/Reminders.kt` | `reminders.ts` (shapes, codes, canonical order, presets, `remindersFor`, `convertReminders`, defaults); `server/internal/planner/reminder/reminder.go` |
| `reminders/ReminderFires.kt` | `server/internal/planner/series/fire.go` (`FireAt`, `NextFire`, `MayKeepDue`, `Desired`); `AtWall` is `:core`'s `atWallTime` |
| `order/KeyForDrop.kt` | `model/order.ts` (`keyForDrop`, `liveChildren`, ADR 0006) |
| `attachments/AttachmentRefs.kt` | `attachment.ts` `attachmentRefs`, `parseRefTarget`; `server/internal/planner/attachment` `Refs` |

Not ported (presentation, belongs with the UI's string resources): `repeatLabel`, `reminderLabel`.

## Corpora (read from `tp.repoRoot`; a failing case fails the test with its name)

`proto/testdata/recurrence/parse.json` (`RuleTest`), `expand.json` (`ExpandCorpusTest`: future through the series,
`next`, `addInterval`), `occurrences.json` (`OccurrencesCorpusTest`: dates and RFC 3339 instants, Berlin / New York /
Lord Howe / Kolkata), `proto/testdata/attachments/refs.json` (`AttachmentRefsTest`),
`proto/testdata/app-icons/cases.json` (`AppIconsTest`), `proto/testdata/time-axis/cases.json` (`TimeAxisTest`). The Go `fire_test.go` vectors are
re-expressed in `ReminderFiresTest`. A rule that changes in a corpus changes here in the same change.

## Non-obvious facts

- **The time axis (hide the night, ADR 0056):** `yAt`, `dayHeight`, `minuteAt` / `minuteOf` / `stripAt` take the strip's
  size, by default the web's `STRIP_PX` (24, the corpus's); the calendar works in px and passes 24 dp at its density, so
  every y is `vis * pxPerMin + strips * stripPx`. The identity (off, or an open night) short-circuits to `m * px`.
  `Preferences.night` (`nightOf`) shows the default 23:00-07:00 for a stored range that breaks `validNight` (an old row's
  0 / 0); `setNightHours` compares the stored values, so it repairs such a row even with the default's values, and always
  masks both ends.

- `measureColumns` never returns a negative gutter: a pane measured narrower than its days (0 wide while a rotation
  lays it out) gets 1-unit columns and no gutter (the hour labels' layout threw on a negative width; device smoke
  suite, 2026-11-23).

- **The task is the series; its schedule is the current occurrence.** `Series.of(task)` is null for a trashed, closed
  (done / won't do), unreadable-rule, unreadable-zone or completion-with-BY-parts task; a subtask repeats as any task
  (ADR 0068), and `canNest` nests a repeating task as any other. It is not memoised:
  the calendar (A2.2) memoises per task object identity (the store replaces a `Task` on every change).
- **Occurrence operations return values.** `OccurrenceOutcome(copy, update, closeSeriesAs, reopensClosedSubtasks, next)`:
  the builder makes the copy's fixed fields from the series (list, title, description, priority, cover, live tags, no
  subtasks, no rule) and places it as the series' sibling (ADR 0068): top-level at the end of the list, or for a
  repeating subtask under the same parent after its last subtask, writes `SeriesUpdate`'s non-null fields (their
  mask paths are documented on the class), closes the subtree when `closeSeriesAs` is set and reopens every closed
  live descendant, parents first, when `reopensClosedSubtasks` is. `rule` always carries the series' mode
  (`rrule` + `repeat_mode` travel together so LWW keeps them consistent).
- **`today` differs by operation:** completing uses today as the completion-mode base; skipping and detaching use
  `max(today, anchor)` so a series never stays put or moves backward.
- **DST "compatible"** is `ZonedDateTime.ofLocal(ldt, zone, null)` (`:core`'s `atWallTime`); a later occurrence of a
  timed series starts at the anchor's wall minute and lasts the anchor's duration. Only the current occurrence is
  stored, so a series that advances onto a spring-forward gap keeps the shifted wall time (known cost, as the web).
- **Fire times follow the server**, which the web never computes: eligible only for a live task with status TODO
  exactly and a readable schedule (subtasks included); timed = occurrence start - `before_min`; all-day =
  `atWallTime(start - days_before, minute, userZone)` and never without a user zone; the next fire per reminder is
  strictly after `after`; a due-mode series reaches past its period (`reach` of the search start); `desired` keeps a
  row that is already due while its occurrence and instant still match (keep-due); a fire more than `LATE_WINDOW`
  (1 h) late is not delivered and `nextAfterSend` continues after `max(fireAt, now - 1 h)`.
  `Fire.dueSeries` is true for occurrences of a due-mode series, the only case where the notification names the
  occurrence (the server's payload `occ`); `Fire.occurrence` is always a date (a plain task's start date).
  `desired` (and `next`) answer a task without reminders before reading its schedule (same result as `fire.go`, which
  loops over none): the device asks for every task at each start.
- **Zones** come from `:core` `zoneOf`: the server's grammar and the device's tzdata. Device tzdata may differ from the
  server's for a few zones (ADR 0018's Casablanca note); the four corpus zones agree.
- `keyForDrop` takes the live siblings in order; trashed rows are never part of a rebalance.
- **Covers (list covers spec §4.3):** `shownCover(task, list)` is the one place the rule lives: the task's own photo
  (or upload), none for a `NONE` cover (`NONE_COVER`, it hides the list's), else its own list's cover. No inheritance
  between nested lists and none through a parent task (a subtask is in its parent's list). `coverUrl` is null for a
  `NONE` cover (and an upload): nothing draws it. A list never stores `NONE` (`setListCoverMutation` refuses it).
  `Preferences.sidebarCovers` (`SidebarCoversChoice`, `sidebar_covers`) reads unspecified as Photo.
- **Time format:** `Preferences.hour12` is true only for `TIME_FORMAT_H12`; UNSPECIFIED is 24-hour, the default for everyone
  (owner 2026-12-15, the web's `preferences`), so `TimeFormatChoice` is `H24 | H12` and `setTimeFormat` writes nothing
  for 24-hour on an UNSPECIFIED row. Only the week start still comes from the locale.
- **Weekly report e-mail (retention e-mail spec 2026-12-11):** `Preferences.weeklyReport` is `!weekly_report_off` (proto field 42;
  on by default, so an absent row means "sent"); `setWeeklyReport(settings, on)` writes the one path `weekly_report_off`
  and returns null when nothing changes. The server sends the mail; the client only holds the preference.
- **App icons (app icons spec 2026-11-29 §3–4):** `Preferences.appIcon` (`AppIconChoice`, `app_icon`, `appIconChoice`)
  reads unspecified as Plastic; `setAppIcon` writes it (one path). `settings/AppIcons.kt` `appIconName(style, theme,
  themeLight)` is the one rule of which icon shows (Standard → `standard`; else the Single theme, or under Match system the
  light pick, `""` = Default Light; `light` / `dark` → `default`, `blossom` → `sakura`, `oled` → `neon`, an unknown id →
  `default`); `APP_ICON_NAMES` lists the 29 names (`standard`, `plastic-<icon>`, `real-<icon>`), which `:app`'s
  launcher aliases follow. `Preferences.appIcon` is the synced style (the web's and iOS's); Android's launcher reads a
  device choice instead (`:app`'s `LauncherIconPrefs`) and passes it to `appIconName` with the synced theme.

## Rules and builders (A2.1)

The domain rules over the read side and the mutation builders every command is made of. A builder returns
`todopia.sync.v1.Mutation`s (or `null` / empty for "nothing to do"): `client_mut_id` is empty, a DELETE's
`trash_batch_id` is empty (the runner stamps both); a RESTORE or batch PURGE names the batch it acts on. Functions take
a `PlannerReader`, never the engine: a set step (several tasks, one undo step) passes a projection that applies each
item's mutations, as the web's `project`. New ids come from an `idGen: () -> String` parameter and a link id from a
`uuidv5: UuidV5` parameter (`:core`'s `Ids.uuidv7` / `Ids.uuidv5` once wired; no default: a v4 id must never slip in).

| Package (`com.todopia.model.…`) | Ports |
|---|---|
| `mutation/Mutations.kt` | `task-update.ts` `updateTask` (as `updateTask(task) { set(paths) { copy(…) } }`, a `TaskPatch` that masks what it writes; an empty mask throws), the `update` helpers of `list.ts`, `tag.ts`, `settings.ts` |
| `schedule/ScheduleRules.kt`, `SetSchedule.kt` | `schedule.ts` `sameSchedule`, `validSchedule`, `SCHEDULE_PATHS`, `REPEAT_PATHS`, `NO_REPEAT` (`TaskPatch.noRepeat`), `scheduleFields` (`Task.withSchedule`, `TaskPatch.schedule`), `setSchedule` |
| `schedule/ScheduleTransitions.kt`, `SchedulePanel.kt`, `ScheduleLabel.kt` | `schedule.ts` `wallOf`, `daysOf`, `timedAt`, `pickDay`, `preset`, `shiftSchedule`, `offsetSchedule`, `slotSchedule`, `scheduleLabel` (as structured data: `ScheduleLabel(from, to, times)` with `DayName`, no strings); `schedule-panel.ts` (`pickRange`, `setAllDay`, `setStart`, `setEnd`) |
| `task/TaskRules.kt`, `TaskBuilders.kt` | `task.ts` `cleanTitle`, `fitsDescription`, `endSortKey`, `startSortKey`, `taskDepth`, `taskSubtreeHeight`, `canNest`, `createTask` (`NewTask`), `renameTask`, `setDone`, `closeTask`, `setDescription`, `moveTask`, `setTaskList`, `setPriority`, `setReminders`, `trashTask` |
| `placement/Placement.kt` | `commands/defs/task.ts` `placeTask`, `indentTarget`, `outdentTarget` (+ their mutations), `task.ts` `siblingsOf` |
| `backlog/Backlog.kt` | `backlog.ts` |
| `note/Note.kt` | `note.ts` `noteFields`; `commands/convert-step.ts` per task (`convertToNote`, `convertToTask`) |
| `subtasks/Subtasks.kt` | `subtasks.ts` `closeTree`, `reopenChain`, `reopenUnder`, `reopenUnderTask`, `subtreeListMoves`, `topmost` |
| `repeat/OccurrenceMutations.kt` | `repeat.ts` `copyOf`, `closeOccurrence`, `skipOccurrence`, `detachOccurrence`, `endBefore`, `setRepeat` as mutations (over the `OccurrenceOutcome` / `SeriesUpdate` values); `defs/task.ts` `deleteSeries` (`deleteOccurrenceMutations`) |
| `list/Hue.kt`, `List.kt` | `list.ts` (`setListCover` included); `defs/list.ts` `list.create`, `list.rename`, `list.setColor`, `list.setCover`, `list.removeCover`, `list.move` as `*Mutation(s)` |
| `tag/Tag.kt`, `tasktag/TaskTag.kt` | `tag.ts`, `task-tag.ts`; `defs/tag.ts` `task.addTag` (by id / by name), `task.removeTag`, `task.retag`, `tag.rename`, `tag.setColor` |
| `trash/Trash.kt` | `trash.ts` (`batchInfo`, `topRoots`, `hasNested`, `isBatchRoot`, `restoreStep`, `purgeBatch`) |
| `header/HeaderOrder.kt` | `header-order.ts` `headerDropKeys` (over `HeaderBar`s), `setHeaderKey` |
| `settings/Preferences.kt`, `SettingsBuilders.kt` | `settings.ts` |
| `settings/AppIcons.kt` | `appIconName` (app icons spec §3; the web's and iOS's ports share `proto/testdata/app-icons/cases.json`) |
| `cover/Cover.kt` | `cover.ts` (renditions, `clampFocus`, `coversEqual`, `ownCover`, `shownCover`, `listCoverOf`), `task.ts` `setCover`; `defs/task.ts` `task.removeCover` (`NONE` under a list cover, else cleared), `task.useListCover` |
| `cover/CoverCredit.kt` | `cover-credit.ts` (`UNSPLASH_UTM`, `unsplashCredit`) |
| `text/JsText.kt` | JS `trim()` / `\s`, which `cleanTitle`, `cleanName`, `cleanTagName`, `normalizeMotto` use |

Not ported here: `startGroup`, `groupAt`, `headerPlacer`, `barDay` (the calendar model's: they read `calendar.ts`);
`treeOrder`, `shownOpen`, `openChildren` (the sidebar model's); `moveStep` and the set steps (`closeStep`, `reopenStep`,
`scheduleStep`, `backlogPlan`, `deleteRepeatStep`: compositions over a projection, with the sidebar's "shown" filter, in
`:commands`); duplicate / copy trees (`duplicate.ts`); every label (`scheduleLabel`'s strings, `durationLabel`,
`repeatLabel`, `rootName`'s "Untitled …").

### Non-obvious facts

- **Mask order is the web's.** A masked patch is a set to the server, but tests, the optimistic overlay and the undo
  inverse compare paths, so each builder writes them in the web's order. `seriesUpdateMutation` fixes one order for
  every series write: the six schedule fields, `status`, the cleared repeat, `reminders`, `rrule` + `repeat_mode`,
  `exdates`, `header_sort_key`.
- **The patch row carries what the web's row carries,** even where the mask leaves it out (`moveTask` writes the whole
  target, masks only what changes).
- **Occurrence steps** return the mutations in the web's order: the closed copy (CREATE, then its live-tag links), the
  series' UPDATE, the close of the series' own subtree at its last occurrence, the reopen of every closed live
  descendant after an advance. The step's holder of the occurrence is the copy when one of the mutations creates the
  copy id, else the task. Several occurrences of one series compose on a projection, latest first (the commands').
- **A COMPLETION-mode `today` is the closing day** for completing, `max(today, anchor)` for skip and detach (see
  `Occurrences.kt`); the builders just pass `today` through.
- **`createListMutation`'s hue** is `nextHue` over every list in the store, trashed ones included, as the web.
  `endSortKey` takes the keys of the whole index (done, trashed rows and the Inbox included).
- **Tag order** (`liveTags`, `liveTagsOf`, hence the order of a copy's tag links) is a root-locale collator then id,
  the web's `localeCompare` then id. A different collator on exotic names could order links differently; the links are
  a set, so the only effect is the order of mutations in one step.
- **`:core`'s `Ids` is not used yet** (it lands with the sync task): `idGen` / `uuidv5` are parameters; the tests keep a
  local UUIDv5 and the web / Go vector `de2cde0f-1a39-55a1-bcaa-43c445f1f470`.

## Views (A2.2): calendar, ribbon and view state, sidebar rows, search

Pure functions of a `PlannerReader` snapshot; the UI memoises them per `PlannerReader.revision` (`view/Memo.kt`:
`Memo` one slot, `RevisionCache` per key, both main-thread). Epoch days (`Int`) and minutes of the shown zone's wall
clock are the currency; results are immutable data classes the UI places directly.

| Kotlin (`com.todopia.model.…`) | Ports |
|---|---|
| `calendar/Items.kt` | `calendar.ts` `GridItem`, `HeaderItem`, `itemKey`, `parseItemKey`, `headerOrder` (ADR 0021), `mergeHeader`, `keepUnchanged` |
| `calendar/Placement.kt` | `calendar.ts` `boundsOf`, `placeTimed`, `startMsOf`, `endMsOf` (DST days via java.time, no steady-offset arithmetic) |
| `calendar/DayItems.kt` | `calendar.ts` `dayItems`, `calendarSeries`, `occurrenceItems` (over a window of days, not one day) |
| `calendar/Layout.kt` | `calendar.ts` `layoutDay`, `layoutHeader` |
| `calendar/DayProgress.kt` | `features/calendar/DayProgress.svelte` (the counting and the quiet rule) |
| `view/Ribbon.kt` | `ribbon.ts` (geometry, `isoWeekday`, `weekStartDay`), `Ribbon.svelte` `measure` / `GUTTER_PX`, `calendar-state` `LANE_PX` / `HEADER_PAD` |
| `view/CalendarView.kt` | `calendar-view.ts` (the per-device calendar view state) |
| `view/TimeAxis.kt` | `time-axis.ts` ("Hide the night", ADR 0056: `Night`, `Piece`, `TimeAxis`, `axisOf`, `place`, `yAt`, `minuteAt`, `hiddenWhole`, `nextVisible`, `validNight`, `nightLabel`; plus the allocation-free `minuteOf` / `stripAt`) |
| `sidebar/Rows.kt`, `Tree.kt`, `Facts.kt`, `Sections.kt`, `SidebarRows.kt` | `sidebar.ts` (rows, facts, hide scheduled / notes, sections, assembly, `sidebarRows`), `list.ts` / `tag.ts` / `tasks.ts` reads |
| `sidebar/SidebarView.kt` | `sidebar-view.ts` (the per-device sidebar view state; the width bounds and `CALENDAR_MIN_WIDTH`, the room the wide layout's panel leaves the calendar) |
| `sidebar/CollapseAll.kt` | none (Android first, owner 2026-11-25): `groupKeys` (every live task with a live subtask, then every live list, `p0`-`p3`, or every live tag and `t:none`), `allGroupsCollapsed`, `foldGroups` for the Tasks screen's Collapse all / Expand all |
| `search/Normalize.kt`, `Query.kt`, `Markdown.kt`, `Highlight.kt`, `Words.kt` | `search/{normalize,query,markdown,highlight}.ts` |
| `search/IndexCore.kt` | `search/index-core.ts` over MiniSearch's semantics written out; `search/SearchIndex.kt` = `client.ts` `docFrom` + `SearchResults.svelte`'s `#tag` resolution |

Not ported: `readingCompare` (belongs with the drop builders), the reactive `createSidebarRows` (the UI memoises), the
palette's `fuzzy.ts`, the device archive's documents (`archived`; spec §3 leaves the archive out of v1).

### Non-obvious facts

- **`DayItems.on(day)`** splits a window's `dayItems` by day; equal to `dayItems` of that day (a card is placed per day, a
  bar carries its whole span), which the calendar uses to read a week per pass.
- **Windows, not days.** `dayItems(reader, from, to, zone)` and `occurrenceItems(series, from, to, zone, todayIn)` return
  the cards of the window (each carries its `day`) and every bar once, sorted (`GRID_ORDER`: day, start, longer first,
  id; `headerOrder`). They scan `reader.tasks` (no UTC day index): O(tasks) per call, so memoise per revision and
  window. The one-day form is `fromDay == toDay`. `todayIn` must not return a value near `Int.MIN_VALUE` (it is
  subtracted from).
- **A note is never on the calendar** (a note has no schedule; `dayItems` also drops a stray one).
- **Header bars carry the whole span** (`from` / `to` unclipped, `startMin` only when timed, `key` = the task's
  `header_sort_key` or null); a card of a timed task is one day's only; a timed task crossing a local midnight is a bar.
- **Occurrences:** the current occurrence is the task's own item (`HeaderItem.occ` / `GridItem.occ` name it for a due
  series); later ones are virtual (`virtual = true`, id `<task>/<YYYY-MM-DD>`) from `Series.futureOccurrences`,
  expanded in the series' own zone; the "C1" rule (none before the zone's today) is the `todayIn` callback.
- **Day progress** counts a window's cards of the day and the bars covering it, virtual occurrences included; won't-do
  counts in neither number; `DayProgress.quiet(isToday, todayOnly)` is the web's hidden-but-mounted rule.
- **Persisted view states take a map**, not JSON: `parseCalendarView(raw: Map<*, *>?, narrow)` and
  `parseSidebarView(raw: Map<*, *>?)` read a decoded JSON object (any numeric type, strings, booleans, lists) with the
  web's per-field fallbacks; `toMap()` writes back. `:model` has no JSON dependency (the owner decodes).
- **Sidebar rows:** `sidebarRows(reader, SidebarOptions, now: Instant)` is the cold build of the web's `sidebarRows`
  (every list's section is built per call; `now` is the 90-day "Completed" window's clock). `SidebarView.options(...)`
  joins the stored view with the synced `hide_completed` / `hide_notes` / `hide_completed_subtasks`, the session's
  `doneOpen` / `lingering` / draft. Hide scheduled defaults to true in `SidebarView` and false in `SidebarOptions`, as in
  the web. A row's `done` means closed (done or won't do; `wontDo` marks the latter), `lingering` only a task in
  `lingering` (List mode; the flat modes mark every closed row, as the web); `note` rows are never done and in no count.
- **Closed subtasks in place** (owner 2026-11-24, the web's `hide_completed_subtasks`): in List mode a closed subtask has a
  row under its parent, with what hangs under it, while `SidebarOptions.hideCompletedSubtasks` is false (the synced
  preference's default: `Preferences.hideCompletedSubtasks` is false). `SidebarOptions` itself defaults to true (hidden):
  the screens always pass the preference, and the older tests keep the rows they were written for, as the web's tests
  do. "Hide scheduled" never hides a closed task, so a closed subtask shows wherever its parent does; a done top-level
  task stays in "Completed" without its children.
- **Search:** `SearchIndex.build(reader)` on a background thread, `update(reader, changedTaskIds)` on every change (it also
  reads the live tags again; a tag rename needs no ids, a changed link needs its task id), `search(text, open, done)` /
  `query(text, limit)`; confine one instance to one thread. Scores are MiniSearch's (BM25+, prefix 0.375, fuzzy 0.45,
  boosts title 3 / tags 2 / description 1); equal scores keep indexing order where MiniSearch's order is its map's.
  Fuzzy is plain Levenshtein 1 from 4 characters. Measured on the JVM: 10 000 tasks build ~170 ms, a query 0.3-8 ms (a
  two-character prefix is the slowest).
- Tag groups of Tag mode sort by `Collator` (`Locale.ROOT` unless `SidebarOptions.locale`), the web's `localeCompare`.
