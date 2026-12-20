# calendars

- **What:** external calendars (spec `docs/specs/2026-11-27-external-calendars-design.md`, ADR 0045): a provider
  account is connected (Google; any calendar by its published link, Outlook's
  included; iCloud over CalDAV: ADR 0084), its calendars and events are fetched into server-only
  source rows, expanded into occurrences inside a window of dates and written as system mutations of the synced
  kinds `calendar_account`, `external_calendar` and `external_event` (through `engine.ApplySystemFn`). Devices only
  read them; a client may change a calendar's `hidden` and `color`.
- **Layer:** 5, beside `notify` and `imports`.
- **May import:** platform, identity, planner, sync.
- **Must not import:** api, notify, imports.
- **Invariants:** the readers and the expansion are pure (no I/O, no clock): bytes in, model out. Nothing of a token,
  an event's title, description, location or link is ever logged or put in an error (ids and counts only). The
  block's server-only columns live in its own side tables (`calendar_account_secret`, `external_calendar_source`,
  `calendar_source_event`, `calendar_job`, `calendar_connect`, `calendar_revocation`); the sync codecs never read
  them.
- **Packages:** `calendars/model`, `calendars/provider`, `calendars/text`, `calendars/google`, `calendars/ical`, `calendars/link`, `calendars/icloud`, `calendars/expand`, `calendars/diff`, `calendars/connect`, `calendars/syncer`.

## calendars/model

