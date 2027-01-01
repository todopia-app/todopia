# ADR 0101 — Assistants on the life pages: two closed doors, writes built under the lock, an undo that purges only what nobody touched

- **Status:** accepted 2027-01-01 (the scope and the two switches are the owner's; the rules are the agent's call and his to change).
- **Context:** [spec](../specs/2027-01-01-assistants-life-design.md); extends [ADR 0072](0072-assistant-writes-and-undo.md),
  [ADR 0096](0096-life-records.md), [ADR 0099](0099-money-accounts.md).

## Decision

1. *(Amended by [ADR 0103](0103-assistants-do-everything.md): the two are asked on the consent page, ticked for a first assistant; the
   columns' default stays closed.)* **Money and Journal are closed by default.** Two settings of the person open them; no tool writes settings. A closed page answers
   with where to open it and nothing else, in `undo_change` too. A mood is part of the Journal: it is one record with the words.
2. **`Engine.ApplyFn` builds the mutations inside the push**, after the workspace lock, with the person's gate, validation, hooks and
   log as `Apply`. A life record is one document: one changed from a copy read before the lock would drop what another device wrote
   in between. Tasks keep `Apply`: their masks are field by field.
3. **The server reads the records' meaning in `planner/life`**, a small port of `web/src/lib/life/domain` for what the tools touch.
   ADR 0096 §2 stands: the engine still checks the envelope only. Shared cases in `proto/testdata/life/` hold both together.
4. **Undo goes by groups of fields inside the document**, compared by value. A created record is purged only while it is unchanged,
   since a life record has no trash; otherwise it is kept and counted. Of purged duplicates only the one that counted comes back.
5. **Removal is a tool of its own**, the only destructive one, so that an assistant need not ask before every tick.

## Rejected

- A tool per collection, or one that reads and writes raw records: the assistant would have to know what `_o`, `_d` and a check mean.
- Comparing versions and trying again instead of building under the lock: the same engine change, and a busy phone could starve it.
- The whole document as the unit of undo: a mood picked in the evening would keep the morning's text from being undone.

## Consequences

- Migration 00067, two columns of `user_settings`. Android and iOS neither show nor write them (their updates are masked).
- A rule of the pages that changes in `domain/` changes in `planner/life` and the corpus with it.
- The workspace is locked while records are read and the change is built: a few milliseconds over some thousand expenses.
  Exchange rates and covers are fetched before it.
