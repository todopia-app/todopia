# M5c — Reminders / Web Push Design

- **Status:** written by the agent on 2026-11-17 from the owner's brainstorm of the same day (decisions O1–O10 and
  the accepted proposals K1–K5 are binding); **every [agent] decision awaits the owner's review** (§3.3 lists each
  with its reason and its cost if wrong). **Built** 2026-11-17 on branch `m5c/reminders` (not merged yet); what
  changed while building is in the [plan's as-built deviations](../plans/2026-11-17-m5c-reminders.md#as-built-deviations),
  and this text is amended where the owner decided (R17, ADR 0019) or the build placed a chunk differently.
- **Parents:** [foundation design](2026-11-11-foundation-design.md) §2.3 (reminders on a task), §4.1 (`notify`,
  `sync.OnApply`), §5.1 (`reminders jsonb`, `user_settings.timezone`, `reminder_queue`, `push_subscription`), §5.2
  (Reminders, schedule), §6 (sync), §10.1 (`webpush-go`, `rrule-go`), §10.4 (reminders), §12.1 (budgets), §13.
  **Primary input:** the owner's brainstorm of 2026-11-17 (§3.1 here) and the
  [M5 brainstorm decisions](2026-11-16-m5-remaining-features-decisions.md) §1 (the split: M5c after M5b, because the
  server must expand recurrence). Builds on [M5b](2026-11-17-m5b-repeat-design.md) (the series, `{id, occurrence}`,
  §7.4 "M5c readiness", [ADR 0017](../adr/0017-repeating-tasks-and-occurrences.md)), [M3a](2026-11-14-m3a-calendar-grid-design.md)
  (the date panel, `user_settings`, [ADR 0011](../adr/0011-preferences-and-view-state.md)), [M5a](2026-11-16-m5a-backlog-trash-design.md)
  (backlog, trash, [ADR 0016](../adr/0016-trash-in-the-store-and-batch-purge.md)) and M1b (sessions,
  [ADR 0003](../adr/0003-identity-codes-and-local-sign-out.md)). Adds [ADR 0018](../adr/0018-reminders-server-expansion-and-push.md) (§12).
- **Milestone split (owner, M5 brainstorm §1):** M5a backlog & trash → M5b repeat → **M5c reminders** (this) → M5d
  attachments.
- **Development is local-only.** Nothing here provisions or deploys; VAPID keys for production are a deploy-time
  item (§13).

Legend: **[owner]** decided by the owner (binding); **[owner ok]** the agent's proposal accepted by the owner
(binding); **[foundation]** fixed by the foundation spec; **[agent]** decided by the agent (reason and cost in §3.3);
**[finding]** a fact checked in the code on `m5c/reminders` (`5ffd4b3`, = `main` with M5b merged).

---

## 1. Intent

A task on the calendar can remind you. In the date panel you add up to five reminders ("15 minutes before", "the
day before at 09:00"); your desktop browser shows a system notification at that time — "Stand-up · 10:00", list
"Work" — on every browser where you turned notifications on, whether a todopia tab is open or not; a click opens
todopia on that task (on that occurrence of a repeating task). Moving the task moves its reminders; completing,
trashing or unscheduling it silences them; every occurrence of a repeating task reminds you. Default reminders (one
list for timed tasks, one for all-day tasks; none unless you choose) are settings, also in `⌘K`.

**Goals**

- Reminders on scheduled tasks, relative to the start, several per task (≤ 5), synced and undoable like every task
  field [owner O2, O4, O10].
- Notifications on desktop Chrome, Safari and Firefox through Web Push, with a delivery seam for APNs / FCM [owner O1].
- The server computes exactly the occurrences the calendar draws (a Go port of `model/recurrence` + `model/repeat`,
  bound by the shared corpora) [owner ok K2] and keeps only the **next** fire per reminder [owner ok K3].
- A reminder fires within **2 s** of its time on the server (handed to the push service), and never more than **1 h**
  late on screen [owner O9] (§11.2).
- The sync apply stays within its budget (≤ 5 ms p50, foundation §12.1): the queue recomputation adds ≤ 0.5 ms p50 to a
  push that changes one task (§11.2).
- The shell stays under its budget, **160 KB gz since [ADR 0019](../adr/0019-shell-budget-160-kb.md)** (150 KB when this spec was written): **M5c target ≤ 153.0 KB, stop at 154.0** (148.07 before; was ≤ 149.0 / 149.5); every new view is lazy
  (§10).

**Non-goals (later; seams noted)**

- Phones: no PWA / home-screen install work; iPhone and Android get native apps with APNs / FCM [owner O1]. The
  `push_subscription.kind` column and the `device.Transport` interface are the seam (§5.4).
- Action buttons in the notification (Done, Snooze) [owner O6]: changing data outside the sync engine is out of scope.
- An in-app popup while the tab is open [owner O7]: the same OS notification is shown.
- Reminders for undated, backlog, done or trashed tasks [owner O2].
- Absolute reminders ("on 3 Dec at 14:00" independent of the task's date), location reminders, email reminders.
- A per-device list of notifying browsers in settings (the table keeps `user_agent` and `last_seen_at` for it).
- Reminders of tasks in shared workspaces per member (v1: one member; §5.5 names the seam).

**Anti-goals** (a failure even if it works)

- A notification for a task that is done, trashed, in the backlog or undated; one for an occurrence that was skipped,
  completed or detached (beside its copy's own).
- A reminder lost because the task was edited (title, priority) while it was due, or sent twice to one browser in
  the normal path.
- An apply transaction that waits on the network (the loop never holds a queue row lock across a push send).
- A server that fires on a different day or time than the calendar shows (two expanders that disagree).
- A notification an hour late.
- A shell over its budget (150 KB gz when written, 160 KB since ADR 0019), or M5c eating the room M5d needs.

## 2. Findings [finding]

- **F1 — `notify` is empty** (`server/internal/notify/doc.go`, `AGENTS.md`): layer 5, "may import platform,
  identity, planner, sync"; recomputation must be idempotent to run in `OnApply`.
- **F2 — `sync/engine` has the hook** (`engine.go`): `type Hook func(ctx, tx pgx.Tx, changes []Change) error`,
  `Engine.OnApply(h)`; `Apply` runs the hooks inside the transaction after the last mutation, under the per-workspace
  mutex and the `FOR UPDATE` lock on the workspace row, only when the push emitted changes; an error rolls back. A
  `Change` is `{WorkspaceID, Msg *pb.Change}` and carries the **full post-image row** (ADR 0001) for CREATE, UPDATE,
  DELETE and RESTORE. `PurgeExpiredTrash` (the worker) runs hooks too, and `sync/AGENTS.md` already says: when
  `cmd/server` registers a hook, `cmd/worker trash-purge` must register the same one.
- **F3 — `cmd/server` wires nothing for `notify`** and runs only the HTTP server; graceful shutdown closes the
  WebSockets first (`syncapi.Lifecycle`). `cmd/worker` has `migrate`, `dev-session`, `dev-age-done`, `prune`,
  `trash-purge`.
- **F4 — `planner/recurrence` only parses** (`Parse`, `String`, `Simple`); `planner/task` holds `RRule`,
  `RepeatMode`, `Exdates []Date` and `Normalize` (no schedule ⇒ no repeat, no rule ⇒ no exdates); the Go tests read
  `proto/testdata/recurrence/parse.json`, not `expand.json` (38 cases).
- **F5 — The client's expansion** is `model/recurrence.ts` (`matches`, `nextDate`, `addInterval`, integer civil
  arithmetic in `core/time`) and `model/repeat.ts` (`seriesOf`: anchor = the current occurrence's date on the series'
  wall clock, `spanDays`, `timed {startMinute, durationMs, tz}`, `exdates`, `last` from COUNT (relative, A2) or UNTIL;
  `futureOccurrences`; `occurrenceSchedule`: the current occurrence is the task's own schedule, a later one the
  anchor's wall start minute in `tz` on that day via `atWallTime` with DST `compatible`). Completion mode has no
  future occurrences (M5b A9).
- **F6 — `user_settings`** holds `week_start`, `time_format`, `default_duration_min` (proto fields 4–6); its codec
  allows those three mask paths; the server creates the row with the workspace; ADR 0011 names `timezone` a seam.
  `settings.*` commands return `{kind: "data", undo: false}` and are unavailable while the row is absent.
- **F7 — Sessions** (`session` table, `token_hash` PK, sliding 90-day expiry, no token rotation): sign-out deletes the
  row, sign-out-all and a password change delete the others, account deletion deletes all, `worker prune` deletes
  expired ones. `session.Current(ctx)` gives `{UserID, TokenHash}`.
- **F8 — Account deletion** (`identity/account.deleteAccount`) deletes each workspace's changes, applied mutations,
  task tags, tasks, tags, lists, members, the workspace, then identities, tokens, sessions and the user, in one
  transaction; `user_settings` goes by `ON DELETE CASCADE`.
- **F9 — Protocol** `Version` = `MinVersion` = 2 (`sync/protocol`); web `PROTOCOL_VERSION` 2; only the WebSocket
  `Hello` carries it (M5b C4).
- **F10 — The shell is 148.07 of 150 KB gz** (M5b as built); `task-editor` 10.91 / 12 KB, `RepeatSection` 4.61 / 5 KB,
  palette 7.78 / 8 KB. Reserve levers (M5b spec §12, unused): (1) the sidebar tree keys behind the first arrow key
  (≈ 0.3–0.5 KB), (2) `TagGroupRow` behind the Tag grouping (≈ 0.7), (3) the calendar's `Draft` behind the first
  empty-slot click (≈ 0.5), (4) the settings-only account actions (≈ 1.0), (5) the delete question's texts (≈ 0.1).
- **F11 — The date panel** (`widgets/SchedulePanel.svelte`) loads `schedule/RepeatSection.svelte` as its own chunk
  with a retrying loader in its module script and renders it under the time fields with the panel's `session`; every
  control runs a command.
- **F12 — Notices** take an action `{label, command: VoidCommandId}` (an argument-less command); the routes are
  `home` and `settings`, and the router keeps a query string for whoever reads it.
- **F13 — Every task creation goes through `task.create`** (`createTask` in `model/task.ts`), except M5b's copies
  (`model/repeat.ts` `copyOf`); every schedule change through `model/schedule.setSchedule` (+ `model/repeat` for
  occurrences, `model/backlog.intoBacklog` for the backlog).
- **F14 — Caddy** serves `/app/*` with `Cache-Control: no-cache` and `try_files {path} /app/index.html`; the CSP is
  `default-src 'self'` (a same-origin service worker is allowed). The e2e harness starts the server with
  `TP_MAIL_CAPTURE_FILE` (a JSON line per mail).
- **F15 — `SherClockHolmes/webpush-go`** (checked on GitHub 2026-11-17): MIT licence; commits on 2025-11-08 (a race
  fix, VAPID expiration) and 2026-04-22 (the `AuthScheme` option); dependencies `golang-jwt/jwt/v5` and
  `golang.org/x/crypto`; `aes128gcm` only (RFC 8291), VAPID (RFC 8292), `TTL`, `Urgency`, `Topic`,
  `SendNotificationWithContext`, `GenerateVAPIDKeys`. Small, maintained, enough.

## 3. Decisions

### 3.1 The owner's decisions [owner] (brainstorm 2026-11-17, binding)

| # | Decision |
|---|---|
| O1 | **Web only, desktop browsers** (Chrome, Safari, Firefox on a computer). No PWA / home-screen work; `notify`'s delivery leaves a seam for APNs / FCM next to Web Push. Amended 2026-12-16 (ADR 0079): the web app is an installable PWA (a manifest, no fetch handler, no caching); reminders' scope is unchanged. |
| O2 | **Reminders only for tasks on the calendar** (timed or all-day). Undated, backlog, done and trashed tasks never fire. Clearing a task's date clears its reminders (server `Normalize`; the client's builders write it explicitly so undo restores it). |
| O3 | **Default reminders are a user setting, default "no reminder"**, applied when a task is created (the client writes them into the CREATE). Accepted proposal: **two defaults**, one for timed tasks, one for all-day tasks. |
| O4 | **Several reminders per task, at most 5.** Timed: minutes before the start (0 = at the start). All-day: a day offset and a time of day. Relative to the start: moving the task moves them. |
| O5 | **Repeating tasks:** every occurrence (due mode); completion mode: only the current occurrence. |
| O6 | **The notification:** title and time ("Stand-up · 10:00") plus the list's name; a click opens todopia on that task (the editor; a repeating task's occurrence). **No action buttons.** |
| O7 | **With the app's tab open: the same OS notification**, no in-app popup. |
| O8 | **Browser permission** is asked when the user first sets a reminder or a default reminder (a user gesture); denied → a quiet note by the reminders ("Notifications are off in this browser"). |
| O9 | **Every browser the user enabled** gets it. **More than 1 hour late → not shown** (push TTL / drop). |
| O10 | **UI:** reminders in the date panel under the time and the repeat section (lazy, like `RepeatSection`); default reminders in settings and in `⌘K`. Reminders live on the task, sync like everything else and are undoable. |

### 3.2 Accepted proposals [owner ok] (the "how")

| # | Decision | Where |
|---|---|---|
| K1 | **Storage: a field on the task**, a repeated proto message (additive), LWW on the whole list like `exdates`; not a separate entity. Foundation §5.1's `reminders jsonb [{before_min} \| {at}]` is refined to `{before_min} \| {days_before, minute}` (A1). | §5.1 |
| K2 | **The server expands with a Go port** of `nextDate` / the series stepping (integer civil arithmetic, no `rrule-go`), tested on `proto/testdata/recurrence/expand.json`, so its occurrences match the calendar's. Amends foundation §10.4 / §5.2 → ADR 0018. | §5.2 |
| K3 | **Queue: only the next fire per (task, reminder)**, recomputed for changed tasks inside the apply transaction (`sync.OnApply`, registered by `cmd/server`); the loop claims due rows (`FOR UPDATE SKIP LOCKED`), sends, then stores that reminder's next fire; it sleeps until the next `fire_at`, woken early by inserts. | §5.5, §5.6 |
| K4 | **Delivery:** a small Go Web Push library (`webpush-go`, F15), VAPID keys from server config (never committed; a dev path to generate them), a `push_subscription` table, stale subscriptions (404 / 410) deleted. | §5.4, §5.7 |
| K5 | **Service worker: hand-written**, only `push` and `notificationclick` (focus an open todopia tab or open one, routed to the task / occurrence); no offline caching. | §7.1 |

### 3.3 Agent decisions [agent]

Each is referenced from the section that uses it.

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | **The reminder's shape:** `Reminder {oneof kind {uint32 before_min; DayReminder day}}`, `DayReminder {days_before, minute}`. Timed `before_min` 0–40 320 (28 days); all-day `days_before` 0–28, `minute` 0–1 439. At most 5 per task, **unique, in canonical order** (earliest fire first: timed by `before_min` descending; all-day by `days_before` descending, then `minute` ascending); the server refuses anything else (`INVALID`), as it refuses unsorted exdates | O4's two kinds without an ambiguous zero (a flat `{before_min, days_before, minute}` cannot tell "at the start" from "on the day at 00:00"); one string per list, so LWW on the whole list and equality are trivial | A reminder further ahead than 28 days needs a bound raised (additive: the validator loosens) |
| A2 | **A reminder fits its schedule kind.** `planner/task.Normalize` drops reminders of the other kind (and all of them without a schedule, O2). On a kind change (timed ↔ all-day: the All day switch, a drag between grid and header) the client's builder writes the new kind's list explicitly: the user's default for that kind, or — when that default is empty — one basic reminder (timed "at the start", all-day "on the day at 09:00"); none when the task had none | A timed offset means nothing for a floating date; converting "15 min before" into a clock time needs a start time the all-day task lacks; keeping the user reminded is the point of having set one | Concurrent edits (a kind change on one device, a reminder edit of the old kind on another, arriving later) leave the task without reminders; a converted reminder may not be what the user would pick (one click to change; undoable) |
| A3 | **Defaults apply when a task first lands on the calendar:** in its CREATE when it is created with a schedule (O3), **and** when a task without reminders goes from no schedule to a schedule (a drop from the sidebar, the date panel, `⌘K` "Date: Today", leaving the backlog by a date). Moving a scheduled task never adds defaults | Most tasks are created undated in a list and scheduled later; "reminders only for tasks on the calendar" (O2) plus "defaults for new tasks" (O3) reads as "a task gets the default when it reaches the calendar"; TickTick does the same | A user who removed every reminder of a task and later unschedules and reschedules it gets the default back (visible in the panel, undoable). **Confirmed by the owner** (§15) |
| A4 | **Default reminders: two lists on `user_settings`** (`default_reminders_timed`, `default_reminders_all_day`, each as A1, ≤ 5), edited in settings with the same editor as a task's; `⌘K` offers single-reminder presets and "None" per kind | O3's two defaults; one editor for both places; a list costs nothing over a single value on the wire | A palette preset replaces a multi-reminder default with one reminder (the settings screen shows the list) |
| A5 | **The clock of an all-day reminder is the user's time zone**, `user_settings.timezone` (the foundation §5.1 / ADR 0011 seam, proto field 9): an IANA name or `""` (unknown). It is written by `settings.timeZone` (`undo: false`), which a device **with notifications on** runs by itself with its own zone when they are turned on, at start and when the tab becomes visible, if the zone differs; the settings screen shows it and offers "Use this device's zone". `""` → all-day reminders are not queued (no device notifies anyway). A zone change recomputes every all-day reminder of the workspace | A floating date has no zone, and the server must pick one instant; the zone of the device that shows the notification is the right one, and the last active notifying device is the best guess for where the user is; a synced preference is the place the foundation reserved, and native clients will write it the same way. Timed reminders never need it (instants) | Two notifying browsers in different zones flip the setting as the user switches between them (each flip recomputes the all-day rows; harmless); an all-day reminder fires at 09:00 of the last active device's zone on every device. **Confirmed by the owner** (§15) |
| A6 | **A reminder whose time has passed when it is set does not fire.** The apply recomputation looks only for fires strictly after now; a row that is already due keeps its place across unrelated edits (the keep-due rule, §5.5), so editing a title at 09:59:59 never loses the 10:00 reminder | Firing at once for a task created at 10:00 for 10:05 with "15 min before" would be noise; TickTick does not fire either | An offline edit that comes due before it reaches the server is not shown (desktop browsers are rarely offline). **Confirmed by the owner** (§15) |
| A7 | **Late delivery:** the loop sends a due row only while `now ≤ fire_at + 1 h` (later rows are skipped and rescheduled); the push carries `TTL = fire_at + 1 h − now` (at least 60 s, as the push services round down) and `Urgency: high`; the service worker shows every push it gets (a silent push is penalized by Chrome) | O9: the push service drops what it cannot deliver in time; the server never sends what is already too late | A browser that comes online at 1 h − 1 s shows the notification right before it would have expired (correct by O9) |
| A8 | **What happens to reminders** (all by the apply recomputation from the task's post-image, §5.5): completed → none (a series: the next occurrence's); reopened → the future fires only (A6); moved / resized → recomputed from the new start; repeat set / changed / cleared → recomputed; skipped / exdated occurrence → never fires; trashed → none; restored → the future fires; purged → rows gone (FK cascade); into the backlog or undated → the list cleared (O2, written explicitly, A5 of M5b's kind); list trashed → its tasks' changes clear them; account deleted → cascades | One rule — "the queue is a pure function of the task, the user's zone and now" — instead of per-event code paths | None noted |
| A9 | **Copies (ADR 0017):** a completed occurrence's done copy carries **no** reminders (done never fires, O2); a **detached** copy (a moved occurrence, "Edit this occurrence separately") **keeps the series' reminders** (A2's conversion when the drag changes its kind) | A detached occurrence is still that occurrence, which the user wanted reminding of; the series' exdate stops the series' own fire for that date, so nothing doubles | A user who detaches to get rid of one occurrence's reminder must remove it on the copy |
| A10 | **Subtasks may have reminders** when they are scheduled (M5b A36 lets subtasks have dates) | Nothing in O2 excludes them; a dated subtask is on the calendar | None noted |
| A11 | **Queue rows:** key `(task_id, reminder)` where `reminder` is the reminder's code (`b15` = 15 min before, `d1m540` = the day before at 09:00; unique per task by A1); `occurrence date` (the occurrence's date on the series' wall clock, the start date for a plain task), `fire_at`, a lease `claim uuid` + `claimed_until`, `workspace_id` | Reminders have no ids; the code is stable while the reminder is unchanged and changes when it does; the lease lets the loop send outside any transaction (§5.6) | None noted |
| A12 | **Recomputation is a diff**: one `SELECT … FOR UPDATE` of the changed tasks' rows, the desired rows from each post-image (`planner/series.Desired`), then deletes, inserts and updates of only what differs; an unchanged row is left untouched (its lease too); `pg_notify('tp_reminders', '')` when a row was inserted or its `fire_at` changed | Keeps the apply cheap (one statement when nothing has reminders), never steals a lease, and the notification is transactional (delivered on commit, dropped on rollback) | None noted |
| A13 | **The loop leases instead of locking across the send:** a short transaction claims ≤ 100 due rows (`FOR UPDATE SKIP LOCKED`, lease 2 min); sends happen outside any transaction (8 at a time, 10 s timeout each); a second short transaction per row re-locks it, checks the claim, and stores the next fire after `max(fire_at, now − 1 h)` (or deletes the row). Wake-ups: `LISTEN tp_reminders` on a dedicated connection, else a timer at the next `fire_at`, capped at 60 s | A send can take a second; holding a queue row lock that long would stall an apply recomputing the same task (which holds the workspace lock); SKIP LOCKED + leases also make two server processes safe | One extra pool connection; at-least-once (A14) |
| A14 | **At-least-once per browser, no retry:** a crash between send and finalize lets the lease expire and the row is sent again; the push `Topic` (a hash of task + reminder) and the notification `tag` (task + occurrence) make the browser replace rather than stack the duplicate. A send that fails (network, 429, 5xx) is logged and not retried; the reminder still moves on | Exactly-once across a network is not available; a stuck retry loop on one dead browser must not delay the others | A transient push-service error loses that one notification on that one browser |
| A15 | **A push subscription is bound to the session that registered it** (`session_hash` FK `ON DELETE CASCADE`): sign-out, sign-out-all, a password change (other sessions), account deletion and session expiry remove it with no extra code. The client keeps the browser's subscription on sign-out and re-registers it at the next start **for the same user** (a per-device marker `tp.push = {userId}`); another user never inherits it | The session is exactly "this browser, signed in as this user"; the cascades cover every way a session ends (F7, F8) | A browser not opened for 90 days (session expiry) stops notifying until the next visit |
| A16 | **Subscriptions are registered over HTTP, not sync:** `GET /api/push/key`, `PUT /api/push/subscription`, `DELETE /api/push/subscription` (JSON, session required, the Origin check of `authapi`, a per-user rate limit, at most 20 per user — the least recently seen goes) | A subscription is device state like a session (foundation §5.1 lists `push_subscription` as not synced): it must never reach another device, has no undo, and the browser API that makes it is async device I/O; invariant 3 is about user data (ADR 0004 decision 2) | A second write path for the server, small and outside the change log |
| A17 | **Push endpoints are allow-listed:** `https`, default port, no userinfo, host one of `fcm.googleapis.com` (Chrome, Brave, Opera), `updates.push.services.mozilla.com` (Firefox), `web.push.apple.com` (Safari), `*.notify.windows.com` (Edge); ≤ 1 024 bytes; keys a 65-byte P-256 point and a 16-byte secret (base64url) | The server POSTs to a URL a client chose: without a list it is an SSRF hole into the host's network | A browser with another push service cannot turn notifications on (the note says so); a new service is one line |
| A18 | **Upsert by endpoint:** the same endpoint re-registered (a later start, another user on the same browser profile) updates its user, session, keys and `last_seen_at` | One browser = one endpoint = one row; a profile used by two accounts notifies only the one signed in | None noted |
| A19 | **Unusable subscriptions are deleted:** 404 and 410 (gone), and 400 / 403 that the push service returns for a VAPID mismatch; the client re-subscribes at its next start when the server's key differs from its subscription's `applicationServerKey` | Rotating the VAPID keys then heals itself; a dead row would cost a request per reminder forever | None noted |
| A20 | **The payload is data, the service worker formats it:** JSON `{v: 1, task, occ, title, list, kind, start, clock, fireAt}` (§5.7); the worker writes "Stand-up · 10:00" in the **device's** zone and locale (`clock` from `time_format`: 24h / 12h / locale), **preceded by "Tomorrow" or "Mon 23 Nov" when the start is not today on the device** ("Stand-up · Tomorrow 10:00"; **[owner] 2026-11-17 (plan R17)**: a "1 day before" reminder must not read as today), "Stand-up · Today" / "· Tomorrow" / "· Mon 23 Nov" for an all-day task, the list name as the body, `tag = task:<id>:<occ>`, `renotify: true`, the app icon | The device knows its zone and locale, the server does not; the calendar formats on the device the same way | A title is cut at 200 characters in the payload (the push limit: 3 993 bytes of JSON as built, `push.MaxPayload`, since the library pads into one 4 096-byte record) |
| A21 | **A click opens the full editor:** the worker closes the notification, focuses an open `/app/` window and posts `{type: "tp.openTask", id, occurrence}`, else opens `/app/?task=<id>&occ=<date>`; `app` runs the internal effect `task.reveal {id, occurrence?}`: back to the home route, the calendar scrolled to the occurrence's day (`CalendarView.scrollTo({day})`), the **full** editor on that task / occurrence (a stale occurrence is dropped by the M5b guard; a missing task → notice "This task is no longer here") | The compact popover needs a card on screen to anchor to, which a notification click cannot promise; the scroll leaves the task visible behind the dialog | One more internal command; the editor is the full one even on a wide screen |
| A22 | **The service worker is `src/sw/sw.ts`, built as one classic script `/app/sw.js`** (scope `/app/`) by a small Vite plugin (Rolldown's API, IIFE, no runtime imports; served in dev and preview, emitted on build); a standalone root under `src/` that imports nothing from `src/lib` or `src/app` (a dependency-cruiser rule) and that nothing imports; `skipWaiting` + `clients.claim()`; no `fetch` handler, no caching | TypeScript and unit tests for the two handlers; a stable URL for the registration; a classic script works in every target browser (module workers are not everywhere yet) | A build step of our own (≈ 30 lines in `vite.config.ts`) |
| A23 | **The permission prompt** comes from the same click that adds a task's or a default's first reminder: the reminders editor runs `notifications.enable` right after the data command when the permission is `default` (the browser needs the gesture). A default set from `⌘K` shows a notice "Default reminder set · Turn on notifications" whose action runs `notifications.enable` (a notice action is a click). Denied → the quiet note (O8); unsupported → "This browser can't show notifications" | O8 says "when the user first sets a reminder"; the palette runs one command, so its gesture is the notice's button | A user who sets a default from `⌘K` and ignores the notice has no prompt until the reminders section or settings |
| A24 | **`notifications.enable` / `notifications.disable` are effect commands** (ADR 0004 decision 2: server calls by nature, never user data) through a model controller `ctx.notifications` (state: supported, permission, on) and `lib/push` (the browser APIs and the HTTP client), loaded as a lazy `push` chunk | "Every user action is a command" holds for turning notifications on; effects reach the network only through a controller, as `account` does | One more context member and one more web layer directory |
| A25 | **Protocol version 3, minimum 2:** a version-2 client still connects | ADR 0017 §7's rule: bump the minimum when an old client would *misread* data and act wrongly. A v2 client only ignores reminders: it can drop a task's reminders on the undo of a date clear or on a timed ↔ all-day drag (the server normalizes, A2), its detached copies carry none, and it applies no defaults — degraded, never a wrong notification | A stale tab can silently drop reminders on those three paths until it reloads |
| A26 | **The reminders section** of the date panel (lazy chunk `RemindersSection`, under the repeat section): one chip per reminder with × ("15 min before", "The day before · 09:00"), "+ Add reminder" (a menu of the kind's presets and "Custom…"), the series line ("Reminds you of every occurrence" / "… of the current occurrence"; **[controller, builder check]** edited from an upcoming occurrence's editor, reminders change the series, never detach the occurrence: a field edit, M5b A15; `task.setReminders` takes no occurrence), the done line ("Completed tasks don't remind you"), the permission note; the editor's date chip gets a bell icon and ", N reminders" in its name. **No bell on calendar cards or sidebar rows** in M5c | O10; the shell has no room for per-card marks (F10) and the panel shows them where they are edited | A user cannot see at a glance which cards will remind; a later lever-funded addition |
| A27 | **`task.setReminders {id, reminders, session?}`** (data; one UPDATE masking `reminders`; coalesce `remind:<id>:<session>` within one date-panel session); **no palette variants** for a task's reminders in M5c | O10 puts task reminders in the date panel and defaults in `⌘K`; palette rows for every preset on every task subject would grow the palette chunk (7.78 / 8 KB) | Setting a task's reminder needs the date panel |
| A28 | **A schedule step that also writes reminders** (a first date, A3; a kind change, A2) masks `reminders` too, so ADR 0008's footprint check makes it a separate undo step when the panel session's first step did not mask them (as M5b's C8) | Reminders are written only when the rule says so; masking them on every date change would rewrite their LWW on each | Two `⌘Z` for a session that moved a date and then switched All day |
| A29 | **VAPID configuration:** `TP_VAPID_PUBLIC_KEY`, `TP_VAPID_PRIVATE_KEY` (base64url, P-256), `TP_VAPID_SUBJECT` (`mailto:` or `https:`; Apple refuses a `localhost` subject); required when `TP_ENV=prod`; in dev all three empty = push off (`/api/push/key` answers 404 `push_disabled`, the client says "Notifications aren't set up on this server"); `worker vapid-keys` prints a fresh pair for `server/.env.local` (gitignored, loaded by air) | Secrets never in the repo; a dev without keys still runs | None noted |
| A30 | **`webpush-go`** (F15), pinned in `go.mod` at the newest tag that contains the 2026-04-22 commit (else that commit's pseudo-version), wrapped by `platform/push`; nothing else imports it | Maintained, MIT, two small dependencies, the headers we need; an own RFC 8291 implementation is ≈ 250 lines of crypto to own | If it is abandoned, `platform/push` is the only place to replace (by our own RFC 8291 code) |
| A31 | **Who gets a workspace's reminders:** the push subscriptions of the workspace's members (v1: its one owner); the zone and the clock are the owner's `user_settings` | v1 has one member (foundation D9) | Sharing must move to per-member queue rows and settings (the seam: `reminder_queue` gains a `user_id`) |
| A32 | **The loop runs in `cmd/server`** (one goroutine, stopped on shutdown after in-flight sends, ≤ the existing 10 s grace); it is safe to run in several processes (SKIP LOCKED, leases, LISTEN in each); `worker trash-purge` registers the same `OnApply` hook (F2) | Foundation §3 / §4 (the server holds the loop); a second instance needs nothing new here (the hub stays its limit, ADR 0002) | None noted |
| A33 | **The server's wall time resolves like Temporal's `compatible`** (`planner/series.AtWall`: a time in a spring-forward gap moves forward by the gap, an ambiguous one takes the earlier instant), written explicitly over the zone's offsets before and after, never left to `time.Date` (whose choice in a gap or an overlap is unspecified) | The calendar uses `atWallTime(…, "compatible")` (F5); both sides must agree on every occurrence's instant | None noted |
| A34 | **A second shared corpus, `proto/testdata/recurrence/occurrences.json`:** timed series (zones incl. `Europe/Berlin`, `America/New_York`, `Australia/Lord_Howe`, `Asia/Kolkata`) → occurrence start and end instants across DST gaps and overlaps (M5b C5's drift included); the web tests `occurrenceSchedule` and Go `planner/series` against it; Go also reads `expand.json` | `expand.json` binds dates only; the instants of timed occurrences are where two implementations can drift (M5b A30 foresaw a time-zone extension) | None noted |
| A35 | **Sign-out keeps, account deletion and "Turn off" drop the browser subscription:** sign-out leaves it (the server row went with the session, A15); deleting the account and `notifications.disable` call `unsubscribe()`, and `disable` unregisters the worker | Re-sign-in of the same user restores notifications with no prompt; a deleted account leaves nothing behind | None noted |
| A36 | **`pushsubscriptionchange` is not handled** (K5: two handlers); the app re-registers its subscription at every start, so a rotated subscription heals at the next visit | The owner's two-handler worker; Chrome rarely rotates; the start-up PUT is one small request off the UI path | A browser whose subscription rotates while no tab is open misses notifications until its next visit |
| A37 | **The shell plan:** Task 1 applies reserve levers (1)–(3) (≈ 1.5–1.7 KB) **before** any M5c code; new shell code is ≈ 1.4 KB (≈ 2.0 if it runs over as M5a's estimates did); the reminders editor, the push client and the settings section are lazy; target ≤ 149.0 KB, stop at 149.5 (§10) | F10: 1.93 KB of headroom would not hold M5c's commands, model and app wiring; M5d needs room too | Three small refactors of M4–M5b code before the feature |
| A38 | **e2e without a real push service:** the test context grants the permission, an init script stubs `PushManager.prototype.subscribe` with a fixed allow-listed endpoint and real-format keys, the server runs a **capture transport** (`TP_PUSH_CAPTURE_FILE`, a JSON line per send, like `TP_MAIL_CAPTURE_FILE`) and `worker dev-reminders-due --task <id>` makes a task's rows due now; the test reads the captured payload, delivers it to the real worker through CDP `ServiceWorker.deliverPushMessage` and reads `registration.getNotifications()`; the click is tested through its URL path and the handler's unit tests. A real push in Chrome, Safari and Firefox is the owner's check (§16) | Playwright's Chromium has no working push service offline; CDP can deliver a push to a real worker; WebKit and Firefox cannot | The browser's own push path (subscribe, the push service, the OS banner) is covered only by the owner's manual check |
| A39 | **One timezone write path:** `settings.timeZone {zone}` (data, `undo: false`, valid IANA name the server accepts; title "Reminder time zone: <zone>"; palette variant only for the device's zone when it differs) | ADR 0011: a setting that is not a command does not exist; the automatic write and the settings button are the same step | None noted |
| A40 | **The notifying-browser marker is per device** (`localStorage` `tp.push`, `{userId}`), not synced | Which browsers notify is device state (A16) | Clearing site data turns notifications off for that browser until turned on again |

## 4. Data model

### 4.1 The reminder (A1, A2)

| Kind | Fields | Fires at | Code |
|---|---|---|---|
| Timed | `before_min` 0–40 320 | the occurrence's start instant − `before_min` minutes | `b<before_min>` |
| All-day | `days_before` 0–28, `minute` 0–1 439 | civil day (occurrence start date − `days_before`) at `minute`, in `user_settings.timezone`, DST `compatible` (A33) | `d<days_before>m<minute>` |

- A multi-day task or a timed task crossing midnight reminds relative to its **start**.
- Canonical order (A1): timed by `before_min` descending; all-day by `days_before` descending then `minute` ascending.
  Unique. At most 5. A reminder of the other kind than the schedule is dropped by `Normalize` (A2); no schedule ⇒ no
  reminders (O2).
- **Labels** (client, `model/reminders.ts`): timed `At start`, `5 min before`, `1 h before`, `1 h 30 min before`,
  `1 day before`, `2 days 3 h before`; all-day `On the day · 09:00`, `The day before · 09:00`, `2 days before · 09:00`,
  `1 week before · 09:00` (7 days), times in the user's clock (`preferences().hour12`).
- **Presets** (the "+ Add reminder" menu and the palette's defaults): timed — At start, 5, 10, 15, 30 min, 1 h, 2 h,
  1 day before; all-day — On the day at 09:00, The day before at 09:00, 2 days before at 09:00, 1 week before at 09:00.

### 4.2 Occurrences on the server (K2, A33, A34)

The server's series is the client's (ADR 0017): anchor = the current occurrence's date on the series' wall clock (the
floating start date, or the start's local date in `tz`); `spanDays`; timed `{startMinute, duration, tz}`; `exdates`;
`last` from COUNT (relative: the anchor plus COUNT − 1 rule dates, exdated ones counting) or UNTIL (a wall-clock
date, inclusive). Due mode: the occurrences are the anchor and every rule date after it (`nextDate` stepping), minus
exdates, up to `last`. Completion mode: the anchor only (O5). The current occurrence's schedule is the task's own;
a later one starts at the anchor's wall start minute in `tz` on its date (A33) and lasts the anchor's duration (an
all-day one keeps `spanDays`). M5b C5's DST drift follows: only the current occurrence is stored.

### 4.3 The next fire (A6, A7, A11, A12)

Pure functions of `planner/series` (§5.2):

- `FireAt(s, day, r, zone)` — the fire instant of reminder `r` for the occurrence on `day` (§4.1); none for an all-day
  reminder without a zone.
- `NextFire(t, r, zone, after)` — the first `(occurrence, fire_at)` with `fire_at > after` among the task's
  occurrences; none when the task is not eligible (trashed, done, no schedule) or nothing is left. A plain task has
  one occurrence (its start date: the floating date, or the start's date in `tz`). For a due-mode series the search
  starts at the occurrence on or after the wall-clock day of `after` minus the reminder's reach (`days_before`, or
  `⌈before_min / 1440⌉`) minus 1, since `fire_at` grows with the occurrence date for a fixed reminder; it ends at
  `last` or after `nextDate`'s 1 000-period cap.
- `Desired(t, zone, now, existing)` — for each reminder `r` of `t`: **keep-due** — if `existing[code(r)]` has
  `fire_at ≤ now`, its occurrence is still an occurrence of `t` and `FireAt(t, occurrence, r, zone)` equals its
  `fire_at`, keep it as it is (due or being sent); otherwise `NextFire(t, r, zone, now)`. Rows of reminders `t` no
  longer has are not desired.

## 5. Server

### 5.1 Proto (additive, invariant 9; K1, A1, A5, A4)

```proto
// entities.proto

// Reminder is one reminder of a scheduled task, relative to its start (M5c, ADR 0018). Exactly one
// arm is set, the one of the task's schedule kind.
message Reminder {
  oneof kind {
    // Timed tasks: minutes before the start, 0 (at the start) to 40320 (28 days).
    uint32 before_min = 1;
    // All-day tasks.
    DayReminder day = 2;
  }
}

// DayReminder fires `days_before` days before an all-day task's start date (0 = on the day, up to 28)
// at `minute` of that day (0-1439), on the user's clock (UserSettings.timezone).
message DayReminder {
  uint32 days_before = 1;
  uint32 minute = 2;
}

message Task {
  // … fields 1–23 unchanged …
  // At most 5, unique, earliest fire first, all of the schedule's kind; none without a schedule.
  repeated Reminder reminders = 24;
}

message UserSettings {
  // … fields 1–8 unchanged …
  // IANA zone of the user's clock for all-day reminders; "" = unknown (M5c A5).
  string timezone = 9;
  // Reminders a task gets when it reaches the calendar (M5c A3, A4); each list as Task.reminders.
  repeated Reminder default_reminders_timed = 10;
  repeated Reminder default_reminders_all_day = 11;
}
```

- Mask paths: task `reminders` (replaces the list); settings `timezone`, `default_reminders_timed`,
  `default_reminders_all_day` (each replaces its value). `buf lint` (the oneof name `kind` avoids Kotlin's `when`) and
  `buf breaking` pass.
- `sync/protocol.Version` = 3, `MinVersion` stays 2; web `PROTOCOL_VERSION` = 3 (A25).
- No snapshot-shape change: rows cached before M5c decode with no reminders and no zone, which is what the server holds.

### 5.2 Planner

- **`planner/recurrence`** gains the expansion, a port of `model/recurrence.ts` line for line: `type Day int32` (epoch
  day), `DayOf(y, m, d) Day`, `(Day) Civil() (y, m, d int)`, `(Day) Weekday() Weekday` (integer civil arithmetic as
  `core/time`'s `daysFromCivil` / `civilFromDays`), `(Rule) Matches(anchor, d Day) bool`, `(Rule) Next(anchor, after
  Day) (Day, bool)` (period stepping, the 1 000-period cap, UNTIL applied), `(Rule) AddInterval(d Day) Day`. Tests:
  every `expand.json` case (`future`, `next`, `addInterval`), the civil helpers against `time.Date` for ±100 000 days.
- **`planner/reminder`** (new, pure): `type Kind uint8` (`Timed`, `AllDay`), `type Reminder struct {Kind; BeforeMin,
  DaysBefore, Minute int}`, `(Reminder) Code() string`, `Less(a, b) bool` (the canonical order), `Validate(list
  []Reminder) *planner.Error` (≤ 5, one kind, bounds, strictly in canonical order), `ForKind(list, kind) []Reminder`
  (A2's filter). Imports only `planner`.
- **`planner/task`**: `Task.Reminders []reminder.Reminder`. `Normalize`, after the repeat rules: no schedule →
  `Reminders = nil`; else drop the reminders whose kind is not the schedule's (A2). `validateFields`:
  `reminder.Validate` (`INVALID` "reminders: …").
- **`planner/settings`**: `Settings.Timezone string`, `DefaultTimed`, `DefaultAllDay []reminder.Reminder`;
  `Validate`: the zone `""` or a name `time.LoadLocation` knows (not `Local`), each default list valid and of its kind.
- **`planner/series`** (new, pure; imports `task`, `recurrence`, `reminder`):

```go
// Series is a repeating task's expansion state (ADR 0017), the server's twin of model/repeat's Series.
type Series struct {
	Rule     recurrence.Rule
	Mode     task.RepeatMode
	Anchor   recurrence.Day // the current occurrence, on the series' wall clock
	SpanDays int
	Timed    *Wall // nil for an all-day series
	Exdates  map[recurrence.Day]bool
	Last     *recurrence.Day // from COUNT (relative) or UNTIL; nil = no end
}
type Wall struct {
	StartMinute int
	Duration    time.Duration
	Loc         *time.Location
}
// Of is the task's series: live, not done, scheduled, top-level, with a rule the parser accepts (and a
// simple one in completion mode); false otherwise (a plain task).
func Of(t task.Task) (Series, bool)
// IsOccurrence reports whether d is an occurrence: the anchor, or (due mode) a later rule date, not an exdate, within Last.
func (s Series) IsOccurrence(d recurrence.Day) bool
// Start is the start instant (timed) or date (all-day) of the occurrence on d; the anchor's is the task's own.
func (s Series) Start(t task.Task, d recurrence.Day) Start
// AtWall resolves a wall time like Temporal's "compatible" (A33).
func AtWall(d recurrence.Day, minute int, loc *time.Location) time.Time

type Entry struct {
	Code       string
	Occurrence recurrence.Day
	FireAt     time.Time
}
func FireAt(t task.Task, d recurrence.Day, r reminder.Reminder, zone *time.Location) (time.Time, bool)
func NextFire(t task.Task, r reminder.Reminder, zone *time.Location, after time.Time) (Entry, bool)
func Desired(t task.Task, zone *time.Location, now time.Time, existing map[string]Entry) []Entry
```

  Tests: `occurrences.json` (A34) and `expand.json` through `Of` + the occurrence walk; `NextFire` tables (plain timed /
  all-day, multi-day, a due series with exdates and COUNT, completion mode = the anchor only, an overdue current
  occurrence, an all-day reminder without a zone, the Berlin gap and overlap for timed and all-day reminders,
  `days_before` 28 across a year end); `Desired`'s keep-due rule (a due row kept across a title change, replaced after
  a move, dropped when its occurrence was exdated or the task completed).

### 5.3 Sync codecs

- **Task codec** (`sync/entity/task.go`): `taskMask.allowed` gains `reminders`; `Merge` converts the pb list (a
  `Reminder` with no arm set → `INVALID`); `taskFromDB` / insert / update / the pb conversion carry it (jsonb ↔
  `[]reminder.Reminder`, JSON `[{"before_min":15}]` / `[{"days_before":1,"minute":540}]`); `platform/db/queries/task.sql`
  gains the column; `make gen`.
- **Settings codec** (`sync/entity/user_settings.go`): `allowed` gains the three paths; the row carries them;
  `queries/user_settings.sql`.
- `commands/invert.ts`' `TASK_CREATE_FIELDS` gains `reminders` (web, §6.1).

### 5.4 Migrations

`00012_reminders.sql` (expand only):

```sql
-- +goose Up
-- Reminders on tasks (M5c, ADR 0018): relative to the start, at most 5, of the schedule's kind
-- (planner/task validates the shape; the constraint is the backstop for "none without a schedule").
ALTER TABLE task
    ADD COLUMN reminders jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(reminders) = 'array' AND jsonb_array_length(reminders) <= 5),
    ADD CONSTRAINT task_reminder_invariants CHECK (schedule_kind <> 'none' OR reminders = '[]'::jsonb);
-- A zone change recomputes the workspace's all-day reminders (A5).
CREATE INDEX task_all_day_reminders_idx ON task (workspace_id)
    WHERE schedule_kind = 'all_day' AND reminders <> '[]'::jsonb AND deleted_at IS NULL;

ALTER TABLE user_settings
    ADD COLUMN timezone text NOT NULL DEFAULT '',
    ADD COLUMN default_reminders_timed jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(default_reminders_timed) = 'array' AND jsonb_array_length(default_reminders_timed) <= 5),
    ADD COLUMN default_reminders_all_day jsonb NOT NULL DEFAULT '[]'
        CHECK (jsonb_typeof(default_reminders_all_day) = 'array' AND jsonb_array_length(default_reminders_all_day) <= 5);

-- The next fire of each reminder (K3, A11). Server-only, never synced.
CREATE TABLE reminder_queue (
    task_id       uuid        NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    reminder      text        NOT NULL, -- the reminder's code: b15, d1m540
    workspace_id  uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    occurrence    date        NOT NULL, -- on the series' wall clock; a plain task's start date
    fire_at       timestamptz NOT NULL,
    claim         uuid,                 -- the loop's lease (A13); NULL = free
    claimed_until timestamptz,
    PRIMARY KEY (task_id, reminder),
    CHECK ((claim IS NULL) = (claimed_until IS NULL))
);
CREATE INDEX reminder_queue_fire_idx ON reminder_queue (fire_at);

-- The browsers that notify a user (K4, A15-A18). Device state, never synced.
CREATE TABLE push_subscription (
    id           uuid        PRIMARY KEY,
    user_id      uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    session_hash bytea       NOT NULL REFERENCES session (token_hash) ON DELETE CASCADE,
    kind         text        NOT NULL DEFAULT 'webpush' CHECK (kind IN ('webpush')), -- seam: 'apns', 'fcm'
    endpoint     text        NOT NULL UNIQUE, -- Web Push: the push service URL (allow-listed, A17)
    p256dh       bytea       NOT NULL,        -- the browser's P-256 public key (65 bytes)
    auth         bytea       NOT NULL,        -- the browser's auth secret (16 bytes)
    user_agent   text        NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscription_user_idx ON push_subscription (user_id);
CREATE INDEX push_subscription_session_idx ON push_subscription (session_hash);

-- +goose Down
DROP TABLE push_subscription;
DROP TABLE reminder_queue;
ALTER TABLE user_settings DROP COLUMN default_reminders_all_day, DROP COLUMN default_reminders_timed, DROP COLUMN timezone;
DROP INDEX task_all_day_reminders_idx;
ALTER TABLE task DROP CONSTRAINT task_reminder_invariants, DROP COLUMN reminders;
```

- Account deletion needs no new step: deleting tasks and the workspace cascades the queue, deleting sessions cascades
  the subscriptions (F8, A15). A row purge (ADR 0016) cascades the task's queue rows.
- Queries in a new `platform/db/queries/reminder.sql` (queue: lock by task ids, upsert, delete by keys, claim, finalize,
  next wake, the zone recompute's task list, `dev-reminders-due`) and `push.sql` (subscriptions: upsert, delete by
  endpoint for a user, delete by id, list by workspace members, evict beyond 20); `make gen`.

### 5.5 `notify/queue` — the recomputation (K3, A8, A12)

```go
// Hook is the sync.OnApply hook: it brings reminder_queue in line with the tasks the push changed.
func (q *Queue) Hook(ctx context.Context, tx pgx.Tx, changes []engine.Change) error
```

Algorithm (one call per push, inside the apply transaction, under the workspace lock):

1. Walk `changes`: keep the **last post-image per task id** (CREATE, UPDATE, DELETE, RESTORE carry the row; a PURGE's
   rows are already gone by cascade), and note each workspace with a `user_settings` change. Nothing → return.
2. For each workspace with a settings change, add every task of `task_all_day_reminders_idx`'s set (one query) to the
   set (A5: its zone may have changed; the post-image does not say whether it did).
3. If no task in the set has reminders in its post-image: `DELETE FROM reminder_queue WHERE task_id = ANY($ids)` and
   return (the common push: one indexed statement).
4. Load the zone: the workspace owner's `user_settings.timezone` (A31), `time.LoadLocation` it (`""` or unknown →
   nil). One query per workspace (v1: one).
5. `SELECT … FROM reminder_queue WHERE task_id = ANY($ids) FOR UPDATE` → `existing[task][code]`.
6. For each task: `desired = series.Desired(domainTask, zone, now, existing[task])` (`now` = the engine's clock).
7. Diff: delete the existing rows whose code is not desired; insert the desired rows that do not exist; update the
   rows whose `occurrence` or `fire_at` differ (clearing `claim`, `claimed_until`); leave equal rows untouched.
8. If any row was inserted or its `fire_at` changed: `SELECT pg_notify('tp_reminders', '')` (delivered on commit).

- Idempotent (F1): running it twice gives the same table.
- Registered by `cmd/server` (`eng.OnApply(queue.Hook)`) and by `cmd/worker trash-purge` (F2).

### 5.6 `notify/loop` — the reminder loop (K3, A7, A13, A14, A32)

```go
type Loop struct {
	Pool     *pgxpool.Pool
	Deliver  *device.Deliverer
	Now      func() time.Time
	Log      *slog.Logger
	Batch    int           // 100
	Lease    time.Duration // 2 min
	MaxSleep time.Duration // 60 s
	Workers  int           // 8 concurrent sends
}
// Run blocks until ctx ends, then waits for the sends in flight.
func (l *Loop) Run(ctx context.Context) error
```

1. **Listen:** a dedicated connection runs `LISTEN tp_reminders`; on loss it reconnects with backoff (the timer keeps
   the loop going meanwhile).
2. **Claim** (short transaction): `UPDATE reminder_queue SET claim = $token, claimed_until = $now + lease WHERE
   (task_id, reminder) IN (SELECT task_id, reminder FROM reminder_queue WHERE fire_at <= $now AND (claim IS NULL OR
   claimed_until < $now) ORDER BY fire_at LIMIT $batch FOR UPDATE SKIP LOCKED) RETURNING *`; then one read (no locks)
   of what the messages need: the task rows, their lists' names, the workspace owners' `time_format` and `timezone`.
3. **Send** (no transaction): a row with `now > fire_at + 1 h` is skipped (A7); otherwise build the payload (§5.7) and
   `Deliver.ToWorkspace(ctx, ws, msg)` (every subscription of the workspace's members, `Workers` at a time).
4. **Finalize** (one short transaction per row): `SELECT … FOR UPDATE` the row; if it is gone or its `claim` is not
   ours (the apply replaced it meanwhile), do nothing; else load the task, compute `series.NextFire(t, r, zone,
   max(fire_at, now − 1 h))` and update the row (new occurrence and `fire_at`, lease cleared) or delete it.
5. Repeat 2–4 while a claim returns a full batch; then **sleep** until `min(next due, now + MaxSleep)` where next due is
   `SELECT min(greatest(fire_at, coalesce(claimed_until, fire_at))) FROM reminder_queue`, or until a notification.

- **Lock order:** apply = mutex → workspace row → queue rows; finalize = queue row only (it reads the task without a
  lock). A finalize that reads a task an uncommitted apply is changing writes a row from the old task, and the apply's
  recomputation (waiting for that row lock, F2) then sees it and corrects it; an apply that commits first is read as is.
- **Shutdown:** `cmd/server` cancels the loop's context with the rest; in-flight sends finish within the 10 s grace;
  unfinished rows are re-claimed after their lease (A14).

### 5.7 Delivery — `notify/device` and `platform/push` (K4, A15–A20, A29, A30)

```go
// platform/push — the Web Push transport (webpush-go inside; nothing else imports it).
type VAPID struct{ Public, Private, Subject string }
type Target struct {
	Endpoint     string
	P256dh, Auth []byte
}
type Options struct {
	TTL     time.Duration
	Urgency string // "high"
	Topic   string // ≤ 32 base64url characters
}
var ErrGone = errors.New("push: subscription gone") // 404, 410, and 400 / 403 for a VAPID mismatch (A19)
type WebPush struct{ /* VAPID, *http.Client (10 s timeout) */ }
func NewWebPush(v VAPID, c *http.Client) *WebPush
func (w *WebPush) Send(ctx context.Context, t Target, payload []byte, o Options) error
func GenerateVAPIDKeys() (public, private string, err error)
// Capture writes each send as a JSON line instead (TP_PUSH_CAPTURE_FILE; dev and e2e only, A38).
type Capture struct{ /* file */ }

// notify/device — the browsers that notify a user.
type Transport interface {
	Send(ctx context.Context, s Subscription, payload []byte, o push.Options) error
}
type Subscription struct {
	ID, UserID   uuid.UUID
	Kind         string // "webpush"; later "apns", "fcm"
	Endpoint     string
	P256dh, Auth []byte
}
type Store struct{ /* pool, clock */ }
// Register validates (A17) and upserts by endpoint (A18), bound to the session (A15); evicts beyond 20 per user.
func (s *Store) Register(ctx context.Context, user uuid.UUID, sessionHash []byte, in Input) error
// Revoke deletes the user's subscription with that endpoint (none: no error).
func (s *Store) Revoke(ctx context.Context, user uuid.UUID, endpoint string) error
type Deliverer struct {
	Store      *Store
	Transports map[string]Transport // by kind
	Log        *slog.Logger
}
// ToWorkspace sends to every subscription of the workspace's members; ErrGone deletes that subscription.
func (d *Deliverer) ToWorkspace(ctx context.Context, ws uuid.UUID, m Message) error
```

**Payload** (JSON, ≤ 4 KB; as built ≤ `push.MaxPayload` = 3 993 bytes, what fits one padded record; A20):

```json
{"v":1,"task":"0193…","occ":"2026-11-23","title":"Stand-up","list":"Work","kind":"timed",
 "start":"2026-11-23T09:00:00Z","clock":"24h","fireAt":"2026-11-23T08:45:00Z"}
```

`occ` — the occurrence's date for a due-mode series (current and later occurrences, as the calendar's items carry
`occ`), `""` otherwise; `kind` `timed` (`start` an RFC 3339 instant) or `allDay` (`start` a date); `clock` `24h` /
`12h` / `locale`; `title` cut at 200 runes, `list` at 100. Options: `TTL` per A7, `Urgency: high`, `Topic` =
base64url(SHA-256(task id + code))[:32].

**Config** (`platform/config`, A29): `VAPID {Public, Private, Subject}`, `PushCaptureFile`; `TP_ENV=prod` requires the
three VAPID values and refuses a capture file; dev with no keys and no capture file: push off (no loop, `/api/push/key`
404). The queue hook runs either way, so the queue is always current; rows that came due while no loop ran are skipped
as late (A7) once one runs.

### 5.8 HTTP — `api/pushapi` (A16)

| Route | Body → answer |
|---|---|
| `GET /api/push/key` | → `200 {"publicKey": "<base64url>"}`; `404 {"error":"push_disabled"}` without VAPID keys |
| `PUT /api/push/subscription` | `{"endpoint", "keys": {"p256dh", "auth"}, "userAgent"}` → `204`; `400 {"error":"bad_subscription"}` (not allow-listed, malformed keys); `429` (per-user limit: 30 per hour) |
| `DELETE /api/push/subscription` | `{"endpoint"}` → `204` |

All three need a session (`session.Require`); `PUT` and `DELETE` pass the `authapi`-style Origin check
(`PublicOrigin`); bodies ≤ 4 KB. `router.Deps` gains `Push *pushapi.Deps`.

### 5.9 Wiring and worker

- **`cmd/server`:** builds `device.Store`, the transport (`push.WebPush`, or `push.Capture` when `TP_PUSH_CAPTURE_FILE`
  is set), `queue.Queue` (registered with `eng.OnApply`), `loop.Loop` (started in a goroutine when push is on; stopped
  on shutdown after the WebSockets) and `pushapi.Deps`.
- **`cmd/worker`:** `trash-purge` registers `queue.Hook` (F2); new `vapid-keys` (prints `TP_VAPID_PUBLIC_KEY=…` and
  `TP_VAPID_PRIVATE_KEY=…` for `server/.env.local`); new `dev-reminders-due --task <id>` (dev only, refused when
  `TP_ENV=prod`: sets the task's queue rows' `fire_at` to now and notifies; e2e, A38).
- **Layering** (`platform/arch/layering/blocks.go` + the generated depguard region): platform `platform/push`; planner
  `planner/reminder`, `planner/series`; notify `notify`, `notify/queue`, `notify/loop`, `notify/device`; api
  `api/pushapi`. `notify/*` imports `platform`, `planner`, `sync/engine` (the `Change` and `Hook` types), never `api`;
  `sync` still never imports `notify`.

## 6. Client model and commands

### 6.1 Model (`lib/model`)

- **`model/reminders.ts`** (new, shell; pure):

```ts
export type Reminder = { kind: "timed"; beforeMin: number } | { kind: "allDay"; daysBefore: number; minute: number };
export interface ReminderDefaults { timed: readonly Reminder[]; allDay: readonly Reminder[] }
/** The pb list as plain reminders (an arm-less entry is skipped) and back. */
export function remindersOf(list: readonly PbReminder[]): Reminder[];
export function toPb(list: readonly Reminder[]): PbReminder[];
/** Sorted canonically, unique, at most 5 (A1); null when invalid. */
export function canonical(list: readonly Reminder[]): Reminder[] | null;
export function reminderCode(r: Reminder): string;
export function reminderLabel(r: Reminder, hour12: boolean): string;
export function presets(kind: "timed" | "allDay"): Reminder[];
/** The user's defaults (empty while the settings row is absent). */
export function reminderDefaults(engine: Pick<SyncEngine, "settingsOf">, userId: string | undefined): ReminderDefaults;
/** What a schedule change writes (A2, A3): undefined = leave the reminders alone. */
export function remindersFor(t: Task, next: Schedule, d: ReminderDefaults): readonly Reminder[] | undefined;
/** One UPDATE masking `reminders`; null when unchanged or invalid. */
export function setReminders(t: Task, list: readonly Reminder[]): Mutation | null;
```

  `remindersFor`: `next` none → `[]` when the task has reminders (O2); first schedule (none → kind) of a task with none
  → the kind's default when it is not empty (A3); a kind change of a task with reminders → the new kind's default, else
  the basic one (A2); otherwise undefined (nothing written, so a move or a kind change of a task without reminders never
  masks `reminders`, A28).
- **`model/task.createTask`** gains `reminders?: readonly Reminder[]` (written and masked only when not empty).
- **`model/schedule.setSchedule(t, s, d?: ReminderDefaults)`**: the mask gains `reminders` with `remindersFor`'s list
  when it is defined. `model/backlog.intoBacklog` clears them like the repeat (O2, undoable).
- **`model/repeat`**: `copyOf` passes `reminders` for a **detached** copy (the series' list, through `remindersFor` when
  the new schedule's kind differs; A9), none for a done copy; `detachOccurrence` and `completeOccurrence` take the
  defaults for that conversion.
- **`model/settings`**: `setTimeZone(s, zone)`, `setDefaultReminders(s, kind, list)` (one-field UPDATEs, null when
  unchanged / invalid); `Preferences` unchanged.
- **`model/notifications.svelte.ts`** (new, shell part tiny): the controller behind `ctx.notifications` (A24):

```ts
export type PushState = "unsupported" | "unavailable" /* no server key */ | "denied" | "off" | "on";
export interface Notifications {
  readonly state: PushState;
  /** Asks the permission synchronously (call it inside the click), then subscribes and registers (lazy `push` chunk). */
  enable(): Promise<EffectOutcome>;
  disable(): Promise<EffectOutcome>;
  /** At start (permission granted, marker of this user) and on becoming visible: re-register, write the zone (A5, A36). */
  refresh(): Promise<void>;
  /** Account deletion: unsubscribe and forget the marker (A35). */
  forget(): Promise<void>;
}
```

- `commands/invert.ts`' `TASK_CREATE_FIELDS` gains `reminders`; the settings `PreImage` reads the three new fields.

### 6.2 `lib/push` (new web layer directory, rank 2 like `auth`; the lazy `push` chunk)

`registerWorker()` (`navigator.serviceWorker.register("/app/sw.js", {scope: "/app/"})`), `subscribe(publicKey)`
(re-subscribes when the existing subscription's `applicationServerKey` differs, A19), `unsubscribe()`, and the HTTP
client for §5.8 (`fetch` with the session cookie, JSON, the error codes). It imports `core` only.
`scripts/layers.mjs` gains `push: 2`.

### 6.3 Commands

| Id | Title | Keys | Arguments / result |
|---|---|---|---|
| `task.setReminders` | Set reminders | — | `{id, reminders, session?}`; data `setReminders` (A27); `coalesce: remind:<id>:<session>` with a session; unavailable for a trashed or unscheduled task, an invalid list, an unchanged one |
| `task.setSchedule`, `task.schedulePreset`, `task.shift` | unchanged titles | unchanged | their UPDATE writes `remindersFor` (A2, A3) through `setSchedule(t, s, reminderDefaults(…))`; occurrence detaches pass the defaults (A9) |
| `task.create` | unchanged | — | with a schedule: `createTask({…, reminders: defaults[kind]})` (O3) |
| `task.reveal` | Open task | — | **internal**, effect; `{id, occurrence?}` (A21): `ui.navigate({name: "home"})`, `calendar.scrollTo({day})` (the occurrence's — or a plain task's start — day on the device's clock, as `occurrenceDayIn`), `ui.openEditor({id, mode: "full", occurrence})`; missing task → notice |
| `settings.defaultReminders` | `Default reminder for timed tasks: 15 min before` / `… all-day tasks: The day before · 09:00` / `…: None` | — | `{kind: "timed" \| "allDay", reminders}`; data, `undo: false` (ADR 0011); variants: per kind "None" and each preset alone (A4); unavailable while the row is absent; after a palette run with notifications `off` (permission `default`), the notice of A23 |
| `settings.timeZone` | `Reminder time zone: Europe/Berlin` | — | `{zone}`; data, `undo: false` (A39); variant: the device's zone when it differs; unavailable for a zone the server would refuse |
| `notifications.enable` | Turn on notifications in this browser | — | effect: `ctx.notifications.enable()`; unavailable when `unsupported`, `unavailable` or `on` |
| `notifications.disable` | Turn off notifications in this browser | — | effect: `ctx.notifications.disable()`; available when `on` |

- `CommandContext` gains `notifications: Notifications`; every fake context gains a fake controller.
- `CommandArgs` gains the new ids; `VoidCommandId` includes `notifications.enable` (the notice action, F12).
- Registration: `task.setReminders` after `task.setRepeat`; `task.reveal` after `task.open`; the settings commands after
  `settings.defaultDuration`; `notifications.*` after them. **No new keys**; the cheat sheet is unchanged.

## 7. Service worker and app wiring

### 7.1 `src/sw/sw.ts` (K5, A20–A22)

```ts
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => e.waitUntil(show(e.data)));               // notificationOf(payload, now)
self.addEventListener("notificationclick", (e) => e.waitUntil(open(e.notification)));
```

- `notificationOf(p, nowMs, locale?)` (pure, exported from `src/sw/notification.ts` for tests): title `"<title> ·
  <when>"` — timed: `Intl.DateTimeFormat(locale, {hour, minute, hour12})` of `start` in the device's zone (`clock`
  `locale` leaves `hour12` out), preceded by `Tomorrow ` or `Mon 23 Nov ` when that start is not today on the device
  (**[owner] 2026-11-17 (plan R17)**; the same-day case reads "Stand-up · 10:00"); all-day: `Today` / `Tomorrow` / `Mon 23 Nov` against the device's date; options
  `{body: list, tag: "task:<id>:<occ>", renotify: true, icon: "/apple-touch-icon.png", data: {task, occ}}`. An unreadable
  payload still shows "todopia · Reminder" (a push must show something).
- `open(n)`: `clients.matchAll({type: "window", includeUncontrolled: true})`; the first client whose URL path starts
  with `/app/` (focused first) → `focus()` + `postMessage({type: "tp.openTask", id, occurrence})`; none →
  `clients.openWindow("/app/?task=<id>" + (occ ? "&occ=<date>" : ""))`. `targetUrl` and `pickClient` are pure and
  exported for tests.
- **Build** (A22): a `serviceWorker()` plugin in `vite.config.ts` bundles `src/sw/sw.ts` with Rolldown (`format:
  "iife"`, minified) — served at `/app/sw.js` by the dev and preview servers, emitted as `dist/app/sw.js` on build.
  Caddy already serves it with `no-cache` (F14); no Caddyfile change. `scripts/layers.mjs`: `src/sw/` is an allowed
  root with the rule `sw-is-standalone` (imports nothing under `src/lib/` or `src/app/`; nothing imports it).

### 7.2 App (`src/app`)

- `main.ts` / `App.svelte`: create the `Notifications` controller (state read synchronously: `"Notification" in
  window`, `Notification.permission`, the marker `tp.push`); when permission is `granted` and the marker names the
  signed-in user, `refresh()` at idle (loads `push`, re-registers, writes the zone, A5 / A36); on
  `visibilitychange` → visible only the zone is checked (written when it differs), with no re-registration —
  **[controller, builder check]** a `PUT` on every tab switch would hit §5.8's 30 per hour; the subscription row
  already exists, and start and "Turn on" re-register. Inside the `push` chunk: `navigator.serviceWorker.addEventListener("message", …)` runs
  `task.reveal` for a `tp.openTask` message.
- **The URL path:** after the store is hydrated, a `?task=<id>[&occ=<date>]` query runs `task.reveal` (if the task is
  not in the store, once more after the first catch-up, then the notice) and the query is dropped
  (`history.replaceState`). Signed out, the sign-in screen shows and the query is lost (accepted).
- `account.deleteAccount`'s effect calls `ctx.notifications.forget()` after the server confirms (A35).
- `TaskEditorHost` passes the controller down (`TaskEditor` → `SchedulePanel` → `RemindersSection`) like `engine` and
  `commands`.

## 8. UI

### 8.1 The date panel's reminders section (`widgets/schedule/RemindersSection.svelte`, lazy; O10, A23, A26)

Loaded by `SchedulePanel`'s module script beside `RepeatSection` (the same retrying loader, F11); shown under the
repeat section while the task is scheduled; props `{commands, notifications, task, session, hour12}`.

```
 Reminders
 [ 15 min before × ] [ 1 day before × ]  [+ Add reminder ▾]
 Reminds you of every occurrence.                       (series, due mode)
 Notifications are off in this browser.                 (denied — quiet, muted)
 Notifications aren't on in this browser · Turn on      (off: a link-style button)
```

- "+ Add reminder" — a `ui/Menu`: the kind's presets (§4.1; one already present is disabled), "Custom…". Custom, timed:
  a number field and a `ui/Segmented` (minutes / hours / days) + "before" (≤ 28 days); all-day: a number field "days
  before" (0–28) and a `ui/TimeField` ("at 09:00"); "Add" commits. At 5 reminders the button is disabled with the hint
  "At most 5 reminders".
- Every change runs `task.setReminders {id, reminders, session}` (the panel's session); when the state is `off`
  (permission `default`) the click then runs `notifications.enable` in the same handler (A23).
- Completion mode: "Reminds you of the current occurrence." Done task: "Completed tasks don't remind you." Unsupported
  browser: "This browser can't show notifications." Server without keys: "Notifications aren't set up on this server."
- `TaskEditor`'s date chip: a 12 px `bell` icon after the label when the task has reminders, `aria-label` gains ", 2
  reminders" (`task-editor` chunk). `ui/icons.ts`: Feather `bell`.

### 8.2 Settings (`features/account`, the lazy `settings` chunk; O3, O10, A4, A5)

A "Reminders" section under "Calendar":

```
 Reminders
 Notifications in this browser     On · Turn off      (Off · Turn on | Blocked in this browser's settings | Not supported)
 Timed tasks                       [ 15 min before × ]  [+ Add ▾]
 All-day tasks                     [ On the day · 09:00 × ]  [+ Add ▾]
 All-day reminders use             Europe/Berlin  · Use this device's zone (America/New_York)
```

*(As built: the section is `features/account/RemindersSettings.svelte`, its **own lazy chunk** "settings reminders"
(≤ 4 KB) that `SettingsScreen` loads with a retrying loader — inside the `settings` chunk it measured 7.5 KB of 7; and
the "Custom…" form is `widgets/schedule/ReminderCustom.svelte`, a third lazy chunk "reminder custom form" (≤ 3 KB)
shared by both editors — plan As-built, Task 12.)*
The two lists use the same editor component as the date panel (`widgets/schedule/ReminderEditor.svelte`, a shared lazy
chunk) running `settings.defaultReminders` (and `notifications.enable` on the first add, A23); the zone row runs
`settings.timeZone`; the device button only shows when the zones differ.

### 8.3 Accessibility

- The reminders are a list (`role="list"`); each chip's × is a button "Remove reminder: 15 min before"; the add menu
  has `aria-haspopup="menu"`; Custom's fields are labelled; the notes are plain text (the permission note is not a
  live region: it describes state, not an event).
- The notification itself is the OS's.

## 9. Sync and invariants

- **Invariant 1:** the UI never awaits the network for user data; `notifications.*` effects await server calls for
  device state (ADR 0004 decision 2).
- **Invariant 2:** every user action is a command (`task.setReminders`, the settings, `notifications.*`, the click's
  `task.reveal`).
- **Invariant 3:** reminders and defaults are mutations; the subscription is not user data (A16, ADR 0018).
- **Invariant 4:** task reminders are undo steps (coalesced per panel session); settings are not (ADR 0011).
- **Invariant 7:** LWW on the whole `reminders` list; kind consistency and "none without a schedule" are normalized
  after the merge (A2, O2).
- **Invariant 9:** additive proto (§5.1).
- **Invariant 10:** tasks store no instant for an all-day reminder; the queue's `fire_at` is derived, server-only, from
  the floating date and the user's zone (ADR 0018).
- **Invariant 11:** no new hard delete of synced rows (queue and subscription rows are not synced entities).
- **Convergence test** (`server/internal/sync`): the generator sets, clears and kind-switches reminders on scheduled
  tasks (with and without schedule changes in the same mutation) and changes the zone; the oracle's normalizations
  gain "no schedule ⇒ no reminders" and "other kind dropped"; floors: an acked reminders UPDATE and a normalization that
  dropped one. After the run, `reminder_queue` equals what `series.Desired` gives for every task at the final clock
  (the recomputation converges too).

## 10. Shell budget (A37)

- **Before:** 148.07 KB gz (F10). **Budget:** 160 KB since ADR 0019 (was 150 KB). **M5c target ≤ 153.0 KB, stop at 154.0** (was ≤ 149.0 / 149.5: the levers below delivered far less than estimated, Task 10 measured 151.25 KB with all of them applied).
- **Task 1 (before any M5c code):** reserve levers (1) the sidebar tree keys behind the first arrow key (≈ 0.3–0.5), (2)
  `TagGroupRow` behind the Tag grouping (≈ 0.7), (3) the calendar's `Draft` behind the first empty-slot click or hold,
  preloaded at idle (≈ 0.5): **≈ −1.5 to −1.7 KB → ≈ 146.4–146.6 KB.** Lever (4) (account actions, ≈ 1.0) stays in
  reserve for M5d.
- **What M5c adds to the shell** (gz; read as a floor): proto (`Reminder`, `DayReminder`, four fields) ≈ 0.15;
  `model/reminders` (labels, canonical, `remindersFor`) ≈ 0.45; the builders' changes ≈ 0.1; settings builders ≈ 0.05;
  the `Notifications` controller's shell part (state, the synchronous permission call, the dynamic import) ≈ 0.2;
  commands (`task.setReminders`, `task.reveal`, three settings / two notification commands with titles and variants)
  ≈ 0.35; app (the URL query, `refresh` at idle, `visibilitychange`) ≈ 0.15. **≈ 1.45 KB (≈ 2.1 if it runs 45 % over)
  → ≈ 147.9–148.7 KB.**
- **Lazy:** `RemindersSection` ≤ 5 KB, `ReminderEditor` (shared by it and settings) counted in both entries, `push` ≤ 3
  KB, `settings` ≤ 7 KB (from 6: the reminders section), `task-editor` stays ≤ 12 KB (the bell), `sw.js` ≤ 3 KB (its
  own entry; not part of the shell). `scripts/check-entry.mjs` fails when `RemindersSection`, `ReminderEditor` or
  `lib/push` are in the entry chunks.
- *(As built: `RemindersSettings` and `ReminderCustom` are lazy chunks of their own (≤ 4 KB, ≤ 3 KB; §8.2); the
  notifications controller is split into a shell part (state, `canPrompt`, the synchronous permission call) and an
  effects module in the `push` chunk; lever (4) was tried, worth ≈ 0.1 KB, and reverted. Shell 151.58 KB gz.)*
- Any task whose build crosses 153.0 KB stops and reports; above 154.0 it does not commit (ADR 0019; was: 149.0
  applies lever (4), 149.5 stops).

## 11. Testing and budgets

### 11.1 Tests

- **Go unit:** `planner/recurrence` — `expand.json` (every case), civil helpers; `planner/reminder` — bounds, order,
  duplicates, mixed kinds, 6 reminders, codes; `planner/task` — `Normalize` drops reminders without a schedule and of
  the other kind, `Validate` refuses bad lists; `planner/settings` — zone and defaults; `planner/series` —
  `occurrences.json`, `NextFire` tables, `Desired` keep-due (§5.2), `AtWall` against Temporal-compatible answers in the
  corpus; `platform/push` — against `httptest`: `TTL`, `Urgency`, `Topic`, `Content-Encoding: aes128gcm`, a VAPID
  `Authorization`, the body decrypted with the test browser's private key equals the payload; 201 → nil, 404 / 410 /
  403 → `ErrGone`, 429 / 500 → an error; `notify/device` — the allow-list (A17), key sizes; `pushapi` — routes, Origin,
  limits; `config` — prod requires VAPID, refuses a capture file.
- **Go integration (Postgres):**
  - *queue through `Apply`:* create a timed task with two reminders → two rows at the right instants; move it → rows
    move; title change while a row is due → the row is untouched (keep-due); complete → rows gone; reopen → future only;
    trash → gone; restore → back; purge → gone (cascade); into the backlog / clear the date → gone and the change
    carries `reminders: []`; kind change by a schedule-only UPDATE from an old client → the other kind dropped; a due
    weekly series → the next occurrence's row; complete the current occurrence → the next one's; exdate the next → the
    one after; completion mode → only the current; an all-day task with zone `""` → no row, then a settings change to a
    zone → the row appears (A5); `pg_notify` is received after commit and not after a rollback;
  - *loop with a fake transport and an injected clock:* a due row is sent once and rescheduled; a non-repeating task's row
    is deleted after sending; a row 61 min late is skipped and rescheduled; `ErrGone` deletes the subscription; a crash
    after the send (lease left) resends after the lease; two loops on one database never send a row twice in the normal
    path (SKIP LOCKED); an apply that recomputes a claimed row wins (the finalize does nothing);
  - *subscriptions:* register / re-register by endpoint (reassigned to another user), cap 20, revoke; sign-out,
    sign-out-all, a password change and account deletion remove them (cascades, A15); `worker trash-purge` with the
    hook clears the purged tasks' rows;
  - the codecs round-trip `reminders` and the settings fields through `Apply` and `Bootstrap`; protocol 3 and 2 accepted,
    1 refused; the convergence property (§9).
- **Web unit (Vitest):** `model/reminders` (labels in both clocks, canonical, presets, `remindersFor`: first date
  applies defaults, a move keeps, a kind change converts / falls back to the basic one, unscheduling clears, a task with
  none and no defaults stays empty); `model/schedule` / `model/backlog` / `model/repeat` (the masks; a detached copy
  keeps reminders, a done copy has none); `model/settings` builders; `model/repeat.occurrenceSchedule` against
  `occurrences.json`; commands (`defs.test.ts`): `task.setReminders` (one step, session coalescing, unavailable cases),
  `task.create` with defaults (timed / all-day / none), `task.setSchedule` first date and kind change (A28's second
  step), `settings.defaultReminders` / `settings.timeZone` (`undo: false`, variants, the A23 notice), `notifications.*`
  over a fake controller, `task.reveal` (navigate, scroll, full editor, missing task); `src/sw/notification.ts`
  (`notificationOf` in `Europe/Berlin` and `America/New_York`, 24h / 12h, Today / Tomorrow / a date, an unreadable
  payload; `targetUrl`, `pickClient`); `lib/push` over fake `fetch` / `PushManager` (re-subscribe on a key mismatch);
  `model/notifications` (states, the marker per user, `refresh` writing the zone only when it differs).
- **Browser (Vitest browser mode, Chromium and WebKit):** `RemindersSection` (presets write their reminder; Custom both
  kinds; 5 disables Add; × removes; the notes per state; `notifications.enable` runs synchronously inside the click when
  `off`); `SchedulePanel` hosts it; `TaskEditor` chip bell; the settings section (both lists, the zone row).
- **e2e (Playwright `auth`, Chromium; A38):** `reminders.spec.ts` — the permission granted and `subscribe` stubbed: add
  "15 min before" to a timed task in the date panel → the server holds the subscription and the chip shows; `⌘Z` removes
  the reminder; a default "15 min before" in settings → a draft on the calendar gets it; dragging an undated sidebar task
  onto the grid gets the default; `worker dev-reminders-due` → the capture file has the payload (title, list, `occ` for a
  series' occurrence) → `ServiceWorker.deliverPushMessage` → `registration.getNotifications()` shows "Stand-up ·
  Tomorrow 10:00" (a task tomorrow at 10:00 in the context's pinned zone; a later occurrence of a weekly series reads
  "Stand-up · <Ddd d Mon> 10:00"; **[owner] 2026-11-17 (plan R17)** — the same-day "Stand-up · 10:00" is a unit case
  of `notificationOf`) with body "Work"; `/app/?task=<id>&occ=<date>` opens the full editor on that occurrence; a denied permission (init
  script) shows the quiet note; "Turn off" in settings deletes the subscription.
- **Existing tests updated:** every fake `CommandContext` (`notifications`), the protocol version tests, settings
  fixtures, `check-entry` cases, the convergence generator, the size-limit entries.

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | Where |
|---|---|---|
| Server mutation apply, one task UPDATE with 2 reminders on a weekly series | ≤ 5 ms p50 overall; the hook ≤ 0.5 ms p50 | `notify/queue/bench_integration_test.go` (with and without the hook; `sync` may not import `notify`, plan R4) |
| A push of tasks without reminders | the hook ≤ 0.1 ms p50 (one statement) | same |
| Zone change with 1 000 all-day tasks with reminders | ≤ 100 ms (rare) | `notify/queue` integration |
| `series.NextFire` worst case (yearly 29 Feb, interval 4, `days_before` 28) | ≤ 50 µs | Go benchmark |
| Fire latency: due row → handed to the transport (loop awake) | ≤ 2 s p99 | `notify/loop` integration (real clock, fake transport) |
| Loop throughput: 1 000 rows due at once | sent within 10 s (fake transport, no network) | same |
| Server idle RSS / with 1 000 WS clients | unchanged (< 100 MB / < 250 MB) | existing |
| `task.setReminders` from the panel → paint | ≤ 16 ms p95 | `reminders.spec.ts` (Chromium, production build) |
| Warm start | unchanged (≤ 500 ms) | existing |
| App shell | ≤ 160 KB gz (ADR 0019); **M5c target ≤ 153.0**, stop at 154.0 | size-limit, §10 |
| `RemindersSection` / `push` / `sw.js` / `settings` | ≤ 5 / ≤ 3 / ≤ 3 / ≤ 7 KB gz | size-limit |
| Other chunks | unchanged limits | size-limit |

## 12. ADR 0018 and foundation amendments

[ADR 0018](../adr/0018-reminders-server-expansion-and-push.md) records: the server's own expander (no `rrule-go`) and the
shared corpora; the reminder's shape and its normalization; the user's time zone for floating dates; the queue (next fire,
diff in `OnApply`, leases, `LISTEN` / `NOTIFY`); push subscriptions as session-bound device state outside the sync
engine, and the APNs / FCM seam; protocol version 3 with minimum 2. Foundation notes: §5.1 (`reminders`, `timezone`, the
defaults), §5.2 (Reminders), §10.1 (no `rrule-go`; `webpush-go` pinned), §10.4, §6.8 (version 3); ADR 0011 (the
`timezone` seam taken), ADR 0017 (its consequence "rrule-go or a port" settled) and the M5b spec §7.4 (the `rrule-go`
mapping withdrawn). Root `AGENTS.md`: status; invariant 10 gains "an all-day reminder fires on the user's zone, derived on
the server" (wording in the docs task).

## 13. Layering and files

- **Server:** new packages `planner/reminder`, `planner/series`, `platform/push`, `notify/queue`, `notify/loop`,
  `notify/device`, `api/pushapi` (layering table + depguard region); migration `00012_reminders.sql`; queries
  `reminder.sql`, `push.sql`, `task.sql`, `user_settings.sql`; `planner/recurrence`, `planner/task`, `planner/settings`,
  `sync/entity/{task,user_settings}.go`, `sync/protocol`, `platform/config`, `api/router`, `cmd/server`, `cmd/worker`;
  `proto/testdata/recurrence/occurrences.json`; `go.mod` (`webpush-go`).
- **Web:** `model/reminders.ts`, `model/notifications.svelte.ts`, `lib/push/` (new layer dir), `src/sw/`
  (`sw.ts`, `notification.ts`), `widgets/schedule/RemindersSection.svelte`, `widgets/schedule/ReminderEditor.svelte`,
  `features/account/RemindersSettings.svelte`; `scripts/layers.mjs` (`push: 2`, the `src/sw/` root and its rule);
  `vite.config.ts` (the service-worker plugin; chunk names `push`; `RemindersSection` / `ReminderEditor` keep their
  component names); `.size-limit.json`; `scripts/check-entry.mjs`; `test/server-harness.ts` (`TP_PUSH_CAPTURE_FILE`,
  VAPID keys from `worker vapid-keys` in the global setup).
- **Deploy (later, with the production server):** the three `TP_VAPID_*` values in the server's environment file (a
  `deploy/AGENTS.md` note now, nothing provisioned).
- Every touched `AGENTS.md` in the same commit as its change: `proto`, `server/internal/{planner,sync,notify,platform,api}`,
  `platform/db`, `platform/arch/layering`, `lib/model`, `lib/commands`, `lib/widgets`, `lib/push` (new), `src/sw` (new),
  `features/account`, `app`, `web/AGENTS.md` (chunks, the worker), `deploy/AGENTS.md`.

## 14. Carried items and where they land

| Item | Where |
|---|---|
| Foundation §2.3 reminders, §5.1 `reminders` / `reminder_queue` / `push_subscription` / `timezone`, §10.4 | here |
| M5b §7.4 "M5c readiness": the server expands with the same semantics on `expand.json` | here (§5.2, K2); the `rrule-go` mapping withdrawn (ADR 0018) |
| M5b C5 (the DST drift of a timed series) | reproduced by the server (§4.2), pinned by `occurrences.json` |
| M5b C4 (the HTTP fallback not version-gated) | not M5c: before the first production deploy (HANDOFF) |
| ADR 0002 second instance | the loop is multi-instance safe (A32); the hub stays the limit |
| HANDOFF reserve levers (1)–(3) | Task 1 here (A37); (4) kept for M5d |
| Reminders on phones (APNs / FCM), action buttons, absolute reminders, a device list, per-member reminders, a bell on cards / rows, task reminder presets in `⌘K` | later (O1, O6, A26, A27, A31) |
| R2 presign / CORS, attachments | M5d |

## 15. Points for the owner

The [agent] decisions are all in §3.3. The three that change what a user experiences were **confirmed by the owner
on 2026-11-17**:

1. **A3** — defaults also apply when an undated task first gets a date (not only to tasks created on the calendar).
2. **A5** — all-day reminders fire on one zone per user, the zone of the last active browser with notifications on.
3. **A6** — a reminder whose time has already passed when it is set does not fire (none at once, even if < 1 h late).

## 16. Definition of done

- Everything in §4–§9 is implemented; the tests and budgets of §11 are green; `make check` is green.
- The shell is ≤ 153.0 KB gz (stop 154.0; ADR 0019 — was ≤ 149.0 / 149.5); the new chunks are within their limits and `check-entry` keeps them out
  of the entry chunks.
- ADR 0018 is accepted by the owner or stays "proposed"; foundation §5.1, §5.2, §6.8, §10.1, §10.4, ADR 0011, ADR 0017
  and the M5b spec §7.4 point to it; root `AGENTS.md`'s status line and invariant 10 note are updated.
- Every touched `AGENTS.md`, this spec's status, the plan's as-built section and `docs/HANDOFF.md` are updated.
- The owner has tried, with real push services, in Chrome, Safari and Firefox on a computer (dev VAPID keys from
  `worker vapid-keys`, a real `mailto:` subject): turning notifications on from the date panel (the prompt), a timed
  reminder arriving with the tab open and with it closed, a click opening the task (and an occurrence of a weekly
  series), an all-day reminder at its time, a default reminder on a new calendar task, "Turn off", and the denied note
  (may be deferred to the owner's morning check, as M4b's–M5b's were).