- **What:** the source-neutral model: `Calendar` (a provider calendar: id, name, colour (a list hue), zone, primary,
  selected, access), `SourceEvent` (a one-off event, a recurring master with its `Recurrence` lines verbatim, an
  exception with `RecurringID` + `OriginalStart`, or a cancellation; JSON-tagged, stored in
  `calendar_source_event.data`), `Occurrence` (a `planner/calendar.Event` ready to write); `Window` (`From`
  inclusive, `To` exclusive) and `WindowAt(now, loc)` (`DaysBack` 92 days before today's midnight to the midnight
  after the day `DaysAhead` 366 days ahead, in the account owner's zone, UTC when nil), `Window.Touches`; the
  server-minted ids `CalendarID(account, providerID)` and `OccurrenceID(calendar, providerEventID, originalStart)`
  (UUIDv5 in `Namespace`, parts joined by `0x1f`).
- **Reader** (`parse.go`, pure): `ParseCalendarList(body)` → `CalendarListPage{Items, Removed, NextPageToken, NextSyncToken}`
  (name = `summaryOverride` else `summary`, cut to 500 runes; `backgroundColor` → `Color` through `HueOf`; a zone only when loadable; `Selected` =
  ticked and not hidden in Google's list; `accessRole` owner / writer / freeBusyReader → free_busy, anything else
  reader; `deleted` → `Removed`; an entry without an id skipped). `ParseEvents(body, zone, busyOnly)` →
  `EventsPage{Items, Dropped, NextPageToken, NextSyncToken, TimeZone}`: every item is one `SourceEvent` or counted in
  `Dropped` (working location, no id, wrong shape, unreadable dates or original start; `FuzzParseEvents` asserts the
  sum). Rules: an empty title is "(No title)" (none for `busyOnly`); all-day end exclusive → inclusive, a degenerate
  end is the start day; a timed zone is the event's, else the response's `timeZone`, else `zone`, else UTC (only
  loadable zones); an end before the start is the start; spans cut to 400 days; `OriginalStart` a date or UTC RFC
  3339 (the expansion names instances the same way); `cancelled` keeps only the id, status and original start;
  response: the organizer's own event (`organizer.self` or the self attendee is the organizer) and the uninvited are
  `none`, `declined` sets `Declined`, unknown statuses are `needs_action`; event types outOfOffice / focusTime /
  birthday, anything else default; `colorId` through Google's event palette and `HueOf` to `Color`; the meeting link is the
  `video` entry point, else `hangoutLink`, else the first location link on meet.google.com, (*.)zoom.us,
  teams.microsoft.com, teams.live.com or *.webex.com, https only, at most 2048 runes; `htmlLink` https only.
  `PlainText(html)`: `<br>` and closing p / div / li / tr / h1–h6 are line breaks, `<a href>` http(s) becomes "text
  (url)" (the url alone when equal or the text is empty, the text alone for another scheme), script and style
  dropped, a `<` that starts no tag stays, entities decoded, 3+ line breaks become 2, trimmed, cut to 8192 bytes on a
  rune. Titles and locations are cleaned of NULs and invalid UTF-8 (`clip`).
- **Client** (`client.go`): `Client{HTTP, APIBase, TokenURL, RevokeURL, ClientID, ClientSecret}` (by pointer; the
  defaults are `DefaultAPIBase`, `DefaultTokenURL`, `DefaultRevokeURL`, `DefaultAuthURL`; `ScopeCalendar` is
  `calendar.readonly`): `Token(refresh)` → access token and expiry; `CalendarList(access, syncToken)` and
  `Events(access, calendarID, zone, busyOnly, syncToken)` fetch every page (2 500 events, 250 calendars a page;
  `showDeleted`, `singleEvents=false`; a sync token, else everything) through the reader; `Watch` / `WatchList`
  (a `web_hook` channel, TTL 7 days, the answer's `resourceId` and expiry) and `Stop` (a 404 is stopped already);
  `Revoke` (`invalid_token` is revoked already); `Calls()` counts requests. Errors: `ErrInvalidGrant` (the token
  endpoint's `invalid_grant`), `ErrUnauthorized` (401), `ErrSyncTokenGone` (410), `ErrRateLimited` (429, or 403
  with rateLimitExceeded / userRateLimitExceeded / quotaExceeded), `ErrNotFound` (404, any other 403),
  everything else wraps `ErrUnavailable` (5xx, transport, unreadable answers); messages carry the method, path and
  status only.
- **`Provider`** (`provider.go`, by pointer; `Client` and `Now`): Google behind `calendars/provider`. The secret is the
  refresh token; access tokens are cached in memory per account until a minute before expiry; a 401 is tried once more
  with a fresh token; a 410 reads the calendar whole (`Full`). The client's errors are the provider's, plus its own
  `ErrSyncTokenGone`.
- **`googletest`** (tests only, never production code): a fake Google — OAuth (`/auth` approves at once or returns
  `AuthError`; `/token` for codes with PKCE, issuing a refresh token, an RS256 ID token with `Subject` / `Email` and
  the granted `Scopes`, and for refresh tokens; `/jwks`; `/revoke`), the calendar list and events (versioned sync
  tokens `v<N>`, pages `PageLimit`, `ExpireSyncTokens` → 410, deletions as `cancelled` / `deleted`, an unlisted
  calendar 404), `watch` / `stop` (recorded), `Fail(path, status, reason, n)`, `IssueRefresh`, `RevokeGrant`,
  `Revoked`, `Watches`, `Stopped`, `Requests`.
- **Tests:** `parse.go` and `colors.go` 100 % statements; synthetic JSON inline in `parse_test.go`; `FuzzParseEvents`;
  the client against `googletest` (`client_test.go`).

## calendars/provider

- **What:** what the block asks of a calendar service (ADR 0084), no I/O of its own: `Provider.Open(account, secret)` →
  `Session.Events(request)`; optional interfaces for what only some have: `Lister` (a session with a calendar list),
  `Watcher` (push channels, with the service's webhook path), `Revoker` and `Counter` (a provider that can end a grant, that
  counts its requests). A service's name is compared only in its own package, the connect flow and `cmd/server`'s wiring.
- **Errors:** `ErrInvalidGrant` (→ the account is marked reconnect), `ErrUnauthorized`, `ErrRateLimited`, `ErrNotFound`
  (→ the account's list is made due), everything else wraps `ErrUnavailable`.

## calendars/text

- **What:** what every reader does to a provider's words, links and colours so a row fits `planner/calendar`'s bounds:
  `Name`, `Title` ("(No title)"), `Location`, `PlainText` (HTML), `Description` (HTML or plain), `HTTPS`, `MeetingLink`
  (the first link to Meet, Teams, Zoom or Webex), `Clip`, `Hue` (a hex colour by its hue angle). Pure; its rules are
  tested through the readers.

## calendars/ical

- **What:** `Parse(data, Options{Zone, Self})` → `File{Name, Color, Zone, Events, Dropped, BusyOnly}`: iCalendar (RFC 5545)
  into source events, pure. `ErrNotCalendar` (a web page), `ErrTruncated` (no `END:VCALENDAR`: a cut file must not read as
  deletions).
- **Zones:** IANA as it is; Windows' names (Outlook) through `windowszones.go` (`go generate`: from the Go toolchain's CLDR
  table; the file must not be named `*_windows.go`, Go would build it on Windows only); a path's tail; `X-LIC-LOCATION`;
  else a zone with the offsets of the file's `VTIMEZONE`; else the calendar's zone, then the person's.
- **A file may come from anyone** (`rule.go`): a rule is checked before it is kept, because the rule library loops forever on
  some sub-daily ones and multiplies BYHOUR / BYMINUTE / BYSECOND into memory. Only DAILY to YEARLY, values in range, at most
  48 times a day, a day some month has; else the event's own instance stands. A description is cut to 64 KB before it is
  read. `expand.Within` bounds a calendar's expansion as a whole (`syncer`: 15 s, then "too large").
- **Series:** rule lines leave here without zone names (UTC instants, or dates for an all-day series), because
  `calendars/expand`'s library knows IANA names only; `UNTIL` is fitted to the series (a date in a timed one is that whole
  day). An exception's id is `UID` + `0x1f` + its original start, named as its series names instances. One event per id,
  the latest `SEQUENCE`.
- **BusyOnly:** three or more events, every title a free/busy word: published without details.
- **Tests:** `ical_test.go` (through `expand` where a series matters), `FuzzParse` (ids unique, every occurrence passes
  `ValidateEvent`).

## calendars/link

- **What:** a calendar by its address: the secret is the address, the account has one calendar (`CalendarID`). `Normalize`
  (webcal → https; `ErrNotLink`, `ErrNotHTTPS`), `Subject` (the address's hash), `Provider.Read` for a connect and
  `Session.Events`: the whole file when it changed, nothing on a 304 or the same hash. The cursor holds the validators, the
  hash, the person's zone and a mark of the address; another zone or address reads anew.
- **Errors:** a web page, no calendar and any 4xx are `provider.ErrRefused` (never an empty calendar); 5xx, the network, a
  cut or oversized (10 MB) file `ErrUnavailable`. Never the address: `http.Client`'s errors carry it, so they are not
  wrapped.
- **Invariant:** production fetches only through `platform/safehttp` (`New(nil)`). `linktest` is the tests' fake host.

## calendars/icloud

- **What:** iCloud Calendar over CalDAV with an app-specific password (RFC 4791, 6578; Apple documents no API of its own).
  `NormalizePassword` (four groups of four letters, else `ErrNotAppPassword`: a main password is sent nowhere),
  `Provider.Discover(email, password)` → the `Secret` to seal (email, password, calendar home, the person's addresses) and
  the account's id at Apple; a session is a `Lister`. A calendar's id is its path; shared ones start hidden; collections
  without events are left out.
- **Events:** the first read (and any after Apple forgot the sync token) asks for the token, then for every event since the
  window's start (`calendar-query`); later `sync-collection` (cut answers followed, 507) and `calendar-multiget` by 50.
  An item is a file with a series and its exceptions: `EventsPage.Replaced` names the items whose stored rows go first
  (`calendar_source_event.item`). Only an explicit 404 means gone: any other failed, missing or empty item fails the read as
  unavailable, so a partial answer never deletes a meeting.
- **Invariant:** the password goes to `icloud.com`'s hosts over https only: every address an answer or a redirect names is
  checked (`ours`), redirects are followed by hand. Errors name the method and the status, never an address (it holds the
  account's number). `icloudtest` is the tests' fake, reached by a replaced transport.

## calendars/google

- **What:** Google Calendar: `HueOf(hex)` maps a Google colour to a list hue (Google's calendar, event and current UI
  colours by table; any other by hue angle: red < 15° or ≥ 345°, orange < 40°, amber < 65°, green < 170°, blue <
  255°, purple < 300°, pink below 345°; saturation < 0.15 or lightness outside 0.08–0.92 neutral; `#rgb` accepted;
  unreadable → neutral).
- **Tests:** 100 % statements.

## calendars/expand

- **What:** `Expand(calendarID, src, window, max)` → the occurrences that touch the window, sorted by start then id,
  or `ErrTooMany` past `max` (10 000 in production) or past `maxSteps` iterations of one series (a runaway rule).
  Masters recur in their own zone (`Zone`, UTC when unloadable) with `github.com/teambition/rrule-go`
  (`StrSliceToRRuleSetInLoc` over Google's `RRULE` / `RDATE` / `EXDATE` lines, `TZID`, `Z` and `VALUE=DATE` forms;
  wall clock kept across daylight saving); an all-day series recurs on floating dates (UTC) and its instants are the
  window zone's midnights. An exception (`RecurringID`) replaces its instance and keeps its id
  (`OccurrenceID(calendar, series, original start)`); a cancellation removes it; a declined master, exception or
  one-off is left out; an exception whose series is absent shows on its own; a rule the library cannot read leaves
  the master's own instance as a one-off. One-offs are named `OccurrenceID(calendar, id, "")`. An empty response or
  kind (older stored rows) reads none / default.
- **Tests:** one per rule (`expand_test.go`), `TestExpandProperties` (300 seeded daily / weekly / monthly rules in
  four zones against a day-by-day reference), `BenchmarkExpandDense` (30 weekly series with 20 exceptions each:
  about 1.5 ms on a dev Mac; budget 50 ms); 100 % statements.

## calendars/diff

- **What:** stored rows vs what a fetch or the roll computed → system mutations (`client_mut_id` empty:
  `ApplySystemFn` mints it). `Events(ws, stored, next)`: purges, updates, creates, each by id; an update's mask holds
  only the changed fields of `eventFields` (instants compared as instants, cut to microseconds as stored); a create
  masks `calendar_id` and every field. `Calendars(ws, account, stored, next, userColor)` → `(mutations, gone)`: a new
  calendar is hidden unless `Selected` (load state off when hidden, else loading), neutral without a colour; an
  existing one follows the provider's name, colour (unless `userColor[id]`), primary flag and access, never `hidden`
  or the load state (the runner's); order primary → owned → others, by lower-cased name then provider id; sort keys
  are spread anew (`planner.KeysAfter("", n)`) only when a calendar is new or the stored keys break that order.
  `gone` (sorted) are the calendars no longer listed: the runner purges their events, then them.
  `Chunks(muts, size)` splits a write into transactions.
- **May import:** `calendars/model`, `planner`, `planner/calendar`, `platform/pb`, `sync/entity` (`ToPBExternalEvent`).
- **Tests:** 100 % statements; 2 000 equal occurrences produce nothing.

## calendars/connect

- **Links** (`link.go`): `ConnectLink(user, ws, address)` reads the address first (a refusal is its `Result`; every network
  failure is `unreachable`), then writes the account (`display_name` = the host, no email) with its one calendar and an
  `events` job; the same address again refreshes it. `ReplaceLink` gives a link's account another address: the calendar's
  id, name, colour and switch stay, the cursor goes. At most `MaxLinks` (10), counted apart from `MaxAccounts` (5: the
  accounts one signs in to). `ConnectICloud(user, ws, email, password)` (`icloud.go`):
  `not_app_password`, `bad_password` or the account by its id at Apple; again renews its password. Google is off without a
  `ClientID` (`ErrOff`). Only Google's secret goes to the revocation
  outbox.
- **What:** `New(Config)` → `*Service` (the OAuth endpoints default to Google's; `Issuer` / `JWKSURL` verify the ID
  token through go-oidc; the same OAuth client as the sign-in, redirect `{origin}/api/calendars/google/callback`).
  `Begin(user, ws)` stores a random state and a PKCE verifier in `calendar_connect` (10 minutes) and returns the
  consent URL (`openid email` + `google.ScopeCalendar`, `access_type=offline`, `prompt=consent select_account`,
  `include_granted_scopes`). `Finish(sessionUser, state, code, googleErr)` → `Result`: the state is taken (single
  use); unknown, late or another user's → `expired`; `admin_policy_enforced` → `admin_blocked`; any other error or
  no code → `denied`; an exchange's `invalid_grant` → `expired`; the calendar scope not granted → `scope_missing`;
  the 6th account (`MaxAccounts` = 5, the same Google subject not counted) → `limit`; else one `ApplySystemFn`
  creates the account (UUIDv7; or updates email and state `ok` of the same subject's account), seals the refresh
  token bound to the account id into `calendar_account_secret` and upserts its `list` job due now, then
  `Jobs.MakeDue`. `Disconnect(ws, user, account)` (`ErrNotFound` unless the user's in ws): events purged in chunks of
  500, then one transaction (re-reading the account, the calendars and the events under the lock): the token into
  `calendar_revocation` (none for an account without a token: `worker dev-calendar-seed`'s), the jobs deleted, the remaining events, the calendars and the account purged,
  `pg_notify('tp_calendar_jobs')`. Push channels are left to expire (the webhook ignores unknown channels).
- **Tests:** `connect_integration_test.go` (dbtest + `googletest`).

## calendars/syncer

- **What:** `Syncer{Pool, Engine, Box, Providers, Now, Log, MaxOccurrences (10 000), ChunkSize (200)}` (by pointer);
  `Providers` by `calendar_account.provider` (an account of a provider the server lacks fails as unavailable and keeps
  its data). An account whose session is no `Lister` has a fixed set of calendars: its `list` job only keeps the roll.
  `SyncAccount(account)`: the whole calendar list (one call; its sync token is not used: lists are small), then
  `diff.Calendars`: gone calendars purged (events in chunks, then the calendar); one transaction applies the
  creates / updates, inserts each new calendar's `external_calendar_source` (provider id, zone), makes a shown new
  calendar's `events` job due, refreshes every calendar's zone, ensures the account's `roll` job
  (`NextRoll`: the owner zone's next midnight + 5 min) and marks the account synced. `SyncCalendar(calendar)`:
  events from the source's cursor (the provider says whether the answer is `Full`; `ErrNotFound` → the account's `list`
  job due, nothing else), stored in `calendar_source_event` in their own transaction
  (a full fetch replaces them all; a cancelled master or one-off deletes its row and its series' exceptions; a
  one-off ending before the window is not kept), then `write`: expand (`ErrTooMany` → load state `too_large`, its
  events purged by the diff), `diff.Events` against the stored occurrences, chunks through `ApplySystemFn`; the
  last chunk's transaction stores the new sync token, sets the load state (`loaded` / `too_large`) and marks the
  account synced, so a failure in between fetches again from the old token (nothing written twice: stable ids).
  `Roll(account)`: `write` for every calendar not `off`, no provider call and no synced mark. The window is the workspace owner's
  (`OwnerTimezone`, UTC when unset or unloadable). `provider.ErrInvalidGrant` marks the account `reconnect`
  (`ErrReconnect`); a row gone meanwhile (a disconnect) is `ErrGone`.
  The account is marked synced (state ok, `last_synced_at`) at most every 5 minutes.
- **Why `syncer`:** a package named `sync` would shadow the standard library's.
- **Tests:** `syncer_integration_test.go` (dbtest + `googletest`): first load, a moved meeting is one UPDATE, a
  cancelled instance, a declined one-off, a deleted series, a 410 writes nothing new, `invalid_grant`, a calendar
  removed, too large, the roll (one create, one purge, no Google call), the owner's zone, a failure between chunks,
  a disconnect meanwhile, 2 000+ occurrences within the 3 s budget (about 0.6 s on a dev Mac).

## calendars/syncer: the loop (`loop.go`)

- **What:** `Loop{S, Public, Poll, Workers (8), Lease (2 min), MaxSleep (60 s)}` (by pointer). `Pass` claims due
  `calendar_job` rows (`ClaimCalendarJobs`: `FOR UPDATE SKIP LOCKED` in a materialized CTE, a lease token, `Workers
  × 4` a claim; a workspace without access, its entitlement's `access_until` at or before the claim's now, has its
  jobs left due and unclaimed until payment: billing spec §5.3) and runs them `Workers` at a time, again while a claim returns jobs (a list sync's new calendars'
  `events` jobs run in the same pass). Kinds: `list` → `SyncAccount` then the list's push channel; `events` →
  `SyncCalendar` then the calendar's channel; `roll` → `Roll`. Finish (`FinishCalendarJob`, guarded by the lease):
  `ErrGone` deletes the job; `provider.ErrRefused` the third time in a row and an hour after the last success marks the
  account `reconnect` (a dead link: `Syncer.refused`), unless its secret was replaced meanwhile (`markReconnect` compares the
  sealed one); `ErrReconnect` is due again in an hour (no provider call while it waits); a failure
  backs off (1 min doubling to 1 h, ±50 %, `attempts`); a success is due after the safety poll (2 h with a live
  channel, 15 min without, `Poll` when set: dev) or, for a roll, `NextRoll`. A job made due while claimed
  (`UpsertCalendarJob` / `MakeCalendarJobsDue` set `again`) is due at once when finished, so a webhook during a run
  is never lost and a burst of webhooks costs one fetch. Channels (only with `Public`, an https origin, and a session that is a `Watcher`): made when
  missing or expiring within a day (`Watch` / `WatchList` to `{Public}/api/calendars/google/notify`, a random
  32-byte token), stored in `calendar_account_secret` / `external_calendar_source`, the old one stopped; failures
  only log (the 15-minute poll covers them). `Webhook(channel, token, state)`: the channel looked up in both
  tables, its token compared in constant time, a state other than `sync` makes its list / events job due;
  reports whether it matched. `MakeDue(account)` (= `connect.Jobs`): the list job due now. `Refresh(ws, user, account)` (the Refresh route, once a minute by
  `api/calendarapi`): every job of the account due now; `ErrGone` unless it is the user's in ws. `OnConnect(ws, user)`:
  accounts whose last fetch is older than 10 minutes get their list and events jobs due. `Maintain` (every 10
  minutes from `Run`): calendars hidden 30 days are unloaded (events purged, load state `off`, the events job, sync
  token, channel and source events gone); reconnect accounts 7 days without a fetch lose their events (the
  calendars stay); ok accounts with attempts but no success for 6 hours become `unreachable` (a success sets `ok`);
  the revocation outbox (`ClaimCalendarRevocations`: opened with the row's `account_id` as associated data,
  `Revoke`; 5 attempts with backoff, then dropped with a log); expired `calendar_connect` rows; a daily log line
  `calendar provider calls` (per `Counter`). `Run`: `LISTEN tp_calendar_jobs` on a hijacked connection (reopened with backoff),
  a pass, maintenance when due, sleep until the next due / lease end (`NextCalendarJobWake(now)`, which leaves out
  the due jobs and the leases of workspaces without access as the claim does: else an unclaimable due job, or a
  lease left behind by a failed finish and run out, would wake the loop at once forever; a payment is picked up within `MaxSleep`), a notification or `MaxSleep`. `Maintain`'s time rules
  are not paused (they follow the person's own state: a hidden calendar, a needed reconnect). `Hook` (`engine.OnApply`, wired by `cmd/server`): an `external_calendar` post-image shown while
  `off` makes its events job due; a `user_settings` change of `timezone` (pre-image vs post-image) makes the
  workspace's rolls due; both `pg_notify` on commit; the clock is the push's (`entity.NowFrom`).
- **Tests:** `loop_integration_test.go`: due jobs, a webhook burst = one fetch, a bad token, four loops and one job,
  backoff and unreachable, the 30-day drop, showing an off calendar, the 7-day drop, channels made / renewed /
  stopped (none without a public origin), the revocation outbox, a device's return, a zone change, a workspace
  without access neither claimed nor woken for, a run-out lease included (`TestClaimSkipsExpired`).

## Hardening (the final review, 2026-11-27)

- **No job takes the server down:** `Loop.sync` recovers a panic as the job's failure (backoff; the error names the
  runtime error or the panic's type, never a value). `PlainText` finds a script's or style's end by an ASCII
  case-insensitive match on the original bytes (`closingTag`: a lower-cased copy has other offsets for runes such as Ⱥ
  or the Kelvin sign). `Expand` recovers a panic of the rule library (`BYDAY=-6MO`) by dropping what the series added
  and keeping the master's own instance. NULs leave meeting links (`httpsOrEmpty`). Client errors name the method and
  the endpoint (`endpointOf`), never the path (a calendar id is an email).
- **Freshness:** a write refused with NOT_FOUND is `ErrGone` only when the calendar is really gone
  (`goneUnlessThere`); otherwise a retryable failure (the roll and a fetch overlap after midnight). `Roll` writes
  nothing for a reconnect account past `ReconnectDrop` (`ErrReconnect`) and re-expands only `loaded` / `too_large`
  calendars. `MakeDue` (a connect or reconnect) makes every job of the account due. A calendar whose access crosses
  free/busy loses its sync token and gets its events job due (a full fetch replaces the sources, spec §8).
- **Privacy:** every purge of the drops (`purgeCalendar`) and `connect.Disconnect` drops the content of the purged
  rows' earlier changes in the same transaction (`RedactExternalChanges`: `changes.row` NULL; a device behind reads
  such a change as a removal, the PURGE after it settles the same state).
- **Load:** system writes in chunks of 200 (about 100–120 ms of lock for 500 on a dev Mac against the spec's 50 ms); the
  account's synced mark at most every `StaleAfter` (10 minutes).

