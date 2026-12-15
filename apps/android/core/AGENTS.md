# :core

**What:** fractional sort keys, `Clock`, civil-date helpers over epoch days, wall-clock and zone helpers, time
formatting. (`Ids` — UUIDv7 / UUIDv5 — is written by the sync task, A1.3, not by this one.)

**Layer:** 1 (apps/android/layering.gradle.kts).
**May import:** nothing (Kotlin stdlib, `java.time`).
**Must not import:** everything else, any `android.*` class.

## Ports

| Kotlin | Ports |
|---|---|
| `SortKeys.kt` | `web/src/lib/core/order.ts` (`isValidKey`, `keyBetween`, `compareOrder`, `evenKeys`) |
| `Dates.kt` | `web/src/lib/core/time.ts` civil helpers (`epochDayOfCivil`, `civilOfEpochDay`, `weekdayOfEpochDay`, `isoOfEpochDay`, `epochDayOfIso`, `daysInMonth`) |
| `Wall.kt` | `time.ts` `atWallTime`, `localDay`, `minuteOfDay`, `wallClock`, `isZoneName`; `server/internal/planner/series/wall.go` `AtWall`; `planner/zone.go` `IsZoneName` / `LoadZone` (`zoneOf`) |
| `TimeFormat.kt` | `time.ts` `parseTime`, `formatTime`, `formatTimeRange`, `formatHour`, `gutterHour` (the gutter's label: the period only at noon / midnight; web `Calendar.svelte` splits `formatHour` inline), `formatDay`, `formatWeekday`, `formatMonth`, `formatMonthSpan`, `localeWeekStart` |
| `Clock.kt` | the injected wall clock (no web twin) |
| `Faults.kt` | the fault seam (no web twin; reliability spec §B): `FaultReporter`, `Faults.install / report / isFatal / isolate / guard` |

Not ported: `deviceZone`, `nowInstant`, `instantOf` / `timestampOf` (Wire's `Timestamp` is already `java.time.Instant`).

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- No wall clock and no default zone or locale is read here: a `Clock`, `ZoneId` or `Locale` is a parameter.
- Epoch days are `Int`s (days since 1970-01-01), as the web's numbers; the hot paths allocate nothing.

## Non-obvious facts

- **`Faults`** is the one rule of what may be isolated, shared by every module: `isolate(area, e)` rethrows a
  `CancellationException` and a `VirtualMachineError` (`isFatal`: OOM, stack overflow, `InternalError`) and reports
  anything else (an `Error` such as `NoClassDefFoundError` from a class R8 stripped included); `guard(area, fallback)`
  is the inline try around a loader. A VM error is not reported here: rethrown, it reaches the thread's uncaught
  handler, which journals it once, as a crash. No coroutines here: a feature's handler is one line,
  `CoroutineExceptionHandler { _, e -> Faults.isolate(AREA, e); degrade() }`. Until the app installs a reporter, a
  report goes nowhere (tests install their own and `reset()`).

- Sort keys compare by UTF-16 code unit (`String.compareTo`), never a collator; `even(n)` is deterministic so two
  devices rebalancing the same set agree. No shared golden corpus exists; the tests port the web's cases.
- `atWallTime` is Temporal's "compatible": `ZonedDateTime.ofLocal(ldt, zone, null)` (a gap moves forward by its
  length, an overlap takes the earlier offset). It equals the server's `AtWall` on every case of `wall_test.go`
  (Berlin, New York, Lord Howe, Kolkata, Chatham), which the tests re-express.
- `zoneOf` applies the server's name grammar and then asks tzdata: `ZoneId.of` alone would accept `Z`, `UTC+1`, offsets.
  Its answers (a zone, or none) are cached per name for the process: `ZoneId.getAvailableZoneIds()` copies tzdata's
  ~600 names into a new set on every call, and the calendar and the reminders ask once per timed task per revision
  (500 tasks cost ~100 ms of a low-end start before the cache). tzdata does not change while the process runs.
- Formatting names (weekday, month) come from `java.time` for the `Locale`; en-US equals the web's English `Intl`
  output. The AM / PM of `formatTime` / `formatHour` is the web's English one (a localisation of it is a UI concern).
  Other locales differ from the web only because the web is English-only.
- The clock style is no locale default: an unset `time_format` is 24-hour for everyone (owner 2026-12-15), so there is
  no `localeHour12` (the web dropped it too).
