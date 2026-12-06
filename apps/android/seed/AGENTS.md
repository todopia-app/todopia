# :seed

**What:** The smoke account's seeder (docs/specs/2026-11-23-android-reliability-design.md §A, `make android-smoke`): a
JVM program run on the host (`./gradlew :seed:run`) that tops the dev server's smoke account up to a dataset shaped like
the owner's (`Dataset`: ≈5 000 tasks over a list tree four deep, subtasks three deep, notes, done, won't-do and backlog
tasks, repeating series, Markdown descriptions up to ~30 000 characters, list and task covers, tags, timed and all-day
tasks within three weeks of today) and puts the scenarios' fixtures ("Smoke …", top of the Inbox) back as they were.
With `TP_SEED_DATASET=showcase` it seeds the Play store screenshots' account instead (`Showcase`): the web demo's
story — four coloured lists, a week of timed tasks from Monday with the past ones done, two all-day tasks, covers, a
note, subtasks — and the theme `TP_SEED_THEME`, the motto and a Monday week start in the settings.

**Layer:** outside the layers (`layering.gradle.kts` `testModules`): nothing depends on it; it may use the pure modules
`:core :proto :sync :auth :model`.
**May import:** the modules above, the bundled SQLite driver, OkHttp, coroutines.
**Must not import:** Android, `:commands` and up.

## Invariants

- **Idempotent, top-up only.** `Dataset.plan` is pure: it creates what is missing (generated tasks are recognised by
  their title `<phrase> <n>`, lists by name and parent, tags by name) and never touches what it finds, except the
  fixtures, which it updates field by field to their seeded state; a second plan is empty (`DatasetTest`).
  `Showcase.plan` likewise recognises its tasks by list and title; a run with another theme changes only the settings
  (`ShowcaseTest`).
- Never against the owner's data: the account and server come from `TP_SMOKE_SERVER` / `TP_SMOKE_EMAIL` /
  `TP_SMOKE_PASSWORD` (the script's dedicated server and `todopia_smoke` database).
- Every mutation keeps the server's rules (sort keys never end in `0`, no schedule on a note or a backlog task, a
  repeat only on a scheduled top-level task); a rejection fails the run.

## Non-obvious facts

- It runs on the host, not the device (unlike `:benchmark`'s `SeedTasks`): the server is local either way, the JVM
  engine is the same code, and the device then runs only the scenarios.
- `TP_SMOKE_ZONE` is the device's zone (the script reads it with `adb`): "today" and the timed tasks' instants are the
  device's day.
- The covers are a fixed Unsplash-shaped `TaskCover` (`Dataset.COVER`); the device fetches its image from
  images.unsplash.com when it has a connection and shows the colour when it has none.
