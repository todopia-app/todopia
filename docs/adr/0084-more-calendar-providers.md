# ADR 0084 — More calendar providers

- **Status:** Proposed (2026-12-20), with the [more calendars spec](../specs/2026-12-20-more-calendars-design.md);
  accepted when the owner approves it. The number is settled at the merge.
- **Amends:** [ADR 0045](0045-external-calendars.md), decisions 1 and 5.

## Context

ADR 0045 built external calendars with one provider. The synced rows, the expansion, the diff and the job queue are
neutral; the sync runner, the connection and the push channels name Google. Outlook (by a published link), any other
calendar link and iCloud (CalDAV) have no OAuth grant, no push and no revocation, and both deliver iCalendar.

## Decision

1. **One interface, `calendars/provider`.** The runner, the loop and the connection pick the provider by
   `calendar_account.provider`. Push channels and revocation are optional parts only Google implements. No provider's
   name is tested outside its own package and the wiring in `cmd/server`.
2. **A service has one way to connect.** Outlook by its published link, iCloud by an app-specific password, Google by its
   consent. A Microsoft sign-in for calendars is not built: work accounts need an administrator's approval by default.
3. **A link is an account with one calendar**, its address the sealed secret, so state, refresh and removal are the same
   for every provider.
4. **A pasted address is fetched only through a guarded client** (public addresses checked at dial time, https, bounded
   redirects, size and time), shared with the assistants' metadata fetch as `platform/safehttp`.
5. **A client may also rename a link's calendar** (amends decision 1 of ADR 0045: until now only `hidden` and `color`).
6. **The server tells the client which providers it has** (`calendars` in `GET /api/auth/me`).

## Consequences

- Google's rows, ids and routes do not change; its tests keep their assertions.
- todopia stores app-specific passwords, which can open more than calendars. They are sealed, sent only to `icloud.com`
  and named in the privacy policy. If Apple's own sign-in opens to us, it replaces them.
- Links and iCloud are polled every 15 minutes: no change arrives faster than that.
