# Outlook calendars: Microsoft as the second calendar provider

Asked for by the owner on 2026-12-20: people whose Microsoft To Do apps retire live in Outlook, and todopia shows only
Google Calendar beside the tasks.
**Status:** draft, waiting for the owner's approval. Nothing is built.
It extends [External calendars](2026-11-27-external-calendars-design.md) ("the first spec" below), whose behaviour holds
here unless this document says otherwise. The decisions that amend [ADR 0045](../adr/0045-external-calendars.md) are in
[ADR 0084](../adr/0084-second-calendar-provider.md) (proposed).
Decisions marked **(owner)** are the owner's; **[agent]** marks calls made while writing, for the owner to check.
Microsoft's facts were read in its documentation on 2026-12-20 (§12 lists the pages). Nothing was tried against a live
account: §9 lists what has to be.

## 1. Intent

A person connects their Microsoft account and sees its calendar events beside their tasks, read-only, the way Google's
events show today **(owner)**.

**Goals**
- A personal Microsoft account (outlook.com, hotmail.com, live.com) connects, its events appear and stay up to date, and
  a disconnect removes them from every device.
- A work or school account connects when its organization allows it. When it does not, the person learns why and what to
  send to their administrator.
- Google Calendar behaves exactly as before.
- The code has one pipeline with two providers, not a Google pipeline with a Microsoft branch.

**Non-goals**
- Writing to Outlook: creating, moving or answering meetings.
- Calendars opened from another person's mailbox (`Calendars.Read.Shared`), Microsoft 365 group calendars, rooms,
  on-premises Exchange, national clouds.
- Outlook category colours: they need one more permission (`MailboxSettings.Read`) for a small gain.
- Calendar links (ICS) and Apple Calendar: the first spec's step 2 and §3's approach C.
- Android and iOS: neither client ports external calendars yet, so neither shows Google's events or Microsoft's. Both
  skip the rows (`apps/android/sync/AGENTS.md`, `TPSync/Kind.swift`).
- The landing and the comparison pages. They may say "Outlook" only after this ships.

