# ADR 0084 — A second calendar provider

- **Status:** Proposed (2026-12-20), with the [Outlook calendars spec](../specs/2026-12-20-outlook-calendar-design.md);
  accepted when the owner approves it. The number is settled at the merge.
- **Amends:** [ADR 0045](0045-external-calendars.md), decisions 2 and 5.

## Context

ADR 0045 built external calendars with one provider. The synced rows, the expansion, the diff and the job queue are
neutral; the sync runner, the connection, the push channels and the routes name Google. Microsoft differs where it
matters: it returns recurring events already expanded and only for a fixed range of dates, offers one push subscription
per mailbox, replaces the refresh token at every use and has no call to revoke it.

## Decision

1. **One interface, `calendars/provider`.** The runner, the loop and the connection work with it and pick the provider by
   `calendar_account.provider`. No `if microsoft` outside the provider's own package and the wiring in `cmd/server`.
2. **A provider may expand its own series** (amends decision 2 of ADR 0045). Its occurrences are stored as source events
   that name their series and original start, which `expand` already accepts; todopia's own expansion stays for providers
   that give rules. Clients still never expand anything.
3. **A cursor may cover a range.** The range's end is stored beside it (`external_calendar_source.events_through`), and a
   new round starts before the window reaches it.
4. **The provider says what it can watch.** Google: the list and every calendar. Microsoft: the account, whose notice
   makes all its shown calendars due. What is not watched is polled every 15 minutes.
5. **The server tells the client which providers it has** (`calendars` in `GET /api/auth/me`), so nothing is offered that
   answers `503`.

## Consequences

- Google's rows, ids, routes and redirect address do not change; its tests keep their assertions.
- A third provider (Apple over CalDAV, a calendar link) is a reader and a connection.
- Disconnecting a Microsoft account deletes everything at todopia, but the app stays listed in the person's Microsoft
  account until they remove it there; the confirmation says so.
