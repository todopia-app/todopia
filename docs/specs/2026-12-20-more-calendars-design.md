# More calendars: Outlook by link, iCloud, and any calendar link

Asked for by the owner on 2026-12-20: people who live in Outlook or iCloud see none of their meetings in todopia, which
shows only Google Calendar.
**Status:** approved by the owner on 2026-12-20. **Built** on `feat/outlook-calendar`; §8 still has
to be checked on live accounts. The shell budget is 209.75 KB ([ADR 0086](../adr/0086-shell-budget-calendar-providers.md)).
It extends [External calendars](2026-11-27-external-calendars-design.md) ("the first spec" below), whose behaviour holds
here unless this document says otherwise, and replaces its §12 (Apple Calendar, later readers).
[ADR 0084](../adr/0084-more-calendar-providers.md) (proposed) amends ADR 0045.
**(owner)** marks the owner's decisions; **[agent]** marks calls made while writing, for the owner to check. The facts
about Microsoft and Apple come from their documentation (§11); nothing was tried on a live account, and §8 lists what
has to be.

## 1. Intent

A person sees the meetings of their Outlook or iCloud calendar beside their tasks, read-only, as Google's show today.

**What the owner decided**
- Outlook connects by a published link, not by a Microsoft sign-in **(owner)**: most people use Outlook at work, and work
  accounts need an administrator's approval that a small product will seldom get (§2).
- iCloud Calendar is added too **(owner)**.
- A service has one way to connect, never two **(owner, for Outlook; the agent applies it to every service)**: a choice
  between "by link" and "by sign-in" would confuse people.

**Goals**
- Outlook, at work or at home: the person publishes a calendar, pastes its link, and its events appear and stay up to
  date.
- iCloud: one connection brings every calendar of the account, with nothing made public.
- Any other calendar that gives an ICS link (Fastmail, Proton, a team's or a school's calendar).
- A link that stops working says so and can be replaced without losing the calendar's colour and switch.
- Google Calendar behaves exactly as before.

**Non-goals**
- A Microsoft sign-in for calendars (§2). The Microsoft To Do import keeps its own.
- Writing to any calendar; answering invitations.
- CalDAV servers other than iCloud.
- iCloud Mail, Contacts and Reminders.
- Android and iOS: neither client ports external calendars yet, Google's included. Both skip the rows.
- The landing and the comparison pages. They may name Outlook and iCloud only after this ships.

**Anti-goals**
- A meeting shown at its old time because a link quietly died.
- The server used to reach addresses inside its own network through a pasted link.
- A leaked link or Apple password.

## 2. Approaches

| | Approach | Trade-off | |
|---|---|---|---|
| **A** | **Outlook by its published ICS link** | No approval of todopia by an administrator, nothing to register at Microsoft, and the same reader serves every calendar with a link. Costs: a few steps in Outlook's settings, one link per calendar, a limited range of dates, and anyone with the link sees the events. An organization can switch publishing off. | **chosen (owner)** |
| B | Outlook by a Microsoft sign-in (Graph) | One click and fast updates. But Microsoft's default policy keeps people from approving `Calendars.Read` and `Calendars.ReadBasic` themselves [CONSENT], so a work account waits for its administrator. Left for personal accounts, which are few. | dropped (owner) |
| **C** | **iCloud over CalDAV with an app-specific password** | Every calendar at once, private, and the events come in the same format as a link's. Costs: the person makes a password on Apple's site, and it opens mail and contacts too, not only calendars [APP-PASSWORD]. | **chosen** |
| D | iCloud by its "Public Calendar" link | Works with A's reader and no password. But one link per calendar, and the calendar becomes public to anyone with the link. A second way for iCloud would break "one way per service". | not offered; a pasted iCloud link still works under "Other calendar" |
| E | iCloud by Apple's own sign-in for mail, calendars and contacts | The best of all: no password. Apple runs it as a pilot by application, without public technical documentation [APPLE-PILOT]. | later, if Apple opens it: it replaces C's password |

## 3. Product behaviour

### 3.1 Adding a calendar

The Calendars window, Settings → Connected calendars and `⌘K` offer **"Add calendar…"** with four entries:

```
Google Calendar      → Google's consent, as today
Outlook              → the link steps below
iCloud Calendar      → the Apple steps below
Other calendar link  → the link field alone
```

With no account connected, the window shows the four as buttons, Google first [agent].

**Outlook**, a small dialog:

```
┌ Connect Outlook ──────────────────────────────┐
│ 1. Open Outlook's calendar settings ↗         │
│    (work or school · personal)                │
│ 2. Under "Publish a calendar", choose your    │
│    calendar and "Can view all details"        │
│ 3. Press Publish and copy the ICS link        │
│                                               │
│ [ Paste the ICS link                        ] │
│                                               │
│ Anyone with this link can see the calendar.   │
│ todopia keeps it encrypted.                   │
│ No "Publish a calendar"? ↗         [Connect]  │
└───────────────────────────────────────────────┘
```

- The button reads the link at once: the dialog closes on success, or says what is wrong ("This link opens a web page.
  Copy the one that ends in .ics").
- **The HTML link instead of the ICS one** is the likely mistake; the message above names it [agent].
- **Only "busy" titles:** when every event of an Outlook link is named as a free/busy word, the calendar's row says "This
  link shares only busy times. Publish it with all details to see the names." [agent]
- "No 'Publish a calendar'?" opens the help page: the organization has switched publishing off, and only its
  administrator can allow it.

**iCloud**: the dialog explains the app-specific password in three steps with a link to account.apple.com, then asks for
the Apple Account email and that password. The person's main Apple password is never asked for, and a password that has
not the form of an app-specific one (`xxxx-xxxx-xxxx-xxxx`) is refused in the browser before anything is sent, with the
reason [agent].

**Limits** [agent]: 5 sign-in accounts (Google and iCloud together) and 10 links per person.

### 3.2 In the Calendars window

- **iCloud** looks as a Google account does: its email, then its calendars, each with a switch. All calendars the person
  owns start shown, shared and subscribed ones hidden [agent].
- **Links** stand together under one heading, "Calendar links", one row each with a switch, a name and a colour. The name
  is the calendar's own (`X-WR-CALNAME`), else "Outlook calendar" or the link's host. "Rename…" in the row's menu changes
  it [agent].
- **A link's menu:** Colour, Show only this, Rename…, Replace link…, Refresh, Remove….
- The popover says where the event is from; a link has no "Open in …" button unless the event itself carries a web
  address.

### 3.3 What an event shows

Title, time, place, description, meeting link and repetition, as Google's. Two differences:

- **The person's answer** is not known for a link, so nothing is drawn hollow; events marked tentative in the calendar
  are. For iCloud the answer is read by the account's own addresses, and declined events are left out.
- **The range:** todopia's window stays 92 days back and 366 ahead, but Outlook publishes less: Microsoft documents three
  months each way by default [RANGE], people report about six ahead. The help page says so.

### 3.4 Freshness and failures

- Neither service can notify todopia. Links and iCloud are checked every 15 minutes, when a device returns after 10
  minutes, and on Refresh. How soon Outlook itself updates a published link is not documented (§8).
- **A link that stopped working** (gone, refused, or a web page instead of a calendar): after three failed checks in a
  row, an hour or more after the last good one, the row says "This link stopped working" with "Replace link…" [agent]. A single failure says nothing. The new link
  keeps the calendar's name, colour and switch.
- **iCloud's password revoked:** "Reconnect needed". Changing the main Apple password revokes all app-specific ones
  [APP-PASSWORD], so this will be common and the text says why.
- The service down, the 7-day and the 6-hour rules: as in the first spec, §5.7.
- **Removing** deletes the calendar, its events and the stored secret everywhere. The confirmation adds what todopia
  cannot do itself: unpublish the calendar in Outlook, or delete the password at account.apple.com.

### 3.5 Pages

- `/help/calendars`: the Outlook steps for work and personal accounts, what an administrator can have switched off, the
  range and the delay, the iCloud steps. `/help/google-workspace` stays.
- `/privacy`: "Who helps us" names the calendar services a person connects; a section says what is read from a link and
  from iCloud, that the link and the password are stored encrypted, what an app-specific password can open and that
  todopia reads only calendars with it, and how to end the access. "Connected Google calendars" in the assistants
  section becomes "connected calendars". Both change in the same commit as the feature.

## 4. Architecture

### 4.1 The seam

**Neutral already, untouched:** `calendars/model`, `expand` and `diff`; the source and job tables; the three synced kinds
and their codecs; claims, leases, backoff; the time rules; the web store, layout, switches and colours.

**Google-specific today, to become neutral:**

| Where | What is Google's | Becomes |
|---|---|---|
| `calendars/syncer` | the field `Google *google.Client`, `google.Err*`, its page types | providers by name, picked by `calendar_account.provider` |
| the loop | push channels and revocation called on the Google client | only for a provider that has them |
| `calendars/connect` | one OAuth flow, `ProviderGoogle` in three places | the account store and `Disconnect` shared; each provider's way in beside them |
| `platform/config` | calendars are on only with Google's client | on with the token key; Google also needs its client |
| `calendars/google` | `PlainText`, the hue angle, the meeting hosts, `clip` | a pure `calendars/text` package; Google's palette stays |
| `planner/calendar`, migration 00033 | `provider IN ('google')` | `'google', 'link', 'icloud'` |
| web | "Google" in about a dozen sentences, one connect command | by the account's provider, from one table in the lazy Calendars chunk |

Google's routes, rows and ids do not change, and its existing tests keep their assertions: they are the proof.

### 4.2 `calendars/provider`

`Provider.Open(account, secret)` gives a `Session` with `Events(request)`; what only some services have are optional
interfaces: `Lister` (a list of calendars), `Watcher` (push channels), `Revoker` and `Counter`. A page says whether it is
`Full`, and which items it replaces (§4.5). The errors are today's under neutral names, and `ErrRefused` for an address
that no longer gives a calendar. The package's `AGENTS.md` has the details.

### 4.3 `calendars/ical`: the format

Pure and fuzzed, used by both new providers: ICS bytes → `[]model.SourceEvent`.

- `VEVENT` only. The `UID` names the event; a `RECURRENCE-ID` makes it an exception of that series; `RRULE`, `RDATE` and
  `EXDATE` go to `expand` as Google's lines do; `STATUS:CANCELLED` is a cancellation. No change in `expand`.
- **Time zones:** an IANA name as it is; a Windows name ("W. Europe Standard Time", as Outlook writes) through a table
  generated from Unicode CLDR's `windowsZones` (the Go toolchain carries it); an unknown name by the offsets of the file's own `VTIMEZONE`; a time
  without a zone in the calendar's zone, else the person's.
- The lines of a rule carry zone names too and are rewritten the same way: the rule library knows only IANA names.
- The meeting link: the known hosts in the event's own conference fields, then the location, then the description.
- Attendees are read only to find the person's own answer, and not kept.
- At most 10 MB a file; the 10 000-occurrence cap holds.

### 4.4 `calendars/link`: any ICS address

- One link is one `calendar_account` with one calendar, so its state, its last check, Remove and the sealed secret are
  what they are for Google. The link itself is the secret: it is never synced, logged or shown again in full.
- `webcal://` is read as `https://`; plain `http` is refused.
- **The fetch is guarded against reaching inside our network:** public addresses only, checked at dial time, no proxy, at
  most 3 redirects, each one checked, 15 s, 10 MB. `identity/grant` has such a fetcher for assistants' metadata; its
  dialer moves to `platform/safehttp` and both use it.
- An unchanged file costs nothing: `If-None-Match` / `If-Modified-Since` when the server supports them, else a hash of the
  body, kept as the cursor. A changed one replaces the source rows; the diff writes the real differences.
- The same link twice is the same calendar (a hash of the address is the account's subject).

### 4.5 `calendars/icloud`: CalDAV

- `https://caldav.icloud.com`, then the host Apple names for the account. The password goes only to hosts under
  `icloud.com`; a redirect elsewhere is an error.
- Discovery once per connection (principal, calendar home, the person's addresses), then the list of calendars with their
  names, colours and access; only collections that hold `VEVENT`.
- Changes by `sync-collection` (RFC 6578) with the collection's token as the cursor, then `calendar-multiget` for the
  changed items; a refused token starts over. Standards only: Apple documents no API of its own for this.
- A removed item is known only by its address, so the item's address is kept with its source rows.

### 4.6 Routes

Behind the session, the Origin check, the write gate (billing) and per-user limits, as the first spec's §6.6:

| Route | What it does |
|---|---|
| `POST /api/calendars/link?ws=` | `{url}`: reads it and connects; `422` with `not_link`, `not_https`, `web_page`, `not_calendar`, `too_large`, `refused`, `unreachable` or `limit` |
| `PUT /api/calendars/accounts/{id}/link?ws=` | replaces a link; also `duplicate` |
| `POST /api/calendars/icloud?ws=` | `{email, password}`: connects, or renews the account with that email; `422 bad_password` |

`unreachable` is one answer for every network failure, so the route cannot be used to look around a network. Renaming a
link is a mutation of `external_calendar.name`, a third field a client may write, for links only.

### 4.7 Data and wire

- **Migration** 00056: the provider CHECK widened. iCloud's adds `calendar_source_event.item` (the CalDAV address, empty for
  the others). The count of failed checks is the job's own.
- **Proto:** `CALENDAR_PROVIDER_LINK = 2`, `CALENDAR_PROVIDER_ICLOUD = 3`. Additive. A web client from before the release
  shows the events with Google's wording until it reloads.
- **`GET /api/auth/me`** gains `calendars`, the providers this server has. Links and iCloud need only the token key, so a
  self-host gets them without a Google client.

## 5. Privacy and security

- Links and passwords are sealed as Google's tokens are (AES-256-GCM, bound to the account), never in a log, an error, a
  delta or an answer. Dialogs forget them when they close.
- An app-specific password opens more than calendars. The code path that holds it can speak only CalDAV to `icloud.com`,
  and the privacy page says what it could open.
- Nothing of an event in logs. Account deletion removes the secrets with the account; there is nothing to revoke at
  Apple or Outlook from our side.

## 6. Performance

- A link with no changes is one conditional request; five links cost about 480 requests a day. Checks are spread by the
  jobs' jitter and at most 8 run at once (the loop's workers), whatever the host.
- Parsing a 2 000-event file within 50 ms, its first load on a device within 3 s (the first spec's budgets).
- The web shell has about 0.1 KB left (ADR 0083): the dialogs and the provider table are lazy; a raise, if the
  measurement asks for one, is its own ADR.

## 7. Tests

- **Pure:** `calendars/ical` against synthetic files in the manner of Outlook, iCloud, Google and Fastmail (folded lines,
  Windows zones, unknown zones, all-day, exceptions, cancellations, moved instances across daylight saving, free/busy
  files, broken input) and a fuzz test; the CLDR table covers every Windows zone; the dialog's checks.
- **Integration**, with a fake calendar host and a fake CalDAV server: connect, a web page, the same link twice, the
  limit, an unchanged file writes nothing, a moved meeting is one UPDATE, a removed one, three failures and a replaced
  link, private and rebinding addresses and redirects to them refused, iCloud's discovery on another host, a refused sync
  token, a revoked password, a redirect outside `icloud.com`, removal, account deletion.
- **Google:** every existing test with its assertions unchanged.
- **e2e:** paste a link from a fake host, see its events, a change arrives, remove it; the same for iCloud.

## 8. Live checks before building

1. A work Outlook account: is "Publish a calendar" there, with all details? One company does not speak for all of them,
   but a missing entry in an ordinary one would put approach A in doubt.
2. The file Outlook gives for a work and for a personal account: zones, series, the range, what it says of answers.
3. How long after a change in Outlook the published file changes. Hours would make 15-minute checks pointless, and the
   dialog would have to say it.
4. iCloud over CalDAV with an app-specific password: sync tokens, colours, shared calendars.

Items 2 to 4 can be done with one's own accounts. The person signs in, publishes and makes the password themselves.

## 9. Size and order

1. The seam, on Google alone, with no visible change.
2. `ical`, `link`, the Outlook and "Other calendar" dialogs, the pages. Useful by itself.
3. `icloud` on the same format.

About 3 500 lines, half of them tests; steps 1 and 2 are about two thirds. Each step can ship by itself.

## 10. Later

- **Next, a step of its own after this branch (owner, 2026-12-20): "Show full history"**, a switch per calendar in its `⋯`
  and in Settings → Connected calendars, off by default (the window stays 92 days back). For Google and iCloud; not for
  links, which publish a few months only. A history over the 10 000-occurrence cap shows as far back as fits and says from
  which date. It needs a full read of the calendar (one-offs from before the window are not stored today) and the device
  budgets measured with it. It shows events, it does not turn them into tasks.
- Apple's own sign-in for iCloud, if its pilot opens (approach E).
- Other CalDAV servers (Nextcloud, Fastmail with a password), if people ask.
- A Microsoft sign-in, if people with personal accounts ask.
- The names on the landing, the comparison pages, the in-app tour and the Pro features, once this is live.

## 11. Sources

- [CONSENT] https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies (updated 2026-12-07)
- Publishing a calendar: https://learn.microsoft.com/en-us/exchange/sharing/publish-subscribe-calendars,
  https://support.microsoft.com/en-us/outlook/share-your-calendar-in-outlook-on-the-web; switched off by the
  organization:
  https://learn.microsoft.com/en-us/troubleshoot/exchange/outlook-on-the-web-issues/publish-calendar-option-missing-from-calendar-settings
- [RANGE] https://learn.microsoft.com/en-us/powershell/module/exchange/set-mailboxcalendarfolder?view=exchange-ps; six
  months by people's reports:
  https://learn.microsoft.com/en-gb/answers/questions/1531591/how-to-view-published-shared-calendar-more-than-6
- [APP-PASSWORD] https://support.apple.com/en-us/102654 (read through a search result: Apple's site refused the fetch)
- [APPLE-PILOT] https://support.apple.com/en-us/121539, https://developer.apple.com/forums/thread/825772 (the same)
- iCloud's public calendars: https://support.apple.com/guide/icloud/share-a-calendar-mm6b1a9479/icloud
- RFC 5545 (iCalendar), RFC 4791 (CalDAV), RFC 6578 (collection sync); Unicode CLDR `windowsZones`
