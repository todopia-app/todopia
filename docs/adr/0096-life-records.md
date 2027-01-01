# ADR 0096 — Life pages keep their data in one generic synced kind, `life_record`

- **Status:** accepted 2026-12-31 (the agent's decision under the owner's request to build without questions; his to change).
- **Context:** [life pages spec](../specs/2026-12-31-life-design.md); root invariants 3, 5, 7, 9, 11;
  [ADR 0007](0007-link-rows-hard-deleted.md), [ADR 0069](0069-goals.md) §2.

## Context

The life pages hold about ten kinds of things (habits, books, journal days, spending, budgets, notes, pins, …). The server
does nothing with any of them but keep and send them: no reminders, no recurrence, no cross-row rules. A typed entity each
would be ten tables, codecs, mask tables and mappers on every client, and a migration for every new field.

## Decision

1. **One kind** `ENTITY_KIND_LIFE_RECORD = 13`: `{id, workspace_id, collection, key, data, created_at, updated_at}`.
   `data` is a JSON object as text, at most 128 KB. Protocol 11; the server's minimum stays 7.
2. **The server validates the envelope only**: a known `collection`, a key of 1–128 characters, a JSON object, the size.
   Meaning is checked by the reader (`life/repair.ts`), which every record passes.
3. **Same key twice is allowed** (as check-ins, ADR 0069 §2): ids are UUIDv7, two offline devices may both CREATE
   `moods/2026-12-31`. Readers take the row that arrived last; a write updates that row; a delete purges every row of the
   key. No upsert rule enters the engine.
4. **A delete is a PURGE**, not the trash; undo re-creates the row with its id. DELETE and RESTORE are INVALID.
5. **The conflict unit is the record**, not a field of it: one page of the journal, one habit, one book.
6. **Pictures are not attachments**: an attachment belongs to a task (ADR 0022). `life_photo` is a small table of its own
   with the object in the same store and the same quota.

## Rejected

- Typed kinds per thing: right as soon as the server must act on one of them (a habit reminder). Such a kind then leaves
  `life_record`; the collection's records are migrated by the client that owns them.
- `jsonb`: it refuses `\u0000` with a database error and reorders keys; the server never queries inside.
- Chill Planner's own sync beside todopia's: two outboxes, two orders, no common undo.

## Consequences

- Every client re-bootstraps once. Android and iOS skip the unknown kind.
- The JSON export includes the records; the pictures' bytes stay out of it, as attachments' do. The account's deletion
  removes both.
- Without access (billing) records are held in the outbox like tasks.

## Written by nobody's hand

Three rules keep two devices from undoing each other; each was a bug first (2026-12-31, `life/book.test.ts`):

- **Midnight is never written**: the new day is assembled from the records, after what was changed before it is written
  under its own day. A laptop that wakes in the morning would otherwise put its stale evening over the phone's.
- **A count writes when a task changes**, not when a record arrives: two devices in two zones count a day differently and
  would correct each other for ever.
- **The first streak waits for the server** (`Book.caughtUp`): a device whose cache is older than the account's first
  habit would begin a streak of 0 over a month of days.