**Anti-goals**
- Promising "works with Outlook" to people at work whose organization then blocks it, without saying so first.
- A meeting shown at its old time, or a lost connection nobody is told about (the first spec's anti-goals).

## 2. What Microsoft gives, and what differs from Google

| | Google Calendar today | Microsoft Graph v1.0 |
|---|---|---|
| Incremental sync | a sync token over the whole calendar | `calendarView/delta`, bound to a fixed range of dates: the range is inside the token [DELTA-GUIDE] |
| Recurring events | masters, exceptions and cancellations; todopia expands them | already expanded: single events, occurrences, exceptions [DELTA] |
| An event removed | `cancelled` | `@removed`, also sent for changes outside the range [DELTA] |
| Push | a channel per calendar and one for the calendar list | one subscription, on `/me/events`; nothing for the list of calendars [PUSH] |
| Push lifetime | 7 days | 7 days (10 080 minutes), renewed in place [SUB] |
| Refresh token | stays the same | a new one with every use; 90 days without use ends it [REFRESH] |
| Revoking on disconnect | an endpoint | none: todopia deletes the token, the person removes the app at Microsoft |
| "Ticked" calendars | `selected` in the list | no such field |
| Limits | a quota per project and day | per mailbox: 10 000 requests in 10 minutes, 4 at once [LIMITS] |

Two points in the documentation contradict each other, so the design holds whichever is true:

- The v1.0 page of `calendarView/delta` says "primary calendar"; the guide says any specified calendar.
- The overview says `/me/events` notices cover the whole mailbox; a Microsoft answer says the primary calendar only.

### 2.1 Work accounts are blocked by default

This decides how much the feature is worth. Microsoft's default consent policy, also the default of every new
organization, lets people approve permissions for themselves except a list that names **`Calendars.Read` and
`Calendars.ReadBasic`** [CONSENT]. An administrator has to approve todopia for the organization first, unless the
organization changed its policy. Asking for the smaller permission does not help, and no exemption for verified
publishers is listed. Organizations that do let people approve apps may still send an unverified one to an administrator
[STEP-UP].

Personal accounts have no administrator. No block, cap or review for them is documented; the consent screen says
"unverified".

How many people use Outlook's calendar compared with Google's could not be verified: no reputable public count was
found. No text may quote a share.

## 3. Approaches

| | Approach | Trade-off | |
|---|---|---|---|
| **A** | **A Microsoft reader on `calendarView/delta`, behind one provider interface** | Microsoft expands the series, so there is no second recurrence engine and no Windows-zone table. The token's fixed range has to be renewed about once a month (§5.3). | **recommended** |
| B | Fetch masters and exceptions and expand them as Google's | v1.0 has no delta for masters (beta only), so every check lists a calendar whole; Microsoft's recurrence patterns need a translation to RFC 5545 and its Windows zone names a mapping. | dropped |
| C | No Microsoft sign-in: the person publishes the calendar in Outlook and pastes its ICS link | No registration and no approval by todopia's side, and one reader would serve Fastmail, Proton and public calendars too. But the setup takes several steps in Outlook's settings, the link is a secret anyone can open, an administrator can forbid publishing [PUBLISH], changes arrive late, and the person's answers are missing. | a later step for blocked work accounts |
| D | A, with `Calendars.ReadBasic` | No descriptions, and no push: a subscription needs `Calendars.Read` [SUB-CREATE]. It does not avoid §2.1. | dropped |

**Permissions:** `openid profile email offline_access Calendars.Read`, all delegated.

## 4. Product behaviour

Only what differs from the first spec.

### 4.1 Connecting

- **Where:** the Calendars window and Settings → Connected calendars offer "Connect Google Calendar" and "Connect Outlook
  Calendar"; `⌘K` has both. Each shows only when the server has that provider's keys, so a self-host with Google alone
  looks as it does today.
- **With an account connected**, the window's "Add Google account" becomes "Add account", a menu of the two [agent].
- **The flow** is Google's: Microsoft's account picker and consent, then back to the Calendars window with the new
  account's calendars loading.
- **A work account:** under the Outlook button, a quiet "Work or school account?" opens the help page (§4.5). It stands
  before the redirect on purpose: a blocked person probably stays on Microsoft's "Need admin approval" page and never
  comes back with a result.
- **At most 5 accounts** per person, both providers together [agent]. The notice becomes "You can connect up to 5
  calendar accounts."

### 4.2 Calendars

- **Shown at first** [agent]: the default calendar and the person's own calendars that they can edit. Birthdays,
  holidays and calendars shared by others start hidden. Microsoft does not say which calendars are ticked in Outlook.
- **Colours:** the calendar's custom colour (`hexColor`) by the same hue rule as Google's, else Outlook's named colour by
  a table (`lightTeal` → green, `lightBrown` → orange and so on); `auto` is blue, as Outlook draws it [agent].

### 4.3 Events

- **Left out:** declined and cancelled meetings, as with Google.
- **Hollow** (no answer yet, or "maybe"): `notResponded` and `tentativelyAccepted`. The person's own events carry no
  answer.
- **Out of office** comes from `showAs: oof`. "Working elsewhere" stays an ordinary event: in Outlook it marks real
  meetings [agent].
- **Join:** the Teams link of `onlineMeeting`, else the first known meeting link in the location, else in the body
  (Outlook's Zoom add-in writes it there) [agent].
- **The popover's link** reads "Open in Outlook ↗".

### 4.4 Freshness and failures

- A change in the default calendar usually appears within a few minutes: Microsoft notifies todopia. The other calendars
  are checked every 15 minutes, on "Refresh" and when a device returns. The help page says so.
- "Reconnect needed" and "Can't reach Outlook" follow the first spec's rules (§5.7 there). Reconnect goes to the
  account's own provider.
- **Disconnect** removes the account, its calendars, events and token at once. Microsoft has no way for an app to end its
  own access, so the confirmation adds: "To remove todopia from your Microsoft account too, open its app permissions",
  with the link.

### 4.5 The help page and the privacy page

- `/help/microsoft-365` (like `/help/google-workspace`): why a work account may be blocked, what todopia asks for, and
  the administrator's approval link (`/organizations/v2.0/adminconsent` with todopia's client id) to forward.
- `/privacy`: Microsoft under "Who helps us" beside Google Calendar, and a "Microsoft user data" section in the form of
  the Google one (what is read, where it is stored, how it is deleted, where to remove access). "Assistants do not
  receive the events of your connected Google calendars" becomes "connected calendars". Both pages change in the same
  commit as the feature.

## 5. Architecture

### 5.1 The seam

**Neutral already, untouched:** `calendars/model`, `expand` and `diff`; the source, job and revocation tables; the three
synced kinds and their codecs; the job claims, leases and backoff; the time rules (30, 7 days, 6 hours); the web store,
layout, switches and colours.

**Google-specific today, to become neutral:**

| Where | What is Google's | Becomes |
|---|---|---|
| `calendars/syncer` | the field `Google *google.Client`, `google.Err*`, its page types, "sync token" | `Providers map[string]provider.Provider`, picked by `calendar_account.provider` |
| `calendars/syncer` loop | a channel per calendar, the webhook path, `Stop` | the provider says what it can watch (§5.4) |
| `calendars/connect` | one OAuth config, `ProviderGoogle` in three places | one connector per provider over a shared store and `Disconnect` |
| `api/calendarapi` | `/google/` routes, Google's headers | `/{provider}/connect` and `/callback` shared; `/google/notify` and `/microsoft/notify` each with its own handler |
| `platform/config` | calendars are on only with Google's client | on with the token key and at least one provider |
| `calendars/google` | `PlainText`, the hue angle, the meeting hosts, `clip` | a pure `calendars/text` package both readers use; Google's palette stays |
| `planner/calendar`, migration 00033 | `provider IN ('google')` | `'google', 'microsoft'` |
| web | the connect command's address, "Google" in about a dozen sentences, the help link | by the account's provider, from one table in `model/external-calendars.ts` |

Google's routes, stored rows, ids and redirect address stay the same: nobody reconnects.

### 5.2 `calendars/provider`

The interface and its errors; no I/O of its own:

```go
type Provider interface {
	// Token trades a refresh token for an access token. Refresh is the new refresh token to keep, "" when unchanged.
	Token(ctx context.Context, refresh string) (Token, error)
	Calendars(ctx context.Context, access string) ([]model.Calendar, error)
	// Events reads the changes since Cursor, or everything in the window when it is empty.
	Events(ctx context.Context, access string, r EventsRequest) (EventsPage, error)
	// Watch makes or renews the push channel of a target; ErrNotWatchable when the provider has none for it.
	Watch(ctx context.Context, access string, t Target, old *Channel) (Channel, error)
	Stop(ctx context.Context, access string, c Channel) error
	// Revoke ends the grant at the provider; nil where there is no such call.
	Revoke(ctx context.Context, refresh string) error
}
```

Errors: `ErrInvalidGrant`, `ErrUnauthorized`, `ErrCursorGone`, `ErrRateLimited` (with the provider's wait when it gave
one), `ErrNotFound`, `ErrUnavailable` (today's six, renamed) and `ErrMisconfigured`: todopia's own client secret is
wrong or expired. That one backs off and is logged as an error; it never asks the person to reconnect.

The Google client changes only its names and signatures. Its tests, and the syncer's tests against `googletest`, keep
their assertions: they prove that Google did not change.

### 5.3 `calendars/microsoft`: events

- **The range:** a first load asks for the window (92 days back, 366 ahead) plus 35 days ahead. The answer's `deltaLink`
  is the cursor and the range's end is stored beside it. When the window gets within 2 days of that end, about once a
  month, the next fetch starts a new round; the diff writes only real differences. The daily roll works from the stored
  rows without a call, as for Google.
- **Into the existing model without touching `expand`:** an occurrence or an exception becomes a `SourceEvent` with
  `RecurringID` = `seriesMasterId` and `OriginalStart`. That is what `expand` already accepts as an exception whose
  series is absent: one row, marked recurring, with a stable id. A single event is a one-off. `@removed` is a
  cancellation without a series, which deletes the stored row; an unknown id deletes nothing. A `seriesMaster` row is
  skipped.
- **Stable ids:** every request carries `Prefer: IdType="ImmutableId"` [IMMUTABLE], so an event keeps its id.
- **Times:** asked for in UTC. The person's view zone draws them, and todopia expands nothing, so the stored zone is
  `UTC` and no Windows-to-IANA table is needed.
- **All-day events:** the date part of `start` and `end` is the floating date (end exclusive → inclusive) and is never
  converted. If the live check (§9) shows shifted values, the event's original zone decides.
- **A 410 or a lost sync state** starts a full round, as Google's 410 does.
- **The cursor is a URL:** it is followed only when it starts with the API's own base address.
- **Bounds:** pages of 200; a round stops at twice the 10 000-occurrence cap and the calendar shows "Too many events".
  At most 3 requests at once per account (Microsoft allows 4); `Retry-After` sets the wait.
- Bodies and attendees arrive because delta accepts no `$select`. Only the model's fields are kept: the description as
  plain text of at most 8 KB, the person's own answer, never the list of attendees.

### 5.4 Push

- One subscription per account on `/me/events`, kept in the account's channel columns (Google uses them for its calendar
  list). It is renewed in place a day before its end: Microsoft refuses a second one on the same resource.
- `POST /api/calendars/microsoft/notify`: a `validationToken` is echoed as `text/plain` (at most 1 KB, `nosniff`); every
  other call answers `202` at once. The subscription id is looked up and `clientState` compared in constant time, as
  Google's channel token is.
- A match makes the events jobs of **all** the account's shown calendars due, because a notice does not name the
  calendar. A burst costs one fetch per calendar (the jobs' `again` flag).
- Lifecycle notices: `missed` fetches, `subscriptionRemoved` makes a new subscription, `reauthorizationRequired` renews.
- The safety poll is 15 minutes for every calendar but the default one (2 hours with a live subscription). Five
  calendars cost about 450 calls a day, far below the mailbox's limit.

### 5.5 Sign-in and tokens

- **Built on the shared Microsoft sign-in** of the Microsoft To Do import (another branch of the same base): its
  authorize URL with PKCE, code exchange, ID-token check, configuration and fake server. This feature adds the calendar
  permission, `offline_access`, its own redirect address and the stored, refreshed token. If that branch does not land,
  the piece is built here, in the same place.
- **It must sit below layer 5:** `imports` and `calendars` may not import each other. Proposed: `platform/msidentity`.
- **The account's identity** is `tid` and `oid`; the email is only its label, because Microsoft lets it change.
- **Rotating tokens:** the new refresh token is sealed and stored before the access token is used. One refresh at a time
  per account in a process; two processes may overlap safely, since the old token stays valid.
- `invalid_grant`, `interaction_required` and `consent_required` mean "Reconnect needed". The code branches on `error`
  only, never on Microsoft's AADSTS numbers.

### 5.6 Data and wire

- **Migration** (the next free number when it is written): the two provider CHECKs widened; `calendar_connect.provider`
  (default `google`); `external_calendar_source.events_through` (the cursor's range end, NULL for Google).
- **Proto:** `CALENDAR_PROVIDER_MICROSOFT = 2`; additive, no new protocol version. A web client from before the release
  shows the events with Google's wording until it reloads.
- **`GET /api/auth/me`** gains `calendars: ["google", "microsoft"]`, the providers the server has, as `attachments` is
  there today. A cached answer without it means Google.

### 5.7 Web

`calendars.connect` takes `{provider}` (absent = Google) and lists one variant per configured provider. The shell has
about 0.1 KB left (ADR 0083): the provider table goes to the lazy Calendars chunk, and a raise, if the measurement asks
for one, is its own ADR.

## 6. Privacy and security

- Tokens sealed as Google's are; nothing of an event, a token or a delta link in a log or an error.
- Microsoft's API terms ask for the least data, deletion when the person leaves and a privacy statement [TERMS]. The
  disconnect, the account deletion and the privacy page meet them.
- The webhook echoes only the validation token and trusts only a stored subscription id with its secret.

## 7. The owner's setup

One registration serves the To Do import and this feature; that session gives the steps. Outlook adds:

1. The delegated permission `Calendars.Read`, and `offline_access`.
2. The redirect addresses `https://todopia.app/api/calendars/microsoft/callback`,
   `https://todopia.app/help/microsoft-365` (an administrator's approval returns there) and
   `http://localhost:5173/api/calendars/microsoft/callback`.
3. The client secret in the server's environment, and a reminder before it expires (24 months at most): an expired
   secret stops every Microsoft calendar until it is replaced.

Publisher verification (the blue badge) needs a Partner Program account of a registered business [VERIFY]. It is not
needed to ship and does not lift §2.1.

## 8. Tests

- **Pure:** the reader against synthetic Graph JSON (single, all-day, several days, occurrence, exception, cancelled,
  declined, tentative, out of office, removed, a stray master, missing fields, Teams / Zoom links, HTML bodies) and a
  fuzz test; the colour table; `expand` over a Microsoft series moved out of and back into the window.
- **Integration** (`microsofttest`, a fake Graph and sign-in): connect, an unknown state, a missing permission, the sixth
  account, the first load, a moved meeting as one UPDATE, a removed one, a new round that writes nothing, 410, a rotated
  token stored, `invalid_grant`, an expired client secret that does not ask for a reconnect, 429 with `Retry-After`, the
  validation echo, a wrong `clientState`, the lifecycle notices, disconnect, account deletion.
- **Google:** every existing test passes with its assertions unchanged.
- **Web:** both offers by the server's list, each account's wording, Reconnect to the right provider.
- **e2e:** the connect flow against the fake Microsoft: connect, events on the calendar, a change arrives, disconnect.

## 9. Live checks before building

These need the registration and about an hour. An answer that breaks §5 returns to the owner.

1. `calendarView/delta` on a second calendar in v1.0, on a personal account. If it is refused, other calendars list their
   window every 15 minutes and the diff does the rest.
2. Whether `/me/events` notices come for a second calendar.
3. All-day events created in a zone far from UTC.
4. A work account in an organization with Microsoft's defaults: what the person sees and whether they come back.
5. Which link opens an event in today's Outlook, for both kinds of account.

## 10. Size and order

Roughly 3 000 lines, about half of them tests: the seam (server only, no visible change) first, then the reader and its
fake, the connection, push, the web, and the pages. The seam is its own commit and can be checked on Google alone.

**Recommendation: after the launch.** People at work are the ones most likely to live in Outlook, and most of them will
meet their administrator's approval first, so the feature helps mainly personal accounts. It also rewrites the seams of a
Google sync that works, in the days when a regression costs most. Microsoft To Do retires on 2027-06-30, which leaves
time. Before the launch, only the registration and §9 are worth doing: they are shared with the To Do import and tell
whether this design holds.

## 11. Later

- Approach C, the ICS link, for blocked work accounts and every other calendar service.
- "Outlook" on the landing, the comparison pages, the in-app tour and the list of Pro features, once this is live.

## 12. Sources

- [CONSENT] https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies (updated 2026-12-07)
- [STEP-UP] https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-risk-based-step-up-consent
- [DELTA] https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0
- [DELTA-GUIDE] https://learn.microsoft.com/en-us/graph/delta-query-events
- [PUSH] https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview
  and, for the primary calendar only, https://learn.microsoft.com/en-us/answers/questions/1692338/not-getting-webhook-notification-from-manually-cre
- [SUB] https://learn.microsoft.com/en-us/graph/api/resources/subscription?view=graph-rest-1.0
- [SUB-CREATE] https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions?view=graph-rest-1.0
- Webhooks and lifecycle notices: https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks,
  https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events
- [LIMITS] https://learn.microsoft.com/en-us/graph/throttling-limits
- [IMMUTABLE] https://learn.microsoft.com/en-us/graph/outlook-immutable-id
- The event and calendar resources: https://learn.microsoft.com/en-us/graph/api/resources/event?view=graph-rest-1.0,
  https://learn.microsoft.com/en-us/graph/api/resources/calendar?view=graph-rest-1.0
- [REFRESH] https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens
- ID token claims: https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference
- An administrator's approval: https://learn.microsoft.com/en-us/entra/identity-platform/v2-admin-consent
- [VERIFY] https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview
- [TERMS] https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use
- [PUBLISH] https://learn.microsoft.com/exchange/sharing/publish-subscribe-calendars
