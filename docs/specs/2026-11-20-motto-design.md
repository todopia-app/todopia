# Motto — one line always in view

Owner-approved 2026-11-20 (brainstorm in chat). A small change: this is the short design.

## Intent

One line of the user's own text — a thought of the day or the week, e.g. "not to win, but not to lose" —
always in front of their eyes, to keep them motivated. A click edits it in place. No history, no rotation
by day: the line stays until the user changes it.

## Goals

- The line sits in the centre of the top bar on a wide screen, always visible on the home screen.
- A click turns it into an input in place; it is synced to every device of the user.
- It never waits on the network (invariant 1) and costs the shell nothing.

## Non-goals

- No list of quotes, no daily / weekly rotation, no history of past mottos.
- No "hide motto" switch (an empty motto shows only a faint placeholder).
- No phone layout: hidden on a narrow screen for now.
- No rich text: plain text, one line.

## Anti-goals

- The top bar must not grow a second row (UX polish 2026-11-19: one row of chrome).
- The motto must not move the toolbar's controls: `‹ › Today`, the month on the left; the view switch and
  the sidebar toggle stay at the right end, left of the gear.

## Layout (owner)

```
[logo] ‹ › Today  November 2026      “not to win, but not to lose”      Day|Week|Multi-day ▣ │ ⚙ ◉
```

- Centred on the **calendar column** (the toolbar's width), not on the window, so it does not shift when
  the month's name or the sidebar's width changes. If the free space is narrower than the text, it is
  truncated with an ellipsis and the full text is the element's tooltip; it never pushes the controls.
- Quiet: the muted text colour, italic, the toolbar's font size.
- Empty: a faint placeholder "Keep in mind…", seen only with the pointer on the top bar (owner 2026-12-22: the bar rests
  clean, the line is still found) or the keyboard on the line; always seen on a touch screen. Not shown beside a
  pinned goal, which then has the middle to itself.

## Behaviour

- Click (or `Enter` / `Space` on focus) → the line becomes a one-line input with the text selected.
  `Enter` or blur saves; `Esc` cancels. Leading / trailing white space is trimmed; at most 120 characters
  (the input's `maxlength`, and the server rejects longer).
- A command **"Edit motto"** in `⌘K` (invariant 2) focuses the line in edit mode; hidden on a narrow screen
  (the line is not shown there).
- Saving runs one command that returns the `user_settings` update. **It is an undo step** (`⌘Z` restores
  the previous motto): unlike a preference switch (ADR 0011, `undo: false`), this is text the user wrote.
  Saving an unchanged value is no mutation.

## Data

- `UserSettings.motto = 18` (`string`, proto additive; `buf breaking` passes), the column
  `user_settings.motto text NOT NULL DEFAULT ''` (migration `00022`; 17 / 00021 went to the UX polish pass 3), its mask path `motto`; the server
  validates ≤ 120 characters (runes) after merge. No protocol version bump (fields 15–16 had none).
- `model/settings`: `motto` in the settings view, `setMotto(s, text)` → `Mutation | null`, as
  `setCelebrations`.

## Approaches (decided)

- **Where it is stored:** `user_settings` (one row per user, synced, already carries the display
  preferences) — chosen. A workspace field was dropped: the motto is personal; a task or a list would be
  abuse of the model.
- **Shell budget** (167.95 of 168 KB gz): **owner chose option 1** — the line is a **lazy chunk**
  (`motto`), imported right after the shell mounts (not at idle: Safari's idle fallback waits 2 s), so it
  appears a fraction of a second after the calendar; the text is already in the store, no network. The
  shell keeps only the slot and the import. Rejected: raising the shell budget to 169 KB with an ADR (the
  line would render with the bar, but the budget has been raised four times already).

## Left to the builder

- Exact component split between `app` (the slot in `Shell.svelte`'s bar, the chunk loader as the other
  `*-chunk.ts`) and the chunk; the command's id (e.g. `settings.editMotto` / `settings.setMotto`).
- How the slot is centred inside the calendar toolbar target (`barCalendar`) without moving its controls.
- Tests: unit for `setMotto` and the server's validation, a browser test for edit / save / cancel /
  truncation, an e2e for edit → reload → synced; the chunk's size in the lazy-chunk budget list.
- `AGENTS.md` updates of every touched block (`proto`, `planner`/`sync` entity, `model`, `commands`, `app`).
