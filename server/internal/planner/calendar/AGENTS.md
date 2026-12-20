# planner/calendar

- **What:** the pure domain rules of the external calendar rows (spec 2026-11-27 §6.1, ADR 0045): `Account`,
  `Calendar`, `Event` (one occurrence) with `ValidateAccount`, `ValidateCalendar`, `ValidateEvent`, and
  `CheckClientUpdate` (a client may change only a calendar's `Hidden` and `Color`, and the `Name` of a link's, else
  `CodeForbidden`).
- **Layer:** planner (3). **May import:** `planner`, `planner/task` (`ScheduleKind`, `Date`), the stdlib, uuid.
- **Values** are the database's strings (`Provider*`, `State*`, `Access*`, `Load*`, `Response*`, `Kind*`);
  `Hues` are the list hues. Bounds mirror migration 00033's CHECKs: titles and names 500 runes, location 1000,
  description 8192 bytes, URLs `https://` and 2048 runes, an event at most `MaxSpanDays` (400) days, a timed event's
  zone loadable (`planner.LoadZone`). Unlike a task, an event has no 14-day timed limit.
- **Tests:** one per rule (`calendar_test.go`), 100 % statements.
