# ADR 0045 — External calendars

- **Status:** Accepted (the owner's approval of the external calendars spec, 2026-11-27).
- **Context:** [External calendars](../specs/2026-11-27-external-calendars-design.md) (Google in step 1, Apple in
  step 2). Builds the seam the foundation reserved (foundation §14: "a new entity kind + read-only source in
  `sync`"); extends invariants 3, 4, 5 and 11 of the root `AGENTS.md`; builds on ADR 0022's server writes
  (`Engine.ApplySystem`) and ADR 0037's server-minted ids.

## Context

The owner wants the meetings of a work Google calendar on the todopia calendar, beside the tasks, live, with each
calendar shown or hidden in one click on every device. A one-time import into tasks (the TickTick import's §13 idea)
is not that product: meetings move in Google after they are copied. Fetching the visible range from the server (or
from Google in the browser) would make the calendar wait on the network (invariant 1) and be written twice (web,
Android).

## Decision

1. **A read-only mirror in the sync stream.** Three new entity kinds, `calendar_account`, `external_calendar` and
   `external_event` (proto `EntityKind` 7–9, protocol version 8). The server writes them with system mutations
   (`entity.WithSystem`) through the engine's apply path, so devices receive them as deltas and keep them in their
   stores like tasks. A client may only UPDATE an external calendar's `hidden` and `color` (preferences, no undo
   step, ADR 0011); every other client mutation of the three kinds is refused.
2. **Events are occurrences.** Recurrence stays on the server: Google's events are kept in a server-only source
   table and expanded (full RFC 5545) into one `external_event` per occurrence inside a window of 92 days back to
   366 days ahead, rolled daily. Clients never expand an external event.
3. **Server-minted ids (invariant 5).** Accounts get UUIDv7; calendars and occurrences UUIDv5 of their provider
   identity, so re-expanding an instance yields the same row and a diff writes only real changes.
4. **Not trashable, hard-deleted by the server (invariant 11).** The rows are never in the Trash; the server purges
   them (a calendar removed or hidden for 30 days, the window rolling past, a disconnect, the account deleted).
5. **A block of its own.** `server/internal/calendars` (layer 5, beside `notify` and `imports`): the provider
   readers, the expansion, the diff, the connection (OAuth, encrypted refresh tokens) and the job loop. Not
   `imports`: an import copies once into tasks; this mirrors continuously into read-only rows.
6. **Old clients stay accepted.** `MinVersion` stays 7: the web and Android engines skip changes and snapshot rows
   of kinds they do not know, so a version-7 client simply shows no events.

## Consequences

- The change log carries Google's churn, bounded by the diff (only real differences) and the window.
- A device holds the events of the calendars it may show; calendars never shown or hidden for 30 days are not
  synced, which bounds devices with many shared calendars.
- Meeting data is stored on the server: encrypted tokens, nothing of an event in logs, everything deleted on
  disconnect and with the account (spec §8).
