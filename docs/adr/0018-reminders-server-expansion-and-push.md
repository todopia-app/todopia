# ADR 0018 — Reminders: the server's own expander, the queue, the user's zone, and push subscriptions

- **Status:** proposed 2026-11-17 (M5c, written by the agent from the owner's brainstorm of the same day). Decision 1,
  the storage in decision 2, the queue's shape in decision 4 and Web Push with VAPID and a `push_subscription` table in
  decision 5 follow the owner's accepted proposals; decision 3 (one user zone for all-day reminders, spec A5) was
  **confirmed by the owner** on 2026-11-17, who also approved the spec. The rest — the reminder's exact shape and
  normalization (decision 2's A1 / A2), the leases and the keep-due rule (decision 4's A12–A14), the session binding
  and the HTTP surface (decision 5's A15–A17), decision 6 — awaits the owner's review, so the status stays
  "proposed". **Built** in M5c (branch `m5c/reminders`; the [plan's as-built
  deviations](../plans/2026-11-17-m5c-reminders.md#as-built-deviations)). Amends §5.1, §5.2, §6.8, §10.1
  and §10.4 of the [foundation design](../specs/2026-11-11-foundation-design.md), [ADR 0011](0011-preferences-and-view-state.md)
  (the `timezone` seam) and the consequence of [ADR 0017](0017-repeating-tasks-and-occurrences.md) that left M5c the
  choice of `rrule-go` "or a Go port", withdrawing the `rrule-go` mapping of the [M5b spec](../specs/2026-11-17-m5b-repeat-design.md) §7.4.
- **Context:** [M5c spec](../specs/2026-11-17-m5c-reminders-design.md) §3–§9; ADR 0001 (full rows in the change log),
  ADR 0004 decision 2 (effects), ADR 0011 (preferences), ADR 0016 (batch purge), ADR 0017 (series and occurrences);
  root `AGENTS.md` invariants 1, 3, 7, 8, 9, 10.

## Context

The foundation plans reminders as a field on the task, a `reminder_queue` maintained in the apply transaction through
`sync.OnApply`, a loop in `cmd/server`, Web Push to every subscription of the user, and expanding recurrence "on the
server with `rrule-go`". Five facts make parts of that a foundation question:

1. **The calendar's occurrences are not RFC 5545's.** ADR 0017 fixed a subset with a `COUNT` relative to the current
   occurrence, a wall-clock date `UNTIL`, BY parts taken from the anchor when absent, and timed occurrences at the
   anchor's wall time in `tz` resolved like Temporal's `compatible`. `rrule-go` counts from `DTSTART`, reads a date
   `UNTIL` differently and resolves wall times through Go's `time.Date`, whose choice in a DST gap or overlap is
   unspecified. A mapping (M5b §7.4) can be made to agree on dates; nothing makes it agree by construction.
2. **An all-day task has no zone** (invariant 10: floating dates), yet "on the day at 09:00" must become one instant on
   the server.
3. **A reminder fits only its schedule kind**: minutes before a start mean nothing for a floating date, and a day plus
   a time of day means nothing as an offset from an instant — while LWW can pair a task's schedule from one device with
   its reminders from another.
4. **A push subscription is made by a browser API** in one browser, is useless on any other device, and dies with the
   browser profile or the sign-in; the sync engine's entities are user data replicated to every device with undo.
5. **A push send is network I/O of up to seconds**, while the apply transaction holds the workspace lock.

## Decision

1. **The server expands with its own Go port** of `model/recurrence` + `model/repeat` (`planner/recurrence`'s `Next` /
   `Matches` / `AddInterval` over integer civil days, `planner/series` for the series and its occurrence instants, a wall
   time resolved like Temporal's `compatible` written out over the zone's offsets). No `rrule-go`. Two shared corpora
   bind both sides: `proto/testdata/recurrence/expand.json` (dates; the server reads it from M5c) and a new
   `occurrences.json` (timed occurrence instants across DST gaps and overlaps, M5b's drift included).
2. **Reminders are a task field, relative to the start:** `repeated Reminder reminders = 24`, a `Reminder` being either
   `before_min` (timed: 0–40 320) or `DayReminder {days_before 0–28, minute 0–1439}` (all-day); at most 5, unique, in
   canonical order (earliest fire first), replaced as a whole (field-level LWW). Stored as `task.reminders jsonb`
   (`[{"before_min":15}]` / `[{"days_before":1,"minute":540}]`, refining the foundation's `[{before_min} | {at}]`).
   **`planner/task.Normalize` clears them without a schedule and drops those of the other kind** after the merge; the
   client writes the cleared or converted list explicitly wherever it clears a date or switches the kind, so undo
   restores it. Defaults live on `user_settings` (`default_reminders_timed` 10, `default_reminders_all_day` 11) and are
   written by the client into a task when it first reaches the calendar.
3. **A floating date fires on the user's zone:** `user_settings.timezone` (field 9; `""` = unknown), written by the
   client (`settings.timeZone`, `undo: false`) from the zone of a browser with notifications on — when they are turned on,
   at start and when the tab becomes visible, if it differs. Tasks never store an instant for an all-day reminder; the
   queue's `fire_at` is derived on the server and recomputed for every all-day reminder of the workspace when the
   settings row changes. Without a zone no all-day reminder is queued.
4. **The queue holds only the next fire per (task, reminder)** (`reminder_queue`, keyed by the task and the reminder's
   code, with the occurrence date, `fire_at` and a lease). `notify/queue` recomputes it in `OnApply` as a **diff** from
   the post-images of the push's changed tasks — leaving an equal row untouched, and keeping a row that is already due
   while its occurrence and instant still hold (so an unrelated edit never loses a due reminder) — and issues
   `pg_notify('tp_reminders')`, which Postgres delivers on commit only. The loop claims due rows with
   `FOR UPDATE SKIP LOCKED` **into a lease in a short transaction, sends outside any transaction, and finalizes each row
   in another short transaction only if its lease is still its own**, storing the next fire after
   `max(fire_at, now − 1 h)`. It sleeps until the next `fire_at` (at most 60 s), woken by `LISTEN`. A row more than one
   hour late is not sent; the push's TTL is what remains of that hour. Delivery is at-least-once per browser (the push
   `Topic` and the notification `tag` collapse a duplicate).
5. **Push subscriptions are session-bound device state outside the sync engine.** They are registered and revoked over
   HTTP (`GET /api/push/key`, `PUT` / `DELETE /api/push/subscription`), stored in `push_subscription` with a foreign key
   to the session `ON DELETE CASCADE` (sign-out, a password change, account deletion and session expiry remove them), an
   allow-list of push-service hosts (the server POSTs to a URL a client chose), and a `kind` column (`webpush`; `apns`,
   `fcm` later) behind a `Transport` interface per kind in `notify/device`. This does not bend invariant 3: a
   subscription is not user data, never reaches another device and has no undo — it is a session's sibling (foundation
   §5.1 already lists it as not synced), and the browser call that makes it is device I/O, an effect (ADR 0004
   decision 2). Turning notifications on or off is a command (`notifications.enable` / `disable`, effects).
6. **Protocol version 3, minimum 2.** A version-2 client only ignores reminders (it can drop them on the undo of a date
   clear, on a timed ↔ all-day drag, which the server normalizes, and on a detached copy; it applies no defaults); it
   never misreads data into a wrong notification, so ADR 0017's rule for raising the minimum does not apply.

- **Why:** occurrences are a pure function of synced fields on both sides only if both sides run the same algorithm;
  the corpora make "the same" checkable. Relative reminders of one kind keep "moving the task moves its reminders" true
  and give LWW nothing ambiguous to merge. The user's zone is the one place a floating date can become an instant without
  storing instants on tasks. A queue of next fires is small and recomputes per changed task; leases keep the network out
  of every lock the apply can wait on and make a second server process safe; `NOTIFY` is transactional, so the loop
  never wakes for a rolled-back push, and it reaches every process. Binding subscriptions to sessions reuses every way a
  sign-in ends instead of adding revocation paths.
- **Rejected:**
  - `rrule-go` with the M5b §7.4 mapping (agreement on dates by convention, on wall times not at all);
  - expanding future occurrences into queue rows for a horizon (rows per occurrence, a horizon job, churn on every edit);
  - a separate `reminder` entity (ids, trash and purge rules, link sync — for a list LWW handles as a field);
  - a per-device zone for all-day reminders (one instant per browser: queue rows per subscription) or a fixed UTC;
  - holding the queue rows locked while sending (an apply recomputing that task would wait on the push service);
  - syncing push subscriptions as an entity (they would replicate to every device and enter undo);
  - raising `MinVersion` to 3 (every additive field would force every native client to update).

## Consequences

- Foundation §10.1 drops `rrule-go`; `webpush-go` stays (pinned, wrapped by `platform/push`). §10.4 reads as decision 4.
  §5.2 "Reminders" reads as decisions 1–3. §5.1 gains the fields as built. §6.8 notes version 3.
- ADR 0011's `timezone` seam is taken (a synced preference, not undoable); the client writes it automatically from a
  notifying browser, through the same command the settings screen offers.
- Two notifying browsers in different zones flip `timezone` as the user switches between them; each flip recomputes the
  workspace's all-day rows.
- The server's occurrences equal the calendar's only with the same zone data: Go's tzdata and the browser's ICU can
  differ (Go 2026c vs Node ICU 2026a for `Africa/Casablanca` after 2026-09-20, by 1 h). The server's tzdata is kept
  current; a lagging browser draws such an occurrence where the reminder does not fire. Zone names are the web's IANA
  grammar on both sides (`planner.LoadZone`), so no name resolves on one side only.
- A reminder whose time has passed when it is computed does not fire; one already due survives unrelated edits.
- A crash between a send and its finalize resends after the lease (2 min); a transient push-service error loses that one
  notification on that one browser.
- A browser not opened for 90 days (session expiry) stops notifying until the next visit; a browser whose subscription
  rotates while closed (no `pushsubscriptionchange` handler) heals at the next start.
- Sharing will need per-member queue rows and zones (`reminder_queue` gains `user_id`); v1 sends to the workspace's
  members' subscriptions with the owner's settings.
- Native clients add a `kind` and a transport; their tokens register over the same HTTP surface with bearer sessions.
