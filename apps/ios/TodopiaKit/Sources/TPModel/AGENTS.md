# TPModel

**What:** The domain of the iOS client, ported file by file and test by test from Android's `:model`
(`apps/android/model`), which ports the web's `web/src/lib/model` and the server's `planner`: the read side the rules
work on, the mutation builders every command is made of, schedules and their transitions, reminders and their fire
times (the server's `planner/series/fire.go`), the RRULE subset and its expansion, repeating series and their occurrence
operations, lists, tags and links, settings, notes, the backlog, subtasks, the trash, header order, covers and
attachment references (round one); and the read models the screens draw (round two): the calendar's day items, cascade,
header lanes and day rings, the persisted view states and the ribbon geometry, the sidebar's flat row list, the search
index and the tree placement (`calendar`, `view`, `sidebar`, `search`, `placement` of the Kotlin).

**Layer:** 3 (apps/ios/AGENTS.md).
**May import:** TPCore, TPProto, TPSync (`Kind`, `StoreReader`, `StoreChange`, `ListenerToken` only), Foundation.
**Must not import:** TPAuth, TPShared, TPCommands and above, UIKit / SwiftUI / any platform framework.

## Invariants

- See apps/ios/AGENTS.md: pure (no wall clock, no default zone or locale: `now`, the zones, `today` and the locale are
  parameters), ports are faithful, corpora bind every implementation.
- Nothing here writes the store. A builder returns `PbMutation`s (or nil / empty for "nothing to do") with the same
  entity, op, id, mask paths in the same order and the same patch row as the Kotlin and the web; `client_mut_id` is
  empty and a DELETE's `trash_batch_id` is empty (the runner stamps both); a RESTORE or batch PURGE names its batch.
- New ids come from an `idGen: () -> String` parameter (the runner passes `Ids.uuidv7`); a link id is TPCore's
  `Ids.uuidv5` over `task_id || tag_id` (`linkId`, the Go / web vector `de2cde0f-…`).
- Epoch days (`Int`, days since 1970-01-01 on the relevant wall clock) are the currency of dates (Kotlin's `LocalDate`
  and epoch-day `Int`s); instants are `Date`; zones are `TimeZone` from `TPCore.Zones`; wall times resolve with
  `TPCore.atWallTime` ("compatible").
- Outside input that Kotlin refuses with an exception `throws`: a stored sort key that is not a valid key
  (`endSortKey`, `startSortKey`, `keyForDrop`, `headerDropKeys` and the builders over them) and an id that is not a UUID
  (`linkId`, `addTag` and the builders over it). The command runner's seam catches it (apps/ios/AGENTS.md invariant 7).
  A broken programmer contract is a `precondition`: an UPDATE with an empty mask, `closeTask` / `closeTree` /
  `closeOccurrence` with an open status, `withHeaderKey` on a mutation that is not a masked task UPDATE.

## Ports (folder → Kotlin package `com.todopia.model.…`)

| Folder | Kotlin | Notes |
|---|---|---|
| `Store/` | `store` | `PlannerReader` (a class-bound protocol), `PlannerBatch` (Kotlin's `PlannerReader.Batch`), `MapPlannerReader` (immutable, `Sendable`), `StorePlannerReader` (`@MainActor`, an isolated conformance) |
| `Mutation/` | `mutation` | `TaskPatch` (a value: `set` / `write` / `mask` on `inout`), `updateTask(task) { p in … }` |
| `Order/` | `order` | `Keyed`, `DropKeys` (`.key` / `.rebalance`), `keyForDrop`, `liveChildren` |
| `Text/` | `text` | JS `trim()` / `\s` on Unicode scalars |
| `Task/` | `task` | status predicates as `PbTask` properties, rules, builders, `NewTask` |
| `Schedule/` | `schedule` | `Schedule` (`.none` / `.allDay(AllDay)` / `.timed(Timed)`, `.days` / `.at` makers), rules, transitions, panel, label, `setSchedule` |
| `Reminders/` | `reminders` | `Reminder` (`.timed(beforeMin:)` / `.allDay(daysBefore:minute:)`), `ReminderFires` (fire.go) |
| `Recurrence/` | `recurrence` | `Rule`, `Weekday` (Kotlin's `DayOfWeek`), parse / format without a regex, `matches` / `nextDate` / `addInterval` |
| `Repeat/` | `repeat` | `Series` (a value), occurrence outcomes, `OccurrenceMutations` |
| `Tag/`, `TaskTag/` | `tag`, `tasktag` | |
| `List/` | `list` | `Hue`, list builders and tree rules |
| `Settings/` | `settings` | `Preferences` (with `night`: a stored range breaking `validNight` reads as the default 23:00–07:00; `hour12` only for `.h12`: unspecified is 24-hour, the default for everyone, owner 2026-12-15, so `TimeFormatChoice` is `.h24 / .h12` and `setTimeFormat` writes nothing for 24-hour on an unspecified row; only the week start comes from the locale), `weeklyReport` (`!weekly_report_off`, field 42: on by default = the weekly e-mail is sent; the setter writes the one path `weekly_report_off`); setters (`setNightHours` writes both ends in one two-path UPDATE); `AppIcons` (`appIconName`, the 29 names, `alternateIconName`, `appIconPreviewName`); `AppIconPlan` (iOS only, no Kotlin file: when the shell asks the system to change the icon) |
| `Note/`, `Backlog/`, `Subtasks/`, `Trash/`, `Header/`, `Cover/`, `Attachments/` | same names | |
| `Support/` | none | `Instants` (Timestamp ⇄ Date), `floorDiv` / `floorMod` (the JDK's `Math`; TPCore keeps its copies private) |
| `Calendar/` | `calendar` | `GridCard` (Kotlin's `GridItem`), `HeaderItem`, `DayItems`, `occurrenceItems`, `layoutDay` / `layoutHeader`, `DayProgress`; `TimedPlacement.swift` is `Placement.kt` (file names are unique per module); `TimeAxis.swift` has no Kotlin twin yet: the web's `time-axis.ts` (Hide the night, ADR 0056: `TimeAxis`, `Night`, `validNight`, `axisOf`, `place` / `yAt` / `minuteAt`, `hiddenWhole`, `nextVisible`, `nightLabel`, `stripPoints`, `nightHoldSeconds`) |
| `View/` | `view` | `CalendarViewState`, `Memo` / `RevisionCache`, `Geometry` (the ribbon), `StoredValue` (no Kotlin file: the typed JSON the persisted states read) |
| `Sidebar/` | `sidebar` | `SidebarRow` (Kotlin's sealed `Row`, an enum of row values), `SidebarGroup` (`Group`), facts, sections, `sidebarRows`, `SidebarView`, collapse all; Kotlin's own `Hue`, `listDepth`, `liveLists` here are TPModel's one copy |
| `Search/` | `search` | `normalize`, the tokenizer, `plainText`, `MatchRange` (Kotlin's `TextRange`) / `Snippet`, `IndexCore`, `SearchIndex` |
| `Placement/` | `placement` | `siblingsOf`, `placeTask`, indent / outdent targets and mutations |

Tests mirror the folders (`Tests/TPModelTests/<Folder>/<Kotlin test>Tests.swift`); `Tests/TPModelTests/Support/` holds the
fixtures (`Fixtures.kt`, `Rows.kt`, `Rebase.kt`: `tk`, `reader`, `summary`, `applying`, …), the corpus reader and a
seeded generator; `View/ViewFixtures.swift` (`views`, `mkTask`, `timedTask`, `jsonObject`, …) and
`Sidebar/SidebarFixtures.swift` (`todo(id, list, key)`, `rowsOf`, `withAdd`, `trow`, …) are the round-two ones. Kotlin's
`assertSame` on a list is `sameStorage`; its JVM-only `AndroidRegexTest` scan is, here, the scan of `Markdown.swift` for
ICU's `\s` / `\d`.

## Corpora (read where they live; a failing case fails the suite with its name)

`proto/testdata/recurrence/parse.json` (`RuleTests`), `expand.json` (`ExpandCorpusTests`), `occurrences.json`
(`OccurrencesCorpusTests`: Berlin / New York / Lord Howe / Kolkata), `proto/testdata/attachments/refs.json`
(`AttachmentRefsTests`), `proto/testdata/time-axis/cases.json` (`TimeAxisCorpusTests`, every check of every case),
`proto/testdata/app-icons/cases.json` (`AppIconsTests`, through a settings row so UNSPECIFIED
reads as Plastic; the same suite checks `apps/ios/App/Assets.xcassets` holds an icon set and a preview for every name).
`RepoRoot` walks up from `#filePath` to the directory holding `proto/testdata`. The Go
`fire_test.go` vectors are `ReminderFiresTests` (as Kotlin's `ReminderFiresTest`).

## Non-obvious facts

- **Instants are canonical microseconds.** `Instants.date(ts)` reads a Timestamp to the microsecond and
  `Instants.timestamp(of:)` writes one rounded to it; durations and shifts go through `Instants.adding` / `between`.
  So a schedule read from a row and recomputed compares equal (`sameSchedule`, keep-due `fire == existing.fireAt`), and
  "the instant just before" (`Instant.minusMillis(1)` / `minusNanos(1)`: an end at midnight closes the day before) is
  `Instants.milliBefore` / `justBefore`. A Double cannot hold a nanosecond near 2026: never subtract `1e-9`.
- **Code-unit order is UTF-8 byte order** (`SortKeys.compareCodeUnits`) where Kotlin compares UTF-16 (ids, keys, batch
  ids, exdates): equal for ASCII, which all of them are.
- **Tag order** is `String.compare(_:options:range:locale:)` with the root locale, then id (Kotlin's
  `Collator(Locale.ROOT)`, the web's `localeCompare`); an exotic name may order differently on another client. The
  links are a set: only the order of one step's mutations can differ.
- **Link buckets are by id** in both readers (Kotlin's map reader keeps map order; its store reader sorts by id), so a
  test's link order never depends on dictionary order.
- **`MapPlannerReader` batches every row that carries a batch id**, live or trashed (as Kotlin's); `StorePlannerReader`
  indexes trashed rows only (as Kotlin's, the web's).
- **`zone.identifier` is the `tz` a transition writes** (Kotlin's `zone.id`). Foundation names `UTC` "GMT": a device
  on UTC writes `GMT`, a zone the server and `Zones` accept.
- **`clampFocus(Double)` clamps before converting** (the web's order); Kotlin's `Math.round(n).toInt()` wraps a huge
  number to a negative before its clamp. The web is the reference.
- **`fitsDescription`** is `utf8.count <= 100 KiB` (Kotlin's UTF-16 pre-check never decides differently: a string's
  UTF-8 bytes are never fewer than its UTF-16 units).
- **A subtask is a series too** (ADR 0068): `Series.of`, `setRepeat` and `canNest` carry no parent check; a copy of a
  repeating subtask's occurrence is its sibling (`parentTaskId` = the series' parent, keyed after the parent's last
  subtask).
- **`Series.of` is not memoised** (Kotlin's neither): it parses the rule per call. The calendar (round two) memoises per
  revision; `ReminderFires.fireAt` re-plans per call, which the walk test pays for (≈10 s of the suite in debug).
- **Calendar placement is in epoch milliseconds** (Kotlin's): a start floors, an end ceils (`startMsOf` / `endMsOf` over
  the canonical microseconds), a day is 24 h unless a DST change falls in it (then the zone's wall clock answers). One
  `dayItems` pass serves a window (`DayItems.on(day)` splits it); `calendarSeries` parses each rule once per revision.
- **`keepUnchanged` returns `prev` itself** when every item is equal in place, so a reader's array equality stops at the
  storage check. The Kotlin's other half (a changed list keeps the unchanged items' objects) has no meaning for values.
- **The persisted view states parse `[String: StoredValue]`**, a typed JSON value (`StoredValue.object(json:)`):
  `JSONSerialization` gives `NSNumber` for booleans and numbers alike (`1 as? Bool` succeeds), which the Kotlin and the
  web never confuse. `toMap()` is `Codable` with `JSONEncoder`.
- **`Memo` and `RevisionCache` are not `Sendable`**: they live in the isolation domain of the reader they memoise.
- **`SearchIndex` is a `Sendable` value** (`IndexCore` is plain dictionaries and arrays): build it off the main actor over
  a `MapPlannerReader` snapshot, keep it in the actor that updates it, hand copies out (copy on write). Documents are
  indexed in id order on a build (UUIDv7: creation), so equal scores rank alike on every build (Kotlin's map order).
- **Search positions and widths are UTF-16 code units** (`MatchRange`, the snippet's 90 and 30, the fuzzy 4, the prefix
  weights), as on the web and Android; terms compare and prefix-match as UTF-16 units (a sorted array of them stands in
  for Kotlin's `TreeMap.tailMap`, kept in step at the end of every mutating call). Swift's `==` and `hasPrefix` on
  `String` are canonical equivalence and grapheme based: the search code never uses them on terms (`hasUnitPrefix`).
- **`normalize` lowercases with the root locale's context rules** (`lowercased(with:)`: a final `Σ` is `ς`, as JavaScript
  and Java); Swift's `lowercased()` maps scalar by scalar. ASCII skips both passes.
- **`plainText` runs ICU (`NSRegularExpression`) with JavaScript's classes spelled out**: ICU's `\s` lacks U+000B and
  U+FEFF and its `\d` takes every Unicode digit (Android's too; the web, the reference, takes ASCII). A test keeps `\s` and
  `\d` out of `Markdown.swift`. Each pattern runs only when its line holds the character it needs.
- **Budgets** (`CalendarBudgetTests`, `SearchBudgetTests`, best of a few runs, printed): a release build lays a week of
  500 tasks and 50 series out in about 0.7 ms and builds the search index of 10 000 tasks in about 60 ms, a query
  ≤ 1.2 ms (spec: 200 ms / 10 ms); a debug build beside the suite is about ten times slower, which the bounds allow.
- **A protobuf message's static `with(_:)`** shadows a free `with` inside an extension of that message: the tests' `with`
  helper is called only at file scope.
