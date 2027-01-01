# ADR 0102 — One kind of note: todopia's, seen as cards

- **Status:** accepted 2027-01-01 (the owner approved the [design](../specs/2027-01-01-one-note-design.md)).
- **Context:** extends [ADR 0030](0030-notes.md) (a note is a task with the status `note`);
  [ADR 0096](0096-life-records.md), [ADR 0097](0097-pages-and-rail.md); the same step for goals is [ADR 0100](0100-one-kind-of-goal.md).

## Decision

1. **The Notes page shows todopia's notes** of every list, nested ones too; the life pages' own (`life_record` `notes`) go
   away. One opens in the full task editor, over the page.
2. **`Task.pinned`** (proto 29, migration 00068) is a note's only: `Normalize` clears it on any other status, and "Convert to
   task" clears it in its own step, so that undo brings it back. No protocol bump: an older client's masked updates leave it
   alone.
3. **Notes get a way of their own to be made**, which ADR 0030 left out: `note.new` from the page, Today and `⌘K`, and a jotted
   "note …". The sidebar keeps none.
4. **The list "Notes"** is an ordinary list, made in the step of the first such note. The life record `doc/notes`
   (`{"list": id}`) names it; of two records the later counts, and a list in the trash or gone is replaced by a new one.
5. **A new note exists from the moment it opens**, since the editor edits rows. Closed without a title, a text, a cover or a
   subtask it is taken back: `note.discard` sends the inverse of the step that made it (`History.creationOf`), the list with it
   unless something else is there, outside the history. An `undo: false` step that purges a row takes that row out of the undo
   and redo entries, so none is left that does nothing.

## Consequences

- "Changed last" is the row's `updated_at`: a move to another list or a pin counts as a change.
- A tab closed with an empty note open leaves it; it goes when it is opened and closed again.
- `web/scripts/notes-to-todopia.mjs` turns a stand's old records into notes; the column's CHECK still allows them.
