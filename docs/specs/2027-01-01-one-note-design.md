# One kind of note

- **Status:** approved by the owner 2027-01-01 in the conversation (one kind of note; new ones from the page go to a list "Notes").
  Rules marked *(call)* are the agent's and his to change.
- **Changes:** [life pages](2026-12-31-life-design.md) §3, [notes](2026-11-20-notes-design.md), [ADR 0030](../adr/0030-notes.md).

## 1. Why

todopia has notes: a task without a checkbox, in a list, with tags, attachments, search and trash. The life pages brought notes of
their own: pretty cards with a pin and a life area, unknown to the calendar's lists and to search. A person who writes one does not
find it where the other is.

**Success:** every note is on the Notes page and in its list, whichever side wrote it. **Anti-goals:** thoughts flooding the Inbox;
a note losing what it can do in the calendar; a calendar-only person seeing anything new.

## 2. Approaches

1. **todopia's note, seen as cards** (picked): one store, search, trash, tags and attachments come free.
2. A link between the two stores: two copies to keep equal; rejected.
3. The pages' note grows lists, tags and files: everything built twice; rejected, as in ADR 0030.

## 3. What it is

- The Notes page shows every live note (`TaskStatus.NOTE`) of every list, nested ones too: pinned first, then the one changed last.
  A card has its list's colour and name, how long ago it changed, the title, its text and a pin.
- **Filters:** All, Pinned, then the lists that hold notes, in the sidebar's order. Life areas leave notes *(call)*: lists already say
  what area a note is of, and two such sets side by side explain nothing. The area pages no longer count notes.
- **Search** on the page looks in title and text, as today; `⌘F` finds them too.
- **Opening a card** opens todopia's full editor over the page: text, tags, files, list, "Convert to task", trash with Undo.
- **Pin:** one additive field on `Task`, `pinned`, kept only on a note: normalization clears it when a note becomes a task *(call)*.
  One migration.
- **A new note** from the page goes to the picked list; under All or Pinned, to the list "Notes". A note jotted down ("note …") and the
  notes card on Today do the same. A note left without a title and text goes away when it is closed.
- **The list "Notes"** is an ordinary list, made together with the first such note, in one undo step, named in the person's language. Its
  id is kept in `doc/notes`; if it was deleted, the next note makes a new one. Two devices that made one offline keep both, and later
  notes go to the one written last. It may be renamed, moved and given a colour.

`life_record`'s `notes` collection is removed from the web app and the server. The life pages are not released, so no user's note has
to be converted; a script turns those of the development stand into real ones.

## 4. Quality

Commands: "New note" opens the page's new note from `⌘K`. 29 languages, 16 themes, phone. A hundred long notes scroll smoothly. Tests:
order and filters, the list made once and again after a delete, one undo step, the pin's normalization on the server, an older client,
an empty note, and one e2e flow: write a note on the page, see it in the sidebar's list, pin it, convert it to a task, undo.

It starts when the one kind of goal has landed, since both touch the same files.
