# External calendars: Google Calendar (step 1), Apple Calendar (step 2)

Brainstormed with the owner in chat on 2026-11-27. This is the full design (a project: a server block, three synced
entity kinds, an OAuth connection, the calendar's rendering on web and Android).
**Status:** approved by the owner on 2026-11-27 ("Все окей, делай": the document as written, with every [agent] call in it and the toolbar's Calendars button of §5.2). **Built** (step 1, server + web) on `feat/google-calendar` per the [plan](../plans/2026-11-27-external-calendars.md); its as-built deviations are the plan's ledger rulings (the server-only columns in side tables, `ApplySystemFn` over a transaction object, the scope `calendar.readonly`, the callback's `failed` result, the window hosted by the calendar's toolbar, the event popover hosted by the app, the `e` key); the shell budget is 182 KB ([ADR 0046](../adr/0046-shell-budget-182-kb.md)). Android (§6.9) and Apple Calendar (step 2) are plans of their own.
Decisions marked **(owner)** are the owner's. **(proposed, owner kept)** marks the agent's proposals that the owner
saw in the chat and did not correct. **[agent]** marks calls made while writing, for the owner to check.

## 1. Intent

The owner keeps a work Google Calendar with the meetings of the week. They want to see those meetings on the todopia
calendar, "so that everything is in one place and planning is easier" **(owner)**: tasks get placed around the
meetings, not on top of them. Each Google calendar (work, personal, a colleague's, holidays) can be shown or hidden
quickly **(owner)**. todopia is a product for thousands of people: every scenario has to be thought through and the
solution done properly **(owner)**.

The foundation design reserved this seam: "External calendars: a new entity kind + read-only source in `sync`"
(foundation §14). This spec builds it. The TickTick import spec (§13) listed Google Calendar as a future *import*
reader (events copied into tasks once); that is a different product and is not what the owner wants: here the
events stay Google's, mirrored live, read-only.

## 2. Goals, non-goals, anti-goals

**Goals**
- Connect one or more Google accounts (a work Workspace account, a personal one) to a todopia account, separately
  from how the person signs in to todopia.
- Every calendar of a connected account is listed; each one is shown or hidden with one click, and the choice is
  the same on every device.
- The shown calendars' events appear on the calendar grid (timed events as cards, all-day events as bars in the
  all-day lane) beside the tasks, laid out together so nothing overlaps unreadably, and look like meetings, not tasks.
- A change made in Google (a moved, new, cancelled, declined meeting) appears in todopia by itself, usually within
  a minute.
- Opening the calendar never waits for Google or our server: the events are already on the device (offline too).
- Every failure is visible and recoverable: a revoked access, a Workspace admin's block, Google down, an expired
  connection.
- Web and Android.
- The same pipeline takes Apple Calendar in step 2 (§12) and an iCal (ICS) link later, without changes beside a new
  reader.

**Non-goals (step 1)**
- Writing to Google: creating, moving, resizing, deleting events, or answering invitations from todopia. Events are
  read-only here (proposed, owner kept): the person plans around meetings, and writing to a work calendar needs
  wider Google scopes and other people's events.
- Apple Calendar (step 2, **owner**), Outlook / Microsoft 365, CalDAV servers in general, iCal links (later, §12).
- Turning an event into a task ("a prep task for this meeting"): a later command (§13).
- Events in search, in the sidebar, in the day progress ring, in reminders (Google already reminds), in the
  Trash, in undo (proposed, owner kept).
- Changing a calendar's events' visibility per day or per view; hiding single events.

**Anti-goals** (a failure even if it technically works)
- **Stale meetings shown as current.** A meeting moved in Google but still shown at its old time here, with
  nothing telling the person the connection stopped updating.
- **Silent loss of the connection.** Access revoked or expired and the person not told where and how to reconnect.
- **The calendar slowing down.** Events must not make the warm start, a drag or the scroll slower than the budgets
  (foundation §12.1); a person with twenty shared calendars must not fill every device with tens of thousands of rows.
- **Leaking work data.** Meeting titles and descriptions are a company's data: tokens encrypted at rest, nothing in
  logs, everything deleted on disconnect and with the account.
- **Quota exhaustion.** A design that polls Google every few minutes for thousands of people runs into Google's
  daily quota and then breaks for everyone at once.

## 3. What the owner decided

- **A live, read-only mirror (owner, by the use case).** "I have a work Google calendar with the schedule of my
  meetings, and I want to see them on my todopia calendar, so everything is in one place and planning is easier."
- **Apple Calendar is step 2 (owner).** Google first.
- **Approach A (owner: "Всё okay")**: events are a new kind of synced data, written by the server (§4).
- **The switches live in the Calendars window from a toolbar button (proposed with the sidebar section as the alternative, owner approved the document with it).** Every [agent] call below was listed to the owner and approved with the document.
- **Proposed, owner kept:** events read-only, rendered differently from tasks, no checkbox, a click opens a small
  card with the time, the place, the meeting link and "Open in Google Calendar"; updates by themselves within about a
  minute; the connection separate from the sign-in, several accounts allowed; on every device; events are not tasks
  (no sidebar, ring, search, Trash, undo, reminders); declined meetings not shown.

## 4. Approaches

| | Approach | Trade-off | |
|---|---|---|---|
| **A** | **A new synced entity kind.** The server holds the Google connection, fetches changes, expands recurring events into occurrences and writes them into the person's workspace through the sync engine; devices get them as deltas like tasks and keep them in IndexedDB / SQLite. | The calendar opens with the meetings already there, offline too (invariant 1); Android gets them by the same engine; the seam the foundation reserved. Costs: a window of dates around today (§5.9); the server stores meeting data (privacy, §8); the change log carries Google's churn. | **chosen (owner)** |
| B | The server as a proxy; devices fetch the events of the visible range over HTTP and cache them. | No window, any date; but a newly scrolled range waits on the network, the cache and its invalidation are written twice (web, Android), and live updates need their own channel. | |
| C | The browser talks to Google directly (Google Identity Services, no server). | No meeting data on our server; but a browser token lives about an hour (repeated consent prompts), every device connects separately, no push, nothing on Android without a second implementation. | dropped |

## 5. Product behaviour

### 5.1 Connecting a Google account

- **Where:** Settings → Connected calendars → "Connect Google Calendar", the Calendars window's "Connect Google Calendar…"
  (§5.2), and `⌘K` "Connect Google Calendar…". All three run one command, `calendars.connect` (an effect command:
  it navigates, it changes no data itself).
- **Flow:** the browser goes to `GET /api/calendars/google/connect` (session cookie), the server redirects to
  Google's consent screen with the calendar read-only scope (§6.5), `access_type=offline`, `prompt=consent` and
  `select_account`, so the person picks the work account even when the browser is signed in to a personal one first.
  Google returns to `/api/calendars/google/callback`; the server stores the connection and sends the browser back to
  `/app/` with the Calendars window open and the new account's calendars in it. The first events appear within a
  few seconds (the account row says "Loading…" until the first sync of its shown calendars has landed).
- **The same Google account twice** for one todopia user: the existing connection is refreshed (new tokens), never
  a second copy (matched by Google's `sub`). **Two todopia users** connecting the same Google account: two
  independent connections.
- **At most 5 Google accounts** per todopia user [agent]; a sixth answers "You can connect up to 5 Google accounts".
- **Consent refused** or the window closed: back to the Calendars window with nothing changed and no error.
- **Not every scope granted** (Google's granular consent lets the person untick calendar access): the connection
  is not stored; the window says "todopia needs access to your calendars to show them. Try again and keep the
  calendar box ticked."
- **A Workspace admin's block** (Google answers `admin_policy_enforced` or `access_denied` with that reason): the
  window says "Your organization doesn't allow todopia to read this calendar. Ask your Google Workspace admin to
  allow todopia." with a "Learn more" link to a help page (written with the owner's setup, §9). Nothing is stored.
  Google often shows its own "Access blocked" page for this and never returns to todopia, so the Calendars window
  and Settings also carry a quiet "Can't connect a work account?" link to the same help page [agent].
- **Android:** Connect opens the system browser (a Custom Tab) on a one-time connect URL: the app first asks
  `POST /api/calendars/google/connect-ticket` (bearer), which answers a URL with a single-use ticket valid 2 minutes
  (the pattern of ADR 0044's handoff, the other direction); the callback page ends with a link back into the app
  (the App Link), and the app shows the new account when its delta arrives.

### 5.2 The calendars and their switches

- **The Calendars window** [agent] opens from a "Calendars" button in the calendar's toolbar (beside the view
  switch; an icon button, the `calendar` Feather icon, titled "Calendars") and from `⌘K` "Calendars…". It works
  with the sidebar hidden, sits next to what it changes, and is a lazy chunk:

  ```
  ┌ Calendars ───────────────────────┐
  │ work@company.com            ⋯    │
  │  ☑ ● Meetings                    │
  │  ☑ ● Team OOO                    │
  │  ☐ ● Anna Petrova                │
  │ me@gmail.com                ⋯    │
  │  ☑ ● Personal                    │
  │  ☐ ● Holidays in Germany         │
  │ ──────────────────────────────── │
  │ Show all · Hide all              │
  │ + Connect Google Calendar…       │
  └──────────────────────────────────┘
  ```

  A row is a checkbox in the calendar's colour and its name; a click anywhere on the row toggles it; the change is
  instant (the events are already on the device, §5.9) and synced. The window stays open after a toggle (several
  calendars in a row, the grid behind it changing live); `Esc` or a click outside closes it. **`⌥`-click** on a row
  (and "Show only this" in its menu) shows that calendar alone: every other calendar of every account is hidden,
  one preference write (owner 2026-11-27: "the best and most convenient", the agent's pick: the toolbar window over
  a sidebar section, because it sits next to the grid it changes, works with the sidebar hidden and takes no room
  from the lists). The account's `⋯`: "Refresh", "Disconnect…".
  An account whose connection broke shows its state under its email ("Reconnect needed", §5.7) with a "Reconnect"
  button. With no account connected the window is the connect offer alone.
- **A calendar's colour:** the person's own colour for it in Google, mapped to the nearest of todopia's eight list
  hues (`blue green red orange purple pink amber neutral`, `model/list.ts` `HUES`), so it takes each theme's tuned
  palette like a list does [agent]. A calendar row's menu (right-click, or the `⋯` that appears on hover)
  offers "Colour" with the eight hues, as a list's menu does; the choice is synced and Google's later colour changes
  no longer override it.
  The mapping is a fixed table from Google's calendar palette (its 24 calendar colours and 11 event colours) to the
  hues, then the nearest hue angle for a custom hex; greys and near-whites are `neutral`.
- **Which calendars start shown:** the ones the person has ticked in Google Calendar's own list (`selected` in
  Google's calendar list) start shown; the others start hidden [agent]. A calendar's switch in todopia never
  changes Google.
- **Order:** accounts in the order they were connected; inside one, the primary calendar first, then the ones the
  person owns, then the others, each group by name (set by the server; not reorderable in step 1).
- **Loading:** a shown calendar whose events have not landed yet (`load_state` not `LOADED`) shows "Loading…" on its
  row; the device derives it, the server writes `LOADED` with the last chunk of the first load.
- **Settings → Connected calendars** (a new section; the existing "Calendar" section keeps the view's preferences)
  lists the accounts with the same rows, plus "Connect Google Calendar", and per account "Disconnect…". It shows
  each connection's last successful sync ("Updated 2 min ago").
- **`⌘K`:** "Calendars…" (the window), "Connect Google Calendar…", "Show calendar: Meetings" / "Hide calendar:
  Meetings" (one variant per calendar, ADR 0013), "Show all calendars", "Hide all calendars", "Refresh calendars",
  "Disconnect work@company.com…", "Show only calendar: Meetings". A shortcut for "Hide all / Show all calendars"
  (one toggle: hides every calendar while any is shown, else shows the ones that were shown before the last
  hide-all, remembered on the device; all when nothing is remembered) is the builder's pick among free keys, checked
  against the keymap and every keyboard layout [agent]: **`e`** (events; the keymap reads it by its code on any
  layout), listed in the `?` cheat sheet.
- **Show all / Hide all** (the window, `⌘K`) set every calendar's switch; only the shortcut's toggle remembers
  what it hid (above). Every switch change is a preference, not an undo step (`undo: false`, ADR 0011).

### 5.3 Events on the calendar

- **Timed events** are cards in the day columns, **all-day events** bars in the all-day lane; a multi-day timed
  event spans its days as a task does. They are laid out **together with the tasks** (the cascade for overlapping
  cards of the UX polish pass, the lanes of the header), so a meeting and a task at the same hour stand side by side.
- **The look** [agent] (to be shown on localhost before tests, the owner's polish loop): a meeting card is tinted
  with its calendar's hue (a soft fill and a solid left edge, the theme's `--card-*` tokens), without a checkbox,
  title then time; a video icon when it has a meeting link. Invitations not answered yet or answered "maybe" are
  drawn hollow (outline, no fill), as Google does. Past meetings keep their colour (the owner reviews weeks by
  colours; nothing is greyed). Every theme (15) is checked shape by shape (cards, bars, the popover, the window).
- **What is shown:** every event of a shown calendar inside the window (§5.9) except: events the person declined;
  cancelled events and cancelled occurrences; Google's "working location" events (an all-day chip per day that would
  fill the lane). Out of office and focus time are shown as ordinary events. Birthday events (Google's birthdays)
  show as all-day bars [agent].
- **Events of a calendar shared as free/busy only** (Google gives no title): the card reads "Busy" [agent].
  **Private events** of a calendar the person can read fully show as Google gives them.
- **Gestures:** an event cannot be moved, resized, stretched, copied (`⌥`-drag), completed, deleted, selected
  (`j` / `k`, `x`, the rubber band and `⌘`-click skip it), or dropped on the sidebar. A press on an event starts no
  gesture: a click opens its card (§5.4). Drawing a new task over a meeting's time on empty grid space works as
  everywhere; a press that starts on an event card does not draw [agent].
- **Keyboard:** events are not in the task selection. The calendar's one Tab stop is unchanged; inside the grid an
  event is reachable for screen readers as a button with its title and time (`aria-label`) [agent].
- **Day counts:** the day progress ring, a day's "to-do" counts, the day-closed fanfare and the subtask rings
  count tasks only.

### 5.4 The event's card

A click (or `Enter` on a focused event) opens a small read-only popover anchored to the event (the `Popover` of the
task editor, `Esc` or a click outside closes it):

```
┌─────────────────────────────────────┐
│ ● Weekly sync                       │
│ Tue, Nov 25 · 10:00–10:30           │
│ Meetings · work@company.com         │
│ [▶ Join Google Meet]                │
│ 📍 Room 4.12                         │
│ You: Maybe                          │
│ ─────────────────────────────────── │
│ Agenda: roadmap, hiring…  (text,    │
│ links clickable, about 10 lines,    │
│ "Show more")                        │
│ ─────────────────────────────────── │
│ Open in Google Calendar ↗           │
└─────────────────────────────────────┘
```

- The time in the person's zone; an all-day event shows its dates. A recurring occurrence says "Repeats" (no rule
  text: Google's rules are wider than todopia's subset).
- **Join:** the event's conference entry point of type `video` (Google Meet, Zoom, Teams through Google's
  conference data), else the first `https://` link in the location that is a known meeting host
  (`meet.google.com`, `*.zoom.us`, `teams.microsoft.com`, `teams.live.com`, `*.webex.com`) [agent].
- **Description:** Google gives HTML; the server turns it into plain text with links (no markup is rendered;
  `<a href>` with an `http(s)` URL only), cut to 8 KB [agent].
- **Your answer:** "Going", "Maybe", "Not answered" for events where the person is an attendee; nothing for their
  own events. Answering is not offered (read-only).
- **Open in Google Calendar** opens Google's `htmlLink` in a new tab (the browser on Android).

### 5.5 Events are not tasks

They are not in the sidebar, search (`⌘F`, `⌘K`'s task results), the backlog, the Trash, undo, the selection,
multi-selection or the task commands; they have no reminders from todopia; they are not in the day ring or counts;
they do not export or import; Android's home-screen widgets (Day / Days / Week) show them as they show tasks, read
only [agent]. The live demo (ADR 0042) shows a few made-up meetings of a fake "Work" calendar so a visitor sees the
feature (§6.9) [agent].

### 5.6 Freshness

- **Push:** for every shown calendar the server holds a Google push channel (`events.watch`); Google calls the
  server's webhook when anything changes, and the server fetches the change (incremental, by sync token) within
  seconds. The account's calendar list has a channel too (`calendarList.watch`), so a calendar added, removed,
  renamed or recoloured in Google shows here.
- **Safety poll:** every calendar with a channel is fetched incrementally every 2 hours anyway (a missed or lost
  push); a calendar whose channel could not be made, every 15 minutes [agent].
- **On return:** when a device connects (`Hello`) and the person's last successful fetch is older than 10 minutes,
  the server schedules an immediate fetch of their shown calendars [agent], so opening the laptop in the morning
  brings the night's changes without waiting for the poll.
- **Refresh** (the account's `⋯`, `⌘K` "Refresh calendars") fetches at once; at most once a minute per account.
- **Development** has no public webhook: the dev server polls every minute (`TP_CALENDAR_POLL`, §6.4).
- **What the person sees:** nothing while it works; the quiet sync status of the top bar stays the tasks' own.
  Settings → Connected calendars shows "Updated N min ago" per account.

### 5.7 When something goes wrong

| Situation | What the person sees | What the server does |
|---|---|---|
| Access revoked at Google (myaccount.google.com → Security → third-party access), the refresh token expired, the Google password changed, the account deleted, a Workspace admin revoked the app later | the account in the Calendars window and Settings → Connected calendars: "Reconnect needed" with "Reconnect"; a dot on the toolbar's Calendars button [agent]; the events stay for 7 days, then leave | marks the account `reconnect` on Google's `invalid_grant` (or 401 after a refresh), stops its jobs and channels; after 7 days without a successful fetch deletes its events (the calendars and switches stay, so a reconnect restores the view) [agent] |
| Google down or slow (5xx, timeouts) | nothing at first; after 6 hours without a successful fetch the account shows "Can't reach Google — last updated 6 h ago" [agent] | retries with exponential backoff (1 min doubling to 1 h, jittered) |
| Google's rate limit (403 `rateLimitExceeded`, 429) | nothing | backs off per account (as above); the project-wide quota is watched (§7.1) |
| A calendar unshared from the person, or deleted in Google | the calendar and its events leave | the calendar list's change removes the calendar, its events and its channel |
| The sync token is no longer valid (Google's 410 Gone) | nothing | a full fetch of that calendar, diffed against what is stored: only real differences are written |
| A calendar too large for the window (more than 10 000 occurrences in the window) | the calendar row says "Too many events to show" [agent] | the calendar is not loaded; a cap that protects every device's memory |
| The person disconnects (§5.8) | the account, its calendars and events leave every device | revoke at Google, stop channels, delete everything of it |
| The todopia account is deleted | — | the same for every connection, inside the account deletion |

### 5.8 Disconnecting

"Disconnect work@company.com…" asks first ("Its calendars and meetings leave todopia on every device. You can
connect it again later."), then calls `DELETE /api/calendars/accounts/{id}`: the server revokes the token at Google
(best effort), stops the channels, deletes the account's calendars and events (hard deletes through the sync
engine, §6.3) and the account row. Not an undo step (an effect after a confirm, as "Undo import"); reconnecting
brings everything back.

A job in flight for that account (§6.4) loses the race safely: the disconnect deletes the account's `calendar_job`
rows and its synced rows in one system apply under the workspace lock; a job's later write of a calendar that no
longer exists is refused by the codec (`NOT_FOUND`), and the job treats that as "gone" and stops without retrying.

### 5.9 The window of dates

The server keeps the occurrences that touch **92 days before today to 366 days after today** (the account owner's
zone, `user_settings.timezone`), rolled forward daily [agent]. This covers looking back over the last quarter and
planning a year ahead; a person scrolling further sees no events there (the ribbon stays endless for tasks).
Sizes, for the budget: a dense work calendar (30 meetings a week) is about 1 900 occurrences; five calendars about
6 000 rows on a device.

**Hidden calendars keep syncing for 30 days** after they were hidden, so switching back is instant; a calendar
hidden for longer stops syncing and its events leave the devices (the switch stays; turning it on loads it again,
"Loading…" on its row for a few seconds) [agent]. A calendar that has never been shown is not loaded at all. This
bounds a device to what the person actually looks at, however many colleagues' calendars their Google account
lists.

### 5.10 Time zones

A timed event is an instant range with its own IANA zone (Google's `start.timeZone`, or the calendar's zone, or
UTC); it is drawn in the person's view zone like a timed task (invariant 10). An all-day event has floating dates
(Google's `start.date`, end exclusive → todopia's inclusive end date); it shows on those dates in every zone. A
recurring event is expanded in its own zone (a 10:00 Berlin weekly meeting stays at 10:00 Berlin across daylight
saving), §6.3.

Events are not bound by a task's span limits (14 days timed, 367 days all-day): a three-week conference with times
spans its days (the store's `long` day bucket already serves schedules over 62 days); an event longer than 400 days
is cut to that (rare: a "whole year" all-day marker) [agent].

## 6. Architecture

### 6.1 Data model

Three synced entity kinds (proto additive, §6.8), all written by the server under the system actor; a client may
only UPDATE `external_calendar.hidden` and `external_calendar.color`.

| Entity | Synced fields | Server-only columns |
|---|---|---|
| `calendar_account` | `id`, `workspace_id`, `user_id`, `provider` (`GOOGLE`; later `APPLE`, `ICS`), `email`, `display_name`, `state` (`OK`, `RECONNECT`, `UNREACHABLE`), `last_synced_at`, `created_at`, `updated_at` | provider subject (`sub`), the refresh token (encrypted, §6.5) and its key id, granted scopes, the account-level sync token and channel |
| `external_calendar` | `id`, `workspace_id`, `account_id`, `name`, `color` (a hue name), `hidden`, `primary`, `access` (`OWNER`, `WRITER`, `READER`, `FREE_BUSY`), `load_state` (`LOADED`, `LOADING`, `OFF`, `TOO_LARGE`), `sort_key`, `created_at`, `updated_at` | provider calendar id, the calendar's zone, its events sync token, its channel (id, resource id, token, expiry), `hidden_since`, `color_set_by_user` |
| `external_event` | `id`, `workspace_id`, `calendar_id`, `title`, the schedule (kind `ALL_DAY` / `TIMED`, `start_at` / `end_at` / `zone` or `start_date` / `end_date`, the task's schedule fields' shapes and rules), `location`, `description` (plain text), `conference_url`, `html_link`, `response` (`NONE`, `ACCEPTED`, `TENTATIVE`, `NEEDS_ACTION`), `busy_only` (free/busy calendar), `kind` (`DEFAULT`, `OUT_OF_OFFICE`, `FOCUS_TIME`, `BIRTHDAY`), `color` (a hue, empty = the calendar's), `recurring`, `updated_at` | — (the source rows below) |

- `external_event` rows are **occurrences**, one per instance in the window; recurrence lives only on the server.
- **Ids are minted by the server** (invariant 5 gains this case, ADR to write, §11): an account UUIDv7; a calendar
  UUIDv5(account id ‖ provider calendar id); an occurrence UUIDv5(calendar id ‖ provider event id ‖ original start),
  so re-expanding the same instance gives the same row and a diff writes only real changes.
- **Server-only tables** (not synced): `calendar_source_event` (per calendar, Google's events as fetched, masters
  and exceptions: provider id, recurring event id, original start, etag, status, the normalized fields and the
  recurrence lines; so the daily roll re-expands without asking Google), `calendar_job` (§6.4),
  `calendar_connect` (the OAuth state, PKCE verifier and Android ticket, 10 minutes, pruned by `worker prune`).
- **Not trashable**, never in a trash batch (as attachments, ADR 0022); deleted by PURGE from the system.
- **A switch's server side:** the `external_calendar` codec sets `hidden_since` when a client's UPDATE turns
  `hidden` on and clears it when off; an `engine.OnApply` hook of `calendars/sync` (wired in `cmd/server`, as
  `notify/queue`'s) makes the calendar's job due now when a calendar that is `OFF` or never loaded is shown, and
  writes `LOADING` with the job's first chunk. The 30-day drop is a daily pass of the job loop over
  `hidden_since`.
- **Sharing later:** the rows belong to the connecting user (`user_id` on the account); when workspaces are shared,
  only that member's devices receive them (the seam: a per-member filter in the bootstrap and the hub). Today a
  workspace has one member.

### 6.2 The server block `calendars` (layer 5)

A new block beside `notify` and `imports`: it may import `sync`, `planner`, `identity`, `platform`; `api` imports
it; nothing below does. The layering table (`internal/platform/arch/layering/blocks.go`) and `depguard` gain it; it
gets its `AGENTS.md`. Not `imports`: an import copies once into tasks; this mirrors continuously into read-only
entities. They share nothing but time parsing.

| Package | What it is | Pure |
|---|---|---|
| `calendars/model` | The source-neutral model: `Account`, `Calendar`, `SourceEvent` (a master with its recurrence lines, an exception with its original start, a cancellation), `Occurrence`. Every reader produces it. | yes |
| `calendars/google` | Google's JSON → model (`calendarList`, `events` pages, colours, conference data, event types, attendees' self response) and the HTTP client (paging, sync tokens, `410`, backoff errors, watch / stop channels). The parser is pure and fuzzed; the client is thin over it. | parser yes |
| `calendars/expand` | Recurrence expansion: masters + exceptions + cancellations → the occurrences that touch a window, in the event's zone; full RFC 5545 `RRULE` / `RDATE` / `EXDATE` (a maintained Go library, e.g. `teambition/rrule-go`, the builder's pick after a check; todopia's own `planner/recurrence` is a canonical subset and stays as it is). Caps: 10 000 occurrences per calendar per window. | yes |
| `calendars/diff` | Stored occurrences / calendars vs the new ones → the system mutations (CREATE, UPDATE with a mask of the changed fields only, PURGE). Nothing equal is written. | yes |
| `calendars/connect` | The OAuth connection: auth URL with state + PKCE, the code exchange, the granted-scope check, the token encryption (`platform/secretbox`, §6.5), revoke. | no |
| `calendars/sync` | The runner: a job loop (§6.4) that refreshes tokens, fetches, stores source events, expands, diffs and writes through the engine; the daily roll; the 30-day hidden drop; the 7-day stale drop. | no (DB, HTTP) |
| `api/calendarapi` | The HTTP routes (§6.6). | no |

`planner/calendar` (layer 3, pure) holds the domain rules of the synced rows (a hue name, the schedule rules shared
with `planner/task`'s schedule validation, title and text bounds) and the client-writable fields; `sync/entity`
gains the three codecs (`calendar_account`, `external_calendar`, `external_event`: every field system-only except
`external_calendar.hidden` and `external_calendar.color` on UPDATE, as `AttachmentCodec` does for its fields).

### 6.3 The sync algorithm (one calendar)

1. **Token:** a fresh access token from the refresh token (cached in memory until a minute before expiry; never
   stored). `invalid_grant` → the account goes `RECONNECT` (§5.7).
2. **Fetch:** `events.list` with the stored sync token (`singleEvents=false`, `showDeleted=true`, paging
   `maxResults=2500`); no token (first load, or after `410`): a full list without time bounds (Google refuses time
   bounds with sync tokens; the builder confirms whether a bounded first list still yields a usable token and uses
   it if so), whose last page gives the next sync token. Masters, exceptions (`recurringEventId` +
   `originalStartTime`) and cancellations arrive; they replace the stored `calendar_source_event` rows by provider
   id. A one-off event that ends before the window's start is not stored (years of history stay at Google).
3. **Normalize** (the reader): title (empty → "(No title)"), the schedule (§5.10), the description to plain text,
   the meeting link, the self attendee's response (declined events kept in the source table, not expanded),
   working-location events dropped, free/busy-only events as `busy_only`.
4. **Expand** the calendar's source events into the window (§5.9).
5. **Diff** against the stored occurrences (one query by calendar) → mutations.
6. **Write** through `engine.ApplySystem` (system actor, the workspace lock) in chunks of at most 500 mutations a
   transaction [agent: the builder measures the size that keeps a person's own push waiting under 50 ms], then
   store the new sync token in the same transaction as the last chunk, so a crash re-fetches from the old token
   (Google's changes are idempotent by id and the diff writes nothing twice).
7. **The account level:** `calendarList.list` with its own sync token: new calendars (hidden unless `selected`,
   §5.2), renamed or recoloured ones (the colour only while `color_set_by_user` is false), removed ones (PURGE of
   the calendar and its events).

The **daily roll** (per account, after midnight in the owner's zone) runs steps 4–6 from the stored source events
with the new window, no Google call. A change of `user_settings.timezone` schedules a roll.

### 6.4 Jobs, channels and leases

- `calendar_job` (one row per account and per calendar: `kind` (`list`, `events`, `roll`), `due_at`, `attempts`,
  `claimed_until`, `lease_token`) is the only scheduler; the loop claims due rows with `FOR UPDATE SKIP LOCKED` into
  a lease (the reminder loop's pattern, `notify/loop`), runs them with bounded concurrency (8 workers [agent]) and
  sets the next `due_at` (the safety poll, the backoff, or the roll). `LISTEN tp_calendar_jobs` wakes it when a
  webhook or `Hello` makes a job due now. One server process today; correct with several.
- **The webhook** `POST /api/calendars/google/notify` (no session; Google's headers `X-Goog-Channel-ID`,
  `X-Goog-Channel-Token`, `X-Goog-Resource-State`): the channel id and its secret token are looked up (constant-time
  compare); a match makes that calendar's job due now; anything else answers `200` and does nothing (Google retries
  on errors; unknown channels are stopped on their next expiry). `sync` state messages are ignored.
- **Channels** are made when a calendar is loaded and shown or within its 30 hidden days, renewed a day before
  expiry, stopped when the calendar stops syncing, is removed, or the account disconnects. They need the public
  HTTPS origin (`TP_PUBLIC_URL`); without one (dev) no channel is made and the poll interval is `TP_CALENDAR_POLL`.
- The `Hello` hook: the WebSocket hub reports a connection to a callback that `cmd/server` wires to
  `calendars/sync` (so `sync` does not import `calendars`, as `OnApply` keeps `notify` out of `sync`).

### 6.5 OAuth and the tokens

- Its own flow in `calendars/connect`, not the sign-in's (`identity/oauth` stays sign-in only), over the same Google
  OAuth client as the sign-in (`TP_GOOGLE_*`), so one consent screen and one verification cover both; the client
  gains the redirect URI `/api/calendars/google/callback` [agent].
- **Scopes:** `openid email` (the account's email for its label and the `sub`) plus the narrowest calendar read
  scopes that list calendars and read events: `calendar.calendarlist.readonly` + `calendar.events.readonly` if the
  builder confirms both exist and cover `watch`; else `calendar.readonly` [agent: verify against Google's current
  scope list]. All are "sensitive", not "restricted": Google's verification without a security assessment (§9).
- **State:** a random state and a PKCE verifier in `calendar_connect`, bound to the session (web) or the ticket's
  user (Android), 10 minutes, single use. The callback checks the state, the session's user, the granted scopes.
- **Refresh tokens are encrypted** with AES-256-GCM (`platform/secretbox`: a new small package, key from
  `TP_CALENDAR_TOKEN_KEY`, 32 bytes base64; the key id stored beside the ciphertext so the key can rotate; the
  config's formatted and JSON forms never show it, as `Unsplash`'s key). Access tokens live in memory only. Nothing
  of a token, an event title or a description is ever logged (ids and counts only).
- **Revoke** on disconnect and account deletion: `https://oauth2.googleapis.com/revoke`, best effort, logged by
  account id on failure.

### 6.6 The API (`api/calendarapi`)

Behind `session.Require` (or the bearer of ADR 0044), the Origin check on writes, per-user rate limits; JSON;
`Cache-Control: no-store`; the workspace by `ws` with the sync routes' membership check. Two exceptions: the
callback is checked by its state (no Origin, the session must match the state's), and the webhook has no session
and no Origin check (Google calls it; it authenticates by the channel's token and is rate limited per channel).

| Route | What it does |
|---|---|
| `GET /api/calendars/google/connect?ws=` | redirects to Google (§5.1) |
| `POST /api/calendars/google/connect-ticket?ws=` | Android: a one-time connect URL (§5.1) |
| `GET /api/calendars/google/callback` | Google's return; stores or refreshes the connection; redirects to `/app/#calendars` with `connected`, `denied`, `admin_blocked`, `scope_missing` or `limit` |
| `POST /api/calendars/google/notify` | Google's push (§6.4) |
| `POST /api/calendars/accounts/{id}/refresh?ws=` | makes the account's jobs due now; `429` within a minute of the last |
| `DELETE /api/calendars/accounts/{id}?ws=` | disconnect (§5.8) |

The switches are not routes: they are mutations (`external_calendar.hidden`, `external_calendar.color`) through the sync engine
(invariant 3).

### 6.7 Web

- **sync:** the three kinds in `rebase.ts` `KINDS`, `persistence.ts` (an IndexedDB kind each), the stores with a
  `day` index on `external_event` (the same `dayBuckets` as tasks, `day-index.ts`), `by calendar` for the window;
  `SNAPSHOT_SHAPE` grows (one re-bootstrap). Public reads: `calendarAccounts()`, `calendars()`,
  `eventsInDays(from, to)`. Rows of the new kinds are never in the outbox except `external_calendar` UPDATEs.
- **model:** `model/calendar-events.ts` (pure): the shown events of a day range (calendar not hidden and
  `load_state` `LOADED`), their hue, hollow or filled, the meeting link; the calendar layout (`model/calendar.ts`)
  takes events and tasks as one input with a kind discriminator, so the cascade and the header lanes place them
  together; a read-only item yields no gesture targets.
- **commands:** `calendars.open` (the window), `calendars.connect` (effect: navigates), `calendars.toggle {id}`,
  `calendars.showAll`, `calendars.hideAll`, `calendars.setColor {id, hue}` (data, `undo: false`),
  `calendars.refresh {account?}` and `calendars.disconnect {account}` (effects, the second confirm-first),
  `event.open {id}` (the card; not in `⌘K`: it needs its event on screen). Variants per calendar and account (ADR 0013).
- **widgets / features:** the event card and bar render in `features/calendar` beside the task cards (in the
  shell: kept small); the event popover, the Calendars window and Settings → Connected calendars are lazy chunks; the
  toolbar button is in the shell. The shell budget (178 KB gz, ADR 0040) is checked; a raise, if needed, is its own
  ADR with the measured cost.
- **Gestures** (`gestures.svelte.ts`): a press inside `[data-event-id]` starts no gesture and is a click.

### 6.8 Proto and protocol

- `EntityKind` 7 `CALENDAR_ACCOUNT`, 8 `EXTERNAL_CALENDAR`, 9 `EXTERNAL_EVENT`; messages `CalendarAccount`, `ExternalCalendar`,
  `ExternalEvent` and their enums; `Mutation.patch` and `Change.row` arms 16–18; `Snapshot` fields 9–11. Additive
  only; `buf breaking` passes.
- Protocol version 8. `MinVersion` stays 7 [agent]: a version-7 web client skips the unknown kinds (`rebase.ts`)
  and so does Android (`SyncState.onDelta`): they simply do not show events. The builder confirms both with a test
  before keeping it.
- The bootstrap sends the events of every syncing calendar in the window (§5.9); the device archive (ADR 0014) is
  not involved.

### 6.9 Android and the demo

- **Android** (its own plan after the web, `apps/android/AGENTS.md`'s layering): the kinds in the ported sync
  engine (Wire from `proto/`), the SQLite tables, events in the calendar's Day / 3 days / Week with the same layout
  rules, the event card (a bottom sheet), the Calendars sheet from the calendar's toolbar and Settings → Connected
  calendars, Connect through the browser ticket (§5.1), the home-screen widgets. The device smoke suite gains an
  events case before any install on the owner's phone.
- **The live demo** (`createSyncEngine({ local: { snapshot } })`, ADR 0042): the demo week gains a fake "Work"
  account with two calendars and a handful of meetings (a weekly sync, a 1:1, an all-day offsite), so the landing's
  hero shows the feature; Connect is a `server: true` command (off in the demo).
- **The landing** says nothing until the feature ships; the landing spec's "no Google Calendar sync" line changes
  then (§2 there), with the owner.

### 6.10 Migrations

One migration (the next free number at the merge, 00033 today): `calendar_account`, `external_calendar`, `external_event`
(with the sync log's columns like the other entity tables), `calendar_source_event`, `calendar_job`,
`calendar_connect`; foreign keys `ON DELETE CASCADE` from the workspace and the user; indexes for the day range
(`external_event (workspace_id, calendar_id)`, `(calendar_id, start…)`), the job queue (`due_at` where unclaimed),
the channel lookup.

## 7. Performance

- **Devices:** events join the calendar's day reads: 6 000 rows (§5.9) more in the store must keep the warm start
  ≤ 500 ms and the drag ≤ 20 ms a frame with 500 items in view (the budget suite gains a seeded case with 6 000
  events beside the 5 000-task fixture). The layout handles events and tasks in one pass per day.
- **Server:** a webhook-driven fetch of one changed meeting is one Google call and one small apply; the daily roll
  is DB-only. The change log grows only by real differences (the diff). The apply chunks hold the workspace lock
  briefly (§6.3).
- **Budgets added:** expanding a dense calendar (30 weekly series with exceptions) into the window ≤ 50 ms; a
  diff of 2 000 unchanged occurrences writes nothing and takes ≤ 20 ms; a first load of 2 000 occurrences lands on
  a connected device within 3 s (integration, local) [agent].

### 7.1 Google's quota

Google Calendar API quotas are per project per day and per user per minute (the current numbers in the Cloud
console; the default daily project quota was 1 000 000 requests at writing). The design spends, per person with 4
shown calendars and one account: a few pushes a day × 1–2 calls each, 12 safety polls a day × 5 (the list and 4
calendars) = about 70 calls a day, so 10 000 people stay near 700 000 a day. The server records calls per day
(a counter in the log's daily summary and `worker calendar-quota` that prints them) and the backoff answers Google's
own limit errors; a raise of the quota is requested in the Cloud console before the user count needs it (§9).

## 8. Privacy and security

- The privacy policy (to be written with billing and the production launch) names the data stored: event titles,
  times, locations, descriptions, meeting links of shown calendars, kept while connected, deleted on disconnect or
  account deletion, never shared, never used for anything but showing them to the person. Google's "Limited Use"
  requirements for its user data apply and are met by this (no ads, no transfer, no humans reading it).
- Tokens encrypted at rest (§6.5); no event content in logs, errors or metrics; the webhook authenticates by the
  channel's secret token; the connect state is single use and bound to the user; the callback's redirect target is
  fixed (no open redirect).
- A free/busy calendar stores no titles (Google gives none).
- Account deletion deletes everything of every connection in the same transaction as the account (cascade) and
  revokes the tokens after commit.

## 9. The owner's setup (before production)

1. In the Google Cloud project of the sign-in (or a new one): enable the Google Calendar API; add the calendar
   scopes to the OAuth consent screen; add the redirect URI `https://todopia.app/api/calendars/google/callback`.
2. **Verification** by Google of the sensitive scopes: the app's home page and privacy policy on the verified
   domain, the scopes' justification, a short demo video of the consent and the feature. Until verified, the app
   works for up to 100 test users with an "unverified app" warning; development uses the test-user list. In
   Google's "Testing" publishing status a refresh token expires after 7 days, so the owner's own work account
   reconnects weekly until the app is published (the "Reconnect needed" state of §5.7 is exactly this).
3. Webhook origin: Google pushes only to HTTPS on a valid certificate (todopia.app has one through Caddy); the
   builder checks whether Google still requires the domain to be verified for push and adds it to the steps.
4. `TP_CALENDAR_TOKEN_KEY` (32 random bytes) in the server's environment (`deploy/`), backed up with the other
   secrets; losing it means every person reconnects.
5. A help page "Your organization blocks todopia" (the `admin_policy_enforced` case) with what a Workspace admin
   does (allow the app by its client id in the Admin console → Security → API controls).

## 10. Tests

- **Pure (100 % statements):** `calendars/google` against synthetic Google JSON fixtures (timed, all-day,
  multi-day, recurring with exceptions and cancellations, declined, tentative, working location, out of office,
  birthday, free/busy, conference data of Meet / Zoom / Teams, HTML descriptions with scripts and links, missing
  zones) and a fuzz test (no panic, every event accounted for); `calendars/expand` (daily / weekly / monthly / yearly
  rules, `BYDAY` with ordinals, `UNTIL` / `COUNT`, `RDATE`, `EXDATE`, exceptions moving an occurrence out of and into
  the window, daylight-saving transitions in Berlin, New York and Sydney, all-day series, the cap) and a property
  test against a reference expansion; `calendars/diff` (nothing equal written, masks of changed fields only, stable
  ids); `planner/calendar` rules; the codecs refuse every client mutation but the two fields.
- **Integration (`dbtest`, a fake Google server):** connect (state, PKCE, scopes missing, admin blocked, the same
  account twice, the 6th account), the first load, a webhook → a moved meeting delta, `410` → full fetch writing only
  differences, `invalid_grant` → `RECONNECT` and the 7-day drop, backoff on 5xx and 429, the daily roll, a zone
  change, hiding → 30 days → `OFF` → showing reloads, a calendar removed in Google, disconnect (revoke called,
  everything gone, devices get PURGEs), account deletion, two server loops never running one job at once, a crash
  between chunks re-fetching without duplicates.
- **Web:** unit tests for `model/calendar-events` and the joint layout; browser tests for the event card, the
  popover (Join link, description links, `Esc`), the Calendars window (toggle, Show all / Hide all, colour, a
  reconnect state) and Settings → Connected calendars; e2e: a seeded account's events appear, a toggle hides them on a second
  page (another device), an event cannot be dragged, a task drawn beside a meeting; the budget case of §7.
- **Android:** JVM tests for the kinds and the layout; the device smoke suite's events case.
- **By hand, once, with the owner:** a real work Google account in development (a test user of the unverified
  app): the meetings of a week against Google Calendar's own view, a meeting moved in Google appearing here,
  disconnect.

## 11. Constraints and ADRs

- Invariants: 1 (events are on the device before the calendar asks), 2 (every action a command), 3 (the switches
  are mutations; the server's writes go through the engine's apply; the connect / refresh / disconnect routes are
  effects, the precedent of ADR 0022's and 0037's server-started writes), 4 (toggles are preferences, `undo: false`;
  disconnect is an effect after a confirm), 5 (**amended**: the server mints external calendars' ids), 7–8 (the
  workspace lock), 9 (proto additive), 10 (time), 11 (external calendar rows are not trashable and are hard-deleted
  by the server: one more case beside attachments).
- **ADR 0045 — External calendars**: a read-only mirror written by the server; server-minted ids; the window; the
  30-day hidden drop; the block `calendars`; events never tasks.
- The shell budget (ADR 0040), raised only by its own ADR if the measurement asks for it.

## 12. Step 2: Apple Calendar, and later readers

Replaced by [More calendars](2026-12-20-more-calendars-design.md) (a draft): Outlook by its published link, iCloud,
any other calendar link.

- **Apple (iCloud) Calendar** has no OAuth API for other apps. The reader `calendars/caldav` speaks CalDAV to
  `caldav.icloud.com`: the person enters their Apple ID email and an **app-specific password** (made at
  appleid.apple.com → Sign-In and Security → App-Specific Passwords; the connect screen explains it in three steps
  with a link). The password is stored encrypted like a refresh token; Apple answers `401` when it is revoked →
  `RECONNECT`. Changes are found by the calendar's `ctag` / `sync-token` (RFC 6578) on a poll (iCloud has no push for
  third parties): every 15 minutes for shown calendars, the safety-poll machinery of §6.4. Events are iCalendar
  (`VEVENT`); the same `calendars/expand` expands them. Everything after the reader (model, diff, entities, switches,
  rendering) is step 1's.
- **iCal (ICS) links** (`webcal://` / `https://…/basic.ics`): the reader `calendars/ics`, polled hourly; the way in
  for a Workspace that blocks apps but allows secret addresses, and for Outlook, Fastmail and public calendars.
- **Microsoft 365 / Outlook:** Microsoft Graph with OAuth and push subscriptions; one more reader.
- On iOS and macOS (native, later), EventKit can read the device's calendars directly; a decision for those apps'
  specs.

## 13. Later

- "Make a task from this meeting" (a prep task linked to the event's time).
- Answering invitations, moving events (two-way; wider scopes; a separate decision).
- Events in search; free time suggestions for tasks ("place this task in my next free hour").

## 14. Left to the builder

- The recurrence library (after checking it against the test corpus of §10), the Google scope pair, the chunk size,
  the free key for "Hide all / Show all calendars", the help page's wording, the exact event card styling within the
  tokens (shown to the owner on localhost first), the migration number at the merge.
